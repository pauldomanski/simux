


import { invoke } from '@tauri-apps/api/core';
import { edition } from '../edition';
import { estateBootRead } from '../persist';
import { isTauri } from '../pty';
import { decideSetupGate, useOnboardingStore } from '../../store/onboardingStore';
import { readJournal, writeJournal, defaultJournalIo, type JournalIo, type JournalRead } from './journal';
import { emptySetupRecord, IN_APP_STEPS, type AppLocation, type OnboardResult, type SetupRecord } from './types';
import { appLocation } from './client';
import { reportFailure, failureText } from '../alert';
import { seatIdFor } from '../mapping';
import { watchAgentStart, type StartWatch } from '../../components/onboarding/agent/starting';



async function askAgentInstance(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return (await invoke<boolean>('dmux_agent_instance')) === true;
  } catch {
    return false;
  }
}

const SAVE_MS = 300;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * S15's watch, built from what the agent step proved (AgentStep's `done`:
 * `agent` is the lane, with its host, seat and runtime). The agent's id is the
 * one `agentFor` gave it at birth, `seatIdFor` of that lane. Null for a record
 * that is not at `agent-starting`, a finished one, or a proof that lacks any of
 * the four, so no watch ever starts on a guess.
 */
export function agentWatchFromRecord(record: SetupRecord): StartWatch | null {
  if (record.finishedAt || record.step !== 'agent-starting') return null;
  const proof = record.proofs.agent;
  const lane = text(proof?.agent);
  const host = text(proof?.host);
  const seat = text(proof?.seat);
  const runtime = proof?.runtime;
  if (!lane.trim() || !host.trim() || !seat.trim() || (runtime !== 'claude' && runtime !== 'codex')) return null;
  return { agentId: seatIdFor(lane), lane, host, seat, runtime };
}

/** Keep the store's record saved: every change, SAVE_MS after the last one.
 *  `wrote` false holds the first run's silence until GET STARTED (press P1). */
function keepSaved(io: JournalIo, boot: JournalRead['kind'], wrote: boolean): () => void {
  const store = useOnboardingStore;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.subscribe((next, previous) => {
    if (next.record === previous.record || !next.record || next.journal === 'newer') return;
    const untouched = next.record.step === 'welcome' || next.record.step === 'move-to-applications';
    if (!wrote && untouched && Object.keys(next.record.proofs).length === 0) return;
    wrote = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const record = store.getState().record;
      if (!record) return;
      writeJournal(record, { io, boot }).catch((err: unknown) => {
        reportFailure("SIMUX couldn't save setup's progress", failureText(err));
      });
    }, SAVE_MS);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

/**
 * The app gate's one read, in the public edition with saved projects: resume
 * S15 to S18 where they were. The record goes into the store as it is and
 * nothing else moves: not the sheet's step, and not the machines list, which
 * estate.json owns from the first agent on and whose every change saves it.
 * A finished record is not loaded; only its assistant is kept (`createdAssistant`), for her row.
 */
async function resumeInApp(io: JournalIo): Promise<() => void> {
  const read = await readJournal(io);
  if (read.kind !== 'loaded') return () => undefined;
  const record = read.record;
  if (record.finishedAt) {
    if (record.assistant) useOnboardingStore.setState({ createdAssistant: record.assistant });
    return () => undefined;
  }
  if (!IN_APP_STEPS.includes(record.step)) return () => undefined;
  useOnboardingStore.setState({ journal: 'loaded', journalDetail: null, record });
  const stopSaving = keepSaved(io, read.kind, true);
  const watch = agentWatchFromRecord(record);
  const stopWatch = watch ? watchAgentStart(watch) : () => undefined;
  return () => {
    stopWatch();
    stopSaving();
  };
}

/**
 * Decide the gate and, when setup is due, load the record and keep it saved.
 * In the public edition with saved projects, resume an unfinished in app step
 * instead (`resumeInApp`). Returns a stop function for tests.
 */
export async function startOnboarding(o: {
  agentInstance?: () => Promise<boolean>;
  io?: JournalIo;
  now?: () => string;
  location?: () => Promise<OnboardResult<AppLocation>>;
} = {}): Promise<() => void> {
  const store = useOnboardingStore;
  const which = edition();
  const estate = estateBootRead();
  

  const agentInstance = which === 'public' ? await (o.agentInstance ?? askAgentInstance)() : false;
  const { gate, why } = decideSetupGate({ edition: which, estate, agentInstance });
  store.getState().setGate(gate, why);
  if (gate !== 'setup') {
    if (which !== 'public' || agentInstance || estate !== 'loaded') return () => undefined;
    return resumeInApp(o.io ?? defaultJournalIo());
  }

  const io = o.io ?? defaultJournalIo();
  const now = o.now ?? (() => new Date().toISOString());
  const read: JournalRead = await readJournal(io);
  switch (read.kind) {
    case 'loaded':
      store.getState().loadRecord('loaded', read.record);
      break;
    case 'absent':
      store.getState().loadRecord('absent', emptySetupRecord(now()));
      break;
    case 'newer':
      store.getState().loadRecord('newer', null, read.sentence);
      break;
    case 'unusable':
      // A record that is not one is replaced by a fresh one on the first save.
      store.getState().loadRecord('unusable', emptySetupRecord(now()), read.detail);
      break;
    case 'unreadable':
      store.getState().loadRecord('unreadable', null, read.detail);
      break;
  }

  /* S0 BEFORE WELCOME: opened from the disk image or from Downloads, DMUX asks
   * to move itself first (DESIGN.md S0). A development build, a copy already in
   * Applications, or a location DMUX could not read goes straight to Welcome. */
  const where = await (o.location ?? appLocation)();
  if (where.kind === 'ok' && where.value.isBundle && !where.value.inApplications) {
    store.setState({ step: 'move-to-applications' });
  }

  /* NOTHING IS SAVED BEFORE GET STARTED (press P1). A first run whose record is
   * still at the move sheet or Welcome writes nothing, so a quit there leaves
   * no trace; once anything has been written, every change is. */
  return keepSaved(io, read.kind, read.kind !== 'absent');
}
