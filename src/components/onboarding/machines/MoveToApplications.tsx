/* S0, the move to Applications (DESIGN.md section 6).
 *
 * Shown instead of Welcome when DMUX was opened from its disk image or from
 * Downloads. MOVE TO APPLICATIONS copies DMUX there, relaunches the new copy and
 * quits this one; NOT NOW goes on to Welcome from where it is.
 */

import { useState } from 'react';
import { moveToApplications } from '../../../lib/onboarding/client';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import css from '../SetupSheet.module.css';

export const MOVE = {
  title: 'Move SIMUX to Applications?',
  body: 'SIMUX runs best from your Applications folder.',
  move: 'MOVE TO APPLICATIONS',
  notNow: 'NOT NOW',
  moving: 'Moving SIMUX to Applications',
  opening: 'Opening SIMUX from Applications',
} as const;

export default function MoveToApplications({ step, go }: StepProps): JSX.Element {
  const [phase, setPhase] = useState<'ask' | 'moving' | 'opening'>('ask');
  const [problem, setProblem] = useState<string | null>(null);

  const move = async () => {
    setPhase('moving');
    setProblem(null);
    const moved = await moveToApplications();
    if (moved.kind === 'ok') {
      // The new copy is opening and this one is about to quit.
      setPhase('opening');
      return;
    }
    setPhase('ask');
    setProblem(moved.detail);
  };

  return (
    <StepFrame
      step={step}
      eyebrow="// WELCOME"
      heading={MOVE.title}
      body={MOVE.body}
      announce={phase === 'moving' ? MOVE.moving : phase === 'opening' ? MOVE.opening : problem ?? undefined}
      secondary={phase === 'ask' ? { label: MOVE.notNow, onPress: () => go('welcome') } : undefined}
      primary={{
        label: MOVE.move,
        onPress: () => { void move(); },
        disabled: phase !== 'ask',
      }}
    >
      {phase !== 'ask' && <p className={css.foot}>{phase === 'moving' ? MOVE.moving : MOVE.opening}</p>}
      {problem && <p className={css.checkSentence} role="alert">{problem}</p>}
    </StepFrame>
  );
}
