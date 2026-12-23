/* NEEDS YOU, AT THE TOP OF THE RAIL (slim line 2 and chat frame 1b, passed 8 and 9 Oct 2026).
 *
 * The head reads NEEDS YOU with the count and OLDEST FIRST at its right, then one row per lane that needs him: the
 * project's mark, the lane's name as the list draws it (a one lane project's own name), its few words in gold, and the
 * gold dot. When nothing needs him the group stays as one quiet line in the same place, so the top never jumps.
 *
 * WHO AND IN WHAT ORDER is rail/needsYouRows.ts, the walk the jump to the next waiting lane makes. A row's press is that
 * walk's own stop: a lane held up in its pane is shown, and a lane whose note waits on him opens that note's inbox
 * beside it, as the jump does.
 */
import { memo } from 'react';
import type { Project } from '../../types/estate';
import { reportFailure } from '../../lib/alert';
import { QUEUE_STOP_TAB } from '../../lib/waitingLanes';
import { showAgent, useStore } from '../../store/useStore';
import SetGlyph from '../avatar/SetGlyph';
import { MARK_ROW_PX, ProjectMark } from './RailMarks';
import type { NeedsRow } from './needsYouRows';
import css from './EstateRail.module.css';
import { hostKey } from '../../lib/presence';
import { useLaneNames } from '../../lib/laneNames';
import { withThe } from '../../lib/theWord';

function go(row: NeedsRow): void {
  if (row.kind === 'pane' || row.address === null) {
    showAgent(row.agentId);
    return;
  }
  const opened = useStore.getState().openLaneInbox(row.address, QUEUE_STOP_TAB);
  if (!opened.ok) reportFailure(`There was nowhere to open ${withThe(row.address.lane)} inbox.`);
}

function NeedsYouBody({ rows, projects }: { rows: readonly NeedsRow[]; projects: readonly Project[] }): JSX.Element {
  const namer = useLaneNames();
  if (rows.length === 0) {
    return (
      <section className={css.needs} data-needs-you="" aria-label="Needs you">
        <div className={`${css.needsHead} ${css.needsClear}`} data-needs-none="">
          <span className={css.lastCol} aria-hidden="true"><SetGlyph name="state-done" size={14} /></span>
          <span className={css.needsClearWords}>Nothing needs you</span>
        </div>
      </section>
    );
  }
  return (
    <section className={css.needs} data-needs-you="" aria-label="Needs you">
      <div className={css.needsHead}>
        <span className={`${css.lastCol} ${css.needsGlyph}`} aria-hidden="true"><SetGlyph name="state-needs" size={14} /></span>
        <span className={css.needsLabel}>
          Needs you<b data-needs-count="">{rows.length}</b>
        </span>
        <span className={css.needsOrder}>Oldest first</span>
      </div>
      {rows.map((row) => {
        const project = projects.find((p) => p.id === row.projectId);
        const seat = project?.agents.find((a) => a.id === row.agentId);
        if (!project || !seat) return null;
        const live = project.agents.filter((a) => !a.archived);
        const lockedName = namer.locked(seat.workspace, hostKey(project));
        const name = lockedName !== null ? lockedName.name : live.length === 1 ? project.name : seat.name;
        return (
          <button
            key={row.agentId}
            type="button"
            className={css.needsRow}
            data-needs-row={row.agentId}
            aria-label={row.words ? `${name}: ${row.words}` : name}
            onClick={() => go(row)}
          >
            <ProjectMark project={project} size={MARK_ROW_PX} />
            <span className={css.needsName}>{name}</span>
            <span className={css.needsWords} data-needs-words="">{row.words}</span>
            <span className={css.needsDot} aria-hidden="true" />
          </button>
        );
      })}
    </section>
  );
}

export default memo(NeedsYouBody);
