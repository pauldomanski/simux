


import type { RequestAsk } from './requestsTypes';

/** How far the asked time may sit from the send: the list writes the send's
 *  own second for a lane message and its minute for a reply, so two minutes
 *  holds both with room, and is short enough that two messages to one lane a
 *  few minutes apart stay apart. */
export const TAKEN_IN_WINDOW_MS = 2 * 60_000;

/** The fields of an ask this file reads. A judged row passes as it is. */
export type TakenInAsk = Pick<RequestAsk, 'id' | 'askedAtMs' | 'channel' | 'owner' | 'status' | 'ref'> & {
  effective?: string;
};

/** One message he sent. */
export interface SentMessage {
  /** The lane he sent it to, by its own name (the asks list's `owner`). */
  lane: string;
  /** When he sent it, in ms; null when nothing stamped it, which matches no time. */
  at: number | null;
  /** Typed in the lane (the chat or the terminal), or a reply to a note in the inbox. */
  channel: 'pane' | 'inbox';
  /** A reply only: the note's file name, `20261005T1545Z-some-note.md`. */
  note?: string;
}

/** A `YYYYMMDDTHHMM[SS]Z` stamp in ms, or null. */
function compactStamp(stamp: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z$/.exec(stamp);
  if (m === null) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
  return Number.isFinite(at) ? at : null;
}

const near = (a: number | null, b: number | null): boolean =>
  a !== null && b !== null && Math.abs(a - b) <= TAKEN_IN_WINDOW_MS;

function removed(ask: TakenInAsk): boolean {
  return ask.status === 'removed' || ask.effective === 'removed';
}

/** What a row's ref says about this message: it names it, it names another
 *  message, or it names nothing this app can read. */
function refSays(ref: string | undefined, sent: SentMessage): 'this' | 'other' | 'unknown' {
  const value = ref?.trim() ?? '';
  if (value === '') return 'unknown';
  if (value.startsWith('pane:')) {
    const parts = value.split(':');
    const stamp = compactStamp(parts[parts.length - 1] ?? '');
    if (parts.length < 3 || stamp === null) return 'unknown';
    if (sent.channel !== 'pane') return 'other';
    return parts[1] === sent.lane && near(stamp, sent.at) ? 'this' : 'other';
  }
  const reply = /([^/:]+)-reply-(\d{8}T\d{4}Z)/.exec(value);
  if (reply === null) return 'unknown';
  if (sent.channel !== 'inbox' || sent.note === undefined) return 'other';
  const stem = sent.note.replace(/\.md$/, '');
  if (!value.includes(`${stem}-reply-`)) return 'other';
  /* THIS NOTE'S REPLY, AND THE ONE HE SENT: a note he answered twice has a
   * row per reply, each named by its own minute. */
  const from = value.indexOf(`${stem}-reply-`) + stem.length + '-reply-'.length;
  const at = compactStamp(value.slice(from, from + 14));
  return sent.at === null || near(at, sent.at) ? 'this' : 'other';
}

/** The row that records this message, or null while none does. */
export function takenInAsk<T extends TakenInAsk>(asks: readonly T[], sent: SentMessage): T | null {
  for (const ask of asks) {
    if (removed(ask)) continue;
    const says = refSays(ask.ref, sent);
    if (says === 'this') return ask;
    if (says === 'other') continue;
    if (ask.owner === sent.lane
      && (ask.channel === null || ask.channel === sent.channel)
      && near(ask.askedAtMs, sent.at)) return ask;
  }
  return null;
}

/** Is this message recorded as an ask yet? */
export function isTakenIn(asks: readonly TakenInAsk[], sent: SentMessage): boolean {
  return takenInAsk(asks, sent) !== null;
}

/** What the inbox needs of the reply file the listing carries (`row.reply`). */
export interface SentReplyFacts {
  /** The `replied:` stamp in ms, or null when it has none that reads. */
  at: number | null;
  /** The `replies:` note's file name, or null. */
  note: string | null;
   
  words: string;
}



const PATH_LINE = /^(?:~\/|\/)\S+\s*$/;

/** The reply file read for the inbox, or null when it holds no words. */
export function sentReplyFacts(file: string | undefined): SentReplyFacts | null {
  if (file === undefined) return null;
  const text = file.replace(/\r\n/g, '\n');
  let header = '';
  let body = text;
  if (text.startsWith('---\n')) {
    const close = text.indexOf('\n---\n', 3);
    if (close < 0) return null;
    header = text.slice(4, close);
    body = text.slice(close + 5);
  }
  const field = (name: string): string => new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(header)?.[1]?.trim() ?? '';
  /* `2026-10-05T15:53Z`, as the estate writes it; seconds are read when present. */
  const stamp = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?Z$/.exec(field('replied'));
  const at = stamp === null ? NaN : Date.UTC(Number(stamp[1]), Number(stamp[2]) - 1, Number(stamp[3]),
    Number(stamp[4]), Number(stamp[5]), Number(stamp[6] ?? 0));
  const words = body.split('\n').filter((line) => !PATH_LINE.test(line)).join('\n').trim();
  if (words === '') return null;
  const note = field('replies');
  return { at: Number.isFinite(at) ? at : null, note: note === '' ? null : note, words };
}
