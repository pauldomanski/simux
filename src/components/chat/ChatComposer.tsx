


import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { homeDir, tempDir } from '@tauri-apps/api/path';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { stat } from '@tauri-apps/plugin-fs';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { reportFailure } from '../../lib/alert';
import { revealNativeCaret } from '../../lib/caret';
import { composerBox, observeComposerSize } from '../../lib/composerSize';
import {
  chatPathName, isReadableMacChatPath, isServerChatPath, pasteFlavours, planChatPaste,
} from '../../lib/chatPaths';
import { clipboardImage, pastedImageFailure, savePastedImage } from '../../lib/pastedImage';
import { noteLocalDraft } from '../../services/chat/draftMirror';
import { chatModelCommand, parseModelCommand } from '../../lib/modelCommand';
import { uploadWorkspaceFile } from '../../lib/upload';
import { remoteFileLanded } from '../../lib/doc';
import { fileCardKind } from '../../lib/fileCard';
import { displayImageSrc } from '../../lib/images';
import { attachmentAbsolutePath } from '../../services/chat/AttachmentDelivery';
import {
  CHAT_DROP_KEY, CHAT_DROP_SCOPE_ATTR, FOLDER_DROP_SENTENCE, fileDrag, planDataDrop,
} from '../../lib/chatDrop';
import { DROP_KEY_ATTR, registerDropSurface } from '../../lib/nativeDrop';
import { chatWorkspaceFor } from '../../lib/lanes';
import { fetchRecents, type RecentFile } from '../../lib/recents';
import { useTip } from '../../lib/tips';
import {
  composerDraftFor, selectTurnProjection, useChatStore,
  type DraftAttachment, type DraftAttachmentFacts,
} from '../../store/useChatStore';
import type { ChatLoopView, ChatReference } from '../../types/chat';
import type { ProviderBinding, ProviderCapabilities } from '../../types/providers';
import { normalizeProviderBinding, seatRouteFamily } from '../../types/providers';
import type { AgentStatus, Project } from '../../types/estate';
import {
  backText, batteryState, percentText, resetClockText, resetText, spentFor,
  tone, toneVar, windowShort, windowsFor,
} from '../../lib/headroom';
import { DOCK_CLOCK_MS } from '../../lib/dock';
import StatusStrip, { type StripRead, type StripWindowRow } from '../composer/StatusStrip';
import { BAND_DROP_ORDER } from '../../lib/bandDrops';
import { useBandLadder } from '../../lib/bandLadder';
import cd from '../composer/ComposerDock.module.css';
import { useProviderDoors } from './ProviderPicker';
import { useSeatBand, type ChatContextReading } from './seatBand';
import {
  seatWindowAge, seatWindowFreshness, seatWindowNote, windowAgeText, type WindowFreshness,
} from '../../lib/seats';
import { FlowSpinner } from './TurnFlow';
import css from './ProjectChat.module.css';
import chip from './RefChip.module.css';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';



export function meterWindowRow(
  key: string,
  left: number | null,
  reset: string | null,
  freshness: WindowFreshness,
  minutesAgo: number | null,
  note: string | null,
): StripWindowRow {
  const short = windowShort(key);
  const stale = freshness === 'stale';
  /* A live window the meter did not date says nothing about its age: under
   * the meter's own rule an undated window is never live, so this arm is only
   * ever reached by a harness seat, and a clause about a missing fact would
   * be furniture. A held window always has a sentence. */
  const age = minutesAgo === null ? null : windowAgeText(minutesAgo);
  const why = note ?? age ?? 'observation time not reported';
  return {
    key,
    short,
    tomb: false,
    state: batteryState(left),
    left,
    pct: percentText(left),
    pctColor: stale ? toneVar('unknown') : toneVar(tone(left)),
    /* AN UNREAD WINDOW SAYS WHY (task 655, 14 Nov 2026): with no figure, the reader's closed note stands in. */
    batteryLabel: stale
      ? `${short} ${percentText(left)}, last good reading, ${why}`
      : left === null && note
        ? `${short} ${percentText(left)}, ${note}`
        : `${short} ${percentText(left)}${age ? `, ${age}` : ''}`,
    tip: stale
      ? `The estate meter holds this ${short} figure rather than calling it current: ${why}.`
      : left === null && note
        ? `The estate meter has no ${short} figure: ${note}.`
        : `${short} ${percentText(left)} is the estate meter's reading${age ? `, ${age}` : ''}.`,
    aged: stale ? 'row' : null,
    reset,
  };
}



export function stripResetTime(at: number, nowMs: number): string | null {
  if (!Number.isFinite(at) || at * 1000 <= nowMs) return null;
  return resetClockText(at);
}

/* Input types that hold no caret: focus taken from one of these is taken
 * from a control, not from writing, so the entry's focus return may proceed.
 * Every type outside this set carries a text caret and keeps the keyboard. */
const INERT_INPUT_TYPES = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image']);

// One line at rest. Both composers read their ceiling from composerSize.
const ENTRY_LINE_H = 19.5;
const ENTRY_FRAME = 14;
const ENTRY_ROWS_REST = 1;

function entryBox(area: HTMLTextAreaElement): { line: number; frame: number; cap: number } {
  return composerBox(area, { line: ENTRY_LINE_H, frame: ENTRY_FRAME });
}

/** The completion token at the caret: a trailing `@word` or `#path` with
 *  nothing but the token between the trigger and the caret. Exported so the
 *  parse is pinned without a DOM. */
export function completionAt(text: string, caret: number): { kind: '@' | '#'; from: number; fragment: string } | null {
  const head = text.slice(0, Math.max(0, caret));
  const match = /(^|\s)([@#])([^\s@#]*)$/.exec(head);
  if (!match) return null;
  const from = head.length - match[2].length - match[3].length;
  return { kind: match[2] as '@' | '#', from, fragment: match[3] };
}

type Panel =
  | { kind: 'mention'; from: number; fragment: string }
  | { kind: 'file'; from: number | null; fragment: string }
  | null;

interface Props {
  project: Project;
  threadId: string;
  binding: ProviderBinding;
  capabilities: ProviderCapabilities;
  /** A run is live on this thread. STOP keeps the primary spot while the
   *  entry is empty, then stays beside QUEUE while the next message is ready. */
  running: boolean;
  /** DMUX asked the exact live turn to stop, but its running window has not
   *  confirmed the terminal event yet. */
  stopping: boolean;
  /** The Send refusal, with its reason (section 8): null arms Send, while a
   *  sentence keeps the entry open and refuses the send in place. */
  disabledReason: string | null;
  

  queueing: boolean;
  /** What the LAST send died of, app side, or null while it was healthy
   *  (FAULT 6). The thread file may be the very thing that could not be
   *  written, so this fact is drawn here, at the composer, in the
   *  platform's own words. */
  sendFault: string | null;
  accountAlert: boolean;
  /** This thread's live state, kept on the same five-state dot as the rail. */
  threadStatus: AgentStatus;
  /** The complete context read, not a reduced percent, so CTX and its
   *  compaction badge come from the same instrument as the chat header. */
  context: ChatContextReading;
  /** WHEN THE OTHER WINDOW'S STREAM LAST SPOKE, for a window that holds no run
   *  of its own. Null in the window that is streaming, which computes it from
   *  its own store instead. */
  quietSince?: number | null;
  /** The backing CLI session's dynamic loop state. */
  loop: ChatLoopView | null;
  /** The context popup keeps the action sentence off the status row. */
  refreshOffer?: string | null;
  lastRefresh: string;
  onRefresh?: (() => void) | null;
  /** True once a context read has actually resolved for this thread. The
   *  header shows the empty-window default before then, but the strip draws
   *  no CTX slot until this is true, matching the console's read.ctx
   *  null-guard (ComposerDock): an unmeasured window is not a percent. */
  contextRead: boolean;
  /** Which binding door is waiting for switchBinding to land. */
  switching: 'account' | 'model' | null;
  /* NO EXACT CONTEXT INSTRUMENT (SPEC section 6). The band's context reading
   * is CTX's percentage and nothing else, on both mounts; the four-part
   * `N / 200,000 TOKENS` readout and the prop that carried it are gone. */
  /** The seat meter row also carries the account home. The header uses that
   * exact home to find this thread's harness transcript on the lane host. */
  onSeatHome?: (home: string | null) => void;
  

  /** The last human message, for ArrowUp recall on an empty draft. */
  lastUserText: string | null;
  /** A queued message the operator asked to edit, taken out of the queue and
   *  handed back to the box with the files it carried. The composer adopts it
   *  once and calls `onRestored`, so a re-render cannot re-adopt it and
   *  overwrite words he has typed since. */
  restore: { id: string; text: string; references: ChatReference[] } | null;
  onRestored: () => void;
  /** True when the send or local queue accepted the turn; false is a
   *  refusal and the draft stays exactly where it is. */
  onSend: (text: string, references: ChatReference[]) => boolean;
  onStop: () => void;
  onStopLoop: () => void;
  /** `kind` is the door that was PRESSED, so the loader breathes on the door
   *  the operator touched rather than on a diff of the old and new binding. */
  onBind: (next: ProviderBinding, kind: 'account' | 'model') => void;
  /** The door a refusal points at, or null when the refusal has none. Null is
   *  the chat's own case since SEATCHAT: the composer never blocks on a
   *  credential, so no refusal here is one Settings can fix. */
  onOpenSettings: (() => void) | null;
  

  onCreateTask: (seed: string) => void;
}

const QUIET_ADVISORY_MS = 120_000;
let attachmentOperationSequence = 0;

/** One operation identity for one thread and one attachment attempt. */
function nextAttachmentOperation(threadId: string, key: string): string {
  attachmentOperationSequence += 1;
  return `${threadId}:${attachmentOperationSequence}:${key}`;
}

type LocalAttachmentLanding =
  | { kind: 'ready'; reference: ChatReference; facts: DraftAttachmentFacts }
  | { kind: 'failed'; detail: string };



export function loopPill(
  loop: ChatLoopView | null,
  nowMs: number,
  onStop: () => void,
): {
    word: string; time: string; tip: string | null; running: boolean;
    onStop?: () => void;
  } | null {
  if (loop === null || loop.kind === 'inactive') return null;
  if (loop.kind === 'armed') {
    if (loop.nextTick <= nowMs) return null;
    const tick = new Date(loop.nextTick);
    const time = `${String(tick.getHours()).padStart(2, '0')}:${String(tick.getMinutes()).padStart(2, '0')} STOP`;
    return {
      word: 'LOOP',
      time,
      tip: 'This loop is armed. Press to stop it at the seat.',
      running: true,
      onStop,
    };
  }
  if (loop.kind === 'stopping') return {
    word: 'LOOP',
    time: 'STOPPING',
    tip: 'SIMUX asked the seat to stop this loop.',
    running: true,
  };
  if (loop.kind === 'stopped') return {
    word: 'LOOP',
    time: 'STOPPED',
    tip: 'The seat confirmed this loop is stopped.',
    running: false,
  };
  const live = loop.nextTick !== null && loop.nextTick > nowMs;
  return {
    word: 'LOOP',
    time: live ? 'CHECK STOP' : 'CHECK',
    tip: loop.detail,
    running: live,
    ...(live ? { onStop } : {}),
  };
}

export default function ChatComposer({
  project, threadId, binding, capabilities, running, stopping, disabledReason, queueing,
  sendFault, accountAlert, threadStatus, context, contextRead, switching, lastUserText,
  quietSince: quietSinceProp = null, loop, refreshOffer = null, lastRefresh, onRefresh = null,
  restore, onRestored, onSend, onStop, onStopLoop, onBind, onOpenSettings, onCreateTask,
  onSeatHome,
}: Props): JSX.Element {
  const tip = useTip();
  const namer = useLaneNames();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  /* A programmatic focus return may claim the keyboard from ground and from
   * buttons, never from a text field the operator is writing in. The rail's
   * rename box opens off a double click whose first click switches threads,
   * and the switch arms this very retake one frame late: without the refusal
   * the box loses the caret the frame after it takes it, blur commits, and
   * the box closes before a letter lands (tests/railRenameFocus.test.tsx).
   * The refusal is judged at each attempt, so the immediate claim and the
   * frame-late one each ask again. */
  const focusEntry = useCallback(() => {
    const focus = (): void => {
      const area = areaRef.current;
      if (!area || area.disabled) return;
      const held = document.activeElement;
      if (held !== null && held !== area) {
        if (held instanceof HTMLTextAreaElement) return;
        if (held instanceof HTMLInputElement && !INERT_INPUT_TYPES.has(held.type)) return;
        if (held instanceof HTMLElement && held.isContentEditable) return;
      }
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    };
    focus();
    requestAnimationFrame(focus);
  }, []);
  const activeThreadId = useRef(threadId);
  activeThreadId.current = threadId;
  const focusThread = useCallback((ownerThreadId: string) => {
    if (activeThreadId.current === ownerThreadId) focusEntry();
  }, [focusEntry]);
  /* The band's read: the seat this thread runs on and what it has left,
   * joined off the same meter the sheet reads (seatBand.ts). */
  /* WHERE THIS THREAD RUNS, which is what every door on this strip is about:
   * the seat meter reads that host's router, the account sheet moves that
   * host's login, and an upload has to land where the turn will look for it.
   * A project with no chat block answers its lane's own host and path, so
   * nothing an operator has not moved moves. */
  const chatWorkspace = useMemo(() => chatWorkspaceFor(project), [project]);
  const band = useSeatBand(
    chatWorkspace.host,
    binding.accountId ?? null,
    seatRouteFamily(binding.model),
  );
  useEffect(() => {
    onSeatHome?.(band.row?.home ?? null);
  }, [band.row?.home, onSeatHome]);
  /* The provider doors as the strip's own descriptors, and their sheets:
   * the account chip in the donor's claude- dress, the model chip in the
   * console's spelling (ProviderPicker.useProviderDoors). */
  const doors = useProviderDoors({
    binding,
    capabilities,
    

    onBind: (next, kind) => {
      onBind(next, kind);
      focusEntry();
    },
    accountAlert,
    band,
    context: {
      reading: contextRead
        ? `Context has ${Math.round(context.remainingPercentage)} percent remaining.`
        : 'Context has no reading yet.',
      refreshTip: refreshOffer,
      lastRefresh,
      onRefresh: refreshOffer === null ? null : onRefresh,
    },
  });
  

  const turn = useChatStore(selectTurnProjection);
  const runHere = turn.kind !== 'idle' && turn.threadId === threadId;
  const [quietNow, setQuietNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => setQuietNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [running]);
  

  const quietSince = runHere
    ? turn.kind === 'streaming'
      ? turn.at
      : turn.updatedAt ?? turn.requestedAt ?? null
    : quietSinceProp;
  const quietForMs = quietSince !== null && Number.isFinite(quietSince) ? Math.max(0, quietNow - quietSince) : 0;
  /* A TURN THAT NEVER STARTED MUST NOT BE CALLED A TURN THAT IS RUNNING.
   *
   * MEASURED 2026-08-29 in the real app, four ways: the thread file held only
   * his message, no turn process existed on either machine, the lane's own
   * composer sat untouched for seven minutes, and this line said "Still
   * running" the whole time. It was not running. The app's one piece of
   * communication in that state was false.
   *
   * The distinction already exists and was simply not being read. `requested`
   * is the store's own word for a send that has produced NO provider event
   * yet; `streaming` means one arrived. A turn still sitting in `requested`
   * after two minutes has not begun, and saying so is both true and more
   * useful than a reassurance. A long tool call is the OTHER case, and it
   * keeps the sentence it earned. */
  const neverStarted = runHere && turn.kind === 'requested';
  const quietMinutes = Math.max(2, Math.floor(quietForMs / 60000));
  const quietLine = (runHere || quietSinceProp !== null) && quietForMs >= QUIET_ADVISORY_MS
    ? (stopping
      ? 'SIMUX asked the seat to stop. The seat has not confirmed it yet.'
      : neverStarted
      ? `Sent ${quietMinutes} minutes ago, no response yet. Sending again is safe.`
      : 'This response is taking longer than usual. You can stop it at any time.')
    : null;

  const composerDraft = useChatStore((s) => composerDraftFor(s, threadId));
  const draft = composerDraft.text;
  const hasQueueableText = draft.trim() !== '';
  const references = composerDraft.references;
  const attachments = composerDraft.attachments;
  const setDraft = useChatStore((s) => s.setDraft);
  const clearDraft = useChatStore((s) => s.clearDraft);
  const replaceComposerDraft = useChatStore((s) => s.replaceComposerDraft);
  const clearComposerDraft = useChatStore((s) => s.clearComposerDraft);
  const addDraftReference = useChatStore((s) => s.addDraftReference);
  const removeDraftReference = useChatStore((s) => s.removeDraftReference);
  const queueDraftAttachments = useChatStore((s) => s.queueDraftAttachments);
  const addReadyDraftAttachment = useChatStore((s) => s.addReadyDraftAttachment);
  const beginDraftAttachment = useChatStore((s) => s.beginDraftAttachment);
  const finishDraftAttachment = useChatStore((s) => s.finishDraftAttachment);
  const removeDraftAttachment = useChatStore((s) => s.removeDraftAttachment);
  const reserveDraftScreenshot = useChatStore((s) => s.reserveDraftScreenshot);
  const [panel, setPanel] = useState<Panel>(null);

  

  /* THE MECHANISM MOVED TO `lib/bandLadder` (terminal status bar brief,
   * 2026-08-25) so the console band can climb the same one rather than grow a
   * second spelling of it. Nothing about this band's behaviour changed: the
   * same row is measured, the same whole unit leaves, the same failed width is
   * kept for the climb. The chat's own list is `BAND_DROP_ORDER`; the console
   * passes its own. */
  const {
    rowRef: bandRowRef, drops: bandDrops, units: bandUnits, remeasure: measureBand,
  } = useBandLadder(BAND_DROP_ORDER);
  const [recents, setRecents] = useState<
    { kind: 'reading' } | { kind: 'files'; files: RecentFile[] } | { kind: 'absent'; detail: string }
  >({ kind: 'reading' });

  /* EDIT ON A QUEUED MESSAGE lands here. The whole message comes back: its
   * words into the draft, its files back onto the chip row, the caret at the
   * end of what he wrote. It is adopted exactly once, because `onRestored`
   * clears the seed upstream in the same commit, and a second adoption would
   * overwrite whatever he typed next. */
  useEffect(() => {
    if (restore === null) return;
    replaceComposerDraft(threadId, {
      text: restore.text,
      references: [...restore.references],
      attachments: restore.references.flatMap((reference, index): DraftAttachment[] => (
        reference.kind === 'file' ? [{
          key: `restored:${index}:${reference.id}`,
          label: chatPathName(reference.label),
          thumb: null,
          kind: 'ready',
          reference,
          facts: { shot: null, local: null },
        }] : []
      )),
      nextScreenshot: composerDraft.nextScreenshot,
    });
    onRestored();
    focusEntry();
    requestAnimationFrame(() => {
      const area = areaRef.current;
      if (area) area.setSelectionRange(area.value.length, area.value.length);
    });
  }, [restore, threadId, replaceComposerDraft, onRestored, focusEntry, composerDraft.nextScreenshot]);

  /* THE DRAFT CROSSES TO THE OTHER WINDOW as he edits it, so a detached window
   * and the main one hold the same unsent words and files for this thread (see
   * services/chat/draftMirror). A mount or a thread switch is not an edit: the
   * first draft seen for a thread is only recorded. */
  const mirrorSeen = useRef<{ threadId: string; draft: typeof composerDraft } | null>(null);
  useEffect(() => {
    const seen = mirrorSeen.current;
    mirrorSeen.current = { threadId, draft: composerDraft };
    if (!seen || seen.threadId !== threadId) return;
    const was = seen.draft;
    if (was.text === composerDraft.text && was.references === composerDraft.references
      && was.attachments === composerDraft.attachments
      && was.nextScreenshot === composerDraft.nextScreenshot) return;
    noteLocalDraft(project.id, threadId, composerDraft);
  }, [project.id, threadId, composerDraft]);

  /* A thread switch reads a different complete draft from the store. */
  useEffect(() => {
    setPanel(null);
  }, [threadId]);

  /* Focus lands on the composer when the surface opens (section 10). */
  useLayoutEffect(() => {
    focusEntry();
  }, [threadId, disabledReason, focusEntry]);

  

  const entryTop = useRef<number | null>(null);
  const entryValue = useRef<string | null>(null);
  const sizeEntry = useCallback(() => {
    const area = areaRef.current;
    if (!area) return;
    const edited = entryValue.current !== area.value;
    const keepCaret = !edited && revealNativeCaret(area, false);
    const box = entryBox(area);
    area.style.height = 'auto';
    const wanted = area.scrollHeight || box.line + box.frame;
    const border = Math.max(0, area.offsetHeight - area.clientHeight);
    /* THE FLOOR WINS ITS OWN ROUNDING. `scrollHeight` is an INTEGER on every
     * engine, so a resting box whose content is 70.5px tall answers 71 and the
     * measured floor loses by half a pixel to that rounding: the sheet says
     * 72.5 and the box drew 73 (probe, Chromium, 2026-08-26). A real step here
     * is a whole line box, 19.5px, so anything within a pixel of the floor IS
     * the floor, and nothing that has really outgrown it is touched. */
    const floor = ENTRY_ROWS_REST * box.line + box.frame;
    const grown = wanted + border;
    const px = Math.min(box.cap, grown - floor > 1 ? grown : floor);
    area.style.height = `${px}px`;
    const room = Math.max(0, area.scrollHeight - area.clientHeight);
    const raw = area.scrollTop;
    const drift = raw - (entryTop.current ?? raw);
    let top = Math.min(raw, room);
    const part = top % box.line;
    if (part > 0.02 && part < box.line - 0.02) {
      /* Whole pixels in the same direction, because a line box on a half
       * pixel leaves a sliver of the line beyond it at the edge. */
      top = drift < 0
        ? Math.max(0, Math.floor(top - part))
        : Math.min(room, Math.ceil(top + (box.line - part)));
    }
    if (top !== raw) area.scrollTop = top;
    entryValue.current = area.value;
    if (edited || keepCaret) {
      revealNativeCaret(area);
    }
    entryTop.current = area.scrollTop;
  }, []);

  useLayoutEffect(() => {
    sizeEntry();
  }, [draft, threadId, sizeEntry]);

  /* THE WIDTH CHANGES THIS BOX DOES NOT TYPE. Only the width is acted on: the
   * height moves because `sizeEntry` moved it, so answering that would be the
   * effect watching its own hand. jsdom has no observer and keeps its scripted
   * geometry whole. */
  useEffect(() => {
    const area = areaRef.current;
    return area ? observeComposerSize(area, () => sizeEntry()) : undefined;
  }, [sizeEntry]);

  /* THE FACE SETTLING, which changes every line box without changing a width:
   * the first paint measures a fallback face and the draft rewraps under the
   * real one a moment later. */
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return undefined;
    let live = true;
    void fonts.ready.then(() => { if (live) sizeEntry(); }).catch(() => undefined);
    return () => { live = false; };
  }, [sizeEntry]);

  /* The workspace walk behind `#` and the attach door: the project host's
   * own listing, or a named absence. */
  useEffect(() => {
    if (panel?.kind !== 'file') return undefined;
    let liveRead = true;
    setRecents({ kind: 'reading' });
    void fetchRecents(chatWorkspace.host, chatWorkspace.cwd, 40).then(
      (result) => {
        if (!liveRead) return;
        if (result.kind === 'files') setRecents({ kind: 'files', files: result.files });
        else if (result.kind === 'transportMissing') setRecents({ kind: 'absent', detail: 'ssh is not on this Mac' });
        else setRecents({ kind: 'absent', detail: result.detail });
      },
      (err) => {
        if (liveRead) setRecents({ kind: 'absent', detail: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => { liveRead = false; };
  }, [panel?.kind, chatWorkspace]);

  /* Escape closes the completion panel before anything under it. */
  useEffect(() => {
    if (panel === null) return undefined;
    return armEscapeLayer(() => setPanel(null));
  }, [panel]);

  /* A press outside the input row puts the completion panel away. */
  useEffect(() => {
    if (panel === null) return undefined;
    const onDown = (e: PointerEvent): void => {
      const row = rowRef.current;
      if (row && e.target instanceof Node && !row.contains(e.target)) setPanel(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [panel]);

  const commitDraft = useCallback((text: string) => {
    setDraft(threadId, text);
    const area = areaRef.current;
    const token = completionAt(text, area?.selectionStart ?? text.length);
    setPanel(token === null ? null : token.kind === '@'
      ? { kind: 'mention', from: token.from, fragment: token.fragment }
      : { kind: 'file', from: token.from, fragment: token.fragment });
  }, [setDraft, threadId]);

  /** Insert a reference: the chip appears, the typed token leaves the draft. */
  const pickReference = useCallback((ref: ChatReference, from: number | null, fragment: string) => {
    if (from !== null) {
      const caret = from + 1 + fragment.length;
      const next = draft.slice(0, from) + draft.slice(caret);
      setDraft(threadId, next);
    }
    addDraftReference(threadId, ref);
    setPanel(null);
    focusEntry();
  }, [draft, setDraft, threadId, addDraftReference, focusEntry]);

  

  const pending = attachments.filter((attachment) => attachment.kind !== 'ready');
  const uploading = attachments.some((attachment) => (
    attachment.kind === 'pending' || attachment.kind === 'uploading'
  ));

  /** The thumbnail for a local file, where the file is a picture. It is drawn
   *  off the copy still on this Mac, so it costs no round trip. */
  const thumbFor = useCallback((path: string): string | null => (
    fileCardKind(path) === 'image' ? displayImageSrc(path) : null
  ), []);

  

  const landLocalAttachment = useCallback(async (
    path: string,
    facts: DraftAttachmentFacts,
    measured?: { bytes: number | undefined },
  ): Promise<LocalAttachmentLanding> => {
    let bytes = measured?.bytes;
    if (measured === undefined) {
      try {
        const info = await stat(path);
        if (info.isFile && typeof info.size === 'number') bytes = info.size;
      } catch { /* The upload door judges the path; this was only the size. */ }
    }
    if (!chatWorkspace.cwd) {
      return { kind: 'failed', detail: 'this project names no control workspace to upload into' };
    }
    const uploaded = await uploadWorkspaceFile(chatWorkspace.host, chatWorkspace.cwd, path);
    if (uploaded.kind !== 'uploaded') {
      return {
        kind: 'failed',
        detail: uploaded.kind === 'refused' ? uploaded.detail : 'No estate link is available.',
      };
    }
    const reference: ChatReference = {
      kind: 'file', id: uploaded.remotePath, label: path,
      ...(bytes !== undefined ? { bytes } : {}),
    };
    const absolute = attachmentAbsolutePath(chatWorkspace.cwd, reference);
    const landed = await remoteFileLanded(chatWorkspace.host, absolute, bytes);
    if (!landed.ok) {
      return {
        kind: 'failed',
        detail: `it did not land where the seat will look for it (${landed.detail})`,
      };
    }
    return { kind: 'ready', reference, facts };
  }, [chatWorkspace]);

  /** A standalone pasted path follows the attachment path. Server paths are
   * already beside the seat; Mac paths first cross the existing upload door.
   *
   * `flavour` names where the path came from, so a refusal card says which
   * pasteboard flavour was read and a fault can be told apart from a typo.
   * `quiet` is the sentence branch: a path FOUND inside prose was a guess this
   * app made rather than a paste the operator handed over whole, so one that
   * cannot be read is dropped instead of raising a card about a file he may
   * never have meant to attach. */
  const attachPastedPaths = useCallback((
    paths: string[],
    flavour: string,
    quiet = false,
    screenshots: ReadonlyMap<string, number> = new Map(),
  ) => {
    const ownerThreadId = threadId;
    /* THE MARK GOES UP IN THE SAME ACT AS THE PASTE, before the first await:
     * a path already beside the seat needs no upload and no mark, and
     * everything else is on its way from this instant. */
    queueDraftAttachments(ownerThreadId, paths.filter((path) => !isServerChatPath(path)).map((path) => {
      const shot = screenshots.get(path);
      return {
        key: path,
        label: shot === undefined ? chatPathName(path) : `Screenshot ${shot}`,
        thumb: thumbFor(path),
        kind: 'pending' as const,
      };
    }));
    void (async () => {
      for (const path of paths) {
        if (isServerChatPath(path)) {
          const reference: ChatReference = { kind: 'file', id: path, label: path };
          addReadyDraftAttachment(ownerThreadId, {
            key: path, label: chatPathName(path), thumb: null, kind: 'ready',
            reference, facts: { shot: null, local: null },
          });
          continue;
        }
        const operation = nextAttachmentOperation(ownerThreadId, path);
        if (!beginDraftAttachment(ownerThreadId, path, operation)) continue;
        let readable = false;
        let refusal = 'the path is outside the Mac paths SIMUX may read';
        /* The size is measured here, on the Mac, before the upload, so the
         * turn delivery can say a large file's size without pulling the
         * file back over the transport. */
        let bytes: number | undefined;
        try {
          const [home, temp] = await Promise.all([homeDir(), tempDir()]);
          if (isReadableMacChatPath(path, home, temp)) {
            const info = await stat(path);
            readable = info.isFile;
            if (readable && typeof info.size === 'number') bytes = info.size;
            if (!readable) refusal = 'the path is not a readable file';
          }
        } catch (err) {
          refusal = err instanceof Error ? err.message : String(err);
        }
        if (!readable) {
          finishDraftAttachment(ownerThreadId, path, operation, quiet
            ? { kind: 'removed' }
            : { kind: 'failed', detail: `${refusal}. The paste carried ${flavour}.` });
          continue;
        }
        const landed = await landLocalAttachment(
          path,
          { shot: screenshots.get(path) ?? null, local: path },
          { bytes },
        );
        finishDraftAttachment(ownerThreadId, path, operation, quiet && landed.kind === 'failed'
          ? { kind: 'removed' }
          : landed);
      }
      focusThread(ownerThreadId);
    })();
  }, [threadId, chatWorkspace, focusThread, queueDraftAttachments,
    addReadyDraftAttachment, beginDraftAttachment, finishDraftAttachment,
    landLocalAttachment, thumbFor]);

  /** A pasted PICTURE, which is a path this app has to make rather than one
   *  the copier wrote: the bytes are saved into the Mac's temp directory by
   *  the same command a terminal paste uses, and the saved path then walks the
   *  ordinary attachment road. */
  const attachPastedImage = useCallback((blob: Blob, mime: string) => {
    const ownerThreadId = threadId;
    /* A PICTURE HAS NO PATH YET, and the mark cannot wait for one: the save
     * itself takes a beat and that beat is exactly what he was staring at.
     * The row stands under a made up key until the saved path arrives and
     * walks the ordinary road. */
    const shot = reserveDraftScreenshot(ownerThreadId);
    const key = `picture:${shot}:${Date.now()}`;
    queueDraftAttachments(ownerThreadId, [{
      key, label: `Screenshot ${shot}`, thumb: null, kind: 'pending',
    }]);
    const operation = nextAttachmentOperation(ownerThreadId, key);
    if (!beginDraftAttachment(ownerThreadId, key, operation)) return;
    void savePastedImage(blob, mime).then(
      (path) => {
        if (!finishDraftAttachment(ownerThreadId, key, operation, { kind: 'removed' })) return;
        attachPastedPaths([path], `a ${mime} file item`, false, new Map([[path, shot]]));
      },
      (err) => {
        finishDraftAttachment(ownerThreadId, key, operation, {
          kind: 'failed', detail: pastedImageFailure(err),
        });
        focusThread(ownerThreadId);
      },
    );
  }, [threadId, attachPastedPaths, focusThread, reserveDraftScreenshot,
    queueDraftAttachments, beginDraftAttachment, finishDraftAttachment]);

  

  const onPaste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const data = event.clipboardData;
    const plan = planChatPaste(pasteFlavours(data));
    if (plan.kind === 'text') return;
    if (plan.kind === 'mixed') {
      /* His sentence stays his message; the path in it rides beside it. */
      attachPastedPaths(plan.paths, 'text/plain', true);
      return;
    }
    if (plan.kind === 'empty') {
      /* Not a paste worth ignoring: the page was handed a clipboard with
       * nothing on any flavour, which is the shape a stripped DataTransfer
       * has, and naming it is how the next round reads the engine. */
      reportFailure('Nothing was attached.',
        'The paste carried no text and no file on any pasteboard flavour.');
      return;
    }
    event.preventDefault();
    if (plan.kind === 'paths') {
      attachPastedPaths(plan.paths, plan.flavour);
      return;
    }
    if (plan.kind === 'fileWithoutPath') {
      reportFailure('Nothing was attached.',
        `The paste carried ${plan.flavour} and no path. Copy the file's path and paste that.`);
      focusEntry();
      return;
    }
    const image = clipboardImage(data);
    if (!image) {
      reportFailure('Nothing was attached.',
        `The paste named ${plan.flavour} the clipboard would not hand over.`);
      focusEntry();
      return;
    }
    attachPastedImage(image.blob, image.mime);
  }, [attachPastedPaths, attachPastedImage, focusEntry]);

  /** THE ONE UPLOAD ROAD every attach intake ends in: the native pick and
   *  both drop intakes. Each path is pushed into the workspace's own
   *  `uploads/` and becomes a reference chip carrying the relative path.
   *  Sequential on purpose - the uploads share one uplink - and every refusal
   *  is a sentence on the fault channel with the file's own name in it. */
  const uploadPaths = useCallback(async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;
    const ownerThreadId = threadId;
    queueDraftAttachments(ownerThreadId, paths.map((path) => ({
      key: path, label: chatPathName(path), thumb: thumbFor(path), kind: 'pending',
    })));
    try {
      for (const path of paths) {
        const operation = nextAttachmentOperation(ownerThreadId, path);
        if (!beginDraftAttachment(ownerThreadId, path, operation)) continue;
        const landed = await landLocalAttachment(path, { shot: null, local: path });
        finishDraftAttachment(ownerThreadId, path, operation, landed);
      }
    } finally {
      focusThread(ownerThreadId);
    }
  }, [threadId, chatWorkspace, focusThread, queueDraftAttachments,
    beginDraftAttachment, finishDraftAttachment, landLocalAttachment, thumbFor]);

  /** The attach door: a native pick, then the one upload road above. */
  const attachFiles = useCallback(() => {
    if (uploading) return;
    if (!chatWorkspace.cwd) {
      reportFailure('The attachment was not uploaded.',
        'This project names no control workspace to upload into.');
      return;
    }
    void (async () => {
      const picked = await openFileDialog({ multiple: true, title: 'Attach files to the message' })
        .catch(() => null);
      const paths = (Array.isArray(picked) ? picked : picked ? [picked] : [])
        .filter((p): p is string => typeof p === 'string');
      if (paths.length === 0) {
        focusEntry();
        return;
      }
      await uploadPaths(paths);
    })();
  }, [chatWorkspace, uploadPaths, focusEntry, uploading]);

  

  const attachDropped = useCallback((paths: string[], folders: string[]) => {
    for (const name of folders) {
      reportFailure(`${name} was not attached.`, FOLDER_DROP_SENTENCE);
    }
    if (paths.length === 0) return;
    if (!chatWorkspace.cwd) {
      reportFailure('The attachment was not uploaded.',
        'This project names no control workspace to upload into.');
      return;
    }
    void (async () => {
      const files: string[] = [];
      for (const path of paths) {
        let folder = false;
        try {
          folder = (await stat(path)).isDirectory;
        } catch {
          /* Not the app's to judge: the upload road refuses an unreadable
           * path in its own words, with the file's name. */
        }
        if (folder) {
          reportFailure(`${chatPathName(path)} was not attached.`, FOLDER_DROP_SENTENCE);
          continue;
        }
        files.push(path);
      }
      await uploadPaths(files);
    })();
  }, [chatWorkspace, uploadPaths]);

  /**
   * THE DROP DOOR AND ITS VEIL, on whichever surface holds this composer.
   *
   * The scope is the nearest `data-chat-drop-scope` ancestor: the attached
   * chat surface, or the detached window's own root, so a drop lands the same
   * on the thread, the composer or anywhere else over the chat. Two intakes
   * feed it (lib/chatDrop says why): the native registry under
   * {@link CHAT_DROP_KEY}, because a Tauri window's drag and drop never
   * becomes DOM events, and the DOM handlers for the browser harness. The
   * veil is rendered by the portal below INTO the scope, so its tokens
   * resolve from the chat's own register in both mounts.
   */
  const [dropScope, setDropScope] = useState<HTMLElement | null>(null);
  const [dropOver, setDropOver] = useState(false);
  useEffect(() => {
    const scope = rowRef.current?.closest(`[${CHAT_DROP_SCOPE_ATTR}]`);
    if (!(scope instanceof HTMLElement)) return undefined;
    setDropScope(scope);
    scope.setAttribute(DROP_KEY_ATTR, CHAT_DROP_KEY);
    const offNative = registerDropSurface({
      key: CHAT_DROP_KEY,
      kind: 'paths',
      onOver: setDropOver,
      onPaths: (paths) => attachDropped(paths, []),
    });
    /* The DOM intake counts enters against leaves, because a dragleave fires
     * on every child boundary and only the last one means the pointer left
     * the scope. */
    let depth = 0;
    const onEnter = (event: DragEvent): void => {
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault();
      depth += 1;
      setDropOver(true);
    };
    const onOverDom = (event: DragEvent): void => {
      if (!fileDrag(event.dataTransfer)) return;
      event.preventDefault();
    };
    const onLeave = (): void => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropOver(false);
    };
    const onDrop = (event: DragEvent): void => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      depth = 0;
      setDropOver(false);
      const plan = planDataDrop(event.dataTransfer);
      attachDropped(plan.paths, plan.folders);
    };
    scope.addEventListener('dragenter', onEnter);
    scope.addEventListener('dragover', onOverDom);
    scope.addEventListener('dragleave', onLeave);
    scope.addEventListener('drop', onDrop);
    return () => {
      offNative();
      scope.removeEventListener('dragenter', onEnter);
      scope.removeEventListener('dragover', onOverDom);
      scope.removeEventListener('dragleave', onLeave);
      scope.removeEventListener('drop', onDrop);
      if (scope.getAttribute(DROP_KEY_ATTR) === CHAT_DROP_KEY) scope.removeAttribute(DROP_KEY_ATTR);
      setDropOver(false);
      setDropScope((held) => (held === scope ? null : held));
    };
  }, [attachDropped]);

  

  const [holdWhy, setHoldWhy] = useState<{
    threadId: string;
    kind: 'uploading' | 'failed';
  } | null>(null);

  const send = useCallback(() => {
    if (disabledReason) return;
    

    if (pending.some((row) => row.kind === 'failed')) {
      if (draft.trim() !== '') setHoldWhy({ threadId, kind: 'failed' });
      return;
    }
    if (uploading) {
      if (draft.trim() !== '') setHoldWhy({ threadId, kind: 'uploading' });
      return;
    }
    const text = draft.trim();
    if (!text) return;
    

    /* PARSED AS A THREAD'S LINE, which changes one word: `auto` reaches
     * `chatModelCommand` and earns the console sentence there, rather than
     * the lane's refusal telling a thread to type the word in a lane it does
     * not have. lib/modelCommand's CommandSurface carries the reasoning. */
    const command = running ? null : parseModelCommand(text, 'chat');
    if (command) {
      const read = command.kind === 'refused' ? command : chatModelCommand(command, binding);
      if (read.kind === 'refused') {
        reportFailure('The command was not run.', read.sentence);
        return;
      }
      /* The typed command moves this thread's model or effort, both the
       * model door's business, so the loader breathes there. */
      onBind(normalizeProviderBinding({
        ...read.next,
        ...(command.kind !== 'refused' && command.model !== null
          ? { kind: 'seat', provider: 'seat' }
          : {}),
      }), 'model');
      clearDraft(threadId);
      focusEntry();
      return;
    }
    /* The acquisition decides (RUNLAWS): a refused send keeps the draft,
     * the references and the panel, because nothing was sent. */
    if (!onSend(text, references)) return;
    clearComposerDraft(threadId);
    setPanel(null);
    setHoldWhy(null);
    focusEntry();
  }, [running, disabledReason, draft, references, pending, uploading, onSend,
    clearDraft, clearComposerDraft, threadId, binding, onBind, focusEntry]);

  

  useEffect(() => {
    if (holdWhy?.kind !== 'uploading' || holdWhy.threadId !== threadId || uploading) return;
    setHoldWhy(null);
    if (pending.some((row) => row.kind === 'failed')) return;
    send();
  }, [holdWhy, threadId, uploading, pending, send]);

  /* Nothing is holding a send once the failure it was about is gone. */
  useEffect(() => {
    if (holdWhy?.threadId === threadId
      && holdWhy.kind === 'failed'
      && !pending.some((row) => row.kind === 'failed')) setHoldWhy(null);
  }, [holdWhy, threadId, pending]);

  /* WHAT THE TASK COMPOSER OPENS HOLDING. The live selection, read at the
   * gesture, and only when it lies inside this chat surface: a selection in
   * a doc pane beside the thread is not this thread's text. An empty answer
   * is the ordinary case and seeds nothing. */
  const selectionSeed = useCallback((): string => {
    const picked = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!picked || picked.isCollapsed || picked.rangeCount === 0) return '';
    const surface = rowRef.current?.closest('[data-chat-surface]') ?? null;
    const node = picked.anchorNode;
    if (!surface || !node || !surface.contains(node)) return '';
    return picked.toString().trim();
  }, []);

  const openTask = useCallback(() => {
    onCreateTask(selectionSeed());
  }, [onCreateTask, selectionSeed]);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && e.shiftKey && e.metaKey) {
      

      e.preventDefault();
      openTask();
      return;
    }
    if (e.key === 'Enter' && (!e.shiftKey || e.metaKey)) {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === 'Escape' && panel === null) {
      /* A live press bubbles to ProjectChat, which owns both the queue and
       * the interrupt. Popovers still spend the press in capture first. An
       * idle press keeps this composer's old blur and never edits the draft. */
      if (running) return;
      areaRef.current?.blur();
      return;
    }
    if (e.key === 'ArrowUp' && draft === '' && lastUserText) {
      e.preventDefault();
      setDraft(threadId, lastUserText);
      requestAnimationFrame(() => {
        const area = areaRef.current;
        if (area) area.setSelectionRange(area.value.length, area.value.length);
      });
    }
  }, [send, panel, draft, lastUserText, setDraft, threadId, openTask, running, onStop]);

  const mentionRows = panel?.kind === 'mention'
    ? project.agents
      .filter((a) => !a.archived)
      .filter((a) => {
        /* The list keeps the name it matches today and GAINS the locked name and the address, so a lane is found by
         * any of the three. */
        const fragment = panel.fragment.toLowerCase();
        const locked = namer.locked(a.workspace, projectHost(project));
        return a.name.toLowerCase().includes(fragment)
          || (locked !== null && locked.name.toLowerCase().includes(fragment))
          || a.workspace.toLowerCase().includes(fragment);
      })
    : [];
  const fileRows = panel?.kind === 'file' && recents.kind === 'files'
    ? recents.files.filter((f) => f.rel.toLowerCase().includes(panel.fragment.toLowerCase())).slice(0, 12)
    : [];

  /* ONE CLOCK FOR EVERY RESET ON THIS READ. The strip's inline 5H reset time
   * and its spent banner are views of the same meter epochs, so they tick
   * together and stop asking once neither reset is in the future. */
  const fiveResetAt = band.row?.resets['5h']?.at ?? null;
  const sevenResetAt = band.row?.resets['7d']?.at ?? null;
  const [stripNow, setStripNow] = useState(() => Date.now());
  useEffect(() => {
    const now = Date.now();
    setStripNow(now);
    if (![fiveResetAt, sevenResetAt].some((at) => at !== null && at * 1000 > now)) return undefined;
    const timer = setInterval(() => setStripNow(Date.now()), DOCK_CLOCK_MS);
    return () => clearInterval(timer);
  }, [fiveResetAt, sevenResetAt]);

  const meterRow = band.row;
  const meterFamily = meterRow?.family ?? 'claude';
  const spent = meterRow
    ? spentFor(meterFamily, meterRow.fiveHour, meterRow.sevenDay)
    : null;
  const spentAt = spent === 'weekly' ? sevenResetAt : spent === 'session' ? fiveResetAt : null;
  const meterWindows = band.read && meterRow
    ? windowsFor(meterFamily, spent).flatMap((key) => {
      const left = key === '5h' ? meterRow.fiveHour
        : key === '7d' ? meterRow.sevenDay
          : meterRow.fable;
      /* A scoped pool the meter did not report is no slot at all. The hard
       * windows remain named absences if another window made the row readable. */
      if (key === 'scoped:fable' && left === null) return [];
      const reset = key === '5h' && fiveResetAt !== null
        ? stripResetTime(fiveResetAt, stripNow)
        : null;
      return [meterWindowRow(key, left, reset, seatWindowFreshness(meterRow, key),
        seatWindowAge(meterRow, key), seatWindowNote(meterRow, key))];
    })
    : [];

  

  const bandStripRead: StripRead = {
    tip: null,
    ctx: contextRead ? {
      pct: percentText(context.remainingPercentage),
      color: toneVar(tone(context.remainingPercentage)),
      compactions: context.compactions > 0 ? context.compactions : null,
      tip: context.compactions > 0
        ? `context compacted ${context.compactions} x this session`
        : null,
    } : null,
    

    banner: spentAt !== null
      ? backText(spentAt, stripNow, spent === 'session' ? '5h' : '7d') : null,
    windows: meterWindows,
    absent: band.read && band.row ? null : 'no reading yet',
    

    reset: sevenResetAt !== null ? {
      form: 'time',
      text: resetText(sevenResetAt, stripNow),
      tip: null,
    } : null,
  };

  /* THE BAND AT THIS WIDTH. `bandStripRead` above is the whole reading; this is
   * what fits, and the two are never allowed to disagree about a value, only
   * about whether there is room to say it. `bandUnits` comes off the ladder
   * above. */
  const bandRead: StripRead = {
    ...bandStripRead,
    windows: bandStripRead.windows.filter((row) => (
      row.key === 'scoped:fable' ? bandUnits.fable
        : row.key === '7d' ? bandUnits.sevenDay
          : row.key === '5h' ? bandUnits.fiveHour
            : true
    )),
    reset: bandUnits.clock ? bandStripRead.reset : null,
  };
  const loopStrip = loopPill(loop, stripNow, onStopLoop);

  /* EVERYTHING THE ROW DRAWS, as one key. A change in any of it can change the
   * width the row needs, and none of it moves the row's BOX, so the observer
   * above would never fire for it. */
  const bandContent = JSON.stringify([
    bandDrops,
    project.name,
    doors.account?.word ?? null,
    doors.model?.word ?? null,
    doors.model?.effort ?? null,
    doors.model?.speed ?? null,
    bandRead,
    loop,
  ]);
  useEffect(() => { measureBand(); }, [measureBand, bandContent]);

  const stopControl = running ? (
    <button
      type="button"
      className={`mono ${css.send} ${css.sendStop}`}
      data-chat-stop=""
      data-chat-stopping={stopping ? '' : undefined}
      aria-label={stopping ? 'Stop requested' : 'Stop the run'}
      disabled={stopping}
      onClick={onStop}
    >
      {stopping ? 'STOPPING' : 'STOP'}
    </button>
  ) : null;

  return (
    <div className={css.composer} data-chat-composer="">
      {/* THE DROP VEIL rides the drop scope, not this composer: a drop may
        * land anywhere over the chat, so the invitation covers the same box.
        * The portal keeps the veil inside the scope's DOM, which is what
        * makes its tokens resolve from the chat's own register in the
        * detached window. `pointer-events: none` in its dress keeps the drag
        * events landing on the scope underneath it. It is written above the
        * card and lands outside it either way: a portal leaves this subtree,
        * so the card's own frosted box never becomes the veil's containing
        * block and the invitation still covers the whole chat. */}
      {dropOver && dropScope !== null && createPortal(
        <div className={css.dropVeil} data-chat-drop-veil="">
          <span className={`mono ${css.dropWord}`}>Drop to attach</span>
        </div>,
        dropScope,
      )}
      {/* THE CARD (SPEC section 6): one frosted sheet on both mounts, floating
        * on the footer's air. Everything the composer draws lives inside it;
        * the binding sheets alone stand outside, because `backdrop-filter`
        * makes the card a containing block and a `position: fixed` sheet
        * measured against the window would land stranded inside it. */}
      <div className={css.card} data-chat-card="">
      {disabledReason && (
        <div className={css.reasonLine} data-chat-reason="">
          <span>{disabledReason}</span>
          {onOpenSettings && (
            <button type="button" className={css.reasonDoor} data-reason-settings="" onClick={onOpenSettings}>
              SETTINGS
            </button>
          )}
        </div>
      )}
      {sendFault !== null && (
        /* FAULT 6's cure: a send the platform refused says itself here, in
         * the platform's own words, because the thread file may be the very
         * thing that could not be written. It stands until the next send is
         * accepted or the thread moves. */
        <div className={css.reasonLine} data-chat-fault="">
          <span>{sendFault}</span>
        </div>
      )}
      {holdWhy !== null && holdWhy.threadId === threadId && (
        <div className={css.reasonLine} data-chat-hold="">
          <span>
            {holdWhy.kind === 'uploading'
              ? 'Sending as soon as the upload finishes'
              : 'One attachment did not land. Take it off, or paste it again.'}
          </span>
        </div>
      )}
      {quietLine !== null && (
        <div className={css.reasonLine} data-chat-quiet="">
          <span>{quietLine}</span>
        </div>
      )}

      {(references.length > 0 || pending.length > 0) && (
        <div className={chip.refs} data-chat-refs="">
          {references.map((ref) => {
            const facts = attachments.find((attachment) => (
              attachment.kind === 'ready'
              && attachment.reference.kind === ref.kind
              && attachment.reference.id === ref.id
            ));
            const file = ref.kind === 'file';
            

            

            const label = file && facts?.kind === 'ready' && facts.facts.shot !== null
              ? `Screenshot ${facts.facts.shot}`
              : (file ? chatPathName(ref.label) : ref.label);
            const thumb = file && facts?.kind === 'ready' && facts.facts.local && fileCardKind(ref.id) === 'image'
              ? displayImageSrc(facts.facts.local)
              : null;
            return (
              <span
                key={`${ref.kind}:${ref.id}`}
                className={chip.refChip}
                data-ref-chip={ref.kind}
                data-chat-attachment={file ? '' : undefined}
                data-attachment-card={file ? '' : undefined}
                data-attachment-state={file ? 'ready' : undefined}
                data-tip={tip(file ? ref.id : undefined)}
              >
                {thumb !== null && (
                  <img className={chip.refChipThumb} data-attachment-thumb="" src={thumb} alt="" />
                )}
                <span className={chip.refChipLabel} data-attachment-label={file ? '' : undefined}>
                  {label}
                </span>
                <button
                  type="button"
                  className={chip.refChipDrop}
                  aria-label={`Remove reference ${label}`}
                  data-attachment-remove={file ? '' : undefined}
                  onClick={() => {
                    removeDraftReference(threadId, ref);
                    focusEntry();
                  }}
                >
                  ✕
                </button>
              </span>
            );
          })}
          {/* ON ITS WAY, OR REFUSED. Neither is a reference the message can
            * carry, so neither wears `data-ref-chip`, and the row is the only
            * place either fact is stated. */}
          {pending.map((row) => (
            <span
              key={row.key}
              className={row.kind === 'failed' ? `${chip.refChip} ${chip.refChipFailed}` : chip.refChip}
              data-attachment-card=""
              data-attachment-state={row.kind === 'failed' ? 'failed' : 'working'}
              data-attachment-pending={row.kind === 'failed' ? undefined : ''}
              data-attachment-failed={row.kind === 'failed' ? '' : undefined}
            >
              {row.thumb !== null && (
                <img className={chip.refChipThumb} data-attachment-thumb="" src={row.thumb} alt="" />
              )}
              {row.kind !== 'failed'
                ? <FlowSpinner />
                : <span className={chip.refChipWarn} aria-hidden="true">!</span>}
              <span className={chip.refChipLabel} data-attachment-label="">{row.label}</span>
              {row.kind === 'failed' && (
                <span className={chip.refChipWhy}>{row.detail}</span>
              )}
              <button
                type="button"
                className={chip.refChipDrop}
                aria-label={row.kind === 'failed'
                  ? `Dismiss ${row.label}`
                  : `Stop watching ${row.label}`}
                data-attachment-remove=""
                onClick={() => {
                  removeDraftAttachment(threadId, row.key);
                  focusEntry();
                }}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {
}
      <div className={`${cd.strip} ${css.band}`} data-chat-band="" data-band-drops={bandDrops}>
        <StatusStrip
          surface="chat"
          rowRef={bandRowRef}
          identity={{
            dot: threadStatus,
            plate: { kind: 'project', id: project.id },
            word: bandUnits.name ? project.name.toUpperCase() : '',
            tip: null,
          }}
          

          account={{ ...doors.account, pending: switching === 'account' }}
          model={bandUnits.model
            ? { ...doors.model, effortVisible: bandUnits.effort, pending: switching === 'model' }
            : null}
          read={bandRead}
          context={doors.context}
          loop={loopStrip}
          /* NO TRAILING INSTRUMENT. The row ends at the spacer (SPEC section
            * 6): CTX in the read block is the whole context reading, and the
            * exact token figure draws nowhere on either surface. */
        />
      </div>
      <div ref={rowRef} className={css.inputRow} data-chat-input-row="">
        {
}
        <button
          type="button"
          className={css.attach}
          data-chat-attach=""
          aria-label="Attach files"
          disabled={uploading}
          data-tip={tip(uploading
            ? 'Uploading to the control workspace'
            : 'Attach files · they upload into the control workspace and the message references them')}
          onClick={attachFiles}
        >
          +
        </button>
        <div className={css.field}>
          {/* While a run is live the entry remains an ordinary draft box.
            * Enter queues the next turn and STOP stays in its acting slot. */}
          <textarea
            ref={areaRef}
            className={css.entry}
            data-chat-entry=""
            /* The WORKING state stayed a first-class marker when the lock
             * died (the interaction canon: thinking is a UI state, and the
             * entry types through it): the attribute says the run is live,
             * it no longer disables anything. */
            data-chat-working={running ? '' : undefined}
            

            rows={1}
            placeholder={running || queueing ? 'Write another message to queue…' : 'Write a message…'}
            spellCheck={false}
            aria-label={`Message ${project.name}`}
            value={draft}
            onChange={(e) => commitDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onKeyUp={(event) => revealNativeCaret(event.currentTarget)}
            onPaste={onPaste}
          />
          {/* No drawn caret here (FAULT 7): the platform's own caret, at the
            * prototype's ink, is the one a chat box keeps. The console's
            * BlockCaret is the console's. */}
        </div>
        {hasQueueableText && stopControl}
        {queueing && hasQueueableText ? (
          <button
            type="button"
            className={`mono ${css.send}`}
            data-chat-queue=""
            aria-label="Queue message"
            disabled={disabledReason !== null}
            onClick={send}
          >
            QUEUE
          </button>
        ) : running ? stopControl : (
          <button
            type="button"
            className={`mono ${css.send}`}
            data-chat-send=""
            aria-label="Send"
            /* BOTH MOUNTS LOCK ON THE SAME CONDITION (SPEC section 6): an
             * empty draft rests SEND in the sheet's disabled dress, so the
             * clay fill only ever means "this will send". A real refusal (no
             * adapter, an upload in flight) disarms it the same way. A reply
             * in flight never reaches this branch: STOP stands in the slot
             * and Enter queues, the queue law's own door. */
            disabled={disabledReason !== null || draft.trim() === ''}
            onClick={send}
          >
            {/* The drawn 13px send triangle, in currentColor, exactly the
              * reference's strokes; the word beside it keeps the reference's
              * own case. */}
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
              <path d="M3 2.9 L14.2 8 L3 13.1 L4.7 8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              <path d="M4.7 8 H10.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span>Send</span>
          </button>
        )}
        {panel !== null && (
          <div className={css.completeMenu} data-chat-menu={panel.kind === 'mention' ? 'mention' : 'files'}>
            <div role="dialog" aria-label={panel.kind === 'mention' ? 'Mention an agent' : 'Reference a file'} className={cd.menuPanel}>
              <div className={cd.menuHead}>
                <span className={`mono ${cd.menuTitle}`}>
                  {panel.kind === 'mention' ? 'AGENTS' : 'CONTROL WORKSPACE'}
                </span>
                <button
                  type="button"
                  className={`${cd.taskClose} hit-target`}
                  aria-label="Close completion"
                  onClick={() => {
                    setPanel(null);
                    focusEntry();
                  }}
                >
                  ✕
                </button>
              </div>
              <div className={cd.menuList}>
                {panel.kind === 'mention' && mentionRows.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    className={css.completeRow}
                    data-mention-row={agent.id}
                    onClick={() => pickReference(
                      { kind: 'agent', id: agent.id, label: `@${namer.name(agent.workspace, agent.name, projectHost(project))}` },
                      panel.from,
                      panel.fragment,
                    )}
                  >
                    <span className={css.completeName}>{namer.name(agent.workspace, agent.name, projectHost(project))}</span>
                    {namer.locked(agent.workspace, projectHost(project)) === null
                      ? <span className={css.completeNote}>{agent.title}</span> : null}
                  </button>
                ))}
                {panel.kind === 'mention' && mentionRows.length === 0 && (
                  <div className={css.panelAbsent}>No agent matches</div>
                )}
                {panel.kind === 'file' && recents.kind === 'reading' && (
                  <div className={css.panelAbsent}>Reading the workspace</div>
                )}
                {panel.kind === 'file' && recents.kind === 'absent' && (
                  <div className={css.panelAbsent}>{recents.detail}</div>
                )}
                {panel.kind === 'file' && recents.kind === 'files' && fileRows.map((file) => (
                  <button
                    key={file.rel}
                    type="button"
                    className={css.completeRow}
                    data-file-row={file.rel}
                    onClick={() => pickReference(
                      { kind: 'file', id: file.rel, label: `#${file.rel}` },
                      panel.from,
                      panel.fragment,
                    )}
                  >
                    <span className={css.completeNote}>{file.rel}</span>
                  </button>
                ))}
                {panel.kind === 'file' && recents.kind === 'files' && fileRows.length === 0 && (
                  <div className={css.panelAbsent}>No file matches</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      </div>
      {/* THE BINDING SHEETS STAND OUTSIDE THE CARD. They are `position: fixed`
        * and measured against the window, and the card's backdrop-filter makes
        * it a containing block for fixed descendants: mounted inside it they
        * would land stranded at the card's own origin. */}
      {doors.sheets}
    </div>
  );
}
