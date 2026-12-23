/* The setup sheet: the frame every onboarding screen is drawn in (DESIGN.md
 * section 4, PLAN.md Stage 0).
 *
 * A centred 760 by 560 panel. Left, the five steps with their marks; right, the
 * current screen, which the sheet loads from its folder through the step
 * registry (./steps.ts) and never imports directly. Top right, "Finish later".
 *
 * Two modes, one sheet (DESIGN.md principle 6: setup is the four Add dialogs in
 * a row):
 *
 *   setup   first run, over an empty window. The step pointer is the
 *           onboarding store's, so it is saved in the setup record and resumed.
 *   dialog  Add machine or Add seat later, over the app. The pointer is local
 *           to the dialog and setup's record is not touched.
 */

import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { PHASES, PHASE_LABEL, STEP_PHASE, type Phase, type StepId } from '../../lib/onboarding/types';
import { useOnboardingStore } from '../../store/onboardingStore';
import { StatusMark } from './CheckRow';
import { StepFrame } from './StepFrame';
import { loadStep, loadedStep, type StepProps } from './steps';
import css from './SetupSheet.module.css';

/** The mark a phase shows in the step list while the person is on `current`. */
export function phaseMark(phase: Phase, current: Phase | null): 'ready' | 'current' | 'waiting' {
  if (!current) return 'waiting';
  const at = PHASES.indexOf(current);
  const here = PHASES.indexOf(phase);
  if (here < at) return 'ready';
  return here === at ? 'current' : 'waiting';
}

function StepList({ current }: { current: Phase | null }): JSX.Element {
  return (
    <ol className={css.steps} aria-label="Setup steps">
      {PHASES.map((phase) => {
        const mark = phaseMark(phase, current);
        const cls = mark === 'current' ? css.stepCurrent : mark === 'ready' ? css.stepDone : '';
        return (
          <li
            key={phase}
            className={`${css.stepRow} ${cls}`}
            aria-current={mark === 'current' ? 'step' : undefined}
            data-phase={phase}
            data-phase-mark={mark}
          >
            <StatusMark mark={mark} label={mark === 'ready' ? 'Done' : mark === 'current' ? 'Current step' : 'Not started'} />
            {PHASE_LABEL[phase]}
          </li>
        );
      })}
    </ol>
  );
}

/** Drawn for a screen whose folder does not export it yet. */
function NotBuilt({ step, back, canGoBack }: StepProps): JSX.Element {
  return (
    <StepFrame
      step={step}
      heading="This step isn't available yet."
      body="This version of SIMUX doesn't include this step yet."
      back={canGoBack ? back : undefined}
    />
  );
}

/** Load a screen's component, drawing the loaded one in the same frame. */
function useStepComponent(step: StepId): ComponentType<StepProps> | null | undefined {
  const [component, setComponent] = useState<{ step: StepId; view: ComponentType<StepProps> | null } | null>(() => {
    const ready = loadedStep(step);
    return ready === undefined ? null : { step, view: ready };
  });
  useEffect(() => {
    let live = true;
    const ready = loadedStep(step);
    if (ready !== undefined) {
      setComponent({ step, view: ready });
      return undefined;
    }
    void loadStep(step).then((view) => {
      if (live) setComponent({ step, view });
    });
    return () => { live = false; };
  }, [step]);
  if (!component || component.step !== step) return undefined;
  return component.view;
}

export interface SetupSheetProps {
  mode?: 'setup' | 'dialog';
  /** Where a dialog starts: `machine-choice` for Add machine, `seat-add` for
   *  Add seat, or `seat-signin-mac` or `seat-signin-server` for Add seat on a
   *  seat that exists (the store's `addSeatEntry`; the screen reads the seat
   *  from `addSeatTarget`). Ignored in setup mode, which resumes where the
   *  record says. */
  entry?: StepId;
  /** Closing: the dialog closes; first run moves into the app. */
  onClose?: () => void;
  /** "Finish later", setup mode only. */
  onFinishLater?: () => void;
}

export default function SetupSheet({
  mode = 'setup',
  entry = 'machine-choice',
  onClose,
  onFinishLater,
}: SetupSheetProps): JSX.Element {
  const storeStep = useOnboardingStore((s) => s.step);
  const storeTrail = useOnboardingStore((s) => s.trail);
  const [local, setLocal] = useState<{ step: StepId; trail: StepId[] }>({ step: entry, trail: [] });

  const step = mode === 'setup' ? storeStep : local.step;
  const trail = mode === 'setup' ? storeTrail : local.trail;

  const go = useCallback((next: StepId) => {
    if (mode === 'setup') useOnboardingStore.getState().goTo(next);
    else setLocal((s) => ({ step: next, trail: s.step === next ? s.trail : [...s.trail, s.step] }));
  }, [mode]);

  const back = useCallback(() => {
    if (mode === 'setup') useOnboardingStore.getState().back();
    else setLocal((s) => {
      const t = [...s.trail];
      const previous = t.pop();
      return previous ? { step: previous, trail: t } : s;
    });
  }, [mode]);

  const prove = useCallback((proof: Record<string, unknown>) => {
    useOnboardingStore.getState().prove(step, proof);
  }, [step]);

  const close = useCallback(() => onClose?.(), [onClose]);

  const props = useMemo<StepProps>(() => ({
    step, mode, go, back, canGoBack: trail.length > 0, prove, close,
  }), [step, mode, go, back, trail.length, prove, close]);

  const View = useStepComponent(step);
  const phase = STEP_PHASE[step];
  const solo = mode === 'dialog';

  return (
    <div className={mode === 'setup' ? css.window : css.scrim} data-setup-mode={mode}>
      {mode === 'setup' && <span className={css.mark} aria-hidden="true">SIMUX</span>}
      <div
        className={`${css.sheet} ${solo ? css.sheetSolo : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'setup' ? 'Set up SIMUX' : 'Add to SIMUX'}
        data-setup-sheet=""
      >
        {!solo && <StepList current={phase} />}
        {mode === 'setup' && onFinishLater && (
          <button type="button" className={css.finishLater} onClick={onFinishLater}>Finish later</button>
        )}
        {mode === 'dialog' && onClose && (
          <button type="button" className={css.finishLater} onClick={onClose}>Close</button>
        )}
        {View === undefined ? null : View ? <View {...props} /> : <NotBuilt {...props} />}
      </div>
    </div>
  );
}
