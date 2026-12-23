


import { useEffect, useMemo, useRef, useState } from 'react';
import { laneNeedsYou, laneNeedsYouAsks } from '../lib/requestsQueue';
import { askSeenKey, isAskSeenKey } from '../lib/inboxSeen';
import { useRequestsView } from '../lib/useLaneRequests';
import { inboxPaneLane, seatInboxOpen, showAgent, useStore, type State } from '../store/useStore';
import { useAlertMarks } from '../lib/useAlertMarks';
import {
  arrivals, feedRows, groupIds, laneRows, notifyingGroups, rowHost, type AnswerMarks, type AnswersFeed,
} from '../lib/answers';
import { seatMailCount, seatNewCount } from '../lib/railReadings';
import { laneInboxCount, laneInboxNews } from '../lib/laneInboxList';
import {
  laneAddressArchived, laneAddressKey, normalizeLaneAddress, sameLaneAddress, seatForAddress, type LaneAddress,
  type LaneMapFeed,
} from '../lib/laneMap';
import { sweptOf, type SweptLanes } from '../lib/laneAdoptRecord';
import { reportFailure } from '../lib/alert';
import { noteBoot } from '../lib/bootJournal';
import { hostKey } from '../lib/presence';
import type { RequestView } from '../lib/requestsTypes';
import { paneKind, type Project, type Tab } from '../types/estate';
import { useLaneNames } from '../lib/laneNames';
import css from './AnswersBadge.module.css';
import { useTip } from '../lib/tips';
import { isPublicEdition } from '../lib/edition';
import { withThe } from '../lib/theWord';

interface Props {
  address: LaneAddress;
  /** The seat whose row this is, for the open state; else the seat the
   *  rail gives this lane. */
  agentId?: string;
  /** The row this tray sits on is pointed at or holds keyboard focus. The row
   *  owns that fact (rail/AgentRow.tsx); absent means it is not. */
  pointed?: boolean;
  /** The row's pointer reading behind `pointed`, for the journal line only. */
  pointer?: RowPointer;
}

/** What a lane's row knows about its inbox. Four of these draw the tray; the
 *  last two are handed over so the rule says, in this one place, that they do
 *  not. */
export interface TrayNeed {
  /** The answers on this lane's inbox list he has not read. */
  unread: number;
  /** The requests in this lane that wait on him. */
  needsYou: number;
  /** This lane's inbox is open in the tab he is looking at now. */
  inView: boolean;
  /** Its row is pointed at or holds keyboard focus. */
  pointed: boolean;
  

  open: boolean;
  /** The open notes in its inbox, read or not: the number the Inbox tab shows.
   *  Notes he has read draw nothing by themselves. */
  openNotes: number;
}



export function trayShown({ unread, inView, open, pointed }: TrayNeed): boolean {
  return inView || open || pointed || unread > 0;
}



export function laneInboxOpen(s: State, address: LaneAddress, agentId?: string): boolean {
  const seat = agentId ?? seatForAddress(s.projects, address)?.id ?? '';
  return seatInboxOpen(s, seat, address);
}

/** IS THIS LANE'S INBOX IN FRONT OF HIM? The tab he is on, in the seat he is on,
 *  holds an inbox, and that inbox shows this lane (`inboxPaneLane`); null asks
 *  for the whole inbox. The auto close reads it too (8 Oct 2026): an inbox
 *  closes by itself only while it is in front of him (lib/inboxAutoOpen). */
export function laneInboxInView(s: State, address: LaneAddress | null): boolean {
  const sess = s.sessions[s.agent];
  const tab = sess?.tabs[sess.active];
  return tab?.panes.some((pane) => paneKind(pane) === 'answers'
    && sameLaneAddress(inboxPaneLane(s, pane), address)) ?? false;
}



export type InboxPress = 'open' | 'forward' | 'close';

export function inboxPressAct(open: boolean, inView: boolean): InboxPress {
  if (inView) return 'close';
  return open ? 'forward' : 'open';
}

/** THE DOOR'S WORDS, the badge's own since 1 Oct 2026, now keyed on what the press will do: Close only when it will
 *  close, else Open. A press that brings an inbox forward opens it in front of him, so it is never called a close. The
 *  badge adds its count to the open words; the header's key is never counted. */
export function inboxDoorWords(laneWord: string, press: InboxPress): string {
  return press === 'close' ? `Close ${withThe(laneWord)} inbox` : `Open ${withThe(laneWord)} inbox`;
}

/** WHERE THIS LANE'S OPEN INBOX STANDS, the seat and the tab, or null when it is not open. Read the way the store's
 *  close reads it (`closeLaneInbox`): the lane's own seat first, else the seat he is on; in a seat, the tab on screen
 *  first, else the first tab that holds it. The same two seats {@link laneInboxOpen} reads, so an inbox that reads as
 *  open always has a place. */
export function laneInboxPlace(s: State, address: LaneAddress, agentId?: string): { seat: string; tab: number } | null {
  const holds = (t: Tab): boolean => t.panes.some((pane) => paneKind(pane) === 'answers'
    && sameLaneAddress(inboxPaneLane(s, pane), address));
  const own = agentId ?? seatForAddress(s.projects, address)?.id ?? null;
  for (const seat of own === null || own === s.agent ? [s.agent] : [own, s.agent]) {
    const sess = s.sessions[seat];
    if (!sess) continue;
    const front = sess.tabs[sess.active];
    const tab = front !== undefined && holds(front) ? sess.active : sess.tabs.findIndex(holds);
    if (tab >= 0) return { seat, tab };
  }
  return null;
}

/** BRING THIS LANE'S OPEN INBOX FORWARD, and close nothing: walk to its seat when he is on another (the press is a
 *  navigation, ruled 23 Aug 2026), select the tab that holds it, and give it the keyboard as an open does. Built from
 *  the store's own acts (`showAgent`, `selectTab`, `focusPane`); the seat is selected first because `selectTab` acts on
 *  the seat he is on. Answers whether the inbox is now in front of him; false sends the press on to an open. */
export function bringLaneInboxForward(address: LaneAddress, agentId?: string): boolean {
  const place = laneInboxPlace(useStore.getState(), address, agentId);
  if (place === null) return false;
  if (useStore.getState().agent !== place.seat) showAgent(place.seat);
  const s = useStore.getState();
  const sess = s.sessions[s.agent];
  if (s.agent !== place.seat || !sess) return false;
  if (sess.active !== place.tab) s.selectTab(place.tab);
  const now = useStore.getState();
  const front = now.sessions[now.agent];
  const pane = front?.tabs[front.active]?.panes.findIndex((p) => paneKind(p) === 'answers'
    && sameLaneAddress(inboxPaneLane(now, p), address)) ?? -1;
  if (pane < 0) return false;
  now.focusPane(pane);
  return true;
}



export function pressLaneInbox(address: LaneAddress, laneWord: string, agentId?: string): void {
  const s = useStore.getState();
  const press = inboxPressAct(laneInboxOpen(s, address, agentId), laneInboxInView(s, address));
  if (press === 'close' && s.closeLaneInbox(address)) return;
  if (press === 'forward' && bringLaneInboxForward(address, agentId)) return;
  const opened = useStore.getState().openLaneInbox(address, 'inbox');
  if (!opened.ok) reportFailure(`There was nowhere to open ${withThe(laneWord)} inbox.`);
}

/** What a lane's new dot is read from: the store's feeds and the one shared requests read. */
export interface DotReadings {
  answers: AnswersFeed;
  /** The alert marks (lib/useAlertMarks): a snoozed note is off the dot until it is back. */
  marks: AnswerMarks;
  asks: readonly RequestView[];
  projects: readonly Project[];
  laneMap: LaneMapFeed;
  swept: SweptLanes;
}

/** EVERY KEY ONE LANE'S NEW DOT STANDS ON (lib/inboxSeen): the filing ids of its notes that may interrupt him and the
 *  requests in it that wait on him (`askSeenKey`). A lane he has put away brings none, as it brings no count. Moved
 *  here out of the badge's body (11 Oct 2026) so the inbox pane records the very keys the badge did, now that the
 *  tray leaves the rail rows and the inbox itself keeps the memory. */
export function laneDotKeys(r: DotReadings, address: LaneAddress): string[] {
  if (laneAddressArchived(r.projects, r.laneMap, address, r.swept)) return [];
  const ids = groupIds(notifyingGroups(laneRows(feedRows(r.answers), address), r.marks));
  const seatId = seatForAddress(r.projects, address)?.id ?? null;
  const asks = laneNeedsYouAsks(r.asks, address, seatId).map((ask) => askSeenKey(ask.id));
  return [...ids, ...asks];
}

/** THE KEYS AN INBOX STANDS ON: its lane's ({@link laneDotKeys}), or for the whole inbox every lane's, which is every
 *  lane a seat on the rail carries and every lane that filed a note, each once. */
export function inboxDotKeys(r: DotReadings, scope: LaneAddress | null): string[] {
  if (scope !== null) return laneDotKeys(r, scope);
  const lanes = new Map<string, LaneAddress>();
  for (const project of r.projects) {
    for (const agent of project.agents) {
      if (agent.workspace.trim() === '') continue;
      const address = { host: hostKey(project), lane: agent.workspace };
      lanes.set(laneAddressKey(address), address);
    }
  }
  for (const row of feedRows(r.answers)) {
    const address = { host: rowHost(row), lane: row.lane };
    const key = laneAddressKey(address);
    if (!lanes.has(key)) lanes.set(key, address);
  }
  const keys = new Set<string>();
  for (const address of lanes.values()) for (const key of laneDotKeys(r, address)) keys.add(key);
  return [...keys];
}



export function InboxSeenWhileInView({ paneIndex, scope }: { paneIndex: number; scope: LaneAddress | null }): null {
  const panel = paneIndex < 0;
  const inView = useStore((s) => {
    if (panel) return s.stageProto.inboxPanel;
    const sess = s.sessions[s.agent];
    const pane = sess?.tabs[sess.active]?.panes[paneIndex];
    return pane !== undefined && paneKind(pane) === 'answers' && sameLaneAddress(inboxPaneLane(s, pane), scope);
  });
  const answers = useStore((s) => s.answers);
  const marks = useAlertMarks();
  const requests = useRequestsView(!isPublicEdition());
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const seeInbox = useStore((s) => s.seeInbox);
  const keys = useMemo(() => {
    if (!inView) return [];
    const all = inboxDotKeys({ answers, marks, asks: requests.asks, projects, laneMap, swept }, scope);
    return panel ? all.filter(isAskSeenKey) : all;
  }, [inView, panel, answers, marks, requests.asks, projects, laneMap, swept, scope]);
  useEffect(() => {
    if (keys.length > 0) seeInbox(keys);
  }, [keys, seeInbox]);
  return null;
}

/** WHAT A ROW KNOWS ABOUT THE POINTER AND THE KEYBOARD, for its tray's fourth
 *  reason (`pointed`). The row keeps it (rail/AgentRow.tsx); the rule is here,
 *  beside `trayShown`, and pure, so it is tested without a rail. */
export interface RowPointer {
  /** The pointer is on the row, and it arrived there since the inbox last closed. */
  hovered: boolean;
  /** Keyboard focus is in the row, and it arrived there from outside the row
   *  since the inbox last closed. */
  focused: boolean;
  /** The pointer that was on the row when its inbox closed has not left it yet. */
  spent: boolean;
}

/** What the row tells the rule. `focus` and `blur` are the row's own focus
 *  events, which bubble up from the tray inside it. */
export type RowPointerEvent =
  | { kind: 'enter' }
  | { kind: 'leave' }
  | { kind: 'focus'; fromOutside: boolean; keyboard: boolean }
  | { kind: 'blur'; leavesRow: boolean }
  | { kind: 'inboxClosed' };

/** A row with no pointer on it and no keyboard focus in it. */
export const POINTER_AT_REST: RowPointer = { hovered: false, focused: false, spent: false };



export function rowPointer(state: RowPointer, event: RowPointerEvent): RowPointer {
  switch (event.kind) {
    case 'enter':
      return state.spent || state.hovered ? state : { ...state, hovered: true };
    case 'leave':
      return !state.hovered && !state.spent ? state : { ...state, hovered: false, spent: false };
    case 'focus':
      return state.focused || !event.fromOutside || !event.keyboard ? state : { ...state, focused: true };
    case 'blur':
      return !state.focused || !event.leavesRow ? state : { ...state, focused: false };
    case 'inboxClosed': {
      const spent = state.spent || state.hovered;
      if (!state.hovered && !state.focused && spent === state.spent) return state;
      return { hovered: false, focused: false, spent };
    }
  }
}

/** The fourth reason `trayShown` reads. */
export function rowPointed(state: RowPointer): boolean {
  return state.hovered || state.focused;
}



const trayWhyLast = new Map<string, string>();
const trayWhyCount = new Map<string, number>();
export const TRAY_WHY_MAX = 120;

export interface TrayWhy extends TrayNeed {
  lane: string;
  dot: boolean;
  away: boolean;
  shown: boolean;
  /** The headline count the tray speaks: unread notes plus waiting requests. */
  fresh: number;
  answersLane: string;
  pointer?: RowPointer;
}

/** The line's words, or the short state when the tray is not a quiet one. Pure. */
export function trayWhyWords(w: TrayWhy): string {
  if (!w.shown) return `${w.lane} hidden`;
  if (w.dot) return `${w.lane} dot`;
  const p = w.pointer;
  const hand = p ? ` hovered=${p.hovered} focused=${p.focused} spent=${p.spent}` : '';
  return `${w.lane} drawn inView=${w.inView} pointed=${w.pointed}${hand} open=${w.open}`
    + ` listedUnread=${w.unread} needsYou=${w.needsYou} fresh=${w.fresh} openNotes=${w.openNotes}`
    + ` away=${w.away} answersLane=${w.answersLane || 'all'}`;
}

/** Writes the line when it changed and the tray is, or just was, drawn with no
 *  dot. Returns whether a line was written. */
export function noteTrayWhy(w: TrayWhy): boolean {
  const words = trayWhyWords(w);
  const last = trayWhyLast.get(w.lane);
  if (last === words) return false;
  const quiet = w.shown && !w.dot;
  const wasQuiet = last !== undefined && last.startsWith(`${w.lane} drawn `);
  trayWhyLast.set(w.lane, words);
  if (!quiet && !wasQuiet) return false;
  const written = trayWhyCount.get(w.lane) ?? 0;
  if (written >= TRAY_WHY_MAX) return false;
  trayWhyCount.set(w.lane, written + 1);
  noteBoot('tray-why', words);
  return true;
}

export function resetTrayWhyForTest(): void {
  trayWhyLast.clear();
  trayWhyCount.clear();
}

/** How many spoken-for ids one mark's session memory holds before it is rebuilt
 *  from the live listing. Ten listings' worth. */
const ARRIVAL_MEMORY_MAX = 500;

export default function AnswersBadge({ address, agentId, pointed = false, pointer }: Props) {
  const lane = address.lane;
  const namer = useLaneNames();
  const laneWord = namer.words(lane, lane, address.host);
  const addressKey = laneAddressKey(address);
  /* Native tooltips, through the one preference switch. `title` only: every
   * aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const answers = useStore((s) => s.answers);
  /* A snoozed note does not count here until it is back (lib/useAlertMarks). */
  const answerMarks = useAlertMarks();
  

  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  /* THE SEATS THE LEAVE RULE ARCHIVED (the adopt record's swept list, one array until it changes). The lane of such
   * a seat was destroyed by the estate, not put away by him, so its row keeps its mark and its count as a live
   * lane's does (lib/laneMap `laneArchived`, 10 Oct 2026). */
  const swept = useStore((s) => sweptOf(s.laneAdopt));

  /** Is this one of the lanes he has put away? The whole ladder, so a lane whose
   *  seat's workspace is not its own name is placed as surely as one whose is. */
  const away = useMemo(
    () => laneAddressArchived(projects, laneMap, address, swept),
    [projects, laneMap, address, swept],
  );
  /* THE OPEN STATE: an inbox that shows this lane stands in its seat or in
   * the seat he is on (`seatInboxOpen`). Each inbox pane says which lane it
   * shows, so an inbox that shows another lane is not this lane's. A boolean,
   * so the row repaints only when it flips. */
  const open = useStore((s) => laneInboxOpen(s, address, agentId));
  /* IN FRONT OF HIM: the tab he is on, in the seat he is on, holds an inbox,
   * and that inbox shows this lane; this is the one place this lane's inbox
   * is truly in view. `open` above draws the tray as well, for an
   * inbox behind another tab or in a seat he left (5 Oct 2026), and sets how a
   * drawn tray looks and what its press does. */
  const inView = useStore((s) => laneInboxInView(s, address));
  

  const requests = useRequestsView(!isPublicEdition());
  const seatId = useMemo(() => seatForAddress(projects, address)?.id ?? null, [projects, address]);
  const needsYou = useMemo(
    () => (away ? 0 : laneNeedsYou(requests.asks, address, seatId)),
    [requests.asks, address, seatId, away],
  );
  /* THE NUMBER COUNTS ANSWERS, NOT FILES, and only the ones allowed to speak.
   * `notifyCount` collapses repeat filings of one answer and drops the quiet
   * ones, so this figure is the number of rows the inbox will show him when he
   * presses it. AN ARCHIVED LANE BRINGS NO ROWS AT ALL, which takes it out of
   * the count, out of the ids and out of the flip in one place rather than
   * three: see the header. */
  const rows = useMemo(
    () => (away ? [] : laneRows(feedRows(answers), address)),
    [answers, address, away],
  );
  /* THE ONE READING, shared with the head's summons (lib/railReadings): the
     head sums exactly this number over its rows, so the two cannot disagree. */
  const unread = useMemo(
    () => seatMailCount(answers, answerMarks, projects, laneMap, address, swept),
    [answers, answerMarks, projects, laneMap, address, swept],
  );
  /* THE OPEN NOTES, READ OR NOT: the number this lane's Inbox tab shows, from
   * the same function with the same five readings (terminal/InboxTabs.tsx).
   * From 13:27 to 20:27 (SAST) on 2 Oct 2026 it drew the tray, which kept a
   * tray on every lane whose notes he had read and not archived; it is handed
   * to `trayShown` now only so the rule names it as drawing nothing. A lane he
   * has put away brings none, as it brings no rows above. */
  const dispositions = useStore((s) => s.answerDispositions);
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const listed = useMemo(
    () => (away ? 0 : laneInboxCount(answers, dispositions, snoozes, snoozeClock, address)),
    [answers, dispositions, snoozes, snoozeClock, address, away],
  );
  

  const listedUnread = useMemo(
    () => (away ? 0 : laneInboxNews(answers, dispositions, answerMarks, snoozes, snoozeClock, address)),
    [answers, dispositions, answerMarks, snoozes, snoozeClock, address, away],
  );
  /** Every filing behind that number, by identity. This is what an arrival is
   *  measured against; the number itself never is. */
  const ids = useMemo(
    () => groupIds(notifyingGroups(rows, answerMarks)),
    [rows, answerMarks],
  );
  /** Did the estate actually answer? An absence carries no rows, and a memory
   *  that treated its silence as a listing would forget every id it holds and
   *  then re-announce the lot on the next healthy sweep. */
  const reading = answers.kind === 'read';

  /* THE DOT MEANS NEW SINCE HE LAST LOOKED (ask-20261002-pane-7c7ef8: "stays
   * after the inbox is read"). It used to draw whenever the count was above
   * zero, and opening the inbox writes nothing that count reads: a note counts
   * until every filing in it is opened one by one, and a request that waits on
   * him never leaves it by being read. So the dot came back the moment the
   * inbox closed. Now every key it stands on (the notifying filings and the
   * waiting requests, `laneDotKeys`) is remembered as seen. The dot draws only
   * for a key not seen yet, so it clears on the open and stays cleared until
   * something newer lands. The count, the tip and the label still say how many
   * are unread or waiting.
   *
   * SEEN ONLY WHILE IT IS IN FRONT OF HIM, since 11 Oct 2026 (his pick, rule 8
   * of the left side). This mark recorded while the inbox was open anywhere,
   * behind another tab or in a seat he had left, which counted a note as seen
   * that he never had in front of him. The inbox pane now keeps the memory
   * itself (`InboxSeenWhileInView`), because option A takes this mark off every
   * rail row, and this mark, where it is still mounted, records by the same
   * rule: its lane's inbox in view, or the whole inbox in view. */
  const inboxSeen = useStore((s) => s.inboxSeen);
  const seeInbox = useStore((s) => s.seeInbox);
  /* The whole inbox counts as looking only while it is ON SCREEN: the tab he
   * is on in the seat he is on. An inbox tab left behind another tab is not in
   * front of him, and counting it would keep every lane's dot from ever
   * drawing. */
  const showingAll = useStore((s) => {
    const sess = s.sessions[s.agent];
    const tab = sess?.tabs[sess.active];
    return tab?.panes.some((pane) => paneKind(pane) === 'answers' && inboxPaneLane(s, pane) === null) ?? false;
  });
  const dotKeys = useMemo(
    () => laneDotKeys({ answers, marks: answerMarks, asks: requests.asks, projects, laneMap, swept }, address),
    [answers, answerMarks, requests.asks, projects, laneMap, swept, address],
  );
  const looking = inView || showingAll;
  useEffect(() => {
    if (looking && dotKeys.length > 0) seeInbox(dotKeys);
  }, [looking, dotKeys, seeInbox]);

  /* THE FLIP, counted rather than timed: each arrival bumps a serial, the serial
   * keys the count element, and a keyed remount restarts the animation. No
   * timer, no cleanup, and no state that can be left mid-flip by a re-render.
   * The hooks run whether or not anything is drawn, so a lane going from zero to
   * one arrives flipping rather than simply appearing.
   *
   * `null` IS THE UNSEEDED MEMORY and is not the same claim as an empty one:
   * unseeded means this mark has not had a healthy listing yet, so the first one
   * it gets is remembered in silence. An empty set means the estate answered and
   * this lane had nothing, so the next note really is an arrival. */
  const [flips, setFlips] = useState(0);
  const seen = useRef<{ lane: string; ids: Set<string> | null }>({ lane: addressKey, ids: null });
  const shownFlips = seen.current.lane === addressKey ? flips : 0;
  useEffect(() => {
    const was = seen.current;
    if (was.lane !== addressKey) {
      seen.current = { lane: addressKey, ids: reading ? new Set(ids) : null };
      setFlips(0);
      return;
    }
    if (!reading) return;
    if (was.ids === null) {
      seen.current = { lane, ids: new Set(ids) };
      return;
    }
    const fresh = arrivals(was.ids, ids);
    for (const id of ids) was.ids.add(id);
    /* BOUNDED, on `lib/answers.markRead`'s own terms. The memory is a session's
     * and the listing is fifty rows, so it only grows across a very long day of
     * ticking and refiling; rebuilding it from what is on the listing right now
     * cannot re-announce anything, because everything dropped is already off the
     * listing. */
    if (was.ids.size > ARRIVAL_MEMORY_MAX) seen.current = { lane: addressKey, ids: new Set(ids) };
    if (fresh.length > 0) setFlips((n) => n + 1);
  }, [addressKey, ids, reading]);

  

  

  const press = inboxPressAct(open, inView);
  const onPress = () => { pressLaneInbox(address, laneWord, agentId); };

  /* THE COUNT: the new notes. Drawn as a
   * dot while the inbox is shut, and spoken as a number by the tip and the
   * label; open, the inbox on screen lists them, so the tray shows no dot. */
  

  /* NEW NOTES ONLY (3 Oct 2026, see `trayShown`): a request that waits on him
   * adds nothing to the count, the dot or the words; his Queue counts those. */
  const fresh = unread;
  

  const marked = useMemo(
    () => (away ? 0 : seatNewCount(answers, dispositions, answerMarks, snoozes, snoozeClock, inboxSeen, projects, laneMap, address, swept)),
    [answers, dispositions, answerMarks, snoozes, snoozeClock, inboxSeen, projects, laneMap, address, away, swept],
  );
  const dot = !open && marked > 0;
  /* NOT NEEDED, NOT DRAWN, AND ITS PLACE KEPT (see the header). A note draws
   * it only while the lane's own list draws a row he has not read and the count
   * holds as new (`listedUnread`). A request that waits on him and notes he has
   * read draw nothing. The dot needs a new note, so it draws nothing the rule
   * has not. An open inbox draws it wherever it stands (5 Oct 2026). */
  const shown = trayShown({ unread: listedUnread, needsYou, inView, pointed, open, openNotes: listed });
  /* THE MEASURE (see `noteTrayWhy`). The scope is read once per change, not
   * subscribed, so no row repaints for it. */
  useEffect(() => {
    const scope = normalizeLaneAddress(useStore.getState().answersLane);
    noteTrayWhy({
      lane: addressKey, shown, dot, away, fresh, inView, pointed, open, pointer,
      unread: listedUnread, needsYou, openNotes: listed,
      answersLane: scope ? laneAddressKey(scope) : '',
    });
  }, [addressKey, shown, dot, away, fresh, inView, pointed, open, pointer, listedUnread, needsYou, listed]);
  if (!shown) return <span className={css.traySlot} data-answers-slot="" aria-hidden="true" />;

  const countWords = fresh === 0 ? 'nothing new' : `${fresh} new`;
  /* THE WORDS SAY WHAT THE PRESS WILL DO (11 Oct 2026): Close only while it
   * will close, so an inbox out of view, which the press brings forward, is
   * offered as an open. The clay dress and the pressed state still read open. */
  const doorWords = inboxDoorWords(laneWord, press);
  const label = press === 'close' ? doorWords : `${doorWords}, ${countWords}`;

  return (
    <button
      type="button"
      className={`hit-target ${css.tray}${open ? ` ${css.trayOpen}` : ''}${fresh === 0 ? ` ${css.trayQuiet}` : ''}`}
      aria-label={label}
      aria-pressed={open}
      data-answers-lane={lane}
      /* The coach's anchor (DESIGN.md S17), public edition only. */
      {...(isPublicEdition() ? { 'data-coach-anchor': 'inbox' } : {})}
      data-answers-unread={String(unread)}
      data-answers-marked={String(open ? 0 : marked)}
      data-answers-needs={String(needsYou)}
      data-answers-new={String(fresh)}
      data-answers-state={open ? 'open' : fresh > 0 ? 'new' : 'quiet'}
      data-inbox-open={open ? '' : undefined}
      data-tip={tip(press === 'close' || fresh === 0 ? doorWords : `${doorWords}, ${fresh} new`)}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onPress(); }}
    >
      <TrayGlyph />
      {dot && (
        <span
          key={shownFlips}
          className={`${css.dot}${shownFlips > 0 ? ` ${css.flip}` : ''}`}
          data-answers-dot=""
          data-answers-count={String(fresh)}
          data-answers-flips={String(shownFlips)}
          aria-hidden="true"
        />
      )}
      {open && <span className={css.bar} data-answers-bar="" aria-hidden="true" />}
    </button>
  );
}



export function InboxKeyMark({ open }: { open: boolean }) {
  return (
    <span className={`${css.tray}${open ? ` ${css.trayOpen}` : ''}`} aria-hidden="true">
      <TrayGlyph />
      {open && <span className={css.bar} aria-hidden="true" />}
    </span>
  );
}

/** The tray, drawn in the ink of its state (button 1's own glyph). */
function TrayGlyph() {
  return (
    <svg className={css.glyph} viewBox="0 0 16 16" width="15" height="15" fill="none"
      stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      <path d="M2.4 8.6 3.9 4.3q.3-.9 1.2-.9h5.8q.9 0 1.2.9l1.5 4.3v3.3q0 1.2-1.2 1.2H3.6q-1.2 0-1.2-1.2z" />
      <path d="M2.4 8.6h3.1l1 1.6h3l1-1.6h3.1" />
    </svg>
  );
}
