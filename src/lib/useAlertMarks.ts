/**
 * THE MARKS EVERY ALERT READS, AS A HOOK: the badges, the mail drop, the
 * summons and the inbox that opens by itself. `lib/inboxWaiting.alertMarks`
 * owns the rule (a snoozed note reads as filed, a quiet note back from a snooze
 * reads as read); this only reads the store and keeps the answer's identity
 * between renders, so a memo downstream moves only when the answer does.
 */

import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { feedRows, type AnswerMarks } from './answers';
import { alertMarks } from './inboxWaiting';

export function useAlertMarks(): AnswerMarks {
  const answers = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  const snoozes = useStore((s) => s.answerSnoozes);
  const clock = useStore((s) => s.snoozeClock);
  const quiet = useStore((s) => s.lanesQuiet);
  return useMemo(
    () => alertMarks(feedRows(answers), marks, snoozes, clock, quiet),
    [answers, marks, snoozes, clock, quiet],
  );
}
