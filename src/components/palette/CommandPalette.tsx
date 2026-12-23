import { THEMES, selectedTheme } from '../../lib/themes';
/* The ⌘K command palette.
 *
 * Two kinds of row: every seat in the estate (rail order) and the commands.
 * Selection is keyboard-first, ↑↓ wrap, ↵ runs, Escape closes, and the query
 * is a plain substring match over name, title, workspace and project.
 *
 * The palette runs commands; it does not invent them. `Restart workspace` needs
 * control mode (the flagged CMUX CLI path), which is off, so the row renders
 * disabled and says why rather than quietly doing nothing. The two `Open …`
 * rows are the read-only shell actions in lib/reveal, and they follow the same
 * rule: their enabled state comes from the shell and from what is actually on
 * disk, never from whether this component was handed a callback. A prop that
 * exists proves nothing about a repository that does not. The two `Split …`
 * rows follow it too: the store caps a tab at MAX_PANES, so at the cap they are
 * disabled and named, the same as the tab strip's own split controls.
 *
 * The rule behind all three: a row is enabled only when running it would do
 * something. Whatever refuses the action, a flag, the disk, the store's own
 * cap, the palette asks it BEFORE offering the row, never after.
 */

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flatten, openAssistantChat, showAgent, useStore } from '../../store/useStore';
import {
  MAX_PANES,
  TERMINAL_SCALE_DEFAULT,
  TERMINAL_SCALE_MAX,
  TERMINAL_SCALE_MIN,
  type Agent,
  type Project,
} from '../../types/estate';
import {
  BLOCK_HINT,
  blockReason,
  hasNativeShell,
  isRepoPathShaped,
  openAgentDefinition,
  openRepository,
  probeReveal,
  revealBlock,
  revealFailed,
  seatDefinition,
  type ProbeState,
} from '../../lib/reveal';
import { useModalFocus } from '../../lib/modalFocus';
import { fetchSeatUsage, type SeatUsage } from '../../lib/seats';
import { failureText, reportFailure } from '../../lib/alert';
import { isPublicEdition } from '../../lib/edition';
import { ADD_SEAT_LABEL, NO_SEATS_LINE, machineHasNoSeats } from '../../lib/seatsEmpty';
import { useOnboardingStore } from '../../store/onboardingStore';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import ov from '../dialogs/overlay.module.css';
import css from './CommandPalette.module.css';
import { useTip } from '../../lib/tips';
import { hostKey } from '../../lib/presence';
import { jumpToNextWaiting, waitingNotes, waitingStops } from '../../lib/waitingLanes';
import { agentAsking, askingSeats } from '../../lib/attention';
import { laneWaitFor, laneWaitShown } from '../../lib/waitingOnLane';
import { useLaneNames, type LaneNamer } from '../../lib/laneNames';
import { headerState } from '../terminal/AgentHeader';
import { HELD_KIND_WORDS, heldTabsKey, heldTabsOfKey } from '../../lib/chatView';
import { openHeld } from '../../lib/heldOpen';
import { useQueuedMessages } from '../../lib/queuedMessages';
import { anythingWaits, countLine, openQueuedSheet, queuedSheetReachable } from '../composer/QueuedPill';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';

/** The seat a command acts on, resolved at the moment the row runs. */
export interface SeatContext {
  project: Project;
  agent: Agent;
}

export interface CommandPaletteProps {
  /** Open the seat's entry in AGENTS.md, read-only. */
  onOpenDefinition?: (ctx: SeatContext) => void;
  /** Reveal the project's repo, read-only. */
  onOpenRepository?: (ctx: SeatContext) => void;
  /** Control-mode only: restart the seat's CMUX workspace. */
  onRestartWorkspace?: (ctx: SeatContext) => void;
  /** Hand focus back to the terminal after a row that changes what is on it. */
  onFocusTerminal?: () => void;
}

/** What a lane's row says on its right, and the tone it says it in (tile 5 of the nine screens). */
export interface LaneStateWord {
  word: string;
  tone: 'ask' | 'live' | 'wait' | 'fault' | 'quiet';
  /** Where the lane sorts: what needs him first, then what works, then what waits, then a fault, then the quiet. */
  rank: number;
}

/** One lane as the palette draws it: its seat, its project's name and its state. */
interface LaneFacts {
  agentId: string;
  project: string;
  name: string;
  title: string;
  state: LaneStateWord;
}

interface Item {
  id: string;
  /** A lane, the one row that folds the quiet lanes, or a command. */
  kind: 'lane' | 'quiet' | 'cmd';
  label: string;
  /** What the row shows on the right. */
  hint: string;
  /** Lowercased match target. Always built from the canonical hint so a
   *  disabled row stays findable by the word it would normally show, plus the
   *  row's keywords, the words an operator would search for that the row does
   *  not happen to print. */
  hay: string;
  disabled: boolean;
  /** Long-form reason, when the short hint cannot carry it. */
  title?: string;
  run: () => void;
  /** A command's icon, a glyph of the set by name. */
  icon?: string;
  /** A lane row's facts. */
  lane?: LaneFacts;
  /** The quiet row's lanes, in rail order. */
  quiet?: LaneFacts[];
}

/**
 * THE STATE A LANE'S ROW SAYS, by the header's own ranking (AgentHeader `headerState`, itself the rail's one rule): his
 * question on its screen is Needs you; then Working; then a wait, named when the lane wrote whom it waits on; a fault of
 * the seat's own process says so; everything else is Quiet. Nothing is said that the app did not read.
 */
export function laneStateWord(status: Agent['status'], asking: boolean, waitsOn: string | null): LaneStateWord {
  const state = headerState(status, asking, waitsOn !== null);
  if (state === 'needs') return { word: 'Needs you', tone: 'ask', rank: 0 };
  if (state === 'working') return { word: 'Working', tone: 'live', rank: 1 };
  if (state === 'waiting') return { word: waitsOn === null ? 'Waiting' : `Waiting on ${waitsOn}`, tone: 'wait', rank: 2 };
  if (status === 'blocked') return { word: 'Blocked', tone: 'fault', rank: 3 };
  return { word: 'Quiet', tone: 'quiet', rank: 4 };
}

/**
 * THE LANES THAT NEED HIM, AS THE RAIL COUNTS THEM (the hub press of the new look, 10 Oct 2026, step 08). The rail's
 * Needs you head listed a lane by a note waiting in its inbox while this palette, which read only a question on a lane's
 * screen, put that lane eleventh under the wait it had written. So the set is the walk the rail's list is built on
 * (lib/waitingLanes `waitingStops`, which rail/needsYouRows maps one row to one stop): a lane held up on a question in
 * its pane, and a lane whose inbox holds a note that needs his reply, decision or unblocking.
 *
 * READ FROM THE WALK AND NOT FROM THE RAIL'S HOOK, because rail/needsYouRows takes its rows' words from the inbox tray,
 * and importing it would put the tray, the inbox page and the document pane into this file's graph for a set of ids.
 * The inputs are the ones that hook reads, so the two cannot name different lanes.
 */
function useLanesNeedingHim(): ReadonlySet<string> {
  const namer = useLaneNames();
  const projects = useStore((s) => s.projects);
  const attentionVersion = useStore((s) => s.attentionVersion);
  const answers = useStore((s) => s.answers);
  const answerDispositions = useStore((s) => s.answerDispositions);
  const answerSnoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const lanesQuiet = useStore((s) => s.lanesQuiet);
  const laneMap = useStore((s) => s.laneMap);
  const laneAdopt = useStore((s) => s.laneAdopt);
  return useMemo(() => {
    void attentionVersion;
    const notes = waitingNotes({ answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt });
    return new Set(waitingStops(askingSeats(), notes, projects).map((stop) => stop.agentId));
  }, [projects, attentionVersion, namer, answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, laneMap, laneAdopt]);
}

/** Names in one plain sentence: "Auditor", "Auditor and Web", "Auditor, Web and Scout". */
function namesSentence(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A command's icon from the set (tile 5): the set's own mark for what the row does. */
const COMMAND_ICONS: Readonly<Record<string, string>> = {
  'new-terminal': 'ctl-terminal',
  'split-right': 'ctl-split',
  'split-down': 'ctl-split',
  inspector: 'ctl-inspect',
  'jump-waiting': 'state-needs',
  'waiting-messages': 'ctl-open',
  glance: 'ctl-every-lane',
  answers: 'top-inbox',
  'answers-seat': 'top-inbox',
  'scale-up': 'ctl-expand',
  'scale-down': 'ctl-fold',
  'scale-reset': 'ctl-terminal',
  paper: 'top-light',
  ink: 'top-light',
  'compact-rail': 'ctl-menu',
  'comfortable-rail': 'ctl-menu',
  settings: 'ctl-settings',
  restart: 'ctl-terminal',
  definition: 'ctl-open',
  repository: 'ctl-open',
  'edit-agent': 'ctl-rename',
  'add-agent': 'ctl-add',
  'add-project': 'ctl-add',
  'new-folder': 'ctl-folder',
};

/** The icon for a command by its id; an account row wears the set's seat mark. */
function commandIcon(id: string): string {
  if (id.startsWith('seat')) return 'ctl-seat';
  /* A thing the lane holds wears the mark the Files key wore. */
  if (id.startsWith('held-')) return 'ctl-open';
  return COMMAND_ICONS[id] ?? 'ctl-more';
}

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** A control mode command with no handler behind it. Never a silent no-op. */
const UNWIRED = 'NOT WIRED';

/* The pane cap, said the same way on both surfaces.
 *
 * The store refuses a split past `MAX_PANES`, so at the cap these two rows had
 * nothing behind them: ↵ closed the palette as though something had happened
 * and the pane count did not move (R10-P1-2). The tab strip's split controls
 * already read the cap off the same constant and disable themselves; a command
 * must not be available on one surface and inert on another, so the palette
 * disables them too and names the reason, exactly how `Restart workspace`
 * reads while control mode is off. The long form is byte-for-byte the tab
 * strip's tooltip, because two different sentences for one rule is how the two
 * surfaces drift apart again. */
const CAP_HINT = `MAX ${MAX_PANES} PANES`;
const CAP_REASON = `Maximum ${MAX_PANES} panes`;

/* What an operator types when they want the text bigger.
 *
 * R12-P1-1 was found by searching the palette for `scale`, `font` and `zoom`
 * and getting `0 RESULTS` three times. The rows are named for what they do to
 * the terminal, which is the right label and none of those three words, so the
 * words go here instead: a command an operator cannot find is a command that
 * does not exist, and the fix for that is not to rename the row after a
 * keyword. */
const SCALE_WORDS = 'scale font zoom size text bigger smaller';

/** What a person types when they look for accounts. */
const SEAT_WORDS = 'account accounts login sign in';

/** The one account row: on a machine with no account yet, the door to add one through the provider's own sign in.
 *  An agent keeps the account it was added with, so the palette offers no account to switch to. */
function seatRows(
  usage: SeatUsage | null,
  host: string,
  lane: string,
  close: () => void,
  cmd: (
    id: string, label: string, hint: string, run: () => void,
    disabled?: boolean, shownHint?: string, title?: string, keywords?: string,
  ) => Item,
): Item[] {
  if (!lane || usage === null || usage.kind !== 'unavailable') return [];
  if (!isPublicEdition() || !machineHasNoSeats(host, usage)) return [];
  return [cmd('seats-empty', NO_SEATS_LINE, ADD_SEAT_LABEL, () => {
    close();
    useOnboardingStore.getState().openAddSeat(true);
  }, false, ADD_SEAT_LABEL, undefined, `${SEAT_WORDS} add`)];
}

export function CommandPalette({
  onOpenDefinition,
  onOpenRepository,
  onRestartWorkspace,
  onFocusTerminal,
}: CommandPaletteProps) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const open = useStore((s) => s.palette);
  const query = useStore((s) => s.paletteQuery);
  const index = useStore((s) => s.paletteIndex);
  const projects = useStore((s) => s.projects);
  const agentId = useStore((s) => s.agent);
  /* Who needs him, by a question on a lane's screen or a note waiting in its inbox: the rail's own list. */
  const needsHim = useLanesNeedingHim();
  /* The size the terminal is at right now. The three text-size rows are steps
   * from it, and both what they offer and whether they are offered at all
   * depend on it. */
  const scale = useStore((s) => s.terminalScale);
  /* The register, so the palette offers the other one. */
  const theme = useStore(selectedTheme);
  /* Whether the quiet lanes' row has been opened, for as long as the palette is open. */
  const [quietOpen, setQuietOpen] = useState(false);
  /* His messages on their way, for the "Waiting messages" row. */
  const queued = useQueuedMessages();
  useEffect(() => { if (!open) setQuietOpen(false); }, [open]);
  /* Control mode is behind a flag the store does not carry yet. Read it
   * defensively so the row lights up the day the flag lands, instead of
   * hardcoding `false` here and forgetting about it. */
  const controlMode = useStore(
    (s) => (s as unknown as { controlMode?: boolean }).controlMode ?? false,
  );

  /* How many panes the tab the operator would actually split has. A number, so
   * the selector cannot hand React a fresh object every render; 0 when the seat
   * has no session yet, which is never at the cap. */
  const panes = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    return tab ? tab.panes.length : 0;
  });
  const full = panes >= MAX_PANES;

  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  /* The one focus trap, shared with both dialogs. `aria-modal` on the panel
   * below is a claim about this; without it the first Tab left the palette for
   * the register toggle behind it (R10-P1-1). The terminal is where focus goes
   * if whatever opened the palette is gone by the time it closes. */
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal });
  const backdrop = useBackdropDismiss(() => useStore.getState().setPalette(false));

  const seat = useMemo<SeatContext | null>(() => {
    for (const project of projects) {
      const agent = project.agents.find((a) => a.id === agentId);
      if (agent) return { project, agent };
    }
    return null;
  }, [projects, agentId]);

  /* WHAT THE LANE IN FRONT HOLDS (lib/chatView `heldTabs`), as one string so a pane focus or a split never repaints
   * the palette: the rows that took the place of the lane header's Files key (12 Oct 2026). */
  const held = useStore((s) => heldTabsKey(s.sessions[agentId]));

  const repoPath = seat?.project.path ?? '';

  /* What is actually on disk behind this seat. Asked once per open per seat,
   * because the two `Open …` rows may not be offered on the strength of a path
   * string alone, the seeded estate has already shipped paths that exist on no
   * Mac. A failed check is `unreadable`, never `missing`: DMUX reports what it
   * observed, and "I could not look" is not an absence. */
  /* The estate's accounts, asked for once per open.
   *
   * Fetched rather than derived: the meter lives on the server and this app
   * runs on the Mac. Held as `null` while in flight so the rows can say
   * "reading the meter" instead of appearing as an empty account list, which
   * would read as "you have no accounts", a different and much more alarming
   * claim than "I have not asked yet". */
  const [seats, setSeats] = useState<SeatUsage | null>(null);
  const laneName = seat?.agent.workspace ?? '';
  const laneHost = seat ? hostKey(seat.project) : '';
  /* THE LOCKED NAMES: what a lane is called on screen. The ADDRESS (laneName) still goes to every act. */
  const namer: LaneNamer = useLaneNames();
  const laneShown = namer.name(laneName, laneName, laneHost);
  useEffect(() => {
    if (!open || !laneName) return undefined;
    let live = true;
    setSeats(null);
    void fetchSeatUsage(laneHost, laneName).then(
      (result) => { if (live) setSeats(result); },
      (err) => {
        if (live) setSeats({ kind: 'unavailable', detail: failureText(err) });
      },
    );
    return () => { live = false; };
  }, [open, laneHost, laneName]);

  const [probe, setProbe] = useState<ProbeState>('checking');
  useEffect(() => {
    if (!open || !hasNativeShell() || !isRepoPathShaped(repoPath)) return undefined;
    let live = true;
    setProbe('checking');
    void probeReveal(repoPath).then(
      (result) => { if (live) setProbe(result); },
      () => { if (live) setProbe('unreadable'); },
    );
    return () => { live = false; };
  }, [open, repoPath]);

  const items = useMemo<Item[]>(() => {
    const close = () => useStore.getState().setPalette(false);
    const out: Item[] = [];

    /* THE LANES, WHAT NEEDS HIM FIRST (tile 5 of the nine screens, passed 8 Oct 2026 at 03:53Z): each lane's state is
     * read as the header reads it, and the rows sort by it, keeping the rail's order inside each state. */
    /* THE LANE A LANE WAITS ON IS NAMED FROM EVERY SEAT, WHATEVER ITS PROJECT, as the rail names it (EstateRail's
     * `waits`): looked up among the waiting lane's own project only, a lane of another project read as its address
     * ("Waiting on dmux") where the rail said its name ("Waiting on The Anvil"). */
    const everySeat = projects.flatMap((project) => project.agents);
    const lanes: Item[] = flatten(projects).map(({ p, a }) => {
      const waits = laneWaitFor(hostKey(p), a.workspace);
      const facts: LaneFacts = {
        agentId: a.id,
        project: p.name,
        name: namer.name(a.workspace, a.name, hostKey(p)),
        title: namer.locked(a.workspace, hostKey(p)) === null ? a.title : '',
        /* NEEDS YOU IS THE RAIL'S WORD FOR IT: a question on the lane's screen, or the lane on the rail's Needs you
         * list by a waiting note. The lane's own header keeps its word for a note (it ranks the screen alone), as its
         * rail row keeps its wait words beside the gold dot. */
        state: laneStateWord(
          a.status, agentAsking(a.id) || needsHim.has(a.id), waits === null ? null : laneWaitShown(waits, everySeat, namer),
        ),
      };
      return {
        id: `agent:${a.id}`,
        kind: 'lane' as const,
        label: `${p.name} / ${namer.name(a.workspace, a.name, hostKey(p))}`,
        hint: a.workspace,
        /* The locked name is added at the END, so every phrase the key held at 448a8710 ("globex sales", the
         * project and the seat's own name side by side) still stands whole, with a table and without one. */
        hay: `${p.name} ${a.name} ${a.title} ${a.workspace} ${namer.name(a.workspace, '', hostKey(p))}`.toLowerCase(),
        disabled: false,
        lane: facts,
        run: () => {
          close();
          if (openAssistantChat(a.id)) return;
          showAgent(a.id);
          onFocusTerminal?.();
        },
      };
    });
    lanes.sort((x, y) => x.lane!.state.rank - y.lane!.state.rank);
    out.push(...lanes);

    const cmd = (
      id: string,
      label: string,
      hint: string,
      run: () => void,
      disabled = false,
      shownHint = hint,
      title?: string,
      keywords = '',
    ): Item => ({
      id: `cmd:${id}`,
      kind: 'cmd',
      icon: commandIcon(id),
      label,
      hint: shownHint,
      hay: `${label} ${hint} ${keywords}`.toLowerCase(),
      disabled,
      title,
      run,
    });

    const withSeat = (fn?: (ctx: SeatContext) => void) => () => {
      if (!seat || !fn) return;
      close();
      fn(seat);
    };

    /* The two `Open …` rows are the read-only shell actions in lib/reveal, the
     * same pair the inspector's link buttons call, and they are offered on the
     * same two conditions: a native shell, and a path the core just found. A
     * failure from either one goes to the operator through `revealFailed`,
     * never into a swallowed catch. */
    const openDefinition =
      onOpenDefinition ??
      ((ctx: SeatContext) => {
        void openAgentDefinition(seatDefinition(ctx.agent, ctx.project))
          .catch(revealFailed('definition'));
      });
    const openRepo =
      onOpenRepository ??
      ((ctx: SeatContext) => {
        void openRepository(ctx.project.path).catch(revealFailed('repository'));
      });
    const defBlock = revealBlock(repoPath, probe, 'definition');
    const repoBlock = revealBlock(repoPath, probe, 'repository');

    

    if (seat) {
      const holder = seat.agent.id;
      /* NO ROW FOR A PAGE OF THE OLDER BROWSER (the browser audit's fix 1, 16 Nov 2026): its page is a tab of its project's
       * browser now, which lists and closes it, so a second list would hold a page he cannot see or close. */
      out.push(...heldTabsOfKey(held).filter((row) => row.kind !== 'page').map((row) => cmd(
        `held-${row.index}`,
        `Open ${row.label}`,
        HELD_KIND_WORDS[row.kind],
        () => {
          close();
          openHeld(holder, row.index);
        },
        false,
        HELD_KIND_WORDS[row.kind],
        undefined,
        'file files held holds preview',
      )));
    }

    out.push(
      cmd('new-terminal', 'New terminal', '⌘T', () => {
        useStore.getState().newTab();
        close();
        onFocusTerminal?.();
      }),
      cmd(
        'split-right',
        'Split right',
        '⌘D',
        () => {
          useStore.getState().split('right');
          close();
          onFocusTerminal?.();
        },
        full,
        full ? CAP_HINT : '⌘D',
        full ? CAP_REASON : undefined,
      ),
      cmd(
        'split-down',
        'Split down',
        '⇧⌘D',
        () => {
          useStore.getState().split('down');
          close();
          onFocusTerminal?.();
        },
        full,
        full ? CAP_HINT : '⇧⌘D',
        full ? CAP_REASON : undefined,
      ),
      cmd('inspector', 'Toggle agent inspector', '⌘I', () => {
        useStore.getState().toggleInspector();
        close();
      }),
      

      cmd('jump-waiting', 'Next lane waiting on you', '⌘J', () => {
        close();
        jumpToNextWaiting();
      }, false, '⌘J', undefined, 'jump waiting asking attention question permission'),
      

      ...(anythingWaits(queued) && queuedSheetReachable() ? [
        cmd('waiting-messages', 'Waiting messages', countLine(queued), () => {
          close();
          openQueuedSheet();
        }, false, countLine(queued), undefined, 'queued queue messages sending waiting needs look outbox'),
      ] : []),
      /* ⌘G from the palette: every lane at a glance. The palette shuts first,
       * because the store lets one overlay stand at a time. */
      cmd('glance', 'Every lane at a glance', '⌘G', () => {
        close();
        useStore.getState().setGlance(true);
      }, false, '⌘G', undefined, 'glance overview estate lanes tasks updates status'),
      

      cmd(
        'answers',
        'Show the messages filed for you',
        'SPLIT',
        () => {
          const opened = useStore.getState().openAnswers(null);
          close();
          if (!opened.ok) reportFailure('There was nowhere to open the inbox.');
        },
        false,
        '',
        undefined,
        'inbox message messages answer answers filed replies notes',
      ),
      ...(laneName ? [cmd(
        'answers-seat',
        `Show messages from ${laneShown}`,
        'SPLIT',
        () => {
          const opened = useStore.getState().openAnswers({ host: laneHost, lane: laneName });
          close();
          if (!opened.ok) reportFailure('There was nowhere to open the inbox.');
        },
        false,
        '',
        undefined,
        'inbox message messages answer answers seat lane filed',
      )] : []),
      /* Terminal text size. Three rows rather than one, for the register's
       * reason: the palette says what the operator will get. The hint carries
       * the move itself, `13 → 14`, because the size the terminal is at is
       * otherwise written down nowhere the operator can see, and a step command
       * with no current value is a guess.
       *
       * At either end of the range, and at the default for `Actual size`, the
       * row would do nothing, so it is disabled and names why, the same law
       * the split rows follow at the pane cap. */
      cmd(
        'scale-up',
        'Larger terminal text',
        '⌘+',
        () => {
          useStore.getState().setTerminalScale(scale + 1);
          close();
          onFocusTerminal?.();
        },
        scale >= TERMINAL_SCALE_MAX,
        scale >= TERMINAL_SCALE_MAX ? `MAX ${TERMINAL_SCALE_MAX} PX` : `${scale} → ${scale + 1} PX`,
        scale >= TERMINAL_SCALE_MAX ? `Maximum ${TERMINAL_SCALE_MAX}px` : undefined,
        SCALE_WORDS,
      ),
      cmd(
        'scale-down',
        'Smaller terminal text',
        '⌘−',
        () => {
          useStore.getState().setTerminalScale(scale - 1);
          close();
          onFocusTerminal?.();
        },
        scale <= TERMINAL_SCALE_MIN,
        scale <= TERMINAL_SCALE_MIN ? `MIN ${TERMINAL_SCALE_MIN} PX` : `${scale} → ${scale - 1} PX`,
        scale <= TERMINAL_SCALE_MIN ? `Minimum ${TERMINAL_SCALE_MIN}px` : undefined,
        SCALE_WORDS,
      ),
      cmd(
        'scale-reset',
        'Actual terminal text size',
        '⌘0',
        () => {
          useStore.getState().setTerminalScale(TERMINAL_SCALE_DEFAULT);
          close();
          onFocusTerminal?.();
        },
        scale === TERMINAL_SCALE_DEFAULT,
        scale === TERMINAL_SCALE_DEFAULT
          ? `ALREADY ${TERMINAL_SCALE_DEFAULT} PX`
          : `${scale} → ${TERMINAL_SCALE_DEFAULT} PX`,
        scale === TERMINAL_SCALE_DEFAULT ? `Already ${TERMINAL_SCALE_DEFAULT}px` : undefined,
        SCALE_WORDS,
      ),
      ...THEMES.map((item) => cmd(`theme-${item.id}`, `Switch to ${item.name}`, `${item.name} theme ${item.dark ? 'dark' : 'light'}`, () => {
        useStore.getState().setTheme(item.id);
        close();
      }, false, theme === item.id ? 'Selected' : '')),
      

      /* Rail density sits with the other presentation commands for the same
       * reason the register does: it is a way of looking at the estate, not an
       * action on it. Two rows rather than one toggle, so the palette says what
       * the operator will get instead of what will happen to them. */
      cmd('compact-rail', 'Switch to compact rail', 'dense', () => {
        useStore.getState().setCompact(true);
        close();
      }, false, ''),
      cmd('comfortable-rail', 'Switch to comfortable rail', 'roomy', () => {
        useStore.getState().setCompact(false);
        close();
      }, false, ''),
      

      cmd(
        'settings',
        'Settings',
        'preferences',
        () => useStore.getState().setSettingsOpen(true),
        false,
        '⌘,',
        undefined,
        'tooltips tips register theme rail density terminal text size options preferences',
      ),
      /* Control mode is mode B in the handoff: it shells out to `cmux` and
       * parses only machine-readable output. Off by default, so the row is
       * inert and names the reason. Never screen-scrape to fake it. */
      cmd(
        'restart',
        'Restart workspace',
        'cmux',
        withSeat(onRestartWorkspace),
        !controlMode || !onRestartWorkspace || !seat,
        !controlMode ? 'CONTROL MODE OFF' : !onRestartWorkspace || !seat ? UNWIRED : '',
      ),
      cmd(
        'definition',
        'Open agent definition',
        'AGENTS.md',
        withSeat(openDefinition),
        defBlock !== null,
        defBlock ? BLOCK_HINT[defBlock] : '',
        defBlock ? blockReason(defBlock, repoPath) : undefined,
      ),
      cmd(
        'repository',
        'Open repository',
        'finder',
        withSeat(openRepo),
        repoBlock !== null,
        repoBlock ? BLOCK_HINT[repoBlock] : '',
        repoBlock ? blockReason(repoBlock, repoPath) : undefined,
      ),
      /* The accounts, and the one-click switch.
       *
       * Every seat the estate listed appears, including the ones the automatic
       * router would skip, and each row carries its own reason. That is the
       * point rather than an oversight: the router fail-closes on a seat it
       * cannot READ, and on 2026-08-14 two of five healthy accounts were
       * unreadable. The operator can know a seat is fine when the meter cannot,
       * so the row stays live and the reason is shown beside it.
       *
       * The one row that is disabled is the seat already in use, because
       * switching to where you already are is the no-op this palette refuses to
       * offer anywhere else. */
      ...seatRows(seats, laneHost, laneName, close, cmd),
      /* The keyboard route to Edit seat, at every window width - the inspector
       * unmounts below 1100px and the header button needs a pointer.
       *
       * The row does not call `close()`, and the reason is not that a second
       * close would break anything. It would not: `setPalette(false)` returns
       * `{ palette: false }` and touches no other flag, so the editor opens in
       * either call order. The reason is that `setEditAgentOpen` ALREADY clears
       * `palette` in the store, beside every other overlay setter that does the
       * same. Writing the close here as well is a second copy of one rule, and
       * the second copy is the one that goes stale unread the day the store's
       * rule changes shape. One writer, and it lives in the store. */
      cmd(
        'edit-agent',
        'Edit seat',
        'rename',
        () => useStore.getState().setEditAgentOpen(true),
        !seat,
        // Names the seat, so the operator can see WHICH seat Enter is about to
        // edit before pressing it.
        seat ? `${namer.name(seat.agent.workspace, seat.agent.name, laneHost)} · ${seat.agent.workspace}` : 'no seat selected',
        seat ? undefined : 'No seat is selected, so there is nothing to rename.',
        'rename name title description launch line relabel',
      ),
      cmd('add-agent', 'Add agent', 'config', () => useStore.getState().setAddAgentOpen(true), false, ''),
      cmd('add-project', 'Add project', 'onboard', () =>
        useStore.getState().setAddProjectOpen(true), false, ''),
      

      cmd('new-folder', 'New folder', 'organize', () => { useStore.getState().setPalette(false); useStore.getState().addRailFolder(); }, false, '',
        undefined, 'group group projects clients folder'),
    );

    const q = query.trim().toLowerCase();
    if (q) return out.filter((i) => i.hay.includes(q));
    /* THE QUIET LANES FOLD INTO ONE LAST LANE ROW (tile 5) while nothing is typed and two or more are quiet: it names
     * them, and one press opens them in place, each a row of its own again. A query always shows every match. */
    const quiet = out.filter((i) => i.kind === 'lane' && i.lane!.state.tone === 'quiet');
    if (quietOpen || quiet.length < 2) return out;
    const fold: Item = {
      id: 'lanes:quiet',
      kind: 'quiet',
      label: `${quiet.length} quiet agents`,
      hint: '',
      hay: '',
      disabled: false,
      quiet: quiet.map((i) => i.lane!),
      run: () => setQuietOpen(true),
    };
    const kept = out.filter((i) => !quiet.includes(i));
    const lastLane = kept.reduce((at, i, n) => (i.kind === 'lane' ? n : at), -1);
    kept.splice(lastLane + 1, 0, fold);
    return kept;
    /* `seats` and `laneName` were missing from this list, and the cost was the
     * whole feature: the meter's answer landed in state and the memo never
     * recomputed, so the account rows stayed on their `READING THE METER…`
     * placeholder for the life of the palette. Found by a test that clicked a
     * seat row and could not find one. It is the same defect class the file's
     * header names - a control that looks alive and does nothing - and a memo
     * dependency is the cheapest place in the app to leave one. */
  }, [projects, needsHim, query, seat, held, seats, laneHost, laneName, laneShown, namer, repoPath, probe, controlMode, full, scale, theme, quietOpen, queued, onOpenDefinition, onOpenRepository, onRestartWorkspace, onFocusTerminal]);

  /* The store resets the index on every query change, but a shrinking list can
   * still outrun it for one render. Clamp rather than render nothing selected. */
  const selected = items.length ? Math.min(index, items.length - 1) : 0;

  /* THE TWO GROUPS THE TILE HEADS: the lanes (the quiet row counts each lane it folds) and the commands. Each row keeps
   * its place in `items`, which is what the keyboard and the index walk. */
  const groups = useMemo(() => {
    const lanes = items.map((item, at) => ({ item, at })).filter(({ item }) => item.kind !== 'cmd');
    const commands = items.map((item, at) => ({ item, at })).filter(({ item }) => item.kind === 'cmd');
    const laneCount = lanes.reduce((n, { item }) => n + (item.quiet ? item.quiet.length : 1), 0);
    return [
      ...(lanes.length ? [{ key: 'lanes', name: 'Lanes', count: laneCount, rows: lanes }] : []),
      ...(commands.length ? [{ key: 'commands', name: 'Commands', count: commands.length, rows: commands }] : []),
    ];
  }, [items]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // `nearest` scrolls the results list only, the overlay must not move.
    // Optional call because jsdom has no layout and so no scrollIntoView.
    rowRefs.current[selected]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, selected, items.length]);

  if (!open) return null;

  const move = (delta: number) => {
    if (!items.length) return;
    useStore.getState().setPaletteIndex((selected + delta + items.length) % items.length);
  };

  const run = (at: number) => {
    const item = items[at];
    if (!item || item.disabled) return;
    item.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(selected);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      useStore.getState().setPalette(false);
    }
  };

  return (
    <div
      className={ov.overlay}
      role="presentation"
      /* The same honest-dismissal rule the four dialogs took (see
       * useBackdropDismiss): a text drag out of the query box must not read
       * as a click on the dim area. The cost here is a lost query rather
       * than a lost seat form, but the gesture is the same non-request. */
      {...backdrop}
    >
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.clip} ${css.panel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
      >
        {/* THE FIELD (tile 5 of the nine screens, passed 8 Oct 2026 at 03:53Z): the set's search glyph, the words, and
            the esc key cap. */}
        <div className={css.inputRow}>
          <SetGlyph name="top-search" size={15} className={css.searchMark} />
          <input
            ref={inputRef}
            className={css.input}
            value={query}
            onChange={(e) => useStore.getState().setPaletteQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search agents, projects and commands"
            spellCheck={false}
            role="combobox"
            aria-expanded
            aria-controls="dmux-palette-results"
            aria-activedescendant={items.length ? `dmux-palette-${items[selected].id}` : undefined}
          />
          <kbd className={`mono ${css.kcap}`}>esc</kbd>
        </div>

        <div className={css.results} id="dmux-palette-results" role="listbox">
          {groups.map((group) => (
            <Fragment key={group.key}>
              {/* A GROUP'S HEAD, its name and how many rows it holds; the quiet lanes count as lanes. */}
              <div className={css.group} role="presentation" data-palette-group={group.key}>
                <span>{group.name}</span>
                <span className={css.groupCount}>{group.count}</span>
              </div>
              {group.rows.map(({ item, at }) => (
                <div
                  key={item.id}
                  id={`dmux-palette-${item.id}`}
                  ref={(el) => {
                    rowRefs.current[at] = el;
                  }}
                  className={cn(css.row, at === selected && css.selected, item.disabled && css.disabled)}
                  data-tip={tip(item.title)}
                  data-palette-lane={item.kind === 'cmd' ? undefined : ''}
                  data-palette-quiet={item.kind === 'quiet' ? '' : undefined}
                  data-palette-command={item.kind === 'cmd' ? '' : undefined}
                  role="option"
                  aria-selected={at === selected}
                  aria-disabled={item.disabled}
                  onMouseEnter={() => useStore.getState().setPaletteIndex(at)}
                  // Keep the caret in the input so ↑↓ still work after a hover-click.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => run(at)}
                >
                  {/* ONE QUIET GROUND for a lane's face and a command's icon alike (tile 5). */}
                  <span className={css.icon} data-palette-icon="">
                    {item.lane && <Plate kind="agent" id={item.lane.agentId} size={22} />}
                    {item.kind === 'quiet' && <SetGlyph name="state-quiet" size={13} />}
                    {item.kind === 'cmd' && item.icon && <SetGlyph name={item.icon} size={13} />}
                  </span>
                  <span className={css.label} data-palette-label="">
                    {item.lane
                      ? <><span className={css.project}>{item.lane.project} / </span><span className={css.name}>{item.lane.name}</span></>
                      : <span className={css.name}>{item.label}</span>}
                  </span>
                  {item.lane && item.lane.title !== '' && <span className={css.about}>{item.lane.title}</span>}
                  {item.quiet && (
                    <>
                      <span className={css.faces} data-palette-faces="">
                        {item.quiet.map((lane) => <Plate key={lane.agentId} kind="agent" id={lane.agentId} size={18} />)}
                      </span>
                      <span className={css.about}>{namesSentence(item.quiet.map((lane) => lane.name))}</span>
                    </>
                  )}
                  {item.kind === 'cmd' && <span className={css.spacer} />}
                  {(item.lane || item.quiet) && (
                    <span className={css.state} data-tone={item.lane?.state.tone ?? 'quiet'}>
                      <span className={css.stateDot} aria-hidden="true" />
                      <span data-palette-state="">{item.lane?.state.word ?? 'Quiet'}</span>
                    </span>
                  )}
                  {item.kind === 'cmd' && <span className={`mono ${css.hint}`} data-palette-hint="">{item.hint}</span>}
                  {at === selected && !item.disabled && (
                    <kbd className={css.kcap} aria-label="Enter"><SetGlyph name="compose-send" size={10} /></kbd>
                  )}
                </div>
              ))}
            </Fragment>
          ))}
          {!items.length && <div className={`mono ${css.empty}`}>nothing matches that</div>}
        </div>

        {/* THE FOOT: the keys in the set's thin line (tile 5), and how many rows the palette holds. */}
        <div className={css.footer} data-palette-foot="">
          <span className={css.keys}>
            <kbd className={css.kcap} aria-label="Up"><SetGlyph name="ctl-arrow-up" size={10} /></kbd>
            <kbd className={css.kcap} aria-label="Down"><SetGlyph name="ctl-arrow-down" size={10} /></kbd>
            {' move, '}
            <kbd className={css.kcap} aria-label="Enter"><SetGlyph name="compose-send" size={10} /></kbd>
            {' opens, '}
            <kbd className={`mono ${css.kcap}`}>esc</kbd>
            {' closes'}
          </span>
          <div className={css.spacer} />
          <span className={`mono ${css.count}`}>{items.length} RESULTS</span>
        </div>
      </div>
    </div>
  );
}
