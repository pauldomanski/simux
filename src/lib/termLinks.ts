/* File paths in terminal output, found so they can be clicked.
 *
 * The operator's ask: "It would be incredible if I could click a Markdown in
 * the terminal window and it would open that Markdown in the panel."
 *
 * This is the half of that which can be reasoned about without a terminal: given
 * one line of text, WHICH SPANS OF IT ARE PATHS DMUX COULD OPEN. It is pure, so
 * every shape the estate's own output actually contains can be pinned in a test
 * rather than discovered by clicking around.
 *
 * The bar for a match is deliberately high, and the reason is that a false
 * positive here is not a cosmetic fault. Every matched span becomes underlined,
 * clickable text in the middle of a live terminal, and a lane's output is full
 * of things that resemble paths: flags, URLs, regexes, timestamps, prose with
 * full stops. Underlining prose would make the whole surface look broken and
 * would put a click target over text the operator wants to select.
 *
 * So a match must:
 *
 *   1. END IN AN EXTENSION DMUX CAN DRAW. Not "look like a file" - be one this
 *      app could actually open. `openTarget.docKind` is the single authority on
 *      that, so the terminal cannot start offering a type the doc pane refuses.
 *   2. Be bounded by whitespace or by one of the few characters output wraps
 *      paths in, so `see baton/SEEN.md.` links the path and not the full stop.
 *   3. Not be a URL. Those are already handled, and by a different door: they
 *      go to the browser.
 */

import { docKind } from './openTarget';
import { SERVER_MAC_MOUNT, serverFolderOnMac } from './lanes';
import type {
  DocSourceBase, DocumentLocation, MachineHint, ReadableLocation,
} from '../types/estate';

/** One clickable span, in 0-based column offsets into the line it came from. */
export interface PathHit {
  /** The path exactly as it appeared, trailing punctuation removed. */
  text: string;
  /** First column of the match, 0-based, inclusive. */
  start: number;
  /** One past the last column, so `line.slice(start, end) === text`. */
  end: number;
}

/* The characters a path may be made of.
 *
 * No spaces, and that is a decision rather than an oversight. A path containing
 * one cannot be told from two words without knowing what is on the disk, and
 * guessing wrong turns a sentence into a link. The estate does not put spaces
 * in the paths its agents write.
 */
const PATH_CHARS = /[A-Za-z0-9_./~@+-]/;

/** What a path may be wrapped in by the prose around it. Stripped from both
 *  ends before the extension is tested.
 *
 *  `@` is here for the Codex TUI, which writes file mentions with a sigil:
 *  the Auditor lane prints `@docs/notes.md`, and before this the sigil was
 *  kept in the match, so the click resolved to `<root>/@docs/notes.md` and the
 *  pane said "no such file on this host" about a file that exists. Only a
 *  LEADING `@` is stripped - `a@b.md` and `/pkgs/@scope/x.md` keep theirs. */
const OPENERS = '\'"`([{<@';
const CLOSERS = '\'"`)]}>,;:!?';

/** Trailing characters that are punctuation rather than filename. A full stop
 *  is here and it is the reason the extension test happens after trimming:
 *  `SEEN.md.` is a path and a sentence, in that order. */
const TRAILING = new Set([...CLOSERS, '.']);

/**
 * Every openable path in one line of terminal output.
 *
 * Returned in the order they appear. Overlapping matches are impossible: the
 * scan consumes each candidate whole.
 */
export function findPaths(
  line: string,
  /* WHAT COUNTS AS A PATH IS THE CALLER'S, and the terminal's answer is the
   * default. A chat thread opens one type the terminal does not (a PDF has a
   * viewer tab and no doc pane), so the surface that can open more says so
   * here rather than running a second scanner over the same line with a
   * different idea of where a token starts and ends. */
  accept: (text: string) => boolean = isOpenablePath,
): PathHit[] {
  const hits: PathHit[] = [];
  /* URLs are found FIRST and their spans are excluded, rather than left to the
   * per-token test to reject.
   *
   * A colon is not a path character, so the scan below breaks
   * `https://example.com/report.md` at the scheme and offers
   * `//example.com/report.md` - which passes every remaining test, because it
   * genuinely looks like an absolute path ending in `.md`. The operator would
   * have had a clickable link that tried to read a web address off a lane
   * host's disk. Rejecting the token on its own merits cannot catch this; only
   * knowing what it was part of can. */
  const urls = urlSpans(line);
  let i = 0;

  while (i < line.length) {
    if (!PATH_CHARS.test(line[i])) { i += 1; continue; }
    if (urls.some(([from, to]) => i >= from && i < to)) { i += 1; continue; }

    let start = i;
    let end = i;
    while (end < line.length && PATH_CHARS.test(line[end])) end += 1;
    // The whole candidate is consumed whether or not it turns out to be a path,
    // so a rejected token cannot be re-scanned from its second character and
    // matched as something shorter.
    const next = end;

    // Trim what the surrounding prose contributed.
    while (start < end && OPENERS.includes(line[start])) start += 1;
    while (end > start && TRAILING.has(line[end - 1])) end -= 1;

    const text = line.slice(start, end);
    if (accept(text)) hits.push({ text, start, end });
    i = next;
  }

  return hits;
}

/** Where the URLs are, as [start, end) column pairs.
 *
 *  Deliberately greedy about what counts as a URL's body: everything up to
 *  whitespace. This is used to EXCLUDE, so over-reaching costs a link that
 *  would have been offered, while under-reaching costs a link that reads a web
 *  address off a disk. */
function urlSpans(line: string): [number, number][] {
  const spans: [number, number][] = [];
  const re = /[a-z][a-z0-9+.-]*:\/\/\S*/gi;
  let m = re.exec(line);
  while (m) {
    spans.push([m.index, m.index + m[0].length]);
    m = re.exec(line);
  }
  return spans;
}

/**
 * Is this token something a doc pane could open?
 *
 * Bare filenames count: `SEEN.md` on its own line is exactly what an agent
 * writes when it has just delivered one, and the pane resolves it against the
 * project. What does not count is anything without a readable extension, a URL,
 * or a token so short it is more likely to be a word with a dot in it.
 */
export function isOpenablePath(text: string): boolean {
  if (text.length < 4 || text.length > 400) return false;
  // A scheme means this is a URL, which leaves the app by the browser door.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return false;
  // A bare `..` or a token that is only dots and slashes names no file.
  if (!/[A-Za-z0-9]/.test(text.replace(/^[./~]+/, ''))) return false;
  // The extension has to be one this app can actually draw, and `docKind`
  // is the one place that decides. Its extensionless case is deliberately NOT
  // accepted here: in a terminal, a token with no dot is almost always a word.
  if (!/\.[A-Za-z0-9]+$/.test(text)) return false;
  return docKind(text) !== null;
}

/** A caller root with trailing separators removed, while preserving `/`. */
function normalizedRoot(root: string): string {
  const trimmed = root.trim();
  return /^\/+$/u.test(trimmed) ? '/' : trimmed.replace(/\/+$/, '');
}

/**
 * Resolve a matched token against where the pane is looking.
 *
 * Absolute and `~` paths are already answers. A relative one is resolved
 * against the root the caller names, because a base is the only thing that can
 * turn `baton/SEEN.md` into a file. The caller must supply the starting
 * directory assigned to that terminal. A path resolved against something else
 * will simply not be there, and the doc pane says "no such file on this host"
 * rather than opening the wrong one.
 *
 * WHICH ROOT IS THE CALLER'S QUESTION and it is answered by `linkTarget`
 * below. This function has never known whose machine it is rooting for, and
 * that is exactly how a Mac checkout became the base for lane-host output.
 *
 * Returns null when there is no base to resolve against, so the caller can
 * decline to offer the link at all rather than build a path from a guess.
 */
export function resolveAgainst(text: string, root: string): string | null {
  if (text.startsWith('/') || text.startsWith('~')) return text;
  const base = normalizedRoot(root);
  if (!base) return null;
  const relative = text.replace(/^\.\//, '');
  return base === '/' ? `/${relative}` : `${base}/${relative}`;
}




/** The base a relative path found on a LANE HOST resolves against.
 *
 *  The terminal spawn supplies the lane's host-side working directory. In
 *  `TerminalPane`, `SpawnSpec.hostCwd` comes from the seat's create receipt or
 *  the project's explicit `Project.hostPath`. It never falls back to the Mac
 *  `Project.path`. There is no universal lane root. If neither host value is
 *  known, `resolveAgainst` refuses the relative token rather than substituting
 *  a home path. */

/** Absolute roots that exist ONLY on the Mac.
 *
 *  `/Users/...` is macOS's home tree, and `/var/folders/...` is macOS's own
 *  per-user temp tree, which is where the clipboard file DMUX's paste feature
 *  writes actually lands. Both are macOS conventions with no Linux counterpart,
 *  and every lane host in this estate is Linux, where homes are `/home/...` and
 *  temp is `/tmp`. So a path under either root names a file on the Mac no
 *  matter which machine's terminal or document it was found in.
 *
 *  IF A LANE HOST EVER CARRIES ONE, this list is what breaks. A macOS lane
 *  host, or a Linux box that mounts `/Users` from somewhere, would have its own
 *  real files sent to the Mac instead: the pane would read the Mac's copy of
 *  that path, or say no such file on this Mac about a file that exists on the
 *  lane. The cure is to delete the prefix from this list, not to add a
 *  fallback: trying the other machine when one read misses is how an app shows
 *  the wrong document with complete confidence, and `lib/doc` refuses to guess
 *  between the two filesystems for exactly that reason. */
const MAC_ONLY_ROOTS = ['/Users/', '/var/folders/'];

/** Is this a path only the Mac can have? See `MAC_ONLY_ROOTS`. */
export function isMacOnlyPath(path: string): boolean {
  const p = path.trim();
  return MAC_ONLY_ROOTS.some((root) => p.startsWith(root));
}



export function locationForPath(
  path: string,
  from: ReadableLocation,
  base?: DocSourceBase,
): DocumentLocation {
  if (from.kind === 'local') return { kind: 'local', path };
  const hint = macHintFor(path, from.host);
  if (hint) {
    return { kind: 'unknown', path, seenOn: from.host, hint, ...(base ? { base } : {}) };
  }
  return {
    kind: 'remote',
    host: from.host,
    path,
    ...(base ? { base } : {}),
  };
}

/** The estate's default lane host, which is the box that mounts his Mac. A
 *  named box carrying the same directory is carrying its own files. */
const ESTATE_SERVER = '';

/** What the app leans on for a path seen on `host`, or null when it has no
 *  reason to lean at all. See {@link locationForPath}. */
function macHintFor(path: string, host: string): MachineHint | null {
  if (isMacOnlyPath(path)) {
    return {
      machine: 'mac',
      path,
      from: 'root',
      why: 'a macOS only root, and every lane host in this estate is Linux',
    };
  }
  if (host !== ESTATE_SERVER) return null;
  const onMac = serverFolderOnMac(path);
  return onMac
    ? {
        machine: 'mac',
        path: onMac,
        from: 'mount',
        why: `the workspace server mounts his Mac at ${SERVER_MAC_MOUNT}`,
      }
    : null;
}

/**
 * THE ONE PLACE THE APP IS ALLOWED TO ACT ON A HINT.
 *
 * A surface that must actually read a file cannot hold an unknown, so it turns
 * one into a machine here and nowhere else. Keeping that in a single function
 * is the whole point of the unknown arm: the guess has a name, one call site
 * per surface and a test, instead of being an `if` repeated in fourteen files.
 *
 * A `root` hint is acted on, because the lane the path was seen on almost
 * certainly cannot reach it and his Mac almost certainly can. That is today's
 * behaviour and it is deliberately unmoved: DMUX's own paste writes the Mac's
 * clipboard file into a composer, so `/var/folders/...` scrolls past in lane
 * output, and clicking it must open the picture rather than ask a Linux box for
 * a macOS temp file. A blanket retirement of that rule was tried once and the
 * app's own tests refuted it.
 *
 * A `mount` hint is NOT acted on, because nothing needs to move: the seen host
 * reaches the file at the path as seen. `lib/docLocalFirst` decides at the read
 * whether his Mac's own copy is nearer, which is a question about speed and
 * freshness rather than about which machine holds the file.
 */
export function actOnHint(location: DocumentLocation): ReadableLocation {
  if (location.kind !== 'unknown') return location;
  if (location.hint.from === 'root') return { kind: 'local', path: location.hint.path };
  return {
    kind: 'remote',
    host: location.seenOn,
    path: location.path,
    ...(location.base ? { base: location.base } : {}),
  };
}



export function declaredLocation(
  path: string,
  on: ReadableLocation,
  base?: DocSourceBase,
): ReadableLocation {
  if (on.kind === 'local') return { kind: 'local', path };
  return {
    kind: 'remote',
    host: on.host,
    path,
    ...(base ? { base } : {}),
  };
}

/** A path to open and the filesystem to read it from. Readable, never unknown:
 *  a door hands its caller something to open, so any hint has been acted on by
 *  the time one of these exists. */
export type LinkTarget = ReadableLocation;

/**
 * What a click on one matched token in a terminal should open.
 *
 * `where.path` is the terminal's real starting directory on the same
 * filesystem. Null when a relative token has no base, so the caller can
 * decline to offer the link rather than build one from a guess.
 */
export function linkTarget(
  text: string,
  where: ReadableLocation,
  baseFrom: DocSourceBase['from'] = 'terminal working directory',
): LinkTarget | null {
  const resolved = rootedAgainst(text, where, baseFrom);
  if (!resolved) return null;
  /* A DOOR HANDS BACK SOMETHING TO OPEN, so any hint is acted on here rather
   * than left for the caller. `actOnHint` is the one place that decides, and
   * the reading it produces is the reading this door has always produced. */
  return actOnHint(locationForPath(resolved.path, where, resolved.base));
}

/**
 * What a record that NAMED a file and NAMED its machine points at.
 *
 * The same path resolution as {@link linkTarget}, against the same root, with
 * the same base recorded. The one difference is the machine: this one takes
 * `on` whole. An inbox delivery, a chat door and an artifact row come here.
 */
export function declaredTarget(
  text: string,
  on: ReadableLocation,
  baseFrom: DocSourceBase['from'] = 'terminal working directory',
): LinkTarget | null {
  const resolved = rootedAgainst(text, on, baseFrom);
  if (!resolved) return null;
  return declaredLocation(resolved.path, on, resolved.base);
}

/** The absolute path a token names and the base that produced it, or null when
 *  a relative token has no base to resolve against.
 *
 *  ONE COPY FOR BOTH RESOLVERS. The two differ about the machine and about
 *  nothing else, and a second copy of this is how they would come to differ
 *  about a trailing slash or a `./` prefix as well. */
function rootedAgainst(
  text: string,
  where: ReadableLocation,
  baseFrom: DocSourceBase['from'],
): { path: string; base?: DocSourceBase } | null {
  const path = resolveAgainst(text, where.path);
  if (!path) return null;
  const relative = !text.startsWith('/') && !text.startsWith('~');
  const base = relative && where.kind === 'remote'
    ? { path: normalizedRoot(where.path), from: baseFrom }
    : undefined;
  return { path, ...(base ? { base } : {}) };
}
