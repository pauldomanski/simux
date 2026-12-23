/* CHECK SETUP (ask 3c9f7c): one screen listing what SIMUX needs on this Mac, each with a tick or one Fix, opened from
 * Help, Check setup or Settings at any time. The words and rows are `./setupCheck`; this draws them in setup's own
 * frame and check rows (StepFrame, CheckList), and runs the machine step's own fixes: `dmux-host apply`, then it follows
 * `dmux-host status` every second, as S4 does, and reads the Mac again when the job ends. Apple's tools go to Apple's
 * own installer, and the screen reads the Mac every three seconds until they are in, as S4 does. A sign in opens Add
 * seat, the same door Settings has. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { CheckList } from '../CheckRow';
import { StepFrame } from '../StepFrame';
import css from '../SetupSheet.module.css';
import { mayInstall, readInstallStatus, readMac, type InstallStatus, type ToolId } from './macInstall';
import {
  SETUP_CHECK,
  hasSignInTool,
  probeOf,
  readAccounts,
  runFix,
  setupHeading,
  setupRows,
  type Fix,
  type SetupState,
} from './setupCheckSteps';

const POLL_MS = 1000;
const APPLE_POLL_MS = 3000;

const START: SetupState = { mac: { kind: 'checking' }, account: { kind: 'checking' }, job: null, appleWaiting: false, failures: {} };

const FAILED_STATES = ['failed', 'stopped', 'interrupted'];

export default function SetupCheck(): JSX.Element {
  const [state, setState] = useState<SetupState>(START);
  const [shown, setShown] = useState<ToolId | null>(null);
  const [now, setNow] = useState(Date.now());
  const jobTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const appleTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const live = useRef(true);
  const sheet = useRef<HTMLDivElement>(null);

  const close = useCallback(() => useOnboardingStore.getState().openSetupCheck(false), []);

  /** Read the Mac, then who is signed in. Every read is fresh: nothing is kept from an earlier one. */
  const check = useCallback(async () => {
    setState((s) => ({ ...s, mac: { kind: 'checking' }, account: { kind: 'checking' } }));
    const mac = await readMac();
    if (!live.current) return;
    setState((s) => ({ ...s, mac }));
    const probe = probeOf(mac);
    const account = !probe ? { kind: 'failed' as const } : hasSignInTool(probe) ? await readAccounts() : { kind: 'no-tool' as const };
    if (!live.current) return;
    setState((s) => ({ ...s, account }));
  }, []);

  /** Follow a running install as S4 does, and read the Mac again when it ends. */
  const follow = useCallback(() => {
    if (jobTimer.current) return;
    jobTimer.current = setInterval(() => {
      setNow(Date.now());
      void readInstallStatus().then((next) => {
        if (!live.current || !next) return;
        if (next.running) {
          setState((s) => ({ ...s, job: next }));
          return;
        }
        if (jobTimer.current) clearInterval(jobTimer.current);
        jobTimer.current = null;
        const failures: SetupState['failures'] = {};
        for (const item of next.items) if (FAILED_STATES.includes(item.state)) failures[item.id] = item;
        setState((s) => ({ ...s, job: null, failures }));
        void check();
      });
    }, POLL_MS);
  }, [check]);

  /* On open: a job already running (started by setup, or by an earlier Fix) is followed, and the Mac is read. */
  useEffect(() => {
    live.current = true;
    sheet.current?.focus();
    if (mayInstall()) {
      void readInstallStatus().then((current: InstallStatus | null) => {
        if (!live.current || !current?.running) return;
        setState((s) => ({ ...s, job: current }));
        follow();
      });
    }
    void check();
    return () => {
      live.current = false;
      if (jobTimer.current) clearInterval(jobTimer.current);
      if (appleTimer.current) clearInterval(appleTimer.current);
    };
  }, [check, follow]);

  const fix = (f: Fix) => {
    if (!mayInstall()) return;
    if (f.kind === 'sign-in') {
      close();
      useOnboardingStore.getState().openAddSeat(true);
      return;
    }
    if (f.kind === 'apple') {
      setState((s) => ({ ...s, appleWaiting: true }));
      void runFix(f).then(() => {
        if (appleTimer.current) return;
        appleTimer.current = setInterval(() => {
          void readMac().then((mac) => {
            const apple = probeOf(mac)?.find((r) => r.id === 'apple-tools');
            if (!live.current || apple?.state !== 'ready') return;
            if (appleTimer.current) clearInterval(appleTimer.current);
            appleTimer.current = null;
            setState((s) => ({ ...s, appleWaiting: false }));
            void check();
          });
        }, APPLE_POLL_MS);
      });
      return;
    }
    if (f.kind === 'use') {
      void runFix(f).then(check);
      return;
    }
    setState((s) => ({ ...s, failures: {}, job: { running: true, interrupted: false, items: [{ id: f.id, state: 'waiting' }] } }));
    void runFix(f).then(follow);
  };

  const rows = setupRows(state, { fix, details: setShown }, now);
  const heading = setupHeading(state, rows);
  const busy = !!state.job?.running || state.appleWaiting;
  const shownOutput = shown ? state.failures[shown]?.output : undefined;

  const frame = state.mac.kind === 'failed' ? (
    <StepFrame step="mac-check" eyebrow={SETUP_CHECK.eyebrow} heading={SETUP_CHECK.titleChecking} body={SETUP_CHECK.body}
      announce={SETUP_CHECK.failed} onEscape={close}
      secondary={{ label: SETUP_CHECK.done, onPress: close }}
      primary={{ label: SETUP_CHECK.checkAgain, onPress: () => void check() }}>
      <p className={css.checkSentence} role="alert">{SETUP_CHECK.failed}</p>
      <pre className={css.details}>{state.mac.detail}</pre>
    </StepFrame>
  ) : (
    <StepFrame
      step="mac-check"
      eyebrow={SETUP_CHECK.eyebrow}
      heading={heading}
      body={SETUP_CHECK.body}
      announce={heading}
      onEscape={close}
      foot={busy ? SETUP_CHECK.fixingFoot : mayInstall() ? undefined : SETUP_CHECK.estate}
      secondary={busy || state.mac.kind === 'checking' ? undefined : { label: SETUP_CHECK.checkAgain, onPress: () => void check() }}
      primary={{ label: SETUP_CHECK.done, onPress: close }}
    >
      <CheckList rows={rows} label={SETUP_CHECK.dialog} />
      {shownOutput && <pre className={css.details} data-output="">{shownOutput}</pre>}
    </StepFrame>
  );

  return (
    <div className={css.scrim} data-setup-mode="check">
      <div
        ref={sheet}
        tabIndex={-1}
        className={`${css.sheet} ${css.sheetSolo} ${css.sheetCheck}`}
        role="dialog"
        aria-modal="true"
        aria-label={SETUP_CHECK.dialog}
        data-setup-check=""
      >
        {frame}
      </div>
    </div>
  );
}
