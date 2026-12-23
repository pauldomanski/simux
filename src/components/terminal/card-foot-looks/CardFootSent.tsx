

import type { HTMLAttributes } from 'react';
import { sastClock } from './cardFootLook';
import css from './CardFoot.module.css';

export const CARD_FOOT_WORDS = {
  sent: 'Sent',
} as const;

type DataAttrs = Record<`data-${string}`, string | undefined>;

function Check(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2.2 5.3 4.1 7.1 7.9 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
        strokeLinejoin="round" />
    </svg>
  );
}

export default function CardFootSent({ words, at, pending = false, attrs, className }: {
   
  words: string;
  /** When it was first seen sent here, or null for a card answered before this run. */
  at: number | null;
  /** Still on its way: no Sent and no time yet (the card's own line under it says how it goes). */
  pending?: boolean;
  attrs?: DataAttrs & Pick<HTMLAttributes<HTMLElement>, 'role'>;
  className?: string;
}): JSX.Element {
  return (
    <div className={`${css.sentRow} ${className ?? ''}`} data-cardfoot-sent="" role="status" {...attrs}>
      <span className={css.check}><Check /></span>
      <span className={css.sentWords}>{words}</span>
      {!pending && <span className={css.sentTime}>{at === null ? CARD_FOOT_WORDS.sent : sastClock(at)}</span>}
    </div>
  );
}
