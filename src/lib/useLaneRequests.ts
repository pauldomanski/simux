


import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import { dropMovedNudges } from './nudge';
import type { AnswersFeed } from './answers';
import type { LaneMapFeed } from './laneMap';
import { requestsFeedState, requestsView } from './requests';
import { useRequestsFeed, type RequestsFeed } from './requestsFeed';
import type { RequestsView } from './requestsTypes';
import type { Project } from '../types/estate';

/** The judgement moves on the minute, never on every draw. */
const MINUTE_MS = 60_000;

interface Judged {
  feed: RequestsFeed;
  minute: number;
  projects: readonly Project[];
  laneMap: LaneMapFeed;
  answers: AnswersFeed;
  view: RequestsView;
}

let last: Judged | null = null;

/** The judged view for these inputs, reusing the last one when nothing moved. */
export function judgedRequests(
  feed: RequestsFeed,
  now: number,
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  answers: AnswersFeed,
): RequestsView {
  const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS;
  if (last !== null && last.feed === feed && last.minute === minute && last.projects === projects
    && last.laneMap === laneMap && last.answers === answers) {
    return last.view;
  }
  const view = requestsView(requestsFeedState(feed), minute, { projects, laneMap, answers });
  last = { feed, minute, projects, laneMap, answers, view };
  return view;
}

/** The judged view of every request, current on the shared read. */
export function useRequestsView(enabled: boolean): RequestsView {
  const feed = useRequestsFeed(enabled);
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  const answers = useStore((s) => s.answers);
  const view = judgedRequests(feed, Date.now(), projects, laneMap, answers);
  /* A QUEUED NUDGE WHOSE ASK HAS MOVED IS DROPPED rather than typed: the line
   * it waits with names a stamp of no movement that is no longer true. Moved
   * here from the top bar's cluster with the requests door; every reader runs
   * it on the same view and the second run finds nothing left to drop. */
  useEffect(() => {
    if (enabled && view.state === 'read') dropMovedNudges(view.asks);
  }, [enabled, view]);
  return view;
}
