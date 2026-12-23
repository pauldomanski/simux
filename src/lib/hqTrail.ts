

import { projectChatStanding } from './projectChatPlace';

/** One step down from HQ: a project's chat, or an agent on its own. */
export type HqStep =
  | { kind: 'project'; projectId: string }
  | { kind: 'agent'; projectId: string; agentId: string };

let trail: HqStep | null = null;
let stepper: ((step: HqStep) => void) | null = null;
let up = false;
/* WHO DRAWS FROM THE PATH (the message box's resting hint, lib/hq `useHqEscWords`) hears each change of the noted step. */
let stamp = 0;
const listeners = new Set<() => void>();

function told(): void {
  stamp += 1;
  listeners.forEach((listen) => { listen(); });
}

/** Note the step just taken down from HQ (lib/hq, on a tile's or an agent row's press, and on a step back up). */
export function noteHqStep(step: HqStep): void {
  trail = { ...step };
  told();
}

/** The path is spent: HQ itself, a press on the left side, a second press on HQ. */
export function resetHqTrail(): void {
  if (trail === null) return;
  trail = null;
  told();
}

/** The last step down, as noted, or null. */
export function hqTrailOf(): HqStep | null {
  return trail;
}

/** Hear each change of the noted step; the answer stops hearing. */
export function subscribeHqTrail(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** A number that moves with each change of the noted step, for a drawing that follows the path. */
export function hqTrailStamp(): number {
  return stamp;
}

/** What the level reads of the store; the store's own state satisfies it. */
export interface HqLevelRead {
  agent: string;
  collapsed?: Readonly<Record<string, boolean>>;
}

/** THE LEVEL IN FRONT ON THE PATH FROM HQ, or null: the noted step, while it is still what stands in front. */
export function hqLevel(s: HqLevelRead): HqStep | null {
  const step = trail;
  if (step === null) return null;
  if (step.kind === 'agent') return s.agent === step.agentId ? step : null;
  const chat = projectChatStanding(s.agent, s.collapsed ?? {});
  return chat !== null && chat.projectId === step.projectId ? step : null;
}

/** The store's step back up, named once by lib/hq. */
export function setHqStepper(step: ((at: HqStep) => void) | null): void {
  stepper = step;
}

/** ONE STEP BACK UP THE PATH: true when a step was taken. Nothing is done, and false said, off the path. */
export function stepHqBack(s: HqLevelRead): boolean {
  const at = hqLevel(s);
  if (at === null || stepper === null) return false;
  stepper(at);
  return true;
}

/** The wall says whether it stands (components/hq/HqView, as it draws and as it leaves). */
export function setHqUp(standing: boolean): void {
  up = standing;
}

/** Does the wall stand on the right side now? Esc on it is spent and does nothing: it is the top. */
export function hqUpNow(): boolean {
  return up;
}

/** Back to the first state, for a test. */
export function resetHqTrailForTest(): void {
  trail = null;
  up = false;
  told();
}
