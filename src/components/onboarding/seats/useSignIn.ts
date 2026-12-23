/* One sign in, run in a visible terminal and read to its marker line
 * (DESIGN.md S11 and S11b).
 *
 * `dmux-account login SEAT` opens through `runtimePty` on the machine. This
 * hook reads what it prints: the sign in page's address, Codex's device code,
 * and the `DMUX-SEAT-RESULT` line it always ends with. The seat is signed in
 * only when that line says the provider's own status named the account. Ten
 * minutes without it stops the sign in (a press build's own wait, when the app
 * answers one, in place of the ten). Leaving the screen stops it too, so no
 * sign in keeps waiting in a terminal nobody can see.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pressSignInWaitMs, runtimePty } from '../../../lib/onboarding/client';
import { killPty, onPtyData, onPtyExit, writePty } from '../../../lib/pty';
import { signedInSeat, type Pay, type PendingSeat, type SeatMachine, type SignedInSeat } from './flow';
import {
  SIGN_IN_TIMEOUT_MS, faultOfMarker, readDeviceCode, readSeatMarker, readSignInUrl, saidBadCode, saidBrowserFailed,
  type DeviceCode, type SignInFault,
} from './signin';

/** How long a finished terminal's last words may trail its exit. */
const EXIT_GRACE_MS = 250;

export interface SignInView {
  ptyId: string | null;
  url: string | null;
  device: DeviceCode | null;
  elapsedMs: number;
  fault: SignInFault | null;
  codeSubmitted: boolean;
  browserFailed: boolean;
}

const FRESH: SignInView = {
  ptyId: null, url: null, device: null, elapsedMs: 0, fault: null, codeSubmitted: false, browserFailed: false,
};

interface Run {
  seat: PendingSeat;
  ptyId: string | null;
  transcript: string;
  codeAt: number | null;
  startedAt: number;
  /** How long this sign in waits before it stops: SIGN_IN_TIMEOUT_MS, or
   *  what a press build's app answered when the sign in started. */
  timeoutMs: number;
  done: boolean;
  stops: (() => void)[];
}

/** The arguments `dmux-account login` takes for this seat on this machine:
 *  an Anthropic Console account asks for `--console`, and Codex on a server
 *  signs in by device code, because its browser sign in answers on the
 *  server's own localhost, which the Mac's browser cannot reach. */
export function loginArgs(seat: PendingSeat, machine: Pick<SeatMachine, 'local'>, pay: Pay): string[] {
  const args = ['login', seat.name];
  if (seat.provider === 'claude' && pay === 'console') args.push('--console');
  if (seat.provider === 'codex' && !machine.local) args.push('--device');
  return args;
}

export function useSignIn({
  machine,
  pending,
  pay,
  onSignedIn,
}: {
  machine: SeatMachine;
  pending: PendingSeat;
  pay: Pay;
  onSignedIn: (seat: SignedInSeat) => void;
}): SignInView & {
  retry: () => void;
  stop: () => void;
  submitCode: (code: string) => Promise<void>;
  browserDidNotOpen: () => void;
  transcriptOf: (ptyId: string) => string;
} {
  const [view, setView] = useState<SignInView>(FRESH);
  const [attempt, setAttempt] = useState(0);
  const current = useRef<Run | null>(null);
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;

  const finish = useCallback((run: Run, fault: SignInFault | null, kill: boolean) => {
    if (run.done) return;
    run.done = true;
    run.stops.forEach((stop) => stop());
    run.stops = [];
    if (kill && run.ptyId) void killPty(run.ptyId).catch(() => undefined);
    if (current.current === run) setView((v) => ({ ...v, fault }));
  }, []);

  const read = useCallback((run: Run, ended: boolean) => {
    if (run.done) return;
    const text = ended ? `${run.transcript}\n` : run.transcript;
    const marker = readSeatMarker(text);
    if (marker) {
      const seat = signedInSeat(marker, run.seat);
      if (seat) {
        finish(run, null, false);
        signedIn.current(seat);
        return;
      }
      finish(run, faultOfMarker(marker, run.transcript, {
        local: machine.local, codeSubmitted: run.codeAt !== null,
      }) ?? { code: 'unfinished' }, !ended);
      return;
    }
    if (ended) {
      finish(run, { code: 'unfinished' }, false);
      return;
    }
    if (run.codeAt !== null && saidBadCode(run.transcript.slice(run.codeAt))) {
      finish(run, { code: 'bad_code' }, true);
      return;
    }
    const url = readSignInUrl(run.transcript);
    const device = run.seat.provider === 'codex' ? readDeviceCode(run.transcript) : null;
    const failed = saidBrowserFailed(run.transcript);
    setView((v) => {
      const same = v.url === url && v.device?.code === device?.code && v.device?.address === device?.address
        && (v.browserFailed || !failed);
      return same ? v : { ...v, url, device, browserFailed: v.browserFailed || failed };
    });
  }, [finish, machine.local]);

  const stop = useCallback(() => {
    const run = current.current;
    if (run) finish(run, null, true);
  }, [finish]);

  useEffect(() => {
    const run: Run = {
      seat: pending, ptyId: null, transcript: '', codeAt: null, startedAt: Date.now(), timeoutMs: SIGN_IN_TIMEOUT_MS,
      done: false, stops: [],
    };
    current.current = run;
    setView(FRESH);
    if (machine.local && typeof navigator !== 'undefined' && navigator.onLine === false) {
      finish(run, { code: 'offline' }, false);
      return () => finish(run, null, true);
    }
    // Asked once per sign in. Only a press build answers; null keeps the ten
    // minutes, and the terminal opens without waiting for the answer.
    void pressSignInWaitMs().then((wait) => {
      if (wait !== null) run.timeoutMs = wait;
    });
    const tick = setInterval(() => {
      if (run.done) return;
      const elapsed = Date.now() - run.startedAt;
      if (elapsed >= run.timeoutMs) finish(run, { code: 'timeout' }, true);
      else if (current.current === run) setView((v) => ({ ...v, elapsedMs: elapsed }));
    }, 1000);
    run.stops.push(() => clearInterval(tick));
    void runtimePty(machine.host, 'dmux-account', loginArgs(pending, machine, pay)).then((opened) => {
      if (run.done) {
        if (opened.kind === 'ok') void killPty(opened.value.ptyId).catch(() => undefined);
        return;
      }
      if (opened.kind !== 'ok') {
        finish(run, { code: 'start', detail: opened.detail }, false);
        return;
      }
      const ptyId = opened.value.ptyId;
      run.ptyId = ptyId;
      setView((v) => ({ ...v, ptyId }));
      run.stops.push(onPtyData(ptyId, (chunk) => {
        run.transcript += chunk;
        read(run, false);
      }));
      run.stops.push(onPtyExit(ptyId, () => {
        const late = setTimeout(() => read(run, true), EXIT_GRACE_MS);
        run.stops.push(() => clearTimeout(late));
      }));
    });
    return () => finish(run, null, true);
    // A new seat or a retry starts a new sign in; the pay choice and the
    // machine are fixed for a seat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.name, pending.host, attempt]);

  const retry = useCallback(() => {
    stop();
    setAttempt((n) => n + 1);
  }, [stop]);

  const submitCode = useCallback(async (code: string) => {
    const run = current.current;
    const typed = code.trim();
    if (!run || run.done || !run.ptyId || !typed) return;
    run.codeAt = run.transcript.length;
    setView((v) => ({ ...v, codeSubmitted: true }));
    try {
      await writePty(run.ptyId, `${typed}\r`);
    } catch (err) {
      finish(run, { code: 'start', detail: err instanceof Error ? err.message : String(err) }, true);
    }
  }, [finish]);

  const browserDidNotOpen = useCallback(() => setView((v) => ({ ...v, browserFailed: true })), []);

  /* Everything this sign in's terminal printed so far. This hook subscribes
   * first, so it alone receives what the terminal printed before anyone
   * listened; "Show terminal" draws from here and then live, and so shows the
   * whole sign in however late it is opened. */
  const transcriptOf = useCallback((ptyId: string) => {
    const run = current.current;
    return run && run.ptyId === ptyId ? run.transcript : '';
  }, []);

  return { ...view, retry, stop, submitCode, browserDidNotOpen, transcriptOf };
}
