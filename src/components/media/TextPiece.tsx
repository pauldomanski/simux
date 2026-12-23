

import { useEffect, useState } from 'react';
import type { MediaItem } from '../../lib/media';
import { ASK_SENTENCES } from '../../lib/askWords';
import { readPiece, type PieceRead } from '../../lib/textPiece';
import css from './TextPiece.module.css';

/** `loading` until the door has answered. */
type Held = PieceRead | { state: 'loading' };

/** Read one piece by its address, again whenever the address changes. A null
 *  address is a piece with nothing to ask yet, and it stays loading. */
function usePiece(address: string | undefined): Held {
  const [held, setHeld] = useState<{ address: string; read: PieceRead } | null>(null);
  useEffect(() => {
    if (address === undefined) return undefined;
    let live = true;
    void readPiece(address).then((read) => { if (live) setHeld({ address, read }); });
    return () => { live = false; };
  }, [address]);
  if (address === undefined || held === null || held.address !== address) return { state: 'loading' };
  return held.read;
}

export default function TextPiece({ item, frame = 'card' }: {
  item: MediaItem;
  /** `card` sits in a gallery tile; `fill` fills a hero the caller has sized. */
  frame?: 'card' | 'fill';
}): JSX.Element {
  const read = usePiece(item.error === undefined ? item.src : undefined);
  const outer = `${css.frame} ${frame === 'fill' ? css.frameFill : ''}`;
  if (item.error !== undefined || read.state === 'failed') {
    return (
      <div className={outer} data-text-frame="">
        <span className={css.refusal} data-media-refusal="" data-text-failed="">
          {item.error ?? ASK_SENTENCES.textUnread}
        </span>
      </div>
    );
  }
  if (read.state === 'loading') {
    /* A STEADY FRAME WITH NO WORDS while the door answers. */
    return <div className={`${outer} ${css.frameLoading}`} data-text-frame="" data-text-loading="" aria-busy="true" />;
  }
  return (
    <div className={outer} data-text-frame="">
      {/* THE BLOCK CAN BE FOCUSED, so a piece taller than its tile scrolls from
          the keyboard; it can be selected and copied. The caption is its name. */}
      <div className={css.block} data-text-piece="" role="region" aria-label={item.alt} tabIndex={0}>
        {read.text}
      </div>
    </div>
  );
}
