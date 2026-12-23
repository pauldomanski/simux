


import { deliveryHost, deliveryPath, type OpenableDelivery } from './artifactDelivery';
import { HUB_WORDS, isHubHost } from './hub';
import { hostTarget, macFolderOnServer } from './lanes';
import { extensionOf } from './openTarget';
import { findPaths, isOpenablePath, resolveAgainst, type LinkTarget } from './termLinks';

/** One piece of an answer's text: words, or a path to open. */
export type DoorRun =
  | { kind: 'text'; text: string }
  | { kind: 'path'; path: string };

/** The types the chat can open that the doc pane cannot draw itself. */
const VIEWER_ONLY = new Set(['pdf']);

/** The longest a door's path may be, and the most space-separated tokens one
 *  may be joined out of. */
const MAX_PATH = 400;
const MAX_JOIN = 4;

/* A DOOR IN AN ANSWER'S WORDS IS AN ABSOLUTE PATH, AND ONLY THAT.
 *
 * THE MEASURED DEFECT, 2026-08-25. The first cut handed every token to the
 * terminal's own `isOpenablePath`, which accepts a bare file name because in a
 * terminal a bare file name is what an agent prints after writing one, and the
 * doc pane roots it in the project it is attached to. In an ANSWER the same
 * rule turned ordinary prose into doors onto files nobody named: `package.json`
 * in a sentence about versions, `README.md`, `Message.tsx`, and every
 * project-relative tail resolved against whatever directory the chat happened
 * to run in.
 *
 * A TERMINAL AND A CHAT ASK DIFFERENT QUESTIONS, which is the same split this
 * module already writes down for hosts. A terminal is an attach: the words in
 * it came off a machine whose working directory DMUX knows, so a relative
 * token has a real base. A chat answer is a model's prose and its file names
 * are whatever the model typed mid-sentence. The delivery contract in
 * `ContextAssembler` instructs a seat to name the ABSOLUTE path, so the door
 * takes absolute paths and leaves everything else as words. This is the
 * round's own standard applied to itself: a wrong door is worse than no door.
 *
 * `chatDeliveryTarget` below still resolves a RELATIVE path, because a
 * delivered record really does arrive carrying one and the record names the
 * workspace it came from. Only the scan over an answer's words is narrowed.
 */
function isAbsoluteDoorPath(text: string): boolean {
  

  if (text.includes('\\')) return false;
  /* `//example.com/reports/day31.html` is a protocol relative URL. It survives
   * `findPaths`'s URL exclusion because it carries no scheme to be excluded
   * on, and this module's own docstring above says a URL is not a path. */
  if (text.startsWith('//')) return false;
  return text.startsWith('/') || text.startsWith('~/');
}

/** Is this token something a CHAT can open? */
export function isChatDoorPath(text: string): boolean {
  if (!isAbsoluteDoorPath(text)) return false;
  if (isOpenablePath(text)) return true;
  /* The same bar for length, scheme and shape the terminal sets, then the one
   * extra type. `isOpenablePath` has already refused this token, so its own
   * guards are re-run here rather than assumed. */
  if (text.length < 4 || text.length > MAX_PATH) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return false;
  return VIEWER_ONLY.has(extensionOf(text));
}

/** One door's span inside a run of text. */
interface DoorHit { text: string; start: number; end: number }

/* A PATH WITH A SPACE IN IT ------------------------------------------------
 *
 * `findPaths` breaks a token at a space and it is right to: in a terminal two
 * tokens are two tokens, and a scanner that guessed otherwise would turn a
 * sentence into a link. An answer has two shapes where the WRITER has already
 * said where the path ends, and those are read whole:
 *
 *   - the path is the whole of its line
 *   - the prose quotes it, in single quotes, double quotes or backticks
 *
 * Anything else is read inline, and inline the path may only grow across a
 * space while it is UNFINISHED - while it has no readable extension yet - and
 * only over tokens that look like path segments. It stops at the first token
 * that completes it, and the sentence's own punctuation ends it: `findPaths`
 * trims what the prose contributed, so a gap between two tokens that is not
 * plain spaces is a full stop, a comma or a closing bracket.
 */
function wholeSpans(text: string): DoorHit[] {
  const spans: DoorHit[] = [];
  const quoted = /(["'`])([^"'`\n]+)\1/g;
  for (let m = quoted.exec(text); m !== null; m = quoted.exec(text)) {
    const inner = m[2].trim();
    if (!isChatDoorPath(inner)) continue;
    const start = m.index + 1 + m[2].indexOf(inner);
    spans.push({ text: inner, start, end: start + inner.length });
  }
  let at = 0;
  for (const line of text.split('\n')) {
    const inner = line.trim();
    if (inner && isChatDoorPath(inner)) {
      const start = at + line.indexOf(inner);
      spans.push({ text: inner, start, end: start + inner.length });
    }
    at += line.length + 1;
  }
  return spans;
}

function inlineHits(text: string, taken: readonly DoorHit[]): DoorHit[] {
  /* THE TERMINAL'S SCANNER STILL DECIDES WHERE A TOKEN STARTS AND ENDS, and
   * which spans belong to a URL. What this walk adds on top is the chat's own
   * reading of which tokens are doors and when two of them are one path, so
   * there is still one answer in this app about the shape of a token. */
  const tokens = findPaths(text, (token) => token.length > 0);
  const blocked = (from: number, to: number) => taken.some((s) => from < s.end && s.start < to);
  const out: DoorHit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const first = tokens[i];
    if (blocked(first.start, first.end) || !isAbsoluteDoorPath(first.text)) continue;
    let path = first.text;
    let end = first.end;
    let last = i;
    for (let j = i + 1; !isChatDoorPath(path) && j < tokens.length && j - i <= MAX_JOIN; j += 1) {
      const next = tokens[j];
      if (blocked(next.start, next.end)) break;
      if (!/^ +$/.test(text.slice(end, next.start))) break;
      const joined = `${path} ${next.text}`;
      if (joined.length > MAX_PATH) break;
      

      if (!isChatDoorPath(joined) && !next.text.includes('/')) break;
      path = joined;
      end = next.end;
      last = j;
    }
    if (!isChatDoorPath(path)) continue;
    out.push({ text: path, start: first.start, end });
    i = last;
  }
  return out;
}

/** Every door in one run of an answer's text, in the order they appear and
 *  never overlapping. */
function chatDoorHits(text: string): DoorHit[] {
  const whole = wholeSpans(text);
  const all = [...whole, ...inlineHits(text, whole)].sort((a, b) => a.start - b.start);
  const out: DoorHit[] = [];
  for (const hit of all) {
    if (out.length > 0 && hit.start < out[out.length - 1].end) continue;
    out.push(hit);
  }
  return out;
}

/**
 * ARE THESE TWO STRINGS THE SAME FILE, as far as one turn can tell?
 *
 * A turn that writes a file and then names it in its own words is ONE
 * delivery. The receipt carries whatever the tool reported, which is usually
 * absolute; the sentence carries whatever the model typed, which may be the
 * same string, or the project-relative tail of it.
 *
 * SO THE TEST IS EQUALITY, OR ONE BEING THE OTHER'S TAIL AT A SEPARATOR. A
 * bare basename match is deliberately NOT enough: two projects both have a
 * `README.md`, and suppressing a door because some other file shares a name
 * would silently take a delivery away. Nothing here touches a disk, because
 * the answer has to be the same on the machine the file is not on.
 */
export function samePath(a: string, b: string): boolean {
  const left = a.trim().replace(/\/+$/, '');
  const right = b.trim().replace(/\/+$/, '');
  if (!left || !right) return false;
  if (left === right) return true;
  return left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

/**
 * One text run, split into the prose and the doors.
 *
 * `covered` names the paths this message already delivers some other way: the
 * receipt for a file the turn wrote, and the card for an object it handed over.
 * Those are doors already, so the path in the sentence stays words. Two doors
 * onto one file would be two answers to where it opens, and the operator would
 * have to guess which one the surface meant.
 *
 * Adjacent prose is never split for its own sake: a run with no path in it
 * comes back as itself, so the common case allocates one object and the
 * markdown around it is unchanged.
 */
export function chatDoorRuns(text: string, covered: readonly string[] = []): DoorRun[] {
  const hits = chatDoorHits(text)
    .filter((hit) => !covered.some((held) => samePath(held, hit.text)));
  if (hits.length === 0) return [{ kind: 'text', text }];
  const out: DoorRun[] = [];
  let at = 0;
  for (const hit of hits) {
    if (hit.start > at) out.push({ kind: 'text', text: text.slice(at, hit.start) });
    out.push({ kind: 'path', path: hit.text });
    at = hit.end;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}




/** Where the operator's own Mac temp files land, and the one path shape that
 *  names the Mac whatever host the chat runs on. */
const MAC_TEMP = '/var/folders/';

/** THE SECOND EXCEPTION, AND IT IS ALSO DMUX'S OWN DOING. The app's data tree
 *  is where THIS APP writes its own files, project memory first among them,
 *  and the receipt it prints carries the absolute Mac spelling of that tree.
 *  Measured 2026-08-29: the Acme chat's memory receipt opened as
 *  ARTIFACT UNAVAILABLE, "no such file on this host (asked the workspace server
 *  for /Users/operator/Library/Application Support/DMUX/...)". A path under this
 *  root is a fact the app itself created, never a model's guess about a
 *  filesystem, so it reads off the Mac whichever chat names it, exactly the
 *  MAC_TEMP reasoning. The segment is matched anywhere under /Users so the
 *  rule survives the account name. */
const APP_DATA_SEGMENT = '/Library/Application Support/DMUX/';




/** A chat door's answer: where to read, and the ONE other place worth trying.
 *
 *  `serverCopy` is the same file under the workspace server's mount of his Mac
 *  Documents folder. Present only when the door reads off a SERVER and the
 *  mount maps the path; absent everywhere else, including for a door that
 *  already reads off the Mac. It is a second chance and never a first: see the
 *  note above for the order the caller must keep. */
export type ChatDoorTarget = LinkTarget & { serverCopy?: string };

/**
 * The file a chat door opens and the machine to read it off.
 *
 * `workspace` is `lanes.chatWorkspaceFor`'s answer for this project: the host
 * the turn runs on and the directory it runs in. Null when a relative path has
 * no directory to be relative to, so the caller can refuse rather than build a
 * path out of a guess.
 */
export function chatDeliveryTarget(
  item: OpenableDelivery,
  workspace: { host: string; cwd: string },
): ChatDoorTarget | null {
  const named = deliveryPath(item);
  if (!named) return null;
  /* THE WORKSPACE'S OWN HOST GOES THROUGH THE SAME WORD MAP. `deliveryHost`
   * translates `mac` and `server` only when the DELIVERY names them, and a
   * project whose chat host is the word `mac` would otherwise be handed to ssh
   * as a machine called "mac". The record still wins where it has an opinion:
   * `item.host` is tried first and the workspace is the fallback. */
  const host = deliveryHost({ host: item.host ?? workspace.host }, workspace.host);
  if (named.startsWith(MAC_TEMP)) return { kind: 'local', path: named };
  if (named.startsWith('/Users/') && named.includes(APP_DATA_SEGMENT)) {
    return { kind: 'local', path: named };
  }
  const path = resolveAgainst(named, workspace.cwd);
  if (path === null) return null;
  const relative = !named.startsWith('/') && !named.startsWith('~');
  /* THE SERVER'S OWN COPY OF HIS MAC FOLDER, when there is one. A door that
   * reads off the Mac already has the file at the path it names, so it carries
   * none, and a path the mount does not map answers blank. */
  const copy = host === undefined ? '' : macFolderOnServer(path);
  const serverCopy = copy && copy !== path ? { serverCopy: copy } : {};
  if (host === undefined) return { kind: 'local', path, ...serverCopy };
  return {
    kind: 'remote',
    host,
    path,
    ...(relative ? {
      base: {
        path: workspace.cwd.trim().replace(/\/+$/, ''),
        from: 'terminal working directory',
      },
    } : {}),
    ...serverCopy,
  };
}

/** The same question for a path an answer merely named. */
export function chatDoorTarget(
  text: string,
  workspace: { host: string; cwd: string },
): ChatDoorTarget | null {
  return chatDeliveryTarget({ path: text }, workspace);
}



export const SERVER_COPY_NOTE = 'read from the server copy of your Mac folder';

/** The machine, as a refusal should say it. Absent is this Mac; an empty
 *  string is the estate's default host and must never print as nothing,
 *  because nothing reads as the Mac. */
export function doorHostName(host: string | undefined): string {
  if (host === undefined) return 'this Mac';
  /* The hub's line would shorten to its bare address; say the machine. */
  if (isHubHost(host)) return HUB_WORDS;
  return hostTarget(host) || 'the workspace server';
}



export function doorRefusal(detail: string, host: string | undefined): string {
  const where = doorHostName(host);
  return detail.includes(where) ? detail : `${detail} · SIMUX looked on ${where}`;
}
