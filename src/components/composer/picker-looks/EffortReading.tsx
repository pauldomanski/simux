

import pl from './PickerIdentity.module.css';

/** The ladder's five drawn steps. */
const STEPS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** Where a level stands on the five step ladder (1 to 5) and whether it is the Ultracode mode, or null for a word the
 *  ladder does not hold. */
export function effortStep(effort: string | null | undefined): { lit: number; plus: boolean } | null {
  if (effort === 'ultracode') return { lit: 4, plus: true };
  const at = (STEPS as readonly string[]).indexOf(effort ?? '');
  return at < 0 ? null : { lit: at + 1, plus: false };
}

/** The gauge. `effort` must be a word `effortStep` holds; `word` is the bar's spelling of it. */
export function EffortGauge({ effort, word }: { effort: string; word: string }): JSX.Element | null {
  const step = effortStep(effort);
  if (step === null) return null;
  return (
    <span className={pl.gauge} data-effort-look="gauge" data-effort-lit={step.lit}>
      <span className={pl.gaugeBars} aria-hidden="true">
        {STEPS.map((s, i) => (
          <span key={s} className={pl.gaugeBar} data-on={i < step.lit ? '' : undefined} />
        ))}
      </span>
      {step.plus ? <span className={pl.gaugePlus} aria-hidden="true" data-effort-plus="" /> : null}
      <span className={pl.srOnly}>{`, ${word}`}</span>
    </span>
  );
}
