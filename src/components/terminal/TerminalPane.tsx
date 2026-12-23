import { selectedTheme } from '../../lib/themes';
/* A single terminal pane: xterm.js over a real PTY, or an honest notice.
 *
 * Two rules govern everything below.
 *
 * 1. FAIL LOUDLY, NEVER FAKE. There is no simulated shell in this file and
 *    there must never be one. If the attach binary (`mosh`) is missing, if the
 *    spawn fails, or if there is no PTY host at all (the browser harness), the
 *    pane says so on an ink-on-sand plaque - naming the thing that actually
 *    failed. An empty terminal would read as a quiet seat; a fabricated one
 *    would be a lie about the estate.
 *
 * 2. Scrollback is never reset. A seat switch or a background tab unmounts this
 *    component, but the xterm instance and its PTY subscriptions live on in the
 *    module registry below, parked offscreen, and are handed straight back on
 *    remount. The registry is keyed by `pane.id`; PTY ids are a lookup index
 *    into it. Neither identity moves when a sibling closes and the surviving
 *    panes renumber. TerminalColumn reaps entries whose PTY no longer appears
 *    anywhere in the estate.
 *
 * 3. Nothing addresses a pane by its index. An index is a POSITION, and every
 *    close, unsplit and reorder changes which pane is standing in it; a spawn
 *    that answers after one of those must still find the pane that asked. The
 *    only indices left in this file are the ones handed to store actions that
 *    the operator triggered from this frame right now.
 */

import { PANE_WRITE_FAILED_WORDS } from '../../lib/paneWriteWords';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { claudeNoticeClip, cliInputHidden, publishCliInputAvailable, setCliInputHidden } from '../../lib/veil';
import { Terminal, type ITheme, type IUnicodeVersionProvider } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { presenceOf, useStore } from '../../store/useStore';
import { useTip } from '../../lib/tips';
import { hostTarget } from '../../lib/lanes';
import { proofFresh, provenAt, seatPresence } from '../../lib/presence';
import type { PressedAttach } from '../../lib/seatStage';
import {
  MAX_PANES, launchLine, paneKind, paneTerminalTarget,
  type Agent, type Pane, type PaneKind, type Project, type ReadableLocation,
  type Runtime, type TerminalTarget,
} from '../../types/estate';
import {
  isTauri,
  killPty,
  observePtyInput,
  onPtyData,
  captureWindowShot,
  onPtyExit,
  ptyProcessIdentity,
  resizePty,
  SpawnFailed,
  spawnPty,
  writePty,
  writePtyBinaryInput,
  writePtyInput,
} from '../../lib/pty';
import { gridBelowAttachFloor, LANE_VOTE_ROWS, protocolGrid } from '../../lib/attachFloor';
import {
  caretReturns, caretWalkFor, clearDraftFor, ctrlCClearsFor, focusComposer, keepsOwnCaret,
  nativeComposerFor, queueRetractFor, ruleAnchoredFor, softNewlineFor,
  typedCommandFor, typeoverPtyWrites, type TypeoverSpan,
} from '../../lib/composer';
import { parseModelCommand } from '../../lib/modelCommand';
import { runTypedCommand } from '../../lib/typedCommand';
import { planDraftClear } from '../../lib/draftClear';
import { planPaste, savePastedImage, pastedImageFailure, type PasteRoute } from '../../lib/pastedImage';
import {
  DROP_KEY_ATTR, droppedPathsInput, registerDropSurface,
} from '../../lib/nativeDrop';
import {
  chromeActionable, chromeCopyMode, claudeHistoryReadings, COMPOSER_SCAN_ROWS, isPrompt, isRule, isFooterHint, isRightAlignedHint,
  ruleMarkPolicy, ruleWasRead,
  type ChromeRow, type ChromeScan,
} from '../../lib/chrome';
import {
  caretWalkKeys, caretWalkMoves, caretWalkSteps, draftClamp, draftSpan,
  sameLogicalLine, type DraftCell, type DraftGeometry,
} from '../../lib/caretWalk';
import {
  chromeScanner, codexActionable, codexEndedWord, codexPagerAtBottom, codexPresentation,
  codexRunning, type ChromeScanner, type CodexPresentation,
} from '../../lib/codexChrome';
import {
  chromeVeilOn, dropScan, invalidateScanCrop, holdPending, noteStatuslineTransition, noteStatuslineTyping,
  onVeilChange, paneInputYielding, paneProvenCrop, paneScan, paneTypingLive,
  paneScanAt, paneScanSeq, paneVeilState, publishScan, rememberProvenCrop,
  publishVeilState,
} from '../../lib/veil';
import {
  armLaneGeometry, laneSizeClaimRefused, laneViewerWidth, onGeometryChange, noteGeometryOnScreen, noteGeometryResize, paneGeometry, type PaneGeometry,
} from '../../lib/laneGeometry';
import {
  paneFollowDeadline, paneWindowLagging, paneWindowUnfollowed,
} from '../../lib/paneGeometry';
import {
  dropBytes, frozenSeconds, noteBytes, onByteSilenceChange,
} from '../../lib/byteSilence';
import { reconnectState, reconnectView, noteLinkBytes, onLinkHealthChange } from '../../lib/linkHealth';
import { usePaneReconnect } from '../../lib/reconnectLine';
import { ReconnectFoot } from '../composer/ReconnectLine';
import {
  churnRefusal, churnSentence, forgetChurn, noteAttachEnded, noteAttachStarted,
} from '../../lib/attachChurn';
import { bootWord, clearBootWord, noteBoot, onBootWord } from '../../lib/bootJournal';
import { STALE_REASK_WORD, shouldReaskStale } from '../../lib/staleReask';
import { launchAttached, meterSpan } from '../../lib/mainThreadMeter';
import { noteClaudeScanMiss, type ClaudeScanIdentity } from '../../lib/claudeScanJournal';
import {
  PaneCapture, installPaneCaptureDoor, observeCapture, type CaptureSnapshotSource,
} from '../../lib/paneCapture';
import { awaitBootSettle, bootSettleWanted } from '../../lib/bootSettle';
import {
  armRuntimeExit, noteRuntimeLive, onRuntimeExitChange, paneRuntimeExit,
} from '../../lib/runtimeExit';
import { dockTop, onDockTop } from '../../lib/dock';
import { recordResizeAsk, RESIZE_CAUSE, type ResizeCause } from '../../lib/resizeLog';
import { frameFitDelay } from '../../lib/layoutPulse';
import { frameCanBeFitted, scheduleWhenVisible } from '../../lib/viewVisibility';
import { afterAttachBurst } from '../../lib/attachBurst';
import { backgroundAllows, onBackgroundEnd, paneHoldsHisDelivery } from '../../lib/backgroundCadence';
import { clearModelPick, onModelPickArmed, runModelPick } from '../../lib/modelPick';
import { clearEffortCommand, runEffortTick } from '../../lib/effortTyped';
import {
  BIRTH_VEIL_MAX_MS, cardInset, rowVeil, type Dress, type RowVeil, type VeilInput,
} from '../../lib/rowVeil';
import { COMPACT_SCAN_ROWS, compactTailRows } from '../../lib/compactFurniture';
import {
  floorGridRows, gridFloorRows, GROW_SETTLE_MS, nextOvergrow, noteResize, NO_LOCK,
  OVERGROW_MAX, REFUSAL_HOLD_MS, RESIZE_MIN_MS,
  type LockState,
} from '../../lib/paneLock';
import { findPaths, linkTarget, type LinkTarget } from '../../lib/termLinks';
import { fetchLaneFolder, pressRoot, type FolderFetch } from '../../lib/laneFolder';
import { readLaunchTarget } from '../../lib/launchTarget';
import { docKind, isWebUrl } from '../../lib/openTarget';
import { openExternal, revealFailed } from '../../lib/reveal';
import { reportFailure } from '../../lib/alert';
import {
  ECHO_SENTENCE, guardOutgoing, newMouseEchoGuard, noteOutput, type MouseEchoGuard,
} from '../../lib/mouseEchoGuard';
import { canonicalHost } from '../../lib/lanes';
import { parseColor } from '../../lib/contrast';
import { registerTerminalRenderedRows } from './TerminalRows';
import css from './TerminalPane.module.css';
import { laneNamer, useLaneNames } from '../../lib/laneNames';
import { plainLaneWords } from '../../lib/laneWords';
import PaneChat from '../simple/PaneChat';
import SetGlyph from '../avatar/SetGlyph';
import { useTerminalShown } from '../../lib/chatView';
/* A covered grid's layout reads wait for the paint (silk build S2, lib/coveredGrid). */
import { afterPaint, gridCovered, whenShown } from '../../lib/coveredGrid';
import { takePressFade } from '../../lib/keptChat';

interface WalkRenderState {
  parsedCount: number;
  lastParsedAt: number;
  renderCount: number;
  lastRenderAt: number;
  lastRenderRange: { start: number; end: number } | null;
  lastRenderDomTextLength: number;
}

interface WalkVeilFrame {
  at: number;
  input: VeilInput;
  decision: RowVeil;
  dressed: Dress | null;
}

interface PaneTerm {
  term: Terminal;
  fit: FitAddon;
  viewerWidth?: () => number | null;
  /** Loaded so a find bar can be wired to it later; DMUX has none yet. */
  search: SearchAddon;
  /** The element xterm was opened into. Moved between parents, never rebuilt. */
  host: HTMLDivElement;
  /** DMUX's own caret, drawn over the renderer's canvas because xterm's cursor
   *  cannot be any height but the full cell. See CARET and paintCaret. */
  caret: HTMLDivElement;
  /** The geometry the caret is currently showing, so a paint that would change
   *  nothing touches no style. Empty string means hidden. */
  caretKey: string;
  /** Repaint after the veil changes which cursor rows are visible. Assigned by
   *  buildTerm once the entry exists, before any veil upkeep is armed. */
  repaintCaret?: () => void;
  /** A parsed PTY write must wake the scanner even when the renderer does not
   *  emit a paint receipt. Assigned only while the chrome scan is armed. */
  scanAfterWrite?: () => void;
  /** The read a parked terminal is owed the moment a frame shows it again,
   *  because a hidden tab does not scan on the beat. Assigned only while the
   *  chrome scan is armed. */
  scanShown?: () => void;
  /** The PTY output stamp. Its transition fields live on VeilTarget, where the
   * scanner and paint read them. */
  outputAt?: number;
  /** The echo guard (Wave 3c call 8): every real pane carries one. */
  mouseEcho?: MouseEchoGuard;
  /** The pane's last accepted input stamp, shared by the veil and walk receipt. */
  typedAt?: number;
  

  card: HTMLElement | null;
  /** The tail row count the veil currently APPLIES. See `applyVeil`, and see
   *  there for why the reveal settle that used to sit beside it is gone. */
  veilRows: number;
  /** See `VeilTarget`: the rows the grid has moved since it was last READ, and
   *  the read count that resets it. */
  veilLag: number;
  veilSeq: number;
  /** See `applyLock`: the wake-up for a decision the damper is holding, so a
   *  pane that goes silent still lands it. */
  lockTimer: number;
  /** Rows at the bottom of the grid the operator cannot currently see - the
   *  clip's own output, written back so the caret, the copy path and the mouse
   *  transport can refuse to touch what the eye cannot. 0 when nothing is
   *  clipped, and the whole grid when the pane is dressed. */
  veilHiddenRows: number;
  /** See `VeilTarget`, where all four are declared with their reasons: is
   *  this pane's runtime one whose bottom chrome DMUX has measured, the fewest
   *  rows that runtime's grid may hold, is the frame currently showing the
   *  veil's dress, and the frame's hook for it. */
  chromeScanned: boolean;
  gridFloor: number;
  /** See `VeilTarget.voteFloor`: the fewest rows a lane's attach may vote, 0 on a shell. */
  voteFloor: number;
  veilDressed: Dress | null | undefined;
  onVeilDress: ((state: Dress | null) => void) | null;
  /** Passive counters and the last veil decision for the real app walk. */
  walkRender: WalkRenderState;
  walkVeilFrame?: WalkVeilFrame;
  /** THE ORDINARY MODE CAPTURE INSTRUMENT (Astra A4), created in `buildTerm`
   *  before any subscription and any byte, so its counts are real from the
   *  first write and a snapshot taken after a fault carries the history. Not
   *  gated on the walk flag: see lib/paneCapture for what it records. */
  capture: PaneCapture;
  /** The bytes THIS lane's runtime reads as a soft newline, or '' where Enter
   *  is raw. Written off the seat's declared runtime at the spawn and read by
   *  `paneKeyEvent`; see `softNewlineFor` in lib/composer for the evidence and
   *  for why the SHELL is the one runtime that still answers ''. */
  softNewline: string;
  /** May an option-click walk this lane's caret? Written off the seat's declared
   *  runtime at the spawn, beside `softNewline` and from the same kind of
   *  answer; see `caretWalkFor` in lib/composer for why it is false on every
   *  runtime but Claude Code, and `armCaretWalk` for what it gates. */
  caretWalk: boolean;
  /** Does this lane type into its runtime's own composer? Written from
   *  `nativeComposerFor` at spawn and read by selected-span replacement. */
  nativeComposer: boolean;
  /** May a Command A over this lane arm a REPLACE on its draft? Written off the
   *  seat's declared runtime at the spawn, beside `caretWalk` and from the same
   *  kind of answer; see `clearDraftFor` in lib/composer for the measurements
   *  that refuse Codex and every shell, and `armReplace` for what it gates. */
  clearDraft: boolean;
  /** May ⌃C over this lane mean CLEAR rather than INTERRUPT? Written off the
   *  seat's declared runtime at the spawn, beside `clearDraft` and from the same
   *  kind of answer; see `ctrlCClearsFor` in lib/composer for the interrupt this
   *  app proved before it took ⌃C away, for why a shell keeps its own, and for
   *  what an operator loses on a lane where this is true. */
  ctrlCClears: boolean;
  /** May an Enter over this lane's proven composer be read as a typed model
   *  command? Written off the seat's declared runtime at the spawn, beside
   *  `ctrlCClears` and from the same kind of answer; see `typedCommandFor` in
   *  lib/composer for the settings-write hazard the intercept exists for and
   *  `modelCommandEvent` for what it gates. */
  typedCommand: boolean;
  /** May ⌘Z over this lane's proven queue view retract the queued messages?
   *  Written off the seat's declared runtime at the spawn, beside
   *  `typedCommand`; see `queueRetractFor` in lib/composer for the
   *  measurement and `retractQueueEvent` for the gate. */
  queueRetract: boolean;
  

  ruleClay: boolean;
  /** The clay that rewrite paints in, read off the cascade wherever this pane's
   *  palette is read - `buildTerm` at the mount, `paintPaneTheme` at every
   *  repaint - so the rule and the focused ring can never drift apart. Null
   *  before the stylesheet has reached the pane, and null keeps the rewrite
   *  off. */
  clay: PaneClay | null;
  ptyId: string;
  /** Dimensions acknowledged by the core. */
  cols: number;
  rows: number;
  desiredCols?: number;
  desiredRows?: number;
  decodingReady?: boolean;
  /** THE SIZE THIS PANE'S CHILD WAS BORN AT, written when the core answered the
   *  spawn and cleared with the PTY. 0 on a pane that has no child.
   *
   *  `cols`/`rows` above are updated only after a successful core resize.
   *  Desired dimensions and an in-flight request are tracked separately. But a spawn is also a telling - the child opens at
   *  `SPAWN_COLS` x `SPAWN_ROWS` - and until the first send those two say 0
   *  while the child is already at a real size. That gap is the one hole in the
   *  no-op refusal, and this closes it without giving `cols`/`rows` a second
   *  meaning. See `resizeGrid`. */
  bornCols: number;
  bornRows: number;
  /** See `VeilTarget`: the rows the LOCKED box holds, and the overgrow
   *  damper's memory. */
  boxRows: number;
  lock: LockState;
  /** False until `term.open()` has run - it waits for the mono face. Nothing
   *  can be measured or fitted before it flips. */
  opened: boolean;
  /**
   * The launch line this terminal's PTY was actually STARTED with. Empty until
   * a spawn recorded one.
   *
   * A seat's launch line is editable at runtime now, and the exit plaque is a
   * statement about a process that has already ended - so it may not be read
   * off the live seat. The operator whose lane just died opens Edit seat, types
   * `online dovetail-ai --resume` into LAUNCH LINE and saves; nothing respawns,
   * because `agent.launch` is deliberately out of the mount effect's deps, and
   * yet the plaque would go on to name a command that never ran, beside an exit
   * code belonging to the one that did. Recorded here, beside `exited`, so the
   * plaque can say what the dead terminal really was.
   */
  ran: string;
  /** Set once the PTY reports it is gone. Read by whichever mount is current. */
  exited: { code: number | null } | null;
  /** The live mount's re-render hook, so a parked exit is not missed. */
  notify: (() => void) | null;
  /**
   * The mount currently showing this terminal, as an opaque token.
   *
   * A React effect is torn down before its replacement runs, so an effect that
   * merely re-ran - the PTY id landing, a prop the spawn depends on changing -
   * would park its own terminal on the way past and then take it straight back.
   * The claim is how the teardown asks whether it is still the one holding this
   * terminal before it moves it anywhere. Null once nothing holds it.
   */
  claim: object | null;
  /** The frame holding this terminal is being taken down (see `VeilTarget.leaving`, silk build S2). */
  leaving?: boolean;
  /** Subscriptions and addons, torn down only when the pane is really gone. */
  teardown: (() => void)[];
  /** Resource disposal and PTY release are separate and each happens once. */
  disposed: boolean;
  releasedPty: string;
}

export type BootResult =
  /** `note` is a fact about the attach that is worth saying out loud even
   *  though it succeeded - today, only a repo path that had gone missing. */
  | { ok: true; note?: string }
  | {
    ok: false;
    headline: string;
    detail?: string;
    stale?: true;
    disposed?: true;
  };

interface BootingRuntime {
  kind: 'booting';
  paneId: string;
  generation: number;
  key: string;
  owned: boolean;
  entry: PaneTerm;
  promise: Promise<BootResult>;
}

interface LiveRuntime {
  kind: 'live';
  generation: number;
  ptyId: string;
  term: PaneTerm;
  dropRenderedRows: () => void;
  note?: string;
}

interface FailedRuntime {
  kind: 'failed';
  generation: number;
  result: BootResult;
}

type PaneRuntime = BootingRuntime | LiveRuntime | FailedRuntime;

/** One lifecycle record per pane. PTY ids only point back to a live pane. */
const RUNTIMES = new Map<string, PaneRuntime>();
const PTY_PANES = new Map<string, string>();
let runtimeGeneration = 0;

function liveForPane(paneId: string, ptyId?: string): LiveRuntime | undefined {
  const runtime = RUNTIMES.get(paneId);
  if (runtime?.kind !== 'live') return undefined;
  return ptyId && runtime.ptyId !== ptyId ? undefined : runtime;
}

function liveForPty(ptyId: string): LiveRuntime | undefined {
  const paneId = PTY_PANES.get(ptyId);
  return paneId ? liveForPane(paneId, ptyId) : undefined;
}

export function paneRuntimeForTest(paneId: string): {
  kind: PaneRuntime['kind']; generation: number; ptyId?: string;
} | null {
  const runtime = RUNTIMES.get(paneId);
  if (!runtime) return null;
  return runtime.kind === 'live'
    ? { kind: runtime.kind, generation: runtime.generation, ptyId: runtime.ptyId }
    : { kind: runtime.kind, generation: runtime.generation };
}

interface RealWalkReadDetail {
  bufferText?: string;
  ptyId?: string;
  cols?: number;
  rows?: number;
  scan?: ChromeScan | null;
  paintDebug?: ReturnType<typeof realWalkPaintDebug>;
}

interface RealWalkFlushDetail {
  before?: ReturnType<typeof realWalkPaintDebug>;
  after?: ReturnType<typeof realWalkPaintDebug>;
  flushed?: boolean;
  error?: string;
}

function terminalBufferText(term: Terminal): string {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let row = 0; row < buffer.length; row += 1) {
    lines.push(buffer.getLine(row)?.translateToString(true) ?? '');
  }
  return lines.join('\n');
}

/** The last thing the far side actually drew, or null when it drew nothing.
 *
 *  This is the line that was missing for twenty minutes on 2026-09-03: the
 *  client box's launcher printed one refusal and exited, and no surface in the
 *  app carried it. Trimmed, last non-blank row, and nothing else read: a longer
 *  crop would be scrollback rather than a reason. See lib/attachChurn. */
function lastDrawnLine(term: Terminal): string | null {
  const buffer = term.buffer.active;
  for (let row = buffer.length - 1; row >= 0; row -= 1) {
    const text = buffer.getLine(row)?.translateToString(true).trim() ?? '';
    if (text !== '') return text;
  }
  return null;
}

function realWalkEnabled(): boolean {
  return (window as Window & { __DMUX_REAL_WALK__?: boolean }).__DMUX_REAL_WALK__ === true;
}

interface XtermRenderServiceDebug {
  _isPaused?: boolean;
  _needsFullRefresh?: boolean;
  refreshRows?: (start: number, end: number) => void;
  _renderer?: { value?: { constructor?: { name?: string } } };
  _renderDebouncer?: {
    _animationFrame?: number;
    _rowStart?: number;
    _rowEnd?: number;
    _innerRefresh?: () => void;
  };
}

function realWalkPaintDebug(entry: PaneTerm) {
  const core = (entry.term as unknown as {
    _core?: { _renderService?: XtermRenderServiceDebug };
  })._core;
  const service = core?._renderService;
  const debouncer = service?._renderDebouncer;
  const rows = entry.host.querySelector<HTMLElement>('.xterm-rows');
  const rendered = rows ? Array.from(rows.children).map((row) => row.textContent ?? '') : [];
  return {
    document: {
      hidden: document.hidden,
      visibilityState: document.visibilityState,
      focused: document.hasFocus(),
    },
    renderer: {
      configured: rendererForSurface(isTauri()),
      actual: rows ? 'dom' : entry.host.querySelector('canvas') ? 'webgl' : 'unknown',
      implementation: service?._renderer?.value?.constructor?.name ?? null,
      paused: service?._isPaused ?? null,
      needsFullRefresh: service?._needsFullRefresh ?? null,
      animationFrame: debouncer?._animationFrame ?? null,
      pendingRows: debouncer?._rowStart === undefined
        ? null
        : { start: debouncer._rowStart, end: debouncer._rowEnd ?? null },
      ...entry.walkRender,
      domRowCount: rendered.length,
      domTextLength: rendered.join('\n').length,
    },
    veil: {
      veilRows: entry.veilRows,
      veilHiddenRows: entry.veilHiddenRows,
      dressed: entry.veilDressed ?? null,
      lastFrame: entry.walkVeilFrame ?? null,
      shift: entry.host.style.getPropertyValue('--veil-shift') || null,
      visibleHeight: entry.host.style.getPropertyValue('--veil-vis') || null,
      /* THE THREE READINGS A FAILING FRAME IS JUDGED ON. veilRows alone cannot
       * say whether a crop came from this frame or a stale one, so carry the
       * scan's own clock beside the crop it produced. */
      provenCrop: entry.ptyId ? paneProvenCrop(entry.ptyId) : null,
      scanSeq: entry.ptyId ? paneScanSeq(entry.ptyId) : null,
      scanAt: entry.ptyId ? paneScanAt(entry.ptyId) : null,
      publishedState: entry.ptyId ? paneVeilState(entry.ptyId) : null,
      chromeScanned: entry.chromeScanned === true,
      boxRows: entry.boxRows,
      gridRows: entry.term.rows,
      gridCols: entry.term.cols,
      gridFloor: entry.gridFloor,
      veilLag: entry.veilLag,
      typedAt: entry.typedAt ?? null,
      now: Date.now(),
    },
  };
}

function noteWalkRender(entry: PaneTerm, range: { start: number; end: number }): void {
  if (!realWalkEnabled()) return;
  const rows = entry.host.querySelector<HTMLElement>('.xterm-rows');
  entry.walkRender.renderCount += 1;
  entry.walkRender.lastRenderAt = Date.now();
  entry.walkRender.lastRenderRange = range;
  entry.walkRender.lastRenderDomTextLength = rows?.textContent?.length ?? 0;
}

function forceRealWalkRender(entry: PaneTerm, detail: RealWalkFlushDetail): void {
  if (!realWalkEnabled()) return;
  detail.before = realWalkPaintDebug(entry);
  const service = (entry.term as unknown as {
    _core?: { _renderService?: XtermRenderServiceDebug };
  })._core?._renderService;
  const debouncer = service?._renderDebouncer;
  if (typeof debouncer?._innerRefresh !== 'function') {
    detail.error = 'xterm render queue is unavailable';
    return;
  }
  debouncer._innerRefresh();
  detail.flushed = true;
  detail.after = realWalkPaintDebug(entry);
}

function armRealWalkRead(entry: PaneTerm): () => void {
  const read = (event: Event): void => {
    const detail = (event as CustomEvent<RealWalkReadDetail>).detail;
    if (!realWalkEnabled() || !detail) return;
    detail.bufferText = terminalBufferText(entry.term);
    detail.ptyId = entry.ptyId;
    detail.cols = entry.term.cols;
    detail.rows = entry.term.rows;
    detail.scan = entry.ptyId ? paneScan(entry.ptyId) : null;
    detail.paintDebug = realWalkPaintDebug(entry);
  };
  const input = (): void => {
    if (!realWalkEnabled() || !entry.ptyId) return;
    const now = Date.now();
    entry.typedAt = now;
    noteStatuslineTyping(entry.ptyId, now);
  };
  const flush = (event: Event): void => {
    const detail = (event as CustomEvent<RealWalkFlushDetail>).detail;
    if (detail) forceRealWalkRender(entry, detail);
  };
  entry.host.addEventListener('dmux-real-walk-read', read);
  /* The walk writes through the app-owned PTY command, outside xterm's DOM
   * input callback. This receipt puts that measured write on the same veil
   * clock as a native keystroke without inventing a browser keyboard event. */
  entry.host.addEventListener('dmux-real-walk-input', input);
  entry.host.addEventListener('dmux-real-walk-flush', flush);
  return () => {
    entry.host.removeEventListener('dmux-real-walk-read', read);
    entry.host.removeEventListener('dmux-real-walk-input', input);
    entry.host.removeEventListener('dmux-real-walk-flush', flush);
  };
}

const NO_HOST: BootResult = {
  ok: false,
  headline: 'no PTY host · SIMUX is a face, not a shell',
  detail: 'This is the browser harness - chrome only. Terminals attach when SIMUX runs as the native app.',
};

/* The mono face, and why a terminal may not be opened without it.
 *
 * xterm measures one cell the instant `open()` runs and derives cols/rows -
 * and therefore the size it hands the remote tmux - from that one measurement.
 * Measure it in a fallback metric and everything downstream is wrong: the pane
 * opens at the wrong geometry, visibly reflows when the real face lands, and a
 * cold launch disagrees with a warm one about how wide the lane is.
 *
 * So the face is loaded first and the terminal waits. `weight` is what matters
 * to a font load, not size - 13px is simply DMUX's default scale - and the two
 * weights are the ones the terminal actually paints: regular output and the
 * bold an SGR sequence can ask for at any moment. */


const OSC52_MAX_BASE64 = 512 * 1024;

const MONO_FAMILY = "'JetBrains Mono Variable'";
const MONO_FACES = [`400 13px ${MONO_FAMILY}`, `700 13px ${MONO_FAMILY}`];

/** The document's font set, or null where there is none (jsdom). */
function fontSet(): FontFaceSet | null {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  return fonts && typeof fonts.load === 'function' ? fonts : null;
}

let monoSettled: Promise<void> | null = null;

/** Resolves once the mono face is usable - or once it is certain it never will
 *  be. It never rejects: a font that failed to arrive must cost the operator a
 *  fallback metric, never a terminal that refuses to open. Memoised, so every
 *  pane in the window waits on one load. */
export function monoFontReady(): Promise<void> {
  if (!monoSettled) {
    const fonts = fontSet();
    monoSettled = fonts
      ? Promise.all(MONO_FACES.map((face) => fonts.load(face)))
        // `ready` covers the faces the document asks for that this list does
        // not name - the label bar's 600, a non-latin subset a lane prints.
        .then(() => fonts.ready)
        .then(() => undefined)
        .catch(() => undefined)
      : Promise.resolve();
  }
  return monoSettled;
}

/** True when the face is already loaded, so the common (warm) path opens the
 *  terminal in the same tick it always did rather than a microtask later. */
export function monoFontLoaded(): boolean {
  const fonts = fontSet();
  if (!fonts || typeof fonts.check !== 'function') return true;
  try {
    return MONO_FACES.every((face) => fonts.check(face));
  } catch {
    // An unparseable font shorthand is not a reason to hold a terminal shut.
    return true;
  }
}

const PARKING_LOT_ID = 'dmux-parked';

/** Is this terminal's host standing in the parking lot rather than in a pane
 *  frame? A parked host measures (the lot is a real box) but describes no
 *  screen, so no size read off it may reach a PTY. See `fitPane`. */
export function hostIsParked(host: Element | null): boolean {
  return !!host && typeof host.closest === 'function' && host.closest(`#${PARKING_LOT_ID}`) !== null;
}

/** A terminal just handed back from the lot is painted whole, AFTER its
 *  rebind fit. While parked, xterm's render service is paused (the lot never
 *  intersects the viewport) and a resize it saw there waits for the
 *  intersection observer, which reports a task after the first frame is shown.
 *  One full refresh here is a local repaint only: nothing reaches the PTY. */
function repaintShown(entry: PaneTerm): void {
  if (entry.disposed || !entry.opened || typeof entry.term.refresh !== 'function') return;
  try {
    entry.term.refresh(0, Math.max(0, entry.term.rows - 1));
  } catch {
    // A renderer that cannot repaint now repaints on its own next write.
  }
}

/** Offscreen home for unmounted terminals.
 *
 *  Detaching an xterm from the document entirely can drop the WebGL context;
 *  parking it in a real, sanely-sized, offscreen node keeps the renderer alive
 *  and costs no layout because the parent is fixed-position. */
function parkingLot(): HTMLDivElement {
  let lot = document.getElementById(PARKING_LOT_ID) as HTMLDivElement | null;
  if (!lot) {
    lot = document.createElement('div');
    lot.id = PARKING_LOT_ID;
    lot.setAttribute('aria-hidden', 'true');
    

    lot.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:1600px;overflow:hidden';
    document.body.appendChild(lot);
  }
  return lot;
}

/** A parked terminal's own renderer sheets sit out of the page's style matching.
 *
 *  xterm's DOM renderer puts two style elements inside each terminal (the cell
 *  sizes and the theme), and each one's rules end in a tag (`... .xterm-rows
 *  span`), so the page tries every one of them on every span and div it restyles.
 *  With 40 parked terminals that was most of a lane switch's style time (93 ms of
 *  215 in the speed wave 2 find). `media="not all"` takes a sheet out of the
 *  cascade without touching its text, which xterm keeps rewriting; a terminal
 *  parked off screen has nothing to show, and `bind` lifts the mark before the
 *  host is shown, so the shown terminal keeps every rule it had. */
export function holdTermSheets(host: HTMLElement, held: boolean): void {
  for (const sheet of Array.from(host.querySelectorAll<HTMLStyleElement>('.xterm-screen > style'))) {
    if (held) {
      if (sheet.media !== 'not all') sheet.media = 'not all';
    } else if (sheet.hasAttribute('media')) {
      sheet.removeAttribute('media');
    }
  }
}

/** Tear down one terminal's local resources exactly once.
 *
 *  EVERY DISPOSER RUNS, whatever the one before it threw (Astra review item
 *  4): a teardown that stopped at the first throw left the capture registry
 *  holding a dead entry, and the xterm and DOM below it alive. Each step is
 *  its own boundary; the first error is rethrown at the end so the caller
 *  still hears it. Exported for the disposal test only. */
export function disposeTerm(entry: PaneTerm): void {
  if (entry.disposed) return;
  entry.disposed = true;
  pendingGridResizes.delete(entry);
  entry.card = null;
  entry.notify = null;
  let first: unknown;
  const step = (fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      if (first === undefined) first = err;
    }
  };
  for (const fn of entry.teardown) step(fn);
  entry.teardown.length = 0;
  step(() => { CAPTURED_PANES.delete(entry); });
  step(() => entry.term.dispose());
  step(() => entry.caret.remove());
  step(() => entry.host.remove());
  if (entry.ptyId) step(() => dropScan(entry.ptyId));
  if (first !== undefined) throw first;
}

/** Release one entry's PTY exactly once, independently of local disposal.
 *
 *  AND SAY SO IN THE BOOT JOURNAL, naming the caller. Measured 2026-09-07 on
 *  the real app walk (run four of ship 244): the journal read a never
 *  selected seat "pane-21 attached" at 08:15:15Z and about a minute later the
 *  server read its tmux session with no client, and the journal had nothing
 *  between, because neither a release nor a child's exit wrote a line. So a
 *  pty that this app ends and a child that dies on its own were the same
 *  silence. This line and the one in the exit handler tell them apart. */
function releasePty(entry: PaneTerm, ptyId: string, paneId: string, why: string): void {
  if (!ptyId || entry.releasedPty === ptyId) return;
  entry.releasedPty = ptyId;
  RELEASED_PTYS.add(ptyId);
  if (RELEASED_PTYS.size > RELEASED_KEPT) RELEASED_PTYS.delete(RELEASED_PTYS.values().next().value as string);
  noteBoot(paneId, `released ${ptyId} by ${why}`);
  void killPty(ptyId).catch(() => undefined);
}

/** THE PTYS THIS APP LET GO, newest last (box send vanish, 9 Oct 2026). A re-attach disposes the old pty as it
 *  starts and names the new one in the store only once the spawn answers, so for that while the store still names a
 *  pty nobody reads; a message box send asks this before it types, and never types into one. Pty ids are not reused
 *  within a run, so the record only grows stale by age. */
const RELEASED_PTYS = new Set<string>();
const RELEASED_KEPT = 200;

/** Whether this app let this pty go (closed its pane, or replaced its attach). */
export function ptyReleased(ptyId: string): boolean {
  return RELEASED_PTYS.has(ptyId);
}

/** End a live runtime and remove both of its indexes. */
function disposeLive(paneId: string, runtime: LiveRuntime): void {
  if (RUNTIMES.get(paneId) === runtime) RUNTIMES.delete(paneId);
  if (PTY_PANES.get(runtime.ptyId) === paneId) PTY_PANES.delete(runtime.ptyId);
  runtime.dropRenderedRows();
  runtime.term.claim = null;
  disposeTerm(runtime.term);
  // Closing a pane ends its PTY process. A lane's tmux session stays alive.
  releasePty(runtime.term, runtime.ptyId, paneId, 'disposeLive');
}

/** Has this PTY's attach reported an exit? Null for a live one, and for a PTY
 *  with no terminal at all. The dock treats both of those as "not exited",
 *  because inventing an exit would disable a composer over a healthy lane. */
export function terminalExit(ptyId: string): { code: number | null } | null {
  const runtime = ptyId ? liveForPty(ptyId) : undefined;
  return runtime ? runtime.term.exited : null;
}

/**
 * How this PANE's attach went. Null means IN FLIGHT, or never started, and
 * never OK: this is the reader that has to be able to say "not yet" and "not
 * ever" as different answers.
 *
 * THE READER `laneLife` SPENT A ROUND ASKING FOR. Without it a spawn that FAILED
 * and a spawn still starting were the same fact to every surface outside this
 * file: both carry no PTY id, so both were told "the lane has not attached yet",
 * and a permanently failed attach said PENDING for the life of the window.
 *
 * KEYED BY THE PANE AND NOT BY THE PTY ID, which is the whole reason it works.
 * The pane's one runtime record answers booting, live and failed without asking
 * a PTY index to describe a spawn that produced no PTY. A live record also
 * carries the note a later mount must inherit.
 */
export function paneBoot(pane: Pick<Pane, 'id' | 'ptyId'>): BootResult | null {
  const runtime = RUNTIMES.get(pane.id);
  if (runtime?.kind === 'live') return { ok: true, ...(runtime.note ? { note: runtime.note } : {}) };
  return runtime?.kind === 'failed' ? runtime.result : null;
}

/**
 * Write down how a spawn ended, and keep the record bounded.
 *
 * Every settled spawn passes through here, which is why `startPty` is a wrapper
 * over `runSpawn`: four return paths recording the same fact in four places is
 * three chances for one of them to stop.
 *
 * The prune is not tidiness. Pane ids are minted monotonically and never reused,
 * so a window left open long enough would otherwise accumulate one entry per
 * pane that ever failed to attach. Panes still in the estate are kept, the pane
 * just recorded is always kept (a harness may drive this component with panes
 * the store has never heard of, and that pane's own answer is the one being
 * asked for), and everything else goes.
 */
function rememberFailure(runtime: BootingRuntime, result: BootResult): void {
  const current = RUNTIMES.get(runtime.paneId);
  if (!current || current.generation !== runtime.generation) return;
  if (current.kind === 'live') {
    if (PTY_PANES.get(current.ptyId) === runtime.paneId) PTY_PANES.delete(current.ptyId);
    current.dropRenderedRows();
    releasePty(runtime.entry, current.ptyId, runtime.paneId, 'rememberFailure');
  }
  RUNTIMES.set(runtime.paneId, { kind: 'failed', generation: runtime.generation, result });
  disposeTerm(runtime.entry);
  for (const [id, held] of RUNTIMES) {
    if (held.kind === 'failed' && id !== runtime.paneId && !paneInEstate(id)) RUNTIMES.delete(id);
  }
}

/* ---------- What the clipboard layer is allowed to ask a terminal ----------
 *
 * xterm's selection is a range in its own buffer, drawn on a canvas: the DOM has
 * no idea it exists, `window.getSelection()` returns nothing for it, and macOS's
 * predefined Copy item asks the WebView a question xterm never answers. That was
 * R6-P0-1. These three readers are the whole bridge - `src/lib/clipboard.ts`
 * decides what ⌘C means and this file just answers about the terminal, which is
 * the only thing in the app that owns the registry below. */

/** The text xterm has selected in this PTY's terminal, '' when there is none
 *  (including for a PTY with no terminal - a closed pane copies nothing). */


export function applicationCursorFor(ptyId: string): boolean {
  const entry = ptyId ? liveForPty(ptyId)?.term : undefined;
  if (!entry) return false;
  try {
    return entry.term.modes?.applicationCursorKeysMode === true;
  } catch {
    // A terminal disposed between the lookup and the read has no mode either.
    return false;
  }
}

export function terminalSelection(ptyId: string): string {
  const entry = ptyId ? liveForPty(ptyId)?.term : undefined;
  if (!entry) return '';
  try {
    return entry.term.hasSelection() ? entry.term.getSelection() : '';
  } catch {
    // A terminal disposed between the lookup and the read has no selection.
    return '';
  }
}

/** Is the keyboard focus inside this PTY's terminal? xterm focuses a helper
 *  textarea inside its host, so the question is about containment, not identity.
 *  This is what separates "⌘C over a terminal selection" from "⌘C in the rail's
 *  search field", and it is why ⌘C can still mean interrupt when a focused
 *  terminal has nothing selected. */
export function terminalHasFocus(ptyId: string): boolean {
  const entry = ptyId ? liveForPty(ptyId)?.term : undefined;
  if (!entry || typeof document === 'undefined') return false;
  const active = document.activeElement;
  return !!active && entry.host.contains(active);
}

/**
 * Has the program in this pane taken the mouse?
 *
 * When a program enables mouse tracking - tmux with `mouse on`, vim, htop -
 * xterm forwards drags to it instead of selecting, so a highlight on screen is
 * THAT PROGRAM's selection and xterm truthfully reports none of its own. The
 * clipboard layer needs this to tell "nothing is selected" from "something is
 * selected where DMUX cannot see it", because the two deserve opposite answers
 * to ⌘C. (The operator's own way through is xterm's: hold ⌥ while dragging and
 * the selection is xterm's again.)
 */
export function terminalOwnsMouse(ptyId: string): boolean {
  const entry = ptyId ? liveForPty(ptyId)?.term : undefined;
  if (!entry) return false;
  try {
    return entry.term.modes.mouseTrackingMode !== 'none';
  } catch {
    return false;
  }
}



export function selectAllInTerminal(ptyId: string): boolean {
  const entry = ptyId ? liveForPty(ptyId)?.term : undefined;
  if (!entry) return false;
  selectAllInPane(entry);
  return true;
}

/** The least of a pane one Command A reads. A real `PaneTerm` satisfies it. */
export interface SelectAllPane extends ReplacePane {
  /** See `PaneTerm`: the rows the veil currently hides at the bottom of the
   *  grid, which the clamp may not select past. */
  veilHiddenRows: number;
  term: ReplaceTerm & SelectableTerm;
}

/**
 * ONE COMMAND A OVER ONE PANE: the rows it covers, and whether the Backspace
 * that may follow will clear the draft. Exported and narrowed for the reason
 * `paneDataHandler` is: the wiring is the claim being made, and the claim here
 * is that the chord SELECTS and arms while writing nothing at all to the lane.
 *
 * The arm is offered on the composer branch and nowhere else, because that is
 * the only branch whose rows this app proved. Every other branch disarms, so a
 * pane whose scan has since refused cannot be left holding an arm made when it
 * still answered, and a whole screen highlight can never be the thing a
 * Backspace deletes.
 */
export function selectAllInPane(entry: SelectAllPane): 'composer' | 'visible' {
  const draft = draftGeometry(entry);
  const covered = selectAllRows(
    entry.term,
    entry.veilHiddenRows,
    draft,
    viewportBase(entry.term),
  );
  if (covered === 'composer' && draft) armReplace(entry);
  else disarmReplace(entry);
  return covered;
}

/** The least of a terminal the select-all clamp needs. */
export interface SelectableTerm {
  rows: number;
  selectAll(): void;
  selectLines(start: number, end: number): void;
  clearSelection(): void;
}

/** Select everything the veil leaves visible: the whole buffer when nothing is
 *  hidden, the rows above the clip line when something is, and NOTHING when the
 *  veil has taken the whole grid - a dressed pane has no visible row to select,
 *  and selecting its first hidden row would be the leak this clamp exists to
 *  refuse. */
export function selectVisible(term: SelectableTerm, hiddenRows: number): void {
  const hidden = Math.max(0, Math.floor(hiddenRows));
  if (hidden >= term.rows) term.clearSelection();
  else if (hidden > 0) term.selectLines(0, term.rows - hidden - 1);
  else term.selectAll();
}



export function selectAllRows(
  term: SelectableTerm,
  hiddenRows: number,
  draft: Pick<DraftGeometry, 'firstRow' | 'lastRow'> | null,
  baseLine: number,
): 'composer' | 'visible' {
  const hidden = Math.max(0, Math.floor(hiddenRows));
  const base = Number.isInteger(baseLine) && baseLine > 0 ? baseLine : 0;
  if (draft) {
    const { firstRow, lastRow } = draft;
    if (
      Number.isInteger(firstRow) && Number.isInteger(lastRow)
      && firstRow >= 0 && lastRow >= firstRow
      && lastRow <= term.rows - hidden - 1
    ) {
      term.selectLines(base + firstRow, base + lastRow);
      return 'composer';
    }
  }
  selectVisible(term, hiddenRows);
  return 'visible';
}

/** The buffer line the viewport's top row stands on, or 0 when the terminal
 *  cannot answer for it.
 *
 *  `selectLines` takes indices into the ACTIVE BUFFER's lines while every row
 *  number in this file's scan geometry is counted from the top of the viewport,
 *  and this is the offset between the two. The quantity is xterm's own
 *  `viewportY`, which is what `viewportLines` reads the grid through and what
 *  `clampSelection` measures a drag's last visible line from, so the three
 *  cannot come to disagree about which line a row is. On the alternate screen,
 *  which is where every lane's TUI runs, it is 0. */
function viewportBase(term: GridSource): number {
  const buf = term.buffer?.active as { viewportY?: number } | undefined;
  const base = buf?.viewportY;
  return typeof base === 'number' && Number.isFinite(base) && base > 0 ? Math.floor(base) : 0;
}




/** The least of a terminal the replace path drives. A real `Terminal`
 *  satisfies it, and every member is one this file already reads somewhere
 *  else. */
export interface ReplaceTerm extends WalkTerm {
  clearSelection(): void;
  /** xterm's live options bag, which is how the armed wash reaches the
   *  renderer. Optional because a scripted terminal may carry no options at
   *  all, and a terminal whose selection cannot be repainted is never armed. */
  options?: { theme?: ITheme };
  /** xterm's own way home, for the half of ⌃C that brings the terminal to
   *  the bottom. Optional for the scripted terminals; real xterm has it. */
  scrollToBottom?(): void;
}

/** The least of a pane the replace path reads. A real `PaneTerm` satisfies it. */
export interface ReplacePane extends Omit<WalkPane, 'term'> {
  /** The runtime gate, `clearDraftFor`'s answer for this lane. Written at the
   *  spawn beside `softNewline` and `caretWalk`, from the same kind of answer,
   *  and false on every runtime whose draft this app has no measured way to
   *  clear. */
  clearDraft: boolean;
  /** The interrupt gate, `ctrlCClearsFor`'s answer for this lane. Written at the
   *  spawn beside `clearDraft`, and false on every runtime whose interrupt this
   *  app has not proven survives without ⌃C. */
  ctrlCClears: boolean;
  /** The typed-command gate, `typedCommandFor`'s answer for this lane. Written
   *  at the spawn beside `ctrlCClears`, and false on every runtime whose Enter
   *  this app has no measured reason to answer. */
  typedCommand: boolean;
  /** The queue-retract gate, `queueRetractFor`'s answer for this lane. Written
   *  at the spawn beside `typedCommand`, and false on every runtime with no
   *  proven queue view to gate on. */
  queueRetract: boolean;
  term: ReplaceTerm;
}



const ARMED = new Set<string>();

/** Is this pane armed? Exported for the tests and for the theme paint, which
 *  has to know whether the wash it is about to write is the armed one. */
export function isArmed(ptyId: string): boolean {
  return !!ptyId && ARMED.has(ptyId);
}

/** Drop every arm. For tests only: a file that armed a pane must not leave the
 *  next file's pane armed. */
export function resetReplaceForTest(): void {
  ARMED.clear();
}

/** The armed selection's wash, read off the cascade like every other colour
 *  this file hands xterm, and '' when the stylesheet has not reached this
 *  element. Custom properties inherit, so the value is the same whether it is
 *  read off the pane's card or off the terminal host inside it. */
export function armedWash(el: HTMLElement): string {
  try {
    return getComputedStyle(el).getPropertyValue('--pane-selection-armed').trim();
  } catch {
    // An element detached mid-teardown answers nothing, and nothing is not armed.
    return '';
  }
}

/** The least of a pane the theme paint needs. */
interface ThemedPane {
  ptyId: string;
  term: { options?: { theme?: ITheme } };
  /** Written by the paint, read by the SGR rewrite. Optional because the
   *  doubles in the selection tests carry no terminal of their own. */
  clay?: PaneClay | null;
}

/**
 * Write this pane's palette onto its terminal, with the armed selection wash
 * when the pane is armed and the ordinary one when it is not.
 *
 * ONE PAINTER FOR EVERY SITE, which is why the mount and the register flip call
 * this rather than assigning a theme themselves: a register flip while a pane
 * is armed would otherwise repaint the armed selection back to the ordinary
 * wash and leave a selection that still replaces looking like one that does
 * not.
 */
export function paintPaneTheme(pane: ThemedPane, el: HTMLElement): void {
  /* THE CLAY IS PART OF THE PALETTE, so it is read here and nowhere else after
   * the mount: a register flip repaints this pane's colours, and the rule
   * rewrite must be looking at the same cascade the ring is. Written before the
   * options guard because it belongs to the pane rather than to xterm's theme
   * object. See the rule-clay section for what it paints. */
  pane.clay = paneClay(el);
  const { options } = pane.term;
  if (!options) return;
  const theme = xtermTheme(el);
  const wash = isArmed(pane.ptyId) ? armedWash(el) : '';
  options.theme = wash ? { ...theme, selectionBackground: wash } : theme;
}

/** Is this lane's terminal in DECCKM, so a synthesised arrow is spelled the way
 *  a typed one would have been in the same instant? xterm's own public answer,
 *  read exactly where `planCaretWalk` reads it. */
function applicationCursor(pane: ReplacePane): boolean {
  return pane.term.modes?.applicationCursorKeysMode === true;
}



export function clearDraftNow(pane: ReplacePane, tail = ''): boolean {
  if (!pane.clearDraft) return false;
  const keys = planDraftClear(
    draftGeometry(pane), caretCell(pane.term), applicationCursor(pane),
  );
  if (!keys) return false;
  pane.term.input(keys + tail);
  pane.term.clearSelection();
  return true;
}



export function isClearChord(e: KeyboardEvent): boolean {
  if (e.isComposing) return false;
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return e.key === 'Backspace' || e.key === 'Delete';
}



export function clearChordEvent(pane: ReplacePane, e: KeyboardEvent): boolean {
  if (!isClearChord(e)) return true;
  // The press already decided; its keyup and keypress carry no second decision.
  if (e.type !== 'keydown') return false;
  disarmReplace(pane);
  if (!clearDraftNow(pane)) return true;
  e.preventDefault();
  return false;
}



export function isCtrlC(e: KeyboardEvent): boolean {
  if (e.isComposing) return false;
  if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  return e.key === 'c' || e.key === 'C';
}



export function ctrlCEvent(pane: ReplacePane, e: KeyboardEvent): boolean {
  if (!isCtrlC(e)) return true;
  if (!pane.ctrlCClears) return true;
  

  

  if (e.type === 'keydown') pane.term.clearSelection();
  if (paneRuntimeExit(pane.ptyId).kind === 'ended') return true;
  if (chromeActionable(pane.ptyId ? paneScan(pane.ptyId) : null)) return true;
  // The press already decided; its keyup and keypress carry no second decision.
  if (e.type !== 'keydown') return false;
  disarmReplace(pane);
  /* THE BOTTOM IS PART OF THE GESTURE (the same ruling): the terminal comes
   * home so the caret is where the paste will land. On the lane's alternate
   * screen this is a no-op, which is the honest reading of "already home". */
  pane.term.scrollToBottom?.();
  /* TMUX COPY MODE, CANCELLED WITH ITS OWN KEY, ahead of the composer
   * decision below: while the mode holds there is no readable composer to aim
   * at and no line for a released 0x03 to clear, only tmux's copy-mode key
   * table. The proof is the scan's own ({@link chromeCopyMode}, positive
   * knowledge off the measured top-row indicator), and `q` is measured bound
   * to `send-keys -X cancel` on this server, so the one key both dismisses
   * the server-painted ghost highlight and lands the operator back at the
   * live screen. Same write path as the aimed clear (`term.input`), keydown
   * only, once per press: the keyup and keypress of the same press were
   * already spent above. */
  if (chromeCopyMode(pane.ptyId ? paneScan(pane.ptyId) : null)) {
    e.preventDefault();
    pane.term.input('q');
    return false;
  }
  if (draftGeometry(pane) === null) {
    

    return true;
  }
  e.preventDefault();
  if (!clearDraftNow(pane)) {
    

    reportFailure('Ctrl+C could not clear the box.',
      'The composer is readable but no keys could be aimed at it this '
      + 'instant. Nothing was interrupted; press it again in a moment.');
  }
  return false;
}



export function armReplace(pane: ReplacePane): boolean {
  disarmReplace(pane);
  if (!pane.ptyId || !pane.clearDraft) return false;
  ARMED.add(pane.ptyId);
  paintPaneTheme(pane, pane.host);
  return true;
}

/** Drop this pane's arm and put its ordinary selection wash back. A no-op on a
 *  pane that was not armed, so every disarm path can call it unconditionally. */
export function disarmReplace(pane: ReplacePane): void {
  if (!pane.ptyId || !ARMED.has(pane.ptyId)) return;
  ARMED.delete(pane.ptyId);
  paintPaneTheme(pane, pane.host);
}

/** What one key press means to an armed pane. `ignore` leaves the arm standing:
 *  it is every Command and Control chord, whose meaning this feature does not
 *  touch, and every event that is not a keydown, because xterm consults its
 *  handler for keypress and keyup as well and a released Command A must not
 *  disarm the selection it just made. */
export type ArmedIntent = 'replace' | 'clear' | 'disarm' | 'ignore';

/**
 * The intent of one press, with no pane and no terminal in it.
 *
 * A PRINTABLE CHARACTER IS `e.key` OF LENGTH ONE, which is the browser's own
 * account of what the press produces: a letter, a digit, punctuation, a space.
 * Every named key is longer than that, so Enter, Tab, the arrows, Escape, the
 * function keys and a dead key all fall through to the disarm.
 *
 * OPTION IS EXCLUDED WITH CONTROL AND COMMAND. On macOS an Option chord
 * produces its own character and xterm sends it ESC prefixed, so it is not the
 * plain letter this arm was made for. ⌘⌫ over an armed pane is `ignore` here
 * and is answered a step earlier by `clearChordEvent`, which clears the draft:
 * the two routes agree on that press rather than racing for it.
 *
 * A COMPOSITION DISARMS RATHER THAN REPLACES. Mid composition the keystroke
 * belongs to the input method and the character is not settled yet; leaving the
 * draft alone is the answer that cannot destroy anything.
 */
export function armedIntent(e: KeyboardEvent): ArmedIntent {
  if (e.type !== 'keydown') return 'ignore';
  if (e.metaKey || e.ctrlKey || e.altKey) return 'ignore';
  if (e.isComposing) return 'disarm';
  if (e.key === 'Backspace' || e.key === 'Delete') return 'clear';
  return e.key.length === 1 ? 'replace' : 'disarm';
}



export function replaceKeyEvent(pane: ReplacePane, e: KeyboardEvent): boolean {
  if (!isArmed(pane.ptyId)) return true;
  const intent = armedIntent(e);
  if (intent === 'ignore') return true;
  disarmReplace(pane);
  if (intent === 'disarm') return true;
  if (!clearDraftNow(pane, intent === 'replace' ? e.key : '')) return true;
  e.preventDefault();
  return false;
}

/**
 * THE COMPOSER'S ONE LOGICAL LINE, read for the typed-command Enter and for
 * nothing else, or null when the box holds anything the grammar may not judge.
 *
 * NULL ON A HARD LINE BREAK, deliberately: a command is one line, and a draft
 * an operator built with soft newlines is prose whatever its first word is.
 * Terminal WRAPS are joined, because they are the same line drawn narrow -
 * the terminal's own `isWrapped` flag decides which is which, read through
 * the same `viewportLines` the scanner reads.
 *
 * THE READ IS SCOPED BY THE GRAMMAR'S OWN GATE: the caller parses the result
 * with `parseModelCommand`, which answers null on everything that does not
 * open with `/model` or `/effort`, and the bytes go nowhere else. The
 * composer law in lib/chrome (measure, never read) stands for every reading
 * the SCANNER publishes; this is the operator's own Enter asking the app to
 * act on the line he just typed, and the line dies here when it is not a
 * command.
 */
export function draftCommandLine(pane: WalkPane, g: DraftGeometry): string | null {
  const lines = viewportLines(pane.term);
  if (!lines || lines.length !== pane.term.rows) return null;
  for (let r = g.firstRow + 1; r <= g.lastRow; r += 1) {
    if (!lines[r].wrapped) return null;
  }
  const first = lines[g.firstRow].text;
  const glyph = first.search(/\S/);
  if (glyph < 0) return null;
  const parts = [first.slice(glyph + 1)];
  for (let r = g.firstRow + 1; r <= g.lastRow; r += 1) parts.push(lines[r].text);
  return parts.join('').trim();
}

/**
 * IS THIS ⌘Z, the retract chord? Command and nothing else, the clear chord's
 * own modifier rule, and mid-composition it belongs to the input method.
 */
export function isRetractChord(e: KeyboardEvent): boolean {
  if (e.isComposing) return false;
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return e.key === 'z' || e.key === 'Z';
}



export function retractQueueEvent(pane: ReplacePane, e: KeyboardEvent): boolean {
  if (!isRetractChord(e)) return true;
  if (!pane.queueRetract) return true;
  const scan = pane.ptyId ? paneScan(pane.ptyId) : null;
  if (!scan || scan.reason !== null || scan.rows <= 0) return true;
  if (scan.composer !== 'empty' || !scan.queued) return true;
  if (e.type !== 'keydown') return false;
  e.preventDefault();
  pane.term.input(applicationCursor(pane) ? '\x1bOA' : '\x1b[A');
  return false;
}



export function modelCommandEvent(pane: ReplacePane, e: KeyboardEvent): boolean {
  if (e.isComposing) return true;
  if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return true;
  if (!pane.typedCommand) return true;
  if (e.type !== 'keydown') return true;
  const g = draftGeometry(pane);
  if (!g) return true;
  const line = draftCommandLine(pane, g);
  if (!line || !line.startsWith('/')) return true;
  

  /* The lane's host, so a model its own list names is not refused (lib/modelCatalog). */
  const here = useStore.getState();
  const hostOwner = here.projects.find((p) => p.agents.some((a) => a.id === here.agent));
  const read = parseModelCommand(line, 'lane', hostOwner ? canonicalHost(hostOwner.host) : '');
  if (!read) return true;
  /* Same rule one layer down, and BEFORE preventDefault: a parsed model command
   * is handed to the TUI rather than swallowed. The effort ladder below keeps
   * its own path, which is why this returns rather than falling through. */
  if (read.kind !== 'refused' && read.model !== null) return true;
  e.preventDefault();
  if (read.kind === 'refused') {
    reportFailure('The command was not sent.', read.sentence);
    return false;
  }
  if (!clearDraftNow(pane)) {
    reportFailure('The command was not run.',
      'The composer could not be cleared, so nothing was typed over your line. '
      + 'Clear the box and try again.');
    return false;
  }
  /* THE LANE THE RECORD IS KEYED ON, read from the store rather than carried on
   * the pane, because a pane does not know its lane's name and the record hangs
   * on that name. The record is then STAMPED with this pty and this launch, so
   * it dies with the session that made it: a session only level has no business
   * surviving a rotation or a relaunch (lib/laneEffort). The band's own press
   * records the same way, so one gesture reads the same whichever door made
   * it. */
  

  const state = useStore.getState();
  const owner = state.projects.find((p) => p.agents.some((a) => a.id === state.agent));
  runTypedCommand(
    pane.ptyId, read, { write: (data) => writePty(pane.ptyId, data) },
    state.agent,
    owner ? canonicalHost(owner.host) : '',
  );
  return false;
}

/** This terminal's whole key handler: the ⌘⌫ chord, then ⌃C, then the armed
 *  half, then the typed-command Enter, then the soft newline half. Exported
 *  and wired as one function because
 *  the ORDER is the claim - the two chords answer before the arm does, so an
 *  armed pane cannot fire a second clear behind either of them, and an armed
 *  pane decides a press before xterm's own encoding does - and a test that
 *  composed the four itself would prove nothing about the wire.
 *
 *  ESCAPE PASSES THROUGH ALL FOUR and reaches the lane, which is what makes ⌃C
 *  safe to spend here. None of them TAKES it: the two chords do not match it,
 *  the armed half reads it as an ordinary named key and drops a pending
 *  selection without preventing anything, and the soft newline half hands it
 *  on. So the interrupt is the runtime's own exactly as it was. (Since 12 Oct
 *  2026 the window takes Escape before this handler sees it while something
 *  stands over the lane's chat; see ESCAPE IS NOT THIS APP'S KEY above. Control
 *  and the left square bracket passes through all four the same way.) */
export function paneKeyHandler(pane: ReplacePane & KeyPane): (e: KeyboardEvent) => boolean {
  return (e) => {
    /* Decided ONCE, then observed: the capture reads the decision the six
     * gates made and never re-runs them (Astra A4, observe without running a
     * handler twice). */
    const forwarded = clearChordEvent(pane, e) && ctrlCEvent(pane, e)
      && replaceKeyEvent(pane, e) && retractQueueEvent(pane, e)
      && modelCommandEvent(pane, e) && paneKeyEvent(pane, e);
    observeCapture(pane.capture, 'key', (c) => c.noteKey(e, forwarded));
    return forwarded;
  };
}

/** Wire the disarming CLICK onto one pane, and return the teardown. A press
 *  inside the terminal is the operator putting the caret somewhere or starting
 *  a new selection, and either way the pending replace is over. The teardown
 *  disarms as well, so a terminal that is disposed while armed leaves no arm
 *  behind for a pane that reuses its PTY id. */
export function armReplaceRelease(pane: ReplacePane): () => void {
  const onDown = (): void => disarmReplace(pane);
  pane.host.addEventListener('mousedown', onDown);
  return () => {
    pane.host.removeEventListener('mousedown', onDown);
    disarmReplace(pane);
  };
}

/** Reissue a drag selection that crossed the veil's clip line so it ends at
 *  the last visible row. A no-op while nothing is hidden, and self-limiting
 *  when it does fire: the reissued selection is inside the clamp. */
function clampSelection(entry: PaneTerm): void {
  const hidden = entry.veilHiddenRows;
  if (hidden <= 0) return;
  const { term } = entry;
  try {
    if (!term.hasSelection()) return;
    const pos = term.getSelectionPosition();
    if (!pos) return;
    const buf = term.buffer.active;
    const lastVisible = buf.viewportY + (term.rows - hidden) - 1;
    if (pos.start.y > lastVisible) { term.clearSelection(); return; }
    if (pos.end.y <= lastVisible) return;
    const length = (lastVisible - pos.start.y) * term.cols
      + Math.max(0, term.cols - pos.start.x);
    if (length <= 0) { term.clearSelection(); return; }
    term.select(pos.start.x, pos.start.y, length);
  } catch {
    // A terminal disposed mid-drag has no selection worth clamping.
  }
}

/* ---------- the veil as a TRANSPORT boundary ----------
 *
 * `clampSelection` above is xterm's half, and xterm's half is only half. When
 * the program in the pane turns mouse tracking ON - `tmux` with `mouse on`,
 * which is how the lane R13 measured was configured - xterm stops selecting and
 * starts
 * REPORTING: each press, drag and release is encoded as an escape sequence and
 * written into the PTY, and the selection that results belongs to tmux, in
 * tmux's own buffer, where nothing in this app can reach it. R13 measured the
 * consequence: a drag that started on visible conversation and ended below the
 * card had tmux copy 1,539 bytes containing the `ultracode` rule, the `❯`
 * prompt, the seat name, the model, CTX, 5H, 7D and the reset receipt - every
 * row the veil had just hidden (baton/codex-round13-findings.md, R13-P1-2).
 *
 * So the boundary is enforced where the bytes leave: a pointer event that
 * names a row the eye cannot reach is not written to the PTY at all. The
 * program is never told about the hidden band, so it cannot select in it, so
 * no copy path of its own can return it.
 *
 * REFUSAL, NEVER A CORRECTION. Clamping the coordinate to the last visible row
 * would be DMUX inventing a pointer position the hand was never at, and this
 * file's first rule is that it does not fabricate. The cost is stated rather
 * than hidden: a drag RELEASED below the line has its release suppressed with
 * everything else, so tmux is left holding a drag it never sees end, and the
 * gesture copies nothing until the operator releases inside the pane. Nothing
 * leaks, and a copy that did not happen is visibly a copy that did not happen.
 */

/** What the mouse gate is about: the pane's grid, and how much of its bottom
 *  the veil has taken away. */
export interface MouseGate {
  /** `term.rows`. */
  rows: number;
  /** `veilHiddenRows` - rows at the foot of the grid with no visible pixel. */
  hiddenRows: number;
}

/**
 * Mouse reports, both encodings xterm can encode.
 *
 *   SGR (DECSET 1006, what tmux negotiates)  CSI < Pb ; Px ; Py M|m
 *   DEFAULT (X10/legacy)                     CSI M Pb Px Py, one byte each,
 *                                            every value offset by 32
 *
 * BOTH ARMS REACH THIS GATE. Xterm routes SGR through `onData` and X10 through
 * `onBinary`; the spawn wiring subscribes both channels with
 * `paneDataHandler`, then sends the binary channel as exact byte values. One
 * hidden-row rule therefore applies before either encoding reaches the PTY.
 *
 * WHAT THE LEGACY ARM COSTS WHEN IT MISFIRES, stated because "only mouse
 * reports are removed" is not true of it: its three coordinate bytes are taken
 * BY POSITION and can be any byte at all, so a chunk that carries the literal
 * text `ESC [ M` loses the three characters after it as well.
 * `veilMouseGuard('\x1b[Mabcdef', ...)` returns `'def'`. Reaching that needs a
 * paste of raw control bytes (xterm's `paste()` strips no ESC), and the loss is
 * over-suppression rather than a leak, which is the direction this file always
 * takes.
 *
 * SGR-pixels (1016) shares the SGR sequence exactly and differs only in what
 * the two numbers MEAN, so no reader of these bytes can tell them apart. It is
 * therefore read as SGR here, which fails CLOSED: a pixel Y is a much larger
 * number than a row index, so a pixel-encoded event compares as "below the
 * line" and is suppressed. Over-suppression is the safe direction; the reverse
 * would be a leak.
 */
const MOUSE_REPORT = /\x1b\[(?:<\d+;\d+;(\d+)[Mm]|M[\s\S]{3})/g;

/** The 1-based grid row a mouse report names, or 0 when its coordinate cannot
 *  be read - which is treated as unprovable, and unprovable is refused. */
function reportRow(match: RegExpExecArray): number {
  if (match[1] !== undefined) {
    const row = Number(match[1]);
    return Number.isFinite(row) ? row : 0;
  }
  // Legacy: ESC [ M Cb Cx Cy, so the row byte is the sixth, less its offset.
  return match[0].charCodeAt(5) - 32;
}

/**
 * Everything in `data` that may lawfully reach the PTY.
 *
 * A no-op while nothing is hidden - the string is returned by identity, so a
 * pane with no clip types exactly the bytes it always typed - and a pure
 * function of its arguments otherwise, so a test can drive it with synthetic
 * sequences and read the whole rule off one call.
 *
 * Only what `MOUSE_REPORT` matches is ever removed, and a report that names a
 * VISIBLE row is not: the wheel above the clip line still scrolls the lane.
 * Keystrokes and ordinary pastes travel untouched. The one shape that is not a
 * report and is removed anyway is the legacy arm's, documented at
 * `MOUSE_REPORT` with the measurement: `ESC [ M` in the data takes the three
 * bytes after it with it, whatever they are.
 */
export function veilMouseGuard(data: string, gate: MouseGate): string {
  const hidden = Math.max(0, Math.floor(gate.hiddenRows));
  if (hidden <= 0 || !data) return data;
  const visible = Math.max(0, Math.floor(gate.rows) - hidden);
  MOUSE_REPORT.lastIndex = 0;
  let out = '';
  let cut = 0;
  for (let m = MOUSE_REPORT.exec(data); m !== null; m = MOUSE_REPORT.exec(data)) {
    const row = reportRow(m);
    // Row 0 is a coordinate this reader could not prove; refuse it like any
    // other row it cannot place above the line.
    if (row >= 1 && row <= visible) continue;
    out += data.slice(cut, m.index);
    cut = m.index + m[0].length;
  }
  return cut === 0 ? data : out + data.slice(cut);
}

/** The least of a pane the gate reads, and it reads it on EVERY chunk rather
 *  than closing over a snapshot: the hidden band moves with the scan, the dock
 *  and the frame, and a gate holding last minute's numbers is not a gate. */
export interface GatedPane {
  term: { rows: number };
  veilHiddenRows: number;
  /** The capture instrument, when the pane has one. A stub pane has none. */
  capture?: PaneCapture;
  /** The echo guard (Wave 3c call 8): the motion reports sent lately, and whether one came back. */
  mouseEcho?: MouseEchoGuard;
}

interface TypeoverTerm extends WalkTerm {
  hasSelection(): boolean;
  getSelection(): string;
  getSelectionPosition(): {
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | undefined;
  clearSelection(): void;
  select?(column: number, row: number, length: number): void;
}

interface TypeoverPane extends WalkPane {
  nativeComposer: boolean;
  term: TypeoverTerm;
}

interface HeldTypeoverSelection {
  text: string;
  position: {
    start: { x: number; y: number };
    end: { x: number; y: number };
  };
}

/* Xterm clears a selection on user input before it fires onData. Hold the last
 * non-empty reading through that one call stack, then expire a manual clear on
 * the next microtask when no data consumed it. */
const TYPEOVER_SELECTIONS = new WeakMap<object, HeldTypeoverSelection>();

function rememberTypeoverSelection(entry: PaneInputSource): void {
  const term = entry.term as Partial<TypeoverTerm>;
  try {
    if (term.hasSelection?.()) {
      const position = term.getSelectionPosition?.();
      const text = term.getSelection?.() ?? '';
      if (position && text) {
        TYPEOVER_SELECTIONS.set(entry.term, {
          text,
          position: {
            start: { ...position.start },
            end: { ...position.end },
          },
        });
      } else TYPEOVER_SELECTIONS.delete(entry.term);
      return;
    }
    const held = TYPEOVER_SELECTIONS.get(entry.term);
    if (!held) return;
    queueMicrotask(() => {
      if (TYPEOVER_SELECTIONS.get(entry.term) !== held) return;
      try {
        if (!(entry.term as Partial<TypeoverTerm>).hasSelection?.()) {
          TYPEOVER_SELECTIONS.delete(entry.term);
        }
      } catch {
        TYPEOVER_SELECTIONS.delete(entry.term);
      }
    });
  } catch {
    TYPEOVER_SELECTIONS.delete(entry.term);
  }
}

/** Put back a copy-only selection that xterm cleared just before onData. */
function restoreTypeoverSelection(entry: PaneInputSource): void {
  const held = TYPEOVER_SELECTIONS.get(entry.term);
  const term = entry.term as Partial<TypeoverTerm>;
  if (!held || typeof term.select !== 'function') return;
  try {
    if (term.hasSelection?.()) return;
    const { start, end } = held.position;
    const rawCols = term.cols;
    const cols = typeof rawCols === 'number' && Number.isFinite(rawCols)
      ? Math.floor(rawCols) : 0;
    const length = (end.y - start.y) * cols + end.x - start.x;
    if (cols > 0 && length > 0) term.select(start.x, start.y, length);
  } catch {
    TYPEOVER_SELECTIONS.delete(entry.term);
  }
}

/** Exact draft offset for a selection boundary, with no click-style clamp. */
function selectionOffset(g: DraftGeometry, cell: DraftCell): number | null {
  if (!Number.isInteger(cell.row) || !Number.isInteger(cell.col)) return null;
  const own = draftSpan(g, cell.row);
  if (!own || cell.col < own.left || cell.col > own.right) return null;
  let offset = 0;
  for (let row = g.firstRow; row < cell.row; row += 1) {
    const span = draftSpan(g, row);
    if (!span) return null;
    offset += span.right - span.left;
  }
  return offset + cell.col - own.left;
}

/** Text the editor traverses between two ordered draft cells, line breaks included. */
function selectionTextBetween(
  term: TypeoverTerm,
  g: DraftGeometry,
  a: DraftCell,
  b: DraftCell,
): string | null {
  try {
    const buf = term.buffer?.active as {
      getLine?: (y: number) => {
        translateToString(trim: boolean, start?: number, end?: number): string;
      } | undefined;
    } | undefined;
    if (!buf?.getLine) return null;
    const base = viewportBase(term);
    let text = '';
    for (let row = a.row; row <= b.row; row += 1) {
      const span = draftSpan(g, row);
      const line = buf.getLine(base + row);
      if (!span || !line) return null;
      const start = row === a.row ? a.col : span.left;
      const end = row === b.row ? b.col : span.right;
      const nextWrapped = row < b.row && g.wrapped[row + 1 - g.firstRow] === true;
      const segment = end > start
        ? line.translateToString(row < b.row && !nextWrapped, start, end) : '';
      if (row === b.row) {
        const tail = b.col < span.right
          ? line.translateToString(false, b.col, span.right) : '';
        text += tail.trim() === '' ? segment.trimEnd() : segment;
      } else {
        text += segment;
        if (!nextWrapped) text += '\n';
      }
    }
    return text;
  } catch {
    return null;
  }
}

/** Grapheme arrow count from the live caret to one selected span edge. */
function selectionEdgeMove(
  pane: TypeoverPane,
  g: DraftGeometry,
  caretRaw: DraftCell,
  edgeRaw: DraftCell,
): number | null {
  const from = selectionOffset(g, caretRaw);
  const to = selectionOffset(g, edgeRaw);
  if (from === null || to === null) return null;
  const delta = to - from;
  if (delta === 0) return 0;
  const caret = snapToGlyphStart(pane.term, g, draftClamp(g, caretRaw) ?? caretRaw);
  const edgeSpan = draftSpan(g, edgeRaw.row);
  const edge = edgeSpan && edgeRaw.col < edgeSpan.right
    ? snapToGlyphStart(pane.term, g, draftClamp(g, edgeRaw) ?? edgeRaw)
    : edgeRaw;
  const [a, b] = delta > 0 ? [caret, edge] : [edge, caret];
  const between = sameLogicalLine(g, a.row, b.row)
    ? draftTextBetween(pane.term, g, a, b)
    : selectionTextBetween(pane.term, g, a, b);
  if (between === null) return null;
  const moves = caretWalkMoves(between);
  return delta > 0 ? moves : -moves;
}

/** Read one xterm selection as a bounded composer editor span. */
function selectedTypeoverSpan(pane: TypeoverPane): TypeoverSpan | null {
  try {
    const selected = TYPEOVER_SELECTIONS.get(pane.term);
    if (!selected) return null;
    const { position } = selected;
    const geometry = draftGeometry(pane);
    const caret = caretCell(pane.term);
    if (!position || !geometry || !caret) return null;
    const base = viewportBase(pane.term);
    const start = { row: position.start.y - base, col: position.start.x };
    const end = { row: position.end.y - base, col: position.end.x };
    const startOffset = selectionOffset(geometry, start);
    const endOffset = selectionOffset(geometry, end);
    if (startOffset === null || endOffset === null || endOffset <= startOffset) return null;
    const deleteCount = caretWalkMoves(selected.text);
    if (deleteCount <= 0) return null;
    const toEnd = selectionEdgeMove(pane, geometry, caret, end);
    if (toEnd !== null) return { caretToEdge: toEnd, deleteCount, edge: 'end' };
    const toStart = selectionEdgeMove(pane, geometry, caret, start);
    return toStart === null
      ? null
      : { caretToEdge: toStart, deleteCount, edge: 'start' };
  } catch {
    return null;
  }
}

/**
 * Plan selected composer replacement from the optional xterm APIs a real pane
 * provides. Narrow test terminals keep the pass-through path they had before.
 */
export function selectedTypeoverWrites(
  entry: PaneInputSource,
  data: string,
): readonly string[] | null {
  const pane = entry as unknown as Partial<TypeoverPane>;
  const term = pane.term as Partial<TypeoverTerm> | undefined;
  if (
    typeof pane.nativeComposer !== 'boolean'
    || typeof pane.caretWalk !== 'boolean'
    || typeof pane.veilLag !== 'number'
    || typeof pane.ptyId !== 'string'
    || !pane.host
    || !term
    || typeof term.hasSelection !== 'function'
    || typeof term.getSelection !== 'function'
    || typeof term.getSelectionPosition !== 'function'
    || typeof term.clearSelection !== 'function'
  ) return null;
  const ready = pane as TypeoverPane;
  const span = selectedTypeoverSpan(ready);
  if (!span) return null;
  return typeoverPtyWrites(span, data, {
    nativeComposer: ready.nativeComposer,
    applicationCursor: ready.term.modes?.applicationCursorKeysMode === true,
  });
}

/** The one gate every byte this pane types into its lane passes through.
 *
 *  Exported and taken as a factory so the PRODUCTION handler is the thing a
 *  test drives: the wiring is the claim being made ("no event below the
 *  boundary is ever written to the PTY"), and a test that re-implemented the
 *  handler would prove nothing about the wire. */
export function paneDataHandler(
  entry: GatedPane,
  send: (data: string) => void,
): (data: string) => void {
  return (data) => {
    const gated = veilMouseGuard(data, {
      rows: entry.term.rows,
      hiddenRows: entry.veilHiddenRows,
    });
    const out = entry.mouseEcho === undefined ? gated : guardOutgoing(entry.mouseEcho, gated, Date.now());
    /* What xterm emitted and what the gate let through, before the send, and
     * behind the boundary: a throwing observer costs the send nothing. */
    observeCapture(entry.capture, 'data', (c) => c.noteData(data, out));
    // A chunk that was nothing but suppressed reports is not written at all -
    // an empty write is still a write, and the transport has nothing to say.
    if (out) send(out);
  };
}

/** The headline for a keystroke or paste that did not reach the lane; the
 *  words and their history live in lib/paneWriteWords. */
export const PANE_WRITE_FAILED = PANE_WRITE_FAILED_WORDS;

/** Send one gated xterm chunk and name any failed or timed out write on screen. */
export function writePaneInput(
  ptyId: string,
  data: string,
  write: (id: string, chunk: string) => Promise<void> = writePtyInput,
): void {
  void write(ptyId, data).catch((err) => reportFailure(
    PANE_WRITE_FAILED,
    err instanceof Error ? err.message : String(err),
  ));
}

/** Send one gated xterm binary chunk through the same visible failure surface. */
export function writePaneBinaryInput(
  ptyId: string,
  data: string,
  write: (id: string, chunk: string) => Promise<void> = writePtyBinaryInput,
): void {
  void write(ptyId, data).catch((err) => reportFailure(
    PANE_WRITE_FAILED,
    err instanceof Error ? err.message : String(err),
  ));
}

export interface PaneInputSource extends GatedPane {
  /** The typed seam's stamp, written here and read by the veil. See
   *  {@link VeilTarget.typedAt}. */
  typedAt?: number;
  term: GatedPane['term'] & {
    onData(cb: (data: string) => void): { dispose(): void };
    /* OPTIONAL ON PURPOSE, and it is the type that has to say so. Real xterm
     * always has it; the terminal a TEST builds usually does not, because a
     * stub carries the fields its own assertions need and nothing else. */
    onBinary?(cb: (data: string) => void): { dispose(): void };
  };
}

/** Stamp one incoming PTY chunk before xterm paints it. Exported so the
 * rendered output replay drives the production evidence seam. */
export function notePaneOutput(
  entry: { outputAt?: number },
  now = Date.now(),
): void {
  entry.outputAt = now;
}

export interface OutputPane {
  outputAt?: number;
  mouseEcho?: MouseEchoGuard;
  capture?: PaneCapture;
  scanAfterWrite?: () => void;
  term: { write(chunk: string, done?: () => void): void };
}

/** THE OUTPUT SEAM: one incoming PTY chunk into xterm, observed on the way in
 *  and on completion. Exported and taken as a factory so the production
 *  handler is what a test drives with a throwing observer: the chunk reaches
 *  xterm exactly once with unchanged bytes, and the scan after it still runs,
 *  whatever the instrument does (Astra review item 3). */
export function paneOutputHandler(
  entry: OutputPane, ptyId: string, completed?: () => void,
): (chunk: string) => void {
  return (chunk) => {
    noteBytes(ptyId);
    /* The link answers (lib/linkHealth): a rebuilt link's first byte clears its pane's reconnecting line. */
    noteLinkBytes(ptyId);
    /* THE ECHO GUARD: one of our own motion reports coming back as caret text is proof the lane's
     * terminal is echoing instead of reading. Say so once; the outgoing gate stops the flood. The
     * program switching any motion mode on again (a relaunched agent does) re-arms it, so a fault
     * that comes back in the same pane is said again (lib/mouseEchoGuard). */
    if (entry.mouseEcho !== undefined && noteOutput(entry.mouseEcho, chunk, Date.now())) {
      reportFailure(ECHO_SENTENCE);
    }
    /* OUTPUT EVIDENCE PRECEDES ITS PAINT. The render callback can then read
     * this exact chunk as the reason to scan now, without borrowing the
     * operator's typing stamp or guessing from a changed screen. */
    notePaneOutput(entry);
    let write = 0;
    observeCapture(entry.capture, 'write.submitted', (c) => { write = c.noteWriteSubmitted(chunk); });
    entry.term.write(chunk, () => {
      observeCapture(entry.capture, 'write.completed', (c) => c.noteWriteCompleted(write));
      try { entry.scanAfterWrite?.(); } finally { completed?.(); }
    });
  };
}

/** Subscribe both xterm input encodings through one hidden-row gate. */
export function armPaneInput(
  entry: PaneInputSource,
  ptyId: string,
  textWrite: (id: string, data: string) => void = writePaneInput,
  binaryWrite: (id: string, data: string) => void = writePaneBinaryInput,
): () => void {
  /* THE TYPED SEAM (TYPEFLASH): every byte this pane writes to its lane is
   * stamped as it is SENT, after the gate - a chunk the gate suppressed
   * whole was never written and provokes no echo, so it stamps nothing.
   * Both encodings stamp, because a wheel report the gate let through
   * provokes a repaint exactly as a keystroke does and the watch's question
   * is "did this pane's own hand provoke the repaint", not which encoding
   * the hand used. */
  const stamped = <F extends (id: string, data: string) => void>(write: F, synthetic = false) => (
    (id: string, data: string): void => {
      const now = Date.now();
      entry.typedAt = now;
      // The bytes as they leave for the transport, and whether DMUX made them.
      observeCapture(entry.capture, 'pty.write', (c) => c.notePtyWrite(data, synthetic, write === binaryWrite));
      /* The band's own typing transition rides the same seam (ENTRYBARS):
       * the statusline hold may not land a changed reading while this
       * pane's last typed byte is younger than the transition window, so
       * the relayed bar survives the burst that starves its subprocess.
       * See noteStatuslineTyping in lib/veil for the measurement. */
      noteStatuslineTyping(id, now, data !== '\r' && data !== '\x03');
      write(id, data);
    }
  );
  rememberTypeoverSelection(entry);
  const onSelectionChange = (entry.term as PaneInputSource['term'] & {
    onSelectionChange?: (cb: () => void) => { dispose(): void };
  }).onSelectionChange;
  const selected = typeof onSelectionChange === 'function'
    ? onSelectionChange.call(entry.term, () => rememberTypeoverSelection(entry))
    : null;
  const typed = entry.term.onData(paneDataHandler(entry, (data) => {
    const replacement = selectedTypeoverWrites(entry, data);
    if (!replacement) {
      stamped(textWrite)(ptyId, data);
      restoreTypeoverSelection(entry);
      return;
    }
    for (const write of replacement) stamped(textWrite, true)(ptyId, write);
    TYPEOVER_SELECTIONS.delete(entry.term);
    const term = entry.term as Partial<TypeoverTerm>;
    if (term.hasSelection?.()) term.clearSelection?.();
  }));
  

  const onBinary = entry.term.onBinary;
  const binary = typeof onBinary === 'function'
    ? onBinary.call(entry.term, paneDataHandler(entry, (data) => stamped(binaryWrite)(ptyId, data)))
    : null;
  return () => {
    selected?.dispose();
    typed.dispose();
    binary?.dispose();
    TYPEOVER_SELECTIONS.delete(entry.term);
  };
}

/** The least of a pane a key press needs to know about. Narrowed like
 *  `GatedPane` and for the same reason: the handler production runs is the one
 *  a test drives, and `term.input` is xterm's own entry point for synthesised
 *  input - it raises `onData`, so what this writes goes through
 *  `paneDataHandler`'s gate exactly like a keystroke, because it IS one. */
export interface KeyPane {
  softNewline: string;
  term: { input(data: string, wasUserInput?: boolean): void };
  /** The capture instrument, when the pane has one. A stub pane has none. */
  capture?: PaneCapture;
}



export function paneKeyEvent(pane: KeyPane, e: KeyboardEvent): boolean {
  if (e.metaKey && !e.ctrlKey) return false;
  const softNewline = e.key === 'Enter'
    && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
    && pane.softNewline !== '';
  if (!softNewline) return true;
  e.preventDefault();
  if (e.type === 'keydown') pane.term.input(pane.softNewline);
  return false;
}




/** How often the grid is re-read under a render flood. Four reads a second
 *  tracks the statusline without costing a frame. */
/** Exported for tests/chromeArm.test.ts, which proves the debounce and the
 *  hold's bounded confirming scan against this very number. */
export const SCAN_INTERVAL_MS = 250;

/** A quiet pane is still an attached instrument, including while parked. */
export const BACKGROUND_SCAN_MS = 2_000;



export const HIDDEN_SCAN_MS = SCAN_INTERVAL_MS;



export const TYPE_WATCH_MAX_MS = 8 * REFUSAL_HOLD_MS;
/** Output redraws get the same hard ceiling as typed redraws, on their own
 * evidence and state. A persistent footerless screen reaches the ordinary
 * two-read shrink after this ceiling instead of retaining a grid forever. */
export const OUTPUT_WATCH_MAX_MS = 8 * REFUSAL_HOLD_MS;



export function refusalHoldMs(typedAt: number, now: number): number {
  return typedAt !== 0 && now - typedAt < REFUSAL_HOLD_MS
    ? TYPE_WATCH_MAX_MS
    : REFUSAL_HOLD_MS;
}

function outputWatchLive(entry: VeilTarget, now: number): boolean {
  return (entry.outputSettleAt ?? 0) !== 0
    && now - (entry.outputSettleAt ?? 0) < REFUSAL_HOLD_MS
    && now - (entry.outputSettleSince ?? now) < OUTPUT_WATCH_MAX_MS;
}

function paneRefusalHoldMs(entry: VeilTarget, now: number): number {
  return outputWatchLive(entry, now)
    ? OUTPUT_WATCH_MAX_MS
    : refusalHoldMs(entry.typedAt ?? 0, now);
}

/** What the scan needs of a terminal, and no more - the same narrowing
 *  `VeilTarget` does to `applyVeil`'s argument, for the same reason: the arm
 *  path is production behaviour and a seam only a real xterm can reach is a
 *  seam nothing pins. A real `Terminal` satisfies this. */
export interface GridSource {
  rows: number;
  /** The pane width in cells, handed to the scan as geometry: the wrap
   *  join's position fallback needs it to prove a row FULL. Optional because
   *  a test's scripted grid may not state one; the join then has only the
   *  wrap flags. */
  cols?: number;
  buffer?: { active?: unknown };
}

/** The viewport rows, top to bottom, each with the buffer line's own
 *  `isWrapped` flag - the terminal's word for "this row continues the row
 *  above", which is what lets `scanChrome` rejoin a hard-wrapped statusline
 *  exactly. Read from the buffer the renderer paints from, so the scan and
 *  the pixels cannot disagree. A row the NEXT row continues is read with its
 *  trailing cells kept (`translateToString(false)`): a hard wrap breaks the
 *  row anywhere, spaces included, and the rejoin has to give those bytes
 *  back. Every other row is read trimmed, as before.
 *
 *  Null when the buffer cannot be read, and that answer is load-bearing: an
 *  unreadable grid publishes NO scan (the dock keeps saying "no read yet")
 *  rather than a `rows: 0` verdict nobody reached. More importantly the read
 *  is guarded at all because the scanner runs INSIDE the attach path, and a
 *  throw here once turned a healthy spawn into "the attach failed to start".
 *
 *  EXPORTED FOR tests/tmuxStreamReplay.test.ts, which replays a RECORDED tmux
 *  client byte stream into a real xterm buffer and reads it through this
 *  exact function - the production read path is the thing under test, so a
 *  reimplementation in the test would prove nothing. */
export function viewportLines(term: GridSource): ChromeRow[] | null {
  type BufCell = { getChars?: () => string; isDim?: () => number; isInverse?: () => number };
  type BufLine = {
    translateToString(trim: boolean): string;
    isWrapped?: boolean;
    getCell?: (x: number) => BufCell | undefined;
  };
  const buf = term.buffer?.active as
    | { viewportY: number; getLine?: (y: number) => BufLine | undefined }
    | undefined;
  if (!buf || typeof buf.getLine !== 'function') return null;
  const rows: ChromeRow[] = [];
  for (let r = 0; r < term.rows; r += 1) {
    const line = buf.getLine(buf.viewportY + r);
    const next = r + 1 < term.rows ? buf.getLine(buf.viewportY + r + 1) : undefined;
    const continuedInto = next?.isWrapped === true;
    let sawAfterPrompt = false;
    let afterPromptDim: boolean | undefined;
    /* THE GHOST: Claude Code's prompt suggestion, drawn by its own
     * placeholder painter as `invert(t[0]) + dim(t.slice(1))`, the first cell
     * standing in for the caret, or all dim when the pane has no focus
     * (measured in the 2.1.280 binary, 2026-09-23). So every inked cell after
     * the lead is dim, except that the FIRST cell, at the lead itself, may be
     * the inverse caret instead. Undefined when the cells expose no inverse
     * attribute, which proves nothing either way. At least one cell must be
     * dim: a lone inverse cell is his own one character draft with the caret
     * walked onto it, and that is his. */
    let afterPromptGhost: boolean | undefined;
    let sawDim = false;
    if (line?.getCell && typeof term.cols === 'number' && term.cols > 2) {
      afterPromptDim = true;
      afterPromptGhost = true;
      for (let x = 2; x < term.cols; x += 1) {
        const cell = line.getCell(x);
        if (!cell) continue;
        const { getChars, isDim, isInverse } = cell;
        if (typeof getChars !== 'function' || typeof isDim !== 'function') {
          afterPromptDim = undefined;
          afterPromptGhost = undefined;
          sawAfterPrompt = false;
          break;
        }
        if (getChars.call(cell).trim() === '') continue;
        sawAfterPrompt = true;
        const dim = Boolean(isDim.call(cell));
        if (dim) sawDim = true;
        if (!dim) afterPromptDim = false;
        if (!dim && afterPromptGhost !== undefined) {
          const caret = x === 2 && typeof isInverse === 'function' && Boolean(isInverse.call(cell));
          if (!caret) afterPromptGhost = false;
        }
      }
      if (!sawAfterPrompt) {
        afterPromptDim = undefined;
        afterPromptGhost = undefined;
      } else if (!sawDim && afterPromptGhost === true) {
        afterPromptGhost = false;
      }
    }
    rows.push({
      text: line ? line.translateToString(!continuedInto) : '',
      wrapped: line?.isWrapped === true,
      ...(afterPromptDim === undefined ? {} : { afterPromptDim }),
      ...(afterPromptGhost === undefined ? {} : { afterPromptGhost }),
    });
  }
  return rows;
}

/**
 * HOW MANY ROWS AT THE BOTTOM OF THE GRID ARE EMPTY, read off the same buffer
 * the renderer paints from and the scanner reads.
 *
 * The bottom anchor's one input. A row is empty when it holds no ink at all;
 * the trailing run of such rows is the distance between the last thing the
 * remote drew and the bottom of the grid, which is exactly the ground a crop
 * measured as a distance leaves standing when the furniture moves up under a
 * rewrap. 0 when the buffer cannot be read, which is the fail-open answer: no
 * anchor, and the held distance stands as it did before this rule existed.
 */
export function blankTailRows(term: GridSource): number {
  const rows = viewportLines(term);
  if (rows === null) return 0;
  let n = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].text.trim() !== '') break;
    n += 1;
  }
  return n;
}



export function ruleTailRows(term: GridSource): number | null {
  const rows = viewportLines(term);
  if (rows === null) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (isRule(rows[i].text.trim())) return rows.length - 1 - i;
  }
  return null;
}



export function composerTailRows(term: GridSource): number | null {
  const rows = viewportLines(term);
  if (rows === null) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!isRule(rows[i].text.trim())) continue;
    /* THE LOWEST RULE ON THE FRAME. A prompt row directly under it is the
     * composer's box opening with no closing rule on this grid, so the rows
     * from here down are the draft and the crop is refused. A rule standing on
     * the grid's own last row is the same fact one row earlier and answers 0
     * through the arithmetic below without a branch of its own. */
    if (i + 1 < rows.length && isPrompt(rows[i + 1].text.trim())) return 0;
    return rows.length - 1 - i;
  }
  return null;
}

/** What `fitPane` needs of a pane, and no more - the same narrowing
 *  `VeilTarget` does for `applyVeil`, exported for the same stated reason:
 *  the lock's rate proof needs its POSITIVE control (a frame change that MUST
 *  reach `resizePty`), and a one-sided assertion passes on a pane that has
 *  stopped resizing at all. A real PaneTerm satisfies this. */
export interface FitTarget extends VeilTarget {
  /** Null means owning, unknown, or a bare terminal. */
  viewerWidth?: () => number | null;
  opened: boolean;
  scanAfterWrite?: () => void;
  /** `proposeDimensions`, NOT `fit`. `fit()` resizes the terminal to its own
   *  proposal, which is precisely the row count the lock overrides: the box's
   *  rows are the base, and the grid is that plus the overgrow. Public on
   *  `@xterm/addon-fit` 0.10.0. `undefined` is its answer for a terminal with
   *  nothing to measure - parked, or zero-sized. */
  fit: { proposeDimensions(): { cols: number; rows: number } | undefined };
}

/** Keep ordinary viewers at 75%; the agent screenshot surface permits 50%. */
export const VIEWER_SCALE_FLOOR = 0.75;


export const AGENT_VIEWER_SCALE_FLOOR = 0.4;
const viewerMouseReady = new WeakMap<HTMLElement, () => boolean>();

function viewerScaleFloor(): number {
  return laneSizeClaimRefused() ? AGENT_VIEWER_SCALE_FLOOR : VIEWER_SCALE_FLOOR;
}
const scaledViewers = new WeakSet<FitTarget>();

/** A viewer grid cannot become a size claim, including during restoration. */
export function viewerCanClaim(entry: FitTarget): boolean {
  if (!scaledViewers.has(entry)) return true;
  if (viewerScale(entry.host) !== 1
    || entry.cols !== entry.desiredCols || entry.rows !== entry.desiredRows) return false;
  scaledViewers.delete(entry);
  return true;
}

function viewerScale(host: HTMLElement): number {
  return Number(host.style.getPropertyValue('--viewer-scale')) || 1;
}

/** Measure the card, never the expanded child. Restore before yielding to paint. */
function proposeCard(entry: FitTarget): { cols: number; rows: number } | undefined {
  const { style } = entry.host;
  const width = style.width;
  const height = style.height;
  try {
    if (viewerScale(entry.host) !== 1) {
      style.width = '100%';
      style.height = '100%';
    }
    return entry.fit.proposeDimensions();
  } finally {
    style.width = width;
    style.height = height;
  }
}

function viewerBox(entry: FitTarget, box: { cols: number; rows: number }) {
  const width = entry.viewerWidth?.();
  const ratio = width && Number.isInteger(width) && width > box.cols ? box.cols / width : 1;
  const scale = ratio >= viewerScaleFloor() && viewerMouseReady.get(entry.host)?.()
    ? ratio : 1;
  if (scale < 1) scaledViewers.add(entry);
  const { style } = entry.host;
  if (scale !== viewerScale(entry.host)) {
    if (scale === 1) {
      style.removeProperty('--viewer-scale');
      style.removeProperty('width');
      style.removeProperty('height');
    } else {
      style.setProperty('--viewer-scale', String(scale));
      style.width = `${100 / scale}%`;
      style.height = `${100 / scale}%`;
    }
    /* THE REPAINT PARTNER, and it is this file's own contract rather than a new
     * one: `repaintCaret` exists because production calls it IN THE SAME TASK as
     * a veil change, and a scale change has exactly the same shape. Until now it
     * had no partner at all, so xterm kept a canvas painted for the old scale
     * until something unrelated happened to ask it to paint again.
     *
     * IT ONLY BECAME VISIBLE WHEN THE FLOOR MOVED. At 0.815 the wide pane's
     * stale frame was imperceptible and the f42ca1f4 press recorded no flicker;
     * at 0.49 the grid is expanded past 200 percent and the same stale frame is
     * legible ink over new ink. Step 10 of press t21c779c4 caught it: a
     * defective first frame on a lane switch, an orange rule through the task
     * row, and a clean frame straight after. Steward's ruling, 2026-09-15 23:58Z. */
    entry.repaintCaret?.();
  }
  return scale === 1 ? box : { cols: width!, rows: Math.floor(box.rows / scale) };
}

/** xterm 5.5 subtracts viewport origins but uses unscaled cell metrics. */
export function unscaleViewerPoint(
  host: HTMLElement, event: { clientX: number; clientY: number }, element: HTMLElement,
): { clientX: number; clientY: number } {
  const scale = viewerScale(host);
  if (scale === 1) return event;
  const rect = element.getBoundingClientRect();
  return {
    clientX: rect.left + (event.clientX - rect.left) / scale,
    clientY: rect.top + (event.clientY - rect.top) / scale,
  };
}

/** Selection, link hover and terminal mouse reports share this xterm service. */
export function mapViewerMouse(term: Terminal, host: HTMLElement): void {
  // Install once. Missing or changed internals keep the ordinary clipped view.
  if (viewerMouseReady.has(host)) return;
  viewerMouseReady.set(host, () => false);
  type Point = { clientX: number; clientY: number };
  type MouseMethod = (event: Point, element: HTMLElement, ...args: unknown[]) => unknown;
  const internal = term as unknown as {
    _core?: {
      _mouseService?: Record<'getCoords' | 'getMouseReportCoords', MouseMethod>;
      _selectionService?: { _getMouseEventScrollAmount: (event: Point) => number };
    };
  };
  try {
    const core = internal._core;
    const service = core?._mouseService;
    const selection = core?._selectionService;
    if (!core || typeof service?.getCoords !== 'function'
      || typeof service.getMouseReportCoords !== 'function'
      || typeof selection?._getMouseEventScrollAmount !== 'function') return;
    for (const key of ['getCoords', 'getMouseReportCoords'] as const) {
      const original = service[key];
      const mapped: MouseMethod = function (this: typeof service, event, element, ...args) {
        return original.call(this, unscaleViewerPoint(host, event, element), element, ...args);
      };
      service[key] = mapped;
      if (service[key] !== mapped) return;
    }
    const original = selection._getMouseEventScrollAmount;
    const scroll = function (this: typeof selection, event: Point) {
      const screen = host.querySelector<HTMLElement>('.xterm-screen');
      return original.call(this, screen ? unscaleViewerPoint(host, event, screen) : event);
    };
    selection._getMouseEventScrollAmount = scroll;
    if (selection._getMouseEventScrollAmount !== scroll) return;
    const { getCoords, getMouseReportCoords } = service;
    // Recheck on each fit, including replacements after a renderer change.
    viewerMouseReady.set(host, () => {
      try {
        return internal._core === core && core?._mouseService === service
          && core._selectionService === selection && service.getCoords === getCoords
          && service.getMouseReportCoords === getMouseReportCoords
          && selection._getMouseEventScrollAmount === scroll;
      } catch { return false; }
    });
  } catch {
    // Non-writable or incompatible service objects cannot enable scaling.
  }
}

/** Restore a remounted PTY crop only when its current frame still matches. */
export function restoreProvenCrop(entry: FitTarget, now = Date.now()): boolean {
  if (!entry.opened || !entry.claim || !entry.ptyId) return false;
  const revokeCrop = () => {
    clearVeilPaint(entry);
    entry.veilRows = 0;
    entry.veilLag = 0;
    entry.veilSeq = paneScanSeq(entry.ptyId);
    entry.veilTail = 0;
    entry.provenTail = 0;
    entry.provenChrome = 0;
    entry.veilBlankTail = 0;
    entry.veilRefusedSince = 0;
    entry.veilHeld = false;
    entry.retainedTailCap = undefined;
    entry.settleEbb = 0;
    if (hiddenClaudeInput(entry) && !scanActionable(paneScan(entry.ptyId))) {
      unprovenInputFrame(entry);
    }
  };
  const proof = paneProvenCrop(entry.ptyId);
  if (!proof) {
    revokeCrop();
    // A cold bind still has a buffer. Crop that frame before yielding to paint.
    try {
      const cold = proposeCard(entry);
      /* AND PUT THE SCALE WHERE THIS GRID IS BEFORE THE FRAME IS SEEN. The three
       * other exits below run `viewerBox` on their way out; this one never did,
       * so a pane restored through it was presented still wearing the scale its
       * PREVIOUS life left on the host while its grid had moved underneath. That
       * is the same interleaved first frame as the repaint partner above, from
       * the other side: there the ink was stale, here the scale is. Pinned in
       * tests/rowVeil.pane.test.tsx, which fails on '0.9' without this line. */
      if (cold && cold.cols > 0 && cold.rows > 0) viewerBox(entry, cold);
      if (entry.ruleAnchored && cold) entry.scanAfterWrite?.();
    } catch {
      // An unmeasurable host still waits for the bound fit.
    }
    return false;
  }
  let box: { cols: number; rows: number } | undefined;
  try {
    box = proposeCard(entry);
    if (box && box.cols > 0 && box.rows > 0) box = viewerBox(entry, box);
  } catch {
    revokeCrop();
    return false;
  }
  /* A parked write can change the frame before its next scan. A Claude frame
   * without its closing rule cannot safely inherit the earlier crop. */
  if (entry.ruleAnchored === true
    && frameBottomRows(entry, paneScan(entry.ptyId), now) === null) {
    /* The rebind fit runs next. Revoke its stale crop while retaining this
     * living PTY's mode, statusline hold and input preference. */
    invalidateScanCrop(entry.ptyId);
    revokeCrop();
    applyVeil(entry, now, RESIZE_CAUSE.rebind);
    return false;
  }
  if (!box
    || Math.floor(box.cols) !== proof.cols
    || Math.floor(box.rows) !== proof.boxRows
    || entry.term.cols !== proof.cols
    || entry.term.rows !== proof.gridRows) {
    revokeCrop();
    return false;
  }

  entry.boxRows = proof.boxRows;
  entry.veilLag = 0;
  entry.veilSeq = paneScanSeq(entry.ptyId);
  entry.veilTail = proof.tailRows;
  entry.provenTail = proof.tailBandRows;
  entry.provenChrome = proof.chromeRows;
  entry.veilBlankTail = proof.blankTailRows;
  entry.veilRefusedSince = 0;
  entry.veilHeld = false;
  entry.retainedTailCap = undefined;
  entry.settleEbb = 0;
  applyVeil(entry, now, RESIZE_CAUSE.rebind);
  return true;
}



export function fitPane(
  entry: FitTarget,
  now = Date.now(),
  veil = true,
  cause: ResizeCause = RESIZE_CAUSE.unattributed,
): void {
  // `opened` is the font gate: measuring a terminal that has not opened would
  // read a cell size nothing has drawn yet. The font-settle effect refits.
  if (!entry.opened) return;
  

  if (!frameCanBeFitted(entry.host)) return;
  

  if (hostIsParked(entry.host)) return;
  let box: { cols: number; rows: number } | undefined;
  try {
    box = proposeCard(entry);
    if (box && box.cols > 0 && box.rows > 0) box = viewerBox(entry, box);
  } catch {
    return;
  }
  const measured = !!box && box.cols > 0 && box.rows > 0;
  if (measured) entry.boxRows = box!.rows;
  /* NO PROPOSAL IS NOT NO PANE, and the difference matters twice over. A parked
   * or zero-sized terminal answers `undefined`, and so does a host with no
   * layout engine at all - which is the browser harness and the jsdom gates. In
   * both cases the honest move is to leave the BOX where it was, grow NOTHING
   * off a measurement nobody made, and still keep the PTY in step with the grid
   * the renderer actually has, which is exactly what the old `fit()` path did by
   * reading `term.cols` and `term.rows` back after it. */
  const cols = measured ? box!.cols : (entry.term.cols ?? 0);
  /* THE BOX PLUS THE OVERGROW, AND THE FLOOR IS NOT WRITTEN HERE. `resizeGrid`
   * raises whatever it is handed to `VeilTarget.gridFloor`, because the damper
   * sends row counts too and a floor stated only on this line is undone by the
   * first refusal decay. The BOX is untouched by any of it: `entry.boxRows` is
   * the proposal above, the clip's first term is that same number, and the card
   * ends where it always did. The floor lives entirely in the hidden band. */
  const rows = measured ? box!.rows + entry.lock.overgrow : entry.term.rows;
  resizeGrid(entry, cols, rows, now, cause);
  /* The grid was just put where the lock says, so a lane veil's measured
   * inputs have moved and the clip boundary moves with them in the same pass.
   * Bare terminals pass false. They resize through this same fit path but do
   * not publish, dress or otherwise enter the lane veil system. */
  if (veil) applyVeil(entry, now, cause);
}



/** Does tmux say this client has been told to stop voting on the window size?
 *  `client_flags` is a comma-joined list and `ignore-size` is one token in it,
 *  matched whole so a future `ignore-size-something` cannot answer for it. */
function ignoresSize(flags: string): boolean {
  return flags.split(',').some((f) => f.trim() === 'ignore-size');
}



export function remoteGridFloor(read: PaneGeometry, boxRows: number, held: number): number {
  if (!(boxRows > 0)) return held;
  if (read.kind !== 'mismatch') return held;
  if (read.clients.length === 0) return held;
  if (read.clients.some((c) => !ignoresSize(c.flags))) return 0;
  if (read.remote.cols !== read.grid.cols) return 0;
  return Math.min(read.remote.rows, boxRows + OVERGROW_MAX);
}

// One in-flight resize per pane; later fits replace only the desired grid.
const pendingGridResizes = new WeakMap<VeilTarget, {
  ptyId: string; resend: boolean; cause: ResizeCause;
}>();

/** Reclaim repeats the accepted size without releasing the ownership pin. */
export function resendPaneGrid(entry: VeilTarget): void {
  resizeGrid(entry, entry.cols, entry.rows, Date.now(), RESIZE_CAUSE.windowDemand, true);
}

function resizeGrid(
  entry: VeilTarget,
  cols: number,
  wantRows: number,
  now: number,
  cause: ResizeCause,
  resend = false,
): boolean {
  if (!Number.isFinite(cols) || !Number.isFinite(wantRows) || cols <= 0 || wantRows <= 0) return false;
  /* THE PROVEN TAIL RIDES INTO THE FLOOR, since the composer cutover: the floor
   * may not stand more rows above the locked box than the clip is going to
   * hide, or the rows it adds are composer rows drawn under the card's bottom
   * edge. 0 is "nothing proven", where the floor keeps its whole say - which is
   * the starved state it exists for. The rule and its rail are `floorGridRows`. */
  /* AND THE WINDOW'S OWN DEMAND RIDES THE SAME CHOKE POINT, for the reason the
   * floor does: both callers send row counts and the damper's is the one that
   * takes rows away. `remoteGridFloor` above holds the rule, the evidence and
   * the price; re-clamped against the CURRENT box here because `fitPane` moves
   * `boxRows` and reaches this line before the next `applyVeil` recomputes it,
   * and the priced ceiling is about the box the pane has now. It only ever
   * raises, so a pane with no such demand is byte-identical to before. */
  const demand = entry.boxRows > 0
    ? Math.min(entry.remoteFloor ?? 0, entry.boxRows + OVERGROW_MAX)
    : 0;
  let rows = Math.max(
    floorGridRows(wantRows, entry.boxRows, entry.gridFloor ?? 0, entry.provenTail ?? 0),
    demand,
  );
  /* A current refusal can prove less than the whole footer while still bounding
   * a safe suffix below the operator's draft. That bound outranks both floor and
   * remote demand: either may ask the TUI to redraw later, but neither may put
   * a known draft row below the card's visible box now. */
  if (entry.boxRows > 0 && entry.retainedTailCap !== undefined) {
    rows = Math.min(rows, entry.boxRows + Math.max(0, Math.floor(entry.retainedTailCap)));
  }
  /* AND A LANE'S WINDOW IS NEVER VOTED SHORTER THAN IT WAS BORN (10 Oct 2026, `LANE_VOTE_ROWS` in lib/attachFloor,
   * which holds the measurement). It rides the protocol floor and not the floors above for two reasons. Every row
   * count this app can send a lane passes this line, the damper's and a resend's included, so a short tile, a tile
   * under the chat and a tile about to be parked are all held by one rule and a parked terminal keeps a size that was
   * never short. And the retained tail cap just above can pull a floored grid back down to the box plus a few rows,
   * with only the 20 row protocol floor under it, which is the height the measured tiles stood at: a floor stated
   * before that cap would be undone by it. The grid hangs from the box's bottom line, so the rows this adds leave by
   * the top of a short tile and the input stays in view. Absent or 0 on every terminal that is not a lane's, which
   * is then byte identical to before. */
  ({ cols, rows } = protocolGrid(cols, resend ? wantRows : rows, entry.voteFloor ?? 0));
  if (!resend) {
    entry.desiredCols = cols;
    entry.desiredRows = rows;
  }
  const matches = () => entry.term.cols === cols && entry.term.rows === rows;
  if (entry.decodingReady === false) return matches();
  const pending = pendingGridResizes.get(entry);
  if (pending?.ptyId === entry.ptyId) {
    if (resend) pending.resend = true;
    else pending.cause = cause;
    recordResizeAsk(entry.ptyId, cause, entry.cols, entry.rows, cols, rows, false);
    return matches();
  }
  const ticket = { ptyId: entry.ptyId, resend: false, cause };
  const beforeLock = entry.lock;
  if (entry.ptyId) pendingGridResizes.set(entry, ticket);
  let moved = false;
  /* The local grid first, then the remote. xterm is the thing the clip is
   * measured against, and a PTY told about a grid the renderer does not have
   * yet would put one frame of furniture inside the box. */
  if (entry.term.rows !== rows || entry.term.cols !== cols) {
    const was = entry.term.rows;
    try {
      entry.term.resize(cols, rows);
    } catch {
      // A terminal that refuses a resize is not a reason to stop tracking the
      // frame; the next fit retries, and the PTY is not told about a grid the
      // renderer does not have.
      pendingGridResizes.delete(entry);
      return false;
    }
    /* THE CLIP'S READING MOVES WITH THE GRID, IN THIS TICK. The chrome term is a
     * distance from the grid's bottom, so k rows of new blank ground at the
     * bottom put the furniture k rows further up than the last scan measured.
     * See `VeilTarget.veilLag`: without this the next pass drops the clip line
     * by k and paints the whole band inside the locked card. */
    entry.veilLag += entry.term.rows - was;
    

    noteStatuslineTransition(entry.ptyId, now);
    moved = true;
  }
  const applied = entry.term.rows === rows && entry.term.cols === cols;
  const heldCols = entry.cols || entry.bornCols || 0;
  const heldRows = entry.rows || entry.bornRows || 0;
  const fresh = cols !== heldCols || rows !== heldRows;
  if (entry.ptyId) {
    recordResizeAsk(entry.ptyId, cause, heldCols, heldRows, cols, rows, fresh || resend);
    if (!fresh && !resend) {
      entry.cols = heldCols;
      entry.rows = heldRows;
      pendingGridResizes.delete(entry);
    } else {
      void resizePty(ticket.ptyId, cols, rows).then((result) => {
        if (pendingGridResizes.get(entry) !== ticket || entry.ptyId !== ticket.ptyId) return;
        if (result.kind === 'applied') {
          entry.cols = result.cols;
          entry.rows = result.rows;
          if (!resend) noteGeometryResize(ticket.ptyId);
        } else if (heldCols > 0 && heldRows > 0) {
          // Roll back the decoder without erasing the desired size or retrying in a loop.
          const was = entry.term.rows;
          entry.term.resize(heldCols, heldRows);
          entry.veilLag += entry.term.rows - was;
          entry.lock = {
            ...entry.lock,
            overgrow: beforeLock.overgrow,
            lastResize: beforeLock.lastResize,
            grewAt: beforeLock.grewAt,
            provenSince: beforeLock.provenSince,
          };
        }
      }).catch(() => {
        // A decoder that was disposed while the core answered has no paint to repair.
      }).finally(() => {
        if (pendingGridResizes.get(entry) !== ticket) return;
        pendingGridResizes.delete(entry);
        if (entry.ptyId !== ticket.ptyId) return;
        if ((entry.desiredCols ?? cols) !== cols || (entry.desiredRows ?? rows) !== rows) {
          resizeGrid(entry, entry.desiredCols ?? cols, entry.desiredRows ?? rows, Date.now(), ticket.cause);
        }
        if (ticket.resend) resendPaneGrid(entry);
      });
      moved ||= fresh;
    }
  }
  /* THE QUIET WINDOW STARTS HERE, for every resize this pane sends and not
   * only for the damper's own. A frame change repaints the remote exactly as
   * a grow does, and a scan read off that repaint is a reading of a screen
   * being rewritten. AND THE PROVEN RUN ENDS HERE TOO, since 2026-08-17 (round
   * five): this call moves the height the grid stands at, so nothing has been
   * read at the new one yet. On the damper's own path that is belt only, because
   * `applyLock` overwrites this state with rule 7's commit or with its rollback
   * a few lines later; the path it is REAL for is `fitPane`, where the operator
   * drags the window and no damper commit ever runs. */
  if (moved) entry.lock = noteResize(entry.lock, now);
  return applied;
}

/**
 * ROWS OF BLANK GROUND THIS APP ITSELF PUSHED ONTO THE BOTTOM OF THIS GRID.
 *
 * `ScanGeometry.grownRows`, and it is a MEASUREMENT of the grid rather than a
 * reading of the damper's memory since the grid floor landed on 2026-08-17.
 * HISTORICAL: the arm site passed `entry.lock.overgrow`, and while the grid was
 * exactly `boxRows + overgrow` the two were the same number to the row. Under a
 * floor they part company - a 21 row box standing at the 26 row floor carries
 * FIVE displaced rows with an overgrow of 0 - and the field's own contract is
 * the displacement ("rows the pane lock has grown this grid by and the remote
 * has not yet absorbed"), because that is what the reader's anchor has to slide
 * past. Reporting the overgrow there would have let the Claude scanner's window
 * lose the opening rule out of the top of itself for exactly the panes the
 * floor exists to rescue.
 *
 * THE BOX IS THE ONLY THING IT IS MEASURED AGAINST, and it is the GRID'S OWN
 * number, nothing of the damper's: exactly `term.rows - boxRows`, floored at
 * 0. The damper's `overgrow` is deliberately NOT consulted, and the round that
 * removed it measured why: after a FAILED frame resize (`term.resize` threw,
 * `resizeGrid` returned false) the grid still stands at its old height while
 * a stale overgrow survives in the lock, and an overgrow-flavoured answer
 * claimed 5 displaced rows on a grid that held none. The scanner's slide must
 * follow the grid as DRAWN, and `term.rows` is the grid as drawn. An
 * unmeasured box (0) answers 0: no fit has answered for this pane, so no
 * displacement is proven. Clamped at 0 because a box measured one frame
 * before a shrink can momentarily claim more rows than the grid holds and a
 * NEGATIVE slide is not a quantity `scanChrome` has any meaning for.
 *
 * EXPORTED FOR THE TESTS, for the reason every other seam in this file is: the
 * loop construction in `tests/rowVeil.pane.test.tsx` drives the REAL scanner and
 * has to hand it the geometry the arm site hands it. It used to spell that
 * quantity out itself, which is a reimplementation that goes on passing after
 * the production one changes.
 */
export function displacedRows(entry: VeilTarget): number {
  if (!(entry.boxRows > 0)) return 0;
  return Math.max(0, entry.term.rows - entry.boxRows);
}

/* ---------- the veil, applied to one pane ---------- */

/** The buffer the scanner's premises are about. Everything `lib/chrome`
 *  proves, it proves about the alternate screen; off it, `rowVeil` declines
 *  to have an opinion and returns NO CLIP. */
function onAltScreen(term: { buffer?: { active?: unknown } }): boolean {
  try {
    return (term.buffer?.active as { type?: string } | undefined)?.type === 'alternate';
  } catch {
    return false;
  }
}

/** Either scanner's positive proof that the bottom needs the operator now. */
function scanActionable(scan: ChromeScan | null): boolean {
  return chromeActionable(scan) || codexActionable(scan);
}

/** Find a closing rule only when this frame also shows its composer opening. */
function currentComposerTailRows(term: GridSource, typedDraft = false): number | null {
  type BufLine = { translateToString(trim: boolean): string };
  const buf = term.buffer?.active as
    | { viewportY?: number; cursorY?: number; getLine?: (y: number) => BufLine | undefined }
    | undefined;
  if (!buf || typeof buf.getLine !== 'function') return null;
  const getLine = buf.getLine.bind(buf);
  const top = Number.isFinite(buf.viewportY) ? buf.viewportY ?? 0 : 0;
  const from = Math.max(0, term.rows - COMPOSER_SCAN_ROWS);
  const text = new Map<number, string>();
  const rowText = (row: number): string => {
    const known = text.get(row);
    if (known !== undefined) return known;
    const value = getLine(top + row)?.translateToString(true).trim() ?? '';
    text.set(row, value);
    return value;
  };
  try {
    closingRule:
    for (let closing = term.rows - 1; closing >= from; closing -= 1) {
      if (!isRule(rowText(closing))) continue;
      if (closing + 1 < term.rows && isPrompt(rowText(closing + 1))) {
        

        return null;
      }
      for (let opening = closing - 1; opening >= from; opening -= 1) {
        if (!isRule(rowText(opening))) continue;
        if (opening + 1 < closing && isPrompt(rowText(opening + 1))) {
          return term.rows - 1 - closing;
        }
        continue closingRule;
      }
    }
  } catch {
    return null;
  }
  /* A long draft can pan its opening rule above the viewport while its cursor
   * and closing rule remain painted. During fresh typing, a prior draft proof
   * makes the first rule below the cursor the bar under that draft. This path
   * cannot create the split crop: an open box has no rule below its cursor. */
  if (typedDraft && Number.isFinite(buf.cursorY)) {
    const cursor = Math.max(-1, Math.min(term.rows - 1, Math.floor(buf.cursorY!)));
    for (let closing = term.rows - 1; closing > cursor; closing -= 1) {
      if (isRule(rowText(closing))) return term.rows - 1 - closing;
    }
  }
  return null;
}

/**
 * THE ROWS FROM THE COMPACT STATUSLINE MARK TO THE GRID'S BOTTOM, read off the
 * buffer the renderer paints from, or null when no row in the window carries
 * the mark. See lib/compactFurniture for the mark, the measurement and the
 * price. Read lazily from the bottom, the way `currentComposerTailRows` reads,
 * so a paint on a pane without the mark costs at most twenty short reads.
 */
function compactFrameTailRows(term: GridSource): number | null {
  type BufLine = { translateToString(trim: boolean): string };
  const buf = term.buffer?.active as
    | { viewportY?: number; getLine?: (y: number) => BufLine | undefined }
    | undefined;
  if (!buf || typeof buf.getLine !== 'function') return null;
  const top = Number.isFinite(buf.viewportY) ? buf.viewportY ?? 0 : 0;
  const from = Math.max(0, term.rows - COMPACT_SCAN_ROWS);
  const rows: string[] = [];
  try {
    for (let row = from; row < term.rows; row += 1) {
      rows.push(buf.getLine(top + row)?.translateToString(true) ?? '');
    }
  } catch {
    return null;
  }
  return compactTailRows(rows);
}

/** The current frame's proven composer rule owns the pane bottom. */
function frameBottomRows(
  entry: VeilTarget, scan: ChromeScan | null, now = Date.now(),
): number | null {
  if (scanActionable(scan) || entry.ruleAnchored !== true) return null;
  

  const compact = compactFrameTailRows(entry.term);
  if (compact !== null) return compact;
  const typedDraft = paneTypingLive(entry.ptyId, now)
    && (scan?.composer === 'draft' || scan?.composer === 'ambiguous');
  return currentComposerTailRows(entry.term, typedDraft);
}

/** What `applyVeil` needs of a terminal, and no more. The seam exists for the
 *  same stated reason the cover's did: the guards in here are the guards
 *  production runs, and a guard only a real xterm can reach is a guard
 *  nothing pins. A real PaneTerm satisfies this; a test hands over scripted
 *  numbers. */
export interface VeilTarget {
  ptyId: string;
  host: HTMLElement;
  card: HTMLElement | null;
  claim: object | null;
  /** The frame holding this terminal is being taken down (silk build S2): set by the frame's layout cleanup, before React
   *  removes it, and cleared by the next bind. Its claim is let go only in the frame's effects, later in the same task, so
   *  until then a dock or veil pass would measure a pane leaving the screen (inside a press's own frame); it skips. */
  leaving?: boolean;
  veilRows: number;
  veilHiddenRows: number;
  /** The walk reads the exact input and output of the last veil frame. */
  walkVeilFrame?: WalkVeilFrame;
  /** A real pane's caret repaint. Optional because arithmetic fixtures draw no
   *  caret, but production calls it in the same task as a veil change. */
  repaintCaret?: () => void;
  /**
   * ROWS THE GRID HAS MOVED SINCE IT WAS LAST READ, signed.
   *
   * THE CLIP'S CHROME TERM IS A DISTANCE FROM THE GRID'S BOTTOM, and a resize
   * is the one event that invalidates such a distance without changing the
   * reading it came from. Grow the grid by k and xterm pushes k blank rows onto
   * the bottom of the alternate screen: the furniture is k rows further from the
   * bottom than the last scan said, and re-running the clip against that stale
   * `scan.tailRows` drops the clip line by k and paints the hidden band INSIDE
   * the locked card. Round one measured exactly that (a 30 row box, a proven 9
   * row band: `--veil-vis` at 600px with the band sitting at 420..600).
   *
   * So the clip adds this, and the sum is what the fresh scan will say anyway:
   * a widened reader window reports the band plus the displacement off the same
   * grid (`ScanGeometry.grownRows`), which is this number to the row. The lag
   * covers the moments between the resize and that scan; the reader covers
   * everything after it, and the two agree by construction.
   *
   * SIGNED, because a shrink is the same fact with the other sign, and it fails
   * OPEN: `scan.tailRows + lag` clamped at 0 hides LESS after a shrink, which is
   * the direction a refusal already takes and the one a dialog needs.
   */
  veilLag: number;
  /** `veil.paneScanSeq` as of the reading the lag is measured against. When it
   *  moves, the grid has been looked at since, and the lag is spent. */
  veilSeq: number;
  /** The wake-up for a decision `lib/paneLock` is holding - a grow inside its
   *  settle, a refusal inside its hold, anything the rate floor deferred. The
   *  damper is driven by readings, and a pane whose remote has gone quiet stops
   *  producing them, so without this a held decision waits for an unrelated dock
   *  event that may never come. Cleared by `armChromeScan`'s teardown. */
  lockTimer: number;
  /** Dimensions acknowledged by the core, separate from the desired grid. */
  cols: number;
  rows: number;
  desiredCols?: number;
  desiredRows?: number;
  decodingReady?: boolean;
  /** The spawned PTY grid, also installed as the initial accepted dimensions.
   *
   *  OPTIONAL ON THIS SEAM AND REQUIRED ON A REAL PANE. Absent means "this
   *  target models no spawn", which is the truth for a test that hands over
   *  scripted numbers and never opened a child; such a target's first ask is
   *  measured against 0 and is therefore fresh, exactly as it was before this
   *  field existed. Production always sets both. */
  bornCols?: number;
  bornRows?: number;
  /**
   * The rows the LOCKED box holds, from `FitAddon.proposeDimensions()`.
   *
   * The lock line, the clip's first term, and the base of every row count that
   * reaches the PTY. 0 until the first fit answers for this pane, which
   * `rowVeil` reads as "unlocked: the box is the grid" and the damper reads as
   * "nothing may grow yet".
   */
  boxRows: number;
  /** The overgrow damper's memory for this pane. Pure state; every rule that
   *  reads or moves it lives in `lib/paneLock`. */
  lock: LockState;
  term: GridSource & {
    /** xterm's own resize, and the only way a row count reaches the renderer.
     *  Required rather than optional: a fixture that quietly had no resize
     *  would pass the lock's assertions by never moving anything, which is the
     *  shape of green this repo has already been bitten by twice. */
    resize(cols: number, rows: number): void;
  };
  /** Is this pane's runtime one whose bottom DMUX has measured - the same gate
   *  that arms the scan? Recorded on the entry at the arm site, because only
   *  such a pane can be wearing upstream furniture and so only such a pane may
   *  be refused a terminal for being too short to hide it. Absent is `false`:
   *  a pane nobody has said this about gets the raw grid it always got. */
  chromeScanned?: boolean;
  /**
   * IS THIS PANE'S TAIL BOUNDARY A RULE THE PAINT CAN READ ON THE FRAME?
   *
   * Recorded on the entry at the arm site beside `chromeScanned` and from the
   * same answer, the seat's declared runtime, because it is the same kind of
   * fact: a claim about the upstream TUI rather than about this pane's layout.
   * `lib/composer`'s `ruleAnchoredFor` holds the per-runtime decision and the
   * evidence for it; `paintVeil` spends it on one cap.
   *
   * ABSENT AND FALSE ARE ONE STATE AND BOTH MEAN NO SUCH BOUNDARY, which is
   * what keeps every pane written before this rule byte identical: a fixture
   * that says nothing about it reads no rule and caps nothing.
   */
  ruleAnchored?: boolean;
  /**
   * THE FEWEST ROWS THIS PANE'S GRID MAY HOLD, whatever its box measures.
   *
   * Recorded on the entry at the arm site beside `chromeScanned` and from the
   * same answer - the seat's declared runtime - because it is the same kind of
   * fact: a claim about the upstream TUI rather than about this pane's layout.
   * `lib/paneLock`'s `gridFloorRows` holds the per-runtime decision and
   * `GRID_FLOOR_ROWS` the derivation; `floorGridRows` applies it, in
   * `resizeGrid` below, which is the only place either row count can reach a
   * PTY.
   *
   * ABSENT AND 0 ARE ONE STATE AND BOTH MEAN NO FLOOR, which is deliberate and
   * is what keeps every pane written before 2026-08-17 byte-identical: a
   * fixture that says nothing about a floor gets the grid it always got.
   */
  gridFloor?: number;
  /**
   * THE FEWEST ROWS THIS PANE MAY VOTE FOR ITS LANE'S WINDOW, `LANE_VOTE_ROWS` on a lane's attach and absent or 0 on
   * every other terminal (a shell shares its size with nobody). Written once, by the spawn that knows what the pane
   * attaches to, and spent in one place, the protocol floor in `resizeGrid`. It is not `gridFloor`: that one is a
   * claim about what a TUI needs to draw its bottom, is priced against the box and gives rows back to a proven tail;
   * this one is about the window every other reader of the lane shares, and it gives nothing back.
   */
  voteFloor?: number;
  /**
   * THE ROWS THE LANE'S OWN TMUX WINDOW DEMANDS OF THIS GRID, and 0 whenever it
   * demands nothing.
   *
   * Written in `applyVeil` from the geometry acknowledgement this pane already
   * publishes (`lib/laneGeometry`) and consumed in exactly one place, the clamp
   * in `resizeGrid`. `remoteGridFloor` holds the whole rule, the estate reading
   * it was measured on and the price of its stickiness; what belongs HERE is
   * why it is a field rather than an argument, which is the reason
   * `provenTail` is one: `fitPane` reaches `resizeGrid` on paths that read no
   * geometry at all - a frame change, a font settle - and a demand that
   * vanished on those paths would let a window drag put the pane straight back
   * on the height that starved it.
   *
   * ABSENT AND 0 ARE ONE STATE AND BOTH MEAN NO DEMAND, which is what keeps
   * every pane and every fixture written before 2026-08-19 byte-identical.
   */
  remoteFloor?: number;
  /**
   * THE INK HEIGHT OF THE LAST TAIL THIS PANE ACCEPTED AS PROVEN, and 0 until
   * a proof lands or an actionable state clears it.
   *
   * `ChromeScan.tailBandRows`, written in `applyVeil` off the same scan the
   * clip and the damper read, and consumed in exactly one place: the grid
   * floor's composer cap in `resizeGrid`. It is a MEASUREMENT of the remote's
   * bottom and it is on the entry rather than passed as an argument because
   * `fitPane` reaches `resizeGrid` on a path that reads no scan at all - a
   * frame change, a font settle - and a cap that vanished on those paths would
   * let a window drag put the floor's rows back over the composer.
   *
   * An ordinary refusal does not overwrite this measurement. A refusal that
   * carries a current retention bound may clamp it downward, because retaining
   * a taller old footer would put operator draft rows outside the locked box.
   */
  provenTail?: number;
  /**
   * THE WHOLE CHROME'S HEIGHT AT THE LAST PROOF THIS PANE ACCEPTED, in rows,
   * and 0 until one lands.
   *
   * `ChromeScan.rows`, written beside {@link provenTail} off the same scan.
   * It exists for one job and has no other reader: it is the CEILING on the
   * blank ground a held crop may absorb (see `paintVeil`'s bottom anchor). A
   * held crop that could grow without a ceiling would let a remote that wiped
   * its bottom half swallow the operator's conversation, so the rule may never
   * hide more rows than this pane last PROVED were furniture.
   *
   * `rows` and not `tailRows` deliberately: the anchor is about how far the
   * crop may reach up from the grid's bottom, and the whole chrome is how far
   * that scan said the furniture reached.
   *
   * ASSIGNED, NEVER MAXED, AND NEVER CLEARED. Each accepted proof replaces it,
   * so it follows the furniture down as well as up; see the bottom anchor's
   * second rail for why the running maximum this line used to claim would be
   * a licence rather than a ceiling.
   */
  provenChrome?: number;
  /**
   * A current refusal's composer-safe overgrow ceiling, in rows above the box.
   * It exists only while a scanner can bound a current suffix beneath the
   * operator's draft. Unlike `provenTail`, this is a distance and may override
   * the draw-height rail, because drawing one more TUI row outside that bound
   * would hide the operator's own active line.
   */
  retainedTailCap?: number;
  /**
   * THE SLIDE THE LAST PROOF MEASURED, in rows. Refusals keep this fallback;
   * only a new proof, an actionable state, or leaving the live veil replaces it.
   *
   * `scan.tailRows` plus the lag that corrected it, written on every proven
   * pass and read only while `veilRefusedSince` says a refusal is inside its
   * hold. See `paintVeil` for the whole rule and its price.
   *
   * ABSENT AND 0 ARE ONE STATE AND BOTH MEAN "NOTHING TO HOLD", which is what
   * keeps a pane that has never proven a tail behaving exactly as it did: a
   * refusal with nothing behind it slides nothing at all.
   */
  veilTail?: number;
  

  veilBlankTail?: number;
  /**
   * WHEN THE RUN OF REFUSALS THIS PANE IS IN STARTED, and 0 whenever the last
   * scan proved.
   *
   * THE CLOCK STARTS AT THE FIRST REFUSED SCAN, which is `lib/paneLock`'s own
   * law and `lib/veil`'s, said again here because the veil has to answer the
   * question one pass EARLIER than the damper does: `applyLock` runs after the
   * paint, so `lock.refusedSince` is still the previous pass's value while the
   * paint is deciding. Two clocks, one rule, and they are worth comparing in a
   * debugger rather than sharing.
   */
  veilRefusedSince?: number;
  /**
   * THIS PANE'S LAST PAINT IS INSIDE THE TIMED HOLD, and false after the hold
   * becomes either an accepted proof or the last-proof fallback.
   *
   * Written by `paintVeil` on every pass and read by `armLockWake`, which has
   * to arm the deadline for a hold that the scan's own shape cannot report: a
   * held SHRINK (see `paintVeil`) is a PROVEN scan, so the wake's old test -
   * "the stored scan is a refusal" - would never arm for one, and a pane whose
   * remote fell silent under an unnamed row would keep the larger crop past its
   * clock. Absent and false are ONE state and both mean "the paint is showing
   * what the scan said", which is what every pane written before 2026-08-19
   * was. A false value does not distinguish a current proof from the fallback;
   * `veilTail` and the scan do that where the distinction matters.
   */
  veilHeld?: boolean;
  

  settleEbb?: number;
  /** WHEN THE LAST PTY OUTPUT CHUNK ARRIVED. Stamped before xterm writes it,
   * so the render caused by that chunk can be scanned in its own task. A pane
   * that has received no output leaves this absent or 0. */
  outputAt?: number;
  /** WHEN AN OUTPUT-ONLY COMPOSER REDRAW LAST PROVED A ZERO TAIL OR NO
   * composer. While fresh, each render is scanned and the applied grid height
   * is retained. It never supplies a band or a distance to the resize. */
  outputSettleAt?: number;
  /** WHEN THE OUTPUT WATCH FIRST ARMED. Renewed output can keep the inner
   * clock fresh, but never past this field plus OUTPUT_WATCH_MAX_MS. */
  outputSettleSince?: number;
  /**
   * When this pane last WROTE INPUT BYTES to its own PTY - a keystroke, a
   * paste, a wheel report the gate let through - stamped by `armPaneInput`'s
   * send wrapper. 0 (or absent) means it never has.
   *
   * THE TYPED SEAM (TYPEFLASH, punch list item 8). A remote repaint that
   * lands within `REFUSAL_HOLD_MS` of this stamp was provoked by this pane's
   * own hand, which is the evidence the type echo watch below requires
   * before it may arm: a repaint nobody here provoked buys no render-rate
   * scans, the same bound the resize settle keeps with `lock.lastResize`.
   */
  typedAt?: number;
  

  typeSettleAt?: number;
  /**
   * WHEN THE OPEN WATCH WAS ARMED, and 0 once it is spent - the renewal
   * ceiling's own anchor, so a footer-less TUI that never repaints its
   * furniture cannot buy render-rate scans for ever off one keystroke. See
   * {@link typeSettleAt}; spent everywhere it is.
   */
  typeSettleSince?: number;
  

  veilBornAt?: number;
  /** The dress state the frame has already been told about, so a decision that
   *  has not changed re-renders nothing at the scan's four-a-second. Absent and
   *  null are ONE state here and the dedupe treats them as one: a pane nobody
   *  has reported on and a pane reported as undressed both draw no plaque, so
   *  the ordinary pane never writes this field at all. */
  veilDressed?: Dress | null;
  /** The mounted frame's hook for the veil's `dressed` answer, set by `bind`
   *  and dropped when the terminal parks. Null on a pane nothing is showing -
   *  the paint still stands down, there is simply no React tree to tell. */
  onVeilDress?: ((state: Dress | null) => void) | null;
}



function paintCardEdge(entry: VeilTarget): void {
  const card = entry.card;
  if (!card) return;
  const inset = cardInset({
    cardBottom: card.getBoundingClientRect().bottom,
    dockTopY: dockTop(),
  });
  if (inset > 0) card.style.setProperty('--veil-card', `${inset}px`);
  else card.style.removeProperty('--veil-card');
}

/** Back to the raw grid: the clip removed, nothing counted as hidden. The
 *  absence of `--veil-vis` IS the no-clip state - null and a large number are
 *  different claims and only removal spells the first.
 *
 *  THE CARD IS NOT TOUCHED HERE. Its bottom edge is not a fact about the clip
 *  (see `paintCardEdge`), and `applyVeil` closes it on every path afterwards. */
function clearVeilPaint(entry: VeilTarget): void {
  entry.host.style.removeProperty('--veil-vis');
  entry.host.style.removeProperty('--veil-shift');
  entry.host.querySelector<HTMLElement>('.xterm-screen')?.style.removeProperty('clip-path');
  entry.veilHiddenRows = 0;
}



function paintDress(entry: VeilTarget): void {
  entry.host.style.setProperty('--veil-vis', '0px');
  /* AND THE ANCHOR STANDS DOWN WITH IT. Nothing of this grid is painted, so a
   * translation would be a correction to a picture that does not exist; leaving
   * a stale one behind would put the grid a tail's height off the line in the
   * first frame after the plaque lifts. */
  entry.host.style.removeProperty('--veil-shift');
  entry.veilHiddenRows = entry.term.rows;
}

const renderingForVeil = new WeakSet<VeilTarget>();
const failedVeilPaint = new WeakSet<VeilTarget>();

/** The crop reads the buffer, so finish its queued paint before moving the cut. */
function paintPendingVeilRows(entry: VeilTarget): boolean {
  if (entry.ruleAnchored !== true || !chromeVeilOn() || !onAltScreen(entry.term)) return true;
  const core = (entry.term as unknown as { _core?: { _renderService?: XtermRenderServiceDebug } })._core;
  // Arithmetic fixtures have no renderer; an opened xterm must have its service.
  if (!core) return true;
  const service = core._renderService;
  const pending = service?._renderDebouncer;
  if (!service?._renderer?.value || !pending || service._needsFullRefresh) return false;
  // Xterm clears its queued rows before calling the renderer, which can throw.
  // A failed paint needs a fresh full render even if that queue is now empty.
  if (failedVeilPaint.has(entry)) {
    if (!service.refreshRows) return false;
    service.refreshRows(0, entry.term.rows - 1);
    if (service._needsFullRefresh) return false;
  }
  if (pending._rowStart === undefined) return true;
  if (service._isPaused || typeof pending._innerRefresh !== 'function') return false;
  renderingForVeil.add(entry);
  try {
    if (pending._animationFrame !== undefined) {
      entry.host.ownerDocument.defaultView?.cancelAnimationFrame(pending._animationFrame);
    }
    pending._innerRefresh();
    failedVeilPaint.delete(entry);
    return pending._rowStart === undefined && !service._needsFullRefresh;
  } catch {
    failedVeilPaint.add(entry);
    return false;
  } finally {
    renderingForVeil.delete(entry);
  }
}

/** The same dress, meaning nothing on the plaque would change. Compared field
 *  by field rather than by identity: `rowVeil` builds a fresh object every
 *  pass, so identity would report four times a second. */
function sameDress(a: Dress | null, b: Dress | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.state !== b.state) return false;
  if (a.state === 'unproven') return a.rows === (b as { rows: number }).rows;
  // The birth window's dress carries no measurement: same state, same plaque.
  if (a.state === 'reading') return true;
  return (a as { visRows: number }).visRows === (b as { visRows: number }).visRows;
}

/** Tell the mounted frame what the veil decided about drawing this pane at
 *  all, and only when the answer moved: `applyVeil` runs four times a second
 *  and a setState per pass would re-render the pane at the scan's rate.
 *
 *  THE WHOLE DECISION TRAVELS, reason and measurement together, because the
 *  plaque prints both and `rowVeil` is the only place that knows which refusal
 *  ran. A dressed pane that is resized still names its own numbers. */
function reportDress(entry: VeilTarget, dressed: Dress | null): void {
  // Never told is the same news as told undressed - the frame draws no plaque
  // either way - so the ordinary pane, which is every pane most of the time,
  // reports nothing at all.
  if (sameDress(entry.veilDressed ?? null, dressed)) return;
  entry.veilDressed = dressed;
  entry.onVeilDress?.(dressed);
}

/** Panes whose veil has already reported a throw, so a failure is loud once
 *  rather than four times a second. */
const VEIL_FAILED = new WeakSet<object>();



export function applyVeil(
  entry: VeilTarget,
  now = Date.now(),
  cause: ResizeCause = RESIZE_CAUSE.veilScan,
): void {
  /* A PARKED PANE IS LEFT EXACTLY WHERE IT IS. Both subscriptions that call
   * this fire for every pane in the window, and an inactive tab's terminal
   * sits in `#dmux-parked`, where no rect it answers describes the console.
   * Nothing is lost by waiting: `bind` re-runs the fit on a frame, and that
   * fit re-applies the veil to the re-measured pane in the same pass. */
  if (!entry.claim || renderingForVeil.has(entry)) return;
  const inputYielding = paneInputYielding(entry.ptyId, now);
  /* THE WINDOW'S OWN DEMAND, refreshed before anything can resize this pane.
   * The geometry acknowledgement lands on its own slow clock, so this reads the
   * published answer rather than asking for one; `remoteGridFloor` carries it
   * forward through every reading that is not a mismatch, which is why an
   * absent or unread geometry cannot take a demand away. */
  if (entry.ptyId) {
    entry.remoteFloor = remoteGridFloor(
      paneGeometry(entry.ptyId), entry.boxRows, entry.remoteFloor ?? 0,
    );
    /* AND THE DEMAND NEEDS A CALLER, which the clamp alone does not have. On
     * the screen this exists for, the damper decides NOTHING: a refusal with an
     * overgrow already at 0 leaves `nextOvergrow` with no target to send, so
     * `resizeGrid` is never reached and a clamp inside it never runs. This asks
     * for the grid the pane already has and lets the clamps speak, so there is
     * still exactly ONE place that computes the number. It is self-limiting: the
     * moment the grid stands at the demand the resize moves nothing, and it
     * cannot fire at all on a pane with no demand. */
    if ((entry.remoteFloor ?? 0) > entry.term.rows) {
      resizeGrid(entry, entry.desiredCols ?? entry.cols, entry.term.rows, now, RESIZE_CAUSE.windowDemand);
    }
  }
  /* Read ONCE, outside the paint's guard, because the damper at the foot of
   * this function reads the same scan and the two may not come to disagree
   * about what the remote's bottom said this tick. */
  const scan = entry.ptyId ? paneScan(entry.ptyId) : null;
  /* THE LAG IS SPENT THE MOMENT THE GRID IS LOOKED AT AGAIN. `paneScanSeq`
   * counts READS and not changes, so an unchanged answer still ends the lag: the
   * grid was measured at its current height and the reading needs no correction.
   * A dock publish or a global veil change moves neither, which is exactly why
   * the correction survives them. */
  const seq = entry.ptyId ? paneScanSeq(entry.ptyId) : 0;
  if (seq !== entry.veilSeq) {
    entry.veilSeq = seq;
    entry.veilLag = 0;
  }
  try {
    const screen = entry.host.querySelector<HTMLElement>('.xterm-screen');
    /* A terminal that has not opened has no screen to measure and no box to
     * lock to, so the damper is handed the same nothing the paint was.
     *
     * THE CARD IS STILL CLOSED FIRST, since 2026-08-17 (round three). The belt
     * wants `entry.card` and `dockTop()` and neither of those wants a screen,
     * and there is a real window here: `armVeilUpkeep` is armed when the spawn
     * answers while `term.open()` waits for the mono face, so a card could carry
     * the grid reservation with no belt for as long as that font took. Narrow
     * and self-healing, and this is cheaper than leaving it to heal. */
    /* A pane with no screen paints no clip, so it is holding nothing: the flag
     * the wake reads is cleared here rather than left at the last paint's
     * answer, which would be a claim about a picture that does not exist. */
    if (!screen) {
      entry.veilHeld = false;
      entry.retainedTailCap = undefined;
      if (scanActionable(scan)) entry.provenTail = 0;
      else if (scan && scan.rows > 0) {
        entry.provenTail = Math.max(0, Math.floor(scan.tailBandRows));
      }
      paintCardEdge(entry);
      if (!inputYielding) applyLock(entry, scan, now, cause);
      return;
    }
    paintVeil(entry, screen, scan, now);
  } catch (err) {
    /* Preserve hidden-input intent on failures, while leaving the readable
     * transcript painted. Other surfaces retain their existing raw fallback. */
    const inputHidden = hiddenClaudeInput(entry);
    if (inputHidden) preserveHiddenInput(entry);
    else clearVeilPaint(entry);
    // The resize wake has no pending proof to release.
    entry.veilHeld = false;
    entry.retainedTailCap = undefined;
    reportDress(entry, null);
    if (!VEIL_FAILED.has(entry)) {
      VEIL_FAILED.add(entry);
      reportFailure(
        inputHidden ? 'The chrome veil could not update; the input stays hidden.'
          : 'The chrome veil failed, so this pane is showing the raw grid.',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  /* THE DAMPER RUNS LAST, and it can move the grid under the paint that just
   * ran. When it does, the paint is REDONE off the moved grid: see `applyLock`,
   * which is why it answers whether the rows changed. Before the bottom anchor
   * a stale pass was harmless - the grid was painted from its TOP and a grow
   * appended rows BELOW the boundary - but a grid hung from the line moves
   * every row it already had UP by the rows appended under them, so the tail
   * would stand inside the card for a tick. `veilLag` is the correction and it
   * exists already; this is only the pass that spends it in time. */
  if (!inputYielding && applyLock(entry, scan, now, cause)) {
    try {
      const grown = entry.host.querySelector<HTMLElement>('.xterm-screen');
      if (grown) paintVeil(entry, grown, scan, now);
    } catch {
      // The paint before the resize stands. One tick stale is the state this
      // whole path exists to shorten, never a reason to blank the pane.
    }
  }
  entry.repaintCaret?.();
}

interface HiddenInputBoundary {
  ptyId: string;
  cols: number;
  rows: number;
  top: number;
  height: number;
  ruleRows?: number[];
}

// Presentation only. Never publish this boundary as input-editing proof.
const hiddenInputBoundaries = new WeakMap<object, HiddenInputBoundary>();
const EMPTY_INPUT_ROWS = 5; // Two rules, prompt, status and permission rows.
type InputPresentationTarget = Pick<VeilTarget, 'term' | 'ptyId' | 'ruleAnchored'>
  & { exited?: unknown };

function inputPresentationReleased(entry: InputPresentationTarget): boolean {
  const scan = paneScan(entry.ptyId);
  const buffer = entry.term.buffer?.active as { viewportY?: number; baseY?: number } | undefined;
  return scanActionable(scan) || chromeCopyMode(scan) || entry.exited != null
    || paneRuntimeExit(entry.ptyId).kind === 'ended'
    || (buffer?.viewportY !== undefined && buffer.baseY !== undefined && buffer.viewportY < buffer.baseY);
}

function hiddenClaudeInput(entry: InputPresentationTarget): boolean {
  return entry.ruleAnchored === true && chromeVeilOn()
    && useStore.getState().composerField === 'open' && cliInputHidden(entry.ptyId)
    && !inputPresentationReleased(entry);
}

/** Keep transcript above the input painted, including when ownership is unread.
 * A resize retains both the old row boundary and its bottom-relative height.
 * Current rules need an adjacent prompt, a nearby cursor, or the old input band.
 * This has no timer, input-editing effect or connection to the resize damper. */
function paintHiddenInput(entry: VeilTarget): void {
  try { paintInputBoundary(entry); } catch { preserveHiddenInput(entry); }
}

function paintInputBoundary(entry: VeilTarget): void {
  const { term } = entry;
  const rows = term.rows;
  if (rows <= 0) return;
  const prior = hiddenInputBoundaries.get(entry);
  const previous = prior?.ptyId === entry.ptyId ? prior : undefined;
  const height = previous?.height ?? EMPTY_INPUT_ROWS;
  const sameGrid = previous !== undefined && previous.cols === term.cols && previous.rows === rows;
  let top = previous ? Math.min(previous.top, sameGrid ? rows : rows - height) : rows - height;
  const lines = viewportLines(term);
  const text = lines?.map((line) => line.text);
  const cursor = caretCell(term);
  const ruleRows = text?.flatMap((line, row) => isRule(line.trim()) ? [row] : []) ?? previous?.ruleRows;
  if (text) {
    for (let row = Math.max(0, rows - COMPOSER_SCAN_ROWS); row < rows; row += 1) {
      if (!isRule(text[row].trim())) continue;
      const corroborated = isPrompt((text[row + 1] ?? '').trim())
        || (cursor !== null && Math.abs(cursor.row - row) <= 1)
        || row >= top;
      if (corroborated) top = Math.min(top, row);
    }
    // A notice immediately above the retained input is footer ink too.
    if (top > 0 && isRule((text[top] ?? '').trim())
      && isRightAlignedHint(text[top - 1], term.cols ?? 0, 3)
      && isFooterHint(text[top - 1])) top -= 1;
  }
  top = Math.max(0, Math.min(rows - 1, top));
  hiddenInputBoundaries.set(entry, {
    ptyId: entry.ptyId, cols: term.cols ?? 0, rows, top, height, ruleRows,
  });
  const screen = entry.host.querySelector<HTMLElement>('.xterm-screen');
  const rect = entry.host.getBoundingClientRect();
  const cell = parseFloat(screen?.style.height ?? '') / rows;
  const scale = viewerScale(entry.host);
  const hostHeight = rect.height / scale || entry.boxRows * cell;
  const dock = dockTop();
  const bottom = Math.min(hostHeight, dock === null ? hostHeight : (dock - rect.top) / scale);
  entry.veilRows = rows - top;
  entry.veilHiddenRows = rows - top;
  if (Number.isFinite(cell) && cell > 0 && bottom > 0) {
    entry.host.style.setProperty('--veil-shift', `${Math.ceil((rows - top) * cell) - (hostHeight - bottom)}px`);
    entry.host.style.setProperty('--veil-vis', `${bottom}px`);
    if (screen) screen.style.clipPath = hiddenInputClip(top, rows, ruleRows, false);
  } else if (screen) {
    // The row ratio still protects a first frame before pixel metrics arrive.
    screen.style.clipPath = hiddenInputClip(top, rows, ruleRows);
  }
}

/** A cold frame may carry a detached rule above the reserved input band.
 * Mask that rule row without treating the intervening transcript as a draft. */
function hiddenInputClip(top: number, rows: number, ruleRows?: number[], tail = true): string {
  const points = ['0% 0%', '100% 0%'];
  for (let row = Math.max(0, rows - COMPOSER_SCAN_ROWS); row < top; row += 1) {
    if (!ruleRows?.includes(row)) continue;
    const a = row * 100 / rows;
    const b = (row + 1) * 100 / rows;
    points.push(`100% ${a}%`, `0% ${a}%`, `0% ${b}%`, `100% ${b}%`);
  }
  if (!tail && points.length === 2) return '';
  const end = tail ? top * 100 / rows : 100;
  points.push(`100% ${end}%`, `0% ${end}%`);
  return `polygon(${points.join(', ')})`;
}

/** A failed read or measurement must not remove an already hidden input.
 * Use cached row positions only; the buffer may be the operation that failed. */
function preserveHiddenInput(entry: VeilTarget): void {
  const prior = hiddenInputBoundaries.get(entry);
  const rows = entry.term.rows;
  if (rows <= 0) return;
  const top = Math.max(0, Math.min(rows - EMPTY_INPUT_ROWS,
    prior?.ptyId === entry.ptyId ? prior.top : rows));
  entry.veilRows = rows - top;
  entry.veilHiddenRows = rows - top;
  const screen = entry.host.querySelector<HTMLElement>('.xterm-screen');
  if (screen) screen.style.clipPath = hiddenInputClip(top, rows, prior?.ptyId === entry.ptyId ? prior.ruleRows : undefined);
}

/**
 * Does the focused pane REPLACE the terminal on screen, a document or a web
 * page rather than a console or a panel beside one?
 */
const PANE_KINDS_THAT_PARK_THE_TERMINAL: readonly PaneKind[] = ['doc', 'web'];

function focusedPaneParksTheTerminal(): boolean {
  const state = useStore.getState();
  const session = state.sessions[state.agent];
  const tab = session?.tabs[session.active];
  const focused = tab?.panes[tab.focus];
  return !!focused && PANE_KINDS_THAT_PARK_THE_TERMINAL.includes(paneKind(focused));
}

/** A parked document keeps its existing cover. A visible terminal keeps its
 * transcript and input boundary; proof loss never changes the input intent. */
function unprovenInputFrame(entry: VeilTarget): void {
  if (focusedPaneParksTheTerminal() || entry.veilDressed) {
    dressUnreadFrame(entry);
    return;
  }
  const alreadyPainting = renderingForVeil.has(entry);
  renderingForVeil.add(entry);
  try {
    paintHiddenInput(entry);
    reportDress(entry, null);
    publishCliInputAvailable(entry.ptyId, false);
    publishVeilState(entry.ptyId, { clipped: true, hiddenRows: entry.veilHiddenRows,
      capped: false, dockBound: false, offAltScreen: !onAltScreen(entry.term) });
    paintCardEdge(entry);
  } finally {
    if (!alreadyPainting) renderingForVeil.delete(entry);
  }
}

/** No crop proof is published while the frame is covered for reading. */
function dressUnreadFrame(entry: VeilTarget): void {
  const alreadyPainting = renderingForVeil.has(entry);
  renderingForVeil.add(entry);
  try {
    paintDress(entry);
    reportDress(entry, { state: 'reading' });
    publishCliInputAvailable(entry.ptyId, false);
    publishVeilState(entry.ptyId, { clipped: false, hiddenRows: 0,
      capped: false, dockBound: false, offAltScreen: !onAltScreen(entry.term) });
    paintCardEdge(entry);
  } finally {
    if (!alreadyPainting) renderingForVeil.delete(entry);
  }
}

/**
 * THE PAINT: where this pane's grid hangs, what of it is clipped, and what the
 * dock is told about it. No resize, no damper, no clock of its own.
 *
 * Separated from `applyVeil` on 2026-08-18 for one reason: it has to be able to
 * run TWICE in a pass, once before the damper and once after a resize that
 * moved the grid under it. Everything it reads - the screen's painted height,
 * `term.rows`, `veilLag` - is re-read on entry, so the second run describes the
 * grid that exists after the resize rather than the one that was measured
 * before it.
 */
function paintVeil(
  entry: VeilTarget, screen: HTMLElement, scan: ChromeScan | null, now: number,
): void {
  // Install the conservative boundary before a queued render can call back.
  if (hiddenClaudeInput(entry)) paintHiddenInput(entry);
  else if (inputPresentationReleased(entry)) hiddenInputBoundaries.delete(entry);
  if (!paintPendingVeilRows(entry)) {
    dressUnreadFrame(entry);
    return;
  }
  // A synchronous renderer callback may have published a newer scan.
  scan = entry.ptyId ? paneScan(entry.ptyId) : scan;
  if (entry.ruleAnchored === true && inputPresentationReleased(entry)) {
    // Positive evidence releases every presentation crop, including the older
    // footer hold. It must not be re-applied after clearing the input boundary.
    clearVeilPaint(entry);
    reportDress(entry, null);
    publishCliInputAvailable(entry.ptyId, false);
    publishVeilState(entry.ptyId, { clipped: false, hiddenRows: 0,
      capped: false, dockBound: false, offAltScreen: !onAltScreen(entry.term) });
    paintCardEdge(entry);
    return;
  }
  screen.style.removeProperty('clip-path');
  const alt = onAltScreen(entry.term);
  const veilOn = chromeVeilOn();
  

  const typingLive = paneTypingLive(entry.ptyId, now);

  

  const proven = (scan?.rows ?? 0) > 0;
  const actionable = scanActionable(scan);
  

  if ((entry.veilBornAt ?? 0) !== 0
    && (proven || actionable || now - entry.veilBornAt! >= BIRTH_VEIL_MAX_MS)) {
    entry.veilBornAt = 0;
  }
  

  const candidate = scan ? Math.max(0, scan.tailRows + entry.veilLag) : 0;
  const live = veilOn && alt;
  /* The current frame owns its bottom edge. A scan can still update crop
   * memory, but it cannot replace this frame's closing rule. */
  const frameRows = live ? frameBottomRows(entry, scan, now) : null;
  const typedFresh = (entry.typedAt ?? 0) !== 0
    && now - (entry.typedAt ?? 0) < REFUSAL_HOLD_MS;
  const outputFresh = (entry.outputAt ?? 0) !== 0
    && now - (entry.outputAt ?? 0) < REFUSAL_HOLD_MS;
  /* THE RESIZE QUIET WINDOW, read here for the settle ebb below and stamped
   * by `resizeGrid` because "a scan read off that repaint is a reading of a
   * screen being rewritten" (see noteResize's caller). The scan cadence
   * inside this window is the settle read in `armChromeScan`; this is the
   * window's one other reader. */
  const resizeSettling = entry.lock.lastResize !== 0
    && now - entry.lock.lastResize < REFUSAL_HOLD_MS;
  

  if (!resizeSettling || !live || actionable) {
    entry.settleEbb = 0;
  } else if (!proven
    && (entry.veilTail ?? 0) === 0 && (entry.settleEbb ?? 0) > 0) {
    entry.veilTail = entry.settleEbb;
  }
  /* THE TYPE ECHO WATCH'S TWO NON-PROOF ENDS (TYPEFLASH): an actionable
   * state is the operator's NOW and no cadence bridge may outlive the
   * summons it was armed before, and a pane off the live premises has no
   * crop for the watch to defend. The third end - the settled proof - is
   * spent where `veilTail` is written below, and the fourth is the pair of
   * clocks: `REFUSAL_HOLD_MS` from the last renewal at the reader in
   * `armChromeScan`, and `TYPE_WATCH_MAX_MS` from the arming at the renewal
   * gate below. */
  if (!live || actionable) {
    entry.typeSettleAt = 0;
    entry.typeSettleSince = 0;
  }
  /* THE OUTPUT WATCH HAS ITS OWN EVIDENCE. A PTY chunk is stamped before its
   * render, and only a zero-tail proof or an absent composer displacing a
   * standing tail can arm this watch. It scans the redraw at render cadence
   * and retains the applied grid height, but the veil still takes every proof
   * in its own tick. The outside clock prevents an output stream from holding
   * a persistent footerless state forever. */
  if (!live || actionable
    || ((entry.outputSettleSince ?? 0) !== 0
      && now - (entry.outputSettleSince ?? now) >= OUTPUT_WATCH_MAX_MS)) {
    entry.outputSettleAt = 0;
    entry.outputSettleSince = 0;
  } else if (!resizeSettling && !typedFresh && outputFresh
    && (entry.veilTail ?? 0) > 0
    && ((!proven && !actionable) || (proven && candidate === 0))) {
    entry.outputSettleAt = now;
    if ((entry.outputSettleSince ?? 0) === 0) entry.outputSettleSince = now;
  }
  /* THE BIRTH HOLD ITSELF: only a live, scanned, still-unproven pane inside
   * its window dresses. Off the alternate screen the raw rows are the
   * child's own real output (a shell booting), which the veil may never
   * hide - the clock still runs, so a pane that spends its opening seconds
   * on the normal screen simply has no window left when the TUI engages. */
  const birthHeld = live
    && entry.chromeScanned === true
    && (entry.veilBornAt ?? 0) !== 0
    && frameRows === null
    && !typingLive;
  

  const retainedTail = live && !actionable && !proven && scan?.retainedTailRows !== undefined
    ? Math.max(0, scan.retainedTailRows)
    : null;
  /*
   * A ZERO RETENTION INSIDE THE HOLD IS BRIDGED, NOT APPLIED. Added 2026-08-21
   * off a measured pop: with the band proven and hidden, one mid-repaint frame
   * that wipes the prompt row or the closing rule scans as `no-prompt`,
   * `no-rule` or `no-closing`, and those refusals carry `retainedTailRows: 0`.
   * The clamp below then zeroed `veilTail` BEFORE the refusal hold was even
   * computed, so the hold that exists for exactly this tick never held: the
   * statusline, the shells row and the mode row all popped in for one scan and
   * popped back out on the next proof (driven on the arm seam in
   * tests/veilRevealPop.test.ts: the slide went 60px, then empty, then 60px).
   * And because the clamp also set `retainedTailCap`, `applyLock` read the same
   * tick as a bounded refusal and shrank the grid's overgrow, so the one torn
   * frame moved the conversation as well as the band.
   *
   * SO A REFUSAL WITH NO CURRENT BOUNDARY RIDES THE REFUSAL HOLD, exactly as a
   * refusal with no retention fields always has. A NONZERO retention still
   * clamps in its own tick: it is computed from a boundary the CURRENT grid
   * proved, so applying it can only stop hiding rows that may be the
   * operator's, and delaying that is the one thing the fail-open law forbids.
   * The zero case proves no boundary at all - it is the mid-repaint tear - and
   * for it the hold's own price stands, stated where the hold states it: rows
   * an EARLIER scan proved were furniture stay hidden for at most
   * `REFUSAL_HOLD_MS`, and every actionable grammar still clears in its tick
   * through the branch above this one.
   *
   * `veilRefusedSince` is written a few lines DOWN, so the first refused tick
   * reads it as 0 here and `|| now` makes that tick the start of its own
   * window. The wake (`armLockWake`, holdPending) re-runs this paint at the
   * deadline, so a sustained refusal still reveals with no render needed.
   */
  /* THE BRIDGE AND THE HOLD BELOW SHARE ONE WINDOW, and since ENTRYBARS that
   * window rides the typed-echo horizon: `refusalHoldMs` is `REFUSAL_HOLD_MS`
   * exactly as before unless this pane's own typed bytes are recent, in which
   * case a refusal may hold to the type watch's ceiling. Two windows here
   * would let the clamp zero the tail the hold is still defending, which is
   * the very tear this bridge was built for. */
  

  /* ASKED ABOUT THE GRID THIS PANE IS DRAWING AT (VEILCOMPOSER, 2026-08-25),
   * and it is `entry.cols`/`entry.rows` rather than the renderer's own numbers
   * because those are what the geometry watch was armed with, so the two sides
   * of the comparison are the same quantity. An ownership record proven at the
   * grid he had in fullscreen says nothing about the grid he has in a window,
   * and reading it as ownership is what let the crop release onto a viewport
   * whose bottom is not the lane's. See `windowUnfollowed` in lib/paneGeometry. */
  const windowUnfollowed = paneWindowUnfollowed(
    entry.ptyId,
    entry.cols > 0 && entry.rows > 0 ? { cols: entry.cols, rows: entry.rows } : undefined,
  );
  const bridged = retainedTail === 0
    && (entry.veilTail ?? 0) > 0
    && (windowUnfollowed || now - (entry.veilRefusedSince || now) < paneRefusalHoldMs(entry, now));
  if (retainedTail !== null && !bridged) {
    entry.veilTail = Math.min(Math.max(0, entry.veilTail ?? 0), retainedTail);
    const retainedBand = Math.max(0, Math.floor(scan?.retainedTailBandRows ?? 0));
    entry.provenTail = Math.min(Math.max(0, entry.provenTail ?? 0), retainedBand);
  }
  entry.retainedTailCap = retainedTail === null || bridged ? undefined : retainedTail;
  const shrank = proven && scan!.reason === 'partial-tail'
    && candidate < (entry.veilTail ?? 0);
  /* THE PREMISES, and they are not refusals. The operator switching the veil
   * off, a buffer that has left the alternate screen, and a scanner-proven
   * actionable state are POSITIVE statements that there is no tail to hold.
   * Known Claude dialogs, Codex approval and copy history have complete
   * grammars proving their bottom rows need the hand now. They therefore clear
   * the prior slide in the tick they land. */
  if (!live) {
    entry.veilTail = 0;
    entry.veilRefusedSince = 0;
  } else if (actionable) {
    entry.veilTail = 0;
    entry.provenTail = 0;
    entry.veilRefusedSince = 0;
  } else if (proven && !shrank) {
    entry.veilRefusedSince = 0;
  } else if (!entry.veilRefusedSince) {
    entry.veilRefusedSince = now;
  }
  /*
   * THE SLIDE HOLDS THROUGH AN ISOLATED REFUSAL, added 2026-08-18 (anchor round
   * one, R1-P1-1) and it is the fail-closed law's own arithmetic rather than an
   * exception to it.
   *
   * WHAT WAS MEASURED. Prove, refuse, re-prove, with one refused scan in the
   * middle: the offsets were 0, then the whole six row tail at the anchor, then
   * 0 again. For one paint the operator's closing rule left the line and the
   * last workflow row stood on it, and the next scan put it back. That is
   * exactly the motion section 5 pins against - "the composer's closing rule is
   * PINNED, visible and static... on every frame" - produced by a scan that read
   * nothing rather than by a tail that changed.
   *
   * SO A REFUSAL HOLDS THE LAST PROVEN SLIDE, for `REFUSAL_HOLD_MS`, which is
   * `lib/paneLock`'s number and is REUSED rather than derived beside it: the
   * damper is holding the very same pane's overgrow on the very same clock from
   * the very same scans, and two windows would let the grid's height and the
   * grid's position disagree about whether a refusal was over.
   *
   * A REFUSAL THAT OUTLIVES THE HOLD HAS NO NEW CROP TO APPLY. It falls back to
   * the last accepted proof rather than painting zero, while a pane with no
   * proof still shows the raw band. When the refusal proves a current
   * composer-safe suffix, that fallback is first clamped to the rows in that
   * suffix. A named approval or copy-history state is not a refusal and clears
   * the crop in the tick it lands.
   *
   * THE PRICE, STATED. A persistent non-actionable refusal keeps only rows an
   * earlier scan proved were furniture. Each scanner's actionable grammar pays
   * none of that price: its prior slide is zero here.
   *
   * THE HOLD IS ONLY EVER A HOLD. A fresh proof overrides it in the tick it
   * lands, at any size and in either direction - so the stale six-row-slide-over
   * -a-five-row-tail failure the reveal settle used to cause cannot come back
   * through this door: that came from holding a reading AGAINST a newer one, and
   * there is no newer one here. */
  

  /* AND THE SAME GATE ON THE HOLD, for the same reason and with the same
   * trade. `veilTail > 0` is still the whole premise: what stands is a tail an
   * earlier scan PROVED on this pane, never an invention, so a pane that never
   * read its chrome still shows its raw rows and the fail-open law is untouched
   * where it has anything to say. */
  /* LIVE INPUT TRUSTS ONLY THE FRAME THIS PAINT PROVED. Measured under a
   * standing crop, an unproven frame is where the composer's caret line, a
   * pasted block and the model picker's option rows went under the pane's
   * bottom edge: the hold carried an older tail over rows the current frame did
   * not prove were furniture. While input is yielding, that frame gets no hold
   * and falls toward `groundAlone`, which absorbs trailing blank rows but never
   * a row with ink. A proven shrink still keeps the ENTRYBARS law. The price is
   * fail-open and bounded by the reader: a torn frame during typing may show
   * the furniture raw for one frame instead of hiding the operator's own rows. */
  const held = live
    && !actionable
    && (!proven || shrank)
    && !(typingLive && !proven)
    && (entry.veilTail ?? 0) > 0
    && (windowUnfollowed || now - (entry.veilRefusedSince ?? 0) < paneRefusalHoldMs(entry, now));
  /* WHETHER THIS READING SETS THE PROVEN FALLBACK. Only a held shrink is kept
   * out. A refusal has no replacement measurement, and every accepted proof
   * updates both the crop distance and the ink height the pane lock uses. */
  const proofTakes = proven && !(shrank && held);
  const takes = live && proofTakes;
  if (proofTakes) entry.provenTail = Math.max(0, Math.floor(scan!.tailBandRows));
  if (proofTakes) entry.provenChrome = Math.max(0, Math.floor(scan!.rows));
  /* THIS PASS IS INSIDE THE TIMED HOLD, which is what `armLockWake` needs in
   * order to arm the deadline. Written on the entry
   * rather than derived there from the scan's shape: a held shrink IS a proven
   * scan, so a wake that asked the scan would never arm for one and the hold
   * would outlive its clock on a pane whose remote went quiet. */
  entry.veilHeld = held && !takes;
  

  /* THE FALLBACK TAKES THE SAME LIVE INPUT GATE. This is the second path that
   * carried the older crop over the unproven caret, paste and picker frames;
   * with both paths closed, only their frame-true blank ground can be taken. */
  const fallback = live && scan !== null && !actionable && !proven
    && !typingLive
    && (entry.veilTail ?? 0) > 0;
  /* A LIVE PANE WITH NO CROP AT ALL, which is the one state the bottom anchor
   * did not cover. See the ground anchor below for the measurement. The test of
   * `provenChrome` here is a READ gate and not a rule: a pane that has never
   * proved any chrome absorbs nothing under the ceiling either way, and this
   * keeps it on the read-free path it always had. */
  const groundAlone = live && !actionable && !(takes || held || fallback)
    && (entry.provenChrome ?? 0) > 0;
  /* READ ONCE PER PAINT, off the buffer the renderer paints from, because
   * the proof's baseline below and the anchor's correction further down must
   * describe the same frame. Only a paint that carries, takes or has lost a
   * crop needs it; every other pane keeps the read-free path it always had. */
  const blankNow = takes || held || fallback || groundAlone
    ? blankTailRows(entry.term)
    : 0;
  if (takes) {
    /* The ebb is written where the shrink happens: a whole proof taken while
     * the resize settles displaces the standing tail, and what it displaced
     * is what a torn refusal inside the same window may take back (see the
     * settle ebb above). `max` because a repaint can shrink in steps and the
     * band to defend is the tallest one this window displaced. */
    if (resizeSettling && candidate < (entry.veilTail ?? 0)) {
      entry.settleEbb = Math.max(entry.settleEbb ?? 0, entry.veilTail ?? 0);
    }
    /* THE TYPE ECHO WATCH (TYPEFLASH, punch list item 8), armed at the one
     * provable instant and nowhere broader: a whole proof with a ZERO tail
     * is displacing a STANDING nonzero tail, outside any resize window,
     * within the typed-echo horizon of this pane's own written bytes. That
     * is the naked instant - the TUI's footer-less typing frame, statusline
     * not yet redrawn - honestly taken and honestly shown; what the watch
     * buys is that the frame painting the furniture BACK is scanned in its
     * own render (`armChromeScan`) instead of standing raw behind the
     * trailing debounce. A displacement nobody typed for arms nothing: a
     * remote's own spontaneous repaint keeps the standing cadence, which is
     * the split round's "window unbounded" law holding here. The horizon is
     * `REFUSAL_HOLD_MS`, the same clock every other transition rides. */
    if (!resizeSettling && candidate === 0 && (entry.veilTail ?? 0) > 0
      && (entry.typedAt ?? 0) !== 0 && now - (entry.typedAt ?? 0) < REFUSAL_HOLD_MS) {
      entry.typeSettleAt = now;
      entry.typeSettleSince = now;
    } else if (candidate === 0 && (entry.typeSettleAt ?? 0) !== 0
      && now - (entry.typeSettleSince ?? now) < TYPE_WATCH_MAX_MS) {
      

      entry.typeSettleAt = now;
    }
    /* ENDED PROVEN: the whole proof with a nonzero tail IS the furniture
     * repainted and cropped in this very pass - the exposure the watch
     * existed to bridge. It is spent here, in the tick the proof lands. */
    if (candidate > 0) {
      entry.typeSettleAt = 0;
      entry.typeSettleSince = 0;
      entry.outputSettleAt = 0;
      entry.outputSettleSince = 0;
    }
    entry.veilTail = candidate;
    /* THE FRAME-TRUE BASELINE, written in the same tick as the tail it
     * belongs to: a proof is a measurement of ONE frame, and the blank tail
     * of that frame is the zero point every later paint's correction is a
     * delta against. Re-written on the post-resize second paint of a pass,
     * where the candidate is also recomputed, so the pair never describes
     * two different grids. */
    entry.veilBlankTail = blankNow;
    rememberProvenCrop(entry.ptyId, {
      cols: entry.term.cols ?? 0,
      gridRows: entry.term.rows,
      boxRows: entry.boxRows,
      chromeRows: entry.provenChrome ?? 0,
      tailRows: entry.veilTail,
      tailBandRows: entry.provenTail ?? 0,
      blankTailRows: entry.veilBlankTail,
    });
  }
  

  const anchorRows = !takes && (held || fallback)
    ? Math.min(blankNow, Math.max(0, entry.provenChrome ?? 0))
    : 0;
  

  const standing = live && !actionable && (takes || held || fallback);
  

  const groundRows = groundAlone && blankNow < entry.term.rows
    ? Math.min(blankNow, Math.max(0, entry.provenChrome ?? 0))
    : 0;
  

  const ruleTail = standing && !takes && entry.ruleAnchored === true
    ? composerTailRows(entry.term)
    : null;
  const carried = (lagTerm: number, moved: number): number => {
    const stood = (entry.veilTail ?? 0) + lagTerm + moved;
    return ruleTail === null ? stood : Math.min(stood, ruleTail);
  };
  /* A typed frame can reveal only movement that came from the remote. Grid
   * movement is already present in `veilLag`, so it is removed here. */
  const lagTerm = takes ? 0 : entry.veilLag;
  const moved = standing && typedFresh
    ? Math.min(0, blankNow - (entry.veilBlankTail ?? 0) - lagTerm)
    : 0;
  const scanRows = standing && typedFresh
    ? Math.min(
      Math.max(0, carried(lagTerm, moved), anchorRows),
      Math.max(0, entry.provenChrome ?? 0),
    )
    : standing
      ? Math.max(0, carried(lagTerm, 0), anchorRows)
      : groundRows;
  entry.veilRows = frameRows ?? scanRows;

  const hostRect = entry.host.getBoundingClientRect();
  const hostTop = hostRect.top;
  const scale = viewerScale(entry.host);
  const dt = dockTop();
  const veilInput: VeilInput = {
    gridRows: entry.term.rows,
    boxRows: entry.boxRows,
    chromeRows: entry.veilRows,
    gridPx: parseFloat(screen.style.height),
    dockLimitPx: dt === null ? Infinity : (dt - hostTop) / scale,
    altScreen: alt,
    veilOn,
    chromeScanned: entry.chromeScanned === true,
  };
  // Both surfaces share the scan, but only the CLI switch changes this crop.
  const cli = scan?.cliInput;
  const cell = veilInput.gridPx / entry.term.rows;
  const height = hostRect.height / scale || entry.boxRows * cell;
  const bottom = Math.min(height, veilInput.dockLimitPx);
  const width = (screen.getBoundingClientRect().width || hostRect.width) / scale;
  const cliLive = live && !actionable
    && cli && cli.cols > 0 && cli.gridRows === entry.term.rows && cli.cols === entry.term.cols
    && entry.veilLag === 0 && Number.isFinite(cell) && cell > 0
    && bottom >= cell && width > 0;
  const cliHidden = useStore.getState().composerField === 'open' && cliInputHidden(entry.ptyId);
  if (hiddenClaudeInput(entry) && !cliLive) {
    // A prior suffix cannot prove where a resized or repainted input begins.
    // This also covers reopening the message box without a saved input crop.
    unprovenInputFrame(entry);
    return;
  }
  if (cliLive && entry.ruleAnchored === true) {
    const buffer = entry.term.buffer?.active as {
      getLine?: (index: number) => {
        translateToString: (trim: boolean) => string;
        getCell?: (col: number) => { getChars(): string; getWidth(): number } | undefined;
      } | undefined;
    } | undefined;
    const base = viewportBase(entry.term);
    const notice = buffer?.getLine?.(base + cli.top - 1);
    let inkCells: number | undefined;
    if (notice?.getCell) {
      const rule = buffer?.getLine?.(base + cli.top)?.translateToString(true) ?? '';
      const divider = rule.indexOf('│');
      const limit = divider < 0 ? cli.cols : divider;
      const lead = notice.translateToString(true).search(/\S/u);
      // Xterm's width table owns the edge, including a one-cell check mark.
      for (let col = limit - 1; col >= lead && lead >= 0; col -= 1) {
        const cell = notice.getCell(col);
        if (cell?.getChars().trim()) { inkCells = col + cell.getWidth() - lead; break; }
      }
    }
    screen.style.clipPath = claudeNoticeClip(cli, (row) =>
      buffer?.getLine?.(base + row)?.translateToString(true) ?? '', inkCells);
  }
  if (cliLive) {
    hiddenInputBoundaries.set(entry, {
      ptyId: entry.ptyId, cols: cli.cols, rows: cli.gridRows,
      top: cli.top, height: cli.gridRows - cli.top,
    });
    veilInput.chromeRows = entry.term.rows - (cliHidden ? cli.top : cli.bottom + 1);
    entry.veilRows = veilInput.chromeRows;
  }
  const veil = rowVeil(veilInput);
  // Keep the input covered even when its suffix leaves no transcript rows.
  if (cliLive && (veil.capped || veil.dressed)) {
    veil.shiftPx = Math.ceil(veilInput.gridPx * veilInput.chromeRows / entry.term.rows);
    veil.visPx = Number.isFinite(veilInput.dockLimitPx) ? veilInput.dockLimitPx : null;
    veil.capped = false;
    veil.dressed = null;
  }
  if (cliLive && !veil.dressed && !veil.capped) {
    // Align either input boundary with the dock; status rows stay below it.
    veil.shiftPx -= height - bottom;
    veil.cutRows = veilInput.chromeRows;
    veil.hiddenRows = veilInput.chromeRows;
  }
  publishCliInputAvailable(entry.ptyId, Boolean(cliLive && !veil.dressed && !veil.capped));
  if (realWalkEnabled()) {
    entry.walkVeilFrame = {
      at: now,
      input: veilInput,
      decision: veil,
      dressed: birthHeld ? { state: 'reading' } : veil.dressed,
    };
  }

  if (veil.dressed || birthHeld) {
    /* THE BIRTH WINDOW PAINTS NOTHING, through the same one mechanism a
     * dressed pane uses: before the first proof nothing can tell the
     * attach repaint's statusline rows from real output, so the whole
     * unproven repaint is held and the plaque says so (SPLITVEIL). The
     * window's three exits are spent above, each in its own tick. */
    paintDress(entry);
  } else {
    /* TWO PROPERTIES, AND THE LOAD-BEARING ONE IS NOW THE SHIFT. `--veil-shift`
     * slides the hanging grid so the closing rule lands on the line;
     * `--veil-vis` is the dock's belt and is ABSENT on the ordinary pane,
     * because the host box's own edge is what takes the tail. Both are removed
     * rather than written at zero, so an unshifted, unclipped pane carries no
     * inline style at all and the absence keeps meaning what it always meant. */
    if (veil.visPx === null) entry.host.style.removeProperty('--veil-vis');
    else entry.host.style.setProperty('--veil-vis', `${veil.visPx}px`);
    if (veil.shiftPx === 0) entry.host.style.removeProperty('--veil-shift');
    else entry.host.style.setProperty('--veil-shift', `${veil.shiftPx}px`);
    /* THE COUNT COMES FROM THE DECISION, not from the property. Deriving it
     * from `--veil-vis` was safe while the clip was the only thing that hid a
     * row; under the anchor a pane with no clip at all still has its whole
     * tail below the line, and a reader that inferred "no property, nothing
     * hidden" would hand ⌘C the statusline. See `RowVeil.cutRows`. */
    entry.veilHiddenRows = veil.cutRows;
  }

  /* AND THE CARD CLOSES ON EVERY ONE OF THOSE PATHS, the early return above
   * included since round three. Outside the branch
   * because the closed bottom edge is not a fact about the clip: the pane
   * whose card ran flush into the dock was the one taking the NO-CLIP path
   * (nothing read yet, so no alternate screen, so `rowVeil` returns before
   * it ever looks at the dock). No clip line is handed over any more - the
   * card's bottom is its box's bottom, and the dock is the belt. */
  paintCardEdge(entry);

  reportDress(entry, birthHeld ? { state: 'reading' } : veil.dressed);

  if (entry.ptyId) {
    publishVeilState(entry.ptyId, {
      /* THE QUESTION IS "IS THE OPERATOR SEEING THE WHOLE GRID", and since the
       * anchor the clip PROPERTY is no longer the thing that answers it: a pane
       * hiding a six row tail writes no `--veil-vis` at all. `cutRows` is the
       * rows with no pixel, whichever edge took them, so this stays the same
       * claim it always made.
       *
       * A DRESSED PANE IS CLIPPING, at the limit: nothing of its grid is
       * painted. A PTY-exit transcript can also cover its proven bottom suffix
       * with a calm exact-summary panel. The actual layer is the fact checked
       * here: one press removes it and immediately restores the raw state.
       * `hiddenRows` stays the CHROME's tally and stays 0 because the suffix is
       * transcript content, not hidden chrome. */
      clipped: entry.host.querySelector(`[${CODEX_LAYER}="transcript"]`) !== null
        || veil.dressed !== null
        || birthHeld
        || veil.cutRows > 0,
      hiddenRows: veil.hiddenRows,
      capped: veil.capped,
      dockBound: veil.dockBound,
      offAltScreen: !alt,
    });
  }
}

/**
 * THE OVERGROW, applied: how many rows the grid carries below the locked box.
 *
 * Every rule lives in `lib/paneLock`, pure and clock-driven, so what is here is
 * the reading and the one call to `resizeGrid`. Separated from the clip's own
 * try/catch on purpose: a throw in the paint reverts the pane to the raw grid,
 * and a raw grid still wants its rows to be honest about what the operator's
 * box holds.
 *
 * The reading is a current tail proof, a retained last height through a
 * non-actionable refusal, or a scanner-proven actionable state. The latter has
 * a zero band because its bottom is positively known to need the operator. The
 * quantity that reaches the resize is a HEIGHT and never a distance -
 * `tailBandRows` since the composer cutover, `bandRows` before it, never `rows`
 * and never `tailRows`; see `lib/paneLock`'s header for why the difference is
 * the whole design.
 *
 * THE STATE IS COMMITTED ON WHAT THE GRID ACTUALLY TOOK, never before the call.
 * `resizeGrid` can decline (no columns yet, a `term.resize` that throws), and
 * committing first left the damper recording rows the grid never got - LOCK-5
 * false, and rule 1 then refusing every retry until the next fit. FOUR fields
 * roll back together on a decline: `overgrow`, the rows; `lastResize`, the floor
 * under the rows; `grewAt`, WHEN THIS PANE LAST GREW; and `provenSince`, HOW
 * LONG THE HEIGHT IT IS STANDING AT HAS BEEN PROVEN. The third joined them on
 * 2026-08-17 (round three) and the fourth the same day in round four; both
 * belong with the rows rather than with the clocks, because both are facts about
 * the height the grid is at and a resize the grid declined did not move it. The
 * CLOCKS are still committed either way: a refusal clock and a settle window are
 * readings, and a grid that would not take a resize does not unsee a scan.
 *
 * AND A HELD DECISION GETS A WAKE-UP. The damper is driven by readings; a pane
 * whose remote has gone quiet stops producing them, so a grow inside its settle
 * or a refusal inside its hold would sit there until some unrelated event
 * happened to re-run this pass. `lockTimer` is that event, armed for the exact
 * window the decision is waiting on - and armed only when there IS a decision,
 * see `armLockWake`.
 */
function applyLock(
  entry: VeilTarget,
  scan: ChromeScan | null,
  now: number,
  cause: ResizeCause,
): boolean {
  const was = entry.term.rows;
  try {
    /* AN UNSCANNED RUNTIME IS NEVER GROWN. A shell lane's last rows are its own
     * output, there is no furniture below the box to make room for, and a grid
     * taller than its frame there would simply hide the shell's own lines. */
    if (!entry.chromeScanned) return false;
    const before = entry.lock;
    const actionable = scanActionable(scan);
    const scanProven = !!scan && scan.rows > 0;
    /* The crop and grid keep one geometry through a refusal. The last accepted
     * ink height is used only when a non-actionable scan exists but proves no
     * replacement; null still means the pane has no current scanner reading.
     * A bounded refusal is narrower: it does not prove the whole chrome, but it
     * does bound a current suffix below the draft, so it may shrink this height
     * immediately and may never grow it. */
    const boundedRefusal = !scanProven && entry.retainedTailCap !== undefined;
    const fallbackBand = scan !== null && !actionable && !scanProven
      ? Math.max(0, entry.provenTail ?? 0)
      : 0;
    const heldBand = entry.veilHeld === true
      ? Math.max(0, entry.provenTail ?? 0)
      : 0;
    const boundedBand = boundedRefusal
      ? Math.min(Math.max(0, entry.provenTail ?? 0), entry.lock.overgrow)
      : 0;
    /* THE COMPOSER TRANSITION KEEPS THE GRID HEIGHT, not the old crop.
     * Claude redraws a growing native composer before its async footer: the
     * whole composer proves with a zero tail, then the statusline and mode rows
     * return. The proof must lift the slide in its own tick so the closing rule
     * stays visible, but shrinking the bottom-hung grid on the confirming read
     * moves every conversation row down by the old tail's height. The type echo
     * watch already names this exact footer exposure and bounds it by fresh
     * input plus TYPE_WATCH_MAX_MS. While that evidence is live, the lock keeps
     * its applied height as a retained geometry. It invents no band, feeds no
     * distance back into the resize, and a persistent footerless screen reaches
     * the ordinary shrink when the watch expires. */
    const composerTransition = scanProven
      && !actionable
      && scan!.tailBandRows === 0
      && entry.lock.overgrow > 0
      && (entry.typeSettleAt ?? 0) !== 0
      && now - (entry.typeSettleAt ?? 0) < REFUSAL_HOLD_MS
      && now - (entry.typeSettleSince ?? now) < TYPE_WATCH_MAX_MS;
    /* OUTPUT REDRAWS RETAIN THE SAME APPLIED HEIGHT ON THEIR OWN WATCH. The
     * current zero tail still drives the veil, and the retained reading feeds
     * no band and no distance into resize. Once the bounded watch ends, the
     * next two zero-tail reads take the ordinary confirmed shrink. */
    const outputTransition = scanProven
      && !actionable
      && scan!.tailBandRows === 0
      && entry.lock.overgrow > 0
      && outputWatchLive(entry, now);
    const retained = !actionable && !boundedRefusal
      && (composerTransition || outputTransition || heldBand > 0 || fallbackBand > 0);
    const step = nextOvergrow(
      entry.lock,
      {
        proven: actionable || boundedRefusal || (scanProven && !retained),
        retained,
        /* THE ONE SHRINK THAT STILL LANDS IN ITS OWN TICK. Passed rather than
         * inferred from `bandRows: 0`, because a proven band of 0 and a dialog
         * are different facts and only one of them may skip rule 4's pair. */
        actionable,
        /* THE HIDDEN BAND'S INK HEIGHT, which is the TAIL's since the composer
         * cutover. The damper's whole job is to stand the grid far enough above
         * the locked box that everything the clip hides falls outside it, and
         * what the clip hides is `tailRows`. Feeding it the whole band's height
         * would stand the grid `band - tail` rows too high, and those rows come
         * off the BOTTOM of the visible box: the composer, drawn under the
         * card's own edge. See `LockReading.bandRows`. */
        bandRows: actionable
          ? 0
          : boundedRefusal
            ? boundedBand
            : heldBand || fallbackBand || scan?.tailBandRows || 0,
        boxRows: entry.boxRows,
        scanSeq: entry.veilSeq,
        /* THE WINDOW HAS NOT FOLLOWED YET, and rule 3 needs it to tell a
         * refusal about the chrome apart from a refusal about the SIZE the
         * chrome is being drawn at (WINDOWOWNED, 2026-08-25). Read here rather
         * than carried on the entry because it is a fact with a clock in it and
         * the damper is the only thing that asks. */
        windowLagging: paneWindowLagging(entry.ptyId, now),
        dressed: !!entry.veilDressed,
      },
      now,
    );
    if (step.targetRows === null) {
      entry.lock = step.state;
      armLockWake(entry, now);
      return false;
    }
    // The columns are the frame's, never the lock's: only rows are grown.
    const applied = resizeGrid(entry, entry.desiredCols ?? entry.cols, step.targetRows, now, cause);
    entry.lock = applied
      ? step.state
      : {
        ...step.state,
        overgrow: before.overgrow,
        lastResize: before.lastResize,
        grewAt: before.grewAt,
        provenSince: before.provenSince,
      };
    armLockWake(entry, now);
  } catch {
    // A damper that throws leaves the grid exactly where it is, which is the
    // state the pane was already drawing correctly.
  }
  /* WHETHER THE GRID MOVED, which is the one thing the paint above this needs
   * back. Read off `term.rows` rather than off the decision: a resize the grid
   * DECLINED moved nothing, and a repaint owed to a move that never happened
   * would be a second pass over the same picture. */
  return entry.term.rows !== was;
}

/**
 * WAKE THIS PANE WHEN THE DECISION IT IS HOLDING COMES DUE.
 *
 * One timer per pane, always the nearest deadline, always replaced rather than
 * stacked. The scan runs on renders, and a settled pane stops rendering.
 *
 * IT ONLY EVER RE-READS. The wake-up calls `applyVeil`, which re-reads the
 * stored scan and re-runs the damper against a later clock; it invents no
 * reading and it cannot satisfy the grow settle by itself, because that settle
 * now also wants `paneScanSeq` to have moved (see `lib/paneLock`). So a silent
 * pane's held grow still waits for a real second look. A timed veil hold moves
 * to its accepted partial proof or last-proof fallback on the clock alone.
 *
 * NOTHING IS ARMED FOR A PANE HOLDING NOTHING, since 2026-08-17 (round three).
 * The rate floor's deadline used to be pushed after EVERY resize, so a pane that
 * had just settled woke itself one more time about 770ms later, found nothing to
 * decide and armed nothing: one wasted pass and one wasted paint per resize.
 * It is pushed now only when one of the two real decisions is pending, because
 * the floor's whole job is to make the LATEST of those land when it expires.
 *
 * THE LATCH'S LIFT IS DELIBERATELY NOT A DEADLINE HERE. The backoff is served by
 * passes that carry a proven reading, and arming a timer for it would be this
 * file driving a grow off a reading nobody took a second look at. A latched pane
 * that has gone silent stays stood down, which is the safe direction and the
 * picture the latch exists to hold.
 *
 * AND SINCE 2026-08-18 IT CARRIES THE PAINT'S OWN HELD DECISION TOO, which is
 * the veil's refusal hold. It is on this timer rather than on a second one for
 * the reason the header gives: one timer per pane, always the nearest deadline.
 * It is load-bearing and not a tidiness: without this wake-up the timed state
 * would survive past its own deadline on a remote that stopped rendering.
 */
function armLockWake(entry: VeilTarget, now: number): void {
  if (typeof window === 'undefined') return;
  const s = entry.lock;
  const due: number[] = [];
  const growPending = s.growSince !== 0;
  const decayPending = s.refusedSince !== 0 && s.overgrow > 0;
  /* ONLY WHILE A HOLD IS ACTUALLY IN FORCE, read off THIS pass's PAINT rather
   * than off the clock alone. A pane drawing what its scan said would otherwise
   * re-arm itself every hold: the wake re-reads the stored scan, finds the same
   * reading, stamps a fresh clock and arms again for ever. `veilHeld` cannot do
   * that, because the wake's own pass recomputes the hold against a later clock,
   * finds it expired, and comes back false.
   *
   * IT WAS THE SCAN'S SHAPE UNTIL 2026-08-19 (`!(scan && scan.rows > 0)`, which
   * is why this function took the scan at all). The two agree on every refusal:
   * a paint holding through one is exactly a paint whose stored scan proved
   * nothing. They part on the hold the flicker round added, because a partial
   * proof that shrank the tail is held while `scan.rows > 0`, and accepting that
   * partial proof would have been left with no clock at all. */
  const holdPending = entry.veilHeld === true
    && (entry.veilRefusedSince ?? 0) !== 0
    && (entry.veilTail ?? 0) > 0
    && entry.veilRows > 0;
  /* THE BIRTH WINDOW'S OWN DEADLINE (SPLITVEIL). A pane whose remote goes
   * quiet before its first proof stops producing readings, and without this
   * wake its held first paint would outlive the ceiling on silence alone -
   * the eternal veil the window's law forbids. The wake re-runs the paint,
   * which finds the clock spent and reveals the honest raw rows. */
  const birthPending = (entry.veilBornAt ?? 0) !== 0;
  if (growPending) due.push(s.growSince + GROW_SETTLE_MS - now);
  if (decayPending) due.push(s.refusedSince + REFUSAL_HOLD_MS - now);
  /* THE TYPED EXTENSION NEEDS NO WAKE OF ITS OWN (ENTRYBARS). While a hold
   * stands, `armChromeScan`'s clocked re-read (`cropPending`) re-reads the
   * grid and re-runs this paint every `REFUSAL_HOLD_MS`, re-arming itself
   * for as long as the hold does - so a remote that stops rendering while
   * the operator keeps typing is still carried to the extension's own ends
   * (typing stale, or the watch ceiling) on that chain. The push below fires
   * once early under the extension and recomputes, which is a no-op; adding
   * a second deadline here would be a belt no test can reach.
   * tests/entryBars.test.ts proves the reveal on a pane with no renders. */
  if (holdPending) due.push(entry.veilRefusedSince! + REFUSAL_HOLD_MS - now);
  /* THE FOLLOW GRACE'S OWN DEADLINE (WINDOWOWNED). While a drive is out the
   * damper is holding this pane's overgrow on the strength of a flag that
   * expires on a clock, and a pane whose remote has gone quiet produces no
   * reading to notice the expiry with. One wake at the deadline re-runs the
   * paint, the flag reads false, and the ordinary decay takes it from there.
   * 0 is "no drive is waiting", which arms nothing. */
  const followDue = paneFollowDeadline(entry.ptyId);
  if (followDue !== 0) due.push(followDue - now);
  if (birthPending) due.push(entry.veilBornAt! + BIRTH_VEIL_MAX_MS - now);
  if (s.lastResize !== 0 && (growPending || decayPending)) {
    due.push(s.lastResize + RESIZE_MIN_MS - now);
  }
  const waits = due.filter((ms) => ms > 0);
  window.clearTimeout(entry.lockTimer);
  entry.lockTimer = 0;
  if (waits.length === 0) return;
  entry.lockTimer = window.setTimeout(
    () => { entry.lockTimer = 0; applyVeil(entry, Date.now(), RESIZE_CAUSE.lockWake); },
    Math.min(...waits) + 20,
  );
}

/** What `armChromeScan` needs of a terminal: the grid to read and the render
 *  signal to read it on, on top of everything the veil already needs. */
export interface ScanTarget extends VeilTarget {
  /** The PTY exit receipt. Absent and null both mean the process is still live. */
  exited?: { code: number | null } | null;
  term: VeilTarget['term'] & GridSource & {
    input(data: string, wasUserInput?: boolean): void;
    onRender(handler: () => void): { dispose(): void };
    onWriteParsed?(handler: () => void): { dispose(): void };
    /** Force xterm to repaint parsed rows after a missing render receipt. */
    refresh?(start: number, end: number): void;
  };
  /** The PTY write completion wake owned by armChromeScan. */
  scanAfterWrite?: () => void;
  /** The at once read owed to a terminal a frame has just shown, owned by armChromeScan. */
  scanShown?: () => void;
}

const CODEX_LAYER = 'data-dmux-codex-layer';
const CODEX_TRANSCRIPT_REVEAL = 'codexTranscriptReveal';

function clearCodexPresentation(host: HTMLElement, keep?: string): void {
  host.querySelectorAll<HTMLElement>(`[${CODEX_LAYER}]`).forEach((node) => {
    if (node.getAttribute(CODEX_LAYER) !== keep) node.remove();
  });
}

function codexLayer(host: HTMLElement, kind: string, className: string): HTMLElement {
  const selector = `[${CODEX_LAYER}="${kind}"]`;
  const existing = host.querySelector<HTMLElement>(selector);
  if (existing) return existing;
  const node = host.ownerDocument.createElement('div');
  node.setAttribute(CODEX_LAYER, kind);
  node.className = className;
  node.setAttribute('aria-hidden', 'true');
  host.appendChild(node);
  return node;
}

function paintCodexTranscript(entry: ScanTarget, presentation: Extract<
  CodexPresentation, { state: 'transcript' }
>): void {
  const host = entry.host;
  const signature = JSON.stringify([
    presentation.marker, presentation.proof, presentation.elided, presentation.body,
    presentation.coverRows,
  ]);
  if (host.dataset[CODEX_TRANSCRIPT_REVEAL] === signature) {
    clearCodexPresentation(host);
    return;
  }
  delete host.dataset[CODEX_TRANSCRIPT_REVEAL];

  const screen = host.querySelector<HTMLElement>('.xterm-screen');
  const screenHeight = Number.parseFloat(screen?.style.height ?? '0');
  const cellHeight = entry.term.rows > 0 ? screenHeight / entry.term.rows : 0;
  if (!(cellHeight > 0) || !(presentation.coverRows > 0)) {
    clearCodexPresentation(host);
    return;
  }

  clearCodexPresentation(host, 'transcript');
  const panel = codexLayer(host, 'transcript', css.codexTranscript);
  panel.removeAttribute('aria-hidden');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Codex transcript summary');
  panel.style.height = `${presentation.coverRows * cellHeight}px`;
  if (panel.dataset.signature === signature) return;
  panel.dataset.signature = signature;
  panel.replaceChildren();

  const document = host.ownerDocument;
  const head = document.createElement('div');
  head.className = css.codexTranscriptHead;
  const title = document.createElement('span');
  title.textContent = 'CODEX TRANSCRIPT';
  head.appendChild(title);
  if (presentation.elided) {
    const elision = document.createElement('span');
    elision.className = css.codexTranscriptElision;
    elision.textContent = '… EARLIER TRANSCRIPT ELIDED';
    head.appendChild(elision);
  }
  const verdict = document.createElement('span');
  verdict.className = css.codexTranscriptMeta;
  /* THE WORD THE PROOF EARNED, and not a fixed one. A pane proven by the lane
   * host's attach-time receipt has a LIVE attach on it - the operator can still
   * type into that lane - so `TERMINAL EXITED` would be false in the one place
   * they are looking. `codexEndedWord` is the single source for both this and
   * the scan's own notes. */
  verdict.textContent = `${codexEndedWord(presentation.proof)} · ${presentation.marker}`;
  head.appendChild(verdict);
  const reveal = document.createElement('button');
  reveal.type = 'button';
  reveal.className = css.codexTranscriptReveal;
  reveal.textContent = 'VIEW FULL TRANSCRIPT';
  reveal.addEventListener('click', () => {
    host.dataset[CODEX_TRANSCRIPT_REVEAL] = signature;
    panel.remove();
    applyVeil(entry, Date.now(), RESIZE_CAUSE.transcriptReveal);
  });
  head.appendChild(reveal);
  panel.appendChild(head);

  const body = document.createElement('div');
  body.className = css.codexTranscriptBody;
  presentation.body.forEach((row) => {
    const line = document.createElement('div');
    line.textContent = row;
    body.appendChild(line);
  });
  panel.appendChild(body);
}

/** Draw only presentation the Codex scanner has named. Unknown panes remove
 * every layer and fall back to the terminal grid. */
function syncCodexPresentation(entry: ScanTarget, reading: ChromeScan): void {
  const presentation = codexPresentation(reading);
  if (!presentation) {
    delete entry.host.dataset[CODEX_TRANSCRIPT_REVEAL];
    clearCodexPresentation(entry.host);
    return;
  }
  if (presentation.state === 'transcript') {
    paintCodexTranscript(entry, presentation);
    return;
  }

  delete entry.host.dataset[CODEX_TRANSCRIPT_REVEAL];
  clearCodexPresentation(entry.host);
  if (presentation.state === 'prompt' && chromeVeilOn() && onAltScreen(entry.term)) {
    const frame = codexLayer(entry.host, 'prompt', css.codexPromptFrame);
    frame.dataset.prompt = presentation.prompt;
    const screen = entry.host.querySelector<HTMLElement>('.xterm-screen');
    const screenHeight = Number.parseFloat(screen?.style.height ?? '0');
    const cellHeight = entry.term.rows > 0 ? screenHeight / entry.term.rows : 0;
    if (cellHeight > 0) frame.style.height = `${cellHeight}px`;
    else frame.style.removeProperty('height');
  }

  if (presentation.pager) {
    const mask = codexLayer(entry.host, 'pager', css.codexPagerMask);
    mask.textContent = presentation.pager.text;
    mask.dataset.offset = String(presentation.pager.offset);
    mask.style.setProperty('--codex-pager-chars', String(presentation.pager.text.length));
  }
}

/** Remove an unsupported free-form Claude rule label from the DOM renderer.
 *
 * The terminal buffer remains byte-for-byte untouched. The opening rule is
 * changed only after the scanner has proved that exact frame, using the same
 * policy that decides whether a rule label may become an app-owned badge.
 * Render upkeep reapplies this mask independently of the scan cadence. */
export function maskProvenRuleLabel(host: HTMLElement, reading: ChromeScan): boolean {
  const label = reading.ruleLabel?.trim() || null;
  if (!label || !ruleWasRead(reading)) return false;
  if (ruleMarkPolicy(null, label).mark !== null) return false;
  const rows = Array.from(host.querySelectorAll<HTMLElement>('.xterm-rows > div')).reverse();
  const row = rows.find((candidate) => {
    const text = candidate.textContent ?? '';
    return isRule(text.trim()) && text.lastIndexOf(label) >= 0;
  });
  if (!row) return false;
  const text = row.textContent ?? '';
  let start = text.lastIndexOf(label);
  while (start > 0 && /\s/.test(text[start - 1])) start -= 1;
  const end = text.length;
  const showText = host.ownerDocument.defaultView?.NodeFilter.SHOW_TEXT ?? 4;
  const walker = host.ownerDocument.createTreeWalker(row, showText);
  let offset = 0;
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue ?? '';
    const nodeEnd = offset + value.length;
    const from = Math.max(start, offset);
    const to = Math.min(end, nodeEnd);
    if (from < to) {
      const localFrom = from - offset;
      const localTo = to - offset;
      node.nodeValue = value.slice(0, localFrom)
        + '─'.repeat(localTo - localFrom)
        + value.slice(localTo);
    }
    offset = nodeEnd;
    if (offset >= end) break;
    node = walker.nextNode();
  }
  return true;
}



export function armChromeScan(
  entry: ScanTarget,
  scan: ChromeScanner,
  onDockChange: () => void = () => applyVeil(entry, Date.now(), RESIZE_CAUSE.dockChange),
  identity?: ClaudeScanIdentity & { runtime: Runtime },
): () => void {
  let last = 0;
  let timer = 0;
  let background = 0;
  let renderSeq = 0;
  let paintWake: number | null = null;
  /** When the unproven lead last scanned. Its own clock, so the lead cannot
   *  starve the trailing edge or be starved by it. */
  let leadAt = 0;
  let pagerCancelSent: string | null = null;
  // History primes a new PTY; it cannot undo a later dialog or copy clear.
  let historyPrimed = paneScan(entry.ptyId) !== null;
  let historyRevision = 0;
  let historyCache: { buffer: unknown; key: string; footer: ReturnType<typeof claudeHistoryReadings> } | null = null;
  // Parsed output includes in-place rewrites that leave length and tail intact.
  const parsedHistory = entry.term.onWriteParsed?.(() => { historyRevision += 1; });
  const scanNow = () => {
    if (!entry.ptyId) return;
    const lines = viewportLines(entry.term);
    if (lines === null) return;
    /* The pane's width travels with the rows: it is the geometry the wrap
     * join's position fallback corroborates a continuation against. So does the
     * displacement, and for a reason of the same kind: those rows are blank
     * ground THIS APP pushed onto the bottom of the grid, so a reader anchored
     * to the last row is looking that far below the furniture until the remote
     * re-anchors. See `ScanGeometry.grownRows` for the loop that closes. */
    const geometry = {
      declaredClaude: identity?.runtime === 'Claude Code',
      cursor: caretCell(entry.term),
      cols: entry.term.cols,
      grownRows: displacedRows(entry),
      screen: onAltScreen(entry.term) ? 'alternate' as const : 'normal' as const,
      /* Set only by onPtyExit on a real PaneTerm. Screen text never writes it. */
      terminalExited: entry.exited != null,
      /* AND THE PROOF FOR A RUN THAT ENDED BEFORE THIS APP OPENED, which is the
       * exit no PTY event can witness. `armRuntimeExit` asks the lane host at
       * attach what is running in the pane; `ended` is the only state that sets
       * this, so every absence leaves the pane exactly as raw as it is today.
       * See lib/runtimeExit. */
      runtimeExited: paneRuntimeExit(entry.ptyId).kind === 'ended',
    };
    const reading = scan(lines, geometry);
    /* THE SCREEN OUTRANKS THE RECEIPT. A pane whose Codex comes back after the
     * attach proves itself live on its own grid, and this retires the receipt so
     * no surface goes on saying the run ended. A no-op on every other pane. */
    if (codexRunning(reading)) noteRuntimeLive(entry.ptyId);
    maskProvenRuleLabel(entry.host, reading);
    syncCodexPresentation(entry, reading);
    const pager = codexPagerAtBottom(reading);
    if (pager === null) {
      pagerCancelSent = null;
    } else if (pagerCancelSent !== pager) {
      /* Offset zero is the live bottom, not a history position. `q` cancels
       * both copy-mode key tables on this estate and restores the active Codex
       * prompt. A nonzero pager is not classified by the scanner, so wheel
       * history remains in the hand. */
      pagerCancelSent = pager;
      entry.term.input('q');
    }
    const coldHistory = !historyPrimed;
    historyPrimed ||= Boolean(reading.cliInput || reading.actionable || reading.copyMode
      || geometry.terminalExited || geometry.runtimeExited);
    let published = reading;
    const previous = paneScan(entry.ptyId);
    const clippedStatus = reading.statusline?.trimEnd().endsWith('\u2026') === true;
    const sameHeader = (status: string | null | undefined) => !reading.statusline || !status
      || reading.statusline.split('│').slice(0, 2).join('│') === status.split('│').slice(0, 2).join('│');
    const heldStatus = sameHeader(previous?.statusline) && previous?.statusline?.trimEnd().endsWith('\u2026') === false
      ? previous.statusline : null;
    if (geometry.declaredClaude && clippedStatus && heldStatus) {
      published = { ...reading, statusline: heldStatus };
    }
    if (coldHistory && geometry.declaredClaude && !geometry.terminalExited && !geometry.runtimeExited
      && !reading.actionable && !reading.copyMode
      && ((!reading.mode && !previous?.mode)
        || ((!reading.statusline || clippedStatus) && !heldStatus))) {
      const buffers = entry.term.buffer as {
        normal?: { length: number; getLine(index: number): {
          translateToString(trim: boolean): string; isWrapped?: boolean;
        } | undefined };
      } | undefined;
      const buffer = buffers?.normal;
      if (buffer && buffer.length > 0) {
        const tail = buffer.getLine(buffer.length - 1);
        const key = JSON.stringify([historyRevision, entry.term.cols, buffer.length,
          tail?.translateToString(false), tail?.isWrapped]);
        if (historyCache?.buffer !== buffer || historyCache.key !== key) {
          const history: ChromeRow[] = [];
          for (let row = 0; row < buffer.length; row += 1) {
            const line = buffer.getLine(row);
            history.push({ text: line?.translateToString(buffer.getLine(row + 1)?.isWrapped !== true) ?? '',
              wrapped: line?.isWrapped === true });
          }
          historyCache = { buffer, key, footer: claudeHistoryReadings(history, entry.term.cols ?? 0) };
        }
        const footer = { ...historyCache.footer };
        // An explicit clipped row can keep a complete snapshot of this account
        // and model. A newly named account or model must replace that snapshot.
        if (!sameHeader(footer.statusline)) {
          footer.mode = null;
          footer.statusline = null;
        }
        published = { ...reading, mode: reading.mode ?? previous?.mode ?? footer.mode,
          statusline: clippedStatus
            ? heldStatus ?? footer.statusline ?? reading.statusline
            : reading.statusline ?? previous?.statusline ?? footer.statusline };
      }
    }
    publishScan(entry.ptyId, published);
    /* Complete effort and sign-in controls through their guarded scan seam.
     * Model changes use the estate command and never arm this driver. */
    const viewport = lines.map((l) => (typeof l === 'string' ? l : l.text));
    const pickStep = runModelPick(entry.ptyId, viewport, Date.now());
    if (pickStep.key) entry.term.input(pickStep.key);
    /* THE EFFORT PICK'S OWN TICK (lib/effortTyped): the read before it types,
     * the CLI's own reading after, and the one digit that answers the CLI's
     * question about this pick's own level. */
    const effortKey = runEffortTick(entry.ptyId, viewport);
    if (effortKey) entry.term.input(effortKey);
    if (pickStep.fault) reportFailure('The model pick stopped.', pickStep.fault);
    applyVeil(entry, Date.now(), RESIZE_CAUSE.veilScan);
    if (identity?.runtime === 'Claude Code'
      && (!reading.cliInput || !reading.mode?.trim() || !reading.statusline?.trim())) {
      noteClaudeScanMiss(identity.paneId, () => {
        const buf = entry.term.buffer?.active as {
          cursorX?: number; cursorY?: number; baseY?: number; viewportY?: number;
        } | undefined;
        return {
          kind: reading.cliInput ? 'reading-missing' : 'box-missing',
          paneId: identity.paneId, lane: identity.lane, ptyId: entry.ptyId,
          cols: entry.term.cols ?? 0, rows: entry.term.rows,
          cursor: { x: buf?.cursorX ?? null, y: buf?.cursorY ?? null,
            baseY: buf?.baseY ?? null, viewportY: buf?.viewportY ?? null },
          crop: { tailRows: entry.veilTail ?? 0, appliedRows: entry.veilRows,
            hiddenRows: entry.veilHiddenRows ?? 0,
            shift: entry.host.style.getPropertyValue('--veil-shift') },
          lines, geometry, reading,
        };
      });
    }
    /* THE CLOCKED RE-READ. A display candidate is checked at scan cadence. A
     * crop refusal or held shrink is checked at the refusal deadline, so a
     * quiet far side can re-prove the grid without waiting for another render.
     * One timer slot keeps these reads from stacking with the render debounce. */
    const displayPending = holdPending(entry.ptyId);
    const cropPending = entry.claim !== null
      && !scanActionable(reading)
      && (entry.veilHeld === true
        || (reading.rows === 0 && (entry.veilTail ?? 0) > 0));
    if (!timer && (displayPending || cropPending)) {
      timer = window.setTimeout(() => {
        timer = 0;
        last = Date.now();
        scanNow();
      }, displayPending ? SCAN_INTERVAL_MS : REFUSAL_HOLD_MS);
    }
  };
  const remask = () => meterSpan('remask', () => {
    const reading = entry.ptyId ? paneScan(entry.ptyId) : null;
    if (reading) maskProvenRuleLabel(entry.host, reading);
  });
  // DOM focus and blur redraws bypass xterm's onRender. Observe their row
  // mutations before browser paint, including a renderer opened after this arm.
  const rowObserver = new MutationObserver(() => remask());
  rowObserver.observe(entry.host, { childList: true, characterData: true, subtree: true });
  const rendered = entry.term.onRender(() => {
    remask();
    renderSeq += 1;
    // Presentation follows every paint without changing the scanner cadence.
    if (entry.claim && hiddenClaudeInput(entry)) {
      paintHiddenInput(entry);
    }
    const now = Date.now();
    const currentScan = entry.ptyId ? paneScan(entry.ptyId) : null;
    const frameRows = chromeVeilOn() && onAltScreen(entry.term)
      ? frameBottomRows(entry, currentScan, now)
      : null;
    if (frameRows !== null && frameRows !== entry.veilRows) {
      applyVeil(entry, now, RESIZE_CAUSE.veilScan);
    }
    if (now - last < SCAN_INTERVAL_MS) {
      

      const unproven = (entry.veilTail ?? 0) === 0
        && ((entry.ptyId ? paneScan(entry.ptyId)?.rows : 0) ?? 0) === 0
        && !holdPending(entry.ptyId);
      if (unproven && now - leadAt >= SCAN_INTERVAL_MS) {
        leadAt = now;
        scanNow();
        return;
      }
      

      const settling = entry.lock.lastResize !== 0
        && now - entry.lock.lastResize < REFUSAL_HOLD_MS;
      if (settling) {
        leadAt = now;
        scanNow();
        return;
      }
      /* OUTPUT REDRAWS READ THEIR OWN FRAMES. The PTY data seam stamps before
       * xterm writes, so the render caused by that chunk is scanned in this
       * task and cannot sit behind the trailing debounce. Once a zero tail or
       * absent composer arms the bounded output watch, every follow-up render
       * is read until a complete footer returns or the watch expires. */
      const outputting = (entry.outputAt ?? 0) !== 0
        && now - (entry.outputAt ?? 0) < REFUSAL_HOLD_MS;
      if (outputting || outputWatchLive(entry, now)) {
        leadAt = now;
        scanNow();
        return;
      }
      /* THE TYPE ECHO WATCH READS EVERY RENDER (TYPEFLASH, punch list item
       * 8: "even just typing, putting a message in... Status bar glitches
       * on"). Reproduced with scripts/typehunt-bench.mjs: outside any
       * resize window, a typing-driven repaint passes through the TUI's
       * footer-less frame - composer on the grid's last rows, statusline
       * not yet redrawn - and a scan landing there is a lawful whole proof
       * with a zero tail, so the crop honestly lifts. The frame that
       * paints the furniture back then sat behind the trailing debounce
       * and the statusline stood raw for up to a full scan interval,
       * 39 to 56 sampled frames across a 12 keystroke burst on the bench.
       *
       * `typeSettleAt` is stamped by `paintVeil` at that exact
       * displacement and nowhere broader - the typed-echo horizon is what
       * separates this from a blanket extension of the resize window, and
       * the watch's four ends are stated on the field. While it runs,
       * every render is scanned in its own tick, so the furniture frame is
       * cropped in the same pass that drew it. Every reading still lands
       * by its own law, exactly as the resize settle above. */
      const reExposing = (entry.typeSettleAt ?? 0) !== 0
        && now - (entry.typeSettleAt ?? 0) < REFUSAL_HOLD_MS;
      if (reExposing) {
        leadAt = now;
        scanNow();
        return;
      }
      

      const typing = (entry.typedAt ?? 0) !== 0
        && now - (entry.typedAt ?? 0) < REFUSAL_HOLD_MS;
      if (typing) {
        leadAt = now;
        scanNow();
        return;
      }
      // Trailing edge, so the LAST frame of a burst is always scanned - a
      // leading-edge-only debounce reads the grid mid-redraw and misses
      // whatever the burst was drawing.
      if (!timer) {
        timer = window.setTimeout(() => {
          timer = 0;
          last = Date.now();
          scanNow();
        }, SCAN_INTERVAL_MS);
      }
      return;
    }
    /* THE TRAILING TIMER IS CANCELLED BY THE SCAN THAT OVERTAKES IT, or the
     * debounce does not hold. A render at t+100ms schedules a scan for t+350ms;
     * a render at t+260ms is past the interval and scans at once - and the
     * pending timer then fired 90ms later, a second read inside one interval,
     * for as long as the redraw burst lasted. */
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    last = now;
    scanNow();
  });
  const scanAfterWrite = () => {
    /* A PANE NO FRAME HOLDS READS ONCE PER BURST (`HIDDEN_SCAN_MS`), on the trailing edge. The timer is the render
     * path's own, so the frame that shows the pane again (`scanShown`) cancels it and reads at once. A pane holding his
     * words keeps every read, as on the beat (lib/backgroundCadence), and so does a pane whose screen is asking, so
     * the rail lets go of a question the moment it is answered. A pane on his screen reads every write, as before. */
    if (entry.claim === null && !paneHoldsHisDelivery(entry.ptyId) && !scanActionable(paneScan(entry.ptyId))) {
      if (!timer) {
        timer = window.setTimeout(() => {
          timer = 0;
          last = Date.now();
          scanNow();
        }, HIDDEN_SCAN_MS);
      }
      return;
    }
    const seen = renderSeq;
    scanNow();
    if (!entry.claim || typeof entry.term.refresh !== 'function'
      || typeof window.requestAnimationFrame !== 'function') return;
    if (paintWake !== null) window.cancelAnimationFrame(paintWake);
    paintWake = window.requestAnimationFrame(() => {
      paintWake = null;
      if (entry.claim && renderSeq === seen && entry.term.rows > 0) {
        entry.term.refresh?.(0, entry.term.rows - 1);
      }
    });
  };
  entry.scanAfterWrite = scanAfterWrite;
  /* A completed picker may already be static when the delivery promise arms
   * its plan. Read that painted frame now rather than waiting for another
   * terminal render that the dialog has no reason to produce. The pty filter
   * keeps every neighbouring lane out, and teardown removes the listener. */
  const offPickArm = onModelPickArmed((ptyId) => {
    if (ptyId === entry.ptyId) scanNow();
  });
  /* The dock callback is supplied by the production arm as a fit of the frame
   * followed by its veil pass. The default keeps the narrow scanner fixture
   * useful, while every bound pane moves its grid and clip in the same tick. */
  const offDock = onDockTop(onDockChange);
  /* A covered grid's veil pass waits for the paint, once for however many changes came first (lib/coveredGrid, silk
   * build S2): see `armVeilUpkeep`'s dock pass. */
  let laterVeil: (() => void) | null = null;
  const offVeilChange = onVeilChange(() => {
    if (entry.leaving) return;
    if (entry.claim && gridCovered(entry.host.parentElement)) {
      laterVeil ??= afterPaint(() => {
        laterVeil = null;
        applyVeil(entry, Date.now(), RESIZE_CAUSE.veilChange);
      });
      return;
    }
    applyVeil(entry, Date.now(), RESIZE_CAUSE.veilChange);
  });
  const offVeil = (): void => {
    laterVeil?.();
    laterVeil = null;
    offVeilChange();
  };
  // Settings and the strip both change this preference without terminal output.
  const offComposer = useStore.subscribe((state, previous) => {
    if (state.composerField !== previous.composerField) {
      setCliInputHidden(entry.ptyId, true);
      applyVeil(entry, Date.now(), RESIZE_CAUSE.veilChange);
    }
  });
  /* AND THE ATTACH-TIME PROOF RE-READS THE SAME GRID, because the answer comes
   * back from an ssh and this scanner is render driven. A finished run's pane
   * may never render again - the process that was drawing it is gone - so
   * without this the receipt would land with no frame to carry it and the calm
   * cover would wait for output that is not coming. It re-scans rather than
   * re-veils: the proof changes what the SCANNER may prove, which `applyVeil`
   * alone cannot see. The store publishes only when an answer moves, and the
   * retirement inside `scanNow` cannot loop, because a pane with no published
   * state is left untouched. */
  const offRuntime = onRuntimeExitChange(() => scanNow());
  scanNow();
  /* THE OPENING READ COUNTS AS A READ. Without this `last` is still 0 when the
   * first render arrives, so the pane's very first frame is read twice back to
   * back and the four-a-second bound this function claims is false for exactly
   * one interval - the interval in which a lane paints its whole screen. */
  last = Date.now();
  

  background = window.setInterval(() => {
    if (timer || document.hidden) return;
    const holds = paneHoldsHisDelivery(entry.ptyId);
    if (!holds && entry.claim === null) return;
    if (!holds && !backgroundAllows(last, BACKGROUND_SCAN_MS, Date.now(), 'local')) return;
    last = Date.now();
    scanNow();
  }, BACKGROUND_SCAN_MS);
  const scanShown = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    last = Date.now();
    scanNow();
  };
  entry.scanShown = scanShown;
  const offReturn = onBackgroundEnd(() => {
    if (entry.claim !== null) scanShown();
  });
  return () => {
    offReturn();
    if (entry.scanShown === scanShown) entry.scanShown = undefined;
    delete entry.host.dataset[CODEX_TRANSCRIPT_REVEAL];
    clearCodexPresentation(entry.host);
    if (entry.scanAfterWrite === scanAfterWrite) entry.scanAfterWrite = undefined;
    rendered.dispose();
    parsedHistory?.dispose();
    rowObserver.disconnect();
    offPickArm();
    offRuntime();
    offDock();
    offVeil();
    offComposer();
    /* Whatever pick plan was standing on this pane dies with its scanner: a
     * plan cannot act without scans, but an armed one surviving a rebind
     * would be a stale intention waiting for a new terminal. */
    clearModelPick(entry.ptyId);
    clearEffortCommand(entry.ptyId);
    if (timer) window.clearTimeout(timer);
    if (background) window.clearInterval(background);
    if (paintWake !== null) window.cancelAnimationFrame(paintWake);
    if (typeof window !== 'undefined') {
      // The damper's wake-up goes with the scan that armed it: a timer that
      // outlives the pane would re-run the veil over a torn-down terminal.
      window.clearTimeout(entry.lockTimer);
      entry.lockTimer = 0;
    }
  };
}

/**
 * KEEP THIS PANE'S VEIL UP TO DATE, on whichever kind of pane it is. Teardown.
 *
 * THE CHROME SCAN, on every runtime this app has MEASURED a bottom for. The
 * scan's own rails keep it honest about WHAT it hides; the gate keeps it honest
 * about WHERE it looks - a shell lane draws a bottom nobody has measured and
 * gets no scan at all rather than a scan that happens to miss. It used to be
 * `spec.runtime === 'Claude Code'` with `scanChrome` written into
 * `armChromeScan`, which is what left the Auditor's Codex lane with no read:
 * "currently auditor is not giving a read so fix that".
 *
 * AND A SHELL LANE HIDES NOTHING AND STILL HAS A CARD TO CLOSE. The dock
 * subscription that re-runs the veil lives inside `armChromeScan`, because for a
 * scanned pane the dock is the clip's clamp - but the card's bottom edge is
 * closed against the dock on EVERY pane (see `paintCardEdge`), and the
 * composer's band changes height whenever the operator's draft grows. Without
 * the else branch a shell lane's card keeps the edge it was last fitted at and
 * drifts under the band.
 *
 * ONE FUNCTION RATHER THAN TWO BRANCHES IN THE SPAWN, and that is what makes it
 * pinnable at all: the shell subscription sat inline in `runSpawn`, which no
 * test drives, so deleting it left the suite green. Here both branches are
 * production behaviour a test can reach, on the same seam `armChromeScan` is
 * already exported for.
 */
export function armVeilUpkeep(
  entry: ScanTarget,
  runtime: Runtime,
  onDockChange: () => void = () => applyVeil(entry, Date.now(), RESIZE_CAUSE.dockChange),
  identity: ClaudeScanIdentity = { paneId: entry.ptyId, lane: entry.ptyId },
): () => void {
  const scanner = chromeScanner(runtime);
  /* Recorded beside the arm, from the same answer: a pane with a scanner is a
   * pane that can be wearing upstream furniture at the foot of its grid, and
   * that is the whole of what makes a too-short pane refuse to draw one (see
   * `rowVeil`'s `chromeScanned`). A shell lane is left exactly as it was. */
  entry.chromeScanned = scanner !== null;
  /* THE BIRTH WINDOW OPENS WITH THE ARM (SPLITVEIL), and only on a pane that
   * has never had one: absent means never opened, 0 means spent, and only
   * the first arm of a scanned pane moves absent to a clock. A reattached
   * pane whose stored scan already proves spends the window on the first
   * paint pass, so it dresses for no tick at all. */
  if (scanner !== null && entry.veilBornAt === undefined) {
    entry.veilBornAt = Date.now();
  }
  

  entry.gridFloor = gridFloorRows(runtime);
  /* AND WHETHER THIS TUI'S TAIL BOUNDARY IS A RULE THE PAINT CAN READ, recorded
   * beside the other two answers this function takes off the declared runtime
   * and for the same reason: `paintVeil` runs on panes of every runtime and has
   * no way to ask. See `ruleAnchoredFor` for why the Claude closing rule is a
   * landmark and the Codex blank separator is not. */
  entry.ruleAnchored = ruleAnchoredFor(runtime);
  /* The subscription belongs to the terminal and survives while its host is
   * parked. Only a current claim identifies a frame whose box can be measured;
   * fitting the parking lot would resize a hidden PTY to unrelated geometry.
   * A GRID UNDER THE CHAT'S COVER IS MEASURED AFTER THE PAINT (silk build S2, lib/coveredGrid): a press on another lane
   * moves the dock in its own task, and the pane being left still holds its claim until its effects let go, so its veil
   * read the dock's box and the pane's own inside the press frame (the press frame test's forced layout list). Under the
   * cover nothing of the grid is on screen, so the pass waits for the paint, once for however many moves came first. */
  let laterDock: (() => void) | null = null;
  const onBoundDockChange = (): void => {
    if (!entry.claim) return;
    /* And a pane being taken down still holds its claim until its frame's effects let it go, after the cover's own mark
     * has come off: there is nothing to measure (`leaving`; the next bind measures afresh). */
    if (entry.leaving) return;
    if (gridCovered(entry.host.parentElement)) {
      laterDock ??= afterPaint(() => {
        laterDock = null;
        if (entry.claim) onDockChange();
      });
      return;
    }
    onDockChange();
  };
  const off = scanner
    ? armChromeScan(entry, scanner, onBoundDockChange, { ...identity, runtime })
    : onDockTop(onBoundDockChange);
  return () => {
    laterDock?.();
    laterDock = null;
    off();
  };
}

/** What `armImagePaste` needs of a pane: somewhere to listen, and the same one
 *  entry point for synthesised input `paneKeyEvent` uses, so a pasted path is
 *  typed through `paneDataHandler`'s gate like every other byte. */
export interface PastePane {
  host: HTMLElement;
  term: { input(data: string, wasUserInput?: boolean): void };
}



export function armImagePaste(entry: PastePane, route: PasteRoute = {}): () => void {
  let active = true;
  const onPaste = (ev: Event): void => {
    const e = ev as ClipboardEvent;
    const plan = planPaste(e.clipboardData);
    if (plan.kind === 'text') return;
    if (plan.kind === 'mixed') {
      reportFailure(
        'Pasted the clipboard text. The image was not added.',
        'Paste the image by itself when you want its saved path in the terminal.',
      );
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    void savePastedImage(plan.blob, plan.mime, new Date(), route)
      /* The trailing space is CMUX's too, and it is not cosmetic: the operator
       * carries on typing after the path, and a prompt that ran the next word
       * into the file name would name a file nothing can open. */
      .then((path) => { if (active) entry.term.input(`${path} `); })
      .catch((err) => { if (active) reportFailure(pastedImageFailure(err)); });
  };
  entry.host.addEventListener('paste', onPaste, true);
  return () => { active = false; entry.host.removeEventListener('paste', onPaste, true); };
}

/**
 * A Finder drop types Mac paths through xterm's own input gate.
 *
 * The native window event never becomes a DOM drop in the packaged app, so
 * `nativeDrop.ts` owns both the hit test and the path joining law. This arm
 * only connects one live terminal entry to that law.
 */
export function armFileDrop(entry: PastePane, ptyId: string): () => void {
  const key = `terminal:${ptyId}`;
  entry.host.setAttribute(DROP_KEY_ATTR, key);
  const off = registerDropSurface({
    key,
    kind: 'paths',
    onOver: (over) => {
      if (over) entry.host.setAttribute('data-drop-over', 'true');
      else entry.host.removeAttribute('data-drop-over');
    },
    onPaths: (paths) => {
      const input = droppedPathsInput(paths);
      if (input) entry.term.input(input);
    },
  });
  return () => {
    off();
    entry.host.removeAttribute('data-drop-over');
    if (entry.host.getAttribute(DROP_KEY_ATTR) === key) {
      entry.host.removeAttribute(DROP_KEY_ATTR);
    }
  };
}




/** What the walk needs of a terminal, narrowed like `KeyPane` and `GatedPane`
 *  and for the same stated reason: the reading production makes is the reading
 *  a test drives, and a seam only a real xterm can reach is a seam nothing
 *  pins. A real `Terminal` satisfies this. */
export interface WalkTerm extends GridSource {
  cols: number;
  /** xterm's own public answer for DECCKM, so a synthesised arrow is spelled
   *  exactly as a typed one would have been in the same instant. Optional
   *  because a scripted terminal may not state it, and absent reads as the
   *  normal mode, which is the spelling every lane in this estate uses. */
  modes?: { applicationCursorKeysMode?: boolean };
  /** xterm's entry point for synthesised input: it raises `onData`, so what
   *  this types passes `paneDataHandler`'s gate exactly like a keystroke. */
  input(data: string, wasUserInput?: boolean): void;
}

/** The least of a pane the caret walk reads. A real `PaneTerm` satisfies it. */
export interface WalkPane {
  ptyId: string;
  host: HTMLElement;
  /** The runtime gate, `caretWalkFor`'s answer for this lane. */
  caretWalk: boolean;
  /** See `VeilTarget`: the rows the grid has moved since it was last read. A
   *  non-zero lag is what makes the scan's geometry stale, and the walk refuses
   *  on it rather than correcting it. */
  veilLag: number;
  term: WalkTerm;
}

/** The cells the prompt glyph and its separator occupy before the draft's own
 *  text: `❯` and one space. Measured off every capture in
 *  baton/.system-footer-captures, where the prompt row is `❯` then U+00A0 with
 *  an empty draft, and off the 274 column capture's echoed messages, where the
 *  same two cells stand before a long sentence. */
const PROMPT_CELLS = 2;

/** How far the pointer may travel between press and release and still be a
 *  CLICK. Anything further is a drag, which is a selection gesture and is left
 *  alone: holding option over a lane with mouse tracking on is also how the
 *  operator takes xterm's own selection back (see `terminalOwnsMouse`). */
const CLICK_SLOP_PX = 3;

/** Is this the one gesture that walks the caret? Option held, no other
 *  modifier, and the primary button: every other combination is somebody else's
 *  chord and keeps its meaning. */
function isOptionClick(e: MouseEvent): boolean {
  return e.button === 0 && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
}

/**
 * THE CARET'S OWN CELL, off xterm's buffer, or null when the terminal cannot
 * answer for it.
 *
 * The row arithmetic is `paintCaret`'s, to the character, because the two must
 * name the same cell: that function draws DMUX's caret at `baseY + cursorY -
 * viewportY`, and a walk that measured from a different row would move the
 * caret away from the bar the operator is looking at.
 *
 * A HIDDEN CURSOR IS AN UNKNOWN CARET. `cursorShown` is the same pair xterm's
 * renderer ANDs together to decide whether to draw a cursor at all, and it is
 * what `paintCaret` already gates on; a pane that is drawing no caret is a pane
 * whose caret cell the operator cannot see, and section 6 refuses exactly that
 * case. Unreadable stays `true` there, which is the fail-open a cosmetic paint
 * wants; here the rest of the rails carry the fail-closed side.
 */
export function caretCell(term: GridSource): DraftCell | null {
  try {
    const buf = term.buffer?.active as {
      baseY?: number; viewportY?: number; cursorX?: number; cursorY?: number;
    } | undefined;
    if (!buf) return null;
    const nums = [buf.baseY, buf.viewportY, buf.cursorX, buf.cursorY];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    if (!cursorShown(term as unknown as Terminal)) return null;
    const row = (buf.baseY ?? 0) + (buf.cursorY ?? 0) - (buf.viewportY ?? 0);
    const col = buf.cursorX ?? 0;
    if (row < 0 || row >= term.rows || col < 0) return null;
    return { row, col };
  } catch {
    // A terminal disposed between the press and the release answers nothing,
    // and nothing is the refusal.
    return null;
  }
}

/**
 * THE CLICKED CELL, mapped through the anchor's own geometry.
 *
 * THE GRID HANGS FROM THE LINE. `.xterm` is absolutely positioned against the
 * host box's bottom edge and slid down by `--veil-shift` (see section 5.1 and
 * TerminalPane.module.css), so the grid's own bottom edge is the host's bottom
 * plus the slide, and a row's distance from it is what places it. A
 * top-anchored map would be wrong by the whole slide on every proven pane,
 * which on a six row tail is six rows of error.
 *
 * THE CELL IS THE ONE THE CARET IS DRAWN ON. `.xterm-screen`'s own
 * `style.width` and `style.height` over the grid's columns and rows is the
 * measurement `paintCaret` places DMUX's caret with and the measurement
 * `rowVeil` computes the slide from, so this map is the inverse of the paint
 * rather than a second opinion about the same pixels.
 *
 * Null for a point outside the grid, which includes the ground under the line
 * and anything above the grid's first row.
 */
export function clickCell(pane: WalkPane, at: { x: number; y: number }): DraftCell | null {
  const screen = pane.host.querySelector<HTMLElement>('.xterm-screen');
  if (!screen) return null;
  const boxW = parseFloat(screen.style.width);
  const boxH = parseFloat(screen.style.height);
  const { cols, rows } = pane.term;
  if (!(boxW > 0) || !(boxH > 0) || !(cols > 0) || !(rows > 0)) return null;
  const box = pane.host.getBoundingClientRect();
  const scale = viewerScale(pane.host);
  const shift = (parseFloat(pane.host.style.getPropertyValue('--veil-shift')) || 0) * scale;
  const row = rows - 1 - Math.floor(((box.bottom + shift) - at.y) / (boxH * scale / rows));
  const col = Math.floor((at.x - box.left) / (boxW * scale / cols));
  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  if (row < 0 || row >= rows || col < 0 || col >= cols) return null;
  return { row, col };
}

/**
 * THE DRAFT REGION, as the scan's geometry knows it, or null when there is no
 * region this app has proven.
 *
 * `ChromeScan.rows` is the distance from the composer's OPENING rule to the
 * grid's bottom and `tailRows` the distance from below its CLOSING rule, both
 * measured off a window that always ends on the grid's last row (see
 * `scanChrome`). So the two rules stand at `rows - scan.rows` and
 * `rows - scan.tailRows - 1`, and the draft is what lies between them: the
 * prompt row and whatever rows the draft has wrapped onto. The rules themselves
 * are not in it, the conversation above is not in it, and the tail below is not
 * in it.
 *
 * THE FULLY PROVEN SCAN AND NO OTHER. `reason` must be null: a `partial-tail`
 * scan reports a crop that starts at a stray row rather than at the opening
 * rule, so its `rows` names no rule at all, and every other reason is a screen
 * whose structure was refused. This is the same "is the whole structure proven"
 * question the clip asks, asked the same way.
 *
 * THAT LINE IS LOAD-BEARING, and since caret round one it is mutation-proven
 * rather than argued: `ChromeScan` permits a non-null reason beside plausible
 * numeric fields, `publishScan` accepts the pairing, and the region arithmetic
 * cannot refuse it - today's scanner never emits it, which is exactly why the
 * guard exists. Deleting the reason conjunct reddens `refuses a non-null scan
 * reason even when its numeric region is plausible` in
 * tests/caretClick.test.ts, and that is a check a reader can run rather than
 * take on trust.
 *
 * AND A STALE GEOMETRY IS REFUSED RATHER THAN CORRECTED. `veilLag` is how far
 * the grid has moved since the scan that measured these distances; the clip
 * spends it as arithmetic because it must paint every frame, and this has no
 * such duty. A click inside that window - a resize and the next scan, at most
 * one scan interval - types nothing, and the pane heals itself on the next
 * read.
 */
export function draftGeometry(pane: WalkPane): DraftGeometry | null {
  if (!pane.caretWalk) return null;
  if (pane.veilLag !== 0) return null;
  const scan = pane.ptyId ? paneScan(pane.ptyId) : null;
  if (!scan || scan.reason !== null || scan.rows <= 0) return null;
  const { rows, cols } = pane.term;
  const firstRow = rows - scan.rows + 1;
  const lastRow = rows - scan.tailRows - 2;
  if (firstRow < 1 || lastRow < firstRow || lastRow > rows - 2) return null;
  const lines = viewportLines(pane.term);
  if (!lines || lines.length !== rows) return null;
  /* THE PROMPT ROW IS READ, not assumed: the walk needs the column the draft's
   * text starts at, and the only evidence for it on screen is where the prompt
   * glyph stands. It is proven with `lib/chrome`'s own `isPrompt`, so the walk
   * and the scan can never disagree about which glyph opens a composer. */
  const promptRow = lines[firstRow].text;
  const glyph = promptRow.search(/\S/);
  if (glyph < 0 || !isPrompt(promptRow.slice(glyph))) return null;
  const textLeft = glyph + PROMPT_CELLS;
  if (!(cols > textLeft)) return null;
  return {
    firstRow,
    lastRow,
    cols,
    textLeft,
    /* The terminal's OWN wrap flag per draft row, read through the same
     * `viewportLines` the scanner reads: a row the terminal wrapped starts at
     * column 0, a row the TUI drew starts at `textLeft`. See `DraftGeometry`. */
    wrapped: lines.slice(firstRow, lastRow + 1).map((l) => l.wrapped),
  };
}

/** The least of a buffer line the walk's text reader needs. A real xterm
 *  `IBufferLine` satisfies both members; a scripted terminal may omit
 *  `getCell`, which only costs the wide-glyph snap below. */
type WalkLine = {
  translateToString(trim: boolean, start?: number, end?: number): string;
  getCell?: (col: number) => { getWidth(): number } | undefined;
};

/** A cell pulled onto the START of the glyph it landed in. The trailing cell
 *  of a wide glyph answers width 0 in xterm's buffer, and a range cut there
 *  splits the glyph; one column left is its start. Fail-open when the buffer
 *  cannot answer widths (a scripted terminal), because the snap refines a
 *  proven cell rather than guarding anything. */
function snapToGlyphStart(term: WalkTerm, g: DraftGeometry, cell: DraftCell): DraftCell {
  try {
    const line = (term.buffer?.active as { getLine?: (y: number) => WalkLine | undefined })
      ?.getLine?.(cell.row);
    if (line?.getCell?.(cell.col)?.getWidth() === 0) {
      return draftClamp(g, { row: cell.row, col: cell.col - 1 }) ?? cell;
    }
  } catch {
    // A terminal that cannot answer keeps the cell it proved.
  }
  return cell;
}

/**
 * THE DRAFT TEXT BETWEEN TWO PROVEN CELLS, `a` before `b`, read off the
 * buffer's own bytes, because the movement count is taken over this string.
 *
 * ONE LOGICAL LINE ONLY. `planCaretWalk` has already refused any pair that
 * crosses a TUI-drawn line break (`sameLogicalLine`, and the reason is on
 * that function: a drawn line's true end is unprovable through tmux), so
 * every row from `a` to `b` here is one line of the draft joined by hard
 * wraps, and a hard-wrapped row is FULL: its cells are all text and none of
 * them is blank grid. The one exception is the FINAL segment: when `b` sits
 * right of the line's typed text on its last row (nothing but blank stands
 * from `b` to the row's end), the blank run is trimmed, which can only stop
 * the caret EARLY on the SAME line, never carry it off it. When text DOES
 * stand at or after `b`, every space before it is interior draft and is
 * spent like any other grapheme.
 *
 * Null when the buffer cannot hand the rows over, which the caller treats as
 * "count cells instead" rather than as a refusal: the region is already
 * proven, and on one hard-wrapped line cells never under-shoot the editor's
 * own count.
 */
function draftTextBetween(
  term: WalkTerm, g: DraftGeometry, a: DraftCell, b: DraftCell,
): string | null {
  try {
    const buf = term.buffer?.active as
      { getLine?: (y: number) => WalkLine | undefined } | undefined;
    if (!buf?.getLine) return null;
    let out = '';
    for (let r = a.row; r <= b.row; r += 1) {
      const span = draftSpan(g, r);
      const line = buf.getLine(r);
      if (!span || !line) return null;
      const start = r === a.row ? a.col : span.left;
      const end = r === b.row ? b.col : span.right;
      const seg = end > start ? line.translateToString(false, start, end) : '';
      if (r !== b.row) {
        out += seg;
      } else {
        const tail = b.col < span.right
          ? line.translateToString(false, b.col, span.right) : '';
        out += tail.trim() === '' ? seg.trimEnd() : seg;
      }
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The bytes one option-click types into this lane, and '' for every click that
 * is not a caret click.
 *
 * Exported so a test drives the PRODUCTION decision rather than a copy of it:
 * the three readings, their order and the refusal each one carries are the
 * claim being made.
 *
 * THE CELLS PROVE, THE TEXT COUNTS (caret round one, R1-P1). `caretWalkSteps`
 * still answers in cells, and it is still the region proof, the direction and
 * the cap; what is TYPED is one arrow per grapheme of the text between the two
 * cells, because that is the unit Claude Code's own Left and Right move by.
 */
export function planCaretWalk(pane: WalkPane, at: { x: number; y: number }): string {
  const geometry = draftGeometry(pane);
  if (!geometry) return '';
  const caretRaw = caretCell(pane.term);
  if (!caretRaw) return '';
  const targetRaw = clickCell(pane, at);
  if (!targetRaw) return '';
  const steps = caretWalkSteps(geometry, caretRaw, targetRaw);
  if (steps === null || steps === 0) return '';
  /* A DRAWN LINE BREAK REFUSES THE WALK (caret round two, R2-P1): the reason
   * is on sameLogicalLine itself. A click on another drawn line types
   * nothing; a click anywhere on the caret's own line, hard wraps included,
   * walks as ruled. */
  if (!sameLogicalLine(geometry, caretRaw.row, targetRaw.row)) return '';
  const caret = snapToGlyphStart(pane.term, geometry, draftClamp(geometry, caretRaw) ?? caretRaw);
  const target = snapToGlyphStart(pane.term, geometry, draftClamp(geometry, targetRaw) ?? targetRaw);
  const [a, b] = steps > 0 ? [caret, target] : [target, caret];
  const text = draftTextBetween(pane.term, geometry, a, b);
  const moves = text === null ? steps : (steps > 0 ? 1 : -1) * caretWalkMoves(text);
  return caretWalkKeys(
    moves,
    pane.term.modes?.applicationCursorKeysMode === true,
  );
}

/**
 * Wire the caret walk onto one pane. Returns the teardown.
 *
 * THE PRESS IS REMEMBERED AND THE RELEASE DECIDES, because a gesture is not a
 * click until it ends without having moved: an option-DRAG is a selection and
 * must stay one. The slop is `CLICK_SLOP_PX` in each axis, which is the hand's
 * own tremor rather than a cell.
 */
export function armCaretWalk(pane: WalkPane): () => void {
  let from: { x: number; y: number } | null = null;
  const onDown = (ev: Event): void => {
    const e = ev as MouseEvent;
    from = isOptionClick(e) ? { x: e.clientX, y: e.clientY } : null;
  };
  const onUp = (ev: Event): void => {
    const e = ev as MouseEvent;
    const start = from;
    from = null;
    if (!start || !isOptionClick(e)) return;
    if (Math.abs(e.clientX - start.x) > CLICK_SLOP_PX) return;
    if (Math.abs(e.clientY - start.y) > CLICK_SLOP_PX) return;
    const keys = planCaretWalk(pane, { x: e.clientX, y: e.clientY });
    // Nothing is typed for a refusal or for a click on the caret's own cell:
    // an empty write is still a write, and the transport has nothing to say.
    if (keys) pane.term.input(keys);
  };
  pane.host.addEventListener('mousedown', onDown);
  pane.host.addEventListener('mouseup', onUp);
  return () => {
    pane.host.removeEventListener('mousedown', onDown);
    pane.host.removeEventListener('mouseup', onUp);
  };
}




/** One clickable link as xterm is handed it: the matched text, the cells it
 *  covers, and what a click does. Ranges are 1-based and inclusive at both
 *  ends, which is xterm's own convention and not this file's. */
export interface TermLink {
  text: string;
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  activate: () => void;
}

/** The least of a terminal the path links read. A real `Terminal` satisfies
 *  it, and it is narrowed for the reason `WalkPane` is: the reading production
 *  makes is the reading a test drives. */
export interface LinkTerm {
  /** The grid's height, for placing the bottom block the scan measured from
   *  the grid's own last row. Absent is a terminal that cannot say, and no row
   *  is inert for that reason alone. */
  rows?: number;
  /** The grid's width, which is what makes the wrap-join arithmetic exact:
   *  every row a soft wrap split is exactly this many cells in the joined
   *  string. A real Terminal always has it; the fallback keeps a narrowed
   *  test double on the single-row behavior. */
  cols?: number;
  buffer: {
    active: {
      getLine(y: number): {
        translateToString(trim?: boolean): string;
        /** xterm's own word for "this row continues the row above". */
        isWrapped?: boolean;
      } | undefined;
      /** The caret's row inside the viewport, and the viewport's own offset
       *  into the buffer. Both are xterm's own fields, both optional here for
       *  the same reason `rows` is. */
      cursorY?: number;
      baseY?: number;
    };
  };
  registerLinkProvider?: (provider: {
    provideLinks(row: number, callback: (links: TermLink[] | undefined) => void): void;
  }) => { dispose(): void };
}

/** How many buffer rows one wrapped line may span before the scan gives up:
 *  a pathological group costs a missed link, never a stalled paint. Eight
 *  rows at eighty columns is a six-hundred-character line, which no path the
 *  estate writes approaches. */
const WRAP_JOIN_ROWS = 8;

/** The least of a pane the path links read. A real `PaneTerm` satisfies it. */
export interface LinkPane {
  /** The pane's PTY, which is what the scan of its screen is filed under.
   *  Absent or empty is a pane with no scan, where only the caret rule below
   *  can make a row inert. */
  ptyId?: string;
  /** Rows the grid has moved since that scan was taken. See `VeilTarget`. */
  veilLag?: number;
  term: LinkTerm;
}



export function linkInertRow(pane: LinkPane, bufferLineNumber: number): boolean {
  const buf = pane.term.buffer.active;
  const cursorY = buf.cursorY;
  const baseY = buf.baseY ?? 0;
  if (typeof cursorY === 'number' && cursorY + baseY + 1 === bufferLineNumber) return true;
  const scan = pane.ptyId ? paneScan(pane.ptyId) : null;
  if (!scan || scan.rows <= 0) return false;
  if ((pane.veilLag ?? 0) !== 0) return true;
  const rows = pane.term.rows;
  if (typeof rows !== 'number' || rows <= 0) return false;
  return bufferLineNumber - 1 >= rows - scan.rows;
}

export interface LinkRoots {
  /** The filesystem and folder this terminal was started in. The path is the
   *  declared fallback, and blank means there is none. */
  location: ReadableLocation;
  

  live?: () => Promise<FolderFetch>;
}

/** What a press on one matched token opens, once the folder is settled.
 *
 * ASYNC ONLY WHERE IT HAS TO BE. A token that already names its own place, and
 * a pane with no live reader, open in the same tick they always did. Only a
 * RELATIVE token on a lane that can be asked waits, and it waits for one ssh. */
function pressPath(text: string, opts: LinkRoots): void {
  const relative = !text.startsWith('/') && !text.startsWith('~');
  if (!relative || !opts.live) {
    const target = linkTarget(text, opts.location);
    if (target) openFromTerminal(target);
    return;
  }
  void pressRoot(opts.location.path, opts.live).then((root) => {
    const target = linkTarget(text, { ...opts.location, path: root });
    if (target) { openFromTerminal(target); return; }
    /* NO FOLDER FROM EITHER SIDE. The lane could not say where it stands and
     * nothing declares a folder for it, so there is no honest base. Said out
     * loud rather than guessed at: a path built on a guess opens the wrong
     * file with complete confidence. */
    reportFailure(
      'SIMUX could not tell which folder that path is in.',
      `${text} is a relative path, and the lane did not say where it is standing.`,
    );
  });
}

/** Is a link worth offering for this token at all? An absolute or home path
 *  names its own place. A relative one needs a base, and a pane that can ASK
 *  for one has a base even when nothing is declared. */
function linkOffered(text: string, opts: LinkRoots): boolean {
  if (linkTarget(text, opts.location) !== null) return true;
  return Boolean(opts.live);
}

/**
 * WHERE ONE SPAWN'S CLICKED PATHS RESOLVE, off the spec alone.
 *
 * `spec.host` is blank for Mac, while a remote shell carries the project host
 * or the blank fallback. A Mac shell uses its local `spec.cwd`. A LANE ASKS ITS
 * OWN PANE where it is standing and falls back to `spec.hostCwd`, the folder
 * its seat or its project declares.
 *
 * ONLY AN ATTACHED LANE CAN BE ASKED, and that is the whole of the condition: it
 * is a tmux session with a name, on a host this app knows, so there is a
 * question to put. A lane launched with free text runs something else entirely
 * and names no session; an estate shell and a Mac shell are not lanes at all.
 * Those keep exactly the roots they had.
 */
export function linkRootsFor(
  spec: SpawnSpec,
  ask: (host: string, lane: string) => Promise<FolderFetch> = fetchLaneFolder,
): LinkRoots {
  const attachedLane = spec.target === 'lane'
    && readLaunchTarget(spec.launch ?? '').kind !== 'free';
  const location: ReadableLocation = spec.target === 'mac'
    ? { kind: 'local', path: spec.cwd }
    : {
      kind: 'remote',
      host: spec.host,
      path: attachedLane ? spec.hostCwd : '',
    };
  return {
    location,
    ...(attachedLane && spec.workspace
      ? { live: () => ask(spec.host, spec.workspace) }
      : {}),
  };
}

/**
 * Wire path-clicking onto one pane's terminal. Returns the teardown.
 *
 * `opts` says where a relative path is relative to: see {@link LinkRoots}. The
 * live folder is asked at the press, the declared folder answers when it
 * cannot, and a token with neither is declined rather than guessed at.
 *
 * GUARDED, and the guard is the load-bearing part. Clickable paths are a
 * convenience; the attach is the product. This runs inside the spawn path, so
 * an xterm without the hook would otherwise throw where the only catch turns it
 * into "the attach failed to start", and the operator would lose a working lane
 * over a feature that only underlines text. That happened once, in the round
 * that added this.
 */
export function armPathLinks(entry: LinkPane, opts: LinkRoots): () => void {
  if (typeof entry.term.registerLinkProvider !== 'function') return () => undefined;
  const provider = entry.term.registerLinkProvider({
    provideLinks(bufferLineNumber, callback) {
      const buf = entry.term.buffer.active;
      

      if (linkInertRow(entry, bufferLineNumber)) { callback(undefined); return; }
      const line = buf.getLine(bufferLineNumber - 1);
      if (!line) { callback(undefined); return; }
      // `false`: trailing whitespace is kept, so a column offset in this string
      // is the same column the renderer drew, which is what the range needs.
      

      const cols = entry.term.cols ?? Number.MAX_SAFE_INTEGER;
      let first = bufferLineNumber;
      for (let back = 0; back < WRAP_JOIN_ROWS; back += 1) {
        const row = buf.getLine(first - 1);
        if (row?.isWrapped !== true) break;
        first -= 1;
      }
      let text = '';
      for (let ahead = 0; ahead < WRAP_JOIN_ROWS; ahead += 1) {
        const row = buf.getLine(first - 1 + ahead);
        if (!row) break;
        if (ahead > 0 && row.isWrapped !== true) break;
        text += row.translateToString(false);
      }

      const links = findPaths(text).flatMap((hit) => {
        // No base to resolve a relative path against, and no lane to ask for
        // one: the link is not offered at all rather than built from a guess
        // about the lane's cwd.
        if (!linkOffered(hit.text, opts)) return [];
        /* The joined offsets, mapped back onto the grid. Every row of a soft
         * wrap is exactly `cols` cells wide in the joined string, so the
         * arithmetic is exact; a hit is offered only from the rows it
         * touches, or every row of the group would stack the same link. */
        const sy = first + Math.floor(hit.start / cols);
        const ey = first + Math.floor((hit.end - 1) / cols);
        if (bufferLineNumber < sy || bufferLineNumber > ey) return [];
        return [{
          text: hit.text,
          // xterm's ranges are 1-based and inclusive at both ends.
          range: {
            start: { x: (hit.start % cols) + 1, y: sy },
            end: { x: ((hit.end - 1) % cols) + 1, y: ey },
          },
          /* THE FOLDER IS SETTLED AT THE PRESS AND NOT AT THE PAINT. A pane
           * paints its links on every scan; a press happens when the operator
           * means it, which is the only moment worth spending an ssh on and
           * the only moment whose answer is current. */
          activate: () => pressPath(hit.text, opts),
        }];
      });

      callback(links.length ? links : undefined);
    },
  });
  return () => provider.dispose();
}

/** What a click on a path in a terminal does. */
function openFromTerminal(target: LinkTarget): void {
  const { path } = target;
  // A URL in terminal output is not this provider's business, but a token that
  // slipped through would be a path read off the wrong machine.
  if (isWebUrl(path)) {
    void openExternal(path).catch(revealFailed('link'));
    return;
  }
  if (!docKind(path)) {
    /* Refused rather than handed to macOS when the file is on a lane host,
     * because macOS would open the Mac's copy of that path or nothing at all. A
     * Mac path is handed over, which is what the doc pane does with the same
     * shape, and it says which machine it means either way. */
    if (target.kind === 'local') {
      void openExternal(path).catch(revealFailed('link'));
      return;
    }
    reportFailure(
      'SIMUX has no reader for that file.',
      `${path} is on the lane host, so it cannot be handed to a Mac app either.`,
    );
    return;
  }
  const opened = useStore.getState().openDoc(target);
  if (!opened.ok) reportFailure('There was nowhere to open that file.', opened.detail);
}

/** Dispose every terminal whose PTY the estate no longer references. */
export function reapTerminals(keep: Set<string>): void {
  for (const [paneId, runtime] of RUNTIMES) {
    if (runtime.kind !== 'live' || keep.has(runtime.ptyId)) continue;
    disposeLive(paneId, runtime);
  }
}



export const CARET = {
  /** The measured design height, and the face it was measured on. Kept as the
   *  ratio of the two rather than a single constant because the operator can
   *  scale the terminal (11-16px) and the design's caret is a font metric: at
   *  any size it is this multiple of the em, exactly as a native caret is. */
  designHeight: 17.5,
  designFontSize: 13,
  /** The design is 1 CSS px. The operator asked for a fatter one in the same
   *  breath as the height complaint - "it can be fat but it's too tall... I
   *  actually like it a little bit fatter" - so the height is held to the
   *  design and the width is his: 2px, which is also exactly 4 device px on a
   *  2x display and therefore lands on whole pixels with no softening. */
  width: 2,
} as const;

/** Where the caret goes and how big it is, in CSS px relative to .xterm-screen.
 *
 * Pure, and exported, because this is the part worth pinning: everything the
 * operator complained about is these four numbers, and a source-text assertion
 * about an options object could not have caught the defect they describe -
 * the old cursor was a correct `bar` of the wrong height, and every string in
 * the file said so approvingly. tests/terminalCursor.test.ts calls this with
 * the design's own metrics and checks the answer against the reference capture.
 */
export function caretBox(
  fontSize: number,
  cell: { w: number; h: number },
  at: { col: number; row: number },
  dpr: number,
): { x: number; y: number; w: number; h: number } {
  /* Snap to the device grid. A caret on a half device pixel is drawn as two
   * half-intensity columns, which is exactly the "thin and washed out" reading
   * the width was supposed to fix. */
  const snap = (v: number) => Math.round(v * (dpr || 1)) / (dpr || 1);

  // Clamped so a pathological cell can never produce a caret taller than the
  // line it marks - the whole complaint was a caret that overran its line.
  const h = Math.min(snap(fontSize * (CARET.designHeight / CARET.designFontSize)), cell.h);
  const w = Math.min(snap(CARET.width), cell.w);
  return {
    x: snap(at.col * cell.w),
    // Centred in the cell, which is where a native caret sits in its line box
    // and where xterm centres the glyph it is standing next to.
    y: snap(at.row * cell.h + (cell.h - h) / 2),
    w,
    h,
  };
}

/* xterm's own answer to "is there a cursor to draw right now" - DECTCEM
 * (`CSI ?25 l`, which every full-screen TUI in this estate uses) and the
 * pre-first-write state. This is the same pair the WebGL renderer ANDs together
 * to decide whether to emit a cursor rectangle, so asking it here keeps DMUX's
 * caret and xterm's own idea of the cursor from ever disagreeing.
 *
 * It is a private read because xterm publishes no getter for either. Note the
 * name: the TypeScript source in node_modules calls this field `_coreService`,
 * but the SHIPPED bundle exposes it as `coreService`, and a reader written from
 * the source alone finds nothing, silently decides the cursor is visible, and
 * draws a caret over every TUI that hid it. Both spellings are tried for that
 * reason, and tests/terminalCursor.test.ts resolves the path against a real
 * Terminal so an xterm upgrade that moves it fails loudly instead of quietly.
 */
interface CursorCore {
  isCursorInitialized?: boolean;
  isCursorHidden?: boolean;
}

export function cursorShown(term: Terminal): boolean {
  const core = (term as unknown as {
    _core?: { coreService?: CursorCore; _coreService?: CursorCore };
  })._core;
  const svc = core?.coreService ?? core?._coreService;
  // Unreadable means "draw it": a caret that should have been hidden is a
  // cosmetic fault, a caret that never appears is an unusable terminal.
  if (!svc) return true;
  return svc.isCursorInitialized !== false && svc.isCursorHidden !== true;
}

/**
 * Put the caret where the cursor is, at the design's geometry.
 *
 * Every measurement is taken from .xterm-screen, which BOTH renderers size to
 * `dimensions.css.canvas` - cols x cellWidth by rows x cellHeight - so the cell
 * this derives is the same cell the glyphs were drawn on, whichever renderer is
 * live, with no private dimensions read and nothing to keep in sync.
 *
 * Cheap enough to call from onRender: it writes nothing unless something it
 * draws actually changed, which under a flood is the column and nothing else.
 */
function paintCaret(entry: PaneTerm): void {
  const { term, caret } = entry;
  const screen = entry.host.querySelector<HTMLElement>('.xterm-screen');
  if (!screen) return;
  // xterm rebuilds its screen element on some renderer swaps; re-adopt rather
  // than leave the caret parented to a detached node.
  if (caret.parentElement !== screen) screen.appendChild(caret);

  const { cols, rows } = term;
  const boxW = parseFloat(screen.style.width);
  const boxH = parseFloat(screen.style.height);
  const buf = term.buffer.active;
  const row = buf.baseY + buf.cursorY - buf.viewportY;
  const col = Math.min(buf.cursorX, Math.max(cols - 1, 0));

  /* Hidden is a real state, not a failure: a TUI that hid the cursor, a pane
   * scrolled back past it, a terminal not yet measured, and a cursor sitting
   * at or below the veil's clip line all end here. The last one matters for
   * more than tidiness: the blink restart below is pointless work on an
   * element nobody can see, and the TUI parks its cursor in the chrome this
   * pane exists to remove. */
  const shown =
    !hiddenClaudeInput(entry) && cols > 0 && rows > 0 && boxW > 0 && boxH > 0 &&
    row >= 0 && row < rows - Math.max(0, entry.veilHiddenRows) && cursorShown(term);

  if (!shown) {
    if (entry.caretKey !== '') {
      entry.caretKey = '';
      caret.style.display = 'none';
    }
    return;
  }

  const { x, y, w, h } = caretBox(
    term.options.fontSize ?? CARET.designFontSize,
    { w: boxW / cols, h: boxH / rows },
    { col, row },
    window.devicePixelRatio || 1,
  );

  const key = `${x},${y},${w},${h}`;
  if (key === entry.caretKey) return;
  const moved = entry.caretKey !== '' && !entry.caretKey.startsWith(`${x},${y},`);
  entry.caretKey = key;

  caret.style.display = '';
  caret.style.width = `${w}px`;
  caret.style.height = `${h}px`;
  caret.style.transform = `translate(${x}px, ${y}px)`;

  /* Restart the blink so a keystroke never lands in the dark half of the cycle
   * - the same courtesy xterm's own blink manager does on a cursor move.
   * Deliberately NOT done on every paint: xterm keeps rendering while it blinks
   * its own (invisible) cursor, and resetting on those renders would hold the
   * caret permanently lit. Web Animations rather than the reflow trick, so
   * typing does not force a layout per keystroke. */
  if (moved) {
    caret.getAnimations?.().forEach((a) => { a.currentTime = 0; });
  }
}

/** The ground xterm paints when the stylesheet has not reached it - the same
 *  nothing --pane-ground declares. It exists because xterm's fallback for any
 *  value it cannot parse is OPAQUE BLACK, which would put back the exact defect
 *  --pane-ground removes; an unstyled terminal should fail to nothing, not to a
 *  black slab over the grid. Not a colour, and the only literal in this file. */
const NO_GROUND = 'rgba(0,0,0,0)';

/* Every colour is read back off the cascade rather than written here, so the
 * terminal and the chrome can never drift apart and no hex lives in this file.
 *
 * `background` is --pane-ground, which is nothing in both registers: the pane
 * paints the ground, and it is translucent so the stage grid reads through it.
 * See TerminalPane.module.css for why the keyword `transparent` cannot be used
 * and why paper's ANSI red is a different clay from the pane label's.
 *
 * ALL SIXTEEN ANSI slots are set, and they have to be: a slot left out of an
 * ITheme is not unset, it is xterm's stock Tango value, so twelve missing keys
 * put neon green and hot magenta through a warm interface. The twelve added
 * here come from --pane-ansi-* in tokens.css, where the saturation decision
 * behind them is written down. Nothing in this function may become a literal -
 * the one exception is NO_GROUND, and it is not a colour. */
export function xtermTheme(el: HTMLElement): ITheme {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    background: v('--pane-ground') || NO_GROUND,
    foreground: v('--t-text-2'),
    brightWhite: v('--t-text'),
    brightBlack: v('--t-mute-2'),
    /* Nothing, on purpose: DMUX draws its own caret (paintCaret, and the .caret
     * rule in the stylesheet) because xterm has no way to make its cursor any
     * height but the full cell. This is what suppresses xterm's - the renderers
     * still emit a cursor rectangle, they just emit it in no colour. The clay
     * the caret is actually painted in is --clay, read from the same cascade by
     * the stylesheet. Kept as a real transparent rgba() rather than a removed
     * key: an absent `cursor` falls back to xterm's DEFAULT_CURSOR, which is
     * opaque white, and that would put a full-height white bar in every pane. */
    cursor: NO_GROUND,
    cursorAccent: v('--t-surface'),
    selectionBackground: v('--pane-selection'),
    red: v('--pane-ansi-red'),
    brightRed: v('--pane-ansi-red'),
    black: v('--pane-ansi-black'),
    green: v('--pane-ansi-green'),
    yellow: v('--pane-ansi-yellow'),
    blue: v('--pane-ansi-blue'),
    magenta: v('--pane-ansi-magenta'),
    cyan: v('--pane-ansi-cyan'),
    white: v('--pane-ansi-white'),
    brightGreen: v('--pane-ansi-bright-green'),
    brightYellow: v('--pane-ansi-bright-yellow'),
    brightBlue: v('--pane-ansi-bright-blue'),
    brightMagenta: v('--pane-ansi-bright-magenta'),
    brightCyan: v('--pane-ansi-bright-cyan'),
  };
}

interface Props {
  agent: Agent;
  project: Project;
  /** Where this pane is standing RIGHT NOW. Used only to tell the store which
   *  pane the operator just clicked; never to work out which terminal is ours. */
  paneIndex: number;
  pane: Pane;
  multi: boolean;
  focused: boolean;
  /** The third pane of a `tri` layout runs the full width of the bottom row. */
  span: boolean;
}

export default function TerminalPane({
  agent, project, paneIndex, pane, multi, focused, span,
}: Props) {
  const target = paneTerminalTarget(pane);
  

  const chatView = useStore((s) => target === 'lane' && s.simpleMode);
  const scale = useStore((s) => s.terminalScale);
  const register = useStore(selectedTheme);
  /* The Studio look moves the terminal's ground and text tokens as a register
   * flip does, so a look flip repaints the pane's colours the same way. */
  const look = useStore((s) => s.look);
  const focusPane = useStore((s) => s.focusPane);
  const closePane = useStore((s) => s.closePane);
  /* How many panes the open tab holds, so the head offers a split only while there is room (the store's own cap). A
   * number, so the selector hands back the same value until a pane really comes or goes. */
  const panesHere = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    return tab ? tab.panes.length : 0;
  });
  /* WHETHER THE ONLY OTHER PANES HERE ARE THE LANE'S INBOX. The inbox opens beside the lane as a pane of its own, which
   * makes the tab a split, but tile 4 of the nine screens (passed 8 Oct 2026 at 03:53Z) draws the chat beside its inbox
   * with no head over it: the lane header already names the lane, and the inbox carries its own close. A boolean, so
   * the selector hands back the same value until a pane really comes or goes. */
  const onlyInboxBeside = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    return tab ? tab.panes.filter((each) => paneKind(each) !== 'answers').length <= 1 : true;
  });
  const focusSeq = useStore((s) => s.focusSeq);
  const tip = useTip();
  const namer = useLaneNames();
  /* THE TERMINAL KEY'S TERMINAL VIEW. Chat frame 1b (passed 9 Oct 2026 04:15Z) reaches the terminal by one quiet Shell key at
   * the right of the lane header, which shows this lane's raw terminal through lib/chatView with the stored Chat setting
   * still on. That is the terminal view too, so the lone pane there wears its head (below), as tile 8 draws it. */
  const terminalShownHere = useTerminalShown(agent.id) && target === 'lane';
  /* THE DRESS. A pane only reaches this component in one of two situations: the
   * seat is proven PRESENT, or the operator pressed one of the two verbs that
   * mount a terminal without a proof. In the second the terminal may not look
   * like the first, so the pane wears a word for as long as the proof is
   * missing - and it comes off the moment a receipt arrives, never on output.
   * Subscribed, because it is a fact about this frame and it changes under a
   * mounted pane when the re-probe answers. */
  const pressed = useStore((s) => (
    target === 'lane' ? s.pressedAttach[agent.id]?.verb : undefined
  ));
  const presence = useStore((s) => presenceOf(s, project, agent));
  const proven = presence === 'PRESENT';
  const dress = target === 'lane' && pressed && !proven
    ? (pressed === 'BRING UP' ? 'Connecting' : null)
    : null;
  /* THE VEIL'S OWN DRESS, and the second thing on this surface that stands
   * where a terminal is not allowed to be. Set by `applyVeil` through the
   * entry's hook when the pane is under `MIN_PROVABLE_ROWS` and the veil has
   * refused it: the grid is already unpainted by then, and this is the word
   * that goes where it was. It carries WHICH refusal, because the two say
   * different things to the operator. Null whenever the pane draws normally. */
  const hostRef = useRef<HTMLDivElement | null>(null);
  /** The pane card itself, handed to the entry on bind so the veil can hold
   *  its painted bottom edge on the dock's top edge. The card's BOX ends on
   *  that line by layout (`data-closed-card`); this is the belt. */
  const cardRef = useRef<HTMLElement | null>(null);
  const entryRef = useRef<PaneTerm | null>(null);
  const warmRuntime = pane.ptyId ? liveForPane(pane.id, pane.ptyId) : undefined;
  const warmEntry = warmRuntime?.term;

  // Resolved synchronously so a reattached pane never flashes "attaching".
  const [boot, setBoot] = useState<BootResult | null>(() => {
    if (!isTauri()) return NO_HOST;
    return warmRuntime
      ? { ok: true, ...(warmRuntime.note ? { note: warmRuntime.note } : {}) }
      : null;
  });
  const [exited, setExited] = useState<{ code: number | null } | null>(
    () => warmEntry?.exited ?? null,
  );
  /* WHY THE LAST PRESS OF `Attempt reattach` COULD NOT ATTACH, when it is this
   * frame's own answer rather than the spawn's.
   *
   * The spawn reports its own failures through `boot`, and that is where nearly
   * every refusal comes from. This holds the one refusal the spawn can never
   * reach: a press on a pane the estate no longer lists, where there is nothing
   * to clear and nothing to start. Null the rest of the time, and cleared by
   * the next press, because a stale refusal beside a fresh attempt is a lie
   * about which attempt it belongs to. */
  const [pressRefusal, setPressRefusal] = useState<string | null>(null);
  

  const [attempt, setAttempt] = useState(0);
  /* The panes whose stale start this frame has already asked again (lib/staleReask): once each, never a loop. */
  const staleAskedRef = useRef<Set<string>>(new Set());
  /* The line the terminal in this frame was started with - see `PaneTerm.ran`.
   * Held as state rather than read off the entry at render time so the plaque
   * changes only when a terminal is bound or reports its end, which are the two
   * moments it can honestly change. Null until a spawn recorded one, and then
   * the seat's current line is the only thing left to say. */
  const [ran, setRan] = useState<string | null>(() => warmEntry?.ran || null);

  const applyFit = useCallback((cause: ResizeCause) => {
    const entry = entryRef.current;
    if (!entry) return;
    /* A GRID UNDER THE CHAT'S COVER IS NOT FITTED (speed wave two, stall hunt cause 7): nobody can see it, and a fit reads
     * the page's layout. The fit is owed and runs when the cover lifts (`liftCover`, in PaneChat), so Code view is fitted
     * in the frame that shows it. The first attach of a new terminal is not held: its size has never been sent. */
    if (cause !== RESIZE_CAUSE.firstAttach && gridCovered(hostRef.current)) {
      whenShown(hostRef.current, 'fit', () => {
        if (entryRef.current === entry) fitPane(entry, Date.now(), target === 'lane', cause);
      });
      return;
    }
    fitPane(entry, Date.now(), target === 'lane', cause);
  }, [target]);
  /* ONE FADE FROM THE PRESS (silk build S2, lib/keptChat): this card arrives on the stage's fade (PaneStage.module.css,
   * `.stage > *`). When it takes the place of the frame a press painted for its lane, in this very commit, that frame
   * began the lane's fade at the press, so this card takes it on from there instead of fading in from nothing again. */
  useLayoutEffect(() => {
    const handed = takePressFade();
    if (handed !== null && cardRef.current !== null) cardRef.current.style.animationDelay = `-${Math.round(handed)}ms`;
    /* THE FRAME IS LEAVING (silk build S2, `VeilTarget.leaving`): React runs this before it removes the frame, so the dock
     * and veil passes that a press sets off later in the same task leave the terminal alone until its next bind. */
    return () => {
      const entry = entryRef.current;
      if (entry !== null) entry.leaving = true;
    };
  }, []);
  const lifecycleFrame = useMemo(() => ({}), [
    agent.id, agent.workspace, agent.runtime, agent.launch, agent.laneCwd,
    project.path, project.hostPath, project.host, project.transport,
    pane.id, pane.ptyId, pane.terminalTarget, target, attempt, applyFit,
  ]);
  const activeLifecycleFrame = useRef(lifecycleFrame);
  activeLifecycleFrame.current = lifecycleFrame;

  /* THIS PANE IS ON HIS SCREEN (SIZEHOLD, punchlist item 20). A frame mounts
   * only in the active tab of the selected seat (PaneStage), so a mounted lane
   * frame IS the pane he is looking at, and the geometry watcher may give the
   * shared window back to it. Told by PTY id, because the watcher is keyed by
   * the terminal and this frame can be handed a different one; the cleanup
   * runs on every change of id and on unmount, so a pane he left holds no
   * claim. See `noteGeometryOnScreen` for why this is the mount and not the
   * keyboard focus. */
  useEffect(() => {
    const id = pane.ptyId;
    if (!id || target !== 'lane') return undefined;
    noteGeometryOnScreen(id, true);
    return () => noteGeometryOnScreen(id, false);
  }, [pane.ptyId, target]);

  /* THE PANE'S OWN PROOF OF LIFE IS ITS BYTE STREAM (SIZEHOLD, punchlist 19).
   * The rail's presence reader proves the AGENT on its own ssh channel; his
   * 13:24Z recording is the gap between the two: the rail flipping IDLE and
   * WORKING while the pane drew nothing for 42 seconds and no surface said
   * so. The reading itself lives in lib/byteSilence and is computed in
   * render; these two effects only make the render happen. The interval runs
   * ONLY while the rail says working, because that is the one state the card
   * can draw in, and a byte that ends a named silence re-renders in its own
   * instant through the subscription, which is what "the card clears the
   * instant bytes arrive" means mechanically. */
  

  const bootStep = useSyncExternalStore(onBootWord, () => bootWord(pane.id));
  const [, setSilenceTick] = useState(0);
  useEffect(() => onByteSilenceChange(() => setSilenceTick((n) => n + 1)), []);
  useEffect(() => {
    if (target !== 'lane' || agent.status !== 'working') return undefined;
    const timer = window.setInterval(() => setSilenceTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [target, agent.status]);

  /* Mount: reattach this pane's terminal, or build one and spawn its PTY.
   *
   * The dependency list is the pane's identity and the spawn's own arguments,
   * and nothing else. `pane.id` says which pane this frame is; `pane.ptyId`
   * says which terminal that pane is now supposed to be showing, so the moment
   * the answer changes - the spawn landing, or a terminal being handed over -
   * this effect rebinds instead of quietly going on hosting the old one. That
   * omission is what left a closed pane's dead terminal in the surviving pane's
   * frame. Indices are deliberately absent: a sibling closing renumbers this
   * pane without changing anything this effect is responsible for.
   *
   * `scale` is read here and kept out on purpose - the font size has its own
   * effect, and rebuilding a terminal to resize its type would be absurd. */
  useEffect(() => {
    const container = hostRef.current;
    if (!container || !isTauri()) return undefined;

    /** This mount's hold on whatever terminal it binds. */
    const claim = {};
    /** The reads of a covered grid waiting for the paint (`whenPainted`), taken back when this mount goes. */
    const later: Array<() => void> = [];
    const takeBack = (): void => { for (const cancel of later.splice(0)) cancel(); };

    /* Everything this frame says about the terminal it holds, taken from the
     * terminal itself: whether it has ended, and the line it was started with.
     * A mount that inherits a terminal that died while it was parked has to
     * report both, and both have to come from the entry rather than from the
     * props - the seat's own launch line may have been edited since. */
    const report = (entry: PaneTerm) => {
      setExited((current) => {
        if (current === entry.exited) return current;
        if (current && entry.exited && current.code === entry.exited.code) return current;
        return entry.exited;
      });
      const nextRan = entry.ran || null;
      setRan((current) => (current === nextRan ? current : nextRan));
    };

    const bind = (entry: PaneTerm) => {
      entryRef.current = entry;
      /* A terminal no frame held was in a tab he was not showing, and it took
       * no periodic reads there; it is read at once below, once it is home. */
      const wasParked = entry.claim === null;
      entry.claim = claim;
      entry.leaving = false;
      entry.card = cardRef.current;
      /* The veil's dress follows the terminal, not the frame: a pane that was
       * dressed while parked is still dressed when it is handed back, and the
       * held answer is what this frame starts from rather than a blank. The
       * next veil pass corrects it either way. */
      entry.onVeilDress = null;
      // The frame holds this pane's terminal and no other. Anything else in it
      // is a terminal some earlier bind left behind; park it rather than let it
      // paint over ours or, worse, be reaped out from underneath this frame.
      for (const child of Array.from(container.children)) {
        if (child !== entry.host) {
          if (child instanceof HTMLElement) holdTermSheets(child, true);
          parkingLot().appendChild(child);
        }
      }
      /* The sheets come back before the host is shown, so its first frame is styled whole. */
      holdTermSheets(entry.host, false);
      if (entry.host.parentElement !== container) container.appendChild(entry.host);
      /* A covered grid's crop waits for the paint (`whenPainted`, silk build S2); a grid on screen is cropped before it. */
      later.push(whenShown(container, 'crop', () => { if (entry.claim === claim) restoreProvenCrop(entry); }));
      // Reported on every exit as well as now, because a terminal that dies
      // while this mount holds it has to reach the plaque with no re-bind.
      entry.notify = () => report(entry);
      report(entry);
      /* A covered grid's first read back home waits for the paint too (silk build S2, third round): its scan ends in the
       * veil pass (paintVeil, paintHiddenInput, paintInputBoundary), which read the stage's layout inside the press frame
       * of a held lane with nothing kept (the press frame test's whole lane block, the first time it ran). On screen it
       * is read at once, as before. */
      if (wasParked) later.push(whenShown(container, 'scan', () => { if (entry.claim === claim) entry.scanShown?.(); }));
    };

    const park = (entry: PaneTerm) => {
      if (entry.claim !== claim) return;
      entry.notify = null;
      // This frame is going away; nothing may call its setState afterwards.
      entry.onVeilDress = null;
      entry.claim = null;
      if (entryRef.current === entry) entryRef.current = null;
      /* A replacement render registered its frame before React ran this
       * cleanup. It takes the same host in the next effect, so leave it in
       * place. A true unmount has no replacement frame and parks now. */
      if (activeLifecycleFrame.current !== lifecycleFrame || entry.disposed) return;
      entry.card = null;
      holdTermSheets(entry.host, true);
      parkingLot().appendChild(entry.host);
    };

    const existing = pane.ptyId ? liveForPane(pane.id, pane.ptyId) : undefined;
    if (existing) {
      bind(existing.term);
      // What the attach actually said, not a fresh "ok": a terminal handed on
      // from another mount keeps its note about a repo path that had moved.
      setBoot({ ok: true, ...(existing.note ? { note: existing.note } : {}) });
      const refit = (): void => {
        applyFit(RESIZE_CAUSE.rebind);
        repaintShown(existing.term);
      };
      /* On screen, the rebind fit runs in the next frame's own animation callback, as it always has; under the chat's
       * cover, after that frame is painted (`whenPainted`). */
      if (gridCovered(container)) later.push(whenShown(container, 'rebind', refit));
      else requestAnimationFrame(refit);
      return () => { takeBack(); park(existing.term); };
    }

    const spec: SpawnSpec = spawnSpecFor({ agent, project, pane });
    const key = spawnIdentity(spec);
    const held = RUNTIMES.get(pane.id);
    const pending = held?.kind === 'booting' && held.key === key ? held : undefined;
    const entry = pending ? pending.entry : buildTerm(container, scale);
    bind(entry);
    paintPaneTheme(entry, container);

    const runtime = pending ?? beginRuntime(entry, spec, key);
    const promise = runtime.promise;

    void promise.then((result) => {
      const ours = entry.claim === claim;
      if (!result.ok) {
        if (ours) entry.claim = null;
        if (entryRef.current === entry) entryRef.current = null;
      }
      /* A STALE START IS ASKED AGAIN ONCE (lib/staleReask): only while this frame is still the one on screen, its seat
       * is live and its pane still has no terminal, and once per pane for this frame's whole life, never a loop. */
      if (!result.ok && result.stale && !staleAskedRef.current.has(pane.id)) {
        const st = useStore.getState();
        if (shouldReaskStale(st, {
          agentId: agent.id,
          paneId: pane.id,
          stale: true,
          frameOnScreen: activeLifecycleFrame.current === lifecycleFrame,
          askedAlready: false,
          liveTerminal: RUNTIMES.get(pane.id)?.kind === 'live',
        })) {
          staleAskedRef.current.add(pane.id);
          noteBoot(pane.id, STALE_REASK_WORD);
          setAttempt((n) => n + 1);
          return;
        }
      }
      // An answer for a terminal this mount no longer holds is somebody else's
      // news - the pane closed, or a later bind took it.
      if (!ours) return;
      setBoot(result);
      if (result.ok) requestAnimationFrame(() => applyFit(RESIZE_CAUSE.firstAttach));
    });

    return () => { takeBack(); park(entry); };
  /* `attempt` is the reattach press, and it is here for the reason the note
   * beside its declaration gives: a pane whose spawn never produced a PTY id
   * has nothing else in this list that a press can move. */
  }, [lifecycleFrame]);

  /* Register flip. Deferred a frame because `data-register` is written by an
   * ancestor effect, and child effects run first - read the cascade too early
   * and the terminal keeps the outgoing register's palette. */
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return undefined;
    const repaint = (): void => {
      const entry = entryRef.current;
      if (entry) {
        paintPaneTheme(entry, container);
        applyFit(RESIZE_CAUSE.frameObserver);
      }
    };
    /* Under the chat's cover, after the frame is painted (`gridCovered`, silk build S2). */
    if (gridCovered(container)) return whenShown(container, 'theme', repaint);
    const id = requestAnimationFrame(repaint);
    return () => cancelAnimationFrame(id);
  }, [register, look, applyFit]);

  useEffect(() => {
    const entry = entryRef.current;
    if (!entry) return undefined;
    entry.term.options.fontSize = scale;
    /* The fit and the caret of a covered grid wait for the paint (`whenPainted`, silk build S2). */
    return whenShown(hostRef.current, 'scale', () => {
      if (entryRef.current !== entry) return;
      applyFit(RESIZE_CAUSE.fontScale);
      // The caret is sized off the face, so it has to be redrawn even when the
      // new size happens to yield the same cols/rows and fit() renders nothing.
      paintCaret(entry);
    });
  }, [scale, applyFit]);

  /* One fit when the mono face settles.
   *
   * The gate in buildTerm already means this pane's own terminal opened on the
   * real face. This covers what the gate cannot: a face that arrives after a
   * terminal opened anyway (the load failed, then succeeded from cache), and a
   * pane whose first fit happened while it was still parked. Declared after the
   * mount effect so it queues behind buildTerm's open on the same promise -
   * fitting an unopened terminal would do nothing. */
  useEffect(() => {
    let live = true;
    let takeBack: () => void = () => undefined;
    void monoFontReady().then(() => {
      /* A covered grid's fit waits for the paint (`whenPainted`, silk build S2). */
      if (live) takeBack = whenShown(hostRef.current, 'fontSettle', () => { if (live) applyFit(RESIZE_CAUSE.fontSettle); });
    });
    return () => { live = false; takeBack(); };
  }, [applyFit]);

  

  useEffect(() => {
    const container = hostRef.current;
    // jsdom has no ResizeObserver; a unit test rendering the column should not
    // die over a resize it can never fire.
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const fit = scheduleWhenVisible(() => applyFit(RESIZE_CAUSE.frameObserver), frameFitDelay);
    const ro = new ResizeObserver(() => fit.schedule());
    ro.observe(container);
    return () => {
      fit.stop();
      ro.disconnect();
    };
  }, [applyFit]);

  /* The keyboard follows the store's focus - on every assertion of it, not only
   * on a change.
   *
   * `focused` alone is not enough, and the gap is the whole of R5-P1-1. Close an
   * UNFOCUSED pane and this pane's props do not move: same `focused`, often the
   * same index, same everything. Nothing re-runs. But the press that closed the
   * sibling took the keyboard off this terminal on its way past - a press on
   * something that cannot hold focus moves focus to the document - so the pane
   * kept its clay ring and stopped receiving keystrokes, and only a click got it
   * back. `focusSeq` is the store saying "this is the pane" out loud, which is
   * the only signal that survives nothing having changed. See useStore. */
  useEffect(() => {
    if (!focused) return undefined;
    const entry = entryRef.current;
    if (!entry) return undefined;
    /* A GRID UNDER THE CHAT'S COVER IS INERT (components/simple/PaneChat), so its box cannot take the keyboard: the call
     * did nothing but make the engine work out the page's styles inside the press's own task (silk build S2,
     * `gridCovered`). The message box holds the keyboard over a chat. */
    if (gridCovered(hostRef.current)) return undefined;
    // xterm's keyboard target is a textarea it builds in open(), so a terminal
    // still waiting on the mono face has nothing to focus yet. It opens off the
    // same memoised promise this waits on, and it registered first, so by the
    // time this resolves the terminal is open. Guarded anyway, and dropped if
    // focus has moved on: a cold launch must not steal the keyboard back from
    // wherever the operator has since put it.
    if (entry.opened) {
      entry.term.focus();
      return undefined;
    }
    let live = true;
    void monoFontReady().then(() => {
      if (live && entryRef.current === entry && entry.opened) entry.term.focus();
    });
    return () => { live = false; };
  }, [focused, focusSeq]);

  const take = () => {
    focusPane(paneIndex);
    entryRef.current?.term.focus();
  };

  

  const caretHome = () => {
    if (target !== 'lane') return;
    

    if (typeof document !== 'undefined' && keepsOwnCaret(document.activeElement)) return;
    const id = entryRef.current?.ptyId || pane.ptyId;
    const dom = typeof window.getSelection === 'function'
      ? window.getSelection()?.toString() ?? ''
      : '';
    if (!caretReturns(terminalSelection(id), dom)) return;
    focusComposer();
  };

  const cls = [
    css.pane,
    multi && focused ? css.focused : '',
    span ? css.span : '',
  ].join(' ');

  /* IS THERE A GRID BEHIND THIS CARD RIGHT NOW? Only a card that has one may
   * reserve against the dock's RESTING height, because the belt that pays for
   * the difference (`paintCardEdge`, `dockLimitPx`) runs only on a pane with a
   * live veil entry. `boot.ok` is exactly that fact on the render's side: it is
   * set from the spawn's own answer, and the same successful spawn is what arms
   * `armVeilUpkeep`, the dock subscription the belt is written from.
   *
   * ADDED 2026-08-17 (round three), from a measurement. The value used to be
   * unconditional, so a card while it was ATTACHING and a card whose attach had
   * FAILED both reserved against the resting band with no belt and no belt
   * writer: at a six line draft, 97px of each sat flat behind the opaque band
   * with its own ground running into it and no closed bottom edge, beside a live
   * card closing correctly one line above. The failed one is permanent. Both are
   * ordinary states of this app, and that picture is the one the whole closed
   * card rule exists to prevent. */
  const hasGrid = boot?.ok === true;

  

  const recovery = useSyncExternalStore(onLinkHealthChange, () => target === 'lane'
    ? reconnectView(reconnectState(pane.id, pane.ptyId, !!exited, boot?.ok === false, presence))
    : null);
  const reconnectSince = typeof recovery === 'number' ? recovery : null;
  const reattachable = isTauri() && (target === 'lane' ? recovery === 'reattach' : !!exited || boot?.ok === false);
  /* ---- THE FROZEN ATTACH SAYS SO (SIZEHOLD, punchlist item 19) ----
   *
   * A THIRD STATE this app did not know: mosh alive, tmux client alive, no
   * bytes, the rail saying WORKING beside a pane drawing nothing. The dead
   * state has its card; this is the same centred card with the one sentence
   * the evidence supports. It claims NOTHING about the lane (the presence
   * reader owns that) and NOTHING about the attach having died (the exit
   * event owns that): it says what was measured, a quiet stream and a
   * working rail, and offers the one act that helps, the same reattach a new
   * tab performs. Only over a live boot: a dead or failed attach already has
   * its own card, and the two never stand together. */
  const frozenFor = target === 'lane' && boot?.ok === true && !exited
    ? frozenSeconds(pane.ptyId, agent.status)
    : null;
  const frozen = frozenFor !== null && !reattachable && reconnectSince === null;
  /** The frozen card's one sentence, the measurement and nothing more. */
  const frozenWords = frozenFor === null ? null : `No bytes from this pane for ${frozenFor}s. The agent is working.`;
  /** The reattach card's line for a lane that is still the estate's: which lane it waits for, on which machine. */
  const comeBack = target === 'lane' && !project.archived && !agent.archived
    ? `Waiting for ${namer.name(agent.workspace, agent.name.trim() !== '' ? agent.name : plainLaneWords(agent.workspace), canonicalHost(project.host))} to come back on ${hostTarget(project.host ?? '') || 'estate server'}`
    : null;
  

  const linkQuiet = reattachable ? comeBack : null;
  

  const reattachWhy = pressRefusal ?? (boot && !boot.ok ? boot.headline : null);
  

  const exitRecord = exited
    ? `${ran ?? (target === 'lane' ? launchLine(agent) : 'shell')} exited`
      + `${exited.code === null ? '' : ` · code ${exited.code}`}`
    : null;

  

  const reattach = useCallback(() => {
    setPressRefusal(null);
    const found = useStore.getState().setPanePty(pane.id, '');
    if (!found) {
      setPressRefusal('This pane is no longer open. Open a new tab for this lane.');
      return;
    }
    setExited(null);
    setRan(null);
    setBoot(null);
    setAttempt((n) => n + 1);
  }, [pane.id]);

  

  const reconnectLine = usePaneReconnect(
    pane.id, pane.ptyId, reconnectSince, reattachable,
    agent.workspace, canonicalHost(project.host),
  );
  const reconnectName = namer.name(
    agent.workspace, agent.name.trim() !== '' ? agent.name : plainLaneWords(agent.workspace), canonicalHost(project.host),
  );


  return (
    

    <section
      ref={cardRef}
      className={cls}
      data-closed-card={hasGrid ? 'grid' : true}
      data-pane-dress={dress ?? undefined}
      onMouseDown={take}
      onMouseUp={caretHome}
      onWheel={caretHome}
    >
      {/* The pressed attach's own word, above the grid rather than under it: it
          is a statement about what this pane IS, not a footnote about how the
          attach went. It is the whole visible difference between a terminal
          earned by a receipt and one the operator reached for. */}
      {dress && !reattachable && <div className={css.dress} role="status">{dress}</div>}
      {/* THE PANE'S HEAD AS TILE 8 OF THE NINE SCREENS DRAWS IT (passed 8 Oct 2026 at 03:53Z): one hairline row that
          names the pane once (the lane's own terminal by what it runs, "Claude Code", any other pane by its own name),
          and at its right the set's split and close marks. It shows on every pane of a split, and in the terminal
          view on a lone pane too (the stored Code setting, or the terminal key's terminal over a lane in Chat), where it is
          the way to split now the tab strip is gone; over the lane's chat a lone pane keeps no head, as before, and
          neither does the chat with only its inbox beside it (tile 4; the design judge, 10 Oct 2026). There is no expand mark: the app has no act that fills the stage with one
          pane, and a control that does nothing is never drawn. */}
      {((multi && !(chatView && onlyInboxBeside)) || !chatView || terminalShownHere) && (
        <div className={`${css.label} ${focused ? css.labelFocused : ''}`} data-pane-head="">
          <span className={css.headName} data-pane-head-name="">{target === 'lane' ? agent.runtime : pane.label}</span>
          <span className={css.headActs}>
            {panesHere < MAX_PANES && (
              <button
                type="button"
                className={`${css.headAct} hit-target`}
                aria-label={`Split ${target === 'lane' ? agent.runtime : pane.label} to the right`}
                data-tip={tip('Split this pane to the right')}
                data-pane-split=""
                /* The same quiet press the close takes: no blur on the way past. */
                onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                onClick={(e) => {
                  e.stopPropagation();
                  focusPane(paneIndex);
                  useStore.getState().split('right');
                }}
              >
                <SetGlyph name="ctl-split" size={14} />
              </button>
            )}
            {multi && (
              <button
                type="button"
                /* 24px target, drawn size unchanged - see `.hit-target` in base.css. */
                className={`${css.close} hit-target`}
                aria-label={`Close ${pane.label}`}
                /* The press must cost the operator nothing. Stopping propagation
                 * keeps the pane about to close from claiming focus on the way out;
                 * cancelling the default is what stops the browser taking the
                 * keyboard off the terminal the operator IS working in, since a
                 * button is not a focus target here and a press on one otherwise
                 * lands focus on the document. The close still restores focus by
                 * itself - this is so there is no blur to restore from. */
                onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                onClick={(e) => { e.stopPropagation(); closePane(paneIndex); }}
              >
                <SetGlyph name="ctl-close" size={14} />
              </button>
            )}
          </span>
        </div>
      )}

      <div className={css.body}>
        {
}
        <div
          ref={hostRef}
          className={css.term}
          data-pane-unreachable={reattachable ? 'true' : undefined}
        />
        {
}
        {chatView && (
          <PaneChat
            project={project}
            agent={agent}
            ptyId={pane.ptyId || null}
            hostRef={hostRef}
            paneIndex={paneIndex}
            linkQuiet={linkQuiet}
          />
        )}
        {/* THE PANE THE VEIL WOULD NOT DRAW. The grid above it is painted away
            by the veil, and this is the absence being named: a state word and
            one fact line, no sentence, because the operator's move here is to
            make the pane bigger and nothing on this card can do it for him.

            ONE STATE PER REFUSAL, AND THE FACT LINE IS THAT REFUSAL'S OWN
            MEASUREMENT. The words are `dressPlaque`'s, beside the geometry that
            chose them and pinned there, because writing them here is what let a
            card contradict itself for a round: `ROWS 30 · NEEDS 8`, on a pane
            that has thirty rows. Every number on this card comes from the
            function that made the decision it is explaining. */}
        {/* ONE CENTRED BUTTON, AND NOTHING ELSE. See `reattach` above for the
            ruling, for what left this card with it, and for why the sentence
            below the button is absent on the ordinary screen. */}
        {reattachable && (
          <div className={css.reattach} data-pane-face="reattach">
            <button
              type="button"
              className={css.reattachPress}
              data-tip={tip(exitRecord
                ?? 'Attach this pane again, the way opening a new tab does')}
              /* The press must cost the operator nothing on the way past. A
                 button is not a focus target here, so without this the press
                 lands focus on the document and takes the keyboard off
                 whichever terminal was holding it. */
              onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
              onClick={(e) => { e.stopPropagation(); reattach(); }}
            >
              Attempt reattach
            </button>
            {comeBack !== null && (
              <p className={css.reattachWhy} role="status">{comeBack}</p>
            )}
            {reattachWhy && (
              <p className={css.reattachWhy} role="status">{reattachWhy}</p>
            )}
          </div>
        )}
        {/* THE FROZEN CARD. See `frozen` above for the law: the sentence is
            the measurement and nothing more, and the button is the dead
            state's own, doing what a new tab does. */}
        {frozen && (
          <div className={css.reattach} data-pane-face="frozen" role="status">
            <p className={css.reattachWhy}>{frozenWords}</p>
            <button
              type="button"
              className={css.reattachPress}
              data-tip={tip('Attach this pane again, the way opening a new tab does')}
              onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
              onClick={(e) => { e.stopPropagation(); reattach(); }}
            >
              Attempt reattach
            </button>
          </div>
        )}
        {
}
        {boot === null && !reattachable && reconnectSince === null && (
          <div className={css.booting} role="status">
            <span className={css.bootBreath} aria-hidden="true" />
            <p className={css.bootWord}>
              {target === 'lane'
                ? `attaching lane · ${agent.workspace}${bootStep ? ` · ${bootStep}` : ''}`
                : target === 'mac' ? 'opening shell on Mac' : 'opening shell on project server'}
            </p>
          </div>
        )}
        {/* THE HARNESS KEEPS ITS PLAQUE. Outside Tauri there is no PTY to
            reattach and no press that could change that, so the honest notice
            stays exactly where it was; `reattachable` is false there. */}
        {boot && !boot.ok && !reattachable && (
          <div className={css.notice} role="status">
            <span className={css.noticeHead}>{boot.headline}</span>
            {boot.detail && <span className={css.noticeBody}>{boot.detail}</span>}
          </div>
        )}
      </div>

      {boot?.ok && boot.note && !reattachable && (
        <div className={css.note} role="status">{boot.note}</div>
      )}
      {
}
      {!reattachable && <ReconnectFoot paneId={pane.id} line={reconnectLine} name={reconnectName} />}

      {
}
      {exited && !isTauri() && (
        <div className={css.exit} role="status">{exitRecord}</div>
      )}
    </section>
  );
}

interface SpawnSpec {
  /** The pane that asked. Not where it was standing when it asked. */
  paneId: string;
  target: TerminalTarget;
  /** A remote project's path is a fact about its host, so the Mac may not
   *  judge it as a local cwd or report it missing. */
  remote: boolean;
  ignoreSize: boolean;
  /** The seat this pane belongs to, so an exit or a failed spawn can re-probe
   *  THAT seat's session and the answer can be filed against it. */
  agentId: string;
  /** Seat identity generation captured before any remote request leaves. */
  epoch: number;
  workspace: string;
  /** Local directory for the attach process. A lane attach does not use it as
   *  the remote shell's working directory. */
  cwd: string;
  /** The lane shell directory from its create receipt or the project's explicit
   *  host path. Used only as the base for a relative path printed by that lane. */
  hostCwd: string;
  /** The seat's harness. Sent so the core can shape-match this runtime's input
   *  prompt; without it every seat classifies as a plain shell. */
  runtime: Runtime;
  /** The seat's own launch line, when it has one. Blank uses the default. */
  launch?: string;
  /** Remote host. Both remote targets name the project host. */
  host: string;
  /** How a remote host is attached. Absent means the bridge default. */
  transport?: 'ssh';
  /**
   * WHICH VERB PRESSED THIS ATTACH, when a verb did.
   *
   * Absent is the ordinary case: the seat is proven PRESENT and the mount is the
   * operator selecting it. Present means the mount is one of the two lawful
   * spawns below PRESENT, and it changes two things. The freshness gate is
   * skipped, because a pressed attach is the operator acting on a verdict they
   * have already read; and `ATTACH ANYWAY` arms the first-output re-probe, which
   * is how a blind host gets asked again by a lane that is answering.
   */
  pressed?: PressedAttach['verb'];
}

function spawnIdentity(spec: SpawnSpec): string {
  return JSON.stringify(spec);
}

/**
 * THE ONE PLACE A SPAWN'S ARGUMENTS ARE BUILT, and it is one place because two
 * callers now build them.
 *
 * The mount effect below builds a spec when a pane is on screen. The warm
 * attach below builds one for a pane that is not on screen yet. Those two
 * specs have to be IDENTICAL, because {@link spawnIdentity} is what lets a
 * mount adopt a boot that is already in flight rather than start a second one:
 * a single field spelled differently in the two places would send a second mosh
 * at a lane that already has one, with the first left orphaned in the parking
 * lot. So there is one builder, both callers use it, and the seam is closed by
 * construction rather than by two copies agreeing.
 *
 * Read off the store at CALL TIME. The epoch and any pressed arm are facts
 * about this moment, and a spec built from a stale copy of either would be a
 * spec for a seat that has moved on - which the generation check would refuse,
 * correctly and confusingly.
 */
export function spawnSpecFor(o: {
  agent: Agent;
  project: Project;
  pane: Pick<Pane, 'id' | 'kind' | 'terminalTarget'>;
}): SpawnSpec {
  const target = paneTerminalTarget(o.pane);
  const host = canonicalHost(o.project.host);
  const remote = target !== 'mac' || Boolean(host);
  const s = useStore.getState();
  return {
    paneId: o.pane.id,
    agentId: o.agent.id,
    epoch: s.seatEpoch[o.agent.id] ?? 0,
    workspace: target === 'lane' ? o.agent.workspace : '',
    cwd: remote ? '~' : o.project.path,
    hostCwd: (o.agent.laneCwd ?? o.project.hostPath ?? '').trim(),
    target,
    remote,
    runtime: target === 'lane' ? o.agent.runtime : 'Shell',
    launch: target === 'lane' ? o.agent.launch : undefined,
    host: target === 'mac' ? '' : host,
    transport: target === 'mac' ? undefined : o.project.transport,
    pressed: target === 'lane' ? s.pressedAttach[o.agent.id]?.verb : undefined,
    ignoreSize: target === 'lane' && o.pane.terminalTarget === 'lane',
  };
}



export function warmAttach(o: {
  agent: Agent;
  project: Project;
  pane: Pick<Pane, 'id' | 'kind' | 'terminalTarget' | 'ptyId'>;
}): Promise<BootResult> | null {
  if (!isTauri() || o.project.archived || o.agent.archived) return null;
  if (paneTerminalTarget(o.pane) !== 'lane') return null;
  const spec = spawnSpecFor(o);
  const key = spawnIdentity(spec);
  const held = RUNTIMES.get(o.pane.id);
  if (held?.kind === 'live') return null;
  if (held?.kind === 'booting' && held.key === key) return null;
  /* PARKED FROM BIRTH. `parkingLot` is where every unmounted terminal in this
   * app already lives - fixed position, offscreen, real enough to keep a WebGL
   * context - so a terminal built here starts in the state a terminal built by
   * a mount ends up in whenever its pane goes away. The mount below moves it
   * into its own container on bind, by the same line that reclaims a parked
   * terminal today. */
  const entry = buildTerm(parkingLot(), useStore.getState().terminalScale);
  return beginRuntime(entry, spec, key).promise;
}

function generationCurrent(runtime: BootingRuntime, spec: SpawnSpec): boolean {
  if (runtime.owned) {
    const state = useStore.getState();
    const project = state.projects.find((p) => p.agents.some((a) => a.id === spec.agentId));
    const agent = project?.agents.find((a) => a.id === spec.agentId);
    const pane = state.sessions[spec.agentId]?.tabs.flatMap((tab) => tab.panes)
      .find((p) => p.id === spec.paneId);
    // A presence receipt can settle the press without changing its destination.
    if (!project || !agent || !pane || project.archived || agent.archived
      || spawnIdentity({ ...spawnSpecFor({ project, agent, pane }), pressed: spec.pressed }) !== runtime.key) return false;
  }
  return RUNTIMES.get(runtime.paneId)?.generation === runtime.generation
    && (useStore.getState().seatEpoch[spec.agentId] ?? 0) === spec.epoch;
}

function beginRuntime(entry: PaneTerm, spec: SpawnSpec, key: string): BootingRuntime {
  const previous = RUNTIMES.get(spec.paneId);
  if (previous?.kind === 'live') disposeLive(spec.paneId, previous);
  else if (previous?.kind === 'booting') disposeTerm(previous.entry);

  let finish!: (result: BootResult) => void;
  const promise = new Promise<BootResult>((resolve) => { finish = resolve; });
  runtimeGeneration += 1;
  const runtime: BootingRuntime = {
    kind: 'booting',
    paneId: spec.paneId,
    generation: runtimeGeneration,
    key,
    owned: paneInEstate(spec.paneId),
    entry,
    promise,
  };
  RUNTIMES.set(spec.paneId, runtime);
  void startPty(runtime, spec).then(finish);
  return runtime;
}

function promoteRuntime(runtime: BootingRuntime, spec: SpawnSpec, ptyId: string): LiveRuntime | null {
  if (!generationCurrent(runtime, spec)) return null;
  /* WALK R12 MEASURED A DONE ROW THAT PRECEDED ITS WATCH. The pane owns the
   * xterm buffer, so its live PTY record exposes one current-row reader for a
   * late TaskWatch and releases that reader with the same runtime. */
  const live: LiveRuntime = {
    kind: 'live',
    generation: runtime.generation,
    ptyId,
    term: runtime.entry,
    dropRenderedRows: registerTerminalRenderedRows(
      ptyId,
      () => terminalBufferText(runtime.entry.term),
    ),
  };
  RUNTIMES.set(runtime.paneId, live);
  PTY_PANES.set(ptyId, runtime.paneId);
  return live;
}

function staleBoot(runtime: BootingRuntime, ptyId = ''): BootResult {
  const current = RUNTIMES.get(runtime.paneId);
  if (current?.generation === runtime.generation) {
    if (current.kind === 'live' && PTY_PANES.get(current.ptyId) === runtime.paneId) {
      PTY_PANES.delete(current.ptyId);
      current.dropRenderedRows();
    }
    RUNTIMES.delete(runtime.paneId);
  }
  const released = ptyId || runtime.entry.ptyId;
  if (released && PTY_PANES.get(released) === runtime.paneId) PTY_PANES.delete(released);
  disposeTerm(runtime.entry);
  if (released) releasePty(runtime.entry, released, runtime.paneId, 'staleBoot');
  // Closing an owned pane keeps its existing result contract after cleanup.
  if (runtime.owned && !paneInEstate(runtime.paneId)) {
    return {
      ok: false,
      headline: 'the pane was closed before its terminal started',
    };
  }
  return {
    ok: false,
    headline: 'the terminal destination changed before it started',
    stale: true,
    disposed: true,
  };
}

/** Is this pane anywhere in the estate - any seat, any tab? */
function paneInEstate(paneId: string): boolean {
  return Object.values(useStore.getState().sessions)
    .some((sess) => sess.tabs.some((t) => t.panes.some((p) => p.id === paneId)));
}

/**
 * WHOSE PANE A SPAWN IS FOR, said as a word rather than as a boolean about the
 * estate, because the two answers are not degrees of one thing: they name two
 * different owners of the process that is about to start.
 *
 * `estate` is a pane DMUX itself drew, which lives in a session in the store.
 * `harness` is a pane nothing in the store has ever heard of, which is what a
 * test file rendering this component directly over a hand-built pane looks like
 * from in here.
 *
 * The distinction is the whole cleanup rule at the end of `runSpawn`, and it is
 * only ever a fair question at ONE moment. See `startPty`, which samples it.
 */
type PaneOwner = 'estate' | 'harness';

/** Who owns this pane as of right now. */
function paneOwnerNow(paneId: string): PaneOwner {
  return paneInEstate(paneId) ? 'estate' : 'harness';
}

/**
 * Ask this seat's OWN host whether its session is still there, and file the
 * answer. Fired on a pty exit and on a spawn that failed: the two moments this
 * component learns something changed and knows nothing about what.
 *
 * Never awaited by anything that paints, and it cannot fail loudly: a probe that
 * could not be built or could not reach a host writes a blind fact and the seat
 * keeps whatever it last proved. A probe is evidence gathering; nothing about
 * the surface may wait on it, and nothing about it may act.
 */
function reprobe(spec: SpawnSpec): Promise<void> {
  if (spec.target !== 'lane') return Promise.resolve();
  return useStore.getState()
    .probeSeat(spec.agentId, spec.host, spec.workspace)
    /* It cannot reject - `lanes.call` turns every failure into a refusal, which
     * `readLaneStatus` reads as blind - and it is caught anyway, because this is
     * fired from a pty exit handler and a rejection there would take out a
     * teardown over a question whose honest answer is already "we do not know". */
    .catch(() => undefined);
}

/** What the store currently holds about this seat, as `lib/presence` wants it.
 *  Read fresh on every call rather than closed over: the whole point of the
 *  freshness gate is that the answer may have moved since the mount. */
function evidenceFor(spec: SpawnSpec): Parameters<typeof seatPresence>[0] {
  const s = useStore.getState();
  return {
    host: s.hostPresence[canonicalHost(spec.host)],
    point: s.absentFacts[spec.agentId],
    workspace: spec.workspace,
  };
}



export async function proveBeforeSpawn(spec: SpawnSpec): Promise<BootResult | null> {
  if (spec.target !== 'lane') return null;
  if (spec.pressed) return null;
  const before = evidenceFor(spec);
  if (seatPresence(before) === 'PRESENT' && proofFresh(provenAt(before), Date.now())) return null;
  

  void useStore.getState()
    .recheckSeat(spec.agentId, spec.host, spec.workspace)
    .catch(() => undefined);
  return null;
}

/** The unpressed prove's whole budget before the attach proceeds unproven. */
const PROVE_DEADLINE_MS = 15_000;

/** The race itself, split out so the deadline is provable without a mount: a
 *  prove that cannot answer in time yields null, the fail-open answer, and a
 *  refusal that arrives first still refuses. Exported for its test. */
export async function proveWithDeadline<T>(
  prove: Promise<T | null>,
  ms: number,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([prove.catch(() => null), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A LANE WHOSE CHILD KEEPS DYING IS NOT ATTACHED AGAIN, AND IS TOLD WHY.
 *
 * These attaches SUCCEED, which is why no failure counter ever caught this:
 * the spawn is fine, the boot journal says `attached`, and the program on the
 * far side exits a second later. lib/attachChurn carries the measurement, the
 * rule and the sentence; this is only where the answer becomes a BootResult.
 *
 * The controller retries on bounded backoff while the lane is present. The
 * rolling churn window can delay a retry, but cannot permanently strand it.
 */
function refuseChurningLane(spec: SpawnSpec): Extract<BootResult, { ok: false }> | null {
  if (spec.target !== 'lane') return null;
  const stop = churnRefusal(spec.paneId, Date.now());
  if (!stop) return null;
  return {
    ok: false,
    ...churnSentence(laneNamer().name(spec.workspace, spec.workspace, spec.host), stop),
    headline: `${laneNamer().name(spec.workspace, spec.workspace, spec.host)} keeps closing as soon as it opens; waiting to retry`,
  };
}



function tinyLaneAttachBox(
  entry: PaneTerm,
  spec: SpawnSpec,
): { cols: number; rows: number } | null {
  if (spec.target !== 'lane') return null;
  if (!entry.opened) return null;
  let measured: { cols: number; rows: number } | undefined;
  try {
    measured = proposeCard(entry);
  } catch {
    return null;
  }
  if (!measured || !Number.isFinite(measured.cols) || !Number.isFinite(measured.rows)) return null;
  const cols = Math.floor(measured.cols);
  const rows = Math.floor(measured.rows);
  if (!gridBelowAttachFloor(cols, rows)) return null;
  return { cols, rows };
}

/**
 * Spawns the PTY and wires it to `entry`. Resolves, never rejects, so every
 * mount awaiting the same boot renders the same honest outcome.
 *
 * A wrapper over {@link runSpawn} so that every settled outcome, however it was
 * reached, is written down in ONE place. {@link paneBoot} is what closes the
 * PENDING-forever defect, and it can only do that if a failure cannot leave here
 * unrecorded.
 */
async function startPty(runtime: BootingRuntime, spec: SpawnSpec): Promise<BootResult> {
  const entry = runtime.entry;
  /* OWNERSHIP IS SAMPLED HERE, BEFORE ANY AWAIT THAT CAN INTERLEAVE AN EVENT,
   * and carried the rest of the way down. Both callers reach this line with the
   * pane in their hands - a mount effect rendering it, or `warmAttach` holding
   * it off the store - so this is the one moment the question has an uncontested
   * answer: whoever holds the pane NOW is who asked for this attach.
   *
   * ONE LINE LATER IT IS NOT. `proveBeforeSpawn` can take an ssh round trip to
   * the seat's own host, and the operator is free to close the pane while that
   * runs. Read after the await, an estate pane closed during the preflight has
   * already left the store and reads as `harness` - so the write-back at the
   * end of `runSpawn` would find no pane to hand the PTY to, decide the pane was
   * never DMUX's, and leave a real `mosh` running with nothing that will ever
   * show it and no store change coming to wake the reaper. That is the orphan
   * this snapshot exists to prevent, and the reason it is taken at the top of
   * `startPty` rather than at the top of `runSpawn`. */
  const owner = paneOwnerNow(spec.paneId);
  noteBoot(spec.paneId, 'checking the pane');
  /* A PRESS IS THE ONLY THING THAT CLEARS A CHURN STOP, and it clears it here,
   * before the stop is read. The exit handler's standing rule is that a lane
   * coming back from an exit has to be an operator's press; this is that rule
   * from the other end, so the two cannot drift. */
  if (spec.pressed) forgetChurn(spec.paneId);
  let refused: BootResult | null = refuseChurningLane(spec);
  

  if (!refused) {
    const box = tinyLaneAttachBox(entry, spec);
    if (box) {
      noteBoot(
        spec.paneId,
        `${spec.workspace} attached at the default grid, the box is ${box.cols}x${box.rows}`,
      );
    }
  }
  /* THE RECHECK CANNOT BLOCK OR REFUSE ANY MORE (its own charter says why),
   * so this line is now a belt and not a gate: it resolves in a tick, and the
   * deadline race stays only so a future edit that makes the recheck await
   * something again cannot quietly re-create the morning of 2026-08-29,
   * when every restored pane sat on ATTACHING behind a burst of probes. */
  if (!refused) {
    noteBoot(spec.paneId, 'the presence check');
    refused = await proveWithDeadline(proveBeforeSpawn(spec), PROVE_DEADLINE_MS);
  }
  

  if (!refused && spec.target === 'lane' && !spec.pressed
    && bootSettleWanted(useStore.getState().laneBirths[spec.agentId], spec.runtime, Date.now())) {
    noteBoot(spec.paneId, `${spec.workspace} waiting for ${spec.runtime} to boot`);
    const settled = await awaitBootSettle({
      host: spec.host,
      lane: spec.workspace,
      runtime: spec.runtime,
      still: () => generationCurrent(runtime, spec) && !entry.disposed,
      onWord: (word) => noteBoot(spec.paneId, word),
    });
    noteBoot(
      spec.paneId,
      `${spec.workspace} boot settle ${settled.kind} after ${Math.round(settled.waitedMs / 1000)}s and ${settled.reads} reads`,
    );
  }
  if (!generationCurrent(runtime, spec)) {
    noteBoot(spec.paneId, 'stale before the spawn');
    return staleBoot(runtime);
  }
  const result = refused ?? await runSpawn(runtime, spec, owner);
  noteBoot(spec.paneId, result.ok ? 'attached'
    /* The detail rides along because it is the decision's own measurement:
     * a tiny-grid refusal without its cols x rows sent the 2026-08-29 hunt
     * back to the Mac for numbers the refusing function already had. */
    : `${spec.target === 'lane' ? `${spec.workspace} ` : ''}${result.stale ? 'stale' : 'refused'}: ${result.headline}${result.detail ? ` · ${result.detail}` : ''}`);
  clearBootWord(spec.paneId);
  if (result.ok) launchAttached();
  if (!generationCurrent(runtime, spec)) return !result.ok && result.stale
    ? result
    : staleBoot(runtime);
  if (!result.ok && RUNTIMES.get(runtime.paneId)?.kind !== 'failed') {
    rememberFailure(runtime, result);
  }
  /* THE PRESSED ATTACH IS OVER THE MOMENT IT FAILS TO START. Left armed, the
   * seat would sit in a mounted terminal wearing a notice, with its own repair
   * and delete verbs on a panel it can no longer reach; disarmed, the stage goes
   * back to the panel it was pressed from and the fault channel carries the
   * reason - which is the surface that can actually be acted on. */
  if (spec.target === 'lane' && !result.ok && spec.pressed) {
    useStore.getState().disarmAttach(spec.agentId);
    reportFailure(`${spec.pressed} did not attach ${laneNamer().name(spec.workspace, spec.workspace, spec.host)}.`, result.detail ?? result.headline);
  }
  return result;
}

/**
 * `owner` is not SAMPLED here and never may be: it is who owned this pane when
 * `startPty` was entered, which is the only reading the write-back below can
 * use. The answer is interesting only as a CHANGE, and a spawn that took its
 * own reading would be asking after the very preflight it needed the answer
 * from before.
 */
async function runSpawn(
  runtime: BootingRuntime,
  spec: SpawnSpec,
  owner: PaneOwner,
): Promise<BootResult> {
  const entry = runtime.entry;
  try {
    const handle = await spawnPty({
      workspace: spec.workspace,
      /* WHICH VIEW THIS CHILD IS, so the core ends the one it replaces (a view never owns two mosh clients). */
      paneId: spec.paneId,
      cwd: spec.cwd,
      runtime: spec.runtime,
      launch: spec.launch,
      /* Remote targets carry the project host. A blank field alone selects the
       * bridge fallback. Mac ignores the blank host. */
      host: spec.host,
      /* A project transport belongs to both remote targets. */
      transport: spec.transport,
      terminalTarget: spec.target,
      ignoreSize: spec.ignoreSize || undefined,
      /* Each step lands in the boot journal, so a pane stuck on ATTACHING
       * names the await it is inside instead of asking for a guess. */
      onPhase: (word) => noteBoot(spec.paneId, word),
      /* NO GATE AT THE CORE BOUNDARY ANY MORE. This used to re-ask the tiny
       * grid question at the literal moment of the spawn and loop back into the
       * size wait, because a shrink queued behind the refusal would otherwise
       * have spent an old reading on tmux. There is nothing to spend now: the
       * spawn states SPAWN_COLS x SPAWN_ROWS whatever the box reads. Later
       * fits clamp both grids together; the wire also refuses undersized asks.
       * `lib/pty` keeps the hook for callers that need a pre-spawn gate. */
    });
    if (!generationCurrent(runtime, spec)) return staleBoot(runtime, handle.id);
    entry.ptyId = handle.id;
    /* THE SIZE THE CORE JUST OPENED IT AT, taken from the handle rather than
     * from a constant this file imports. `spawnPty` states the size in the
     * payload and reports it back, so this is what the child HAS and not a
     * second copy of a number that could drift from it.
     *
     * OFF THE HANDLE FOR A SECOND REASON. `lib/pty` is mocked whole by 29 test
     * files, so a constant imported from it here would be undefined under every
     * one of them and reaching for it throws on a mock that never declared it.
     * A field on the returned handle is simply absent instead, which reads as
     * "this spawn did not say", and `resizeGrid` measures such a pane against 0
     * exactly as it did before any of this existed. */
    entry.bornCols = handle.cols;
    entry.bornRows = handle.rows;
    /* A LANE'S ATTACH NEVER VOTES ITS WINDOW SHORTER THAN IT WAS BORN, and this is the one line that knows the pane
     * is a lane's: both the lane's own terminal and its muted second view, because the reclaim can promote either to
     * the voter. A shell is left with no floor. See `LANE_VOTE_ROWS`. */
    entry.voteFloor = spec.target === 'lane' ? LANE_VOTE_ROWS : 0;
    // Decode the startup replay on the grid the core actually opened.
    entry.decodingReady = false;
    if (handle.cols > 0 && handle.rows > 0) {
      entry.term.resize(handle.cols, handle.rows);
      entry.cols = handle.cols;
      entry.rows = handle.rows;
    }
    /* What this PTY is, recorded the moment the core accepted it and never
     * touched again. `launchLine` is the one place the default is spelled, so
     * this is the same sentence the inspector and the dialog show for a seat
     * running that line - and the core's `dmux_pty::default_launch` agrees with
     * it, which tests/launch.test.ts holds shut. Written off the SPEC rather
     * than off the seat, because the seat can be edited between now and the
     * moment the plaque is read. */
    entry.ran = spec.target === 'lane'
      ? launchLine({ workspace: spec.workspace, launch: spec.launch })
      : spec.target === 'mac' ? 'shell on Mac' : 'shell on project server';
    /* PROMOTION IS BY RECEIPT, AND THIS IS THE ONE THING BYTES ARE ALLOWED TO
     * DO. On ATTACH ANYWAY the host did not answer, so nothing has been proven
     * and the terminal is wearing a dress that says so. Output means SOMETHING
     * is on the other end of the transport - which is a reason to ask the host
     * again, and nothing more than that. It fires ONE re-probe and the probe's
     * answer is what unlocks the chrome.
     *
     * Design 1's promote-on-first-output is the rejected alternative and this is
     * why: mosh prints banners, and ssh prints errors, so a surface that reads
     * any byte as life eventually draws a live lane over an error message. */
    /* The attach moment starts the pane's byte clock, so a pane that never
     * produces a byte counts its silence from birth rather than never; every
     * chunk restamps it; teardown forgets it. See lib/byteSilence. */
    noteBytes(handle.id);
    /* AND THE ATTACH CLOCK, on the PANE rather than the handle: the reading
     * lib/attachChurn needs is how long each child lived on this pane, across
     * the remounts that give each one a new handle. The record deliberately
     * survives a teardown, because a teardown is exactly what a churning pane
     * does between its attaches; only a press clears it. */
    noteAttachStarted(spec.paneId, Date.now());
    entry.teardown.push(() => dropBytes(handle.id));
    /* EVERY byte this pane types goes through `paneDataHandler`. On a lane it
     * strips mouse reports aimed at hidden veil rows. A bare terminal has zero
     * hidden rows, so the same path carries its data unchanged. Xterm emits text
     * and SGR mouse reports on `onData`, and legacy mouse bytes on `onBinary`;
     * `armPaneInput` subscribes both through the same gate and PTY order. */
    entry.teardown.push(armPaneInput(entry, handle.id));
    /* THE TRANSPORT QUEUE'S TRACE, onto the same capture. Guarded because
     * twenty-nine suites mock lib/pty whole and a missing export throws on
     * access; the spawn may not die for an instrument. */
    try {
      entry.teardown.push(observePtyInput(handle.id, (trace) => {
        observeCapture(entry.capture, 'pty.queue', (c) => c.noteQueue(trace));
      }));
    } catch {
      // No trace on this harness. The snapshot's hook state says so by its counts.
    }
    entry.teardown.push(onPtyExit(handle.id, (code) => {
      entry.exited = { code };
      /* The child's own end, in the journal, beside the attach that started
       * it: see releasePty for the silence this line ends. `disposed` says
       * whether this app was already tearing the pane down. */
      noteBoot(spec.paneId, `exit code=${code} disposed=${entry.disposed ? 1 : 0}`);
      

      if (!entry.disposed) noteAttachEnded(spec.paneId, Date.now(), lastDrawnLine(entry.term));
      dropScan(handle.id);
      entry.notify?.();
      /* THE EXIT RE-PROBE. An exit proves the ATTACH ended and nothing more: the
       * code belongs to the local mosh process, which knows nothing about the
       * tmux session on the far side. So the plaque stays, the banner says ATTACH
       * ENDED, and exactly one point probe goes out to ask the seat's own host
       * what is actually true. `running: true` leaves the seat PRESENT and makes
       * the plaque's reattach sentence honest; `running: false` proves the
       * session gone; no answer holds the seat BLIND, which is never death.
       *
       * This probe only records evidence. The window's autoAttach controller
       * owns retries for every open lane pane, with bounded backoff.
       *
       * AND A PRESSED ATTACH ENDS HERE. BRING UP is a pressed resurrection with
       * an honest failure path, and this is the honest failure path: the arm is
       * dropped, so the seat is back on whatever its receipts say - the exit's
       * own probe routes it to GONE with this code as a microlabel, or leaves it
       * PRESENT with the plaque's reattach sentence, which is now true. */
      if (spec.target === 'lane') {
        useStore.getState().disarmAttach(spec.agentId);
        void reprobe(spec);
      }
    }));

    // Registered BEFORE the store learns the id, so the reaper - which runs off
    // the store update - never sees an unclaimed terminal.
    const live = promoteRuntime(runtime, spec, handle.id);
    if (!live) return staleBoot(runtime, handle.id);
    // Veil upkeep belongs only to a lane. A bare shell never registers.
    if (spec.target === 'lane') {
      entry.teardown.push(armVeilUpkeep(
        entry,
        spec.runtime,
        () => fitPane(entry, Date.now(), true, RESIZE_CAUSE.dockChange),
        { paneId: spec.paneId, lane: spec.workspace },
      ));
    }

    /* SUBSCRIBE AFTER THE SCANNER OWNS WRITE COMPLETION. `onPtyData` drains
     * the core's startup replay synchronously. When this subscription stood
     * above `armVeilUpkeep`, every replay chunk could enter xterm before
     * `scanAfterWrite` existed. On the packaged Mac app the last startup
     * write then completed with no scan, and a quiet Claude prompt kept its
     * status row in xterm while the dock said it could not read the bottom.
     *
     * The PTY module holds up to one MiB until a subscriber arrives, so moving
     * the subscription below the arm loses no bytes. Every drained write now
     * has the scan callback before xterm can complete it, which is the exact
     * order the real terminal requires and does not depend on a renderer
     * receipt. */
    let asked = spec.target !== 'lane' || spec.pressed !== 'ATTACH ANYWAY';
    const output = paneOutputHandler(entry, handle.id);
    let replayWrites = 0;
    let subscribed = false;
    const releaseReplay = () => {
      if (entry.disposed || !subscribed || replayWrites > 0 || entry.decodingReady) return;
      entry.decodingReady = true;
      fitPane(entry, Date.now(), spec.target === 'lane', RESIZE_CAUSE.firstAttach);
    };
    entry.teardown.push(onPtyData(handle.id, (chunk) => {
      if (entry.decodingReady) output(chunk);
      else {
        replayWrites += 1;
        paneOutputHandler(entry, handle.id, () => {
          replayWrites -= 1;
          releaseReplay();
        })(chunk);
      }
      if (asked) return;
      asked = true;
      void useStore.getState()
        .recheckSeat(spec.agentId, spec.host, spec.workspace, { force: true })
        .catch(() => undefined);
    }));

    subscribed = true;
    releaseReplay();

    /* THE REMOTE SIZE ACKNOWLEDGEMENT (FW1 size ownership, 2026-08-18). The
     * grid the closure reads is `entry.cols`/`entry.rows`, the geometry the
     * core acknowledged. A desired or pending resize cannot claim ownership;
     * `term.rows` can be a frame ahead of the acknowledgement. The workspace is the
     * lane the geometry is a fact about, exactly as the dock's intel uses it. */
    /* AND WHAT THIS ATTACH IS (SIZEHOLD, punchlist item 20). A transient second
     * pane was opened with ignore-size and says so, so the watcher knows it may
     * take the vote only when nobody holds it. The re-send is the pane's own
     * size going out once more after the window was given back: the PTY is
     * told the grid the reclaim was for, through the same call every resize
     * uses, and nothing else about the pane is moved. */
    if (spec.target === 'lane') {
      entry.viewerWidth = () => laneViewerWidth(handle.id);
      const viewerFit = scheduleWhenVisible(
        () => fitPane(entry, Date.now(), true, RESIZE_CAUSE.windowDemand), frameFitDelay,
      );
      let viewerWidth = entry.viewerWidth();
      let viewerFloor = viewerScaleFloor();
      const offGeometry = onGeometryChange(() => {
        const next = entry.viewerWidth?.();
        const floor = viewerScaleFloor();
        if (next === viewerWidth && floor === viewerFloor) return;
        viewerWidth = next ?? null;
        viewerFloor = floor;
        viewerFit.schedule();
      });
      entry.teardown.push(() => { offGeometry(); viewerFit.stop(); });
      entry.teardown.push(armLaneGeometry(handle.id, spec.host, spec.workspace, () => (
        entry.cols > 0 && entry.rows > 0 ? { cols: entry.cols, rows: entry.rows } : null
      ), {
        transient: spec.ignoreSize,
        canClaim: () => viewerCanClaim(entry),
        resend: () => {
          // Use this pane's current acknowledgement if a newer fit overtook the read.
          resendPaneGrid(entry);
        },
        

        repaint: () => applyVeil(entry, Date.now(), RESIZE_CAUSE.lockWake),
      }));
    }

    

    if (spec.target === 'lane') {
      /* AFTER THE LAUNCH'S ATTACH BURST (speed pass, 17 Oct 2026): the proof is one ssh a pane, 47 of them inside the
       * burst that attaches the lanes. It is asked at the first idle moment once the burst is over, and at once for a
       * lane attached after it, as it always was; nothing reads it sooner than the lane's own screen would show it. */
      const runtimeId = handle.id;
      let stopRuntimeExit: () => void = () => undefined;
      const cancelRuntimeExit = afterAttachBurst(() => {
        stopRuntimeExit = armRuntimeExit(runtimeId, spec.host, spec.workspace, spec.runtime);
      }, 0);
      entry.teardown.push(() => { cancelRuntimeExit(); stopRuntimeExit(); });
    }

    /* AND WHAT SHIFT+ENTER MEANS IN THIS TERMINAL, off the SAME declared runtime,
     * written here rather than read in the handler so the key path holds no
     * opinion about runtimes at all. Claude Code receives LF, Codex receives
     * ESC CR, and Shell receives an empty sequence so Enter stays unchanged.
     * See `softNewlineFor`. */
    entry.softNewline = softNewlineFor(spec.runtime);

    /* Selected text may become editor keys only on a lane whose runtime owns
     * its composer. Keep this answer separate from the geometry gate so a
     * future non-native runtime cannot inherit replacement by accident. */
    entry.nativeComposer = nativeComposerFor(spec.runtime);

    /* AND WHETHER AN OPTION-CLICK MAY WALK THIS LANE'S CARET, off the SAME
     * declared runtime and written at the same site, for a fact of the same
     * kind: the walk is arithmetic over a composer box the CLAUDE scanner
     * proved. See `caretWalkFor` and `armCaretWalk`. The listener is armed on
     * every runtime and reads this at the click, so the gate is one answer in
     * one place rather than a branch in the wiring. */
    entry.caretWalk = caretWalkFor(spec.runtime);
    entry.teardown.push(armCaretWalk(entry));

    /* AND WHETHER A COMMAND A OVER THIS LANE MAY ARM A REPLACE, off the SAME
     * declared runtime and written at the same site, for a fact of the same
     * kind: the clear is keys typed at a composer box the CLAUDE scanner
     * proved, and only Claude Code has one. See `clearDraftFor` for the
     * measurements and `armReplace` for what the gate protects. The listener
     * armed here is the disarming click, and it is armed on every runtime
     * because an unarmed pane's disarm is a no-op. */
    entry.clearDraft = clearDraftFor(spec.runtime);
    entry.teardown.push(armReplaceRelease(entry));

    /* AND WHETHER ⌃C OVER THIS LANE MEANS CLEAR RATHER THAN INTERRUPT, off the
     * SAME declared runtime and written at the same site, for a fact of a
     * DIFFERENT kind and so from its own answer: this one takes a stop key away
     * from the lane, and it may only be true where the runtime's other stop key
     * was proven to work without it. See `ctrlCClearsFor` for that proof, for
     * the shell refusal, and for what an operator loses where it is true. */
    entry.ctrlCClears = ctrlCClearsFor(spec.runtime);

    /* AND WHETHER AN ENTER MAY BE READ AS A TYPED MODEL COMMAND, off the SAME
     * declared runtime and written at the same site, for a fact of the same
     * kind: the intercept lifts a command line off a composer only the CLAUDE
     * scanner proves, and it exists for a hazard measured on that CLI alone.
     * See `typedCommandFor` and `modelCommandEvent`. */
    entry.typedCommand = typedCommandFor(spec.runtime);

    /* AND WHETHER ⌘Z MAY RETRACT THIS LANE'S QUEUED MESSAGES, off the SAME
     * declared runtime at the same site. See `queueRetractFor` for the
     * measurement and `retractQueueEvent` for the proven-hint gate. */
    entry.queueRetract = queueRetractFor(spec.runtime);

    

    startRuleClay(entry, spec.runtime);

    // Paste images through the same host route as this terminal transport.
    entry.teardown.push(armImagePaste(entry, { host: spec.host, lane: spec.workspace || spec.paneId, remote: spec.target !== 'mac' }));

    /* Finder drops arrive through the native window listener, not the DOM.
     * The terminal types their Mac paths through the same xterm input gate as
     * image paste. */
    entry.teardown.push(armFileDrop(entry, handle.id));

    /* Path links, on EVERY runtime. A shell lane prints paths too, and unlike
     * the chrome scan there is nothing runtime-specific to get wrong: the
     * matcher only ever offers a link for a token this app could open.
     *
     * `spec.host` is blank for Mac, while a remote shell carries the project
     * host or the blank fallback. A Mac shell uses its
     * local `spec.cwd`. A lane ASKS ITS OWN PANE where it is standing and falls
     * back to `spec.hostCwd`, the folder its seat or its project declares, but
     * only when the launch is an online attach. Free text has no session this
     * app can name, so it has no folder to ask for and no reliable base. An
     * estate shell offers no relative links either. */
    try {
      entry.teardown.push(armPathLinks(entry, linkRootsFor(spec)));
    } catch {
      // See armPathLinks: nothing decorative may cost the operator the attach.
    }

    /* The id goes to the pane that asked for it, found by its own id - the
     * operator is free to close panes, switch tabs and walk to another seat
     * while the PTY process is starting, and none of that changes which pane
     * this belongs to.
     *
     * It does change whether that pane still exists. A pane DMUX OWNED WHEN
     * THIS SPAWN WAS ASKED FOR and has lost since was closed mid-spawn: nothing
     * will ever show this terminal, and no store change is coming to wake the
     * reaper, so the process ends here rather than running for the life of the
     * window behind an empty frame. A pane DMUX never owned is not DMUX's to
     * end - that is a harness driving this component directly, and it owns what
     * it mounted.
     *
     * WHICH OF THE TWO THIS IS was settled in `startPty`, before the preflight
     * that stands between the operator's click and this line. Asking now, or at
     * the top of this function, would answer with a store the close has already
     * been written to, and every mid-preflight close would read as a harness
     * pane and orphan its process. */
    if (!useStore.getState().setPanePty(spec.paneId, handle.id) && owner === 'estate') {
      const result: BootResult = {
        ok: false,
        headline: 'the pane was closed before its terminal started',
      };
      disposeLive(spec.paneId, live);
      RUNTIMES.set(spec.paneId, {
        kind: 'failed',
        generation: runtime.generation,
        result,
      });
      return result;
    }
    const fallback = handle.cwdFallback;
    const result: BootResult = {
      ok: true,
      // A remote project's path is a fact about its host, so the Mac may not
      // judge it missing. A local Mac project still reports a real fallback.
      note: fallback && !spec.remote
        ? `${fallback.requested} is missing · started from ${fallback.used}`
        : undefined,
    };
    if (result.note) live.note = result.note;
    return result;
  } catch (err) {
    /* A FAILED SPAWN RE-PROBES, for the same reason an exit does: the app has
     * just learned that something is wrong and knows nothing about what. The
     * attach binary being missing and the lane being gone produce the same
     * headline here, and only the host can tell them apart. */
    if (spec.target === 'lane') void reprobe(spec);
    const message = err instanceof Error ? err.message : String(err);
    // The core names the binary it could not find; repeating its word back is
    // the whole point. Never substitute a guess (this pane once blamed `cmux`
    // for a missing `mosh`).
    if (err instanceof SpawnFailed && err.kind === 'commandMissing') {
      return {
        ok: false,
        headline: `${err.program || 'the attach binary'} not found · SIMUX is a face, not a shell`,
        detail: message,
      };
    }
    return { ok: false, headline: 'the attach failed to start', detail: message };
  }
}

/* ---------- the grid's width table ----------
 *
 * WIDTH AGREEMENT WITH TMUX, and it is load-bearing, not cosmetic. See the
 * long note at the registration site inside buildTerm for what a
 * disagreement costs. What lives here is WHICH table, and why it is not the
 * addon's table unmodified.
 *
 * @xterm/addon-unicode11 ships the Unicode 11 width table. Nine of the ten
 * pictographic glyphs ~/.claude/statusline-command.sh can emit
 * (⏳ ⛔ 🐚 👤 🔄 🔋 🤖 🧠 🧩) are wide in that table, which is the whole
 * reason the addon is here. The tenth is not: `🪫` U+1FAAB, the low-battery
 * glyph, was added in Unicode 13.0, so a Unicode 11 table has never heard of
 * it and falls through to width 1.
 *
 * tmux does not consult a Unicode 11 table at all, so it has no such gap: it
 * measures through the host's own, much newer width table, which knows the
 * glyph. Both halves are MEASURED on this server, not inferred: tmux 3.4
 * paints U+1FAAB two cells (a named probe server at 50x12, cursor column
 * read after printing the glyph, 2026-08-16), and so does glibc 2.39's
 * `wcwidth`; the addon's provider returns 1 for the same codepoint.
 *
 * That gap is reachable exactly when the reading matters most: the script
 * swaps 🔋 for 🪫 at 80 percent used (`battery_icon`), so the pane whose
 * statusline the operator most needs read correctly is the pane whose grid
 * disagreed with tmux by a cell per battery head. Proven end to end on a
 * recorded stream: baton/.tmux-stream-fable5-captures/stream-50x12-lowbat.bin
 * replayed under the bare Unicode 11 table reassembles
 * `⏳ Wed 4:0a0am` - a reset time the lane never printed, carried by a scan
 * that refuses nothing and crops the full block.
 *
 * So the app's grid runs the addon's table with that one codepoint corrected,
 * registered as its own version and activated by name. Pinned by
 * tests/glyphWidthParity.test.ts (every glyph the script can emit measures 2
 * under whatever provider this file activates) and replayed by
 * tests/tmuxStreamReplay.test.ts. */

/** The low-battery glyph the statusline script swaps in at 80 percent used.
 *  U+1FAAB, Unicode 13.0, which is why the Unicode 11 table misses it. */
const LOW_BATTERY = 0x1faab;

/** `🔋` U+1F50B: the healthy battery, the glyph 🪫 stands in the script's own
 *  place beside. It is what the delegation below hands the base provider when
 *  asked about U+1FAAB, because the base provider ALREADY measures this one
 *  two cells and classifies it identically in every other respect (both are
 *  Extended_Pictographic with default emoji presentation, neither combines).
 *  Asking the base about a glyph it agrees with tmux on is what keeps the
 *  override a width correction rather than a reimplementation of the packed
 *  property value xterm's buffer stores. */
const LOW_BATTERY_TWIN = 0x1f50b;

/** The version string DMUX registers its table under and activates by name.
 *  Deliberately not `'11'`: the grid is NOT on the addon's Unicode 11 table,
 *  and `unicode.activeVersion` is the one place a reader can see which table
 *  a live pane is actually on. */
export const DMUX_UNICODE_VERSION = '11-dmux';

/** The addon's Unicode 11 provider, in hand rather than installed.
 *
 *  The addon exports no provider class - its entire public act is
 *  `terminal.unicode.register(new UnicodeV11())` inside `activate` - so it is
 *  activated here against a register-only stand-in, which hands the real
 *  provider over without putting version `'11'` on any terminal. Delegating
 *  to the addon's own instance is the point: DMUX must never carry a copy of
 *  a Unicode table, or the copy is what rots. */
function unicode11Provider(): IUnicodeVersionProvider {
  const registered: IUnicodeVersionProvider[] = [];
  new Unicode11Addon().activate({
    unicode: { register: (p: IUnicodeVersionProvider) => { registered.push(p); } },
  } as unknown as Terminal);
  // Loud, not silent: a future addon that registers nothing (or more than one
  // table) must not leave the pane quietly back on xterm's default V6 widths.
  if (registered.length !== 1) {
    throw new Error(
      `@xterm/addon-unicode11 registered ${registered.length} providers, expected 1`,
    );
  }
  return registered[0];
}

/** The table the app's grid runs: the addon's Unicode 11 provider with
 *  U+1FAAB corrected to the two cells tmux paints it, and nothing else
 *  touched.
 *
 *  BOTH methods are overridden because xterm uses both and they are not
 *  layered: `wcwidth` answers direct width questions, while `charProperties`
 *  is what the input handler consults per codepoint as it writes cells, and
 *  the base provider's `charProperties` computes width from its OWN
 *  `wcwidth`, so overriding `wcwidth` alone would leave every actual buffer
 *  write still one cell short.
 *
 *  EXPORTED for tests/glyphWidthParity.test.ts and
 *  tests/tmuxStreamReplay.test.ts, which measure and replay against the
 *  shipped table itself - a table rebuilt inside a test would prove nothing
 *  about the pane. */
export function dmuxUnicodeProvider(): IUnicodeVersionProvider {
  const base = unicode11Provider();
  return {
    version: DMUX_UNICODE_VERSION,
    wcwidth: (codepoint) => (codepoint === LOW_BATTERY ? 2 : base.wcwidth(codepoint)),
    charProperties: (codepoint, preceding) => base.charProperties(
      codepoint === LOW_BATTERY ? LOW_BATTERY_TWIN : codepoint,
      preceding,
    ),
  };
}







/** The extended-colour indexes Claude Code has been measured drawing its
 *  composer rules in: 37 up to CLI 2.1.245, 244 from 2.1.246. Repainted only on
 *  a lane `ruleClayFor` has already answered for. */
const RULE_FG_INDEXES: readonly number[] = [37, 244];

/** The extended-colour index Claude Code draws the session name tag's own
 *  BACKGROUND in, which is 2.1.245's grammar and only that: 2.1.246 draws the
 *  name as plain glyphs inside the rule's own run. */
const TAG_BG_INDEX = 37;

/** Does this extended colour, in the register it arrived in, name a colour this
 *  app repaints? A foreground is a composer rule in either grammar; a
 *  background is 2.1.245's name tag and nothing else. */
function namesRuleColour(head: number, index: number): boolean {
  if (head === 38) return RULE_FG_INDEXES.includes(index);
  if (head === 48) return index === TAG_BG_INDEX;
  return false;
}

/** A pane's clay, as the three channels an SGR truecolor sequence carries. */
export type PaneClay = readonly [number, number, number];

/** SGR parameters in the shape xterm's parser holds them: a flat list, where a
 *  colon-separated group appears as a nested array of subparameters. */
type SgrParamList = (number | number[])[];



export function ruleClayFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}

/**
 * What a spawn writes on this pane for the rule clay round: whether this seat's
 * measured rule colours are repainted at all.
 *
 * The answer belongs to the seat rather than the pane, and a PaneTerm outlives a seat.
 * An attach reuses the terminal it finds on the pane rather than building a new
 * one, so a second spawn inherits every field the first one wrote. `ruleClay`
 * is therefore rewritten at the spawn, beside `softNewline` and the rest of the
 * per seat answers.
 */
export function startRuleClay(entry: PaneTerm, runtime: Runtime): void {
  entry.ruleClay = ruleClayFor(runtime);
}

/** The clay this pane's focused ring is drawn in, read off the cascade and
 *  split into the three channels an SGR carries. Null when the stylesheet has
 *  not reached this element, which is the same nothing `armedWash` answers, and
 *  null leaves the rewrite off rather than guessing a colour. */
export function paneClay(el: HTMLElement): PaneClay | null {
  let raw = '';
  try {
    raw = getComputedStyle(el).getPropertyValue('--clay').trim();
  } catch {
    // An element detached mid-teardown answers nothing, and nothing is not clay.
    return null;
  }
  const clay = parseColor(raw);
  if (!clay) return null;
  // An SGR carries whole channels, and `parseColor` answers fractions for a
  // percentage form. Rounded here rather than at the sequence, so the value on
  // the entry is the value that goes out.
  return [Math.round(clay.r), Math.round(clay.g), Math.round(clay.b)];
}

/* Terminal glyphs are never rewritten. Session labels are filtered only when
 * the completed grid is scanned, where a refusal cannot destroy output. */

/** What a measured rule colour leaves as in the register it arrived in. */
function clayRegister(head: number, clay: PaneClay): number[] {
  if (head === 38) return [38, 2, clay[0], clay[1], clay[2]];
  return [48, 2, clay[0], clay[1], clay[2]];
}

/**
 * The same SGR with index 37 in truecolor clay, or null when the sequence never
 * names it.
 *
 * BOTH SPELLINGS ARE RECOGNISED, because the parser presents them differently
 * and either may arrive: `38;5;37` is three parameters, while `38:5:37` is one
 * parameter carrying two subparameters, which `toArray` hands over as
 * `[38, [5, 37]]`. Both leave as the flat semicolon form `38;2;R;G;B` - one
 * output shape for two input shapes, and xterm's own `_extractColor` reads that
 * form whichever way the colour came in.
 *
 * Null rather than a rebuilt copy when nothing matched, so the caller leaves
 * the parser's own parameters untouched instead of writing them back
 * identically.
 *
 */
export function clayParams(
  params: readonly (number | number[])[],
  clay: PaneClay,
): SgrParamList | null {
  const out: SgrParamList = [];
  let found = false;
  for (let i = 0; i < params.length; i++) {
    const head = params[i];
    if (head === 38 || head === 48) {
      const next = params[i + 1];
      // `38;5;37`, three plain parameters.
      if (next === 5 && typeof params[i + 2] === 'number'
        && namesRuleColour(head, params[i + 2] as number)) {
        out.push(...clayRegister(head, clay));
        i += 2;
        found = true;
        continue;
      }
      // `38:5:37`, one parameter carrying the index as subparameters.
      if (Array.isArray(next) && next.length === 2
        && next[0] === 5 && namesRuleColour(head, next[1])) {
        out.push(...clayRegister(head, clay));
        i += 1;
        found = true;
        continue;
      }
    }
    out.push(head);
  }
  return found ? out : null;
}

/** The least of xterm's parameter store this rewrite needs. Structural, like
 *  `CursorCore` above, so nothing here depends on a type xterm does not
 *  publish. */
interface SgrParams {
  maxLength: number;
  length: number;
  params: Int32Array;
  toArray(): SgrParamList;
  reset(): void;
  addParam(value: number): void;
  addSubParam(value: number): void;
}

/** The least of xterm's core this colour rewrite needs. It deliberately has no
 *  printer seam: terminal glyphs are handed directly to xterm. */
interface SgrCore {
  registerCsiHandler?(
    id: { final: string },
    handler: (params: SgrParams) => boolean,
  ): unknown;
}

/**
 * Put the clay rewrite in front of xterm's SGR handler on this pane's terminal.
 *
 * Armed on EVERY runtime and gated at the sequence by `entry.ruleClay`, which
 * the spawn writes off the seat's declared runtime. That is the shape
 * `armCaretWalk` and `armReplaceRelease` already use, and it is what keeps the
 * runtime decision one answer in one place rather than a branch in the wiring:
 * a terminal built before its spawn is known cannot be armed conditionally, and
 * an unarmed pane's rewrite is a boolean read and a return.
 */
export function registerRuleClay(entry: PaneTerm): void {
  const core = (entry.term as unknown as { _core?: SgrCore })._core;
  if (typeof core?.registerCsiHandler !== 'function') return;
  core.registerCsiHandler({ final: 'm' }, (params: SgrParams): boolean => {
    if (!entry.ruleClay || !entry.clay) return false;

    let extended = false;
    for (let i = 0; i < params.length; i++) {
      if (params.params[i] === 38 || params.params[i] === 48) {
        extended = true;
        break;
      }
    }
    if (!extended) return false;

    const rewritten = clayParams(params.toArray(), entry.clay);
    if (!rewritten) return false;
    let count = 0;
    for (const item of rewritten) if (!Array.isArray(item)) count++;
    if (count > params.maxLength) return false;

    params.reset();
    for (const item of rewritten) {
      if (Array.isArray(item)) for (const sub of item) params.addSubParam(sub);
      else params.addParam(item);
    }
    return false;
  });
}



export function registerClipboardOsc(term: Terminal): void {
  /* A TERMINAL WITHOUT A PARSER IS A TEST DOUBLE, not a broken xterm. Several
   * suites build `buildTerm` against a stub that carries only the fields they
   * assert on, and reaching through `parser` on one of those throws before the
   * case under test ever runs. Skipping here costs nothing real: the handler's
   * own behaviour is proven against a REAL `Terminal` in
   * tests/clipboardOsc.test.ts, where a control run shows all six cases fail
   * without it. */
  const parser: Terminal['parser'] | undefined = term.parser;
  if (typeof parser?.registerOscHandler !== 'function') return;
  parser.registerOscHandler(52, (raw: string): boolean => {
    const semi = raw.indexOf(';');
    if (semi < 0) return true;
    const payload = raw.slice(semi + 1);
    if (payload === '?' || payload === '') return true;
    if (payload.length > OSC52_MAX_BASE64) {
      reportFailure(
        'A pane tried to copy more than this app will carry.',
        `${payload.length} base64 characters, ${OSC52_MAX_BASE64} is the most it accepts`,
      );
      return true;
    }
    let text: string;
    try {
      const binary = atob(payload);
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      text = new TextDecoder().decode(bytes);
    } catch {
      reportFailure(
        'A pane sent a copy this app could not read.',
        'the clipboard sequence was not valid base64',
      );
      return true;
    }
    void navigator.clipboard.writeText(text).catch((err: unknown) => reportFailure(
      'A pane copied, but the clipboard refused it.',
      err instanceof Error ? err.message : String(err),
    ));
    return true;
  });
}

/** THE PARSE SEAM: xterm's onWriteParsed, observed behind the boundary. The
 *  walk's own counter keeps its meaning (counting only when the flag was on at
 *  construction) and keeps counting whatever the instrument does. */
export function paneParseHandler(
  entry: { capture?: PaneCapture; walkRender: WalkRenderState },
  walkAtBuild: boolean,
): () => void {
  return () => {
    observeCapture(entry.capture, 'parse', (c) => c.noteParsed());
    if (!walkAtBuild) return;
    entry.walkRender.parsedCount += 1;
    entry.walkRender.lastParsedAt = Date.now();
  };
}

/** THE RENDER SEAM: xterm's onRender, observed behind the boundary, then the
 *  walk's count and the caret paint, which run whatever the instrument does. */
export function paneRenderHandler(entry: PaneTerm): (range: { start: number; end: number }) => void {
  return (range) => {
    observeCapture(entry.capture, 'render', (c) => c.noteRender(range));
    noteWalkRender(entry, range);
    paintCaret(entry);
  };
}

/** Every live terminal the capture door can read. Added in `buildTerm`,
 *  removed by the entry's own teardown and, whatever a disposer throws, by
 *  `disposeTerm`. Exported for the disposal test only. */
export const CAPTURED_PANES = new Set<PaneTerm>();

/** One entry as the snapshot reader sees it: the capture, the DOM it may read,
 *  the buffer coordinates, the veil's applied values and the scanner's own
 *  reading of the composer when it has one. Nothing here is written. */
export function captureSourceOf(entry: PaneTerm): CaptureSnapshotSource {
  return {
    capture: entry.capture,
    host: entry.host,
    ptyId: entry.ptyId,
    caret: entry.caret,
    term: entry.term,
    veil: {
      veilRows: entry.veilRows,
      veilHiddenRows: entry.veilHiddenRows,
      veilLag: entry.veilLag,
      veilSeq: entry.veilSeq,
      boxRows: entry.boxRows,
      gridFloor: entry.gridFloor,
      chromeScanned: entry.chromeScanned,
      dressed: entry.veilDressed ?? null,
      typedAt: entry.typedAt ?? null,
      outputAt: entry.outputAt ?? null,
      opened: entry.opened,
      cols: entry.cols,
      rows: entry.rows,
      walkRender: { ...entry.walkRender },
    },
    composer: entry.ptyId ? paneScan(entry.ptyId) : null,
    boot: bootOf(entry),
  };
}

/** The boot journal's last word for the pane this terminal is mounted in, or
 *  null when it has no pane or the pane stopped narrating. */
function bootOf(entry: PaneTerm): string | null {
  const paneId = entry.ptyId ? PTY_PANES.get(entry.ptyId) : undefined;
  return paneId ? bootWord(paneId) : null;
}

/* THE READ ONLY DOOR ON THE SHIPPED BUNDLE. There is no inspector on the
 * packaged app, so `window.__DMUX_PANE_CAPTURE__.read()` is how a snapshot is
 * taken there and `.write()` how it lands in the app data folder. Installed at
 * module load, once, and it draws nothing. */
if (typeof window !== 'undefined') {
  installPaneCaptureDoor({
    sources: () => Array.from(CAPTURED_PANES).map(captureSourceOf),
    /* THE PROCESS IDENTITY SEAM (Astra A4, completion 3). The instrument does
     * not reach for the core itself, so the app supplies the one call here and
     * lib/paneCapture stays testable without a Tauri runtime. It runs on the
     * WRITE path only. */
    processIdentity: (ptyId) => ptyProcessIdentity(ptyId),
    /* THE CAMERA, on the same seam (Astra A4, completion 2). The name the
     * bracket gives becomes the file's own, so a shot and the frozen slots
     * around it carry one label.
     *
     * IT IS A NAME AND NOT A PATH, and this line is where that used to go
     * wrong. It passed exactly this string as a PATH, and the core fenced it
     * by canonicalising its parent, which for a bare filename is the empty
     * path: every save through the shipped trigger failed with ENOENT while
     * the tests passed over a camera stub (Astra VERDICT-5 item 3). The core
     * now owns the folder and the reservation; the label stays ours.
     *
     * THE LABEL IS STILL SCRUBBED HERE, and the core scrubs it again. Not
     * belt and braces for its own sake: the core's sanitiser is the one that
     * decides, but a caller's label reaching the boundary with a separator in
     * it would mean this app tried, and the returned path is read back by
     * people. Two cheap guards beat one clever one. */
    screenshot: (name) => captureWindowShot(
      `pane-shot-${name.replace(/[^a-zA-Z0-9._-]+/gu, '-')}-${Date.now().toString(36)}`,
    ),
  });
}

export function buildTerm(container: HTMLElement, fontSize: number): PaneTerm {
  const host = document.createElement('div');
  host.className = css.xtermHost;

  /* The dot pulse and the expand transform are dropped under reduced motion; a
   * blinking caret is the same class of movement, so it goes too. Read once and
   * used twice - the caret's blink and xterm's own must never disagree. */
  const blink = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const term = new Terminal({
    // Set HERE and nowhere else: xterm reads this when it builds the renderer,
    // and turning it on afterwards does not rebuild one.
    allowTransparency: true,
    /* Required by the width table registered below: `term.unicode.register`
     * is proposed API in this xterm line and throws without this flag.
     * Nothing else in DMUX uses proposed API. */
    allowProposedApi: true,
    fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
    fontSize,
    lineHeight: 1.62,
    cursorBlink: blink,
    /* xterm draws no cursor in this app; DMUX draws its own. See paintCaret for
     * why (no cursor-height option exists, and the design's caret is 17.5px in
     * a 21.06px cell) and the .caret rule for the renderer trade-off.
     *
     * These three still matter, because "suppressed" is done two different ways
     * and each covers what the other cannot:
     *
     * - `cursorInactiveStyle: 'none'` is a real off switch - the renderers skip
     *   the cursor rectangle entirely - but the option only exists for the
     *   UNFOCUSED state. There is no 'none' for `cursorStyle`.
     * - The focused state is therefore suppressed by colour, via a transparent
     *   `cursor` in the ITheme above.
     *
     * `bar` and width 1 are what the focused cursor would be if the theme ever
     * failed to reach the renderer - a hairline in the right place rather than
     * xterm's default `block`, which is a filled cell of accent colour. It is a
     * fallback shape, not the shape the operator sees. */
    cursorStyle: 'bar',
    cursorInactiveStyle: 'none',
    cursorWidth: 1,
    scrollback: 5000,
    /* Readability floor, applied by xterm against the background each glyph is
     * ACTUALLY drawn on.
     *
     * The sixteen-slot palette below fixes the colours DMUX chooses. It cannot
     * fix three things, and the operator hit two of them within minutes of the
     * palette landing:
     *   · an ANSI colour used as a BACKGROUND (SGR 40-47). The palette was
     *     designed and measured as foreground-on-pane; a status band painted in
     *     `yellow` with the normal foreground on top measured 2.45:1.
     *   · `dim`/faint (SGR 2), which xterm renders by blending toward the
     *     background - on the PAPER register that walks light text into a light
     *     ground. Measured 1.05:1, effectively invisible.
     *   · 256-colour and 24-bit escapes, which no sixteen-slot palette reaches
     *     at all, and which Claude Code and most modern TUIs emit freely.
     *
     * 4.5 is the WCAG AA figure the rest of this app is held to. It only acts
     * when the pair is genuinely too close, so the palette's intended colours
     * survive everywhere they are already legible.
     *
     * This cannot be caught by `npm run audit:contrast`: that walks the DOM, and
     * WebGL paints every terminal glyph into a canvas. The terminal's contrast
     * has no automated floor other than this one. */
    minimumContrastRatio: 4.5,
    theme: xtermTheme(container),
  });

  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);

  /* WIDTH AGREEMENT WITH TMUX, and it is load-bearing, not cosmetic. The
   * remote side is tmux, and tmux measures the estate's statusline glyphs
   * (👤 🤖 🧠 🔋 ⏳ ...) TWO cells wide. xterm's default width table is
   * UnicodeV6, which measures them ONE. Under that disagreement tmux's
   * write-through wraps landed one cell later per preceding emoji and
   * absorbed the next fragment's leading bytes onto the wrong row; tmux's
   * per-row cursor-addressed repaints then overwrote the head of those rows
   * and left the absorbed bytes behind as stale tails still flagged
   * `isWrapped` - which the statusline join, trusting the flag, concatenated
   * into a row the lane never printed (a duplicated bar glyph, a nine-block
   * 5H battery; the 2026-08-15 adversarial round's root defect, proven off a
   * recorded client byte stream and pinned by
   * tests/tmuxStreamReplay.test.ts). The two lines below register DMUX's
   * table and activate it by name, and after that both grids wrap every row
   * the statusline script can print at the same cell.
   *
   * They wrap the same because of the OVERRIDE, not because the two sides
   * share a table. tmux is on no Unicode 11 table - its own is many
   * revisions newer - and the addon's Unicode 11 table misses the
   * low-battery glyph the script swaps in at 80 percent used. What DMUX
   * activates is the addon's table with that one codepoint corrected to
   * tmux's measured width; `dmuxUnicodeProvider` above carries the
   * measurements and the reasoning.
   *
   * ORDER IS PART OF THE FIX. This runs before `open()`, before the host is
   * in the document and before any byte is written, because widths are
   * resolved as cells are written: a provider activated after the first
   * write leaves everything already in the buffer measured on the old table.
   *
   * `term.cols` semantics do not change - the grid is the same width in
   * cells - but RENDERED wrap points move, so emoji-heavy rows can occupy
   * more grid rows than before. The veil is unaffected: rowVeil's geometry
   * is rows-and-pixels, and the scan counts whatever rows the grid actually
   * shows. */
  term.unicode.register(dmuxUnicodeProvider());
  term.unicode.activeVersion = DMUX_UNICODE_VERSION;

  registerClipboardOsc(term);

  // open() measures a cell, so the host has to be in the document first.
  container.appendChild(host);

  const caret = document.createElement('div');
  caret.className = blink ? `${css.caret} ${css.caretBlink}` : css.caret;
  // Nothing to point at until the first paint has a measured cell.
  caret.style.display = 'none';

  const teardown: (() => void)[] = [];
  const entry: PaneTerm = {
    term, fit, search, host, caret, caretKey: '', card: null,
    veilRows: 0, veilHiddenRows: 0, mouseEcho: newMouseEchoGuard(),
    veilLag: 0, veilSeq: 0, lockTimer: 0,
    chromeScanned: false, gridFloor: 0, voteFloor: 0, veilDressed: undefined, onVeilDress: null,
    walkRender: {
      parsedCount: 0, lastParsedAt: 0, renderCount: 0, lastRenderAt: 0,
      lastRenderRange: null, lastRenderDomTextLength: 0,
    },
    softNewline: '', caretWalk: false, nativeComposer: false,
    clearDraft: false, ctrlCClears: false,
    typedCommand: false, queueRetract: false, ruleClay: false,
    clay: paneClay(container),
    ptyId: '', cols: 0, rows: 0, bornCols: 0, bornRows: 0, boxRows: 0, lock: NO_LOCK,
    opened: false, ran: '', exited: null, notify: null, claim: null, teardown,
    disposed: false, releasedPty: '',
    capture: new PaneCapture(),
  };
  teardown.push(armRealWalkRead(entry));
  /* THE PARSE HOOK GOES ON NOW, unconditionally (Astra A4). The walk's own
   * counter keeps its old meaning, counting only when the flag was on at
   * construction, so its zero still says "not walking"; the capture's count
   * says how many writes really parsed, and a terminal whose xterm has no
   * hook says 'unsupported' rather than zero. */
  const walkAtBuild = realWalkEnabled();
  if (typeof term.onWriteParsed === 'function') {
    const parsed = term.onWriteParsed(paneParseHandler(entry, walkAtBuild));
    teardown.push(() => parsed.dispose());
    entry.capture.markParseHook('installed');
  } else {
    entry.capture.markParseHook('unsupported');
  }
  CAPTURED_PANES.add(entry);
  teardown.push(() => { CAPTURED_PANES.delete(entry); });
  entry.repaintCaret = () => paintCaret(entry);

  /* The clay rewrite goes on the parser now, before a byte is written, for the
   * reason the width table above goes on now: a handler registered after the
   * first write leaves everything already in the buffer painted the old way.
   * It stays inert until the spawn writes `ruleClay`. */
  registerRuleClay(entry);

  /* Drag selection is clamped AT THE SOURCE, so what is clamped is what the
   * operator can watch being clamped: a drag that crosses the veil's clip
   * line is reissued ending at the last visible row, and `terminalSelection`
   * then returns what xterm actually has, unfiltered. Rewriting a returned
   * selection instead would be the lie. Reentry terminates: the reissued
   * selection is inside the clamp, so the second pass changes nothing.
   * Guarded like `registerLinkProvider` in armPathLinks, and for the same
   * stated reason: this wiring is protective trim, the attach is the
   * product, and a harness terminal without the hook must not cost it. */
  if (typeof term.onSelectionChange === 'function') {
    const clamped = term.onSelectionChange(() => clampSelection(entry));
    teardown.push(() => clamped.dispose());
  }

  /* onRender is the one hook that covers every way the caret can move - output,
   * a keystroke, a scroll, a resize, a buffer switch - because all of them end
   * in a render. onCursorMove is not enough on its own: scrolling the viewport
   * moves the caret on screen without moving the cursor in the buffer. */
  const painted = term.onRender(paneRenderHandler(entry));
  teardown.push(() => painted.dispose());
  entry.capture.markRenderHook('installed');

  // The one key handler this terminal has. Recorded before open(); nothing is
  // typed into a terminal that has not been opened yet.
  term.attachCustomKeyEventHandler(paneKeyHandler(entry));

  /* The one measurement everything downstream inherits. Bytes arriving before
   * this land in xterm's buffer and paint on open, so nothing is lost by
   * waiting - see monoFontReady for what is being waited on. */
  const openOnce = () => {
    if (entry.opened) return;
    entry.opened = true;
    term.open(host);
    /* A terminal built parked (its host is in the lot) starts with its sheets out of the page's matching. */
    if (host.closest(`#${PARKING_LOT_ID}`)) holdTermSheets(host, true);
    mapViewerMouse(term, host);
    // Replay may have been scanned before the font and screen existed.
    entry.scanAfterWrite?.();
    /* xterm makes its textarea in open() and never again, so the observers go
     * on here, once, before any keystroke can reach it. What was written
     * before this point is recorded on the hook state as `writesBefore`. */
    let offInput: () => void = () => undefined;
    observeCapture(entry.capture, 'input.attach', (c) => {
      offInput = c.attachInput(host.querySelector<HTMLTextAreaElement>('textarea.xterm-helper-textarea'));
    });
    teardown.push(() => offInput());
    if (rendererForSurface(isTauri()) === 'webgl') loadWebgl(term, teardown);
    // The screen element exists only after open(); adopt the caret onto it now
    // rather than wait for output that an idle pane may never produce.
    paintCaret(entry);
  };

  if (monoFontLoaded()) openOnce();
  else void monoFontReady().then(openOnce);

  return entry;
}

/** The packaged app uses xterm's DOM renderer so a window resize cannot leave
 * a stale GPU canvas between the operator and the already parsed grid. */
export function rendererForSurface(nativeApp: boolean): 'dom' | 'webgl' {
  return nativeApp ? 'dom' : 'webgl';
}

/** How long after a LOST WebGL context this pane tries to win one back, and
 *  how many times it will try over the terminal's whole life.
 *
 *  The delay is not a guess about restoration: the addon has already waited
 *  its own 3s `webglcontextrestored` window before `onContextLoss` fires, so a
 *  loss that reaches DMUX is final for THAT context and a fresh addon is the
 *  only road back. The delay here only keeps a browser under real GPU
 *  pressure from being asked again in the same breath. The cap is the old
 *  behaviour as the last resort: past it the pane stays on the DOM renderer
 *  exactly as every loss left it before 2026-08-18.
 *
 *  WHY RETRY AT ALL, measured on the feel bench (scripts/terminal-feel-bench
 *  .mjs, headless Chromium, this box, 2026-08-18): the DOM renderer answers a
 *  keystroke echo at 10.7ms median against WebGL's 7.1ms, and paints a 10kb
 *  paste in 16.3ms against 7.8ms. One lost context used to buy that slower
 *  pane for the life of the window, silently, which is exactly the kind of
 *  "sluggish and I can't pinpoint why" a permanent degrade produces. */
const WEBGL_RETRY_MS = 3000;
const WEBGL_RETRY_MAX = 5;

/** Explicitly lose a canvas's WebGL2 context, if it has one.
 *
 *  `getContext('webgl2')` on a canvas that ALREADY holds a WebGL2 context
 *  returns that same context; on a canvas holding a 2D context it returns
 *  null; on a canvas with no context at all it would CREATE one, which is
 *  why the caller only ever hands this the canvases a failed WebGL attach
 *  left behind (the addon obtains its context before it appends its canvas,
 *  so a bare canvas is not a shape that path produces). `WEBGL_lose_context`
 *  is the one sanctioned way to free a context before its canvas is
 *  collected, and the canvas here will NOT be collected: the half-built
 *  renderer that owns it is still referenced from an option-change listener
 *  the addon registered before it faulted, and that listener is xterm's, not
 *  ours to remove. */
function loseWebglContext(canvas: HTMLCanvasElement): void {
  let gl: unknown = null;
  try {
    gl = canvas.getContext('webgl2');
  } catch {
    // A canvas whose context cannot be asked for has none to lose.
  }
  if (!gl || typeof (gl as WebGL2RenderingContext).getExtension !== 'function') return;
  const ext = (gl as WebGL2RenderingContext).getExtension('WEBGL_lose_context');
  if (ext && typeof ext.loseContext === 'function') ext.loseContext();
}

/** The WebGL renderer, or silence. Separated only so the font gate above reads
 *  as one decision rather than a wall of renderer setup. */
function loadWebgl(term: Terminal, teardown: (() => void)[]): void {
  let ended = false;
  let timer = 0;
  let losses = 0;
  teardown.push(() => {
    ended = true;
    if (timer && typeof window !== 'undefined') window.clearTimeout(timer);
  });
  const attach = (): void => {
    /* THE CANVASES THAT WERE THERE BEFORE THIS ATTEMPT, so a failed attach can
     * remove exactly what it added and nothing else. Measured on the addon
     * (0.18): its renderer creates its canvas, obtains the WebGL2 context,
     * appends the canvas to `.xterm-screen` and only THEN builds its GL state;
     * its own canvas removal is registered after that build succeeds. A build
     * that faults therefore throws out of `term.loadAddon` with a live context
     * and its canvas (plus the link layer's canvas, appended earlier in the
     * same constructor) left in the screen element, owned by a renderer object
     * nothing can reach. Codex round 3 (2026-08-18) drove exactly that fault
     * and counted one live context and two canvases per failed attach. */
    const screen = term.element && typeof term.element.querySelector === 'function'
      ? term.element.querySelector<HTMLElement>('.xterm-screen')
      : null;
    const before = new Set<Element>(screen ? Array.from(screen.querySelectorAll('canvas')) : []);
    let webgl: WebglAddon | null = null;
    let loss: { dispose(): void } | null = null;
    try {
      /* WebGL is kept, and it is transparent. Transparency is the design
       * requirement and would have won a conflict, but there is no conflict in
       * this addon version (0.18): the context is created with the default
       * `alpha: true` and `preserveDrawingBuffer: false`, so the drawing buffer
       * is cleared to transparent black after every composite; the one
       * full-viewport paint is RectangleRenderer's clear rectangle, whose RGBA
       * comes straight from the theme background including its alpha; and cells
       * on the default background emit no rectangle at all. A zero-alpha
       * --pane-ground therefore leaves the canvas genuinely empty between the
       * glyphs, with no ghosting, because every visible cell is re-drawn each
       * frame. Photographed in the packaged app with WebGL live: the 32px grid
       * measures through the terminal field on a 64-device-pixel period in both
       * registers, where before the fix the same region was a single flat
       * rgb(0,0,0). */
      const addon = new WebglAddon();
      webgl = addon;
      /* A parked terminal can still lose its context; dropping the addon falls
       * back to xterm's DOM renderer rather than leaving a dead canvas. Since
       * 2026-08-18 the fall is no longer for ever: a bounded retry re-runs this
       * same decision, and if WebGL2 is really gone the catch below leaves the
       * DOM renderer standing exactly as it always did. */
      const onLoss = addon.onContextLoss(() => {
        onLoss.dispose();
        try {
          addon.dispose();
        } catch {
          // A context loss mid-teardown has nothing left to dispose.
        }
        losses += 1;
        if (ended || losses > WEBGL_RETRY_MAX || typeof window === 'undefined') return;
        timer = window.setTimeout(() => {
          timer = 0;
          if (!ended) attach();
        }, WEBGL_RETRY_MS);
      });
      loss = onLoss;
      term.loadAddon(addon);
      teardown.push(() => {
        onLoss.dispose();
        try {
          addon.dispose();
        } catch {
          // Disposed already by its own loss handler; nothing left to end.
        }
      });
    } catch {
      /* No WebGL2 in this webview, or the addon faulted after it had one. Either
       * way xterm renders through the DOM from here, and either way this attach
       * leaves NOTHING behind: the addon is disposed (xterm registered it in its
       * addon list before activating it, so an undisposed failure stays listed
       * for the terminal's life), and every canvas this attempt appended is
       * removed with its context explicitly lost. No retry is scheduled from
       * here: a retry follows a LOSS, which is the addon telling us a context it
       * had is gone; a fault while winning one is the DOM renderer's cue to
       * stand. */
      if (loss) loss.dispose();
      if (webgl) {
        try {
          webgl.dispose();
        } catch {
          // A constructor that threw left nothing to dispose; a partial
          // activation disposes what it registered.
        }
      }
      if (screen) {
        for (const canvas of Array.from(screen.querySelectorAll('canvas'))) {
          if (before.has(canvas)) continue;
          loseWebglContext(canvas);
          canvas.remove();
        }
      }
    }
  };
  attach();
}
