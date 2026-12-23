


import type { JSX } from 'react';
import { lineWords, restartToUpdate, useAppUpdate } from '../../lib/appUpdate';
import css from './AppUpdateLine.module.css';

export function AppUpdateLine(): JSX.Element | null {
  const state = useAppUpdate();
  const line = lineWords(state);
  if (line === null) return null;
  const failed = state.failedStep === 'restart';
  return (
    <div className={css.line} role="status" aria-live="polite" data-app-update-line={state.phase} data-app-update-failed={failed ? '' : undefined}>
      <span className={css.dot} data-tone={failed ? 'failed' : state.phase} aria-hidden="true" />
      <span className={css.words} data-app-update-words="">{line.words}</span>
      {line.press !== null && (
        <button
          type="button"
          className={css.press}
          data-app-update-press=""
          onClick={() => void restartToUpdate()}
        >
          {line.press}
        </button>
      )}
    </div>
  );
}
