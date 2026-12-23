

import css from './UnreadPart.module.css';

export const UNREAD_SENTENCE = 'Part of this card could not be read; here it is in full.';

export default function UnreadPart({ lines, className }: {
  lines: readonly string[] | undefined;
  /** The card's own class setting `--unread-size` and `--unread-leading` to its help line's, where they differ. */
  className?: string;
}): JSX.Element | null {
  if (lines === undefined || lines.length === 0) return null;
  return (
    <div className={className === undefined ? css.unread : `${css.unread} ${className}`} data-ask-unread={lines.length}>
      <p className={css.lead}>{UNREAD_SENTENCE}</p>
      <p className={css.lines} data-ask-unread-lines="">{lines.join('\n')}</p>
    </div>
  );
}
