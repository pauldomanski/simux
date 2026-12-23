


import { memo } from 'react';
import { useAgentStarts } from '../../store/agentStarts';
import { dismissStart, fixedInDialog, retryStart } from '../../lib/addAgentStart';
import { seatIdFor } from '../../lib/mapping';
import Plate from '../avatar/Plate';
import css from './StartRows.module.css';

function StartRows({ projectId }: { projectId: string }) {
  const all = useAgentStarts((s) => s.starts);
  const starts = all.filter((row) => row.projectId === projectId);
  if (starts.length === 0) return null;
  return (
    <>
      {starts.map((start) => (
        <div
          key={start.key}
          className={`${css.start} ${start.state === 'failed' ? css.failed : ''}`}
          data-agent-start={start.state}
          data-agent-start-name={start.name}
          role="status"
        >
          <div className={css.head}>
            <span className={css.dot} aria-hidden="true" />
            {/* A LANE ADDED IN TWO CLICKS SHOWS ITS FACE WHILE IT STARTS (ask 031924): the face its name named, or
                the set's default face for its address when it named none. */}
            {start.face !== undefined && (
              <span className={css.face} data-agent-start-face={start.face || 'default'}>
                <Plate kind="agent" id={seatIdFor(start.lane)} size={20} preset={start.face || undefined} />
              </span>
            )}
            <span className={css.name}>{start.name}</span>
            {start.state === 'starting' && <span className={css.mark}>STARTING</span>}
            {start.state === 'failed' && (
              <button
                type="button"
                className={css.dismiss}
                aria-label={`Put away ${start.name}`}
                onClick={() => dismissStart(start.key)}
              >
                ✕
              </button>
            )}
          </div>
          {start.state === 'failed' && (
            <div className={css.body}>
              <span className={css.sentence} data-agent-start-sentence>{start.sentence}</span>
              <button
                type="button"
                className={css.retry}
                onClick={() => (start.failure && fixedInDialog(start.failure)
                  ? dismissStart(start.key, true)
                  : retryStart(start.key))}
              >
                TRY AGAIN
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/* THE PROJECT MODULE'S RENDERS ARE NOT THIS LIST'S NEWS (snappy round, 3 Oct
 * 2026). The module repaints on every lane switch and every presence tick, and
 * this list repainted with it each time though it reads its rows from its own
 * store and takes one string: six renders of a lane switch and three of a
 * presence tick, with no start in flight. Memoised, it renders when a start
 * moves or its project changes. tests/perfRenders.test.tsx pins it. */
export default memo(StartRows);
