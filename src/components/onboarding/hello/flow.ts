


import { create } from 'zustand';
import { rowHost, rowId, type AnswerFault, type AnswersFeed } from '../../../lib/answers';
import { outboxBusy } from '../../../lib/composerOutbox';
import { seatIdFor } from '../../../lib/mapping';
import { LOCAL_HOST, type SetupRecord, type StepProof } from '../../../lib/onboarding/types';
import { writePty } from '../../../lib/pty';
import { subscribeQueuedMessages } from '../../../lib/queuedMessages';
import { replyAttemptSnapshot, subscribeReplyAttempt } from '../../../lib/replyRetry';
import { onPaneScanChange, paneScan } from '../../../lib/veil';
import { composerDraftKey, composerPaneFor } from '../../../lib/composerDraftKey';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { useStore } from '../../../store/useStore';
import { agentPty } from '../agent/starting';
import * as copy from './copy';

/** Three minutes with no note gives KEEP WAITING and REMIND IT (S16). */
export const NO_NOTE_MS = 3 * 60 * 1000;

export type HelloPhase =
  | 'compose' // S16, before the first send
  | 'waiting' // S16, after the send
  | 'approval' // S16, the agent waits for an approval in its terminal
  | 'slow' // S16, three minutes and no note
  | 'arrived' // S17, the question is in the inbox
  | 'unreadable' // S17, the agent's note was refused by the reader
  | 'sent' // S17, the answer went back
  | 'finish'; // S18

/** Which agent the tour is about. */
export interface HelloTarget {
  agentId: string;
  /** The terminal name, which is also the inbox lane. */
  lane: string;
  /** The machine: `local` for This Mac, else the server's host field. */
  host: string;
  /** The agent's own name, for "{agent}". */
  name: string;
}

/** The note the agent filed, by the reader's own identity. */
export interface HelloNote {
  id: string;
  file: string;
  lane: string;
  host: string;
}

export interface HelloState {
  target: HelloTarget | null;
  phase: HelloPhase | null;
  /** The first send, for "Waiting for the question · {elapsed}". */
  sentAt: number | null;
  note: HelloNote | null;
  /** The answer was sent and the app's retry holds it. */
  queued: boolean;
}

const IDLE: HelloState = { target: null, phase: null, sentAt: null, note: null, queued: false };

export const useHello = create<HelloState>(() => ({ ...IDLE }));

/** "0:42", "3:05": minutes and seconds since the send. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function onThisMac(target: Pick<HelloTarget, 'host'>): boolean {
  return target.host.trim() === LOCAL_HOST;
}

/* ---------- the composer ---------- */

/* The pane the dock types into and the draft it shows: lib/composerDraftKey, where they moved unchanged at the features
 * join (21 Oct 2026), exported here as before for every caller of this module. */
export { composerDraftKey, composerPaneFor };

/**
 * Put words in the agent's composer. NEVER SENDS: no carriage return is
 * written and no outbox is touched, so the person's own press is the send.
 *
 * The dock's message box is the composer when the app shows it. When the
 * person closed it (Settings, the composer field), the CLI's own prompt is the
 * composer, and the words are typed there with no Enter.
 */
export function placeInComposer(agentId: string, text: string): void {
  const store = useStore.getState();
  if (store.agent !== agentId) store.selectAgent(agentId);
  if (useStore.getState().composerField === 'closed') {
    const pty = agentPty(agentId);
    if (pty) void writePty(pty, text).catch(() => undefined);
    return;
  }
  useStore.getState().setComposerDraft(composerDraftKey(agentId), text);
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLTextAreaElement>('[data-message-box] textarea');
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  });
}

/** Put the agent on screen and its terminal's keyboard in front (SHOW ME), as
 *  S15's SHOW ME does. Nothing is typed. */
export function showTerminal(agentId: string): void {
  const store = useStore.getState();
  if (store.agent !== agentId) store.selectAgent(agentId);
  requestAnimationFrame(() => {
    const band = document.getElementById('dmux-middle');
    const s = useStore.getState();
    const session = s.sessions[s.agent];
    const index = session ? session.tabs[session.active]?.focus ?? 0 : 0;
    const areas = band?.querySelectorAll<HTMLTextAreaElement>('.xterm-helper-textarea');
    (areas?.[index] ?? areas?.[0])?.focus();
  });
}

/* ---------- what the inbox reading holds for the agent ---------- */

function feedRowsFor(feed: AnswersFeed, target: HelloTarget): HelloNote[] {
  if (feed.kind !== 'read') return [];
  return feed.rows
    .filter((row) => row.lane === target.lane && rowHost(row) === target.host.trim())
    .map((row) => ({ id: rowId(row), file: row.file, lane: row.lane, host: rowHost(row) }));
}

/** The machine a refusal came from: a file fault names it in its target. */
function faultHost(fault: AnswerFault): string {
  return (fault.kind === 'file' ? fault.target.host : fault.host ?? '').trim();
}

function faultKey(fault: AnswerFault): string {
  return `${faultHost(fault)}::${fault.lane ?? ''}/${fault.file ?? ''}:${fault.stamp ?? ''}`;
}

function faultsFor(feed: AnswersFeed, target: HelloTarget): AnswerFault[] {
  if (feed.kind !== 'read') return [];
  return feed.refused.filter((f) => f.lane === target.lane && faultHost(f) === target.host.trim());
}

/* ---------- the target and the proofs ---------- */

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The agent the tour is about: the one Replay the tour chose, else the one
 *  setup created (proofs.agent, written by the agent step). */
export function helloTargetOf(record: SetupRecord | null): HelloTarget | null {
  if (!record) return null;
  const hello = record.proofs['say-hello'];
  const agent = record.proofs.agent;
  const lane = text(hello?.lane) || text(agent?.agent);
  if (!lane) return null;
  const from = text(hello?.lane) ? hello! : agent!;
  return { agentId: seatIdFor(lane), lane, host: text(from.host), name: text(from.name) || lane };
}

type Proof = Omit<StepProof, 'at'>;

function proofOf(step: 'say-hello' | 'first-card'): Proof {
  const { at: _at, ...rest } = useOnboardingStore.getState().record?.proofs[step] ?? { at: '' };
  return rest;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/* ---------- the flow ---------- */

interface Running {
  target: HelloTarget;
  stop: () => void;
  keepWaiting: () => void;
  remind: () => void;
  skip: () => void;
  proceed: () => void;
  showDetails: () => void;
}

let running: Running | null = null;

export function helloRunning(): HelloTarget | null {
  return running?.target ?? null;
}

/** Stop the flow and clear its state. */
export function stopHello(): void {
  running?.stop();
  running = null;
  useHello.setState({ ...IDLE });
}

/** The actions the cards route to the running flow. */
export const helloActions = {
  keepWaiting: (): void => running?.keepWaiting(),
  remind: (): void => running?.remind(),
  skip: (): void => running?.skip(),
  proceed: (): void => running?.proceed(),
  showDetails: (): void => running?.showDetails(),
  showMe: (): void => { if (running) showTerminal(running.target.agentId); },
  useSuggestion: (): void => { if (running) placeInComposer(running.target.agentId, copy.SUGGESTION); },
};

/**
 * Start the tour at the record's step, for its agent. A flow already running
 * for the same agent keeps going, because it moves the record's step itself.
 * Returns false when the record names no agent.
 */
export function startHello(record: SetupRecord): boolean {
  const target = helloTargetOf(record);
  if (!target) return false;
  if (running && running.target.lane === target.lane && running.target.host === target.host) return true;
  stopHello();

  const onboarding = () => useOnboardingStore.getState();
  let done = false;
  let finish = record.step === 'done';
  let replied = false;
  let approval = false;
  let slow = false;
  let lastBusy = false;
  let waitingSince = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopReply: (() => void) | null = null;

  /* The notes and refusals the inbox held when the tour began are not the
   * agent's answer to this message. Saved with the step so a restart keeps
   * the same line. */
  const helloProof = proofOf('say-hello');
  if (record.step === 'say-hello' && !Array.isArray(helloProof.seen)) {
    const feed = useStore.getState().answers;
    onboarding().prove('say-hello', {
      ...helloProof,
      lane: target.lane, host: target.host, name: target.name,
      seen: feedRowsFor(feed, target).map((n) => n.id),
      seenFaults: faultsFor(feed, target).map(faultKey),
    });
  }
  const seen = new Set(stringList(proofOf('say-hello').seen));
  const seenFaults = new Set(stringList(proofOf('say-hello').seenFaults));
  const sentAt = typeof proofOf('say-hello').sentAt === 'number' ? proofOf('say-hello').sentAt as number : null;

  const cardProof = proofOf('first-card');
  let note: HelloNote | null = record.step !== 'say-hello' && text(cardProof.note)
    ? {
      id: text(cardProof.id) || `${text(cardProof.host) ? `${text(cardProof.host)}::` : ''}${target.lane}/${text(cardProof.note)}`,
      file: text(cardProof.note), lane: target.lane, host: text(cardProof.host) || target.host,
    }
    : null;
  let unreadableNote = false;

  const armTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    const sent = useHello.getState().sentAt;
    if (sent === null || note || finish) return;
    const left = NO_NOTE_MS - (Date.now() - waitingSince);
    if (left <= 0) {
      slow = true;
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      slow = true;
      evaluate();
    }, left);
  };

  const phaseNow = (): HelloPhase => {
    if (finish) return 'finish';
    if (replied) return 'sent';
    if (note) return 'arrived';
    if (unreadableNote) return 'unreadable';
    if (approval) return 'approval';
    if (useHello.getState().sentAt === null) return 'compose';
    return slow ? 'slow' : 'waiting';
  };

  const watchReply = (): void => {
    if (!note || stopReply) return;
    const replyTarget = { host: note.host, lane: note.lane, note: note.file };
    stopReply = subscribeReplyAttempt(replyTarget, evaluate);
  };

  const readReply = (): void => {
    if (!note) return;
    const snapshot = replyAttemptSnapshot({ host: note.host, lane: note.lane, note: note.file });
    const queued = snapshot.state === 'queued';
    if (useHello.getState().queued !== queued) useHello.setState({ queued });
    if (!replied && snapshot.state === 'settled' && snapshot.outcome === 'delivered') {
      replied = true;
      if (timer) clearTimeout(timer);
      onboarding().prove('first-card', { ...proofOf('first-card'), repliedAt: new Date().toISOString() });
      if (onboarding().record?.step === 'first-card') onboarding().goTo('done');
    }
  };

  const evaluate = (): void => {
    if (done) return;
    const feed = useStore.getState().answers;
    if (!note) {
      const fresh = feedRowsFor(feed, target).find((n) => !seen.has(n.id));
      if (fresh) {
        note = fresh;
        if (timer) clearTimeout(timer);
        timer = null;
        onboarding().prove('first-card', { note: fresh.file, host: fresh.host, lane: fresh.lane, id: fresh.id });
        if (onboarding().record?.step === 'say-hello') onboarding().goTo('first-card');
      } else {
        unreadableNote = faultsFor(feed, target).some((f) => !seenFaults.has(faultKey(f)));
      }
    }
    if (note) {
      watchReply();
      readReply();
    }
    const pty = agentPty(target.agentId);
    approval = !!pty && paneScan(pty)?.actionable === true;
    const phase = phaseNow();
    const state = useHello.getState();
    if (state.phase !== phase || state.note?.id !== note?.id) useHello.setState({ phase, note });
  };

  /** The dock handed a message to its outbox for the agent's terminal. Read
   *  after the queued list's own notice, once the outbox holds the send. */
  const readSend = (): void => {
    if (done) return;
    const pty = composerPaneFor(target.agentId)?.ptyId ?? '';
    const busy = !!pty && outboxBusy(pty);
    const edge = busy && !lastBusy;
    lastBusy = busy;
    if (!edge) return;
    const now = Date.now();
    if (useHello.getState().sentAt === null) {
      useHello.setState({ sentAt: now });
      onboarding().prove('say-hello', { ...proofOf('say-hello'), sentAt: now });
    }
    waitingSince = now;
    slow = false;
    armTimer();
    evaluate();
  };

  const offs: Array<() => void> = [];
  const stop = (): void => {
    done = true;
    if (timer) clearTimeout(timer);
    timer = null;
    stopReply?.();
    stopReply = null;
    offs.splice(0).forEach((off) => off());
  };

  running = {
    target,
    stop,
    keepWaiting: () => {
      waitingSince = Date.now();
      slow = false;
      armTimer();
      evaluate();
    },
    remind: () => {
      placeInComposer(target.agentId, copy.REMINDER);
      waitingSince = Date.now();
      slow = false;
      armTimer();
      evaluate();
    },
    skip: () => {
      finish = true;
      if (timer) clearTimeout(timer);
      onboarding().prove('say-hello', { ...proofOf('say-hello'), skipped: true });
      onboarding().goTo('done');
      evaluate();
    },
    proceed: () => {
      finish = true;
      evaluate();
    },
    showDetails: () => {
      useStore.getState().openLaneInbox({ host: target.host, lane: target.lane });
    },
  };

  useHello.setState({ ...IDLE, target, sentAt, note });
  waitingSince = sentAt ?? 0;
  offs.push(
    subscribeQueuedMessages(() => { queueMicrotask(readSend); }),
    onPaneScanChange(evaluate),
    useStore.subscribe((next, previous) => {
      if (next.answers !== previous.answers || next.sessions !== previous.sessions) evaluate();
    }),
  );
  armTimer();
  evaluate();
  return true;
}

/**
 * DONE on S18: setup is over. The record keeps its step and gains
 * `finishedAt`, the coach is cleared and the tour stops, so a restart opens
 * the app with no card at all.
 */
export function finishSetup(now = new Date().toISOString()): void {
  stopHello();
  const onboarding = useOnboardingStore.getState();
  onboarding.setCoach(null);
  useOnboardingStore.setState((s) => (s.record
    ? { record: { ...s.record, step: 'done', finishedAt: now, updatedAt: now } }
    : {}));
}

/**
 * Settings, Setup, "Replay the tour": the tour again from S16, for the agent
 * on screen. Nothing on a machine changes; setup's record goes back to Say
 * hello for that agent, and DONE ends it again. Returns false when no agent
 * is on screen.
 */
export function replayTour(now = new Date().toISOString()): boolean {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.agents.some((a) => a.id === s.agent));
  const agent = project?.agents.find((a) => a.id === s.agent);
  if (!project || !agent) return false;
  stopHello();
  useOnboardingStore.setState((o) => {
    const base = o.record ?? {
      schema: 'dmux_setup@1' as const, startedAt: now, updatedAt: now, step: 'say-hello' as const,
      machines: o.machines, proofs: {},
    };
    const { finishedAt: _finished, ...rest } = base;
    const proofs = { ...rest.proofs };
    delete proofs['first-card'];
    proofs['say-hello'] = { at: now, lane: agent.workspace, host: project.host ?? '', name: agent.name };
    return { record: { ...rest, step: 'say-hello', updatedAt: now, proofs } };
  });
  return true;
}
