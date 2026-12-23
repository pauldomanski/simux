


import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { useAlertMarks } from '../lib/useAlertMarks';
import { headNewCount } from '../lib/railReadings';
import { useTip } from '../lib/tips';
import type { LaneAddress } from '../lib/laneMap';
import { sweptOf } from '../lib/laneAdoptRecord';
import css from './AnswersSummons.module.css';

interface Props {
  /** The project's host-qualified lanes. */
  addresses: LaneAddress[];
}

export default function AnswersSummons({ addresses }: Props) {
  const answers = useStore((s) => s.answers);
  /* A snoozed note does not count here until it is back (lib/useAlertMarks). */
  const answerMarks = useAlertMarks();

  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  /* The seats the leave rule archived, handed to the rows' own count so the head stays their literal sum. */
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const tip = useTip();
  /* THE LITERAL SUM OF THE ROWS (Astra, 2026-09-07, section A): one seat, one
   * number, added up in row order with NO deduplication. Until this ruling the
   * summons counted a lane once however many seats shared it, and it had no
   * archive gate, so it could disagree with the badges under it in two cases
   * (two seats on one lane; an archived project's seats). Both are one reading
   * now, `lib/railReadings.headMailCount`. */
  const dispositions = useStore((s) => s.answerDispositions);
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const inboxSeen = useStore((s) => s.inboxSeen);
  

  const waiting = useMemo(
    () => headNewCount(answers, dispositions, answerMarks, snoozes, snoozeClock, inboxSeen, projects, laneMap, addresses, swept),
    [answers, dispositions, answerMarks, snoozes, snoozeClock, inboxSeen, projects, laneMap, addresses, swept],
  );

  if (waiting === 0) return null;

  return (
    <span
      className={css.summons}
      role="img"
      aria-label={`${waiting} message${waiting === 1 ? '' : 's'} waiting on you`}
      data-tip={tip(`${waiting} message${waiting === 1 ? '' : 's'} waiting on you`)}
      data-answers-summons={String(waiting)}
    >
      <span className={`mono ${css.figure}`}>{waiting}</span>
    </span>
  );
}
