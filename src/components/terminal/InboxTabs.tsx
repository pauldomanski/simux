


import { useMemo, type JSX } from 'react';
import { useStore } from '../../store/useStore';
import type { LaneAddress } from '../../lib/laneMap';
import { laneInboxCount, laneInboxDone } from '../../lib/laneInboxList';
import { useLaneNames } from '../../lib/laneNames';
import css from './InboxTabs.module.css';

/** THE DONE KEY BESIDE INBOX (tile 4 of the nine screens, passed 8 Oct 2026 at 03:53Z: "Inbox 4, Done 12"). It is the
 *  lane's archive under a word and a count: the press shows and hides the notes he has filed, the act the archive
 *  icon at the row's end already does, and the count is every note of this lane that is finished. Not a tab: the
 *  filed notes join the list under the open ones, so Inbox stays the tab he is on. */
export interface DoneKey {
  open: boolean;
  onToggle: () => void;
}

export default function InboxTabs({ address, done }: { address: LaneAddress; done?: DoneKey }): JSX.Element {
  const namer = useLaneNames();
  const answers = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const setTab = useStore((s) => s.setAnswersTab);
  const open = useMemo(
    () => laneInboxCount(answers, marks, snoozes, snoozeClock, address),
    [answers, marks, snoozes, snoozeClock, address],
  );
  const filed = useMemo(() => laneInboxDone(answers, marks, address), [answers, marks, address]);
  return (
    <div className={css.tabs} role="tablist" aria-label={`${namer.words(address.lane, address.lane, address.host)} inbox`} data-inbox-tabs="">
      <button
        type="button"
        role="tab"
        className={`${css.tab} ${css.on}`}
        aria-selected
        data-inbox-tab="inbox"
        data-inbox-tab-count={String(open)}
        onClick={() => setTab('inbox')}
      >
        Inbox
        <b className={`mono ${css.n}`}>{open}</b>
      </button>
      {done && (
        <button
          type="button"
          className={`${css.tab} ${done.open ? css.on : ''}`}
          aria-pressed={done.open}
          aria-label={`${done.open ? 'Hide' : 'Show'} ${filed === 1 ? '1 filed note' : `${filed} filed notes`}`}
          data-inbox-done={String(filed)}
          onClick={done.onToggle}
        >
          Done
          <b className={`mono ${css.n}`}>{filed}</b>
        </button>
      )}
    </div>
  );
}



export function InboxCount({ count }: { count: number }): JSX.Element {
  return (
    <div className={css.tabs} data-answers-inbox-tab="">
      <span className={`${css.tab} ${css.on} ${css.still}`} data-answers-inbox-count={String(count)}>
        Inbox
        <b className={`mono ${css.n}`}>{count}</b>
      </span>
    </div>
  );
}
