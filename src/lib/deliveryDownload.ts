

import { invoke } from '@tauri-apps/api/core';
import type { LinkTarget } from './termLinks';
import type { ReadableLocation } from '../types/estate';
import { revealMediaFile } from './mediaReveal';
import { forgetSavedCopy, rememberSavedCopy, savedCopyFor } from './savedCopies';
import { docKind, extensionOf, isPdfPath } from './openTarget';
import type { PdfProbe } from './doc';
import { HUB_WORDS, isHubHost } from './hub';
import { expandHome, hasNativeShell, NO_SHELL_HINT, openExternal } from './reveal';
import { fetchWhy, fetchWhyLine } from './docFetch';
import { FINDER_WORDS } from './actWords';

 

/** The words on the three buttons, verbatim from his order. */
export const DOOR_WORDS = {
  download: 'Download',
  dmux: 'View in SIMUX',
  finder: FINDER_WORDS.door,
  /** Not a door on the row: the card face's primary action for a type DMUX
   *  cannot draw, which opens it in the Mac's own app. See lib/primaryAction. */
  app: 'Open on this Mac',
} as const;

export type DoorName = keyof typeof DOOR_WORDS;

/** "Download, view in DMUX and view in Finder": the order he said them in. */
export const DOOR_ORDER: readonly DoorName[] = ['download', 'dmux', 'finder'];

/* ---- the kinds of failure, each said on the row ---- */



export type DoorFaultKind =
  | 'missing'
  | 'fence'
  | 'transport'
  | 'unsupported'
  | 'finder'
  | 'disk'
  | 'pane'
  | 'app';

/** The word the row leads a failure with. */
export const DOOR_FAULT_WORDS: Record<DoorFaultKind, string> = {
  missing: 'File missing',
  fence: 'Fence',
  transport: 'Transport',
  unsupported: 'Unsupported type',
  finder: 'Finder refused',
  disk: 'Disk',
  pane: 'No free pane',
  app: 'Needs the app',
};

/** A door's failure: the plain sentence is the message, the kind rides beside
 *  it as a property (the `mediaStep` pattern in `lib/mediaReveal`), and the
 *  core's own words, when there are any, are kept as `detail` for a tooltip. */
export interface DoorFault extends Error {
  doorFault: DoorFaultKind;
  detail?: string;
}

function doorFault(kind: DoorFaultKind, sentence: string, detail?: string): DoorFault {
  return Object.assign(new Error(sentence), { doorFault: kind }, detail ? { detail } : {});
}

export function isDoorFault(err: unknown): err is DoorFault {
  return err instanceof Error && typeof (err as Partial<DoorFault>).doorFault === 'string';
}

/** The one line a row says for a failure: the kind, then the sentence. */
export function doorFaultLine(err: DoorFault): string {
  return `${DOOR_FAULT_WORDS[err.doorFault]}: ${err.message}`;
}

/** A platform rejection with no structured answer behind it: the opener plugin
 *  or the IPC itself. Its words decide ONE thing, whether a scope refused the
 *  path, which is `lib/doc`'s own reading of the same plugins; every other
 *  rejection takes the kind of the step that made it. */
function refusal(err: unknown, kind: DoorFaultKind, sentence: string): DoorFault {
  const said = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
  return doorFault(/forbidden|not allowed|scope/i.test(said) ? 'fence' : kind, sentence, said);
}

/* ---- what the core answers ---- */

/** `fetch_remote_file`'s answer, the mirror of `dmux_pty::RemoteFetch`. */
export type RemoteFetch =
  | { kind: 'transport_missing' }
  | { kind: 'unavailable'; detail: string }
  | { kind: 'missing'; detail: string }
  | { kind: 'fenced'; detail: string }
  | { kind: 'disk'; detail: string }
  | {
    kind: 'saved'; path: string; bytes: number; archived: boolean;
    /** The source's own size and modified time (seconds), when the host gave them. */
    source_bytes?: number | null; source_mtime?: number | null;
    /** True when the core handed back the copy an earlier press made. */
    reused?: boolean;
  };

/** `copy_to_downloads`'s answer, the mirror of `reveal::LocalCopy`. */
export type LocalCopy =
  | { kind: 'saved'; path: string; bytes: number; archived: boolean }
  | { kind: 'missing'; detail: string }
  | { kind: 'fenced'; detail: string }
  | { kind: 'disk'; detail: string };

/** `delivery_probe`'s answer, the mirror of `reveal::DeliveryProbe`. */
export type DeliveryProbe =
  | { kind: 'file' }
  | { kind: 'folder' }
  | { kind: 'missing'; detail: string }
  | { kind: 'fenced'; detail: string };

/** Where a Download put the file on his Mac. */
export interface Saved {
  path: string;
  /** True when a folder came as one .tgz. */
  archived: boolean;
  /** True when this is the copy DMUX had already saved, not a new download. */
  reused?: boolean;
}

/** The file's own name, the last path segment, which is what Finder shows. */
export function deliveredName(path: string): string {
  const name = path.replace(/\/+$/, '').split('/').pop() ?? '';
  return name === '' || name === '~' ? path : name;
}

/** Which machine a sentence names. The hub is named in words, never by the
 *  ssh line its target carries. */
function whereWord(target: LinkTarget): string {
  if (target.kind === 'local') return 'your Mac';
  if (isHubHost(target.host)) return HUB_WORDS;
  return target.host === '' ? 'the server' : target.host;
}

function needsTheApp(): void {
  if (!hasNativeShell()) {
    throw doorFault('app', 'The browser preview cannot reach files. Open this in the SIMUX app.', NO_SHELL_HINT);
  }
}

/** `~` expanded on his Mac. The path API is a core call like any other, so a
 *  failure of it is the transport between the page and the core. */
async function onThisMac(path: string, name: string): Promise<string> {
  try {
    return await expandHome(path);
  } catch (err) {
    throw refusal(err, 'transport', `SIMUX could not find your home folder for ${name}.`);
  }
}

/** Is it a file or a folder on his Mac? Anything else throws its own kind. */
async function probeOnMac(path: string, name: string): Promise<'file' | 'folder'> {
  let probe: DeliveryProbe | null;
  try {
    probe = await invoke<DeliveryProbe | null>('delivery_probe', { path });
  } catch (err) {
    throw refusal(err, 'transport', `SIMUX could not ask your Mac about ${name}.`);
  }
  if (!probe) throw doorFault('transport', `SIMUX could not ask your Mac about ${name}.`);
  if (probe.kind === 'missing') {
    throw doorFault('missing', `${name} is not at ${path} on your Mac.`, probe.detail);
  }
  if (probe.kind === 'fenced') {
    throw doorFault('fence', `macOS will not let SIMUX read ${name}.`, probe.detail);
  }
  return probe.kind;
}

/** Finder on a FILE, selected in its own folder (`open -R`). */
async function revealOnThisMac(path: string, name: string): Promise<void> {
  try {
    await invoke('reveal_file', { path });
  } catch (err) {
    throw refusal(err, 'finder', `Finder would not show ${name}.`);
  }
}

/* ---- the three doors ---- */

/**
 * DOWNLOAD: the file ends up in ~/Downloads, and the answer says where.
 *
 * It does not reveal. Showing it in Finder is the third door's job, and a
 * Download that also revealed would be the old door's confusion again, one
 * press doing the thing another button is named for.
 */
export async function downloadDelivery(target: LinkTarget): Promise<Saved> {
  needsTheApp();
  const name = deliveredName(target.path);
  if (target.kind === 'local') {
    const path = await onThisMac(target.path, name);
    let copied: LocalCopy | null;
    try {
      copied = await invoke<LocalCopy | null>('copy_to_downloads', { path });
    } catch (err) {
      throw refusal(err, 'transport', `SIMUX could not ask your Mac to copy ${name}.`);
    }
    if (!copied) throw doorFault('transport', `SIMUX could not ask your Mac to copy ${name}.`);
    if (copied.kind === 'saved') return { path: copied.path, archived: copied.archived };
    if (copied.kind === 'missing') {
      throw doorFault('missing', `${name} is not at ${path} on your Mac.`, copied.detail);
    }
    if (copied.kind === 'fenced') {
      throw doorFault('fence', `SIMUX may not copy ${name} into Downloads.`, copied.detail);
    }
    throw doorFault('disk', `Your Mac would not take ${name} into Downloads.`, copied.detail);
  }
  const where = whereWord(target);
  let fetched: RemoteFetch | null;
  /* THE COPY DMUX ALREADY SAVED IS OFFERED TO THE CORE, which compares the
     source's size and modified time and the copy's own size before it streams a
     byte, so a changed source or a missing copy still downloads again. */
  const prior = savedCopyFor(target.host, target.path);
  const fetchIt = (withPrior: boolean) => invoke<RemoteFetch | null>('fetch_remote_file', withPrior && prior
    ? { host: target.host, path: target.path, prior }
    : { host: target.host, path: target.path });
  try {
    try {
      fetched = await fetchIt(true);
    } catch (err) {
      /* THE COMMAND REJECTS FOR TWO REASONS. One is a `prior` the core cannot
         read, which `savedCopyFor` screens out but a ledger written by another
         build could still carry: that entry is forgotten and the press asks
         once more without it, so it downloads fresh rather than failing on
         every press. With no prior to blame, the rejection is passed on. */
      if (!prior) throw err;
      forgetSavedCopy(target.host, target.path);
      fetched = await fetchIt(false);
    }
  } catch (err) {
    /* The other reason, and the only one left once no prior rides along: a Mac
       with no HOME to find Downloads under, which is this machine's disk and
       not the link to the other one. */
    throw refusal(err, 'disk', `SIMUX could not find your Downloads folder for ${name}.`);
  }
  if (!fetched || fetched.kind === 'transport_missing') {
    throw doorFault('transport', `This Mac has no ssh, so SIMUX cannot fetch ${name} from ${where}.`);
  }
  if (fetched.kind === 'saved') {
    if (fetched.source_bytes != null && fetched.source_mtime != null && !fetched.archived) {
      rememberSavedCopy(target.host, target.path, {
        path: fetched.path,
        bytes: fetched.bytes,
        source_bytes: fetched.source_bytes,
        source_mtime: fetched.source_mtime,
      });
    } else {
      forgetSavedCopy(target.host, target.path);
    }
    return { path: fetched.path, archived: fetched.archived, ...(fetched.reused ? { reused: true } : {}) };
  }
  if (fetched.kind === 'missing') {
    throw doorFault('missing', `${name} is not on ${where}.`, fetched.detail);
  }
  if (fetched.kind === 'fenced') {
    throw doorFault('fence', `SIMUX may not read ${name} on ${where}.`, fetched.detail);
  }
  if (fetched.kind === 'disk') {
    throw doorFault('disk', `Your Mac would not take ${name} into Downloads.`, fetched.detail);
  }
  /* A FETCH THAT STOPPED BECAUSE THE SERVER WAS BUSY, WENT QUIET OR PASSED ITS LIMIT says so in one plain line (fix 600,
     lib/docFetch); the core's own words stay as the detail. */
  const why = fetchWhy(fetched.detail);
  if (why !== null) throw doorFault('transport', fetchWhyLine(why), fetched.detail);
  throw doorFault('transport', `SIMUX could not fetch ${name} from ${where}.`, fetched.detail);
}

/** Is the file at `path` on his Mac a PDF by its bytes? Anything else throws
 *  its own kind, so the row says which before a pane is spent on it. */
async function provePdfOnMac(path: string, name: string): Promise<void> {
  let probe: PdfProbe | null;
  try {
    probe = await invoke<PdfProbe | null>('pdf_probe', { path });
  } catch (err) {
    throw refusal(err, 'transport', `SIMUX could not ask your Mac about ${name}.`);
  }
  if (!probe) throw doorFault('transport', `SIMUX could not ask your Mac about ${name}.`);
  if (probe.kind === 'pdf') return;
  if (probe.kind === 'missing') {
    throw doorFault('missing', `${name} is not at ${path} on your Mac.`, probe.detail);
  }
  if (probe.kind === 'fenced') {
    throw doorFault('fence', `macOS will not let SIMUX read ${name}.`, probe.detail);
  }
  if (probe.kind === 'unreadable') {
    throw doorFault('disk', `Your Mac could not read ${name}.`, probe.detail);
  }
  throw doorFault(
    'unsupported',
    `${name} is not a PDF inside, so SIMUX will not show it. ${FINDER_WORDS.useDoor}`,
    probe.detail,
  );
}

/** What View in DMUX opened, and the Download it had to make first, if any. */
export interface ShownInDmux {
  fetched: Saved | null;
}



export async function viewDeliveryInDmux(
  target: LinkTarget,
  open: (location: ReadableLocation) => { ok: boolean; detail?: string },
): Promise<ShownInDmux> {
  const name = deliveredName(target.path);
  const opened = (location: ReadableLocation, fetched: Saved | null): ShownInDmux => {
    const shown = open(location);
    /* THE REAL REASON, in one sentence, when the opener gave one. */
    if (!shown.ok) {
      throw doorFault('pane', shown.detail
        ? `SIMUX could not show ${name}, because ${shown.detail}.`
        : `SIMUX has no free pane to show ${name} in.`);
    }
    return { fetched };
  };
  const pdf = isPdfPath(target.path);
  if (!pdf && !docKind(target.path)) {
    throw doorFault('unsupported', `SIMUX cannot show .${extensionOf(target.path)} files. ${FINDER_WORDS.useDoor}`);
  }
  if (pdf) {
    needsTheApp();
    if (target.kind === 'local') {
      await provePdfOnMac(await onThisMac(target.path, name), name);
      return opened(target, null);
    }
    const fetched = await downloadDelivery(target);
    await provePdfOnMac(fetched.path, name);
    return opened({ kind: 'local', path: fetched.path }, fetched);
  }
  if (target.kind === 'local' && hasNativeShell()) {
    const path = await onThisMac(target.path, name);
    if (await probeOnMac(path, name) === 'folder') {
      throw doorFault('unsupported', `${name} is a folder, and SIMUX cannot show a folder. ${FINDER_WORDS.useDoor}`);
    }
  }
  return opened(target, null);
}

/** What View in Finder showed, and the Download it had to make first, if any. */
export interface ShownInFinder {
  path: string;
  fetched: Saved | null;
}



export async function viewDeliveryInFinder(
  target: LinkTarget,
): Promise<ShownInFinder> {
  needsTheApp();
  const name = deliveredName(target.path);
  if (target.kind === 'local') {
    const path = await onThisMac(target.path, name);
    if (await probeOnMac(path, name) === 'folder') {
      try {
        await openExternal(path);
      } catch (err) {
        throw refusal(err, 'finder', `Finder would not open ${name}.`);
      }
      return { path, fetched: null };
    }
    await revealOnThisMac(path, name);
    return { path, fetched: null };
  }
  const fetched = await downloadDelivery(target);
  await revealOnThisMac(fetched.path, deliveredName(fetched.path));
  return { path: fetched.path, fetched };
}

/** What a primary action opened with the Mac's own app, and the Download it
 *  had to make first, if any. */
export interface OpenedOnMac {
  path: string;
  fetched: Saved | null;
}



export async function openDeliveryOnThisMac(
  target: LinkTarget,
): Promise<OpenedOnMac> {
  needsTheApp();
  const name = deliveredName(target.path);
  const openIt = async (path: string): Promise<void> => {
    try {
      await openExternal(path);
    } catch (err) {
      throw refusal(err, 'finder', `Your Mac would not open ${name}.`);
    }
  };
  if (target.kind === 'local') {
    const path = await onThisMac(target.path, name);
    await openIt(path);
    return { path, fetched: null };
  }
  const fetched = await downloadDelivery(target);
  await openIt(fetched.path);
  return { path: fetched.path, fetched };
}

/* ---- the url row's old door, kept as it was ---- */

export interface Downloaded {
  /** Where the file is on his Mac now. */
  path: string;
  /** True when it was already there and was only revealed. */
  local: boolean;
  /** True when a folder came as one .tgz. */
  archived: boolean;
}



export async function downloadDeliveryTarget(target: LinkTarget): Promise<Downloaded> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  if (target.kind === 'local') {
    await revealMediaFile(target.path);
    return { path: target.path, local: true, archived: false };
  }
  const fetched = await downloadDelivery(target);
  await revealMediaFile(fetched.path);
  return { path: fetched.path, local: false, archived: fetched.archived };
}
