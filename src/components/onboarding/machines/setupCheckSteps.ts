/* CHECK SETUP (ask 3c9f7c, the third of the three new customer builds): the words and the row logic of the one screen
 * that lists what SIMUX needs on this Mac, opened from Help, Check setup or Settings at any time.
 *
 * It detects nothing of its own. The tools, the disk and Apple's tools come from the machine step's own read
 * (macInstall `readMac`, `dmux-host plan --with codex`), drawn by the machine step's own rows (`checkRows`); a signed
 * in account comes from the runtime's own seat check (`dmux-account list --probe`, which asks each seat's Claude Code
 * or Codex who is signed in). Every Fix is the machine step's own act: the same `dmux-host apply` S3 and S4 send, then
 * a fresh read. Everything is read on This Mac when the screen opens, so nothing here names a path, a user, a chip or
 * a zone: the paths shown are the ones the Mac answered with. */

import { runtimeExec } from '../../../lib/onboarding/client';
import type { CheckRowModel } from '../../../lib/onboarding/types';
import {
  CHECK_MAC,
  INSTALL_PLAN,
  checkRows,
  installRow,
  mayInstall,
  type InstallStatus,
  type MacRead,
  type Plan,
  type PlanItem,
  type ProbeRow,
  type ToolId,
} from './macInstall';

export const SETUP_CHECK = {
  menu: 'Check setup',
  eyebrow: '// CHECK SETUP',
  dialog: 'Check setup',
  titleChecking: 'Checking this Mac',
  titleReady: 'SIMUX has everything it needs.',
  titleCount: (n: number) => (n === 1 ? '1 thing needs you' : `${n} things need you`),
  titleFixing: 'Fixing',
  body: 'What SIMUX needs on this Mac, read just now.',
  fixingFoot: 'You can close this. The install keeps going.',
  failed: "SIMUX couldn't check this Mac.",
  estate: "This edition of SIMUX doesn't install tools.",
  checkAgain: 'CHECK AGAIN',
  done: 'DONE',
  fix: 'FIX',
  install: 'INSTALL',
  signIn: 'SIGN IN',
  appleFirst: "Install Apple's command line tools first, then check again.",
  appleWaiting: "Waiting for Apple's installer. Follow the macOS window.",
  notInBuild: "This copy of SIMUX doesn't include tmux. Download SIMUX again, then check again.",
  account: {
    name: 'A signed in account',
    purpose: 'Claude or Codex, signed in so agents can work.',
    none: 'No account is signed in yet.',
    needsTool: 'Install Claude Code first, then sign in.',
    unreadable: "SIMUX couldn't check who is signed in. Check again in a minute.",
    many: (n: number) => `${n} accounts signed in`,
  },
  words: { ready: 'READY', missing: 'MISSING', checking: 'CHECKING', needsYou: 'NEEDS YOU', unknown: 'UNKNOWN' },
} as const;

/* ---------- the account read ---------- */

/** One seat as `dmux-account list --probe` answers it. */
export interface SeatSignIn {
  seat: string;
  provider: string;
  signedIn: boolean | null;
  email: string | null;
  plan: string | null;
}

export type AccountRead =
  | { kind: 'checking' }
  | { kind: 'no-tool' }
  | { kind: 'seats'; seats: SeatSignIn[] }
  | { kind: 'failed' };

const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Who is signed in on This Mac, by the runtime's own seat check. */
export async function readAccounts(): Promise<AccountRead> {
  const answer = await runtimeExec('local', 'dmux-account', ['list', '--probe']);
  if (answer.kind !== 'ok') return { kind: 'failed' };
  const json = answer.value.json as { ok?: boolean; seats?: unknown } | null;
  if (!json || json.ok === false || !Array.isArray(json.seats)) return { kind: 'failed' };
  const seats: SeatSignIn[] = [];
  for (const row of json.seats) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const seat = str(r.seat);
    if (!seat) continue;
    seats.push({
      seat,
      provider: str(r.provider) ?? '',
      signedIn: typeof r.signedIn === 'boolean' ? r.signedIn : null,
      email: str(r.email),
      plan: str(r.plan),
    });
  }
  return { kind: 'seats', seats };
}

/** Whether the probe found a tool a sign in needs: Claude Code or Codex, in a state that runs. */
export function hasSignInTool(probe: ProbeRow[]): boolean {
  return probe.some((r) => (r.id === 'claude-code' || r.id === 'codex') && (r.state === 'ready' || r.state === 'found'
    || r.state === 'too-old' || r.state === 'update'));
}

/* ---------- the fixes ---------- */

/** The one act a row's Fix runs, each the machine step's own. */
export type Fix =
  | { kind: 'install'; id: ToolId }
  | { kind: 'use'; id: ToolId; path: string }
  | { kind: 'apple' }
  | { kind: 'sign-in' };

/** `dmux-host apply` as S4 sends it for one tool (InstallPlan `start`), or as S3 sends USE THIS ONE. */
export function fixArgs(fix: Fix): string[] | null {
  if (fix.kind === 'install') {
    const args = ['apply', '--detach', '--items', fix.id];
    if (fix.id === 'codex') args.push('--with', 'codex');
    return args;
  }
  if (fix.kind === 'use') return ['apply', '--use', `${fix.id}=${fix.path}`];
  if (fix.kind === 'apple') return ['apply', '--items', 'apple-tools'];
  return null;
}

/** Runs a fix's `dmux-host apply` on This Mac. The caller follows the job and reads the Mac again. */
export async function runFix(fix: Fix): Promise<void> {
  const args = fixArgs(fix);
  if (!args || !mayInstall()) return;
  await runtimeExec('local', 'dmux-host', args);
}

/** Which fix a tool row offers, from the Mac's answer, or the one next step in words when SIMUX cannot fix it. */
export function toolFix(row: ProbeRow, plan: Plan | null): { fix?: Fix; sentence?: string } {
  if (row.state === 'ready' || row.state === 'found') return {};
  if (row.id === 'disk') return row.free_bytes !== null && row.free_bytes !== undefined && row.free_bytes < 3e9 ? { sentence: CHECK_MAC.disk.low } : {};
  if (row.id === 'apple-tools') return { fix: { kind: 'apple' } };
  if (row.state === 'unreachable' && row.where) return { fix: { kind: 'use', id: row.id, path: row.where } };
  if (!plan) return { sentence: SETUP_CHECK.appleFirst };
  const item = plan.items.find((i) => i.id === row.id);
  if (!item) return { sentence: SETUP_CHECK.appleFirst };
  if (item.available === false) return { sentence: SETUP_CHECK.notInBuild };
  return { fix: { kind: 'install', id: row.id } };
}

/* ---------- the rows ---------- */

export interface SetupState {
  mac: MacRead;
  account: AccountRead;
  /** The install job while one runs (`dmux-host status`), else null. */
  job: InstallStatus | null;
  /** Apple's installer was handed the job and the screen waits for it. */
  appleWaiting: boolean;
  /** The last finished job's failures, by tool, so a failed fix says why beside its TRY AGAIN. */
  failures: Partial<Record<ToolId, InstallStatus['items'][number]>>;
}

export interface SetupHandlers {
  fix: (fix: Fix) => void;
  details?: (id: ToolId) => void;
}

const NO_CHOICES = { withCodex: false, updates: [] as ToolId[] };
const NO_ROW_HANDLERS = { useThis: () => undefined, update: () => undefined };

function accountRow(state: SetupState, probe: ProbeRow[] | null, on: SetupHandlers): CheckRowModel {
  const a = SETUP_CHECK.account;
  const w = SETUP_CHECK.words;
  const base = { id: 'account', name: a.name, purpose: a.purpose };
  if (!probe || state.account.kind === 'checking') return { ...base, mark: 'running', word: w.checking };
  if (state.account.kind === 'no-tool') return { ...base, mark: 'waiting', word: w.missing, sentence: a.needsTool };
  if (state.account.kind === 'failed') return { ...base, mark: 'warning', word: w.unknown, sentence: a.unreadable };
  const signed = state.account.seats.filter((s) => s.signedIn === true);
  if (signed.length === 1) {
    const one = signed[0];
    const found = [one.email, one.plan].filter((x): x is string => !!x).join(' · ') || undefined;
    return { ...base, mark: 'ready', word: w.ready, found };
  }
  if (signed.length > 1) return { ...base, mark: 'ready', word: w.ready, found: a.many(signed.length) };
  return {
    ...base,
    mark: 'waiting',
    word: w.missing,
    sentence: a.none,
    action: mayInstall() ? { label: SETUP_CHECK.signIn, onPress: () => on.fix({ kind: 'sign-in' }) } : undefined,
  };
}

/** The probe the Mac answered, or null while it is read. */
export function probeOf(mac: MacRead): ProbeRow[] | null {
  return mac.kind === 'plan' ? mac.plan.probe : mac.kind === 'probe' ? mac.probe : null;
}

/** Every row of Check setup: the machine step's six, then the account. Each says what it is, found or missing, and
 *  the version where known; a row that is not ready carries its one Fix, or its one next step in words. */
export function setupRows(state: SetupState, on: SetupHandlers, now: number): CheckRowModel[] {
  const probe = probeOf(state.mac);
  const plan = state.mac.kind === 'plan' ? state.mac.plan : null;
  const tmuxItem = plan?.items.find((i) => i.id === 'tmux');
  const base = checkRows(probe, NO_CHOICES, NO_ROW_HANDLERS, tmuxItem?.version ?? null);
  const by = new Map((probe ?? []).map((r) => [r.id, r]));
  const running = !!state.job?.running;
  const jobOf = (id: string) => state.job?.items.find((i) => i.id === id);
  const may = mayInstall();

  const rows = base.map((row): CheckRowModel => {
    const id = row.id as ToolId;
    const job = running ? jobOf(id) : undefined;
    if (job) {
      const item: PlanItem = plan?.items.find((i) => i.id === id)
        ?? { id, action: 'install', source: '', version: null, size: null, destination: '', sudo: false };
      const drawn = installRow(item, job, { retry: () => undefined, details: () => undefined }, now);
      return { ...row, mark: drawn.mark, word: drawn.word, found: drawn.found ?? row.found, sentence: undefined, action: undefined };
    }
    if (id === 'apple-tools' && state.appleWaiting) {
      return { ...row, mark: 'running', word: SETUP_CHECK.words.needsYou, found: SETUP_CHECK.appleWaiting, sentence: undefined, action: undefined };
    }
    const r = by.get(id);
    if (!r) return { ...row, action: undefined };
    const { fix, sentence } = toolFix(r, plan);
    const failure = state.failures[id];
    const failed = failure ? installRow(plan?.items.find((i) => i.id === id)
      ?? { id, action: 'install', source: '', version: null, size: null, destination: '', sudo: false }, failure,
    { retry: () => undefined, details: () => on.details?.(id) }, now) : null;
    const label = failed ? INSTALL_PLAN.recovery.tryAgain : id === 'codex' && r.state === 'missing' ? SETUP_CHECK.install : SETUP_CHECK.fix;
    const action = fix && may && !running ? { label, onPress: () => on.fix(fix) } : undefined;
    const said = failed?.sentence ?? row.sentence ?? sentence;
    /* S3 says READY TO INSTALL because its INSTALL is one press away; here the row says what it is: missing. */
    const word = row.word === CHECK_MAC.words.toInstall ? SETUP_CHECK.words.missing : row.word;
    return { ...row, word, sentence: said, action, details: failed?.details };
  });
  rows.push(accountRow(state, probe, on));
  if (running) return rows.map((row) => ({ ...row, action: undefined }));
  return rows;
}

/** How many rows need the person: not ready, not still being read, and not an optional tool left out. */
export function needCount(rows: CheckRowModel[]): number {
  return rows.filter((r) => r.mark !== 'ready' && r.mark !== 'skipped' && r.mark !== 'running').length;
}

/** The screen's title. */
export function setupHeading(state: SetupState, rows: CheckRowModel[]): string {
  if (state.mac.kind === 'checking') return SETUP_CHECK.titleChecking;
  if (state.job?.running || state.appleWaiting) return SETUP_CHECK.titleFixing;
  const n = needCount(rows);
  return n === 0 ? SETUP_CHECK.titleReady : SETUP_CHECK.titleCount(n);
}
