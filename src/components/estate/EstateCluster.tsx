


import {
  Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState,
  type JSX, type ReactNode,
} from 'react';
import { showAgent, useStore } from '../../store/useStore';
import { useOnboardingStore } from '../../store/onboardingStore';
import { isPublicEdition } from '../../lib/edition';
import { canonicalHost } from '../../lib/lanes';
import type { Machine as OwnMachine } from '../../types/estate';
import { inboxRead } from '../../lib/answers';
import { laneAddressArchived, laneAddressKey } from '../../lib/laneMap';
import { sweptOf } from '../../lib/laneAdoptRecord';
import { INBOX_NOT_READ_YET, feedRows, laneAddressesIn } from '../../lib/answers';
import {
  CLOCK_TICK_MS, OBSERVATION_TICK_MS, ageShortText,
  fetchObservation, observationAt, type Observation,
} from '../../lib/estateInstruments';
import {
  MACHINES_SCHEMA, MACHINES_PATH, decodeMachines, estateState, machineLevels,
  machineVerdict, readWhen, type Machine, type MachinesBody, type Tone,
} from '../../lib/estateMachines';
import { runningAgents, runningGap, runningLine, runningSentence } from '../../lib/estateRunning';
import { useTip } from '../../lib/tips';
import { sweepCadence } from '../../lib/viewVisibility';
import { MachineCard, PublicMachineCard } from './MachineCard';
import {
  MACHINES_TRAY, agentsOn, checkMachines, readingTone, thisMacFirst, trayHeadline, trayState, useMachineReadings,
  type MachineReading,
} from '../onboarding/machines/machineStatus';
import overlay from '../dialogs/overlay.module.css';
import { useBatteryReadings } from '../TopBarBattery';
import { SeatsTray } from './SeatsTray';
import { RunningTray } from './RunningTray';
import { RunningCount } from './RunningCount';
import { jumpToNextWaiting, waitingNow } from '../../lib/waitingLanes';
import { useLaneNames } from '../../lib/laneNames';
import { oldestWaitingMs, snoozedWaiting, topBarInboxCount, waitingHeadline } from '../../lib/inboxWaiting';
import { useWaitingList } from '../../lib/inboxSharesLive';
import { inboxCountWords, isChatAsk } from '../../lib/inboxChatAsks';
import { useAlertMarks } from '../../lib/useAlertMarks';
import InboxTray, { InboxTrayFoot } from './InboxTray';
import { RegionBoundary } from '../ErrorBoundary';
import SetGlyph, { GlyphMarkup } from '../avatar/SetGlyph';
import { meterGlyph } from '../avatar/glyphSet';
import css from './EstateCluster.module.css';
import { SEATS_TRAY_EVENT, noteSeatsTrayOut } from '../../lib/seatsTrayDoor';
import { INBOX_TRAY_EVENT, openAllInbox, openInboxPanel } from '../../lib/inboxDoor';
import { inboxFold, pressInboxFold } from '../../lib/inboxFold';
import { rowWaitsOnHim } from '../../lib/inboxPanelLook';
import SafeViewKey from './SafeViewKey';
import {
  NEXT_UPDATE_PATH, NEXT_UPDATE_SCHEMA, decodeNextUpdate, markLabel, markTip, stageLine, stageTone, updateOnItsWay,
  type NextUpdate,
} from '../../lib/nextUpdate';
import { macZone } from '../../lib/macClock';
import { UpdateCard, UpdateFoot } from './UpdateCard';



const AddMachineDialog = lazy(() => import('../onboarding/machines/AddMachineDialog'));



export type EstateTray = 'machines' | 'seats' | 'inbox' | 'running' | 'update';

/* ---------------------------------------------------------------- the marks
 *
 * THE INSTRUMENTS WEAR THE SET (the full look, 9 Oct 2026; the nine screens and the glyph set, passed 8 Oct 2026 at
 * 03:53Z and 03:55Z). The hub door is the screen, the machines door the upload mark the passed pictures draw in its
 * place, the seats door the set's meter, five thin ticks rising to a node, in place of the row of equal cells, the inbox
 * the set's tray, and search the set's lens in a field of its own. Each glyph rests in the quiet tone; a door's tone
 * still colours its mark when it is watching or faulted, so a fault in the estate still shows in the bar. */

/** The meter at the pill's size, its node on the tick of the seats' week left (none when there is no reading). */
function MeterMark({ left }: { left: number | null }): JSX.Element {
  return <GlyphMarkup svg={meterGlyph(left)} name="top-meter" size={16} className={css.mark} />;
}



function MachineGlyph({ kind, tone }: { kind: 'laptop' | 'server' | 'unknown'; tone: Tone }): JSX.Element {
  return (
    <i className={css.machineGlyph} data-machine-kind={kind} data-tone={tone} aria-hidden="true" />
  );
}

/* ------------------------------------------------------- reading the sources */

/** The machine kind, off the feed's own id and role, never off its position in
 *  the list. `server` is the estate's one always on box; anything a Mac's own
 *  words name is a laptop; anything else is unknown. */
function machineKind(machine: Machine): 'laptop' | 'server' | 'unknown' {
  const words = `${machine.id} ${machine.name} ${machine.role}`.toLowerCase();
  if (words.includes('server')) return 'server';
  if (words.includes('mac') || words.includes('book')) return 'laptop';
  return 'unknown';
}


/* ---------------------------------------------------------------- the pills */

interface PillProps {
  id: EstateTray | 'search';
  tone: Tone;
  open: boolean;
  label: string;
  sentence: string;
  onPress: () => void;
  /* A NODE, so a child drawn only under a condition (the requests count, only
   * while something is stuck) type checks as `false` beside the mark. */
  children: ReactNode;
  extra?: string;
}

function Pill({ id, tone, open, label, sentence, onPress, children, extra }: PillProps): JSX.Element {
  const tip = useTip();
  return (
    <button
      type="button"
      className={`${css.pill} ${extra ?? ''}`}
      data-estate-instrument={id}
      data-tone={tone}
      aria-expanded={open}
      aria-label={label}
      data-tip={tip(sentence)}
      onClick={onPress}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------- the waiting count */

/** What the count says, aloud and in its tip. */
export function waitingSentence(n: number): string {
  return n === 1
    ? '1 agent is waiting on you. Go there with ⌘J.'
    : `${n} agents are waiting on you. ⌘J goes to each in turn, longest waiting first.`;
}



function WaitingCount(): JSX.Element | null {
  useLaneNames();
  const tip = useTip();
  useStore((s) => s.attentionVersion);
  useStore((s) => s.projects);
  useStore((s) => s.answers);
  useStore((s) => s.answerDispositions);
  useStore((s) => s.answerSnoozes);
  useStore((s) => s.snoozeClock);
  useStore((s) => s.laneMap);
  const n = waitingNow().length;
  if (n === 0) return null;
  const sentence = waitingSentence(n);
  return (
    <button
      type="button"
      className={`${css.pill} ${css.waiting}`}
      data-estate-waiting-count={String(n)}
      aria-label={sentence}
      data-tip={tip(sentence)}
      onClick={() => { jumpToNextWaiting(); }}
    >
      <span className={css.waitPip} aria-hidden="true" />
      <span className={`mono ${css.value}`}>{n}</span>
    </button>
  );
}

/* ------------------------------------------- the public edition's machines */

/**
 * THE PERSON'S OWN MACHINES (DESIGN.md section 7), the public edition only:
 * This Mac first, each with its status word, its agent count and, on a press,
 * its three actions. Every word is a reading of the machine (see
 * `machineStatus`); the estate feed is not read in this edition at all.
 */
function PublicMachinesTray({ machines, readings }: {
  machines: readonly OwnMachine[];
  readings: Record<string, MachineReading>;
}): JSX.Element {
  const projects = useStore((s) => s.projects);
  return (
    <div className={css.machinesTray} data-estate-tray="machines" data-machines-public="">
      {machines.length === 0 && <p className={css.blindLine} data-machines-none="">{MACHINES_TRAY.none}</p>}
      {thisMacFirst(machines).map((machine) => (
        <PublicMachineCard
          key={machine.id}
          machine={machine}
          reading={readings[machine.id]}
          agents={agentsOn(machine, projects)}
          glyph={<MachineGlyph kind={canonicalHost(machine.host) === 'local' ? 'laptop' : 'server'}
            tone={readingTone(readings[machine.id])} />}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- the cluster */

/** The dress a door handed into the calm bar's quiet capsule wears: the capsule's own door, and its glyph's. */
export interface QuietDoorDress {
  door: string;
  mark: string;
}

const QUIET_DOOR_DRESS: QuietDoorDress = { door: css.quietDoor, mark: css.mark };

export default function EstateCluster({ lead = null, doors = true, quietDoors = false, quietLast }: {
  /** The door drawn first in the instruments' capsule: the hub queue's, which the top bar hands in so the passed
   *  pictures' one capsule (screen, upload, meter, inbox) holds it. Null draws none. */
  lead?: ReactNode;
  /** False draws no door on the bar at all (the first prototype's top bar, passed 16 Oct 2026 at 09:50Z): no capsule,
   *  no Search field and no rule. The drawer still comes down from under the bar when a door elsewhere asks for it,
   *  the bottom bar's account door bringing the seats tray. */
  doors?: boolean;
  

  quietDoors?: boolean;
  

  quietLast?: (dress: QuietDoorDress) => ReactNode;
} = {}): JSX.Element {
  const tip = useTip();
  const [tray, setTray] = useState<EstateTray | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [feed, setFeed] = useState<Observation<MachinesBody> | null>(null);
  const [updateFeed, setUpdateFeed] = useState<Observation<NextUpdate> | null>(null);
  const readings = useBatteryReadings(true, true);
  

  const slabRef = useRef<HTMLElement | null>(null);
  const clusterRef = useRef<HTMLDivElement | null>(null);
  const answers = useStore((s) => s.answers);
  /* THE INBOX TRAY OWNS ITS OWN STATE (components/estate/InboxTray): the open
     message, the keyboard and the document view. The cluster lends it the
     drawer's scroll box and asks it first when Escape is pressed. */
  const trayBodyRef = useRef<HTMLDivElement | null>(null);
  const inboxEscape = useRef<(() => boolean) | null>(null);
  /* THE ACCOUNTS TRAY'S OWN FIRST ESCAPE (ask ac4478): while its add sheet or its remove question is out, Escape puts that
   * away and leaves the tray out, as the inbox tray's own Escape does. */
  const seatsEscape = useRef<(() => boolean) | null>(null);
  const answerMarks = useStore((s) => s.answerDispositions);
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  const searchOpen = useStore((s) => s.files);
  

  const publicTray = isPublicEdition();
  const ownMachines = useOnboardingStore((s) => s.machines);
  const ownReadings = useMachineReadings((s) => s.readings);
  const [adding, setAdding] = useState(false);

  

  useEffect(() => (publicTray ? undefined : sweepCadence({
    every: OBSERVATION_TICK_MS,
    run: async () => {
      const next = await fetchObservation(MACHINES_PATH, MACHINES_SCHEMA, decodeMachines, Date.now());
      setFeed(next);
      setNow(Date.now());
    },
  })), [publicTray]);

  

  useEffect(() => (publicTray ? undefined : sweepCadence({
    every: OBSERVATION_TICK_MS,
    run: async () => {
      const next = await fetchObservation(NEXT_UPDATE_PATH, NEXT_UPDATE_SCHEMA, decodeNextUpdate, Date.now());
      setUpdateFeed((was) => (next.kind === 'unreadable' && was?.kind === 'read' ? was : next));
    },
  })), [publicTray]);

  /* A machine with no reading yet is read now, once: at the first draw, and
   * when Add machine puts a new one in the list. */
  useEffect(() => {
    if (!publicTray) return;
    const readings = useMachineReadings.getState().readings;
    const unread = ownMachines.filter((machine) => !readings[machine.id]);
    if (unread.length > 0) checkMachines(unread);
  }, [publicTray, ownMachines]);

  /* Opening the tray reads every machine again, so what it shows is now. A
   * machine whose reading is still in flight is already being read now. */
  useEffect(() => {
    if (!publicTray || tray !== 'machines') return;
    const readings = useMachineReadings.getState().readings;
    checkMachines(useOnboardingStore.getState().machines.filter((machine) => readings[machine.id]?.word !== 'checking'));
  }, [publicTray, tray]);


  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const close = useCallback((from: EstateTray) => {
    setTray(null);
    /* The door that opened the tray takes its focus back: the instrument's, or the calm bar's quiet door for it. */
    const pill = clusterRef.current?.querySelector<HTMLElement>(
      `[data-estate-instrument="${from}"], [data-top-door-tray="${from}"]`,
    );
    pill?.focus();
  }, []);

  /* ESC CLOSES AND AN OUTSIDE PRESS CLOSES, the estate door's own two, kept
   * because a ledge that only closes on its own mark is a pop up with extra
   * steps. The listener is armed only while a tray is out. */
  useEffect(() => {
    if (tray === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      /* AN OPEN MENU OWNS ITS ESCAPE: a document's bar menu in the tray
         (pane/DocMenu) closes on the press, and the drawer and the document
         it is showing stay where they are. */
      if (event.target instanceof Element
        && event.target.closest('[data-inbox-keys-open], [role="menu"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (tray === 'inbox' && inboxEscape.current?.()) return;
      if (tray === 'seats' && seatsEscape.current?.()) return;
      close(tray);
    };
    const onDown = (event: MouseEvent): void => {
      const target = event.target as Node | null;
      if (target === null) return;
      if (slabRef.current?.contains(target)) return;
      if (clusterRef.current?.contains(target)) return;
      /* A door elsewhere that opens this drawer (the bottom bar's account door, lib/seatsTrayDoor; ask 6fc067) is its
         own toggle, so its press is not an outside press. */
      if (target instanceof Element && target.closest('[data-tray-door]')) return;
      setTray(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown);
    };
  }, [tray, close]);

  const press = useCallback((next: EstateTray) => {
    setTray((was) => (was === next ? null : next));
  }, []);

  /* SETTINGS COMES UP OVER EVERYTHING, so a tray that is down goes back up as the sheet opens, however it was opened:
     the quiet capsule's own Settings door (a press inside the capsule is not an outside press), Command comma, the
     palette or the menu. Without it the tray waited under the sheet and took the first Escape. Read off the store, not
     drawn from it, so the cluster draws no more often than it did. */
  useEffect(() => useStore.subscribe((state, previous) => {
    if (state.settingsOpen && !previous.settingsOpen) setTray(null);
  }), []);

  

  useEffect(() => {
    const open = (): void => press('seats');
    window.addEventListener(SEATS_TRAY_EVENT, open);
    return () => window.removeEventListener(SEATS_TRAY_EVENT, open);
  }, [press]);
  useEffect(() => { noteSeatsTrayOut(tray === 'seats'); }, [tray]);
  /* A FOLDED PROJECT HEAD'S PRESS, where the app draws no inbox panel, brings the inbox tray down (lib/inboxDoor). */
  useEffect(() => {
    const show = (): void => setTray('inbox');
    window.addEventListener(INBOX_TRAY_EVENT, show);
    return () => window.removeEventListener(INBOX_TRAY_EVENT, show);
  }, []);

  /* ---------- the machines reading ---------- */
  const clock = Math.max(now, Date.now());
  const reading = observationAt(feed, clock);
  const machines = reading?.kind === 'read' ? reading.body.machines : [];
  const state = estateState(machines, clock);
  const ownState = trayState(ownMachines, ownReadings);
  const ownHeadline = trayHeadline(ownMachines, ownReadings);
  /* WHY THE TRAY CANNOT ANSWER, said once in plain words: no file path, no ISO
   * stamp. A stale feed still draws its cards, so this line says how old. */
  const feedWhen = reading?.kind === 'read' ? readWhen(reading.observedAt, clock) : null;
  const machinesWhy = reading === null ? 'Checking the machines now.'
    : reading.kind === 'absent' ? 'No machine readings have arrived yet.'
      /* THE FEED'S OWN REASON STAYS OFF THE TRAY (polish item 6, 2026-09-25): it can be an ssh error,
       * a schema name or a path, none of which he can act on. He is told what happened and that DMUX
       * keeps reading, which it does on every observation tick. */
      : reading.kind === 'unreadable' ? 'The machine readings could not be loaded. SIMUX keeps trying.'
        : reading.stale ? `These readings stopped updating ${feedWhen ?? 'a while ago'}, so they may be out of date.`
          : null;
  /* The one answer the pill and the tray give: the headline when the feed was
   * read, and why not when it was not. */
  const machinesLine = publicTray ? ownHeadline : reading?.kind === 'read' ? state.reason : machinesWhy ?? state.reason;
  /* A FEED THAT WAS READ AND LISTS NO MACHINE drew an empty tray under its heading; it says so. */
  const machinesBody = machinesWhy ?? (machines.length === 0 ? 'No machine has reported yet.' : null);

  /* ---------- the seats reading ---------- */
  /* The pill reads the tray's own merged lists, so its count and the tray's headline agree. */
  /* The door opens the list of accounts. It carries no figure of its own: each account's figures are its own, read in
   * the list, and nothing here adds accounts together. */
  const accountsSentence = 'Your accounts and what each one reports.';


  /* ---------- the inbox reading ---------- */
  /* A seat the leave rule archived is not a lane he put away: its lane was destroyed, and a note it filed first
   * still counts here and still stands in the drop (lib/laneMap `laneArchived`, 10 Oct 2026). */
  const swept = useStore((s) => sweptOf(s.laneAdopt));
  const archived = useMemo(
    () => new Set(laneAddressesIn(feedRows(answers))
      .filter((address) => laneAddressArchived(projects, laneMap, address, swept))
      .map(laneAddressKey)),
    [projects, laneMap, answers, swept],
  );
  const alertMarks = useAlertMarks();
  const inbox = useMemo(() => inboxRead(answers, alertMarks, archived), [answers, alertMarks, archived]);
  /* ONE READING FOR THE PILL, THE HEADING AND THE LIST: every answer still
   * waiting on him, one row each (lib/inboxWaiting). The pill used to count
   * lanes holding anything unticked while the list drew only unread notes one
   * lane at a time, so it read "6 lanes" over a list of one. */
  const snoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  /* AND THE RAIL READS THIS VERY LIST (lib/inboxSharesLive; ask 0137f9, 12 Nov 2026): every project head, agent row and
   * Assistant's block take their share of it, so the shares always sum to this figure. */
  const waiting = useWaitingList();
  /* EVERY SNOOZED NOTE, so the tray can list them with their return times and
   * nothing is hidden for good. */
  const snoozed = useMemo(
    () => snoozedWaiting(feedRows(answers), answerMarks, archived, snoozes, snoozeClock),
    [answers, answerMarks, archived, snoozes, snoozeClock],
  );
  const oldestMs = oldestWaitingMs(waiting, clock);
  const inboxAge = oldestMs === null ? null : ageShortText(oldestMs);
  /* THE QUIET INBOX COUNT'S READING: the notes on that same list that ask him something (the inbox panel's own rule,
   * lib/inboxPanelLook `rowWaitsOnHim`) plus every unread delivered note, on every host (lib/inboxWaiting
   * `topBarInboxCount`). `asksHim` keeps the asks alone: the gold dot beside the figure still means a note asks him. */
  const asksHim = useMemo(() => waiting.filter((item) => rowWaitsOnHim(item.row)).length, [waiting]);
  const inboxCount = useMemo(() => topBarInboxCount(waiting), [waiting]);
  const chatAsksIn = useMemo(() => waiting.some(isChatAsk), [waiting]);
  const inboxWhy = inbox.kind === 'unreadable'
    ? `${inbox.detail.charAt(0).toUpperCase()}${inbox.detail.slice(1)}.`
    : null;

  /* ---------- the running reading ---------- */
  const subagentsFeed = useStore((s) => s.subagentsFeed);
  const runStarted = useStore((s) => s.beltRunStarted);
  const running = useMemo(
    () => runningAgents({ projects, subagentsFeed, runStarted, now: clock }),
    [projects, subagentsFeed, runStarted, clock],
  );
  const runningBlind = useMemo(
    () => runningGap({ projects, subagentsFeed, now: clock }, running),
    [projects, subagentsFeed, clock, running],
  );
  const openRunning = useCallback((agentId: string) => {
    setTray(null);
    showAgent(agentId);
  }, []);

  /* ---------- the next update ---------- */
  /* An update on its way, or null: then the quiet capsule draws no mark at all. Judged against the clock of the moment,
   * as the machines reading is, so an expired feed says its age. */
  const coming = publicTray ? null : updateOnItsWay(observationAt(updateFeed, clock));
  const nothingComing = coming === null;
  /* The card goes back up with its mark: an update that lands, or that the estate stops naming, leaves no card open
   * over the bar with nothing under it. */
  useEffect(() => {
    if (tray === 'update' && nothingComing) setTray(null);
  }, [tray, nothingComing]);


  const trayWords: Record<EstateTray, { label: string; line: string; read: string }> = {
    machines: {
      label: 'Machines',
      line: publicTray ? ownHeadline : reading?.kind === 'read' ? state.reason : 'Cannot tell yet.',
      read: '',
    },
    seats: {
      label: 'Accounts',
      line: accountsSentence,
      read: 'READ',
    },
    inbox: {
      label: 'Inbox',
      /* THE HEADING COUNTS THE ROWS THE LIST SHOWS, from the one reading the
       * pill draws, so the three can never disagree. It is the tray's answer. */
      line: inbox.kind === 'unreadable'
        ? (inbox.detail === INBOX_NOT_READ_YET ? 'Loading your messages.' : "Your messages can't be reached right now.")
        : waitingHeadline(waiting),
      /* NO CORNER WORD. It said READ, which named nothing he could do. */
      read: '',
    },
    running: {
      label: 'Running',
      line: runningLine(running),
      read: '',
    },
    /* THE NEXT UPDATE CARD'S HEAD is its title alone; the stage is the card's first line, with its dot (UpdateCard). */
    update: {
      label: 'Your next update',
      line: coming === null ? '' : stageLine(coming.update),
      read: '',
    },
  };
  const words = tray === null ? null : trayWords[tray];

  /* ---------- the calm bar's quiet doors ---------- */
  

  const openInboxFromCount = (): void => {
    const st = useStore.getState();
    if (st.stageProto.inboxPanel) {
      setTray(null);
      if (!inboxFold().state.folded && st.answersLane === null && st.inboxProject === null) {
        pressInboxFold(true);
      } else {
        

        openAllInbox();
      }
      return;
    }
    openInboxPanel(() => press('inbox'), () => setTray(null));
  };
  const usageSentence = accountsSentence;
  const inboxSentence = inbox.kind !== 'read'
    ? trayWords.inbox.line
    : inboxCount === 0 ? 'Nothing in your inbox waits on you.'
      /* A QUESTION IN AN AGENT'S CHAT IS IN THE COUNT (lib/inboxChatAsks, 12 Nov 2026), so the line names both. */
      : chatAsksIn ? inboxCountWords(inboxCount, waiting.filter(isChatAsk).length)
        : inboxCount === 1 ? '1 note waits on you. Show every lane in the inbox.'
          : `${inboxCount} notes wait on you. Show every lane in the inbox.`;
  /* The quiet capsule's name says every door it holds, the update's only while it is drawn. */
  const capsuleLabel = coming === null
    ? (quietLast === undefined ? 'Safe view, usage and inbox' : 'Safe view, usage, inbox and settings')
    : (quietLast === undefined ? 'Safe view, next update, usage and inbox' : 'Safe view, next update, usage, inbox and settings');

  return (
    <>
      {
}
      {!doors && quietDoors && (
        <div
          className={css.quietDoors}
          role="group"
          aria-label={capsuleLabel}
          ref={clusterRef}
          data-top-doors=""
        >
          {/* SAFE VIEW (ask 6d6f2d, 28 Oct 2026), the capsule's first door: client and project names, usage and accounts
            * hidden for a picture or a call (SafeViewKey, lib/safeView). First, as the update's door is, because the
            * capsule grows to its left and the doors he knows never move. */}
          <SafeViewKey dress={QUIET_DOOR_DRESS} />
          <span className={css.quietRule} aria-hidden="true" />
          {coming !== null && (
            <>
              <button
                type="button"
                className={`${css.quietDoor} ${css.updateDoor}`}
                data-top-door="update"
                data-top-door-tray="update"
                data-update-tone={stageTone(coming.update.stage)}
                aria-expanded={tray === 'update'}
                aria-label={markLabel(coming.update, tray === 'update')}
                data-tip={tip(markTip(coming.update))}
                onClick={() => press('update')}
              >
                <SetGlyph name="top-update" size={15} className={`${css.mark} ${css.updateMark}`} />
              </button>
              <span className={`${css.quietRule} ${css.updateRule}`} aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            className={css.quietDoor}
            data-top-door="usage"
            data-top-door-tray="seats"
            data-safe-usage=""
            aria-expanded={tray === 'seats'}
            aria-label={`${tray === 'seats' ? 'Close' : 'Open'} accounts. ${usageSentence}`}
            data-tip={tip(usageSentence)}
            onClick={() => press('seats')}
          >
            <MeterMark left={null} />
            {
}

          </button>
          <span className={css.quietRule} aria-hidden="true" />
          <button
            type="button"
            className={css.quietDoor}
            data-top-door="inbox"
            data-top-inbox-count={inbox.kind === 'read' ? String(inboxCount) : ''}
            aria-label={inboxSentence}
            data-tip={tip(inboxSentence)}
            onClick={openInboxFromCount}
          >
            {inbox.kind === 'read' && asksHim > 0 && <span className={css.quietAsk} data-top-inbox-ask="" aria-hidden="true" />}
            <SetGlyph name="top-inbox" size={15} className={css.mark} />
            {inbox.kind === 'read'
              ? <span className={css.quietFigure} data-quiet={inboxCount === 0 ? '' : undefined}>{inboxCount}</span>
              : <span className={`${css.value} ${css.blindValue}`} data-top-inbox-blind="" aria-hidden="true" />}
          </button>
          {quietLast !== undefined && (
            <>
              <span className={css.quietRule} aria-hidden="true" />
              {quietLast(QUIET_DOOR_DRESS)}
            </>
          )}
        </div>
      )}

      {doors && <>
      <div className={css.cluster} role="group" aria-label="Workspace instruments" ref={clusterRef}>
        {/* ONE QUIET CAPSULE (the nine screens, 8 Oct 2026): the doors stand in one field, a hairline between each. */}
        <span className={css.caps}>
        {lead}
        {/* MACHINES */}
        <Pill
          id="machines"
          tone={publicTray ? ownState.tone : state.tone}
          open={tray === 'machines'}
          label={`${tray === 'machines' ? 'Close' : 'Open'} the machines tray. ${machinesLine}`}
          sentence={`Machines: ${machinesLine}`}
          onPress={() => press('machines')}
        >
          <SetGlyph name="top-upload" size={15} className={css.mark} />
          <span className={css.machineGlyphs}>
            {publicTray
              ? thisMacFirst(ownMachines).map((machine) => (
                <MachineGlyph
                  key={machine.id}
                  kind={canonicalHost(machine.host) === 'local' ? 'laptop' : 'server'}
                  tone={readingTone(ownReadings[machine.id])}
                />
              ))
              : machines.map((machine) => (
                <MachineGlyph
                  key={machine.id}
                  kind={machineKind(machine)}
                  tone={machineVerdict(machine, machineLevels(machine), clock).tone}
                />
              ))}
          </span>
        </Pill>

        {/* SEATS */}
        <Pill
          id="seats"
          tone="rest"
          open={tray === 'seats'}
          label={`${tray === 'seats' ? 'Close' : 'Open'} accounts. ${accountsSentence}`}
          sentence={accountsSentence}
          onPress={() => press('seats')}
        >
          <MeterMark left={null} />
        </Pill>

        {/* INBOX */}
        <Pill
          id="inbox"
          tone={inbox.kind === 'unreadable' ? 'blind' : 'rest'}
          open={tray === 'inbox'}
          label={`${tray === 'inbox' ? 'Close' : 'Open'} the inbox tray. ${trayWords.inbox.line}`}
          sentence={trayWords.inbox.line}
          onPress={() => press('inbox')}
        >
          <SetGlyph name="top-inbox" size={15} className={css.mark} />
          {inbox.kind === 'read'
            ? (
              <span
                className={`mono ${css.value}`}
                data-estate-inbox-count={String(waiting.length)}
                data-estate-inbox-age={inboxAge ?? ''}
              >
                {waiting.length}{inboxAge === null ? '' : ` · ${inboxAge}`}
              </span>
            )
            : <span className={`${css.value} ${css.blindValue}`} data-estate-inbox-blind="" aria-hidden="true" />}
        </Pill>

        {/* WAITING ON YOU: the ⌘J count, beside the inbox, absent at zero. */}
        <WaitingCount />

        {/* RUNNING */}
        <Pill
          id="running"
          tone={running.length > 0 ? 'rest' : 'blind'}
          open={tray === 'running'}
          label={`${tray === 'running' ? 'Close' : 'Open'} the running tray. ${running.length} agent${running.length === 1 ? '' : 's'} working.`}
          sentence={runningSentence(running)}
          onPress={() => press('running')}
        >
          <span className={css.live} data-live={running.length > 0 ? '' : undefined} aria-hidden="true" />
          <span className={`mono ${css.value}`} data-estate-running-count={String(running.length)}>{running.length}</span>
        </Pill>

        </span>

        {
}
        <Pill
          id="search"
          tone="blind"
          open={searchOpen}
          label={`${searchOpen ? 'Close' : 'Open'} Search.`}
          sentence="Search all inboxes and archived messages."
          extra={css.search}
          onPress={() => {
            setTray(null);
            useStore.getState().toggleFiles();
          }}
        >
          <SetGlyph name="top-search" size={14} className={css.mark} />
          <span className={css.searchWord}>Search</span>
          <span className={`mono ${css.kcap}`} aria-hidden="true">⌘E</span>
        </Pill>
      </div>

      <span className={css.sep} aria-hidden="true" data-estate-rule="" />
      </>}

      {/* THE DRAWER. One slab, sized per tray, sliding out from under the bar.
          Not a dialog: see the file header. */}
      {tray !== null && words !== null && (
        <section
          className={css.slab}
          data-estate-drawer={tray}
          ref={slabRef}
          aria-label={words.label}
        >
          <div className={css.slabHead}>
            {tray !== 'seats' && <>
            {/* THE SHEET'S HEAD AS TILE 3 DRAWS IT (the full look, 9 Oct 2026; the nine screens, passed 8 Oct at 03:53Z):
                the tray's name in plain words, then its sentence, then a close in the set's thin line. */}
            <span className={css.eyebrow} data-estate-tray-title="">{words.label}</span>
            {/* The next update card's head is its title alone: its stage is the card's own first line, with its dot. */}
            {tray === 'update'
              ? <span className={css.prov} />
              : tray === 'running'
                ? <RunningCount count={running.length} line={words.line} className={css.headLine} />
                : <span className={css.headLine} data-estate-headline={tray}>{words.line}</span>}
            {words.read !== '' && <span className={`mono ${css.headRead}`}>{words.read}</span>}
            </>}
            <button type="button" className={css.close} aria-label="Close the tray" onClick={() => close(tray)}>
              <SetGlyph name="ctl-close" size={13} />
            </button>
          </div>

          <div className={css.slabBody} ref={trayBodyRef}>
            {tray === 'machines' && publicTray && <PublicMachinesTray machines={ownMachines} readings={ownReadings} />}

            {tray === 'machines' && !publicTray && (
              <div className={css.machinesTray} data-estate-tray="machines">
                {machinesBody !== null && <p className={css.blindLine} data-estate-machines-blind="">{machinesBody}</p>}
                {machines.map((machine) => (
                  <MachineCard key={machine.id} machine={machine} now={clock} glyph={
                    <MachineGlyph kind={machineKind(machine)}
                      tone={machineVerdict(machine, machineLevels(machine), clock).tone} />
                  } />
                ))}
              </div>
            )}

            {tray === 'seats' && <SeatsTray readings={readings} onClose={() => close('seats')} escapeRef={seatsEscape} />}

            {/* THE INBOX TRAY STANDS BEHIND A BOUNDARY
                (components/ErrorBoundary): a throw inside one draws a quiet
                panel in the tray body, and the bar, the tray's head and its
                close stay drawn and pressable. */}
            {tray === 'inbox' && (
              <RegionBoundary region="inbox-tray">
                <InboxTray
                  items={waiting}
                  snoozed={snoozed}
                  unreadable={inboxWhy}
                  now={clock}
                  scroller={trayBodyRef}
                  escapeRef={inboxEscape}
                  /* After OPEN IN TAB the tray gets out of the way and leaves
                     the keyboard with the tab it opened, not on the pill. */
                  onLeave={() => setTray(null)}
                />
              </RegionBoundary>
            )}

            {tray === 'running' && <RunningTray rows={running} gap={runningBlind} onOpen={openRunning} />}

            {tray === 'update' && coming !== null && <UpdateCard coming={coming} now={clock} />}
          </div>

          {tray === 'inbox' && <InboxTrayFoot onClose={() => close('inbox')} />}

          {/* WHEN IT INSTALLS stands in the foot, so it stays in view however many items the card above it holds. */}
          {tray === 'update' && coming !== null && (
            <footer className={css.slabFoot} data-update-foot="">
              <UpdateFoot coming={coming} now={clock} zone={macZone()} />
            </footer>
          )}

          {tray === 'machines' && publicTray && (
            <footer className={css.slabFoot} data-estate-machines-foot="">
              <span className={css.prov} />
              <button
                type="button"
                className={overlay.primary}
                onClick={() => {
                  setTray(null);
                  setAdding(true);
                }}
                data-machines-add=""
              >
                {MACHINES_TRAY.add}
              </button>
            </footer>
          )}

          {tray === 'machines' && !publicTray && <footer className={css.slabFoot} data-estate-machines-foot="">
              {/* THE LEGEND SPEAKS THE CARDS' OWN WORDS, so a colour and the
                  word beside it on a card mean one thing. It used to explain
                  colour against a line nobody could see. */}
              <span className={css.legend}>
                <span className={css.legendItem}><i data-tone="rest" aria-hidden="true" />Fine: needs nothing</span>
                <span className={css.legendItem}><i data-tone="watch" aria-hidden="true" />Check: look when you can</span>
                <span className={css.legendItem}><i data-tone="fault" aria-hidden="true" />Trouble: needs you now</span>
              </span>
              <span className={css.prov} />
              {feedWhen !== null && <span className={css.footRight}>Updated {feedWhen}</span>}
          </footer>}
        </section>
      )}

      {publicTray && adding && (
        <Suspense fallback={null}>
          <AddMachineDialog onClose={() => setAdding(false)} />
        </Suspense>
      )}
    </>
  );
}
