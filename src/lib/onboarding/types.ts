


import type { Machine } from '../../types/estate';

/* ---------- the five steps and their screens ---------- */

/** The steps in the setup sheet's left column (DESIGN.md section 4), her own first. */
export type Phase = 'assistant' | 'machine' | 'seat' | 'project' | 'agent' | 'hello';

export const PHASES: readonly Phase[] = ['assistant', 'machine', 'seat', 'project', 'agent', 'hello'];

export const PHASE_LABEL: Record<Phase, string> = {
  assistant: 'Your assistant',
  machine: 'Machine',
  seat: 'Seat',
  project: 'Project',
  agent: 'Agent',
  hello: 'Say hello',
};

/** Every screen in DESIGN.md section 6, by a stable id. The comment is the
 *  screen's number in the design. */
export type StepId =
  | 'move-to-applications' // S0
  | 'welcome' // S1
  | 'assistant' // S1a
  | 'machine-choice' // S2
  | 'mac-check' // S3
  | 'mac-install' // S4
  | 'server-address' // S5
  | 'server-trust' // S6
  | 'server-key' // S7
  | 'server-check' // S8
  | 'machine-ready' // S9
  | 'seat-add' // S10
  | 'seat-signin-mac' // S11
  | 'seat-signin-server' // S11b
  | 'seat-ready' // S12
  | 'project' // S13
  | 'agent' // S14
  | 'agent-starting' // S15
  | 'say-hello' // S16
  | 'first-card' // S17
  | 'done'; // S18

export const STEP_IDS: readonly StepId[] = [
  'move-to-applications', 'welcome', 'assistant', 'machine-choice', 'mac-check', 'mac-install',
  'server-address', 'server-trust', 'server-key', 'server-check', 'machine-ready',
  'seat-add', 'seat-signin-mac', 'seat-signin-server', 'seat-ready', 'project', 'agent',
  'agent-starting', 'say-hello', 'first-card', 'done',
];

export function isStepId(value: unknown): value is StepId {
  return typeof value === 'string' && (STEP_IDS as readonly string[]).includes(value);
}

/** The design's own screen numbers, for receipts and tests. */
export const STEP_SCREEN: Record<StepId, string> = {
  'move-to-applications': 'S0', welcome: 'S1', assistant: 'S1a', 'machine-choice': 'S2', 'mac-check': 'S3',
  'mac-install': 'S4', 'server-address': 'S5', 'server-trust': 'S6', 'server-key': 'S7',
  'server-check': 'S8', 'machine-ready': 'S9', 'seat-add': 'S10', 'seat-signin-mac': 'S11',
  'seat-signin-server': 'S11b', 'seat-ready': 'S12', project: 'S13', agent: 'S14',
  'agent-starting': 'S15', 'say-hello': 'S16', 'first-card': 'S17', done: 'S18',
};

/** Which step a screen belongs to. S0 and S1 come before them. */
export const STEP_PHASE: Record<StepId, Phase | null> = {
  'move-to-applications': null, welcome: null, assistant: 'assistant',
  'machine-choice': 'machine', 'mac-check': 'machine', 'mac-install': 'machine',
  'server-address': 'machine', 'server-trust': 'machine', 'server-key': 'machine',
  'server-check': 'machine', 'machine-ready': 'machine',
  'seat-add': 'seat', 'seat-signin-mac': 'seat', 'seat-signin-server': 'seat', 'seat-ready': 'seat',
  project: 'project',
  agent: 'agent', 'agent-starting': 'agent',
  'say-hello': 'hello', 'first-card': 'hello', done: 'hello',
};

/**
 * Which folder under `src/components/onboarding/` draws a screen. The setup
 * sheet lazy loads that folder's `index.ts` and reads its `steps` map, so a
 * track adds a screen by editing only its own folder.
 *
 *   assistant  the first run's assistant screen
 *   machines  Track 1
 *   seats, project, agent, hello  Track 2
 */
export type StepFolder = 'assistant' | 'machines' | 'seats' | 'project' | 'agent' | 'hello';

export const STEP_FOLDER: Record<StepId, StepFolder> = {
  'move-to-applications': 'machines', welcome: 'machines', assistant: 'assistant', 'machine-choice': 'machines',
  'mac-check': 'machines', 'mac-install': 'machines', 'server-address': 'machines',
  'server-trust': 'machines', 'server-key': 'machines', 'server-check': 'machines',
  'machine-ready': 'machines',
  'seat-add': 'seats', 'seat-signin-mac': 'seats', 'seat-signin-server': 'seats', 'seat-ready': 'seats',
  project: 'project',
  agent: 'agent', 'agent-starting': 'agent',
  'say-hello': 'hello', 'first-card': 'hello', done: 'hello',
};

/** Screens drawn in the real app as coach cards, after the setup sheet closes
 *  (DESIGN.md S15 to S18). */
export const IN_APP_STEPS: readonly StepId[] = ['agent-starting', 'say-hello', 'first-card', 'done'];

/** The eyebrow a step's screen carries, for example `// STEP 1 OF 5 · MACHINE`. */
export function stepEyebrow(step: StepId): string {
  const phase = STEP_PHASE[step];
  if (!phase) return '// WELCOME';
  /* Her own step is not one of the five he counts: the numbers of the five stay as they were passed. */
  if (phase === 'assistant') return '// YOUR ASSISTANT';
  return `// STEP ${PHASES.indexOf(phase)} OF 5 · ${PHASE_LABEL[phase].toUpperCase()}`;
}

/* ---------- check rows ---------- */

/**
 * A check row's mark (DESIGN.md section 4, "Check rows"). Every mark has a text
 * equivalent, and colour is never the only signal.
 *
 *   waiting  hollow ring
 *   running  clay arc turning (checking, installing, downloading)
 *   ready    filled check, green
 *   warning  triangle, yellow: works, with a warning
 *   failed   cross, red
 *   skipped  ring with a slash: skipped by the person's choice
 */
export type CheckMark = 'waiting' | 'running' | 'ready' | 'warning' | 'failed' | 'skipped';

export const CHECK_MARK_TEXT: Record<CheckMark, string> = {
  waiting: 'Waiting',
  running: 'In progress',
  ready: 'Ready',
  warning: 'Works, with a warning',
  failed: 'Failed',
  skipped: 'Skipped',
};

/** One action a row offers: a failure's fix, or an optional choice. */
export interface CheckAction {
  label: string;
  onPress: () => void;
}

/** Everything one check row shows. */
export interface CheckRowModel {
  id: string;
  mark: CheckMark;
  /** The item, for example "Claude Code". */
  name: string;
  /** What it is for, one line in the muted tone. */
  purpose: string;
  /** The status word in mono caps: READY, MISSING, OPTIONAL, CHECKING,
   *  INSTALLING 45%, NEEDS YOU, FAILED, READY TO INSTALL, UPDATE. */
  word: string;
  /** A found item's version and where it was found, in mono under the name. */
  found?: string;
  /** A problem in one plain sentence. Shown expanded when the row failed or
   *  needs the person. */
  sentence?: string;
  /** The one action that fixes or retries it. */
  action?: CheckAction;
  /** A second action, for the rare row that offers two (INSTALL WITH SUDO and
   *  COPY COMMAND). */
  secondary?: CheckAction;
  /** The command and its log, revealed under "Details" in mono. */
  details?: string;
}

/* ---------- machines ---------- */

/** A machine reference: This Mac, or a server's host field. */
export type HostRef = { kind: 'local' } | { kind: 'server'; host: string };

/** The reserved host value for This Mac (Rust: `transport::LOCAL_HOST`). */
export const LOCAL_HOST = 'local';

export function hostOf(ref: HostRef): string {
  return ref.kind === 'local' ? LOCAL_HOST : ref.host;
}

export function hostRefOf(host: string): HostRef {
  return host.trim() === LOCAL_HOST ? { kind: 'local' } : { kind: 'server', host: host.trim() };
}

/* ---------- the setup record (PLAN.md A11) ---------- */

/** The record's schema word. A later build that changes the shape writes
 *  `dmux_setup@2`, and this build then refuses it with the newer sentence. */
export const SETUP_SCHEMA = 'dmux_setup@1';
export const SETUP_SCHEMA_VERSION = 1;

/** What one screen proved, in its own words: versions found, the fingerprint
 *  trusted, the seat's account, the folder, the terminal name. Free form per
 *  step, always with the time it was recorded. */
export interface StepProof {
  at: string;
  [key: string]: unknown;
}

/** How the assistant talks: short and plain, or warm and chatty. */
export type AssistantTone = 'short' | 'warm';

/** What the assistant screen saves. `name` is always Assistant (ASSISTANT_DEFAULT_NAME):
 *  she is the only assistant, so a record that names anyone else reads back as
 *  Assistant. `callsYou` is trimmed and may be absent. */
export interface AssistantRecord {
  name: string;
  callsYou?: string;
  tone: AssistantTone;
}

export const ASSISTANT_NAME_MAX = 24;
export const ASSISTANT_CALLS_YOU_MAX = 40;
export const ASSISTANT_DEFAULT_NAME = 'Assistant';

/** Setup's own record, `onboarding.json` in DMUX's data folder, mode 0600. */
export interface SetupRecord {
  schema: typeof SETUP_SCHEMA;
  startedAt: string;
  updatedAt: string;
  /** Where setup is: the screen a relaunch resumes at. */
  step: StepId;
  /** When the person pressed DONE on S18. Absent while setup is open. */
  finishedAt?: string;
  /** Assistant, as the first run's second screen (S1a) keeps her: her name (always
   *  Assistant), what she calls the person, and how she talks. Kept after setup ends: her
   *  template agent and the phone's pairing read it (key `assistant.name`). */
  assistant?: AssistantRecord;
  /** The machine the person chose for their first agent. */
  machine?: { host: string; label: string };
  /** Machines added during setup, kept here until the first agent exists and
   *  estate.json is written for the first time (DESIGN.md section 9). */
  machines: Machine[];
  /** What each screen proved. On resume these are hints: machines and seats are
   *  checked again rather than trusted (DESIGN.md section 9). */
  proofs: Partial<Record<StepId, StepProof>>;
}

export function emptySetupRecord(now: string): SetupRecord {
  return { schema: SETUP_SCHEMA, startedAt: now, updatedAt: now, step: 'welcome', machines: [], proofs: {} };
}

/** The design's sentence for a record from a newer DMUX (DESIGN.md section 8). */
export const NEWER_SETUP_SENTENCE = 'This setup was saved by a newer SIMUX. Update SIMUX to continue it.';

/* ---------- the setup gate (DESIGN.md section 10) ---------- */



export type SetupGate = 'app' | 'setup';

/** What the estate read at boot found, from `persist.ts`. `pending` before the
 *  read has finished. */
export type EstateBootRead = 'pending' | 'absent' | 'loaded' | 'unreadable' | 'unusable';

/* ---------- command results (both tracks) ---------- */

/** What every onboarding command returns. A command a build does not have yet
 *  answers `unavailable`, never a made up success. */
export type OnboardResult<T> = { kind: 'ok'; value: T } | OnboardFailure;

export interface OnboardFailure {
  kind: 'unavailable' | 'refused' | 'failed';
  detail: string;
  exit?: number | null;
  stderr?: string;
}

/** One runtime program's answer (PLAN.md A9): the JSON it printed and its exit
 *  status. A verify that fails a check still answers with its results. */
export interface RuntimeAnswer {
  json: unknown;
  exit: number | null;
}

/** The runtime programs `host_runtime_exec` will run (Rust:
 *  `transport::RUNTIME_PROGRAMS`). */
export type RuntimeProgram = 'dmux-host' | 'dmux-lane' | 'dmux-account' | 'dmux-agent' | 'dmux-inbox' | 'dmux-usage';

export const RUNTIME_PROGRAMS: readonly RuntimeProgram[] = [
  'dmux-host', 'dmux-lane', 'dmux-account', 'dmux-agent', 'dmux-inbox', 'dmux-usage',
];

/** A visible terminal opened by `host_runtime_pty`: the PTY to draw. */
export interface RuntimePty {
  ptyId: string;
}

/* Track 1 payloads. */

/** Where DMUX is running from (S0). */
export interface AppLocation {
  path: string;
  /** Whether DMUX runs from an app bundle at all. A development build does
   *  not, and is never offered the move. */
  isBundle: boolean;
  inApplications: boolean;
  /** macOS moved it to a random read only folder because it was opened from
   *  the disk image or Downloads without being moved. */
  translocated: boolean;
  onDiskImage: boolean;
}

/** What S1 checks before Welcome, and S2 before offering This Mac. */
export interface MacFacts {
  /** For example `14.6.1`. */
  macosVersion: string;
  macosMajor: number;
  /** `arm64` or `x86_64`. */
  arch: string;
  dataDir: string;
  dataDirWritable: boolean;
  dataDirDetail?: string;
  freeBytes: number | null;
}

/** One host from `~/.ssh/config` (S5's chips). */
export interface SshConfigHost {
  alias: string;
  hostName?: string;
  user?: string;
  port?: number;
}

/** How far a server answered (S5), in the order DMUX checks. */
export type ReachStage = 'offline' | 'resolve' | 'port' | 'refused' | 'ssh' | 'ok';

export interface ReachResult {
  stage: ReachStage;
  detail: string;
}

/** A server's host key as seen now, against what `known_hosts` saved (S6). */
export interface HostKeyScan {
  keyType: string;
  fingerprint: string;
  /** `new` when this Mac never saved one, `match`, or `changed`. */
  known: 'new' | 'match' | 'changed';
  savedFingerprint?: string;
}

/** A key in `~/.ssh` (S7). */
export interface SshKey {
  name: string;
  path: string;
  keyType: string;
  fingerprint: string;
  publicKey: string;
}

/** The second connection that proves a key (S7). */
export interface KeyProbe {
  signedIn: boolean;
  keyName: string;
  detail: string;
}
