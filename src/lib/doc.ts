/* Loading a document for a doc pane.
 *
 * One rule, and it is the app's oldest: FAIL LOUDLY, NEVER FAKE. A file this
 * cannot read comes back as `failed` with the reason, and the pane prints the
 * reason on a plaque. An empty doc pane would read as an empty document, which
 * is a claim about the file rather than about the read.
 *
 * Bytes rather than text, deliberately. The capability granted to this app is
 * `fs:allow-read-file` over `$HOME/**` and `$TEMP/**`, the two roots DMUX may
 * read (see `src-tauri/tests/readable_roots.rs`); `fs:allow-read-text-file` is
 * scoped to estate.json alone and must stay that way. So the file arrives as
 * bytes and is decoded here, which also means a file that is not valid UTF-8 is
 * DETECTED rather than silently rendered as replacement characters: a binary
 * opened by mistake says so instead of showing a page of question marks.
 *
 * TWO FILESYSTEMS REACH THIS FUNCTION and they are never guessed between. A
 * local location reads through the fs plugin. A remote location, including one
 * with an empty default host, reads over ssh through the core. That is not a
 * fallback chain: the same absolute path is frequently a real file on both
 * machines and the same file on neither, so a caller that does not know whose
 * path it holds has a bug, and silently trying the other one would turn that
 * bug into the wrong document rendered with complete confidence.
 */

import { invoke } from '@tauri-apps/api/core';
import { mkdir, readFile, stat, writeFile } from '@tauri-apps/plugin-fs';
import { displayImageSrc } from './images';
import { parseHtml, type HtmlNode } from './html';
import { isHtmlPath } from './htmlPage';
import { documentTitle, parseMarkdown, type Block } from './markdown';
import { isWebUrl, type DocKind } from './openTarget';
import { HUB_WORDS, isHubHost } from './hub';
import { hostTarget } from './lanes';
import { expandHome, hasNativeShell, NO_SHELL_HINT } from './reveal';
import { setStageDoorRead } from './laneStageDoor';
import { documentKey, type DocSourceBase, type ReadableLocation } from '../types/estate';



export type DocLoad =
  | { kind: 'markdown'; blocks: Block[]; title: string | null; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string }
  /** A reader view: the file parsed to data by `lib/html`, drawn by the pane
   *  as React elements. `removed` names what the reader declined to render,
   *  because a document shown with parts missing has to say so. `text` is the
   *  file's own markup, which is what a handoff wants: the reader's blindings
   *  are this window's reading of the file, never an edit to it. */
  | { kind: 'html'; nodes: HtmlNode[]; title: string | null; removed: string[]; text: string }
  | { kind: 'failed'; detail: string };

/** A generous ceiling, and a stated one. A doc pane renders every block it is
 *  given into real elements, so a 40MB log would not be slow to read, it would
 *  be impossible to draw. Over this the pane says the file is too large and
 *  names the size, which is a better answer than a beachball.
 *
 *  It is the ceiling on what a pane DRAWS. For every file but an HTML page that
 *  is the file's own size; for a page it is the file less its inline media (see
 *  `MAX_HTML_BYTES`). Mirrored as `DOC_READ_MAX` in crates/dmux-pty. */
export const MAX_DOC_BYTES = 4 * 1024 * 1024;



export const MAX_HTML_BYTES = 32 * 1024 * 1024;

/** The byte ceiling a read of this path is held to, the one the far side
 *  applies too (`dmux_pty::doc_read_max`). Keyed on the PATH, never on the
 *  kind a caller asked for: the far side only ever sees the path, and a chat
 *  viewer reads an HTML page as text. */
export function docByteCeiling(path: string): number {
  return isHtmlPath(path) ? MAX_HTML_BYTES : MAX_DOC_BYTES;
}

/** One `data:` URL: a media type, its parameters, and a payload of the
 *  characters base64 and percent encoding use. It stops at a quote, a space,
 *  a bracket or a paren, so an unencoded `svg+xml` payload is cut short and
 *  the rest of it counts as drawn: the scan can only overstate what a pane
 *  must draw, never understate it. One pass, no nested repetition. */
const INLINE_MEDIA = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*,[a-z0-9+/=%._~-]*/gi;

/** How many of this text's characters are inline media, which are ASCII by the
 *  pattern, so the count is also their bytes. */
export function inlineMediaBytes(text: string): number {
  let total = 0;
  for (const match of text.matchAll(INLINE_MEDIA)) total += match[0].length;
  return total;
}

/** The one sentence a file over its byte ceiling gets, read here or refused on
 *  the far side: the size, the ceiling, and nothing a person has to decode.
 *  Exact bytes only when the rounded sizes would read as equal, because
 *  "32.0MB is larger than the 32.0MB" is a sentence that contradicts itself. */
function tooLarge(bytes: number, ceiling: number): string {
  const blurred = describeSize(bytes) === describeSize(ceiling);
  const size = blurred ? `${bytes} bytes` : describeSize(bytes);
  const limit = blurred ? `${ceiling} bytes` : describeSize(ceiling);
  return `${size} is larger than the ${limit} a doc pane will render`;
}

/**
 * A READ STARTED BEFORE THE PANE THAT WILL ASK FOR IT (the stage, the flip, 10 Oct 2026).
 *
 * The lane's stage sizes a page when it opens (lib/laneStageRule: over the 44 KB
 * line, full of pictures or wider than the side card, and it takes the whole
 * stage). That needs the page before the card moves, and the pane that draws
 * the page reads it only after it has mounted, through `loadDoc`. So the
 * stage's door starts the very read the pane would make, measures what comes
 * back, and the pane is handed the same read: the file is read once.
 *
 * HANDED OVER ONCE, THEN FORGOTTEN. The next `loadDoc` of the same document
 * and kind takes the primed read and the entry is gone, so every later read,
 * RELOAD above all, reads the file again: an agent rewrites these files while
 * they are open, and a read kept past its one taker would show the open time
 * version as if it were new.
 *
 * A PRIMED READ NOBODY TAKES IS DROPPED after `PRIMED_DOC_DROP_MS`. A pane
 * that never mounts (the piece was folded on its way up) must not leave a
 * stale read waiting for whoever opens that file an hour later.
 */
export const PRIMED_DOC_DROP_MS = 10_000;

interface PrimedDoc {
  read: Promise<DocLoad>;
  drop: ReturnType<typeof setTimeout>;
}

const primedDocs = new Map<string, PrimedDoc>();

/** One primed read per document and kind. The document's own key, so the same
 *  file on another machine is another read. */
function primedKey(location: ReadableLocation, kind: DocKind): string {
  return JSON.stringify([kind, documentKey(location)]);
}

/**
 * Start the read `loadDoc` would make for this document and kind, and keep it
 * for the next `loadDoc` of them. Answers with that read, so the caller can
 * look at what comes back without reading twice. Priming the same document
 * again starts a new read and keeps that one: the newer bytes win.
 */
export function primeDoc(location: ReadableLocation, kind: DocKind): Promise<DocLoad> {
  const key = primedKey(location, kind);
  const was = primedDocs.get(key);
  if (was !== undefined) clearTimeout(was.drop);
  const read = readDoc(location, kind);
  /* A read that is kept may be refused before anybody takes it. This branch
   * hears that, so a dropped read is never an unanswered refusal; whoever is
   * handed the read still hears it for themselves. */
  read.catch(() => undefined);
  const drop = setTimeout(() => {
    if (primedDocs.get(key)?.read === read) primedDocs.delete(key);
  }, PRIMED_DOC_DROP_MS);
  primedDocs.set(key, { read, drop });
  return read;
}

/**
 * Read one document off the Mac.
 *
 * Never throws: every failure is a `failed` value the pane can print. A viewer
 * that can crash the surface it is embedded in would take the operator's whole
 * window with it, and the thing it is viewing is a file an unattended agent
 * wrote.
 *
 * A read the stage's door already started for this document and kind
 * (`primeDoc`) is handed over, once, in place of a second read of the same
 * file. Everything it answers is what `readDoc` answers, to the byte.
 */
export async function loadDoc(
  location: ReadableLocation,
  kind: DocKind,
): Promise<DocLoad> {
  const key = primedKey(location, kind);
  const primed = primedDocs.get(key);
  if (primed !== undefined) {
    clearTimeout(primed.drop);
    primedDocs.delete(key);
    return primed.read;
  }
  return readDoc(location, kind);
}

/** The read itself, as `loadDoc` has always made it. */
async function readDoc(
  location: ReadableLocation,
  kind: DocKind,
): Promise<DocLoad> {
  const { path } = location;
  if (kind === 'image' && isWebUrl(path)) return { kind: 'image', src: path };
  if (!hasNativeShell()) return { kind: 'failed', detail: NO_SHELL_HINT };
  const base = location.kind === 'remote' ? location.base : undefined;

  let bytes: Uint8Array;
  if (location.kind === 'remote') {
    const remote = await readRemote(location.host, path, base);
    if ('detail' in remote) return { kind: 'failed', detail: remote.detail };
    bytes = remote.bytes;
    // A remote image cannot go through the asset protocol: the WebView has no
    // route to another machine's disk. Its bytes are already here, so it is
    // drawn from a data URL instead.
    if (kind === 'image') {
      return { kind: 'image', src: dataUrl(path, bytes) };
    }
  } else {
    // A LOCAL image is drawn by the WebView through the asset protocol rather
    // than read here: the bytes never enter JavaScript, so a large photograph
    // costs a decode in the renderer instead of a string in the heap.
    if (kind === 'image') {
      try {
        const expanded = await expandHome(path);
        if (!(await isFileOnThisMac(expanded))) {
          return { kind: 'failed', detail: `no such file on this Mac: ${path}${lookedIn(base)}` };
        }
        return { kind: 'image', src: displayImageSrc(expanded) };
      } catch (err) {
        return { kind: 'failed', detail: `${reason(err)}${lookedIn(base)}` };
      }
    }
    try {
      bytes = await readFile(await expandHome(path));
    } catch (err) {
      /* THE FOLDER RIDES A LOCAL REFUSAL TOO. A Mac shell resolves relative
       * paths against the project directory, so a miss here has the same one
       * cure a lane's does: look one folder along. */
      return { kind: 'failed', detail: `${reason(err)}${lookedIn(base)}` };
    }
  }

  const ceiling = docByteCeiling(path);
  if (bytes.byteLength > ceiling) {
    return { kind: 'failed', detail: tooLarge(bytes.byteLength, ceiling) };
  }

  let text: string;
  try {
    // `fatal` is the point of decoding here rather than trusting the extension:
    // a .log that turns out to be a core dump fails as a read instead of
    // rendering as a page of replacement characters.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { kind: 'failed', detail: 'this file is not UTF-8 text, so SIMUX cannot show it' };
  }

  /* WHAT THE PANE MUST DRAW, measured before a parser sees it. Only a page
   * over the drawing ceiling is scanned; under it, the file less anything is
   * under it too. */
  if (isHtmlPath(path) && bytes.byteLength > MAX_DOC_BYTES) {
    const drawn = bytes.byteLength - inlineMediaBytes(text);
    if (drawn > MAX_DOC_BYTES) {
      return {
        kind: 'failed',
        detail: `this page is ${describeSize(bytes.byteLength)}, and ${describeSize(drawn)} of it is text and markup to draw once its inline pictures are set aside, more than the ${describeSize(MAX_DOC_BYTES)} a doc pane will render`,
      };
    }
  }

  if (kind === 'markdown') {
    const blocks = parseMarkdown(text);
    return { kind: 'markdown', blocks, title: documentTitle(blocks), text };
  }
  if (kind === 'html') {
    const parsed = parseHtml(text);
    return {
      kind: 'html', nodes: parsed.nodes, title: parsed.title, removed: parsed.removed, text,
    };
  }
  return { kind: 'text', text };
}

/** Prove that a viewer-only file exists before offering an outside opener.
 * PDFs use this because they are not decoded by DMUX, but a missing PDF must
 * still say it is missing rather than presenting a control for a blank path. */
export async function probeDoc(
  location: ReadableLocation,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  if (!hasNativeShell()) return { ok: false, detail: NO_SHELL_HINT };
  const { path } = location;
  if (location.kind === 'remote') {
    const remote = await readRemote(location.host, path, location.base);
    return 'detail' in remote ? { ok: false, detail: remote.detail } : { ok: true };
  }
  try {
    const expanded = await expandHome(path);
    return await isFileOnThisMac(expanded)
      ? { ok: true }
      : { ok: false, detail: `no such file on this Mac: ${path}` };
  } catch (err) {
    return { ok: false, detail: reason(err) };
  }
}

/** What `pdf_probe` answers, the mirror of `reveal::PdfProbe`. */
export type PdfProbe =
  | { kind: 'pdf' }
  | { kind: 'not_pdf'; detail: string }
  | { kind: 'missing'; detail: string }
  | { kind: 'fenced'; detail: string }
  | { kind: 'unreadable'; detail: string };

/** A PDF on his Mac, ready for the doc pane to frame, or why it will not be. */
export type PdfLoad = { kind: 'pdf'; src: string } | { kind: 'failed'; detail: string };



export async function loadLocalPdf(path: string): Promise<PdfLoad> {
  if (!hasNativeShell()) return { kind: 'failed', detail: NO_SHELL_HINT };
  let expanded: string;
  let probe: PdfProbe | null;
  try {
    expanded = await expandHome(path);
    probe = await invoke<PdfProbe | null>('pdf_probe', { path: expanded });
  } catch (err) {
    return { kind: 'failed', detail: reason(err) };
  }
  if (!probe) return { kind: 'failed', detail: `SIMUX could not ask this Mac about ${path}` };
  if (probe.kind === 'pdf') return { kind: 'pdf', src: displayImageSrc(expanded) };
  if (probe.kind === 'not_pdf') {
    return {
      kind: 'failed',
      detail: `${path} is named as a PDF but is not one inside, so SIMUX will not show it (${probe.detail})`,
    };
  }
  return { kind: 'failed', detail: probe.detail };
}



export async function remoteFileLanded(
  host: string,
  path: string,
  expectBytes?: number,
): Promise<{ ok: true; bytes: number } | { ok: false; detail: string }> {
  if (!hasNativeShell()) {
    return { ok: false, detail: 'there is no estate link in the browser preview' };
  }
  let raw: RawRemoteDoc;
  try {
    raw = await invoke<RawRemoteDoc>('read_doc', { host, path });
  } catch (err) {
    return { ok: false, detail: reason(err) };
  }
  let bytes: number | null = null;
  if (raw && raw.kind === 'file') {
    try {
      bytes = fromBase64(raw.base64 ?? '').byteLength;
    } catch {
      return { ok: false, detail: 'the host answered with something that was not base64' };
    }
  } else if (raw && raw.kind === 'unavailable') {
    /* `dmux_pty::read_doc` stats before it reads and refuses an over sized
     * file by naming the size it measured. That sentence is a stat. */
    const sized = /^that file is (\d+) bytes/.exec((raw.detail ?? '').trim());
    if (sized) bytes = Number(sized[1]);
    else return { ok: false, detail: raw.detail ?? 'the host would not give the file' };
  } else {
    return { ok: false, detail: 'the host did not answer about the file' };
  }
  if (typeof expectBytes === 'number' && Number.isFinite(expectBytes)
    && expectBytes > 0 && bytes !== expectBytes) {
    return {
      ok: false,
      detail: `the copy is ${bytes} bytes and the file here is ${expectBytes}`,
    };
  }
  return { ok: true, bytes };
}

/** The file's own name, for a pane label. Never the whole path: a pane tab is
 *  20 characters wide and a path would elide down to nothing useful. */
export function docLabel(path: string): string {
  return path.split('/').filter(Boolean).pop() || path;
}

/**
 * A pane's source, split into the file and the heading to land on.
 *
 * "Open the definition" has always meant the seat's SECTION, not the top of a
 * 400-line AGENTS.md, and that promise has to survive the move from `$EDITOR`
 * into a doc pane. A trailing `#heading` carries it.
 *
 * Split on the LAST `#`, so a file whose own name contains one still resolves
 * to itself when no anchor was asked for. A path really ending in `#something`
 * that also names a real heading is the one ambiguity here, and it resolves the
 * way the caller more likely meant.
 */
export function splitAnchor(source: string): { path: string; anchor: string | null } {
  const hash = source.lastIndexOf('#');
  if (hash <= 0) return { path: source, anchor: null };
  const anchor = source.slice(hash + 1).trim();
  return anchor ? { path: source.slice(0, hash), anchor } : { path: source, anchor: null };
}

/* ---------- the lane host ---------- */

interface RawRemoteDoc {
  kind: 'transportMissing' | 'unavailable' | 'file';
  detail?: string;
  base64?: string;
}

/** The host target the way a plaque should say it. `hostTarget` removes ssh
 *  command furniture while preserving the address the read actually used. An
 *  empty string means the estate's default lane host and must not print as
 *  nothing, because that would read as this Mac. */
function hostName(host: string): string {
  /* The hub's line would shorten to its bare address; say the machine. */
  if (isHubHost(host)) return HUB_WORDS;
  return hostTarget(host) || 'the workspace server';
}

/** WHICH FOLDER A RELATIVE PATH WAS RESOLVED IN, for a refusal to carry, and
 *  nothing at all when the path named its own place. It is the one fact that
 *  turns "this document did not open" into something an operator can act on:
 *  the file may be perfectly present one folder along. */
function lookedIn(base?: DocSourceBase): string {
  const path = base?.path.trim();
  return path ? ` · looked in ${path}` : '';
}

/** One file off a lane host, or the reason it did not come. Never throws, for
 *  the same reason `loadDoc` does not. */
async function readRemote(
  host: string,
  path: string,
  base?: DocSourceBase,
): Promise<{ bytes: Uint8Array } | { detail: string }> {
  /* A `~` PATH GOES STRAIGHT OVER NOW, and the refusal that used to stand here
   * is gone because the thing it described was fixed. The core single-quoted
   * the whole path into the remote shell command, so the tilde never expanded:
   * the far side looked for a file literally named `~/...`, found nothing, and
   * answered "no such file on this host" about a file that was there. This side
   * could not expand it either, because the home it names is the LANE HOST'S.
   * That refusal said the real fix was one line in the core's remote script;
   * `dmux_pty::remote_path` is that line, and it sends the leading `~/` outside
   * the quotes so the far side's own shell expands it against its own HOME. A
   * refusal kept past its defect is just a feature nobody can use. */
  let raw: RawRemoteDoc;
  try {
    raw = await invoke<RawRemoteDoc>('read_doc', { host, path });
  } catch (err) {
    return { detail: reason(err) };
  }
  if (raw.kind === 'transportMissing') {
    return { detail: 'ssh is not installed on this Mac, so the lane host cannot be reached' };
  }
  if (raw.kind !== 'file' || typeof raw.base64 !== 'string') {
    

    const said = raw.detail ?? 'the lane host said nothing';
    /* THE FAR SIDE'S SIZE REFUSAL, IN THE SAME WORDS A LOCAL READ USES. Its
     * own wording is a contract `remoteFileLanded` parses, so it is left alone
     * on the wire and put in plain words here: one file over one ceiling reads
     * the same whichever machine refused it. */
    const sized = /^that file is (\d+) bytes, over the (\d+) a doc pane will draw$/.exec(said.trim());
    const plain = sized ? tooLarge(Number(sized[1]), Number(sized[2])) : said;
    return { detail: `${plain} (asked ${hostName(host)} for ${path})${lookedIn(base)}` };
  }
  try {
    return { bytes: fromBase64(raw.base64) };
  } catch {
    return { detail: 'the lane host answered with something that was not base64' };
  }
}

/**
 * One TEXT file off a lane host, raw and undecorated: the context engine's
 * read (PR E). `loadDoc` parses for a pane; the assembler needs the bytes as
 * words, so this shares `readRemote`'s transport, ceiling and named refusals
 * and stops there. Added in PR E and named in its commit: the engine needs
 * one transport door this file already owns, the same way PR C and PR D each
 * added a named door to ChatService.
 *
 * Never throws. `absent` is a NAMED absence carrying the far side's own
 * words, because a context assembled without a file the human asked about
 * must say which read was refused and why, never guess at the content.
 */
/** THE BYTES OF ONE FILE ON A LANE HOST, the workspace server or a client box,
 *  over the same read_doc route a doc pane and a single eval picture use. The
 *  eval download reads through this so a box's picture comes off the box it
 *  lives on (8 Oct 2026, ClientA's round two card). */
export async function readRemoteBytes(
  host: string,
  path: string,
): Promise<{ bytes: Uint8Array } | { detail: string }> {
  if (!hasNativeShell()) return { detail: NO_SHELL_HINT };
  return readRemote(host, path);
}

export async function readRemoteText(
  host: string,
  path: string,
): Promise<{ kind: 'text'; text: string } | { kind: 'absent'; detail: string }> {
  if (!hasNativeShell()) return { kind: 'absent', detail: NO_SHELL_HINT };
  const remote = await readRemote(host, path);
  if ('detail' in remote) return { kind: 'absent', detail: remote.detail };
  /* The context engine keeps the drawing ceiling for every file, a page
   * included: the transport now carries a page up to `MAX_HTML_BYTES`, and a
   * context assembled around eight megabytes of pictures is not a context. */
  if (remote.bytes.byteLength > MAX_DOC_BYTES) {
    return {
      kind: 'absent',
      detail: `${describeSize(remote.bytes.byteLength)} is larger than the ${describeSize(MAX_DOC_BYTES)} a context read carries`,
    };
  }
  try {
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(remote.bytes) };
  } catch {
    return { kind: 'absent', detail: 'this file is not UTF-8 text' };
  }
}

/** Remote files land in the operator's Downloads folder. */
const DOWNLOAD_DIR = '~/Downloads';

/**
 * Pull one file off a lane host into the operator's Downloads folder.
 *
 * This exists for the types DMUX will not draw - a PDF above all. A remote PDF
 * used to be a dead end: OPEN OUTSIDE is rightly disabled for a file on
 * another machine, and DMUX does not embed a PDF renderer. The bytes come over
 * the same read_doc transport a doc pane uses and the remote file is untouched.
 */
export async function downloadToMac(
  location: Extract<ReadableLocation, { kind: 'remote' }>,
): Promise<{ ok: true; dest: string } | { ok: false; detail: string }> {
  if (!hasNativeShell()) return { ok: false, detail: NO_SHELL_HINT };
  const remote = await readRemote(location.host, location.path, location.base);
  if ('detail' in remote) return { ok: false, detail: remote.detail };
  try {
    const dir = await expandHome(DOWNLOAD_DIR);
    await mkdir(dir, { recursive: true });
    const dest = `${dir}/${docLabel(location.path)}`;
    await writeFile(dest, remote.bytes);
    return { ok: true, dest };
  } catch (err) {
    return { ok: false, detail: reason(err) };
  }
}

/** base64 to bytes. `atob` gives one character per byte, which is exactly what
 *  a Uint8Array wants; the string form is never treated as text. */
function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** MIME by extension, for a remote image. Narrow on purpose: this string goes
 *  into a `data:` URL the WebView will render, so an extension this list does
 *  not name falls back to the one type that cannot execute. */
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

function dataUrl(path: string, bytes: Uint8Array): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  const mime = IMAGE_MIME[ext] ?? 'image/png';
  let binary = '';
  // Chunked: a spread over a megabyte of bytes overflows the argument list.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function describeSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}



async function isFileOnThisMac(expanded: string): Promise<boolean> {
  try {
    await stat(expanded);
    return true;
  } catch (err) {
    if (/forbidden|not allowed|scope/i.test(reason(err))) throw err;
    return false;
  }
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/* THE STAGE'S DOOR READS THROUGH `primeDoc` WITHOUT IMPORTING THIS FILE. The
 * store calls the door, and this file reaches the store by way of lib/images
 * and lib/persist, so a door that imported this file would close a ring of
 * imports around the store. This file hands its reader to the door instead,
 * once, as it loads; lib/laneStageDoor says what the door does before then. */
setStageDoorRead(primeDoc);
