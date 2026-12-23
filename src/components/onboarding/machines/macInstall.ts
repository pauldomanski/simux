/* The words and the row logic of S3 (Checking this Mac) and S4 (Install
 * what's missing), DESIGN.md section 6. The screens draw what these functions
 * return, so every state and every recovery sentence is testable without a
 * native side. The facts come from `dmux-host probe`, `plan` and `status`
 * (host-runtime/core/dmux-host), run on This Mac through `runtimeExec`. */

import { isPublicEdition } from '../../../lib/edition';
import { runtimeExec } from '../../../lib/onboarding/client';
import type { CheckMark, CheckRowModel } from '../../../lib/onboarding/types';

export const CHECK_MAC = {
  titleChecking: 'Checking this Mac',
  titleReady: 'This Mac is ready.',
  titleCount: (n: number) => (n === 1 ? '1 thing to install' : `${n} things to install`),
  body: "SIMUX looks for the tools it needs and uses what's already here.",
  summary: (n: number, size: string | null, estimate?: string | null) =>
    (size
      ? `${n === 1 ? '1 thing' : `${n} things`} to install, about ${size}. Everything goes into your user folder.`
      : `${n === 1 ? '1 thing' : `${n} things`} to install. Everything goes into your user folder.`)
    + (estimate ? ` ${estimate}` : ''),
  install: 'INSTALL',
  continue: 'CONTINUE',
  alsoCodex: 'Also install Codex',
  failed: "SIMUX couldn't check this Mac.",
  tryAgain: 'TRY AGAIN',
  apple: { name: 'Apple command line tools', purpose: 'Git and Python, which agents and SIMUX use.', found: 'Installed' },
  tmux: { name: 'tmux', purpose: 'Keeps each agent running when SIMUX is closed.', included: (v: string) => `SIMUX includes tmux ${v}` },
  claude: { name: 'Claude Code', purpose: 'Runs Claude agents.' },
  codex: { name: 'Codex', purpose: 'Runs Codex agents. Optional.' },
  host: { name: 'SIMUX host tools', purpose: 'Small tools that start agents and deliver their notes.' },
  disk: { name: 'Disk space', purpose: (gb: string) => `${gb} GB free.`, low: 'Agents need room to work. Free up space before you start.' },
  unreachable: (name: string, path: string) => `${name} is installed at ${path}, but agents started by SIMUX can't find it.`,
  tooOld: (name: string, version: string, minimum: string) => `${name} ${version} is older than SIMUX supports (${minimum}).`,
  broken: (name: string, path: string) => `${name} is at ${path}, but it didn't answer.`,
  useThis: 'USE THIS ONE',
  update: 'UPDATE',
  words: {
    ready: 'READY', missing: 'MISSING', optional: 'OPTIONAL', checking: 'CHECKING', toInstall: 'READY TO INSTALL',
    update: 'UPDATE', needsYou: 'NEEDS YOU', lowSpace: 'LOW SPACE',
  },
} as const;

export const INSTALL_PLAN = {
  title: "Install what's missing",
  titleDone: 'This Mac is ready.',
  body: "Everything goes into your user folder. You won't need an administrator password unless macOS asks for Apple's tools.",
  apple: (size: string | null) => ({ name: 'Apple command line tools', purpose: size ? `From Apple · About ${size}` : 'From Apple' }),
  appleSentence: 'A macOS window will ask you to confirm.',
  tmux: (v: string) => ({ name: `tmux ${v}`, purpose: 'Included with SIMUX · ~/.dmux/bin' }),
  claude: (v: string, size: string | null) => ({ name: `Claude Code ${v}`, purpose: `From Anthropic · ~/.local/bin${size ? ` · About ${size}` : ''}` }),
  codex: (v: string, size: string | null) => ({ name: `Codex ${v}`, purpose: `From OpenAI · ~/.local/bin${size ? ` · About ${size}` : ''}` }),
  host: (v: string) => ({ name: `SIMUX host tools ${v}`, purpose: 'Included with SIMUX · ~/.dmux' }),
  terminal: 'Also let Terminal find Claude Code and Codex',
  showLine: 'Show the line',
  whatChanges: 'What changes on this Mac?',
  whatChangesText:
    "SIMUX adds .dmux in your home folder for its tools, agents and notes, and ai-accounts for each Claude or Codex sign in. Claude Code goes into .local/share/claude and Codex into .codex, each linked from .local/bin. A file in Library/LaunchAgents checks on your agents every five minutes, and SIMUX keeps its settings in Library/Application Support. If you let Terminal find Claude Code and Codex, one line is added to .zprofile. Nothing outside your home folder changes, apart from Apple's tools if you install them.",
  install: 'INSTALL',
  back: 'BACK',
  stop: 'STOP',
  stopAsk: "Stop installing? What's finished stays installed.",
  keepGoing: 'KEEP GOING',
  continue: 'CONTINUE',
  resume: 'RESUME INSTALL',
  tryAgain: 'TRY AGAIN',
  appleWaiting: (elapsed: string) => `Waiting for Apple's installer. Follow the macOS window. ${elapsed}`,
  downloading: (p: number) => `Downloading ${p}%`,
  checking: 'Checking the download',
  installed: 'Installed',
  interrupted: 'Interrupted',
  estate: "This edition of SIMUX doesn't install tools.",
  estimate: (range: { low: number; high: number }) =>
    range.low === range.high
      ? `About ${range.low} ${range.low === 1 ? 'minute' : 'minutes'}.`
      : `About ${range.low} to ${range.high} minutes.`,
  words: { waiting: 'WAITING', installing: (p: number) => `INSTALLING ${p}%`, checking: 'CHECKING', ready: 'READY', needsYou: 'NEEDS YOU', failed: 'FAILED', interrupted: 'INTERRUPTED', stopped: 'STOPPED' },
  recovery: {
    appleClosed: "Apple's installer was closed before it finished.",
    offline: 'This Mac is offline. Connect to the internet, then try again.',
    download: "The download didn't finish.",
    checksum: "The download didn't match the file SIMUX expected, so it wasn't installed.",
    diskFull: (size: string) => `There isn't enough space. Free up ${size} and try again.`,
    didntStart: (name: string) => `${name} was installed but didn't start.`,
    notInBuild: "This copy of SIMUX doesn't include tmux.",
    other: "The install didn't finish.",
    openAgain: 'OPEN IT AGAIN',
    tryAgain: 'TRY AGAIN',
    showDetails: 'SHOW DETAILS',
  },
} as const;

/* ---------- the runtime's answers ---------- */

export type ToolId = 'apple-tools' | 'tmux' | 'claude-code' | 'codex' | 'git' | 'python' | 'host-tools' | 'disk';

export interface ProbeRow {
  id: ToolId;
  found: boolean;
  reachable?: boolean;
  where?: string | null;
  version?: string | null;
  version_line?: string;
  minimum?: string | null;
  bundled?: string | null;
  free_bytes?: number | null;
  low?: boolean;
  state: 'ready' | 'missing' | 'unreachable' | 'too-old' | 'broken' | 'update' | 'needs-apple-tools' | 'low' | 'found';
}

export interface PlanItem {
  id: ToolId;
  action: 'install' | 'update';
  source: string;
  version: string | null;
  size: number | null;
  destination: string;
  sudo: boolean;
  available?: boolean;
}

export interface Plan {
  items: PlanItem[];
  probe: ProbeRow[];
  total_bytes: number;
  free_bytes: number | null;
  fits: boolean;
  short_bytes: number;
  profile: { file: string; line: string; present: boolean };
}

export interface JobItem {
  id: ToolId;
  state: string;
  bytes?: number;
  total?: number;
  error?: string;
  detail?: string;
  expected?: string;
  got?: string;
  output?: string;
  since?: string;
  short_bytes?: number;
  version?: string;
}

/** The choices S3 hands S4 through the setup record's proof. */
export interface MacChoices {
  withCodex: boolean;
  updates: ToolId[];
}

export const NAME: Record<string, string> = {
  'apple-tools': 'Apple command line tools', tmux: 'tmux', 'claude-code': 'Claude Code', codex: 'Codex',
  'host-tools': 'SIMUX host tools',
};

/** Installs change a machine, so only the public edition ever asks for one
 *  (PLAN.md G9 and G12). The native side refuses them too. */
export function mayInstall(): boolean {
  return isPublicEdition();
}

export function sizeText(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace(/\.0$/, '')} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** A rough install time from the plan's own sizes: Apple's tools take 10 to 20
 *  minutes; otherwise download time at about 2 MB a second plus 20 seconds a
 *  tool, doubled for the high end. Null when there is nothing to install. */
export function installMinutes(items: ReadonlyArray<Pick<PlanItem, 'id' | 'size'>>): { low: number; high: number } | null {
  if (items.length === 0) return null;
  if (items.some((i) => i.id === 'apple-tools')) return { low: 10, high: 20 };
  const bytes = items.reduce((n, i) => n + (i.size ?? 0), 0);
  const low = Math.max(1, Math.ceil((bytes / (2 * 1024 * 1024) + 20 * items.length) / 60));
  return { low, high: low * 2 };
}

export function estimateText(items: ReadonlyArray<Pick<PlanItem, 'id' | 'size'>>): string | null {
  const range = installMinutes(items);
  return range ? INSTALL_PLAN.estimate(range) : null;
}

export function gbText(bytes: number): string {
  return bytes >= 10e9 ? String(Math.round(bytes / 1e9)) : (bytes / 1e9).toFixed(1).replace(/\.0$/, '');
}

/** The plan items this person will install: Codex only when chosen, and a
 *  tool that is merely too old only after its UPDATE was pressed. */
export function chosenItems(plan: Plan | null, choices: MacChoices): PlanItem[] {
  if (!plan) return [];
  const probe = new Map(plan.probe.map((row) => [row.id, row]));
  return plan.items.filter((item) => {
    if (item.sudo) return false;
    if (item.id === 'codex' && probe.get('codex')?.state === 'missing' && !choices.withCodex) return false;
    if (probe.get(item.id)?.state === 'too-old' && !choices.updates.includes(item.id)) return false;
    return true;
  });
}

interface RowHandlers {
  useThis: (id: ToolId, path: string) => void;
  update: (id: ToolId) => void;
}

function row(id: string, mark: CheckMark, name: string, purpose: string, word: string, extra: Partial<CheckRowModel> = {}): CheckRowModel {
  return { id, mark, name, purpose, word, ...extra };
}

function toolRow(r: ProbeRow | undefined, id: 'tmux' | 'claude-code' | 'codex', choices: MacChoices, on: RowHandlers, bundledTmux: string | null): CheckRowModel {
  const copy = id === 'tmux' ? CHECK_MAC.tmux : id === 'claude-code' ? CHECK_MAC.claude : CHECK_MAC.codex;
  const w = CHECK_MAC.words;
  const found = r?.version && r.where ? `${r.version} · ${r.where}` : undefined;
  switch (r?.state) {
    case 'ready':
      return row(id, 'ready', copy.name, copy.purpose, w.ready, { found });
    case 'unreachable':
      return row(id, 'warning', copy.name, copy.purpose, w.needsYou, {
        found,
        sentence: CHECK_MAC.unreachable(copy.name, r.where ?? ''),
        action: { label: CHECK_MAC.useThis, onPress: () => on.useThis(id, r.where ?? '') },
      });
    case 'too-old':
      return row(id, 'warning', copy.name, copy.purpose, w.update, {
        found,
        sentence: CHECK_MAC.tooOld(copy.name, r.version ?? '', r.minimum ?? ''),
        action: choices.updates.includes(id) ? undefined : { label: CHECK_MAC.update, onPress: () => on.update(id) },
      });
    case 'broken':
      return row(id, 'warning', copy.name, copy.purpose, w.update, { sentence: CHECK_MAC.broken(copy.name, r.where ?? '') });
    case 'found':
      return row(id, 'ready', copy.name, copy.purpose, w.ready, { found: r.version_line && r.where ? `${r.version_line} · ${r.where}` : r.where ?? undefined });
    default:
      if (id === 'tmux') {
        return row(id, 'waiting', copy.name, copy.purpose, w.toInstall, bundledTmux ? { found: CHECK_MAC.tmux.included(bundledTmux) } : {});
      }
      if (id === 'codex') return row(id, choices.withCodex ? 'waiting' : 'skipped', copy.name, copy.purpose, w.optional);
      return row(id, 'waiting', copy.name, copy.purpose, w.missing);
  }
}

/** S3's six rows, in the design's order. `probe` is null while checking. */
export function checkRows(probe: ProbeRow[] | null, choices: MacChoices, on: RowHandlers, bundledTmux: string | null): CheckRowModel[] {
  const w = CHECK_MAC.words;
  if (!probe) {
    return [
      row('apple-tools', 'running', CHECK_MAC.apple.name, CHECK_MAC.apple.purpose, w.checking),
      row('tmux', 'running', CHECK_MAC.tmux.name, CHECK_MAC.tmux.purpose, w.checking),
      row('claude-code', 'running', CHECK_MAC.claude.name, CHECK_MAC.claude.purpose, w.checking),
      row('codex', 'running', CHECK_MAC.codex.name, CHECK_MAC.codex.purpose, w.checking),
      row('host-tools', 'running', CHECK_MAC.host.name, CHECK_MAC.host.purpose, w.checking),
      row('disk', 'running', CHECK_MAC.disk.name, '', w.checking),
    ];
  }
  const by = new Map(probe.map((r) => [r.id, r]));
  const rows: CheckRowModel[] = [];
  const apple = by.get('apple-tools');
  if (apple) {
    rows.push(apple.state === 'ready'
      ? row('apple-tools', 'ready', CHECK_MAC.apple.name, CHECK_MAC.apple.purpose, w.ready, { found: CHECK_MAC.apple.found })
      : row('apple-tools', 'waiting', CHECK_MAC.apple.name, CHECK_MAC.apple.purpose, w.missing));
  }
  rows.push(toolRow(by.get('tmux'), 'tmux', choices, on, bundledTmux));
  rows.push(toolRow(by.get('claude-code'), 'claude-code', choices, on, bundledTmux));
  rows.push(toolRow(by.get('codex'), 'codex', choices, on, bundledTmux));
  const host = by.get('host-tools');
  rows.push(host?.state === 'ready'
    ? row('host-tools', 'ready', CHECK_MAC.host.name, CHECK_MAC.host.purpose, w.ready, { found: host.version ?? undefined })
    : row('host-tools', 'waiting', CHECK_MAC.host.name, CHECK_MAC.host.purpose, host?.state === 'update' ? w.update : w.toInstall));
  const disk = by.get('disk');
  const free = disk?.free_bytes ?? null;
  const low = free !== null && free < 3e9;
  rows.push(row('disk', low ? 'warning' : 'ready', CHECK_MAC.disk.name, free === null ? '' : CHECK_MAC.disk.purpose(gbText(free)),
    low ? w.lowSpace : w.ready, low ? { sentence: CHECK_MAC.disk.low } : {}));
  return rows;
}

/** What S3 counts as "to install" when the plan could not be read (a Mac with
 *  no Python yet): every missing row, from the probe alone. */
export function countFromProbe(probe: ProbeRow[], choices: MacChoices): number {
  return probe.filter((r) => {
    if (r.id === 'codex') return r.state === 'missing' ? choices.withCodex : r.state === 'broken' || (r.state === 'too-old' && choices.updates.includes('codex'));
    if (r.id === 'git' || r.id === 'python' || r.id === 'disk') return false;
    if (r.state === 'too-old') return choices.updates.includes(r.id);
    return r.state === 'missing' || r.state === 'broken' || r.state === 'update';
  }).length;
}

/** Whether S3 must wait for the person: a tool agents need is installed where
 *  they cannot find it. */
export function needsPerson(probe: ProbeRow[] | null): boolean {
  return !!probe?.some((r) => (r.id === 'claude-code' || r.id === 'tmux') && r.state === 'unreachable');
}

/* ---------- the two reads S3, S4 and Check setup share ---------- */

/** What This Mac answered: the plan (and its probe), the probe alone on a Mac
 *  with no Python yet, or why it could not be read. */
export type MacRead =
  | { kind: 'checking' }
  | { kind: 'plan'; plan: Plan }
  | { kind: 'probe'; probe: ProbeRow[] }
  | { kind: 'failed'; detail: string };

/** S3's read, and Check setup's: `dmux-host plan --with codex`, which probes
 *  every tool in the environment SIMUX starts agents with, or the probe alone
 *  when the plan answers `needs-python`. The one detector; nothing else asks. */
export async function readMac(): Promise<MacRead> {
  const plan = await runtimeExec('local', 'dmux-host', ['plan', '--with', 'codex']);
  if (plan.kind === 'ok') {
    const json = plan.value.json as (Plan & { ok?: boolean; error?: string; detail?: string }) | null;
    if (json?.ok && Array.isArray(json.items)) return { kind: 'plan', plan: json };
    if (json?.error === 'needs-python') {
      const probe = await runtimeExec('local', 'dmux-host', ['probe']);
      const rows = probe.kind === 'ok' ? (probe.value.json as { items?: ProbeRow[] } | null)?.items : undefined;
      if (rows) return { kind: 'probe', probe: rows };
    }
    return { kind: 'failed', detail: json?.detail ?? JSON.stringify(json) };
  }
  return { kind: 'failed', detail: plan.detail };
}

/** An install job on This Mac, as `dmux-host status` says it. */
export interface InstallStatus {
  running: boolean;
  interrupted: boolean;
  items: JobItem[];
}

/** S4's read of the running install, and Check setup's. Null when it could not be read. */
export async function readInstallStatus(): Promise<InstallStatus | null> {
  const answer = await runtimeExec('local', 'dmux-host', ['status']);
  if (answer.kind !== 'ok') return null;
  const json = answer.value.json as Partial<InstallStatus> | null;
  return json ? { running: !!json.running, interrupted: !!json.interrupted, items: json.items ?? [] } : null;
}

/* ---------- S4 ---------- */

export function elapsedText(since: string | undefined, now: number): string {
  if (!since) return '0:00';
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function planCopy(item: PlanItem): { name: string; purpose: string } {
  const v = item.version ?? '';
  const size = sizeText(item.size);
  switch (item.id) {
    case 'apple-tools': return INSTALL_PLAN.apple(size);
    case 'tmux': return INSTALL_PLAN.tmux(v);
    case 'claude-code': return INSTALL_PLAN.claude(v, size);
    case 'codex': return INSTALL_PLAN.codex(v, size);
    default: return INSTALL_PLAN.host(v);
  }
}

interface InstallHandlers {
  retry: (id: ToolId) => void;
  details: (id: ToolId) => void;
}

/** One S4 row: the plan's words, and the job's progress or recovery on top. */
export function installRow(item: PlanItem, job: JobItem | undefined, on: InstallHandlers, now: number): CheckRowModel {
  const { name, purpose } = planCopy(item);
  const w = INSTALL_PLAN.words;
  const r = INSTALL_PLAN.recovery;
  const base = { id: item.id, name, purpose };
  const state = job?.state ?? 'planned';
  if (state === 'planned') {
    return { ...base, mark: 'waiting', word: '', sentence: item.id === 'apple-tools' ? INSTALL_PLAN.appleSentence : undefined };
  }
  if (state === 'waiting') return { ...base, mark: 'waiting', word: w.waiting };
  if (state === 'downloading') {
    const p = job?.total ? Math.min(100, Math.floor(((job.bytes ?? 0) / job.total) * 100)) : 0;
    return { ...base, mark: 'running', word: w.installing(p), found: INSTALL_PLAN.downloading(p) };
  }
  if (state === 'checking' || state === 'installing' || state === 'checking-version') {
    return { ...base, mark: 'running', word: w.checking, found: INSTALL_PLAN.checking };
  }
  if (state === 'waiting-for-apple') {
    return { ...base, mark: 'running', word: w.needsYou, found: INSTALL_PLAN.appleWaiting(elapsedText(job?.since, now)) };
  }
  if (state === 'installed') return { ...base, mark: 'ready', word: w.ready, found: INSTALL_PLAN.installed };
  if (state === 'interrupted') return { ...base, mark: 'warning', word: w.interrupted, found: INSTALL_PLAN.interrupted };
  if (state === 'stopped') return { ...base, mark: 'skipped', word: w.stopped };
  const retry: { label: string; onPress: () => void } = { label: r.tryAgain, onPress: () => on.retry(item.id) };
  const failed = (sentence: string, action = retry, details?: string): CheckRowModel =>
    ({ ...base, mark: 'failed', word: w.failed, sentence, action, details });
  switch (job?.error) {
    case 'apple-closed': return failed(r.appleClosed, { label: r.openAgain, onPress: () => on.retry(item.id) });
    case 'offline': return failed(r.offline);
    case 'download': return failed(r.download, retry, job.detail);
    case 'checksum': return failed(r.checksum, retry, `Expected ${job.expected ?? ''}\nGot      ${job.got ?? ''}`);
    case 'disk-full': return failed(r.diskFull(sizeText(job.short_bytes || item.size) ?? ''));
    case 'didnt-start': return failed(r.didntStart(NAME[item.id] ?? name), { label: r.showDetails, onPress: () => on.details(item.id) }, job.output);
    case 'not-in-this-build': return { ...base, mark: 'failed', word: w.failed, sentence: r.notInBuild };
    default: return failed(r.other, retry, job?.detail);
  }
}
