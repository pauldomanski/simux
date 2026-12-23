/* S2, Where should your agents run? (DESIGN.md section 6).
 *
 * Chooses the first machine in setup, and any machine after it in Add machine
 * (section 7), with two option cards: This Mac, chosen by default, goes on to
 * S3; a Linux server goes on to S5. This Mac's card is off, with its reason,
 * only when DMUX read this Mac's facts and they rule it out (a macOS older
 * than the floor, or a chip that is neither Apple silicon nor Intel); then the
 * server card is chosen. A fact DMUX could not read rules nothing out.
 */

import { useEffect, useState } from 'react';
import { macFacts } from '../../../lib/onboarding/client';
import type { MacFacts } from '../../../lib/onboarding/types';
import Glyph from '../../composer/Glyph';
import { OptionCards, type OptionCardModel } from '../OptionCard';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import css from '../SetupSheet.module.css';
import { MACOS_MINIMUM_MAJOR, WELCOME } from './Welcome';

export const MACHINE_CHOICE = {
  title: 'Where should your agents run?',
  mac: { name: 'This Mac', tag: 'Easiest to start', line: 'Agents run here. They pause while your Mac sleeps.' },
  server: { name: 'A Linux server', line: "Agents keep working when your Mac is closed. You'll need SSH access to the server." },
  more: 'You can add more machines at any time.',
  continue: 'CONTINUE',
  /** This Mac's card, off: the macOS floor (S1's own sentence) or the chip. */
  oldMac: WELCOME.oldTitle,
  otherChip: 'SIMUX runs on Apple silicon and Intel Macs.',
} as const;

export type MachineKind = 'local' | 'server';

/** The chips DMUX is built for, as `onboard_mac_facts` names them. */
const CHIPS = ['arm64', 'x86_64'];

/** Why This Mac cannot be chosen, or null. Only a fact that was read rules it
 *  out: a macOS major of 0 or an empty chip means DMUX couldn't tell. */
export function macRuledOut(facts: MacFacts | null): string | null {
  if (!facts) return null;
  if (facts.macosMajor > 0 && facts.macosMajor < MACOS_MINIMUM_MAJOR) return MACHINE_CHOICE.oldMac;
  if (facts.arch && !CHIPS.includes(facts.arch)) return MACHINE_CHOICE.otherChip;
  return null;
}

export default function MachineChoice({ step, go, back, canGoBack, prove }: StepProps): JSX.Element {
  const [facts, setFacts] = useState<MacFacts | null>(null);
  const [picked, setPicked] = useState<MachineKind | null>(null);

  useEffect(() => {
    let live = true;
    void macFacts().then((answer) => {
      if (live && answer.kind === 'ok') setFacts(answer.value);
    });
    return () => { live = false; };
  }, []);

  const ruledOut = macRuledOut(facts);
  const choice: MachineKind = ruledOut ? 'server' : picked ?? 'local';
  const w = MACHINE_CHOICE;
  const options: OptionCardModel<MachineKind>[] = [
    { value: 'local', name: w.mac.name, tag: w.mac.tag, line: w.mac.line, glyph: <Glyph name="monitor" size={20} />, disabled: ruledOut ?? undefined },
    { value: 'server', name: w.server.name, line: w.server.line, glyph: <Glyph name="shell" size={20} /> },
  ];

  const forward = () => {
    prove({ machine: choice });
    go(choice === 'local' ? 'mac-check' : 'server-address');
  };

  return (
    <StepFrame
      step={step}
      heading={w.title}
      back={canGoBack ? back : undefined}
      primary={{ label: w.continue, onPress: forward }}
    >
      <OptionCards label={w.title} options={options} value={choice} onChange={setPicked} />
      <p className={css.checkSentence} data-machine-more="">{w.more}</p>
    </StepFrame>
  );
}
