/* What S11 and S11b share: the problem a sign in fault shows with its one
 * action, the waiting line, and the "Show terminal" disclosure. */

import { useCallback, useEffect, useState } from 'react';
import type { StepId } from '../../../lib/onboarding/types';
import { writeClipboard } from '../../../lib/pasteboard';
import { openExternal } from '../../../lib/reveal';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { StatusMark } from '../CheckRow';
import sheet from '../SetupSheet.module.css';
import type { StepProps } from '../steps';
import { VisibleTerminal } from '../VisibleTerminal';
import {
  GET_NEW_CODE, HIDE_TERMINAL, INSTALL, SHOW_TERMINAL, TRY_AGAIN, addAsNewSeat, faultSentence, seatNotMade,
  terminalSentence, updateLabel, type Provider,
} from './copy';
import {
  machineCheckStep, machineWords, makeSeat, targetSeat, useSeatFlow, useSeatMachines, type PendingSeat,
  type SeatMachine,
} from './flow';
import type { Problem } from './SeatProblem';
import type { SignInFault } from './signin';
import { useSignIn } from './useSignIn';
import css from './Seats.module.css';

/** A fault's sentence and its action. The wrong account offers two: add the
 *  account that signed in as a new seat, or try again as the seat's owner. */
export function signInProblem(fault: SignInFault, ctx: {
  provider: Provider;
  machine: SeatMachine;
  retry: () => void;
  addNewSeat: () => void;
  go: (step: StepId) => void;
}): Problem {
  const sentence = faultSentence(fault, ctx.provider, ctx.machine);
  switch (fault.code) {
    case 'wrong_identity':
      return {
        sentence,
        action: { label: addAsNewSeat(fault.other), onPress: ctx.addNewSeat },
        secondary: { label: TRY_AGAIN, onPress: ctx.retry },
      };
    case 'shared':
      return { sentence, action: { label: updateLabel(ctx.provider), onPress: () => ctx.go(machineCheckStep(ctx.machine)) } };
    case 'tool_missing':
      return { sentence, action: { label: INSTALL, onPress: () => ctx.go(machineCheckStep(ctx.machine)) } };
    case 'bad_code':
      return { sentence, action: { label: GET_NEW_CODE, onPress: ctx.retry } };
    default:
      return { sentence, action: { label: TRY_AGAIN, onPress: ctx.retry } };
  }
}

/** The line with a turning clay arc that says what DMUX is waiting for. */
export function WaitingLine({ text }: { text: string }): JSX.Element {
  return (
    <p className={css.status} data-seat-waiting="">
      <StatusMark mark="running" />
      <span>{text}</span>
    </p>
  );
}

/** "Show terminal": the login terminal itself, for anyone who wants to see
 *  what runs. Drawn only when asked, so its keyboard never takes a key meant
 *  for the screen, and drawn from the start of the sign in (`replay`), not
 *  from the moment it is opened. */
export function TerminalDisclosure({ ptyId, machine, replay }: {
  ptyId: string | null;
  machine: SeatMachine;
  replay: (ptyId: string) => string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className={css.question}>
      <div className={css.actions}>
        <button
          type="button"
          className={sheet.link}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-seat-terminal-toggle=""
        >
          {open ? HIDE_TERMINAL : SHOW_TERMINAL}
        </button>
      </div>
      {open && (
        <VisibleTerminal ptyId={ptyId} sentence={terminalSentence(machine)} label="Sign in terminal" replay={replay} />
      )}
    </div>
  );
}

/**
 * The seat a sign in screen signs in, or null while there is none.
 *
 * Normally the one S10 made. When Add seat opened straight on this screen for
 * a seat that exists (the store's `addSeatTarget`: section 7's SIGN IN on a
 * seat's row, the catalogue's "Sign in expired later"), that seat is put in
 * hand once, before the screen draws, so no new seat folder is made. Leaving
 * the screen lets go of it, so a later Add seat never signs in to a seat that
 * has an owner as if it were a new one. With no seat in hand the screen goes
 * to S10, as a relaunch does.
 */
export function useSeatInHand({ mode, canGoBack, go }: Pick<StepProps, 'mode' | 'canGoBack' | 'go'>): PendingSeat | null {
  const [target] = useState(() => (mode === 'dialog' && !canGoBack ? useOnboardingStore.getState().addSeatTarget : null));
  const [ready, setReady] = useState(!target);
  const pending = useSeatFlow((s) => s.pending);

  useEffect(() => {
    if (!target) return undefined;
    const seat = targetSeat(target);
    // A pay choice left from an earlier Add seat is not this seat's; the
    // design's default (Claude Pro or Max) signs it in.
    useSeatFlow.getState().set(seat
      ? { host: seat.host, provider: seat.provider, pay: 'subscription', pending: seat, signedIn: null }
      : { pending: null });
    setReady(true);
    return () => {
      const held = useSeatFlow.getState().pending;
      if (seat && held && held.name === seat.name && held.host === seat.host) useSeatFlow.getState().set({ pending: null });
    };
  }, [target]);

  useEffect(() => {
    if (ready && !pending) go('seat-add');
  }, [ready, pending, go]);

  return ready ? pending : null;
}

/** CANCEL: stop the sign in, then go back to S10, or close the dialog when it
 *  opened on this screen for a seat that exists. */
export function leaveSignIn({ mode, canGoBack, back, close }: Pick<StepProps, 'mode' | 'canGoBack' | 'back' | 'close'>): void {
  if (mode === 'dialog' && !canGoBack) close();
  else back();
}

/** The machine a pending seat is on, named as the machines list names it. */
export function pendingMachine(pending: PendingSeat, machines: SeatMachine[]): SeatMachine {
  return machines.find((m) => m.host === pending.host) ?? machineWords(pending.host, pending.host);
}

/**
 * Everything S11 and S11b do alike: run the sign in, move to S12 when the
 * marker line names the account, make a new seat for the account that signed
 * in when it was not the seat's owner, and word each fault with its action.
 */
export function useSignInScreen({ pending, go }: { pending: PendingSeat; go: (step: StepId) => void }) {
  const pay = useSeatFlow((s) => s.pay);
  const machines = useSeatMachines();
  const machine = pendingMachine(pending, machines);
  const [override, setOverride] = useState<Problem | null>(null);
  const [notice, setNotice] = useState('');

  const signIn = useSignIn({
    machine,
    pending,
    pay,
    onSignedIn: (seat) => {
      // The pending seat stays in hand until S12 moves on, so this screen
      // never reads as having lost its seat on the way out.
      useSeatFlow.getState().set({ signedIn: seat });
      go('seat-ready');
    },
  });

  const retry = useCallback(() => {
    setOverride(null);
    setNotice('');
    signIn.retry();
  }, [signIn]);

  const addNewSeat = useCallback(async () => {
    setOverride(null);
    const made = await makeSeat(machine.host, pending.provider);
    if (made.kind === 'made') {
      useSeatFlow.getState().set({ pending: made.seat });
      return;
    }
    const fault: SignInFault = made.kind === 'shared' ? { code: 'shared' }
      : made.kind === 'tool_missing' ? { code: 'tool_missing' } : { code: 'other', message: seatNotMade(machine) };
    setOverride(signInProblem(fault, {
      provider: pending.provider, machine, retry, addNewSeat: () => { void addNewSeat(); }, go,
    }));
  }, [machine, pending.provider, retry, go]);

  const copy = useCallback(async (text: string, said: string) => {
    try {
      await writeClipboard(text);
      setNotice(said);
    } catch {
      setNotice('');
    }
  }, []);

  const open = useCallback(async (address: string | null) => {
    if (!address) return;
    try {
      await openExternal(address);
    } catch {
      signIn.browserDidNotOpen();
    }
  }, [signIn]);

  const faultProblem = signIn.fault ? signInProblem(signIn.fault, {
    provider: pending.provider, machine, retry, addNewSeat: () => { void addNewSeat(); }, go,
  }) : null;

  return { machine, signIn, problem: override ?? faultProblem, notice, copy, open };
}
