


import { create } from 'zustand';
import type { Machine } from '../types/estate';
import {
  LOCAL_HOST,
  STEP_PHASE,
  emptySetupRecord,
  ASSISTANT_DEFAULT_NAME,
  type AssistantRecord,
  type EstateBootRead,
  type Phase,
  type SetupGate,
  type SetupRecord,
  type StepId,
  type StepProof,
} from '../lib/onboarding/types';
import type { Edition } from '../lib/edition';

/** What the setup record read said at boot (see `lib/onboarding/journal`). */
export type JournalState = 'unknown' | 'absent' | 'loaded' | 'newer' | 'unusable' | 'unreadable';

/** One coach card in the real app (DESIGN.md S15 to S17): which control it
 *  points at, and what it says. */
export interface CoachState {
  step: StepId;
  /** The `data-coach-anchor` value of the control the card sits beside. */
  anchor: string;
  text: string;
  action?: { label: string; id: string };
  /** A second action, drawn as a quiet button after the first (S15's SHOW
   *  TERMINAL beside TRY AGAIN). */
  secondary?: { label: string; id: string };
  /** Lines shown in mono under the sentence (S15's last terminal lines). */
  lines?: string[];
}

/** A seat that exists and needs signing in again: DESIGN.md section 7's "SIGN
 *  IN" on a seat's row, and the recovery catalogue's "Sign in expired later".
 *  `host` is the machine the seat lives on (`local` for This Mac), `seat` its
 *  folder's name (`claude-1`, `codex-2`). */
export interface SeatTarget {
  host: string;
  seat: string;
}

/** The screen Add seat opens on: S10 for a new seat, or straight on S11 (This
 *  Mac) or S11b (a server) to sign a seat that exists in again, which never
 *  makes a new seat folder. */
export function addSeatEntry(target: SeatTarget | null): StepId {
  if (!target) return 'seat-add';
  return target.host.trim() === LOCAL_HOST ? 'seat-signin-mac' : 'seat-signin-server';
}

export interface OnboardingState {
  gate: SetupGate;
  /** Why the gate is what it is, for a test or a setup report. */
  gateWhy: string;
  journal: JournalState;
  /** The newer or unusable record's sentence, when there is one. */
  journalDetail: string | null;
  record: SetupRecord | null;
  /** The assistant of a FINISHED setup record, kept only so her row can draw her after a relaunch; nothing else reads it. */
  createdAssistant: AssistantRecord | null;
  /** The screen the sheet draws. */
  step: StepId;
  /** Screens visited this run, newest last, for BACK. */
  trail: StepId[];
  machines: Machine[];
  addMachineOpen: boolean;
  addSeatOpen: boolean;
  /** The seat Add seat signs in again, while its dialog is open for one. */
  addSeatTarget: SeatTarget | null;
  coach: CoachState | null;
  /** The sample project is open over setup (lib/sampleProject; public edition only). It lives in this run alone: it is
   *  never saved, and the setup record never hears of it, so leaving the sample leaves nothing behind. */
  sampleOpen: boolean;
  /** Check setup is open (Help, Check setup, or Settings' door; machines/SetupCheck). It lives in this run alone and is
   *  never saved, like the two Add dialogs. */
  setupCheckOpen: boolean;

  setGate: (gate: SetupGate, why: string) => void;
  loadRecord: (journal: JournalState, record: SetupRecord | null, detail?: string | null) => void;
  goTo: (step: StepId) => void;
  back: () => void;
  /** Keep what the assistant screen saved, in the record's `assistant` field: always as Assistant, the only assistant. */
  setAssistant: (assistant: AssistantRecord, at?: string) => void;
  prove: (step: StepId, proof: Omit<StepProof, 'at'>, at?: string) => void;
  setMachines: (machines: Machine[]) => void;
  addMachine: (machine: Machine) => void;
  removeMachine: (id: string) => void;
  openAddMachine: (open: boolean) => void;
  /** Open or close Add seat. With a target it opens on that seat's sign in
   *  (`addSeatEntry`) instead of S10. */
  openAddSeat: (open: boolean, target?: SeatTarget) => void;
  setCoach: (coach: CoachState | null) => void;
  /** Open or leave the sample project. Leaving draws setup again on the screen it was opened from. */
  openSample: (open: boolean) => void;
  /** Open or close Check setup. */
  openSetupCheck: (open: boolean) => void;
  /** "Start over": setup's progress resets; machines, seats, projects and
   *  agents stay (DESIGN.md S1). */
  startOver: (now: string) => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

export const useOnboardingStore = create<OnboardingState>((set, get) => ({
  gate: 'app',
  gateWhy: 'not decided yet',
  journal: 'unknown',
  journalDetail: null,
  record: null,
  createdAssistant: null,
  step: 'welcome',
  trail: [],
  machines: [],
  addMachineOpen: false,
  addSeatOpen: false,
  addSeatTarget: null,
  coach: null,
  sampleOpen: false,
  setupCheckOpen: false,

  setGate: (gate, why) => set({ gate, gateWhy: why }),

  /* A LAUNCH ALWAYS OPENS ON WELCOME. The record's own step is where "Continue
   * setup" goes (DESIGN.md S1, the resume state), so it is kept in the record
   * and not copied into the pointer: the sheet decides fresh or resume from it. */
  loadRecord: (journal, record, detail = null) => set({
    journal,
    journalDetail: detail,
    record,
    step: 'welcome',
    trail: [],
    ...(record ? { machines: record.machines } : {}),
  }),

  goTo: (step) => set((s) => ({
    step,
    trail: s.step === step ? s.trail : [...s.trail, s.step],
    record: s.record ? { ...s.record, step, updatedAt: nowIso() } : s.record,
  })),

  back: () => set((s) => {
    const trail = [...s.trail];
    const previous = trail.pop();
    if (!previous) return {};
    return {
      step: previous,
      trail,
      record: s.record ? { ...s.record, step: previous, updatedAt: nowIso() } : s.record,
    };
  }),

  prove: (step, proof, at = nowIso()) => set((s) => {
    const record = s.record ?? emptySetupRecord(at);
    return {
      record: { ...record, updatedAt: at, proofs: { ...record.proofs, [step]: { ...proof, at } } },
    };
  }),

  setAssistant: (assistant, at = nowIso()) => set((s) => {
    const record = s.record ?? emptySetupRecord(at);
    return { record: { ...record, updatedAt: at, assistant: { ...assistant, name: ASSISTANT_DEFAULT_NAME } } };
  }),

  setMachines: (machines) => set((s) => ({
    machines,
    record: s.record ? { ...s.record, machines } : s.record,
  })),

  addMachine: (machine) => {
    const rest = get().machines.filter((m) => m.id !== machine.id);
    get().setMachines([...rest, machine]);
  },

  removeMachine: (id) => get().setMachines(get().machines.filter((m) => m.id !== id)),

  openAddMachine: (open) => set({ addMachineOpen: open }),
  openAddSeat: (open, target) => set({
    addSeatOpen: open,
    addSeatTarget: open && target ? { host: target.host, seat: target.seat } : null,
  }),
  setCoach: (coach) => set({ coach }),
  openSample: (open) => set({ sampleOpen: open }),
  openSetupCheck: (open) => set({ setupCheckOpen: open }),

  startOver: (now) => set((s) => ({
    step: 'welcome',
    trail: [],
    record: { ...emptySetupRecord(now), machines: s.machines },
  })),
}));

/* ---------- what the main window draws for the gate ---------- */

/** The main window's one choice (App.tsx MainWindow): the sample project, only over setup and only in the public
 *  edition; else setup's sheet; else the app. The sample never draws over the app, so no sample lane can reach it. */
export function mainWindowDraws(gate: SetupGate, sampleOpen: boolean, edition: Edition): 'sample' | 'setup' | 'app' {
  if (gate !== 'setup') return 'app';
  return sampleOpen && edition === 'public' ? 'sample' : 'setup';
}

/* ---------- the gate (DESIGN.md section 10) ---------- */

export interface GateInputs {
  edition: Edition;
  estate: EstateBootRead;
  agentInstance: boolean;
}

/**
 * Decide whether this launch shows setup. All three must hold:
 *
 *  1. the build is the public edition;
 *  2. there is no estate.json at all (a file DMUX cannot read never starts
 *     setup: it keeps today's read only behaviour);
 *  3. this DMUX is not the hub's agent instance.
 */
export function decideSetupGate({ edition, estate, agentInstance }: GateInputs): { gate: SetupGate; why: string } {
  if (edition !== 'public') return { gate: 'app', why: 'the estate edition never opens setup on its own' };
  if (agentInstance) return { gate: 'app', why: 'the agent instance never shows setup' };
  if (estate === 'absent') return { gate: 'setup', why: 'the public edition found no saved projects' };
  if (estate === 'loaded') return { gate: 'app', why: 'saved projects exist' };
  if (estate === 'pending') return { gate: 'app', why: 'the saved projects have not been read yet' };
  return { gate: 'app', why: 'the saved projects could not be used, so SIMUX stays read only' };
}

/** The phase a step belongs to, for the sheet's step list. */
export function phaseOf(step: StepId): Phase | null {
  return STEP_PHASE[step];
}
