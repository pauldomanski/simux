

import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../lib/copyText';
import { countCopyLine } from '../../lib/estateRunning';
import css from './RunningCount.module.css';

const SAID_MS = 1000;

export function RunningCount({ count, line, className, attrs, label = 'Copy agent count', copyLine }: {
  count: number;
  line: string;
  className: string;
  /** The marks this key wears in place of the running tray's own. */
  attrs?: Readonly<Record<`data-${string}`, string>>;
  /** What a reader hears. The tray's is the default. */
  label?: string;
  /** The line this key copies, for the moment of the press. The tray's ("N agents working, ...") is the default. */
  copyLine?: (now: number) => string;
}): JSX.Element {
  const [said, setSaid] = useState<'copied' | 'refused' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const timer = window.setTimeout(() => setSaid(null), SAID_MS);
    return () => window.clearTimeout(timer);
  }, [said]);
  const press = (): void => {
    const now = Date.now();
    copyText(copyLine ? copyLine(now) : countCopyLine(count, now), button.current).then(
      () => setSaid('copied'),
      () => setSaid('refused'),
    );
  };
  return (
    <button
      ref={button}
      type="button"
      className={`${css.copy} ${className}`}
      {...(attrs ?? { 'data-estate-headline': 'running', 'data-estate-running-copy': '' })}
      aria-label={label}
      onClick={press}
    >
      {said === 'copied' ? 'Copied' : said === 'refused' ? 'Could not copy' : line}
    </button>
  );
}
