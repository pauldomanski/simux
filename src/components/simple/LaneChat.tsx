

import { useSilkLooks } from '../../lib/silkLooks';
import {
  createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type WheelEvent as ReactWheelEvent,
} from 'react';
import { documentKey, type Agent, type Project } from '../../types/estate';
import { projectHost } from '../../lib/lanes';
import {
  heldLaneCodexSessions, heldLaneTranscript, laneTranscriptsBefore, laneWorkExtrasFor, useLaneWorkExtras,
} from '../../lib/laneWork';
import { threadRead } from '../../lib/laneThread';
import {
  laneChatRead, laneHeardRow, readLaneSessions, showChatTurns, showEarlierChat, useLaneChat, type LaneChatRead,
  type LaneTranscriptRef,
} from '../../lib/laneChatFollow';
import { clearSaidFocus, focusedTurn, useSaidFocus } from '../../lib/findSaid';
import {
  evalAnswer, joinedMessage, refusalLine, sayKey, stillWorkingFor, THINKING, waitingInTerminal, type ChatEvalAnswer,
  type ChatAnswered, type ChatEarlier, type ChatHeard, type ChatPicture, type ChatQueued, type ChatSay, type ChatTask,
  type ChatTurn, type ChatYou, type LaneChatModel,
} from '../../lib/laneChat';
import { plainLaneName, type LaneName } from './NowCard';
import { LaneStagePlate, LaneStageSeam, useLaneStageRoom, useLaneStageSide, type StageSide } from '../lanestage/LaneStage';
import { useChatLastGood } from '../../lib/chatLastGood';
import { isAntigravity } from '../../lib/chatRuntime';
import { useAgyPaused } from '../../lib/agyBridge';
import { showCodexChatTurns, showEarlierCodexChat, useCodexLaneChat } from '../../lib/codexChat';
import LaneSheet, { LANE_SHEET_WORDS } from '../lanestage/LaneSheet';
import LaneSplit from '../lanestage/LaneSplit';
import { stageFold, useStageBlank } from '../../lib/laneStage';
import { noteSplitDrawn } from '../../lib/laneStageSplit';
import { returnToChat } from '../../lib/chatHome';
import { chatPlaceKey, chatPlaceOf, keepChatPlace, type ChatPlace } from '../../lib/chatPlace';
import { DocPlaceScope } from '../../lib/framePlace';
import { useNextAsks } from '../../lib/useNextAsks';
import { dayTime, workedWords } from './chatTime';
import {
  chatEchoesFor, echoRowsUsed, settleChatEchoes, useChatEchoVersion, type ChatEcho,
} from '../../lib/chatEcho';
import { composerSendState, useQueuedMessages } from '../../lib/queuedMessages';
import { replyAttemptMark } from '../../lib/replyRetry';
import { isPublicEdition } from '../../lib/edition';
import { isTakenIn } from '../../lib/takenIn';
import { useRequestsView } from '../../lib/useLaneRequests';
import { matchBareUrl, parseInline, type Block, type Inline } from '../../lib/markdown';
import { chatDoorRuns, chatDoorTarget, isChatDoorPath } from '../../lib/chatDoors';
import { isFileOnlyMessage } from '../../lib/chatPaths';
import { fileName } from '../../lib/plainWords';
import { isImagePath } from '../../lib/pastedPill';
import { docKind, isWebUrl } from '../../lib/openTarget';
import { isClaudeStageLink } from '../../lib/claudeStage';
import { useTip } from '../../lib/tips';
import { openWebLink } from '../../lib/webLink';
import { loadDoc } from '../../lib/doc';
import { failureText, reportFailure } from '../../lib/alert';
import { useStore } from '../../store/useStore';
import { isAssistantSeat } from '../../lib/assistantSeat';
import { agentAsking } from '../../lib/attention';
import { isAssistantLane } from '../../lib/assistantLane';
import { laneNamesKey } from '../../lib/rosterKey';
import { launchMark } from '../../lib/mainThreadMeter';
import css from './LaneChat.module.css';
import ChatFindBar from './ChatFindBar';
import { closeChatFind, useChatFind } from '../../lib/chatFind';
import { overlayIsOpen } from '../../lib/shortcuts';
import MediaLightbox from '../media/MediaLightbox';
import type { MediaItem } from '../../lib/media';
import SendMark, { drawnMark, type YouMark } from './SendMark';
import { SEND_MARK_WORDS } from '../../lib/sendMarkWords';
import { NO_ANSWER_AFTER_MS, restByBoth, useLaneOwnWord, useNoAnswerYet, useOlderThan } from '../../lib/noAnswerYet';
import { paneOfPty, sendTyped } from '../composer/typedSend';
import { paneScan } from '../../lib/veil';
import SetGlyph from '../avatar/SetGlyph';
import { useLaneNames } from '../../lib/laneNames';
import LaneRequest from './RequestCard';
import { ChatNoteSlot, useChatNoteHere, useChatNoteView, withChatNote } from './ChatNoteSlot';
import { chatNoteSlot } from '../../lib/chatNote';
import TimelineBand from './TimelineBand';
import HairlineView from './HairlineView';
import { laneDay } from '../../lib/laneTimeline';
import type { RoadmapDoor } from '../../lib/roadmapSide';
import { planSlot, threadPlan } from '../../lib/laneRuns';
import { insertAtSlots, stoppedWords } from '../../lib/laneStop';
import { NO_STOPS, useLaneStops } from '../../store/laneStops';
import { hisPageSay } from '../../lib/pageChat';
import { detailsRowsOf } from '../../lib/detailsBlock';
import DetailsBlock, { CopyMessage } from '../details/DetailsBlock';
import { feedRows, laneRows, type AnswerRowRead } from '../../lib/answers';
import { stepBlock, stillWorking, turnNotes, type StepBlock } from '../../lib/turnSteps';
import TurnSteps, { TurnNoteSlot } from './TurnSteps';
import {
  noteSaysSeen, partBlocks, revealArrived, revealClaim, revealDrain, revealDrawn, revealLength, revealTotal, revealUpTo,
  RevealLexer, useRevealShown, useRevealTyping,
} from '../../lib/chatReveal';
import {
  anchorAgain, anchorDrift, anchorShift, AT_FOOT_PX, heldLineDrift, HIS_HAND_MS, moveView, readingAnchor, SCROLL_KEYS,
  UP_KEYS, type HeldLine, type ReadingAnchor,
} from '../../lib/chatScroll';
import { useHoldTwo } from './holdTwoLines';
import { PointTags } from '../media/PagePoints';
import { MachineLine } from './MachineLine';
import {
  handoffPlaces, newestHandoffs, useCrewPressed, useProjectChatHere, useProjectHandoffs, type Handoff,
} from '../../lib/projectChat';
import { CrewSide } from '../projectChat/CrewSide';
import { AgentsPanel, useColumnOpen } from '../projectChat/AgentsPanel';
import { crewSideStands, noteChatNarrow, useSideAsked } from '../../lib/projectChatPlace';
import { HandoffStack } from '../projectChat/HandoffCard';
import { ChatLineStack } from '../projectChat/ChatLines';
import { chatLinePlaces, projectChatLines, type ProjectChatLine } from '../../lib/projectChatLines';
import { useInboxSplit } from '../../lib/inboxSharesLive';
import { labClock, labDividerWords, switchPlaces, threadSwitches, useLabStore, type LabSwitch } from '../../lib/labSwitch';

/* A WEB ADDRESS IN THE LANE'S CHAT THAT HOLDS BRACKETS OF ITS OWN (browser build 1, step A6, 14 Oct 2026).
 *
 * The markdown reader (lib/markdown) already turns a bare http or https address into a link node, and it ends the
 * address at the first bracket, quote or space, handing a closing full stop, comma, colon, semicolon, question or
 * exclamation mark back to the prose. That is right for "(see https://example.com/a)" and wrong for
 * "https://example.com/wiki/Type_(design)", which it cuts at the opening bracket. The reader is shared with the project
 * chat, so it stays as it is; the lane chat joins the cut pieces back here, after the reader, and only when the bracket
 * that follows the address closes again before the address ends. A bracket that was opened outside the address and
 * closes right after it stays outside.
 *
 * It touches only a link the reader made from a bare address (its words are its address), never a link with words of
 * its own and never a code span, which is its own node and not text.
 */
const OPEN: Readonly<Record<string, string>> = { '(': ')', '[': ']' };
const SENTENCE_END = /[.,;:!?]$/;

/** How much of `tail` belongs to an address whose reader-cut end it follows: nothing unless it opens with a bracket, and
 *  then everything up to the last point where every bracket opened in it has closed. */
function bracketedTail(tail: string): string {
  if (tail === '' || !(tail[0] in OPEN)) return '';
  const stack: string[] = [];
  let whole = 0;
  for (let i = 0; i < tail.length; i += 1) {
    const c = tail[i];
    if (/[\s<>"'`]/.test(c)) break;
    if (c in OPEN) {
      stack.push(OPEN[c]);
    } else if (c === ')' || c === ']') {
      if (stack.pop() !== c) break;
    }
    if (stack.length === 0) whole = i + 1;
  }
  let joined = tail.slice(0, whole);
  /* The sentence's own mark at the very end goes back to the prose, as the reader does for a bare address. */
  while (joined.length > 0 && SENTENCE_END.test(joined)) joined = joined.slice(0, -1);
  return joined;
}

/** `body` with every bare address the reader cut at an opening bracket made whole again. Returns `body` itself when
 *  nothing needed joining. */
export function joinBracketedAddresses(body: readonly Inline[]): readonly Inline[] {
  let out: Inline[] | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const node = body[i];
    const next = body[i + 1];
    const bare = node.t === 'link' && node.v.length === 1 && node.v[0].t === 'text' && node.v[0].v === node.href;
    const extra = node.t === 'link' && bare && next !== undefined && next.t === 'text' ? bracketedTail(next.v) : '';
    if (node.t === 'link' && extra !== '' && next !== undefined && next.t === 'text') {
      out ??= body.slice(0, i);
      const href = node.href + extra;
      out.push({ t: 'link', v: [{ t: 'text', v: href }], href });
      const rest = next.v.slice(extra.length);
      if (rest !== '') out.push({ t: 'text', v: rest });
      i += 1;
    } else if (out !== null) {
      out.push(node);
    }
  }
  return out ?? body;
}

/* ------------------------------------------------------------------------------------------------
 * THE WORDS, written once
 * --------------------------------------------------------------------------------------------- */

/* The chat's times live in ./chatTime, beside the Now card that reads them too; they are said from here as before. */
export { clockWords, dayTime, workedWords } from './chatTime';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const CHAT_WORDS = {
  /** His turn's name, for a screen reader: the still draws no "You" line above his bubble. */
  you: 'You',
  backToChat: 'Back to the chat',
  waitingAnswer: 'Waiting for your answer in the terminal',
  waiting: 'The agent is waiting in the terminal',
  /** The recorded sign's spoken name: the second tick on "Read" (lib/takenIn). */
  takenIn: 'Taken in',
  /** The quiet mark on a reply he sent from his inbox, above the note's headline quoted. */
  fromInbox: 'From your inbox',
  /** The one quiet line over the lane's newest finished work of its own (lib/laneChat `latestUpdateOf`). */
  latestUpdate: 'Latest update',
  /** How an option of his eval answer is spoken: his tick or his cross. */
  passed: 'passed',
  failed: 'failed',
  /** The quiet count beside a row of two pictures or more. */
  pictures: (n: number) => `${n} pictures`,
  /** A message from another lane: who sent it to whom. */
  crossLanes: (from: string, to: string) => `${from} to ${to}`,
  

  crossFrom: (who: string) => `Cross-lane message from ${who}`,
  showAll: 'Show all',
  /** Under the lane's open question: "Press 1 or 2, or type your answer in the box below." */
  askFoot: (n: number) => {
    const keys = Array.from({ length: n }, (_v, i) => String(i + 1));
    const said = keys.length <= 1 ? keys.join('') : `${keys.slice(0, -1).join(', ')} or ${keys[keys.length - 1]}`;
    return `Press ${said}, or type your answer in the box below.`;
  },
  /** Under the question once he answered: "You answered 1 at 13:21." */
  answered: (chosen: number | null, at: number | null) => {
    const which = chosen === null ? 'You answered' : `You answered ${chosen}`;
    return at === null ? `${which}.` : `${which} at ${dayTime(at)}.`;
  },
  

  reading: 'Chat loading',
  /** Past {@link CHAT_LOAD_BOUND_MS} with no chat read: one plain line, and no door to the terminal (the header's key is
   *  the one door). */
  couldNotRead: 'The chat could not be read.',
  /** Under the last good history when the lane's newest read failed (lib/chatLastGood). */
  couldNotReadHeld: 'The newest messages could not be read just now.',
  /** The one quiet line above the oldest turn drawn: more can be read, or the rest is only in the terminal. */
  showEarlier: 'Show earlier',
  earlierInTerminal: 'Earlier messages are in the terminal',
  /** The pill that takes him back to the newest, once he has scrolled up and something new has come. */
  newMessages: (n: number) => plural(n, 'new message', 'new messages'),
  empty: 'Nothing has been said here yet. Send a message below to start.',
  

  emptyWorked: 'You have not written to this agent yet. It has been working on what it was given.',
  /** Under the line above the oldest turn when the thread draws nothing yet (no message of his among the turns read so
   *  far): never that line alone over a blank card (the journeys press of 25 Oct 2026, step 03). Not {@link empty}: more
   *  may still be read, so the chat does not say nothing was ever said. */
  emptyRecent: 'Nothing has been said here lately.',
  /** The one quiet line a run of code blocks in a reply is drawn as: "Code, 6 lines", "Code, 2 blocks, 14 lines". */
  code: (blocks: number, lines: number) => (blocks === 1
    ? `Code, ${plural(lines, 'line', 'lines')}`
    : `Code, ${blocks} blocks, ${plural(lines, 'line', 'lines')}`),
  copy: 'Copy',
  copied: 'Copied',
  showSteps: 'Show steps',
  hideSteps: 'Hide steps',
  /** THE ONE QUIET LINE A FINISHED RUN LEAVES IN THE CHAT, as the Hairline way draws it: "Worked 28 min". */
  worked: (ms: number) => `Worked ${workedWords(ms)}`,
  /** That line's name for a screen reader, with what one press does. */
  workedOpen: (words: string, n: number) => `${words}, ${plural(n, 'step', 'steps')}. Show them`,
  workedClose: (words: string, n: number) => `${words}, ${plural(n, 'step', 'steps')}. Hide them`,
  steps: (n: number) => plural(n, 'step', 'steps'),
  /** The line above the last five steps of a turn under way, when it took more. */
  earlier: (n: number) => `${plural(n, 'earlier step', 'earlier steps')}`,
  picture: (n: number, of: number) => (of === 1 ? 'Your picture' : `Your picture ${n} of ${of}`),
  openPicture: 'Open the picture',
  closePicture: 'Close the picture',
  /** A picture in the agent's reply with no words of its own. */
  agentPicture: 'Picture',
  /** While the picture's own file is read, and when it cannot be. */
  openingPicture: 'Opening the picture.',
  pictureFailed: 'This picture could not be opened.',
  /** A file the agent named, as its door is spoken. The one sheet comes up over the chat, never beside it (14 Oct 2026,
   *  dmux's ruling 4 on the artifact view: the spoken words follow the sheet). */
  openFile: (path: string) => `Open ${path} over the chat`,
  /** A file door whose page stands in this lane's sheet, as a screen reader hears it. */
  fileIsOpen: (path: string) => `${path}, open over the chat`,
  /** A Claude Design page or a Claude artifact the agent linked, as its door is spoken: since browser build 1 it opens
   *  in the lane's browser, in the sheet over the chat. */
  openOnStage: (link: string) => `Open ${link} in the browser`,
  stageLinkFailed: 'Could not open that page.',
  noDocRoom: 'There was nowhere to open that file.',
  tasks: (tasks: readonly ChatTask[]) => {
    const done = tasks.filter((t) => t.state === 'done').length;
    const doing = tasks.filter((t) => t.state === 'doing').length;
    return `${plural(tasks.length, 'task', 'tasks')} · ${done} done, ${doing} in progress, ${tasks.length - done - doing} open`;
  },
} as const;

/** The longest the new messages pill's glide to the newest may run before the chat reads where he is again. */
export const GLIDE_MS = 1_000;
/** How long a message of his find brought into view stays marked. */
export const FOUND_MARK_MS = 2_400;
/**
 * HOW LONG A CLAUDE LANE'S CHAT MAY LOAD before it says it could not be read: ninety seconds. Long enough for a handoff
 * (the old session ends, the new one starts and writes its first turn, the dock names its transcript, and the first read
 * answers); short enough that a chat that will never come does not spin for ever. It restarts whenever the transcript the
 * dock names changes, and a chat that reads clears it.
 */
export const CHAT_LOAD_BOUND_MS = 90_000;
let chatLoadBound = CHAT_LOAD_BOUND_MS;
/** A shorter bound for a test; null puts the named one back. */
export function setChatLoadBoundForTest(ms: number | null): void {
  chatLoadBound = ms ?? CHAT_LOAD_BOUND_MS;
}


export const LIVE_ROLL_MS = 240;
/** How long Thinking may stand under a send of his that the transcript has not carried yet, before it is let go: the
 *  lane may be down, and a line that says it thinks must not stand for ever. */
export const THINKING_AHEAD_MS = 20_000;


export const NOTES_IN_THE_CHAT: boolean = false;

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------------------------------------
 * WHERE THE WORDS COME FROM
 * --------------------------------------------------------------------------------------------- */

/** The transcript a lane's chat reads, and the ones the dock named for it before (newest first), as
 *  {@link useSimpleChatSource} resolves them: what the dock says now, else the last one it named, held past it. */
function chatTranscriptOf(
  host: string, lane: string, said: LaneTranscriptRef | null | undefined, claude: boolean,
): { ref: LaneTranscriptRef | null; before: LaneTranscriptRef[] | null } {
  const lastNamed = said ?? heldLaneTranscript(host, lane);
  const ref = claude && lastNamed ? lastNamed : null;
  const before = ref === null ? null : laneTranscriptsBefore(host, lane).filter((b) => b.transcript !== ref.transcript);
  return { ref, before };
}



export function laneChatHeldNow(project: Project, agent: Agent): boolean {
  const host = projectHost(project);
  const lane = agent.workspace;
  const { ref, before } = chatTranscriptOf(host, lane, laneWorkExtrasFor(host, lane)?.transcript, agent.runtime === 'Claude Code');
  return ref !== null && laneChatRead(host, ref, before).kind === 'ready';
}

export type SimpleChatSource =
  /** A lane with a chat, Claude or Codex: its chat, with `read` null while it loads (no transcript named yet, a silent
   *  dock, a transcript that cannot be read yet, a read that has not answered). */
  | { kind: 'chat'; read: LaneChatRead | null }
  /** A lane whose chat still could not be read past {@link CHAT_LOAD_BOUND_MS}. */
  | { kind: 'failed' }
  /** A lane with no chat by nature (a shell): its terminal, with no word over it. */
  | { kind: 'none' };



export function useSimpleChatSource(project: Project, agent: Agent): SimpleChatSource {
  const host = projectHost(project);
  const lane = agent.workspace;
  const extras = useLaneWorkExtras(host, lane);
  const claude = agent.runtime === 'Claude Code';
  const onCodex = agent.runtime === 'Codex';
  /* AN ANTIGRAVITY LANE reads through the same follower (lib/codexChat). */
  const onAgy = isAntigravity(agent.runtime);
  /* ONE THREAD ACROSS A SWITCH (lib/laneThread). A Claude lane reads its Codex sessions only when its own record, in the
   * block the dock already reads, names some; a lane that never moved names none and reads nothing more. */
  const recorded = claude ? extras?.codexSessions ?? heldLaneCodexSessions(host, lane) : null;
  const codex = useCodexLaneChat(host, lane, onCodex || onAgy || (recorded?.length ?? 0) > 0, recorded);
  

  const { ref, before } = chatTranscriptOf(host, lane, extras?.transcript, claude || onCodex);
  const read = useLaneChat(host, ref, before);
  const ready = read?.kind === 'ready';
  /* The lane's two runtimes as one read, once the one it is on has read. A lane on Codex finds its Claude session in the
   * transcript this Mac held (lib/heldChats keeps it past a restart); a lane this Mac never saw on Claude has none. */
  const codexRead = codex?.kind === 'chat' && codex.read?.kind === 'ready' ? codex.read : null;
  const claudeRead = read?.kind === 'ready' ? read : null;
  const joined = useMemo(() => {
    if (codexRead === null || claudeRead === null) return null;
    return threadRead(claude ? 'claude' : 'codex', claudeRead, codexRead);
  }, [claude, claudeRead, codexRead]);
  /* The bound restarts with the lane, with the transcript the dock names (a handoff names a new one) and whenever the
   * chat stops reading; a chat that reads clears it. */
  const named = ref === null ? '' : `${ref.configDir}|${ref.sessionId}|${ref.transcript}`;
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!claude || ready) return undefined;
    const timer = window.setTimeout(() => setLate(true), chatLoadBound);
    return () => window.clearTimeout(timer);
  }, [host, lane, named, claude, ready]);
  if ((onCodex || onAgy) && codex !== null) return joined !== null ? { kind: 'chat', read: joined } : codex;
  if (!claude) return { kind: 'none' };
  if (ready) return { kind: 'chat', read: joined ?? read };
  if (late) return { kind: 'failed' };
  return { kind: 'chat', read: read?.kind === 'reading' ? read : null };
}

/* ------------------------------------------------------------------------------------------------
 * MARKS, drawn as the frames draw them
 * --------------------------------------------------------------------------------------------- */

export function CheckIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.3l2.3 2.3 4.7-5" />
    </svg>
  );
}

/** "From your inbox": the inbox's own tray. */
function TrayIcon(): JSX.Element {
  return (
    <svg width="13" height="12" viewBox="0 0 13 12" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 6.8l1.7-4.6h7.6L12 6.8v3a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1z" />
      <path d="M1 6.8h3.2l.8 1.6h3l.8-1.6H12" />
    </svg>
  );
}

export function ChevIcon({ open }: { open?: boolean }): JSX.Element {
  return (
    <span className={cx(css.chev, open && css.chevOpen)} aria-hidden="true">
      <svg width="9" height="10" viewBox="0 0 9 10" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 1.5l3.5 3.5L3 8.5" />
      </svg>
    </span>
  );
}

export function TerminalIcon(): JSX.Element {
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="0.7" y="0.7" width="12.6" height="10.6" rx="1.6" />
      <path d="M3.5 4l2 2-2 2M7.5 8.2h3" />
    </svg>
  );
}

/** The new messages pill's arrow, pointing down to the newest. */
function DownIcon(): JSX.Element {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 1.5v9M1.5 7l3.5 3.5L8.5 7" />
    </svg>
  );
}

export function BackIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7.5 2L3.5 6l4 4" />
    </svg>
  );
}

function Dot({ small }: { small?: boolean }): JSX.Element {
  return <i className={cx(css.dot, small && css.dotSmall)} aria-hidden="true" />;
}

/* ------------------------------------------------------------------------------------------------
 * MARKS AND SMALL PARTS
 * --------------------------------------------------------------------------------------------- */

/** How many lines a block of code holds; a closing line break is not a line. */
export function codeLines(text: string): number {
  return text.replace(/\n+$/, '').split('\n').length;
}

/** One Copy key, inside an opened block only: it puts the block's own text on the clipboard and says so briefly. */
function CopyKey({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1_600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(() => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard?.writeText) return;
    clipboard.writeText(text).then(() => setCopied(true), () => undefined);
  }, [text]);
  return (
    <button type="button" className={cx(css.key, css.copyKey)} data-lane-chat-copy="" onClick={copy}>
      {copied ? CHAT_WORDS.copied : CHAT_WORDS.copy}
    </button>
  );
}



function CodeRun({ texts }: { texts: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const lines = texts.reduce((sum, text) => sum + codeLines(text), 0);
  return (
    <div className={css.codeRun} data-lane-chat-code-run={String(texts.length)}>
      <button
        type="button"
        className={css.codeLine}
        data-lane-chat-code={open ? 'open' : 'shut'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevIcon open={open} />
        <span>{CHAT_WORDS.code(texts.length, lines)}</span>
      </button>
      {open && texts.map((text, i) => (
        <div key={i} className={css.codeBlock} data-lane-chat-code-block="">
          <pre className={css.code}><code>{text}</code></pre>
          <CopyKey text={text} />
        </div>
      ))}
    </div>
  );
}



interface ChatOpeners {
  openPicture: (picture: ChatPicture) => void;
  openFile: (path: string) => void;
  /** A web address, opened by the one web link rule for THIS lane (lib/webLink `openWebLink` with the lane's id). */
  openLink: (url: string) => Promise<void>;
}

const ChatOpenersContext = createContext<ChatOpeners | null>(null);



const ChatWebLinkContext = createContext<((url: string) => Promise<void>) | null>(null);
/** WHAT THE FIND BAR LOOKS FOR in this chat, or '' with the bar closed (./ChatFindBar): a folded reply whose hidden
 *  words hold a match opens while it is looked for, so no match is ever behind "Show the rest". */
const ChatFindQueryContext = createContext('');



interface StageDoor {
  openKey: string;
  keyOf: (path: string) => string | null;
}

const StageDoorContext = createContext<StageDoor | null>(null);

/** Does this door lead to the page on the stage? Every door that does reads as open, whichever door opened it. */
function useDoorOpen(path: string): boolean {
  const door = useContext(StageDoorContext);
  return door !== null && door.keyOf(path) === door.openKey;
}

/** A path the document pane can draw, named whole in the agent's words: a door. Anything else stays words. */
function isPaneDoor(path: string): boolean {
  return isChatDoorPath(path) && docKind(path) !== null;
}

/** A picture's address in the agent's markdown that the chat can open itself: its own bytes, or a file on the lane. */
const PICTURE_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

function agentPicture(src: string, alt: string): ChatPicture | null {
  const at = src.trim();
  const words = alt.trim();
  if (PICTURE_DATA.test(at)) return { key: `md:${at.slice(0, 64)}`, src: at, ...(words ? { alt: words } : {}) };
  if ((at.startsWith('/') && !at.startsWith('//')) || at.startsWith('~/')) {
    return { key: `md:${at}`, src: '', path: at, ...(words ? { alt: words } : {}) };
  }
  return null;
}

function FileIcon(): JSX.Element {
  return (
    <svg className={css.doorGlyph} width="10" height="12" viewBox="0 0 10 12" fill="none" stroke="currentColor"
      strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.2 1h4.9L8.8 3.7V11H1.2z" />
      <path d="M5.9 1v2.9h2.9" />
    </svg>
  );
}

function PictureIcon(): JSX.Element {
  return (
    <svg className={css.doorGlyph} width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor"
      strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
      <rect x="0.8" y="0.8" width="10.4" height="9.4" rx="1.4" />
      <path d="M1.2 8.4l3-3 2.2 2.2 1.6-1.6 2.8 2.8" />
    </svg>
  );
}



function FileDoor({ path, code, onOpen }: { path: string; code?: boolean; onOpen: (path: string) => void }) {
  const open = useDoorOpen(path);
  return (
    <button
      type="button"
      className={cx(css.door, code && css.doorCode)}
      data-lane-chat-door={path}
      data-lane-chat-door-open={open ? '' : undefined}
      aria-label={open ? CHAT_WORDS.fileIsOpen(path) : CHAT_WORDS.openFile(path)}
      onClick={(event) => { event.stopPropagation(); onOpen(path); }}
    >
      <FileIcon />
      <span>{path}</span>
    </button>
  );
}

/** The first prototype's page mark, the one its delivery door wears (passed 16 Oct 2026 at 09:50Z). */
function PageGlyph(): JSX.Element {
  return (
    <svg className={css.doorPageGlyph} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d="M7 3.75h7.5L19 8.25v12H7z M14.25 3.75V8.5H19" />
      <path d="M9.75 12.5h6.5M9.75 15.5h6.5" />
    </svg>
  );
}

/** A link whose address is a path the document pane can draw: the same door, its own words kept as its words.
 *
 *  A REPLY'S DELIVERY IS A BUTTON (the first prototype's chat, passed 16 Oct 2026 at 09:50Z; BRIEF-LOOK difference 4):
 *  a link that stands alone as its own paragraph ("Open the roadmap") is the page the lane hands him, and it draws as
 *  the first prototype's door, `button`: the field's quiet fill and hairline, 32 high, the page mark and the link's own
 *  words in the prose face at 550. Open, its edge takes the clay, as an open door's underline does. A link inside a
 *  sentence stays the underlined door in its sentence. */
function LinkDoor({ href, body, onOpen, button = false }: {
  href: string; body: readonly Inline[]; onOpen: (path: string) => void; button?: boolean;
}) {
  const open = useDoorOpen(href);
  return (
    <button
      type="button"
      className={cx(css.door, button && css.doorButton)}
      data-lane-chat-door={href}
      data-lane-chat-door-open={open ? '' : undefined}
      data-lane-chat-door-button={button ? '' : undefined}
      aria-label={open ? CHAT_WORDS.fileIsOpen(href) : CHAT_WORDS.openFile(href)}
      onClick={(event) => { event.stopPropagation(); onOpen(href); }}
    >
      {button ? <PageGlyph /> : <FileIcon />}
      <span>
        <ChatOpenersContext.Provider value={null}>
          <ChatWebLinkContext.Provider value={null}><Inlines body={body} /></ChatWebLinkContext.Provider>
        </ChatOpenersContext.Provider>
      </span>
    </button>
  );
}

/** A paragraph that is one link to a page the document pane can draw and nothing else: the reply's delivery. */
function loneLinkDoor(body: readonly Inline[]): { href: string; body: readonly Inline[] } | null {
  const nodes = body.filter((node) => !(node.t === 'text' && node.v.trim() === ''));
  const only = nodes.length === 1 ? nodes[0] : undefined;
  if (only === undefined || only.t !== 'link') return null;
  const href = only.href.trim();
  return isPaneDoor(href) ? { href, body: only.v } : null;
}

/** The delivery door in the agent's words; anywhere else (no openers) the paragraph draws as it always did. */
function DeliveryDoor({ href, body, whole }: { href: string; body: readonly Inline[]; whole: readonly Inline[] }): JSX.Element {
  const openers = useContext(ChatOpenersContext);
  if (openers === null) return <Inlines body={whole} />;
  return <LinkDoor href={href} body={body} onOpen={openers.openFile} button />;
}



function WebLinkDoor({ href, body, stage, onOpen }: {
  href: string;
  body: readonly Inline[];
  stage: boolean;
  onOpen: (url: string) => Promise<void>;
}) {
  const tip = useTip();
  return (
    <button
      type="button"
      className={cx(css.door, css.webLink)}
      data-lane-chat-stage-door={stage ? href : undefined}
      data-lane-chat-web-door={stage ? undefined : href}
      data-tip={tip(href)}
      aria-label={CHAT_WORDS.openOnStage(href)}
      onClick={(event) => {
        event.stopPropagation();
        void onOpen(href).catch((err: unknown) => reportFailure(CHAT_WORDS.stageLinkFailed, failureText(err)));
      }}
    >
      <span>
        <ChatOpenersContext.Provider value={null}>
          <ChatWebLinkContext.Provider value={null}><Inlines body={body} /></ChatWebLinkContext.Provider>
        </ChatOpenersContext.Provider>
      </span>
    </button>
  );
}

/** One run of the agent's words, its paths drawn as doors. */
function DoorText({ text, openers }: { text: string; openers: ChatOpeners }): JSX.Element {
  const runs = useMemo(() => chatDoorRuns(text), [text]);
  return (
    <>
      {runs.map((run, i) => (run.kind === 'path' && isPaneDoor(run.path)
        ? <FileDoor key={i} path={run.path} onOpen={openers.openFile} />
        : <span key={i}>{run.kind === 'path' ? run.path : run.text}</span>))}
    </>
  );
}

/** Inline runs as the prose draws them. A long command stays in its sentence and wraps there: a key in the middle of a
 *  sentence, over a run of code under it, made two keys in a row (still 4, left half). In the agent's words a path is a
 *  door and a picture opens full size. */
function Inlines({ body }: { body: readonly Inline[] }): JSX.Element {
  const openers = useContext(ChatOpenersContext);
   
  const hisLink = useContext(ChatWebLinkContext);
  /* An address the reader cut at its own bracket is made whole again, wherever an address is a door. */
  const shown = useMemo(() => (openers === null && hisLink === null ? body : joinBracketedAddresses(body)), [openers, hisLink, body]);
  return (
    <>
      {shown.map((node, i) => {
        switch (node.t) {
          case 'text': return openers === null ? <span key={i}>{node.v}</span> : <DoorText key={i} text={node.v} openers={openers} />;
          case 'code':
            if (openers !== null && isPaneDoor(node.v.trim())) {
              return <FileDoor key={i} path={node.v.trim()} code onOpen={openers.openFile} />;
            }
            return <code key={i} className={css.inlineCode}>{node.v}</code>;
          case 'strong': return <strong key={i}><Inlines body={node.v} /></strong>;
          case 'em': return <em key={i}><Inlines body={node.v} /></em>;
          case 'strike': return <s key={i}><Inlines body={node.v} /></s>;
          case 'link': {
            /* A link whose address is a path the document pane can draw opens it, as the project chat's links do; its
             * own words stay its words, drawn plainly inside the door. Any other web address is a link that opens in
             * the lane's project's browser (browser build 1, step A6), a claude.ai page too. */
            const href = node.href.trim();
            if (openers !== null && isPaneDoor(href)) {
              return <LinkDoor key={i} href={href} body={node.v} onOpen={openers.openFile} />;
            }
            if (openers !== null && isWebUrl(href)) {
              return <WebLinkDoor key={i} href={href} body={node.v} stage={isClaudeStageLink(href)} onOpen={openers.openLink} />;
            }
            /* A WEB ADDRESS HE WROTE (ChatWebLinkContext): the same door, opened by the same rule for this lane. */
            if (openers === null && hisLink !== null && isWebUrl(href)) {
              return <WebLinkDoor key={i} href={href} body={node.v} stage={isClaudeStageLink(href)} onOpen={hisLink} />;
            }
            return <span key={i} className={css.link} data-lane-chat-link=""><Inlines body={node.v} /></span>;
          }
          case 'image': {
            const picture = openers === null ? null : agentPicture(node.src, node.alt);
            if (picture === null || openers === null) return <span key={i}>{node.alt}</span>;
            const words = picture.alt ?? CHAT_WORDS.agentPicture;
            return (
              <button
                key={i}
                type="button"
                className={css.door}
                data-lane-chat-picture-door=""
                aria-label={`${CHAT_WORDS.openPicture}: ${words}`}
                onClick={(event) => { event.stopPropagation(); focusPressed(event); openers.openPicture(picture); }}
              >
                <PictureIcon />
                <span>{words}</span>
              </button>
            );
          }
          default: return null;
        }
      })}
    </>
  );
}

/** One block of markdown as the prose draws it (a run of code is drawn by {@link Blocks}, never here). */
function MarkdownBlockView({ block }: { block: Exclude<Block, { t: 'code' }> }): JSX.Element | null {
  switch (block.t) {
    case 'heading': return <p className={css.mdHeading}><Inlines body={block.body} /></p>;
    case 'para': {
      const delivery = loneLinkDoor(block.body);
      if (delivery !== null) {
        return (
          <p className={cx(css.para, css.doorPara)} data-lane-chat-delivery="">
            <DeliveryDoor href={delivery.href} body={delivery.body} whole={block.body} />
          </p>
        );
      }
      return <p className={css.para}><Inlines body={block.body} /></p>;
    }
    case 'list': {
      const items = block.items.map((item, j) => (
        <li key={j} className={css.item}>
          <Inlines body={item.body} />
          {item.children.length > 0 && <Blocks blocks={item.children} />}
        </li>
      ));
      return block.ordered ? <ol className={css.list}>{items}</ol> : <ul className={css.list}>{items}</ul>;
    }
    case 'quote': return <blockquote className={css.quote}><Blocks blocks={block.body} /></blockquote>;
    case 'table':
      /* Each column keeps the alignment its separator row declared ("---:" for numbers), in tabular digits, under a
       * header in the chat's own mono label (still 3). */
      return (
        <div className={css.tableWrap}>
          <table className={css.table}>
            <thead>
              <tr>{block.head.map((cell, c) => <th key={c} className={css.label} data-align={block.aligns[c] ?? undefined}><Inlines body={cell} /></th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>{row.map((cell, c) => <td key={c} data-align={block.aligns[c] ?? undefined}><Inlines body={cell} /></td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule': return <hr className={css.rule} />;
    default: return null;
  }
}

/** A block drawn once is not drawn again while its block stands: a reply being written onto the screen hands the same
 *  block for every paragraph already whole (lib/chatReveal `RevealLexer`), so a frame draws only the one being written. */
const MarkdownBlock = memo(MarkdownBlockView);



function Blocks({ blocks }: { blocks: readonly Block[] }): JSX.Element {
  const drawn: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const rows = detailsRowsOf(block);
    if (rows !== null) {
      drawn.push(<DetailsBlock key={i} rows={rows} />);
      continue;
    }
    if (block.t !== 'code') {
      drawn.push(<MarkdownBlock key={i} block={block} />);
      continue;
    }
    const run: string[] = [];
    let j = i;
    for (; j < blocks.length; j += 1) {
      const next = blocks[j];
      if (next.t !== 'code' || detailsRowsOf(next) !== null) break;
      run.push(next.text);
    }
    drawn.push(<CodeRun key={i} texts={run} />);
    i = j - 1;
  }
  return <>{drawn}</>;
}




 
export type HisBlock =
  | { t: 'para'; lines: Inline[][] }
  | { t: 'list'; ordered: boolean; start: number; items: Inline[][] };

const HIS_LIST = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HIS_RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const HIS_FENCE = /^\s*(```|~~~)/;



export function hisLine(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    const ticks = /^`+/.exec(rest);
    if (ticks) {
      const end = rest.indexOf(ticks[0], ticks[0].length);
      const take = end > 0 ? end + ticks[0].length : ticks[0].length;
      out += rest.slice(0, take);
      i += take;
      continue;
    }
    const address = matchBareUrl(rest);
    if (address) {
      out += rest.slice(0, address.length);
      i += address.length;
      continue;
    }
    const c = rest[0];
    if ((c === '*' || c === '_') && rest[1] === c) {
      out += c + c;
      i += 2;
      continue;
    }
    if (c === '*' || c === '_' || c === '~' || c === '\\' || (c === '!' && rest[1] === '[')) out += '\\';
    out += c;
    i += 1;
  }
  return out;
}

/**
 * HIS MESSAGE AS BLOCKS: his paragraphs keep his own line breaks, and a run of list lines is a list. Nothing else opens
 * a block (no heading, quote, table, rule or code block), so a stray mark in his typing is drawn as he typed it. Inside
 * a fence he typed, the lines are drawn as typed too, fences included.
 */
export function hisBlocks(text: string): HisBlock[] {
  if (isFileOnlyMessage(text)) return [{ t: 'para', lines: [[{ t: 'text', v: fileName(text) }]] }];
  const out: HisBlock[] = [];
  let para: Inline[][] = [];
  let list: { ordered: boolean; start: number; items: Inline[][] } | null = null;
  let fenced = false;
  const flushPara = () => { if (para.length > 0) out.push({ t: 'para', lines: para }); para = []; };
  const flushList = () => { if (list !== null) out.push({ t: 'list', ...list }); list = null; };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (fenced || HIS_FENCE.test(line)) {
      if (HIS_FENCE.test(line)) fenced = !fenced;
      flushList();
      para.push([{ t: 'text', v: line }]);
      continue;
    }
    if (line.trim() === '') {
      flushPara();
      flushList();
      continue;
    }
    const item = HIS_RULE.test(line) ? null : HIS_LIST.exec(line);
    if (item !== null) {
      flushPara();
      const ordered = /^\d/.test(item[1]);
      if (list !== null && list.ordered !== ordered) flushList();
      if (list === null) list = { ordered, start: ordered ? Number.parseInt(item[1], 10) : 1, items: [] };
      list.items.push(parseInline(hisLine(item[2])));
      continue;
    }
    flushList();
    para.push(parseInline(hisLine(line.trimEnd())));
  }
  flushPara();
  flushList();
  return out;
}



function HisWords({ text }: { text: string }) {
  const blocks = useMemo(() => hisBlocks(text), [text]);
  const onCopy = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const drawn = event.currentTarget.textContent ?? '';
    const chosen = window.getSelection()?.toString() ?? '';
    if (chosen.trim() === '' || chosen.replace(/\s+/g, '') !== drawn.replace(/\s+/g, '')) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  }, [text]);
  return (
    <ChatOpenersContext.Provider value={null}>
      <div className={css.msg} data-lane-chat-words="" onCopy={onCopy}>
        {blocks.map((block, i) => {
          if (block.t === 'para') {
            return (
              <p key={i} className={css.hisPara}>
                {block.lines.map((line, j) => (
                  <Fragment key={j}>{j > 0 && <br />}<Inlines body={line} /></Fragment>
                ))}
              </p>
            );
          }
          const items = block.items.map((item, j) => (
            <li key={j} className={css.item}><Inlines body={item} /></li>
          ));
          return block.ordered
            ? <ol key={i} className={css.list} start={block.start}>{items}</ol>
            : <ul key={i} className={css.list}>{items}</ul>;
        })}
      </div>
    </ChatOpenersContext.Provider>
  );
}

/* ------------------------------------------------------------------------------------------------
 * THE TURNS
 * --------------------------------------------------------------------------------------------- */



const ChatNamesContext = createContext(true);



const NewestYouContext = createContext<string | null | undefined>(undefined);

/** The spoken label of an agent's turn when its name is not drawn: the section reads as a group named for the agent. */
function agentGroup(who: string, drawn: boolean): { role?: 'group'; 'aria-label'?: string } {
  return drawn ? {} : { role: 'group', 'aria-label': who };
}

/** The lane's label over a run of its messages (chat frame 1b: the lane's name alone; each message carries its own time).
 *  `label` is a word that is not the agent's name ("Latest update"), drawn in every chat. */
function Eyebrow({ who, label = false }: { who: string; label?: boolean }) {
  const names = useContext(ChatNamesContext);
  if (!names && !label) return null;
  return <div className={css.eyebrow} data-lane-chat-eyebrow="">{who}</div>;
}

/** THE ROOM A STEPPED ASIDE LINE KEEPS (task 315): the lane's name row and its working line's row as boxes only, hidden
 *  and out of the reading order, with none of the agent row's marks, so the thread draws nothing while the header holds
 *  the live line (Look A) and its height still does not change when the seat goes to working. */
function HeldRoom({ who, children }: { who: string; children: ReactNode }): JSX.Element {
  /* The name row's box only where the name row is drawn (`ChatNamesContext`), so the room matches the turn it holds. */
  const names = useContext(ChatNamesContext);
  return (
    <section className={css.agent} data-lane-chat-room="" aria-hidden="true" style={{ visibility: 'hidden' }}>
      {names && <div className={css.eyebrow}>{who}</div>}
      {children}
    </section>
  );
}

/** Where a message of his stands (flow audit of 6 Oct 2026, section 4): the mark's own component says it, and never
 *  "Not sent" (components/simple/SendMark, the steward's accepted cure of 7 Oct 2026). */
export type { YouMark };

/** A tick in a filled round, or a cross in a hairline round, as 1b draws his verdict on each option. */
function VerdictMark({ verdict }: { verdict: 'Pass' | 'Fail' }): JSX.Element {
  return (
    <span className={cx(css.evalMark, verdict === 'Pass' ? css.evalYes : css.evalNo)} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round">
        {verdict === 'Pass' ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M7 7l10 10M17 7L7 17" />}
      </svg>
    </span>
  );
}



function EvalAnswerCard({ answer, headline }: { answer: ChatEvalAnswer; headline: string | null }): JSX.Element {
  return (
    <div className={css.evalCard} data-lane-chat-eval="">
      <div className={css.evalHead} data-lane-chat-eval-head="">
        <SetGlyph name="top-inbox" size={13} className={css.evalHeadGlyph} />
        <span>{headline ?? CHAT_WORDS.fromInbox}</span>
      </div>
      <ul className={css.evalRows}>
        {answer.rows.map((row) => (
          <li
            key={row.id}
            className={cx(css.evalRow, row.verdict === 'Pass' ? css.evalRowYes : css.evalRowNo)}
            data-lane-chat-eval-row={row.verdict === 'Pass' ? 'pass' : 'fail'}
            aria-label={`${row.name}, ${row.verdict === 'Pass' ? CHAT_WORDS.passed : CHAT_WORDS.failed}`}
          >
            <VerdictMark verdict={row.verdict} />
            <span className={css.evalName}>{row.name}</span>
            {row.note !== '' && <span className={css.evalNote}>{row.note}</span>}
          </li>
        ))}
      </ul>
      {answer.words !== '' && <p className={css.evalWords} data-lane-chat-eval-words="">{answer.words}</p>}
    </div>
  );
}



function You({ text, at, mark, recorded, echo, images = [], replyTo = null, note = null, onOpenPicture, send = null, sendAgain = null, anchor, newest = true }: {
  text: string; at: number | null; mark: YouMark; recorded: boolean; echo?: 'echo' | 'queued';
  images?: readonly ChatPicture[]; replyTo?: string | null; note?: string | null;
  onOpenPicture?: (picture: ChatPicture) => void;
  /** The road a send of his left on, while the transcript has no turn for it: its mark's reason and one press. */
  send?: ChatEcho['send'];
  /** On "No answer yet": his one press to send these same words again (./SendMark). */
  sendAgain?: (() => void) | null;
  /** The key his place in the chat is found by again (lib/chatScroll `readingAnchor`): his turn's, when it has one. */
  anchor?: string;
  /** His newest message (`NewestYouContext`): an older one the lane read draws no mark. Absent counts as newest. */
  newest?: boolean;
}) {
  const tip = useTip();
  const inbox = replyTo !== null || note !== null;
  /* AN OLDER MESSAGE THE LANE READ CARRIES NO MARK (polish pass change 1): its time and its Read are in the bubble's tip
   * when he points at it, as they are in the turn's spoken label. */
  const quiet = !newest && drawnMark(mark) === 'read';
  

  const said = useMemo(() => hisPageSay(text), [text]);
  const words = images.length > 0 && isFileOnlyMessage(said.words) && isImagePath(said.words) ? '' : said.words;
  /* HIS EVAL ANSWER IS ITS OWN CARD (chat frame 1b, "Faces for Assistant"): an inbox reply whose words are verdict lines. */
  const answer = useMemo(() => (inbox && images.length === 0 ? evalAnswer(text) : null), [inbox, images.length, text]);
  return (
    <section
      className={css.you}
      data-lane-chat-you={echo ?? ''}
      data-lane-chat-held={mark === 'held' ? '' : undefined}
      data-lane-chat-key={anchor}
      role="group"
      aria-label={at === null ? CHAT_WORDS.you : `${CHAT_WORDS.you} · ${dayTime(at)}`}
    >
      <div
        className={cx(css.bubble, images.length > 0 && css.bubblePictures, answer !== null && css.evalAnswer)}
        data-lane-chat-bubble=""
        data-tip={tip(quiet && at !== null ? `${dayTime(at)} · ${SEND_MARK_WORDS.read}` : undefined)}
      >
        {inbox && answer === null && (
          <div className={cx(css.label, css.origin)} data-lane-chat-origin="">
            <TrayIcon />
            {CHAT_WORDS.fromInbox}
          </div>
        )}
        {inbox && answer === null && replyTo !== null && <div className={css.replyQuote} data-lane-chat-quote="">{replyTo}</div>}
        {answer !== null && <EvalAnswerCard answer={answer} headline={replyTo} />}
        {images.length > 0 && (
          <div className={css.pictures} data-lane-chat-pictures={String(images.length)}>
            {images.map((picture, i) => (
              <button
                key={picture.key}
                type="button"
                className={css.pictureKey}
                aria-label={`${CHAT_WORDS.openPicture}: ${CHAT_WORDS.picture(i + 1, images.length)}`}
                data-lane-chat-picture=""
                onClick={(event) => { focusPressed(event); onOpenPicture?.(picture); }}
              >
                <img className={css.picture} decoding="async" src={picture.src} alt={CHAT_WORDS.picture(i + 1, images.length)} draggable={false} />
              </button>
            ))}
            {images.length > 1 && (
              <span className={cx(css.label, css.pictureCount)} data-lane-chat-count="">{CHAT_WORDS.pictures(images.length)}</span>
            )}
          </div>
        )}
        {answer === null && said.points.length > 0 && <PointTags points={said.points} underPictures={images.length > 0} />}
        {words !== '' && answer === null && <HisWords text={words} />}
      </div>
      {/* One line: the tick (or the clock), the time, where it stands (components/simple/SendMark). */}
      <SendMark time={at === null ? null : dayTime(at)} mark={mark} recorded={recorded} recordedName={CHAT_WORDS.takenIn} send={send} sendAgain={sendAgain} newest={newest} />
    </section>
  );
}

/**
 * The reply as calm prose, the frames' way: the lead is not set apart, it reads as the start of its own paragraph. Its
 * parts are read as one run of blocks, so a code block the CLI handed over beside a fenced one in the words joins the
 * same one line of code. The prototype's chat on the right draws the lane's replies with it too
 * (components/terminal/PageChat), inside the chat's own type tokens.
 */
/** An Antigravity reply keeps its own line breaks and runs. */

export function Say({ row: whole, upTo = null }: { row: ChatSay; upTo?: number | null }) {
  /* WHILE IT IS WRITTEN ONTO THE SCREEN (`upTo`, lib/chatReveal), the words so far, cut at a word, read by one reader
   * that keeps the blocks already whole, so a frame reads and draws only the paragraph being written. */
  const row = useMemo(() => (upTo === null ? whole : revealUpTo(whole, upTo)), [whole, upTo]);
  const lexer = useRef<RevealLexer | null>(null);
  const { joined, blocks } = useMemo(() => {
    const first = row.parts[0];
    const runsOn = row.lead !== null && row.leadRunsOn && first?.kind === 'words';
    const parts = runsOn ? [{ kind: 'words' as const, text: `${row.lead} ${first.text}` }, ...row.parts.slice(1)] : row.parts;
    if (upTo !== null) {
      lexer.current ??= new RevealLexer();
      return { joined: runsOn, blocks: lexer.current.blocks(parts) };
    }
    return {
      joined: runsOn,
      

      blocks: parts.flatMap((part): Block[] => partBlocks(part)),
    };
  }, [row, upTo]);
  /* THE WHOLE MESSAGE, AS THE LANE WROTE IT, for its one copy (components/details/DetailsBlock `CopyMessage`): the lead
   * and its paragraph joined as the lane ran them on, or a paragraph apart. */
  const copy = useMemo(() => {
    const words = row.parts.map((part) => part.text).join('\n\n');
    if (row.lead === null) return words;
    return words === '' ? row.lead : `${row.lead}${row.leadRunsOn ? ' ' : '\n\n'}${words}`;
  }, [row]);
  /* A WEB ADDRESS IN THE LEAD SENTENCE IS A LINK TOO (browser build 1, step A6). The lead is drawn as plain words, and a
   * short reply is all lead, so an address in it would never be pressable. A lead that holds one is read as the prose is;
   * a lead never holds markup (laneChat `leadOf` refuses one), so only the address changes. */
  const leadBody = useMemo(
    () => (row.lead !== null && /https?:\/\//i.test(row.lead) ? parseInline(row.lead) : null),
    [row.lead],
  );
  /* EACH MESSAGE CARRIES ITS OWN TIME AFTER ITS LINE (chat frame 1b, passed 9 Oct 2026 04:15Z: "I've drawn four faces
   * for Assistant ... 22:24"), as 1b draws it: the message and its time side by side, the time on the message's last line in
   * the label's mono. A message the record gave no time draws none. */
  return (
    <CopyMessage text={copy} className={css.sayRow} data-lane-chat-say-row="" data-lane-chat-key={row.key}>
      <div className={css.say} data-lane-chat-say="">
        {row.lead !== null && !joined && (
          <p className={css.para}>{leadBody === null ? row.lead : <Inlines body={leadBody} />}</p>
        )}
        {blocks.length > 0 && <div className={css.words}><Blocks blocks={blocks} /></div>}
      </div>
      {row.at !== null && <span className={css.sayTime} data-lane-chat-say-time="">{dayTime(row.at)}</span>}
    </CopyMessage>
  );
}



export function PictureView({ picture, host, onClose }: { picture: ChatPicture; host: string; onClose: () => void }) {
  const [full, setFull] = useState<{ src: string } | { failed: true } | null>(null);
  useEffect(() => {
    setFull(null);
    const target = picture.path === undefined ? null : chatDoorTarget(picture.path, { host, cwd: '' });
    if (target === null) return undefined;
    let live = true;
    void loadDoc(target, 'image').then((read) => {
      if (live) setFull(read.kind === 'image' ? { src: read.src } : { failed: true });
    }, () => { if (live) setFull({ failed: true }); });
    return () => { live = false; };
  }, [picture, host]);
  const items = useMemo((): MediaItem[] => {
    const alt = picture.alt ?? CHAT_WORDS.picture(1, 1);
    if (full !== null && 'src' in full) return [{ id: `${picture.key}:full`, src: full.src, alt }];
    if (picture.src !== '') return [{ id: `${picture.key}:inline`, src: picture.src, alt }];
    const noFile = picture.path === undefined || (full !== null && 'failed' in full);
    return [noFile
      ? { id: `${picture.key}:failed`, alt, error: CHAT_WORDS.pictureFailed }
      : { id: `${picture.key}:opening`, alt }];
  }, [picture, full]);
  return <MediaLightbox items={items} index={0} onClose={onClose} surface="lane-chat" closeOnGround />;
}

/** A press on a picture keeps the keyboard on what he pressed, so the lightbox gives focus back to it when it closes.
 *  ALL MACS: WebKit does not focus a button on a mouse press, so without this the focus that came back was the body. */
export function focusPressed(event: ReactMouseEvent<HTMLElement>): void {
  event.currentTarget.focus({ preventScroll: true });
}

/** ONE QUIET LINE when the terminal holds something the chat does not draw: never the question, never its options, and
 *  no key to the terminal (13 Oct 2026: the header's key is the one door). */
export function WaitingLine({ question }: { question: boolean }) {
  return (
    <div className={css.waitLine} data-lane-chat-waiting-line={question ? 'question' : 'terminal'} role="status">
      <Dot />
      <span className={css.waitWords}>{question ? CHAT_WORDS.waitingAnswer : CHAT_WORDS.waiting}</span>
    </div>
  );
}

/**
 * THE ONE QUIET LINE ABOVE THE OLDEST TURN (chat review item 8, 6 Oct 2026: "Scrolling up ends at a cliff"). "Show
 * earlier" while more is held or can still be read; once the reading budget or the drawn cap is spent, "Earlier messages
 * are in the terminal", words only (13 Oct 2026: the header's key is the one door to the terminal). At the start of the
 * conversation nothing is drawn.
 */
function EarlierLine({ earlier, onShowEarlier }: {
  earlier: Exclude<ChatEarlier, null>; onShowEarlier: () => void;
}) {
  if (earlier === 'show') {
    return (
      <div className={css.history}>
        <button type="button" className={cx(css.label, css.historyKey)} data-lane-chat-history="show" onClick={onShowEarlier}>
          {CHAT_WORDS.showEarlier}
        </button>
      </div>
    );
  }
  return (
    <div className={css.history} data-lane-chat-history="terminal">
      <span className={cx(css.label, css.historyWords)}>{CHAT_WORDS.earlierInTerminal}</span>
    </div>
  );
}



export function foldedReply(_row: ChatSay): ChatSay | null {
  return null;
}

/** THE LANE'S REPLY, ALWAYS WHOLE at any length, no key. While it is written onto the screen (`upTo`, the characters
 *  drawn so far, lib/chatReveal) the words are drawn up to that point. */
function Reply({ row, upTo = null }: { row: ChatSay; upTo?: number | null }) {
  const writing = upTo !== null && upTo < revealLength(row);
  return <Say row={row} upTo={writing ? upTo : null} />;
}

/**
 * THE LANE'S QUESTION, ONE CARD, NEVER FOLDED (Look C, states 4 and 5). Open: the question in bold, each option a row
 * with its number in a box, and "Press 1 or 2, or type your answer in the box below." Answered: the row he chose clay
 * edged with a tick, the others stepped back, and "You answered 1 at 13:21." Its rows are words, never keys: his answer
 * goes the way it always has, by his own key or the message box.
 */
function AskCard({ question, options, answered = null, cardRef }: {
  question: string; options: readonly string[]; answered?: ChatAnswered | null; cardRef?: Ref<HTMLElement>;
}) {
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={cx(css.askCard, answered !== null && css.askSettled)}
      data-lane-chat-ask={answered !== null ? 'answered' : 'open'}
      aria-label={question}
    >
      <p className={css.askQuestion}>{question}</p>
      <ol className={css.askOptions}>
        {options.map((option, i) => {
          const picked = answered !== null && answered.chosen === i + 1;
          const off = answered !== null && !picked;
          return (
            <li
              key={i}
              className={cx(css.askOption, picked && css.askPicked, off && css.askOff)}
              data-lane-chat-option={picked ? 'picked' : off ? 'off' : 'open'}
            >
              <span className={css.askKey}>{i + 1}</span>
              <span className={css.askWords}>{option}</span>
              {picked && <span className={css.askTick}><CheckIcon /></span>}
            </li>
          );
        })}
      </ol>
      <p className={css.askFoot} data-lane-chat-ask-foot="">
        {answered !== null ? CHAT_WORDS.answered(answered.chosen, answered.at) : CHAT_WORDS.askFoot(options.length)}
      </p>
    </section>
  );
}

/** The last thing the lane said at or before a moment, or the last it said when no time is known. */
function sayBefore(says: readonly ChatSay[], at: number | null): ChatSay | null {
  if (at === null) return says[says.length - 1] ?? null;
  let found: ChatSay | null = null;
  for (const say of says) {
    if (say.at === null || say.at <= at) found = say;
  }
  return found;
}

interface TurnProps {
  turn: ChatTurn;
  /** The newest turn, drawn with the lane's live state. */
  latest: boolean;
  model: LaneChatModel;
  who: string;
  /** The terminal holds the latest turn on something the chat does not draw. */
  held: boolean;
  question: boolean;
  /** The asks list holds the row that records his message in this turn (lib/takenIn): the second tick. */
  takenIn: boolean;
  /** Where the open question's card is, so the Now card's "Answer" can take him to it. */
  askRef: Ref<HTMLElement>;
  onOpenPicture: (picture: ChatPicture) => void;
  /** The turn is still at work and the band is gone (the stage prototype, change a): its steps are drawn live in it. */
  live?: boolean;
  /** The replies that arrived while the chat was open, which stream onto the screen (change a). */
  arrived?: ReadonlySet<string>;
  

  questionOnly?: boolean;
  

  space?: boolean;
  /** The inbox note this turn filed (lib/turnSteps `turnNotes`), drawn under its answer once it ends; null for none. */
  note?: AnswerRowRead | null;
  /** WHICH OF THIS TURN'S REPLIES ARRIVED WHILE THE CHAT WAS OPEN, as their keys in one string. The set above is changed
   *  in place, so a memo reads this instead: it moves only when a reply of this turn arrives. */
  arrivedHere?: string;
  /** THE LIVE LINE STANDS IN THE HEADER (../terminal/AgentHeader, ./LiveLineLook): while the lane works its one live line
   *  stands under its name, so this turn's working line steps aside and the screen holds one. */
  lineAside?: boolean;
  /** The lane's seat reads at rest (lib/noAnswerYet `laneAtRest`): the newest turn's open end is then no proof of work,
   *  for "No answer yet" only. */
  atRest?: boolean;
  

  onSendAgain?: (words: string) => void;
  

  quiet?: number | null;
  /** Of his messages that joined this turn's run (lib/laneChat `ChatTurn.also`), those the asks list records, as their
   *  keys in one string. */
  takenAlso?: string;
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** How long the pane's scan must prove a question before the chat says the terminal holds the lane: past the estate's
 *  own acceptance of a session question, so one it accepts never draws the line. */
const PROMPT_HOLD_MS = 10_000;



/** What one turn draws of the lane's words: every message, and the questions it put, each under the words that led to it. */
function turnParts(turn: ChatTurn, latest: boolean, model: LaneChatModel) {
  const says = turn.rows.filter((row): row is ChatSay => row.kind === 'say');
  const asked = turn.answered.map((answered) => ({ answered, say: sayBefore(says, answered.askedAt) }));
  const pending = latest && model.ask !== null ? { ask: model.ask, say: sayBefore(says, model.ask.at) } : null;
  return { says, asked, pending };
}

/** The messages a turn draws, by key, in order: what the new messages pill counts. */
function drawnReplies(turn: ChatTurn, latest: boolean, model: LaneChatModel): string[] {
  return turnParts(turn, latest, model).says.map((say) => say.key);
}



function RunLine({ turn }: { turn: ChatTurn }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (turn.endedAt === null) return null;
  const steps = turn.rows.flatMap((row) => (row.kind === 'steps' ? row.steps : []));
  if (steps.length === 0) return null;
  const ms = turn.workedMs ?? (turn.startedAt !== null ? Math.max(0, turn.endedAt - turn.startedAt) : null);
  const words = ms === null ? CHAT_WORDS.steps(steps.length) : CHAT_WORDS.worked(ms);
  return (
    <div className={css.runLine} data-lane-chat-run={open ? 'open' : 'folded'}>
      <button
        type="button"
        className={css.runKey}
        aria-expanded={open}
        aria-label={open ? CHAT_WORDS.workedClose(words, steps.length) : CHAT_WORDS.workedOpen(words, steps.length)}
        onClick={() => setOpen((was) => !was)}
      >
        <span className={cx(css.runChev, open && css.runChevOpen)} aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.25 9.5 12 15.25l5.75-5.75" />
          </svg>
        </span>
        {/* The first prototype's clock before the words (passed 16 Oct 2026 at 09:50Z). */}
        <svg className={css.runClock} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.75" />
          <path d="M12 7.25V12h3.75" />
        </svg>
        <span>{words}</span>
      </button>
      {open && (
        <ol className={css.runSteps} data-lane-chat-run-steps="">
          {steps.map((step) => <li key={step.key}>{step.words}</li>)}
        </ol>
      )}
    </div>
  );
}




/* How fast the lane's new words arrive and the longest a reply takes: lib/chatReveal holds them now, with its one clock
 * (silk build S4); named here too, as this file always named them. */
export { STREAM_CHARS_PER_SECOND, STREAM_MAX_MS } from '../../lib/chatReveal';



function ArrivingReply({ row, live }: { row: ChatSay; live: boolean }): JSX.Element {
  const folded = useMemo(() => foldedReply(row), [row]);
  const total = revealLength(folded ?? row);
  const full = revealLength(row);
  const [claim] = useState(() => revealClaim(row.key, live, total, full));
  useEffect(() => { revealDrawn(row.key); }, [row.key]);
  useEffect(() => { revealTotal(row.key, total, full); }, [row.key, total, full]);
  const shown = useRevealShown(claim.typing ? row.key : null);
  return (
    <div className={cx(claim.fade && css.arriving)} data-lane-chat-streaming={shown === null ? 'done' : 'writing'}>
      <Reply row={row} upTo={shown} />
    </div>
  );
}

/** A step's time as the live list says it: minutes and seconds, "0:07", "2:41". */
function stepClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The live clock for a turn at work: one tick a second while it is open, nothing once it ends. */
function useSecondClock(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}



export function LiveLine({ words, since }: { words: string; since: number | null }): JSX.Element {
  const now = useSecondClock(true);
  const [roll, setRoll] = useState<{ words: string; was: string | null; n: number }>(() => ({ words, was: null, n: 0 }));
  if (roll.words !== words) setRoll({ words, was: roll.words, n: roll.n + 1 });
  const turn = roll.n;
  useEffect(() => {
    if (turn === 0) return undefined;
    const timer = window.setTimeout(() => setRoll((r) => (r.n === turn ? { ...r, was: null } : r)), LIVE_ROLL_MS);
    return () => window.clearTimeout(timer);
  }, [turn]);
  const took = since === null ? null : Math.max(0, now - since);
  /* The working line may take two lines (./holdTwoLines) and keeps two for the rest of the turn once it has. */
  const { ref, held } = useHoldTwo(words);
  return (
    <div className={css.liveSteps} data-lane-chat-live-steps="">
      <div className={css.liveLine} data-lane-chat-live-step="now" data-step="live">
        <span className={css.liveStepMark} aria-hidden="true"><span className={css.liveRing} /></span>
        <span className={css.liveWords} ref={ref} data-wrap-held={held ? '' : undefined} data-lane-chat-live-words="">
          {roll.was !== null && (
            <span key={`was${turn}`} className={cx(css.liveWord, css.liveWordOut)} aria-hidden="true">{roll.was}</span>
          )}
          <span key={`now${turn}`} className={cx(css.liveWord, turn > 0 && css.liveWordIn)}>{roll.words}</span>
        </span>
        {took !== null && <span className={css.liveStepTime} data-lane-chat-step-time="">{stepClock(took)}</span>}
      </div>
    </div>
  );
}






function LiveTurnWork({ says, after, first, arrived, now, working }: {
  says: readonly ChatSay[];
  after: ReadonlyMap<string, ReactNode[]>;
  first: readonly ReactNode[];
  arrived: ReadonlySet<string>;
  now: { words: string; since: number | null } | null;
  /** The turn is still at work (not only waiting for its words to be whole): a reply first drawn now is written. */
  working: boolean;
}): JSX.Element {
  return (
    <>
      {first}
      {says.map((say) => (
        <Fragment key={say.key}>
          {arrived.has(say.key) ? <ArrivingReply row={say} live={working} /> : <Reply row={say} />}
          {after.get(say.key)}
        </Fragment>
      ))}
      {now !== null && <LiveLine words={now.words} since={now.since} />}
    </>
  );
}

 
function thinkingBlock(key: string, since: number | null): StepBlock {
  return { summary: null, folded: [], live: { key: `${key}:thinking`, kind: 'thinking', words: THINKING, since }, answer: [] };
}

/**
 * HIS MESSAGE IN A TURN, WITH ITS MARK. "Read" until the lane has been silent for three minutes with nothing drawn and
 * nothing at work; then "No answer yet" with one quiet key to send his same words again (lib/noAnswerYet). The key goes
 * once pressed, for that message. It is offered only for words alone he typed in the message box: not a reply from his
 * inbox and not one that carried pictures, whose files this chat does not hold. A component of its own so its clock
 * stands outside the turn's early returns.
 */
function YouTurn({ turn, you, latest, agentDrew, working, takenIn, onOpenPicture, onSendAgain, anchor = `you:${turn.key}` }: {
  turn: ChatTurn; you: ChatYou; latest: boolean; agentDrew: boolean; working: boolean; takenIn: boolean;
  onOpenPicture: (picture: ChatPicture) => void; onSendAgain?: (words: string) => void;
  /** His bubble's own anchor: the turn's for the message that opened it, the message's own for one that joined it. */
  anchor?: string;
}) {
  const [resent, setResent] = useState(false);
  const newestKey = useContext(NewestYouContext);
  const silent = useNoAnswerYet({ latest, hasHisMessage: true, agentDrew, working, at: you.at });
  const plain = you.images.length === 0 && you.replyTo === null && you.note === null && you.text.trim() !== '';
  const again = silent && !resent && plain && onSendAgain !== undefined
    ? () => { setResent(true); onSendAgain(you.text); }
    : null;
  return (
    <You
      anchor={anchor}
      text={you.text}
      at={you.at}
      mark={silent ? 'no-answer' : 'read'}
      recorded={takenIn}
      images={you.images}
      replyTo={you.replyTo}
      note={you.note}
      onOpenPicture={onOpenPicture}
      sendAgain={again}
      newest={newestKey === undefined || newestKey === anchor}
    />
  );
}

function TurnView({ turn, latest, model, who, held, question, takenIn, askRef, onOpenPicture, live: working = false, arrived = NO_KEYS, questionOnly = false, space = false, note = null, lineAside = false, atRest = false, onSendAgain, quiet = null, takenAlso = '' }: TurnProps) {
  const latestLook = useSilkLooks().latestUpdate;
  const names = useContext(ChatNamesContext);
  const { says, asked, pending } = turnParts(turn, latest, model);
  /* THE TURN'S END WAITS FOR ITS WORDS (silk build S4, lib/chatReveal): a reply of this turn still being written onto
   * the screen when the turn ends is drawn whole within a few frames, and the turn keeps drawing itself at work until
   * then, so its end (the summary line in the working line's place) settles once, over words that are whole. */
  const arrivedKeys = says.filter((say) => arrived.has(say.key)).map((say) => say.key).join(' ');
  /* Read only once the turn has ended: while it works nothing here is waited on, so its words being written never draw
   * the turn again (tests/chatBeatRenders). */
  const writing = useRevealTyping(working ? '' : arrivedKeys);
  const settling = !working && writing !== '';
  useEffect(() => { if (settling) revealDrain(writing.split(' ')); }, [settling, writing]);
  const live = working || settling;
  /* Each question card stands after the message that led to it; one with none before it stands first. In the set space
   * every card stands under the block instead, in the order the questions were put. */
  const after = new Map<string, ReactNode[]>();
  const first: ReactNode[] = [];
  const cards: ReactNode[] = [];
  const place = (say: ChatSay | null, node: ReactNode) => {
    cards.push(node);
    if (say === null) first.push(node);
    else after.set(say.key, [...(after.get(say.key) ?? []), node]);
  };
  asked.forEach(({ answered, say }) => place(say, (
    <div key={answered.key} className={css.askWrap} data-lane-chat-agent-ask="asked">
      <AskCard question={answered.question} options={answered.options} answered={answered} />
    </div>
  )));
  const asking = pending === null ? null : (
    <div key={pending.ask.key} className={css.askWrap} data-lane-chat-agent-ask="asking">
      <AskCard question={pending.ask.question} options={pending.ask.options} cardRef={askRef} />
    </div>
  );
  if (pending !== null) place(pending.say, asking);
  /* THE WORKED LINE IS FOR WHAT HE OR ANOTHER LANE ASKED (17 Oct 2026: 29 turns the lane began itself each carried
   * one): a turn the lane began on its own says its words and nothing about how long it took. */
  

  const someoneAsked = turn.you !== null || turn.cross !== null || turn.update === true || turn.run === true;
  

  const waitsOnHim = pending !== null || (latest && held);
  /* A question the turn put is its reply, so a turn with no words of its own still reads the worked time (lib/turnSteps,
   * "No reply in words" is for a turn that left him nothing to read). */
  const putQuestion = cards.length > 0;
  /* THE LIVE LINE STANDS IN THE HEADER (`lineAside`, ./LiveLineLook): the turn's working line steps aside while it does;
   * its words so far, and once it ends its one line, are drawn as ever. */
  const aside = live && lineAside;
  

  const refused = refusalLine(turn);
  const quietMs = latest ? quiet : null;
  const block = useMemo<StepBlock | null>(() => {
    if (!space) return null;
    const made = stepBlock({
      key: turn.key, rows: turn.rows, live, held: waitsOnHim, startedAt: turn.startedAt, endedAt: turn.endedAt,
      workedMs: turn.workedMs, asked: putQuestion, restartClosed: turn.restartClosed, refusedLine: refused, quietMs,
    });
    return made;
  }, [space, turn.key, turn.rows, live, waitsOnHim, turn.startedAt, turn.endedAt, turn.workedMs, turn.restartClosed, putQuestion, refused, quietMs]);
  

  if (questionOnly) {
    return asking === null ? null : (
      <div className={css.turn} data-lane-chat-turn={latest ? 'latest' : 'past'} data-lane-chat-question-only="">
        <section className={css.agent} data-lane-chat-agent="asking" {...agentGroup(who, names)}>
          <Eyebrow who={who} />
          {asking}
        </section>
      </div>
    );
  }
  const steps = block !== null && (live || someoneAsked) ? block : null;
  /* A reply of this turn: one that arrived while he watched is written onto the screen or fades in (`ArrivingReply`),
   * any other is drawn as it is. Keyed by the reply, the same element at work and ended. */
  const replyOf = (say: ChatSay): JSX.Element => (arrived.has(say.key)
    ? <ArrivingReply key={say.key} row={say} live={working} />
    : <Reply key={say.key} row={say} />);
  

  const drawing = live && !aside;
  const speaks = block === null
    ? says.length > 0 || first.length > 0 || drawing || refused !== null
    : drawing || cards.length > 0 || block.answer.length > 0 || note !== null
      || (steps !== null && steps.summary !== null);
  /* THE ROOM STAYS UNTIL WORDS (Evals' K32 hub check, 2 Nov 2026 20:34Z): the room fell 4.1 s after his row, before the
   * reply's first words, and the column dropped 87 points. A reply with no tools has no live tool step; a held block
   * can have no live row at all. Without a block or live row, keep the echo's hidden thinking box until the turn has
   * something of its own to draw. */
  const holdsRoom = !speaks && aside && (steps === null || steps.summary === null);
  const nowLine = drawing && pending === null && !(latest && held)
    ? {
      words: quietMs === null ? model.live?.words ?? THINKING : stillWorking(model.live?.words ?? THINKING, quietMs),
      since: model.live?.since ?? turn.startedAt,
    }
    : null;
  

  const restNow = latest && atRest;
  const ownDrawing = block === null ? says.length > 0 || first.length > 0 : block.answer.length > 0;
  const drewSteps = steps !== null && steps.summary !== null && steps.folded.length > 0;
  const heldByLane = latest && held && (question || model.stalled || !restNow);
  /* The CLI's own refusal is drawn as the run's line, so the mark under his message never reads "No answer yet" over a
   * line that already says what happened. */
  const agentDrew = ownDrawing || (drawing && !restNow) || turn.rows.length > 0 || pending !== null || cards.length > 0
    || note !== null || drewSteps || heldByLane || refused !== null;
  /* HIS MESSAGES THAT JOINED THIS RUN (lib/laneChat `ChatTurn.also`): each his own bubble, in the order he sent them, over
   * the one reply that belongs to all of them; only the newest can carry "No answer yet". */
  const also = turn.you === null ? [] : turn.also ?? [];
  const taken = takenAlso === '' ? NO_KEYS : new Set(takenAlso.split(' '));
  return (
    <div className={css.turn} data-lane-chat-turn={latest ? 'latest' : 'past'} data-lane-chat-update={turn.update === true ? '' : undefined}>
      {turn.you !== null && (
        <YouTurn
          turn={turn}
          you={turn.you}
          latest={latest && also.length === 0}
          agentDrew={agentDrew}
          working={(live && !restNow) || lineAside}
          takenIn={takenIn}
          onOpenPicture={onOpenPicture}
          onSendAgain={onSendAgain}
        />
      )}
      {also.map((you, i) => (
        <YouTurn
          key={`you:${you.key}`}
          anchor={`you:${you.key}`}
          turn={turn}
          you={you}
          latest={latest && i === also.length - 1}
          agentDrew={agentDrew}
          working={(live && !restNow) || lineAside}
          takenIn={taken.has(you.key)}
          onOpenPicture={onOpenPicture}
          onSendAgain={onSendAgain}
        />
      ))}
      {holdsRoom && (
        <HeldRoom who={who}>
          <TurnSteps key="turn-steps" block={steps !== null && steps.live !== null ? steps : thinkingBlock(turn.key, turn.startedAt)} aside />
        </HeldRoom>
      )}
      {speaks && (
        <section
          className={css.agent}
          data-lane-chat-agent={pending !== null ? 'asking' : asked.length > 0 ? 'asked' : ''}
          {...agentGroup(who, names)}
        >
          {turn.update === true && latestLook ? <Eyebrow who={CHAT_WORDS.latestUpdate} label /> : <Eyebrow who={who} />}
          {block !== null ? (
            /* ONE KEYED LIST, AT WORK AND ENDED ALIKE (silk build S4): at work the words so far stand over the row
               under way; once ended the summary line stands in that row's place, over the answer. The same keys in
               both, so the turn's end moves what it draws and never draws it again: a reply keeps the words it has
               written and whether he opened it, and the row under way's box is the summary line's. */
            <>{live
              ? [...block.answer.map((say) => replyOf(say)), ...(steps !== null ? [<TurnSteps key="turn-steps" block={steps} aside={aside} />] : []), ...cards]
              : [
                ...(steps !== null ? [<TurnSteps key="turn-steps" block={steps} />] : []), ...cards,
                ...block.answer.map((say) => replyOf(say)),
                ...(note !== null ? [<TurnNoteSlot key="turn-note" row={note} />] : []),
              ]}</>
          ) : (
            <>
              {/* THE WORKED LINE STANDS UNDER THE LANE'S NAME, OVER ITS WORDS (the first prototype's chat, passed 16 Oct
                  2026 at 09:50Z): "Worked 2 min" with its clock, then the reply. A turn that says nothing keeps it at its
                  foot. */}
              {someoneAsked && <RunLine turn={turn} />}
              {refused !== null && !live && (
                <p className={css.runLine} data-lane-chat-refused="">{refused}</p>
              )}
              {live ? (
                <LiveTurnWork says={says} after={after} first={first} arrived={arrived} now={nowLine} working={working} />
              ) : (
                <>
                  {first}
                  {says.map((say) => (
                    <Fragment key={say.key}>
                      {arrived.has(say.key) ? <ArrivingReply row={say} live={false} /> : <Reply row={say} />}
                      {after.get(say.key)}
                    </Fragment>
                  ))}
                </>
              )}
            </>
          )}
        </section>
      )}
      {latest && held && pending === null && (
        <section className={css.agent} data-lane-chat-agent="held">
          <WaitingLine question={question} />
        </section>
      )}
      {block === null && !speaks && someoneAsked && <RunLine turn={turn} />}
    </div>
  );
}

/** THE TURN REDRAWS ONLY WHEN WHAT IT DRAWS MOVED. A turn that is not the newest is the same object on every beat
 *  (lib/laneChat `turnKept`), so a beat, the five second clock and a seat's silence tick redraw the newest turn alone.
 *  The model is read only by the newest turn (its question, its live line); the others read a reply that arrived
 *  through `arrivedHere`. */
function sameTurn(a: TurnProps, b: TurnProps): boolean {
  if (a.turn !== b.turn) {
    const x = a.turn;
    const y = b.turn;
    if (x.key !== y.key || x.rows !== y.rows || x.endedAt !== y.endedAt || x.workedMs !== y.workedMs
      || x.startedAt !== y.startedAt || x.you !== y.you || x.cross !== y.cross || x.opener !== y.opener || x.update !== y.update
      || x.lanes.length !== y.lanes.length || x.events.length !== y.events.length || x.answered.length !== y.answered.length
      || (x.also?.length ?? 0) !== (y.also?.length ?? 0) || x.refused !== y.refused) {
      return false;
    }
  }
  if (a.latest !== b.latest || a.who !== b.who || a.takenIn !== b.takenIn || a.askRef !== b.askRef
    || a.onOpenPicture !== b.onOpenPicture || a.live !== b.live || a.questionOnly !== b.questionOnly || a.space !== b.space
    || a.note !== b.note || a.arrivedHere !== b.arrivedHere || a.lineAside !== b.lineAside || a.atRest !== b.atRest
    || a.onSendAgain !== b.onSendAgain || a.quiet !== b.quiet || a.takenAlso !== b.takenAlso) return false;
  if (a.latest) return a.model === b.model && a.held === b.held && a.question === b.question;
  return true;
}

const Turn = memo(TurnView, sameTurn);

/* ------------------------------------------------------------------------------------------------
 * THE CHAT
 * --------------------------------------------------------------------------------------------- */

export interface LaneChatProps {
  project: Project;
  agent: Agent;
  /** The lane terminal's pty: handed to the request card (./RequestCard), which reads a chooser on its screen and presses
   *  it only on his press. Nothing else here reads it. */
  ptyId: string | null;
  read: LaneChatRead | null;
  

  helpersLive?: number;
  /** The chat could not be read within {@link CHAT_LOAD_BOUND_MS}: the thread says so in one line. */
  failed?: boolean;
  

  stageSide?: StageSide | null;
  /** Told once when the stage is first measured and again whenever either value changes. `side` is the side card's width
   *  at this stage in points: a third of the stage and never under 400. */
  onStageRoom?: (room: { narrow: boolean; side: number; splitNarrow?: boolean }) => void;
  /**
   * WHAT THE LANE'S TERMINAL SAYS OF ITS LINK, ONE QUIET LINE (speed pass S1, 14 Oct 2026): the reattach card's line while
   * the attach is down. The chat stays up through it and says so at the foot of the thread, under what it has. Absent or
   * null, the ordinary case, draws nothing. Never the frozen card's sentence (17 Oct 2026: a quiet attach under a lane
   * that thinks is not news, and the one live line already says the lane is working; TerminalPane `linkQuiet`).
   */
  linkQuiet?: string | null;
  

  bare?: boolean;
  /** A containing chat panel steps aside before a document or link opens elsewhere. */
  onOpenElsewhere?: () => void;
}

/** THE PROJECT CHAT'S HANDOFF CARDS AMONG THE TURNS (lib/projectChat `handoffPlaces`): each stack stands before the item
 *  of the thread's plan it names, the foot after the last. Answers the list with the stacks in, and where an item of the
 *  plan now stands in it, so a note slotted by the plan lands where it did, after the cards of its place. */
function withHandoffStacks(
  drawn: JSX.Element[], stacks: ReadonlyMap<number, JSX.Element>,
): { drawn: JSX.Element[]; at: (slot: number) => number } {
  if (stacks.size === 0) return { drawn, at: (slot) => slot };
  const out: JSX.Element[] = [];
  const moved: number[] = [];
  for (let i = 0; i <= drawn.length; i += 1) {
    const stack = stacks.get(i);
    if (stack !== undefined) out.push(stack);
    moved.push(out.length);
    if (i < drawn.length) out.push(drawn[i]);
  }
  return { drawn: out, at: (slot) => moved[Math.max(0, Math.min(slot, drawn.length))] };
}

/** How far a transcript row's own stamp may sit before the send it carries: the lane's clock is not this Mac's. */
export const ECHO_CLOCK_SLACK_MS = 5 * 60_000;
/** A send still drawn from its echo this long after it went is looked for in every session of the lane. */
export const FOOT_LOOK_AFTER_MS = 2 * 60_000;

/** One bubble of his the transcript has no turn for yet: a send drawn from its echo, or a message the CLI queued or has
 *  just taken in. */
type Pending =
  | { kind: 'echo'; key: string; at: number; echo: ChatEcho; mark: YouMark }
  | { kind: 'queued'; key: string; at: number; queued: ChatQueued };



function placeEchoes(
  echoes: readonly ChatEcho[], heard: readonly ChatHeard[], queued: readonly ChatQueued[], used: ReadonlySet<string>,
  elsewhere: (match: string, since: number, skip: ReadonlySet<string>) => { key: string } | null = () => null,
  lastYouAt: number | null = null,
): { pending: Pending[]; settled: Array<{ id: string; row: string | null }> } {
  const taken = new Set(used);
  const claimed = new Set<string>();
  const pending: Pending[] = [];
  const settled: Array<{ id: string; row: string | null }> = [];
  for (const echo of echoes) {
    const key = sayKey(echo.words);
    const young = (at: number | null) => at === null || at >= echo.at - ECHO_CLOCK_SLACK_MS;
    /* A send that waited in the lane's box can reach the CLI joined to the next thing typed there (twite, 6 Oct 2026,
     * a picture send joined to a cross lane message): a row of his that holds the whole of a long send carries it. */
    const row = heard.find((h) => !taken.has(h.key) && h.match === key && young(h.at))
      ?? heard.find((h) => !taken.has(h.key) && young(h.at) && joinedMessage(h.match, key));
    if (row) {
      if (row.match === key) taken.add(row.key);
      settled.push({ id: echo.id, row: row.key });
      continue;
    }
    const away = elsewhere(key, echo.at - ECHO_CLOCK_SLACK_MS, taken);
    if (away) {
      taken.add(away.key);
      settled.push({ id: echo.id, row: away.key });
      continue;
    }
    const state = echo.send === null ? 'sending'
      : echo.send.road === 'box' ? composerSendState(echo.send.id) : replyAttemptMark(echo.send.id);
    if (state === 'cancelled' || (state === 'read' && lastYouAt !== null && lastYouAt >= echo.at)) {
      settled.push({ id: echo.id, row: null });
      continue;
    }
    const inQueue = queued.find((q) => !claimed.has(q.key) && q.match === key && young(q.at))
      ?? queued.find((q) => !claimed.has(q.key) && young(q.at) && joinedMessage(q.match, key));
    if (inQueue) claimed.add(inQueue.key);
    

    const mark: YouMark = state === 'held' ? 'held' : state === 'read' ? 'read' : inQueue ? (inQueue.taken ? 'read' : 'queued')
      : state === 'not-confirmed' || state === 'not-delivered' || state === 'queued' ? state
        : state === 'sent' || state === 'delivered' || state === 'gone' ? 'sent'
          : 'sending';
    pending.push({ kind: 'echo', key: `echo:${echo.id}`, at: echo.at, echo, mark });
  }
  /* A message the CLI holds that no echo of this Mac's stands for (sent before DMUX opened, or from the terminal). */
  for (const q of queued) {
    if (!claimed.has(q.key) && q.text !== '') pending.push({ kind: 'queued', key: `queued:${q.key}`, at: q.at ?? 0, queued: q });
  }
  pending.sort((a, b) => a.at - b.at);
  return { pending, settled };
}



/** NO SWITCHES: one array, so a lane the lab switch was never offered on reads the same empty list every render. */
const NO_LAB_SWITCHES: readonly LabSwitch[] = [];

/** THE LAB SWITCH'S DIVIDER (lib/labSwitch, ask 37518c): one quiet line where a lane moved to another lab, "Now on
 *  Codex at 14:32 (SAST)" in the Mac's own zone, between the turns before and after. The turns on either side are drawn
 *  by the same parts, so the chat reads as one thread. */
export function LabDivider({ sw }: { sw: LabSwitch }): JSX.Element {
  return (
    <p className={css.labDivider} data-lab-divider={sw.to} role="separator">
      <span className={css.labDividerWords}>{labDividerWords(sw.to)} at {labClock(sw.at)}</span>
    </p>
  );
}

/** AN AGENT'S OWN CHAT BESIDE ITS PROJECT CHAT (../projectChat/CrewSide): the lane chat itself, read as that lane's own
 *  pane reads it (`useSimpleChatSource`), drawn bare in the side card. It has no terminal under it, so no request card
 *  presses anything here: the lane's own pane keeps that door. */
function BesideChat({ project, agent }: { project: Project; agent: Agent }): JSX.Element {
  const source = useSimpleChatSource(project, agent);
  return (
    <LaneChat
      project={project}
      agent={agent}
      ptyId={null}
      read={source.kind === 'chat' ? source.read : null}
      failed={source.kind === 'failed'}
      bare
    />
  );
}

export function LaneChatLoading({ lane }: { lane: string }): JSX.Element {
  return (
    <div className={css.chat} data-lane-chat={lane} data-lane-chat-press="">
      <div className={css.laneStageFrame}>
        <div className={css.laneStage} data-lane-stage="chat">
          <div className={css.laneStageBar} data-lane-stage-bar="">
            <div className={css.laneStageStrip} data-lane-stage-strip="" />
          </div>
          <div className={css.laneStageContent}>
            <LaneStageSeam />
            <LaneStagePlate />
            <div className={css.chatColumn} data-lane-chat-column="">
              <div className={css.chatCard} data-lane-chat-thread-card="">
                <div className={css.scroll} data-lane-chat-scroll="">
                  <div className={css.column}>
                    <p className={cx(css.quietLine, css.loading)} data-lane-chat-reading="" data-lane-chat-loading="" role="status">
                      {CHAT_WORDS.reading}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** THE LAST PRESS FOR THE PROJECT CHAT'S SIDE CARD EACH SEAT'S CHAT HAS ANSWERED (lib/projectChatPlace `sideAsked`), for
 *  the window's life: a lane switch unmounts the chat (lib/chatView), so it lives here and not in the component. */
const sideAskSeen = new Map<string, number>();

/** THE LINE HE READ IN EACH LANE HE LEFT SCROLLED UP (lib/chatScroll), beside lib/chatPlace's offset and by the same
 *  key: coming back, that line stands where it stood even when what is above it changed while he was away. */
const placeLines = new Map<string, HeldLine>();

export default function LaneChat({ project, agent, ptyId, read: readNow, helpersLive = 0, failed: failedNow = false, stageSide = null, onStageRoom, linkQuiet = null, bare = false, onOpenElsewhere }: LaneChatProps): JSX.Element {
  const host = projectHost(project);
  const lane = agent.workspace;
  

  const projectChat = useProjectChatHere(bare ? '' : agent.id);
  const handoffs = useProjectHandoffs(projectChat?.projectId ?? null);
  /* THE SINGLE CHAT'S LINES (lib/projectChatLines; 12 Nov 2026): what another agent of the folded project filed for him,
   * under its name, where it fell in time, each with its "Also in the inbox" press. Read off the one waiting list. */
  const inboxSplit = useInboxSplit();
  const chatLines = useMemo(
    () => (projectChat === null ? [] : projectChatLines(inboxSplit, projectChat.projectId, projectChat.lead)),
    [inboxSplit, projectChat],
  );
  const crewAt = useCrewPressed(projectChat?.projectId ?? null);
  const laneMap = useStore((s) => s.laneMap);
  const crewSeat = projectChat === null || crewAt === null ? null
    : project.agents.find((a) => a.id === crewAt && !isAssistantSeat(project, a, laneMap)) ?? null;
  

  const { read, failed } = useChatLastGood(host, lane, readNow, failedNow);
  useChatEchoVersion();
  /* Every send's own state moves the mark under it (the outbox and the reply outbox both bump this one list). */
  useQueuedMessages();
  const model = read?.kind === 'ready' ? read.model : null;
  const lastLineAt = read?.kind === 'ready' ? read.lastLineAt : null;
  /* THE LAUNCH LINE'S FIRST PAINT OF THE LANE'S CHAT (silk build S3, a seam in S4's file): the first frame this chat
   * draws a read, once per launch (lib/mainThreadMeter ignores the mark again). */
  useLayoutEffect(() => { if (read?.kind === 'ready') launchMark('chat'); }, [read?.kind]);
  /* NO BAND, THE WORK LIVE IN THE CHAT (the stage prototype, change a, lib/stageProto). The replies already in the chat
   * when it opened are drawn whole; one that arrives while it is open streams onto the screen. */
  const noBand = useStore((s) => s.stageProto.noBand);
  /* THE LIVE LINE STANDS IN THE HEADER (../terminal/AgentHeader, ./LiveLineLook): while the lane works its one live line
   * stands under its name, so the chat's own working line steps aside (never two). */
  const lineAside = agent.status === 'working';
  /* AT REST, FOR "NO ANSWER YET" ONLY (lib/noAnswerYet `restByBoth`, finding of 10 Nov 2026): the seat's word, and the
   * lane's own word where the mark hangs on it. The own word is asked only while the newest turn is open, holds a message
   * of his three minutes old and not one row from the agent; every other chat reads nothing. */
  const lastTurn = model?.turns[model.turns.length - 1] ?? null;
  const silentTurn = noBand && lastTurn !== null && lastTurn.you !== null && lastTurn.endedAt === null && lastTurn.rows.length === 0;
  const hisAged = useOlderThan(silentTurn ? lastTurn.you!.at : null, NO_ANSWER_AFTER_MS);
  const ownWord = useLaneOwnWord(host, lane, silentTurn && hisAged && agent.runtime === 'Claude Code');
  const atRest = restByBoth(agent.status, ownWord);
  const sayKeysSeen = useRef<{ lane: string; keys: Set<string> } | null>(null);
  const arrivedSays = useRef<Set<string>>(new Set());
  if (model !== null) {
    const laneKey = `${host}\u0000${lane}`;
    const keys = model.turns.flatMap((turn) => turn.rows.filter((row) => row.kind === 'say').map((row) => row.key));
    if (sayKeysSeen.current === null || sayKeysSeen.current.lane !== laneKey) {
      sayKeysSeen.current = { lane: laneKey, keys: new Set(keys) };
      arrivedSays.current = new Set();
    } else {
      /* BOUNDED, AND NEVER BY A REPLY THE CHAT HOLDS (silk build S4, lib/chatReveal `noteSaysSeen`): every reply the chat
       * holds is remembered, and the last SAY_KEYS_KEPT of those it no longer holds, so none it drew is ever taken for
       * one that just arrived; the replies that arrived are kept to those the chat still draws. */
      const fresh = noteSaysSeen(sayKeysSeen.current.keys, keys);
      if (noBand && fresh.length > 0) {
        for (const key of fresh) {
          arrivedSays.current.add(key);
          /* Held by the one clock (lib/chatReveal), so its first drawing writes it onto the screen or fades it in. */
          revealArrived(key);
        }
        if (arrivedSays.current.size > keys.length) {
          const drawn = new Set(keys);
          for (const key of arrivedSays.current) if (!drawn.has(key)) arrivedSays.current.delete(key);
        }
      }
    }
  }
  /* THE FIVE SECOND CLOCK MOVES THE CHAT ONLY WHEN IT CHANGES WHAT IS DRAWN. It reads the lane as waiting after a long
   * quiet, and it stamps the band and the lane's day when those are on screen. So a tick draws again only when the
   * waiting verdict would differ at the new time, or when the band or the day is up; every other tick leaves the
   * thread as it is. */
  const [now, setNow] = useState(() => Date.now());
  

  const promptSince = useRef<number | null>(null);
  const promptHeld = (time: number): boolean => {
    const up = !isAssistantLane(agent.workspace) && agentAsking(agent.id);
    if (!up) { promptSince.current = null; return false; }
    if (promptSince.current === null) promptSince.current = time;
    return time - promptSince.current >= PROMPT_HOLD_MS;
  };
  const asking = promptHeld(now);
  const clock = useRef<{ now: number; used: boolean; status: Agent['status']; model: LaneChatModel | null; lastLineAt: number | null; held: (time: number) => boolean; shown: string }>({
    now, used: true, status: agent.status, model, lastLineAt, held: promptHeld, shown: '',
  });
  clock.current.held = promptHeld;
  clock.current.now = now;
  clock.current.status = agent.status;
  clock.current.model = model;
  clock.current.lastLineAt = lastLineAt;
  useEffect(() => {
    const timer = window.setInterval(() => {
      const c = clock.current;
      const at = Date.now();
      /* The wait line and the quiet run's minute (lib/laneChat `stillWorkingFor`) are the two things time alone moves. */
      const verdict = (time: number): string => (c.model === null ? '' : `${waitingInTerminal({
        asking: c.held(time), pressable: false, status: c.status, model: c.model, lastLineAt: c.lastLineAt, now: time,
      })}|${stillWorkingFor({ status: c.status, model: c.model, lastLineAt: c.lastLineAt, now: time }) ?? ''}`);
      /* Against what the last draw showed, so a prompt that went away is taken down at the next tick. */
      if (c.used || verdict(at) !== c.shown) setNow(at);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const { pending, settled } = placeEchoes(
    chatEchoesFor(host, lane), model?.heard ?? [], model?.queued ?? [], echoRowsUsed(),
    (match, since, skip) => laneHeardRow(host, lane, match, since, skip), model?.lastYouAt ?? null,
  );
  /* The sends the transcript now carries end here, after the render that already draws their own turns. */
  const settledKey = settled.map((s) => `${s.id}=${s.row ?? ''}`).join(' ');
  useEffect(() => {
    if (settled.length > 0) settleChatEchoes(settled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledKey]);
  

  const footSince = pending.reduce<number | null>((oldest, p) => (
    p.kind === 'echo' && Date.now() - p.at >= FOOT_LOOK_AFTER_MS && (oldest === null || p.at < oldest) ? p.at : oldest
  ), null);
  const chatKey = read?.kind === 'ready' ? read.key ?? '' : '';
  const footLooked = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (footSince === null || chatKey === '') return;
    const look = `${chatKey}|${footSince}`;
    if (footLooked.current.has(look)) return;
    footLooked.current.add(look);
    let live = true;
    void readLaneSessions(host, lane, footSince - ECHO_CLOCK_SLACK_MS)
      .then(() => { if (live) setNow(Date.now()); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [host, lane, chatKey, footSince]);
  const [viewing, setViewing] = useState<ChatPicture | null>(null);
  

  /* An Antigravity lane whose bridge is not answering takes no send again (lib/agyBridge); the box says why. */
  const agyPaused = useAgyPaused(agent.id, agent.runtime);
  const sendHisAgain = useMemo(() => {
    if (ptyId === null || agyPaused) return undefined;
    return (words: string): void => {
      const pane = paneOfPty(ptyId);
      sendTyped({
        ptyId, pane, lane, host, claudeLane: agent.runtime === 'Claude Code', message: words, words,
        boxWasEmpty: paneScan(ptyId)?.composer === 'empty',
        /* HIS SEND AGAIN IS A REPEAT PRESS on words already shown, so it goes at once: no five seconds, and no Undo that
         * would put an old message back in the box (lib/composerOutbox UNDO_SEND_MS). */
        machineLine: true,
         
        restore: (back) => { if (pane) useStore.getState().setComposerDraft(pane.id, (cur) => (cur ? `${back}\n\n${cur}` : back)); },
      });
    };
  }, [ptyId, lane, host, agent.runtime, agyPaused]);
  const closePicture = useCallback(() => setViewing(null), []);
  useEffect(() => { setViewing(null); }, [host, lane]);

  

  const estate = !isPublicEdition();
  const requests = useRequestsView(estate);
  const asks = requests.asks;
  /* HIS OPEN ASKS TO THIS LANE, for the roadmap's blocks beside the chat (lib/nextAsks, as the top card's Next read
   * them until 13 Oct 2026): the same judged view on a server lane, the box's own record on a box lane, nothing in the
   * public edition. */
  const nextAsks = useNextAsks(requests, host, lane, agent.id, estate);
  /* A reply from his inbox is asked about by its note, as the inbox asks (flow audit G8). */
  const takenIn = useCallback(
    (you: Pick<ChatYou, 'at' | 'note'>): boolean => estate && isTakenIn(asks, you.note !== null
      ? { lane, at: you.at, channel: 'inbox', note: you.note }
      : { lane, at: you.at, channel: 'pane' }),
    [estate, asks, lane],
  );
  const chatTurns = model?.turns;
  /* THE LAB SWITCH'S DIVIDERS (lib/labSwitch): where each switch stands among the turns drawn. */
  const labHeld = useLabStore((s) => s.lanes[agent.id]?.switches ?? NO_LAB_SWITCHES);
  const threadRows = read?.kind === 'ready' ? read.switches : undefined;
  const labSwitches = useMemo(() => threadSwitches(threadRows, labHeld), [threadRows, labHeld]);
  const takenTurns = useMemo(
    () => new Set((chatTurns ?? []).filter((turn) => turn.you !== null && takenIn(turn.you)).map((turn) => turn.key)),
    [chatTurns, takenIn],
  );
  /* His messages that joined a turn's run, recorded as asks, as one string of keys per turn. */
  const takenJoined = useMemo(() => new Map((chatTurns ?? []).filter((turn) => (turn.also?.length ?? 0) > 0).map((turn) => [
    turn.key, (turn.also ?? []).filter((you) => takenIn(you)).map((you) => you.key).join(' '),
  ])), [chatTurns, takenIn]);

  /* A WAIT THE CHAT CAN SAY: a question in the transcript, a stall, a long quiet. The pane's own proof that the lane is
   * asking him something is the request card's (./RequestCard), which reads it in a reader of its own at the foot of the
   * thread: reading it here redrew the line and jumped the scroll on every move of the attention index (6 Oct 2026
   * 13:18Z), so this chat still does not. */
  const waiting = model !== null && waitingInTerminal({
    asking, pressable: false, status: agent.status, model, lastLineAt, now,
  });
  const question = model?.ask != null;
   
  const quiet = model === null ? null : stillWorkingFor({ status: agent.status, model, lastLineAt, now });
  clock.current.shown = model === null ? '' : `${waiting}|${quiet ?? ''}`;
  

  const plan = useMemo(() => (model === null ? [] : threadPlan(model.turns, {
    askingKey: model.ask !== null ? model.turns[model.turns.length - 1]?.key ?? null : null,
  })), [model]);

  /* A LANE'S NAME AS THE RAIL DRAWS IT ("system" reads "System"), for the Now card and the turn chips; a lane the
   * estate does not hold reads as its own word with a capital. */
  const namesKey = useStore((st) => laneNamesKey(st.projects));
  const namer = useLaneNames();
  const names = useMemo(() => (
    new Map(useStore.getState().projects.flatMap((p) => p.agents.map((a): [string, string] => [a.workspace, a.name])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [namesKey]);
  const name = useMemo<LaneName>(() => {
    return (id: string) => namer.name(id, names.get(id) ?? plainLaneName(id));
  }, [names, namer]);

  /* Where the lane's open question card is: the thread's own reference to it. */
  const askRef = useRef<HTMLElement>(null);

  

  const stageRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const laneStageScope = `${host}\u0000${lane}`;
  const laneStageRoom = useLaneStageRoom(stageRef, onStageRoom, laneStageScope);
  /* THE AGENT'S CHAT BESIDE TAKES ITS TURN WITH THE INBOX COLUMN (lib/projectChatPlace `crewSideStands`): on a stage under
   * the project chat's floor with the column open it steps aside, and a press on an agent folds the column. */
  const columnOpen = useColumnOpen();
  const narrowProject = projectChat?.projectId ?? null;
  useLayoutEffect(() => {
    if (narrowProject !== null) noteChatNarrow(narrowProject, laneStageRoom.narrow);
  }, [narrowProject, laneStageRoom.narrow]);
  

  const stage = useLaneStageSide(null, laneStageScope, stageRef, laneStageRoom);
  const threadAway = stage.shape === 'flip';
  const blankSheet = useStageBlank(agent.id);
  

  const splitHere = stageSide !== null && stageSide.split === true && stageSide.gone === undefined
    && !bare && !(laneStageRoom.splitNarrow ?? laneStageRoom.narrow);
  const beside = splitHere && stageSide !== null && (stageSide.state ?? 'side') === 'side';
  /* THE AGENT'S CHAT BESIDE TAKES ITS TURN WITH THE INBOX COLUMN AND THE PAGE BESIDE (lib/projectChatPlace `crewSideStands`):
   * on a stage under the project chat's floor with the column open it steps aside, and a press on an agent folds the
   * column; while a web page stands beside the project chat it steps aside too. */
  const crewUp = crewSeat !== null && crewSideStands(laneStageRoom.narrow, columnOpen, beside);
  /* THE NEWEST PRESS WINS (lib/projectChatPlace `askSideCard`): a press that asks for the side card (the head's Agents key,
   * an agent's pill, an inbox row) while the page stands beside the project chat lets the page fill the stage, by the
   * page's own size act, so the side card is back beside it. Counted per seat for the window, so a press made while the
   * chat was away still wins when it comes back. */
  const sideAsk = useSideAsked(projectChat?.projectId ?? null);
  const sizeSide = stageSide?.onSize;
  const projectHere = projectChat !== null;
  useLayoutEffect(() => {
    if (!projectHere) return;
    const seen = sideAskSeen.get(agent.id) ?? 0;
    sideAskSeen.set(agent.id, sideAsk);
    if (beside && sideAsk > seen) sizeSide?.('flip');
  }, [projectHere, sideAsk, beside, agent.id, sizeSide]);
  /* The one box reads it (lib/oneBox): a page beside the chat stands over nothing, so the message box stays. */
  useLayoutEffect(() => {
    if (bare) return undefined;
    noteSplitDrawn(agent.id, beside);
    return () => { noteSplitDrawn(agent.id, false); };
  }, [bare, agent.id, beside]);
  /* HIS DRAG OF THE DIVIDER IS MOVING THE PAGE'S PLACE (../lanestage/LaneSplit): handed to the page as the sheet's motion,
   * so a native page is hidden and its picture stands in until he lets go (../lanestage/StageWeb). */
  const [splitSizing, setSplitSizing] = useState(false);
  /* A slim sheet (a note that cannot be drawn, lib/stageNoteListed) leaves the chat under it live, and so does a page
   * beside the chat. */
  const sheetUp = (stageSide !== null && stageSide.gone === undefined && !beside) || blankSheet;
  const foldSheet = useCallback(() => { stageFold(agent.id); }, [agent.id]);
  const escapeSheet = useCallback(() => {
    if (!returnToChat(useStore.getState())) stageFold(agent.id);
  }, [agent.id]);
  /* Set on the node itself, as PaneChat sets it on the grid: React 18 has no word for the attribute. */
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread || !threadAway) return undefined;
    thread.setAttribute('inert', '');
    return () => { thread.removeAttribute('inert'); };
  }, [threadAway]);

  

  const scrollRef = useRef<HTMLDivElement>(null);
  /* While the sheet is up the chat under it keeps its scroll and is never unmounted, but no key reaches it. */
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !sheetUp) return undefined;
    scroll.setAttribute('inert', '');
    return () => { scroll.removeAttribute('inert'); };
  }, [sheetUp]);
  const columnRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  /* Scrolled up to read: drawn, so the new messages pill can stand while he is away from the newest. Set only when the
   * verdict changes, never on every scroll. `heading` holds the verdict still while the pill's own glide runs down. */
  const [away, setAway] = useState(false);
  const awayNow = useRef(false);
  const heading = useRef(false);
  /** Where the chat last moved the view itself, until the browser's scroll event for that move comes in. */
  const moved = useRef<number | null>(null);
  /** He has just opened or closed something in the chat: what that press grows or shrinks is not followed. */
  const folding = useRef(false);
  /** The replies he has seen: everything drawn while he is at the newest (the new messages pill, below). */
  const seen = useRef<ReadonlySet<string>>(new Set());
  

  const placeKey = useRef(chatPlaceKey(host, lane));
  const placeToRestore = useRef<ChatPlace | null>(null);
  const seenToRestore = useRef<ReadonlySet<string> | null>(null);
  /* HIS HAND (silk build S4, lib/chatScroll): when his wheel, a scrolling key or a press on the scroll last moved it, and
   * whether that move went up. Every scroll within a second of it is his; while it went up the newest does not pull him
   * back down. */
  const hand = useRef<{ at: number; up: boolean }>({ at: Number.NEGATIVE_INFINITY, up: false });
  const hisHand = useCallback((up: boolean) => { hand.current = { at: performance.now(), up }; }, []);
  /* THE LINE HE READS while he reads above (lib/chatScroll `readingAnchor`), read whenever his own scroll moves the view,
   * and the chat it was read in, so another lane's line is never this one's. */
  const reading = useRef<ReadingAnchor | null>(null);
  const scopeNow = useRef(laneStageScope);
  scopeNow.current = laneStageScope;
  const keepPlace = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    keepChatPlace(placeKey.current, pinned.current ? null : { scrollTop: el.scrollTop, seen: seen.current });
    const line = reading.current;
    if (pinned.current || line === null || line.key === null) placeLines.delete(placeKey.current);
    else placeLines.set(placeKey.current, { key: line.key, block: line.block, offset: line.offset });
  }, []);
  const verdict = useCallback((isAway: boolean) => {
    if (awayNow.current === isAway) return;
    awayNow.current = isAway;
    setAway(isAway);
  }, []);
  /* THE OLDEST TURN DRAWN AND THE HEIGHT, as the last commit left them, for earlier turns joining above when the line he
   * reads cannot be found again. Held for the lane it was read on: another lane's first turn is not an earlier turn
   * joining this one. */
  const firstKey = plan[0]?.turn.key ?? '';
  const firstNow = useRef(firstKey);
  firstNow.current = firstKey;
  const firstSeen = useRef({ scope: '', first: '', height: 0 });
  /* What the resize observer last reported of the scroll and its column, and whether it watches at all. */
  const reported = useRef<{ on: boolean; scroll: number; column: number }>({ on: false, scroll: -1, column: -1 });
  const resizedSinceReport = useCallback((): boolean => {
    const was = reported.current;
    const el = scrollRef.current;
    const column = columnRef.current;
    if (!was.on || el === null || column === null) return false;
    return Math.abs(el.getBoundingClientRect().height - was.scroll) >= 0.5
      || Math.abs(column.getBoundingClientRect().height - was.column) >= 0.5;
  }, []);
  /**
   * THE ONE SETTLE, after every commit and every resize, nothing while a glide runs or a press of his is settling:
   *   - with him at the newest, the newest at the foot of the view (unless his own hand just moved up);
   *   - with him reading above, the line he reads where it stood (lib/chatScroll `anchorDrift`): whatever grew or shrank
   *     above it (a late picture, a late font, earlier turns joining, a turn's end moving its summary line over its
   *     words), the view moves by exactly that, before the paint. Earlier turns joining above with the line gone move it
   *     by what they added (WebKit keeps no scroll anchor of its own).
   * Each writes only when the view must move (lib/chatScroll `moveView`), so a commit and its resize make one write.
   */
  const settle = useCallback(() => {
    const el = scrollRef.current;
    if (!el || heading.current || folding.current) return;
    if (pinned.current) {
      if (hand.current.up && performance.now() - hand.current.at < HIS_HAND_MS) return;
      /* Already at the foot: nothing is written, so a commit that moved nothing moves nothing (tests/chatNeedsMe). */
      moveView(el, el.scrollHeight);
      /* Where the chat holds the view, written or not: the browser's own clamp, when older turns leave the top and the
       * view stands past the new end, also reaches the scroll handler a frame late, at this offset. A view with nothing
       * to scroll holds nothing. */
      moved.current = el.scrollHeight > el.clientHeight ? el.scrollTop : null;
      return;
    }
    const scope = scopeNow.current;
    const line = reading.current;
    const drift = line === null ? null : anchorDrift(el, line, scope);
    if (drift !== null && line !== null) {
      const wrote = moveView(el, el.scrollTop + drift);
      if (wrote) moved.current = el.scrollTop;
      /* The same line, held where it now stands in the content: read again after a move (a view that could not move as
       * far, at an end, holds the line where it went), else at the place it is kept, so a drift under a point never
       * creeps into the place held. */
      reading.current = wrote ? anchorAgain(el, line, scope) ?? line : { ...line, contentTop: line.offset + el.scrollTop };
      return;
    }
    const was = firstSeen.current;
    if (was.scope === scope && was.first !== '' && firstNow.current !== was.first) {
      if (moveView(el, el.scrollTop + el.scrollHeight - was.height)) moved.current = el.scrollTop;
    }
    reading.current = readingAnchor(el, scope);
  }, []);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < AT_FOOT_PX;
    const ours = moved.current;
    moved.current = null;
    const his = performance.now() - hand.current.at < HIS_HAND_MS;
    if (heading.current) {
      if (!atEnd) return;
      heading.current = false;
    }
    if (atEnd) {
      

      if (!his && !pinned.current && reading.current !== null && resizedSinceReport()) {
        settle();
        keepPlace();
        return;
      }
      pinned.current = true;
      reading.current = null;
      verdict(false);
      keepPlace();
      return;
    }
    /* WHO MOVED IT. Within a second of his wheel, a scrolling key or a press on the scroll, his hand. Else the chat's own
     * move, and the browser's clamp of a view that stood past a shortened end (older turns leaving the top), come back
     * here a frame late, and when the newest grew in that frame they no longer read as the end: the view still stands
     * where the chat held it, so it is the chat's, and the newest is put back in view; while he reads above, the line
     * he reads is read again where the chat kept it. */
    const own = !his && ours !== null && Math.abs(el.scrollTop - ours) <= 1;
    if (own && pinned.current) {
      settle();
      keepPlace();
      return;
    }
    if (own) {
      reading.current = readingAnchor(el, scopeNow.current);
      keepPlace();
      return;
    }
    /* At the foot, a move that is not his hand while the chat's size has changed since the last resize report is the
     * engine's (a clamp, or its own keeping of the foot), told before that report: the newest is put back in view. */
    if (!his && pinned.current && resizedSinceReport()) {
      settle();
      keepPlace();
      return;
    }
    /* NEITHER HIS HAND NOR THE CHAT'S: the engine moved the view itself (WebKit keeps its distance from the foot when a
     * turn leaves the top, and tells it a frame before the resize report the chat settles in). When the line he reads
     * moved in the content too, it is put back first, so the move is never taken for his and the line is never lost. */
    if (!his && !pinned.current && reading.current !== null) {
      const shift = anchorShift(el, reading.current, scopeNow.current);
      if (shift !== null && Math.abs(shift) >= 1) {
        settle();
        keepPlace();
        return;
      }
    }
    pinned.current = false;
    reading.current = readingAnchor(el, scopeNow.current);
    verdict(true);
    keepPlace();
  }, [settle, verdict, keepPlace, resizedSinceReport]);
  /** Settle, then note the oldest turn and the height it settled over, for earlier turns joining before the next one. */
  const settleAndNote = useCallback(() => {
    settle();
    const el = scrollRef.current;
    if (el !== null) firstSeen.current = { scope: scopeNow.current, first: firstNow.current, height: el.scrollHeight };
  }, [settle]);
  /* ANOTHER LANE IN THE SAME CHAT starts where he left it. A lane he left at its newest, or never scrolled, starts at
   * its newest, followed, with nothing new, as always: before the commit's own follow below, so the first paint of the
   * other lane is already at its foot. A lane he left scrolled up to read (lib/chatPlace) is not followed, reads as
   * away at once, and has its view put back by the commit's own effect below, as soon as its rows are drawn. */
  useLayoutEffect(() => {
    placeKey.current = chatPlaceKey(host, lane);
    const place = chatPlaceOf(placeKey.current);
    moved.current = null;
    heading.current = false;
    reading.current = null;
    hand.current = { at: Number.NEGATIVE_INFINITY, up: false };
    placeToRestore.current = place;
    seenToRestore.current = place === null ? null : place.seen;
    pinned.current = place === null;
    awayNow.current = place !== null;
    setAway(place !== null);
  }, [host, lane]);
  useLayoutEffect(() => {
    const place = placeToRestore.current;
    const el = scrollRef.current;
    if (place !== null && el !== null && model !== null) {
      placeToRestore.current = null;
      /* Back where he left it: the line he read at the place it stood, when it is drawn again; else the same offset. */
      const line = placeLines.get(placeKey.current);
      const drift = line === undefined ? null : heldLineDrift(el, line);
      moveView(el, drift === null ? place.scrollTop : el.scrollTop + drift);
      reading.current = readingAnchor(el, laneStageScope);
    }
    /* ONE WRITE A FRAME (silk build S4): a commit that changed the chat's size leaves its settle to the resize observer,
     * whose report comes after the layout and before this frame's paint, once for every commit of the frame (the
     * follower's commit and a reply's next words can land in one frame). A commit that changed no size (a lane opened at
     * the same height, a turn's end moving its summary line over its words) settles here, as no report will come. */
    if (!resizedSinceReport()) settleAndNote();
    else if (pinned.current) {
      /* The write waits for the report, but where the chat holds the view is noted now, as the settle notes it: a turn
       * leaving the top as a new one lands can make the browser clamp the view, and that clamp reaches the scroll handler
       * before the report does; read at this offset it is the chat's own, never his hand letting go of the foot. */
      const el = scrollRef.current;
      if (el !== null) moved.current = el.scrollHeight > el.clientHeight ? el.scrollTop : null;
    }
  });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const column = columnRef.current;
    if (!el || !column || typeof ResizeObserver !== 'function') return undefined;
    const note = (): void => {
      reported.current = { on: true, scroll: el.getBoundingClientRect().height, column: column.getBoundingClientRect().height };
    };
    note();
    const watch = new ResizeObserver(() => { note(); settleAndNote(); });
    watch.observe(el);
    watch.observe(column);
    return () => {
      watch.disconnect();
      reported.current = { on: false, scroll: -1, column: -1 };
    };
  }, [settleAndNote]);
  

  const chatNote = useChatNoteHere(agent.id, host, lane);
  const showChatNote = useChatNoteView({ note: chatNote.note, scrollRef, pinned, moved, verdict });
  /* THE NOTE EACH FINISHED TURN FILED (lib/turnSteps `turnNotes`), drawn under the turn's answer in its set space; the
   * note he opened in this chat stands at its own place instead, never twice. Held off by the one gate,
   * NOTES_IN_THE_CHAT. The inbox's list keeps its object for a sweep that brought nothing, so nothing here is worked
   * out again for one. */
  const answers = useStore((s) => s.answers);
  /* HIS STOPS ON THIS LANE (lib/laneStop; Stop on its row): one quiet line each, after the turn it stopped. */
  const stops = useLaneStops((s) => s.stops[agent.id] ?? NO_STOPS);
  const openNoteFile = chatNote.note?.file ?? null;
  const turnNoteRows = useMemo(
    () => (NOTES_IN_THE_CHAT && noBand && model !== null
      ? turnNotes(model.turns, laneRows(feedRows(answers), { host, lane }), openNoteFile)
      : new Map<string, AnswerRowRead>()),
    [noBand, model, answers, host, lane, openNoteFile],
  );
  /* A PRESS OF HIS ON SOMETHING THAT OPENS (a lane's line, the rest of a reply, a run of code, the turn's chips) keeps
   * what he pressed where it is: the follow rests until the browser has drawn and measured what the press changed (two
   * frames: the first runs before that frame's size reports, the second after). */
  const onPressCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[aria-expanded]') == null) return;
    folding.current = true;
    const settle = () => { folding.current = false; };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(settle));
    } else {
      window.setTimeout(settle, 50);
    }
  }, []);
  

  const messageKeys = useMemo(() => {
    if (model === null) return [];
    return plan.flatMap((item) => (item.question || item.line ? [] : drawnReplies(item.turn, item.index === model.turns.length - 1, model)));
  }, [model, plan]);
  /* Read from the verdict as it stands now, which a lane he comes back to scrolled up has already set in this commit;
   * that lane's replies he had seen come back with his place. */
  useLayoutEffect(() => {
    const held = seenToRestore.current;
    seenToRestore.current = null;
    if (held !== null) seen.current = held;
    else if (!awayNow.current) seen.current = new Set(messageKeys);
  }, [away, messageKeys]);
  let fresh = 0;
  if (away) {
    let last = -1;
    messageKeys.forEach((key, i) => { if (seen.current.has(key)) last = i; });
    fresh = messageKeys.slice(last + 1).filter((key) => !seen.current.has(key)).length;
  }
  /* A GLIDE HE BREAKS OFF (a wheel up while it runs) never reaches the bottom, so the held verdict is let go once the
   * glide must have ended and the real one read again: a reader who scrolled back up is never pulled down by the next
   * reply. */
  const glideTimer = useRef<number | null>(null);
  useEffect(() => () => { if (glideTimer.current !== null) window.clearTimeout(glideTimer.current); }, []);
  const toNewest = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    /* REDUCED MOTION IS RESPECTED: the view goes at once; otherwise it glides, and the verdict holds still till it lands. */
    const still = typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pinned.current = true;
    awayNow.current = false;
    setAway(false);
    keepPlace();
    if (!still && typeof el.scrollTo === 'function') {
      heading.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      if (glideTimer.current !== null) window.clearTimeout(glideTimer.current);
      glideTimer.current = window.setTimeout(() => {
        glideTimer.current = null;
        heading.current = false;
        onScroll();
      }, GLIDE_MS);
    } else {
      moveView(el, el.scrollHeight);
      moved.current = el.scrollTop;
    }
  }, [onScroll, keepPlace]);
  /* HIS HAND ON THE SCROLL (lib/chatScroll): his wheel, a key that scrolls, or a press on the scroll itself (its bar). */
  const onWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => { hisHand(event.deltaY < 0); }, [hisHand]);
  const onScrollKey = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (SCROLL_KEYS.has(event.key)) hisHand(UP_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey));
  }, [hisHand]);
  const onScrollPress = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) hisHand(false);
  }, [hisHand]);
  const readKey = read?.kind === 'ready' ? read.key : undefined;
  const onShowEarlier = useCallback(() => {
    if (readKey !== undefined) showEarlierChat(readKey);
    showEarlierCodexChat(host, lane);
  }, [readKey, host, lane]);
  

  const seekingRead = read?.kind === 'ready' && read.seeking === true;
  const [seekLate, setSeekLate] = useState(false);
  useEffect(() => {
    setSeekLate(false);
    if (!seekingRead) return undefined;
    const timer = window.setTimeout(() => setSeekLate(true), chatLoadBound);
    return () => window.clearTimeout(timer);
  }, [seekingRead, readKey]);
  /* FIND WHAT YOU SAID (pitch 81, ask 270243): a row pressed in find opens this lane and asks for one turn of his. The
   * chat draws as many of his turns as that needs (lib/laneChatFollow `showChatTurns`, the walk Show earlier uses, so a
   * turn older than the loaded window is read too), then brings his message into view, as his own scroll would, and
   * marks it for a moment. */
  const askedFocus = useSaidFocus();
  const focusHere = askedFocus !== null && askedFocus.host === host && askedFocus.lane === lane ? askedFocus : null;
  useEffect(() => {
    if (focusHere === null) return;
    if (readKey !== undefined) showChatTurns(readKey, focusHere.need);
    showCodexChatTurns(host, lane, focusHere.need);
  }, [focusHere, readKey, host, lane]);
  const focusTurn = focusHere !== null && model !== null ? focusedTurn(model.turns, focusHere) : null;
  useEffect(() => {
    if (focusHere === null || focusTurn === null) return;
    const el = scrollRef.current;
    const mine = el?.querySelector<HTMLElement>(`[data-lane-chat-key="${CSS.escape(`you:${focusTurn.key}`)}"]`) ?? null;
    if (el === null || mine === null) return;
    clearSaidFocus(focusHere);
    /* Read as his own hand: the chat stops following its newest and keeps this line where it stands. */
    hand.current = { at: performance.now(), up: true };
    if (typeof mine.scrollIntoView === 'function') mine.scrollIntoView({ block: 'center' });
    mine.setAttribute('data-find-said', 'found');
    window.setTimeout(() => mine.removeAttribute('data-find-said'), FOUND_MARK_MS);
  }, [focusHere, focusTurn]);

  /* FIND IN THIS CHAT (pitch 86; lib/chatFind, ./ChatFindBar). Open while Command F asked for it in this lane's chat and
   * nothing stands over the chat: a sheet that comes up closes it, as Escape would, so the stage keeps its own Escape;
   * an overlay that opens (the palette, glance, a dialog) closes it too, so his next Escape is the overlay's, never the
   * bar's under it. */
  const chatFind = useChatFind(lane);
  const overlayUp = useStore((s) => overlayIsOpen(s));
  const findOpen = chatFind.open && !sheetUp && !overlayUp;
  const [findQuery, setFindQuery] = useState('');
  useEffect(() => { if (!findOpen) setFindQuery(''); }, [findOpen]);
  useEffect(() => { if (chatFind.open && (sheetUp || overlayUp)) closeChatFind(); }, [chatFind.open, sheetUp, overlayUp]);
  /* A match comes into view as his own hand would bring it (lib/chatScroll): the chat reads the move as his and does not
   * pull him back to the newest, and the match stands in the middle of the view. */
  const revealFound = useCallback((box: { top: number; height: number }) => {
    const el = scrollRef.current;
    if (el === null) return;
    const view = el.getBoundingClientRect();
    const middle = (el.clientHeight - Math.min(box.height, el.clientHeight)) / 2;
    const top = Math.max(0, Math.round(el.scrollTop + (box.top - view.top) - middle));
    if (top === el.scrollTop) return;
    hisHand(top < el.scrollTop);
    el.scrollTop = top;
  }, [hisHand]);

  /* A PATH IN THE AGENT'S REPLY OPENS BESIDE THE CHAT, in the document pane, on the lane's own host (lib/chatDoors
   * `chatDoorTarget`, as the project chat resolves it), through the same store door a path pressed in the terminal
   * opens by. A picture opens in the chat's own viewer. */
  const openers = useMemo<ChatOpeners>(() => ({
    openPicture: setViewing,
    openFile: (path: string) => {
      const target = chatDoorTarget(path, { host, cwd: '' });
      if (target === null) return;
      onOpenElsewhere?.();
      const opened = useStore.getState().openDoc(target);
      if (!opened.ok) reportFailure(CHAT_WORDS.noDocRoom, opened.detail);
    },
    openLink: (url: string) => { onOpenElsewhere?.(); return openWebLink(url, onOpenElsewhere ? undefined : agent.id); },
  }), [host, agent.id, onOpenElsewhere]);

  

  const [dayOpenOn, setDayOpenOn] = useState<string | null>(null);
  const dayOpen = dayOpenOn === laneStageScope;
  const bandRef = useRef<HTMLElement>(null);
  const toggleDay = useCallback(() => {
    setNow(Date.now());
    setDayOpenOn((open) => (open === laneStageScope ? null : laneStageScope));
  }, [laneStageScope]);
  clock.current.used = !noBand || dayOpen;
  const closeDay = useCallback(() => setDayOpenOn(null), []);
  const who = namer.name(agent.workspace, agent.name, host);
  const dayItems = useMemo(
    () => (dayOpen ? laneDay(model, nextAsks, helpersLive, now, name, who) : []),
    [dayOpen, model, nextAsks, helpersLive, now, name, who],
  );
  /* A PRESS ON AN ITEM THAT NAMES SOMETHING (the lane's ruling c of 13 Oct 2026, kept from the roadmap side) opens it by
   * the app's own openers and nothing new: a note of his inbox through the store's `openAnswer` (which shows an eval as
   * an eval and puts any other note in the one sheet), a file through the same `openDoc` the doors above use. The lane's
   * own question in the chat is brought into view with the keyboard on its card. */
  const onDayOpen = useCallback((door: RoadmapDoor) => {
    if (door.kind === 'question') {
      const card = askRef.current;
      if (card === null) return;
      if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'center' });
      if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
      card.focus({ preventScroll: true });
      return;
    }
    onOpenElsewhere?.();
    const store = useStore.getState();
    const opened = door.kind === 'note'
      ? store.openAnswer(door.lane, door.file)
      : store.openDoc({ kind: 'remote', host: '', path: door.path });
    if (!opened.ok) reportFailure(CHAT_WORDS.noDocRoom, opened.detail);
  }, [onOpenElsewhere]);

  /* THE PAGE ON THE STAGE, for the doors above (ruling 26): every file door whose own target is that page reads as open
   * for as long as a card is drawn, a card on its way out included, so the one small word comes and goes on the frame
   * the chat is laid out again for the card anyway. A door finds its target as `openFile` does. */
  const stageDocumentKey = stageSide?.documentKey ?? null;
  const stageDoor = useMemo<StageDoor | null>(() => (stageDocumentKey === null ? null : {
    openKey: stageDocumentKey,
    keyOf: (path: string) => {
      const target = chatDoorTarget(path, { host, cwd: '' });
      return target === null ? null : documentKey(target);
    },
  }), [stageDocumentKey, host]);

  

  

  

  const typed = pending;
  const newestSend = typed[typed.length - 1];
  

  const provedWorking = newestSend?.kind === 'echo' && newestSend.mark === 'read' && lineAside;
  const thinkingAhead = newestSend?.kind === 'echo'
    && (newestSend.mark === 'sending' || newestSend.mark === 'sent' || newestSend.mark === 'read')
    && noBand && model !== null && !model.open && model.queued.length === 0
    && (provedWorking || Date.now() - newestSend.at < THINKING_AHEAD_MS)
    ? newestSend.key : null;
  /* The let-go of that line needs a draw of its own: the clock above stays quiet for an idle lane, so one timeout is armed
   * for the moment the line is due to go, only while the line is drawn. */
  const thinkingSince = thinkingAhead !== null && newestSend ? newestSend.at : null;
  useEffect(() => {
    if (thinkingSince === null) return undefined;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, thinkingSince + THINKING_AHEAD_MS - Date.now()) + 20);
    return () => window.clearTimeout(timer);
  }, [thinkingSince]);
  /* HIS NEWEST MESSAGE (polish pass change 1, `NewestYouContext`): the newest send the transcript has no turn for yet,
   * else the newest turn of the thread's plan that draws his bubble (not a machine's line, not a question alone). */
  let newestYouKey: string | null = newestSend?.key ?? null;
  for (let i = plan.length - 1; newestYouKey === null && i >= 0; i -= 1) {
    const item = plan[i];
    if (item.turn.you !== null && !item.question && !(item.line && item.turn.machine != null)) {
      const joined = item.turn.also ?? [];
      newestYouKey = joined.length > 0 ? `you:${joined[joined.length - 1].key}` : `you:${item.turn.key}`;
    }
  }
  const sends = typed.map((p) => (
    <div key={p.key} className={css.turn} data-lane-chat-turn={p.kind === 'echo' ? 'echo' : 'queued'}>
      {p.kind === 'echo' ? (
        <You
          text={p.echo.words}
          at={p.echo.at}
          mark={p.mark}
          recorded={false}
          images={p.echo.images}
          replyTo={p.echo.replyTo}
          note={p.echo.note}
          onOpenPicture={setViewing}
          echo={p.mark === 'queued' ? 'queued' : 'echo'}
          send={p.echo.send}
          newest={p.key === newestYouKey}
        />
      ) : (
        <You
          text={p.queued.text}
          at={p.queued.at}
          mark={p.queued.taken ? 'read' : 'queued'}
          recorded={false}
          replyTo={p.queued.replyTo}
          note={p.queued.note}
          onOpenPicture={setViewing}
          echo="queued"
          newest={p.key === newestYouKey}
        />
      )}
      {p.key === thinkingAhead && p.kind === 'echo' && lineAside && (
        /* While the header draws the live line the thinking row keeps only its room (task 315), so the seat going to
           working moves nothing. */
        <HeldRoom who={namer.name(agent.workspace, agent.name, host)}><TurnSteps block={thinkingBlock(p.key, p.at)} aside /></HeldRoom>
      )}
      {p.key === thinkingAhead && p.kind === 'echo' && !lineAside && (
        <section className={css.agent} data-lane-chat-agent="" data-lane-chat-thinking-ahead=""
          {...agentGroup(namer.name(agent.workspace, agent.name, host), projectChat !== null)}>
          <Eyebrow who={namer.name(agent.workspace, agent.name, host)} />
          {/* The row under way the turn's own block draws when his row lands (./TurnSteps), so nothing changes then. */}
          <TurnSteps block={thinkingBlock(p.key, p.at)} />
        </section>
      )}
    </div>
  ));

  const chatNoteDrawn = !NOTES_IN_THE_CHAT || chatNote.note === null ? null : (
    <ChatNoteSlot
      key={`chat-note:${chatNote.note.host}\u0000${chatNote.note.file}`}
      note={chatNote.note}
      seat={agent.id}
      who={namer.name(agent.workspace, agent.name, host)}
      onShow={showChatNote}
    />
  );
  /* Among the turns when the chat has them; else under what it says. */
  let chatNoteInThread = false;
  let body: ReactNode;
  if (failed && model === null) {
    

    body = (
      <>
        <p className={css.quietLine} data-lane-chat-failed="">
          {CHAT_WORDS.couldNotRead}
        </p>
        {sends}
      </>
    );
  } else if (read === null || read.kind !== 'ready') {
    

    body = (
      <>
        {sends.length === 0 && (
          <p className={cx(css.quietLine, css.loading)} data-lane-chat-reading="" data-lane-chat-loading="" role="status">
            {CHAT_WORDS.reading}
          </p>
        )}
        {sends}
      </>
    );
  } else if (model !== null && plan.length === 0 && typed.length === 0 && model.earlier === null
    && (projectChat === null || handoffs.length === 0)) {
    

    const worked = model.turns.length > 0;
    body = (
      <>
        <p className={css.quietLine} data-lane-chat-empty={worked ? 'worked' : ''}>
          {worked ? CHAT_WORDS.emptyWorked : CHAT_WORDS.empty}
        </p>
      </>
    );
  } else {
    const turns = model?.turns ?? [];
    

    const arrivedNow = arrivedSays.current;
    chatNoteInThread = true;
    const chatAt = planSlot(plan, chatNoteSlot(turns, chatNote.filedAt));
    /* NEVER "LATELY" BEFORE THE WALK HAS LOOKED (walk A, take tb86fca5, 26 Oct 2026 00:43Z, the Fixes lane on
     * 9b56fe79: "Nothing has been said here lately." stood for 23 to 35 s, then his turn of 23 Oct came in). Nothing of
     * his drawn while the history read is still looking for his turns (lib/laneChatFollow `seeking`) is the one loading
     * state, "Chat loading", under "Show earlier", whose press skips the first visit's beat of wait as it always did
     * (lib/laneChatFollow `showEarlierChat`, the one path). "Lately" is said only once the read has looked and stopped
     * short of the start. Past the bound (`seekLate`) the search ends as the chat's own loading ends: one plain line,
     * "The chat could not be read.", with no press of its own. ALL MACS: a pure rule over the read, the same on every
     * Mac. */
    const seekingHis = seekingRead && plan.length === 0 && typed.length === 0;
    const seekEnded = seekingHis && seekLate;
    /* THE LAB SWITCH'S DIVIDERS (lib/labSwitch): each stands before the first turn drawn that began at or after it. The
     * turn keeps its own key, so nothing of the chat is drawn again for a switch. */
    const labPlaces = switchPlaces(plan.map((item) => item.turn.startedAt), labSwitches);
    const labWrap = (key: string, here: LabSwitch[] | undefined, node: JSX.Element): JSX.Element => (here === undefined ? node : (
      <Fragment key={key}>
        {here.map((sw) => <LabDivider key={`lab:${sw.at}`} sw={sw} />)}
        {node}
      </Fragment>
    ));
    /* THE PROJECT CHAT'S HANDOFF CARDS (lib/projectChat, B): each job the Lead handed out stands where it fell in time,
     * after the last turn that began at or before it, the cards of one place in one stack. None outside a project chat. */
    const handoffStacks = new Map<number, JSX.Element>();
    const lineStacks = new Map<number, JSX.Element>();
    if (projectChat !== null && chatLines.length > 0) {
      const byItem = new Map<number, ProjectChatLine[]>();
      for (const [place, list] of chatLinePlaces(turns, chatLines)) {
        const item = planSlot(plan, place);
        byItem.set(item, [...(byItem.get(item) ?? []), ...list]);
      }
      for (const [item, list] of byItem) {
        lineStacks.set(item, <ChatLineStack key={`lines:${list[0].key}`} project={project} lines={list} leadId={projectChat.lead} />);
      }
    }
    if (projectChat !== null && handoffs.length > 0) {
      const newest = newestHandoffs(handoffs);
      const byItem = new Map<number, Handoff[]>();
      for (const [place, list] of handoffPlaces(turns, handoffs)) {
        const item = planSlot(plan, place);
        byItem.set(item, [...(byItem.get(item) ?? []), ...list]);
      }
      for (const [item, list] of byItem) {
        handoffStacks.set(item, <HandoffStack key={`handoffs:${list[0].key}`} project={project} handoffs={list} newest={newest} />);
      }
    }
    /* The agents' lines stand after the handoff cards of their place. */
    for (const [item, stack] of lineStacks) {
      const cards = handoffStacks.get(item);
      handoffStacks.set(item, cards === undefined ? stack : <Fragment key={`place:${item}`}>{cards}{stack}</Fragment>);
    }
    const placed = withHandoffStacks(
      plan.map(({ turn, index: i, question: questionOnly, line }, at) => labWrap(turn.key, labPlaces.get(at), (line && turn.machine != null
            /* HIS BY PROOF (lib/chatProvenance): a machine's row that came with his marks is one quiet line, never his. */
            ? <MachineLine key={turn.key} machine={turn.machine} /> : (
            <Turn
              key={turn.key}
              turn={turn}
              latest={i === turns.length - 1}
              model={model!}
              who={namer.name(agent.workspace, agent.name, host)}
              held={waiting}
              question={question}
              takenIn={takenTurns.has(turn.key)}
              askRef={askRef}
              onOpenPicture={setViewing}
              live={noBand && i === turns.length - 1 && turn.endedAt === null}
              arrived={arrivedSays.current}
              questionOnly={questionOnly}
              space={noBand}
              note={turnNoteRows.get(turn.key) ?? null}
              arrivedHere={arrivedNow.size === 0 ? '' : turn.rows.filter((row) => arrivedNow.has(row.key)).map((row) => row.key).join(' ')}
              lineAside={lineAside}
              atRest={atRest}
              onSendAgain={sendHisAgain}
              quiet={i === turns.length - 1 ? quiet : null}
              takenAlso={takenJoined.get(turn.key) ?? ''}
            />
          )))),
      handoffStacks,
    );
    body = (
      <>
        {model !== null && model.earlier !== null && !seekEnded && (
          <EarlierLine earlier={model.earlier} onShowEarlier={onShowEarlier} />
        )}
        {seekingHis && !seekEnded && (
          <p className={cx(css.quietLine, css.loading)} data-lane-chat-reading="" data-lane-chat-loading="" data-lane-chat-seeking=""
            role="status">
            {CHAT_WORDS.reading}
          </p>
        )}
        {seekEnded && (
          <p className={css.quietLine} data-lane-chat-failed="">
            {CHAT_WORDS.couldNotRead}
          </p>
        )}
        {/* NEVER THE EARLIER LINE ALONE (journeys press, 25 Oct 2026 05:47Z, step 03): with nothing of his drawn yet the
            chat says so in one quiet line under it. */}
        {model !== null && model.earlier !== null && plan.length === 0 && typed.length === 0 && !seekingHis && (
          <p className={css.quietLine} data-lane-chat-empty-recent="">{CHAT_WORDS.emptyRecent}</p>
        )}
        {insertAtSlots(withChatNote(placed.drawn, chatNoteDrawn, placed.at(chatAt)), stops.map((mark) => {
          /* After the turn that was at work when he pressed Stop: the newest turn begun by then, as a note's place is
             found; one place further on when the chat's note stands before it. */
          const slot = placed.at(planSlot(plan, chatNoteSlot(turns, mark.at)));
          return {
            slot: slot + (chatNoteDrawn !== null && placed.at(chatAt) <= slot ? 1 : 0),
            item: (
              <p key={`stop:${mark.at}`} className={css.runLine} data-lane-chat-stop="">{stoppedWords(mark.workedMs)}</p>
            ),
          };
        }))}
        {/* A switch after every turn drawn stands under them (lib/labSwitch). */}
        {(labPlaces.get(plan.length) ?? []).map((sw) => <LabDivider key={`lab:${sw.at}`} sw={sw} />)}
        {/* His sends the transcript has no turn for yet, under the agent's work, each with its one mark (see `sends`). */}
        {sends}
        {/* The read failed and the last good history stands: one line says so, under it (lib/chatLastGood). */}
        {failed && (
          <p className={css.quietLine} data-lane-chat-failed="held">{CHAT_WORDS.couldNotReadHeld}</p>
        )}
      </>
    );
  }

  /* THE PIECE'S ONE SHEET, over the chat card or beside the chat: the same sheet and the same head either way, with the
   * size control wherever the page may stand beside the chat (see THE BROWSER BESIDE THE CHAT above). */
  const pieceSheet = (side: StageSide, at: 'over' | 'beside'): JSX.Element => (
    <LaneSheet
      key={side.key}
      pieceKey={side.key}
      kind="piece"
      mark={side.mark}
      name={side.name}
      address={side.address ?? ''}
      body={side.body}
      onClose={side.onClose}
      onEscape={side.onEscape}
      gone={side.gone}
      keep={side.keep}
      head={side.head}
      {...(splitHere && side.onSize !== undefined ? { size: side.state ?? 'side', onSize: side.onSize } : {})}
      beside={at === 'beside'}
      {...(at === 'beside' ? { motion: { move: null, leaving: false, sizing: splitSizing } } : {})}
    />
  );

  

  return (
    <div
      className={css.chat}
      data-lane-chat={lane}
      data-lane-chat-waiting={waiting ? '' : undefined}
      data-lane-chat-bare={bare ? '' : undefined}
    >
      <div className={css.laneStageFrame}>
        <div
          ref={stageRef}
          className={css.laneStage}
          data-lane-stage={stage.shape}
          data-lane-stage-narrow={laneStageRoom.narrow ? '' : undefined}
          data-lane-stage-move={stage.move ?? undefined}
          data-project-chat={projectChat === null ? undefined : projectChat.projectId}
        >
          <div className={css.laneStageBar} data-lane-stage-bar="">
            <div className={css.laneStageStrip} data-lane-stage-strip="">{stage.strip}</div>
          </div>
          <div className={css.laneStageContent} data-lane-split={beside ? '' : undefined}>
            <LaneStageSeam />
            <LaneStagePlate />
            {/* THE CHAT'S COLUMN: the timeline band above the chat card (the Hairline way, 14 Oct 2026), so the band
                never scrolls with the chat and never pushes it down (./TimelineBand). With no band (the stage
                prototype, change a), the chat card takes the whole column and the lane's work shows in the thread. */}
            <div className={css.chatColumn} data-lane-chat-column="">
            {!noBand && (
              <TimelineBand
                model={model}
                lane={laneStageScope}
                agentId={agent.id}
                asks={nextAsks}
                helpersLive={helpersLive}
                now={now}
                name={name}
                onPress={toggleDay}
                open={dayOpen}
                bandRef={bandRef}
              />
            )}
            <div className={css.chatCard} data-lane-chat-thread-card="" ref={threadRef}>
              {findOpen && (
                <ChatFindBar
                  columnRef={columnRef}
                  query={findQuery}
                  onQuery={setFindQuery}
                  asked={chatFind.asked}
                  drawn={model}
                  turnsDrawn={model?.turns.length ?? 0}
                  earlier={model?.earlier ?? null}
                  onShowEarlier={onShowEarlier}
                  onReveal={revealFound}
                />
              )}
              <div
                className={css.scroll}
                ref={scrollRef}
                onScroll={onScroll}
                onClickCapture={onPressCapture}
                onWheel={onWheel}
                onKeyDown={onScrollKey}
                onPointerDown={onScrollPress}
                data-lane-chat-scroll=""
              >
                <ChatWebLinkContext.Provider value={openers.openLink}>
                <ChatOpenersContext.Provider value={openers}>
                  <ChatNamesContext.Provider value={projectChat !== null}>
                  <NewestYouContext.Provider value={newestYouKey}>
                  <StageDoorContext.Provider value={stageDoor}>
                    <ChatFindQueryContext.Provider value={findOpen ? findQuery : ''}>
                    <div className={css.column} ref={columnRef}>
                      {body}
                      {!chatNoteInThread && chatNoteDrawn}
                      {/* The terminal's link, said quietly under what the chat has (`linkQuiet`). */}
                      {linkQuiet !== null && (
                        <p className={css.quietLine} data-lane-chat-quiet="" role="status">{linkQuiet}</p>
                      )}
                      {/* A request the lane holds, at the foot of the thread in every state of it (./RequestCard). */}
                      <LaneRequest
                        agentId={agent.id}
                        ptyId={ptyId}
                        who={namer.name(agent.workspace, agent.name, host)}
                        chatAsks={question}
                      />
                    </div>
                    </ChatFindQueryContext.Provider>
                  </StageDoorContext.Provider>
                  </NewestYouContext.Provider>
                  </ChatNamesContext.Provider>
                </ChatOpenersContext.Provider>
                </ChatWebLinkContext.Provider>
              </div>
              {fresh > 0 && (
                <button
                  type="button"
                  className={cx(css.label, css.newPill)}
                  data-lane-chat-new={String(fresh)}
                  onClick={toNewest}
                >
                  <DownIcon />
                  {CHAT_WORDS.newMessages(fresh)}
                </button>
              )}
              {/* THE LANE'S DAY over the top of this card, above the thread and under the one sheet (./HairlineView). */}
              {dayOpen && <HairlineView items={dayItems} bandRef={bandRef} onOpen={onDayOpen} onClose={closeDay} />}
              {/* THE ONE SHEET, over this card only: the piece the seat holds, or the browser key's blank sheet. */}
              {/* HIS PLACE IN THE PIECE IS KEPT PER LANE (lib/docPlace): the piece below names the lane it stands in. */}
              <DocPlaceScope.Provider value={chatPlaceKey(host, lane)}>
              {stageSide !== null ? (
                beside ? null : pieceSheet(stageSide, 'over')
              ) : blankSheet ? (
                <LaneSheet
                  kind="blank"
                  mark={<SetGlyph name="face-web" size={15} />}
                  name={LANE_SHEET_WORDS.noPageTitle}
                  address=""
                  onClose={foldSheet}
                  onEscape={escapeSheet}
                />
              ) : null}
              </DocPlaceScope.Provider>
            </div>
            </div>
            {/* THE BROWSER BESIDE THE CHAT (THE BROWSER BESIDE THE CHAT above; ../lanestage/LaneSplit): the piece's one sheet in
                the box at the chat column's right, the chat live beside it. A project's chat draws it too since 1 Dec 2026,
                and the side cards below step aside while it stands. */}
            {beside && stageSide !== null && (
              <LaneSplit
                seat={agent.id}
                beforeSize={stageSide.beforeSize}
                onSizing={setSplitSizing}
                onEscape={stageSide.onEscape ?? stageSide.onClose}
              >
                <DocPlaceScope.Provider value={chatPlaceKey(host, lane)}>
                  {pieceSheet(stageSide, 'beside')}
                </DocPlaceScope.Provider>
              </LaneSplit>
            )}
            {/* THE CHAT OF THE AGENT WHOSE PILL IS PRESSED, BESIDE THE PROJECT CHAT (../projectChat/CrewSide): the stage's
                side card at the content row's right, so the pane under the chat never changes size. */}
            {projectChat !== null && crewSeat !== null && crewUp && (
              <CrewSide
                key={crewSeat.id}
                project={project}
                agent={crewSeat}
                body={<BesideChat project={project} agent={crewSeat} />}
              />
            )}
            {
}
            {projectChat !== null && crewSeat === null && (
              <AgentsPanel project={project} leadId={projectChat.lead} narrow={laneStageRoom.narrow} pageBeside={beside} />
            )}
          </div>
        </div>
      </div>
      {viewing !== null && <PictureView picture={viewing} host={host} onClose={closePicture} />}
    </div>
  );
}
