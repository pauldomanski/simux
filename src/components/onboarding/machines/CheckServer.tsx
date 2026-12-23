/* S8, Checking the server (DESIGN.md section 6).
 *
 * The same check and install as S3 and S4, on the server, through
 * `dmux-host` over ssh: the app sends its own copy of the host tools to the
 * server first (the native side does, in the public edition only), so a
 * server with nothing installed is checked against this app's version. A
 * server with no Python answers from the tools' shell part, with the
 * administrator command that adds Python. That command, and the one that
 * keeps background checks running, only ever run in a visible terminal the
 * person types their password into; everything else installs into the home
 * folder, with honest progress.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { runtimeExec, runtimePty } from '../../../lib/onboarding/client';
import { wirePtyEvents } from '../../../lib/pty';
import type { CheckRowModel } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { CheckList } from '../CheckRow';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import { VisibleTerminal } from '../VisibleTerminal';
import overlay from '../../dialogs/overlay.module.css';
import css from '../SetupSheet.module.css';
import {
  CHECK_MAC,
  checkRows,
  chosenItems,
  installRow,
  mayInstall,
  sizeText,
  type JobItem,
  type MacChoices,
  type Plan,
  type ProbeRow,
  type ToolId,
} from './macInstall';
import { SERVER, draftOf, systemText, type ServerProbeRow } from './serverSetup';

const POLL_MS = 1000;

type Read =
  | { kind: 'checking' }
  | { kind: 'read'; probe: ServerProbeRow[]; plan: Plan | null }
  | { kind: 'failed'; detail: string };

interface Job {
  running: boolean;
  interrupted: boolean;
  items: JobItem[];
}

type Admin = 'python' | 'git' | 'linger';

async function readServer(host: string): Promise<Read> {
  const plan = await runtimeExec(host, 'dmux-host', ['plan', '--with', 'codex']);
  if (plan.kind !== 'ok') return { kind: 'failed', detail: plan.detail };
  const json = plan.value.json as (Plan & { ok?: boolean; error?: string; detail?: string }) | null;
  if (json?.ok && Array.isArray(json.items)) return { kind: 'read', probe: json.probe as ServerProbeRow[], plan: json };
  if (json?.error === 'needs-python' || json?.error === 'unsupported-system') {
    const probe = await runtimeExec(host, 'dmux-host', ['probe']);
    const rows = probe.kind === 'ok' ? (probe.value.json as { items?: ServerProbeRow[] } | null)?.items : undefined;
    if (rows) return { kind: 'read', probe: rows, plan: null };
    return { kind: 'failed', detail: probe.kind === 'ok' ? JSON.stringify(probe.value.json) : probe.detail };
  }
  return { kind: 'failed', detail: json?.detail ?? JSON.stringify(json) };
}

async function readJob(host: string): Promise<Job | null> {
  const answer = await runtimeExec(host, 'dmux-host', ['status']);
  if (answer.kind !== 'ok') return null;
  const json = answer.value.json as Partial<Job> | null;
  return json ? { running: !!json.running, interrupted: !!json.interrupted, items: json.items ?? [] } : null;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard?.writeText(text);
  } catch {
    /* The command stays under Details to select by hand. */
  }
}

export default function CheckServer({ step, go, back, canGoBack, prove }: StepProps): JSX.Element {
  const record = useOnboardingStore((st) => st.record);
  const draft = draftOf(record);
  const host = ((record?.proofs['server-key'] as { host?: string } | undefined)?.host) ?? '';
  const name = draft?.name ?? host;
  const c = SERVER.check;
  const [read, setRead] = useState<Read>({ kind: 'checking' });
  const [choices, setChoices] = useState<MacChoices>({ withCodex: false, updates: [] });
  const [job, setJob] = useState<Job | null>(null);
  const [dropped, setDropped] = useState(false);
  const [withoutBackground, setWithoutBackground] = useState(false);
  const [terminal, setTerminal] = useState<{ what: Admin; ptyId: string | null } | null>(null);
  const [noTerminal, setNoTerminal] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const follow = useCallback(() => {
    if (timer.current) return;
    timer.current = setInterval(() => {
      setNow(Date.now());
      void readJob(host).then((next) => {
        if (!next) {
          setDropped(true);
          stopPolling();
          return;
        }
        setJob(next);
        if (!next.running) {
          stopPolling();
          void readServer(host).then(setRead);
        }
      });
    }, POLL_MS);
  }, [host]);

  /* A relaunch, or RECONNECT after a dropped connection, finds a job still
   * running on the server and follows it again: what finished is kept. */
  const load = useCallback(async () => {
    if (!host) return;
    setRead({ kind: 'checking' });
    setDropped(false);
    setRead(await readServer(host));
    const current = await readJob(host);
    if (current && current.items.length) {
      setJob(current);
      if (current.running) follow();
    }
  }, [host, follow]);

  useEffect(() => {
    void load();
    return stopPolling;
  }, [load]);

  const admin = async (what: Admin) => {
    setNoTerminal(null);
    // The bridge first, so the sudo prompt reaches the terminal.
    const wired = await wirePtyEvents().then(() => null, (err: unknown) => String(err));
    const pty = wired === null
      ? await runtimePty(host, 'dmux-host', ['admin', what])
      : { kind: 'failed' as const, detail: wired };
    if (pty.kind !== 'ok') {
      setNoTerminal(pty.detail);
      return;
    }
    setTerminal({ what, ptyId: pty.value.ptyId });
  };
  const terminalDone = useCallback(() => {
    setTerminal(null);
    void load();
  }, [load]);

  const probe = read.kind === 'read' ? read.probe : null;
  const plan = read.kind === 'read' ? read.plan : null;
  const by = new Map((probe ?? []).map((row) => [row.id, row]));
  const items = chosenItems(plan, choices);
  const ids = items.map((i) => i.id);
  const jobOf = (id: ToolId) => job?.items.find((i) => i.id === id);
  const running = !!job?.running && !dropped;
  const done = !!job && !running && ids.length > 0 && ids.every((id) => jobOf(id)?.state === 'installed');
  const failedIds = ids.filter((id) => ['failed', 'stopped', 'interrupted'].includes(jobOf(id)?.state ?? ''));

  const start = (only?: ToolId[]) => {
    if (!mayInstall()) return;
    const which = only ?? ids;
    const args = ['apply', '--detach', '--items', which.join(',')];
    if (choices.withCodex || which.includes('codex')) args.push('--with', 'codex');
    setDropped(false);
    setJob({ running: true, interrupted: false, items: which.map((id) => ({ id, state: 'waiting' })) });
    void runtimeExec(host, 'dmux-host', args).then((answer) => {
      if (answer.kind !== 'ok') setDropped(true);
      else follow();
    });
  };

  const commandOf = (row: ServerProbeRow | undefined) => (row?.command ?? []).join(' ');
  const sudoRow = (id: string, base: Pick<CheckRowModel, 'name' | 'purpose'>, row: ServerProbeRow | undefined, what: Admin, optional: boolean): CheckRowModel => {
    if (row?.state === 'ready') {
      return { id, mark: 'ready', ...base, word: CHECK_MAC.words.ready, found: row.version && row.where ? `${row.version} · ${row.where}` : row.version ?? undefined };
    }
    return {
      id,
      mark: optional ? 'skipped' : 'warning',
      ...base,
      word: optional ? CHECK_MAC.words.optional : CHECK_MAC.words.needsYou,
      sentence: optional ? undefined : c.pythonNeeds,
      action: { label: c.installWithSudo, onPress: () => { void admin(what); } },
      secondary: { label: c.copyCommand, onPress: () => { void copyText(commandOf(row)); } },
      details: commandOf(row) || undefined,
    };
  };

  let rows: CheckRowModel[];
  if (!probe) {
    const names = [c.system.name, c.python.name, CHECK_MAC.tmux.name, c.git.name, CHECK_MAC.claude.name, c.codexName,
      CHECK_MAC.host.name, CHECK_MAC.disk.name, c.background.name];
    rows = names.map((n, i) => ({ id: `checking-${i}`, mark: 'running', name: n, purpose: '', word: CHECK_MAC.words.checking }));
  } else {
    const system = by.get('system');
    const tmuxVersion = plan?.items.find((i) => i.id === 'tmux')?.version ?? null;
    const mac = checkRows(probe.filter((r) => r.id !== 'system' && r.id !== 'background') as ProbeRow[], choices,
      { useThis: () => {}, update: (id) => setChoices((x) => ({ ...x, updates: [...x.updates, id] })) }, tmuxVersion);
    const macRow = (id: string) => mac.find((r) => r.id === id) as CheckRowModel;
    const tmux = macRow('tmux');
    if (by.get('tmux')?.state === 'missing') tmux.found = tmuxVersion ? c.tmuxInstalls(tmuxVersion) : undefined;
    const codex = { ...macRow('codex'), name: c.codexName };
    const background = by.get('background');
    const backgroundRow: CheckRowModel = background?.state === 'ready'
      ? { id: 'background', mark: 'ready', name: c.background.name, purpose: c.background.purpose, word: CHECK_MAC.words.ready }
      : {
        id: 'background',
        mark: 'warning',
        name: c.background.name,
        purpose: c.background.purpose,
        word: withoutBackground ? c.words.off : CHECK_MAC.words.needsYou,
        sentence: c.backgroundOff,
        ...(withoutBackground ? {} : {
          ...(background?.command ? { action: { label: c.keepRunning, onPress: () => { void admin('linger'); } } } : {}),
          secondary: { label: c.continueWithout, onPress: () => setWithoutBackground(true) },
        }),
        details: commandOf(background) || undefined,
      };
    rows = [
      system?.supported === false
        ? { id: 'system', mark: 'failed', name: c.system.name, purpose: systemText(system), word: 'FAILED', sentence: c.unsupported(name, systemText(system)) }
        : { id: 'system', mark: 'ready', name: c.system.name, purpose: systemText(system), word: CHECK_MAC.words.ready },
      sudoRow('python', c.python, by.get('python'), 'python', false),
      tmux,
      sudoRow('git', c.git, by.get('git'), 'git', true),
      macRow('claude-code'),
      codex,
      macRow('host-tools'),
      macRow('disk'),
      backgroundRow,
    ];
    if (job) {
      const planned = new Map(items.map((i) => [i.id, i]));
      rows = rows.map((row) => {
        const item = planned.get(row.id as ToolId);
        const state = jobOf(row.id as ToolId);
        if (!item || !state) return row;
        const progress = installRow(item, state, { retry: (id) => start([id]), details: () => {} }, now);
        return { ...progress, name: row.name, purpose: row.purpose };
      });
    }
  }

  const unsupported = by.get('system')?.supported === false;
  const needsAdmin = !!probe && by.get('python')?.state !== 'ready';
  const count = ids.length;
  const size = sizeText(items.reduce((n, i) => n + (i.size ?? 0), 0));
  const forward = () => {
    prove({ found: Object.fromEntries((probe ?? []).map((r) => [r.id, r.version ?? null])), background: withoutBackground ? 'without' : by.get('background')?.state ?? null });
    go('machine-ready');
  };

  let primary;
  if (!probe || unsupported || running || terminal || !mayInstall()) primary = undefined;
  else if (done || (plan && count === 0)) primary = { label: c.continue, onPress: forward };
  else if (failedIds.length) primary = { label: c.tryAgain, onPress: () => start(failedIds) };
  else primary = { label: c.install, onPress: () => start(), disabled: needsAdmin || !plan };

  if (read.kind === 'failed') {
    return (
      <StepFrame step={step} heading={c.title(name)} body={c.body} back={canGoBack ? back : undefined}
        announce={c.couldntCheck(name)} primary={{ label: c.tryAgain, onPress: () => { void load(); } }}>
        <p className={css.checkSentence} role="alert">{c.couldntCheck(name)}</p>
        <pre className={css.details}>{read.detail}</pre>
      </StepFrame>
    );
  }

  const codexMissing = by.get('codex')?.state === 'missing' && !job;
  return (
    <StepFrame
      step={step}
      heading={c.title(name)}
      body={c.body}
      back={canGoBack && !running ? back : undefined}
      announce={dropped ? c.dropped(name) : probe ? c.title(name) : ''}
      foot={probe && count > 0 && !done ? c.plan(count, name, size) : undefined}
      primary={primary}
    >
      <CheckList rows={rows} label={c.title(name)} />
      {codexMissing && (
        <label className={css.checkPurpose} data-also-codex="">
          <input type="checkbox" checked={choices.withCodex} onChange={(e) => setChoices((x) => ({ ...x, withCodex: e.target.checked }))} />{' '}
          {CHECK_MAC.alsoCodex}
        </label>
      )}
      {terminal && (
        <VisibleTerminal ptyId={terminal.ptyId} sentence={c.sudoLine(name)} onExit={terminalDone} />
      )}
      {noTerminal !== null && (
        <div className={css.checkMore} role="alert">
          <p className={css.checkSentence}>{SERVER.key.noTerminal}</p>
          <pre className={css.details}>{noTerminal}</pre>
        </div>
      )}
      {dropped && (
        <div className={css.checkMore} role="alert">
          <p className={css.checkSentence}>{c.dropped(name)}</p>
          <div className={css.checkActions}>
            <button type="button" className={overlay.primary} onClick={() => { void load(); }}>
              {c.reconnect}
            </button>
          </div>
        </div>
      )}
    </StepFrame>
  );
}
