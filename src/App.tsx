/* The shell.
 *
 * Three bands, three columns, and every other surface an overlay. This file
 * composes; it decides nothing about what it composes. The two exceptions are
 * both layout facts nobody else can see: which columns fit the window, and
 * where "focus the terminal" lands.
 *
 * Launch reads happen here too: `cmux --version` and the presence sweep that
 * asks every distinct lane host which sessions it actually has. Both return an
 * explicit not-known when the far side cannot be reached, and the UI says so
 * rather than substituting a plausible answer.
 */

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { TopBar } from './components/TopBar';
import EstateRail from './components/rail/EstateRail';
import AssistantChat from './components/rail/AssistantChat';
import ProjectSurfaceHost from './components/surfaces/ProjectSurfaceHost';
import InboxPanel from './components/terminal/InboxPanel';
import { useColumnWidth } from './lib/inboxColumn';
import {
  nativeDetachedProject,
  startDetachedChatProtocol,
} from './services/chat/DetachedChatProtocol';
/* THE TURN RUNNER AND DETACHED PROTOCOL ARE ARMED BY THE APP, not by a chat
 * surface.
 *
 * `services/chat/ChatTurns` registers the command and fact readers in its
 * module body. The explicit start below installs their transport only after
 * those readers exist. A presentation import no longer decides whether the
 * main window can hear a child command. */
import './services/chat/ChatTurns';
import Inspector from './components/Inspector';
import type { SeatContext } from './components/palette/CommandPalette';
import { DeferredOverlay, lazyView } from './components/LazyView';
import DriveMount from './components/projectDrive/DriveMount';
import { ProjectChatView } from './components/chat/ProjectChatView';
import NoticeArea from './components/NoticeArea';
import WhatsNewCard from './components/WhatsNewCard';
import { CoachLayer } from './components/onboarding/CoachCard';
import HelloLayer from './components/onboarding/hello/HelloLayer';
import { edition, isPublicEdition } from './lib/edition';
import { addSeatEntry, mainWindowDraws, useOnboardingStore } from './store/onboardingStore';
import { useSettingsDuringSetup } from './hooks/useSettingsDuringSetup';
import TipLayer from './components/TipLayer';
import { RegionBoundary } from './components/ErrorBoundary';
import BrowserWindowApp from './components/browserWindow/BrowserWindowApp';
import { isBrowserWindowLabel } from './lib/browserWindowLabel';
import { useStore, type State } from './store/useStore';
import { LAYOUT_INTENT, noteLayoutIntent } from './lib/resizeLog';
import { overlaySealsBands, useGlobalShortcuts } from './lib/shortcuts';
import { useAssistantSide } from './lib/assistantSide';
import { startMenuBridge } from './lib/menu';
import { startNativeDrop } from './lib/nativeDrop';
import { cmuxVersion } from './lib/cmux';
import { distinctHosts, SIGHTED_REFRESH_MS } from './lib/presence';
import { ANSWERS_HARNESS_TICK_MS, ANSWERS_TICK_MS } from './lib/answers';
import { INTEL_REFRESH_MS } from './lib/laneIntel';
import { useAskSignal, useAttentionSweep } from './lib/attentionSweep';
import { useEstateServerWatch } from './lib/estateServerWatch';
import { useInboxAutoOpen } from './lib/inboxAutoOpen';
import { useInboxSound } from './lib/inboxSound';
import AttentionBanner from './components/attention/AttentionBanner';
import AccountsWarning from './components/attention/AccountsWarning';
import { useAccountsFromMain, useAccountsToDetached } from './services/chat/accountsFeed';
import { isTauri } from './lib/pty';
import { markFirstCommit, startMainThreadMeter } from './lib/mainThreadMeter';
import { startInteractionMeter } from './lib/interactionMeter';
import { startPageMemoryLine } from './lib/pageMemory';
import { startStatusWatch } from './lib/status';
import { attachOwed, startAutoAttach } from './lib/autoAttach';
import { startHostReturn } from './lib/hostReturn';
import { startHeldChats } from './lib/heldChats';
import { startChatWarm } from './lib/chatWarm';
import { startSearchIndex } from './lib/searchIndexWatch';
import { startInboxMediaPreload } from './lib/inboxMediaPreload';
import { startHubHold } from './lib/hubHold';
import { startLaneAdopt } from './lib/laneAdopt';
import { startMediaDoorForward } from './lib/mediaDoorForward';
import { openRepository, probeReveal, revealFailed, seatDefinition } from './lib/reveal';
import { reportFailure } from './lib/alert';
import { HARNESS_LANES } from './data/estate.seed';
import {
  CHROME_HARNESS_KEY, CHROME_HARNESS_TICK_MS, harnessChrome,
} from './lib/chromeHarness';
import {
  INTEL_HARNESS_KEY, INTEL_HARNESS_TICK_MS, publishIntelFixture,
} from './lib/laneIntel';
import { publishScan } from './lib/veil';
import { paneHasComposer } from './types/estate';
import { sweepCadence } from './lib/viewVisibility';
import { inboxCadence, readInboxNow } from './lib/inboxCadence';
import { onThreadTurnEnd } from './lib/noteThread';
import { useLaneNamesFeed } from './lib/laneNamesFeed';
import { useProjectChatLive } from './lib/projectChatLive';
import { useProjectChatNewTracker } from './lib/projectChatNew';
import ArchiveConfirm from './components/dialogs/ArchiveConfirm';
import PageWindow from './components/secondscreen/PageWindow';
import css from './App.module.css';
import { allowProjectFolders } from './lib/assetScope';

startDetachedChatProtocol();

/* EVERY OVERLAY IS ITS OWN CHUNK (PERF, 2026-09-24). None of them is on screen
 * at start, so the shell paints without them and fetches them when the webview
 * is idle; a shortcut pressed before that still opens its overlay on the first
 * press. See components/LazyView. */
const SearchOverlay = lazyView(() => import('./components/files/FilesOverlay').then((m) => m.SearchOverlay));
const GlanceOverlay = lazyView(() => import('./components/glance/GlanceOverlay').then((m) => m.GlanceOverlay));
/* Find what you said across every lane (⇧⌘F; pitch 81, ask 270243). */
const FindSaidOverlay = lazyView(() => import('./components/find/FindSaidOverlay').then((m) => m.FindSaidOverlay));
const UsageOverlay = lazyView(() => import('./components/usage/UsageOverlay').then((m) => m.UsageOverlay));
const CommandPalette = lazyView(() => import('./components/palette/CommandPalette').then((m) => m.CommandPalette));
const AddAgentDialog = lazyView(() => import('./components/dialogs/AddAgentDialog').then((m) => m.AddAgentDialog));
const AddProjectDialog = lazyView(() => import('./components/dialogs/AddProjectDialog').then((m) => m.AddProjectDialog));
const EditAgentDialog = lazyView(() => import('./components/dialogs/EditAgentDialog').then((m) => m.EditAgentDialog));
const EditProjectDialog = lazyView(() => import('./components/dialogs/EditProjectDialog').then((m) => m.EditProjectDialog));
const SettingsDialog = lazyView(() => import('./components/dialogs/SettingsDialog').then((m) => m.SettingsDialog));
const GlyphPicker = lazyView(() => import('./components/dialogs/GlyphPicker').then((m) => m.GlyphPicker));
/* WHAT EACH OVERLAY ASKS THE STORE, and the empty props of those that take
 * none, made once (snappy round, 3 Oct 2026): DeferredOverlay is memoised, so
 * the shell's render repaints none of them, and that holds only while the
 * values it is handed are the same ones each time. */
const NO_PROPS = {};
const WANT_FILES = (s: State) => s.files;
const WANT_GLANCE = (s: State) => s.glance;
const WANT_FIND_SAID = (s: State) => s.findSaid;
const WANT_USAGE = (s: State) => s.usage;
const WANT_PALETTE = (s: State) => s.palette;
const WANT_ADD_AGENT = (s: State) => s.addAgentOpen;
const WANT_ADD_PROJECT = (s: State) => s.addProjectOpen;
const WANT_EDIT_AGENT = (s: State) => s.editAgentOpen;
const WANT_EDIT_PROJECT = (s: State) => s.editProjectOpen;
const WANT_SETTINGS = (s: State) => s.settingsOpen;
const WANT_GLYPH_PICKER = (s: State) => s.glyphPicker !== null;


const SetupSheet = lazy(() => import('./components/onboarding/SetupSheet'));
/* THE SAMPLE PROJECT a newcomer can try from the first screen (ask 3c9f7c), its own chunk too, loaded only when asked. */
const SampleProject = lazy(() => import('./components/onboarding/sample/SampleProject'));
/* CHECK SETUP (ask 3c9f7c): what SIMUX needs on this Mac, opened from Help or Settings. Its own lazy chunk. */
const SetupCheck = lazy(() => import('./components/onboarding/machines/SetupCheck'));
/* The detached chat window's own group, which only a chat child ever draws. */
const DetachedChatGroup = lazyView(() => import('./components/chat/DetachedChatGroup').then((m) => m.default));

/* The handoff's window floor is 1100 × 620, and below it the inspector goes
 * first, then the rail. 766 is that floor minus the inspector's 334px, the
 * width at which the terminal column has already given back everything the
 * inspector was holding. Only width is tested: both are columns, and a short
 * window costs them nothing. */
const INSPECTOR_FLOOR = 1100;
const RAIL_FLOOR = 766;



export const INBOX_COLUMN_FLOOR = 1240;

/** How often the presence cadence WAKES. Not how often a host is asked: it wakes
 *  at the shortest refresh or retry interval and `hostsDue` decides which hosts
 *  have actually gone stale, so a host backed off to five minutes is not dragged
 *  onto a 60-second clock by a sighted neighbour. */
const PRESENCE_TICK_MS = SIGHTED_REFRESH_MS;

/** Window width, tracked because two columns are conditional on it. */
function useViewportWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? INSPECTOR_FLOOR : window.innerWidth));
  useEffect(() => {
    const onResize = () => {
      /* The operator's own act, for the resize ledger. A no-op unless something
       * armed it; see lib/resizeLog. */
      noteLayoutIntent(LAYOUT_INTENT.windowResize);
      setWidth(window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

/** The three bands behind an overlay, marked so the shell can make exactly them
 *  unavailable while a modal surface is open and nothing else. */
const BAND = '[data-dmux-band]';

function MainApp() {
  /* Each project folder on this Mac opens to the asset protocol, so the pictures and files inside it can be drawn
   * (lib/assetScope); nothing else in the home folder does. */
  const projectFolders = useStore((s) => s.projects.map((p) => p.path).join('\u0000'));
  useEffect(() => { allowProjectFolders(projectFolders.split('\u0000').filter((p) => p.startsWith('/'))); }, [projectFolders]);
  const railVisible = useStore((s) => s.railVisible);
  const terminalScale = useStore((s) => s.terminalScale);
  const width = useViewportWidth();
  /* One boolean, not three: `aria-modal` on any of the overlays is a claim that
   * everything behind it is unavailable, and the answer must not depend on
   * which overlay is up. Read through `overlayIsOpen` rather than spelled again
   * here: this line was a fourth hand-written copy of a rule shortcuts.ts
   * declares itself the single source of, and a fourth overlay is exactly the
   * change that would have left it behind, with all three bands still live and
   * focusable behind an aria-modal panel (R10-P1-1). */
  /* Her chat on the right side seals no band (lib/shortcuts `overlaySealsBands`): read again when the console lends its place. */
  useAssistantSide();
  const modalOpen = useStore((s) => overlaySealsBands(s));
  const shellRef = useRef<HTMLDivElement>(null);

  useGlobalShortcuts();

  /* The other half of R10-P1-1. `lib/modalFocus` keeps focus inside the open
   * surface; this takes the keyboard, the pointer and the accessibility tree
   * away from what is behind it, which is the part no trap can do from inside.
   *
   * A LAYOUT effect, and that is load-bearing. React runs every layout effect
   * before any passive one, so on close the bands are live again before the
   * trap's passive cleanup hands focus back. Focusing into a subtree that is
   * still `inert` moves nothing, and the operator would be left typing at a
   * terminal that had stopped listening. `aria-hidden` rides along for the
   * WebViews that predate `inert`; between them the surface is sealed either
   * way. */
  useLayoutEffect(() => {
    const bands = Array.from(shellRef.current?.querySelectorAll<HTMLElement>(BAND) ?? []);
    for (const band of bands) {
      if (modalOpen) {
        band.setAttribute('inert', '');
        band.setAttribute('aria-hidden', 'true');
      } else {
        band.removeAttribute('inert');
        band.removeAttribute('aria-hidden');
      }
    }
    return () => {
      for (const band of bands) {
        band.removeAttribute('inert');
        band.removeAttribute('aria-hidden');
      }
    };
  }, [modalOpen]);

  /* The PTY liveness watcher. Mounted once, here, because it is the only
   * writer of status in the app and there must be exactly one of it. */
  useEffect(() => startStatusWatch(), []);

  /* NO SUPERVISOR STARTS (leaner cut, 4 Oct 2026). Its 15 second check only
   * ever watched project chat runs and their durable tasks, and the chat left
   * the running app, so nothing here arms it. services/supervision stays in
   * the tree for the later slice that deletes the chat. */

  

  useEffect(() => startAutoAttach(), []);
  /* A HOST BACK FROM A REAL OUTAGE (lib/hostReturn): its mosh links are rebuilt by the loop above, every lane and not
   * only the one on screen, and the estate watch's answer asks presence at once. */
  useEffect(() => (isTauri() ? startHostReturn() : undefined), []);
  /* EACH LANE'S LAST CHAT, KEPT ON THIS MAC ACROSS A RESTART (speed pass S4): read back at start, so the first click on a
   * lane opened before draws its chat at once, and written as each chat moves. See lib/heldChats. */
  useEffect(() => startHeldChats(), []);
  

  useEffect(() => startChatWarm(), []);
  /* SEARCH'S INDEX OF EVERY MESSAGE, read once a few seconds after launch and then only the changes as notes arrive
   * (ask e0f8c8). See lib/searchIndexWatch. */
  useEffect(() => startSearchIndex(), []);
  

  useEffect(() => startInboxMediaPreload(), []);

  

  useEffect(() => startHubHold(), []);

  

  useEffect(() => startLaneAdopt(), []);

  

  


  


  

  useEffect(() => startMediaDoorForward(), []);

  /* Native Finder drops. Mounted once for the same reason as the two above:
   * the window has ONE drag-drop stream, and every droppable surface in the
   * app reads it through the registry in lib/nativeDrop.ts. */
  useEffect(() => startNativeDrop(), []);

  /* Launch reads. Nothing here is invented: outside the shell the CMUX version
   * is unknown and the status bar prints CMUX with an em dash for the number.
   *
   * THE FREE-WORKSPACE FETCH USED TO BE THE OTHER HALF OF THIS EFFECT and it is
   * gone with the adoption UI (Stage D). It asked the ESTATE server for its
   * unmapped sessions once, at launch, whatever project the operator was in, and
   * the add-agent dialog drew that list as chips to adopt from. HISTORICAL, and
   * corrected 2026-08-17 round 4: the two sentences that followed read "Creation
   * is the only path now" (overturned by §14, where `online <name>` ADOPTS a live
   * session) and called the dialog's own listing "a collision check" (it is
   * counted, not compared; `decideTarget`'s `mappingConflict` and the host's
   * resolver answer collisions). What survives is the scope: the dialog asks its
   * own project's host on open - fresh, scoped, thrown away when it closes. */

  useEffect(() => {
    let live = true;
    const store = useStore.getState();
    if (!isTauri()) {
      /* THE HARNESS SEEDS ITS OWN PRESENCE, and it is a FIXTURE saying so
       * rather than a probe answering.
       *
       * There is no estate link in the browser, so nothing here can be proven
       * and every seat would sit UNPROVEN for the life of the page. That is
       * literally true and useless: the harness exists to draw the app's
       * surfaces for review, and a rail of hollow rings is not a review of the
       * rail. So the fixture declares its own lanes present, and `HARNESS_LANES`
       * is where the extra names it invents are documented as invented.
       *
       * This branch is unreachable in the shipped app: `isTauri()` is the
       * harness test, and nothing may seed presence on the far side of it. The
       * one law that must survive here is that a FIXTURE never claims to be a
       * receipt - `at` is the moment the page loaded, so the cadence would
       * re-ask if there were anything to ask. */
      const mapped = store.projects.flatMap((p) => p.agents.map((a) => a.workspace));
      const at = Date.now();
      useStore.setState({
        hostPresence: Object.fromEntries(
          distinctHosts(store.projects).map((host) => [host, {
            kind: 'proven' as const,
            names: [...mapped, ...HARNESS_LANES],
            at,
            ms: 0,
          }]),
        ),
      });
      /* AND THE BAND'S OWN SUBJECT, on exactly the same terms: a FIXTURE
       * declaring one lane's chrome, so the surfaces that can only be drawn
       * over a live lane can be reviewed and MEASURED in a browser that has no
       * PTY at all. lib/chromeHarness carries the rules it keeps and the gate
       * it exists for; this is the one place that applies it, and it is inside
       * the `isTauri()` branch, so the shipped app can never take a frame from
       * a storage key.
       *
       * TWO ACTS, because the band reads a lane through its pane: the fixture's
       * frame is published to the veil store under its own pty id, and the
       * window's first lane pane is bound to that id so `bandPtyId` elects it.
       * Both are the same calls TerminalPane makes when a real spawn lands.
       *
       * ON A CADENCE for the reason the attention fixture has one: a walk seeds
       * the key after the page is up, and a fixture that needed a reload could
       * not be seeded by a state that has already set its register. The beat
       * stops answering the moment the key stops changing. */
      let seeded: string | null = null;
      const chromeBeat = window.setInterval(() => {
        let raw: string | null = null;
        try {
          raw = window.localStorage.getItem(CHROME_HARNESS_KEY);
        } catch {
          /* A page with storage denied is a page with no fixture. */
          return;
        }
        if (raw === seeded) return;
        seeded = raw;
        const frame = harnessChrome(raw);
        if (!frame) return;
        const st = useStore.getState();
        const session = st.sessions[st.agent];
        const tab = session?.tabs[session.active];
        const pane = tab?.panes.find((p) => paneHasComposer(p));
        if (!pane) return;
        st.setPanePty(pane.id, frame.ptyId);
        publishScan(frame.ptyId, frame.scan);
      }, CHROME_HARNESS_TICK_MS);
      /* AND THE LANE SWEEP, on the same terms and for the same reason
       * (lib/laneIntel's fixture, PILLSETTLE round two). The dock's pills row
       * waits for the sweep and for the pane's screen, and in a browser the
       * sweep cannot answer at all: `fetchLaneIntel` refuses outside Tauri, so
       * the row's wait, its staggered arrival and the plain worker words it
       * settles on are three states no reviewer, no gate and no walk could put
       * on screen. The fixture declares the BYTES the lane host would have
       * sent, or holds the reply; every reading of them stays the app's own,
       * and the row's own two second bound still ends the wait.
       *
       * ITS OWN BEAT, faster than the chrome fixture's, because what it stages
       * is a MOMENT: a walk photographing the wait at 0, 100 and 300 ms cannot
       * spend a whole chrome beat waiting for the key to be noticed. The read
       * is one localStorage get and the publish is a no-op unless the declared
       * reply actually moved. */
      const intelBeat = window.setInterval(() => {
        let raw: string | null = null;
        try {
          raw = window.localStorage.getItem(INTEL_HARNESS_KEY);
        } catch {
          /* A page with storage denied is a page with no fixture. */
          return;
        }
        publishIntelFixture(raw);
      }, INTEL_HARNESS_TICK_MS);
      return () => {
        live = false;
        window.clearInterval(chromeBeat);
        window.clearInterval(intelBeat);
        /* A harness page that unmounts leaves no held reply behind it. */
        publishIntelFixture(null);
      };
    }
    void cmuxVersion().then((v) => { if (live) store.setCmuxVersion(v); });
    return () => { live = false; };
  }, []);

  

  

  useEffect(() => {
    /* THE HARNESS HAS AN INBOX TOO, and only when a fixture puts one there.
     *
     * There is no estate link in a browser, so this sweep used to stop at the
     * door and the inbox was undrawable in the one place its dress is reviewed:
     * the contrast audit and the built app walk. `sweepAnswers` reads the
    * fixture instead of a host there, on its own one second cadence, and
    * WRITES NOTHING unless a fixture is present, so an ordinary browser load
    * keeps the "nothing has asked the estate yet" it has always had. The
    * mapping is not swept here: it names seats, and a fixture that named one
    * would be inventing an estate rather than drawing a message. */
    if (!isTauri()) {
      return sweepCadence({
        every: ANSWERS_HARNESS_TICK_MS,
        run: () => useStore.getState().sweepAnswers(),
      });
    }
    

    /* A WATCHED LANE'S TURN ENDED: its note lands in seconds, not at the next tick (lib/noteThread `onThreadTurnEnd`). */
    onThreadTurnEnd(readInboxNow);
    const stopCadence = inboxCadence({
      every: ANSWERS_TICK_MS,
      run: async (trigger) => {
        await Promise.all([
          useStore.getState().sweepAnswers(trigger),
          useStore.getState().sweepLaneMap(),
        ]);
      },
    });
    return () => { onThreadTurnEnd(null); stopCadence(); };
  }, []);

  

  useEffect(() => {
    if (!isTauri()) return undefined;
    return sweepCadence({
      every: INTEL_REFRESH_MS,
      run: () => useStore.getState().sweepSubagents(),
    });
  }, []);

  

  useAttentionSweep();
  useAskSignal();
  /* The set of lanes with account trouble goes to every detached chat window (services/chat/accountsFeed). */
  useAccountsToDetached();
  /* THE ESTATE SERVER NOT ANSWERING, one line in the notice area (lib/estateServerWatch). */
  useEstateServerWatch();

  

  useLaneNamesFeed();
  /* ONE CHAT PER PROJECT (lib/projectChatLive): every live project with a Lead has its chat, kept from the store. */
  useProjectChatLive();
  /* SOMETHING NEW IN A FOLDED PROJECT'S CHAT (lib/projectChatNew): its Lead's finished turns and his looks at its chat,
   * tracked here and not by the rail, so a hidden rail misses neither. The rail reads the projects it lights. */
  useProjectChatNewTracker();

  


  

  useInboxAutoOpen();
  /* The clay tap for a new note that needs him; MainApp is the main window only. */
  useInboxSound();

  useEffect(() => {
    if (!isTauri()) return undefined;
    // One timer for the estate, not one per host. It ticks at the shorter of the
    // refresh and retry cadences and asks `hostsDue` what is actually stale, so
    // a backed off host is not re-probed just because a sighted one is due.
    return sweepCadence({
      every: PRESENCE_TICK_MS,
      owedWhileHidden: attachOwed,
      run: (reason) => useStore.getState().sweepPresence(
        reason === 'tick' ? { due: true } : undefined,
      ),
    });
  }, []);

  /* Hand focus back to the terminal after an overlay closes.
   *
   * xterm's keyboard target is a hidden textarea per terminal, and panes render
   * in store order, so the focused pane's terminal is the one at the tab's
   * focus index. The query is scoped to the middle band on purpose: unmounted
   * terminals are parked in a detached container under <body> and would
   * otherwise match first. */
  const focusTerminal = useCallback(() => {
    requestAnimationFrame(() => {
      const band = document.getElementById('dmux-middle');
      if (!band) return;
      const s = useStore.getState();
      const session = s.sessions[s.agent];
      const index = session ? session.tabs[session.active]?.focus ?? 0 : 0;
      const areas = band.querySelectorAll<HTMLTextAreaElement>('.xterm-helper-textarea');
      (areas[index] ?? areas[0])?.focus();
    });
  }, []);

  /* Both catches hand the failure to the operator. A reveal that fails
   * silently is indistinguishable from a control that does nothing, which is
   * the one thing this app must never ship. */

  /**
   * Open a seat's definition IN DMUX.
   *
   * This is the control behind the toast the operator screenshotted: "Opened
   * AGENTS.md in the default app instead of your editor, the 'dovetail'
   * heading was not jumped to." It used to shell out to `$EDITOR`, which a
   * Dock launch does not have, because a Finder or Dock launch inherits
   * launchd's environment rather than his shell's. So the promise was broken
   * by construction on exactly the launch he makes.
   *
   * His answer was the general rule: "everything should default to opening in
   * DMUX. If an MD is sent to me, it should open in DMUX." AGENTS.md is an MD,
   * and DMUX has a doc pane. The `#anchor` is what keeps the other half of the
   * promise, which the editor path could not keep either: the pane lands on the
   * seat's own heading and marks it.
   *
   * The probe still runs first. A control that offers to open a file DMUX has
   * not confirmed is on disk is the "capability is not a callback" defect, and
   * it does not stop being one because the destination changed.
   */
  const openDefinition = useCallback((ctx: SeatContext) => {
    const target = seatDefinition(ctx.agent, ctx.project);
    void probeReveal(target.repoPath).then((probe) => {
      if (!probe.repoExists) throw new Error(`no such directory on this Mac: ${target.repoPath}`);
      if (!probe.definitionExists) throw new Error(`no AGENTS.md in ${target.repoPath}`);
      const opened = useStore.getState().openDoc({
        kind: 'local', path: `${probe.definitionPath}#${target.anchor}`,
      });
      if (!opened.ok) reportFailure('There was nowhere to open AGENTS.md.', opened.detail);
    }).catch(revealFailed('definition'));
  }, []);

  const openRepo = useCallback((ctx: SeatContext) => {
    void openRepository(ctx.project.path).catch(revealFailed('repository'));
  }, []);
  /* The props the overlays below are handed, the same objects every render,
   * so the memoised overlays are not repainted by the shell (LazyView). */
  const paletteProps = useMemo(() => ({
    onOpenDefinition: openDefinition,
    onOpenRepository: openRepo,
    onFocusTerminal: focusTerminal,
  }), [openDefinition, openRepo, focusTerminal]);
  const dialogProps = useMemo(() => ({ onFocusTerminal: focusTerminal }), [focusTerminal]);

  /* The panel stands beside the console when the dock is the stage's own (changes b and c); with b alone it stands
   * inside the console (components/terminal/Console). */
  const inboxPanel = useStore((s) => s.stageProto.inboxPanel && s.stageProto.dockUnderStage);
  

  const inboxColumn = inboxPanel && !isPublicEdition();
  const showRail = railVisible && width >= RAIL_FLOOR;
  const showInspector = width >= INSPECTOR_FLOOR;
  

  const columnWidth = useColumnWidth();
  const inspectorOpen = useStore((s) => s.inspector) && showInspector;

  return (
    <div
      className={css.root}
      ref={shellRef}
      style={{ '--terminal-text-size': `${terminalScale}px` } as CSSProperties}
    >
      <TopBar />

      <div
        id="dmux-middle"
        data-dmux-band
        className={`${css.middle} ${showRail ? '' : css.middleNoRail} ${inboxColumn ? css.middleColumn : inboxPanel ? css.middlePanel : ''} ${inboxColumn && inspectorOpen ? css.middleInspector : ''}`}
        style={inboxColumn && columnWidth !== null ? { '--inbox-col-w': `${columnWidth}px` } as CSSProperties : undefined}
      >
        {showRail && <EstateRail />}
        {/* THE INBOX, THE SECOND COLUMN (his edition): it opens from the lanes, and the whole right side is for what
            comes out of it. */}
        {inboxColumn && <InboxPanel column always={width >= INBOX_COLUMN_FLOOR} />}
        {
}
        <ProjectSurfaceHost />
        {/* THE INBOX, A PERMANENT PANEL ON THE RIGHT (the stage prototype, change b, lib/stageProto), in the public
            edition. */}
        {inboxPanel && !inboxColumn && <InboxPanel />}
        {showInspector && <Inspector />}
      </div>

      {/* Overlays, in the order they stack. Each one renders nothing until its
          own store flag opens it. `Restart workspace` gets no handler: it needs
          control mode, and the palette disables what it cannot honestly run. */}
      <DeferredOverlay view={SearchOverlay} wantedBy={WANT_FILES} props={NO_PROPS} />
      {/* EVERY LANE AT A GLANCE (⌘G): one on demand view, never a rail mark. */}
      <DeferredOverlay view={GlanceOverlay} wantedBy={WANT_GLANCE} props={NO_PROPS} />
      <DeferredOverlay view={FindSaidOverlay} wantedBy={WANT_FIND_SAID} props={NO_PROPS} />
      {
}
      <DeferredOverlay view={UsageOverlay} wantedBy={WANT_USAGE} props={NO_PROPS} />
      {/* A PROJECT'S FOLDER, full screen under the top bar like the usage board (components/projectDrive): nothing at all
          until a folder is open from a lane's folder key or a project's head (lib/projectFolder). */}
      <DriveMount />
      <DeferredOverlay view={CommandPalette} wantedBy={WANT_PALETTE} props={paletteProps} />
      <DeferredOverlay view={AddAgentDialog} wantedBy={WANT_ADD_AGENT} props={dialogProps} />
      <DeferredOverlay view={AddProjectDialog} wantedBy={WANT_ADD_PROJECT} props={dialogProps} />
      <DeferredOverlay view={EditAgentDialog} wantedBy={WANT_EDIT_AGENT} props={dialogProps} />
      <DeferredOverlay view={EditProjectDialog} wantedBy={WANT_EDIT_PROJECT} props={dialogProps} />
      <DeferredOverlay view={SettingsDialog} wantedBy={WANT_SETTINGS} props={dialogProps} />
      {/* THE ARCHIVE CONFIRM (the full look, tile 9 of the nine screens): it draws nothing until a lane's Archive row
          asks (lib/archiveAsk), and Keep is its safe answer. */}
      <ArchiveConfirm />
      {/* THE GLYPH PICKER, last of the dialogs and above all four of them,
          because it is the one surface that LAYERS: every glyph tile raises it
          over the dialog it lives in. It draws nothing until a tile asks, it
          holds `dialogHeld` while it is up, and Escape closes it and leaves the
          form underneath standing. See components/dialogs/GlyphPicker.tsx. */}
      <DeferredOverlay view={GlyphPicker} wantedBy={WANT_GLYPH_PICKER} props={NO_PROPS} />

      {
}
      <WhatsNewCard railShown={showRail} />

      {/* THE NOTICE AREA, bottom right: every transient error and status as
          one calm grouped line. Above every overlay, because the action that
          failed was usually started from one. Renders nothing until something
          is said. */}
      <NoticeArea />

      {
}
      <TipLayer />
    </div>
  );
}

export type WindowRole = 'main' | 'detached-chat' | 'page-window' | 'browser-window';

/** THE ROLE OF A WINDOW, from its label: a chat window (`chat-`), a page's own window on his other screen (lib/
 *  secondScreen, ask ab4209: `page-`, the detached chat's road), a browser page's own window (browser build C, step 2,
 *  25 Oct 2026: "webwin-" and a pane name, the native half's `is_window_label`, lib/browserWindowLabel), or main. */
export function windowRoleForLabel(label: string): WindowRole {
  if (label.startsWith('chat-')) return 'detached-chat';
  if (label.startsWith('page-')) return 'page-window';
  if (isBrowserWindowLabel(label)) return 'browser-window';
  return 'main';
}

export function readWindowRole(): WindowRole {
  try {
    return windowRoleForLabel(getCurrentWindow().label);
  } catch {
    return 'main';
  }
}



function DetachedChatApp(): JSX.Element | null {
  const projectId = nativeDetachedProject();
  const project = useStore((state) => state.projects.find((row) => row.id === projectId) ?? null);
  useAttentionSweep();
  /* The main window's account trouble set, which this window cannot read from a pane it does not have. */
  useAccountsFromMain();
  

  useLaneNamesFeed();
  if (!projectId || !project) return null;
  return (
    <div className={css.detachedRoot} data-detached-root="">
      <AccountsWarning />
      <AttentionBanner />
      {isTauri()
        ? <DetachedChatGroup ownerProjectId={projectId} />
        : <ProjectChatView project={project} />}
    </div>
  );
}



function MainWindow(): JSX.Element {
  /* THE MAIN THREAD METER and the launch's first committed frame (lib/mainThreadMeter): read only, one journal line a
   * minute. It draws nothing. */
  useLayoutEffect(() => { markFirstCommit(); }, []);
  useEffect(() => startMainThreadMeter(), []);
  /* THE INTERACTION METER (lib/interactionMeter): read only, each press of his timed to its first paint and to its
   * answer drawn, one journal line an hour and one at quit. It draws nothing. */
  useEffect(() => startInteractionMeter(), []);
  /* THE PAGE MEMORY LINE (lib/pageMemory): one journal line every five minutes, what the page's text caches hold. */
  useEffect(() => startPageMemoryLine(), []);
  const gate = useOnboardingStore((s) => s.gate);
  const addMachineOpen = useOnboardingStore((s) => s.addMachineOpen);
  const addSeatOpen = useOnboardingStore((s) => s.addSeatOpen);
  const addSeatTarget = useOnboardingStore((s) => s.addSeatTarget);
  /* Add seat on a seat that exists opens on that seat's sign in; a new target
   * is a new dialog, so one seat's sign in never runs under another's. */
  const seatDoor = !addMachineOpen && addSeatTarget ? addSeatTarget : null;
  const sampleOpen = useOnboardingStore((s) => s.sampleOpen);
  const setupCheckOpen = useOnboardingStore((s) => s.setupCheckOpen);
  /* THE SAMPLE PROJECT stands in place of setup while it is open, and only over setup: the app itself, the coach and
   * the hello layer never mount under it, so no sample lane can reach them, and leaving it draws the sheet again. */
  const draws = mainWindowDraws(gate, sampleOpen, edition());
  useSettingsDuringSetup(draws === 'setup');
  if (draws === 'sample') {
    return (
      <Suspense fallback={null}>
        <SampleProject />
      </Suspense>
    );
  }
  /* CHECK SETUP draws over setup and over the app, whenever Help or Settings opens it; never over the sample, where
   * nothing runs. */
  const check = setupCheckOpen ? (
    <Suspense fallback={null}>
      <SetupCheck />
    </Suspense>
  ) : null;
  if (draws === 'setup') {
    return (
      <>
        <Suspense fallback={null}>
          <SetupSheet
            mode="setup"
            onClose={() => useOnboardingStore.getState().setGate('app', 'setup moved into the app')}
          />
        </Suspense>
        {check}
      </>
    );
  }
  return (
    <>
      <MainApp />
      <CoachLayer />
      {isPublicEdition() && <HelloLayer />}
      {(addMachineOpen || addSeatOpen) && (
        <Suspense fallback={null}>
          <SetupSheet
            key={seatDoor ? `seat ${seatDoor.host} ${seatDoor.seat}` : undefined}
            mode="dialog"
            entry={addMachineOpen ? 'machine-choice' : addSeatEntry(seatDoor)}
            onClose={() => {
              useOnboardingStore.getState().openAddMachine(false);
              useOnboardingStore.getState().openAddSeat(false);
            }}
          />
        </Suspense>
      )}
      {check}
    </>
  );
}

export function AppForWindow({ role }: { role: WindowRole }): JSX.Element | null {
  

  useEffect(() => startMenuBridge(), []);
  /* A CHAT CHILD OWNS NO CONSOLE. A second window that attaches lanes becomes
   * tmux's newest client, and window-size latest then shrinks every shared lane
   * window to that child's tiny grid. Keep this gate above MainApp so the child
   * cannot mount TerminalPane or run the estate-wide auto-attach effect.
   *
   * THE ROOT BOUNDARY, the last of the app's boundaries (components/
   * ErrorBoundary): a throw that no region below caught draws a panel with the
   * error and TRY AGAIN, and a render-error line in the boot journal, instead of
   * a blank window. Ship C blanked the window this way on 30 Sep. */
  return (
    <RegionBoundary region="app">
      {role === 'detached-chat'
        ? <DetachedChatApp />
        : role === 'page-window'
          ? <PageWindow />
          /* A BROWSER PAGE'S OWN WINDOW owns no console either (components/browserWindow/BrowserWindowApp). */
          : role === 'browser-window' ? <BrowserWindowApp /> : <MainWindow />}
      <AssistantChat />
    </RegionBoundary>
  );
}

export default function App(): JSX.Element | null {
  return <AppForWindow role={readWindowRole()} />;
}
