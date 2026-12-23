/* The bounded reader for one CLI session transcript.
 *
 * A session JSONL has no document ceiling and its tool results can be large.
 * Chat follows its append only edge through one core command that returns at
 * most 256 KB from a requested byte offset. Nothing in this file falls back
 * to read_doc, because that would turn a beat into a whole transcript read.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { countedChatRead } from './chatReads';

export const TRANSCRIPT_TAIL_BYTES = 256 * 1024;

interface RawTranscriptTail {
  kind: 'transportMissing' | 'unavailable' | 'tail';
  detail?: string;
  offset?: number;
  size?: number;
  base64?: string;
}

export type TranscriptTail =
  | { kind: 'tail'; offset: number; size: number; bytes: Uint8Array }
  | { kind: 'unavailable'; detail: string };

/** The CLI's project slug, byte for byte with `tr -c A-Za-z0-9 -`. */
export function transcriptSlug(cwd: string): string {
  return Array.from(new TextEncoder().encode(cwd), (byte) => (
    (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
      ? String.fromCharCode(byte)
      : '-'
  )).join('');
}

/** The exact transcript path below a seat home. */
export function sessionTranscriptPath(home: string, cwd: string, session: string): string | null {
  const held = home.trim().replace(/\/+$/, '');
  if (!held.startsWith('/') || !cwd || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(session)) {
    return null;
  }
  return `${held}/projects/${transcriptSlug(cwd)}/${session}.jsonl`;
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The most of his turns one walk names (crates/dmux-pty/src/doccache.rs `HIS_TURNS_MOST`). */
export const HIS_TURNS_MOST = 50;
/** The most transcripts one walk is handed: the live one and the dock's earlier sessions (doccache.rs). Since ship BT
 *  the walk lists the lane's folder itself past the last one it was handed, so these only start it. */
export const HIS_TURNS_PATHS_MOST = 16;

/** Where one turn of his lies in one of the transcripts a walk was handed (doccache.rs `HisTurnAt`). */
export interface HisTurnAt {
  /** Which transcript: 0 the live one, then the earlier sessions in the order they were handed. */
  file: number;
  /** The first byte of his row, and the byte after its line. */
  start: number;
  rowEnd: number;
  /** The byte the chat's next turn opens at, or the byte the walk was asked to stay below when his turn runs on past it. */
  end: number;
  /** Whether the lane's run had ended at `end`, as the chat's own scan would hold it there. */
  ended: boolean;
  /** The row's own time, as the transcript wrote it. */
  at: string | null;
  

  words?: string;
}

 
export const HIS_WORDS_MOST = 2000;

/** Where a walk that ran out of its budget stopped (doccache.rs `HisTurnsCursor`): the next walk begins in
 *  `files[file]` below `before`, and his newest turn there may run on to `bound`. */
export interface HisTurnsCursor { file: number; before: number; bound: number }

export type HisTurns =
  | {
    kind: 'turns'; turns: HisTurnAt[]; more: boolean;
    /** The size of the answer as it crossed, for the history budget. */
    bytes: number;
    /** Every transcript a turn's `file` names: the paths handed, then the sessions the walk listed in the lane's folder
     *  itself (ship BT). Null from a core or stand in that names none: then the paths handed. */
    files: string[] | null;
    /** Where a walk that ran out of its byte or time budget stopped, so the next one goes on from there. */
    cursor: HisTurnsCursor | null;
    /** The bytes it walked on the host. */
    walked: number;
  }
  | {
    kind: 'unavailable'; detail: string;
    /** No walk can be had here at all (a preview, a core without the command, no transport): read the ranges back. */
    lasting: boolean;
  };

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;



export async function readHisTurns(
  host: string,
  home: string,
  paths: readonly string[],
  from: number,
  before: number | null,
  want: number,
  bound: number | null = null,
): Promise<HisTurns> {
  return walkHisTurns(host, home, paths, from, before, want, bound, false);
}



export async function readHisWords(
  host: string,
  home: string,
  paths: readonly string[],
  from: number,
  before: number | null,
  want: number,
  bound: number | null = null,
): Promise<HisTurns> {
  return walkHisTurns(host, home, paths, from, before, want, bound, true);
}

async function walkHisTurns(
  host: string,
  home: string,
  paths: readonly string[],
  from: number,
  before: number | null,
  want: number,
  bound: number | null,
  words: boolean,
): Promise<HisTurns> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'there is no estate link in this preview', lasting: true };
  let raw: unknown;
  try {
    const ask = () => invoke('transcript_his_turns', {
      host, home, paths: [...paths], from, before, want, ...(bound !== null ? { bound } : {}), ...(words ? { words: true } : {}),
    });
    raw = await (words ? ask() : countedChatRead(ask));
  } catch (error) {
    /* An older core has no such command: the chat reads its ranges back as it always did. */
    return { kind: 'unavailable', detail: error instanceof Error ? error.message : String(error), lasting: true };
  }
  return hisTurnsFrom(raw, paths.length, want);
}

/**
 * THE WALK'S ANSWER, READ STRICTLY (the core's `RemoteHisTurns`): every turn in one of the `paths` it was handed, its row
 * inside its turn, never more than `want` of them. Only the core's own `unavailable` is a fault that may pass (a link
 * that dropped, a walk that ran out of time), so the follower asks again; any other answer (no transport, or a core or
 * stand in that does not know the command and answers something else) means no walk can be had here, and the chat reads
 * its ranges back as it always did.
 */
export function hisTurnsFrom(raw: unknown, paths: number, want: number): HisTurns {
  const answer = raw as {
    kind?: unknown; detail?: unknown; turns?: unknown; more?: unknown; files?: unknown; cursor?: unknown; walked?: unknown;
  } | null;
  if (answer?.kind !== 'turns' || !Array.isArray(answer.turns) || typeof answer.more !== 'boolean') {
    return {
      kind: 'unavailable',
      detail: typeof answer?.detail === 'string' ? answer.detail : 'the host did not answer with his turns',
      lasting: answer?.kind !== 'unavailable' && answer?.kind !== 'turns',
    };
  }
  /* The sessions it listed itself come after the paths handed; the core proved each a CLI session beside the live one. */
  let files: string[] | null = null;
  if (answer.files !== undefined && answer.files !== null) {
    if (!Array.isArray(answer.files) || answer.files.length < paths || !answer.files.every((f) => typeof f === 'string' && f !== '')) {
      return { kind: 'unavailable', detail: 'the host answered with sessions that cannot be', lasting: false };
    }
    files = [...answer.files] as string[];
  }
  const named = files?.length ?? paths;
  const turns: HisTurnAt[] = [];
  for (const item of answer.turns as unknown[]) {
    const t = item as Partial<HisTurnAt> | null;
    if (!t || !whole(t.file) || !whole(t.start) || !whole(t.rowEnd) || !whole(t.end) || typeof t.ended !== 'boolean'
      || (t.at !== null && typeof t.at !== 'string') || t.file >= named || t.start >= t.rowEnd || t.rowEnd > t.end
      || (t.words !== undefined && (typeof t.words !== 'string' || t.words.length > HIS_WORDS_MOST))) {
      return { kind: 'unavailable', detail: 'the host answered with a turn that cannot be', lasting: false };
    }
    turns.push({
      file: t.file, start: t.start, rowEnd: t.rowEnd, end: t.end, ended: t.ended, at: t.at ?? null,
      ...(t.words !== undefined ? { words: t.words } : {}),
    });
  }
  if (turns.length > want) return { kind: 'unavailable', detail: 'the host named more turns than were asked for', lasting: false };
  let cursor: HisTurnsCursor | null = null;
  if (answer.cursor !== undefined && answer.cursor !== null) {
    const c = answer.cursor as Partial<HisTurnsCursor>;
    if (!whole(c.file) || !whole(c.before) || !whole(c.bound) || c.file >= named || c.before > c.bound || !answer.more) {
      return { kind: 'unavailable', detail: 'the host answered with a place to go on from that cannot be', lasting: false };
    }
    cursor = { file: c.file, before: c.before, bound: c.bound };
  }
  const walked = whole(answer.walked) ? answer.walked : 0;
  return { kind: 'turns', turns, more: answer.more, bytes: JSON.stringify(raw).length, files, cursor, walked };
}

/** One bounded range. Never throws, because a follower missing one beat keeps
 * its cursor and asks again rather than turning a read fault into chat prose. */
export async function readTranscriptTail(
  host: string,
  home: string,
  path: string,
  from: number | null,
  limit = TRANSCRIPT_TAIL_BYTES,
  pad = false,
): Promise<TranscriptTail> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'there is no estate link in this preview' };
  let raw: RawTranscriptTail;
  try {
    /* A chat read: eval media waits behind it (lib/chatReads). */
    raw = await countedChatRead(() => invoke<RawTranscriptTail>('transcript_tail', {
      host,
      home,
      path,
      from,
      limit,
      /* Only the lane chat follower asks for the padded range (request copies and tool result pictures come back as
       * spaces of the same length, so no byte offset moves). Every other reader sends no field at all. */
      ...(pad ? { pad: true } : {}),
    }));
  } catch (error) {
    return {
      kind: 'unavailable',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  if (!raw || raw.kind !== 'tail'
    || typeof raw.offset !== 'number' || !Number.isSafeInteger(raw.offset) || raw.offset < 0
    || typeof raw.size !== 'number' || !Number.isSafeInteger(raw.size) || raw.size < 0
    || typeof raw.base64 !== 'string') {
    return {
      kind: 'unavailable',
      detail: raw?.detail ?? 'the host did not answer with a transcript range',
    };
  }
  try {
    const bytes = fromBase64(raw.base64);
    if (bytes.byteLength > limit) {
      return { kind: 'unavailable', detail: 'the host answered with an oversized transcript range' };
    }
    return { kind: 'tail', offset: raw.offset, size: raw.size, bytes };
  } catch {
    return { kind: 'unavailable', detail: 'the host answered with unreadable transcript bytes' };
  }
}
