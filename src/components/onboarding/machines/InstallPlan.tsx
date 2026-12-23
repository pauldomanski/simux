


import { useCallback, useEffect, useRef, useState } from 'react';
import { runtimeExec } from '../../../lib/onboarding/client';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { CheckList } from '../CheckRow';
import { saveThisMac } from './MachineReady';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import overlay from '../../dialogs/overlay.module.css';
import css from '../SetupSheet.module.css';
import {
  INSTALL_PLAN,
  chosenItems,
  estimateText,
  installRow,
  mayInstall,
  readInstallStatus as status,
  type InstallStatus as Status,
  type MacChoices,
  type Plan,
  type PlanItem,
  type ToolId,
} from './macInstall';

const POLL_MS = 1000;

export default function InstallPlan({ step, mode, go, back, canGoBack, close }: StepProps): JSX.Element {
  const proof = useOnboardingStore((s) => s.record?.proofs['mac-check']) as (Partial<MacChoices> & { autoStart?: boolean }) | undefined;
  const choices: MacChoices = { withCodex: !!proof?.withCodex, updates: (proof?.updates ?? []) as ToolId[] };
  const [plan, setPlan] = useState<Plan | null>(null);
  const [appleOnly, setAppleOnly] = useState(false);
  const [job, setJob] = useState<Status | null>(null);
  const [terminal, setTerminal] = useState(true);
  const [lineOpen, setLineOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [shown, setShown] = useState<ToolId | null>(null);
  const [now, setNow] = useState(Date.now());
  const [statusRead, setStatusRead] = useState(false);
  const autoStarted = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const follow = useCallback(() => {
    if (timer.current) return;
    timer.current = setInterval(() => {
      setNow(Date.now());
      void status().then((next) => {
        if (!next) return;
        setJob(next);
        if (!next.running && timer.current) {
          clearInterval(timer.current);
          timer.current = null;
        }
      });
    }, POLL_MS);
  }, []);

  const load = useCallback(async () => {
    const answer = await runtimeExec('local', 'dmux-host', ['plan', '--with', 'codex']);
    const json = answer.kind === 'ok' ? (answer.value.json as (Plan & { ok?: boolean; error?: string }) | null) : null;
    if (json?.ok) {
      setPlan(json);
      setAppleOnly(false);
    } else if (json?.error === 'needs-python') {
      // No Python until Apple's tools are in: install those first, then plan the rest.
      setAppleOnly(true);
      setPlan({ items: [{ id: 'apple-tools', action: 'install', source: 'apple', version: null, size: null, destination: '', sudo: false }],
        probe: [], total_bytes: 0, free_bytes: null, fits: true, short_bytes: 0, profile: { file: '', line: '', present: true } });
    }
    const current = await status();
    if (current) {
      setJob(current);
      if (current.running) follow();
    }
    setStatusRead(true);
  }, [follow]);

  useEffect(() => {
    void load();
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [load]);

  const items: PlanItem[] = appleOnly ? plan?.items ?? [] : chosenItems(plan, choices);
  const ids = items.map((i) => i.id);
  const jobOf = (id: ToolId) => job?.items.find((i) => i.id === id);

  const start = (only?: ToolId[]) => {
    if (!mayInstall()) return;
    const which = only ?? ids;
    const args = ['apply', '--detach', '--items', which.join(',')];
    if (choices.withCodex || which.includes('codex')) args.push('--with', 'codex');
    if (terminal && which.some((id) => id === 'claude-code' || id === 'codex')) args.push('--terminal-path');
    if (appleOnly) {
      void runtimeExec('local', 'dmux-host', ['apply', '--items', 'apple-tools']).then(() => {
        const wait = setInterval(() => {
          void runtimeExec('local', 'dmux-host', ['probe']).then((probe) => {
            const rows = probe.kind === 'ok' ? (probe.value.json as { python?: boolean } | null) : null;
            if (rows?.python) {
              clearInterval(wait);
              void load();
            }
          });
        }, 3000);
      });
      setJob({ running: true, interrupted: false, items: [{ id: 'apple-tools', state: 'waiting-for-apple', since: new Date().toISOString() }] });
      return;
    }
    setJob({ running: true, interrupted: false, items: which.map((id) => ({ id, state: 'waiting' })) });
    void runtimeExec('local', 'dmux-host', args).then(follow);
  };

  const stop = () => {
    setAsking(false);
    void runtimeExec('local', 'dmux-host', ['stop']).then(() => status().then((next) => next && setJob(next)));
  };

  // INSTALL on the check screen already asked: start once, unless a job exists.
  useEffect(() => {
    if (autoStarted.current || !statusRead || !plan || !proof?.autoStart || !mayInstall()) return;
    if (job && (job.running || job.interrupted || job.items.length > 0)) return;
    if (ids.length === 0) return;
    autoStarted.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusRead, plan, job, proof?.autoStart]);

  const running = !!job?.running;
  const done = !!job && !running && ids.length > 0 && ids.every((id) => jobOf(id)?.state === 'installed');
  const failedIds = ids.filter((id) => ['failed', 'stopped', 'interrupted'].includes(jobOf(id)?.state ?? ''));
  const rows = items.map((item) => installRow(item, jobOf(item.id), { retry: (id) => start([id]), details: setShown }, now));
  const shownOutput = shown ? jobOf(shown)?.output : undefined;
  const offersTerminal = !appleOnly && !!plan && !plan.profile.present && ids.some((id) => id === 'claude-code' || id === 'codex');

  let primary;
  if (!mayInstall()) primary = undefined;
  else if (running) primary = { label: INSTALL_PLAN.stop, onPress: () => setAsking(true) };
  else if (done || (plan && ids.length === 0)) primary = { label: INSTALL_PLAN.continue, onPress: () => { saveThisMac(); if (mode === 'dialog') close(); else go('seat-add'); } };
  else if (job?.interrupted) primary = { label: INSTALL_PLAN.resume, onPress: () => start(failedIds.length ? failedIds : ids) };
  else if (failedIds.length) primary = { label: INSTALL_PLAN.tryAgain, onPress: () => start(failedIds) };
  else primary = { label: INSTALL_PLAN.install, onPress: () => start(), disabled: !plan };

  const heading = done || (plan && ids.length === 0) ? INSTALL_PLAN.titleDone : INSTALL_PLAN.title;
  return (
    <StepFrame
      step={step}
      heading={heading}
      body={INSTALL_PLAN.body}
      back={canGoBack && !running ? back : undefined}
      onEscape={running ? () => setAsking(true) : canGoBack ? back : undefined}
      primary={asking ? undefined : primary}
      announce={heading}
      foot={mayInstall() ? (done || (plan && ids.length === 0) ? undefined : estimateText(items) ?? undefined) : INSTALL_PLAN.estate}
    >
      <CheckList rows={rows} label={INSTALL_PLAN.title} />
      {shownOutput && <pre className={css.details} data-output="">{shownOutput}</pre>}
      {offersTerminal && (
        <div>
          <label className={css.checkPurpose}>
            <input type="checkbox" checked={terminal} disabled={running} onChange={(e) => setTerminal(e.target.checked)} />{' '}
            {INSTALL_PLAN.terminal}
          </label>{' '}
          <button type="button" className={css.link} aria-expanded={lineOpen} onClick={() => setLineOpen((o) => !o)}>
            {INSTALL_PLAN.showLine}
          </button>
          {lineOpen && <pre className={css.details} data-profile-line="">{plan?.profile.line}</pre>}
        </div>
      )}
      <button type="button" className={css.link} aria-expanded={changesOpen} onClick={() => setChangesOpen((o) => !o)}>
        {INSTALL_PLAN.whatChanges}
      </button>
      {changesOpen && <p className={css.checkSentence}>{INSTALL_PLAN.whatChangesText}</p>}
      {asking && (
        <div className={css.checkMore} role="group" aria-label={INSTALL_PLAN.stop}>
          <p className={css.checkSentence}>{INSTALL_PLAN.stopAsk}</p>
          <div className={css.checkActions}>
            <button type="button" className={overlay.primary} onClick={stop}>{INSTALL_PLAN.stop}</button>
            <button type="button" className={overlay.cancel} onClick={() => setAsking(false)}>{INSTALL_PLAN.keepGoing}</button>
          </div>
        </div>
      )}
    </StepFrame>
  );
}
