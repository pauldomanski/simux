

import { deliverDraft, deliverSequence, laneDeliveryBusy, typedTextOf, type DeliveryOptions } from './composer';
import { fileSendRecord, markSendRecordTyped, sendRecordId } from './sendRecord';
import { isPublicEdition } from './edition';
import {
  awaitLateReceipt, boxHoldsHisWordsBehindTaken, readDeliveryReceipt, recordProves, clearForSendAgain, deliverConfirmedDraft, ENTER_RETRIES,
  ENTER_RETRY_READS, heardRowsNow, laneIdle, promptKey, proofLook, queuedRecheck, readLaneSessionReady,
  RECORD_CLOCK_SLACK_MS, CARRIED_CLOCK_SLACK_MS, resubmitIfStranded, sendKey, transcriptProves,
  type ArrivedHow, type DeliveryRead, type EnterBudget, type ProofLook, type StrandCheck,
} from './confirmedDraft';
import { onLaneChat, readLaneSessions } from './laneChatFollow';
import {
  composerMessageAwaiting, composerMessageChecking, composerMessageDelivered, composerMessageFailed,
  composerMessageFailedNow, composerMessageHeld, composerMessageLooked, composerMessageRetried, composerMessageRetyped,
  composerMessageRestartAsking, composerMessageRestartEnded, composerMessageUnreached, composerMessageSentAt, composerMessageWaitsForRestart,
  composerMessageWakeEnded, composerMessageWaking,
  composerMessageWriting, composerGraceIds, endComposerGrace, removeComposerMessage,
  composerSendState, dropComposerMessage, holdComposerMessage, listComposerMessage,
  type ComposerActions, type QueuedPicture,
} from './queuedMessages';
import { onPaneScanChange, paneScan, paneScanAt } from './veil';
import { pasteWatch } from './pasteWatch';
import { dropChatEcho, noteChatSend } from './chatEcho';
import { isFileOnlyMessage } from './chatPaths';
import { reportNotice } from './alert';
import { WINDOW_AWAY_ATTR } from './windowAway';
import { recordHisSend } from './hisSends';
import { errorWords, journalSend } from './sendJournal';
import type { SendPlace } from './sendMarkWords';
import { isHubHost } from './hub';
import { canonicalHost, LOCAL_HOST } from './lanes';
import { linkDead, noteLinkWriteError, onLinkHealthChange } from './linkHealth';
import {
  claimShownLeftovers, markHeldSendLateEnter, returnClaimedLeftovers, withoutHeldWords, type HeldSend,
} from './heldSends';
import { setStrandNote } from './strandNotes';
import { watchLateEnter } from './lateEnter';
import { LANE_TURN_LINES, laneTurnBusy, resetLaneTurnsForTest, takeLaneTurn } from './laneTurn';
import {
  laneRestarting, laneSessionAnsweredSince, laneSessionLive, laneSleepAskedAt, laneSleepWord, noteLaneSession,
  noteLaneSleep, onLaneSessionWord,
} from './laneRestart';
import { sleepRoad, WAKE_LIMIT_MS, WAKE_RETRY_MS, wakePhase, type LaneSleepWord } from './laneWake';
import { pressCopyClosed } from './pressCopy';
import { fetchLaneIntel, INTEL_REFRESH_MS } from './laneIntel';
import { isTauri } from '@tauri-apps/api/core';

export interface OutboxSend {
  /** The pty the bytes are for; one chain per pty. */
  pty: string;
  /** The lane's name and host, as the queued list prints them. */
  lane: string;
  host: string;
  onMac: boolean;
  /** The payload, with any file and picture paths already in it. */
  message: string;
  

  words?: string;
  /** The pictures sent with it, with their thumbnails. */
  images?: readonly QueuedPicture[];
  /** How many other files were sent with it. */
  files?: number;
  /** Gives the thumbnails back once the message leaves the list. */
  release?: () => void;
  /** The lane is a Claude lane, whose screen says when it holds a queue. */
  claudeLane: boolean;
  /** A client box lane, read before the send and confirmed by its own record;
   *  null for a lane whose write answering is the receipt. */
  confirm: { host: string; lane: string } | null;
  /** A LANE WHOSE OWN TYPED ROWS THIS MAC READS, with no screen to prove a send by (a Codex lane once S12's rollout reader
   *  lands): its typed row is the receipt, never the write answering (silk build S7, composerOutbox's old line 707). The
   *  reader proves it through {@link laneTookPrompt}; nothing proving it in the minute makes it need his look. Absent or
   *  null, a lane with no record keeps the write answering as its receipt, as every lane did before. */
  typedRow?: { host: string; lane: string } | null;
  /** A Claude lane that is sent to straight through (a server lane): after
   *  its Enter it is read, and its record or its box decides (P0, 2026-09-26;
   *  QUEUE.md sections 1 and 2). */
  recheck?: { host: string; lane: string } | null;
  /** The lane's box read empty just before this send, so Claude Code's
   *  collapsed display of a paste in it can only be this send's. */
  boxWasEmpty?: boolean;
  write: (data: string) => Promise<void>;
  /** The pane's terminal connection, followed across a re-attach. Given, every write goes to the pane's live pty
   *  through it and `write` is not used; absent, `write` is used as it always was. */
  link?: TerminalLink;
  options?: DeliveryOptions;
   
  restore: (words: string) => void;
  

  machineLine?: boolean;
  

  group?: {
    id: string; home: boolean;
    

    onUndo?: (homeBack: boolean) => void;
  };
}



export const UNDO_SEND_MS = 5_000;

/** The hold in force. Tests that are about something other than the hold switch it off for the whole suite
 *  (tests/vitest.setup.ts sets this one flag); tests/undoSend.test.tsx and the send tests that wait it out switch it
 *  back on (tests/support/undoSend). The app never sets it. */
function holdMs(): number {
  return (globalThis as { __simuxUndoSendOff?: boolean }).__simuxUndoSendOff === true ? 0 : UNDO_SEND_MS;
}

/** THE PANE'S TERMINAL CONNECTION, AS IT STANDS AT EACH WRITE (box send vanish, 9 Oct 2026). The pane keeps its id
 *  across a re-attach and gets a new pty, so a send follows the pane, never the pty it was sent on. */
export interface TerminalLink {
  /** The pty of the pane's attach now, or null while it has none (between an exit and the re-attach). */
  current(): string | null;
  /** This pty's attach has ended: its child exited, or the pane let it go. Bytes written to it reach nobody. */
  ended(pty: string): boolean;
  /** When this pty's latest reclaim found no client of it on the lane host ("reclaim noClient"), or null when its
   *  latest reclaim found one or none was asked. */
  noClientAt(pty: string): number | null;
  /** Write to that pty. */
  write(pty: string, data: string): Promise<void>;
  /** The pane's link died and its fresh one has not answered yet (lib/linkHealth `linkReconnecting`). Absent on a
   *  link that cannot say, which reads as not reconnecting, as every link did before. */
  reconnecting?(): boolean;
}

/** Words a write throws when the pane has no live connection to write to. */
export const CONNECTION_DOWN = 'the terminal connection to the lane is down';
/** A "reclaim noClient" younger than this makes the next send wait before it types. */
export const NO_CLIENT_FRESH_MS = 60_000;
/** How long that wait lasts at most. Longer than the attach's keepalive (five seconds twice, crates/dmux-pty
 *  `ssh_lane_argv`), so a dead link exits inside it; a live one is typed into once it ends. */
export const NO_CLIENT_WAIT_MS = 12_000;
/** How often the wait looks at the connection again. */
export const NO_CLIENT_POLL_MS = 500;


export const RETYPE_READS = 2;

/** One send's writes on the pane's live connection, remembering the pty the first of them went to. */
interface Connection {
  write: (data: string) => Promise<void>;
  typedOn: () => string | null;
}

function connectionOf(job: OutboxSend): Connection {
  const link = job.link;
  if (!link) return { write: job.write, typedOn: () => null };
  let first: string | null = null;
  return {
    write: async (data) => {
      const pty = link.current();
      if (!pty || linkDown(link, pty)) throw new Error(CONNECTION_DOWN);
      if (first === null) first = pty;
      /* An i/o refusal marks the link dead here too (the pty bridge already does for a real pty), so the next look
       * at this connection reads it down and the pane's attach is rebuilt. */
      try {
        await link.write(pty, data);
      } catch (error) {
        noteLinkWriteError(pty, error);
        throw error;
      }
    },
    typedOn: () => first,
  };
}

/** The pty a send's lane is read and woken on: the pane's live one, else the one it was sent on. */
function livePty(job: OutboxSend): string {
  return job.link?.current() ?? job.pty;
}

/**
 * MAY THIS SEND BE TYPED INTO THE PANE'S CONNECTION NOW? `down` while the pane has no live attach (nothing is typed;
 * the send waits for the re-attach, as a send nothing reached always has). After a "reclaim noClient" on it in the
 * last minute, a bounded wait first: the connection ending (`down`), a later reclaim finding its client (`up`), or
 * the wait running out (`up`: the attach's keepalive would have ended a dead link by then). One noClient forces no
 * reconnect, because a client catching up after a resize says it too; only a long run of them marks the link dead
 * (lib/linkHealth), and a dead link, or a pane whose fresh link has not answered yet, is `down` here.
 */
function linkDown(link: TerminalLink, pty: string | null): boolean {
  return !pty || link.ended(pty) || linkDead(pty) || link.reconnecting?.() === true;
}

async function connectionReady(link: TerminalLink, gone: () => boolean): Promise<'up' | 'down' | 'gone'> {
  const pty = link.current();
  if (linkDown(link, pty) || !pty) return 'down';
  const said = link.noClientAt(pty);
  if (said === null || Date.now() - said > NO_CLIENT_FRESH_MS) return 'up';
  const until = Date.now() + NO_CLIENT_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => { setTimeout(resolve, NO_CLIENT_POLL_MS); });
    if (gone()) return 'gone';
    const now = link.current();
    if (now !== pty || linkDown(link, now)) return 'down';
    if (link.noClientAt(pty) === null) return 'up';
  }
  return 'up';
}

/** Sends already typed again by themselves, so the one retype is one. */
const retyped = new Set<string>();



function retypeWatch(link: TerminalLink | undefined, lostOn: string | null, id: string): ((look: ProofLook) => boolean) | null {
  if (!link || !lostOn) return null;
  let dropped = false;
  let absent = 0;
  return (look) => {
    if (retyped.has(id)) return false;
    const now = link.current();
    if (!dropped) {
      dropped = now !== lostOn || link.ended(lostOn) || linkDead(lostOn);
      return false;
    }
    if (!now || link.ended(now) || linkDown(link, now) || look === 'in-box') { absent = 0; return false; }
    if (look === 'absent') absent += 1;
    return absent >= RETYPE_READS;
  };
}



function stuckWatch(id: string, job: OutboxSend, sentAt: number): (now: DeliveryRead | null) => boolean {
  let seen = 0;
  return (now) => {
    if (retyped.has(id)) return false;
    if (!now || !laneIdle(now) || !boxHoldsHisWordsBehindTaken(now, job.message, sentAt)) { seen = 0; return false; }
    seen += 1;
    if (seen < ENTER_RETRY_READS) return false;
    retyped.add(id);
    composerMessageRetyped(id, 'stuck');
    enqueue(id, { ...job, pty: livePty(job) }, true);
    return true;
  };
}

const chains = new Map<string, Promise<void>>();
/** Bumped by the test reset, so a retry loop left from one case ends. */
let generation = 0;

/** A send nothing of which reached the lane is tried again after this long
 *  at the latest, and sooner when the lane's screen moves. */
export const UNSENT_RETRY_MS = 5_000;
/** The earliest a moved screen may wake that retry, so a lane that repaints
 *  every frame is not written at every frame. */
export const UNSENT_RETRY_MIN_MS = 1_000;

const pressed = new Map<string, () => void>();

/** Wait until the lane may have changed: its screen read again after the
 *  short floor, the long floor, his Send again, or his Remove. */
function laneMayHaveMoved(id: string, pty: string): Promise<void> {
  return new Promise((resolve) => {
    const since = paneScanAt(pty);
    let done = false;
    let stopScan: () => void = () => undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(long);
      clearTimeout(short);
      stopScan();
      pressed.delete(id);
      resolve();
    };
    let early = false;
    const short = setTimeout(() => { early = true; if (paneScanAt(pty) !== since) finish(); }, UNSENT_RETRY_MIN_MS);
    const long = setTimeout(finish, UNSENT_RETRY_MS);
    const stopScanOnly = onPaneScanChange(() => { if (early && paneScanAt(pty) !== since) finish(); });
    /* A link that died or came back is news for a send waiting on it: it looks again at once, after the floor. */
    const stopHealth = onLinkHealthChange(() => { if (early) finish(); });
    stopScan = () => { stopScanOnly(); stopHealth(); };
    pressed.set(id, finish);
  });
}

/** WHERE THE LANE RUNS, for the words of the chat's mark: a client box is read
 *  through its own record over the link to the box (`confirm`), a lane on the
 *  estate server is sent straight in and read after (`recheck`). The hub and
 *  this Mac are lanes, never boxes. */
function placeOf(sent: Pick<OutboxSend, 'confirm' | 'recheck'>): SendPlace {
  if (sent.confirm) {
    const host = canonicalHost(sent.confirm.host);
    return isHubHost(host) || host === LOCAL_HOST ? 'lane' : 'box';
  }
  return sent.recheck ? 'server' : 'lane';
}

/** THE SEND'S EXIT, ONE LINE PER SEND (lib/sendJournal). A send that waits for
 *  its lane tries again and again; each try with the same exit adds no line,
 *  and his Send again is a send of its own. */
const exits = new Map<string, string>();
const EXITS_KEPT = 200;
function journalExit(id: string, lane: string, token: number, exit: string): void {
  const key = `${id}:${token}`;
  if (exits.get(key) === exit) return;
  exits.set(key, exit);
  if (exits.size > EXITS_KEPT) exits.delete(exits.keys().next().value as string);
  journalSend(lane, `send ${id}: exit: ${exit}`);
}

/** Whether this pty has an outbox send still going out. */
export function outboxBusy(pty: string): boolean {
  return chains.has(pty);
}

/** A send to a lane with a record that would wait behind an earlier send to it (lib/laneTurn): listed at once. */
function laneTurnWaits(job: OutboxSend): boolean {
  const line = job.confirm ?? job.recheck ?? null;
  return line !== null && laneTurnBusy(line.host, line.lane);
}

/** A message in its five seconds: how it goes when they end, and how it is taken back. */
interface Graced {
  timer: ReturnType<typeof setTimeout>;
  go: () => void;
  group: OutboxSend['group'];
  since: number;
  dropEcho: () => void;
}
const graced = new Map<string, Graced>();
let hideWatch: (() => void) | null = null;

/** WHEN THE WINDOW HIDES, EVERY HELD MESSAGE GOES AT ONCE, in the order he sent them (ALL MACS: macOS 13's WebKit may
 *  slow a hidden page's timers, and Undo needs SIMUX in front anyway). */
function goAllHeld(): void {
  for (const [id] of [...graced].sort((a, b) => a[1].since - b[1].since)) endGrace(id);
}

function watchHide(): void {
  if (hideWatch !== null || typeof document === 'undefined') return;
  const onChange = (): void => { if (document.hidden) goAllHeld(); };
  document.addEventListener('visibilitychange', onChange);
  /* lib/windowAway paints its attribute on the root while the window is hidden, minimised, on another space or not the
   * one in use (it also reads Tauri's own window focus, which visibilitychange cannot). The same end for the holds. */
  const root = document.documentElement;
  const onAway = (): void => { if (root.hasAttribute(WINDOW_AWAY_ATTR)) goAllHeld(); };
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(onAway) : null;
  observer?.observe(root, { attributes: true, attributeFilter: [WINDOW_AWAY_ATTR] });
  hideWatch = () => { document.removeEventListener('visibilitychange', onChange); observer?.disconnect(); };
}

function unwatchHideIfIdle(): void {
  if (graced.size === 0 && hideWatch !== null) { hideWatch(); hideWatch = null; }
}

/** The five seconds are over (or the window hid): the held message becomes a send. */
function endGrace(id: string): void {
  const g = graced.get(id);
  if (!g) return;
  clearTimeout(g.timer);
  graced.delete(id);
  unwatchHideIfIdle();
  g.go();
}

/** Tests only: end every held message's five seconds now, in order, exactly as the window hiding does. */
export function endHeldSendsForTest(): void {
  goAllHeld();
}

/** Whether this message is still in its five seconds. */
export function composerMessageInGrace(id: string): boolean {
  return graced.has(id);
}



export function undoComposerSend(id: string): boolean {
  const first = graced.get(id);
  if (!first) return false;
  const group = first.group;
  const ids = group ? [...graced].filter(([, g]) => g.group?.id === group.id).sort((a, b) => a[1].since - b[1].since)
    .map(([k]) => k) : [id];
  

  const home = group ? ids.find((k) => graced.get(k)?.group?.home) : id;
  for (const k of ids) {
    const g = graced.get(k);
    if (!g) continue;
    clearTimeout(g.timer);
    graced.delete(k);
    if (k === home) removeComposerMessage(k);
    else { g.dropEcho(); dropComposerMessage(k); }
  }
  group?.onUndo?.(home !== undefined);
  unwatchHideIfIdle();
  reportNotice(TAKEN_BACK_WORDS);
  return true;
}

/** The quiet line after an Undo, as the demo words it. */
export const TAKEN_BACK_WORDS = 'Taken back before it was sent.';

/** Take back the newest message held from this pane (Command Z on its empty box). False when none is held. */
export function undoNewestHeld(pane: string): boolean {
  const newest = composerGraceIds(pane)[0];
  return newest !== undefined && undoComposerSend(newest);
}

/** Hand a message to the outbox. Returns its queued id. */
export function sendThroughOutbox(sent: OutboxSend): string {
  

  const toLane = (sent.confirm ?? sent.recheck ?? null) !== null;
  let holders = toLane ? 2 : 1;
  const release = () => {
    holders -= 1;
    if (holders === 0) sent.release?.();
  };
  let echo: string | null = null;
  /* HIS SEND OF THE COPY GIVEN BACK TO HIS BOX IS THE SAME SEND (polish wave 2 item 3): the rows it carries leave the
   * sweep at this press, before any look can come, and this send settles them (see {@link sameSendFirst}). */
  const line = sent.confirm ?? sent.recheck ?? null;
  const claimed = line && sent.claudeLane && sent.machineLine !== true
    ? claimShownLeftovers(line.host, line.lane, sent.message) : [];
  let sendId = '';
  const job: OutboxSend = {
    ...sent,
    restore: (words) => {
      if (echo !== null) dropChatEcho(echo);
       
      const rows = claimedBySend.get(sendId);
      claimedBySend.delete(sendId);
      /* Only when this send typed nothing: words it typed are the lane's now, so no Enter is pressed for them after his
       * Remove. */
      if (rows && (stamps.get(sendId)?.entered ?? null) === null) returnClaimedLeftovers(rows);
      sent.restore(words);
    },
  };
  if (line && job.claudeLane && !job.confirm && !isPublicEdition()) {
    const sleep = laneSleepWord(line.host, line.lane);
    if (sleep) sleepingAtPress.set(job, sleep);
  }
  const held = sent.machineLine !== true && holdMs() > 0;
  const id = holdComposerMessage({
    ...(held ? { graceMs: UNDO_SEND_MS } : {}),
    lane: job.lane, pane: job.pty, text: job.message, host: job.host, onMac: job.onMac,
    ...(job.words !== undefined ? { words: job.words } : {}),
    images: job.images ?? [], files: job.files ?? 0, restore: job.restore, release, place: placeOf(job),
    /* Listed at once only when it truly waits behind an earlier message of
     * his to this lane. A lane at work, or holding messages in its own queue,
     * takes this one straight in, so neither lists it. */
    listed: outboxBusy(job.pty) || laneDeliveryBusy(job.pty) || laneTurnWaits(job),
  });
  sendId = id;
  if (claimed.length > 0) claimedBySend.set(id, claimed);
  const record = (): void => {
    stampPress(id);
    /* HIS OWN SEND RECORD (lib/hisSends): the words this box will type, written down at his press on this device, so
     * the lane's chat draws the row they make as his and never a machine's row with the same marks. */
    if (toLane) recordHisSend(job.host, job.lane, job.message);
  };
  /* A MACHINE LINE keeps the order it always had: press stamp and send record, then the echo. */
  if (!held) record();
  /* HIS BUBBLE IS DRAWN AT ONCE, held or not (his 6 Oct "There cannot be a delay"); everything that tells the lane, the
   * phone or the timings waits behind the five seconds (`begin`). */
  if (toLane) {
    const words = job.words === '' && isFileOnlyMessage(job.message.trim()) ? job.message : job.words ?? job.message;
    echo = noteChatSend({
      host: job.host, lane: job.lane, words, send: { road: 'box', id },
      images: job.images ?? [], release,
    });
  }
  if (!held) { startSend(id, job); return id; }
  const begin = (): void => { record(); startSend(id, job); };
  watchHide();
  graced.set(id, {
    timer: setTimeout(() => endGrace(id), UNDO_SEND_MS),
    go: () => { if (endComposerGrace(id, outboxBusy(job.pty) || laneDeliveryBusy(job.pty) || laneTurnWaits(job))) begin(); },
    group: sent.group, since: Date.now(), dropEcho: () => { if (echo !== null) dropChatEcho(echo); },
  });
  return id;
}

function startSend(id: string, job: OutboxSend): void {
  enqueue(id, job);
}

/* ---- WHEN HE PRESSED, WHEN ITS ENTER WENT, AND ITS FIRST PROOF (silk build S7) -------------------------------------
 *
 * The silk brief's acceptance 2 is "send to first proof median 500 ms over a day in the journal", so every send writes
 * ONE `landed` line under `send:<lane>` at its first proof, whatever proved it: how long after his press, how long after
 * its Enter went, and by what (the lane's own event, the lane's typed row, the chat's read of the lane's transcript, a
 * lane read in line or a late one). Its id is the queued id the send's other lines, its send record (lib/sendRecord's
 * stem) and its chat echo carry, so one message is one id from his press to its proof. The word is `landed`, never
 * `send` or `proof`, which other lines own (tests/sendRecord, tests/notConfirmed count them). A send nothing proves
 * writes none. */
interface SendStamps { pressed: number; entered: number | null; landed: boolean }
const stamps = new Map<string, SendStamps>();
const STAMPS_KEPT = 200;

/** His press (a send, or his Send again): the clock its first proof is read against. */
function stampPress(id: string): void {
  stamps.delete(id);
  stamps.set(id, { pressed: Date.now(), entered: null, landed: false });
  if (stamps.size > STAMPS_KEPT) stamps.delete(stamps.keys().next().value as string);
}

/** Its Enter went into the lane: the first one only, which the proof is read against. */
function stampEnter(id: string): void {
  const s = stamps.get(id);
  if (s && s.entered === null) s.entered = Date.now();
}

/** What proved a send first, as its `landed` line says. */
export type LandedBy = 'the lane event' | 'the typed row' | 'the chat' | 'a lane read' | 'a late read';

function journalLanded(id: string, lane: string, by: LandedBy, how?: ArrivedHow): void {
  const s = stamps.get(id);
  if (!s || s.landed) return;
  s.landed = true;
  const now = Date.now();
  const enter = s.entered === null ? 'no Enter seen' : `${now - s.entered} ms after the Enter`;
  journalSend(lane, `landed ${id}: ${now - s.pressed} ms after the press, ${enter}, by ${by}${how === 'queued' ? ', queued' : ''}`);
}



interface QuickProof {
  host: string;
  lane: string;
  key: string;
  sentAt: number;
  skip: Set<string>;
  /** Asked of the chat's read: false for a send only its typed row may prove. */
  chat: boolean;
  still: () => boolean;
  prove: (at: number, by: LandedBy) => void;
}
const quick = new Map<string, QuickProof[]>();
/** The transcript rows quick proofs ended on, per lane, newest last. */
const quickRows = new Map<string, string[]>();
const QUICK_ROWS_KEPT = 200;
let stopChatWatch: (() => void) | null = null;

function quickLane(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}

function dropQuick(p: QuickProof): void {
  const at = quickLane(p.host, p.lane);
  const list = (quick.get(at) ?? []).filter((q) => q !== p);
  if (list.length > 0) quick.set(at, list);
  else quick.delete(at);
  if (quick.size === 0 && stopChatWatch !== null) {
    stopChatWatch();
    stopChatWatch = null;
  }
}

/** Look at what every chat follower has read for each send waiting on it, oldest send first. */
function askTheChats(): void {
  for (const [at, list] of [...quick]) {
    for (const p of [...list]) {
      if (!p.still()) { dropQuick(p); continue; }
      if (!p.chat) continue;
      const skip = new Set([...p.skip, ...(quickRows.get(at) ?? [])]);
      let row: { key: string; at: number } | null = null;
      try { row = transcriptProves({ host: p.host, lane: p.lane }, p.key, p.sentAt, skip); } catch { row = null; }
      if (row === null) continue;
      quickRows.set(at, [...(quickRows.get(at) ?? []), row.key].slice(-QUICK_ROWS_KEPT));
      dropQuick(p);
      p.prove(row.at, 'the chat');
    }
  }
}

/** Hold a send for the quick proofs until one proves it or it stops waiting. Answers the release. */
function armQuickProof(p: QuickProof): () => void {
  const at = quickLane(p.host, p.lane);
  quick.set(at, [...(quick.get(at) ?? []), p]);
  if (stopChatWatch === null) stopChatWatch = onLaneChat(askTheChats);
  /* What the chats already read may hold it now (a follower faster than this send's own bookkeeping). */
  if (p.chat) askTheChats();
  return () => dropQuick(p);
}

/**
 * THE LANE SAYS ITSELF THAT IT TOOK A PROMPT (silk build S7, the first source of the proof order). S5's lane event (the
 * CLI's own UserPromptSubmit, which SIMUX's hook appends on the lane's host and S1's wire carries here) and S12's Codex
 * rollout reader (the typed user row) call this with the prompt's words as the lane took them. The oldest send to that
 * lane still waiting whose words they are (lib/confirmedDraft `promptKey` against `sendKey`), sent no later than the
 * event allowing for the two clocks, is proved at once: Read, its row off the queued list, its `landed` line written.
 * Answers how many sends it proved (0 or 1). NOTHING CALLS IT AT e979cda8: the event is S5's and the reader S12's.
 */
export function laneTookPrompt(e: {
  host: string; lane: string; words: string; at?: number; source: 'event' | 'typed-row';
}): number {
  const at = quickLane(e.host, e.lane);
  const key = promptKey(e.words);
  if (key === '') return 0;
  const when = e.at ?? Date.now();
  for (const p of [...(quick.get(at) ?? [])]) {
    if (!p.still()) { dropQuick(p); continue; }
    if (p.key !== key || when < p.sentAt - RECORD_CLOCK_SLACK_MS) continue;
    dropQuick(p);
    p.prove(when, e.source === 'event' ? 'the lane event' : 'the typed row');
    return 1;
  }
  return 0;
}

/** How long after a server lane send's Enter its first lane read waits, while the lane's own event and the chat's
 *  read of its transcript may prove it with no read (the silk brief, S7's proof order: "lane reads after 15 s"). */
export const LANE_READS_AFTER_MS = 15_000;

/** Call `go` once the pane, read after `since`, shows the lane holding a queue of its own: a busy lane took the send
 *  into its queue, and only its screen can say so before the turn takes it in. Answers the stop. */
function watchLaneQueue(pty: () => string, since: number, go: () => void): () => void {
  const look = (): void => {
    const id = pty();
    const at = paneScanAt(id);
    if (at !== null && at >= since && paneScan(id)?.queued === true) go();
  };
  return onPaneScanChange(look);
}

/** WHICH ATTEMPT OWNS A MESSAGE. His Send again starts a new attempt, and
 *  every check of the one before it stops at its next look, so an old check
 *  can never mark the new send delivered, checking or failed. */
const owners = new Map<string, number>();
let tokens = 0;

/** Sends behind the same wake keep their order even when the lane has two terminal attachments. */
interface SleepingQueue {
  tail: Promise<void>;
  waiting: Map<string, ComposerActions>;
  phase?: 'handed' | 'slow' | 'up';
}
const sleepingQueues = new Map<string, SleepingQueue>();

function enqueue(id: string, job: OutboxSend, again = false): void {
  const token = ++tokens;
  owners.set(id, token);
  const prior = chains.get(job.pty) ?? Promise.resolve();
  const line = job.recheck;
  const key = line && job.claudeLane && !job.confirm && !isPublicEdition() ? quickLane(line.host, line.lane) : null;
  let queue = key === null ? undefined : sleepingQueues.get(key);
  const sleep = line && key !== null ? laneSleepWord(line.host, line.lane) ?? sleepingAtPress.get(job) : null;
  if (key !== null && !queue) {
    queue = { tail: prior, waiting: new Map() };
    sleepingQueues.set(key, queue);
  }
  const queuedAt = Date.now();
  if (queue) {
    const actions = {
      retry: () => undefined,
      cancel: () => {
        if (!composerMessageHeld(id)) return;
        dropComposerMessage(id);
        job.restore(job.message);
      },
    };
    queue.waiting.set(id, actions);
    if (queue.phase) composerMessageWaking(id, actions, queue.phase);
  }
  const ahead = queue && queue.tail !== prior ? Promise.all([prior, queue.tail]) : prior;
  const next = ahead.then(() => {
    queue?.waiting.delete(id);
    return attempt(id, job, again, token, sleep ?? null, queuedAt);
  }).catch(() => undefined);
  chains.set(job.pty, next);
  if (queue) queue.tail = next;
  void next.then(() => {
    if (chains.get(job.pty) === next) chains.delete(job.pty);
    if (key !== null && queue?.tail === next) sleepingQueues.delete(key);
  });
}



function provedSend(
  id: string, job: Pick<OutboxSend, 'message' | 'lane'>, target: { host: string; lane: string }, sentAt: number, at?: number, how?: ArrivedHow,
  by: LandedBy = 'a lane read',
): void {
  journalLanded(id, job.lane, by, how);
  /* Words from before the app restarted that this send carried are settled with it. */
  claimedBySend.delete(id);
  composerMessageDelivered(id, at, how, how === 'queued' ? queuedRecheck(target, job.message, sentAt) : undefined);
}



function needsLookActions(id: string, job: OutboxSend): ComposerActions {
  return {
    retry: () => {
      if (!composerMessageFailedNow(id)) return;
      composerMessageRetried(id);
      stampPress(id);
      enqueue(id, job, true);
    },
    cancel: () => {
      if (!composerMessageHeld(id)) return;
      dropComposerMessage(id);
      job.restore(job.message);
    },
  };
}



async function waitForLane(id: string, job: OutboxSend, born: number, token: number): Promise<boolean> {
  composerMessageFailed(id, 'unsent', {
    retry: () => { pressed.get(id)?.(); },
    cancel: () => {
      if (!composerMessageHeld(id)) return;
      dropComposerMessage(id);
      pressed.get(id)?.();
      job.restore(job.message);
    },
  });
  await laneMayHaveMoved(id, livePty(job));
  if (!composerMessageHeld(id) || born !== generation || owners.get(id) !== token) return false;
  composerMessageRetried(id);
  return true;
}

/** HOW LONG A SEND IS HELD FOR A LANE'S RESTART AT MOST (task 612). His case of 10 Nov had the lane without a session
 *  for about five minutes (its Claude gone after 19:47:40Z, its heal's new session up at 19:54:26Z), and the heal's own
 *  budget allows two minutes for a start (lane-autoheal's `timeout 120`), so ten minutes is twice the longest gap
 *  measured with room for a slow start; past it the lane is not coming back by itself and he decides. */
export const RESTART_HOLD_MS = 10 * 60_000;
/** How often a held send looks at the lane while it waits: the late receipt's own pace (lib/confirmedDraft
 *  LATE_RECEIPT_EVERY_MS). Each look is one read of the lane, waited for up to its patience, so a slow link only slows
 *  the looks; any new word on the lane's session (the dock's own read) looks at once. */
export const RESTART_LOOK_MS = 5_000;

/** The holds waiting now, so the test reset ends them. */
const restartWaits = new Set<() => void>();

async function readSessionWord(line: { host: string; lane: string }) {
  try { return (await fetchLaneIntel(line.host, line.lane))?.background; } catch { return undefined; }
}

/** A lane read this recent needs no look of the send's own: the dock reads every INTEL_REFRESH_MS on screen, and once a
 *  minute while the app is in the background. */
export const SLEEP_LOOK_FRESH_MS = 3 * INTEL_REFRESH_MS;
/** How long a send waits for that look at most. */
export const SLEEP_LOOK_PATIENCE_MS = 3_000;



async function sleepLookBeforeSend(line: { host: string; lane: string }, attached: boolean): Promise<'go' | 'hold'> {
  const background = await readSessionWord(line);
  if (!attached || background?.kind === 'block' || !isTauri() || laneSleepWord(line.host, line.lane)) return 'go';
  const pane = await readLaneSessionReady(line.host, line.lane);
  return pane === 'not-ready' || pane === 'asking' ? 'hold' : 'go';
}

/** The answer, or null when it does not come within `ms`. */
function withinPatience<T>(asked: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    void asked.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(null); });
  });
}

/** Keep the words until the pane takes input. Only a fresh sleep record permits a wake key. */
async function waitForRestart(
  id: string, job: OutboxSend, line: { host: string; lane: string }, born: number, token: number, heldSince: number,
  heard: { answered: boolean; asking: boolean }, sleep: LaneSleepWord | null,
): Promise<'ready' | 'limit' | 'gone'> {
  const gone = () => !composerMessageHeld(id) || born !== generation || owners.get(id) !== token;
  let wakeNow: () => void = () => undefined;
  const actions: ComposerActions = {
    retry: () => { wakeNow(); },
    cancel: () => {
      if (!composerMessageHeld(id)) return;
      dropComposerMessage(id);
      wakeNow();
      job.restore(job.message);
    },
  };
  const laneKey = quickLane(line.host, line.lane);
  const limit = sleep ? WAKE_LIMIT_MS : RESTART_HOLD_MS;
  const label = sleep ? (sleep.state === 'asleep' ? 'asleep' : 'waking') : undefined;
  composerMessageWaitsForRestart(id, actions, label);
  const wake = (): void => { wakeNow(); };
  const stopWord = onLaneSessionWord(wake);
  restartWaits.add(wake);
  try {
    for (;;) {
      if (gone()) return 'gone';
      if (sleep && Date.now() - heldSince >= limit) return 'limit';
      const link = sleep ? job.link : undefined;
      const linkReady = !link || await connectionReady(link, gone) === 'up';
      if (gone()) return 'gone';
      const pty = link?.current();
      const askedAt = Date.now();
      const pane = readLaneSessionReady(line.host, line.lane).catch(() => 'unanswered' as const);
      // For a wake, ask the host last. A mail may have woken the lane during a slow pane read.
      const intel = sleep ? pane.then(() => readSessionWord(line)) : readSessionWord(line);
      const [look, background] = await Promise.all([pane, intel]);
      if (gone()) return 'gone';
      if (look !== 'unanswered' || laneSessionAnsweredSince(line.host, line.lane, heldSince)) heard.answered = true;
      const word = laneSleepWord(line.host, line.lane);
      const sleepReadAt = laneSleepAskedAt(line.host, line.lane) ?? -1;
      const closed = sleep !== null && pressCopyClosed(line.lane);
      const connected = linkReady && (!link || (pty === link.current() && !linkDown(link, pty ?? null)));
      const elapsedMs = Date.now() - heldSince;
      if (sleep && elapsedMs >= limit) return 'limit';
      if (look === 'ready' && !closed && connected && (!sleep || !word || sleepReadAt < askedAt)) {
        noteLaneSession(line.host, line.lane, true, askedAt, false);
        noteLaneSleep(line.host, line.lane, null, askedAt);
        wakeRequests.get(laneKey)?.stop();
        wakeRequests.delete(laneKey);
        return 'ready';
      }
      if (elapsedMs >= limit) return 'limit';
      if (sleep) {
        const live = laneSessionLive(line.host, line.lane) || look === 'asking' || look === 'ready';
        const fresh = background?.kind === 'block' && background.sleep && background.session === null
          && sleepReadAt >= askedAt;
        const confirmed = fresh && word === background.sleep && sleepRoad(word, { handed: false, closed }) === 'nudge';
        const phase = wakePhase({ elapsedMs, live, word });
        if (phase === 'never' && fresh) return 'limit';
        if (connected && !live && confirmed && phase !== 'never' && claimWakeKey(line, laneKey)) {
          try {
            await connectionOf(job).write('\r');
            journalSend(job.lane, `send ${id}: an Enter alone asked the sleeping lane's wake`);
          } catch (err) {
            journalSend(job.lane, `send ${id}: the wake Enter failed, ${errorWords(err)}`);
          }
          if (gone()) return 'gone';
        }
        if (wakeRequests.has(laneKey) || word?.request || (word?.state === 'waking' && phase === 'slow') || live) {
          if (phase !== 'never') showWakePhase(laneKey, id, actions, phase);
        } else {
          composerMessageWaitsForRestart(id, actions, word?.state === 'waking' ? 'waking' : label);
        }
      }
      if (look !== 'unanswered') {
        heard.asking = look === 'asking';
        composerMessageRestartAsking(id, heard.asking);
      }
      const left = limit - (Date.now() - heldSince);
      await new Promise<void>((resolve) => {
        const done = (): void => { clearTimeout(timer); wakeNow = () => undefined; resolve(); };
        const timer = setTimeout(done, Math.min(RESTART_LOOK_MS, left));
        wakeNow = done;
      });
    }
  } finally {
    stopWord();
    restartWaits.delete(wake);
    wakeNow = () => undefined;
  }
}

/** The first wake key and its single retry belong to the lane, across sends and terminal attachments. */
const wakeRequests = new Map<string, { at: number; retried: boolean; stop: () => void }>();
const sleepingAtPress = new WeakMap<OutboxSend, LaneSleepWord>();

/** Claim the key before writing. A failed write can still have reached the sleeper. */
function claimWakeKey(line: { host: string; lane: string }, key: string): boolean {
  const asked = wakeRequests.get(key);
  if (asked) {
    if (asked.retried || Date.now() - asked.at < WAKE_RETRY_MS) return false;
    asked.retried = true;
    return true;
  }
  const stop = onLaneSessionWord(() => {
    if (laneSessionLive(line.host, line.lane) && !laneSleepWord(line.host, line.lane)) {
      wakeRequests.delete(key);
      stop();
    }
  });
  wakeRequests.set(key, { at: Date.now(), retried: false, stop });
  return true;
}

function showWakePhase(key: string, id: string, actions: ComposerActions, phase: 'handed' | 'slow' | 'up'): void {
  composerMessageWaking(id, actions, phase);
  const queue = sleepingQueues.get(key);
  if (!queue || queue.phase === phase) return;
  queue.phase = phase;
  for (const [other, waiting] of queue.waiting) composerMessageWaking(other, waiting, phase);
}

/** The holds and wake watches waiting now, so the test reset ends them. */
const wakeWaits = new Set<() => void>();



async function watchWake(
  id: string, job: Pick<OutboxSend, 'message' | 'lane'>, line: { host: string; lane: string }, handedAt: number, born: number, token: number,
): Promise<'proved' | 'never' | 'woke' | 'gone'> {
  const gone = () => !composerMessageHeld(id) || born !== generation || owners.get(id) !== token;
  let wakeNow: () => void = () => undefined;
  const actions: ComposerActions = {
     
    retry: () => { wakeNow(); },
     
    cancel: () => {
      if (!composerMessageHeld(id)) return;
      dropComposerMessage(id);
      wakeNow();
    },
  };
  const wake = (): void => { wakeNow(); };
  const stopWord = onLaneSessionWord(wake);
  wakeWaits.add(wake);
  composerMessageWaking(id, actions, 'handed');
  try {
    for (;;) {
      if (gone()) return 'gone';
      await readSessionWord(line);
      if (gone()) return 'gone';
      const live = laneSessionLive(line.host, line.lane);
      const word = laneSleepWord(line.host, line.lane);
      if (live) {
        const proved = await wakeProved(id, job, line, handedAt, gone);
        if (proved !== 'no') return proved;
      }
      const phase = wakePhase({ elapsedMs: Date.now() - handedAt, live, word });
      if (phase === 'never') return 'never';
      if (Date.now() - handedAt >= WAKE_LIMIT_MS) return live ? 'woke' : 'never';
      composerMessageWaking(id, actions, phase);
      await new Promise<void>((resolve) => {
        const done = (): void => { clearTimeout(timer); wakeNow = () => undefined; resolve(); };
        const timer = setTimeout(done, RESTART_LOOK_MS);
        wakeNow = done;
      });
    }
  } finally {
    stopWord();
    wakeWaits.delete(wake);
    wakeNow = () => undefined;
  }
}



async function wakeProved(
  id: string, job: Pick<OutboxSend, 'message' | 'lane'>, line: { host: string; lane: string }, handedAt: number, gone: () => boolean,
): Promise<'proved' | 'gone' | 'no'> {
  const lane = quickLane(line.host, line.lane);
  try { await readLaneSessions(line.host, line.lane, handedAt - CARRIED_CLOCK_SLACK_MS); } catch { /* next look */ }
  if (gone()) return 'gone';
  let row: { key: string; at: number } | null = null;
  try { row = transcriptProves(line, sendKey(job.message), handedAt, new Set(quickRows.get(lane) ?? [])); } catch { row = null; }
  if (row !== null) {
    quickRows.set(lane, [...(quickRows.get(lane) ?? []), row.key].slice(-QUICK_ROWS_KEPT));
    journalSend(job.lane, `check ${id}: proved, the woken lane's transcript holds his words`);
    provedSend(id, job, line, handedAt, row.at, 'taken', 'the chat');
    return 'proved';
  }
  let read: DeliveryRead | null = null;
  try { read = await readDeliveryReceipt(line.host, line.lane); } catch { read = null; }
  if (gone()) return 'gone';
  if (read !== null && recordProves(read, job.message, handedAt, line)) {
    journalSend(job.lane, `check ${id}: proved, the woken lane's record holds his words`);
    provedSend(id, job, line, handedAt, undefined, 'taken', 'a lane read');
    return 'proved';
  }
  return 'no';
}

/** How often an ended wake watch still looks for a late proof. */
export const WAKE_LATE_LOOK_MS = 30_000;



async function lateWake(
  id: string, job: Pick<OutboxSend, 'message' | 'lane'>, line: { host: string; lane: string }, handedAt: number, born: number, token: number,
): Promise<void> {
  const gone = () => !composerMessageFailedNow(id) || born !== generation || owners.get(id) !== token;
  let stop: () => void = () => undefined;
  const halt = (): void => { stop(); };
  wakeWaits.add(halt);
  try {
    while (Date.now() - handedAt < WAKE_LIMIT_MS) {
      const ended = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), WAKE_LATE_LOOK_MS);
        stop = () => { clearTimeout(timer); resolve(true); };
      });
      if (ended || gone()) return;
      await readSessionWord(line);
      if (gone()) return;
      if (laneSessionLive(line.host, line.lane) && (await wakeProved(id, job, line, handedAt, gone)) !== 'no') return;
    }
  } finally {
    wakeWaits.delete(halt);
  }
}

/** Reopen a journaled handoff as a read-only watch when its lane's box opens. */
export function watchRestoredWake(row: HeldSend, handedAt: number, pane: string, restore: (words: string) => void): void {
  const { host, lane, words, since } = row;
  const id = holdComposerMessage({ host, lane, text: words, since, pane, listed: true, wakeHandedAt: handedAt });
  const echo = noteChatSend({ host, lane, words, at: since, send: { road: 'box', id } });
  const job = { lane, message: words };
  const born = generation;
  const watch = async (): Promise<void> => {
    const token = ++tokens;
    owners.set(id, token);
    const end = await watchWake(id, job, row, handedAt, born, token);
    if (end === 'gone' || end === 'proved' || born !== generation || owners.get(id) !== token) return;
    composerMessageWakeEnded(id, {
      retry: () => { if (composerMessageFailedNow(id)) void watch(); },
      cancel: () => {
        dropComposerMessage(id);
        if (echo !== null) dropChatEcho(echo);
        restore(words);
      },
    }, end);
    void lateWake(id, job, row, handedAt, born, token);
  };
  void watch();
}

/** The one Enter a later check may press, on the lane's own line, into the pane's live connection. */
function enterFor(job: OutboxSend): () => ReturnType<typeof deliverSequence> {
  return () => deliverSequence(connectionOf(job).write, ['\r'], undefined, { lane: job.pty });
}

/** KEEP CHECKING A BOX LANE SEND IN THE BACKGROUND, out of the lane's line so
 *  his next message is not held behind a slow host. The row shows "Sent.
 *  Checking that it arrived." and needs a look a minute after the send if
 *  nothing proves it; a proof that comes later still clears it. */
function checkBoxLaneLater(
  id: string, job: OutboxSend, target: { host: string; lane: string },
  before: DeliveryRead | null, sentAt: number, enters: EnterBudget, born: number, token: number,
  lostOn: string | null = null,
): void {
  composerMessageChecking(id, sentAt, needsLookActions(id, job), true);
  keepLooking(id, job, target, before, sentAt, enters, born, token, lostOn);
}



function keepLooking(
  id: string, job: OutboxSend, target: { host: string; lane: string },
  before: DeliveryRead | null, sentAt: number, enters: EnterBudget, born: number, token: number,
  lostOn: string | null = null,
): void {
  const still = () => composerMessageAwaiting(id) && born === generation && owners.get(id) === token;
  let arrived: number | undefined;
  let how: ArrivedHow | undefined;
  const retype = retypeWatch(job.link, lostOn, id);
  const stuck = stuckWatch(id, job, sentAt);
  void awaitLateReceipt(target, before, job.message, still, {
    press: enterFor(job), sentAt, enters,
    onArrived: (at, by) => { arrived = at; how = by; },
    

    onLook: (now) => {
      if (!still()) return;
      const look = proofLook(now, job.message, { target, sentAt });
      composerMessageLooked(id, look);
      if (stuck(now)) return;
      if (!retype?.(look)) return;
      retyped.add(id);
      composerMessageRetyped(id);
      enqueue(id, { ...job, pty: livePty(job) }, true);
    },
  })
    .then((landed) => { if (landed && still()) provedSend(id, job, target, sentAt, arrived, how, 'a late read'); })
    .catch(() => undefined);
}

/** What the server lane check's verdict says, for the journal: one line per send, so his journal always says which
 *  exit the check took (the commerce send of 13 Oct 18:45Z left only "exit: typed", and which silent exit fired could
 *  not be told). */
const CHECK_LINES: Record<StrandCheck, string> = {
  recorded: 'proved, the lane record holds it',
  queued: 'proved, the lane holds it in its own queue',
  clear: 'not proved yet, his words are not in the lane box and its record has no row of them, still looking',
  submitted: 'not proved yet, the one Enter went and the box cleared, its record has no row of them yet, still looking',
  stranded: 'not proved, his words are still in the lane box, still looking',
  unread: 'not proved yet, the lane could not be read, still looking',
};



function checkServerLaneLater(
  id: string, job: OutboxSend, target: { host: string; lane: string },
  sentAt: number, standIns: boolean, enters: EnterBudget, born: number, token: number,
  enter: { shown: boolean; at: number } = { shown: false, at: Date.now() },
): void {
  const options: DeliveryOptions = { lane: job.pty, ...job.options };
  const still = () => composerMessageAwaiting(id) && born === generation && owners.get(id) === token;
  let arrived: number | undefined;
  let how: ArrivedHow | undefined;
  let first: DeliveryRead | null = null;
  const onArrived = (at: number, by: ArrivedHow = 'taken') => { arrived = at; how = by; };
  

  const key = sendKey(job.message);
  let stopQueueWatch: () => void = () => undefined;
  let releaseQuick: () => void = () => undefined;
  let skip = new Set<string>();
  try { skip = heardRowsNow(target, key, sentAt - CARRIED_CLOCK_SLACK_MS); } catch { skip = new Set(); }
  releaseQuick = armQuickProof({
    host: target.host, lane: target.lane, key, sentAt, skip, chat: true, still,
    prove: (at, by) => {
      stopQueueWatch();
      if (!still()) return;
      journalSend(job.lane, `check ${id}: proved, ${by === 'the chat' ? 'the chat read his words in the lane transcript' : `${by} said the lane took it`}`);
      provedSend(id, job, target, sentAt, at, 'taken', by);
    },
  });
  

  armLateEnter(id, job, target, sentAt, enters, still);
  

  let reading = false;
  const readTheLane = (): void => {
    if (reading) return;
    reading = true;
    stopQueueWatch();
    if (!still()) { releaseQuick(); return; }
    void resubmitIfStranded(connectionOf(job).write, job.message, target, options, standIns, {
      sentAt, enters, onArrived, onFirstRead: (read) => { first = read; }, still,
    })
      .catch(() => 'unread' as const)
      .then(async (verdict) => {
        if (!still()) { releaseQuick(); return; }
        journalSend(job.lane, `check ${id}: ${verdict}: ${CHECK_LINES[verdict]}`);
        if (verdict === 'recorded' || verdict === 'queued') {
          releaseQuick();
          provedSend(id, job, target, sentAt, arrived, how, 'a lane read');
          return;
        }
        if (verdict === 'stranded') {
          listComposerMessage(id);
          composerMessageLooked(id, 'in-box');
        }
        

        const stuck = stuckWatch(id, job, sentAt);
        const landed = await awaitLateReceipt(target, first, job.message, still, {
          press: enterFor(job), sentAt, enters, onArrived,
          onLook: (now) => {
            if (!still()) return;
            composerMessageLooked(id, proofLook(now, job.message, { target, sentAt }));
            stuck(now);
          },
        });
        releaseQuick();
        if (landed && still()) provedSend(id, job, target, sentAt, arrived, how, 'a late read');
      })
      .catch(() => { releaseQuick(); });
  };
  if (!enter.shown || key === '') {
    /* A message of pictures alone has no words a row or an event can be matched by: only a read proves it. */
    readTheLane();
    return;
  }
  stopQueueWatch = watchLaneQueue(() => livePty(job), enter.at, readTheLane);
  setTimeout(readTheLane, LANE_READS_AFTER_MS);
}

/** Sends given their late Enter this run (lib/lateEnter), so the one is one whatever check asks. */
const lateGiven = new Set<string>();



function armLateEnter(
  id: string, job: OutboxSend, target: { host: string; lane: string }, sentAt: number, enters: EnterBudget,
  still: () => boolean,
): void {
  const enterAt = stamps.get(id)?.entered ?? sentAt;
  watchLateEnter({
    target, pty: () => livePty(job), message: job.message, enterAt, sentAt, still,
    ledger: {
      given: () => lateGiven.has(id),
      extraUsed: () => enters.spent >= ENTER_RETRIES,
      give: async (at) => {
        if (lateGiven.has(id) || enters.spent >= ENTER_RETRIES) return false;
        enters.spent += 1;
        lateGiven.add(id);
        return markHeldSendLateEnter(id, at);
      },
    },
    press: enterFor(job),
    onPressed: (at) => {
      const s = stamps.get(id);
      const after = s && s.entered !== null ? `${at - s.entered} ms after the Enter` : 'after the Enter';
      journalSend(job.lane, `check ${id}: late Enter: his words reached the lane box ${after}, one Enter pressed`);
    },
  });
}



/** The rows an earlier run left, given back to his box, that each send carries (lib/heldSends `claimShownLeftovers`). */
const claimedBySend = new Map<string, HeldSend[]>();

async function sameSendFirst(
  id: string, job: OutboxSend, gone: () => boolean,
): Promise<{ job: OutboxSend; again: boolean } | null> {
  const rows = claimedBySend.get(id) ?? [];
  const line = job.confirm ?? job.recheck ?? null;
  if (rows.length === 0 || !line) return { job, again: false };
  let read: DeliveryRead | null = null;
  try { read = await readDeliveryReceipt(line.host, line.lane); } catch { read = null; }
  if (gone()) return null;
  if (!read?.history) {
    /* 8d: no read answered. His Send is his: it is typed as any send is, and the words it carries are settled with it. */
    claimedBySend.delete(id);
    journalSend(job.lane, `send ${id}: it carries words from before the app restarted and the lane could not be read, typed as he sent it`);
    return { job, again: false };
  }
  const taken = rows.filter((row) => recordProves(read, row.words, row.since));
  const rest = taken.reduce((m, row) => withoutHeldWords(m, row.words) ?? m, job.message);
  const owed = rows.filter((row) => !taken.includes(row));
  if (rest.trim() === '') {
    claimedBySend.delete(id);
    journalExit(id, job.lane, owners.get(id) ?? 0, 'not typed, the lane record already holds the words from before the app restarted');
    journalLanded(id, job.lane, 'a lane read', 'taken');
    composerMessageDelivered(id, undefined, 'taken');
    if (taken.some((row) => !row.lineClosed)) setStrandNote(line.host, line.lane, 'taken');
    return null;
  }
  if (taken.length > 0) {
    journalSend(job.lane, `send ${id}: ${taken.length} of the words from before the app restarted already reached the lane, sent without them`);
  }
  /* The rows still owed ride with this send from here: its proof lets them go, his Delete or Undo gives them back. */
  if (owed.length > 0) claimedBySend.set(id, owed); else claimedBySend.delete(id);
  return { job: { ...job, message: rest }, again: true };
}

async function attempt(
  id: string, job: OutboxSend, again: boolean, token: number, sleepAtSend: LaneSleepWord | null, queuedAt: number,
): Promise<void> {
  const born = generation;
  const gone = () => !composerMessageHeld(id) || born !== generation || owners.get(id) !== token;
  let fresh = again;
  /* Words from before the app restarted, given back to his box and sent again by him: settled first, then carried
   * through his Send again's road, which clears them out of the agent's box before it pastes (see {@link sameSendFirst}). */
  if (!again && (claimedBySend.get(id)?.length ?? 0) > 0) {
    const carried = await sameSendFirst(id, job, gone);
    if (carried === null) return;
    job = carried.job;
    fresh = carried.again;
  }
  let filings = 0;
  /** The pty this send's record was filed for: a retry on the same link files none (link reconnect, 14 Oct 2026). */
  let filedOn: string | null = null;
  /* The id of the send record this chain filed last, so the typed mark rewrites that one and no other. */
  let filedId: string | null = null;
  /* When this attempt first found its lane between sessions (task 612), and whether a read of the lane answered since. */
  let heldSince: number | null = sleepAtSend ? queuedAt : null;
  const heard = { answered: false, asking: false };
  for (;;) {
    /* Removed while it waited its turn: it is not his to send any more. */
    if (gone()) return;
    /* ONE SEND AT A TIME PER LANE, ACROSS BOTH ROADS (lib/laneTurn; the party sends of 25 Oct 2026 13:40Z): a send to
     * a lane with a record waits while an earlier send to that lane, his inbox reply or another message, is typed and
     * not yet proved taken, and the row stands listed meanwhile, Remove still his. Nothing is typed while it waits. */
    const line = job.confirm ?? job.recheck ?? null;
    const turn = line === null ? null : await takeLaneTurn({
      host: line.host, lane: line.lane, id, gone,
      onWait: () => {
        listComposerMessage(id);
        journalSend(job.lane, `send ${id}: waiting: an earlier send to this lane is not yet taken`);
      },
      onGo: (end) => { journalSend(job.lane, `send ${id}: going: ${LANE_TURN_LINES[end]}`); },
    });
    if (line !== null && turn === null) return;
    /* NO READ OF THE LANE ANSWERED FOR TWO MINUTES WHILE AN EARLIER SEND WAS UNPROVED (lib/laneTurn `unreached`, polish
     * audit F5 b): nothing is typed, the turn is given up, and the row says in words that it could not reach the agent,
     * with Send again and Delete, never a wait with no end. */
    if (turn?.end === 'unreached' || turn?.end === 'stuck') {
      turn.done();
      journalExit(id, job.lane, token, turn.end === 'stuck'
        ? 'not typed, his earlier words still sit in the lane box'
        : 'not typed, no read of the lane answered while an earlier send to it was unproved');
      const again = fresh;
      composerMessageUnreached(id, {
        retry: () => {
          if (!composerMessageFailedNow(id)) return;
          composerMessageRetried(id);
          stampPress(id);
          enqueue(id, job, again);
        },
        cancel: () => {
          if (!composerMessageHeld(id)) return;
          dropComposerMessage(id);
          job.restore(job.message);
        },
      }, turn.end === 'stuck' ? 'earlier' : 'lane');
      return;
    }
    /* This send's first Enter into the lane: the next send to it waits on this one until it is proved taken. */
    let turnTyped = false;
    const enteredLane = (sentAt: number): void => {
      if (turnTyped || turn === null) return;
      turnTyped = true;
      turn.typed({
        pty: livePty(job), message: job.message, sentAt, enterAt: Date.now(),
        /* Read (the chat's transcript row, the lane's event or a lane read) still holds the next send: a transcript row
         * is written at the prompt's submit, before its prompt hooks run, so only the record row the turn reads itself
         * lets the next send in. Not confirmed holds it too (ask d8db8d): a send nothing proved in its minute may be
         * sitting in the lane's box, and the next one must never be typed over it. Queued, delivered, a proved absence
         * (Not delivered) and his Remove let it go. */
        still: () => {
          const state = composerSendState(id);
          return state === 'sending' || state === 'sent' || state === 'read' || state === 'not-confirmed';
        },
        /* No proof of it at all yet: the long hold, not the minute (lib/laneTurn `holdOf`). Read is proved taken. */
        unproved: () => {
          const state = composerSendState(id);
          return state === 'sending' || state === 'sent' || state === 'not-confirmed';
        },
      });
    };
    try {
      let sleep = sleepAtSend;
      if (line && job.claudeLane && !job.confirm && !isPublicEdition()) {
        // A send can beat the dock's first poll or come from a lane whose dock is closed. The look has a short patience:
        // a slow link types as it always did and never holds an ordinary send behind this read.
        if (!sleep && !laneSleepWord(line.host, line.lane)
          && !laneSessionAnsweredSince(line.host, line.lane, Date.now() - SLEEP_LOOK_FRESH_MS)) {
          const look = await withinPatience(sleepLookBeforeSend(line, job.link !== undefined), SLEEP_LOOK_PATIENCE_MS);
          if (gone()) return;
          if (look === 'hold') {
            if (!(await waitForLane(id, job, born, token))) return;
            continue;
          }
        }
        sleep = laneSleepWord(line.host, line.lane) ?? sleep;
      }
      /* NEVER INTO A CONNECTION PROVED DOWN, and a moment's wait after one said no client of it stands on the box. */
      if (job.link && !sleep) {
        const ready = await connectionReady(job.link, gone);
        if (ready === 'gone' || gone()) return;
        if (ready === 'down') {
          journalExit(id, job.lane, token, `not typed, ${CONNECTION_DOWN}`);
          if (!(await waitForLane(id, job, born, token))) return;
          continue;
        }
      }
      /* NEVER INTO A LANE WITH NO SESSION READY (task 612, his send of 10 Nov 2026 19:51:39Z, typed into a lane between
       * its two sessions and lost). The lane's host said, on the newest read of it, that the lane it bound a live Claude
       * for earlier has none now (lib/laneRestart): nothing is typed, the send is held with a calm mark, and it goes in
       * by itself, once, through the road below, as soon as a read shows the new session taking input. A read that
       * fails says nothing, so a slow link alone never starts a hold; a hold has an end, and then he decides. */
      if (line && (sleep || laneRestarting(line.host, line.lane))) {
        heldSince ??= sleep ? queuedAt : Date.now();
        // Keep the lane's turn during a wake so sends from another attachment cannot pass this one.
        if (!sleep) turn?.done();
        journalExit(id, job.lane, token, 'not typed, the lane has no session ready, held until its new session takes input');
        const waited = await waitForRestart(id, job, line, born, token, heldSince, heard, sleep);
        if (waited === 'gone' || gone()) return;
        if (waited === 'limit') {
          journalExit(id, job.lane, token, 'not typed, the lane did not come back within the hold');
          const again = fresh;
          composerMessageRestartEnded(id, {
            /* His Send again starts a new attempt with a new hold: held again while the lane is still away. */
            retry: () => {
              if (!composerMessageFailedNow(id)) return;
              composerMessageRetried(id);
              stampPress(id);
              enqueue(id, job, again);
            },
            cancel: () => {
              if (!composerMessageHeld(id)) return;
              dropComposerMessage(id);
              job.restore(job.message);
            },
          }, heard.answered, heard.asking);
          return;
        }
        journalSend(job.lane, `send ${id}: going: the lane's new session takes input`);
        composerMessageRetried(id);
        if (!sleep) continue;
        sleepAtSend = null;
        sleepingAtPress.delete(job);
      }
      if (line && pressCopyClosed(line.lane)) {
        composerMessageUnreached(id, needsLookActions(id, job));
        return;
      }
      const conn = connectionOf(job);
      const options: DeliveryOptions = { lane: job.pty, ...job.options };
      const box = job.confirm ?? job.recheck ?? null;
      let cleared = false;
      if (fresh && box) {
        

        let arrivedAt: number | undefined;
        const outcome = await clearForSendAgain(conn.write, job.message, box, options, {
          sentAt: composerMessageSentAt(id), onArrived: (at) => { arrivedAt = at; },
        });
        if (gone()) return;
        /* IT HAD ARRIVED AFTER ALL: the lane's record shows the earlier send, so
         * nothing is pasted and the row says delivered. */
        if (outcome === 'arrived') {
          journalExit(id, job.lane, token, 'not typed again, the lane record already holds it');
          journalLanded(id, job.lane, 'a lane read');
          composerMessageDelivered(id, arrivedAt, 'taken');
          return;
        }
        if (outcome === 'stuck') {
          journalExit(id, job.lane, token, 'not typed again, his words would not clear from the lane box');
          composerMessageFailed(id, 'unconfirmed', needsLookActions(id, job), 'in-box');
          return;
        }
        if (outcome !== 'empty' && outcome !== 'cleared') {
          if (!(await waitForLane(id, job, born, token))) return;
          continue;
        }
        fresh = false;
        cleared = true;
      }
      const enters: EnterBudget = { spent: 0 };
      if (job.confirm) {
        let sentAt = 0;
        let arrived: number | undefined;
        let how: ArrivedHow | undefined;
        /* Its first Enter is stamped for its `landed` line, as every road's is. */
        const stamped = async (data: string): Promise<void> => {
          await conn.write(data);
          if (data === '\r') { stampEnter(id); enteredLane(sentAt || Date.now()); }
        };
        const failed = await deliverConfirmedDraft(stamped, job.message, job.confirm, options, {
          enters,
          proceed: () => {
            if (gone()) return false;
            composerMessageWriting(id);
            return true;
          },
          onSent: (at) => { sentAt = at; composerMessageChecking(id, at, needsLookActions(id, job)); },
          onArrived: (at, by) => { arrived = at; how = by; },
        });
        if (gone()) return;
        if (!failed) {
          journalExit(id, job.lane, token, 'typed and proved');
          provedSend(id, job, job.confirm, sentAt || Date.now(), arrived, how, 'a lane read');
          return;
        }
        if (failed.written) {
          journalExit(id, job.lane, token, `typed, not proved yet (${failed.stage}: ${errorWords(failed.error)})`);
          /* A paste no read ever showed in the box: if the connection it went into drops, it was never written. */
          const lostOn = failed.stage === 'payload' && !failed.echoed ? conn.typedOn() : null;
          checkBoxLaneLater(
            id, job, job.confirm, failed.before, failed.sentAt || sentAt || Date.now(), enters, born, token, lostOn,
          );
          return;
        }
        journalExit(id, job.lane, token, failed.error instanceof Error && failed.error.message === CONNECTION_DOWN
          ? `not typed, ${CONNECTION_DOWN}` : 'not typed, the lane could not be read or its box was not empty');
        if (!(await waitForLane(id, job, born, token))) return;
        continue;
      }
      /* THE SEND RECORD IS FILED BEFORE THE TYPE (lib/sendRecord), for a Claude
       * lane on the server host only: the estate's stuck send sweeper presses a
       * lost Enter only for text DMUX itself filed. It carries the exact text
       * typed into the box, never blocks or delays the send past its short wait,
       * and journals one line when it fails. ONE RECORD PER LINK, never one per
       * retry: a send that loops on the same pty (nothing of it reached the lane)
       * has its record already, and only a fresh link earns a new one. */
      const typingOn = job.link?.current() ?? job.pty;
      if (job.recheck && filedOn !== typingOn) {
        const typed = typedTextOf(job.message);
        if (typed) {
          filedOn = typingOn;
          filings += 1;
          /* NOT WAITED FOR (the speed pass, 17 Oct 2026): the write is on its way before the first byte is typed, the sweeper
           * acts only later, and the record's file says it never blocks the send. A failure journals its own line. */
          filedId = sendRecordId(id, token * 100 + filings);
          void fileSendRecord(job.recheck.host, job.recheck.lane, filedId, typed);
          if (gone()) return;
        }
      }
      const sentAt = Date.now();
      composerMessageWriting(id);
      

      const watch = job.recheck ? pasteWatch(() => livePty(job)) : null;
      let marked = false;
      let pasting = true;
      const typing = async (data: string): Promise<void> => {
        if (pasting) {
          pasting = false;
          watch?.beforePaste();
        }
        await conn.write(data);
        if (data === '\r' || data === '\t') { stampEnter(id); enteredLane(sentAt); }
        if (!job.recheck || marked) return;
        marked = true;
        composerMessageChecking(id, sentAt, needsLookActions(id, job));
      };
      const failed = await deliverDraft(typing, job.message, undefined,
        watch ? { ...options, submitReady: watch.ready } : options);
      if (gone()) return;
      journalExit(id, job.lane, token, failed ? `failed at ${failed.stage}: ${errorWords(failed.error)}` : 'typed');
      if (failed?.stage === 'payload') {
        if (!(await waitForLane(id, job, born, token))) return;
        continue;
      }
      if (job.recheck && failed) {
        

        composerMessageFailed(id, 'unconfirmed', needsLookActions(id, job), 'enter-lost');
        /* A paste whose Enter never went, into a link that then drops, gets the one retype on the new link that a box
         * lane's lost paste gets (`retypeWatch`): only reads after the drop count, and two must find it absent. */
        keepLooking(id, job, job.recheck, null, sentAt, enters, born, token, conn.typedOn());
        return;
      }
      if (job.recheck) {
        

        if (filedId && watch?.shown() === true) {
          void markSendRecordTyped(job.recheck.host, job.recheck.lane, filedId);
        }
        composerMessageChecking(id, sentAt, needsLookActions(id, job));
        checkServerLaneLater(id, job, job.recheck, sentAt, cleared || job.boxWasEmpty === true, enters, born, token,
          { shown: watch?.shown() === true, at: Date.now() });
        return;
      }
      if (!failed && job.typedRow) {
        /* A LANE WHOSE OWN TYPED ROWS THIS MAC READS (a Codex lane, once S12's rollout reader lands): the row is the receipt,
         * never the write answering. The reader proves it through `laneTookPrompt`; nothing proving it in the minute makes
         * it need his look, as any send nothing proves does. */
        composerMessageChecking(id, sentAt, needsLookActions(id, job));
        const target = job.typedRow;
        const still = () => composerMessageAwaiting(id) && born === generation && owners.get(id) === token;
        armQuickProof({
          host: target.host, lane: target.lane, key: sendKey(job.message), sentAt, skip: new Set(), chat: false, still,
          prove: (at, by) => {
            if (!still()) return;
            journalSend(job.lane, `check ${id}: proved, ${by} said the lane took it`);
            provedSend(id, job, target, sentAt, at, 'taken', by);
          },
        });
        return;
      }
      /* A LANE WITH NO RECORD TO READ (a shell, Codex with no reader): the write answering is the receipt, as it always
       * was, and a lost Enter needs his look. */
      if (!failed) composerMessageDelivered(id);
      else composerMessageFailed(id, 'unconfirmed', needsLookActions(id, job), 'enter-lost');
      return;
    } finally {
      turn?.done();
    }
  }
}

/** Tests only: forget every chain. */
export function resetOutboxForTest(): void {
  generation += 1;
  owners.clear();
  exits.clear();
  retyped.clear();
  lateGiven.clear();
  claimedBySend.clear();
  [...pressed.values()].forEach((wake) => wake());
  pressed.clear();
  [...restartWaits].forEach((wake) => wake());
  restartWaits.clear();
  [...wakeWaits].forEach((wake) => wake());
  wakeWaits.clear();
  for (const asked of wakeRequests.values()) asked.stop();
  wakeRequests.clear();
  sleepingQueues.clear();
  chains.clear();
  quick.clear();
  quickRows.clear();
  stopChatWatch?.();
  stopChatWatch = null;
  stamps.clear();
  [...graced.values()].forEach((g) => clearTimeout(g.timer));
  graced.clear();
  unwatchHideIfIdle();
  resetLaneTurnsForTest();
}
