/**
 * THE PHONE'S CLEARS, FOLDED (the webview half of ask 7b4002).
 *
 * Its own module, not a part of `lib/inboxMarks`, on purpose: `lib/answers` runs code at load (it asks the core
 * which instance this is), and `lib/inboxMarks` is imported by modules that must stay quiet at load, so it takes
 * only a type from answers and this module takes the values.
 */
import {
  answerId, dispositionOf, markCleared, rowHost, unclear, type AnswerMarks, type AnswerRowRead,
} from './answers';
import { inboxMarkDigest } from './inboxMarks';



/** One note's disposition after the phone's word, or the same when it does not apply. */
export function foldPhoneDisposition(
  current: ReturnType<typeof dispositionOf>,
  row: Pick<AnswerRowRead, 'body' | 'asked' | 'phoneMark'>,
): ReturnType<typeof dispositionOf> {
  const word = row.phoneMark;
  if (word === undefined) return current;
  if (word.digest !== inboxMarkDigest(row)) return current;
  if (word.mark === 'cleared') return 'cleared';
  return current === 'cleared' ? 'read' : current;
}

/** The marks after folding every listed row's phone word; the same object when nothing moved. */
export function foldPhoneMarks(marks: AnswerMarks, rows: readonly AnswerRowRead[]): AnswerMarks {
  let next = marks;
  for (const row of rows) {
    if (row.phoneMark === undefined) continue;
    const id = answerId(row.lane, row.file, rowHost(row));
    const before = dispositionOf(next, id);
    const after = foldPhoneDisposition(before, row);
    if (after === before) continue;
    next = after === 'cleared' ? markCleared(next, id) : unclear(next, id);
  }
  return next;
}
