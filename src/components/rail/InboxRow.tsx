

import { useMemo } from 'react';
import { useStore } from '../../store/useStore';
import { useInboxSplit, useWaitingList } from '../../lib/inboxSharesLive';
import { unhousedMark } from '../../lib/inboxShares';
import { topBarInboxCount } from '../../lib/inboxWaiting';
import { HQ_WORDS, hqChosen, letHqGo, openHq, useHqStanding } from '../../lib/hq';
import { useHqGistHold } from '../../lib/hqGistFeed';
import { useTip } from '../../lib/tips';
import { HqMark } from '../hq/HqMark';
import { OneDot } from './RailMarks';
import css from './EstateRail.module.css';

/** The row's picture: a project head's 22 points, so it stands in the heads' column. */
const HQ_ROW_MARK_PX = 22;

export default function InboxRow(): JSX.Element {
  useHqGistHold();
  const tip = useTip();
  const waiting = useWaitingList();
  const read = useStore((s) => s.answers.kind === 'read');
  const count = useMemo(() => (read ? topBarInboxCount(waiting) : null), [read, waiting]);
  /* THE SHARE NO ROW HOLDS (lib/inboxShares `unhousedMark`, polish audit F7): notes from a lane in no live project are in
   * the figure above and light no head or agent row, so this row wears their gold dot. */
  const split = useInboxSplit();
  const unhoused = useMemo(() => (read ? unhousedMark(split) : null), [read, split]);
  /* Chosen only after its own press, while the column shows everyone (lib/hq `hqChosen`). */
  const chosen = useStore(hqChosen);
  /* A SECOND PRESS LETS HQ GO only while the wall stands. With something the inbox opened standing over it, a press on the
   * left side leaves what is open and lands on HQ (the page's flow: "A press on the left side leaves whatever is open and
   * goes there"), so it opens HQ again rather than letting it go under the note. */
  const standing = useHqStanding();
  return (
    <div className={css.inboxRow}>
      <button
        type="button"
        className={css.inboxKey}
        data-all-inbox=""
        data-hq-row=""
        aria-pressed={chosen}
        aria-label={unhoused === null ? HQ_WORDS.row(count) : `${HQ_WORDS.row(count)}. Some are from agents in no project`}
        data-tip={tip(HQ_WORDS.tip)}
        onClick={(event) => { if (chosen && standing) letHqGo(); else openHq(event.detail === 0); }}
      >
        <span className={css.inboxGlyph} aria-hidden="true"><HqMark size={HQ_ROW_MARK_PX} /></span>
        <span className={css.inboxWord}>{HQ_WORDS.name}</span>
        {unhoused !== null && (
          <span data-hq-row-dot={unhoused} aria-hidden="true"><OneDot tone={unhoused} motion="row" /></span>
        )}
        {count !== null && count > 0 && <span className={css.inboxCount} data-all-inbox-count="">{count}</span>}
      </button>
    </div>
  );
}
