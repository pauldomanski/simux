


import {
  memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, Ref, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hasHeldDraft, holdDraft, resetDraftBufferForTest, takeHeldDraft } from '../../lib/draftBuffer';
import { appDataDir, join } from '@tauri-apps/api/path';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { presenceOf, showAgent, useStore } from '../../store/useStore';
import { withAbout } from '../../lib/claudeStage';
import { stageAboutLink } from '../../lib/stageAbout';
import { paneHasComposer, paneKind, paneTerminalTarget, type AgentStatus, type Pane, type Project, type Session } from '../../types/estate';
import FaultMark from '../FaultMark';
import { TerminalInputControls } from '../terminal/TerminalInputControls';
import AccountSwitcher from './AccountSwitcher';
import StatusStrip, {
  AccountMark,
  type StripAccount, type StripModel, type StripRead, type StripWindowRow,
} from './StatusStrip';
import BlockCaret, { type BlockCaretHandle } from './BlockCaret';
import ModelMenu, {
  codexMenuModel, useEscapeCloses, type CodexMenuModel,
} from './ModelMenu';
import Glyph from './Glyph';
import { cn } from './DockSheet';
import { BG_FOOT, type BgModel, type BgRow } from '../../lib/backgroundTypes';
import {
  backgroundMemoryFor, backgroundModel, emptyBackgroundModel, keepBackgroundMemory,
} from '../../lib/backgroundWork';
import { hubPills, type HubBarFeed } from '../../lib/hubPill';
import { hubPlacesFresh, hubServerNow } from '../../lib/hubWaiting';
import { bgPanelWaiting } from '../../lib/backgroundStates';
import { localClockTimes, macZone } from '../../lib/macClock';
import {
  chromeActionable, chromeAsksOperator, codexWorkerRow, composedEffort, fableAged, fableTombstoned, isSessionRow,
  isWorkflowRow, ruleMarkPolicy, ruleWasRead, spentWallNote, statuslineRead, statuslineSeat, taskRead,
  wallNote, workRead,
  type CodexWorkerRead, type StatuslineWindow,
} from '../../lib/chrome';
import {
  INTEL_READ_CLOCK_MS, drawnLaneRead, fetchLaneIntel, holdSlowRead, keptReadSentence, intelFixtureHolds, intelFixtureVersion, isDispatcherKind,
  isWorkerKind, onIntelFixtureChange,
  sidecarFresh, INTEL_REFRESH_MS,
  type CodexWorkerItem, type HeldLaneRead, type LaneIntelRead, type LaneItem,
  subagentTally,
  isCodexKindWord,
  laneJobsOf,
} from '../../lib/laneIntel';
import { laneJobsPill } from '../../lib/laneJobsPill';
import { useSeatReadingDrawn } from '../../lib/seatReadingDrawn';
import {
  backText, batteryState, percentText, relayedResetAt, relayedResetClockText, relayedResetText, resetText,
  spentFor, tone, toneVar, windowsFor, windowShort, type WindowKey,
} from '../../lib/headroom';
import {
  ESTATE_HOST, fetchSeatUsage, matchStatuslineSeat, modelGlyph, seatHostFor, seatWord as harnessWord, useLaneSeatIdentity,
  planLabel, staleAgeWord, seatWindowAge, seatWindowFreshness, seatWindowNote, seatWindowState, windowAgeText,
  residentByHomeLogin, residentRead, seatFamily, type ResidentRead, type Seat, type SeatUsage,
} from '../../lib/seats';
import {
  STATUSLINE_SETTLE_MS, heldFrame, onVeilChange, paneScan, rememberHeldFrame,
  statuslinePublishedAt, statuslineSettled, veilVersionFor,
} from '../../lib/veil';
import { modelWhole, readNames, readTypeset, usageUnread, useRecoveringFigures, USAGE_UNREAD } from '../../lib/bandRead';
import { linkDead, linkDownSince, onLinkHealthChange, reconnectAsked, reconnectState, reconnectView, replacedPty } from '../../lib/linkHealth';
import { ESTATE_SILENT_WINDOW_MS } from '../../lib/estateServerWatch';
import { forgetLaneReading, forgetLanesExcept, keepLaneReading, keptAgeWord, laneKeptReading, markLaneGap } from '../../lib/laneKeptReading';
import { noteModelSeen } from '../../lib/seenModels';
import { agentAsking } from '../../lib/attention';
import { isAssistantLane } from '../../lib/assistantLane';
import {
  choicePressable, paneChoices, sendLaneAnswer, type DialogChoice,
} from '../../lib/laneAnswer';
import {
  onRuntimeExitChange, paneRuntimeExit, runtimeExitVersion,
  fetchPaneProcesses, residentCodexChain, runtimeProcess,
} from '../../lib/runtimeExit';
import { DOCK_CLOCK_MS, publishDockTop, trackDockElement } from '../../lib/dock';
import { LAYOUT_INTENT, noteLayoutIntent } from '../../lib/resizeLog';
import {
  bandSettled, deliverSequence, draftPlaceholder, laneLife,
  messageWithAttachments,
  NOTHING_TO_SEND,
  sendBlock, SETTLE_CEILING_MS, SETTLE_MAX_MS, trackComposerArea, setComposerAway, focusComposer,
} from '../../lib/composer';
import { summonBox, typedToTheLane, typesToTheLane, useBoxAway } from '../../lib/oneBox';
import { keysBackToBoxAfterPaint } from '../../lib/boxKeyboard';
import { chromeScanner } from '../../lib/codexChrome';

/* lib/effortConfirm is GONE, module and all, and nothing replaces it. The
 * dock's effort pick used to type `/effort <word>` and then answer the chooser
 * that command raises on a cached lane; it presses the lane's own picker now,
 * and the picker's `s` raises no chooser at all (measured 2026-08-25 on
 * 2.1.245: the Max and Ultracode rungs applied with nothing in between). With
 * the typed door moved onto the same picker, nothing in this app can raise that
 * question any more, so a reader running on every scan looking for it was a key
 * hunting for somebody else's dialog to land in. */
import {
  laneEffort, reconcileLaneEffort, rememberLaneEffort, witnessLaneEffort,
} from '../../lib/laneEffort';
import {
  cancelEffortCommand, confirmEffortCommand, effortHeldLine, runEffortCommand,
} from '../../lib/effortTyped';
import LabPick, { useLabOffered } from './LabPick';
import {
  labBarWindows, labChipSpoken, labChipWords, labModelDoor, toggleLabCard, useLabStore,
} from '../../lib/labSwitch';
import { isPublicEdition } from '../../lib/edition';
import { useMachineLacks } from '../../lib/machineLacks';
import { useAgentStartWord } from '../onboarding/agent/startWord';
import { isTauri, onPtyExit, writePty } from '../../lib/pty';
import { reportFrontLane } from '../../lib/frontLane';
import { routeBoxKey } from '../../lib/boxKeys';
import { interruptLane, LANE_INTERRUPT_BYTES } from '../../lib/laneInterrupt';
import { isComposingKey } from '../../lib/keyMap';
import { PRESS_COPY_NOT_SENT, pressCopyClosed } from '../../lib/pressCopy';
import { AGY_PAUSED_WORDS, useAgyPaused } from '../../lib/agyBridge';
import { isAntigravity } from '../../lib/chatRuntime';
import { geminiLead, useGeminiMeter } from '../../lib/geminiMeter';
import { awayBeyondKeys, stepHome } from '../../lib/escapeHome';
import { escapeHomeState } from '../../lib/shortcuts';
import { hqUpNow } from '../../lib/hqTrail';
import { useHqEscWords } from '../../lib/hq';
import { lastEscapeSpentAt, markEscapeSpent } from '../../lib/escapeLayer';
import { navKeyBytes } from '../../lib/caretWalk';
import { useInputBar, resetInputHistoryForTest, UploadGlyph, UPLOAD_TIP } from './inputBar';
import QueuedPill from './QueuedPill';
import NoticePills from './NoticePills';
import { noteLaneInFront, pressSeatsTrayDoor, useSeatsTrayOut } from '../../lib/seatsTrayDoor';
import { ultracodeRun, type UltracodeRun } from '../../lib/ultracodeRun';
import { resetOutboxForTest, undoNewestHeld, watchRestoredWake, type OutboxSend } from '../../lib/composerOutbox';
import { sendTyped, typedOutbox, type TypedMessage } from './typedSend';
import {
  clearManyPick, dismissManyRecord, keepManyPickFor, limitWhy, manyPlaceholder, manyRecords, pickerLanes, retryManyLane,
  sendToMany, sendWord, setManyPick, useManyFailures, useManyPick, type LanePlan, type ManyFailure, type ManyLane,
} from '../../lib/manyLanes';
import { LanePicker, ManyDoor, ManyFailLines, ManyToLine } from './ManyLanes';
import { ReconnectLine } from './ReconnectLine';
import { StrandLine } from './StrandLine';
import { carryInBox, usePaneLine } from '../../lib/reconnectLine';
import { takeHeldSends, unshownLeftovers, withoutRestoredBlock, type HeldSend } from '../../lib/heldSends';
import { clearStrandNote, setStrandNote, strandDraftChanged, strandKey, strandNoteOf } from '../../lib/strandNotes';
import { applicationCursorFor } from '../terminal/TerminalPane';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { uploadFile } from '../../lib/upload';
import { throttleProgress } from '../../lib/uploadProgress';
import { savePastedImageForLane, pastedImageFailure } from '../../lib/pastedImage';
import {
  isImagePath, messageWithPastedImages,
} from '../../lib/pastedPill';
import { projectHost } from '../../lib/lanes';
import { registerDropSurface } from '../../lib/nativeDrop';
import { failureText, reportFailure, reportNotice } from '../../lib/alert';
import { composerBox, observeComposerSize } from '../../lib/composerSize';
import { usageLimitSentence } from '../../lib/askWords';
import { loginScreenOn } from '../../lib/loginLink';
import {
  publishSubagentList, subagentLedgerCount,
  subagentDirectCount, subagentLedgerUnproven, subagentOneList,
  type SubagentListRead,
} from '../../lib/subagentList';
import {
  laneWaitFor, onLaneWaitChange, publishLaneWait, seatWait, waitingOnLane, withdrawLaneWait,
} from '../../lib/waitingOnLane';
import {
  heldLaneTranscript, laneTranscriptsBefore, laneWorkExtrasKey, publishLaneWork, withdrawLaneWork, type LaneWorkExtras,
} from '../../lib/laneWork';
import { useLaneChat } from '../../lib/laneChatFollow';
import {
  laneJobOf,
} from '../../lib/laneJob';
import { paneBoot, terminalExit } from '../terminal/TerminalPane';
import { BAND_CLIMB_MARGIN, DOCK_BAND_DROP_ORDER } from '../../lib/bandDrops';
import { useBandLadder } from '../../lib/bandLadder';
import css from './ComposerDock.module.css';
import { useTip } from '../../lib/tips';
import { displayImageSrc } from '../../lib/images';
import { backgroundAllows, onBackgroundEnd } from '../../lib/backgroundCadence';
import { AttachmentTray, clipboardFiles, uploadClipboardFile, type TrayItem } from './AttachmentTray';
import {
  dockAttachRoute, liveDockAttachments, recallDockCaret, rememberDockCaret, resetDockCaretsForTest,
  type DockFile, type DockListChange, type DockPasted,
} from '../../lib/dockDraft';
import { useLaneNames } from '../../lib/laneNames';
import { dockIsAway } from '../../lib/protoStage';

/* One dropped or picked file, and one pasted picture, through their whole
 * life on this surface. They live in the store beside the draft's words, keyed
 * by the same pane, so leaving a lane keeps them: see lib/dockDraft. */
const NO_FILES: DockFile[] = [];
const NO_PASTED: DockPasted[] = [];

export interface BandVocabularyDrop {
  at: string;
  host: string;
  lane: string;
  source: 'statusline' | 'footer';
  segments: string[];
}

const BAND_VOCABULARY_LOG = 'band-vocabulary.log';
const BAND_VOCABULARY_MEMORY = 64;
const bandVocabularyDrops: BandVocabularyDrop[] = [];
let bandVocabularyLogPath: Promise<string | null> | null = null;

function vocabularyLogPath(): Promise<string | null> {
  if (!bandVocabularyLogPath) {
    bandVocabularyLogPath = (async () => {
      try {
        return await join(await appDataDir(), BAND_VOCABULARY_LOG);
      } catch {
        return null;
      }
    })();
  }
  return bandVocabularyLogPath;
}

/** Record text the band dropped, then append it where a lane can inspect it. */
function noteBandVocabularyDrop(
  hostName: string,
  laneName: string,
  source: BandVocabularyDrop['source'],
  segments: readonly string[],
): void {
  if (segments.length === 0) return;
  const record: BandVocabularyDrop = {
    at: new Date().toISOString(),
    host: hostName,
    lane: laneName,
    source,
    segments: [...segments],
  };
  bandVocabularyDrops.push(record);
  if (bandVocabularyDrops.length > BAND_VOCABULARY_MEMORY) bandVocabularyDrops.shift();
  if (!isTauri()) return;
  void (async () => {
    const path = await vocabularyLogPath();
    if (path === null) return;
    await writeTextFile(path, `${JSON.stringify(record)}\n`, { append: true });
  })().catch(() => undefined);
}

function useBandVocabularyDrop(
  hostName: string,
  laneName: string,
  laneKey: string,
  source: BandVocabularyDrop['source'],
  segments: readonly string[],
): void {
  const dropKey = segments.join('\u0000');
  const logged = useRef('');
  useEffect(() => {
    if (dropKey === '') {
      logged.current = '';
      return;
    }
    const key = `${laneKey}\u0000${dropKey}`;
    if (logged.current === key) return;
    logged.current = key;
    noteBandVocabularyDrop(hostName, laneName, source, segments);
  }, [dropKey, hostName, laneKey, laneName, segments, source]);
}

export function bandVocabularyDropsForTest(): BandVocabularyDrop[] {
  return bandVocabularyDrops.map((record) => ({ ...record, segments: [...record.segments] }));
}

export function resetBandVocabularyDropsForTest(): void {
  bandVocabularyDrops.length = 0;
  bandVocabularyLogPath = null;
}




type DockFailureKind =
  | 'contextRefresh'
  | 'filePicker'
  | 'uploadTransport'
  | 'uploadRefused'
  | 'laneDelivery'
  | 'modelPicker'
  | 'permissionPick'
  | 'laneAnswer'
  | 'workDetails'
  | 'subagentDetails';

const GENERIC_DOCK_FAILURE = 'SIMUX could not finish that action. Try again.';

const DOCK_FAILURE_COPY = {
  contextRefresh: 'SIMUX could not refresh the lane context. Try again.',
  filePicker: 'SIMUX could not open the file picker. Try again.',
  uploadTransport: 'SSH is not installed on this Mac, so the file could not be uploaded.',
  uploadRefused: 'SIMUX could not upload this file. Try again.',
  laneDelivery: 'SIMUX could not reach the lane. Try again.',
  modelPicker: 'SIMUX could not open the model picker. Try again.',
  permissionPick: 'SIMUX could not change the permission mode. Try again.',
  laneAnswer: 'SIMUX could not send the answer to the lane. Try again.',
  workDetails: 'SIMUX could not read this lane\'s work details.',
  subagentDetails: 'SIMUX could not read this lane\'s sub-agent details.',
} satisfies Record<DockFailureKind, string>;

/** ComposerDock owns every sentence shown for a failed dock action. */
export function dockFailureSentence(kind: unknown): string {
  if (typeof kind !== 'string' || !Object.hasOwn(DOCK_FAILURE_COPY, kind)) {
    return GENERIC_DOCK_FAILURE;
  }
  return DOCK_FAILURE_COPY[kind as DockFailureKind];
}

let attachmentSerial = 0;


/** An object URL for the thumbnail, or null where the engine has none. jsdom
 *  has no `createObjectURL`, and a pill without a picture is still a pill. */
function thumbUrl(blob: Blob): string | null {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
  } catch { return null; }
}

/** Give the picture back. A revoked URL that was never made is not an error. */
function dropThumb(url: string | null): void {
  if (!url) return;
  try { URL.revokeObjectURL(url); } catch { /* the engine had none to give */ }
}

/** Give back every picture of a list the store dropped. */
function dropThumbs(list: readonly { url: string | null }[]): void {
  list.forEach((item) => dropThumb(item.url));
}

// One line at rest. The ceiling follows the owning column in composerSize.
const DRAFT_ROWS_MIN = 1;
const DRAFT_LINE_H = 20;
const DRAFT_FRAME = 0;
const DRAFT_MIN_H = DRAFT_ROWS_MIN * DRAFT_LINE_H + DRAFT_FRAME;

function draftBox(area: HTMLTextAreaElement): { line: number; frame: number; cap: number } {
  return composerBox(area, { line: DRAFT_LINE_H, frame: DRAFT_FRAME });
}

/* THE EMPTY BOX'S SIZINGS ARE BOUNDED, THE OLDEST LET GO FIRST (silk build S2, third round, 20 Oct 2026). Each is kept by
 * the box's class, its placeholder (which carries the lane's name) and its width, so his 47 lanes, each at up to two
 * stage widths (with and without the inbox panel beside its chat), need 94; the repair round's 64, emptied whole when
 * full, spilled on his estate and sized boxes inside presses again. */
export const EMPTY_SIZINGS_MAX = 256;

/** Keep one empty sizing as the newest, letting the oldest go past {@link EMPTY_SIZINGS_MAX}. */
export function keepEmptySizing(kept: Map<string, string>, key: string, height: string): void {
  kept.delete(key);
  kept.set(key, height);
  while (kept.size > EMPTY_SIZINGS_MAX) {
    const oldest = kept.keys().next();
    if (oldest.done) break;
    kept.delete(oldest.value);
  }
}

/** An empty sizing's key: the box's class, its placeholder and its width. */
const emptySizingKey = (area: HTMLTextAreaElement, width: number): string => (
  `${area.className}\u0000${area.placeholder}\u0000${width}`
);







/** Clear runtime drafts between independent test cases. */
export function resetDraftForTest(): void {
  resetOutboxForTest();
  resetInputHistoryForTest();
  resetDockCaretsForTest();
  resetDraftBufferForTest();
  useStore.setState({ composerDrafts: {}, composerAttachments: {} });
}

/* How long the model door may breathe over a pick the row has not yet
 * relayed, matched to the pick window plus its confirm tail so the two
 * clocks tell one story. */
const PICK_PENDING_MAX_MS = 8_000;
/* The one line the model menu shows on the dock: the bar picks no model, the lane's own CLI does. */
const MODEL_PICK_TYPED = 'Type /model in the lane to change its model.';









/* `FIGURE_ABSENT` ('n/a') stood here for the capsule's reserved slots. The
 * capsule went with SUBAGENTSHEET (2026-08-21): the page's figures are plain,
 * and an absent one is an empty slot with the absence on the row's tip. */




/* `isWorkflowDisplay` moved to `lib/subagentList` with the one list it feeds
 * (RAILONELIST, 2026-08-25). It decides whether a screen row is a RUN, which is
 * what makes the row expand into that run's own agents, and the rail reads the
 * result of that expansion now; a copy of the rule beside one reader would be
 * the second arithmetic this round exists to end. Imported above. */



/* `cardLead` drew that lead; since SUBAGENTSHEET the row's heading is the
 * title, or the name when the row printed none, inline in `AgentList`. */

/** The air a popover keeps between itself and the window's own edge, in px. The
 *  dock's one outer gutter is 14px (`.strip`, `.inputRow`), and a card clamped
 *  against the viewport lands on the same line the band already stands on. */


export const SUBAGENT_GLYPH_VETO = {
  item: 'unit',
  tuiBullet: null,
  workflowState: null,
  model: null,
  elapsed: null,
  tokens: null,
} as const;







export type PermissionMode = 'bypass' | 'auto' | 'ask' | 'plan';

export const PERMISSION_TIPS: Record<PermissionMode, string> = {
  bypass: 'bypass permissions on · ⇧⇥ cycles the mode',
  auto: 'auto-accept edits · ⇧⇥ cycles the mode',
  ask: 'asks before every write · ⇧⇥ cycles the mode',
  plan: 'plan mode, reads only · ⇧⇥ cycles the mode',
};

/* THE UPLOAD PILL'S ONE SENTENCE (UPLOAD_TIP) AND ITS MARK (UploadGlyph) MOVED TO inputBar.tsx with the Hairline
 * bar (13 Oct 2026), unchanged, because the message box's Attach door speaks the same sentence and wears the same
 * mark, and the hint line is drawn there. They are imported back above for the pill. */

/** The TUI's own cycle key, ⇧⇥, as the bytes a terminal sends for it. The
 *  same raw-write path the menu bar's `Send ⌘K to terminal` uses. */
const PERM_PRESS = '\x1b[Z';
/** Four modes, so four presses is the whole lawful budget of a switch. */
const PERM_PRESS_CAP = 4;
/** How long one press may go unanswered by the relayed mode row before the
 *  stepper stops and says so. Statusline rebirth on this box is measured in
 *  single seconds; four is patience, not hope. */
const PERM_ANSWER_MS = 4000;

const PERMISSION_PHRASES: Record<PermissionMode, RegExp> = {
  bypass: /bypass permissions on/i,
  auto: /(?:auto-accept edits|accept edits on|auto mode on)/i,
  ask: /(?:ask mode on|asks before every write)/i,
  plan: /plan mode on/i,
};

 
function permissionRead(row: string | null): { mode: PermissionMode; extra: string | null } | null {
  if (row === null) return null;
  const mode = (Object.keys(PERMISSION_PHRASES) as PermissionMode[])
    .find((key) => PERMISSION_PHRASES[key].test(row));
  if (mode === undefined) return null;
  const headPattern = PERMISSION_PHRASES[mode];
  const parts = row.split('·').map((part) => part.trim());
  const head = parts.shift() ?? '';
  const headExtra = head
    .replace(/^[⏵⏸\s]+/u, '')
    .replace(headPattern, '')
    .replace(/\(shift\+tab to cycle\)/gi, '')
    .trim();
  const extra = [headExtra, ...parts]
    .filter((part) => part.length > 0)
    .filter((part) => !/^\/tasks\s+to see subagents$/iu.test(part))
    /* Both arrow spellings: the estate's script points left, and a client
     * box's own bar was measured pointing up-left (FORGE, 2026-08-21). */
    .filter((part) => !/^[←↖]\s*for agents$/iu.test(part))
    .filter((part) => !/^(?:shift\+tab|⇧⇥)\s+to cycle(?: the mode)?$/iu.test(part));
  return { mode, extra: extra.length > 0 ? extra.join(' · ') : null };
}



export function PermissionGlyph({ mode, size = 11 }: { mode: PermissionMode; size?: number }): JSX.Element {
  if (mode === 'bypass') {
    return (
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <path d="M14 24 L50 50 L14 76 Z" style={{ fill: 'var(--clay)' }} />
        <path d="M50 24 L86 50 L50 76 Z" style={{ fill: 'var(--clay)' }} />
      </svg>
    );
  }
  if (mode === 'auto') {
    return (
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r="34" style={{ fill: 'none', stroke: 'var(--t-text-2)', strokeWidth: 9 }} />
        <path d="M38 30 L70 50 L38 70 Z" style={{ fill: 'var(--clay)' }} />
      </svg>
    );
  }
  if (mode === 'ask') {
    return (
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <rect x="14" y="18" width="72" height="52" rx="8" style={{ fill: 'none', stroke: 'var(--t-text-2)', strokeWidth: 8 }} />
        <path d="M34 70 L34 90 L52 70 Z" style={{ fill: 'var(--t-text-2)' }} />
        <circle cx="50" cy="44" r="8" style={{ fill: 'var(--clay)' }} />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect x="16" y="16" width="68" height="68" rx="7" style={{ fill: 'none', stroke: 'var(--t-text-2)', strokeWidth: 8 }} />
      <rect x="30" y="36" width="40" height="6" rx="2" style={{ fill: 'var(--clay)' }} />
      <rect x="30" y="54" width="26" height="6" rx="2" style={{ fill: 'var(--p-cell)' }} />
    </svg>
  );
}



export function BypassBandGlyph(): JSX.Element {
  return (
    <svg className={css.permMark} width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      data-bypass-mark="" fill="none" stroke="currentColor" strokeWidth="1.25"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.25 6.75v10.5L11 12Z" />
      <path d="M12.5 6.75v10.5L19.25 12Z" />
    </svg>
  );
}




/* ---- THE CODEX PICK IS THE PICKER'S OWN KEYS ----
 *
 * The codex TUI has ONE `/model` command, an interactive picker, and no
 * `/effort` command, so the Claude idiom of typing a word does not exist on
 * this side. What DOES exist was measured on a real pty (0.144.1,
 * 2026-08-22), end to end: `/model ` with the TRAILING SPACE keeps the
 * TUI's command popup out of the sequence (without it the first CR only
 * completes the popup), one CR then opens the picker, a digit picks the
 * model row and advances to that model's own effort step, and a second
 * digit picks the level and confirms - the TUI prints `Model changed to
 * <model> <level>` in front of the operator. The pick is session-scoped
 * (config.toml was byte-identical before and after), an out-of-range digit
 * is a no-op, and each key must ride its OWN write: the same bytes as one
 * burst are paste-folded into the composer (measured), which is what
 * `deliverSequence`'s settled writes exist to prevent. */
const CODEX_PICKER_OPEN: readonly string[] = ['/model ', '\r'];

/** The keys a Codex EFFORT pick types: the CURRENT model's digit, then the
 *  picked level's, or null for a level that model's ladder does not carry -
 *  refused upstream, never sent. */
const codexEffortKeys = (m: CodexMenuModel, word: string): readonly string[] | null => {
  const at = m.levels.findIndex((l) => l.word === word);
  return at < 0 ? null : [...CODEX_PICKER_OPEN, m.digit, String(at + 1)];
};


/** The four modes with the page's own note lines, in the page's own order. */
const PERM_ROWS: readonly { id: PermissionMode; note: string }[] = [
  { id: 'bypass', note: 'Runs without asking' },
  { id: 'auto', note: 'Runs what it may, asks for the rest' },
  { id: 'ask', note: 'Asks before every write' },
  { id: 'plan', note: 'Writes a plan, runs nothing' },
];



/**
 * THE PERMISSION MODE MENU. Four modes, `bypass | auto | ask | plan`, which is
 * `PermissionMode` above - the page's own comment notes the harness already
 * has exactly these four.
 *
 * BYPASS IS DRAWN IN CLAY, AND ONLY BYPASS, with the page's reason carried
 * verbatim: "it is the only one that removes a guardrail."
 *
 * THE CURRENT MODE IS THE RELAYED ONE. The mark sits on whatever mode the
 * lane's own row last claimed, so the menu can never say `plan` while the
 * band says `bypass`.
 *
 * A PICK PRESSES THE LANE'S OWN KEY. The TUI advertises exactly one control
 * for this - its row says `shift+tab to cycle` - so a pick writes ⇧⇥ to the
 * pane and watches the relayed mode, one press per observed change, until the
 * target answers or the presses run out. No cycle order is assumed anywhere:
 * the lane's own answer decides every next press, and a lane that never
 * reaches the target says so through the dock's fault channel instead of
 * landing silently on a mode nobody chose. That caution is not decoration -
 * bypass "removes a guardrail", so this control must never overshoot quietly.
 */
function PermMenu(
  { mode, canPick, blockReason, onPick, onClose, tip }: {
    mode: PermissionMode;
    canPick: boolean;
    blockReason: string | null;
    onPick: (target: PermissionMode) => void;
    onClose: () => void;
    tip: (text: string | null | undefined) => string | undefined;
  },
): JSX.Element {
  useEscapeCloses(onClose);
  return (
    <div
      role="dialog"
      aria-label="Permission mode"
      className={css.permPanel}
      data-dock-menu="perm"
    >
      <div className={css.permHead}>
        <span className={`mono ${css.menuTitle}`}>Permission mode</span>
        <button
          type="button"
          className={`${css.taskClose} hit-target`}
          aria-label="Close permission mode"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className={css.permList}>
        {PERM_ROWS.map((p) => {
          const isHere = p.id === mode;
          return (
            <button
              key={p.id}
              type="button"
              className={cn(css.permRow, isHere && css.menuRowHere)}
              data-perm-row={p.id}
              aria-pressed={isHere}
              disabled={!canPick && !isHere}
              data-tip={tip(!canPick && !isHere
                ? blockReason ?? 'No lane to press the cycle key on'
                : isHere
                  ? 'The mode the lane\'s own row names now'
                  : `Presses ⇧⇥ on the lane, one step at a time, until its own row `
                    + `answers ${p.id}`)}
              onClick={() => onPick(p.id)}
            >
              <span className={css.modelRowGlyph} aria-hidden="true">
                <PermissionGlyph mode={p.id} size={13} />
              </span>
              <span className={css.modelRowBody}>
                {/* The row NAME keeps the reading ink even on bypass: on the
                    page the clay lives in the glyph and on the band control,
                    not on the menu row's word. */}
                <span className={cn(css.menuRowName, isHere && css.menuRowNameHere)}>
                  {p.id}
                </span>
                <span className={css.menuRowNote}>{p.note}</span>
              </span>
              <span aria-hidden="true" className={css.menuRowMark}>{isHere ? '✓' : ''}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* The remote control row is machine language, so it never reaches the band as
 * text. Only its two fault states draw anything: the same exclamation mark the
 * estate uses for a host fault, with the steward's sentence one hover away. */
const RC_STATES: [string, string][] = [
  ['active', "the session's remote link to your Claude account is up"],
  ['reconnecting', 'the link dropped and the app tries again by itself'],
  ['failed', 'the app could not open the link, and the session still works fully on this machine'],
];

function rcState(row: string): string | null {
  const text = row.trim();
  if (text === '/rc') return '';
  if (!text.startsWith('/rc ')) return null;
  return text.slice(3).trim();
}

/* THE MACHINE TOKENS ANYWHERE ARE STILL MACHINE LANGUAGE. `rcState` reads the
 * `/rc` row the CLI prints whole; a JOIN or a wrap can hand the relay a
 * fragment carrying `/rc` or the TUI's `/tasks` sub-agent hint behind torn
 * text. Punctuation can follow a command token, but a slash path or a longer
 * slash word is operator text and survives. */
const MACHINE_HINT_TOKEN = /(^|\s)\/(?:rc|tasks)(?![\p{L}\p{N}_\/-])/u;

function machineHintRow(row: string): boolean {
  return MACHINE_HINT_TOKEN.test(row);
}

/** The human sentence for a remote control row, with no machine token in it. */
function rcTip(row: string): string | null {
  const state = rcState(row);
  if (state === null) return null;
  /* THE STATE MATCHES EXACTLY (dock intel round one, R1-P2-1): the contract
   * files three states, and a future state matched by prefix would inherit a
   * sentence nobody wrote for it. */
  const said = RC_STATES.find(([known]) => state === known);
  const head = "The Claude CLI's own remote control health hint, never the estate bar's and never a "
    + "fault in this lane's work.";
  return said ? `${said[1]}. ${head}` : head;
}

/** A note row whose whole meaning belongs to a parser in this build. */
function knownRelayNote(row: string): boolean {
  if (wallNote(row)) return true;
  const state = rcState(row);
  return state === '' || RC_STATES.some(([known]) => state === known);
}




/** One worker, and everything any source could say about it. At least one of
 *  the three is always present; more than one is present when they name the
 *  same worker, and the entry is then ONE row rather than two accounts of
 *  one fact. */
interface WorkerEntry {
  /** The lane's own `🧩` row, read. */
  read: CodexWorkerRead | null;
  /** The estate's worker file entry for the same worker. */
  item: CodexWorkerItem | null;
  /** The bar's own sidecar row for the same worker (WORKERBAR): since the
   *  renderer half of 2026-08-23 the lane shells sidecar is the CARRIER for
   *  detached workers, each row wearing a proof word the file cannot carry
   *  (the bar checks heartbeats at render; this app never can). Where the
   *  sidecar carries the worker, its proof outranks the file's own verdict. */
  row: LaneItem | null;
}

/** The estate's own word for what this worker IS: `codex` for a codex round
 *  or anything the codex file alone names, else the registry's word riding
 *  the sidecar row or the file entry. */
function workerKindWord(entry: WorkerEntry): string {
  if (entry.read !== null) return 'codex';
  return entry.row?.kindWord ?? entry.item?.kind ?? 'codex';
}



function isCodexEntry(entry: WorkerEntry): boolean {
  return isCodexKindWord(workerKindWord(entry));
}

/** The sidecar without the estate bar's copies of JOB CHIP file items: a `worker-file` row
 *  naming the same pid, or the same label (whole, or with the bar's ` · host` tail), as a
 *  worker file item whose own kind word is not on the Codex chip. The pid is checked first
 *  because the bar clips a label at 120 characters and the router allows 160. Returns the
 *  list it was given when it removes nothing. See `sidecarItems` for why. */
function withoutBarJobCopies(rows: LaneItem[] | null, items: CodexWorkerItem[]): LaneItem[] | null {
  if (rows === null) return null;
  const jobs = items.filter((item) => !isCodexKindWord(item.kind));
  if (jobs.length === 0) return rows;
  const copy = (row: LaneItem): boolean => row.source === 'worker-file' && jobs.some((item) => (
    (item.pid !== null && row.pid === item.pid)
    || (item.label !== null && row.label !== null
      && (row.label === item.label || row.label.startsWith(`${item.label} · `)))
  ));
  return rows.some(copy) ? rows.filter((row) => !copy(row)) : rows;
}





/** The absence used when this lane has no fresh landed resident answer. A
 *  module constant keeps every such frame on one stable identity. */
const RESIDENT_UNREAD: ResidentRead = { kind: 'absent', reason: 'unread', detail: null };

/** What the dock draws when this lane has no fresh landed sidecar answer. The
 *  existing unread fallback remains in place while the lane effect reads. */
const INTEL_UNREAD: LaneIntelRead = {
  shells: { kind: 'absent', detail: 'the lane host has not been asked yet' },
  workers: { kind: 'absent', detail: 'the lane host has not been asked yet' },
  subagents: { kind: 'absent', detail: 'the lane host has not been asked yet' },
};

/** Display-only binding when the Codex feed uses a registry name as its email.
 * Require the lane's exact declared home and a unique named seat.
 * This does not grant routing permission or change the credential verdict. */
function dockResidentRead(usage: SeatUsage): ResidentRead {
  const read = residentRead(usage);
  

  const byLogin = residentByHomeLogin(usage);
  if (byLogin) return byLogin;
  if (usage.kind !== 'seats' || usage.family !== 'codex'
    || usage.resident.kind !== 'absent' || usage.resident.reason !== 'unlisted'
    || !usage.resident.home || !usage.resident.email) return read;
  const matches = usage.seats.filter((seat) => seat.home === usage.resident.home);
  const seat = matches.length === 1 ? matches[0] : null;
  if (!seat || seat.email !== seat.name || (seat.resident && seat.resident !== seat.name)) return read;
  return { kind: 'resident', account: seat.name, seat, resident: {
    kind: 'resident', account: seat.name, home: seat.home,
    email: usage.resident.email, source: 'declared lane home (display only)', marker: null,
  } };
}

/** The resident read, every fetched seat row, and the clock when its fetch began.
 *  The rows survive a failed residency join because a foreign lane can name its
 *  own account. The clock keeps any percentage selected from them from becoming
 *  an undated memory. */
type ResidentSnapshot = {
  read: ResidentRead;
  seats: Seat[];
  readAt: number;
};

type MeterTarget = {
  key: string;
  laneKey: string;
  family: string;
  account: string | null;
};

type MeterState =
  | { kind: 'unread' }
  | { kind: 'loading'; target: MeterTarget; generation: number }
  | { kind: 'aligned'; target: MeterTarget; generation: number; snapshot: ResidentSnapshot }
  | { kind: 'transitioning'; target: MeterTarget; generation: number }
  /* `late`: the read failed by running out of time (a busy server), not by a refusal or a missing reader (fix 599). */
  | { kind: 'unavailable'; target: MeterTarget; generation: number; late?: boolean };

const METER_UNREAD: MeterState = { kind: 'unread' };

/** One account subject for cache identity. The existing family-prefix rule is
 * applied once; email subjects stay intact for the roster join. */
function meterAccountSubject(
  account: string | null,
  family: string,
  rowFamily: string,
): string | null {
  const normalized = account?.trim().toLowerCase() ?? '';
  if (!normalized) return null;
  const prefix = `${family.trim().toLowerCase()}-`;
  if (prefix && normalized.startsWith(prefix)) return normalized.slice(prefix.length);
  const rowPrefix = `${rowFamily.trim().toLowerCase()}-`;
  if (rowFamily !== family && rowPrefix && normalized.startsWith(rowPrefix)) return null;
  return normalized;
}

function meterTargetFor(
  laneKey: string,
  family: string,
  account: string | null,
  rowFamily: string,
): MeterTarget {
  const subject = meterAccountSubject(account, family, rowFamily);
  return {
    key: `${laneKey}\u0000${family}\u0000${subject ?? ''}`,
    laneKey,
    family,
    account: subject,
  };
}

function sameMeterTarget(a: MeterTarget, b: MeterTarget): boolean {
  return a.key === b.key;
}

function sameMeterLaneFamily(a: MeterTarget, b: MeterTarget): boolean {
  return a.laneKey === b.laneKey && a.family === b.family;
}

/** The one meter row proved for this target. A null account is lawful for
 * Codex, whose status row does not name one; the resident receipt supplies it. */
function alignedMeterSeat(snapshot: ResidentSnapshot, target: MeterTarget): Seat | null {
  if (target.account === null) {
    return snapshot.read.kind === 'resident' ? snapshot.read.seat : null;
  }
  const matched = matchStatuslineSeat(snapshot.seats, target.account, target.family);
  if (snapshot.read.kind === 'resident') {
    return matched?.seat.name === snapshot.read.account ? snapshot.read.seat : null;
  }
  return snapshot.read.reason === 'noLaneRow' ? matched?.seat ?? null : null;
}

/** A lane intel answer and the local clock of the fetch that produced it. */
type IntelSnapshot = HeldLaneRead;

/** No background reading yet: nothing to draw, and the opener stays off. */
const BG_EMPTY_MODEL: BgModel = emptyBackgroundModel();



function bgForTheMac(model: BgModel, faults: readonly string[], shellsWhy: string | null): BgModel {
  const at = model.readAt ?? Date.now();
  /* THE MAC'S ZONE, READ ONCE FOR EVERY ROW (silk build S2): lib/macClock `macZone` builds an Intl formatter each time it
   * is asked, and the default argument asked it again for every text, an empty one too, inside the press that switches
   * lanes (the silk profile: about 2.3 ms of it a press at a quarter of the speed). */
  const zone = macZone();
  const local = (text: string): string => localClockTimes(text, at, zone);
  const row = (r: BgRow): BgRow => {
    const purpose = local(r.purpose);
    const why = local(r.why);
    const lastEvent = r.lastEvent === null ? null : local(r.lastEvent);
    return purpose === r.purpose && why === r.why && lastEvent === r.lastEvent
      ? r : { ...r, purpose, why, lastEvent };
  };
  /* The Waiting on line is the lane's own checklist words, said in the Mac's zone first and then
   * judged as a helper panel's why (human words, fix round 6): a line that may not be said is no
   * line, on the one panel's head, the shells and jobs sheets and the simple mode island alike. */
  const waiting = model.waiting === null ? null
    : bgPanelWaiting({ ...model.waiting, text: local(model.waiting.text) });
  /* The model says "this host writes no shell sidecar" whenever no list came;
   * the dock knows when the truth is another reason, and says that instead. */
  const own = shellsWhy === null ? model.foot
    : model.foot.map((line) => (line === BG_FOOT.noShells ? shellsWhy : line));
  const foot = faults.length === 0 ? own
    : [...own, ...faults.filter((line) => !own.includes(line))];
  return {
    ...model,
    pills: model.pills.map(row),
    groups: model.groups.map((group) => ({ ...group, rows: group.rows.map(row) })),
    ended: model.ended.map(row),
    waiting,
    foot,
  };
}

/** No fetch has landed yet, so there is no clock to carry. A module constant for
 *  the same identity reason `RESIDENT_UNREAD` is one. The render does subtract
 *  `readAt: 0` from the wall clock like any other snapshot's stamp, and the
 *  huge age that produces can neither authorize nor label a meter figure,
 *  because this snapshot carries neither a proven resident nor seat rows. */
const RESIDENT_UNSEEN: ResidentSnapshot = {
  read: RESIDENT_UNREAD,
  seats: [],
  readAt: 0,
};

/** The resident meter uses an open upper bound for its five minute relay. */
function residentCacheFresh(readAt: number, now = Date.now()): boolean {
  const age = now - readAt;
  return age >= 0 && age < METER_MAX_AGE_MS;
}

/** What a window slot shows where a percentage would go when the lane's row was
 *  cut before the figure and no other source could answer: the TUI's own
 *  truncation mark, U+2026, the same character the row itself carries. It is a
 *  quotation, not a new symbol this app invented for the state. */
const CUT_MARK = '…';



const METER_REFRESH_MS = 60_000;
/** DOES THIS ROW STAND ON MORE THAN ONE LINE? Its parts are centred on their line, so one line keeps every drawn part's
 *  middle within a few points of the others'; a wrapped row puts a whole line between them. */
export function rowWraps(row: HTMLElement): boolean {
  const middles: number[] = [];
  for (const part of Array.from(row.children)) {
    const box = part.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) middles.push(box.top + box.height / 2);
  }
  return middles.length > 1 && Math.max(...middles) - Math.min(...middles) > 6;
}

/** WHAT A JOB COSTS: the last ended job's figure per lane, so its tip outlives the follow and a click away and back. */
const METER_MAX_AGE_MS = 5 * 60_000;
/** A LANE CLICK DRAWS ITS OWN ANSWER FROM THE LAST MINUTE AND ASKS NOTHING (speed pass, 14 Oct 2026, FINDINGS fix 2).
 *  Each lane change used to send `seat_usage` again even when the same lane's answer had landed seconds before, so a
 *  run of clicks through the rail paid one estate round trip per click on the link his sends share. A lane's landed
 *  answer younger than this is drawn as it stands; the minute cadence and the return from background still read. */
const METER_HOLD_MS = 60_000;


/** The spent banner's deadline off the lane's own reset tail, in epoch ms.
 *
 * The tail was printed on the lane's host (UTC), and `relayedResetAt` reads it
 * there. A clock earlier today on a spent row belongs to a row that just went
 * stale, so the banner does not roll it forward (`rollPast: false`): the
 * window it names is already back. */
function statuslineResetDeadline(text: string, nowMs: number): number | null {
  return relayedResetAt(text, nowMs, { rollPast: false });
}



const METER_DRIFT_POINTS = 5;

/* The drift rule's evidence bound, from its own round one (polish R1-P1-2):
 * meterFresh dates the FETCH, and a fresh fetch can carry an old observation,
 * so Codex built a 29 minute observation displacing a row published seconds
 * before. The OBSERVATION, plus the minutes since the fetch that carried it,
 * must be at most this old before it may outrank a row; a meter that reported
 * no observation time offers no evidence of recency and outranks nothing. */
const METER_DRIFT_OBSERVATION_MAX_MIN = 10;

/** One spelling of which seat field answers a window, shared by the fallback relay
 *  and the drift rule so the two can never read different pools. */
function seatWindowLeft(
  seat: { fiveHour: number | null; sevenDay: number | null; fable: number | null },
  key: WindowKey,
): number | null {
  if (key === '5h') return seat.fiveHour;
  if (key === '7d') return seat.sevenDay;
  if (key === 'monthly') return null;
  return seat.fable;
}

/** Read and subscribe to the exit of one PTY, including a parked terminal. */
/* panePtyNow and paneTerminalLink moved, unchanged, to composer/typedSend (pass build, 21 Oct 2026). */



export function planLaneSend(
  state: { projects: readonly Project[]; sessions: Readonly<Record<string, Session>> },
  target: ManyLane,
  message: string,
  words: string,
): LanePlan {
  let seat: { project: Project; agent: Project['agents'][number] } | null = null;
  for (const project of state.projects) {
    const agent = project.agents.find((a) => a.id === target.agentId);
    if (agent) { seat = { project, agent }; break; }
  }
  if (seat === null) return { kind: 'refused', why: 'it is no longer one of your lanes' };
  const panes = (state.sessions[seat.agent.id]?.tabs ?? []).flatMap((tab) => tab.panes);
  const pane = panes.find((p) => paneHasComposer(p) && p.label === 'MAIN') ?? panes.find((p) => paneHasComposer(p));
  const ptyId = pane?.ptyId ?? '';
  if (!pane || !ptyId) return { kind: 'refused', why: 'SIMUX has no connection to it right now' };
  const scan = paneScan(ptyId);
  const claudeLane = seat.agent.runtime === 'Claude Code';
  if (claudeLane && scan?.usageLimit) return { kind: 'refused', why: limitWhy(scan.usageLimit) };
  const box = pane.id;
  const send = typedOutbox({
    ptyId,
    pane,
    lane: seat.agent.workspace,
    host: projectHost(seat.project),
    claudeLane,
    message,
    words,
    boxWasEmpty: scan?.composer === 'empty',
    restore: (back) => useStore.getState().setComposerDraft(box, (cur) => (cur ? `${back}\n\n${cur}` : back)),
  });
  return { kind: 'send', send };
}

function useTerminalExit(ptyId: string): { code: number | null } | null {
  const [event, setEvent] = useState<{
    ptyId: string; record: { code: number | null };
  } | null>(null);
  const recorded = terminalExit(ptyId);
  useEffect(() => {
    if (!ptyId) return undefined;
    const stop = onPtyExit(ptyId, (code) => setEvent({ ptyId, record: { code } }));
    const afterSubscribe = terminalExit(ptyId);
    if (afterSubscribe !== null && afterSubscribe !== recorded) {
      setEvent({ ptyId, record: afterSubscribe });
    }
    return stop;
  }, [ptyId, recorded]);
  return event?.ptyId === ptyId ? event.record : recorded;
}

/** Inputs a press cannot write in: their press is a click, not a caret. */
const PRESS_INERT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image']);

/** Did this press land in a field he writes in (a text input, a textarea or an
 *  editable)? Such a press places his caret, so no focus assertion may move it. */
function pressIsInTextField(target: Element): boolean {
  const field = target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])');
  if (field === null) return false;
  return !(field instanceof HTMLInputElement && PRESS_INERT_INPUTS.has(field.type));
}



type DraftShape = 0 | 1 | 2;
const shapeOfDraft = (text: string): DraftShape => (text === '' ? 0 : text.trim() === '' ? 1 : 2);
/** How long typed words may wait before the store sees them. */
const DRAFT_WRITE_MS = 300;

type DraftBar = ReturnType<typeof useInputBar>;

interface DraftHandle {
  /** The words in the box right now. */
  get: () => string;
  /** Replace the words and write them to the store at once. */
  set: (value: string) => void;
  focus: () => void;
  remember: (value: string) => void;
  syncOverlay: () => void;
}
interface DraftHost {
  onKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>, bar: DraftBar, text: string) => void;
  onFocus: (e: ReactFocusEvent<HTMLTextAreaElement>) => void;
  submit: () => void;
  attachPress: () => void;
  sizeDraft: (keystroke?: boolean) => void;
}
const NO_DRAFT_HOST: DraftHost = {
  onKeyDown: () => undefined, onFocus: () => undefined, submit: () => undefined,
  attachPress: () => undefined, sizeDraft: () => undefined,
};

interface DraftBoxProps {
  lane: string;
  laneHost: string;
  draftKey: string;
  areaRef: React.RefObject<HTMLTextAreaElement>;
  caretRef: React.RefObject<BlockCaretHandle>;
  handleRef: Ref<DraftHandle>;
  host: React.MutableRefObject<DraftHost>;
  dead: boolean;
  live: boolean;
  placeholder: string;
  ariaLabel: string;
  runtime: string | undefined;
  images: number;
  files: number;
  laneDialog: boolean;
  laneKeys: boolean;
  hasAttach: boolean;
  picking: boolean;
  onShape: (shape: DraftShape) => void;
  /** The Send key's words (lib/manyLanes `sendWord`): "send", or "send to 4 lanes". */
  sendWords: string;
  /** The many lanes door, right after the Send key's words; null where the box draws none. */
  sendDoor: ReactNode;
  /** Where an Esc from the empty box goes, in its resting hint, where that is not the lane (lib/hq `useHqEscWords`). */
  escWords?: string;
}

function DraftBoxInner(p: DraftBoxProps): JSX.Element {
  const { draftKey, areaRef, caretRef, host, onShape } = p;
  const stored = useStore((s) => s.composerDrafts[draftKey] ?? '');
  const [typed, setTyped] = useState(stored);
  const [seenKey, setSeenKey] = useState(draftKey);
  /* A DIFFERENT LANE'S BOX shows that lane's words from its first render, so the old words never paint under the new
   * key. The old key's waiting words are written by the cleanup below. */
  if (seenKey !== draftKey) {
    setSeenKey(draftKey);
    setTyped(stored);
  }
  const text = seenKey !== draftKey ? stored : typed;
  const textRef = useRef(text);
  textRef.current = text;
  /** The key the words are written to, and the last value this box wrote or took from the store for it. */
  const keyRef = useRef(draftKey);
  const own = useRef(stored);
  const heldKey = useRef(draftKey);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const key = heldKey.current;
    if (!hasHeldDraft(key)) return;
    const words = takeHeldDraft(key);
    if (words === null) return;
    if (key === keyRef.current) own.current = words;
    useStore.getState().setComposerDraft(key, words);
  }, []);
  const write = (value: string, now: boolean): void => {
    if (textRef.current !== value) strandDraftChanged(p.laneHost, p.lane, value);
    textRef.current = value;
    setTyped(value);
    heldKey.current = keyRef.current;
    holdDraft(keyRef.current, value);
    if (now) { flush(); return; }
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, DRAFT_WRITE_MS);
  };

  useLayoutEffect(() => {
    keyRef.current = draftKey;
    own.current = useStore.getState().composerDrafts[draftKey] ?? '';
    // A lane switch and an unmount both write what is still waiting, to the key it was typed for.
    return () => { flush(); };
  }, [draftKey, flush]);
  /* WORDS THAT ARRIVE FROM OUTSIDE (a held send coming home, a restored send, a queued reply, a test reset) are taken
   * into the box; the writes this box made itself match `own` and are skipped. */
  useLayoutEffect(() => {
    if (stored === own.current) return;
    own.current = stored;
    if (textRef.current !== stored) strandDraftChanged(p.laneHost, p.lane, stored);
    textRef.current = stored;
    setTyped(stored);
  }, [stored]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [flush]);

  const shapeSent = useRef<DraftShape | null>(null);
  useLayoutEffect(() => {
    const shape = shapeOfDraft(text);
    if (shapeSent.current === shape) return;
    shapeSent.current = shape;
    onShape(shape);
  }, [text, onShape]);

  const bar = useInputBar({
    text,
    setText: (value) => write(value, false),
    paneKey: draftKey,
    runtime: p.runtime,
    images: p.images,
    files: p.files,
    area: areaRef,
    laneDialog: p.laneDialog,
    laneKeys: p.laneKeys,
    attach: p.hasAttach ? { onPress: () => host.current.attachPress(), busy: p.picking } : null,
    submit: () => host.current.submit(),
    sendWords: p.sendWords,
    sendDoor: p.sendDoor,
    escWords: p.escWords,
  });
  useImperativeHandle(p.handleRef, () => ({
    get: () => textRef.current,
    set: (value) => write(value, true),
    focus: () => bar.focus(),
    remember: (value) => bar.remember(value),
    syncOverlay: () => bar.syncOverlay(),
  }));

  /* The row's mode and review marks, and the command list, belong to the row the dock draws; they are set on it from
   * here so a key that changes them does not re-render the dock. The list is portalled into the row (it is absolutely
   * placed, so its place among the row's children is not its place on screen). */
  const [row, setRow] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const found = areaRef.current?.closest<HTMLElement>('[data-message-box]') ?? null;
    setRow((was) => (was === found ? was : found));
    if (!found) return;
    found.setAttribute('data-mode', bar.mode);
    if (bar.review) found.setAttribute('data-review', 'true');
    else if (found.hasAttribute('data-review')) {
      found.removeAttribute('data-review');
      /* THE BOX TAKES THE FOCUS BACK WHEN A REVIEW ENDS. The bar's own focus ran a moment ago, in the same commit,
       * while this mark still hid the box (`.inputRow[data-review] .input`), and a hidden box refuses focus; the
       * review it held has just left the page. So the box is focused here, now that it shows, unless something
       * outside the row took the focus meanwhile. */
      const active = document.activeElement;
      if (!active || active === document.body || found.contains(active)) areaRef.current?.focus({ preventScroll: true });
    }
  }, [areaRef, bar.mode, bar.review]);

  /* THE MEASUREMENT RIDES EVERY EDIT, here and not in the dock, after the commit has the words in the box. */
  useLayoutEffect(() => {
    host.current.sizeDraft(true);
    bar.syncOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, bar.mode, bar.review, host]);

  return (
    <>
      {bar.reviewLabel}
      <div className={css.inputBody}>
        {bar.glyph}
        <div className={css.field}>
          {bar.overlay}
          <textarea
            ref={areaRef}
            className={cn(css.input, p.dead && css.inputDead)}
            value={text}
            /* One line on first paint, including before the first measurement. */
            rows={DRAFT_ROWS_MIN}
            placeholder={p.placeholder}
            spellCheck={bar.mode === 'text'}
            role="combobox"
            {...bar.aria}
            tabIndex={bar.review ? -1 : undefined}
            aria-hidden={bar.review || undefined}
            onScroll={bar.syncOverlay}
            aria-label={p.ariaLabel}
            

            disabled={!p.live}
            onChange={(e) => {
              rememberDockCaret(draftKey, e.target.selectionEnd);
              bar.change(e.target.value);
            }}
            /* Where the caret stands in THIS draft, remembered as he moves it so a lane switch and back puts it
               where he left it. */
            onSelect={(e) => rememberDockCaret(draftKey, e.currentTarget.selectionEnd)}
            onKeyUp={(e) => rememberDockCaret(draftKey, e.currentTarget.selectionEnd)}
            onMouseUp={(e) => rememberDockCaret(draftKey, e.currentTarget.selectionEnd)}
            onBlur={(e) => { rememberDockCaret(draftKey, e.currentTarget.selectionEnd); flush(); }}
            onFocus={(e) => host.current.onFocus(e)}
            /* See `onDraftPaste`: an image becomes a pill, everything else is the engine's own text insert. */
            onPaste={bar.onPaste}
            /* ENTER ALWAYS SENDS. SHIFT+ENTER IS THE ONLY NEWLINE. The routing is the dock's (onDraftKeyDown). */
            onKeyDown={(e) => host.current.onKeyDown(e, bar, textRef.current)}
          />
          {/* The caret DMUX draws, because the platform will not: R13-P2-1 measured `caret-shape: block` as inert in
              the packaged WKWebView. It mounts beside the textarea because it has to MEASURE (BlockCaret.tsx). */}
          <BlockCaret ref={caretRef} area={areaRef} value={text} onReveal={bar.syncOverlay} />
          {bar.reviewContent}
        </div>
        {bar.hints}
      </div>
      {p.live && bar.popover && row ? createPortal(bar.popover, row) : null}
    </>
  );
}
const DraftBox = memo(DraftBoxInner);

/** Is the keyboard in a note open under its row in the inbox (components/kinds/KindDropdown), and not in the box itself? */
export function keysInOpenNote(box: Element | null, doc: Document = document): boolean {
  const held = doc.activeElement;
  return held instanceof Element && held !== box && held.closest('[data-kind-dropdown]') !== null;
}

/* ONE LANE'S READING, ONE BACK AT TIME, WHEREVER HE GOES BETWEEN. A lane's 5H and 7D tails are often a duration
 * ("1h40m"), which becomes a time only against a clock. The dock pinned it to the clock of the render that first drew
 * it, and kept that pin while the lane stood; but it pinned again on every lane switch, so the same reading, read again
 * after a visit to another lane, could come back a minute later ("15:40", then "15:41"). The back at time on the bar
 * moved on a press with nothing new from the lane, and the band's source moved with it, so the band took a lane he came
 * back to for new content and walked its rungs again instead of drawing the rung it settled on
 * (tests/bandRungFramesEngines.test.ts, a lane back in the room it settled in). So the dock keeps ONE pin for each
 * lane's window, with the tail it was made from: while the lane prints those same words the pin stands, since the
 * first sight of them is the nearest to when the lane printed them and a later pin only adds drift. Other words replace
 * it at once (a countdown that moved, a seat move), and so does a pin whose time has passed or a clock set back, so a
 * tail that comes back later is pinned afresh and never meets an old time. Pinned at the render, as before: nothing
 * here reads the machine but its clock. */
const TAIL_PINS_MAX = 256;
interface TailPin { tail: string; at: number | null }
function pinnedTailDeadline(pins: Map<string, TailPin>, key: string, tail: string, nowMs: number): number | null {
  const held = pins.get(key);
  const at = relayedResetAt(tail, nowMs);
  if (held !== undefined && held.tail === tail && held.at !== null && at !== null && held.at > nowMs && held.at <= at) {
    return held.at;
  }
  pins.delete(key);
  pins.set(key, { tail, at });
  while (pins.size > TAIL_PINS_MAX) pins.delete(pins.keys().next().value as string);
  return at;
}

export function ComposerDock() {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const projects = useStore((s) => s.projects);
  const agentId = useStore((s) => s.agent);
  const focusSeq = useStore((s) => s.focusSeq);
  /* ON THE PATH DOWN FROM HQ an Esc from the empty box steps back up it and never reaches the lane (lib/chatHome
   * 'level'), so the box's resting hint names where it goes instead of "esc to lane" (lib/hq `useHqEscWords`). */
  const hqEsc = useHqEscWords();
  /* ONE BOX TO A LANE ON SCREEN, AND THIS ONE ONLY WHILE THE LANE'S CHAT IS (lib/oneBox, 17 Oct 2026): while the
   * design stage stands, an email sheet or an eval stands on the stage, or anything else stands over the lane's chat,
   * the message box is gone and the keyboard is theirs, or nobody's. */
  const boxAway = useBoxAway(agentId);
  const boxAwayNow = useRef(boxAway);
  boxAwayNow.current = boxAway;
  const boxBeenAway = useRef(false);
  if (boxAway !== null) boxBeenAway.current = true;
  

  const readingGesture = useRef(false);
  useEffect(() => {
    const down = (event: MouseEvent) => {
      readingGesture.current = event.target instanceof Element
        && (event.target.closest('[data-closed-card="grid"]') !== null
          || pressIsInTextField(event.target));
    };
    const up = () => { readingGesture.current = false; };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('mouseup', up, true);
    window.addEventListener('blur', up);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('mouseup', up, true);
      window.removeEventListener('blur', up);
    };
  }, []);
  // Focused terminals own their drafts. Reading another pane targets MAIN.
  const focusedPane = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    return tab?.panes[tab.focus];
  });
  const mainPane = useStore((s) => {
    const tabs = s.sessions[s.agent]?.tabs ?? [];
    const panes = tabs.flatMap((tab) => tab.panes);
    return panes.find((pane) => paneHasComposer(pane) && pane.label === 'MAIN')
      ?? panes.find((pane) => paneHasComposer(pane));
  });
  const targetsMain = !!focusedPane && paneKind(focusedPane) !== 'terminal';
  const composerPane = targetsMain ? mainPane : focusedPane;
  const ptyId = composerPane?.ptyId ?? '';
  

  /* THE LANE'S NAME, which is what lib/laneEffort keys its record on: it
   * survives a CLI restart, a rotation and an app reload, and a pty id
   * survives none of them. */
  const bandLane = useStore((s) => s.agent);
  const bandPane = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    if (!tab) return undefined;
    // The pane keeps its place in a split while its replacement has no pty.
    const hasReading = (pane: Pane) => paneHasComposer(pane) && (!!pane.ptyId || reconnectAsked(pane.id));
    const focusedPane = tab.panes[tab.focus];
    if (focusedPane && hasReading(focusedPane)) return focusedPane;
    const inTab = tab.panes.find(hasReading);
    if (inTab) return inTab;
    

    for (const other of session.tabs) {
      const pane = other.panes.find(hasReading);
      if (pane) return pane;
    }
    return undefined;
  });
  const bandPtyId = bandPane?.ptyId ?? '';
  

  const bandHasLane = useStore((s) => {
    const session = s.sessions[s.agent];
    if (!session) return false;
    return session.tabs.some((tab) => tab.panes.some((pane) => paneHasComposer(pane)));
  });
  const hasComposer = composerPane ? paneKind(composerPane) === 'terminal' : !focusedPane;
  const paneId = composerPane?.id ?? '';
  /* THE PRESENCE EVIDENCE, subscribed rather than read imperatively: a probe
   * answering while this dock is mounted has to repaint it, and these two
   * records are the only things that change when one does. `presenceOf` derives
   * the verdict from them at read time - presence is never stored per seat -
   * so what is subscribed here is the evidence and not a copy of a verdict. */
  const seatPresence = useStore((s) => {
    for (const p of s.projects) {
      const a = p.agents.find((x) => x.id === agentId);
      if (a) return presenceOf(s, p, a);
    }
    return undefined;
  });

  

  const linePaneId = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    if (!session || !tab) return '';
    const focusedPane = tab.panes[tab.focus];
    if (focusedPane && paneHasComposer(focusedPane)) return focusedPane.id;
    const inTab = tab.panes.find((pane) => paneHasComposer(pane));
    if (inTab) return inTab.id;
    for (const other of session.tabs) {
      const pane = other.panes.find((p) => paneHasComposer(p));
      if (pane) return pane.id;
    }
    return '';
  });
  /* That pane's quiet line, as the pane published it (lib/reconnectLine): when it stands is the pane's own call. */
  const reconnectLine = usePaneLine(linePaneId);
  const seat = useMemo(() => {
    for (const p of projects) {
      const a = p.agents.find((x) => x.id === agentId);
      if (a) return { project: p, agent: a };
    }
    return null;
  }, [projects, agentId]);
  const lane = seat?.agent.workspace ?? '';
  const laneHost = seat ? projectHost(seat.project) : '';
  /* The lane in front goes on the wire first (fix 606): the core is told which lane that is whenever it changes. */
  useEffect(() => {
    reportFrontLane(laneHost, lane);
  }, [laneHost, lane]);
  /* THE LOCKED NAME OF THE LANE (the estate's list of lane names), for every sentence and word that names it; with no
   * row it is the address, as these sentences read before. `lane` itself still goes to every act, key and
   * comparison. */
  const namer = useLaneNames();
  const laneWord = namer.name(lane, lane, laneHost);
  /* The word beside the lane's face and the placeholder: the seat's name, or the locked name where the table has one. */
  const seatNameWord = seat ? namer.name(lane, seat.agent.name, laneHost) : null;
  const pasteRemote = !!composerPane && paneTerminalTarget(composerPane) !== 'mac';
  const laneKey = `${laneHost}\u0000${lane}`;
  

  const manyLanes = useManyPick(laneKey);
  const manyNow = useRef(manyLanes);
  manyNow.current = manyLanes;
  const manyCount = manyLanes !== null && manyLanes.length > 1 ? manyLanes.length : 1;
  const manyFailures = useManyFailures(laneKey);
  const [pickerOpen, setPickerOpen] = useState(false);
  const manyDoorRef = useRef<HTMLButtonElement>(null);
  /* NEVER STICKY: another lane's box drops a pick made here, and a picker open on the lane he left. */
  useEffect(() => {
    keepManyPickFor(laneKey);
    setPickerOpen(false);
  }, [laneKey]);
  const pickerList = useMemo(() => (pickerOpen
    ? pickerLanes(projects, (project, agent) => namer.name(agent.workspace, agent.name, projectHost(project)), agentId)
    : null), [pickerOpen, projects, namer, agentId]);

  

  // Today's preference supersedes the historical cutover above. The terminal's
  // nativeComposerFor still owns its keyboard semantics, independently.
  const composerField = useStore((s) => s.composerField);
  const nativeComposer = composerField === 'closed';
  

  const boxStands = !nativeComposer && boxAway === null;
  useLayoutEffect(() => {
    carryInBox(boxStands ? linePaneId : '');
  }, [boxStands, linePaneId]);
  useLayoutEffect(() => () => carryInBox(''), []);

  /* A FRAMED BAND MAY NOT SLICE A CHIP (terminal status bar brief,
   * 2026-08-25). The strip became a rounded, frosted card floating on the
   * console, and an edge makes this row's pre-existing overflow read as
   * breakage: the card terminates exactly where a chip is cut. So the upper
   * row is measured, and one WHOLE unit leaves when it will not fit, in the
   * order `DOCK_BAND_DROP_ORDER` writes down. CTX never leaves.
   *
   * THE SAME MECHANISM THE CHAT BAND CLIMBS, and deliberately not a second
   * copy of it: `lib/bandLadder` owns the observer and the remeasure,
   * `lib/bandDrops` owns the arithmetic, and each band passes its own list.
   * The console column can be ~300px on a split screen, which is the width
   * this exists for. */
  const band = useBandLadder(DOCK_BAND_DROP_ORDER);

  /* The veil store: one subscription, snapshots read imperatively after it. */
  useSyncExternalStore(onVeilChange, () => veilVersionFor(bandPtyId), () => veilVersionFor(bandPtyId));
  /* AND THE ATTENTION VERSION, subscribed here beside the veil because the two
   * are the two inputs of one law: the veil carries this pane's own scan, the
   * counter carries the estate's waiting markers, and the band ORs them below.
   * It is subscribed at the top of this component with every other hook rather
   * than beside the line that reads it, so no early return anyone adds later
   * can make a hook conditional. */
  void useStore((st) => st.attentionVersion);
  /* And the attach-time exit proof's store, same shape again: its answer lands
   * from an ssh after the attach, and it decides the statusline slot's sentence
   * on a pane whose run had already ended. See lib/runtimeExit. */
  useSyncExternalStore(onRuntimeExitChange, runtimeExitVersion, runtimeExitVersion);
  const scan = paneScan(bandPtyId);
  

  const laneFeedLacking = useMachineLacks(laneHost, 'laneFeed');
  /* The new agent's word (DESIGN.md S15), public edition only. */
  const startWord = useAgentStartWord(agentId);
  

  const scannable = seat !== null && chromeScanner(seat.agent.runtime) !== null;

  const draftKey = paneId || `unseated:${agentId}`;
  /* THE WORDS LIVE IN THE DRAFT BOX (DraftBox below), not here: a key wakes that child and nothing above it. This
   * component keeps only the SHAPE of the draft (empty, blank, or words), which is all its gates read, and asks the
   * box for the text itself at the moment of a send. */
  const draftHandle = useRef<DraftHandle>(null);
  const draftHost = useRef<DraftHost>(NO_DRAFT_HOST);
  const [draftShape, setDraftShape] = useState<DraftShape>(
    () => shapeOfDraft(useStore.getState().composerDrafts[draftKey] ?? ''),
  );
  /* THE LAB PICK (LabPick, ask 37518c): drawn only on a lane lib/labSwitch was offered on. */
  const labOffered = useLabOffered(bandLane);
  const labLive = useLabStore((s) => s.lanes[bandLane] ?? null);
  const labCardOpen = useLabStore((s) => s.card === bandLane);
  const labChipRef = useRef<HTMLButtonElement>(null);
  const draftText = (): string => draftHandle.current?.get() ?? (useStore.getState().composerDrafts[draftKey] ?? '');
  const setDraft = (value: string) => {
    if (draftHandle.current) draftHandle.current.set(value);
    else useStore.getState().setComposerDraft(draftKey, value);
  };
  const restoreDraftFocus = useCallback(() => { draftHandle.current?.focus(); }, []);
  /* WORDS AN EARLIER RUN HELD FOR THIS LANE COME BACK TO ITS BOX (lib/heldSends, box send vanish, 9 Oct 2026): a send
   * nothing had proved when the app quit is never sent by itself, because it may have landed, and never lost. */
  const heldLane = composerPane && paneTerminalTarget(composerPane) === 'lane' ? lane : '';
  useEffect(() => {
    if (!heldLane || !paneId) return undefined;
    let live = true;
    /* Taken only while this box still asks, and given to its draft whatever happens next, so none are lost. Back in his
     * box AT ONCE, as the build he likes did, whether or not the lane can be read (polish audit F5 verdict, "worse than
     * c9bc5d01f" 1). For a Claude lane the row stays in the file marked shown for the day, so his own Send of the copy
     * reads the lane once before it types (lib/composerOutbox `sameSendFirst`): never two turns. Nothing watches or
     * presses those words for him (the lead's call of 18 Nov 2026). One line in his box says they are back. */
    const judged = seat?.agent.runtime === 'Claude Code';
    const giveBack = (words: string) => useStore.getState().setComposerDraft(draftKey,
      (cur) => [words, cur].filter((w) => w.trim() !== '').join('\n\n'));
    void takeHeldSends(laneHost, heldLane, () => live, judged, (row, at) => {
      if (row.shown) {
        useStore.getState().setComposerDraft(draftKey, (cur) => withoutRestoredBlock(cur, row.words));
      }
      watchRestoredWake(row, at, paneId, giveBack);
    }).then((rows) => {
      if (!rows.length) {
        if (live && strandNoteOf(laneHost, heldLane)?.kind === 'held') clearStrandNote(laneHost, heldLane);
        return;
      }
      giveBack(rows.map((r) => r.words).join('\n\n'));
      const visible = rows.filter((r) => !r.lineClosed);
      if (visible.length) setStrandNote(laneHost, heldLane, 'back', false, Date.now(), visible);
    });
    return () => { live = false; };
  }, [laneHost, heldLane, paneId, draftKey]);
  /* WORDS AN EARLIER RUN LEFT FOR A LANE HE IS NOT LOOKING AT LIGHT THAT LANE'S ROW (polish wave 2 item 4): once, when the
   * app starts, every lane of the app's own whose words from the last day are still only in the file is lit, and the box
   * he is on says another lane needs him. Opening the lane gives the words back (above) and the light turns to the "back"
   * line. A lane the app does not have lights nothing, so no line points at a row he cannot find. Nothing is read or
   * pressed. */
  useEffect(() => {
    let live = true;
    void unshownLeftovers().then((rows) => {
      if (!live) return;
      const known = new Set(useStore.getState().projects.flatMap((p) => p.agents
        .map((a) => strandKey(projectHost(p), a.workspace))));
      const lanes = new Map<string, HeldSend[]>();
      for (const row of rows) {
        const key = strandKey(row.host, row.lane);
        if (!known.has(key) || strandNoteOf(row.host, row.lane)) continue;
        const group = lanes.get(key) ?? [];
        group.push(row);
        lanes.set(key, group);
      }
      for (const group of lanes.values()) {
        const row = group[0]!;
        setStrandNote(row.host, row.lane, 'held', false, Date.now(), group);
      }
    });
    return () => { live = false; };
  }, []);
  

  const attachRoute = dockAttachRoute(laneHost, lane, pasteRemote);
  const heldAttachments = useStore((s) => liveDockAttachments(s.composerAttachments[draftKey], attachRoute));
  const attachments = heldAttachments?.files ?? NO_FILES;
  const pasted = heldAttachments?.pasted ?? NO_PASTED;
  const setAttachments = (change: DockListChange<'files'>) => {
    useStore.getState().changeComposerAttachments(draftKey, attachRoute, 'files', change, dropThumbs);
  };
  const setPasted = (change: DockListChange<'pasted'>) => {
    useStore.getState().changeComposerAttachments(draftKey, attachRoute, 'pasted', change, dropThumbs);
  };
  /* Whether an answering upload still has a row to land on: in THIS render's
   * draft and route, which is the draft it was started in. A row he removed,
   * sent or left behind on another route takes no answer and says nothing. */
  const stillHeld = (list: 'pasted' | 'files', id: number): boolean => !!liveDockAttachments(
    useStore.getState().composerAttachments[draftKey], attachRoute,
  )?.[list].some((item) => item.id === id);
  const [dropLit, setDropLit] = useState(false);
  useEffect(() => { setDropLit(false); }, [laneKey, draftKey, pasteRemote]);
  /* THE CARET COMES HOME WITH THE WORDS. Where he left it in each draft is
   * remembered as he moves it, and put back when the draft is on screen again.
   * Only onto a box that holds focus: a selection set on an unfocused field can
   * pull focus with it on WebKit, and this field never takes the keyboard from
   * a terminal. An unfocused box gets it on its next focus instead. */
  const caretHome = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = recallDockCaret(draftKey, draftText().length);
    caretHome.current = at;
    const box = areaRef.current;
    if (at === null || !box || document.activeElement !== box) return;
    box.setSelectionRange(at, at);
    caretHome.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  /* The exit, and the CODE with it.
   *
   * It used to be reduced to a boolean here, which threw away the one piece of
   * detail the app actually has about how a lane died - TerminalPane keeps it
   * and prints it on its own exit plaque, and `onPtyExit` delivers it. The dead
   * banner relays it, never translates it: see `laneLife` in lib/composer for
   * the three separable deaths (the mosh transport, the remote tmux session, the
   * local PTY) of which this app models exactly one.
   *
   * `null` is a real answer and not "no exit": a signalled child reports no
   * code. Whether the lane exited at all is `exited`. */
  const currentExit = useTerminalExit(bandPtyId);
  const composerExit = useTerminalExit(ptyId);
  const exited = currentExit !== null;
  const exitCode = currentExit?.code ?? null;
  const areaRef = useRef<HTMLTextAreaElement>(null);
  /* The drawn caret's handle, for the one thing the dock asks of it: the
   * typing reveal at the end of the autosize effect below. */
  const caretRef = useRef<BlockCaretHandle>(null);
  /* The last draft the effect revealed for, so the reveal rides EDITS and
   * nothing else: the effect also re-runs when a life fact or an attachment
   * changes, and a reveal on one of those would yank a view the operator
   * scrolled away on purpose - the exact class of move the caret-stability
   * law forbids a re-render. Seeded with the draft's own initial state so the
   * mount is not an edit, which since the surviving-draft slot above can be a
   * draft the operator typed before this component existed. */
  const revealedDraftRef = useRef(useStore.getState().composerDrafts[draftKey] ?? '');
  const dockRef = useRef<HTMLElement>(null);

  

  const publishDock = useCallback(() => {
    const el = dockRef.current;
    if (!el) return;
    /* THE BAR STANDS UNDER THE PAGE'S CHAT on the prototype stage (lib/protoStage): its box is the column's, so nothing
     * is published for it and every card under the stage's cover keeps the room it had. Back under the stage, its own
     * observer publishes the same box again. */
    if (dockIsAway()) return;
    const box = el.getBoundingClientRect();
    const root = document.documentElement.style;
    const band = `${Math.round(box.height)}px`;
    if (root.getPropertyValue('--dock-band') !== band) {
      root.setProperty('--dock-band', band);
      /* The band's own height moved, which is the one dock event that can move
       * a pane's box. Recorded for the resize ledger and nothing else; it is a
       * no-op unless something armed that. See lib/resizeLog. */
      noteLayoutIntent(LAYOUT_INTENT.dockHeight);
    }
    const draft = areaRef.current?.getBoundingClientRect().height ?? DRAFT_MIN_H;
    const tray = el.querySelector<HTMLElement>('[data-attachment-tray]')?.getBoundingClientRect().height ?? 0;
    /* THE QUIET RECONNECTING LINE IS GROWTH TOO (look A): the box carries it for the seconds a link is rebuilt, and a
     * resting height that took it in would refit every live terminal as it came and again as it went. Measured at
     * every frame of its fold, so the resting height never moves while it opens or closes. */
    const line = el.querySelector<HTMLElement>('[data-reconnect-where="box"]')?.getBoundingClientRect().height ?? 0;
    const grown = Math.max(0, draft - DRAFT_MIN_H) + tray + line;
    const held = Number.parseFloat(
      typeof getComputedStyle === 'function' ? getComputedStyle(el).minHeight : '',
    );
    const floor = Number.isFinite(held) ? held : 0;
    const rest = `${Math.round(Math.max(floor, box.height - grown))}px`;
    if (root.getPropertyValue('--dock-rest') !== rest) root.setProperty('--dock-rest', rest);
    /* The top event fits every live grid synchronously. Publish it only after
     * both height channels are current, so that fit measures the same pane box
     * the clip reads in that event instead of the box from one frame earlier. */
    publishDockTop(box.top);
  }, []);

  useEffect(() => {
    const el = dockRef.current;
    if (!el) return undefined;
    trackDockElement(el);
    publishDock();
    // A window resize moves this band without resizing it; the panes under it
    // still have to be woken. The publish dedupes no-op writes itself.
    window.addEventListener('resize', publishDock);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publishDock);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', publishDock);
      /* Handed back, and the published top withdrawn: an unmounted dock hides
       * nothing, and null is how lib/dock spells that. The band property goes
       * with it so no closed card keeps clearing a band that is not there. */
      trackDockElement(null);
      publishDockTop(null);
      document.documentElement.style.removeProperty('--dock-band');
      document.documentElement.style.removeProperty('--dock-rest');
    };
  }, [publishDock]);

  

  useEffect(() => {
    trackComposerArea(areaRef.current);
    return () => trackComposerArea(null);
    

  }, [nativeComposer]);

  

  const [openMenu, setOpenMenu] = useState<'accounts' | 'model' | 'context' | 'perm' | null>(null);
  

  const seatsTrayOut = useSeatsTrayOut();
  const [lastContextRefreshAt, setLastContextRefreshAt] = useState<number | null>(null);
  const switcherOpen = openMenu === 'accounts';
  const closeMenu = useCallback((): void => setOpenMenu(null), []);
  const refreshLaneContext = useCallback((): void => {
    if (!bandPtyId) return;
    void writePty(bandPtyId, '/compact\r').then(() => {
      setLastContextRefreshAt(Date.now());
      closeMenu();
    }).catch(() => {
      reportFailure(
        'Could not refresh the lane context.',
        dockFailureSentence('contextRefresh'),
      );
    });
  }, [bandPtyId, closeMenu]);

  

  /* A HELD EFFORT PICK (lib/effortTyped): the lane is working or the box has a
   * draft, so the pick waits and the band says so in one plain line. */
  const [effortHold, setEffortHold] = useState<{ pty: string; word: string } | null>(null);
  const [pendingPick, setPendingPick] = useState<
    { kind: 'effort'; word: string; at: number; pty: string }
    | null>(null);

  /** Press a band reading: open its menu, or close the menu it already has
   *  open. */
  const toggleMenu = useCallback((kind: 'accounts' | 'model' | 'context' | 'perm'): void => {
    setOpenMenu((v) => (v === kind ? null : kind));
  }, []);
  /* THE ACCOUNT DOOR'S PRESS AND ITS OPEN STATE IN EVERY SPELLING OF THE SLOT (ask 6fc067): it closes any band menu and
   * brings the seats tray down from the top, and it reads as open while that tray is out. */
  const pressAccountDoor = useCallback((): void => {
    setOpenMenu(null);
    pressSeatsTrayDoor();
  }, []);
  const accountDoorOpen = seatsTrayOut;
  const trayDoor = { 'data-tray-door': 'seats' };

  // The Seats tray opens the same panel as the account name.
  useEffect(() => {
    const openAccounts = (event: Event): void => {
      if (dockRef.current?.closest('[data-surface-console-hidden]')) return;
      /* NO ACCOUNT POP-UP IS DRAWN (ask 6fc067), and this ask comes from the tray itself, so it is answered and
         nothing opens. */
      event.preventDefault();
    };
    window.addEventListener('dmux-open-accounts', openAccounts);
    return () => window.removeEventListener('dmux-open-accounts', openAccounts);
  }, []);


  

  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const selector = openMenu === 'model' ? '[data-dock-door="model"]'
      : openMenu === 'context' ? '[data-dock-door="context"]' : null;
    if (selector === null) return;
    /* The whole model assembly is menu + gap + flyout, so the clamp keeps the
     * flyout on screen too rather than letting it open into the void. */
    const width = openMenu === 'model' ? 537 : 280;
    const dockBox = dock.getBoundingClientRect();
    const anchor = dock.querySelector<HTMLElement>(selector);
    const left = anchor
      ? Math.round(anchor.getBoundingClientRect().left - dockBox.left)
      : 14;
    const max = Math.max(14, Math.round(dockBox.width) - width - 14);
    dock.style.setProperty('--dock-menu-left', `${Math.min(Math.max(14, left), max)}px`);
  });

  // The former plus button opened a picker that called addFiles.
  // File drops keep that upload path; Enter submits the resulting attachments.
  const addFiles = useCallback((paths: string[]) => {
    if (!lane) return;
    for (const path of paths) {
      if (!path) continue;
      

      

      if (isImagePath(path) && !pasteRemote) {
        const pillId = ++attachmentSerial;
        setPasted((list) => [...list, { id: pillId, path, url: null, localPath: path,
          name: path.split('/').pop() || path, state: 'uploaded' }]);
        continue;
      }
      attachmentSerial += 1;
      const id = attachmentSerial;
      const name = path.split('/').pop() || path;
      setAttachments((list) => [
        ...list,
        { id, name, localPath: path, image: isImagePath(path), state: 'uploading', remotePath: null, failure: null },
      ]);
      /* THE BAR, fed a few times a second at most, and only while this row is
       * still held and still uploading: a row he removed takes no progress. */
      const progress = throttleProgress((sent, total) => {
        if (!stillHeld('files', id)) return;
        setAttachments((list) => list.map((a) => (a.id === id && a.state === 'uploading' ? { ...a, sent, total } : a)));
      });
      void uploadFile(laneHost, lane, path, progress).then((result) => {
        setAttachments((list) => list.map((a) => {
          if (a.id !== id) return a;
          if (result.kind === 'uploaded') {
            return { ...a, state: 'uploaded' as const, remotePath: result.remotePath };
          }
          /* THE CORE'S OWN SENTENCE, so the tile can say why ("the file is too
           * large", "there is no space to save it") rather than a generic
           * failure; the app's sentence stands in only when the core said
           * nothing. */
          const failure = result.kind === 'transportMissing'
            ? dockFailureSentence('uploadTransport')
            : result.detail.trim() || dockFailureSentence('uploadRefused');
          return { ...a, state: 'refused' as const, failure };
        }));
      });
    }
  // The draft key rides the deps: two panes of one lane are two drafts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laneHost, lane, pasteRemote, draftKey]);

  

  /* THE DOOR'S OWN BUSY FLAG. Not a spinner and not a word change: the door's
   * TEXT never moves. It marks itself busy for the assistive tree and refuses a
   * second press while the native panel is coming up. Since the Hairline bar
   * (13 Oct 2026) two doors read it, the band's Upload pill while the message
   * box is closed and the hint line's Attach while it is open, and both run
   * `pickAndUpload` below. */
  const [picking, setPicking] = useState(false);
  const pickAndUpload = useCallback(async () => {
    if (!lane || picking) return;
    

    if (nativeComposer) useStore.getState().setComposerField('open');
    setPicking(true);
    try {
      const picked = await openFileDialog({ multiple: true, title: 'Upload to this agent' });
      const paths = (Array.isArray(picked) ? picked : picked ? [picked] : [])
        .filter((p): p is string => typeof p === 'string');
      if (paths.length === 0) return;
      addFiles(paths);
    } catch (err) {
      reportFailure('The file picker did not open.', failureText(err));
    } finally {
      setPicking(false);
    }
  }, [addFiles, lane, picking, nativeComposer]);

  /* THE DROP DOOR CLOSES WITH THE BUTTON IT BELONGS TO. A file dropped on this
   * band becomes a chip that only a SEND can spend, so on a lane whose composer
   * is the TUI's there is nothing for an accepted drop to end in: the honest
   * surface takes no drop rather than lighting up and stranding an upload. The
   * `data-drop-key` attribute goes with it, so the window's own lookup finds no
   * surface here rather than a key with nothing behind it.
   *
   * THE RUNTIME CLOSES IT, NOT THE FOCUSED PANE. A Claude Code seat showing a
   * doc or a questions pane used to re-register this surface and republish the
   * key, which is the worst version of the same defect: a drop accepted onto a
   * band that has no SEND at all and no lane under the focused pane either. */
  useEffect(() => {
    if (nativeComposer) return undefined;
    return registerDropSurface({
      key: 'composer',
      kind: 'paths',
      onOver: setDropLit,
      onPaths: (paths) => { addFiles(paths); setDropLit(false); areaRef.current?.focus(); },
    });
  }, [addFiles, nativeComposer]);

  const uploaded = attachments.filter((a) => a.state === 'uploaded');
  const readyPasted = pasted.filter((p) => p.state === 'uploaded' && p.path !== '');
  const uploading = pasted.some((p) => p.state === 'uploading') || attachments.some((a) => a.state === 'uploading');

  /* Held apart from the verdict because the placeholder needs to know WHICH
   * refusal it is looking at. See `placeholder` below. */
  const empty = draftShape < 2 && uploaded.length === 0 && readyPasted.length === 0;

  /* THE TWO READERS THE GATES WERE BUILT AROUND AND NEVER GIVEN, until this
   * line and the one in `laneLife` below.
   *
   * `sendBlock` has carried a `sessionAbsent` clause and a `spawnFailed` clause
   * since the seat-lifecycle round, and `laneLife` has carried LANE GONE and the
   * spawn-failed sentence beside them. Both were unreachable from this dock: it
   * passed neither fact, so every one of those branches was dead code in the
   * shipped app and `paneBoot` had no production caller at all. The sentences
   * were pinned by tests and shown to nobody.
   *
   * PRESENCE IS THE SEAT'S OWN, off its own host: `presenceOf` reads the
   * receipts filed against `hostKey(project)` and against this agent's id, and
   * the pane sends the same `project.host` to the spawn - proving a seat on host
   * A while attaching it on host B is the lie that whole axis exists to prevent.
   * Undefined when no seat is selected: there is no seat to have a presence, and
   * UNPROVEN would be a claim about one.
   *
   * THE BOOT IS READ AT RENDER, not subscribed to, and that is worth saying
   * because nothing here observes the boot record. What repaints this dock when
   * a spawn fails is the pane's own re-probe: `runSpawn`'s failure path fires
   * `probeSeat`, which writes `absentFacts` above, and this component subscribes
   * to that. So the failure arrives with a repaint rather than through one.
   *
   * BLIND CHANGES NOTHING. Only ABSENT is a receipt, and `laneLife` is the one
   * place that decides that; this hands over the verdict and no interpretation
   * of it. */
  const presence = seat ? seatPresence : undefined;
  /* THE SEAT'S WORD FOR THE IDENTITY DOT, by the one rule every surface uses (lib/seatReading):
   * working while its lane has proven background work and its PTY reads idle or waiting. */
  /* Woken only when the published sub-agent list moves this seat's own figure (lib/seatReadingDrawn; silk S2): the
   * dock's own withdraw and publish on a lane press woke the whole dock a second time inside the press. */
  const seatReads = useSeatReadingDrawn(seat?.agent, presence);
  const boot = paneId ? paneBoot({ id: paneId, ptyId }) : null;

  /* AN ANTIGRAVITY LANE WHOSE BRIDGE IS NOT ANSWERING (lib/agyBridge): one calm line, the send off, nothing typed. Read from
   * the lane's own word at run time; it returns by itself when the bridge shows its caret. */
  const agyPaused = useAgyPaused(seat?.agent.id, seat?.agent.runtime);
  const composerRecovery = useSyncExternalStore(onLinkHealthChange, () => paneId && composerPane && paneHasComposer(composerPane)
    ? reconnectState(paneId, ptyId, composerExit !== null, boot?.ok === false, presence) : null);
  const retrying = typeof composerRecovery === 'number';
  const manual = composerRecovery === 'reattach';
  const sendPty = ptyId || (retrying ? replacedPty(paneId) : '');
  // The pane keeps its identity while a replacement has no pty.
  const bandSubject = bandPane?.id ?? linePaneId;
  const bandBoot = bandSubject === paneId ? boot : bandSubject ? paneBoot({ id: bandSubject, ptyId: bandPtyId }) : null;
  const bandRecovery = useSyncExternalStore(onLinkHealthChange, () => {
    if (!bandSubject) return null;
    // A dead link keeps its figures even if the controller stops before its replacement answers.
    if (!exited && (linkDead(bandPtyId) || linkDead(replacedPty(bandSubject)))) {
      return linkDownSince(bandSubject, bandPtyId);
    }
    return reconnectState(bandSubject, bandPtyId, exited, bandBoot?.ok === false, presence);
  });
  const block = sendBlock({
    agyPaused,
    tauri: isTauri(),
    hasPane: !!seat,
    composer: hasComposer,
    attached: !!sendPty || manual,
    exited: manual || (composerExit !== null && !retrying),
    sessionAbsent: presence === 'ABSENT',
    spawnFailed: !!boot && !boot.ok,
     
    pressClosed: pressCopyClosed(lane),
    uploading,
    empty,
  });

  

  const { life, state: lifeState, reason: lifeReason } = laneLife({
    tauri: isTauri(),
    hasPane: !!seat,
    

    composer: bandHasLane || hasComposer,
    attached: !!bandPtyId,
    /* THE LANE, NOT THE CARET. sendBlock above keeps `ptyId` because it is
     * answering whether a keystroke has anywhere to land. This is answering
     * whether the window has a lane at all, and it does not stop having one
     * because he opened his answers beside it. */
    exited,
    /* The same two facts the send gate is given above, in the shapes `LifeFacts`
     * declares: the presence VERDICT (only ABSENT means anything, and reading
     * that is `laneLife`'s job, not this file's) and the boot RESULT (null while
     * a spawn is still in flight, which is what keeps ATTACHING reachable). Both
     * gates read one set of facts or the banner and the button start naming
     * different faults on one screen. */
    presence,
    boot,
  });
  const dead = life === 'dead';
  

  const unreachable = life === 'unreachable';
  /** No byte this dock sends can reach the lane. True of a death and of a pane
   *  whose transport has ended, which are different facts with one consequence
   *  for the controls and two different sentences for the operator. */
  const blocked = dead || unreachable;
  // MAIN can live in another tab, so its send gate uses its own exit and boot.
  const composerLife = laneLife({
    tauri: isTauri(), hasPane: !!seat, composer: hasComposer, attached: !!ptyId,
    exited: composerExit !== null || manual, presence, boot,
  }).life;
  const composerBlocked = !retrying && (composerLife === 'dead' || composerLife === 'unreachable');
  const composerLive = composerLife === 'live' && !retrying;
  

  const draftKeyWas = useRef(draftKey);
  useEffect(() => {
    const sameLane = draftKeyWas.current === draftKey;
    draftKeyWas.current = draftKey;
    if (sameLane && keysInOpenNote(areaRef.current)) return undefined;
    /* A BOX THAT HOLDS THE KEYBOARD ALREADY IS LEFT AS IT IS (silk build S2): there is nothing to move, and a focus call
     * makes the engine work out the page's styles on the spot, inside the press's own task, before the frame is
     * painted. */
    if (areaRef.current !== null && document.activeElement === areaRef.current) return undefined;
    if (!nativeComposer && composerLive && !readingGesture.current
      && !useStore.getState().settingsOpen && boxAwayNow.current === null) {
      /* THE KEYBOARD COMES BACK IN THE TASK AFTER THE PAINT, NOT INSIDE THE COMMIT (speed wave 2, `focus`; lib/boxKeyboard):
       * a focus call here made the engine work out the page's styles and layout before the note's first frame. */
      return keysBackToBoxAfterPaint(
        () => areaRef.current,
        () => readingGesture.current || boxAwayNow.current !== null || useStore.getState().settingsOpen,
      );
    }
    return undefined;
  }, [draftKey, nativeComposer, composerLive, focusSeq]);
  /* A PRESS ON ANOTHER LANE'S ROW LEAVES THE KEYBOARD IN THE BOX (silk build S2, brief section 6, S2 change b: the
   * composer's focus out of the press frame). A rail row takes the keyboard on a press, and the effect above gave it
   * back to the box before the frame was painted: a blur and a focus inside the press's own task, each making the engine
   * work out the page's styles before the paint, and the caret's reads after them. So while the box holds the keyboard,
   * a press on another lane's row does not take it: the browser's default for that press (moving the keyboard to the
   * row) is not taken, the press still selects the lane, and the box, which never let go, shows the new lane's draft in
   * the same frame, so the first key he types after the press lands in the lane he pressed. A press on the lane already
   * chosen, a press with the keyboard anywhere else, and every other button keep the browser's way, as before. The pane
   * heads' own presses keep the keyboard the same way (components/terminal/TerminalPane, their mousedown). */
  useEffect(() => {
    if (nativeComposer) return undefined;
    const keep = (event: globalThis.MouseEvent): void => {
      if (event.button !== 0) return;
      const area = areaRef.current;
      if (area === null || document.activeElement !== area) return;
      const row = event.target instanceof Element ? event.target.closest('[data-agent-row]') : null;
      if (row === null || row.getAttribute('data-agent-row') === useStore.getState().agent) return;
      event.preventDefault();
    };
    document.addEventListener('mousedown', keep, true);
    return () => document.removeEventListener('mousedown', keep, true);
  }, [nativeComposer]);
  /* THE BOX GOES AND COMES BACK WITH THE KEYBOARD (lib/oneBox). While it is gone every way back to it lands on what
   * stands in for it, or nowhere (lib/composer `focusComposer`). When the lane's chat is in front again (the note
   * closes, Back to chat), the box takes the keyboard again, unless he has already put it somewhere of his own: what
   * held it has gone, so it is on nothing. When he brought it back by typing to the lane, the keyboard goes into it
   * after what he typed, whatever held it. */
  const boxAwayWas = useRef(boxAway);
  const typedBack = useRef(false);
  useLayoutEffect(() => {
    setComposerAway(boxAway !== null);
    const was = boxAwayWas.current;
    boxAwayWas.current = boxAway;
    if (was === null || boxAway !== null || nativeComposer || !composerLive) return;
    const area = areaRef.current;
    if (typedBack.current) {
      typedBack.current = false;
      if (area === null) return;
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
      return;
    }
    const active = document.activeElement;
    const onNothing = active === null || active === document.body || !active.isConnected;
    if (onNothing || (dockRef.current?.contains(active) ?? false)) area?.focus({ preventScroll: true });
  }, [boxAway, nativeComposer, composerLive]);
  useEffect(() => () => { setComposerAway(false); }, []);
  /* GONE IS INERT TOO: no Tab, no press and no reader reaches the box while it is gone, set on the node itself as the
   * stage sets its own, and taken off the moment it is back. */
  const inputRowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = inputRowRef.current;
    if (row === null || boxAway === null) return undefined;
    row.setAttribute('inert', '');
    return () => { row.removeAttribute('inert'); };
  }, [boxAway, nativeComposer]);
  /* HE STARTS TYPING TO THE LANE (lib/oneBox, 'stage'): over a note he reads, a page or a file the lane opened, or the
   * blank sheet, nothing needs typing and the box is gone. A letter typed with the keyboard on nothing, or on what
   * stands over the chat, brings the box back with the letter in it and the keyboard after it. The key is read once
   * every hand has had it, so a key the sheet takes for itself (its own press, a letter it answers to) stays its own. */
  useEffect(() => {
    if (boxAway !== 'stage' || nativeComposer || !composerLive || !agentId) return undefined;
    const seatNow = agentId;
    const key = draftKey;
    /* IN THE PRESS'S OWN FRAME (silk build S11, acceptance 3: the character showed in the second frame after the press,
     * a task late, when it was read in a timer). A keydown that reaches this window unclaimed is marked here; the
     * browser sends its keypress only if no hand after this one claimed the keydown either (a prevented keydown has no
     * keypress), so the keypress is the moment every hand has had the key, still in the press's own task. The keypress
     * is prevented, so the browser does not type the same character a second time into the box that has just taken the
     * keyboard. */
    let marked: KeyboardEvent | null = null;
    const onKeyDown = (event: KeyboardEvent): void => {
      marked = !event.defaultPrevented && typesToTheLane(event) && typedToTheLane(event.target) ? event : null;
    };
    const onKeyPress = (event: KeyboardEvent): void => {
      const down = marked;
      marked = null;
      if (down === null || down.defaultPrevented || event.defaultPrevented || event.key !== down.key) return;
      event.preventDefault();
      typedBack.current = true;
      useStore.getState().setComposerDraft(key, (cur) => `${cur}${down.key}`);
      summonBox(seatNow);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keypress', onKeyPress);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keypress', onKeyPress);
    };
  }, [boxAway, nativeComposer, composerLive, agentId, draftKey]);
  

  

  const lifeCalm = lifeState === 'NO COMPOSER';
  


  

  const frozen = (blocked && exited) || bandRecovery !== null;

  /* A structurally trusted mode label, when a non-terminal caller has one,
   * relayed under the same frozen gate as every other field in a scan. A live
   * terminal scan supplies a candidate only after the whole composer frame is
   * proven, and app-owned identity decides whether that candidate may speak.
   *
   * READ HERE, ABOVE THE STATUSLINE READING, because it is now half of one:
   * a trusted caller may still compose an `x-hi` row with an `ultracode` mark
   * (`composedEffort` in lib/chrome carries that narrow rule). It is still
   * drawn as a pill of its own further down, and the two dresses are mutually
   * exclusive there.
   *
   * THIS IS THE LIVE HALF ONLY. What the band DRAWS is `mark` below, beside
   * the mirror it belongs to, because a reading held through a pick has to
   * hold both halves or it states a level the lane is not at. */
  const markPolicy = ruleMarkPolicy(scan?.mark, scan?.ruleLabel, [
    bandLane, lane, seat?.agent.id, seat?.agent.name,
  ]);
  const liveMark = frozen ? null : markPolicy.mark;

  /* DID THIS SCAN READ THE RULE THE MARK COMES OFF, which is the difference
   * between the CLI saying "the mode is off" and this app saying "I could not
   * see". A refused scan answers `mark: null` because it never found a rule,
   * and reading that as a statement is how the band lost ULTRACODE over a lane
   * that had not moved (lib/chrome's `ruleWasRead` carries the two shapes that
   * do read it). */
  const liveRuleRead = !frozen && ruleWasRead(scan) && markPolicy.decisive;

  

  /** The ACTIVE tab's lane terminals still waiting for a PTY, as a stable
   *  string of pane ids: this store compares selector results by identity, so
   *  the join is what keeps an unchanged set from re-rendering the dock.
   *
   *  THE ACTIVE TAB ONLY, because arrival is a claim about a spawn that is
   *  actually starting: a mounted pane spawns at once, and only the active
   *  tab's panes are mounted. A lane pane sitting in a background tab with no
   *  PTY is not on its way anywhere, and counting it would hold the window
   *  open over absences that are perfectly knowable. */
  const awaitingAttach = useStore((s) => {
    const session = s.sessions[s.agent];
    const tab = session?.tabs[session.active];
    if (!tab) return '';
    return tab.panes
      .filter((pane) => paneHasComposer(pane) && !pane.ptyId)
      .map((pane) => pane.id)
      .join(' ');
  });
  /* A spawn that FAILED is not arriving: its boot record answers, and the
   * absences it leaves behind are knowledge. `paneBoot` is the same reader
   * the banner trusts for the focused pane. */
  const arriving = awaitingAttach !== ''
    && awaitingAttach.split(' ').some((id) => paneBoot({ id, ptyId: '' }) === null);
  /* THE BELT THAT PROVES THE WINDOW ENDS: one clock per ARRIVAL, not per
   * lane name (REBIRTHWINDOW, r16 finding P2-1). Keyed to `laneKey` alone,
   * a same-lane rebirth inherited the SPENT deadline: the old pane consumed
   * its four seconds, died, and the replacement spawn's first render showed
   * NO LANE ATTACHED over a state that was again not knowable. The clock
   * now re-arms whenever the band's arrival generation moves - the lane
   * identity, the set of panes still waiting for a PTY, or the band's own
   * terminal binding. Each of those is a new subject to speak about, and
   * each window still provably ENDS: four seconds from its own start, with
   * every knowledge arm still closing it earlier. A live lane's reads keep
   * every re-arm invisible, because `read` settles the band without the
   * belt.
   *
   * AND THE RUN OF WINDOWS HAS A CEILING OF ITS OWN (REBIRTHBOUND, r17
   * finding P2-2). A window per generation is unbounded when the generations
   * churn: a rapid death and reattach cycle moved the keys before every
   * deadline, and a 23.94 second adversarial probe never saw NO LANE
   * ATTACHED. The run clock below stamps the FIRST suppression of the
   * current run per lane and survives every generation re-arm; each window's
   * timer is clamped so it can never fire later than SETTLE_CEILING_MS from
   * that first stamp. The run ends only on a KNOWLEDGE settle (the belt
   * excluded, or a spent ceiling would refresh itself on the next churn
   * tick), so a lane that settled cleanly and rebirths later still holds a
   * full fresh window. */
  const [settleDeadline, setSettleDeadline] = useState(false);
  const settleRun = useRef<{ lane: string; at: number } | null>(null);
  useEffect(() => {
    setSettleDeadline(false);
    const now = Date.now();
    if (settleRun.current === null || settleRun.current.lane !== laneKey) {
      settleRun.current = { lane: laneKey, at: now };
    }
    const ceiling = settleRun.current.at + SETTLE_CEILING_MS - now;
    const clock = window.setTimeout(
      () => setSettleDeadline(true),
      Math.max(0, Math.min(SETTLE_MAX_MS, ceiling)),
    );
    return () => window.clearTimeout(clock);
  }, [laneKey, awaitingAttach, bandPtyId]);
  const settleFacts = {
    harness: !isTauri(),
    read: scan !== null,
    attached: !!bandPtyId,
    /* The same one fact the absence ladders below read, derived once beside
     * `scan` above. It was computed here alone until the glitch hunt, and a
     * band that settles on a fact its own sentences cannot see is exactly how
     * three slots came to name a read that was never coming. */
    scannable,
    arriving,
    fault: blocked && !lifeCalm,
    /* The attach-time proof, read here as well as at the slot below: a run
     * proven ENDED repaints nothing, so waiting for its read would hold the
     * window open for a frame that is never coming. */
    ended: !!bandPtyId && paneRuntimeExit(bandPtyId).kind === 'ended',
  };
  const settled = bandSettled({ ...settleFacts, deadline: settleDeadline });
  /* Knowledge alone, the belt excluded: what may END the suppression run.
   * The belt firing is not knowledge, it is the bound on its absence. */
  const settledByKnowledge = bandSettled({ ...settleFacts, deadline: false });
  useEffect(() => {
    if (settledByKnowledge) settleRun.current = null;
  }, [settledByKnowledge]);
  const settling = !settled;

  

  /* THERE IS NO TYPED COMMAND INTERCEPT ON THIS BOX, AND THERE MUST NOT BE.
   *
   * One was added and then removed in the same round, so the reason is written
   * down rather than left for the next reader to rediscover. This input row is
   * gated on `!nativeComposer`, and `nativeComposerFor` (lib/composer) answers
   * TRUE for every declared runtime: Claude Code, Codex and Shell alike. So the
   * box renders only when NO SEAT RESOLVES, and in that state there is no lane,
   * no pty and nothing to send a chord to; the textarea and SEND are both
   * disabled on `life !== 'live'`, which tests/composerSend.test.tsx pins. An
   * intercept here could never fire, and the family guard written to protect a
   * Shell seat from it guarded a path no Shell seat can reach either.
   *
   * THE TYPED DOOR FOR A SEATED LANE IS ELSEWHERE, and both halves are wired:
   * TerminalPane's own key handler reads the lane's proven composer region, and
   * ChatComposer parses a thread's text. This box is an unseated placeholder,
   * and its retirement is stage C's business (lib/composer's header). */

  

  /* THE SAVE AND THE UPLOAD OF A PASTED FILE, one place each so Try again (polish pass 3) runs the very same road. */
  const clipboardFileById = useRef(new Map<number, File>());
  const savePastedClipboard = (id: number, file: File, mime: string): void => {
    void savePastedImageForLane(lane, file, mime, new Date(), { host: pasteRemote ? laneHost : '', remote: pasteRemote })
      .then((path) => {
        if (!stillHeld('pasted', id)) return;
        setPasted((list) => list.map((item) => item.id === id ? { ...item, path, state: 'uploaded', failure: undefined } : item));
      })
      .catch((error) => {
        if (!stillHeld('pasted', id)) return;
        const failure = pastedImageFailure(error);
        setPasted((list) => list.map((item) => item.id === id ? { ...item, state: 'refused', failure } : item));
        reportFailure(failure);
      });
  };
  const uploadClipboardAttachment = (id: number, file: File): void => {
    void uploadClipboardFile(laneHost, lane, file).then((result) => {
      if (!stillHeld('files', id)) return;
      setAttachments((list) => list.map((item) => item.id !== id ? item : result.kind === 'uploaded'
        ? { ...item, state: 'uploaded', remotePath: result.remotePath, failure: null }
        : { ...item, state: 'refused', failure: result.kind === 'refused' ? result.detail : dockFailureSentence('uploadTransport') }));
    });
  };
  const mimeOf = (file: File): string => file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as Record<string, string>)[file.name.split('.').pop()!.toLowerCase()];
  const retryPasted = (id: number): (() => void) | undefined => {
    const file = clipboardFileById.current.get(id);
    if (!file) return undefined;
    return () => {
      setPasted((list) => list.map((item) => item.id === id ? { ...item, state: 'uploading', failure: undefined } : item));
      savePastedClipboard(id, file, mimeOf(file));
    };
  };
  const retryAttachment = (item: DockFile): (() => void) | undefined => {
    const file = clipboardFileById.current.get(item.id);
    const path = item.localPath;
    if (!file && !path) return undefined;
    return () => {
      setAttachments((list) => list.map((a) => a.id === item.id ? { ...a, state: 'uploading', failure: null, sent: undefined, total: undefined } : a));
      if (file) { uploadClipboardAttachment(item.id, file); return; }
      void uploadFile(laneHost, lane, path!).then((result) => {
        if (!stillHeld('files', item.id)) return;
        setAttachments((list) => list.map((a) => a.id !== item.id ? a : result.kind === 'uploaded'
          ? { ...a, state: 'uploaded', remotePath: result.remotePath, failure: null }
          : { ...a, state: 'refused', failure: result.kind === 'transportMissing'
            ? dockFailureSentence('uploadTransport') : result.detail.trim() || dockFailureSentence('uploadRefused') }));
      });
    };
  };
  const attachClipboardFiles = (files: File[]) => {
    let imageCount = pasted.length + attachments.filter((item) => item.image).length;
    for (const file of files) {
      const id = ++attachmentSerial;
      if (file.type.startsWith('image/') || isImagePath(file.name ?? '')) {
        imageCount += 1;
        const name = !file.name || /^image\.[^.]+$/i.test(file.name) ? `Screenshot ${imageCount}` : file.name;
        const url = thumbUrl(file);
        setPasted((list) => [...list, { id, name, path: '', url, size: file.size, state: 'uploading' }]);
        const mime = file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as Record<string, string>)[file.name.split('.').pop()!.toLowerCase()];
        clipboardFileById.current.set(id, file);
        savePastedClipboard(id, file, mime);
      } else {
        setAttachments((list) => [...list, { id, name: file.name, size: file.size,
          state: 'uploading', remotePath: null, failure: null }]);
        clipboardFileById.current.set(id, file);
        uploadClipboardAttachment(id, file);
      }
    }
    areaRef.current?.focus();
  };
  const onDraftPaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const files = clipboardFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault(); event.stopPropagation();
    attachClipboardFiles(files);
  };
  const removePasted = (id: number) => setPasted((list) => {
    dropThumb(list.find((item) => item.id === id)?.url ?? null);
    return list.filter((item) => item.id !== id);
  });
  const trayItems: TrayItem[] = [
    ...pasted.map((item) => ({ ...item, key: `image-${item.id}`, image: true, pasted: true,
      src: item.url || (item.localPath ? displayImageSrc(item.localPath) : null), remove: () => removePasted(item.id),
      retry: retryPasted(item.id) })),
    ...attachments.map((item) => ({ ...item, key: `file-${item.id}`, image: !!item.image,
      src: item.image && item.localPath ? displayImageSrc(item.localPath) : null,
      remove: () => setAttachments((list) => list.filter((a) => a.id !== item.id)),
      retry: retryAttachment(item) })),
  ].sort((a, b) => a.id - b.id);
  const clearAttachments = () => {
    setPasted((list) => { list.forEach((item) => dropThumb(item.url)); return []; });
    setAttachments([]);
  };

  

  const send = () => {
    if (block || !sendPty) return;
    const draft = draftText();
    const currentScan = paneScan(ptyId);
    /* ONE MESSAGE TO MANY LANES: several lanes picked in this box, the lane he is in first, else null. */
    const many = manyNow.current !== null && manyNow.current.length > 1 ? manyNow.current : null;
    const limited = seat?.agent.runtime === 'Claude Code' ? currentScan?.usageLimit ?? null : null;
    if (limited && many === null) {
      reportNotice(usageLimitSentence(laneWord || 'This agent', limited, false), '');
      return;
    }
    // Append verified attachment and picture paths after the draft text.
    const built = messageWithPastedImages(
      messageWithAttachments(
        draft,
        uploaded.map((a) => a.remotePath).filter((p): p is string => p !== null),
      ),
      readyPasted.map((p) => p.path),
    );
    /* A WEB PIECE ON THE STAGE IS WHAT THE MESSAGE IS ABOUT: its current address leads the message. */
    const about = seat?.agent.id ? stageAboutLink(useStore.getState(), seat.agent.id) : null;
    const message = about ? withAbout(built, about) : built;
    /* EVERY OTHER PICKED LANE IS PLANNED BEFORE THE BOX LETS GO OF ANYTHING (lib/manyLanes, `planLaneSend`): each gets
     * the same words; the paths of his pictures and files ride only to a lane on this lane's own machine, where they
     * can be read, and a page on this lane's stage leads the message for every lane. Nothing anywhere can go when the
     * lane he is in is at its limit and every other lane is refused too: then the words stay in the box, and the lines
     * under it say why. */
    const plainMessage = about ? withAbout(draft, about) : draft;
    const messageFor = (target: ManyLane): string => (target.key === laneKey || target.host === laneHost ? message : plainMessage);
    const otherPlans = new Map<string, LanePlan>();
    if (many !== null) {
      for (const target of many) {
        if (target.key === laneKey) continue;
        otherPlans.set(target.key, planLaneSend(useStore.getState(), target, messageFor(target), draft.trim()));
      }
    }
    const thisRefused: LanePlan | null = limited ? { kind: 'refused', why: limitWhy(limited) } : null;
    const planFor = (send: OutboxSend | null) => (target: ManyLane, carry: string): LanePlan => {
      if (target.key === laneKey) return thisRefused ?? (send ? { kind: 'send', send } : planLaneSend(useStore.getState(), target, carry, draft.trim()));
      return otherPlans.get(target.key) ?? planLaneSend(useStore.getState(), target, carry, draft.trim());
    };
    if (many !== null && thisRefused !== null && ![...otherPlans.values()].some((plan) => plan.kind === 'send')) {
      sendToMany({ box: laneKey, words: draft.trim(), lanes: many, messageFor, plan: planFor(null) });
      return;
    }
    draftHandle.current?.remember(draft);
    /* THE BOX IS HIS AGAIN AT ONCE. The words, pictures and files it sent
     * leave it now; only what it did not carry stays (a picture still
     * uploading is not in this message, so it is not taken from him). The
     * message itself travels in the outbox, which puts it back here on his
     * Cancel, so nothing he wrote can be lost. */
    const sentFileIds = new Set(uploaded.map((item) => item.id));
    const sentPastedIds = new Set(readyPasted.map((item) => item.id));
    /* THE QUEUED LIST SHOWS A PICTURE AS A THUMBNAIL AND NEVER ITS PATH
     * (QUEUE.md section 3), so a sent picture's thumbnail travels with the
     * message and is given back when it leaves the list. */
    const sentThumbs = readyPasted.map((item) => item.url).filter((url): url is string => !!url);
    const images = [
      ...readyPasted.map((item) => ({ src: item.url || (item.localPath ? displayImageSrc(item.localPath) : null) })),
      ...uploaded.filter((item) => item.image)
        .map((item) => ({ src: item.localPath ? displayImageSrc(item.localPath) : null })),
    ];
    const files = uploaded.filter((item) => !item.image).length;
    if (!draft) strandDraftChanged(laneHost, lane, '');
    setDraft('');
    setAttachments((list) => list.filter((item) => !sentFileIds.has(item.id)));
    setPasted((list) => list.filter((item) => !sentPastedIds.has(item.id)));
    const claudeLane = seat?.agent.runtime === 'Claude Code';
    const box = draftKey;
    /* HIS TYPED MESSAGE TAKES THE ONE ROAD (composer/typedSend), the same one a note passed on to a lane takes. */
    const typed: TypedMessage = {
      ptyId: sendPty,
      pane: composerPane ?? null,
      lane,
      host: laneHost,
      claudeLane,
      message,
      words: draft.trim(),
      images,
      files,
      release: () => sentThumbs.forEach(dropThumb),
      boxWasEmpty: currentScan?.composer === 'empty',
      restore: (words) => {
        useStore.getState().setComposerDraft(box, (cur) => (cur ? `${words}\n\n${cur}` : words));
         
        const caretToEnd = (): void => {
          const area = areaRef.current;
          if (!area || !area.isConnected) return;
          area.focus({ preventScroll: true });
          area.setSelectionRange(area.value.length, area.value.length);
          area.scrollTop = area.scrollHeight;
          caretRef.current?.remeasure();
        };
        caretToEnd();
        setTimeout(caretToEnd, 0);
      },
    };
    if (many === null) {
      sendTyped(typed);
    } else {
      const outbox: OutboxSend = typedOutbox(typed);
      /* ONE ROAD PER LANE, THIS LANE'S INCLUDED: the record hands each picked lane its one send (this lane's is the
       * single send's own object above), and the box goes back to this lane alone. A refused lane keeps nothing of
       * this lane's pictures, so their thumbnails are given back now. */
      sendToMany({ box: laneKey, words: draft.trim(), lanes: many, messageFor, plan: planFor(outbox), restore: typed.restore });
      if (thisRefused !== null) sentThumbs.forEach(dropThumb);
      clearManyPick();
    }
    areaRef.current?.focus();
  };

  /* TRY AGAIN, for one lane under the box: a refused lane is planned again now, at most once; a send the outbox
   * proved not delivered takes the outbox's own Send again. No other lane is touched. */
  const retryMany = (failure: ManyFailure): void => {
    if (failure.kind === 'not-delivered') failure.sendAgain?.();
    else {
      const words = manyRecords().find((record) => record.id === failure.recordId)?.words ?? '';
      retryManyLane(failure.recordId, failure.key,
        (target, carry) => planLaneSend(useStore.getState(), target, carry, words));
    }
     
    areaRef.current?.focus();
  };


  /* What the integrated strip can honestly show. The mirror is the lane's own
   * statusline; each absence is named as itself rather than rendered as an
   * empty strip, because "no read" and "nothing to read" are different
   * claims. */
  const codexLane = seat?.agent.runtime === 'Codex';
  const processSubject = `${laneKey}\u0000${bandPtyId}`;
  const [codexProcessProof, setCodexProcessProof] = useState<{
    subject: string; at: number; only: boolean; residentPids: number[];
  } | null>(null);
  useEffect(() => {
    if (!codexLane || !lane) return undefined;
    let live = true;
    let generation = 0;
    const ask = (): void => {
      const request = ++generation;
      const at = Date.now();
      void fetchPaneProcesses(laneHost, lane).then((answer) => {
        if (!live || request !== generation || answer.kind !== 'read') return;
        const names = answer.receipt.commands.map((command) => command.split('/').pop());
        setCodexProcessProof({ subject: processSubject, at, residentPids: residentCodexChain(answer.receipt),
          only: names.some((name) => runtimeProcess('Codex')!(name ?? ''))
            && !names.some((name) => name === 'claude' || name?.startsWith('claude-')) });
      });
    };
    ask();
    const timer = window.setInterval(ask, METER_REFRESH_MS);
    /* A minute clock is already at the background floor, so never slowed; read at once on the return
     * (lib/backgroundCadence). */
    const offReturn = onBackgroundEnd(ask);
    return () => { live = false; window.clearInterval(timer); offReturn(); };
  }, [codexLane, lane, laneHost, processSubject]);
  const codexOnly = codexLane && codexProcessProof?.subject === processSubject
    && codexProcessProof.only;
  const codexProcessFresh = codexOnly && Date.now() - codexProcessProof.at < METER_MAX_AGE_MS;
  const residentPids = codexProcessFresh ? codexProcessProof.residentPids : null;
  const scannedMirror = frozen ? null : scan?.statusline ?? null;
  // A Codex seat cannot borrow a Claude row, even from this pane's history.
  const liveMirror = codexOnly && statuslineRead(scannedMirror).family !== 'codex'
    ? null : scannedMirror;

  /* The relayed statusline, read one grain finer so the dock can typeset it.
   * Still a relay: every figure below is a run of digits the lane printed, moved
   * out of a string and into a field. Nothing is computed, remembered or
   * defaulted, and a segment that does not match is null rather than zero. */
  const liveRead = useMemo(() => statuslineRead(liveMirror), [liveMirror]);
  useBandVocabularyDrop(laneHost, lane, laneKey, 'statusline', liveRead.dropped);

  /* Does the live frame carry a NUMBER at all? The formula is the typeset
   * gate's, asked of the frame as it stands this instant. */
  const liveTypeset = readTypeset(liveRead);

  

  /* THE HELD FRAME IS THE WHOLE READING, both halves, stamped together.
   *
   * The band's effort caption is composed from TWO rows of the same scan (the
   * statusline's level and the chrome rule's mark), so a hold that kept the
   * statusline and re-read the mark live states a level the lane is not at.
   * Measured on this build before the fix: a lane reading `Fable 5 x-hi` with
   * the rule badged `ultracode` drew `Fable 5 ULTRACODE`, and the moment a
   * pick opened the CLI's own picker - a frame with no statusline and no rule
   * of its own - the same door drew `Fable 5 EXTRA` and then went back. That
   * is the flicker the hold exists to remove, on the one level this round
   * adds. So the mark is stored in the same statement as the mirror it was
   * read with, and the two are only ever drawn together. */
  if (liveTypeset && liveMirror !== null && bandPtyId) {
    rememberHeldFrame(bandPtyId, liveMirror, liveMark);
  }
  

  // Keep the last reading for this account until the replacement supplies its figures.
  const readingScope = JSON.stringify([agentId, seat?.agent.runtime, seat?.agent.origin?.kind === 'created'
    ? seat.agent.origin.seatHome : null, labLive?.lab, labLive?.routes[labLive.lab].account]);
  const bandDown = typeof bandRecovery === 'number' ? bandRecovery : null;
  const readingUnavailable = dead || bandBoot?.ok === false || presence === 'ABSENT' || bandRecovery === 'reattach';
  const linkGap = lane !== '' && !readingUnavailable
    && (bandDown !== null || (!frozen && (bandPtyId === '' || scan === null) && !liveTypeset));
  const otherAccount = (row: string | null): boolean => {
    if (!row || !liveRead.seat) return false;
    const account = statuslineRead(row).seat;
    return !!account && account.toLowerCase() !== liveRead.seat.toLowerCase();
  };
  const previous = laneKeptReading(laneKey);
  if (readingUnavailable || (previous && (previous.scope !== readingScope || (!liveTypeset && otherAccount(previous.mirror))))) {
    forgetLaneReading(laneKey);
  }
  if (!readingUnavailable && liveTypeset && liveMirror !== null && !linkGap) {
    keepLaneReading(laneKey, liveMirror, liveMark, Date.now(), readingScope);
  }
  if (linkGap) markLaneGap(laneKey, bandDown ?? Date.now());
  const keptRecord = lane ? laneKeptReading(laneKey) : null;
  const keptReading = keptRecord !== null && keptRecord.scope === readingScope
    && !(codexOnly && statuslineRead(keptRecord.mirror).family !== 'codex') ? keptRecord : null;
  const heldRecord = heldFrame(bandPtyId);
  const changedAccount = !liveTypeset && otherAccount(heldRecord.mirror);
  if (changedAccount && liveMirror) rememberHeldFrame(bandPtyId, liveMirror, liveMark);
  const held = changedAccount || (codexOnly && statuslineRead(heldRecord.mirror).family !== 'codex')
    ? null : heldRecord.mirror;
  const heldMark = heldRecord.mark;
  /* SCOPED TO THE PICK'S OWN PANE. The pending mark is one dock-wide state
   * and the band can be moved to another lane while a pick is in flight; a
   * hold that read only `pendingPick !== null` would then keep a NEIGHBOUR's
   * last reading alive through that lane's own absence, which is the absence
   * law broken on a lane nobody picked anything on.
   *
   * AND IT STOPS DEAD AT THE FROZEN GATE, which is the law this whole file
   * opens with two hundred lines above: THE LAST SCAN OF A DEAD LANE IS NOT A
   * READING. `frozen` nulls the LIVE mirror and nothing else, so a hold that
   * asked only about the pick reached straight past it to the held frame:
   * with a pick armed, a lane that exited kept `Fable 5 HIGH` and CTX 84% and
   * `back Fri 1:00pm` typeset over a transport that was gone, for the whole
   * of PICK_PENDING_MAX_MS. Proven on this build before the clause was added.
   * A pick is the app's own churn and may be covered; a dead lane is not
   * churn, and the door goes down with it. */
  const holdingPick = pendingPick !== null && pendingPick.pty === bandPtyId && !frozen;
  /* Is the strip drawing the HELD frame rather than a live one? Both halves
   * of the reading below hang off this one answer, so they can never come
   * from different scans. */
  const holdingFrame = !liveTypeset && (liveMirror !== null || holdingPick);
  

  const [settleTick, setSettleTick] = useState(0);
  const liveSettled = bandPtyId !== '' && !frozen && statuslineSettled(bandPtyId, Date.now());
  const liveNamed = liveMirror !== null && !liveTypeset && liveSettled && readNames(liveRead);
  /* Between links the lane's own kept reading comes first: the scan of a link being rebuilt describes a screen that is
   * going away, and the reading it kept is the lane's last. */
  const keptShown = linkGap && keptReading !== null;
  const mirror = keptShown ? keptReading.mirror
    : liveTypeset ? liveMirror
      : holdingFrame && held !== null ? held
        : liveNamed ? liveMirror : null;
  /* THE SETTLE WAKE. Scans are render driven, so a numberless row on a quiet
   * lane could sit unsettled until the lane next printed a byte. The dock
   * arms one timer for the rest of the window and reads the clock again. */
  useEffect(() => {
    if (!bandPtyId || frozen || liveMirror === null || liveTypeset || liveSettled) return undefined;
    const at = statuslinePublishedAt(bandPtyId);
    if (at === 0) return undefined;
    const wait = Math.max(0, at + STATUSLINE_SETTLE_MS - Date.now()) + 16;
    const timer = window.setTimeout(() => setSettleTick((n) => n + 1), wait);
    return () => window.clearTimeout(timer);
  }, [bandPtyId, frozen, liveMirror, liveTypeset, liveSettled, settleTick]);

  /* THE MARK THE BAND DRAWS: the held frame's own when the strip is drawing a
   * held frame, the live scan's otherwise. It is never sticky on its own -
   * a live statusline always brings its own mark, absent or not - because
   * ultracode and xhigh print the SAME token (`x-hi`) and only the rule tells
   * them apart, so a mark that outlived its statusline would keep saying
   * ULTRACODE over a lane that had stepped down to Extra. */
  const mark = keptShown ? keptReading.mark : holdingFrame && held !== null ? heldMark : liveMark;

  /* The reading the strip DRAWS: live when live parses, held while the live
   * frame is unreadable. `typeset` keeps its old meaning for every consumer
   * below; by construction it is false only in an absence or while warming. */
  const read = useMemo(() => {
    const parsed = statuslineRead(mirror);
    return codexOnly && mirror === null ? { ...parsed, family: 'codex' as const } : parsed;
  }, [mirror, codexOnly]);
  const typeset = read.ctx !== null
    || read.fiveHour.left !== null || read.sevenDay.left !== null || read.fable.left !== null
    || (read.monthly?.left ?? null) !== null;

  

  useEffect(() => { noteModelSeen(read.model, laneHost); }, [read.model, laneHost]);

  /* The one NEW state: a statusline is on screen, no number parses out of the
   * live frame, and this pane holds no earlier parseable frame to stand on.
   * The strip answers it with the warming loader, never with the raw bytes. */
  const warming = liveMirror !== null && !liveTypeset && mirror === null;

  /* THE BAND'S EFFORT WORD, composed: the row's own level, upgraded to
   * `ultracode` when the row says `xhigh` AND the chrome's rule says
   * ultracode. lib/chrome carries the rule and the measurement behind it.
   * Every surface on this band reads THIS value and not `read.effort`, so
   * the door, the ladder's mark and the lane list cannot disagree. */
  const bandEffort = composedEffort(
    read.effort, mark, laneEffort(bandLane, bandPtyId),
    /* THE FOURTH WITNESS ONLY SPEAKS FOR THE FRAME THE BAND IS DRAWING. While
     * the strip holds a frame through a pick's own churn, the live scan is
     * describing the picker's screen and not the lane's chrome, so its proof
     * is not this reading's to use. */
    !holdingFrame && !keptShown && liveRuleRead,
  );

  /* THE RECORD KEPT LEVEL WITH THE LANE, and this effect is the only writer
   * that is not a press. The reading above is composed purely, so the band is
   * never waiting on this to be correct; what this does is carry the evidence
   * forward to the frames that will not have any.
   *
   *   - THE BADGE IS WITNESSED. A proven frame whose rule says `ultracode`
   *     records the level, whichever door set it, so the word survives the
   *     next turn's unreadable frames. A proven frame with no such label
   *     retires it, because the rule carries the label for as long as the
   *     mode is on.
   *   - THE ROW RECONCILES. A relayed level the record contradicts retires
   *     it, so a lane driven by hand cannot leave a record standing that a
   *     later `x-hi` row would light up again.
   *
   * It runs off the LIVE scan and its own proof, never the held frame, for the
   * same reason the composition above does. */
  useEffect(() => {
    if (!bandLane || !bandPtyId) return;
    witnessLaneEffort(bandLane, bandPtyId, liveMark, liveRuleRead);
    reconcileLaneEffort(bandLane, bandPtyId, read.effort);
  }, [bandLane, bandPtyId, liveMark, liveRuleRead, read.effort]);

  /* THE PENDING MARK'S TWO ENDS: the row relays the picked word (the CLI's
   * own answer), or the bounded clock runs out. Either way the door stills.
   *
   * THE EFFORT SIDE COMPARES THE COMPOSED WORD, and that is a bug fix rather
   * than a tidy. A pick of Ultracode is answered by a lane whose row prints
   * `x-hi`, so a comparison against `read.effort` tested `xhigh` against
   * `ultracode`, never matched, and left the spinner turning for the full
   * eight seconds over a pick that had already worked. The raw word is
   * still accepted beside it, so picking Extra on a lane that happens to be
   * badged ultracode is confirmed by the row it asked for. */
  

  useEffect(() => {
    if (!pendingPick) return undefined;
    /* ULTRACODE IS A MODE ON 2.1.314 (lib/effortTyped): its pick is answered
     * by the rule's own badge over an xhigh row, which `bandEffort` composes,
     * and a plain level is answered only once the badge is off, because a
     * level picked over ultracode turns the mode off first. */
    const confirmed = pendingPick.word === 'ultracode'
      ? bandEffort === 'ultracode'
      : (bandEffort === pendingPick.word || read.effort === pendingPick.word)
        && (liveMark ?? '').trim().toLowerCase() !== 'ultracode';
    if (confirmed) {
      confirmEffortCommand(pendingPick.pty);
      setPendingPick(null);
      return undefined;
    }
    const end = (): void => { setPendingPick(null); };
    const left = PICK_PENDING_MAX_MS - (Date.now() - pendingPick.at);
    if (left <= 0) {
      end();
      return undefined;
    }
    const timer = window.setTimeout(end, left);
    return () => window.clearTimeout(timer);
  }, [pendingPick, read.effort, bandEffort, liveMark]);

  

  const spentKind = spentFor(read.family, read.fiveHour.left, read.sevenDay.left);
  

  const windows = read.monthly
    ? [...windowsFor(read.family, spentKind), 'monthly' as WindowKey]
    : windowsFor(read.family, spentKind);

  const windowOf = (key: WindowKey): StatuslineWindow => {
    if (key === '5h') return read.fiveHour;
    if (key === '7d') return read.sevenDay;
    /* The empty window is unreachable through `windows` above, which lists
     * `monthly` only when the read carries one; it is here so the fallback of
     * this lookup can never be another window's figure under the monthly
     * label. */
    if (key === 'monthly') return read.monthly ?? { left: null, resetText: null, cut: false };
    return read.fable;
  };

  /** IS THE CARD DRAWING A WINDOW THE ROW COULD NOT ANSWER. This sits above the
   *  estate fetch because it decides whether that fetch keeps running. A card
   *  that uses an account meter for a missing row figure must keep that meter
   *  current whether the row was cut or never printed the window.
   *
   *  `typeset` is half the gate and not decoration. A row that yielded no number
   *  at all is relayed verbatim and draws no window slots. Starting a cadence
   *  for such a read would spend the estate on a slot that is not on screen.
   *  `windows` is the other half: a window this family never draws cannot make
   *  this true either.
   *
   *  IT IS ASKED OF `windows` AND NOT OF WHAT THE MAP DRAWS, which stopped
   *  being one list on 2026-08-20, when an unanswered Fable window stopped
   *  being painted. The two questions came apart there and only there: what is
   *  on screen, and what this card is still trying to answer. Asking this gate
   *  about the painted list would switch off the very cadence that can fill the
   *  Fable slot, so a figure that was merely late would cost the slot for the
   *  session rather than for a minute. See `drawnWindows`. */
  const fallbackDrawn = (typeset || codexOnly) && windows.some((key) => {
    const w = windowOf(key);
    return w.left === null;
  });

  

  const acctAbsent = read.seat === null && read.family === 'codex';
  const resetAbsent = read.family === 'codex' && read.sevenDay.resetText === null;

  

  /* WHICH FAMILY THIS LANE'S SEAT BELONGS TO, asked once and used twice: here,
   * and by the ACCOUNTS panel at the foot of this file. One answer to "which
   * account family is this seat's", so the strip and the panel can never end up
   * asking about two different estates. */
  const meterFamily = seatFamily(seat?.agent.runtime ?? 'Claude Code');
  /* Landed answers stay under their own host and lane key and carry the
   * requested account family and account subject. */
  const meterTarget = useMemo(
    () => meterTargetFor(laneKey, meterFamily, read.seat, read.family),
    [laneKey, meterFamily, read.seat, read.family],
  );
  const [residentBySubject, setResidentBySubject] = useState<Map<string, ResidentSnapshot>>(
    () => new Map(),
  );
  const [meterState, setMeterState] = useState<MeterState>(METER_UNREAD);
  const meterGeneration = useRef(0);
  const stateTarget = meterState.kind === 'unread' ? null : meterState.target;
  const stateTargetsCurrent = stateTarget !== null && sameMeterTarget(stateTarget, meterTarget);
  const accountTransition = stateTarget !== null
    && sameMeterLaneFamily(stateTarget, meterTarget)
    && stateTarget.account !== meterTarget.account;
  const cachedResident = residentBySubject.get(meterTarget.key) ?? null;
  const cachedAligned = cachedResident !== null
    && residentCacheFresh(cachedResident.readAt)
    && alignedMeterSeat(cachedResident, meterTarget) !== null;
  const meterKeptAfterFailure = stateTargetsCurrent && meterState.kind === 'unavailable' && meterState.late === true
    && cachedAligned && cachedResident !== null;
  const residentState = (() => {
    if (meterState.kind === 'aligned' && stateTargetsCurrent
      && residentCacheFresh(meterState.snapshot.readAt)) {
      return meterState.snapshot;
    }
    /* A lane return may reuse its own fresh answer while the refresh runs. An
     * account-only transition never does, including an A to B to A rotation. */
    if (!stateTargetsCurrent && !accountTransition && cachedAligned) return cachedResident;
    /* A LATE READ KEEPS THE LAST ANSWER (fix 599): a read of this same subject that ran out of time (a busy server)
     * leaves this subject's own last answer standing, aged, under its own clock, until that answer passes
     * METER_MAX_AGE_MS like any other. A refusal or a missing reader still clears it (tests/composerDock, "draws CUT
     * rather than the last number when the refresh fails"). */
    if (meterKeptAfterFailure) return cachedResident;
    return RESIDENT_UNSEEN;
  })();
  const renderedMeterState: MeterState['kind'] = (() => {
    if (residentState !== RESIDENT_UNSEEN) return 'aligned';
    if (accountTransition) return 'transitioning';
    if (stateTargetsCurrent) {
      return meterState.kind === 'aligned' ? 'unavailable' : meterState.kind;
    }
    return meterState.kind === 'unread' ? 'unread' : 'loading';
  })();
  /** The standing read, and the clock of the fetch that produced it. */
  const resident = residentState.read;
  const residentReadAt = residentState.readAt;
  

  const needsResident = !!lane;
  /** The read this dock is waiting on, so a newer question can retire it. */
  const readInFlight = useRef<(() => void) | null>(null);
  /** ONE WAY TO READ THE METER, called by the lane effect below and by the
   *  cadence below that. It is a shared callback and not a second fetch site, so
   *  a rule about the answer - the lane the reply must name, the clock it is
   *  stamped with, the failure it is allowed to overwrite a figure with - can
   *  never be true of one caller and false of the other. It returns its own
   *  canceller, because an answer in flight when the host or lane changes must
   *  not land under the new seat's name.
   *
   *  ONE READ AT A TIME, AND THE NEWEST QUESTION WINS. Asking retires whatever
   *  was still out, from either caller. Without that, a slow answer to an old
   *  question could land after a fast answer to a new one and put an older
   *  figure back on the strip stamped with the clock of its own request, which
   *  would be the remembered number wearing a fresh date. */
  const readResident = useCallback((
    start: 'loading' | 'transitioning' | ResidentSnapshot | null = null,
  ): (() => void) => {
    readInFlight.current?.();
    const generation = ++meterGeneration.current;
    let live = true;
    const readAt = Date.now();
    const stop = (): void => {
      live = false;
      if (readInFlight.current === stop) readInFlight.current = null;
    };
    readInFlight.current = stop;
    if (start === 'loading' || start === 'transitioning') {
      setMeterState({ kind: start, target: meterTarget, generation });
    } else if (start !== null) {
      setMeterState({ kind: 'aligned', target: meterTarget, generation, snapshot: start });
    }
    /* THE SEAT'S OWN FAMILY, never the word `codex` spelled here. A hard-coded
     * family is how this dock asked the CODEX list about a Claude lane's seat,
     * which answers with accounts that lane cannot run on and a resident block
     * about the wrong credential chain: the panel a click away asks
     * `seatFamily` for the same seat, and the two must be one question. */
    

    const meterHost = isPublicEdition() ? seatHostFor(laneHost) : ESTATE_HOST;
    if (meterHost === null) {
      setMeterState({ kind: 'unavailable', target: meterTarget, generation });
      stop();
      return stop;
    }
    void fetchSeatUsage(meterHost, lane, meterFamily).then((usage) => {
      // A subject change unmounts nothing here, so the flag stops an answer
      // about the old host and lane landing under the new seat's name.
      if (!live || meterGeneration.current !== generation) return;
      /* AND THE ANSWER HAS TO NAME THIS LANE. `seat-usage.py` echoes the
       * `ROUTE_LANE` it was run for, so the meter's reply carries its own
       * subject and this dock does not have to infer it from the order the
       * promises settled in. An answer that names a different lane or no lane
       * is not evidence about this row and is refused. */
      if (usage.kind === 'seats' && usage.lane !== lane) {
        setMeterState({ kind: 'unavailable', target: meterTarget, generation });
        stop();
        return;
      }
      /* A FAILED ANSWER MOVES THIS SUBJECT TO UNAVAILABLE. `fetchSeatUsage`
       * never throws, so a meter that went away comes back as a named absence.
       * Refusing it here clears the rendered meter without poisoning a good
       * subject cache entry that a later lane return may still use. */
      const snapshot: ResidentSnapshot = {
        read: dockResidentRead(usage),
        seats: usage.kind === 'seats' ? usage.seats : [],
        readAt,
      };
      if (usage.kind !== 'seats' || alignedMeterSeat(snapshot, meterTarget) === null) {
        /* LATE, NOT GONE: a read cut at its clock, and a read the core's wire gate turned away (fix 606: the server
         * answered "busy", or the read never got its place). The server is there and the read did not happen, so the
         * last figure stays, aged. A real refusal by the reader still clears it. */
        const late = usage.kind === 'unavailable'
          && /timed out|^server busy\b|\(server busy:|^never started\b/i.test(usage.detail.trim());
        setMeterState({ kind: 'unavailable', target: meterTarget, generation, late });
        stop();
        return;
      }
      setResidentBySubject((cache) => {
        const next = new Map(cache);
        next.set(meterTarget.key, snapshot);
        return next;
      });
      setMeterState({ kind: 'aligned', target: meterTarget, generation, snapshot });
      stop();
    });
    return stop;
  }, [lane, meterFamily, meterTarget]);
  useEffect(() => {
    if (!needsResident) {
      meterGeneration.current += 1;
      readInFlight.current?.();
      setMeterState(METER_UNREAD);
      return undefined;
    }
    const previous = meterState.kind === 'unread' ? null : meterState.target;
    const changingAccount = previous !== null
      && sameMeterLaneFamily(previous, meterTarget)
      && previous.account !== meterTarget.account;
    const cached = residentBySubject.get(meterTarget.key) ?? null;
    const reusable = !changingAccount && cached !== null
      && residentCacheFresh(cached.readAt)
      && alignedMeterSeat(cached, meterTarget) !== null;
    /* HELD FOR A MINUTE (`METER_HOLD_MS`): this lane's own answer landed under a minute ago, so it is drawn and nothing
     * is asked. The newest question still wins: whatever was out for the lane he left is retired, as a read would. */
    if (reusable && cached !== null && Date.now() - cached.readAt < METER_HOLD_MS) {
      readInFlight.current?.();
      const generation = ++meterGeneration.current;
      setMeterState({ kind: 'aligned', target: meterTarget, generation, snapshot: cached });
      return undefined;
    }
    return readResident(
      reusable ? cached : previous === null ? 'loading' : 'transitioning',
    );
  }, [needsResident, meterTarget, readResident]);

  /** The resident account, only when the estate proved one. */
  const residentSeat = resident.kind === 'resident' ? resident : null;
  const residentHomeRelation = residentSeat?.resident.source === 'declared lane home (display only)'
    ? 'declared for' : 'bound in';
  /** A foreign row may bind its account through the roster without a resident
   * receipt. Keep the match so the meter tooltip can name that join. */
  const rowSeatMatch = resident.kind === 'absent' && resident.reason === 'noLaneRow'
    ? matchStatuslineSeat(residentState.seats, read.seat, meterFamily)
    : null;
  const meterSeat = residentState === RESIDENT_UNSEEN
    ? null
    : alignedMeterSeat(residentState, meterTarget);
  // Account identity belongs to the lane host; meter receipts keep their source text.
  const { name: seatShown, email: seatEmail } = useLaneSeatIdentity(
    laneHost, lane, meterFamily, read.seat, residentState.seats);
  

  const seatAddress = seatShown?.includes('@') ? seatShown.trim()
    : seatEmail?.includes('@') ? seatEmail.trim() : null;
  

  

  const seatShort = seatShown && !seatShown.includes('@') ? seatShown.trim().replace(/^(claude|codex)-/, '') : '';
  const seatWord = seatShort || seatAddress || (seatShown ?? '');
  const seatAddressUnknown = seatAddress === null && Boolean(seatShown);
  /** HOW OLD THIS CARD'S SNAPSHOT OF THE METER IS, in wall time since the estate
   *  answered. The clock is read during render so the age tick below can expire
   *  a relay without waiting for another remote answer. */
  const relayAgeMs = Math.max(0, Date.now() - residentReadAt);
  const meterFresh = meterSeat !== null && relayAgeMs < METER_MAX_AGE_MS;
  const meterFor = (key: WindowKey): number | null => {
    if (!meterSeat || !meterFresh) return null;
    return seatWindowLeft(meterSeat, key);
  };

  

  /** DID THE ROW TOMBSTONE ITS FABLE SAMPLE - `\u0192 \u22EF`, the estate's
   *  deliberate "the pool exists, the number is currently unvouched"? Distinct
   *  from absence on the same three-state contract the script names, and the
   *  distinction is what stops the slot blinking on the collector's rhythm:
   *  a momentarily unvouched pool keeps its slot and says so in a word, while
   *  a seat with no pool at all still draws nothing. Declared before the
   *  drawn-window filter that consumes it. */
  const rowFableTombstoned = fableTombstoned(mirror);

  const noFiveHour = read.fiveHourOmitted === true || (meterSeat !== null && seatWindowState(meterSeat, '5h') === 'untracked');
  const drawnWindows = windows.filter((key) => {
    

    /* The lane's own row printed the week and no five hour window (lib/usageWall `fiveHourOmitted`, 31 Oct 2026):
     * the plan has none, so no 5 HOURS slot, never `5 hours n/a`. */
    if (key === '5h' && noFiveHour) return false;
    if (key !== 'scoped:fable') return true;
    const w = windowOf(key);
    

    return w.left !== null || w.cut || rowFableTombstoned || meterFor(key) !== null;
  });

  /** THE CADENCE, which is what makes a meter figure a relay rather than a
   *  memory. It exists while a rendered row window is unanswered or drifted,
   *  and it is the same read the lane effect above performs.
   *
   *  IT DOES NOT READ ON ARRIVAL. The lane effect has already asked once, so
   *  reading on arrival would ask the estate twice on every mount. A slot that
   *  becomes unanswered while that earlier answer is still under
   *  `METER_MAX_AGE_MS` draws it at once, dated with its real age; the cadence
   *  arms without an immediate second request, and only a snapshot past the cap
   *  or a failed refresh leaves the row fallback until the next answer lands.
   *
   *  Each tick retires the read before it, inside `readResident`, so a minute of
   *  ticks can never leave two answers racing to be the one on screen. */
  /* THE DRIFT ARMS THE SAME MACHINERY AS THE FALLBACK (polish R1-P1-1): a
   * drifted figure is a dated meter relay exactly like a missing slot's, and Codex proved
   * one standing 301 seconds without a render, past its own freshness cap,
   * because the old cut-only gate armed the cadence and tick. The guards here are
   * the chip's own, spelled once in driftEligible and reused there. */
  /* THE SUBJECT TEST, THROUGH THE SAME ROSTER MATCH AS THE CACHE.
   *
   * The two names come from different places and are not the same spelling: the
   * meter's `resident.account` is the registry's label (`dovetail-ai`) and the
   * row prints the account the way the lane's statusline writes it, carrying the
   * family (`claude-epsilon`). A raw comparison of the two is false on every
   * Claude lane there has ever been, so even with the meter fetched the drift
   * rule could not reach a single Claude row. `matchStatuslineSeat` also keeps
   * the foreign email path, so both account spellings bind the same meter. */
  const driftEligible = resident.kind === 'resident'
    && (read.seat === null
      || matchStatuslineSeat(residentState.seats, read.seat, meterFamily)?.seat.name
        === resident.account);
  

  const driftWindowFresh = (key: WindowKey): boolean => {
    if (resident.kind !== 'resident' || key === 'monthly') return false;
    if (seatWindowFreshness(resident.seat, key) !== 'live') return false;
    const seen = seatWindowAge(resident.seat, key);
    return seen !== null
      && seen + Math.floor(Math.max(0, Date.now() - residentReadAt) / 60_000)
        <= METER_DRIFT_OBSERVATION_MAX_MIN;
  };
  /** DID THE ESTATE ITSELF MARK THE ROW'S FABLE SAMPLE AS OLD?
   *
   *  The Fable pool is the one figure on a statusline that is not measured on
   *  the turn that drew it: the lane samples it from the fleet snapshot, and
   *  past one collector cycle it prints a trailing `~`. This app has always seen
   *  that character in its row-shape test and has never carried it, so an aged
   *  sample landed on the strip looking exactly like a live one.
   *
   *  WHAT IT CHANGES IS WHO WINS, not what is drawn. An aged row figure is no
   *  longer evidence against the meter, so a fresh meter reading takes the slot
   *  whatever the two numbers are, instead of having to differ by more than the
   *  drift line first. See the slot below for the tone and the sentence. */
  const rowFableAged = fableAged(mirror);
  const driftDrawn = typeset && driftEligible
    && Date.now() - residentReadAt < METER_MAX_AGE_MS
    && windows.some((key) => {
      const w = windowOf(key);
      if (w.left === null || !driftWindowFresh(key)) return false;
      const m = resident.kind === 'resident' ? seatWindowLeft(resident.seat, key) : null;
      if (m === null) return false;
      if (key === 'scoped:fable' && rowFableAged) return true;
      return Math.abs(w.left - m) > METER_DRIFT_POINTS;
    });

  const relayDrawn = fallbackDrawn && meterFresh && windows.some((key) => {
    const w = windowOf(key);
    return w.left === null && meterFor(key) !== null;
  });

  useEffect(() => {
    if (!needsResident || !(fallbackDrawn || driftDrawn || codexOnly)) return undefined;
    let cancel: (() => void) | null = null;
    const timer = setInterval(() => { cancel = readResident(); }, METER_REFRESH_MS);
    /* Read at once on the return from background (lib/backgroundCadence); the minute clock is never slowed. */
    const offReturn = onBackgroundEnd(() => { cancel = readResident(); });
    return () => {
      clearInterval(timer);
      offReturn();
      cancel?.();
    };
  }, [needsResident, fallbackDrawn, driftDrawn, codexOnly, readResident]);

  /** THE TICK THAT MAKES THE AGE MOVE. An age is a subtraction from now, so it
   *  only changes on screen when something re-renders: without this, a title that
   *  said `8 minutes ago` when the fetch landed went on saying it for as long as
   *  the lane stood still, which is the frozen age this pass exists to kill. The
   *  state's VALUE is never read - `Date.now()` at the moment of the render is
   *  the honest clock - so this counter is a re-render and nothing else.
   *
   *  It ticks only while it has something to move: a drawn meter figure that is
   *  still under the cap. That gate is computed at render,
   *  so the render the last needed tick produces - the one where the snapshot
   *  crosses `METER_MAX_AGE_MS` and the row fallback returns - flips it false and
   *  stands the tick down with it. A fallback with no meter figure dates nothing
   *  and ticks nothing. */
  const [, setAgeTick] = useState(0);
  const meterAgeLive = (relayDrawn || driftDrawn) && meterSeat !== null
    && Date.now() - residentReadAt < METER_MAX_AGE_MS;
  useEffect(() => {
    if (!meterAgeLive) return undefined;
    const timer = setInterval(() => setAgeTick((n) => n + 1), DOCK_CLOCK_MS);
    return () => clearInterval(timer);
  }, [meterAgeLive]);

  

  /* THE HARNESS'S DECLARED SWEEP (lib/laneIntel's fixture, PILLSETTLE r2). A
   * version counter, because what this surface needs to know is that the
   * declared reply MOVED and this lane must be asked again; `intelHeld` is the
   * one state where the lane host has been asked and has not answered, which
   * is the state a walk and the contrast audit open. Both are dead in the
   * shipped app: the fixture is only ever published inside App.tsx's own
   * `isTauri()` arm. */
  const intelFixture = useSyncExternalStore(
    onIntelFixtureChange, intelFixtureVersion, intelFixtureVersion,
  );
  const intelHeld = intelFixtureHolds();
  const [intelByLane, setIntelByLane] = useState<Map<string, IntelSnapshot>>(
    () => new Map(),
  );
  const cachedIntel = intelByLane.get(laneKey);
  /* A SLOW READ KEEPS THE LAST DETAILS WITH THEIR AGE (status word law, 16 Nov 2026): a read that missed on the link
   * leaves the lane's last good reading drawn until the app's own bar for dead (the workspace server watch's silent
   * window), its age said on the sheet's foot; only then, or with nothing ever read, are the could-not-read words said. */
  const drawnIntel = drawnLaneRead(cachedIntel, Date.now(), ESTATE_SILENT_WINDOW_MS);
  const intelKeptAge = drawnIntel.keptAge;
  const intelState = drawnIntel.read ?? INTEL_UNREAD;
  const intelInFlight = useRef<(() => void) | null>(null);
  const intelStartedAt = useRef(0);
  

  const readIntel = useCallback((): (() => void) => {
    intelInFlight.current?.();
    let live = true;
    const readAt = Date.now();
    intelStartedAt.current = readAt;
    const stop = (): void => {
      live = false;
      if (intelInFlight.current === stop) intelInFlight.current = null;
    };
    intelInFlight.current = stop;
    void fetchLaneIntel(laneHost, lane).then((read) => {
      if (!live) return;
      /* Each sidecar may name its own lane. A part that names another lane is
       * not cached under this request's key and cannot reach this surface. */
      const wrongLane = [read.shells, read.workers, read.subagents].some((part) => (
        part.kind === 'items' && part.lane !== null && part.lane !== lane
      ));
      if (wrongLane) {
        stop();
        return;
      }
      /* A MISSED READ KEEPS THE LAST GOOD ONE (lib/laneIntel `holdSlowRead`): a read that failed on the link leaves the
       * lane's last good reading drawn, with its age, until the bar for dead; past it the failure is said as before. */
      setIntelByLane((cache) => {
        const next = new Map(cache);
        next.set(laneKey, holdSlowRead(cache.get(laneKey), read, readAt, ESTATE_SILENT_WINDOW_MS));
        return next;
      });
      stop();
    });
    return stop;
  }, [laneHost, lane, laneKey]);
  useEffect(() => {
    /* NOTHING IS ASKED WHILE THE HARNESS HOLDS THE REPLY, which is what makes
     * the hold a real unanswered source rather than a flag over an answer that
     * already landed. `intelFixture` is in the list so a declared reply lands
     * as a fresh ask on the tick it is declared. Dead in the shipped app. */
    if (intelHeld) return undefined;
    /* The host and lane keyed cache prevents a previous project from crossing
     * this request while allowing this subject's fresh answer to hold the row. */
    let readAt = Date.now();
    const stop = readIntel();
    /* IN BACKGROUND the twenty second clock reads at most once a minute (lib/backgroundCadence, the lead's ruling of
     * 7 Oct); the clock itself is unchanged, so the foreground reads exactly as before. THE RETURN FROM BACKGROUND
     * reads the lane on screen at once. */
    const timer = setInterval(() => {
      if (!backgroundAllows(readAt, INTEL_REFRESH_MS)) return;
      /* A SLOW READ IS LEFT TO FINISH: the core's clock for this read is longer than the tick, and a new ask would
       * cancel the one still on the link, so no read would ever land. Past the clock (plus a margin) it is asked again. */
      if (intelInFlight.current !== null && Date.now() - intelStartedAt.current < INTEL_READ_CLOCK_MS) return;
      readAt = Date.now();
      readIntel();
    }, INTEL_REFRESH_MS);
    const offReturn = onBackgroundEnd(() => {
      readAt = Date.now();
      readIntel();
    });
    return () => {
      clearInterval(timer);
      offReturn();
      stop();
      /* And whatever a TICK left in flight, which `stop` above cannot reach: it
       * closes over the first read alone, and a tick's answer landing after the
       * host or lane changed is the same wrong-subject defect. */
      intelInFlight.current?.();
    };
  }, [lane, readIntel, intelHeld, intelFixture]);


  /** ITS OWN weekly rollover, off ITS OWN metered row. A seat the meter is blind
   *  to, or one held before it could be read, carries no `7d` entry and this
   *  stays null - which draws the absence the row already had. The account is
   *  still named in that case: "who is resident here" and "what does the meter
   *  know about them" are different questions and only one of them failed. */
  const residentReset = residentSeat?.seat.resets['7d'] ?? null;

  

  /* THE DOOR RIDES ON THE RECEIPT TOO, since the dock-menus page removed the
   * ACCOUNTS button: every spelling of the account slot is the same control,
   * or removing the button would have cost this branch its way into the
   * panel. `switcherOpen` and `toggleMenu` are declared above it. */
  const residentIdent = residentSeat && !read.seat && (mirror !== null || warming) ? (
    <button
      type="button"
      className={cn(css.ident, css.door, accountDoorOpen && css.doorOpen)}
      data-dock-door="account"
      {...trayDoor}
      disabled={!lane}
      aria-haspopup="dialog"
      aria-expanded={accountDoorOpen}
      data-tip={tip(`${residentSeat.account} is the account ${residentHomeRelation} ${laneWord}'s declared seat home `
        + `(${residentSeat.resident.home}), read from ${residentSeat.resident.source} as `
        + `${residentSeat.resident.email}. Nothing on this screen named an account: this is `
        + 'the estate\'s receipt for the seat, not a reading off the lane. Click for every '
        + 'account the estate lists, and the switch.')}
      onClick={pressAccountDoor}
    >
      {
}
      <AccountMark
        family={seat?.agent.runtime === 'Codex' ? 'codex' : seat?.agent.runtime === 'Claude Code' ? 'claude' : null}
      />
      {residentSeat.account}
    </button>
  ) : null;

  /** The sentence a cut slot hangs on itself when no meter figure was found. */
  const cutTitle = (short: string): string => {
    const head = `The lane's own row is cut at this width before the ${short} figure, `
      + 'so this card never received it.';
    return `${head} The ACCOUNTS panel is where the estate meter for this lane's `
      + 'seat can be read or refreshed.';
  };

  /** Name a fallback figure as the estate meter's, including the join that chose
   *  its account. No branch calls it a row figure. */
  const meterTitle = (key: WindowKey, short: string, meter: number, cut: boolean): string => {
    const head = cut
      ? `The lane's own row is cut at this width before the ${short} figure, `
        + 'so this card never received it.'
      : `The lane's own row did not print a ${short} figure.`;
     
    const seen = meterSeat ? seatWindowAge(meterSeat, key) : null;
    const age = seen === null ? ' The meter reported no observation time for it.'
      : ` The meter observed it ${seen + Math.floor(relayAgeMs / 60_000)} minutes ago.`;
    const stale = meterSeat && seatWindowFreshness(meterSeat, key) === 'stale'
      ? ` The meter holds it rather than calling it current: ${
        seatWindowNote(meterSeat, key) ?? windowAgeText(seen)}.`
      : '';
    if (rowSeatMatch) {
      const joined = rowSeatMatch.by === 'email'
        ? `its email ${rowSeatMatch.seat.email}`
        : rowSeatMatch.by === 'login'
          ? `its login ${rowSeatMatch.seat.login}`
          : `its registry name ${rowSeatMatch.seat.name}`;
      return `${head} ${percentText(meter)} is the estate meter's reading for `
        + `${rowSeatMatch.seat.name}, matched by ${joined} to the account text `
        + `${read.seat} on the row. The lane did not report this figure.${age}${stale}`;
    }
    if (!residentSeat) return head;
    /* THE AGE IS LIVE AND IT IS TWO TERMS. `observedMinutesAgo` is how long
     * before the fetch the meter observed the pool; the minutes since `readAt`
     * are how long ago that fetch was. Only the sum is the age of the number on
     * screen, and only the sum moves while the operator watches it. A meter that
     * reported no observation time still gets no invented one. */
    return `${head} ${percentText(meter)} is the estate meter's reading for `
      + `${residentSeat.account}, the account ${residentHomeRelation} ${laneWord}'s declared seat home.${age}${stale}`;
  };

  /** The sentence an AGED slot hangs on itself: the estate marked its own sample
   *  old, and nothing fresher could be found to replace it.
   *
   *  IT NAMES BOTH HALVES, because they send a reader to different places. The
   *  figure is the lane's own and it is still the best number on this card; what
   *  is old is the SAMPLE behind it, and the repair for that is a collector, not
   *  a redraw. The ACCOUNTS panel is named for the same reason a cut slot names
   *  it: it is the surface that fetches fresh on every open. */
  const agedTitle = (short: string, row: number | null): string => (
    `The lane marked its own ${short} sample as older than one collector cycle, so `
    + `${percentText(row)} is the last figure the estate had rather than a reading of now. `
    + 'The ACCOUNTS panel fetches the meter fresh on every open.'
  );

  /** The sentence a drifted slot hangs on itself: both figures, and why the
   *  dated one is on screen. Reached only under the drift rule's guards, so the
   *  resident is proven, fresh, unmarked, and the row's own account. */
  const driftTitle = (key: WindowKey, short: string, row: number, meter: number): string => {
    const seen = residentSeat ? seatWindowAge(residentSeat.seat, key) : null;
    const age = seen === null ? ''
      : ` The meter observed it ${seen + Math.floor(relayAgeMs / 60_000)} minutes ago.`;
    return `The lane's own row drew ${short} at ${percentText(row)}, but a row is only as `
      + 'young as the pane\'s last redraw and carries no clock of its own. '
      + `${percentText(meter)} is the estate meter's fresh reading for `
      + `${residentSeat?.account}, the account ${residentHomeRelation} ${laneWord}'s declared seat home.${age}`;
  };

  /* The spent window's own `⏳` tail, used only as fallback input for the
   * banner's deadline. Omitted when the lane printed none; the raw tail is not
   * relayed. */
  const spentBack = spentKind === 'weekly' ? read.sevenDay.resetText
    : spentKind === 'session' ? read.fiveHour.resetText
      : null;
  /* A relayed duration becomes a deadline once for this lane and reading. The
   * 30 second dock clock then redraws against it, so the banner leaves when
   * the window is back and its day word turns over at midnight. An exact
   * weekly meter epoch
   * outranks the row's clock spelling and changes the deadline only when the
   * epoch itself changes, never when a refreshed meter object gets a new
   * identity. */
  const residentResetAt = residentReset?.at ?? null;
  const spentDeadline = useMemo(() => {
    if (!spentKind) return null;
    if (spentKind === 'weekly' && residentResetAt !== null) return residentResetAt * 1000;
    if (spentBack) return statuslineResetDeadline(spentBack, Date.now());
    return null;
  }, [lane, spentKind, spentBack, residentResetAt]);
  const [, setSpentTick] = useState(0);
  

  const spentBackText = spentDeadline === null
    ? null
    : backText(spentDeadline / 1000, Date.now(), spentKind === 'session' ? '5h' : '7d');
  useEffect(() => {
    if (spentDeadline === null || spentBackText === null) return undefined;
    const timer = setInterval(() => setSpentTick((tick) => tick + 1), DOCK_CLOCK_MS);
    return () => clearInterval(timer);
  }, [spentDeadline, spentBackText]);
  

  const fiveTail = read.fiveHour.resetText;
  const sevenTail = read.sevenDay.resetText;
  const tailPins = useRef(new Map<string, TailPin>());
  const tailDeadlines = useMemo(() => {
    const now = Date.now();
    const pin = (slot: '5h' | '7d', tail: string | null) => (
      tail !== null ? pinnedTailDeadline(tailPins.current, `${laneKey}\u0000${slot}`, tail, now) : null
    );
    return { five: pin('5h', fiveTail), seven: pin('7d', sevenTail) };
  }, [laneKey, fiveTail, sevenTail]);

  

  /* THE GEOMETRY GATE (FW1 size ownership, 2026-08-18). `NO STATUSLINE ON
   * SCREEN` is true of two different worlds and only one of them is this
   * app's to fix by scanning: a lane that genuinely draws no statusline, and
   * a lane whose statusline exists BELOW a viewport tmux is panning for a
   * smaller client, because another attached client outvoted this pane's
   * size. The acknowledgement read (lib/laneGeometry, fed by TerminalPane)
   * settles which world this is, and while the remote disagrees with the
   * grid this slot names the mismatch instead: what is wrong, in tmux's own
   * numbers, and what the app is doing about it. When the sizes agree again
   * the state leaves and the ladder below speaks as before. FROZEN outranks
   * it, like every reading on this strip: a dead pane's geometry is history.
   * It replaces only the old status-bar absence arm on purpose: the
   * earlier absences (no link, no pane, no read yet) are about this side of
   * the transport and a remote size cannot make them less true. */
  

  /** THE MISMATCH'S OWN SENTENCE, WRITTEN ONCE (WINDOWREPAIR, 2026-08-25). The
   *  slot below draws it and the tip below that is keyed on it, and the two were
   *  keyed on a PREFIX of it, `startsWith('WINDOW ')`, which was true of the
   *  three sentences that existed then and false the moment blocker B4 gave a
   *  refused drive a first line about the link rather than about the window. It
   *  is also read at ONE instant: the sentence turns on the follow grace, and
   *  two `Date.now()` calls either side of that deadline would draw a slot with
   *  no tip under it. */
  

  /** The words for that screen, written once because the tip below is keyed on
   *  the sentence ITSELF and never on a prefix of it (WINDOWREPAIR). */
  


  /* The lower line's contents, in the order the TUI stacks them: the shells
   * row, then the monitors it lists under the mode line, then the mode line
   * itself. Every entry is a row off the grid, verbatim.
   *
   * `scan.rows > 0` is the gate and not a nicety. These three fields are only
   * gathered from a PROVEN chrome tail (see lib/chrome's readTail), so on a
   * pane the scan could not prove they are empty by construction - and an
   * empty lower line has to read as "nothing proven here", never as "this lane
   * is running nothing". */
  const work = workRead(
    frozen || codexOnly ? null : scan?.shells ?? null,
    frozen || codexOnly ? null : scan?.mode ?? null,
  );
  useBandVocabularyDrop(laneHost, lane, laneKey, 'footer', work.dropped);
  const permission = permissionRead(work.mode);

  


  /** Whether a pick can reach this lane at all, and the sentence when not.
   *
   *  THE LANE'S PTY, NEVER THE FOCUSED ONE (PICKSHELL, r16 finding P1-1).
   *  Every pick on this band is a LANE control: the menu it opens is read
   *  off the lane's scan and the command it types is for the lane's own
   *  composer. The gate here used to test `ptyId` - the FOCUSED pane - so
   *  with a bare shell holding the focus the rows validated the lane and
   *  then wrote the shell: `/model` was appended to whatever the shell's
   *  prompt held and submitted with a carriage return, the same severe
   *  direction as the parked-draft incident on a different PTY. The write
   *  target below is `bandPtyId`, the pane the band DESCRIBES, and when
   *  the window resolves no lane terminal the pick refuses with that
   *  sentence rather than borrowing whichever terminal has focus. */
  const pickBlock = !bandPtyId
    ? 'No lane terminal is in this window'
    : blocked
      /* THE FALLBACK STOPPED ASSERTING A DEATH (REATTACH, item 15). It read
       * `The lane has exited`, which is the very claim a transport end may not
       * make. `lifeReason` is `sendBlock`'s own sentence and is non-null
       * whenever this branch is reachable; the fallback beside it now says only
       * what this dock can see. */
      ? (lifeReason ?? 'This pane is not connected')
      : null;

  

  const draftParked = scan?.composer === 'draft';
  /* THE CODEX HOLE, CLOSED (r16 finding P1-2). A Codex pick types `/model `
   * and a CARRIAGE RETURN into the lane's composer before its digits, and
   * the Codex prompt row carries placeholder prose bytes alone cannot tell
   * from a one-line draft - so an inked one-row box there is `ambiguous`,
   * never a proven empty one, and before that name existed a one-line parked
   * draft was submitted by the pick. The rule now: a typed pick on a Codex
   * lane runs only over a box the scan PROVES `empty`, the bare glyph row.
   * The placeholder refuses like a draft does, so a fresh Codex screen
   * refuses too: an operator who cannot pick there is inconvenienced and
   * told the safe path; an operator whose words are submitted is betrayed. */
  const codexBoxUnruled = meterFamily === 'codex' && scan?.composer !== 'empty';
  

  const boxAmbiguous = meterFamily !== 'codex' && scan?.composer === 'ambiguous';
  const typedPickBlock = pickBlock
    ?? (draftParked
      ? 'The composer holds your draft · send or clear it, then pick'
      /* A dialog already on screen is another actor's question. A typed pick
       * would land its command inside it, and a completion armed over it
       * would answer a dialog the pick did not cause: the estate's dialog
       * law (PICKCONFIRM anchor 2). The rows say so instead. */
      : chromeActionable(scan)
        ? 'The lane is asking a question · answer its dialog first'
        : codexBoxUnruled
          ? 'Codex cannot prove its box is empty · pick with /model in the lane'
          : boxAmbiguous
            ? 'The composer may hold your words · send or clear it, then pick'
            : null);

  

  /* Adopting the CLI's own picker is what both picks do, so the flag both
   * gates read is declared before either of them. */
  const pickerAdoptable = scan?.modelPicker === true;

  

  const effortPickBlock = meterFamily === 'codex'
    ? typedPickBlock
    : pickBlock
      ?? (chromeActionable(scan) && !pickerAdoptable
        ? 'The lane is asking a question · answer its dialog first'
        : null);

  


  /** The Codex effort picker keys, on the same per-lane queue a draft
   *  rides, so a pick's digits can never interleave with a send. Nothing
   *  here claims the switch happened: the TUI prints `Model changed to ...`
   *  in front of the operator, and the band moves when the row does. */
  const pickCodexKeys = (keys: readonly string[], what: string): void => {
    if (!bandPtyId) return;
    void deliverSequence((data) => writePty(bandPtyId, data), keys).then((failed) => {
      if (!failed) return;
      reportFailure(`The ${what} pick did not reach the agent.`, dockFailureSentence('laneDelivery'));
    });
  };

  /** An effort pick types the CLI's own `/effort <level>` on a Claude lane
   *  (lib/effortTyped), only into a box the scan proves empty on a lane at
   *  rest, and the spinner ends inside five seconds with the lane's own
   *  reading or one plain sentence. On a Codex lane there is no effort
   *  command (measured), so the pick presses the CURRENT model's picker row
   *  and then the level's - which needs the row's own model word, and refuses
   *  to send when the row names no listed model or a level off that model's
   *  ladder. The control's mark moves only when the lane's own row relays a
   *  level. */
  const pickEffort = (word: string): void => {
    if (!bandPtyId) return;
    /* THE DRAFT BELT IS BACK ON THE CLAUDE PICK (30 Oct 2026), because the
     * act that needs one is back: the pick types `/effort <word>` and submits
     * it. It lives below, at the press, so the menu stays live and a refusal
     * is one sentence rather than a dead row. */
    if (meterFamily === 'codex') {
      /* The same Codex belt as pickModel's: this pick also opens with a CR. */
      if (paneScan(bandPtyId)?.composer !== 'empty') {
        reportFailure('The effort pick was refused.',
          'Codex cannot prove its composer box is empty, and a pick never '
          + 'types over your words. Type /model in the lane to pick there.');
        return;
      }
      const m = codexMenuModel(read.model);
      const keys = m ? codexEffortKeys(m, word) : null;
      if (keys) {
        pickCodexKeys(keys, 'effort');
        setOpenMenu(null);
        setPendingPick({ kind: 'effort', word, at: Date.now(), pty: bandPtyId });
      }
      return;
    }
    /* THE TYPED ROUTE: the CLI's own `/effort`, which is the live change and holds a busy or drafted lane until it
     * is at rest. */
    pickEffortTyped(word);
  };

  /** The typed route: the CLI's own `/effort <level>`, only into a box the scan proves empty on a lane at rest. */
  const pickEffortTyped = (word: string): void => {
    if (!bandPtyId) return;
    

    const scanNow = paneScan(bandPtyId);
    if (chromeActionable(scanNow)) {
      reportFailure('The effort level did not change.',
        'The lane is asking a question. Answer its dialog first, then pick.');
      return;
    }
    

    

    setOpenMenu(null);
    setPendingPick({ kind: 'effort', word, at: Date.now(), pty: bandPtyId });
    const pty = bandPtyId;
    void runEffortCommand(pty, word, {
      write: (data) => writePty(pty, data),
      lane: bandLane,
      fromLevel: bandEffort || null,
      onHold: (held) => {
        setEffortHold((live) => (held ? { pty, word } : live?.pty === pty ? null : live));
        /* No spinner while held: the spinner starts when the line is typed. */
        if (held) setPendingPick((live) => (live?.kind === 'effort' && live.pty === pty ? null : live));
        else setPendingPick((live) => (live ?? { kind: 'effort', word, at: Date.now(), pty }));
      },
      ultracodeOn: (scanNow?.mark ?? '').trim().toLowerCase() === 'ultracode',
    }).then((end) => {
      /* THE RECORD FOLLOWS THE LANE'S OWN ANSWER and nothing else, and the
       * spinner stops on every ending: the module has already said the one
       * sentence an ending other than `pressed` owes. */
      if (end === 'pressed') rememberLaneEffort(bandLane, pty, word);
      setPendingPick((live) => (
        live?.kind === 'effort' && live.pty === pty && live.word === word ? null : live
      ));
      setEffortHold((live) => (live?.pty === pty ? null : live));
    });
  };

  /* THE PERMISSION STEPPER. The TUI's one advertised control is ⇧⇥ ("shift+tab
   * to cycle", its own row's words), and nothing in this repo proves the
   * cycle's ORDER - so no order is assumed. One press, then the relayed mode
   * is read again; a changed mode that is not the target earns the next
   * press; the target clears the plan. Four presses is the whole budget
   * (there are four modes), a lane that stops answering is reported through
   * the dock's fault channel, and the plan dies with the pane it was made
   * for. Overshooting silently is the one failure this shape cannot have,
   * and that matters because one of the four targets removes a guardrail. */
  const [permPlan, setPermPlan] = useState<{
    target: PermissionMode;
    pressesLeft: number;
    /** The relayed mode at the moment of the last press, so a press is only
     *  spent on an OBSERVED change, never on a re-render. */
    pressedAt: PermissionMode;
    /** The pane the plan was made for. A plan never crosses panes. */
    pty: string;
  } | null>(null);
  const permMode = permission?.mode ?? null;
  useEffect(() => {
    if (!permPlan) return undefined;
    if (permPlan.pty !== bandPtyId) {
      /* The window's lane changed mid-plan. The old lane keeps whatever mode
       * its last answered press left it on; pressing a NEW lane's key for an
       * old lane's plan would be the wrong-subject defect. The compare is to
       * `bandPtyId` (PICKSHELL): the mode this stepper reads is the LANE's
       * relay, so a focus move to a bare shell must neither cancel the plan
       * nor - the r16 P1-1 direction - send the next press to the shell. */
      setPermPlan(null);
      return undefined;
    }
    if (permMode === null) {
      setPermPlan(null);
      reportFailure(
        'The permission switch stopped.',
        'The lane\'s own mode row went unreadable before the switch finished.',
      );
      return undefined;
    }
    if (permMode === permPlan.target) {
      setPermPlan(null);
      return undefined;
    }
    if (permMode === permPlan.pressedAt) {
      /* The last press has not been answered yet. Wait for the relay, bounded:
       * a lane that never answers is reported, not retried forever. */
      const t = window.setTimeout(() => {
        setPermPlan(null);
        reportFailure(
          `The permission mode did not reach ${permPlan.target}.`,
          `The lane did not answer shift+tab; its own row still reads ${permMode}.`,
        );
      }, PERM_ANSWER_MS);
      return () => window.clearTimeout(t);
    }
    /* The mode moved and is not the target: spend the next press. */
    if (permPlan.pressesLeft <= 0) {
      setPermPlan(null);
      reportFailure(
        `The permission mode never reached ${permPlan.target}.`,
        `Pressed shift+tab ${PERM_PRESS_CAP} times; the lane's own row last read ${permMode}.`,
      );
      return undefined;
    }
    void writePty(bandPtyId, PERM_PRESS).catch(() => {
      setPermPlan(null);
      reportFailure(
        'The cycle key did not reach the lane.',
        dockFailureSentence('permissionPick'),
      );
    });
    setPermPlan({
      target: permPlan.target,
      pressesLeft: permPlan.pressesLeft - 1,
      pressedAt: permMode,
      pty: bandPtyId,
    });
    return undefined;
  }, [permPlan, permMode, bandPtyId]);

  /** A permission pick closes the menu (the page's own pick does) and starts
   *  the stepper. Picking the mode the lane already names just closes. */
  const pickPerm = (target: PermissionMode): void => {
    setOpenMenu(null);
    if (permMode === null || permMode === target || !bandPtyId) return;
    void writePty(bandPtyId, PERM_PRESS).catch(() => {
      reportFailure(
        'The cycle key did not reach the lane.',
        dockFailureSentence('permissionPick'),
      );
    });
    setPermPlan({
      target,
      pressesLeft: PERM_PRESS_CAP - 1,
      pressedAt: permMode,
      pty: bandPtyId,
    });
  };

  

  const intelShells = intelState.shells;
  const sidecarRead = !frozen && intelShells.kind === 'items' ? intelShells : null;
  const sidecarStale = sidecarRead !== null && !sidecarFresh(sidecarRead.at, Date.now());
  /** A stale list the pane's own row counts differently. See the fail-open note
   *  above: this is the one shape in which the file is the older reading. */
  const rowOutranksSidecar = sidecarStale && sidecarRead !== null
    && sidecarRead.items.length > 0 && work.tally !== null
    && work.tally.count !== sidecarRead.items.length;
  const sidecarKept = sidecarRead !== null && !rowOutranksSidecar
    && (sidecarRead.items.length > 0 || !sidecarStale)
    ? sidecarRead.items
    : null;
  /* THE BAR'S COPY OF A JOB IS NOT A SHELL (dmux, 2026-09-19 18:2xZ, measured live on the
   * hub during a proof fire). The lane's statusline merges the worker file into this
   * sidecar and files every kind but codex, desk, worker and dispatcher as `shell`
   * (~/.claude/statusline-command.sh, worker_file_items), so a declared job arrived here a
   * second time as a shell row with source `worker-file`, the same pid and the same label.
   * The worker join below then let the job's file entry YIELD to that row, the rule that
   * keeps a python build filed as a shell from drawing twice, and the dock read "3 shells"
   * with no job chip. A job has a chip of its own now, so its copy is taken out HERE, before
   * any count reads this list: the job draws once, on its own chip, and the shell count
   * keeps every row that really is a shell. Identity stays stable when nothing is removed,
   * so the memos keyed on this list do not recompute for nothing. */
  const intelWorkers = intelState.workers;
  const sidecarItems = useMemo(
    () => withoutBarJobCopies(sidecarKept, intelWorkers.kind === 'items' ? intelWorkers.items : []),
    [sidecarKept, intelWorkers],
  );
  /** WHY NO SHELL OR MONITOR IS LISTED, in one sentence, when the estate bar's
   *  file did not answer for this pane. It stood on the retired shells count's
   *  tip; it stands on the Background sheet's foot now (`bgShellsWhy`), in place
   *  of the model's "this host writes no shell sidecar", which is true only of a
   *  host with no sidecar directory at all.
   *
   *  IT NAMES THE SOURCE THAT ACTUALLY SPOKE, which the sentence before it did
   *  not: it said "counted off the lane's own row" over a screen carrying no
   *  such row, so a reader hovering an absence was told a count had been taken
   *  off a row nobody had. The three cases below are the three that happen: the
   *  file answered, the row answered because the file could not, or neither
   *  answered and the reason belongs to both. */
  const sidecarWhy = frozen
    ? 'this pane has stopped rendering, so nothing read off it is a reading of now'
    : intelShells.kind === 'absent'
      ? dockFailureSentence('workDetails')
      : rowOutranksSidecar
        ? "the estate bar's file for this lane is older than the row on screen and disagrees with it"
        : sidecarStale
          ? "the estate bar's file for this lane says none are running, and it is older than a minute"
          : "the estate bar's file for this lane did not answer";
  const bgShellsWhy = sidecarItems !== null
    || (!frozen && intelShells.kind === 'absent' && intelShells.sidecarDirectory === false)
    ? null
    : `Shells and monitors are not listed, because ${sidecarWhy.replace(/\.$/u, '')}.`;
  /* WHICH SOURCE SPOKE, on the row count's tip: the lane's own row, because
   * the estate bar's file did not list this lane's work (see `sidecarWhy`). */
  const tasks = frozen ? [] : scan?.tasks ?? [];
  /* Each workflow row read into its fields, once per render rather than once per
   * element: the short pill and the card it opens must keep the same identity,
   * and an open card must update when that row's readings tick. */
  const reads = useMemo(() => tasks.map(taskRead), [tasks]);
  

  const agentReads = useMemo(() => reads.filter((task) => !isSessionRow(task)), [reads]);
  /** Rows the parser can distinguish from workflows. This is the only screen
   *  fallback that may be called an agent-row count.
   *  THE MODE ROW'S OWN FIGURE OUTRANKS THE ROW TALLY when it prints one
   *  (`workRead` lifts a standalone `N sub-agents` clause), for the reason the
   *  monitors figure already does: the TUI has been photographed printing
   *  `6 monitors` above a single listed row, so counting rows under-reports
   *  whenever the crop or the TUI itself lists fewer than it counts. Both are
   *  the screen speaking, so the rank of this reading does not change. */
  const screenAgentCount = work.agents ?? agentReads.filter((task) => !isWorkflowRow(task)).length;
  /* Tail rows the scanner recognised as the TUI's own. Known worker rows are
   * parsed below. Anything else is dropped and logged, never drawn as text. */
  const notes = frozen ? [] : scan?.notes ?? [];
  /* THE WORKER ENTRIES, in their honesty order: the lane's own `🧩` row first,
   * then the estate's worker file for the detached runs no process tree can
   * show - and since WORKERBREATH the file's items are only the workers the
   * lane host proved running on their recorded pids; the unproven rest ride
   * `workerGone` below as named outcomes and never become entries. A file
   * item the row already named JOINS that row's line rather than
   * being dropped, and the match is on the NAME because that is the only field
   * both sources carry - the row prints no pid and the file prints no meters.
   * Joining is what makes a row's pill a details control: the card it opens
   * draws every line from the FILE ENTRY alone, so a row with no joined entry
   * has nothing file-sourced to open and its pill stays a plain chip.
   *
   * The rows keep the `frozen` gate they arrive with (`notes` is empty on a dead
   * pane); the FILE does not, because it is a fact about the lane host's
   * processes rather than about this pane's screen. Its facts stay on the card
   * opened by that worker's pill. */
  const workerEntries: WorkerEntry[] = useMemo(() => {
    const rows: WorkerEntry[] = (codexOnly ? [] : notes)
      .map(codexWorkerRow)
      .filter((r): r is CodexWorkerRead => r !== null)
      .map((read) => ({ read, item: null, row: null }));
    const workers = intelState.workers;
    const items = workers.kind === 'items' ? workers.items : [];
    const taken = new Set<CodexWorkerItem>();
    for (const row of rows) {
      /* The row's own worker clause first and its head's first clause behind
         it. An in-session row names the account there, and a file item labelled
         with that account is the estate naming the same entry. */
      const name = row.read?.worker ?? row.read?.name ?? null;
      if (name === null) continue;
      const match = items.find((item) => item.label === name && !taken.has(item));
      if (match) {
        row.item = match;
        taken.add(match);
      }
    }
    /* THE SIDECAR'S OWN WORKER ROWS (WORKERBAR, dmux's 2026-08-23 contract):
     * the bar merges the worker registry into the lane shells sidecar, each
     * row carrying a proof word, and rows of a worker kind belong on THIS
     * count - an empty bar over a registered worker asserts nothing is
     * running, which is the lie this fix exists to kill. Rows of other kinds
     * (tonight's renderer maps a non-codex worker to `shell`) keep drawing
     * on the counts their kind names. Same freshness gates as every other
     * use of `sidecarItems`. */
    const sidecarRows = (sidecarItems ?? []).filter((row) => isWorkerKind(row.kind));
    /* ONE WORKER, ONE ROW. A registry entry the bar has already merged into
     * the sidecar exists in both files; the sidecar row is the newer account
     * (it carries the heartbeat verdict this app cannot compute), so the
     * file entry JOINS it rather than standing beside it - and where the bar
     * filed the worker under a NON-worker kind, the file entry yields to
     * that row's own count rather than drawing the worker twice. The join is
     * on the label, whole or with the bar's own ` · host` tail. */
    const carried = (item: CodexWorkerItem, row: LaneItem): boolean => (
      item.label !== null && row.source === 'worker-file' && row.label !== null
      && (row.label === item.label || row.label.startsWith(`${item.label} · `))
    );
    const allSidecar = sidecarItems ?? [];
    const rowTaken = new Set<LaneItem>();
    const files: WorkerEntry[] = [];
    for (const item of items) {
      if (taken.has(item)) continue;
      const match = allSidecar.find((row) => !rowTaken.has(row) && carried(item, row));
      if (match) {
        rowTaken.add(match);
        if (isWorkerKind(match.kind)) files.push({ read: null, item, row: match });
        continue;
      }
      files.push({ read: null, item, row: null });
    }
    const bare: WorkerEntry[] = sidecarRows
      .filter((row) => !rowTaken.has(row))
      .map((row) => ({ read: null, item: null, row }));
    return [...rows, ...files, ...bare].filter((entry) => {
      if (!residentPids || residentPids.length === 0) return true;
      // PID equality is meaningful only for processes observed on this host.
      const localPid = entry.item
        ? entry.item.proof === 'observed' ? entry.item.pid : null
        : entry.row && (entry.row.proof === null || entry.row.proof === 'observed')
          ? entry.row.pid : null;
      return localPid === null || !residentPids.includes(localPid);
    });
  }, [notes, intelState, sidecarItems, codexOnly, residentPids]);
  /* THE SHEETS NEED NO SUCH LOOKUP ANY MORE, and the two that stood here are
   * gone with the per-chip cards: each sheet is handed the whole live
   * collection its chip counts, so a worker or a sub-agent that leaves both
   * sources leaves the list on the very next render, and an emptied collection
   * draws no sheet at all (see the render). */
  /* A worker row has been consumed by the typeset worker line above, so it
   * leaves the verbatim relay. One fact gets one place on the dock. Rows the
   * worker reader does not recognise continue in screen order to the remote
   * control policy below, which may hide or transform them. */
  const relayNotes = useMemo(
    () => (codexOnly ? [] : notes).filter((row) => codexWorkerRow(row) === null),
    [notes, codexOnly],
  );
  const droppedRelayNotes = useMemo(
    () => relayNotes.filter((row) => !knownRelayNote(row)),
    [relayNotes],
  );
  useBandVocabularyDrop(laneHost, lane, laneKey, 'footer', droppedRelayNotes);
  const visibleRelayNotes = useMemo(
    () => relayNotes.filter((row) => knownRelayNote(row)).filter((row) => {
      const state = rcState(row);
      if (state !== null && state !== 'reconnecting' && state !== 'failed') return false;
      /* A fragment CARRYING the token that is not the CLI's own whole row:
       * torn machine language, suppressed whole. See machineHintRow. */
      if (state === null && machineHintRow(row)) return false;
      

      return !spentWallNote(row, mirror);
    }),
    [relayNotes, mirror],
  );
  

  const relayAlarm = (row: string): boolean => rcState(row) !== null || wallNote(row);
  const relayAlarms = useMemo(
    () => visibleRelayNotes.filter(relayAlarm),
    [visibleRelayNotes],
  );
  

  /* The old unread-screen note stayed on a dead lane because it
   * is exactly right about one: nothing is proven on a screen that has stopped
   * rendering. `NO SHELLS OR MONITORS` is the one string on this row that is an
   * ASSERTION about the estate rather than a claim about the screen, so a frozen
   * scan may not reach it however many rows the last read proved. */
  /* AND A FRESH SIDECAR ANSWERS AHEAD OF THE WHOLE LADDER, because it is the one
   * source here that can prove a ZERO. The estate bar rewrites the file with an
   * empty list after the last shell exits, so a fresh empty list is the estate
   * saying "none", dated, on a lane whose screen this app may not have proven.
   * That is the assertion `NO SHELLS OR MONITORS` was always meant to be, and
   * before this it could only be reached through a proven screen. */
  /* ONE LADDER ANSWERS TWO QUESTIONS - the sentence, and whether it is the
   * ASSERTION (`zero: true`, a proven zero off the sidecar or a proven
   * screen) or a named unreadability. The flag rides the same ladder as the
   * words so the two can never disagree, which is item 11's one-source rule:
   * item 16 gates the assertion off the row when live work stands beside it,
   * and a second derivation of "which sentence is this" would be the two
   * sources defect one layer up. */
  /* AND NULL IS AN ANSWER NOW, for the one seat this row has nothing to say
   * about at all (glitch-3, 2026-08-24). Shells and monitors are rows a lane's
   * own TUI lists on its bottom chrome. A Shell seat has no such chrome, no
   * scanner is armed over it, and `scan` is null for the life of the pane, so
   * this slot printed `NO READ YET` under a statusline slot printing the same
   * three words, forever. The row is a lane-agent fact and a shell has none of
   * it: the honest drawing is nothing, which is the same answer this row
   * already gives a settling band and a pane whose card is speaking for it.
   *
   * IT SITS UNDER THE SIDECAR ARM ON PURPOSE, so nothing is silenced that had
   * something to say. The estate bar's own file is a fact about the LANE rather
   * than a reading of a screen, and a shell seat's lane can have one; when it
   * does, the proven zero above still speaks and the live pills beside it still
   * draw. Only the sentence about an unread screen goes, and only where there
   * was never a screen to read. */

  


  

  const subLive = intelState.subagents.kind === 'items' && intelState.subagents.dead === null
    ? intelState.subagents
    : null;
  

  const ledgerRun = ultracodeRun(subLive === null ? null : subLive.items);
  const ledgerRunWorkflow = ledgerRun === null ? null : ledgerRun.workflow;
  const ledgerRunAgents = ledgerRun === null ? 0 : ledgerRun.agents;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- held by what the run says, not by the read's identity
  const heldRun: UltracodeRun | null = useMemo(() => ledgerRun, [ledgerRunWorkflow, ledgerRunAgents]);
  const bandRun = dead ? null : heldRun;
  

  /* THE FOUR NUMBERS COME FROM ONE PLACE (PILLS, 2026-08-24): `subagentTally`
   * in lib/laneIntel, pinned by its own tests, so the chip's count and the
   * chip's qualifier are one reading and can never contradict each other.
   * `live` is what the lane vouches for (open, ledger, pending); `unproven`
   * what it recorded and cannot vouch for; `total` both, and it is what the
   * chip COUNTS; `byLedger` how many live ones stand on the CLI's records. */
  const subTally = subLive === null ? null : subagentTally(subLive);
  /** How many items the writer could not prove. The ledger's own number where
   *  it carries one (exact past the item cap), the visible rows otherwise, and
   *  0 on a ledger from before the reconciler, which proved nothing and
   *  therefore claimed no uncertainty either.
   *
   *  IT COMES THROUGH `subagentLedgerUnproven` SINCE SWEEPREPAIR (2026-08-25),
   *  which is `subTally.unproven` on every sound ledger and covers the rows the
   *  count's own floor adds on a corrupt one. The chip PRINTS
   *  `subagentLedgerCount`, so a qualifier read straight off the tally could
   *  leave floored rows unqualified: a ledger with `active: -1`, `unproven: 0`
   *  and two items nothing proved drew a bare `2 sub-agents` here, and the rail
   *  row for the same seat said `2 sub-agents working` under a turning ring.
   *  One function answers both surfaces so neither can say more than the file
   *  can support. */
  const subUnproven = subLive === null ? 0 : subagentLedgerUnproven(subLive);
  /** The ledger's LIVE count, `active`: what the lane vouches for as running.
   *  It decides whether the ledger outranks the rows and whether the chip
   *  breathes; it is no longer what the chip prints, see `subCount`. */
  const subLedgerCount = subTally === null ? null : subTally.live;
  

  const subLedgerTotal = subLive === null ? null : subagentLedgerCount(subLive);
  

  const subLedger = subLedgerCount !== null && subLedgerTotal !== null
    && (subLedgerCount > 0 || (screenAgentCount === 0 && subLedgerTotal > 0)
      || (subLedgerTotal === 0 && screenAgentCount === 0))
    /* EVERY ITEM ON THE BOOKS, each wearing its own proof word on the sheet
     * (PILLS): an unproven item is listed as unproven, never as running and
     * never dropped from the list the count opens, because a count of six
     * over a list of none is the contradiction one sheet down. */
    ? subLive!.items
    : null;
  /** Why the ledger is not answering, in app-owned copy or the yield above. */
  

  

  const declaredSubs = sidecarItems
    ? sidecarItems.filter((item) => item.kind === 'subagent' || isDispatcherKind(item.kind))
    : [];
  /** What the answering source CLAIMS is running: the ledger's own total where
   *  the ledger answers, the screen's own figure otherwise, null when neither
   *  can be read. It is what the one list is built to cover, and it is no
   *  longer what the chip prints; see `subOneList`. */
  const subClaimed = subLedger !== null
    ? subLedgerTotal
    : scan !== null && scan.rows > 0 ? screenAgentCount : null;
  

  const subOneList = useMemo(
    () => subagentOneList(agentReads, subLedger ?? [], subClaimed),
    [agentReads, subLedger, subClaimed],
  );
  

  const subDirectCount = subagentDirectCount(subOneList);
  const subFromDeclared = declaredSubs.length > 0
    && (subClaimed === null || subOneList.length === 0);
  const subCount = subFromDeclared
    ? declaredSubs.length
    : subClaimed === null ? null : subDirectCount;
  const subFromLedger = subLedger !== null;
  

  /** The qualifier the chip prints, as a number, for the rail row of this same
   *  seat (SWEEPREPAIR, 2026-08-25). The rail used to draw the published count
   *  with no uncertainty beside it, so a seat whose chip read `6 sub-agents ·
   *  6 NOT PROVEN` had a rail row reading `6 sub-agents working`. Zero on a
   *  screen count and on a declaration, which have no uncertainty of this kind
   *  to name; clamped where the ledger's own halves disagree, exactly as the
   *  chip line is clamped. */
  const subPublishedUnproven = subFromLedger
    ? Math.max(0, Math.min(subUnproven, subCount ?? subUnproven))
    : 0;
  const subPublished = useMemo<SubagentListRead>(() => ({
    count: subCount,
    rows: subFromDeclared ? [] : subOneList,
    unproven: subPublishedUnproven,
    source: subFromDeclared ? 'declared' : subFromLedger ? 'ledger' : 'screen',
  }), [subCount, subOneList, subPublishedUnproven, subFromDeclared, subFromLedger]);
  useEffect(() => {
    if (!lane) return;
    publishSubagentList(laneHost, lane, subPublished);
  }, [laneHost, lane, subPublished]);
  useEffect(() => () => {
    if (!lane) return;
    publishSubagentList(laneHost, lane, null);
  }, [laneHost, lane]);
  

  const laneWaitWritten = useMemo(() => {
    const block = intelState.background;
    return block !== undefined && block.kind === 'block' ? waitingOnLane(block)?.lane ?? null : undefined;
  }, [intelState.background]);
  /* Only a block the dock really read speaks for the lane: a string is its wait and null is "read,
   * waits on nobody", which hides the estate feed's entry. An unread or aged background withdraws,
   * so the estate feed's reading shows through. */
  useEffect(() => {
    if (!lane) return;
    if (laneWaitWritten === undefined) withdrawLaneWait(laneHost, lane);
    else publishLaneWait(laneHost, lane, laneWaitWritten);
  }, [laneHost, lane, laneWaitWritten]);
  useEffect(() => () => {
    if (!lane) return;
    withdrawLaneWait(laneHost, lane);
  }, [laneHost, lane]);

  

  /** What the sub-agent count SAYS, in the noun of the source that answered.
   *
   *  THE NOUN IS NOT DECORATION. The ledger counts SUBAGENTS: starts minus stops
   *  on the lane itself, whether or not the TUI is still listing them. The
   *  screen counts AGENT ROWS: however many rows the TUI chose to draw, which is
   *  a picture of a screen and not a tally of the lane. Printing the weaker
   *  source's number under the stronger source's noun would be this chip
   *  claiming a completeness it does not have, and the two nouns are already the
   *  words this dock's own accessible names have used for them. */
  

  /** The count's own uncertainty, in the words this band already uses about a
   *  thing it could not prove. Null when there is nothing unproven, or when the
   *  count is not the ledger's to qualify. */
  


  

  const codexEntries = useMemo(() => workerEntries.filter(isCodexEntry), [workerEntries]);
  const jobEntries = useMemo(
    () => workerEntries.filter((entry) => !isCodexEntry(entry)),
    [workerEntries],
  );
  

  const codexFault = intelState.workers.kind === 'absent' && intelState.workers.fault === true
    ? intelState.workers.detail
    : null;
  /** The fault as the chip's whole state: only where nothing else speaks for
   *  this lane. Where a row or a sidecar entry stands, the count is the truer
   *  headline and the fault rides the tip and the sheet's foot instead. */
  const codexFaultOnly = workerEntries.length === 0 ? codexFault : null;
  

  const codexUnprovenLines = intelState.workers.kind === 'items'
      && intelState.workers.items.length === 0
      && intelState.workers.unproven.length > 0
    ? intelState.workers.unproven
    : null;
  /** The unproven read as the chip's whole state: only where nothing else
   *  speaks for this lane, on the same rule `codexFaultOnly` follows. */
  const codexUnprovenOnly = workerEntries.length === 0 && codexFaultOnly === null
    ? codexUnprovenLines
    : null;
  /* The opener's mark is canonical across every count state. Specific python,
   * worker and codex kind words remain on their detail rows. */

  


  

  // Let the panel resolve the lane's own text against its host roster.
  const currentSeat = statuslineSeat(mirror);
  /* THE LANE IN FRONT, NAMED FOR THE SEATS TRAY (lib/seatsTrayDoor, ask 6fc067): the dock names that lane, its host,
   * its family and the account its own row names, so the tray knows it however it was opened. */
  useEffect(() => {
    noteLaneInFront(lane && agentId
      ? { host: laneHost, lane, agentId, name: laneWord, family: meterFamily, seat: currentSeat } : null);
  }, [lane, agentId, laneHost, laneWord, meterFamily, currentSeat]);

  /* THE VEIL TOGGLE IS STILL NOT ON THIS BAR. The setting itself is real
   * again - the row veil consumes `chromeVeilOn`, which defaults to hidden,
   * the surface the operator asked for - but no control here flips it. What
   * this strip DOES say about the veil is the note below: whenever the pane
   * is showing the raw grid while the veil is on, the reason is named, so a
   * hidden band can never go silently un-hidden. */

  /* THE VEIL'S OWN STATE, published by the pane because two of its fields -
   * `capped` and `dockBound` - have no expression in the scan. Silent in the
   * normal case: a clipping pane draws nothing here. Only when the operator
   * is looking at the RAW grid does the strip say which refusal is in force,
   * with the same absent-state grammar as every other note on this row.
   * Gated on a scan existing, because the veil is only in play on runtimes
   * with an armed scanner, and gated on `frozen` like every relayed field:
   * a dead pane's refusal is a claim about a screen nobody renders. */
  /* THE VEIL FOLLOWS THE SCAN, because they are two readings of ONE pane and a
   * disagreement between them is not a state this dock can draw. `scan` moved to
   * the band's pane above; if the veil had stayed on the focused one, opening a
   * doc pane would have paired a live lane's scan with an empty pane's veil. */
  

  


  /* The design's own placeholder, and the rule about when a refusal may take
   * its place, both in lib/composer where they can be pinned by a test. It was a
   * live defect and not just a different word - see draftPlaceholder. */
  

  const placeholder = composerLive && targetsMain
    ? ''
    : draftPlaceholder(block, seatNameWord);

  

  

  

  const [bgTick, setBgTick] = useState(0);
  /* A lane this dock has not heard from yet is not a lane whose work ended: the
   * memory is only written from a real reading, or every remembered row would
   * read as done the moment a pane changed. */
  const bgHeard = intelState !== INTEL_UNREAD;
  const bgBuild = useMemo(() => (bgHeard ? backgroundModel({
    host: laneHost,
    lane,
    now: Date.now(),
    background: intelState.background,
    shells: sidecarItems,
    ledger: intelState.subagents,
    codexEntries,
    jobEntries,
    agentReads,
    memory: backgroundMemoryFor(laneHost, lane),
  }) : null),
  /* `bgTick` is the done pill's timeout below: a fresh build at its minute, with no read. */
  [bgHeard, laneHost, lane, intelState, sidecarItems, codexEntries, jobEntries, agentReads, bgTick]);
  useEffect(() => {
    if (bgBuild !== null) keepBackgroundMemory(laneHost, lane, bgBuild.memory);
  }, [bgBuild, laneHost, lane]);
  

  /* EACH FAULT IN TWO WORDINGS (human words, fix round 5, 5 Oct 2026). `raw` is the reader's own
   * account, entry by entry, which the Codex gauge's tip keeps whole. `plain` is what the sheets'
   * foot and the one panel's foot say: the fact and its count alone, never a worker's raw label, a
   * pid or a host ("recorded pid 7001", "Desk: Save two invoices ..." were drawn there, the
   * fourth sign off check found). */
  const bgFaultParts = useMemo(() => {
    const out: Array<{ raw: string; plain: string }> = [];
    const helpers = (n: number): string => (n === 1 ? 'One Codex helper' : `${n} Codex helpers`);
    const more = (n: number): string => (n === 1 ? 'One more Codex helper' : `${n} more Codex helpers`);
    const notShown = (n: number): string => (n === 1 ? 'so it is not shown' : 'so they are not shown');
    if (codexFault !== null) {
      out.push({
        raw: `This lane's Codex worker file could not be used: ${codexFault}`,
        plain: "This lane's Codex helpers could not be read.",
      });
    }
    if (codexUnprovenOnly !== null) {
      const n = codexUnprovenOnly.length;
      out.push({
        raw: `This lane's Codex worker file names ${n === 1
          ? 'one entry' : `${n} entries`} the lane host could not prove running: ${
          codexUnprovenOnly.join('; ')}`,
        plain: `${helpers(n)} could not be confirmed as running, ${notShown(n)}.`,
      });
      /* "We could not tell" and "we looked and it is gone" are different
       * answers, so the proven dead are named apart (Astra VERDICT-6 item 4). */
      const codexProvenDead = intelState.workers.kind === 'items' ? intelState.workers.proven : [];
      if (codexProvenDead.length > 0) {
        const d = codexProvenDead.length;
        out.push({
          raw: `It also names ${d === 1 ? 'one entry' : `${d} entries`}`
            + ` the lane host looked for and found gone: ${codexProvenDead.join('; ')}`,
          plain: `${helpers(d)} ${d === 1 ? 'has' : 'have'} stopped, ${notShown(d)}.`,
        });
      }
    } else if (workerEntries.length > 0 && intelState.workers.kind === 'items'
      && intelState.workers.gone.length > 0) {
      /* A HALF DEAD FILE NAMES ITS DEAD HERE, NEVER AS A ROW (WORKERBREATH): the retired Codex
       * sheet's foot said "NOT COUNTED" over every entry the reader dropped, and with the count
       * retired this foot is the one surface left that gives the complete account. A file of
       * proven dead pids and nothing drawn stays silent, as it always did. The plain words count
       * the two kinds the reader keeps apart: the entries it could not confirm and the ones it
       * found stopped (`gone` is the two together). */
      const dropped = intelState.workers.gone;
      const unsure = intelState.workers.unproven.length;
      const stopped = dropped.length - unsure;
      const plain = [
        ...(unsure > 0 ? [`${more(unsure)} could not be confirmed as running, ${notShown(unsure)}.`] : []),
        ...(stopped > 0 ? [`${more(stopped)} ${stopped === 1 ? 'has' : 'have'} stopped, ${notShown(stopped)}.`] : []),
      ].join(' ');
      out.push({
        raw: `This lane's Codex worker file also names ${dropped.length === 1 ? 'one entry'
          : `${dropped.length} entries`} it does not count: ${dropped.join('; ')}`,
        plain,
      });
    }
    return out;
  }, [codexFault, codexUnprovenOnly, intelState.workers, workerEntries.length]);
  /** The reader's own sentences: the Codex gauge's tip and its unknown dress read these. */
  /** The same faults in plain words: the only fault lines a foot draws. */
  const bgFootFaults = useMemo(
    () => [...bgFaultParts.map((part) => part.plain), ...(intelKeptAge !== null ? [keptReadSentence(intelKeptAge)] : [])],
    [bgFaultParts, intelKeptAge],
  );
  const bgModel = useMemo(
    () => bgForTheMac(bgBuild?.model ?? BG_EMPTY_MODEL, bgFootFaults, bgShellsWhy),
    [bgBuild, bgFootFaults, bgShellsWhy],
  );
  /* THE ONE NEW TIMER: when the next done pill's minute is up, build again so
   * it leaves the bar. A timeout, never an interval, and it asks nothing. */
  useEffect(() => {
    const at = bgModel.nextExpiry;
    if (at === null) return undefined;
    const timer = window.setTimeout(() => setBgTick((n) => n + 1), Math.max(0, at - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [bgModel.nextExpiry]);
  /* The sub-agents count stands for the lane's sub-agents on the bar, so their
   * rows are listed on its sheet and not drawn a second time as pills; the
   * Codex rounds are the Codex gauge on the identity row (option 4), and
   * `barItems` leaves them off the lower row. */
  const bgPills = useMemo(() => bgModel.pills.filter((row) => row.kind !== 'subagent'), [bgModel]);
  

  const hubWorkers = intelState.workers.kind === 'items' ? intelState.workers : null;
  const hubNow = Date.now();
  const hubFeed: HubBarFeed | null = hubWorkers !== null
    && (hubWorkers.hubWaiting !== undefined || hubWorkers.hubWaitingAt !== undefined || hubWorkers.hubSlots !== undefined)
    ? {
      waiting: hubWorkers.hubWaiting ?? [],
      fresh: hubPlacesFresh(hubWorkers.hubWaitingAt ?? null, hubServerNow(intelState.serverClock ?? null, hubNow)),
      now: hubNow,
      slots: hubWorkers.hubSlots ?? null,
    } : null;
  

  const laneSweep = useStore((s) => s.subagentsFeed[laneHost]);
  const runningPill = laneFeedLacking ? null : laneJobsPill(laneJobsOf(laneSweep, lane, hubNow), hubNow);
  

  /* AND THE LANE'S OWN TRANSCRIPT, for simple mode's chat (5 Oct 2026): the session the background block binds, null when
   * it binds none, so the chat reads this lane's words through the reading this dock already makes. */
  const bgBlock = intelState.background?.kind === 'block' ? intelState.background : null;
  const laneTranscript = bgBlock?.session && typeof bgBlock.session.transcript === 'string'
    ? {
      configDir: bgBlock.session.configDir, sessionId: bgBlock.session.sessionId, transcript: bgBlock.session.transcript,
      /* The lane's earlier sessions, so his messages before a handoff stay in the chat (chat his messages, 9 Oct). */
      ...(bgBlock.session.previous?.length ? { previous: bgBlock.session.previous } : {}),
    }
    : null;
  const laneExtrasNow: LaneWorkExtras = {
    running: runningPill, hub: hubPills(bgPills, hubFeed), ...(bgBlock !== null ? { transcript: laneTranscript } : {}),
    ...(bgBlock?.codexSessions !== undefined ? { codexSessions: bgBlock.codexSessions } : {}),
  };
  const laneExtrasSig = laneWorkExtrasKey(laneExtrasNow);
  const laneExtrasHeld = useRef<{ sig: string; extras: LaneWorkExtras } | null>(null);
  if (laneExtrasHeld.current === null || laneExtrasHeld.current.sig !== laneExtrasSig) {
    laneExtrasHeld.current = { sig: laneExtrasSig, extras: laneExtrasNow };
  }
  const laneExtras = laneExtrasHeld.current.extras;
  const laneWorkSpoken = bgBuild !== null && !laneFeedLacking;
  useEffect(() => {
    if (!lane) return;
    if (laneWorkSpoken) publishLaneWork(laneHost, lane, bgModel, laneExtras);
    else withdrawLaneWork(laneHost, lane);
  }, [laneHost, lane, laneWorkSpoken, bgModel, laneExtras]);
  useEffect(() => () => {
    if (!lane) return;
    withdrawLaneWork(laneHost, lane);
  }, [laneHost, lane]);

  

  const jobRef = lane !== '' ? laneTranscript ?? heldLaneTranscript(laneHost, lane) : null;
  const jobBefore = jobRef === null ? null
    : laneTranscriptsBefore(laneHost, lane).filter((b) => b.transcript !== jobRef.transcript);
  const jobRead = useLaneChat(laneHost, jobRef, jobBefore);
  const laneJob = laneJobOf(jobRead?.kind === 'ready' ? jobRead.model : null);
  const jobOpen = laneJob !== null && laneJob.end === null;
  /* THE METER IS READ ONCE A MINUTE WHILE A JOB IS OPEN, so its figure moves with the record. The refresh above runs
   * only when the row cannot answer or drifts; this one covers the rest, and never both at once. */
  const meterRefreshing = needsResident && (fallbackDrawn || driftDrawn || codexOnly);
  useEffect(() => {
    if (!needsResident || !jobOpen || meterRefreshing) return undefined;
    let cancel: (() => void) | null = null;
    const timer = setInterval(() => { cancel = readResident(); }, METER_REFRESH_MS);
    const offReturn = onBackgroundEnd(() => { cancel = readResident(); });
    return () => {
      clearInterval(timer);
      offReturn();
      cancel?.();
    };
  }, [needsResident, jobOpen, meterRefreshing, readResident]);

  


  

  const draftTop = useRef<number | null>(null);
  /* AN EMPTY BOX AT A WIDTH IT WAS SIZED AT BEFORE (silk build S2, repair round, 20 Oct 2026). A lane press can change
   * the stage's width (a lane with notes draws the inbox panel beside its chat, one with none does not), and the box's
   * observer below then sized the draft again inside the press frame: its height let go and its metrics read back, a
   * layout forced from script every such press. An empty box has one height at a width, set by its class and its
   * placeholder, so each empty sizing is kept by those three, and an empty box that comes back to a width it was sized
   * at, standing at that very height, needs nothing measured: a sizing now would write what it already has. Anything
   * with words in it, or any width, class or placeholder not seen empty, is sized as before. */
  const emptySized = useRef(new Map<string, string>());
  /* AND AN EMPTY BOX AT ITS FLOOR NEEDS NOTHING READ AT A WIDTH IT WAS NEVER SIZED AT (third round). The floor, one line
   * box and the frame, is read once per class off `draftBox` when the box is sized, and kept here as the height it
   * writes. When the box's width moves and it stands empty at that floor, its observer (after the frame's layout, so
   * nothing is forced) reads whether its words still fit: then a sizing would write the floor again and move nothing,
   * so none is made, no height let go and no metric read back. The check's single warm up found exactly that sizing in
   * the first held press (a lane whose inbox panel had come since its first visit, at a width its placeholder was never
   * sized at): six layouts forced from script in the press frame. */
  const emptyFloor = useRef(new Map<string, string>());
  const sizeDraft = useCallback((keystroke = false) => {
    const area = areaRef.current;
    let heightHeld = false;
    if (area) {
      /* ONE WRITE, THEN THE READS, THEN THE NEXT WRITE (speed build, 17 Oct 2026): the box's metrics are read after
       * the height is let go instead of before it, so the engine lays out once for the reads that follow and not
       * once for each side of the write. */
      const had = area.style.height;
      area.style.height = 'auto';
      const box = draftBox(area);
      // jsdom lays nothing out and answers 0. That is not "an empty box wants
      // no height", it is "nobody measured", so the floor stands in for it.
      const wanted = area.scrollHeight || box.line + box.frame;
      /* THE BORDER IS MEASURED BACK IN, because `scrollHeight` strips it:
       * it answers padding plus content, while the height written below is a
       * border-box height. Writing the raw reading sized every grown box 2px
       * shorter than its own content - a permanent overflow, so the last
       * line's bottom edge was clipped on every draft from two lines up, cap
       * or no cap (CONSOLEENTRY, measured in Chromium on 2026-08-22: a
       * five-line draft held `height: 110px` against 112px of content). */
      const border = Math.max(0, area.offsetHeight - area.clientHeight);
      const px = Math.min(box.cap, Math.max(DRAFT_ROWS_MIN * box.line + box.frame, wanted + border));
      area.style.height = `${px}px`;
      emptyFloor.current.set(area.className, `${Math.min(box.cap, DRAFT_ROWS_MIN * box.line + box.frame)}px`);
      /* A key that left the box exactly as tall as it was cannot have moved the dock, so it republishes nothing; the
       * dock's own observer still speaks for every other cause. */
      heightHeld = keystroke && had === area.style.height;
      const before = draftTop.current;
      /* THE CARET LINE IS REVEALED ON EVERY EDIT, after the height above has
       * settled, and only on an edit - see `revealedDraftRef`. The engine's
       * own reveal runs at the keystroke, BEFORE this rewrites the box's
       * geometry, and it is ink-deep; whatever it did or failed to do, this is
       * the commit's last word on an edit: the caret's whole line box ends the
       * frame inside the view, which is the law the entry kept breaking ("the
       * bottom line disappears and the text that I'm putting in isn't
       * visible"). A draft that FITS needs no reveal at all - there is nothing
       * off either edge - and the legality rule below puts it at its first
       * line. */
      if (revealedDraftRef.current !== area.value) {
        revealedDraftRef.current = area.value;
        if (area.scrollHeight > area.clientHeight) caretRef.current?.reveal();
      }
      const room = Math.max(0, area.scrollHeight - area.clientHeight);
      if (area.value === '') keepEmptySizing(emptySized.current, emptySizingKey(area, area.clientWidth), area.style.height);
      const raw = area.scrollTop;
      const drift = raw - (before ?? raw);
      let top = Math.min(raw, room);
      const part = top % box.line;
      if (part > 0.02 && part < box.line - 0.02) {
        /* A WHOLE LINE BOX, NOT A WHOLE PIXEL, and that is a correction to the
         * chat entry's spelling of this rule rather than a copy of it. This
         * face's line box is 19.5px, so every odd multiple of it is a half
         * pixel and rounding the boundary to a whole pixel lands half a pixel
         * PAST it, which is the sliver the whole-pixel reading was trying to
         * avoid, at the other edge. Both engines take a fractional offset and
         * both report one back. */
        top = drift < 0
          ? Math.max(0, top - part)
          : Math.min(room, top + (box.line - part));
      }
      if (top !== raw) area.scrollTop = top;
      draftTop.current = area.scrollTop;
      // The mirror last, after every number it reads has stopped moving.
      /* A stand-in caret that predates `settle` (a test double) is asked for the full measurement it does have. */
      const caret = caretRef.current;
      if (caret) { if (typeof caret.settle === 'function') caret.settle(); else caret.remeasure(); }
      draftHandle.current?.syncOverlay();
    }
    if (!heightHeld) publishDock();
  }, [publishDock]);

  /* What the DraftBox calls back into, kept fresh each render so the box itself never has to re-render for it. */
  const onDraftKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>, bar: DraftBar, text: string): void => {
            if (!e.nativeEvent.isComposing && text === '' && trayItems.length > 0) {
              if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') clearAttachments();
              if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault(); e.stopPropagation(); trayItems[trayItems.length - 1].remove(); return;
              }
            }
            /* COMMAND Z ON AN EMPTY BOX TAKES BACK HIS NEWEST HELD MESSAGE (UNDO SEND, lib/composerOutbox UNDO_SEND_MS): only
             * while a send of this box is in its five seconds. With words in the box Command Z stays his own undo of his
             * typing. The Edit menu's own Undo item may take the key first in the app; Undo on the mark always works. */
            if (!e.nativeEvent.isComposing && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey
              && e.key.toLowerCase() === 'z' && text === '' && trayItems.length === 0
              && undoNewestHeld(ptyId || bandPtyId || '')) {
              e.preventDefault(); e.stopPropagation(); return;
            }
            

            if (e.key === 'Escape' && e.nativeEvent.defaultPrevented) markEscapeSpent();
            const boxKey = routeBoxKey({
              key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
              repeat: e.repeat, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode,
              defaultPrevented: e.nativeEvent.defaultPrevented,
            }, {
              empty: text === '' && trayItems.length === 0 && !uploading && !bar.review,
              lane: !!bandPtyId && composerLive,
              runtime: seat?.agent.runtime,
              modeSwitching: permPlan !== null,
              now: performance.now(),
              escapeSpentAt: lastEscapeSpentAt(),
              /* Away from home beyond the keyboard (lib/escapeHome): something over the chat, a note under its row, the
               * column folded, or HQ, the top. */
              overChat: e.key === 'Escape' && awayBeyondKeys(escapeHomeState()),
              /* A press copy's real lane takes no key from this box, Escape's interrupt included (lib/pressCopy). */
              closed: pressCopyClosed(lane) || agyPaused,
            });
            if (boxKey.to === 'swallow') {
              e.preventDefault();
              bar.echo(boxKey.hint);
              return;
            }
            

            if (boxKey.to === 'chat') {
              e.preventDefault();
              markEscapeSpent();
              /* HQ IS THE TOP (lib/hqTrail; his 14 Nov word, "Esc does nothing here"): spent, said nothing, sent nothing. */
              if (hqUpNow()) return;
              stepHome(escapeHomeState());
              bar.echo(boxKey.hint);
              return;
            }
            if (boxKey.to === 'lane' && bandPtyId) {
              e.preventDefault();
              bar.echo(`${boxKey.label} sent to lane`);
              /* Escape is the lane's interrupt, written by the one function Stop on the rail uses too (lib/laneInterrupt). */
              const wrote = boxKey.bytes === LANE_INTERRUPT_BYTES
                ? interruptLane(bandPtyId)
                : writePty(bandPtyId, boxKey.bytes);
              void wrote.catch(() => {
                reportFailure('The key did not reach the agent.', 'the agent did not take the keystroke');
              });
              return;
            }
            if (bar.onKeyDown(e)) return;
            

            if (text === '' && trayItems.length === 0 && bandPtyId && !retrying
              && !e.metaKey && !e.ctrlKey && !e.altKey && !isComposingKey(e.nativeEvent)) {
              /* GUARDED, THE SAME WAY THIS APP GUARDS EVERY OPTIONAL REACH
               * INTO THE TERMINAL MODULE. Ten suites stub TerminalPane with
               * only the exports they need, and an unguarded call to one they
               * do not stub throws inside a keydown, which is how 49 tests died
               * once before on `term.onBinary`. Production always has the real
               * export; false is the normal cursor spelling, which is the inert
               * answer rather than the clever one. */
              const app = typeof applicationCursorFor === 'function'
                ? applicationCursorFor(bandPtyId) : false;
              const raw = e.key === 'ArrowUp' ? navKeyBytes('up', app)
                : e.key === 'ArrowDown' ? navKeyBytes('down', app)
                  : e.key === 'ArrowLeft' ? navKeyBytes('left', app)
                    : e.key === 'ArrowRight' ? navKeyBytes('right', app)
                      : e.key === 'Enter' && !e.shiftKey ? '\r'
                        : '';
              if (raw !== '') {
                e.preventDefault();
                /* A PRESS COPY'S REAL LANE TAKES NONE OF THEM (lib/pressCopy): the one quiet sentence, no write. */
                if (pressCopyClosed(lane)) {
                  bar.echo(PRESS_COPY_NOT_SENT);
                  return;
                }
                /* AND AN ANTIGRAVITY LANE NOT YET CONNECTED TAKES NONE (lib/agyBridge): its one line, no write. */
                if (agyPaused) {
                  bar.echo(AGY_PAUSED_WORDS);
                  return;
                }
                void writePty(bandPtyId, raw).catch(() => {
                  reportFailure('The key did not reach the agent.', 'the agent did not take the keystroke');
                });
                return;
              }
            }
            if (e.key !== 'Enter' || e.shiftKey || isComposingKey(e.nativeEvent)) return;
            e.preventDefault();
            if (block) {
              /* A press copy's real lane is not a fault, so its sentence stays quiet in the box (lib/pressCopy). */
              if (block === PRESS_COPY_NOT_SENT) bar.echo(block);
              else if (block !== NOTHING_TO_SEND) {
                reportFailure('The message did not reach the agent.', block);
              }
              return;
            }
            send();
  };
  const onDraftFocus = (e: ReactFocusEvent<HTMLTextAreaElement>): void => {
            /* NEVER THE KEYBOARD WHILE THE BOX IS GONE (lib/oneBox): a focus that reaches it anyway is handed on to
               what stands in for it, or let go. */
            if (boxAwayNow.current !== null) {
              e.currentTarget.blur();
              focusComposer();
              return;
            }
            const at = caretHome.current;
            if (at === null) return;
            caretHome.current = null;
            const box = e.currentTarget;
            const clamped = Math.min(at, box.value.length);
            box.setSelectionRange(clamped, clamped);
  };
  draftHost.current = {
    onKeyDown: onDraftKeyDown,
    onFocus: onDraftFocus,
    submit: () => {
      if (block) {
        if (block !== NOTHING_TO_SEND) reportFailure('The message did not reach the lane.', block);
      } else send();
    },
    attachPress: () => { void pickAndUpload(); },
    sizeDraft,
  };

  useLayoutEffect(() => {
    sizeDraft();
    draftHandle.current?.syncOverlay();
    /* `nativeComposer` is in the list because it is the biggest single change
     * this band's height can take: the whole input row leaves with it, and the
     * cards below reserve against the number `publishDock` writes. The life
     * facts are here for the same reason, one row at a time. */
    /* The words, the box's mode and its review are the DraftBox's own triggers: it calls this same measurement from
     * its own layout effect, so a key never wakes this component. */
  }, [attachments.length, pasted.length, life, lifeState, lifeReason, exitCode, nativeComposer, sizeDraft]);

  

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return undefined;
    return observeComposerSize(area, (columnChanged) => {
      const width = area.clientWidth;
      if (!columnChanged && area.value === '') {
        const key = emptySizingKey(area, width);
        const known = emptySized.current.get(key);
        /* An empty box back at a width it was sized at, at that height: nothing to size (see `emptySized`). */
        if (known === area.style.height) {
          keepEmptySizing(emptySized.current, key, known);
          return;
        }
        /* An empty box at its floor whose words still fit at this width: a sizing would write the floor again, so none
         * is made (see `emptyFloor`). Laid out by now, so these reads force nothing. */
        if (known === undefined && area.style.height !== '' && emptyFloor.current.get(area.className) === area.style.height
          && area.scrollTop === 0 && area.scrollHeight <= area.clientHeight) {
          keepEmptySizing(emptySized.current, key, area.style.height);
          return;
        }
      }
      sizeDraft();
    });
  }, [sizeDraft, nativeComposer]);

  /* THE FACE SETTLING, which changes every line box without changing a width:
   * the first paint measures a fallback face and the draft rewraps under the
   * real one a moment later. */
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return undefined;
    let live = true;
    void fonts.ready.then(() => { if (live) sizeDraft(); }).catch(() => undefined);
    return () => { live = false; };
  }, [sizeDraft]);

  


  /* The doors and the read draw only on a typeset row; every other state
   * rides the fallback slot below. One gate, so the props and the slot can
   * never disagree. */
  const codexMeterDrawn = codexProcessFresh && !frozen && meterFresh && residentSeat !== null;
  const stripTypeset = (mirror !== null && typeset) || codexMeterDrawn;
  

  const stripNamed = (mirror !== null && (typeset || readNames(read))) || codexMeterDrawn;

  

  const signInNeeded = bandPtyId !== '' && !frozen && loginScreenOn(bandPtyId) !== 'none';

  

  const laneAsking = chromeAsksOperator(scan) || agentAsking(agentId);
   
  const showQuestion = isAssistantLane(seat?.agent.workspace) && laneAsking;
  

  /* Subscribed to whether THIS lane waits on another, not to the wait channel's every move (silk S2): the dock's own
   * withdraw and publish of the lane it leaves and the lane it draws woke the whole dock again inside a lane press. */
  const readBarWaits = useCallback(
    () => seat !== null && seat !== undefined && lane !== '' && laneWaitFor(laneHost, lane) !== null,
    [seat, lane, laneHost],
  );
  const laneWaitsOnLane = useSyncExternalStore(onLaneWaitChange, readBarWaits, readBarWaits);
  const barWaitsOnLane = seat !== null && seat !== undefined && laneWaitsOnLane
    && seatWait(seatReads ?? seat.agent.status, laneAsking, true) === 'lane';
  const barDot: AgentStatus | null = barWaitsOnLane ? 'waiting' : null;

  

  const askChoices = showQuestion && !frozen ? paneChoices(bandPtyId) : [];
  const pressAsk = (choice: DialogChoice): void => {
    if (!bandPtyId) return;
    void sendLaneAnswer(bandPtyId, choice).then((failed) => {
      if (!failed) return;
      reportFailure('Your answer did not reach the agent.', dockFailureSentence('laneAnswer'));
    });
  };

  

  

  const geminiOn = isAntigravity(seat?.agent.runtime);
  const geminiMeter = useGeminiMeter(geminiOn);
  const gemini = geminiOn && geminiMeter !== null ? geminiLead(geminiMeter.read, geminiMeter.now) : null;
  const geminiAccount: StripAccount | null = gemini === null ? null : {
    form: 'read',
    word: gemini.word,
    plan: gemini.plan,
    planPlain: true,
    family: 'gemini',
    label: gemini.label,
    alertClass: null,
    open: false,
    disabled: false,
    plain: true,
    tip: gemini.tip,
    onOpen: () => undefined,
  };

  const stripAccountRead: StripAccount | null = signInNeeded ? {
    form: 'read',
    word: residentSeat ? `Sign in needed on ${residentSeat.account}` : 'Sign in needed',
    alertClass: css.doorSignIn,
    open: accountDoorOpen,
    disabled: !lane,
    tip: residentSeat
      ? `${laneWord} is on Claude's sign in screen for ${residentSeat.account}, the account its `
        + `seat home holds. Click for the accounts, where that account's sign in starts.`
      : `${laneWord} is on Claude's sign in screen. Click for the accounts and the sign in.`,
    onOpen: pressAccountDoor,
  }
    : !stripNamed ? null
    : read.seat ? {
      form: 'read',
      word: seatWord,
      

      plan: planLabel(meterSeat?.plan),
      family: seat?.agent.runtime === 'Codex' ? 'codex' : seat?.agent.runtime === 'Claude Code' ? 'claude' : null,
      dashed: seatAddressUnknown,
      ...(seatAddress ? { address: seatAddress } : {}),
      label: `${harnessWord(seat?.agent.runtime)} account ${seatAddress ?? 'not read'}`
        + (seatShown && seatShown !== seatAddress ? `, home ${seatShown}` : ''),
      alertClass: null,
      open: accountDoorOpen,
      disabled: !lane,
      tip: lane
        ? (!isPublicEdition() && laneHost.trim() && seatShown && !seatShown.includes('@')
          ? (seatEmail
            ? `${laneWord} runs on ${seatShown}, the home on this box signed in as ${seatEmail}. `
            : `${laneWord} runs on ${seatShown}, and this box did not say which account that home holds. `)
            + `Click for every account the workspace lists for ${laneWord}, with what each one reports`
          : isPublicEdition()
            ? `Every account on this machine for ${laneWord}, with what each one reports`
            : `Every account the workspace lists for ${laneWord}, with what each one reports`)
        : 'No seat selected',
      onOpen: pressAccountDoor,
    }
      : acctAbsent && residentSeat ? {
        form: 'read',
        word: residentSeat.account,
        alertClass: null,
        open: accountDoorOpen,
        disabled: !lane,
        tip: `${residentSeat.account} is the account ${residentHomeRelation} ${laneWord}'s declared `
          + `seat home (${residentSeat.resident.home}), read from `
          + `${residentSeat.resident.source} as `
          + `${residentSeat.resident.email}. The Codex status row itself names no `
          + 'account. Click for every account the estate lists, and the switch.',
        onOpen: pressAccountDoor,
      }
        

        : null;

  

  const stripModelRead: StripModel | null = stripNamed && read.model && modelWhole(read.model) ? {
    glyph: modelGlyph(read.family, read.model),
    word: read.model,
    // Preserve the composed Ultracode level when the raw row reports xhigh.
    effort: bandEffort,
    speed: read.speed,
    version: read.version,
    open: openMenu === 'model',
    disabled: false,
    pending: pendingPick !== null,
    note: null,
    tip: 'The model answering this lane, off its own row. Click for the '
      + 'model menu and the effort ladder behind it.',
    onOpen: () => toggleMenu('model'),
  } : null;

  

  const labLaneName = seat ? (seatNameWord ?? seat.agent.name) : bandLane;
  const stripAccountSeat: StripAccount | null = labLive !== null ? (() => {
    const chip = labChipWords(labLive, labLaneName);
    return {
      form: 'read',
      word: chip.word,
      plan: chip.plan,
      planPlain: true,
      heldLine: chip.held,
      heldMark: chip.heldMark,
      family: chip.mark,
      label: labChipSpoken(labLive, labLaneName, stripModelRead?.word ?? null),
      caret: true,
      held: labLive.held !== null,
      alertClass: null,
      open: labCardOpen,
      disabled: false,
      tip: labCardOpen ? null : 'Switch between Claude on your plan, Claude on API credits and Codex',
      onOpen: () => { setOpenMenu(null); toggleLabCard(bandLane); },
      buttonRef: labChipRef,
    };
  })() : stripAccountRead;
  const stripAccount: StripAccount | null = geminiAccount ?? stripAccountSeat;
  /* The door keeps the lane's own reading on a lane the switch is offered on too (lib/labSwitch `labModelDoor`): the
   * way's listed first model is not a reading, and on 10 Nov it put "Opus 5.5" over a lane on Fable 5.2. */
  const currentModel: StripModel | null = gemini !== null ? null
    : labLive !== null ? labModelDoor(labLive, stripModelRead) : stripModelRead;

  

  const stripWindowKeys = codexMeterDrawn && meterFor('5h') !== null
    ? ['5h' as WindowKey, ...drawnWindows] : drawnWindows;
  const stripWindowsRead: StripWindowRow[] = stripWindowKeys.map((key) => {
    const w = windowOf(key);
    const short = windowShort(key);
    const cut = w.left === null && w.cut;
    const meter = w.left === null ? meterFor(key) : null;
    const relayed = meter !== null;
    const tomb = key === 'scoped:fable' && w.left === null && !cut
      && meter === null && rowFableTombstoned;
    if (tomb) {
      return {
        key,
        short,
        tomb: true,
        state: batteryState(null),
        left: null,
        pct: 'no fresh sample',
        pctColor: toneVar('unknown'),
        batteryLabel: '',
        tip: 'There is no fresh sample for this seat, so the band shows no '
          + 'number rather than an old one. Readings usually pause when the '
          + 'usage provider holds every seat. After that, each seat\'s number '
          + 'returns in its own turn, one every few minutes. Nothing is wrong '
          + 'with this seat and nothing needs doing.',
        aged: null,
        reset: null,
      };
    }
    const freshMeter = w.left !== null && driftEligible && driftWindowFresh(key)
      ? meterFor(key) : null;
    const agedRow = key === 'scoped:fable' && rowFableAged;
    const drift = freshMeter !== null && w.left !== null
      && (agedRow || Math.abs(w.left - freshMeter) > METER_DRIFT_POINTS)
      ? freshMeter : null;
    const agedShown = agedRow && drift === null && w.left !== null;
    return {
      key,
      short,
      tomb: false,
      state: batteryState(relayed ? meter : drift ?? w.left),
      left: relayed ? meter : drift ?? w.left,
      /* A STALE READING SHOWS ITS AGE BESIDE THE FIGURE: "97% \u00b7 3h old", in the quiet grey the relayed figure already wears. */
      pct: relayed ? (meterSeat && seatWindowFreshness(meterSeat, key) === 'stale' && seatWindowAge(meterSeat, key) !== null
        ? `${percentText(meter)} \u00b7 ${staleAgeWord(seatWindowAge(meterSeat, key) as number)}`
        /* The last answer, kept after a read that failed, says how old it is in the same words (fix 599). */
        : meterKeptAfterFailure ? `${percentText(meter)} \u00b7 ${keptAgeWord(relayAgeMs)}` : percentText(meter))
        : cut ? CUT_MARK
          : percentText(drift ?? w.left),
      pctColor: relayed || drift !== null || agedShown
        ? toneVar('unknown')
        : toneVar(tone(w.left)),
      batteryLabel: relayed
        ? `${short} ${percentText(meter)} from the estate meter${
          meterSeat && seatWindowFreshness(meterSeat, key) === 'stale' ? ', held' : ''}${
          meterSeat && seatWindowAge(meterSeat, key) !== null
            ? `, ${windowAgeText(seatWindowAge(meterSeat, key))}` : ''}`
        : cut
          ? `${short} cut off by this card's width`
          : drift !== null
            ? `${short} ${percentText(drift)} from the estate meter`
            : agedShown
              ? `${short} ${percentText(w.left)}, older than one collector cycle`
              : `${short} ${percentText(w.left)}`,
      tip: relayed ? meterTitle(key, short, meter, cut)
        : cut ? cutTitle(short)
          : drift !== null && w.left !== null ? driftTitle(key, short, w.left, drift)
            : agedShown ? agedTitle(short, w.left)
              : null,
      aged: agedShown ? ('row' as const) : null,
      

      reset: key === '5h' && w.resetText
        ? relayedResetClockText(w.resetText, Date.now(), tailDeadlines.five)
        : null,
      /* WHAT A JOB COSTS rides the five hour window: its phrase and its tip (see the job block above). */
      

      job: null,
      jobTip: null,
    };
  });

  /* THE BAR FOLLOWS THE SWITCH (switcher polish 3, ask 81cb53): on a lane the switcher is offered on and moved off its
   * Claude plan, the readings are the way on now's, the same figures its tile on the card shows: Codex's five hours
   * and week, or what is left of the API credits. On the plan, the lane's own row stands as above. */
  const labWindows = labLive !== null ? labBarWindows(labLive) : null;
  const stripWindows: StripWindowRow[] = labWindows === null ? stripWindowsRead : labWindows.map((w) => ({
    key: w.key,
    short: w.short,
    tomb: false,
    state: batteryState(w.left),
    left: w.left,
    pct: w.figure ?? percentText(w.left),
    pctColor: toneVar(tone(w.left)),
    batteryLabel: `${w.short} ${w.figure ?? percentText(w.left)} left`,
    tip: null,
    aged: null,
    reset: null,
  }));

  

  /* A METER THAT CANNOT READ SAYS SO (pitch 2, 1 Nov 2026). Decided here from the windows as built, before the width
   * ladder below drops any for room, so a bar that is only short of room never draws these words. */
  const unreadNow = usageUnread({
    state: stripTypeset ? 'typeset' : stripNamed ? 'named' : 'warming',
    windows: stripWindows,
  });
  /* A KEPT READING WEARS THE QUIET TONE (fix 599): the figures the band keeps between links are drawn in the unknown
   * tone a relayed or aged figure already wears, and the read says how old they are (StatusStrip `kept`). */
  const keptWindows = keptShown ? stripWindows.map((w) => ({ ...w, pctColor: toneVar('unknown') })) : stripWindows;
  const stripReadSeat: StripRead | null = !stripTypeset && unreadNow ? {
    tip: 'This lane\'s row carries no usage figure SIMUX can trust right now. The meter comes back with the next good reading.',
    ctx: null,
    banner: null,
    windows: [],
    absent: USAGE_UNREAD,
    reset: null,
  } : stripTypeset ? {
    tip: read.relay,
    ctx: read.ctx !== null ? {
      pct: percentText(read.ctx),
      color: keptShown ? toneVar('unknown') : toneVar(tone(read.ctx)),
      compactions: read.compactions,
      tip: read.compactions !== null
        ? `context compacted ${read.compactions} x this session`
        : null,
    } : null,
    banner: spentBackText,
    windows: unreadNow && labWindows === null ? [] : keptWindows,
    absent: unreadNow && labWindows === null ? USAGE_UNREAD : null,
    /* A way the switcher moved to carries no Claude plan reset (switcher polish 3). */
    reset: labWindows !== null ? null : read.sevenDay.resetText ? {
      form: 'time',
      text: relayedResetText(read.sevenDay.resetText, Date.now(), tailDeadlines.seven),
      tip: null,
    } : resetAbsent && residentReset ? {
      form: 'time',
      text: resetText(residentReset.at, Date.now()),
      tip: `The meter's weekly rollover for ${residentSeat?.account}, the `
        + `account ${residentHomeRelation} ${laneWord}'s declared seat home. The Codex status row `
        + 'carries no reset of its own.',
    

    } : null,
  } : null;
  /* A GEMINI LANE'S READINGS ARE ITS GOOGLE ACCOUNT'S (ask 231caa, above): no Context, since the lane gives none. */
  const currentRead = gemini !== null ? gemini.read : stripReadSeat;
  const figures = useRecoveringFigures({
    subject: JSON.stringify([laneKey, bandSubject, readingScope]),
    rowAccount: meterAccountSubject(liveRead.seat, meterFamily, liveRead.family) ?? meterTarget.account,
    meterAccount: meterSeat ? JSON.stringify([meterSeat.name, meterSeat.email, meterSeat.home]) : null,
    gap: bandDown,
    heldMirror: keptShown,
    unavailable: readingUnavailable || signInNeeded,
    units: band.units,
    omitWindow: (key) => labWindows === null && gemini === null
      && (spentKind === 'weekly' || (key === '5h' && (noFiveHour || spentKind === 'session'))),
  }, { model: currentModel, read: currentRead });
  const { model: stripModel, read: stripRead } = figures;

  /* THE ROW AT THIS WIDTH. The descriptors above are the whole reading; these
   * are what fits, and the two are never allowed to disagree about a VALUE,
   * only about whether there is room to say it. Nothing is recomputed here and
   * no figure is shortened: a unit is either drawn whole or not drawn.
   *
   * WHAT NEVER LEAVES: CTX, which is not on the ladder at all; the account
   * door; and the identity plate, which is the one thing on a stripped row
   * that says whose band this is. */
  /* The width at which the job phrase last found no room on one line (see THE JOB PHRASE NEVER OPENS A ROW, below). */
  const [jobNoRoomAt, setJobNoRoomAt] = useState<number | null>(null);
  const bandUnits = band.units;
  /* A KEPT READING IS DRAWN, NEVER PRESSED (fix 599): between links no pick may be typed at a link that is going away,
   * so the model door stands disabled until the lane's own row is back. */
  const bandModel = !signInNeeded && bandUnits.model && stripModel
    ? { ...stripModel, effortVisible: bandUnits.effort, ...(keptShown ? { disabled: true } : {}) } : null;
  const bandRead: StripRead | null = signInNeeded || stripRead === null ? null : {
    ...stripRead,
    windows: stripRead.windows.filter((w) => (
      w.key === '7d' ? bandUnits.sevenDay
        : w.key === '5h' ? bandUnits.fiveHour
          : true
    /* THE JOB PHRASE IS THE FIRST UNIT TO GO; its figure stays in the reading's tip. */
    )).map((w) => (w.job && (!bandUnits.job || jobNoRoomAt !== null) ? { ...w, job: null } : w))
      /* THE BACK AT TIME LEAVES BEFORE THE FIGURE (ask 7dd1ea): a narrow bar keeps 5 HOURS 19% a rung longer, and the
       * time stays in the read's tip, which is the lane's own row. */
      .map((w) => (w.key === '5h' && w.reset !== null && !bandUnits.fiveHourBack ? { ...w, reset: null } : w)),
    reset: bandUnits.clock ? stripRead.reset : null,
    /* The age goes on the drawn read alone, so its tick never moves the ladder's source (`bandSource`). A Gemini lane's
     * late reading carries its own age (lib/geminiMeter), which its source leaves out the same way. */
    kept: figures.since !== null ? keptAgeWord(Date.now() - figures.since)
      : keptShown ? keptAgeWord(Date.now() - keptReading.at) : stripRead.kept ?? null,
  };
  /* THE KEPT READING'S AGE MOVES WITH THE CLOCK: one render a second while it is drawn, nothing otherwise. */
  const [, setKeptTick] = useState(0);
  useEffect(() => {
    if (!keptShown && figures.since === null) return undefined;
    const timer = setInterval(() => setKeptTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [keptShown, figures.since]);
  /* A LANE THAT LEAVES THE RAIL TAKES ITS KEPT READING WITH IT. */
  useEffect(() => {
    const live = new Set<string>();
    for (const p of projects) for (const a of p.agents) live.add(`${projectHost(p)}\u0000${a.workspace}`);
    forgetLanesExcept(live);
  }, [projects]);
  /* THE ACCOUNT'S WORD LEAVES, NEVER ITS DOOR (ask 7dd1ea; lib/bandDrops `accountWord`): past its rung the door draws its
   * mark alone and keeps the word in its name and tip. A door that carries an alarm (Sign in needed) keeps its words,
   * because the words are the alarm. */
  const bandAccount: StripAccount | null = stripAccount !== null && !bandUnits.accountWord
    && stripAccount.alertClass === null ? { ...stripAccount, wordShown: false } : stripAccount;
  /* THE JOB PHRASE NEVER OPENS A ROW (the brief of 24 Oct 2026: "keep it on the bar's one row"). Under the stage's
   * 860 point query the upper strip wraps by design (ComposerDock.module.css, `dock-stage`), so a phrase that does not
   * fit there moves the windows to a second row instead of overflowing, and the ladder, which measures overflow, never
   * sees it. So the phrase answers to the row's lines as well: drawn on a row that no longer stands on one line, it
   * leaves before that frame is painted (the tip keeps its figure) and the width is held; it is tried again only when
   * the row is wider than that by the ladder's own climb margin. A row that wraps without it keeps it off.
   * SINCE 27 OCT 2026 THE ROW NEVER WRAPS (ask 7dd1ea): the stage's query no longer wraps it, so the ladder sees every
   * overflow and takes the phrase first by its own rung. This check stays as a belt for any row that stands on two
   * lines. */
  const jobDrawn = bandRead?.windows.some((w) => w.job) ?? false;
  useLayoutEffect(() => {
    const row = band.rowRef.current;
    if (row === null || !jobDrawn || jobNoRoomAt !== null) return;
    if (rowWraps(row)) setJobNoRoomAt(row.clientWidth);
  });
  /* AND ON A RESIZE, which renders nothing here when the ladder's rung stands: the row is watched while the phrase is
   * drawn (a narrower row that now wraps sends it to the tip) and while a width is held (a row wider by the climb margin
   * tries it again). */
  useEffect(() => {
    const row = band.rowRef.current;
    if (row === null || (jobNoRoomAt === null && !jobDrawn) || typeof ResizeObserver !== 'function') return undefined;
    const check = (): void => {
      if (jobNoRoomAt !== null) {
        if (row.clientWidth > jobNoRoomAt + BAND_CLIMB_MARGIN) setJobNoRoomAt(null);
      } else if (rowWraps(row)) {
        setJobNoRoomAt(row.clientWidth);
      }
    };
    const watch = new ResizeObserver(check);
    watch.observe(row);
    check();
    return () => watch.disconnect();
  }, [band.rowRef, jobNoRoomAt, jobDrawn]);

   
  const manyDoorDrawn = !nativeComposer && composerLive && boxAway === null && seat !== null;
  /* THE BAR'S SOUL, B, PRESENCE (ask 6fc067) sets the lane's name in its own case, in the prose face. */
  const bandWord = seat && bandUnits.name
    ? (seatNameWord ?? seat.agent.name)
      + (startWord !== null && isPublicEdition() ? ` \u00b7 ${startWord}` : '')
    : '';

  /* EVERYTHING THE ROW DRAWS, AS ONE KEY. A change in any of it can change the
   * width the row needs, and none of it moves the row's BOX, so the observer
   * inside the ladder would never fire for it. `bandDrops` is in the list
   * because a unit leaving CHANGES the width the next measurement reads. */
  const bandContent = JSON.stringify([
    band.drops,
    bandWord,
    stripAccount?.word ?? null,
    bandModel?.word ?? null,
    bandModel?.effort ?? null,
    bandModel?.speed ?? null,
    bandModel?.version ?? null,
    bandRead,
    permission?.mode ?? null,
    laneAsking,
    warming,
    settling,
    mirror === null,
  ]);

  

  const bandSource = JSON.stringify([
    seat ? (seatNameWord ?? seat.agent.name).toUpperCase() : '',
    stripAccount?.word ?? null,
    stripModel?.word ?? null,
    stripModel?.effort ?? null,
    stripModel?.speed ?? null,
    /* A Gemini lane's read without the parts that move with the clock (lib/geminiMeter `source`). */
    gemini !== null ? gemini.source : stripRead,
    permission?.mode ?? null,
    laneAsking,
    askChoices.filter(choicePressable).map((choice) => `${choice.n} ${choice.label}`),
    residentSeat?.account ?? null,
    warming,
    settling,
    mirror === null,
  ]);

  /* ONE MEASUREMENT PER COMMIT, AND WHICH ONE DEPENDS ON WHAT MOVED. Both
   * calls measure the same painted row, so running them both in one flush
   * would answer the second against a rung the browser has not drawn yet and
   * climb one rung too far for a frame. The rung and the drawn row moving is a
   * plain `remeasure`; the SOURCE moving is the one case where the failure
   * record is stale, and only that case drops it. */
  const remeasureBand = band.remeasure;
  const bandSourceChanged = band.contentChanged;
  const heldBandSource = useRef(bandSource);
  useEffect(() => {
    if (heldBandSource.current === bandSource) { remeasureBand(); return; }
    heldBandSource.current = bandSource;
    /* The source itself goes with it, so a lane the band has drawn before at this width is not measured inside the
     * press that brings it back (lib/bandLadder `contentChanged`; silk S2). */
    bandSourceChanged(bandSource);
    /* The row's own words moved, so the job phrase's held width is about a row that is gone: it is tried again. */
    setJobNoRoomAt(null);
  }, [remeasureBand, bandSourceChanged, bandContent, bandSource]);

  return (
    /* `data-dmux-band`: App makes the bands inert while a modal is open. */
    <footer
      ref={dockRef}
      className={cn(css.dock, dropLit && css.dropLit)}
      data-dmux-band
      /* The coach's anchors (DESIGN.md S15 to S17), public edition only. */
      {...(isPublicEdition() ? { 'data-coach-anchor': 'dock' } : {})}
      data-meter-state={renderedMeterState}
      data-native-composer={nativeComposer ? true : undefined}

    >
      {/* TWO lines, on the operator's instruction: "the status bar itself does
          need to be double thickness because it has to contain stuff like the
          shells and monitors and all that sort of stuff."

          Split by what a row is ABOUT rather than by what happened to fit. The
          upper line is the estate's read on this seat: who it is, which model,
          how much is left. The lower one is the lane's working state. Both are
          relayed off the lane's own grid; neither is recomputed here.

          The pair sits in one bordered box, and that box is INSIDE the footer's
          own opaque full-bleed ground rather than instead of it: the band is
          the backstop behind the row veil - opaque and flush with the bottom
          of the window - so a rounded corner or a transparent gutter at the
          BAND's edge would let whatever a pane's clip leaves running beneath
          it read through. The card can have corners; the band it sits on
          cannot. */}
      {/* The dashed border is the ONE whole-surface signal that this lane is
          gone, and it is a border rather than reduced opacity on purpose:
          dimming the text would walk straight into audit:contrast, and a
          surface that says "dead" by being harder to read is the worst of both.
          The identity on the row - the dot, the plate, the seat name -
          stays lit, because who this seat is has not changed. */}
      {/* THE PAINT FOLLOWS THE PRESENCE READER (REATTACH half 2). It followed
          `blocked`, so a pane whose mosh had died dimmed the whole strip over a
          lane that was running. A lane the reader proves gone still dims; an
          unreachable pane keeps the lane's live marks. */}
      <div
        className={cn(css.strip, dead && css.stripDead, showQuestion && css.stripAsking)}
        data-bottom-bar-way="presence"
        data-band-drops={band.drops}
        /* THE ROW CLOSES UP ON ITS OWN RUNGS (ask 7dd1ea): `close` past `air`, `bare` past `meters` (lib/bandDrops). */
        data-band-fit={bandUnits.air ? undefined : bandUnits.meters ? 'close' : 'bare'}
        data-ultracode-run={bandRun !== null ? '' : undefined}
      >
        {
}
        {/* THE IDENTITY ROW IS THE SHARED StatusStrip: one component for the
            console and the chat band, so the two bars cannot fork again
            (CHATBAND; tests/statusStrip.test.tsx pins the identity). The
            descriptors are computed above the return; the non-typeset arms
            stay here whole and ride the fallback slot, because they are relay
            states about a LANE and the chat has no lane. */}
        <StatusStrip
          surface="dock"
          rowRef={band.rowRef}
          lab={labOffered ? (
            <LabPick lane={bandLane} laneName={seat ? (seatNameWord ?? seat.agent.name) : bandLane} draft={draftShape === 2}
              anchor={labChipRef} model={stripModelRead?.word ?? null} />
          ) : null}
          identity={seat ? {
            /* Three states in the design, five here: `waiting` and `offline`
               are real `AgentStatus` members with their own paint in
               StatusDot, and dropping them to match the picture would lose a
               reading the rail already shows. With no seat selected there is
               no status to claim, no plate to draw and no lane to name, so
               the row starts at the absent note instead. */
            dot: barDot ?? seatReads ?? seat.agent.status,
            asking: laneAsking,
            plate: { kind: 'agent', id: agentId },
            /* THE WORD IS THE LAST THING TO GO, after every reading has
               already left: an empty word draws no span at all, and the plate
               beside it still says whose band this is. */
            word: bandWord,
            tip: `${seat.project.name} \u00b7 ${seat.agent.workspace}`,
          } : null}
          /* A Gemini lane draws its lead chip and readings, never the bare accounts ring (ask 231caa). */
          fallback={codexMeterDrawn || gemini !== null ? undefined : warming ? (
            

            <>
              {residentIdent}
              <div className={css.warming} role="status" aria-label="Reading the agent">
                <span className={css.warmingDot} />
                <span className={css.warmingDot} />
                <span className={css.warmingDot} />
              </div>
            </>
          ) : mirror === null ? (
            

            settling ? (
              <button
                type="button"
                className={cn('mono', css.doorAbsent, accountDoorOpen && css.doorOpen)}
                data-dock-door="account"
                {...trayDoor}
                disabled={!lane}
                aria-haspopup="dialog"
                aria-expanded={accountDoorOpen}
                aria-label="Accounts"
                data-tip={tip(lane
                  ? (isPublicEdition()
                    ? `The agent is still starting. Every account on this machine for ${laneWord}, with what each has left`
                    : `The lane is still arriving. Every account the estate lists for ${laneWord}, `
                      + 'with what each one reports')
                  : 'No seat selected')}
                onClick={pressAccountDoor}
              >
                <Glyph name="acct" size={12} />
              </button>
            ) : <>
              {
}
              <button
                type="button"
                className={cn('mono', css.doorAbsent, accountDoorOpen && css.doorOpen)}
                data-dock-door="account"
                {...trayDoor}
                disabled={!lane}
                aria-haspopup="dialog"
                aria-expanded={accountDoorOpen}
                aria-label="Accounts"
                data-tip={tip(lane
                  ? (isPublicEdition()
                    ? `No account read on this screen. Every account on this machine for ${laneWord}, with what each has left`
                    : `No account read on this screen. Every account the estate lists for ${laneWord}, `
                      + 'with what each one reports')
                  : 'No seat selected')}
                onClick={pressAccountDoor}
              >
                <Glyph name="acct" size={12} />
              </button>
            </>
          ) : undefined}
          account={bandAccount}
          model={bandModel}
          read={bandRead}
          context={bandRead?.ctx ? {
            open: openMenu === 'context',
            disabled: keptShown || figures.heldContext,
            tip: 'Open the account, model, and context controls.',
            onOpen: () => toggleMenu('context'),
          } : null}
          

          trailing={<>
            {/* THE ASKING CHIP (the attention law, 2026-08-24): loud, yellow,
                flashing, and gone the moment the question is answered. It
                leads the trailing cluster so it sits beside the control the
                operator already looks at. */}
            {showQuestion && (
              <button type="button" className={cn('mono', css.askingChip)}
                data-dock-asking="true" onClick={() => showAgent(agentId)}>
                ANSWER THE AGENT
              </button>
            )}
            {/* THE DIALOG'S OWN OPTIONS, beside the chip that names the state.
                Absent rather than greyed when the screen could not be read:
                see the note at `askChoices`. */}
            {askChoices.filter(choicePressable).map((choice) => (
              <button
                key={choice.n}
                type="button"
                className={cn('mono', css.askChoice, choice.selected && css.askChoiceOn)}
                data-dock-ask-choice={String(choice.n)}
                aria-label={`Answer the agent: ${choice.n}, ${choice.label}`}
                data-tip={tip(`Send ${choice.n} to the agent's dialog: ${choice.label}`)}
                onClick={() => pressAsk(choice)}
              >
                <span className={css.askChoiceKey}>{choice.n}</span>
                <span>{choice.label}</span>
              </button>
            ))}
            {
}
            {
}
            {effortHold && effortHold.pty === bandPtyId ? (
              <span className={css.work} data-dock-effort-held="" role="status">
                {effortHeldLine(effortHold.word)}
                {' '}
                <button type="button" data-dock-effort-cancel=""
                  onClick={() => cancelEffortCommand(effortHold.pty)}>Cancel</button>
              </span>
            ) : null}
            {mark && bandEffort !== 'ultracode'
              ? <span className={`mono ${css.mark}`} data-dock-mark="">{mark.toUpperCase()}</span> : null}
            <NoticePills pillClassName={cn(css.count, css.countOpener)} openClassName={css.countOpen} />
            {relayAlarms.length ? (
              <span className={css.work} data-dock-alarms="">
                {relayAlarms.map((row, i) => {
                  const state = rcState(row);
                  if (state === 'reconnecting' || state === 'failed') {
                    return <FaultMark key={i} reason={rcTip(row) ?? ''} tip={tip} where="dock" />;
                  }
                  /* A `/rc` row that is neither fault state is machine language and draws nothing. */
                  if (state !== null) return null;
                  return <FaultMark key={i} reason={row} tip={tip} where="dock" />;
                })}
              </span>
            ) : null}
            {permission === null && work.mode !== null ? (
              <span className={css.work}>
                <FaultMark reason={work.mode} tip={tip} where="dock" />
              </span>
            ) : null}
            {permission?.extra ? (
              <span className={css.work}>
                <FaultMark reason={permission.extra} tip={tip} where="dock" />
              </span>
            ) : null}
            {
}
            {
}
            <TerminalInputControls ptyId={ptyId} />
            {
}
            <QueuedPill pillClassName={cn('mono', css.permWord)} />
            {
}
            {lane && nativeComposer ? (
              <button
                type="button"
                className={cn('mono', css.permission, css.upload)}
                data-dock-door="upload"
                aria-busy={picking || undefined}
                data-upload-picking={picking ? 'true' : undefined}
                /* ONE ROW AT EVERY WIDTH (ask 7dd1ea; lib/bandDrops `uploadWord`): on the narrowest bars the pill keeps its
                   mark and its press, and its word stays in its name and tip. */
                data-upload-word={bandUnits.uploadWord ? undefined : 'off'}
                aria-label={UPLOAD_TIP}
                data-tip={tip(UPLOAD_TIP)}
                onClick={() => { void pickAndUpload(); }}
              >
                <UploadGlyph />
                {bandUnits.uploadWord ? <span>Upload</span> : null}
              </button>
            ) : null}
            {
}
            {permission ? (
              <button
                type="button"
                className={cn('mono', css.permWord,
                  permission.mode === 'bypass' && css.permWordBypass)}
                data-permission-mode={permission.mode}
                data-dock-door="perm"
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'perm'}
                aria-label={PERMISSION_TIPS[permission.mode]}
                data-tip={tip(PERMISSION_TIPS[permission.mode])}
                onClick={() => toggleMenu('perm')}
              >
                {permission.mode === 'bypass'
                  ? <BypassBandGlyph />
                  : <PermissionGlyph mode={permission.mode} />}
                <span>{permission.mode}</span>
              </button>
            ) : null}
          </>}
        />

        {
}
      </div>




      {
}
      {
}
      {
}
      {
}
      {agyPaused ? (
        <div className={cn(css.life, css.lifeCalm)} role="status" data-agy-paused="">
          <span className={css.lifeReason}>{AGY_PAUSED_WORDS}</span>
        </div>
      ) : null}
      {lifeState && !(settling && lifeCalm) && !unreachable && !agyPaused ? (
        <div
          className={cn(css.life, blocked && !lifeCalm ? css.lifeDead : lifeCalm ? css.lifeCalm : css.lifePending)}
          role="status"
        >
          {
}
          {(lifeState === 'AGENT GONE' || lifeState === 'ATTACH FAILED') && lifeReason ? (
            <span className={css.lifeReason}>
              <FaultMark reason={lifeReason} tip={tip} where="dock" />
            </span>
          ) : null}
        </div>
      ) : null}
      {
}
      {!nativeComposer && (
      <div
        className={css.inputRow}
        data-message-box=""
        /* ONE BOX TO A LANE (lib/oneBox): gone while the lane's chat is not what stands in front, drawn by nothing and
           reached by nothing; back with one calm motion once it has been gone. */
        data-box-away={boxAway ?? undefined}
        data-box-back={boxBeenAway.current ? '' : undefined}
        aria-hidden={boxAway !== null || undefined}
        ref={inputRowRef}
        {...(isPublicEdition() ? { 'data-coach-anchor': 'send' } : {})}
      >
        <div className={cn(css.inputSurface, composerBlocked && css.inputDead)} data-drop-key="composer" onPasteCapture={onDraftPaste}
          onDragOver={(event) => {
            if (!Array.from(event.dataTransfer.types).includes('Files')) return;
            event.preventDefault(); setDropLit(true);
          }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropLit(false);
          }}
          onDrop={(event) => {
            event.preventDefault(); event.stopPropagation(); setDropLit(false);
            attachClipboardFiles(clipboardFiles(event.dataTransfer));
          }}>
        {
}
        {boxStands && reconnectView(composerRecovery) !== 'reattach' ? <ReconnectLine key={linePaneId} line={reconnectLine} name={seatNameWord} where="box" /> : null}
        {boxStands && seat ? <StrandLine host={laneHost} lane={lane} name={seatNameWord} /> : null}
        {manyLanes !== null && manyCount > 1 ? (
          <ManyToLine
            lanes={manyLanes}
            onOpen={() => setPickerOpen(true)}
            onAlone={() => { clearManyPick(); restoreDraftFocus(); }}
          />
        ) : null}
        <AttachmentTray items={trayItems} restoreFocus={restoreDraftFocus} />
        {dropLit && <div className={css.attachmentDrop}>DROP TO ATTACH</div>}
        <DraftBox
          laneHost={laneHost} lane={lane}
          draftKey={draftKey}
          areaRef={areaRef}
          caretRef={caretRef}
          handleRef={draftHandle}
          host={draftHost}
          dead={composerBlocked}
          live={composerLive || retrying}
          placeholder={manyCount > 1 ? manyPlaceholder(manyCount) : placeholder}
          ariaLabel={targetsMain ? 'Message MAIN' : 'Message the focused pane'}
          runtime={seat?.agent.runtime}
          images={trayItems.filter((item) => item.image).length}
          files={trayItems.filter((item) => !item.image).length}
          laneDialog={!!scan?.actionable}
          /* A press copy's real lane takes no key from the box, so the rest hint never says "esc to lane" there. */
          laneKeys={!!bandPtyId && composerLive && !pressCopyClosed(lane) && !agyPaused}
          hasAttach={!!lane}
          picking={picking}
          onShape={setDraftShape}
          sendWords={sendWord(manyCount)}
          escWords={hqEsc ?? undefined}
          sendDoor={manyDoorDrawn ? (
            <ManyDoor
              doorRef={manyDoorRef}
              open={pickerOpen}
              count={manyCount}
              onPress={() => setPickerOpen((open) => !open)}
            />
          ) : null}
        />
        </div>
      </div>
      )}
      {/* ONE MESSAGE TO MANY LANES: the lines under the box for a lane whose send failed, each with its one Try again;
          and the picker, over the box, while it stands. */}
      {!nativeComposer && boxAway === null ? (
        <ManyFailLines
          failures={manyFailures}
          onRetry={retryMany}
          onDismiss={(ids) => { ids.forEach(dismissManyRecord); areaRef.current?.focus(); }}
        />
      ) : null}
      {pickerOpen && pickerList !== null && manyDoorDrawn ? (
        <LanePicker
          list={pickerList}
          picked={manyLanes ?? (pickerList.first ? [pickerList.first] : [])}
          doorRef={manyDoorRef}
          onConfirm={(lanes) => {
            setManyPick(laneKey, lanes);
            setPickerOpen(false);
            restoreDraftFocus();
          }}
          onClose={() => {
            setPickerOpen(false);
            manyDoorRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {
}

      {/* KEYED TO THE HOST AND LANE, and that key repairs a defect the
          panel itself had to grow two rails against.

          Without it one `AccountSwitcher` instance survives the operator picking
          a different agent, carrying state that is all about the lane it was
          opened on: a five second countdown that would fire a credential swap
          against the NEW lane, row status lines claiming a swap on a lane the
          header no longer names, and an in-flight flag that gates every row in
          the panel. The panel now defends itself against each of those, but
          defence in depth is the point - a panel that outlives its own subject
          is a surprise waiting for the next piece of state somebody adds to it,
          and a key makes the crossing structurally impossible rather than
          dependent on an effect remembering to clean up.

          A key rather than closing the switcher on an agent change: the operator
          asked for the accounts panel and did not ask for it to be taken away,
          so it rebuilds for the lane he moved to instead of vanishing. It also
          needs no second piece of state and no effect ordering to be right. */}
      {/* NOTHING OPENS THE ACCOUNT POP-UP NOW (ask 6fc067): the account door brings the seats tray down instead. The
          panel stays mounted on its old condition, which nothing sets, until it is taken out with its tests. */}
      {switcherOpen && (
        <AccountSwitcher
          key={laneKey}
          host={laneHost}
          lane={lane}
          /* THE LANE'S OWN PANE, for the one account change a host with no
             headroom can make: the CLI's `/login`, typed into this pty and
             read back off its screen (lib/loginHandoff). The same pty the
             model pick writes. */
          ptyId={bandPtyId}
          /* FROM THE SEAT'S DECLARED RUNTIME, not from the row on screen. The
             panel opens on a lane that has not painted, on a dead lane and
             before the first scan - the ACCOUNTS button is deliberately enabled
             on all three - and the read's family DEFAULTS to `claude` exactly
             when the panel needs an answer: the safe default for drawing
             windows and the wrong one for listing accounts, which is why this
             line asks the seat's runtime instead. A Shell lane and an
             unselected seat both fall back to `claude`, which is what this
             panel asked for unconditionally before this prop existed. */
          family={seatFamily(seat?.agent.runtime ?? 'Claude Code')}
          currentSeat={currentSeat}
          onClose={closeMenu}
        />
      )}

      {/* THE MODEL MENU AND THE MODE MENU, siblings of the strip for the
          reason every popover here is one: `.strip` clips. Each closes on
          Escape inside itself; each is mounted only while the band names the
          thing it is about, so a lane whose model reading goes away takes the
          menu with it rather than freezing over a reading that is gone. */}
      {openMenu === 'model' && read.model ? (
        <ModelMenu
          surface="dock"
          family={seatFamily(seat?.agent.runtime ?? 'Claude Code') === 'codex' ? 'codex' : 'claude'}
          currentModel={read.model}
          /* The COMPOSED level, the same value the door draws, so the
             ladder's tick and the band's caption are one reading. */
          currentEffort={bandEffort}
          

          modelBlock={MODEL_PICK_TYPED}
          effortBlock={effortPickBlock}
          onPickEffort={pickEffort}
          host={laneHost}
          onClose={closeMenu}
          tip={tip}
        />
      ) : null}

      {openMenu === 'context' && read.ctx !== null ? (
        <div className={css.modelWrap} data-dock-menu="context">
          <div role="dialog" aria-label="Context" className={css.menuPanel}>
            <div className={css.menuHead}>
              <span className={`mono ${css.menuTitle}`}>Context</span>
              <button
                type="button"
                className={`${css.taskClose} hit-target`}
                aria-label="Close context"
                onClick={closeMenu}
              >
                ✕
              </button>
            </div>
            <div className={css.contextFamily} aria-label="Agent controls">
              <button type="button" onClick={pressAccountDoor}>Account</button>
              <button type="button" onClick={() => toggleMenu('model')}>Model</button>
              <button type="button" aria-pressed="true">Context</button>
            </div>
            <p className={css.contextSentence}>{`Context has ${Math.round(read.ctx)} percent remaining.`}</p>
            <button
              type="button"
              className={css.contextRefresh}
              data-dock-context-refresh=""
              disabled={!bandPtyId}
              data-tip={tip('Refresh the agent context now.')}
              onClick={refreshLaneContext}
            >
              Refresh context
            </button>
            <p className={css.contextSentence}>
              {lastContextRefreshAt === null
                ? 'No refresh recorded in this window.'
                : `Last refreshed at ${new Date(lastContextRefreshAt).toLocaleTimeString([], {
                  hour: '2-digit', minute: '2-digit',
                })}.`}
            </p>
          </div>
        </div>
      ) : null}

      {openMenu === 'perm' && permission ? (
        <PermMenu
          mode={permission.mode}
          canPick={pickBlock === null}
          blockReason={pickBlock}
          onPick={pickPerm}
          onClose={closeMenu}
          tip={tip}
        />
      ) : null}
    </footer>
  );
}

export default ComposerDock;
