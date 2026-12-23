/* The assistant folder of setup: the first run's "Meet Assistant" screen (S1a), between Welcome and the
 * machine choice. Drawn through the step registry (../steps.ts) like every other folder. */

import type { StepModule } from '../steps';
import AssistantStep from './AssistantStep';

export const steps: StepModule = {
  assistant: AssistantStep,
};
