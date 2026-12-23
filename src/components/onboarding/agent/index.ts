/* The agent screens of setup (DESIGN.md S14 and S15). Owned by onboarding Track 2.
 *
 * The step registry (../steps.ts) lazy loads this folder and draws each screen
 * from `steps` under its StepId, in setup and in the public edition's Add
 * agent dialog alike. S15 (`agent-starting`) is drawn in the real app as a
 * coach card, not in the sheet, so it has no screen here: ./starting watches
 * the new agent come up. */

import type { StepModule } from '../steps';
import AgentStep from './AgentStep';

export const steps: StepModule = {
  agent: AgentStep,
};
