


import { useEffect, useMemo, useRef } from 'react';
import {
  answerGroups, arrivals, feedRows, groupCleared, groupFilings, groupFinished, groupIds,
  groupRead, laneRows, notifies, rowHost, struckAnswers,
  type AnswerGroup, type AnswerMarks, type AnswerRowRead,
} from './answers';
import { isAsk } from './ask';
import { agentAsking, laneAttention, paneAsking } from './attention';
import {
  laneAddressArchived, laneAddressKey, normalizeLaneAddress, sameLaneAddress, type LaneAddress,
} from './laneMap';
import { sweptOf } from './laneAdoptRecord';
import { hostKey } from './presence';
import { useStore, type State } from '../store/useStore';
import { useAlertMarks } from './useAlertMarks';
import { paneKind } from '../types/estate';
import { laneInboxInView } from '../components/AnswersBadge';

/** How many spoken-for ids one lane's memory holds before it is rebuilt from
 *  the live listing. `AnswersBadge`'s own bound, kept because it is the same
 *  memory over the same fifty-row listing: everything dropped from the listing
 *  is already unreachable, so a rebuild cannot re-announce anything. */
const OPENED_MEMORY_MAX = 500;

/** Is this filed answer a form he is being asked to fill in? Read off the
 *  note's own bytes, which ride with the listing; a note too large to travel
 *  carries no body and is judged as the ordinary message it looks like from
 *  here, which is the honest answer rather than a read this module cannot make. */
export function groupAsks(group: AnswerGroup): boolean {
  return groupFilings(group).some((row) => isAsk(row.body));
}

/**
 * IS THIS ANSWER WAITING ON HIM? The two rungs of the rule in the header, in
 * the order they were ruled.
 *
 * An ASK waits until it is FILED. Anything else waits until it is READ, and
 * only if it was allowed to interrupt him in the first place.
 */
export function groupWaits(group: AnswerGroup, marks: AnswerMarks): boolean {
  if (groupAsks(group)) return !groupCleared(marks, group);
  return !groupRead(marks, group) && notifies(group);
}

/** The default list's live groups. Read supersession from every supplied lane
 *  row first: even a cleared or quiet replacement retires its predecessor. */
function liveGroups(rows: readonly AnswerRowRead[], marks: AnswerMarks): AnswerGroup[] {
  const struck = struckAnswers(rows);
  return answerGroups(rows).filter(
    (group) => !groupFinished(marks, group, struck) && notifies(group),
  );
}

/**
 * EVERYTHING WAITING IN ONE LANE'S INBOX, by filing identity.
 *
 * IDENTITIES AND NEVER A NUMBER, which is `lib/answers`' own arrival law: a
 * count going up is not an event, and a count going down and back up as one ssh
 * drops is not two events. The pane opens for an id this surface has never seen.
 */
export function waitingIds(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): string[] {
  return groupIds(liveGroups(rows, marks).filter((group) => groupWaits(group, marks)));
}

/**
 * EVERYTHING STILL LIVE IN AN INBOX.
 *
 * Read is not removed. A group remains live until it is cleared or superseded,
 * while a report was never inbox work. Finished groups are archive history and
 * never keep an inbox open, even when the current drawing shows ARCHIVE.
 */
export function liveInboxIds(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): string[] {
  return groupIds(liveGroups(rows, marks));
}



const lastSeen = new Map<string, { scope: string; live: boolean }>();
const LAST_SEEN_MAX = 64;

/** IS HE IN A REVIEW OF ONE OF THIS INBOX'S NOTES, IN THE INBOX'S OWN SEAT? The tab on screen in
 *  the seat he is on holds an eval pane (`Pane.evalOf`, opened by `openEvalTab`) whose note is in
 *  this inbox's lane, or in any lane for the whole inbox. Read when the inbox leaves the screen. */
function reviewOfInboxInFront(s: State, seat: string, address: LaneAddress | null): boolean {
  if (s.agent !== seat) return false;
  const session = s.sessions[seat];
  const tab = session?.tabs[session.active];
  return tab?.panes.some((pane) => paneKind(pane) === 'eval' && pane.evalOf !== undefined
    && (address === null
      || sameLaneAddress({ host: pane.evalOf.host, lane: pane.evalOf.lane }, address))) ?? false;
}

/** Tests only. */
export function resetInboxAutoCloseMemoryForTest(): void {
  lastSeen.clear();
}



export function useInboxAutoClose(paneIndex: number, departing: boolean): void {
  const answers = useStore((s) => s.answers);
  const marks = useStore((s) => s.answerDispositions);
  /* THIS PANE'S OWN LANE (`Pane.inboxLane`, 8 Oct 2026), so the close answers
   * only to this inbox's messages and never to the lane another seat's inbox
   * shows; a pane that carries none reads the app wide scope. */
  const addressRaw = useStore((s) => {
    const session = s.sessions[s.agent];
    const pane = session?.tabs[session.active]?.panes[paneIndex];
    return pane && pane.inboxLane !== undefined ? pane.inboxLane : s.answersLane;
  });
  const address = useMemo(() => normalizeLaneAddress(addressRaw), [addressRaw]);
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  /* The seats the leave rule archived: a destroyed lane's waiting note keeps this inbox open as a live lane's does. */
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const closePane = useStore((s) => s.closePane);
  const paneId = useStore((s) => {
    const session = s.sessions[s.agent];
    return session?.tabs[session.active]?.panes[paneIndex]?.id ?? '';
  });

  const live = useMemo(() => {
    if (answers.kind !== 'read') return null;
    const scoped = laneRows(feedRows(answers), address).filter((row) => !laneAddressArchived(
      projects,
      laneMap,
      { host: rowHost(row), lane: row.lane },
      swept,
    ));
    return liveInboxIds(scoped, marks).length > 0;
  }, [answers, marks, address, projects, laneMap, swept]);
  const scope = `${paneId}\u0000${address === null ? '' : laneAddressKey(address)}`;
  const previous = useRef<{ scope: string; live: boolean } | null>(null);
  const closePending = useRef(false);
  useEffect(() => {
    /* The seat this inbox stands in, read while it is on screen: by the time
     * it leaves, the store may already name the lane he clicked. */
    const seat = useStore.getState().agent;
    return () => {
      const held = previous.current;
      if (held === null || paneId === '') return;
      if (!reviewOfInboxInFront(useStore.getState(), seat, address)) {
        lastSeen.delete(paneId);
        return;
      }
      if (lastSeen.size >= LAST_SEEN_MAX) lastSeen.clear();
      lastSeen.set(paneId, { ...held });
    };
  }, [paneId, address]);

  useEffect(() => {
    if (live === null) return;
    const before = previous.current;
    if (before === null || before.scope !== scope) {
      const held = before === null ? lastSeen.get(paneId) : undefined;
      if (before === null) lastSeen.delete(paneId);
      previous.current = { scope, live };
      closePending.current = false;
      if (held !== undefined && held.scope === scope && held.live && !live) {
        /* He left for a review of one of its notes with something live and came back to
         * nothing: the transition happened in front of him, in the review, and it is the same
         * transition. Every other way out kept no memory (`lastSeen`). */
        closePending.current = true;
      } else {
        return;
      }
    }

    if (before !== null && before.scope === scope) {
      if (live) closePending.current = false;
      else if (before.live && laneInboxInView(useStore.getState(), address)) closePending.current = true;
    }
    previous.current = { scope, live };
    if (!closePending.current || departing) return;

    const state = useStore.getState();
    const session = state.sessions[state.agent];
    const tab = session?.tabs[session.active];
    const pane = tab?.panes[paneIndex];
    closePending.current = false;
    if (!pane || pane.id !== paneId || paneKind(pane) !== 'answers') return;
    if (!laneInboxInView(state, address)) return;
    closePane(paneIndex);
  }, [address, closePane, departing, live, paneId, paneIndex, scope]);
}

/** The seat on screen, in the three fields every reading below needs. */
export interface OnScreenSeat {
  agentId: string;
  /** The seat's workspace, which is the lane an inbox and a marker are both
   *  keyed by. The same name `AnswersBadge` counts under. */
  lane: string;
  /** Its project's host. Blank is the workspace server, which is the only host
   *  that writes markers; `laneAttention` refuses any other. */
  host: string;
}

/**
 * THE LANE'S OWN QUESTION, AS ONE IDENTITY, or null when it is not asking.
 *
 * `seq` IS THE IDENTITY AND THE NUMBER IS NEVER READ AS ONE. The marker is
 * monotonic per lane, so a lane re-notified about the same held-up screen keeps
 * its seq and opens nothing twice; a second question is a second seq. A flash
 * standing on this app's own pane scan carries no marker and therefore no seq,
 * so it is spoken for as `scan`, exactly as the Dock's bounce ledger does it.
 *
 * THE PREFIX CANNOT COLLIDE WITH AN ANSWER'S ID. `lib/answers.answerId` joins a
 * host, a lane and a file name; nothing it mints begins with this word followed
 * by a NUL.
 */
export function askMarkId(seat: OnScreenSeat | null): string | null {
  if (seat === null) return null;
  if (!agentAsking(seat.agentId)) return null;
  const marker = laneAttention(seat.lane, seat.host);
  

  if (marker !== null && marker.askKind === 'idle') return null;
  return `mark\u0000${seat.host}\u0000${seat.lane}\u0000${marker?.seq ?? 'scan'}`;
}

/**
 * KEEP THE LANE ON SCREEN SHOWING WHAT IS WAITING IN IT, for as long as this
 * window is up.
 *
 * Mounted once, in `MainApp`, beside the estate-wide watchers: it is a reading
 * of one store's feed and there must be exactly one of it. A second copy would
 * hold a second memory and the two would open the pane twice for one message.
 *
 * THE SURFACE IS NOT GATED and that is deliberate. The console stays mounted
 * under every other project surface (`ProjectSurfaceHost`), so a message landing
 * while he is reading a chat opens the inbox in the console he will come back
 * to, which is his ruling exactly: already open there waiting.
 */
export function useInboxAutoOpen(): void {
  const answers = useStore((s) => s.answers);
  /* A snoozed note opens nothing until it is back, and a quiet one back from a
   * snooze opens nothing at all (lib/useAlertMarks). */
  const marks = useAlertMarks();
  /* `projects` IS A NEW ARRAY ON EVERY `setStatus`, so this subscription fires
   * whenever any seat anywhere goes busy or idle. It costs one lookup and one
   * memoised reading, and it is what keeps the lane name right through a rename,
   * an archive and a seat's arrival. */
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  /* The seats the leave rule archived: a destroyed lane was not put away by him (lib/laneMap `laneArchived`). */
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const agentId = useStore((s) => s.agent);
  /* WHICH TAB OF THAT SEAT IS ON SCREEN, BY ITS OWN IDENTITY and never by its
   * slot. `Tab.id` is minted once and rides every gesture that keeps the tab,
   * so this string changes when and only when he is looking at a different tab.
   *
   * AN INDEX WAS WRONG IN BOTH DIRECTIONS, which an independent read of
   * 2026-08-26 proved twice over. Closing the active tab slides a DIFFERENT tab
   * into the same slot, so the number did not move and the mail waiting in the
   * tab he was now looking at stayed shut. And a drag in the tab strip moves the
   * SAME tab to another slot, so the number moved and the pane he had just
   * closed sprang open again with nothing new behind it.
   *
   * IT IS A STRING AND NOT THE SESSION. `sessions` is a new object on every pty
   * id, every split and every pane kind, so subscribing to it would wake this
   * hook on its own writes; a selector that answers one id compares by value. */
  const tabId = useStore((s) => {
    const session = s.sessions[s.agent];
    return session?.tabs[session.active]?.id ?? null;
  });
  /* THE MARKER FEED'S OWN TICK. It moves on every sweep that lands, which is
   * the only signal a marker changed; `useAskSignal` watches the same number for
   * the same reason. */
  const attentionVersion = useStore((s) => s.attentionVersion);

  /** The seat on screen. The lane is its workspace, which is the name both the
   *  inbox and the marker feed are keyed by: a mark that says one and a pane
   *  that opens the other is the defect. */
  const seat = useMemo<OnScreenSeat | null>(() => {
    for (const project of projects) {
      for (const candidate of project.agents) {
        if (candidate.id === agentId) {
          return { agentId, lane: candidate.workspace, host: hostKey(project) };
        }
      }
    }
    return null;
  }, [projects, agentId]);
  

  const away = useMemo(
    () => (seat !== null && laneAddressArchived(projects, laneMap, seat, swept)),
    [projects, laneMap, seat, swept],
  );

  /** What is waiting in the lane's INBOX. A feed that could not answer brings no
   *  rows, so an absence contributes nothing rather than forgetting anything. */
  const noteIds = useMemo(
    () => (seat === null || away ? [] : waitingIds(laneRows(feedRows(answers), seat), marks)),
    [answers, marks, seat, away],
  );

  /** What the lane is asking on its own screen, or nothing.
   *
   *  THE VERSION IS A DEPENDENCY AND NOT AN INPUT. `askMarkId` reads the feed off
   *  the store, which no memo can watch; the tick is what says the reading is
   *  worth taking again. An archived lane is left out here as well, because his
   *  ruling was about the lane and not about one of its two voices. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const markId = useMemo(
    () => (away ? null : askMarkId(seat)),
    [seat, away, attentionVersion],
  );

  const ids = useMemo(
    () => (markId === null ? noteIds : [markId, ...noteIds]),
    [markId, noteIds],
  );

  /** What this surface has already opened the inbox for, and where it was
   *  standing when it did. A different lane or a different tab is a different
   *  screen he has just arrived at, so both empty it. */
  const opened = useRef<{ at: string; ids: Set<string> }>({ at: '', ids: new Set() });

  useEffect(() => {
    if (seat === null || tabId === null) return;
    /* THE SCREEN HE IS LOOKING AT: which lane, and which tab of it. Both halves
     * are identities rather than places, so nothing that merely renumbers a tab
     * can read as an arrival and nothing that swaps one under him can read as a
     * stay. */
    const at = `${seat.host}\u0000${seat.lane}\u0000${tabId}`;
    const arrived = opened.current.at !== at;
    if (arrived) opened.current = { at, ids: new Set() };

    /* THE SELECTED TAB PICKS THE LANDING SURFACE. A pane whose own scan proves
     * a live dialog is the exact place the flash points to, so it wins over an
     * inbox card and over the lane marker that describes the same dialog. The
     * note ids stay unspoken while it is live. When the dialog clears, this
     * effect runs again and the still waiting inbox card opens normally. */
    const state = useStore.getState();
    const session = state.sessions[state.agent];
    const tab = session?.tabs[session.active];
    const dialogPane = tab?.panes.findIndex(
      (pane) => paneKind(pane) === 'terminal' && paneAsking(pane.ptyId),
    ) ?? -1;
    if (dialogPane >= 0) {
      if (arrived) state.focusPane(dialogPane);
      if (markId !== null) opened.current.ids.add(markId);
      return;
    }

    

    const dialogWaitingElsewhere = session?.tabs.some((candidate) =>
      candidate.panes.some(
        (pane) => paneKind(pane) === 'terminal' && paneAsking(pane.ptyId),
      )) ?? false;
    if (dialogWaitingElsewhere) return;

    

    if (markId !== null) opened.current.ids.add(markId);
    const fresh = arrivals(opened.current.ids, noteIds);
    if (fresh.length === 0) return;

    const landed = useStore.getState().autoOpenLaneInbox({ host: seat.host, lane: seat.lane });
    /* `nowhere` IS THE ONE ENDING THAT IS NOT SPOKEN FOR. It means there is no
     * seat and no tab yet - the app between its boot and its first hydrate - and
     * burning this lane's messages on it would leave the pane shut for the rest
     * of the session over a race. Every other ending is final: `full` is his own
     * three terminals and DMUX does not close one of those for a message, and a
     * pane appearing minutes later because a slot came free would be a surprise
     * nobody asked for. The count mark still carries all of it. */
    if (landed === 'nowhere') return;
    for (const id of ids) opened.current.ids.add(id);
    if (opened.current.ids.size > OPENED_MEMORY_MAX) opened.current = { at, ids: new Set(ids) };
  }, [seat, tabId, ids, attentionVersion]);
}
