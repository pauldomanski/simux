

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { countedChatRead } from './chatReads';
import { HIS_TURNS_MOST, hisTurnsFrom, type HisTurns, type TranscriptTail } from './transcriptTail';

/** The last bytes of the live transcript the reply carries: what a first read always took (lib/laneChatFollow). */
export const OPEN_TAIL_BYTES = 64 * 1024;
/** The most the whole reply may be, serialized, on the far side (crates/dmux-pty/src/doccache/transcript_open.rs). */
export const OPEN_REPLY_MOST = 128 * 1024;
/** His turns the chat draws at first (lib/laneChat `CHAT_TURNS_KEPT`), handed to the host so it walks only when the
 *  64 KB hold fewer. */
const SHOW_DEFAULT = 5;

/** One range of his newest turn the host read and padded, in the transcript a walk's `file` names. */
export interface OpenRange {
  file: number;
  from: number;
  to: number;
  bytes: Uint8Array;
}

export type ChatOpen =
  | {
    kind: 'open';
    /** The last bytes of the live transcript, padded as the chat's range read pads them. */
    tail: Extract<TranscriptTail, { kind: 'tail' }>;
    /** His turns the host's own rule found among the tail's whole lines. */
    held: number;
    /** The walk below the tail's first whole line, or null when the host did not walk (the tail held as many of his
     *  turns as the chat draws) or its walk failed (the follower walks later, as it always did). */
    walk: Extract<HisTurns, { kind: 'turns' }> | null;
    /** His newest turn's bytes, when the tail held none of his turns: his row, and the end of the turn when that lies
     *  outside the tail; empty when the host sent none. */
    ranges: OpenRange[];
    /** The reply's size as it crossed, for the history budget. */
    bytes: number;
  }
  | {
    kind: 'unavailable'; detail: string;
    /** No open can be had here at all (a preview, a core without the command, no transport). */
    lasting: boolean;
  };

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The walk the host made for an open whose tail held `held` of his turns: as many as the follower itself would ask
 *  for (lib/laneChatFollow `walkBack`). */
export function openWant(held: number, show = SHOW_DEFAULT): number {
  return Math.min(HIS_TURNS_MOST, Math.max(1, show - held) + SHOW_DEFAULT);
}

/**
 * THE OPEN'S ANSWER, READ STRICTLY (the core's `RemoteTranscriptOpen`). The tail is the chat's own range read; the walk
 * is read by the walk's own reader (lib/transcriptTail `hisTurnsFrom`); every range lies in a transcript the walk
 * names, with exactly its bytes. Only the core's own `unavailable` may pass as a fault worth asking again; anything else
 * a core or stand in answers means no open can be had here, and the follower reads as it always did.
 */
export function chatOpenFrom(raw: unknown, paths: number, show = SHOW_DEFAULT): ChatOpen {
  const answer = raw as {
    kind?: unknown; detail?: unknown; offset?: unknown; size?: unknown; base64?: unknown; held?: unknown; walk?: unknown;
    ranges?: unknown;
  } | null;
  if (answer?.kind !== 'open') {
    return {
      kind: 'unavailable',
      detail: typeof answer?.detail === 'string' ? answer.detail : 'the host did not answer with the chat',
      lasting: answer?.kind !== 'unavailable',
    };
  }
  const bad = (detail: string): ChatOpen => ({ kind: 'unavailable', detail, lasting: false });
  if (!whole(answer.offset) || !whole(answer.size) || typeof answer.base64 !== 'string' || !whole(answer.held)) {
    return bad('the host answered with a chat that cannot be');
  }
  let tailBytes: Uint8Array;
  try {
    tailBytes = fromBase64(answer.base64);
  } catch {
    return bad('the host answered with unreadable transcript bytes');
  }
  if (tailBytes.byteLength > OPEN_TAIL_BYTES || answer.offset + tailBytes.byteLength !== answer.size) {
    return bad('the host answered with a transcript range that cannot be');
  }
  let walk: Extract<HisTurns, { kind: 'turns' }> | null = null;
  if (answer.walk !== undefined && answer.walk !== null) {
    const read = hisTurnsFrom(answer.walk, paths, openWant(answer.held, show));
    if (read.kind !== 'turns') return bad('the host answered with a walk that cannot be');
    walk = read;
  }
  const ranges: OpenRange[] = [];
  if (answer.ranges !== undefined && answer.ranges !== null) {
    if (!Array.isArray(answer.ranges) || walk === null || answer.ranges.length > 2) {
      return bad('the host answered with ranges that cannot be');
    }
    const named = walk.files?.length ?? paths;
    for (const item of answer.ranges as unknown[]) {
      const r = item as { file?: unknown; from?: unknown; to?: unknown; base64?: unknown } | null;
      if (!r || !whole(r.file) || !whole(r.from) || !whole(r.to) || typeof r.base64 !== 'string' || r.file >= named
        || r.from >= r.to || r.to - r.from > OPEN_REPLY_MOST) {
        return bad('the host answered with a range that cannot be');
      }
      let bytes: Uint8Array;
      try {
        bytes = fromBase64(r.base64);
      } catch {
        return bad('the host answered with unreadable transcript bytes');
      }
      if (bytes.byteLength !== r.to - r.from) return bad('the host answered with a range of the wrong length');
      ranges.push({ file: r.file, from: r.from, to: r.to, bytes });
    }
  }
  let size = 0;
  try { size = JSON.stringify(raw).length; } catch { size = 0; }
  return {
    kind: 'open',
    tail: { kind: 'tail', offset: answer.offset, size: answer.size, bytes: tailBytes },
    held: answer.held,
    walk,
    ranges,
    bytes: size,
  };
}

/**
 * ONE TRIP FOR A LANE'S CHAT: the last 64 KB of `paths[0]`, the walk for his turns below them (the live transcript, then
 * the lane's earlier sessions it is handed and those it lists itself) and his newest turn's bytes, in one reply. `show`
 * is how many of his turns the chat draws, so the host walks only when the tail holds fewer. Never throws.
 */
export async function readChatOpen(
  host: string, home: string, paths: readonly string[], show = SHOW_DEFAULT,
): Promise<ChatOpen> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'there is no estate link in this preview', lasting: true };
  let raw: unknown;
  try {
    raw = await countedChatRead(() => invoke('transcript_open', { host, home, paths: [...paths], show }));
  } catch (error) {
    /* An older core has no such command: the follower reads as it always did. */
    return { kind: 'unavailable', detail: error instanceof Error ? error.message : String(error), lasting: true };
  }
  return chatOpenFrom(raw, paths.length, show);
}
