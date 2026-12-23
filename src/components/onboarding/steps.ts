/* The step registry: which folder draws which screen (PLAN.md Stage 0).
 *
 * The setup sheet never imports a screen directly. It asks the screen's folder
 * (`STEP_FOLDER` in lib/onboarding/types) for its `index.ts`, lazily, and reads
 * that module's `steps` map. So each track adds screens by editing only its own
 * folder:
 *
 *   assistant/ the first run's assistant screen (S1a)
 *   machines/  Track 1   (S0 to S9)
 *   seats/     Track 2   (S10 to S12)
 *   project/   Track 2   (S13)
 *   agent/     Track 2   (S14, S15)
 *   hello/     Track 2   (S16 to S18)
 *
 * A screen its folder does not export yet draws the sheet's own "not built"
 * panel, never a blank.
 */

import type { ComponentType } from 'react';
import { STEP_FOLDER, type StepFolder, type StepId } from '../../lib/onboarding/types';

/** What every screen is given by the sheet. */
export interface StepProps {
  step: StepId;
  /** `setup` inside first run; `dialog` when opened later from the app
   *  (Add machine, Add seat). */
  mode: 'setup' | 'dialog';
  /** Move forward to another screen. Records where setup is. */
  go: (next: StepId) => void;
  /** Go back to the screen before this one. */
  back: () => void;
  canGoBack: boolean;
  /** Record what this screen proved (versions, fingerprint, account). */
  prove: (proof: Record<string, unknown>) => void;
  /** Close the sheet: the dialog closes, and first run moves into the app. */
  close: () => void;
}

/** What a folder's `index.ts` exports. */
export type StepModule = Partial<Record<StepId, ComponentType<StepProps>>>;

const LOADERS: Record<StepFolder, () => Promise<{ steps: StepModule }>> = {
  assistant: () => import('./assistant'),
  machines: () => import('./machines'),
  seats: () => import('./seats'),
  project: () => import('./project'),
  agent: () => import('./agent'),
  hello: () => import('./hello'),
};

const loaded = new Map<StepFolder, StepModule>();

/** The component for a screen, or null when its folder does not draw it yet. */
export async function loadStep(step: StepId): Promise<ComponentType<StepProps> | null> {
  const folder = STEP_FOLDER[step];
  let module = loaded.get(folder);
  if (!module) {
    module = (await LOADERS[folder]()).steps;
    loaded.set(folder, module);
  }
  return module[step] ?? null;
}

/** The component if its folder is already loaded, so a step change inside a
 *  loaded folder draws in the same frame. */
export function loadedStep(step: StepId): ComponentType<StepProps> | null | undefined {
  const module = loaded.get(STEP_FOLDER[step]);
  return module ? module[step] ?? null : undefined;
}
