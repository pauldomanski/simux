/* The project screens of setup (DESIGN.md S13). Owned by onboarding Track 2.
 *
 * The step registry (../steps.ts) lazy loads this folder and draws each screen
 * from `steps` under its StepId, in setup and in the public edition's Add
 * project dialog alike. */

import type { StepModule } from '../steps';
import ProjectStep from './ProjectStep';

export const steps: StepModule = {
  project: ProjectStep,
};
