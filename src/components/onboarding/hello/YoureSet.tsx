/* S18. You're set: finish, with four tips and no wall of text (DESIGN.md S18).
 *
 * A small sheet over the app. Its body names the agent, and on This Mac adds
 * that the agent keeps working while the Mac is awake. DONE ends setup: the
 * record gains its finish time, the coach is cleared and nothing of setup is
 * drawn again, after a restart too. */

import { useEffect, useId, useRef } from 'react';
import overlay from '../../dialogs/overlay.module.css';
import * as copy from './copy';
import { finishSetup, onThisMac, type HelloTarget } from './flow';
import css from './Hello.module.css';

export default function YoureSet({ target }: { target: HelloTarget }): JSX.Element {
  const done = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => { done.current?.focus(); }, []);
  return (
    <div className={css.scrim} data-hello="finish">
      <div className={`${overlay.panel} ${css.sheet}`} role="dialog" aria-modal="true" aria-labelledby={titleId} data-coach="done">
        <h2 id={titleId} className={css.title}>{copy.SET_TITLE}</h2>
        <p className={css.body} data-hello-body="">
          {onThisMac(target) ? copy.setBodyMac(target.name) : copy.setBody(target.name)}
        </p>
        <ul className={css.tips}>
          {copy.TIPS.map((tip) => <li key={tip} data-hello-tip="">{tip}</li>)}
        </ul>
        <div className={css.foot}>
          <button ref={done} type="button" className={overlay.primary} data-hello-action="done" onClick={() => finishSetup()}>
            {copy.DONE}
          </button>
        </div>
      </div>
    </div>
  );
}
