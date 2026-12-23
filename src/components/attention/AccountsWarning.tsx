


import { useState } from 'react';
import { useStore } from '../../store/useStore';
import { accountsOutOfUsage } from '../../lib/attention';
import { ACCOUNTS_WARNING_SAID } from '../../lib/accountTrouble';
import { pressSeatsTrayDoor, useSeatsTrayOut } from '../../lib/seatsTrayDoor';
import { useTip } from '../../lib/tips';
import css from './AccountsWarning.module.css';

/** What a press on the line does, said for the pointer and the screen reader. */
export const ACCOUNTS_WARNING_DOOR = 'Open usage';

/** What a press on the cross does, said for the pointer and the screen reader. */
export const ACCOUNTS_WARNING_CLEAR = 'Clear this warning';

 
let cleared = false;

/** Forget a clear (also for tests). */
export function resetAccountsWarningClearForTest(): void {
  cleared = false;
}

export default function AccountsWarning(): JSX.Element | null {
  useStore((s) => s.attentionVersion);
  const out = useSeatsTrayOut();
  const tip = useTip();
  const [, redraw] = useState(0);
  if (!accountsOutOfUsage()) {
    cleared = false;
    return null;
  }
  if (cleared) return null;
  return (
    <div className={css.warning} data-accounts-warning="">
      <button
        type="button"
        className={css.press}
        aria-label={`${ACCOUNTS_WARNING_SAID} ${ACCOUNTS_WARNING_DOOR}.`}
        data-tip={tip(ACCOUNTS_WARNING_DOOR)}
        /* The tray's door toggles; this line only ever brings it down, so a press while it is out leaves it out. */
        onClick={() => { if (!out) pressSeatsTrayDoor(); }}
      >
        <span className={css.said} data-accounts-warning-said="">{ACCOUNTS_WARNING_SAID}</span>
      </button>
      <button
        type="button"
        className={css.clear}
        data-accounts-warning-clear=""
        aria-label={ACCOUNTS_WARNING_CLEAR}
        data-tip={tip(ACCOUNTS_WARNING_CLEAR)}
        onClick={() => { cleared = true; redraw((n) => n + 1); }}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M2 2 L10 10 M10 2 L2 10" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
