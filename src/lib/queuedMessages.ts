

import { useSyncExternalStore } from 'react';
import { onPaneScanChange, paneScan, paneScanAt } from './veil';
import { isImagePath } from './pastedPill';
import { machineName, replyOutboxVersion, subscribeReplyOutbox, waitingReplies } from './replyRetry';
import { watchHisDelivery } from './backgroundCadence';
import type { ArrivedHow } from './confirmedDraft';
import { journalSend } from './sendJournal';
import { closeHeldLines, heldSendReached, keepHeldSend, letGoHeldSend } from './heldSends';
import {
  notConfirmedWords, notDeliveredWords, restartEndedWords, retypedWords, unreachedWords, SEND_MARK_WORDS, type SendLook, type SendPlace,
} from './sendMarkWords';
import { onLaneChat } from './laneChatFollow';

/** Where a row stands, as its status line says it. */
export type QueuedStatus = 'waiting' | 'checking' | 'delivered' | 'needs-look';

/** A picture sent with a message: its thumbnail while DMUX still holds one. */
export interface QueuedPicture { src: string | null }

export interface QueuedMessage {
  /** Unique across every source. */
  id: string;
  source: 'reply' | 'composer';
  /** The lane's name, as the inbox and the dock print it. */
  lane: string;
  /** The lane's host field, blank for the workspace server. */
  host: string;
  /** The machine in words (lib/replyRetry machineName), or "This Mac". */
  machine: string;
  /** A reply's outbox id; absent for a composer send. */
  attemptId?: string;
  /** The note a reply answers, by its own line. */
  headline?: string;
  /** A composer send nothing proved (`unconfirmed`, his Needs a look), or
   *  that never reached its lane (`unsent`, still waiting). */
  failed?: 'unconfirmed' | 'unsent';
  /** A reply being typed into its lane right now. */
  delivering?: boolean;
   
  text: string;
  /** The pictures sent with it. */
  images: readonly QueuedPicture[];
  /** How many other files were sent with it. */
  files: number;
  /** Where it stands. */
  status: QueuedStatus;
  /** When it arrived, on a delivered row. */
  deliveredAt?: number;
  /** When he sent it, in ms since the epoch. */
  since: number;
}

/** `grace` is UNDO SEND's five seconds (lib/composerOutbox UNDO_SEND_MS): his message is drawn and held, nothing of it has
 *  reached the lane, and one press takes it back. It is never listed on the queued pill. */
type Phase = 'grace' | 'sending' | 'lane' | 'checking' | 'delivered' | 'failed';

interface ComposerEntry {
  line?: 'checked' | 'closed';
  id: string;
  lane: string;
  /** The lane's host field; `onMac` when the pane is a shell on this Mac. */
  host: string;
  onMac: boolean;
  pane: string;
  /** The message as it is sent, attachment paths and all. */
  text: string;
   
  words?: string;
  images: readonly QueuedPicture[];
  files: number;
  since: number;
  phase: Phase;
  landedAt: number;
  /** When its words went into the lane, while it is checked. */
  sentAt: number;
  /** Its words are being written into the lane right now, so they are no
   *  longer his to take back: Remove could hand them to his box while the
   *  lane takes them too. */
  writing?: boolean;
  deliveredAt: number;
  failed?: 'unconfirmed' | 'unsent';
  /** While it is held (phase `grace`): when its five seconds end, in ms since the epoch. */
  graceEnds?: number;
  /** His two choices on a failed send, wired by the outbox that sent it. */
  actions?: ComposerActions;
  /** The choices it will get if nothing proves it in time. */
  pending?: ComposerActions;
   
  restore?: (words: string) => void;
  /** Gives the thumbnails back once the row is gone. */
  release?: () => void;
  /** Shown in the list. A send to an idle lane is watched unlisted until
   *  the lane's screen proves it queued, so the pill never flashes. */
  listed: boolean;
  /** Where the lane runs, for the words of the chat's mark. */
  place: SendPlace;
  /** NOT CONFIRMED, AND WHY (the steward's accepted cure, 7 Oct 2026): what the latest read of the lane said while
   *  nothing proved this send, or the branch of the send that failed. */
  look?: SendLook;
  

  absentReads?: number;
  /** How a proof came: the lane took it, or holds it in its own queue. Absent for a delivery nothing proved. */
  taken?: ArrivedHow;
  

  retyped?: 'link' | 'stuck';
  /** HELD FOR THE LANE'S RESTART, NEVER TYPED (lib/laneRestart, task 612): `waiting` while the lane has no live session
   *  and the send goes in by itself once the new session takes input; `ended` once it stopped waiting after its limit,
   *  with Send again and Delete. Only on a send standing `unsent`. */
  restart?: 'waiting' | 'ended';
  /** On an ended hold: a read of the lane answered while it waited (the lane, not the link, kept it out). */
  restartHeard?: boolean;
  /** The newest look found the lane's new session up with a question or limit on its screen. */
  restartAsking?: boolean;
  /** NEVER TYPED, THE LANE COULD NOT BE REACHED (lib/laneTurn `unreached`): the send ended on the restart's ended
   *  state, with its own words. */
  unreached?: 'lane' | 'earlier';
  /** A SEND TO A LANE THE ESTATE PUT TO SLEEP (lib/laneWake), on a send standing `restart`: held for it (`asleep`,
   *  `waking`), or typed once into its sleeping pane and watched for (`handed`, `slow`, `up`). Its words say asleep,
   *  never restarting. */
  sleep?: 'asleep' | 'waking' | 'handed' | 'slow' | 'up';
   
  sleepEnd?: 'never' | 'woke';
}

 
export interface ComposerActions {
  /** Send it again. */
  retry: () => void;
  /** Take it off the list. */
  cancel: () => void;
}

/** A send still out after this long is shown on the pill, so a slow lane is
 *  never a silent one; a send that lands sooner never flashes the pill. */
export const LIST_AFTER_MS = 700;

/** A lane queue entry leaves only on a scan at least this long after its
 *  bytes landed, so the TUI has repainted its queue hint before it is read. */
export const LANE_SETTLE_MS = 1_500;
/** An unlisted watch that no scan has decided by now is let go: nothing
 *  proved the message waited, so nothing is shown for it. */
export const PROBE_GIVE_UP_MS = 10_000;
/** A sent row neither check proves within this long of its send needs a look
 *  (QUEUE.md section 1). */
export const CONFIRM_WINDOW_MS = 60_000;
/** A delivered row stays this long, then leaves (QUEUE.md section 3). */
export const DELIVERED_FADE_MS = 60_000;


export const UNPROVED_WORDS_MS = 90_000;

const composer = new Map<string, ComposerEntry>();

/* A MESSAGE OF HIS ON ITS WAY KEEPS ITS LANE'S SCANS (lib/backgroundCadence). A composer send that is sending, waiting
 * in the lane's own queue or being checked waits on that pane's scans, so the pane is never slowed or skipped while it
 * holds one, in background or in a hidden tab. A delivered or failed row waits on nothing. */
watchHisDelivery(() => [...composer.values()]
  .filter((entry) => entry.phase === 'sending' || entry.phase === 'lane' || entry.phase === 'checking')
  .map((entry) => entry.pane));
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** One tick a second for each message in its five seconds, so the mark's count moves ("Sending in 4"). */
const graceTicks = new Map<string, ReturnType<typeof setInterval>>();
const listeners = new Set<() => void>();
let version = 0;
let sequence = 0;
let stopScan: (() => void) | null = null;

function syncScan(): void {
  const watching = [...composer.values()].some((e) => e.phase === 'lane');
  if (watching && stopScan === null) stopScan = onPaneScanChange(() => sweepLaneQueues());
  else if (!watching && stopScan !== null) { stopScan(); stopScan = null; }
}
function bump(): void {
  version += 1;
  syncScan();
  settleFailedLines(false);
  syncChatWatch();
  listeners.forEach((fn) => fn());
}
function stopGraceTick(id: string): void {
  const tick = graceTicks.get(id);
  if (tick !== undefined) { clearInterval(tick); graceTicks.delete(id); }
}
/** One timer per row at most: a new one replaces the old. */
function arm(id: string, ms: number, fn: () => void): void {
  const old = timers.get(id);
  if (old) clearTimeout(old);
  timers.set(id, setTimeout(() => { timers.delete(id); fn(); }, Math.max(0, ms)));
}
function forget(id: string): boolean {
  const entry = composer.get(id);
  if (!entry) return false;
  composer.delete(id);
  letGoHeldSend(id);
  const timer = timers.get(id);
  if (timer) { clearTimeout(timer); timers.delete(id); }
  stopGraceTick(id);
  try { entry.release?.(); } catch { /* a thumbnail already given back */ }
  return true;
}

/** Register a composer send. `listed` when it is already known to wait (its
 *  lane's delivery queue is busy, or the lane already shows queued messages).
 *  Returns its id. */
export function holdComposerMessage(entry: {
  lane: string; pane: string; text: string; listed: boolean; since?: number; host?: string; onMac?: boolean;
  words?: string; images?: readonly QueuedPicture[]; files?: number;
  restore?: (words: string) => void; release?: () => void; place?: SendPlace;
  /** Hold it for this long before it is a send at all (UNDO SEND): phase `grace`, never listed, ended by
   *  {@link endComposerGrace} or taken back by {@link removeComposerMessage}. */
  graceMs?: number;
  wakeHandedAt?: number;
}): string {
  const id = `composer-${Date.now()}-${++sequence}`;
  const { graceMs, wakeHandedAt, ...rest } = entry;
  const held = graceMs !== undefined && graceMs > 0;
  const since = entry.since ?? Date.now();
  composer.set(id, {
    ...rest, host: entry.host ?? '', onMac: entry.onMac ?? false, images: entry.images ?? [], files: entry.files ?? 0,
    id, since, phase: held ? 'grace' : 'sending', landedAt: 0, sentAt: 0, deliveredAt: 0,
    place: entry.place ?? 'lane',
    ...(held ? { listed: false, graceEnds: Date.now() + graceMs } : {}),
  });
  if (held) graceTicks.set(id, setInterval(() => bump(), 1_000));
  

  if (entry.lane !== entry.pane) {
    keepHeldSend({ id, host: entry.host ?? '', lane: entry.lane, words: entry.text, since, wakeHandedAt,
      ...(entry.files !== undefined || entry.images !== undefined ? { hasFile: !!(entry.files || entry.images?.length) } : {}) });
  }
  bump();
  if (!entry.listed && !held) listLater(id);
  return id;
}

/** A send that is not yet known to wait is listed once it has been out this long. */
function listLater(id: string): void {
  setTimeout(() => {
    const now = composer.get(id);
    if (!now || now.listed || now.phase !== 'sending') return;
    composer.set(id, { ...now, listed: true });
    bump();
  }, LIST_AFTER_MS);
}

/**
 * HIS FIVE SECONDS ARE UP, OR THE WINDOW HID: the held message is a send now, exactly as any send is today. `listed` is
 * whether its lane's queue is busy at this moment (it is read here, not at his press, so the pill is true when the
 * message starts to go). False when it is not held (taken back, or already gone).
 */
export function endComposerGrace(id: string, listed: boolean): boolean {
  const entry = composer.get(id);
  if (!entry || entry.phase !== 'grace') return false;
  stopGraceTick(id);
  composer.set(id, { ...entry, phase: 'sending', graceEnds: undefined, listed });
  bump();
  if (!listed) listLater(id);
  return true;
}

/** Whole seconds left of a held message's five, rounded up so it reads 5 at his press and never 0 while held; null when
 *  it is not held. */
export function composerGraceLeft(id: string, now = Date.now()): number | null {
  const entry = composer.get(id);
  if (!entry || entry.phase !== 'grace' || entry.graceEnds === undefined) return null;
  return Math.max(1, Math.ceil((entry.graceEnds - now) / 1000));
}

/** The messages held in their five seconds from this pane, newest first. Command Z takes back the first. */
export function composerGraceIds(pane: string): string[] {
  return [...composer.values()].filter((e) => e.phase === 'grace' && e.pane === pane)
    .sort((a, b) => b.since - a.since).map((e) => e.id);
}

/** When he sent each message box send that is still in motion, in ms since the epoch: waiting for its lane, being
 *  written, sent and not yet proved (not `lane`: the lane's own queue holds it and its held words are let go), or not confirmed and not yet proved absent. Listed or not. A send that is
 *  proved delivered, proved absent ("Not delivered") or that never reached its lane and waits on his choice is
 *  settled and not counted (read by lib/idleInstallHold). */
export function composerSendsInMotion(): number[] {
  const out: number[] = [];
  for (const e of composer.values()) {
    /* HELD IN ITS FIVE SECONDS counts: an update never installs inside them (lib/idleInstallHold). */
    if (e.phase === 'grace' || e.phase === 'sending' || e.phase === 'checking') out.push(e.since);
    /* Held for its lane's restart: it goes in by itself once the lane is back, so it is still on its way. */
    else if (e.phase === 'failed' && e.failed === 'unsent' && e.restart === 'waiting') out.push(e.since);
    else if (e.phase === 'failed' && e.failed === 'unconfirmed' && !provedAbsent(e)) out.push(e.since);
  }
  return out;
}

/** Whether a composer send is still his to deliver: held, and not removed. */
export function composerMessageHeld(id: string): boolean {
  return composer.has(id);
}

/** When a composer send's words last went into the lane, or 0 if they never
 *  did. His Send again reads the lane's record against it first, so a message
 *  that had arrived after all is never pasted a second time. */
export function composerMessageSentAt(id: string): number {
  return composer.get(id)?.sentAt ?? 0;
}

/** Where one send stands, for the chat's mark under his message. */
export type ComposerSendState =
  | 'held' | 'sending' | 'sent' | 'queued' | 'read' | 'delivered' | 'not-confirmed' | 'not-delivered' | 'gone';



const proved = new Map<string, 'read' | 'queued' | 'sent'>();
const PROVED_KEPT = 200;

/** What one later check of a queued send found (lib/confirmedDraft `recheckQueued`). */
export type QueuedVerdict = 'taken' | 'queued' | 'left' | 'unknown';



export interface QueuedRecheck {
   
  carried: () => number | null;
  /** A look at the lane and at every session of it since the send. */
  check: () => Promise<{ verdict: QueuedVerdict; at?: number }>;
}

/** A queued send is looked at again this long after the queue proved it, and again this long after each look that
 *  leaves it queued ("a Queued older than a few minutes", the 09:56Z addendum). */
export const QUEUED_RECHECK_MS = 2 * 60_000;
/** Looks in a row that can say nothing (the lane did not answer, or its screen cannot tell) before Queued gives way
 *  to Sent: a send proved in the lane's queue went into the lane, and nothing proves it still waits there. */
export const QUEUED_UNSURE_LOOKS = 3;


export const QUEUED_SENT_WATCH_MS = 30 * 60_000;
/** A look that has not answered in this long counts as one that can say nothing, so a read lost on a dropped link
 *  never holds the watch: the next look is armed all the same. */
export const QUEUED_LOOK_BOUND_MS = 60_000;

interface QueuedWatch {
  lane: string;
  recheck: QueuedRecheck;
  /** The mark it shows while it is watched. */
  mark: 'queued' | 'sent';
  /** When the mark was last set. */
  since: number;
  /** Looks in a row that could say nothing. */
  unsure: number;
  looking: boolean;
}

/** Every send the lane's queue proved and no later proof has settled, by its id: kept past its row's minute on the
 *  list, because the bubble in the chat reads its mark for as long as it is drawn. */
const watches = new Map<string, QueuedWatch>();
const watchTimers = new Map<string, ReturnType<typeof setTimeout>>();
let stopChatWatch: (() => void) | null = null;



function syncChatWatch(): void {
  const needsRead = watches.size > 0 || [...composer.values()].some(needsLine);
  if (needsRead && stopChatWatch === null) stopChatWatch = onLaneChat(() => reproveQueuedSends());
  else if (!needsRead && stopChatWatch !== null) { stopChatWatch(); stopChatWatch = null; }
}

function armWatch(id: string, ms = QUEUED_RECHECK_MS): void {
  const old = watchTimers.get(id);
  if (old) clearTimeout(old);
  watchTimers.set(id, setTimeout(() => { watchTimers.delete(id); void lookAgain(id); }, ms));
}

function unwatch(id: string): void {
  watches.delete(id);
  const timer = watchTimers.get(id);
  if (timer) clearTimeout(timer);
  watchTimers.delete(id);
  syncChatWatch();
}

/** The send's mark moves on from Queued, for good: Read, or Sent. Read ends its watch; Sent keeps it looking for his
 *  words a while ({@link QUEUED_SENT_WATCH_MS}). */
function settleQueued(id: string, to: 'read' | 'sent', why: string): void {
  const watch = watches.get(id);
  if (!watch || (to === 'sent' && watch.mark === 'sent')) return;
  proved.set(id, to);
  const entry = composer.get(id);
  if (entry?.phase === 'delivered' && to === 'read') composer.set(id, { ...entry, taken: 'taken' });
  journalSend(watch.lane, `proof ${id}: was queued, ${why}`);
  if (to === 'read') unwatch(id);
  else watches.set(id, { ...watch, mark: 'sent', since: Date.now(), unsure: 0 });
  bump();
}

/** One look at a watched send on its clock, and the next one armed while it is still watched. */
async function lookAgain(id: string): Promise<void> {
  const watch = watches.get(id);
  if (!watch || watch.looking) return;
  watch.looking = true;
  let answer: { verdict: QueuedVerdict; at?: number };
  let bound: ReturnType<typeof setTimeout> | undefined;
  try {
    answer = await Promise.race([
      watch.recheck.check(),
      new Promise<{ verdict: QueuedVerdict }>((done) => { bound = setTimeout(() => done({ verdict: 'unknown' }), QUEUED_LOOK_BOUND_MS); }),
    ]);
  } catch { answer = { verdict: 'unknown' }; }
  if (bound !== undefined) clearTimeout(bound);
  const now = watches.get(id);
  if (now === undefined) return;
  now.looking = false;
  if (answer.verdict === 'taken') {
    settleQueued(id, 'read', 'a session of the lane holds his words');
    return;
  }
  if (now.mark === 'queued') {
    if (answer.verdict === 'left') settleQueued(id, 'sent', 'the lane queue no longer holds it');
    else if (answer.verdict === 'unknown' && (now.unsure += 1) >= QUEUED_UNSURE_LOOKS) {
      settleQueued(id, 'sent', 'nothing proves it still waits in the lane queue');
    } else if (answer.verdict === 'queued') {
      now.unsure = 0;
    }
  }
  const after = watches.get(id);
  if (after === undefined) return;
  if (after.mark === 'sent' && Date.now() - after.since >= QUEUED_SENT_WATCH_MS) {
    unwatch(id);
    return;
  }
  armWatch(id);
}

/** Check a failed line when it first appears and whenever new transcript rows arrive. */
function settleFailedLines(newRead: boolean): boolean {
  const closed = new Set<string>();
  for (const entry of composer.values()) {
    if (!needsLine(entry) || (entry.line === 'checked' && !newRead)) continue;
    const reached = heldSendReached({ id: entry.id, host: entry.host, lane: entry.lane, since: entry.since,
      words: entry.text, ...(entry.files || entry.images.length ? { hasFile: true } : {}) });
    entry.line = reached ? 'closed' : 'checked';
    if (reached) closed.add(entry.id);
  }
  if (closed.size) closeHeldLines(closed);
  return closed.size > 0;
}

/** Every watched send whose words a session of its lane now carries, as the chats on this Mac hold them, reads Read.
 *  Called on every chat read; tests call it too. */
export function reproveQueuedSends(): void {
  if (settleFailedLines(true)) bump();
  for (const [id, watch] of [...watches]) {
    let at: number | null = null;
    try { at = watch.recheck.carried(); } catch { at = null; }
    if (at !== null) settleQueued(id, 'read', 'a session of the lane holds his words');
  }
}

/** Tests only: look at one watched send now, as its clock would. */
export function lookAgainForTest(id: string): Promise<void> {
  return lookAgain(id);
}

/** Tests only: is this send still watched, and with which mark. */
export function queuedWatchFor(id: string): 'queued' | 'sent' | null {
  return watches.get(id)?.mark ?? null;
}

 
function provedAbsent(entry: ComposerEntry): boolean {
  return entry.look === 'absent' && (entry.absentReads ?? 0) >= 2;
}



export function composerSendState(id: string): ComposerSendState {
  const entry = composer.get(id);
  if (!entry) return proved.get(id) ?? 'gone';
  if (entry.phase === 'grace') return 'held';
  if (entry.phase === 'failed' && entry.failed === 'unconfirmed') {
    return provedAbsent(entry) ? 'not-delivered' : 'not-confirmed';
  }
  /* Held for its lane's restart and no longer waiting: never typed, so not delivered, and his to send again. */
  if (restartEnded(entry)) return 'not-delivered';
  if (entry.phase === 'delivered') {
    /* A queued proof is looked at again until it settles (its watch, above), so the remembered proof speaks first. */
    const settled = proved.get(id);
    if (settled !== undefined && entry.taken !== undefined) return settled;
    return entry.taken === 'taken' ? 'read' : entry.taken ?? 'delivered';
  }
  

  if (entry.phase === 'lane' || entry.phase === 'checking') return 'sent';
  return 'sending';
}



export function composerSendProof(id: string): {
  kind: 'not-confirmed' | 'not-delivered'; words: string; sendAgain: (() => void) | null; remove?: (() => void) | null;
  shown?: boolean;
} | null {
  const entry = composer.get(id);
  if (entry && restartEnded(entry)) {
    return {
      kind: 'not-delivered', words: entry.sleepEnd !== undefined ? wakeEndedWords(entry.sleepEnd)
        : entry.unreached !== undefined ? unreachedWords(entry.unreached)
          : restartEndedWords(entry.restartHeard === true, entry.restartAsking === true, entry.sleep !== undefined),
      sendAgain: entry.actions?.retry ?? null, remove: entry.actions?.cancel ?? null,
    };
  }
  if (!entry || entry.phase !== 'failed' || entry.failed !== 'unconfirmed') return null;
  if (provedAbsent(entry)) {
    const retry = entry.actions?.retry ?? null;
    

    const remove = entry.actions?.cancel ?? null;
    return { kind: 'not-delivered', words: notDeliveredWords(), sendAgain: retry, remove };
  }
  /* Past the bar its words are drawn, not only told in the tip ({@link UNPROVED_WORDS_MS}). */
  const shown = Date.now() - unprovedFrom(entry) >= UNPROVED_WORDS_MS;
  return { kind: 'not-confirmed', words: notConfirmedWords(entry.look, entry.place), sendAgain: null, shown };
}

/** WHAT THE MARK SAYS OF A SEND TYPED AGAIN BY ITSELF (box send vanish, 9 Oct 2026): while it goes in and is checked,
 *  "Sent again" with the plain cause, so the one retype is never silent. Null for any other send, and once a proof,
 *  a failure or his Remove ends it. */
export function composerSendNote(id: string): string | null {
  const entry = composer.get(id);
  if (entry?.phase === 'failed' && entry.failed === 'unsent' && entry.restart === 'waiting') {
    if (entry.restartAsking) return SEND_MARK_WORDS.restart.asking;
    return entry.sleep !== undefined ? sleepWords(entry.sleep) : SEND_MARK_WORDS.restart.waiting;
  }
  if (!entry?.retyped) return null;
  return entry.phase === 'sending' || entry.phase === 'lane' || entry.phase === 'checking'
    ? retypedWords(entry.place, entry.retyped) : null;
}

/** The mark's words for one failed send, for the journal's line. */
function markWords(entry: ComposerEntry): string {
  return provedAbsent(entry) ? notDeliveredWords() : notConfirmedWords(entry.look, entry.place);
}

/** Each look at the lane as one line of the outbox's journal (lib/sendJournal). */
const LOOK_LINES: Record<SendLook, string> = {
  unanswered: 'no answer from the lane host',
  'in-box': 'his words are in the lane box, not taken',
  'not-shown': 'the lane does not show it yet',
  absent: 'absent: the lane is idle, its box empty, its record without his words',
  'enter-lost': 'the Enter key did not reach the lane',
};

/**
 * WHAT A READ OF THE LANE SAID OF A SEND NOTHING HAS PROVED YET (the steward's accepted cure, 7 Oct 2026): the outbox
 * hands each read that proved nothing here, while the send is checked or needs his look. The mark's reason follows
 * the latest; two `absent` reads in a row prove it absent. The journal gets the first such read and each change of
 * verdict (lib/sendJournal), never one line per read.
 */
export function composerMessageLooked(id: string, look: SendLook): void {
  const entry = composer.get(id);
  if (!entry || !(entry.phase === 'checking' || entry.phase === 'failed' && entry.failed === 'unconfirmed')) return;
  const absentReads = look === 'absent' ? (entry.absentReads ?? 0) + 1 : 0;
  if (entry.look === look && (entry.absentReads ?? 0) === absentReads) return;
  const before = composerSendState(id);
  composer.set(id, { ...entry, look, absentReads });
  if (entry.look !== look) journalSend(entry.lane, `proof ${id}: ${LOOK_LINES[look]}`);
  /* The mark moved (a reason, or a proof of absence): the chat redraws it. */
  if (composerSendState(id) !== before || entry.phase === 'failed') bump();
}

/** Whether a composer send is standing as failed, waiting on his choice. */
export function composerMessageFailedNow(id: string): boolean {
  return composer.get(id)?.phase === 'failed';
}

/** Whether a sent message still waits on a proof: being checked, or needing
 *  a look (a late proof still clears it). */
export function composerMessageAwaiting(id: string): boolean {
  const entry = composer.get(id);
  return entry?.phase === 'checking' || entry?.phase === 'failed' && entry.failed === 'unconfirmed';
}

/** The send did not go, or nothing proved it: it stays listed, with his two
 *  choices. Nothing here sends it again. `look` names why it is not confirmed
 *  when the failing branch knows (the Enter's own write failed); else the
 *  latest read's verdict stands, and none at all means the host never
 *  answered. A send nothing proved journals its mark's words, once. */
export function composerMessageFailed(
  id: string, why: 'unconfirmed' | 'unsent', actions: ComposerActions, look?: SendLook,
): void {
  const entry = composer.get(id);
  if (!entry) return;
  const timer = timers.get(id);
  if (timer && entry.phase === 'checking') { clearTimeout(timer); timers.delete(id); }
  const failed: ComposerEntry = {
    ...entry, phase: 'failed', failed: why, actions, pending: undefined, listed: true, writing: false,
    ...(why === 'unconfirmed' ? { look: look ?? entry.look ?? 'unanswered' } : {}),
    ...(why === 'unconfirmed' && look !== undefined && look !== entry.look ? { absentReads: 0 } : {}),
  };
  composer.set(id, failed);
  if (why === 'unconfirmed') {
    journalSend(entry.lane, `proof ${id}: nothing proved it: ${markWords(failed)}`);
    /* The mark draws its words at the bar ({@link UNPROVED_WORDS_MS}): one redraw then. */
    arm(id, unprovedFrom(failed) + UNPROVED_WORDS_MS - Date.now(), bump);
  }
  bump();
}

/** When a send's wait for its proof began: when its words went, else when he sent it. */
function unprovedFrom(entry: ComposerEntry): number {
  return entry.sentAt || entry.since;
}

/** He pressed Send again, or it is tried again by itself: it waits once more, and a line he closed may speak of it again. */
export function composerMessageRetried(id: string): void {
  const entry = composer.get(id);
  if (!entry) return;
  composer.set(id, {
    ...entry, phase: 'sending', failed: undefined, actions: undefined, pending: undefined, listed: true, writing: false,
    look: undefined, absentReads: 0, retyped: undefined, restart: undefined, restartHeard: undefined,
    restartAsking: undefined, unreached: undefined, sleep: undefined, sleepEnd: undefined, line: undefined,
  });
  bump();
}

/** A send held for its lane's restart that stopped waiting. */
function restartEnded(entry: ComposerEntry): boolean {
  return entry.phase === 'failed' && entry.failed === 'unsent' && entry.restart === 'ended';
}

/**
 * HELD, NEVER TYPED, WHILE ITS LANE IS BETWEEN SESSIONS (lib/laneRestart, task 612). It stands listed as waiting, its
 * mark reads "Waiting: this agent is restarting", and it goes in by itself once the lane's new session takes input.
 * `actions`: his press to look again now (it never types blind) and his Remove.
 */
export function composerMessageWaitsForRestart(
  id: string, actions: ComposerActions, asleep?: 'asleep' | 'waking',
): void {
  const entry = composer.get(id);
  if (!entry) return;
  if (entry.phase === 'failed' && entry.failed === 'unsent' && entry.restart === 'waiting') {
    composer.set(id, { ...entry, actions, sleep: asleep });
    if (entry.sleep !== asleep) bump();
    return;
  }
  composer.set(id, {
    ...entry, phase: 'failed', failed: 'unsent', actions, pending: undefined, listed: true, writing: false,
    restart: 'waiting', restartHeard: undefined, restartAsking: undefined, sleep: asleep, sleepEnd: undefined,
  });
  journalSend(entry.lane, asleep === undefined
    ? `proof ${id}: held, the lane has no live session`
    : `proof ${id}: held, the lane is ${asleep === 'asleep' ? 'asleep and its sleeping pane is not confirmed' : 'waking'}`);
  bump();
}

/** Show the wake phase while the app holds the words or watches an older handoff. */
export function composerMessageWaking(id: string, actions: ComposerActions, phase: 'handed' | 'slow' | 'up'): void {
  const entry = composer.get(id);
  if (!entry) return;
  const was = entry.phase === 'failed' && entry.failed === 'unsent' && entry.restart === 'waiting' ? entry.sleep : null;
  composer.set(id, {
    ...entry, phase: 'failed', failed: 'unsent', actions, pending: undefined, listed: true, writing: false,
    restart: 'waiting', restartHeard: undefined, restartAsking: undefined, sleep: phase, sleepEnd: undefined,
  });
  if (was !== phase) {
    journalSend(entry.lane, `proof ${id}: ${phase === 'handed' ? 'the lane is waking'
      : phase === 'slow' ? 'the lane is slow to wake' : 'the lane is awake, its words not seen yet'}`);
    bump();
  }
}



export function composerMessageWakeEnded(id: string, actions: ComposerActions, end: 'never' | 'woke'): void {
  const entry = composer.get(id);
  if (!entry) return;
  const ended: ComposerEntry = {
    ...entry, phase: 'failed', failed: 'unsent', actions, pending: undefined, listed: true, writing: false,
    restart: 'ended', restartHeard: true, restartAsking: false, sleepEnd: end,
  };
  composer.set(id, ended);
  journalSend(entry.lane, `proof ${id}: not proved: ${wakeEndedWords(end)}`);
  bump();
}

function wakeEndedWords(end: 'never' | 'woke'): string {
  return SEND_MARK_WORDS.sleep[end];
}

/** The words of a send's row while it is held for, or watched through, a sleeping lane's wake. */
function sleepWords(sleep: NonNullable<ComposerEntry['sleep']>): string {
  return SEND_MARK_WORDS.sleep[sleep];
}



export function composerMessageRestartEnded(id: string, actions: ComposerActions, heard: boolean, asking = false): void {
  const entry = composer.get(id);
  if (!entry) return;
  const ended: ComposerEntry = {
    ...entry, phase: 'failed', failed: 'unsent', actions, pending: undefined, listed: true, writing: false,
    restart: 'ended', restartHeard: heard, restartAsking: asking,
  };
  composer.set(id, ended);
  journalSend(entry.lane, `proof ${id}: not typed: ${restartEndedWords(heard, asking, entry.sleep !== undefined)}`);
  bump();
}



export function composerMessageUnreached(id: string, actions: ComposerActions, why: 'lane' | 'earlier' = 'lane'): void {
  const entry = composer.get(id);
  if (!entry) return;
  composer.set(id, {
    ...entry, phase: 'failed', failed: 'unsent', actions, pending: undefined, listed: true, writing: false,
    restart: 'ended', restartHeard: false, restartAsking: false, unreached: why, sleep: undefined, sleepEnd: undefined,
  });
  journalSend(entry.lane, `proof ${id}: not typed: ${unreachedWords(why)}`);
  bump();
}

/** A held send's newest look: the lane's new session is up with a question or limit on its screen (`asking`), or not. */
export function composerMessageRestartAsking(id: string, asking: boolean): void {
  const entry = composer.get(id);
  if (!entry || entry.restart !== 'waiting' || (entry.restartAsking === true) === asking) return;
  composer.set(id, { ...entry, restartAsking: asking });
  bump();
}



export function composerMessageRetyped(id: string, why: 'link' | 'stuck' = 'link'): void {
  const entry = composer.get(id);
  if (!entry) return;
  composer.set(id, {
    ...entry, phase: 'sending', failed: undefined, actions: undefined, pending: undefined, listed: true, writing: false,
    look: undefined, absentReads: 0, retyped: why,
  });
  journalSend(entry.lane, why === 'stuck'
    ? `proof ${id}: typed again, his words sat in the lane box behind words the lane had already taken`
    : `proof ${id}: typed again, the connection it was typed into dropped before the lane showed it`);
  bump();
}



export function composerMessageWriting(id: string): void {
  const entry = composer.get(id);
  if (!entry || entry.phase !== 'sending' || entry.writing) return;
  composer.set(id, { ...entry, writing: true });
  bump();
}



export function composerMessageChecking(
  id: string, sentAt: number, actions: ComposerActions, list = false,
): void {
  const entry = composer.get(id);
  if (!entry) return;
  if (entry.phase === 'failed' && entry.failed === 'unconfirmed') return;
  composer.set(id, {
    ...entry, phase: 'checking', failed: undefined, actions: undefined, pending: actions,
    sentAt, listed: entry.listed || list,
  });
  bump();
  arm(id, sentAt + CONFIRM_WINDOW_MS - Date.now(), () => {
    const now = composer.get(id);
    if (!now || now.phase !== 'checking') return;
    composerMessageFailed(id, 'unconfirmed', now.pending ?? actions);
  });
}

/** The row shows now, while its checks go on in the background. */
export function listComposerMessage(id: string): void {
  const entry = composer.get(id);
  if (!entry || entry.listed) return;
  composer.set(id, { ...entry, listed: true });
  bump();
}



export function composerMessageDelivered(id: string, at = Date.now(), taken?: ArrivedHow, recheck?: QueuedRecheck): void {
  const entry = composer.get(id);
  if (!entry) return;
  letGoHeldSend(id);
  if (taken !== undefined) {
    proved.set(id, taken === 'taken' ? 'read' : 'queued');
    if (proved.size > PROVED_KEPT) proved.delete(proved.keys().next().value as string);
  }
  if (taken === 'queued' && recheck !== undefined) {
    watches.set(id, { lane: entry.lane, recheck, mark: 'queued', since: Date.now(), unsure: 0, looking: false });
    while (watches.size > PROVED_KEPT) unwatch(watches.keys().next().value as string);
    syncChatWatch();
    armWatch(id);
  } else if (taken === 'taken') {
    unwatch(id);
  }
  if (entry.phase === 'failed' && entry.failed === 'unconfirmed') {
    journalSend(entry.lane, `proof ${id}: proved late, ${taken === 'queued' ? 'in the lane queue' : 'taken by the lane'}`);
  }
  if (!entry.listed) {
    if (forget(id)) bump();
    return;
  }
  composer.set(id, {
    ...entry, phase: 'delivered', failed: undefined, actions: undefined, pending: undefined, deliveredAt: at,
    ...(taken !== undefined ? { taken } : {}),
  });
  bump();
  arm(id, DELIVERED_FADE_MS, () => {
    if (composer.get(id)?.phase === 'delivered' && forget(id)) bump();
  });
}

/** His choices on a composer row, for the queued list: Send again and Remove
 *  on a row that needs a look, Remove on one that waits, none otherwise. */
export function composerActions(id: string): ComposerActions | null {
  const key = id.replace(/^composer:/, '');
  const entry = composer.get(key);
  if (!entry) return null;
  if (entry.phase === 'failed') return entry.actions ?? null;
  if (entry.phase === 'sending' && !entry.writing) {
    return { retry: () => undefined, cancel: () => removeComposerMessage(key) };
  }
  return null;
}



export function removeComposerMessage(id: string): void {
  const entry = composer.get(id);
  if (!entry) return;
  if (entry.phase === 'failed' && entry.actions) { entry.actions.cancel(); return; }
  if ((entry.phase !== 'sending' && entry.phase !== 'grace') || entry.writing) return;
  if (forget(id)) bump();
  entry.restore?.(entry.text);
}

/** The send's bytes landed. With `watchLane` (a Claude lane, whose screen
 *  says when it holds queued messages) it stays until the lane has taken it;
 *  otherwise it has landed, which is delivery. */
export function composerMessageLanded(id: string, watchLane: boolean, at = Date.now()): void {
  const entry = composer.get(id);
  if (!entry) return;
  if (!watchLane) {
    composerMessageDelivered(id, at);
    return;
  }
  composer.set(id, { ...entry, phase: 'lane', landedAt: at });
  /* In the lane's own queue: it is the lane's now. */
  letGoHeldSend(id);
  bump();
  sweepLaneQueues();
  /* An unchanged scan notifies nobody, so the watch also reads itself once
   * the settle has passed and once more when it gives up. */
  setTimeout(() => sweepLaneQueues(), LANE_SETTLE_MS + 100);
  setTimeout(() => sweepLaneQueues(), PROBE_GIVE_UP_MS + 100);
}

/** The send is gone from the list: removed, or taken back. */
export function dropComposerMessage(id: string): void {
  if (forget(id)) bump();
}

/** Read each watched lane: a scan newer than the landing that shows queued
 *  messages lists the entry; a scan read after the settle that shows none
 *  clears it, as does a pane that is no longer read at all. */
export function sweepLaneQueues(now = Date.now()): void {
  let moved = false;
  for (const entry of composer.values()) {
    if (entry.phase !== 'lane') continue;
    const scan = paneScan(entry.pane);
    const at = paneScanAt(entry.pane);
    if (!scan || !entry.listed && now - entry.landedAt >= PROBE_GIVE_UP_MS) {
      forget(entry.id); moved = true; continue;
    }
    if (scan.queued) {
      if (!entry.listed && at !== null && at >= entry.landedAt) {
        composer.set(entry.id, { ...entry, listed: true });
        moved = true;
      }
    } else if (at !== null && at >= entry.landedAt + LANE_SETTLE_MS) {
      forget(entry.id);
      moved = true;
    }
  }
  if (moved) bump();
}

/** A path a message carries on a line of its own, the way DMUX adds a file. */
const PATH_LINE = /^\s*(?:~\/|\/)\S+\s*$/;


const INLINE_PATH = /(^|[\s("'“‘])((?:~\/|\/)[^\s/]+(?:\/[^\s/]+)+\/?)/g;



export function messageFace(text: string): { words: string; pictures: number; files: number } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length;
  let pictures = 0;
  let files = 0;
  while (end > 0 && (PATH_LINE.test(lines[end - 1]) || lines[end - 1].trim() === '')) {
    const line = lines[end - 1].trim();
    if (line) {
      if (isImagePath(line)) pictures += 1; else files += 1;
    }
    end -= 1;
  }
  return { words: withoutPaths(lines.slice(0, end).join('\n').trim()), pictures, files };
}

 
export function withoutPaths(words: string): string {
  return words.replace(INLINE_PATH, (_all, lead: string, path: string) => {
    const parts = path.replace(/\/+$/, '').split('/');
    return `${lead}${parts[parts.length - 1]}`;
  });
}

function composerStatus(e: ComposerEntry): QueuedStatus {
  if (e.phase === 'checking' || e.phase === 'sending' && e.writing) return 'checking';
  if (e.phase === 'delivered') return 'delivered';
  if (e.phase === 'failed' && e.failed === 'unconfirmed') return 'needs-look';
  if (restartEnded(e)) return 'needs-look';
  return 'waiting';
}

let cacheKey = '';
let cache: readonly QueuedMessage[] = Object.freeze([]);

/** Every listed message, oldest first, one row per message. */
export function queuedMessages(): readonly QueuedMessage[] {
  const key = `${version}:${replyOutboxVersion()}`;
  if (key === cacheKey) return cache;
  const byId = new Map<string, QueuedMessage>();
  for (const r of waitingReplies()) {
    const face = messageFace(r.text);
    byId.set(`reply:${r.attemptId}`, {
      id: `reply:${r.attemptId}`, source: 'reply', lane: r.lane, host: r.host, machine: machineName(r.host),
      attemptId: r.attemptId, headline: r.headline, delivering: r.delivering, text: face.words,
      images: Array.from({ length: face.pictures }, () => ({ src: null })), files: face.files,
      status: r.delivering ? 'checking' : 'waiting', since: r.since,
    });
  }
  for (const e of composer.values()) {
    if (!e.listed) continue;
    const face = messageFace(e.text);
    const images = e.images.length > 0 ? e.images : Array.from({ length: face.pictures }, () => ({ src: null }));
    byId.set(`composer:${e.id}`, {
      id: `composer:${e.id}`, source: 'composer', lane: e.lane, host: e.host,
      machine: e.onMac ? 'This Mac' : machineName(e.host),
      text: e.words !== undefined ? withoutPaths(e.words.trim()) : face.words,
      images, files: e.images.length > 0 || e.words !== undefined ? e.files : face.files,
      status: composerStatus(e), since: e.since,
      ...(e.phase === 'failed' && e.failed ? { failed: e.failed } : {}),
      ...(e.phase === 'delivered' ? { deliveredAt: e.deliveredAt } : {}),
    });
  }
  cache = Object.freeze([...byId.values()].sort((a, b) => a.since - b.since));
  cacheKey = key;
  return cache;
}

function needsLine(entry: ComposerEntry): boolean {
  return entry.line !== 'closed' && entry.phase === 'failed' && composerSendState(entry.id) === 'not-delivered';
}

/** THE LANES WITH A SEND OF HIS THAT NEEDS HIM (polish audit F5 fix 3): a message that never went in and ended on words
 *  with Send again and Delete (`not-delivered`: proved absent, or ended after the lane could not be reached). A message
 *  that is only slow to prove (`not-confirmed`) offers no press, and the send's own look is still pressing or proving it,
 *  so it lights nothing and says nothing: slow is not dead (tests/strandedSendReplay, working, slow and dead). One entry
 *  per lane with how many, in a stable order, so the rail lights the lane's row and the box he is on says one line. */
export function sendsNeedingHim(): ReadonlyArray<{ host: string; lane: string; count: number }> {
  const byLane = new Map<string, { host: string; lane: string; count: number }>();
  for (const e of composer.values()) {
    if (!needsLine(e)) continue;
    const key = `${e.host ?? ''}\u0000${e.lane}`;
    const row = byLane.get(key);
    if (row) row.count += 1; else byLane.set(key, { host: e.host ?? '', lane: e.lane, count: 1 });
  }
  return [...byLane.values()].sort((a, b) => (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : 0));
}

export function closeFailedSendLines(host: string, lane: string): void {
  const ids = new Set<string>();
  for (const entry of composer.values()) {
    if (entry.host.trim() !== host.trim() || entry.lane !== lane || !needsLine(entry)) continue;
    entry.line = 'closed';
    ids.add(entry.id);
  }
  if (ids.size) {
    closeHeldLines(ids);
    bump();
  }
}

export function subscribeQueuedMessages(listener: () => void): () => void {
  listeners.add(listener);
  const stopOutbox = subscribeReplyOutbox(listener);
  return () => { listeners.delete(listener); stopOutbox(); };
}

export function useQueuedMessages(): readonly QueuedMessage[] {
  return useSyncExternalStore(subscribeQueuedMessages, queuedMessages, queuedMessages);
}

/** How long a message has waited, short: "12 s", "3 min", "1 h", "2 d". */
export function formatWait(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

 
export function textStart(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function resetQueuedMessagesForTest(): void {
  [...composer.keys()].forEach((id) => forget(id));
  proved.clear();
  [...watches.keys()].forEach((id) => unwatch(id));
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
  [...graceTicks.keys()].forEach(stopGraceTick);
  sequence = 0;
  bump();
}
