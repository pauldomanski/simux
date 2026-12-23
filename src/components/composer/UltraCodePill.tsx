

import { memo } from 'react';
import { useTip } from '../../lib/tips';
import dockCss from './ComposerDock.module.css';
import css from './UltraCodePill.module.css';

export type UltraCodePillState = 'rest' | 'on' | 'run';

/** The pill's word: the app's one spelling of the mode, drawn in the band's small caps. */
export const ULTRACODE_PILL_WORD = 'Ultracode';

/** One sentence per state, the pill's tip and its name for a screen reader. Each opens with the pill's own word and
 *  none carries a number. */
export const ULTRACODE_PILL_SENTENCES: Readonly<Record<UltraCodePillState, string>> = {
  rest: 'Ultracode is off. Open the model menu to turn it on.',
  on: 'Ultracode is on for this lane. Open the model menu to change it.',
  run: 'Ultracode is running a workflow of several agents on this lane.',
};

export interface UltraCodePillProps {
  /** What the lane is doing: "rest", "on" or "run". */
  state: UltraCodePillState;
  /** The model menu is open. */
  open: boolean;
  /** The model door cannot be pressed, so neither can this. */
  disabled: boolean;
  /** Opens the model menu: the model door's own open. */
  onOpen: () => void;
}

function UltraCodePill({ state, open, disabled, onOpen }: UltraCodePillProps): JSX.Element {
  const tip = useTip();
  const sentence = ULTRACODE_PILL_SENTENCES[state];
  const lit = state === 'on' || state === 'run';
  return (
    <button
      type="button"
      className={['mono', dockCss.permission, css.pill, lit ? css.lit : ''].filter(Boolean).join(' ')}
      data-ultracode-pill={state}
      data-dock-door="ultracode"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={sentence}
      data-tip={tip(sentence)}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onOpen();
      }}
    >
      <span>{ULTRACODE_PILL_WORD}</span>
    </button>
  );
}

export default memo(UltraCodePill);
