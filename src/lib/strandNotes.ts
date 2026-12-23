

import { useMemo, useSyncExternalStore } from 'react';
import { onLaneChat } from './laneChatFollow';
import { canonicalHost } from './lanes';
import { closeHeldLines, heldSendReached, type HeldSend } from './heldSends';
import { closeFailedSendLines, sendsNeedingHim, subscribeQueuedMessages } from './queuedMessages';

/** `held`: an earlier run's words for a lane he is not looking at, still only in the file until that lane's box is on
 *  screen (polish wave 2 item 4). It stands until they are back in his box. */
export type StrandNoteKind = 'back' | 'taken' | 'held';
/** What a box's line may be: one of a lane's own states, a send of its own that needs him, or news of another lane. */
export type StrandLineKind = StrandNoteKind | 'sends' | 'elsewhere';
export interface StrandNote {
  kind: StrandNoteKind;
  since: number;
  copied: boolean;
  rows: readonly HeldSend[];
}

/** How long a settled note ("it had already reached it") stays on his box. */
export const STRAND_GOOD_NEWS_MS = 2 * 60_000;
/** How long "back in your box" stands: a line that stood all day would be noise. */
export const STRAND_BACK_MS = 10 * 60_000;

const notes = new Map<string, StrandNote>();
const fades = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;
function bump(): void {
  const watching = [...notes.values()].some((note) => note.rows.length > 0);
  if (watching && !stopWatching) stopWatching = onLaneChat(checkStrandTranscripts);
  if (!watching && stopWatching) { stopWatching(); stopWatching = null; }
  listeners.forEach((l) => l());
}

/** One key for a lane: its host, in the one spelling every lane map uses, and its address. */
export function strandKey(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}



export function setStrandNote(
  host: string, lane: string, kind: StrandNoteKind, copied = false, now: number = Date.now(), rows: readonly HeldSend[] = [],
): void {
  const key = strandKey(host, lane);
  const had = fades.get(key);
  if (had !== undefined) { clearTimeout(had); fades.delete(key); }
  notes.set(key, { kind, since: now, copied, rows });
  if (kind !== 'held') {
    fades.set(key, setTimeout(() => { fades.delete(key); notes.delete(key); bump(); },
      kind === 'back' ? STRAND_BACK_MS : STRAND_GOOD_NEWS_MS));
  }
  bump();
}

export function clearStrandNote(host: string, lane: string): void {
  const key = strandKey(host, lane);
  const had = fades.get(key);
  if (had !== undefined) { clearTimeout(had); fades.delete(key); }
  if (notes.delete(key)) bump();
}

/** Dismiss only the events represented by the line. Their drafts and retry actions stay put. */
export function closeStrandLine(host: string, lane: string): void {
  const note = strandNoteOf(host, lane);
  if (note) {
    if (note.rows.length) closeHeldLines(new Set(note.rows.map((row) => row.id)));
    clearStrandNote(host, lane);
  } else {
    closeFailedSendLines(host, lane);
  }
}

export function closeLitLines(keys: Iterable<string>): void {
  for (const key of keys) {
    const [host, lane] = key.split('\u0000');
    closeStrandLine(host!, lane!);
    closeFailedSendLines(host!, lane!);
  }
}

/** His box changed. Emptying it, as every send does, ends this lane's own note about words given back to it. It never
 *  ends a message that did not go in, here or on another agent: that stands until it goes, or he closes its line. */
export function strandDraftChanged(host: string, lane: string, draft: string): void {
  const note = strandNoteOf(host, lane);
  if (!draft.trim()) {
    if (note) closeStrandLine(host, lane);
  } else if (note?.kind === 'back' && note.rows.length) {
    const removed = note.rows.filter((row) => !draft.includes(row.words));
    if (!removed.length) return;
    closeHeldLines(new Set(removed.map((row) => row.id)));
    if (removed.length === note.rows.length) clearStrandNote(host, lane);
    else notes.set(strandKey(host, lane), { ...note, rows: note.rows.filter((row) => !removed.includes(row)) });
  }
}

function checkStrandTranscripts(): void {
  for (const [key, note] of notes) {
    if (!note.rows.length) continue;
    const pending = note.rows.filter((row) => !heldSendReached(row));
    if (pending.length === note.rows.length) continue;
    if (pending.length) notes.set(key, { ...note, rows: pending });
    else clearStrandNote(note.rows[0]!.host, note.rows[0]!.lane);
  }
}

export function strandNoteOf(host: string, lane: string): StrandNote | null {
  return notes.get(strandKey(host, lane)) ?? null;
}

export function subscribeStrandNotes(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The words of one line, for one lane. `count` is how many sends of his need him (Not delivered, with Send again). */
export function strandLineWords(kind: StrandLineKind, who: string | null, count = 1, copied = true): string {
  const name = who && who.trim() !== '' ? who : 'the agent';
  if (kind === 'held') {
    return `Your earlier message to ${name} may not have gone in. Open ${name} and it is back in your box.`;
  }
  if (kind === 'back') {
    return `Your earlier message to ${name} is back in your box. SIMUX restarted before it could tell whether it went in.`;
  }
  if (kind === 'taken') {
    return `Your earlier message to ${name} had already reached it.${copied ? ' SIMUX took the copy out of your box.' : ''}`;
  }
  if (kind === 'elsewhere') {
    return count === 1
      ? `A message to ${name} needs you. Open ${name}.`
      : `Messages to ${count} agents need you. Open ${name} first.`;
  }
  return count === 1
    ? `1 message to ${name} did not reach it. Press Send again under your message.`
    : `${count} messages to ${name} did not reach it. Press Send again under each message.`;
}

/** The one line a lane's box says: a stranded-words state first, else the sends that need him; null when there is none. */
export function strandLine(
  host: string, lane: string, who: string | null,
): { kind: StrandLineKind; words: string } | null {
  const note = strandNoteOf(host, lane);
  if (note) return { kind: note.kind, words: strandLineWords(note.kind, who, 1, note.copied) };
  const key = strandKey(host, lane);
  const mine = sendsNeedingHim().find((r) => strandKey(r.host, r.lane) === key);
  if (mine) return { kind: 'sends', words: strandLineWords('sends', who, mine.count) };
  return null;
}

/** The lanes whose row is lit: stranded words that still need a look or a press, or a send that needs him. */
export function strandLitKeys(): ReadonlySet<string> {
  const out = new Set<string>();
  const lit: ReadonlySet<StrandNoteKind> = new Set<StrandNoteKind>(['back', 'held']);
  for (const [key, note] of notes) if (lit.has(note.kind)) out.add(key);
  for (const r of sendsNeedingHim()) out.add(strandKey(r.host, r.lane));
  return out;
}

function subscribeBoth(listener: () => void): () => void {
  const a = subscribeStrandNotes(listener);
  const b = subscribeQueuedMessages(listener);
  return () => { a(); b(); };
}

/** The lit lanes as one string, so a render draws again only when the set moved. */
function litSnapshot(): string {
  return [...strandLitKeys()].sort().join('\n');
}

/** The keys (see {@link strandKey}) of every lane whose row is lit. */
export function useStrandLit(): ReadonlySet<string> {
  const snap = useSyncExternalStore(subscribeBoth, litSnapshot, litSnapshot);
  return useMemo(() => new Set(snap === '' ? [] : snap.split('\n')), [snap]);
}

/** One lane's line, drawn in its box. */
export function useStrandLine(host: string, lane: string, who: string | null): { kind: StrandLineKind; words: string } | null {
  const snap = useSyncExternalStore(
    subscribeBoth, () => { const l = strandLine(host, lane, who); return l ? `${l.kind}\n${l.words}` : ''; },
    () => '',
  );
  return useMemo(() => {
    if (snap === '') return null;
    const at = snap.indexOf('\n');
    return { kind: snap.slice(0, at) as StrandLineKind, words: snap.slice(at + 1) };
  }, [snap]);
}

/** Tests only. */
export function resetStrandNotesForTest(): void {
  fades.forEach((t) => clearTimeout(t));
  fades.clear();
  notes.clear();
  bump();
}
