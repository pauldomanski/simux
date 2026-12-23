


import { invoke } from '@tauri-apps/api/core';
import { stat } from '@tauri-apps/plugin-fs';
import { loadDoc, type DocLoad } from './doc';
import type { ReadableLocation } from '../types/estate';
import { serverFolderOnMac } from './lanes';
import type { DocKind } from './openTarget';
import { expandHome, hasNativeShell } from './reveal';



export const LOCAL_COPY_NOTE = 'read straight from the folder on your Mac';

/** WHAT THE PANE'S BAR SAYS when the host could not be asked which copy is
 *  newer and the document came off this Mac anyway. It names the situation and
 *  the date of the copy he is looking at, because that is the whole of what he
 *  needs to judge it. */
export function unaskedCopyNote(at: Date): string {
  return `the server could not be asked, so this is the copy on your Mac from ${plainly(at)}`;
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** One date and time, in the plainest spelling there is: `26 Aug 2026 at 17:04`,
 *  in this machine's own timezone, which is the one he reads a clock in. */
function plainly(at: Date): string {
  const day = at.getDate();
  const month = MONTHS[at.getMonth()] ?? '';
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `${day} ${month} ${at.getFullYear()} at ${clock}`;
}

/**
 * The far side's stamp as whole milliseconds, out of its own spelling.
 *
 * FROM THE STRING, NOT FROM THE NUMBER, and the reason is exactness. `stat`
 * prints `1775808712.507384000`; read as a float and multiplied by a thousand
 * that lands on 1775808712506.9998, and a floor of it would hand the Mac's copy
 * a millisecond it did not earn. The digits are taken as they were written
 * instead, and cut at the thousandth exactly as the platform cuts this side's.
 *
 * `coarse` is a far side that printed no fraction at all, which is every BSD
 * `stat`. Its file changed somewhere inside that second and it cannot say
 * where.
 */
function remoteMilliseconds(mtime: string): { ms: number; coarse: boolean } | null {
  const read = /^(\d+)(?:\.(\d*))?$/.exec(mtime.trim());
  if (read === null) return null;
  const seconds = Number(read[1]);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const fraction = read[2] ?? '';
  const thousandths = Number(`${fraction}000`.slice(0, 3));
  if (!Number.isFinite(thousandths)) return null;
  return { ms: seconds * 1000 + thousandths, coarse: fraction === '' };
}

/**
 * Is the Mac's copy provably at or newer than the host's?
 *
 * NO GRACE. The platform hands this side whole milliseconds, truncated from
 * whatever the disk holds, so the host's stamp is cut the same way and the two
 * are compared as they stand. The same file on both sides therefore compares
 * equal and the Mac wins; a host copy a millisecond newer wins instead.
 *
 * A COARSE STAMP PROVES LESS, so it is asked for more. A far side that says
 * only `1775808712` may have changed at any point inside that second, and a Mac
 * copy stamped inside the same second is not provably at or newer than it. It
 * has to be at or past the end of that second, which is the only reading of
 * that stamp that proves anything.
 */
function macIsProvablyAtOrNewer(localMs: number, mtime: string): boolean {
  if (!Number.isFinite(localMs)) return false;
  const remote = remoteMilliseconds(mtime);
  if (remote === null) return false;
  const bar = remote.coarse ? remote.ms + 1000 : remote.ms;
  return Math.floor(localMs) >= bar;
}

/** What the core answers about one file's time and size. */
type RawStamp =
  | { kind: 'stamp'; mtime: string; seconds: number; size: number }
  | { kind: 'unavailable'; detail?: string }
  | { kind: 'transportMissing' };

/**
 * The Mac path this door's file also lives at, or null when this estate cannot
 * prove there is one.
 *
 * Pure: nothing here touches a disk, so the answer is the same on a machine the
 * file is not on. Null for a door that already reads off this Mac, for a path
 * outside the mounted folder, and for anything the mount does not map.
 */
export function localTruthPath(location: ReadableLocation): string | null {
  /* LOCAL IS THIS MAC ALREADY. `loadDoc` reads a local path straight off the
   * disk, so there is nothing here to improve and nothing to say on the bar. */
  if (location.kind === 'local') return null;
  const mac = serverFolderOnMac(location.path);
  return mac || null;
}

/** What the local read decided, for a caller that wants the reason as well as
 *  the answer. `reason` is for a test and for this file's own record; nothing
 *  on the surface prints it. */
export interface LocalFirstChoice {
  macPath: string;
  /* OPTIONAL, because the ordinary reading says nothing. See the proved branch
   * in `localFirstChoice`: only a reading the estate could NOT check announces
   * itself. */
  note?: string;
  reason: 'the Mac copy is provably at or newer than the host copy' | 'the host could not be asked';
}

/**
 * Should this door read off the Mac, and from where?
 *
 * Null means read it the way the door already reads it. Never throws.
 */
export async function localFirstChoice(
  location: ReadableLocation,
): Promise<LocalFirstChoice | null> {
  if (!hasNativeShell()) return null;
  const macPath = localTruthPath(location);
  if (macPath === null) return null;

  /* IS IT ACTUALLY THERE. The mount maps the NAME; only a stat says the file
   * is on this disk. A missing local copy is the ordinary remote read, with no
   * sentence about it, because nothing went wrong. */
  let localAt: Date;
  try {
    const found = await stat(await expandHome(macPath));
    if (!found.isFile || found.mtime === null) return null;
    localAt = found.mtime;
  } catch {
    return null;
  }

  /* THE HOST COULD NOT BE ASKED, AND THE FILE IS STILL RIGHT HERE. The mount is
   * what named this file, the tunnel being down is exactly when the server
   * cannot answer about it, and the only other outcome available is a refusal
   * with no document in it at all. So he gets the document, and the bar says in
   * as many words that the server was not asked and what date this copy
   * carries. That is the pinned shape of this branch: never a silent maybe. */
  const unasked: LocalFirstChoice = {
    macPath,
    note: unaskedCopyNote(localAt),
    reason: 'the host could not be asked',
  };

  let raw: RawStamp;
  try {
    raw = await invoke<RawStamp>('doc_stamp', {
      host: location.kind === 'remote' ? location.host : '',
      path: location.path,
    });
  } catch {
    return unasked;
  }
  if (raw.kind !== 'stamp') return unasked;
  if (!macIsProvablyAtOrNewer(localAt.getTime(), raw.mtime)) {
    /* NOT PROVEN IS THE HOST'S. A fast wrong document is worse than a slow
     * right one, so the door reads what it always read. */
    return null;
  }
  return {
    macPath,
    

    note: undefined,
    reason: 'the Mac copy is provably at or newer than the host copy',
  };
}

/**
 * Read a door's document off this Mac when the estate can prove it is here and
 * current, or answer null so the caller reads it the way it always did.
 *
 * A LOCAL READ THAT FAILS IS ALSO NULL. The point of this file is speed, and
 * the file that is on the far side is still on the far side: nothing here may
 * turn a document that would have opened into a plaque.
 */
export async function loadDocLocalFirst(
  location: ReadableLocation,
  kind: DocKind,
): Promise<{ load: DocLoad; note?: string } | null> {
  const choice = await localFirstChoice(location);
  if (choice === null) return null;
  const load = await loadDoc({ kind: 'local', path: choice.macPath }, kind);
  if (load.kind === 'failed') return null;
  return { load, note: choice.note };
}
