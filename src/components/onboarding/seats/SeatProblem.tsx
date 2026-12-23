/* A failure on a seats screen: what happened in one plain sentence, and the one
 * action that fixes or retries it (DESIGN.md principle 5). A second action is
 * drawn only where the design names two (the wrong account). Focus moves to the
 * action when the failure appears (DESIGN.md section 4, accessibility). */

import { useEffect, useRef } from 'react';
import { StatusMark } from '../CheckRow';
import overlay from '../../dialogs/overlay.module.css';
import css from './Seats.module.css';

export interface ProblemAction {
  label: string;
  onPress: () => void;
}

export interface Problem {
  sentence: string;
  action?: ProblemAction;
  secondary?: ProblemAction;
  /** A notice the sign in survives (the browser didn't open): a warning
   *  mark rather than a failure. */
  warning?: boolean;
}

export function SeatProblem({ problem }: { problem: Problem }): JSX.Element {
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    action.current?.focus();
  }, [problem.sentence]);
  return (
    <div className={css.problem} role="alert" data-seat-problem="">
      <p className={css.problemSentence}>
        <StatusMark mark={problem.warning ? 'warning' : 'failed'} />
        <span data-problem-sentence="">{problem.sentence}</span>
      </p>
      {(problem.action || problem.secondary) && (
        <div className={css.actions}>
          {problem.action && (
            <button
              ref={action}
              type="button"
              className={overlay.primary}
              onClick={problem.action.onPress}
              data-problem-action=""
            >
              {problem.action.label}
            </button>
          )}
          {problem.secondary && (
            <button type="button" className={overlay.cancel} onClick={problem.secondary.onPress}>
              {problem.secondary.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
