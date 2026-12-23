/* S10. Add a seat: choose Claude or Codex and understand what a seat is.
 *
 * The same screen during setup and from the app's Add seat door (DESIGN.md
 * principle 6). It asks the machine which CLIs it has (`dmux-account tools`),
 * so Codex is offered only on a machine that has Codex, and it makes the seat's
 * own new folder (`dmux-account create`) before any sign in. A folder made a
 * moment ago that already reads signed in means this CLI shares one sign in
 * across folders, and the seat is refused with S11's isolation sentence. */

import { useCallback, useEffect, useState } from 'react';
import Glyph from '../../composer/Glyph';
import overlay from '../../dialogs/overlay.module.css';
import { OptionCards, type OptionCardModel } from '../OptionCard';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import sheet from '../SetupSheet.module.css';
import {
  ADD_MACHINE, ADD_TITLE, CHECKING_FOR_CODEX, CLAUDE_CARD, CODEX_CARD, COULD_NOT_CHECK_CODEX, INSTALL,
  INSTALL_CLAUDE_FIRST, INSTALL_CODEX_FIRST, MACHINE_LABEL, MAKING_SEAT, NO_MACHINE, PAY_CONSOLE, PAY_QUESTION,
  PAY_SUBSCRIPTION, SEAT_PANEL, TRY_AGAIN, addBody, alreadySignedIn, cannotSeparate, seatNotMade, signInLabel,
  toolMissing, updateLabel, type Provider,
} from './copy';
import {
  flowMachine, machineCheckStep, readTools, seatForSignIn, useSeatFlow, useSeatMachines, type ToolFacts,
} from './flow';
import { SeatProblem, type Problem } from './SeatProblem';
import css from './Seats.module.css';

/** What the machine said about its CLIs: undefined while asking, null when it
 *  could not say (never read as installed). */
function useTools(host: string | null): ToolFacts | null | undefined {
  const [facts, setFacts] = useState<{ host: string; facts: ToolFacts | null } | null>(null);
  useEffect(() => {
    if (!host) return undefined;
    let live = true;
    void readTools(host).then((read) => { if (live) setFacts({ host, facts: read }); });
    return () => { live = false; };
  }, [host]);
  return facts && facts.host === host ? facts.facts : undefined;
}

export default function AddSeat({ step, go, back, canGoBack }: StepProps): JSX.Element {
  const machines = useSeatMachines();
  const host = useSeatFlow((s) => s.host);
  const provider = useSeatFlow((s) => s.provider);
  const pay = useSeatFlow((s) => s.pay);
  const machine = flowMachine(host, machines) ?? machines[0] ?? null;
  const facts = useTools(machine?.host ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    if (machine && host !== machine.host) useSeatFlow.getState().set({ host: machine.host });
  }, [machine, host]);

  const claudeOff = facts && !facts.claude.found ? INSTALL_CLAUDE_FIRST : undefined;
  const codexOff = facts === undefined ? CHECKING_FOR_CODEX
    : facts === null ? COULD_NOT_CHECK_CODEX
      : facts.codex.found ? undefined : INSTALL_CODEX_FIRST;

  /* A card that cannot be chosen is never the choice: Codex goes back to
   * Claude when the machine turns out not to have it, and the other way. */
  useEffect(() => {
    const flow = useSeatFlow.getState();
    if (provider === 'codex' && codexOff && !claudeOff) flow.set({ provider: 'claude' });
    else if (provider === 'claude' && claudeOff && !codexOff) flow.set({ provider: 'codex' });
  }, [provider, claudeOff, codexOff]);

  const signIn = useCallback(async () => {
    if (!machine) return;
    setBusy(true);
    setProblem(null);
    const flow = useSeatFlow.getState();
    const made = await seatForSignIn(machine.host, flow.provider, flow.pending);
    setBusy(false);
    const chosen: Provider = flow.provider;
    if (made.kind === 'failed') {
      setProblem({ sentence: seatNotMade(machine), action: { label: TRY_AGAIN, onPress: () => { void signIn(); } } });
      return;
    }
    if (made.kind === 'tool_missing') {
      flow.set({ pending: made.seat });
      setProblem({
        sentence: toolMissing(chosen, machine),
        action: { label: INSTALL, onPress: () => go(machineCheckStep(machine)) },
      });
      return;
    }
    if (made.kind === 'shared') {
      flow.set({ pending: null });
      setProblem({
        sentence: cannotSeparate(chosen, machine),
        action: { label: updateLabel(chosen), onPress: () => go(machineCheckStep(machine)) },
      });
      return;
    }
    flow.set({ pending: made.seat, signedIn: null });
    go(machine.local ? 'seat-signin-mac' : 'seat-signin-server');
  }, [machine, go]);

  if (!machine) {
    return (
      <StepFrame step={step} heading={ADD_TITLE} back={canGoBack ? back : undefined}>
        <div className={css.stack}>
          <SeatProblem
            problem={{ sentence: NO_MACHINE, action: { label: ADD_MACHINE, onPress: () => go('machine-choice') } }}
          />
        </div>
      </StepFrame>
    );
  }

  const options: OptionCardModel<Provider>[] = [
    { value: 'claude', name: 'Claude', line: CLAUDE_CARD, glyph: <Glyph name="opus" size={20} />, disabled: claudeOff },
    { value: 'codex', name: 'Codex', line: CODEX_CARD, glyph: <Glyph name="codex" size={20} />, disabled: codexOff },
  ];
  const chosenOff = provider === 'claude' ? claudeOff : codexOff;
  const missing = (claudeOff === INSTALL_CLAUDE_FIRST || codexOff === INSTALL_CODEX_FIRST);

  return (
    <StepFrame
      step={step}
      heading={ADD_TITLE}
      body={addBody(machine)}
      back={canGoBack ? back : undefined}
      primary={{ label: signInLabel(provider), onPress: () => { void signIn(); }, disabled: busy || !!chosenOff }}
      announce={busy ? MAKING_SEAT : problem?.sentence}
    >
      <div className={css.stack}>
        {machines.length > 1 && (
          <div className={css.question}>
            <span className={overlay.fieldLabel} id="seat-machine-label">{MACHINE_LABEL}</span>
            <div className={overlay.chips} role="radiogroup" aria-labelledby="seat-machine-label">
              {machines.map((m) => (
                <button
                  key={m.host}
                  type="button"
                  role="radio"
                  aria-checked={m.host === machine.host}
                  className={`${overlay.chip} ${m.host === machine.host ? overlay.chipOn : ''}`}
                  onClick={() => { setProblem(null); useSeatFlow.getState().set({ host: m.host }); }}
                  data-seat-machine={m.host}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <OptionCards
          label={ADD_TITLE}
          options={options}
          value={provider}
          onChange={(value) => { setProblem(null); useSeatFlow.getState().set({ provider: value }); }}
        />
        {missing && (
          <div className={css.actions}>
            <button type="button" className={sheet.link} onClick={() => go(machineCheckStep(machine))} data-seat-install="">
              {INSTALL}
            </button>
          </div>
        )}
        <p className={css.panel}>{SEAT_PANEL}</p>
        {provider === 'claude' && (
          <div className={css.question}>
            <p className={css.questionText} id="seat-pay-label">{PAY_QUESTION}</p>
            <div className={overlay.chips} role="radiogroup" aria-labelledby="seat-pay-label">
              {([['subscription', PAY_SUBSCRIPTION], ['console', PAY_CONSOLE]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={pay === value}
                  className={`${overlay.chip} ${pay === value ? overlay.chipOn : ''}`}
                  onClick={() => useSeatFlow.getState().set({ pay: value })}
                  data-seat-pay={value}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {provider === 'claude' && facts?.claude.signedIn === true && (
          <p className={css.muted} data-seat-already="">{alreadySignedIn(machine)}</p>
        )}
        {problem && <SeatProblem problem={problem} />}
      </div>
    </StepFrame>
  );
}
