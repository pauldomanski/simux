


import { useEffect } from 'react';
import { isPublicEdition } from '../../../lib/edition';
import { seatIdFor } from '../../../lib/mapping';
import { IN_APP_STEPS, type SetupRecord, type StepId } from '../../../lib/onboarding/types';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { agentStartWatching, watchAgentStart } from '../agent/starting';
import FirstCard from './FirstCard';
import { startHello, stopHello, useHello } from './flow';
import SayHello from './SayHello';
import YoureSet from './YoureSet';

/** The step the coach is at, or null when nothing of setup is drawn. */
export function coachStep(record: SetupRecord | null): StepId | null {
  if (!isPublicEdition() || !record || record.finishedAt) return null;
  return IN_APP_STEPS.includes(record.step) ? record.step : null;
}

/** A restart at S15: watch the agent come up again, from its proof. */
function resumeAgentStart(record: SetupRecord): void {
  if (agentStartWatching()) return;
  const proof = record.proofs.agent;
  const lane = typeof proof?.agent === 'string' ? proof.agent : '';
  if (!lane) return;
  watchAgentStart({
    agentId: seatIdFor(lane),
    lane,
    host: typeof proof?.host === 'string' ? proof.host : '',
    seat: typeof proof?.seat === 'string' ? proof.seat : '',
    runtime: proof?.runtime === 'codex' ? 'codex' : 'claude',
  });
}

export default function HelloLayer(): JSX.Element | null {
  const step = useOnboardingStore((s) => coachStep(s.record));
  const hello = useHello();

  useEffect(() => {
    if (!step) return;
    const record = useOnboardingStore.getState().record;
    if (!record) return;
    if (step === 'agent-starting') resumeAgentStart(record);
    else startHello(record);
  }, [step]);

  useEffect(() => () => stopHello(), []);

  if (!step || step === 'agent-starting' || !hello.phase || !hello.target) return null;
  switch (hello.phase) {
    case 'compose':
    case 'waiting':
    case 'approval':
    case 'slow':
      return <SayHello phase={hello.phase} sentAt={hello.sentAt} />;
    case 'finish':
      return <YoureSet target={hello.target} />;
    default:
      return <FirstCard phase={hello.phase} target={hello.target} note={hello.note} queued={hello.queued} />;
  }
}
