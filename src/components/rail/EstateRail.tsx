


import { laneIsQuiet } from '../../lib/laneQuiet';
import { nextMorning, PROJECT_QUIET_WORDS, projectIsQuiet, quietEndWords } from '../../lib/projectQuiet';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type KeyboardEvent, type MouseEvent,
} from 'react';
import {
  dialogHeld, hostIsBlind, openAssistantChat, presenceOf, showAgent, useStore,
} from '../../store/useStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
/* THE RAIL OPENS NO CHAT (leaner cut, 4 Oct 2026): the project menu's chat and
 * tasks items left with the head's door, so nothing here imports the chat
 * store or the detached chat window any more. */
import type { Agent, Project } from '../../types/estate';
import { hostKey, type Presence } from '../../lib/presence';
import { useLaneNames } from '../../lib/laneNames';
import { useProjectChatNew } from '../../lib/projectChatNew';
import { LANE_RENAME_TEST_COPY, notedPressCopy } from '../../lib/pressCopy';
import { laneKey, projectHost } from '../../lib/lanes';
import { BOX_LANE_KEPT, isBoxLaneHost, isEstateLaneHost, TABLE_NAME_KEPT } from '../../lib/estateLane';
import { strandKey, useStrandLit } from '../../lib/strandNotes';
import { birthMark, hostRefusal, hostTarget } from '../../lib/lanes';
import { useHostReachNotice } from '../../lib/hostReachNotice';
import {
  ATTENTION_OUTAGE_GRACE_MS, ATTENTION_READ_MAX_AGE_MS,
  isCodexKindWord, laneJobsOf, SUBAGENTS_READ_MAX_AGE_MS, type SubagentsFeed, type SubagentsRead,
} from '../../lib/laneIntel';
import { agentAccount, agentAsking, laneAttention } from '../../lib/attention';
import {
  onSubagentListChange, subagentLedgerCount, subagentLedgerUnproven,
  subagentListFor, type SubagentListRead,
} from '../../lib/subagentList';
import { laneWaitFor, laneWaitShown, onLaneWaitChange, seatWait } from '../../lib/waitingOnLane';
import { reportFailure, reportNotice } from '../../lib/alert';
import { lanePtyId, stopLane, STOP_LABEL } from '../../lib/laneStop';
import { RAIL_REVEAL_GUTTER, revealScrollTop } from '../../lib/railReveal';
import ProjectModule from './ProjectModule';
import AgentRow, { type SeatBelow } from './AgentRow';
import { presentForReading, provenWorkOf, seatReading } from '../../lib/seatReading';
import { useRailDrag, type RailDrop, type RailGrip, type RailRow } from './RailDrag';
import { PassGhost } from './PassBox';
import FolderLine from './FolderLine';
import { folderGoneSaid, folderOf, projectKey, railEntries, type RailFolder } from '../../lib/railFolders';
import { canPin, PIN_SAID, PINNED_HEAD, pinnedIds, pinnedRows, UNPIN_SAID } from '../../lib/railPins';
import RowMenu, { type RowMenuAt, type RowMenuItem } from './RowMenu';
import QuickLook, { type PeekLane } from './QuickLook';


import { useNeedsYou } from './needsYouRows';
import { projectNote, useRailNotes, useRailOpenNotes, type RailNote } from './railNotes';
import { useInboxSplit } from '../../lib/inboxSharesLive';
import { inboxFold, useColumnBeside } from '../../lib/inboxFold';
import AssistantCorner from './AssistantCorner';
import InboxRow from './InboxRow';
import { useAssistantBar } from '../../lib/assistantDock';
import { headDot, hiddenAccountSaid, hiddenForHimSaid, hiddenWorkingSaid, type OneDotTone } from './oneDot';
import { OneDot } from './RailMarks';
import { addLaneTo } from './addLane';
import { askArchive, clearArchivedNote, useArchivedNote } from '../../lib/archiveAsk';
import SetGlyph from '../avatar/SetGlyph';
import { feedRows, filingStampTime, rowHost } from '../../lib/answers';
import { laneAddressKey } from '../../lib/laneMap';
import { LANE_USE_WINDOW_MS, railSplit, type LaneShow } from '../../lib/laneUse';
import css from './EstateRail.module.css';
import countsCss from './HeadCounts.module.css';
import folderCss from './FolderLine.module.css';
import dragCss from './ProjectReorder.module.css';
import { isAssistantLane, ASSISTANT_LANE_NOW } from '../../lib/assistantLane';
import { isAssistantSeat, assistantSeatFor } from '../../lib/assistantSeat';
import { ASSISTANT_DEFAULT_NAME } from '../../lib/onboarding/types';

/** How often a lit rail re-checks the feed reading's age. Slower than the
 *  sweep and much finer than the staleness bound, so the dark moment lands
 *  within a tick of the bound rather than waiting for the next store write. */
const RING_AGE_TICK_MS = 10_000;

/** Two readings of one seat's work are the same when every figure in them is. */
function belowEqual(x: SeatBelow, y: SeatBelow): boolean {
  return x.n === y.n && x.codex === y.codex && x.jobs === y.jobs && x.running === y.running
    && x.unproven === y.unproven && x.proven === y.proven;
}

/** How long the live region stays EMPTY between two announcements.
 *
 *  Long enough to be a real DOM mutation on its own frame and short enough that
 *  nobody waits on it. It exists because two asks of the same kind on the same
 *  seat build the same sentence, and a live region that is handed identical
 *  text is never touched and never speaks; see the effect that spends it. */
const ANNOUNCE_GAP_MS = 60;

/** Run `act` once the next frame has been painted: from the animation frame, the task after it. Returns the take back. */
function afterPaint(act: () => void): () => void {
  let live = true;
  const frame = window.requestAnimationFrame(() => {
    const after = new MessageChannel();
    after.port1.onmessage = () => { if (live) act(); };
    after.port2.postMessage(0);
  });
  return () => {
    live = false;
    window.cancelAnimationFrame(frame);
  };
}

/** The rail's own scrolling boxes, named in the DOM because the keeper below
 *  has to find the one box that clips a given row and move THAT one. There are
 *  two: the project list, and the archive drawer's list. */
const SCROLL_BOX = '[data-rail-scroll]';

/* THE RAIL'S STATIC GLYPHS, made once: the same element every render, so the rail drawing again on a lane switch does
 * not draw them again (tests/perfRenders.test.tsx counts the renders a switch costs). */
const SEARCH_GLYPH = <SetGlyph name="top-search" size={14} className={css.searchGlyph} />;
const ADD_GLYPH = <SetGlyph name="ctl-add" size={13} />;
const EVERY_LANE_GLYPH = <SetGlyph name="ctl-every-lane" size={14} />;
const FOLD_GLYPH = <SetGlyph name="ctl-fold" size={12} />;
const ARCHIVE_GLYPH = <SetGlyph name="ctl-archive" size={13} />;
const NEW_FOLDER_GLYPH = <SetGlyph name="ctl-folder" size={13} />;

 
const FOLDER_GONE_MS = 7000;
 
const ARCHIVE_GONE_MS = 10000;
/** The note under a folder's menu: Delete puts the projects back, and deletes nothing in them. */
const FOLDER_DELETE_SAID = 'Its projects go back to the list. Nothing in them is deleted.';
 
const LANE_STAYS_SAID = 'A lane stays in its project. Move the project into a folder instead.';
/** How long a folded folder's line shows the ring after a project lands in it. */
const FOLDER_LANDED_MS = 950;

/** The last read of {@link notedLanes}, so a store write that did not touch the inbox costs one comparison. */
let notedMemo: { answers: unknown; since: number | null; hour: number; key: string } | null = null;

/**
 * THE INBOX'S RECORD OF HIM WRITING TO A LANE (lib/laneUse.ts): each lane address with a note filed in the last 14
 * days, and when, as one string, read only while the app's own record is younger than the fortnight it needs. Kept on
 * the inbox object it was read from and the hour, so a store write that did not touch the inbox reads nothing again.
 */
function notedLanes(answers: Parameters<typeof feedRows>[0], since: number | null, now: number): string {
  if (since === null || now - since >= LANE_USE_WINDOW_MS) return '';
  const hour = Math.floor(now / 3_600_000);
  if (notedMemo && notedMemo.answers === answers && notedMemo.since === since && notedMemo.hour === hour) {
    return notedMemo.key;
  }
  const latest = new Map<string, number>();
  for (const row of feedRows(answers)) {
    const at = filingStampTime(row.asked);
    if (at === null || now - at > LANE_USE_WINDOW_MS) continue;
    const key = laneAddressKey({ host: rowHost(row), lane: row.lane });
    if ((latest.get(key) ?? 0) < at) latest.set(key, at);
  }
  const key = [...latest].map(([lane, at]) => `${lane}\u0001${at}`).sort().join('\u0002');
  notedMemo = { answers, since, hour, key };
  return key;
}

/** One seat's sub-agent figure and its uncertainty, from whichever source answered: the dock's published list for the
 *  seat it is drawing, else the estate sweep's ledger for the lane. `below` and the signature beneath both read it, so
 *  they can never disagree (SWEEPREPAIR). */
function seatSubReading(
  drawn: SubagentListRead | null,
  read: SubagentsRead | undefined,
): { subs: number; unproven: number } {
  return drawn !== null && drawn.count !== null
    ? { subs: drawn.count, unproven: drawn.unproven }
    : read && read.kind === 'items' && read.dead === null
      ? { subs: subagentLedgerCount(read), unproven: subagentLedgerUnproven(read) }
      : { subs: 0, unproven: 0 };
}

/**
 * WHAT THE RAIL DRAWS OF THE DOCKS' PUBLISHED LISTS, one figure per seat (silk build S2, repair round, 20 Oct 2026).
 *
 * The dock withdraws the lane it leaves and publishes the lane it now draws, each a bump of lib/subagentList's version,
 * and both land in the press's own task (React flushes a press's passive effects before the frame, and a store change
 * there renders at once). Subscribed to the version itself, the whole rail rendered a second time inside every lane
 * press for two figures that, when the dock and the sweep agree, had not moved at all. So the rail subscribes to this
 * word instead: for every seat the three things `below` takes from the published list (the count, its uncertainty, and
 * how many of it are proven running), each read from the same source `below` reads, the sweep when the dock publishes
 * nothing. The word moves exactly when one of those figures does, and the rail renders exactly then.
 */
function railListDrawn(projects: readonly Project[], feed: SubagentsFeed, now: number): string {
  let word = '';
  for (const project of projects) {
    const host = hostKey(project);
    const hostRead = feed[host];
    const sweep = hostRead?.kind === 'read' && now - hostRead.readAt <= SUBAGENTS_READ_MAX_AGE_MS ? hostRead : null;
    for (const a of project.agents) {
      const drawn = subagentListFor(host, a.workspace);
      const reading = seatSubReading(drawn, sweep?.lanes[a.workspace]);
      word += `${reading.subs}.${reading.unproven}.${provenWorkOf(hostRead, a.workspace, drawn, now).subagents},`;
    }
  }
  return word;
}

/** Which row the open rename field belongs to. The kind decides which act a
 *  commit performs, and the rail is the only place that knows both. */
type RenameAt = { kind: 'project' | 'agent' | 'folder'; id: string };

export default function EstateRail() {
  const projects = useStore((s) => s.projects);
  const proj = useStore((s) => s.proj);
  /* THE PROJECTS WHOSE CHAT HAS SOMETHING NEW HE HAS NOT SEEN (lib/projectChatNew): a folded head draws its gold dot
   * after the name for each (ProjectModule `chatNew`). */
  const chatNew = useProjectChatNew();
  const agent = useStore((s) => s.agent);
  const collapsed = useStore((s) => s.collapsed);
  const archiveOpen = useStore((s) => s.archiveOpen);
  const query = useStore((s) => s.query);
  const compact = useStore((s) => s.compact);
  /* The two evidence maps, subscribed rather than read imperatively: a probe
   * that lands has to repaint the rail, and that is the whole point of the
   * cadence. Presence itself is DERIVED per row below and never stored per seat,
   * so there is nothing here that can go stale on its own. */
  const hostPresence = useStore((s) => s.hostPresence);
  const absentFacts = useStore((s) => s.absentFacts);
  const sessions = useStore((s) => s.sessions);
  /* What each seat's CREATE receipt said, for the rows. Subscribed for the same
   * reason: a seat created a moment ago has to wear its own registration state
   * without anything else being touched. Runtime only, so an estate reloaded
   * from disk carries none - which is the truth, because this run saw no receipt
   * for those seats. */
  const laneBirths = useStore((s) => s.laneBirths);
  /* What the estate-wide subagent sweep last said, for the orbit rings.
   * Subscribed for the presence maps' reason: a feed answering while the rail
   * is on screen has to repaint it, and a ring that stopped being provable has
   * to go. */
  const subagentsFeed = useStore((s) => s.subagentsFeed);
  /* WHICH LANES ARE HOLDING A QUESTION, subscribed by VERSION rather than by
   * the feed object. The rows read the answer through `lib/attention`, which is
   * imperative by design (one derivation, three surfaces); the counter is what
   * makes this component repaint when the sweep answers, and it moves on every
   * write including one that changed nothing. */
  const attentionVersion = useStore((s) => s.attentionVersion);
  /* AND THE FEED OBJECT ITSELF, for the one thing the counter cannot carry:
   * WHY there is nothing to draw. The rows read their answer through
   * `lib/attention`; this component is the only place that says out loud that
   * the sweep is not answering at all. */
  const attentionLive = useStore((s) => Object.values(s.attentionFeed).some((feed) => feed.kind !== 'unread'));
  const setQuery = useStore((s) => s.setQuery);
  const toggleProject = useStore((s) => s.toggleProject);
  const archiveProject = useStore((s) => s.archiveProject);
  const unarchiveProject = useStore((s) => s.unarchiveProject);
  const unarchiveAgent = useStore((s) => s.unarchiveAgent);
  const toggleArchive = useStore((s) => s.toggleArchive);
  const renameProject = useStore((s) => s.renameProject);
  const editAgent = useStore((s) => s.editAgent);
  const moveAgentToProject = useStore((s) => s.moveAgentToProject);
  const setAddProjectOpen = useStore((s) => s.setAddProjectOpen);
  /* ONLY THE LANES HE USES (slim line 2, passed 8 Oct 2026; lib/laneUse.ts states the rule and the record it reads). */
  const laneUse = useStore((s) => s.laneUse);
  const laneShow = useStore((s) => s.laneShow);
  const laneUseSince = useStore((s) => s.laneUseSince);
  

  const folders = useStore((s) => s.folders);
  const railOrder = useStore((s) => s.railOrder);
  const newFolder = useStore((s) => s.newFolder);
   
  const pinnedLanes = useStore((s) => s.pinnedLanes);
  

  const laneMap = useStore((s) => s.laneMap);
  const setLaneShow = useStore((s) => s.setLaneShow);
  /* THE INBOX'S RECORD OF HIM WRITING TO A LANE, read only while the app's own record is younger than the fortnight
   * it needs (lib/laneUse.ts): each lane address with a note filed in the last 14 days, and when, as one string, so
   * the rail draws again only when that list really changes and not on every sweep of the inbox. */
  const notedKey = useStore((s) => notedLanes(s.answers, s.laneUseSince, Date.now()));
  /* WHO NEEDS HIM, oldest first: the walk the jump to the next waiting lane makes (rail/needsYouRows.ts). One list for the
   * head at the top of the rail, the rule above and the heads' first count. */
  const needsRows = useNeedsYou();
  const needSet = useMemo(() => new Set(needsRows.map((row) => row.agentId)), [needsRows]);
  /* Is the line at the foot of the list open on the lanes it hides? This run's own fact, like the menu below. */
  const [hiddenOpen, setHiddenOpen] = useState(false);
  /* The seat a row of this rail was just pressed for, until the reveal below has read it (ship BT). */
  const pressedRow = useRef<string | null>(null);

  /* THE SURFACE SEAM (CHAT_WIRING A8). The rail owns project level actions,
   * so it is the one place the chips' presses become selection changes.
   * Subscribed so a surface change repaints every chip's pressed state. */
  const surface = useSurfaceStore((s) => s.surface);

  /**
   * A seat row click re-asserts the agent surface even when the selected id is
   * unchanged, so the same seat brings the console back from another surface.
   */
  const selectSeat = (id: string): void => {
    /* Only a press that moves the selection: a press on the lane already chosen moves nothing, so no reveal reads it. */
    pressedRow.current = useStore.getState().agent === id ? null : id;
    showAgent(id);
    /* A lane pressed is chosen and the Inbox row is not (the Inbox row is chosen only after its own press). */
    useStore.getState().setInboxChosen(false);
    /* THE INBOX FOLLOWS THE LANE PRESSED (the stage prototype, change d, lib/stageProto): a lane pressed on the rail
     * shows that lane's notes only, This lane. A note pressed under All lanes moves the rail without this. */
    const st = useStore.getState();
    if (!st.stageProto.inboxThisLane) return;
    const owner = st.projects.find((p) => p.agents.some((a) => a.id === id));
    const seat = owner?.agents.find((a) => a.id === id);
    if (owner && seat) st.setAnswersLane({ host: projectHost(owner), lane: seat.workspace });
  };

  

  const [menu, setMenu] = useState<(RowMenuAt & { projectId?: string; singleSeat?: string; folderId?: string }) | null>(null);
  const [rename, setRename] = useState<RenameAt | null>(null);
  /* THE LOCKED NAMES (the estate's table of lane names): one namer, repainting every name below when the table changes. */
  const namer = useLaneNames();
  const seatHost = (seat: Agent): string => {
    const owner = projects.find((p) => p.agents.some((a) => a.id === seat.id));
    return owner ? hostKey(owner) : '';
  };
  const seatName = (seat: Agent): string => namer.name(seat.workspace, seat.name, seatHost(seat));

  const q = query.trim().toLowerCase();

  /* Search spans name, title, workspace AND the project name, so "acme" finds
   * every Acme seat and "sales" finds the sales lane in every client. Archived
   * seats have their own list below and never print again inside a module. */
  /* THE SPLIT (slim line 2): which live lanes the list draws and which wait behind the line at its foot. Outside a
   * search only: a search draws every lane it finds, hidden or not, which is what "Search agents still finds every
   * lane" asks for. A one lane project is never split, because its one row IS the project. */
  const split = useMemo(() => {
    const noted: Record<string, number> = {};
    if (notedKey !== '') {
      const byAddress = new Map(notedKey.split('\u0002').map((pair) => {
        const [key, at] = pair.split('\u0001');
        return [key, Number(at)] as const;
      }));
      for (const project of projects) {
        for (const seat of project.agents) {
          const at = byAddress.get(laneAddressKey({ host: hostKey(project), lane: seat.workspace }));
          if (at !== undefined) noted[seat.id] = at;
        }
      }
    }
    return railSplit({
      projects, laneUse, laneShow, laneUseSince, now: Date.now(), needs: needSet, selected: agent, noted,
    });
  }, [projects, laneUse, laneShow, laneUseSince, needSet, agent, notedKey]);

  const isAssistant = useCallback((project: Project, seat: Agent): boolean => (
    isAssistantSeat(project, seat, laneMap)
  ), [laneMap]);
  /* WHAT IS FOR HIM IN EACH LANE (rail/railNotes.ts): what turns a row's one dot gold and, read over its lanes, a
   * head's (rail/oneDot.ts; his pick of 13 Oct 2026; the number drawn beside a name until then is gone). Assistant's seat is
   * not a row of The Estate (her block stands above the list), so her notes light no head: a gold head always has a
   * gold row under it. Her own quiet line draws hers (AssistantCorner, below). */
  const railNotes = useRailNotes();
  /* THE SAME LIST, BY PROJECT AND FOR ASSISTANT (lib/inboxShares; ask 0137f9, 12 Nov 2026): a head's number and gold are its
   * project's share, a folded folder's are its projects' shares, and Assistant's block reads her own share. */
  const inboxSplit = useInboxSplit();
  

  /* A STRANDED OR UNREACHED SEND LIGHTS ITS LANE'S ROW THE WAY A QUESTION DOES (polish audit F5 fix 3, lib/strandNotes):
   * words of his waiting in the agent's box, or a message that ended Not delivered, is something that
   * waits on him, in a lane he may not be looking at. */
  const strandLit = useStrandLit();
  const questionNeeds = useMemo(() => new Set(Object.keys(railNotes).filter((id) => railNotes[id].question)), [railNotes]);
  /* With nothing lit the set is the question set itself, so its identity (and every row's memo) is as it always was. */
  const goldNeeds = useMemo(() => {
    if (strandLit.size === 0) return questionNeeds;
    const out = new Set(questionNeeds);
    for (const project of projects) {
      for (const seat of project.agents) {
        if (strandLit.has(strandKey(projectHost(project), seat.workspace))) out.add(seat.id);
      }
    }
    return out;
  }, [questionNeeds, strandLit, projects]);
  /* THE NOTES HE OPENED AND LEFT UNTICKED, by seat: one case of his open work for the open Dot (rail/openWork.ts; his
   * pick on the ring card, 14 Oct 2026: "open: Dot"). */
  const openNotes = useRailOpenNotes();
  const notes = useMemo(() => {
    const out: Record<string, RailNote> = { ...railNotes };
    for (const project of projects) for (const seat of project.agents) if (isAssistant(project, seat)) delete out[seat.id];
    return out;
  }, [railNotes, projects, isAssistant]);

  /* THE SEARCH'S ONE TEST FOR A LANE ROW: its locked name, its own name, its title, its workspace and its project's name.
   * The project lists and the Pinned group both ask it, so a search finds a pinned lane exactly as it finds any other. */
  const laneHit = useCallback((p: Project, a: Agent): boolean => (
    `${namer.name(a.workspace, '', hostKey(p))} ${a.name} ${a.title} ${a.workspace} ${p.name}`.toLowerCase().includes(q)
  ), [namer, q]);

  

  const pinnedOut = useMemo(
    () => pinnedIds(pinnedRows(projects, pinnedLanes, { query: '', isAssistant, matches: () => true })),
    [projects, pinnedLanes, isAssistant],
  );
  const pinned = useMemo(
    () => pinnedRows(projects, pinnedLanes, { query: q, isAssistant, matches: laneHit }),
    [projects, pinnedLanes, q, isAssistant, laneHit],
  );

  const tree = useMemo(
    () =>
      projects
        .map((p) => {
          const live = p.agents.filter((a) => !a.archived && !isAssistant(p, a));
          return {
            project: p,
            /* The project's every live lane, drawn or not: the head counts them and a drag is placed by them. */
            all: live,
            /* Assistant belongs only to her corner, including during search. */
            agents: (q
              ? live.filter((a) => laneHit(p, a))
              : live.filter((a) => split.shown.has(a.id)))
              .filter((a) => !pinnedOut.has(a.id)),
          };
        })
        .filter((e) => !q || e.agents.length > 0),
    [projects, q, split, isAssistant, laneHit, pinnedOut],
  );

  /* THE LANES BEHIND THE LINE, in rail order, each with the project it belongs to. None during a search. */
  const hiddenSeats = useMemo(() => {
    if (q) return [];
    /* Her seat is never behind the line: it is the block above the list, hidden or not (option A). */
    return split.hidden.flatMap(({ projectId, agentId }) => {
      const project = projects.find((p) => p.id === projectId && !p.archived);
      const seat = project?.agents.find((a) => a.id === agentId);
      return project && seat && !isAssistant(project, seat) && !pinnedOut.has(seat.id) ? [{ project, seat }] : [];
    });
  }, [split, projects, q, isAssistant, pinnedOut]);

  /* THE INBOX AS THE SECOND COLUMN, standing beside this side (lib/inboxFold `useColumnBeside`). */
  const columnBeside = useColumnBeside();
  

  const scopeAll = useStore((s) => s.inboxChosen && s.answersLane === null && s.inboxProject === null);
  const assistantChatAgent = useStore((s) => s.assistantChatAgent);
  const assistantSeat = useMemo(() => assistantSeatFor({ projects, laneMap }, assistantChatAgent ?? undefined),
    [projects, laneMap, assistantChatAgent, namer]);
  const assistantHost = assistantSeat ? hostKey(assistantSeat.project) : '';
  const assistantLane = assistantSeat?.seat.workspace ?? '';
  const assistantAddress = useMemo(() => ({ host: assistantHost, lane: assistantLane }), [assistantHost, assistantLane]);

  const archivedSeats = useMemo(
    () => projects.flatMap((project) => project.agents
      .filter((seat) => seat.archived && !isAssistant(project, seat))
      .filter((seat) => !q
        || `${namer.name(seat.workspace, '', hostKey(project))} ${seat.name} ${seat.title} ${seat.workspace} ${project.name}`.toLowerCase().includes(q))
      .map((seat) => ({ project, seat }))),
    [projects, q, namer, isAssistant],
  );

  /* THE LINE, drawn once. `flow` is the rail's main project list and
   * `drawerProjects` is its archived project group. Both come from the same
   * search-filtered tree. Archived seats were removed before this tree and
   * have their own origin-labelled group below. */
  const flow = useMemo(() => tree.filter((e) => !e.project.archived), [tree]);
  const drawerProjects = useMemo(() => tree.filter((e) => e.project.archived), [tree]);

  /* What the drawer row counts: archived projects plus archived seats, never
   * search hits. The two group heads keep the split visible inside it. */
  const archivedProjectCount = useMemo(
    () => projects.reduce((n, p) => n + (p.archived ? 1 : 0), 0),
    [projects],
  );
  const archivedSeatCount = useMemo(
    () => projects.reduce((n, project) => n
      + project.agents.reduce((seats, seat) => seats + (seat.archived ? 1 : 0), 0), 0),
    [projects],
  );
  const archivedCount = archivedProjectCount + archivedSeatCount;

  

  /* A seat put away waits on him only by the readings that survive an archive: a question its share of the one list
   * still holds (lib/inboxShares), or a pane ask the rail flashes (lib/attention). The rows drawn are read live each
   * render, as the rail reads `agentAsking` everywhere else. */
  const archivedWaiting = (seat: Agent): boolean => (
    inboxSplit.seats.get(seat.id)?.waitsOnHim === true || agentAsking(seat.id)
  );
  const archivedProjectsTone = headDot(false, projects.filter((p) => p.archived).flatMap((p) => [
    { account: false, question: projectNote(inboxSplit, p.id)?.question === true, read: false, working: false },
    ...p.agents.filter((a) => !isAssistant(p, a)).map((a) => ({ account: false, question: archivedWaiting(a), read: false, working: false })),
  ]));
  const archivedSeatsTone = headDot(false, archivedSeats.map(({ seat }) => (
    { account: false, question: archivedWaiting(seat), read: false, working: false }
  )));
  const archivedProjectsSaid = drawerHeadSaid(archivedProjectsTone, 'Archived projects');
  const archivedSeatsSaid = drawerHeadSaid(archivedSeatsTone, 'Archived seats');

  /** Every seat's presence, derived from the receipts on record. One pass over
   *  the estate rather than a lookup per row, so the derivation runs when the
   *  EVIDENCE moves and not on every render of every row. */
  const presence = useMemo(() => {
    const facts = { hostPresence, absentFacts, sessions };
    const out: Record<string, Presence> = {};
    for (const project of projects) {
      for (const a of project.agents) out[a.id] = presenceOf(facts, project, a);
    }
    return out;
  }, [projects, hostPresence, absentFacts, sessions]);

  /* THE MACHINES DMUX CANNOT REACH, one grouped line in the notice area rather
   * than a mark per project that shouts. Only projects in the main flow count,
   * one row per machine, named by the projects on it. See lib/hostReachNotice. */
  const blindHosts = useMemo(() => {
    const byHost = new Map<string, {
      names: string[]; target: string; detail: string; failures: number; answeredBefore: boolean;
    }>();
    for (const project of projects) {
      if (project.archived) continue;
      const key = hostKey(project);
      const reading = hostPresence[key];
      if (reading?.kind !== 'blind') continue;
      const row = byHost.get(key) ?? {
        names: [], target: hostTarget(project.host ?? '') || 'the workspace server', detail: reading.detail,
        failures: reading.failures ?? 1, answeredBefore: reading.lastProven !== undefined,
      };
      row.names.push(project.name);
      byHost.set(key, row);
    }
    /* The record's own count and sighting ride along, so the line can tell a slow read from a lost machine. */
    return [...byHost].map(([host, row]) => ({
      host, label: `${row.names.join(', ')} on ${row.target}`, detail: row.detail,
      failures: row.failures, answeredBefore: row.answeredBefore,
    }));
  }, [projects, hostPresence]);
  useHostReachNotice(blindHosts);

  /* THE FEED'S READING GOES DARK ON ITS OWN CLOCK, not only when it changes.
   * The staleness test below is a subtraction from now, and a memo re-runs
   * only when a dependency moves: a sweep that STOPPED writing would leave
   * the last map lit for ever, which is exactly the lie the staleness bound
   * exists to prevent. So while any ring is lit, a slow tick re-derives the
   * map, and the render where the reading crosses the bound is the render
   * the rings go dark. The tick stands down with the rings, so a rail with
   * nothing lit ticks nothing (the dock's meter age tick states this rule). */
  const [ringTick, setRingTick] = useState(0);
  const feedFresh = Object.values(subagentsFeed).some((feed) => (
    feed.kind === 'read' && Date.now() - feed.readAt <= SUBAGENTS_READ_MAX_AGE_MS
  ));
  useEffect(() => {
    if (!feedFresh) return undefined;
    const timer = window.setInterval(() => setRingTick((n) => n + 1), RING_AGE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [feedFresh]);

  /* THE DOCK'S OWN LIST FOR THE SEAT IT IS DRAWING, subscribed rather than read
   * once: the band publishes the array its chip counted and its sheet lists, and
   * a rail that did not repaint when that array moved would be showing yesterday's
   * number beside today's chip. See the `below` map below for what it decides. */
  /* SUBSCRIBED TO WHAT THE RAIL DRAWS OF IT, not to every publication (`railListDrawn`; silk S2): a lane press moves
   * the dock's list from one lane to the other, and the rail renders again only when a figure it draws has moved. */
  const readListDrawn = useCallback(
    () => railListDrawn(projects, subagentsFeed, Date.now()),
    [projects, subagentsFeed],
  );
  const listDrawn = useSyncExternalStore(onSubagentListChange, readListDrawn, readListDrawn);

  

  const belowHeld = useRef<Record<string, SeatBelow>>({});
  const below = useMemo(() => {
    void ringTick;
    void listDrawn;
    const out: Record<string, SeatBelow> = {};
    for (const project of projects) {
      const host = hostKey(project);
      const hostRead = subagentsFeed[host];
      const sweep = hostRead?.kind === 'read'
        && Date.now() - hostRead.readAt <= SUBAGENTS_READ_MAX_AGE_MS
        ? hostRead
        : null;
      for (const a of project.agents) {
        const drawn = subagentListFor(host, a.workspace);
        const read = sweep?.lanes[a.workspace];
        /* THE COUNT AND ITS UNCERTAINTY TRAVEL TOGETHER, from whichever source
         * answered, because a figure that arrived without its qualifier would
         * be drawn as a proven one (SWEEPREPAIR). The band publishes the chip's
         * own qualifier; the sweep's is the same `subagentTally` figure the chip
         * would print for that file. */
        const reading = seatSubReading(drawn, read);
        const subs = reading.subs;
        

        const workers = sweep?.workerLanes[a.workspace];
        const workerItems = workers && workers.kind === 'items' ? workers.items : [];
        /* A DECLARED JOB IS NOT A CODEX AGENT (dmux, 2026-09-19). The estate router's
         * scheduled fires ride the same worker file as `kind: "job"`, and this row
         * called every worker a Codex agent while the dock beside it drew a job chip.
         * The split is the dock's own predicate, so the two can never disagree. */
        const codexCount = workerItems.filter((item) => isCodexKindWord(item.kind)).length;
        const jobCount = workerItems.length - codexCount;
        

        const running = sweep ? laneJobsOf(sweep, a.workspace, Date.now()).length : 0;
        const n = subs + workerItems.length + running;
        /* AND HOW MUCH OF IT IS PROVEN RUNNING, by the one rule's own count (lib/seatReading), from
         * the same sources as `n`, so the row reads working only over a ring it draws. */
        const proven = provenWorkOf(hostRead, a.workspace, drawn, Date.now()).total;
        if (n > 0) {
          out[a.id] = {
            kind: 'working', n, codex: codexCount, jobs: jobCount, unproven: reading.unproven,
            ...(running > 0 ? { running } : {}),
            ...(proven > 0 ? { proven } : {}),
          };
        }
      }
    }
    /* A SEAT WHOSE READING DID NOT MOVE KEEPS ITS OBJECT. AgentRow compares its props with Object.is, so a fresh
     * object for an unchanged reading repainted every working row on each ten second tick. */
    const before = belowHeld.current;
    let same = Object.keys(out).length === Object.keys(before).length;
    for (const id of Object.keys(out)) {
      const was = before[id];
      const now = out[id];
      if (was !== undefined && belowEqual(was, now)) out[id] = was;
      else same = false;
    }
    if (same) return before;
    belowHeld.current = out;
    return out;
  }, [projects, subagentsFeed, ringTick, listDrawn]);

  

  /* Subscribed to the waits the rail DRAWS, one per seat (silk S2): the dock withdraws the lane it leaves and publishes
   * the lane it draws inside every lane press, and the whole rail rendered again for waits that had not moved. */
  const readWaitsDrawn = useCallback(() => {
    let word = '';
    for (const project of projects) {
      const host = hostKey(project);
      for (const a of project.agents) word += `${laneWaitFor(host, a.workspace) ?? ''}\u0000`;
    }
    return word;
  }, [projects]);
  const waitVersion = useSyncExternalStore(onLaneWaitChange, readWaitsDrawn, readWaitsDrawn);
  const waits = useMemo(() => {
    void waitVersion;
    const seats = projects.flatMap((project) => project.agents);
    const out: Record<string, string> = {};
    for (const project of projects) {
      const host = hostKey(project);
      for (const a of project.agents) {
        const written = laneWaitFor(host, a.workspace);
        if (written !== null) out[a.id] = laneWaitShown(written, seats, namer);
      }
    }
    return out;
  }, [projects, waitVersion, ringTick, namer]);
  /* THE SAME WAITS AS THE LANES WROTE THEM, for the row's machine hook (data-wait-on), which keeps the address and
   * never the name the row draws (the locked lane names, 11 Oct 2026: NAMES-CONTRACT.md section 5). */
  const waitsWritten = useMemo(() => {
    void waitVersion;
    const out: Record<string, string> = {};
    for (const project of projects) {
      const host = hostKey(project);
      for (const a of project.agents) {
        const written = laneWaitFor(host, a.workspace);
        if (written !== null) out[a.id] = written;
      }
    }
    return out;
  }, [projects, waitVersion, ringTick]);

  /**
   * THE READING'S OWN CLOCK, and it drives both halves of what follows.
   *
   * A feed that has STOPPED moving cannot re-render the component subscribed to
   * it: the version counter only bumps when the sweep writes, so a sweep that
   * died would leave the last reading standing for ever, every flash it lit
   * still lit past its own expiry, and the outage line below never drawn. So
   * while there is a live reading to expire, a slow tick re-derives both, and
   * the render that crosses {@link ATTENTION_READ_MAX_AGE_MS} is the render the
   * flashes go out and the line comes up.
   *
   * AND IT RUNS THROUGH AN OUTAGE TOO, since 2026-08-26, which is the amendment
   * the grace needed. A named failure now has to STAND for
   * {@link ATTENTION_OUTAGE_GRACE_MS} before the line below draws it, and a
   * sweep that failed once and then died writes nothing further, so a tick
   * armed only for live readings would have left that outage silent for ever:
   * the grace would have turned an unreadable line into an unreachable one. The
   * tick now runs whenever there is ANYTHING to expire, which is every feed but
   * `unread`, and on the grace's own cadence, the shorter of the two windows it
   * has to land on. It still stands down before the first sweep, which is the
   * discipline the ring age tick above already keeps.
   */
  const [attentionTick, setAttentionTick] = useState(0);
  useEffect(() => {
    if (!attentionLive) return undefined;
    const timer = window.setInterval(
      () => setAttentionTick((n) => n + 1), ATTENTION_OUTAGE_GRACE_MS,
    );
    return () => window.clearInterval(timer);
  }, [attentionLive]);

  

  const [announcement, setAnnouncement] = useState('');
  const [spoken, setSpoken] = useState<{ text: string; n: number }>({ text: '', n: 0 });
  const announced = useRef<Record<string, number>>({});
  useEffect(() => {
    void attentionVersion;
    void attentionTick;
    const seen: Record<string, number> = {};
    let next: string | null = null;
    for (const project of projects) {
      const host = hostKey(project);
      for (const a of project.agents) {
        const address = laneKey(host, a.workspace);
        /* GATED ON THE FLASH ITSELF, never on the marker alone. `agentAsking`
         * is what the row draws, suppression included, so a seat whose own
         * mounted pane has just proved the screen is answered is neither drawn
         * nor spoken. A region that announced a seat the rail was not flashing
         * would be the two halves of one law disagreeing out loud. */
         
        if (!isAssistantLane(a.workspace) || !agentAsking(a.id)) continue;
        const read = laneAttention(a.workspace, host);
        

        if (!read || !read.asking) continue;
        

        const seq = read.seq ?? 0;
        seen[address] = seq;
        if (announced.current[address] === seq) continue;
        /* The FIRST unannounced ask of this pass is the one spoken. A second
         * seat asking in the same three second tick keeps its key unrecorded,
         * so it is announced on the next tick rather than overwriting this
         * sentence before anyone has heard it. */
        if (next === null) {
          const what = read.askKind === 'permission'
            ? 'a permission chooser is up'
            : read.askKind === 'question'
              ? 'a question is waiting'
              : 'it finished and is waiting for your input';
          next = `${namer.name(a.workspace, a.name, host)} is waiting on your answer: ${what}.`;
          announced.current[address] = seq;
        }
      }
    }
    /* Keys for lanes that have stopped asking are dropped, so the same lane
     * asking again is heard rather than swallowed by its own history. */
    for (const lane of Object.keys(announced.current)) {
      if (!(lane in seen)) delete announced.current[lane];
    }
    if (next !== null) setSpoken((prev) => ({ text: next as string, n: prev.n + 1 }));
  }, [projects, attentionVersion, attentionTick, namer]);

  /**
   * AND THE REGION IS CLEARED BEFORE IT IS FILLED, which is the difference
   * between a live region and a live region that works.
   *
   * A second permission ask on the same lane builds a sentence that is a pure
   * function of the seat's name and the kind, so it is BYTE IDENTICAL to the
   * first. React compares the new children to the old, finds them equal, and
   * never touches the text node; a screen reader announces a live region when
   * its content MUTATES, so the second ask was silent. The `seq` guard above
   * is what decides there is something new to say; this is what makes the DOM
   * say it. Empty first, then the sentence on a later task, so the mutation
   * happens whether or not the words changed.
   *
   * The region ELEMENT is never remounted, only its text: a live region that
   * is removed and re-added is a new region as far as assistive technology is
   * concerned, and a brand new one announces nothing at all.
   */
  useEffect(() => {
    if (spoken.n === 0) return undefined;
    setAnnouncement('');
    const timer = window.setTimeout(() => setAnnouncement(spoken.text), ANNOUNCE_GAP_MS);
    return () => window.clearTimeout(timer);
  }, [spoken]);

  

  


  /**
   * OPEN THE ROW MENU AT THE POINTER, or refuse and leave the press alone.
   *
   * THE REFUSAL IS `dialogHeld`, the store's own, and it is the same refusal
   * every overlay opener in this app already makes: a modal surface has the
   * operator, and a second surface opened behind or over it is the state the
   * dialog keeper was written to make unreachable. Read imperatively rather
   * than subscribed, because the question is about the instant of the press and
   * nothing here should repaint the rail when a dialog opens.
   *
   * A REFUSED PRESS IS NOT SWALLOWED. `preventDefault` is here and not on the
   * row, so a right click this rail will not answer still gets the platform's
   * own menu rather than nothing at all: refusing to act is not a licence to
   * eat the gesture.
   *
   * THE SELECTION DOES NOT MOVE, and no drag arms. A right click dispatches no
   * `click`, which is what the rows select on, and `RowReorder` refuses any
   * button but the primary one. Neither is a rule this function adds; both are
   * pinned in tests/rowMenu.test.tsx so a later edit cannot quietly take them.
   */
  const openMenu = (
    e: Pick<MouseEvent, 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'>,
    subject: string, items: RowMenuItem[], projectId?: string, agent?: Agent, single = false,
    extra: { folderId?: string; note?: string } = {},
  ): void => {
    if (dialogHeld(useStore.getState())) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      /* THE HEAD NAMES WHAT THE ROWS ACT ON (tile 9 of the nine screens: "SCOUT" over the lane's menu). */
      x: e.clientX, y: e.clientY, subject, head: subject, items, ...(projectId ? { projectId } : {}),
      ...(single && agent ? { singleSeat: agent.id } : {}),
      ...(extra.folderId ? { folderId: extra.folderId } : {}),
      ...(extra.note ? { note: extra.note } : {}),
    });
  };

  

  const makeFolder = (withProject?: string): void => { useStore.getState().addRailFolder('New folder', withProject); };

  /** A project head or a one lane row: a first row, Move to folder, whose page lists each folder (a check on its current
   *  one), New folder..., and Take out of <folder> when it is in one. Not on a project in the drawer, which is on no list. */
  const moveToFolderItems = (project: Project): RowMenuItem[] => {
    if (project.archived) return [];
    const cur = folderOf({ folders, railOrder }, project.id);
    const curName = folders.find((f) => f.id === cur)?.name ?? '';
    return [{
      id: 'move-to-folder',
      label: 'Move to folder',
      icon: 'ctl-folder',
      submenu: () => ({
        subject: `Move ${project.name} to a folder`,
        head: `Move ${project.name} to`,
        items: [
          ...folders.map((f): RowMenuItem => ({
            id: `move-to-folder-${f.id}`,
            label: f.name,
            checked: f.id === cur,
            run: () => {
              if (f.id === cur) return;
              useStore.getState().placeProjectInRail(project.id, { into: f.id, before: null });
              if (f.folded) flashFolder(f.id);
            },
          })),
          {
            id: 'new-folder-with-project',
            label: 'New folder...',
            icon: 'ctl-add',
            ...(folders.length > 0 ? { divided: true } : {}),
            run: () => makeFolder(project.id),
          },
          ...(cur === null ? [] : [{
            id: 'take-out-of-folder',
            label: `Take out of ${curName}`,
            icon: 'ctl-move',
            run: () => useStore.getState().takeOutOfFolder(project.id),
          } satisfies RowMenuItem]),
        ],
      }),
    }];
  };

  /** A folder line's menu: Fold or Open, Rename folder, New folder, Delete folder, and the one note line. */
  const folderItems = (folder: RailFolder, forced: boolean): RowMenuItem[] => [
    ...(forced ? [] : [{
      id: 'fold-folder',
      label: folder.folded ? 'Open' : 'Fold',
      icon: 'ctl-fold',
      run: () => useStore.getState().toggleRailFolder(folder.id),
    } satisfies RowMenuItem]),
    { id: 'rename-folder', label: 'Rename folder', icon: 'ctl-rename', run: () => setRename({ kind: 'folder', id: folder.id }) },
    { id: 'new-folder', label: 'New folder', icon: 'ctl-folder', run: () => makeFolder() },
    { id: 'delete-folder', label: 'Delete folder', icon: 'ctl-close', divided: true, run: () => deleteFolder(folder) },
  ];

  /** The one quiet line after a delete, with what stood before for Undo. Seven seconds, then it goes. */
  const [gone, setGone] = useState<{ text: string; before: { folders: RailFolder[]; railOrder: string[] } } | null>(null);
  const goneTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(goneTimer.current), []);
  const deleteFolder = (folder: RailFolder): void => {
    const byId = new Map(projects.map((p) => [p.id, p] as const));
    const names = folder.projects.map((id) => byId.get(id)).filter((p): p is Project => p !== undefined && !p.archived).map((p) => p.name);
    const before = useStore.getState().deleteRailFolder(folder.id);
    if (before === null) return;
    window.clearTimeout(goneTimer.current);
    setGone({ text: folderGoneSaid(folder.name, names), before });
    goneTimer.current = window.setTimeout(() => setGone(null), FOLDER_GONE_MS);
  };
  const undoGone = (): void => {
    if (gone) useStore.getState().restoreRail(gone.before);
    window.clearTimeout(goneTimer.current);
    setGone(null);
  };
   
  const archivedId = useArchivedNote();
  useEffect(() => {
    if (archivedId === null) return undefined;
    const timer = window.setTimeout(clearArchivedNote, ARCHIVE_GONE_MS);
    return () => window.clearTimeout(timer);
  }, [archivedId]);
  const archivedLane = (() => {
    if (archivedId === null) return null;
    for (const project of projects) {
      const found = project.agents.find((a) => a.id === archivedId);
      if (found) return { agent: found, host: projectHost(project) };
    }
    return null;
  })();
  const undoArchived = (): void => {
    if (archivedId !== null) useStore.getState().unarchiveAgent(archivedId);
    clearArchivedNote();
  };
  /* THE FIELD OPENS ON A FOLDER JUST MADE, from the list's last line, a menu or the palette alike. */
  useEffect(() => {
    if (newFolder === null) return;
    setRename({ kind: 'folder', id: newFolder });
    useStore.getState().ackNewFolder();
  }, [newFolder]);

  

  const projectQuietItem = (project: Project): RowMenuItem => {
    const now = Date.now();
    return projectIsQuiet(useStore.getState().projectsQuiet, project.id, now)
      ? { id: 'end-project-quiet', label: PROJECT_QUIET_WORDS.end, run: () => useStore.getState().endProjectQuiet(project.id) }
      : {
        id: 'quiet-project',
        label: PROJECT_QUIET_WORDS.quiet(quietEndWords(nextMorning(now))),
        run: () => useStore.getState().quietProject(project.id),
      };
  };

  const projectItems = (project: Project): RowMenuItem[] => [
    ...moveToFolderItems(project),
    

    {
      id: 'add-agent',
      label: 'Add agent',
      icon: 'ctl-add',
      /* A hairline sets it apart from Move to folder above it, when that row stands. */
      ...(project.archived ? {} : { divided: true }),
      /* THE DIALOG, NOT THE TWO CLICK FIELD: the plus on the head is the two clicks (addLaneTo); this item keeps every
         choice the dialog offers one right click away, as the audit cuts row it replaced did. */
      run: () => useStore.getState().setAddAgentOpen(true, project.id),
    },
    {
      id: 'rename-project',
      label: 'Rename project',
      icon: 'ctl-rename',
      run: () => setRename({ kind: 'project', id: project.id }),
    },
    {
      id: 'edit-project',
      label: 'Edit project',
      icon: 'ctl-settings',
      run: () => useStore.getState().setEditProjectOpen(true, project.id),
    },
    /* QUIET UNTIL MORNING (ask cea239; lib/projectQuiet): one press stops the sound of this project's notes until 07:00
     * (SAST); its notes still land and count. Quiet, the row reads "End quiet", which ends it now. The state and the
     * end are read when the menu opens. Not on a project put away. */
    ...(project.archived ? [] : [projectQuietItem(project)]),
    {
      /* ONE ITEM FOR BOTH DIRECTIONS, which is what the header control was: a
         module reads the same wherever it is drawn, so the act that put it away
         is the act that brings it back and only the word changes. */
      id: 'archive-project',
      label: project.archived ? 'Unarchive project' : 'Archive project',
      icon: 'ctl-archive',
      divided: true,
      run: () => (project.archived
        ? unarchiveProject(project.id)
        : archiveProject(project.id)),
    },
  ];

  

  /** The modules this seat could move to: every live one but its own. Read off
   *  the rail's own `projects`, so the list is what the rail is drawing. */
  const moveTargets = (seat: Agent): Project[] => projects.filter(
    (p) => !p.archived && !p.agents.some((a) => a.id === seat.id),
  );

  /* IS THIS SEAT AT WORK, as its row's dot reads it (AgentRow; the same reading the Assistant corner below takes): inside a
   * lane proven present, the one rule's working (lib/seatReading). Asked at the moment of the right click. */
  const seatWorking = (seat: Agent): boolean => {
    const present = presentForReading(presence[seat.id]);
    return present
      && seatReading(seat.status, { asking: agentAsking(seat.id), present, provenWork: below[seat.id]?.proven ?? 0 }) === 'working';
  };

  /* STOP A LANE FROM ITS ROW (wave after polish, stop; pitch 85, ask 5a986a; lib/laneStop): the lane's own interrupt,
   * the Escape its terminal sends, and one quiet line in its chat. A press copy says its one sentence instead. */
  const stopSeat = (seat: Agent): void => {
    const s = useStore.getState();
    void stopLane({
      agentId: seat.id,
      lane: seat.workspace,
      ptyId: lanePtyId(s.sessions, seat.id),
      startedAt: s.beltRunStarted[seat.id],
    }).then((done) => {
      if (done.kind !== 'sent') reportNotice(done.said);
    }, () => {
      reportFailure('The agent did not stop.', 'the agent did not take the interrupt');
    });
  };

  const quietItem = (agent: Agent): RowMenuItem => {
    const address = { host: seatHost(agent), lane: agent.workspace };
    const quiet = laneIsQuiet(useStore.getState().lanesQuiet, address, Date.now());
    return quiet
      ? { id: 'unquiet-agent', label: 'Unquiet', run: () => useStore.getState().unquietLane(address) }
      : { id: 'quiet-agent', label: 'Quiet for an hour', run: () => useStore.getState().quietLane(address) };
  };

  /** In a press copy, a lane with a row in the estate's table of names: its rename would reach the table. */
  const renameClosedFor = (agent: Agent): boolean => (
    notedPressCopy() !== null
      && (namer.locked(agent.workspace, seatHost(agent)) !== null || isEstateLaneHost(seatHost(agent)))
  );

  const agentItems = (agent: Agent): RowMenuItem[] => [
    /* STOP STANDS FIRST, AND ONLY ON A LANE AT WORK (the brief's line 1): an idle lane's menu has no Stop row at all,
     * which is this menu's oldest law, a row that does nothing is never in it. Not on a put away seat. */
    ...(!agent.archived && seatWorking(agent) ? [{
      id: 'stop-agent',
      label: STOP_LABEL,
      run: () => stopSeat(agent),
    } satisfies RowMenuItem] : []),
    {
      id: 'rename-agent',
      label: 'Rename agent',
      icon: 'ctl-rename',
      /* A PRESS COPY RENAMES NO LANE (security design READ of 10 Nov 2026, 00:00Z, must 3): a lane with a row in the
       * estate's table is renamed there, which a copy may never do, so in a copy (lib/pressCopy, the core's own answer)
       * its row reads but is not pressable. The core refuses it before any ssh all the same. */
      ...(renameClosedFor(agent) ? { disabled: true, secondary: 'Test copy' } : {}),
      run: () => {
        if (renameClosedFor(agent)) return;
        setRename({ kind: 'agent', id: agent.id });
      },
    },
    {
      id: 'edit-agent',
      label: 'Edit agent',
      icon: 'ctl-settings',
      run: () => {
        showAgent(agent.id);
        useStore.getState().setEditAgentOpen(true);
      },
    },
    {
      id: 'inspect-agent',
      label: 'Inspect',
      icon: 'ctl-inspect',
      /* The Command and I keys open the same inspector (the View menu's own shortcut). */
      shortcut: '\u2318I',
      run: () => {
        showAgent(agent.id);
        if (!useStore.getState().inspector) useStore.getState().toggleInspector();
      },
    },
    /* QUIET FOR AN HOUR (pitch 89, ask 6819e6; lib/laneQuiet): on any live lane. While quiet the lane's new notes raise
     * no badge, no menu bar count and no sound, and wait unseen; when the hour ends they arrive together as new. The
     * row reads "Unquiet" while it is quiet, which ends it early. The state is read at press time, not at draw time. */
    ...(agent.archived ? [] : [quietItem(agent)]),
    

    ...(agent.archived || moveTargets(agent).length === 0 ? [] : [{
      id: 'move-agent',
      label: 'Move to project',
      icon: 'ctl-move',
      submenu: () => ({
        subject: `Move ${seatName(agent)} to a project`,
        head: `Move ${seatName(agent)} to`,
        items: moveTargets(agent).map((target) => ({
          id: `move-to-${target.id}`,
          label: target.name,
          run: () => moveAgentToProject(agent.id, target.id),
        })),
      }),
    }]),
    /* HIDE FROM THE LIST AND ALWAYS SHOW (slim line 2, passed 8 Oct 2026): his own choice over the 14 day rule, kept
     * in the estate file beside the folds. Each is ticked while it is his choice, and pressing the ticked one hands the
     * lane back to the rule. Not on a lane that is its project's only one: that row is the project, and projects
     * always show. Not on an archived seat, which is in the drawer and on no list. */
    ...(agent.archived || liveCount(agent) <= 1 ? [] : laneShowItems(agent)),
    

    ...pinItems(agent),
    {
      /* THE ARCHIVE ROW NAMES THE LANE AND STANDS LAST, UNDER A HAIRLINE (tile 9 of the nine screens, passed 8 Oct 2026
         03:53Z: "Archive Scout" on both the row and the confirm's button). It read "Archive seat", an estate word. */
      id: 'archive-agent',
      label: agent.archived ? `Restore ${seatName(agent)}` : `Archive ${seatName(agent)}`,
      icon: 'ctl-archive',
      divided: true,
      /* ARCHIVE ASKS FIRST (tile 9 of the nine screens, passed 8 Oct 2026 03:53Z): the confirm (dialogs/ArchiveConfirm,
         mounted once in App) names the lane, keeps it on Keep, Escape or the dim, and only its Archive press calls the
         store's archiveAgent. Restore puts nothing away, so it stays one press. */
      run: () => (agent.archived ? unarchiveAgent(agent.id) : askArchive(agent.id)),
    },
  ];

  /** The pin's one row: Pin to top, or Unpin on a pinned lane. None on Assistant's own seat, an archived lane or a lane of an
   *  archived project (lib/railPins `canPin`): there is nowhere for those to stand first. */
  const pinItems = (seat: Agent): RowMenuItem[] => {
    const owner = projects.find((p) => p.agents.some((a) => a.id === seat.id));
    if (!owner || !canPin(owner, seat, isAssistant(owner, seat))) return [];
    const on = pinnedLanes.includes(seat.id);
    return [{
      id: on ? 'unpin-agent' : 'pin-agent',
      label: on ? UNPIN_SAID : PIN_SAID,
      icon: on ? 'ctl-arrow-down' : 'ctl-arrow-up',
      run: () => (on ? useStore.getState().unpinLane(seat.id) : useStore.getState().pinLane(seat.id)),
    }];
  };

  const laneShowItems = (agent: Agent): RowMenuItem[] => {
    const choice: LaneShow | undefined = laneShow[agent.id];
    return [
      {
        id: 'hide-agent',
        label: 'Hide from the list',
        checked: choice === 'hidden',
        run: () => setLaneShow(agent.id, choice === 'hidden' ? null : 'hidden'),
      },
      {
        id: 'always-show-agent',
        label: 'Always show',
        checked: choice === 'always',
        run: () => setLaneShow(agent.id, choice === 'always' ? null : 'always'),
      },
    ];
  };

  /** How many live lanes the seat's project holds. */
  const liveCount = (agent: Agent): number => projects
    .find((p) => p.agents.some((a) => a.id === agent.id))?.agents.filter((a) => !a.archived).length ?? 0;

  /** The open menu with its rows rebuilt from the estate as it is now: a project's, or a one lane project's whole row. */
  const menuNow = (open: NonNullable<typeof menu>): RowMenuAt => {
    if (open.folderId !== undefined) {
      const folder = folders.find((f) => f.id === open.folderId);
      if (!folder) return open;
      const forced = q.length > 0 && shown.some((e) => e.kind === 'folder' && e.folder.id === folder.id && e.forced);
      return { ...open, items: folderItems(folder, forced) };
    }
    const project = open.projectId === undefined ? undefined : projects.find((p) => p.id === open.projectId);
    if (!project) return open;
    const seat = open.singleSeat === undefined ? undefined : project.agents.find((a) => a.id === open.singleSeat);
    return { ...open, items: seat ? singleItems(project, seat) : projectItems(project) };
  };

  /** A ONE LANE PROJECT'S ROW carries the project's acts and its lane's together, project first, as the head and the
   *  row it replaces did between them. */
  const singleItems = (project: Project, seat: Agent): RowMenuItem[] => {
    /* A hairline sets the lane's acts apart from the project's above them. */
    const [first, ...rest] = agentItems(seat);
    return [...projectItems(project), { ...first, divided: true }, ...rest];
  };

  /**
   * COMMIT THE OPEN RENAME, whichever kind of row it is on.
   *
   * A SEAT RENAME GOES THROUGH `editAgent` AND NOT THROUGH A NEW ACTION. That
   * action is the one door a seat's identity moves through, it refuses an empty
   * name on its own account, it returns the state object itself when nothing
   * changed so no estate write is scheduled, and it is where the "the id never
   * moves" guarantee is written. A rename is that act with three of its four
   * fields unchanged, so it is spelled as exactly that: every other field is
   * read off the seat as it stands and handed back. No `SeatTarget`, so the
   * workspace, the ownership and the birth receipt are all untouched.
   *
   * A PROJECT RENAME NEEDED AN ACTION AND HAS ONE, `renameProject`, which is
   * the same shape: the name and nothing else, empty and unchanged both
   * refused. `name` was already a persisted project key, so nothing in
   * persist.ts or estate.ts moved for either kind.
   */
  const commitRename = (name: string): void => {
    if (!rename) return;
    if (rename.kind === 'project') {
      renameProject(rename.id, name);
      return;
    }
    if (rename.kind === 'folder') {
      useStore.getState().renameRailFolder(rename.id, name);
      return;
    }
    const seat = projects.flatMap((p) => p.agents).find((a) => a.id === rename.id);
    // A seat the rail no longer holds. Nothing to rename, and nothing written.
    if (!seat) return;
    /* A LANE WITH A ROW IN THE ESTATE'S TABLE keeps the table's name: the rail draws it, and SIMUX does not change it. */
    const row = namer.locked(seat.workspace, seatHost(seat));
    if (row !== null) {
      const typed = name.trim();
      if (typed === '' || typed === row.name) return;
      reportNotice('The name was not changed.', TABLE_NAME_KEPT);
      return;
    }
    /* AN ESTATE LANE WITH NO ROW is renamed in SIMUX only, and a test copy renames no estate lane. */
    const saveHere = (): void => editAgent(seat.id, {
      name,
      title: seat.title,
      desc: seat.desc,
      launch: seat.launch ?? '',
    });
    const typedName = name.trim();
    if (isEstateLaneHost(seatHost(seat)) && typedName !== '' && typedName !== seat.name && notedPressCopy() !== null) {
      reportNotice('The name was not changed.', LANE_RENAME_TEST_COPY);
      return;
    }
    saveHere();
    /* A CLIENT BOX LANE keeps its old name on its box; one plain line says so (the steward's ruling of 24 Nov 03:24Z). */
    if (isBoxLaneHost(seatHost(seat)) && typedName !== '' && typedName !== seat.name) reportNotice(BOX_LANE_KEPT);
  };

  

  const shown = useMemo(() => {
    const byProject = new Map(flow.map((entry) => [entry.project.id, entry] as const));
    const liveProjects = new Map(tree.filter((e) => !e.project.archived).map((e) => [e.project.id, e] as const));
    const out: Array<
      | { kind: 'project'; key: string; entry: (typeof tree)[number] }
      | {
        kind: 'folder'; key: string; folder: RailFolder; count: number; inner: (typeof tree)[number][];
        open: boolean; forced: boolean; tone: OneDotTone | null;
      }
    > = [];
    for (const top of railEntries(projects, { folders, railOrder })) {
      if (top.kind === 'project') {
        const entry = byProject.get(top.projectId);
        if (entry) out.push({ kind: 'project', key: top.key, entry });
        continue;
      }
      const inner = top.projectIds.map((id) => byProject.get(id)).filter((e): e is (typeof tree)[number] => e !== undefined);
      if (q && inner.length === 0) continue;
      const forced = q.length > 0 && inner.length > 0;
      const open = forced || (!q && !top.folder.folded);
      let tone: OneDotTone | null = null;
      if (!open) {
        let fault = false;
        const lanes: Array<{ account: boolean; question: boolean; read: boolean; working: boolean }> = [];
        for (const id of top.projectIds) {
          const e = liveProjects.get(id);
          if (!e) continue;
          if (hostRefusal(e.project.host ?? '')) fault = true;
          

          const share = projectNote(inboxSplit, id);
          lanes.push({ account: false, question: share?.question === true, read: (share?.n ?? 0) > 0, working: false });
          for (const a of e.all) {
            if (isAssistant(e.project, a)) continue;
            const asking = agentAsking(a.id);
            const present = presentForReading(presence[a.id]);
            lanes.push({
              account: agentAccount(a.id) !== null,
              question: false,
              read: false,
              working: present && seatReading(a.status, { asking, present, provenWork: below[a.id]?.proven ?? 0 }) === 'working',
            });
          }
        }
        tone = headDot(fault, lanes);
      }
      out.push({ kind: 'folder', key: top.key, folder: top.folder, count: top.projectIds.length, inner, open, forced, tone });
    }
    return out;
  }, [flow, tree, projects, folders, railOrder, q, presence, inboxSplit, below, isAssistant]);

  /* A folded folder's line shows the ring once when a project lands in it (the build note). */
  const [landed, setLanded] = useState<string | null>(null);
  const landedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(landedTimer.current), []);
  const flashFolder = (id: string): void => {
    window.clearTimeout(landedTimer.current);
    setLanded(id);
    landedTimer.current = window.setTimeout(() => setLanded(null), FOLDER_LANDED_MS);
  };

  const placeProjectInRail = useStore((s) => s.placeProjectInRail);
  const placeFolderInRail = useStore((s) => s.placeFolderInRail);
  const onRailDrop = (key: string, drop: RailDrop): void => {
    if (drop.kind === 'folder-top') {
      placeFolderInRail(key.slice(2), drop.before);
      return;
    }
    const id = key.slice(2);
    if (drop.kind === 'project-into') {
      placeProjectInRail(id, { into: drop.folder, before: drop.before });
      const target = shown.find((e) => e.kind === 'folder' && e.folder.id === drop.folder);
      if (target && target.kind === 'folder' && !target.open) flashFolder(drop.folder);
      return;
    }
    placeProjectInRail(id, { top: true, before: drop.before });
  };

  /* Drag to reorder the list, on pointer events, owned entirely by rail/RailDrag.tsx and running RowReorder's gesture as
   * it shipped: a ref on the list, a wrapper around each module and each folder, and the press half handed down to a
   * module's HEADER (its seats drag in their own right) and to a folder's LINE. The hook's own search gate keeps every
   * drag off a filtered rail. The drawer is outside the list, so nothing drops on Archived. */
  const dragRows = useMemo<RailRow[]>(() => shown.flatMap((e): RailRow[] => (e.kind === 'project'
    ? [{ key: e.key, container: null, kind: 'project' }]
    : [
      { key: e.key, container: null, kind: 'folder', folded: !e.open },
      ...(e.open ? e.inner.map((n): RailRow => ({ key: projectKey(n.project.id), container: e.folder.id, kind: 'project' })) : []),
    ])), [shown]);
  const reorder = useRailDrag({
    rows: dragRows,
    enabled: q.length === 0,
    dress: { lift: dragCss.lift, part: dragCss.part, glide: dragCss.glide },
    onDrop: onRailDrop,
  });

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') return;
    // Escape clears the filter. It only stops there when there was something to
    // clear, so an Escape in an empty field still reaches the overlay handlers.
    if (query) e.stopPropagation();
    setQuery('');
  };

  /* Is the drawer open, and is that the operator's doing or the search's?
   *
   * A hit opens the archive drawer while the query runs and hands it back to
   * `archiveOpen` when the query clears. Each project keeps its own fold. A query
   * with NO hit in the drawer leaves it shut whatever the stored state says,
   * because a rail filtered down to one seat should not be carrying an open
   * drawer of modules that do not match. */
  const drawerForced = q.length > 0 && (drawerProjects.length > 0 || archivedSeats.length > 0);
  const drawerOpen = drawerForced || (!q && archiveOpen);

  

  const railRef = useRef<HTMLElement | null>(null);
  /* HER ROW'S FOOT, level with the bar card's: the bar's own gap above the window's foot (lib/assistantDock). */
  const assistantSpace = useAssistantBar(useCallback(() => railRef.current, []));
  const revealSelection = useCallback((): void => {
    const rail = railRef.current;
    if (!rail) return;
    const state = useStore.getState();
    /* Matched by reading the attribute rather than by putting an id inside a
     * selector: an estate id is data, and data belongs in a comparison, not in
     * a query the browser has to parse. */
    const rowFor = (attr: string, id: string): HTMLElement | null =>
      Array.from(rail.querySelectorAll<HTMLElement>(`[${attr}]`))
        .find((el) => el.getAttribute(attr) === id) ?? null;
    const chatting = useSurfaceStore.getState().surface.kind === 'chat';
    const row = (chatting ? null : rowFor('data-agent-row', state.agent))
      ?? rowFor('data-project-head', state.proj);
    if (!row) return;
    const box = row.closest<HTMLElement>(SCROLL_BOX);
    if (!box) return;
    const rowBox = row.getBoundingClientRect();
    const viewTop = box.getBoundingClientRect().top + box.clientTop;
    const next = revealScrollTop({
      rowTop: rowBox.top,
      rowBottom: rowBox.bottom,
      viewTop,
      viewBottom: viewTop + box.clientHeight,
      scrollTop: box.scrollTop,
      scrollMax: box.scrollHeight - box.clientHeight,
      gutter: RAIL_REVEAL_GUTTER,
    });
    if (next !== null) box.scrollTop = next;
  }, []);

  /* THE SELECTION MOVED, from wherever it moved: a click, the native agent
   * walk, a palette pick, an archive that handed the selection on. Before the
   * paint, so the row is in place the first time the operator sees it rather
   * than jumping a frame later.
   *
   * A HEAD CLICK IS NOT IN HERE, deliberately, which is why `proj` on its own
   * is not a key. `toggleProject` and `focusProject` both write `proj`, so a
   * rail keyed on it would answer the operator opening or closing a module
   * above the selection by scrolling straight back to the seat, and the module
   * they just touched would leave the top of the list: their own act has to
   * win. The project counts as the selection only while the chat owns the
   * middle band, where the head IS the selected row. The two things that move
   * this list are the two things the operator did not do to it, which is a
   * selection arriving from somewhere else and the window changing size. */
  const revealKey = surface.kind === 'chat' ? proj : '';
  useLayoutEffect(() => {
    

    const pressed = pressedRow.current;
    pressedRow.current = null;
    if (pressed === null || pressed !== useStore.getState().agent) {
      revealSelection();
      return undefined;
    }
    return afterPaint(revealSelection);
  }, [agent, revealKey, surface.kind, revealSelection]);

  

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => revealSelection());
    rail.querySelectorAll<HTMLElement>(SCROLL_BOX).forEach((box) => observer.observe(box));
    return () => observer.disconnect();
  }, [revealSelection, drawerOpen, archivedCount]);

  /* ONE MODULE, built the same way on both sides of the line.
   *
   * The module is told nothing about which list it is in. Where it hangs, what
   * grip it gets and which store action its own control reaches are all decided
   * here, which is what makes "a project in the drawer is its normal module"
   * structural rather than a resemblance somebody has to keep up. */
  const moduleFor = ({ project, agents, all }: (typeof tree)[number], grip?: RailGrip) => {
    // Search filters the list; only his fold control changes whether a project is open.
    const open = !collapsed[project.id];
    /* A ONE LANE PROJECT IS ITS ONE ROW (slim line 2), in the main flow and in the drawer alike. */
    const single = all.length === 1 && agents.length === 1;
    return (
      <ProjectModule
        project={project}
        agents={agents}
        allAgents={all}
        needs={goldNeeds}
        notes={notes}
        inbox={projectNote(inboxSplit, project.id)}
        openNotes={openNotes}
        single={single}
        onAddLane={() => addLaneTo(project.id)}
        open={open}
        chatNew={chatNew.has(project.id)}
        active={project.id === proj}
        

        activeAgentId={surface.kind === 'chat' ? '' : agent}
        compact={compact}
        hostBlind={hostIsBlind({ hostPresence }, project)}
        presence={presence}
        births={laneBirths}
        below={below}
        waits={waits}
        waitsWritten={waitsWritten}
        onToggle={() => toggleProject(project.id)}
        onSelectAgent={selectSeat}
        /* `activeSurface` is project scoped: the head's clay ring still
           answers for a chat window left standing. */
        activeSurface={surface.projectId === project.id ? surface.kind : null}
        /* THE RIGHT CLICK, on this module's header and on every seat row in
         * it. What was an ARCHIVE button on the header is one item in here
         * now, in whichever direction this module is standing: the two acts
         * are not symmetrical and the store holds the difference, because
         * archiving hands the selection on when it has to and unarchiving puts
         * the project back at the END of the flow. */
        onMenu={(e) => (single
          ? openMenu(e, project.name, singleItems(project, agents[0]), project.id, agents[0], true)
          : openMenu(e, project.name, projectItems(project), project.id))}
        

        onEditHost={() => useStore.getState().setEditProjectOpen(true, project.id, 'host')}
        onAgentMenu={(e, agentId) => {
          const seat = project.agents.find((a) => a.id === agentId);
          if (seat) openMenu(e, seatName(seat), agentItems(seat), undefined, seat, false, { note: LANE_STAYS_SAID });
        }}
        /* THE OPEN FIELD, if it is on this module or on a seat inside it. One
         * id threaded down rather than a flag per row: only one row in the
         * rail can be being typed into. */
        renameId={rename?.id ?? null}
        onRenameSubmit={commitRename}
        onRenameCancel={() => setRename(null)}
        /* The press half, on the header alone, and only in the main flow.
         * A drawer module is handed none, so there is no gesture to arm on
         * it at all. */
        grip={grip}
      />
    );
  };

  /* An archived seat keeps the normal seat row and gains one origin line. The
   * project remains its owner in the store, so the line is a label, not a
   * second origin field that could disagree with restore. */
  const archivedSeatFor = ({ project, seat }: (typeof archivedSeats)[number]) => {
    const seatRenaming = rename?.id === seat.id;
    return (
      <div className={css.archivedSeat} data-archived-seat={seat.id}>
        <span className={css.archivedSeatOrigin}>{project.name}</span>
        <AgentRow
          agent={seat}
          address={{ host: hostKey(project), lane: seat.workspace }}
          active={seat.id === agent}
          compact={compact}
          presence={presence[seat.id]}
          birthMark={birthMark(laneBirths[seat.id])}
          birthNote={laneBirths[seat.id]?.note}
          onSelect={() => selectSeat(seat.id)}
          onMenu={(e) => openMenu(e, seatName(seat), agentItems(seat), undefined, seat)}
          renaming={seatRenaming}
          onRenameSubmit={commitRename}
          onRenameCancel={() => setRename(null)}
        />
      </div>
    );
  };

  /* The Archived button's face: its glyph and its word, nothing else (the foot row, way A: "Archived carries no count").
     The count is still true and is spoken: the button's name reads "Archived, 15". */
  const drawerRow = (
    <>
      <span className={css.footGlyph} aria-hidden="true">{ARCHIVE_GLYPH}</span>
      <span data-archive-word="">Archived</span>
    </>
  );

  

  const peekLaneNow = useRef<(id: string) => PeekLane | null>(() => null);
  peekLaneNow.current = (id: string): PeekLane | null => {
    for (const project of projects) {
      const seat = project.agents.find((a) => a.id === id);
      if (!seat) continue;
      const asking = agentAsking(seat.id);
      const present = presentForReading(presence[seat.id]);
      const reads = seatReading(seat.status, { asking, present, provenWork: below[seat.id]?.proven ?? 0 });
      return {
        seat, project, host: hostKey(project), name: seatName(seat),
        working: present && reads === 'working', asking: present && asking,
      };
    }
    return null;
  };
  const peekLane = useCallback((id: string): PeekLane | null => peekLaneNow.current(id), []);

  /* HER QUIET LINE'S READINGS, by the rules a row reads with (AgentRow): a need, then work, then a wait, inside a lane proven
     present. Her open inbox and her marker the block reads itself. */
  const assistantCorner = (() => {
    if (!assistantSeat) return null;
    const { seat } = assistantSeat;
    const asking = agentAsking(seat.id);
    const present = presentForReading(presence[seat.id]);
    const shown = seatReading(seat.status, { asking, present, provenWork: below[seat.id]?.proven ?? 0 });
    const onLane = present && (waits[seat.id] ?? '') !== '' && seatWait(shown, asking, true) === 'lane';
    return (
      <AssistantCorner
        space={assistantSpace}
        seat={seat}
        address={assistantAddress}
        /* HER NAME IS ASSISTANT ON EVERY MAC (8 Nov 2026, the 2307M press read no element named Assistant): her locked name by her lane
           as named now, never a seat's own name, so a seat saved under her old address (named The Queen) still reads Assistant. */
        name={namer.name(ASSISTANT_LANE_NOW, ASSISTANT_DEFAULT_NAME, seatHost(seat))}
        open={assistantChatAgent === seat.id}
        /* HER SHARE OF THE ONE LIST (ask 0137f9, 12 Nov 2026): every note of hers by any address she has had, and a
           question in her chat, which is a row of that list; never her pane flash alone. */
        needs={inboxSplit.assistant.waitsOnHim}
        working={present && shown === 'working'}
        waiting={present && (shown === 'waiting' || onLane)}
        /* HER NOTES FOR HIM (the lane's ruling of 12 Oct 2026): they turn her block's one dot gold and light no head. */
        noteCount={inboxSplit.assistant.count}
        noteQuestion={inboxSplit.assistant.waitsOnHim}
        onPress={() => {
          openAssistantChat(seat.id);
          useStore.getState().setInboxChosen(false);
          

          const st = useStore.getState();
          if (st.stageProto.inboxThisLane && inboxFold().column !== 'none') st.setAnswersLane(assistantAddress);
        }}
        onMenu={(e) => openMenu(e, seatName(seat), agentItems(seat), undefined, seat)}
      />
    );
  })();

  return (
    /* `data-rail-still` (left side option A, PLAN.md section 3): nothing on the left side moves. The rail's sheets put
       their animations under it; taking the attribute away brings them back, and nothing is deleted. */
    <aside
      className={css.rail}
      aria-label="Estate"
      ref={railRef}
      data-rail-still=""
      /* Her own row stands under the foot row while Assistant has a seat. */
      data-assistant-reserve={assistantSeat ? '' : undefined}
      

      data-rail-column={columnBeside ? '' : undefined}
      /* ONE FILL SAYS WHERE HE IS: every lane (the Inbox row's), or Assistant's, whose chat is open (her plate's). */
      data-rail-scope={!columnBeside ? undefined : scopeAll ? 'all' : assistantChatAgent !== null ? 'assistant' : undefined}
    >
      {/* Polite, off screen, and never `assertive`: a seat asking is urgent to
          look at and is not worth cutting across whatever a reader is already
          being told. Empty until the first transition, so nothing is announced
          on mount. */}
      <div className={css.announce} role="status" aria-live="polite" data-rail-announce>
        {announcement}
      </div>
      <div className={css.header}>
        {
}
        { }
        <div className={css.search}>
          {/* The set's search glyph (slim line 2). No key cap: no key focuses this field, and the field names only
              the key it really has. */}
          {SEARCH_GLYPH}
          <input
            className={css.input}
            value={query}
            placeholder="Search agents"
            aria-label="Search agents"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
        </div>
        {
}
      </div>

      {
}
      {columnBeside && <InboxRow />}
      {/* `data-project-list` is the list's identity in the DOM, for the drag
          tests, the same way `data-project-hold` names each wrapper.
          `data-rail-scroll` is its identity as a box that CLIPS: the keeper
          above walks up from a row to the box holding it, and this is one of
          the two boxes in the rail that a row can be lost inside. */}
      <div
        className={css.list}
        data-project-list=""
        data-rail-scroll=""
        {...reorder.list}
        {...(reorder.aim?.gap != null ? { 'data-drag-gap': reorder.aim.gap } : {})}
        /* THE EMPTY LIST'S RIGHT CLICK: New folder. A row that answers its own right click stops it before it gets here. */
        onContextMenu={(e) => {
          const t = e.target as HTMLElement;
          if (t.closest('input, textarea')) return;
          openMenu(e, 'Estate', [{ id: 'new-folder', label: 'New folder', icon: 'ctl-folder', run: () => makeFolder() }]);
        }}
      >
        {
}
        <div className={css.topSlot} data-rail-top-slot="" />
        {
}
        {pinned.length > 0 && (
          <section className={css.pinned} aria-label={PINNED_HEAD} data-pinned-lanes="">
            <div className={css.pinnedHead} aria-hidden="true">{PINNED_HEAD}</div>
            {pinned.map(({ project, seat }) => (
              <div key={seat.id} data-pinned-lane={seat.id}>
                <AgentRow
                  agent={seat}
                  address={{ host: hostKey(project), lane: seat.workspace }}
                  active={surface.kind !== 'chat' && seat.id === agent}
                  compact={compact}
                  presence={presence[seat.id]}
                  birthMark={birthMark(laneBirths[seat.id])}
                  birthNote={laneBirths[seat.id]?.note}
                  below={below[seat.id] ?? null}
                  waitLane={waits[seat.id] ?? null}
                  waitAddress={waitsWritten[seat.id] ?? null}
                  needsYou={goldNeeds.has(seat.id)}
                  noteCount={notes[seat.id]?.n ?? 0}
                  noteQuestion={notes[seat.id]?.question === true}
                  openNote={openNotes.has(seat.id)}
                  origin={project.name}
                  onSelect={() => selectSeat(seat.id)}
                  onMenu={(e) => openMenu(e, seatName(seat), agentItems(seat), undefined, seat, false, { note: LANE_STAYS_SAID })}
                  renaming={rename?.id === seat.id}
                  onRenameSubmit={commitRename}
                  onRenameCancel={() => setRename(null)}
                />
              </div>
            ))}
          </section>
        )}
        {shown.map((item) => {
          /* The wrapper IS the gesture's element: it takes the lift dress and the transform, so the module inside keeps
             its own ground, its clay active border and every handler it already had. */
          const projectHold = (entry: (typeof tree)[number]) => (
            <div
              key={entry.project.id}
              data-rail-entry=""
              data-project-hold={entry.project.id}
              {...reorder.hold(projectKey(entry.project.id))}
              {...(entry.all.length === 1 && entry.agents.length === 1 ? { 'data-single-run': '' } : {})}
            >
              {moduleFor(entry, reorder.grip(projectKey(entry.project.id)))}
            </div>
          );
          if (item.kind === 'project') return projectHold(item.entry);
          const { folder } = item;
          return (
            /* A FOLDER'S BLOCK: its line, and while it is open its projects 20 px in under one guide hairline. */
            <div key={item.key} data-rail-entry="" data-folder-hold={folder.id} {...reorder.hold(item.key)}>
              <FolderLine
                folder={folder}
                count={item.count}
                open={item.open}
                forced={item.forced}
                tone={item.tone}
                ring={reorder.aim?.ring === folder.id}
                flash={landed === folder.id}
                renaming={rename?.kind === 'folder' && rename.id === folder.id}
                onRenameSubmit={commitRename}
                onRenameCancel={() => setRename(null)}
                onToggle={() => useStore.getState().toggleRailFolder(folder.id)}
                onMenu={(e) => openMenu(e, folder.name, folderItems(folder, item.forced), undefined, undefined, false, {
                  folderId: folder.id, note: FOLDER_DELETE_SAID,
                })}
                grip={reorder.grip(item.key)}
              />
              {item.open && (
                <div className={folderCss.body} data-folder-body={folder.id}>
                  {item.inner.length === 0
                    ? <div className={folderCss.empty} data-folder-empty="">Drag a project here</div>
                    : item.inner.map(projectHold)}
                </div>
              )}
            </div>
          );
        })}
        {q.length > 0 && tree.length === 0 && archivedSeats.length === 0 && pinned.length === 0 && (
          <div className={css.empty}>
            no agent matches
            <br />
            &quot;{query}&quot;
          </div>
        )}
        {
}
        {hiddenSeats.length > 0 && (
          <button
            type="button"
            className={`${css.lastRow} ${css.hiddenLine}`}
            data-hidden-line=""
            aria-expanded={hiddenOpen}
            onClick={() => setHiddenOpen((was) => !was)}
          >
            <span className={css.lastCol} aria-hidden="true">{EVERY_LANE_GLYPH}</span>
            <span className={css.lastName}>
              {hiddenSeats.length === 1 ? '1 lane hidden' : `${hiddenSeats.length} lanes hidden`}
            </span>
            <HiddenDot seats={hiddenSeats.map((h) => h.seat)} needs={goldNeeds} below={below} notes={railNotes} />
            <span className={`${css.lastFold} ${hiddenOpen ? css.lastFoldOpen : ''}`} aria-hidden="true">
              {FOLD_GLYPH}
            </span>
          </button>
        )}
        {hiddenOpen && hiddenSeats.length > 0 && (
          <div className={css.hiddenList} data-hidden-list="">
            {hiddenSeats.map(({ project, seat }) => (
              <AgentRow
                key={seat.id}
                agent={seat}
                address={{ host: hostKey(project), lane: seat.workspace }}
                active={surface.kind !== 'chat' && seat.id === agent}
                compact={compact}
                presence={presence[seat.id]}
                birthMark={birthMark(laneBirths[seat.id])}
                birthNote={laneBirths[seat.id]?.note}
                below={below[seat.id] ?? null}
                waitLane={waits[seat.id] ?? null}
                waitAddress={waitsWritten[seat.id] ?? null}
                role={project.name}
                onSelect={() => selectSeat(seat.id)}
                onMenu={(e) => openMenu(e, seatName(seat), agentItems(seat), undefined, seat, false, { note: LANE_STAYS_SAID })}
                renaming={rename?.id === seat.id}
                onRenameSubmit={commitRename}
                onRenameCancel={() => setRename(null)}
              />
            ))}
          </div>
        )}
      </div>

      {/* THE ARCHIVE DRAWER, and it exists only when something is in it.
          Outside `data-project-list` on purpose, and that is the strongest of
          the four never-do rules made structural: the drag gesture's bounds are
          that list's own rectangle, so a release over the drawer is a release
          OUTSIDE the list and places nothing, and no drawer module is in the
          hook's id array to be lifted in the first place. */}
      { }
      {gone && (
        <div className={folderCss.quiet} data-folder-gone="" role="status">
          <span className={folderCss.quietText}>{gone.text}</span>
          <button type="button" className={folderCss.undo} data-folder-undo="" onClick={undoGone}>Undo</button>
        </div>
      )}

      {archivedLane && archivedLane.agent.archived && (
        <div className={folderCss.quiet} data-archive-gone="" role="status">
          <span className={folderCss.quietText}>{`${namer.name(archivedLane.agent.workspace, archivedLane.agent.name, archivedLane.host)} archived.`}</span>
          <button type="button" className={folderCss.undo} data-archive-undo="" onClick={undoArchived}>Undo</button>
        </div>
      )}

      {archivedCount > 0 && (
        <div className={css.drawer} data-archive-drawer="" data-archive-open={drawerOpen ? 'true' : 'false'}>
          {drawerOpen && (
            <div className={css.drawerList} data-rail-scroll="">
              <section className={css.drawerGroup} data-archived-projects="">
                <div className={css.drawerGroupHead}>
                  <span>ARCHIVED PROJECTS</span>
                  <DrawerHeadDot tone={archivedProjectsTone} said={archivedProjectsSaid} slot="projects" />
                </div>
                {drawerProjects.map((entry) => (
                  <div key={entry.project.id}>{moduleFor(entry)}</div>
                ))}
              </section>
              <section className={css.drawerGroup} data-archived-seats="">
                <div className={css.drawerGroupHead}>
                  <span>ARCHIVED AGENTS</span>
                  <DrawerHeadDot tone={archivedSeatsTone} said={archivedSeatsSaid} slot="seats" />
                </div>
                {archivedSeats.map((entry) => (
                  <div key={entry.seat.id}>{archivedSeatFor(entry)}</div>
                ))}
              </section>
            </div>
          )}
        </div>
      )}

      {
}
      <div className={css.foot} data-rail-foot="">
        <div className={css.three} data-foot-row="">
          {!q && (
            <button type="button" className={css.footButton} data-new-project="" onClick={() => setAddProjectOpen(true)}>
              <span className={css.footGlyph} aria-hidden="true">{ADD_GLYPH}</span>
              <span>New project</span>
            </button>
          )}
          {!q && (
            <button type="button" className={css.footButton} data-new-folder="" onClick={() => makeFolder()}>
              <span className={css.footGlyph} aria-hidden="true">{NEW_FOLDER_GLYPH}</span>
              <span>New folder</span>
            </button>
          )}
          {archivedCount > 0 && (drawerForced ? (
            <div className={css.footButton} data-archive-row="" aria-label={`Archived, ${archivedCount}`}>{drawerRow}</div>
          ) : (
            <button
              type="button"
              className={css.footButton}
              data-archive-row=""
              aria-label={`Archived, ${archivedCount}`}
              aria-expanded={drawerOpen}
              onClick={toggleArchive}
            >
              {drawerRow}
            </button>
          ))}
        </div>
      </div>

      {
}
      {assistantCorner}
      {/* QUICK LOOK: the card a held Space opens beside a lane's row, drawn over the window in its own layer. */}
      <QuickLook railRef={railRef} laneOf={peekLane} />
      {/* THE FOOTER'S + PROJECT LEFT FOR THE LIST'S OWN LAST LINE (slim line 2, passed 8 Oct 2026): "New project", after
          the last project, where the next one lands. Add agent stays on every project's menu and on the plus each
          project head carries (EstateRail `addLaneTo`), so creation is still offered under the project it creates in. */}
      {/* THE ROW MENU, mounted once for the whole rail and only while one is
          open. It positions in client coordinates against a fixed backdrop, so
          where in this tree it hangs decides nothing about where it draws; it
          hangs here, at the end of the rail, because the rail is what opens it
          and what closes it. See RowMenu.tsx for the dismissal rules. */}
      {/* A PROJECT MENU'S ROWS ARE REBUILT ON EVERY RENDER, so the chat item's
          unseen count is the count NOW and not the count at the right click;
          the rail re-renders on the chat store's own arrivals. The row order
          and ids are stable, so RowMenu's keyed buttons keep their focus. */}
      {/* THE 1.5 PX CLAY LINE where a release now lands, between rows on the top level or inside an open folder. */}
      {reorder.aim?.line && (
        <div
          className={folderCss.dropLine}
          data-drop-line=""
          style={{ top: reorder.aim.line.y - 0.75, left: reorder.aim.line.x, width: reorder.aim.line.w }}
        />
      )}
      {menu && (
        <RowMenu
          at={menuNow(menu)}
          onClose={() => setMenu(null)}
        />
      )}
      {/* A NOTE FROM THE INBOX IN THE AIR, on its way to a lane's row (rail/PassBox). */}
      <PassGhost />
    </aside>
  );
}

/** What a drawer head's dot says, spoken: the head draws no number, so the sentence is the only word it has. */
function drawerHeadSaid(tone: OneDotTone | null, what: string): string | null {
  return tone === null ? null : `${what} have something for you`;
}

/** A DRAWER HEAD'S ONE DOT (ask bacd6f): the dot of a head's rule, or nothing at all. Never a digit. */
function DrawerHeadDot({ tone, said, slot }: { tone: OneDotTone | null; said: string | null; slot: string }): JSX.Element | null {
  if (tone === null || said === null) return null;
  return (
    <span className={countsCss.counts} data-drawer-head-dot={slot}>
      <span className={countsCss.said} role="img" aria-label={said}>
        <OneDot tone={tone} />
      </span>
    </span>
  );
}



function HiddenDot({ seats, needs, below, notes }: {
  seats: readonly Agent[];
  needs: ReadonlySet<string>;
  below: Record<string, SeatBelow>;
  /** The notes for him by seat (rail/railNotes). */
  notes: Readonly<Record<string, RailNote | undefined>>;
}): JSX.Element {
  const lanes = seats.map((a) => {
    const need = needs.has(a.id);
    return {
      account: agentAccount(a.id) !== null,
      question: need || notes[a.id]?.question === true,
      /* A note only to read is a row's plain count, not a call (12 Nov 2026), so it lights no hidden line either. */
      read: false,
      working: !need && (a.status === 'working' || below[a.id]?.kind === 'working'),
    };
  });
  const tone = headDot(false, lanes);
  const said = tone === null ? null
    : tone === 'working' ? hiddenWorkingSaid(lanes.filter((lane) => lane.working).length)
      : tone === 'account' ? hiddenAccountSaid(lanes.filter((lane) => lane.account).length)
        : hiddenForHimSaid(lanes.filter((lane) => lane.question).length);
  return (
    <span className={countsCss.counts} data-hidden-dot={tone ?? ''}>
      {tone !== null && said !== null && (
        <span className={countsCss.said} role="img" aria-label={said}>
          <OneDot tone={tone} />
        </span>
      )}
    </span>
  );
}
