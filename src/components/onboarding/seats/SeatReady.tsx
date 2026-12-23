/* S12. Seat ready: who is signed in and how much room the seat has.
 *
 * The account and the plan come from the marker line, which the provider's own
 * status in the seat folder wrote. Usage comes from `dmux-usage` on the
 * machine through the app's own seat reader (`readSeatJson`) and is drawn with
 * the app's own battery. A missing, old or refused reading is never shown as
 * room, and it never blocks setup. */

import { useEffect, useRef, useState } from 'react';
import { batteryState } from '../../../lib/headroom';
import type { Seat } from '../../../lib/seats';
import Battery from '../../composer/Battery';
import sheet from '../SetupSheet.module.css';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import {
  ADD_ANOTHER, CONTINUE, SHARES_LIMITS, USAGE_CHECKING, USAGE_LABEL, USAGE_NOT_READ, USAGE_NOT_READ_MAC,
  USAGE_OUT_OF_DATE, atLimit, planLine, readyTitle, signInAgain, windowLabel,
} from './copy';
import { readSeatUsage, useSeatFlow, useSeatMachines, type SeatUsageRead, type SignedInSeat } from './flow';
import { pendingMachine } from './SignInShared';
import css from './Seats.module.css';

/** The sentence a seat with no live reading shows. Only the design's own
 *  sentences are drawn; anything else the machine said reads as not read yet. */
export function usageSentence(read: SeatUsageRead, seat: SignedInSeat, local: boolean): string | null {
  const notRead = local && seat.provider === 'claude' ? USAGE_NOT_READ_MAC : USAGE_NOT_READ;
  if (read.kind === 'none') return notRead;
  const row = read.seat;
  const known = [USAGE_NOT_READ, USAGE_NOT_READ_MAC, USAGE_OUT_OF_DATE, atLimit(seat.name), signInAgain(seat.name)];
  /* An older host kit's dmux-usage wrote its sentences with DMUX (the kit says SIMUX since 26 Oct, ask 5deaba), so a
   * sentence it wrote is read in the app's SIMUX words before it is matched. */
  const said = [row.reason, row.fiveHourNote, row.sevenDayNote]
    .map((s) => s?.replace(/\bDMUX\b/g, 'SIMUX'))
    .find((s): s is string => !!s && known.includes(s));
  if (said === atLimit(seat.name)) return said;
  if (row.fiveHour !== null || row.sevenDay !== null) return null;
  /* On a Mac, Claude Code's sign in is in the Keychain and DMUX reads a Claude
   * seat's usage from a running agent's status line, so "not read yet" there
   * always says when it will be read. */
  if (!said || said === USAGE_NOT_READ) return notRead;
  return said;
}

function Windows({ row }: { row: Seat }): JSX.Element {
  const windows = ([['5h', row.fiveHour], ['7d', row.sevenDay]] as const)
    .filter((entry): entry is readonly ['5h' | '7d', number] => entry[1] !== null && Number.isFinite(entry[1]));
  return (
    <span className={css.usage}>
      {windows.map(([key, left]) => (
        <span key={key} className={css.window} data-seat-window={key}>
          <Battery state={batteryState(left)} left={left} width="28px" label={windowLabel(key, left)} />
          <span aria-hidden="true">{`${key === '5h' ? '5H' : '7D'} ${Math.round(left)}%`}</span>
        </span>
      ))}
    </span>
  );
}

function Ready({ step, go, mode, close, prove, seat }: StepProps & { seat: SignedInSeat }): JSX.Element {
  const machines = useSeatMachines();
  const machine = pendingMachine(seat, machines);
  const [usage, setUsage] = useState<SeatUsageRead | undefined>(undefined);
  const proved = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    setUsage(undefined);
    void readSeatUsage(seat.host, seat.name, seat.provider)
      .then((read) => { if (live) setUsage(read); })
      .catch(() => { if (live) setUsage({ kind: 'none' }); });
    return () => { live = false; };
  }, [seat.host, seat.name, seat.provider]);

  /* Setup records the seat's account as this screen's proof. The Add seat
   * dialog leaves setup's record alone. */
  useEffect(() => {
    if (mode !== 'setup' || proved.current === seat.name) return;
    proved.current = seat.name;
    prove({ seat: seat.name, provider: seat.provider, host: seat.host, email: seat.email, plan: seat.plan });
  }, [mode, prove, seat]);

  const sentence = usage === undefined ? USAGE_CHECKING : usageSentence(usage, seat, machine.local);
  const row = usage?.kind === 'row' ? usage.seat : null;
  const showWindows = row && (row.fiveHour !== null || row.sevenDay !== null);

  const onContinue = (): void => {
    if (mode === 'setup') {
      go('project');
      return;
    }
    useSeatFlow.getState().reset();
    close();
  };

  return (
    <StepFrame
      step={step}
      heading={readyTitle(seat.email)}
      primary={{ label: CONTINUE, onPress: onContinue }}
      announce={sentence ?? undefined}
    >
      <div className={css.stack}>
        {seat.plan && <p className={css.line} data-seat-plan="">{planLine(seat.plan)}</p>}
        {showWindows && row && (
          <p className={css.status} data-seat-usage="">
            <span>{USAGE_LABEL}</span>
            <Windows row={row} />
          </p>
        )}
        {sentence && <p className={css.line} data-seat-usage-sentence="">{sentence}</p>}
        <p className={css.muted}>{SHARES_LIMITS}</p>
        <div className={css.actions}>
          <button
            type="button"
            className={sheet.link}
            onClick={() => { useSeatFlow.getState().reset(); go('seat-add'); }}
            data-seat-add-another=""
          >
            {ADD_ANOTHER}
          </button>
        </div>
      </div>
    </StepFrame>
  );
}

export default function SeatReady(props: StepProps): JSX.Element | null {
  const seat = useSeatFlow((s) => s.signedIn);
  const { go } = props;
  useEffect(() => {
    if (!seat) go('seat-add');
  }, [seat, go]);
  return seat ? <Ready {...props} seat={seat} /> : null;
}
