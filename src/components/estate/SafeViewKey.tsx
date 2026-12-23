

import { memo } from 'react';
import SetGlyph from '../avatar/SetGlyph';
import { useTip } from '../../lib/tips';
import { SAFE_VIEW_WORDS, toggleSafeView, useSafeView } from '../../lib/safeView';
import type { QuietDoorDress } from './EstateCluster';
import css from './SafeViewKey.module.css';

function SafeViewKeyBody({ dress }: { dress: QuietDoorDress }): JSX.Element {
  const tip = useTip();
  const on = useSafeView();
  return (
    <button
      type="button"
      className={`${dress.door} ${css.key}`}
      data-top-door="safe"
      data-safe-view-key={on ? 'on' : 'off'}
      aria-pressed={on}
      aria-label={on ? SAFE_VIEW_WORDS.labelOn : SAFE_VIEW_WORDS.labelOff}
      data-tip={tip(on ? SAFE_VIEW_WORDS.tipOn : SAFE_VIEW_WORDS.tipOff)}
      onClick={toggleSafeView}
    >
      {/* The word before the mark, so the mark stays under the pointer that pressed it while the capsule grows left. */}
      {on && <span className={css.badge} data-safe-view-badge="">{SAFE_VIEW_WORDS.badge}</span>}
      <SetGlyph name="top-safe" size={15} className={`${dress.mark} ${css.mark}`} />
    </button>
  );
}

/** Memoised: the capsule redraws on every lane switch, and this key reads only the safe view's own switch and the one dress
 *  object the cluster keeps, so it repaints with neither. */
const SafeViewKey = memo(SafeViewKeyBody);
export default SafeViewKey;
