

import { useEffect, useState } from 'react';
import css from './HtmlPage.module.css';

/** Seconds the line says only that the page is opening; past it, it adds the wait's age. */
export const LOADING_AGE_AFTER_S = 4;

/** The line's words for a wait of this many seconds. */
export function loadingWords(words: string, seconds: number): string {
  return seconds < LOADING_AGE_AFTER_S ? words : `${words}, still loading (${seconds} s)`;
}

/** `announce` false where an element around it already says the wait to a screen reader (the stage's Opening). */
export function PageLoadingLine({ words, overlay = false, announce = true }: { words: string; overlay?: boolean; announce?: boolean }): JSX.Element {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const began = Date.now();
    const timer = window.setInterval(() => { setSeconds(Math.floor((Date.now() - began) / 1000)); }, 1000);
    return () => { window.clearInterval(timer); };
  }, []);
  return (
    <p
      role={announce ? 'status' : undefined}
      className={overlay ? css.loadingOverlay : css.loadingLine}
      data-page-loading=""
      data-page-loading-age={String(seconds)}
    >
      {loadingWords(words, seconds)}
    </p>
  );
}
