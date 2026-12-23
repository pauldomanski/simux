

import { heavyPageLine, type PageTold } from '../../lib/pageWeight';
import css from './LivePage.module.css';

/** The line over the frame's box (`over`, a live page's surfaces), or in the frame's place in a column (`flow`, the
 *  html reader). */
export function HeavyPageLine({ bytes, told = 'lane', place = 'over' }: { bytes: number; told?: PageTold; place?: 'over' | 'flow' }): JSX.Element {
  return (
    <p className={place === 'flow' ? `${css.heavy} ${css.heavyFlow}` : css.heavy} data-page-heavy={bytes} role="status">
      {heavyPageLine(bytes, told)}
    </p>
  );
}
