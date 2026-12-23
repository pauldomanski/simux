

import { answerGroups, rowHost, rowSupersedes, supersedesList, type AnswerRowRead } from './answers';
import { pinKey, type PinNote } from './notePin';

/** The most links a chain is followed through, so a loop the filers made can never hold the reader. */
const CHAIN_MOST = 50;

/** THE NEWEST VERSION OF EACH PINNED NOTE THAT HAS ONE, by the pin's key; a pin whose note is its own newest is absent. */
export function newerVersions(rows: readonly AnswerRowRead[], pins: readonly (PinNote & { question?: string })[]): Map<string, PinNote> {
  const out = new Map<string, PinNote>();
  if (pins.length === 0 || rows.length === 0) return out;
  const noteOf = (row: AnswerRowRead): PinNote => ({ host: rowHost(row), lane: row.lane, file: row.file });
  /* Each listed note's own answer's newest filing (the head its earlier versions fold under). */
  const headOf = new Map<string, PinNote>();
  for (const group of answerGroups(rows)) {
    const head = noteOf(group.head);
    for (const row of group.repeats) headOf.set(pinKey(noteOf(row)), head);
  }
  /* Each note a newer one names on its supersedes line, the newest naming it first (the listing is newest first). */
  const replacedBy = new Map<string, PinNote>();
  for (const row of rows) {
    for (const target of supersedesList(rowSupersedes(row))) {
      if (target === row.file) continue;
      const key = pinKey({ host: rowHost(row), lane: row.lane, file: target });
      if (!replacedBy.has(key)) replacedBy.set(key, noteOf(row));
    }
  }
  /* A NOTE WHOSE FILE HAS LEFT THE LISTING is still found by its answer: the newest listed filing on its box, lane and
   * question line, the line its pin kept (lib/notePin `notePinQuestions`). */
  const listed = new Set(rows.map((row) => pinKey(noteOf(row))));
  const newestOn = (pin: PinNote & { question?: string }): PinNote | undefined => {
    if (pin.question === undefined || listed.has(pinKey(pin))) return undefined;
    const row = rows.find((one) => rowHost(one) === pin.host && one.lane === pin.lane && one.question === pin.question);
    return row === undefined ? undefined : noteOf(row);
  };
  for (const pin of pins) {
    let now: PinNote = newestOn(pin) ?? pin;
    const seen = new Set<string>([pinKey(pin), pinKey(now)]);
    for (let i = 0; i < CHAIN_MOST; i += 1) {
      const next = replacedBy.get(pinKey(now)) ?? headOf.get(pinKey(now));
      if (next === undefined || seen.has(pinKey(next))) break;
      seen.add(pinKey(next));
      now = next;
    }
    if (pinKey(now) !== pinKey(pin)) out.set(pinKey(pin), now);
  }
  return out;
}
