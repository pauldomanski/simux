/* One check, install or proof, drawn the same way everywhere in setup
 * (DESIGN.md section 4, "Check rows").
 *
 * A mark, the item and its purpose, a status word in mono caps at the right,
 * the found version and path under the name, and, when the row failed or needs
 * the person, its one sentence and its one action in place. "Details" reveals
 * the command and its log. Shared by both tracks; Track 1 owns it.
 */

import { useState } from 'react';
import { CHECK_MARK_TEXT, type CheckMark, type CheckRowModel } from '../../lib/onboarding/types';
import overlay from '../dialogs/overlay.module.css';
import css from './SetupSheet.module.css';

const MARK_CLASS: Record<CheckMark | 'current', string> = {
  waiting: css.markWaiting,
  running: css.markRunning,
  ready: css.markReady,
  warning: css.markWarning,
  failed: css.markFailed,
  skipped: css.markSkipped,
  current: css.markCurrent,
};

/** The 14 px status mark. `current` is the step list's clay mark for the step
 *  the person is on. Every mark carries its text equivalent. */
export function StatusMark({ mark, label }: { mark: CheckMark | 'current'; label?: string }): JSX.Element {
  const text = label ?? (mark === 'current' ? 'Current step' : CHECK_MARK_TEXT[mark]);
  return (
    <svg
      className={`${css.markIcon} ${MARK_CLASS[mark]}`}
      viewBox="0 0 14 14"
      role="img"
      aria-label={text}
      data-mark={mark}
    >
      {mark === 'waiting' && <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {mark === 'current' && <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />}
      {mark === 'running' && (
        <path d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      )}
      {mark === 'ready' && (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          <path d="M4 7.2l2 2 4-4.4" fill="none" stroke="var(--t-panel)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {mark === 'warning' && (
        <>
          <path d="M7 1.2l6 11H1z" fill="currentColor" />
          <path d="M7 5.2v3.4M7 10.2v.2" stroke="var(--t-panel)" strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}
      {mark === 'failed' && (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          <path d="M4.6 4.6l4.8 4.8M9.4 4.6l-4.8 4.8" stroke="var(--t-panel)" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {mark === 'skipped' && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M3.2 10.8l7.6-7.6" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
    </svg>
  );
}

/** A row expands to its sentence when it failed or needs the person, or when
 *  the caller gave it a sentence to show. */
function expanded(row: CheckRowModel): boolean {
  return !!row.sentence || !!row.action;
}

export function CheckRow({ row }: { row: CheckRowModel }): JSX.Element {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <li className={css.check} data-check={row.id} data-mark={row.mark}>
      <StatusMark mark={row.mark} />
      <div className={css.checkText}>
        <span className={css.checkName}>{row.name}</span>
        <span className={css.checkPurpose}>{row.purpose}</span>
        {row.found && <span className={css.checkFound}>{row.found}</span>}
      </div>
      <span className={css.checkWord} data-check-word="">{row.word}</span>
      {expanded(row) && (
        <div className={css.checkMore}>
          {row.sentence && <p className={css.checkSentence}>{row.sentence}</p>}
          {(row.action || row.secondary || row.details) && (
            <div className={css.checkActions}>
              {row.action && (
                <button type="button" className={overlay.primary} onClick={row.action.onPress} data-check-action="">
                  {row.action.label}
                </button>
              )}
              {row.secondary && (
                <button type="button" className={overlay.cancel} onClick={row.secondary.onPress}>
                  {row.secondary.label}
                </button>
              )}
              {row.details && (
                <button
                  type="button"
                  className={css.link}
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen((open) => !open)}
                >
                  Details
                </button>
              )}
            </div>
          )}
          {row.details && detailsOpen && <pre className={css.details}>{row.details}</pre>}
        </div>
      )}
    </li>
  );
}

/** A list of check rows, in order. */
export function CheckList({ rows, label }: { rows: CheckRowModel[]; label: string }): JSX.Element {
  return (
    <ul className={css.checks} aria-label={label}>
      {rows.map((row) => <CheckRow key={row.id} row={row} />)}
    </ul>
  );
}
