


import { invoke } from '@tauri-apps/api/core';
import { reportFailure, reportNotice } from './alert';
import { ASK_SENTENCES, usageLimitSentence } from './askWords';
import { isPublicEdition } from './edition';
import { chromeActionable, chromeCopyMode, type ChromeScan } from './chrome';
import { deliverDraft, deliverSequence, type DeliveryFailure } from './composer';
import {
  clearForPick, preserveLaneComposer, restoreDraft,
  type ClearEnd, type ComposerPreserve, type DraftBelt, type RestoreEnd, type SavedDraft,
} from './composerPreserve';
import { seatForAddress, type LaneAddress } from './laneMap';
import { isTauri, writePty } from './pty';
import {
  beginReplyAttempt,
  finishReplyAttempt,
  finishUntypedAttempt,
  queueLaneReply,
  startReplyDelivery,
  prepareReply,
  replyFiled,
  flushReplyOutbox,
  markReplyTyping,
  clearReplyTyping,
  markReplyUnsure,
  markReplyLateEnter,
  replyAttemptMark,
  replyLateEnterGiven,
  nothingReached,
  MAY_NOT_HAVE_SENT_HEADLINE,
  MAY_NOT_HAVE_SENT_DETAIL,
} from './replyRetry';
import { paneScan, paneScanAt } from './veil';
import { pasteWatch, type PasteWatch } from './pasteWatch';
import { dropChatEcho, noteChatSend } from './chatEcho';
import { EARLIER_STUCK_REASON, UNREACHED_REASON, waitHeadline, waitSentence } from './replyWaitWords';
import { recordHisSend } from './hisSends';
import { laneNamer } from './laneNames';
import { chatDoorFor } from './replyChatDoor';
import type { NoticeDoor } from './notices';
import type { Project, Session } from '../types/estate';
import {
  filedBesideSentence, framedReply, holdsPressAnswersRoot, pressAnswersRootNamed, pressAnswersRootRead,
  replyFileRequest, replyFrame, type ReplyFiling,
} from './replyGrammar';
import { notedAgentInstance } from './inboxMarks';
import { notedPressCopy, pressCopyClosed } from './pressCopy';
import { PRESS_LANE_PREFIX } from './laneAdoptRecord';
import { watchLateEnter } from './lateEnter';
import { journalSend } from './sendJournal';
import { LANE_TURN_LINES, takeLaneTurn, type LaneTurn } from './laneTurn';

/* THE GRAMMAR LIVES IN lib/replyGrammar (2026-09-26): the reply file's name
 * and bytes, the frame line and the framed words moved there verbatim, pure,
 * so the phone API can import the same file. Re-exported here so every file
 * that imported them from lib/reply still does, unchanged. REPLIES_DIR stays
 * below: it names where the core writes, which the grammar never does, and the
 * real app walk pins its spelling in this file. */
export {
  replyStamp, replyFileName, replyNote, filedBesideSentence, replyFrame, framedReply,
} from './replyGrammar';
export type { ReplyFiling } from './replyGrammar';



export type ReplyTyping = 'types' | 'files' | 'holds';
export function replyTyping(lane?: string | null): ReplyTyping {
  if (holdsPressAnswersRoot() || pressAnswersRootNamed()) return pressCopySends(lane) ? 'types' : 'files';
  if (notedAgentInstance() && !pressAnswersRootRead()) return 'holds';
  return 'types';
}

/** May a press copy type a reply to `lane`? Only when the core named its send list and the lane is on it
 *  (lib/pressCopy `pressCopyClosed`, which answers open for a window the core never named a list to).
 *
 *  AND ONLY TO A STUB (the SIMUX lead, 10 Nov 2026, on reading this change): the core's list is Press scratch when a
 *  launcher names none, as the one in use today does, and Press scratch is a real agent. The message box could
 *  already type to it; a reply never could, and the shape security read says no inbox reply is typed to any real
 *  lane. So the reply road is the core's check NARROWED by the stub prefix, never widened: every lane this types to
 *  passes the one check, and a real lane on a default list files as it always did. */
function pressCopySends(lane: string | null | undefined): boolean {
  if (typeof lane !== 'string' || lane.trim() === '') return false;
  if (!lane.startsWith(PRESS_LANE_PREFIX)) return false;
  return notedPressCopy() !== null && !pressCopyClosed(lane);
}



export const REPLIES_DIR = 'replies';



export async function fileReply(
  host: string,
  lane: string,
  note: string,
  text: string,
  at: number,
  supersedes?: string,
): Promise<ReplyFiling> {
  if (!isTauri()) return { kind: 'refused', detail: 'no estate link in the browser harness' };
  try {
    return await invoke<ReplyFiling>('answers_reply_write', {
      host,
      ...replyFileRequest({ lane, note, text, at, ...(supersedes ? { supersedes } : {}) }),
    });
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}

/** How the transport into the lane's composer ended. Every ending is a value;
 *  nothing here throws, because the caller is a button. */
export type ReplyDelivery =
  | { kind: 'typed' }
  | { kind: 'refused'; why: string }
  | { kind: 'undelivered'; failed: DeliveryFailure }
  | { kind: 'superseded' }
  | { kind: 'failed' };

/** The seams the transport writes through, injectable so the whole flow is a
 *  fact a test can pin without a pty, a clock or a card on screen. */
export interface ReplyDeps {
  scan: (ptyId: string) => ChromeScan | null;
  /** When the pane's last scan was read (lib/veil paneScanAt); a scan read before the Enter proves nothing about it. */
  scanAt: (ptyId: string) => number | null;
  write: (ptyId: string, data: string) => Promise<void>;
  deliver: typeof deliverDraft;
  /** The paste watch the Enter waits on (lib/pasteWatch), the real one unless a test hands its own. */
  pasteWatch: (ptyId: string) => PasteWatch;
  /** Wait between the reads that look for a stranded draft. */
  wait: (ms: number) => Promise<void>;
  file: typeof fileReply;
  notice: (headline: string, detail: string, open?: NoticeDoor) => void;
  failure: (headline: string, detail: string) => void;
  /** Put a refused delivery on the retry queue (lib/replyRetry). */
  queue: (entry: {
    host: string; lane: string; note: string; attemptId: string; framed: string; why?: string;
  }) => boolean;
  now: () => number;
  /** Save a lane's parked draft on its own host (lib/composerPreserve). */
  preserve: (host: string, lane: string) => Promise<ComposerPreserve>;
  /** Empty the box the draft was saved out of, proven by the lane's own scan. */
  clearBox: (ptyId: string, saved: SavedDraft) => Promise<ClearEnd>;
  /** Type the saved draft back, unsent, into a box the scan proves empty. */
  restoreBox: (ptyId: string, text: string) => Promise<RestoreEnd>;
  /** Take the lane's turn before typing (lib/laneTurn `takeLaneTurn`), the real one unless a test hands its own. */
  takeTurn: typeof takeLaneTurn;
  /** Told when a reply to a Claude lane ends typed: when its own Enter and its words went, and whether the draft path's
   *  one extra Enter went too. The caller watches it for a late paste (lib/lateEnter) once it has settled. */
  typed?: (facts: TypedFacts) => void;
}

/** What a typed reply's caller needs to watch it for a late paste: when its own Enter went, when its words went, and
 *  whether the draft path's one extra Enter ({@link strandedDraft}) already went. */
export interface TypedFacts { enterAt: number; sentAt: number; extraEnter: boolean }

/** The writes, the box reading and the wait the draft park needs; the same
 *  belt lib/loginHandoff builds for its own save, clear and restore. */
function replyBelt(ptyId: string): DraftBelt {
  return {
    write: async (data) => (
      await deliverSequence((piece) => writePty(ptyId, piece), [data], undefined, { lane: ptyId })
    ) === null,
    composer: () => paneScan(ptyId)?.composer ?? null,
    wait: (ms) => new Promise((done) => { setTimeout(done, ms); }),
  };
}

const PRODUCTION: ReplyDeps = {
  scan: (ptyId) => paneScan(ptyId),
  scanAt: (ptyId) => paneScanAt(ptyId),
  write: (ptyId, data) => writePty(ptyId, data),
  deliver: deliverDraft,
  pasteWatch: (ptyId) => pasteWatch(() => ptyId),
  wait: (ms) => new Promise((done) => { setTimeout(done, ms); }),
  file: fileReply,
  notice: (headline, detail, open) => { reportNotice(headline, detail, open); },
  failure: (headline, detail) => { reportFailure(headline, detail); },
  queue: (entry) => queueLaneReply(entry),
  now: Date.now,
  preserve: (host, lane) => preserveLaneComposer(host, lane),
  clearBox: (ptyId, saved) => clearForPick(replyBelt(ptyId), saved),
  restoreBox: (ptyId, text) => restoreDraft(replyBelt(ptyId), text),
  takeTurn: takeLaneTurn,
};

const STRAND_READS = 3;
const STRAND_READ_MS = 1500;
/** HOW OFTEN A READ WINDOW LOOKS FOR A CLEAR BOX (dmux, 25 Oct 2026, the J4 stall). Each window above used to be one
 *  blind 1500 ms sleep, so a lane whose screen was read again 300 ms after the Enter (his link's round trip plus the
 *  pane's own quarter second scan) still held "Your reply is being delivered." for the whole 1.5 s, and a decision's row
 *  stayed in his inbox that long after it had landed. Now a window ends early on the first scan read after the Enter
 *  that shows the box clear. A draft is still judged only when its window ends, so the one extra Enter and the "still
 *  holds the reply" ending keep exactly their old timing. */
const STRAND_POLL_MS = 50;

/** The box still holds a draft after the Enter: press it once more, read again, and name a box that still holds it.
 *  A DRAFT COUNTS ONLY FROM A SCAN READ AT OR AFTER THE LATEST ENTER: a lagging pane (a box lane's remote or background
 *  scan) can keep showing the draft the Enter already sent, so a stale scan proves nothing and never presses or fails. */
async function strandedDraft(
  ptyId: string, d: ReplyDeps, submit: string, enter: { at: number; pressed?: boolean },
): Promise<DeliveryFailure | null> {
  const look = (): 'clear' | 'draft' | 'stale' => {
    const at = d.scanAt(ptyId);
    if (at === null || at < enter.at) return 'stale';
    const seen = d.scan(ptyId);
    return seen?.family === 'claude' && seen.composer === 'draft' && !seen.usageLimit
      && !chromeActionable(seen) && !chromeCopyMode(seen) ? 'draft' : 'clear';
  };
  if (look() === 'clear') return null;
  let pressed = false;
  let last: 'clear' | 'draft' | 'stale' = 'stale';
  for (let read = 0; read < STRAND_READS; read += 1) {
    for (let waited = 0; waited < STRAND_READ_MS;) {
      const step = Math.min(STRAND_POLL_MS, STRAND_READ_MS - waited);
      await d.wait(step);
      waited += step;
      if (waited < STRAND_READ_MS && look() === 'clear') return null;
    }
    last = look();
    if (last === 'clear') return null;
    if (last === 'draft' && !pressed) {
      pressed = true;
      enter.pressed = true;
      enter.at = Date.now();
      try { await d.write(ptyId, submit); } catch (error) { return { stage: 'submit', error }; }
      last = 'stale';
    }
  }
  return last === 'draft' ? { stage: 'submit', error: new Error('The box still holds the reply.') } : null;
}

/**
 * TYPE ONE REPLY INTO THE LANE'S OWN PANE, or refuse with the reason.
 *
 * The lane name identifies a usage-limit hold in the notice and queued card.
 * Other refusals keep the shared sentences used by the dock.
 *
 * The belts are the sign in hand off's, in its order, and every one of them
 * stands BEFORE the first byte. See this file's header for why each is here.
 */
export async function typeReply(
  ptyId: string,
  text: string,
  deps: Partial<ReplyDeps> = {},
  laneName = 'This lane',
  host?: string,
): Promise<ReplyDelivery> {
  const d: ReplyDeps = { ...PRODUCTION, ...deps };
  /* THE FIRST BELT, BEFORE ANY SCAN, SAVE OR WRITE: a copy that files only, or cannot yet know that it does not, types
   * nothing (see {@link replyTyping}). It carries no reason of its own, because every road settles or holds at its own
   * head and never shows this one; a road that forgot to would queue with the queue's own words and still type
   * nothing. */
  if (replyTyping(laneName) !== 'types') return { kind: 'refused', why: '' };
  /* The lane as a sentence names it: its locked name (with its project where the name is not unique), else the word as
   * handed. `laneName` itself still goes to the draft's save, which is an act. */
  const laneWord = laneNamer().words(laneName, laneName, host);
  const refuse = (why: string): ReplyDelivery => ({ kind: 'refused', why });
  if (text.trim() === '') return refuse(ASK_SENTENCES.nothingToSend);
  if (!ptyId) return refuse(ASK_SENTENCES.notOnScreen);
  /* ONE SEND AT A TIME PER LANE, ACROSS BOTH ROADS (lib/laneTurn; the party sends of 25 Oct 2026 13:40Z): the reply
   * waits, before any scan, save or write, while an earlier send to this lane, a message from his box or another
   * reply, is typed and not yet proved taken by the lane's own record. Its card reads "Your reply is being delivered."
   * meanwhile. The same words typed again are never held behind themselves. */
  const turn = host === undefined ? null : await d.takeTurn({
    host, lane: laneName, id: `reply:${text}`,
    onWait: () => { journalSend(laneName, 'reply: waiting: an earlier send to this lane is not yet taken'); },
    onGo: (end) => { journalSend(laneName, `reply: going: ${LANE_TURN_LINES[end]}`); },
  });
  /* A lane no read answered for the whole bound: nothing typed, his reply kept and tried again by the retry queue. */
  if (turn?.end === 'unreached' || turn?.end === 'stuck') {
    turn.done();
    return refuse(turn.end === 'stuck' ? EARLIER_STUCK_REASON : UNREACHED_REASON);
  }
  try {
    return await typeIntoLane(ptyId, text, d, laneName, laneWord, refuse, host, turn);
  } finally {
    turn?.done();
  }
}

/** The rest of {@link typeReply}, inside the lane's turn: the belts, the draft park, the type and the Enter. */
async function typeIntoLane(
  ptyId: string, text: string, d: ReplyDeps, laneName: string, laneWord: string,
  refuse: (why: string) => ReplyDelivery, host: string | undefined, turn: LaneTurn | null,
): Promise<ReplyDelivery> {
  const scan = d.scan(ptyId);
  if (scan?.usageLimit) return refuse(usageLimitSentence(laneWord, scan.usageLimit, true));
  if (chromeActionable(scan)) return refuse(ASK_SENTENCES.askingItsOwn);
  if (chromeCopyMode(scan)) return refuse(ASK_SENTENCES.showingHistory);
  

  let parked: SavedDraft | null = null;
  if (scan?.composer === 'draft') {
    if (host === undefined) return refuse('The draft could not be saved because the lane has no host.');
    const where = host || 'the workspace server';
    const saved = await d.preserve(host, laneName);
    if (saved.kind !== 'saved') {
      return refuse(saved.kind === 'unreadable'
        ? `The draft could not be read on ${where}.`
        : `The draft could not be saved on ${where}.`);
    }
    const clear = await d.clearBox(ptyId, saved);
    if (clear !== 'empty') {
      const step = clear === 'unplanned' ? 'The draft is too large to clear safely'
        : clear === 'writeFailed' ? 'The draft clear keys could not be sent'
          : 'The box could not be confirmed empty';
      return refuse(`${step} on ${where}. The draft is saved in ${saved.remotePath}.`);
    }
    parked = saved;
  }
  const now = parked ? d.scan(ptyId) : scan;
  if (parked && now?.composer !== 'empty') {
    return refuse(`The box changed before the reply could be sent on ${host || 'the workspace server'}. The draft is saved in ${parked.remotePath}.`);
  }
  if (now?.composer !== 'empty') return refuse(ASK_SENTENCES.busy);
  

  recordHisSend(host ?? '', laneName, text);
  const watch = now.family === 'claude' ? d.pasteWatch(ptyId) : null;
  let pasting = true;
  const submitKey = now.mode === 'Working' ? '\t' : '\r';
  /* The time of the latest Enter this reply wrote; a scan read before it cannot speak for it. */
  const enter: { at: number; pressed?: boolean } = { at: 0 };
  const sentAt = Date.now();
  let entered = false;
  let failed = await d.deliver(
    async (data) => {
      if (pasting) { pasting = false; watch?.beforePaste(); }
      const submit = data === submitKey;
      if (submit) enter.at = Date.now();
      await d.write(ptyId, data);
      /* Its first Enter into a Claude lane: the next send to this lane waits on this reply until it is proved taken. */
      if (submit && now.family === 'claude' && !entered) {
        entered = true;
        turn?.typed({ pty: ptyId, message: text, sentAt, enterAt: enter.at });
      }
    },
    text,
    undefined,
    { lane: ptyId, submit: submitKey,
      ...(now.family === 'claude' ? { claudeQueueScan: () => d.scan(ptyId) } : {}),
      ...(watch ? { submitReady: watch.ready } : {}) },
  );
  

  let firstEnter = 0;
  if (!failed && now.family === 'claude') {
    if (enter.at === 0) enter.at = Date.now();
    firstEnter = enter.at;
    failed = await strandedDraft(ptyId, d, submitKey, enter);
  }
  if (parked) {
    const back = failed?.stage === 'submit' ? 'notEmpty' : await d.restoreBox(ptyId, parked.text);
    if (back !== 'restored') {
      d.notice(`${laneWord}'s draft is saved.`, `It could not be put back in the box. It is in ${parked.remotePath}.`);
    }
  }
  if (failed) return { kind: 'undelivered', failed };
  if (firstEnter !== 0) d.typed?.({ enterAt: firstEnter, sentAt, extraEnter: enter.pressed === true });
  return { kind: 'typed' };
}

/**
 * WATCH A TYPED REPLY FOR ITS WORDS REACHING THE BOX AFTER THE ENTER (lib/lateEnter, task 82; the 13:40Z party send of
 * 25 Oct 2026). A reply typed into a Claude lane settles once a scan after its Enter shows the box clear, which a paste
 * still on its way also shows. For the minute after its Enter, a fresh reading showing the lane idle, its box holding
 * exactly the framed reply and its record without a row of it gets ONE Enter, never when the draft path's one extra
 * Enter already went, and stamped on the reply's own outbox record (lib/replyRetry `markReplyLateEnter`, in
 * reply-outbox.json) before the key, so no run of the app gives it a second. Started by both roads that type a reply,
 * the press here ({@link sendReply}) and the outbox's own drain (lib/replyRetry), once the reply has settled.
 */
export function watchReplyLate(
  o: { host: string; lane: string; ptyId: string; framed: string; attemptId: string },
  facts: TypedFacts,
  write: (ptyId: string, data: string) => Promise<void> = writePty,
): () => void {
  if (facts.extraEnter) return () => undefined;
  return watchLateEnter({
    target: { host: o.host, lane: o.lane }, pty: () => o.ptyId, message: o.framed,
    enterAt: facts.enterAt, sentAt: facts.sentAt,
    still: () => replyAttemptMark(o.attemptId) === 'delivered',
    ledger: {
      given: () => replyLateEnterGiven(o.attemptId),
      extraUsed: () => facts.extraEnter,
      give: (at) => markReplyLateEnter(o.attemptId, at),
    },
    press: () => deliverSequence((piece) => write(o.ptyId, piece), ['\r'], undefined, { lane: o.ptyId }),
    onPressed: (at) => {
      journalSend(o.lane, `reply ${o.attemptId}: late Enter: the reply reached the lane box ${at - facts.enterAt} ms after the Enter, one Enter pressed`);
    },
  });
}

/**
 * WHICH PANE A LANE'S REPLY WOULD BE TYPED INTO, or an empty string.
 *
 * The address names a seat (`seatForAddress`), the seat owns a session, and the
 * session's first pane with a pty is the one this app can write to. That is
 * `lib/attention.askingPane`'s own rule and it is written the same way here on
 * purpose: a lane with no mounted pane is a lane this app has no composer for,
 * which is a REFUSAL with a sentence rather than a guess at another pane.
 *
 * PURE, so the pane's own test can pin it without a store: everything it reads
 * is handed in.
 */
export function lanePane(
  projects: readonly Project[],
  sessions: Readonly<Record<string, Session>>,
  address: LaneAddress,
): string {
  if (address.lane === '') return '';
  const seat = seatForAddress(projects, address);
  if (!seat) return '';
  const session = sessions[seat.id];
  if (!session) return '';
  for (const tab of session.tabs) {
    for (const pane of tab.panes) if (pane.ptyId) return pane.ptyId;
  }
  return '';
}

/** What one press of a send door came to, both halves of it. */
export interface ReplyOutcome {
  filed: ReplyFiling;
  lane: ReplyDelivery;
  attemptId: string;
  state: 'queued' | 'delivered' | 'failed';
}

/**
 * THE WHOLE ACT: file the words, then try to type them, then say what happened.
 *
 * THE FILE GOES FIRST AND IT GOES WHATEVER THE LANE IS DOING. That ordering is
 * the point of the feature: a busy seat, a lane that is not on screen and a
 * dropped link are all refusals of the TRANSPORT, and none of them may cost him
 * the words he just wrote. So the file is attempted first, and every sentence
 * below ends by telling him where his reply is.
 *
 * ONE CARD, NEVER TWO. A press that both filed and typed says so once; a press
 * that filed and could not type says both halves in one card, because two cards
 * for one press is the app describing its own plumbing at him.
 */
export async function sendReply(
  o: {
    host: string; lane: string; note: string; ptyId: string; text: string; headline: string;
    attemptId?: string;
    /** The pictures sent with the words (a page's box, lib/boxAttach): the chat draws them at once, and `release` gives
     *  them back when the echo ends. Absent for words alone. */
    images?: readonly { src: string | null }[];
    release?: () => void;
  },
  deps: Partial<ReplyDeps> = {},
): Promise<ReplyOutcome> {
  const d: ReplyDeps = { ...PRODUCTION, ...deps };
  const target = { host: o.host, lane: o.lane, note: o.note };
  const started = o.attemptId === undefined
    ? beginReplyAttempt(target)
    : { attemptId: o.attemptId, ready: Promise.resolve(true) };
  const attemptId = started.attemptId;
  

  const caption = /^Answering your note "(.*)" at /.exec(replyFrame({ headline: o.headline, lane: o.lane, note: o.note }))?.[1];
  const echo = o.text.trim() === '' ? null : noteChatSend({
    host: o.host, lane: o.lane, words: o.text, send: { road: 'reply', id: attemptId },
    replyTo: caption ?? null, note: o.note, images: o.images, release: o.release,
  });
  /* Nothing to draw, so nothing is held: the pictures are given back at once (noteChatSend gives back its own). */
  if (o.text.trim() === '') o.release?.();
  if (!await started.ready) {
    if (echo !== null) dropChatEcho(echo);
    return {
      filed: { kind: 'refused', detail: ASK_SENTENCES.deliveryReplaced },
      lane: { kind: 'superseded' },
      attemptId,
      state: 'delivered',
    };
  }
  /* NOT TRIMMED, AND THAT IS THE FIX A READ ASKED FOR. A text answer travels
   * verbatim, and this is the last hand the words pass through before the file
   * and the lane, so a trim here would undo the one above it. The press is
   * still refused when there is nothing but space in it, which is what the
   * empty test asks and all it asks. The plain reply box trims its own draft at
   * its own edge, where a sentence typed into a one line field belongs. */
  const text = o.text;
  if (text.trim() === '') {
    const why = ASK_SENTENCES.nothingToSend;
    finishReplyAttempt(target, attemptId, 'failed');
    d.failure(ASK_SENTENCES.notSent, why);
    return {
      filed: { kind: 'refused', detail: why },
      lane: { kind: 'refused', why },
      attemptId,
      state: 'failed',
    };
  }
  let filed: ReplyFiling = { kind: 'refused', detail: ASK_SENTENCES.notFiled };
  const framed = framedReply(replyFrame({ headline: o.headline, lane: o.lane, note: o.note }), text);
  const entry = { ...target, attemptId, framed, filing: { text, at: d.now(), done: false } };
  const queued = async (lane: ReplyDelivery): Promise<ReplyOutcome> => {
    const why = lane.kind === 'refused' ? lane.why : 'The connection was interrupted. SIMUX retries automatically.';
    if (d.queue({ ...entry, why })) {
      await flushReplyOutbox();
      d.notice(waitHeadline(isPublicEdition(), why), `${waitSentence(laneNamer().words(o.lane, o.lane, o.host), why, isPublicEdition())} ${filedBesideSentence(filed)}`);
      return { filed, lane, attemptId, state: 'queued' };
    }
    return { filed, lane: { kind: 'superseded' }, attemptId, state: 'failed' };
  };
  /* MAY NOT HAVE SENT: the words may already be in the lane, so the reply is
   * parked for his one press and never queued to type itself again. */
  const unsure = async (lane: ReplyDelivery): Promise<ReplyOutcome> => {
    markReplyUnsure({ ...target, attemptId });
    await flushReplyOutbox();
    d.notice(MAY_NOT_HAVE_SENT_HEADLINE, `${MAY_NOT_HAVE_SENT_DETAIL} ${filedBesideSentence(filed)}`);
    return { filed, lane, attemptId, state: 'queued' };
  };
  /* A PRESS COPY'S ENDING: FILED, AND NOTHING TYPED (see {@link replyTyping}). The attempt settles here, before any
   * delivery state or typing row exists, so the outbox holds nothing it could ever type. A reply that was filed settles
   * as delivered, so the card clears as it does in his own app; one the far side did not take settles as failed and
   * says so. The lane's chat shows none of it, because the lane was sent none of it. The words are the app's own:
   * where his reply is, and never that it went through. */
  const filedOnly = async (): Promise<ReplyOutcome> => {
    if (echo !== null) dropChatEcho(echo);
    const done = filed.kind === 'done';
    finishUntypedAttempt(target, attemptId, done ? 'delivered' : 'failed');
    await flushReplyOutbox();
    if (done) d.notice(ASK_SENTENCES.filed, '');
    else d.notice(ASK_SENTENCES.notSent, filedBesideSentence(filed));
    return { filed, lane: { kind: 'refused', why: '' }, attemptId, state: done ? 'delivered' : 'failed' };
  };
  let typing = false;
  try {
    // Persist before the first network call, including a slow or failed filing.
    if (!await prepareReply(entry)) {
      return queued({ kind: 'refused', why: 'The local save is still pending. SIMUX retries automatically.' });
    }
    try {
      filed = await d.file(o.host, o.lane, o.note, text, entry.filing.at);
      if (filed.kind === 'done') { entry.filing.done = true; replyFiled(attemptId, filed.remotePath); }
    } catch { /* The durable outbox will retry the file and delivery. */ }
    const copy = replyTyping(o.lane);
    if (copy === 'files') return await filedOnly();
    /* An agent instance that has decoded no listing yet: the reply waits in the outbox, typed by nothing, until the
     * first listing says which copy this is (lib/replyRetry `drain` holds it for the same reason). */
    if (copy === 'holds') return queued({ kind: 'refused', why: '' });
    if (!startReplyDelivery(target, attemptId, framed)) {
      return queued({ kind: 'refused', why: 'An earlier reply is still being delivered.' });
    }
    /* The typing row keyed on this reply file is on disk before the first
     * keystroke, or nothing is typed (lib/replyRetry, EXACTLY ONCE). */
    if (!await markReplyTyping(attemptId)) {
      return queued({ kind: 'refused', why: 'The local save is still pending. SIMUX retries automatically.' });
    }
    typing = true;
    let typedFacts = null as TypedFacts | null;
    const lane = await typeReply(o.ptyId, framed, {
      ...d, typed: (facts) => { typedFacts = facts; d.typed?.(facts); },
    }, o.lane, o.host);
    if (lane.kind !== 'typed') {
      if (!nothingReached(lane)) return unsure(lane);
      clearReplyTyping(attemptId);
      return queued(lane);
    }
    finishReplyAttempt(target, attemptId, 'delivered', o.ptyId);
    await flushReplyOutbox();
    if (typedFacts !== null) watchReplyLate({ ...target, ptyId: o.ptyId, framed, attemptId }, typedFacts, d.write);
     
    const door = chatDoorFor(o.host, o.lane);
    if (door) d.notice(ASK_SENTENCES.wentThrough, filedBesideSentence(filed), door);
    else d.notice(ASK_SENTENCES.wentThrough, filedBesideSentence(filed));
    return { filed, lane, attemptId, state: 'delivered' };
  } catch {
    return typing ? unsure({ kind: 'failed' }) : queued({ kind: 'failed' });
  }
}
