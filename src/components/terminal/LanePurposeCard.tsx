

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import type { LanePurpose } from '../../lib/lanePurpose';
import css from './LanePurposeCard.module.css';

/** The card's words that are not the lane's own. */
export const PURPOSE_WORDS = {
  edit: 'Edit name and description',
  label: (name: string): string => `What ${name} is for`,
  key: 'What this lane is for',
} as const;

const CARD_WIDTH = 420;
const CARD_GAP = 8;
const CARD_EDGE = 16;

interface Place { top: number; left: number; width: number }

/** WHERE THE CARD STANDS: its left edge on the name's, its top under the name's whole block (the name and the line under
 *  it, the header's `data-lane-identity`), so it covers nothing of the header. */
function placeUnder(anchor: HTMLElement | null): Place | null {
  if (anchor === null) return null;
  const name = anchor.getBoundingClientRect();
  const block = (anchor.closest('[data-lane-identity]') ?? anchor.parentElement ?? anchor).getBoundingClientRect();
  const left = Math.max(CARD_EDGE, Math.round(name.left));
  return {
    top: Math.round(Math.max(name.bottom, block.bottom) + CARD_GAP),
    left,
    width: Math.max(0, Math.min(CARD_WIDTH, window.innerWidth - left - CARD_EDGE)),
  };
}

export default function LanePurposeCard({ purpose, lane, anchorRef, onClose, onEdit }: {
  purpose: LanePurpose;
  lane: string;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onEdit: () => void;
}): JSX.Element {
  const card = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<Place | null>(() => placeUnder(anchorRef.current));
  useLayoutEffect(() => {
    const measure = (): void => setPlace(placeUnder(anchorRef.current));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [anchorRef]);
  const close = useCallback((): void => {
    onClose();
    anchorRef.current?.focus({ preventScroll: true });
  }, [onClose, anchorRef]);
  const backdrop = useBackdropDismiss(close);
  useEffect(() => armEscapeLayer(() => close()), [close]);
  /* The keyboard goes to the card as it opens, so Escape answers at once and a screen reader reads it; Tab reaches the
   * one key. */
  useEffect(() => { card.current?.focus({ preventScroll: true }); }, []);
  const style = place === null ? { visibility: 'hidden' as const, top: 0, left: 0, width: CARD_WIDTH } : place;
  return createPortal(
    <div className={css.backdrop} data-lane-purpose-backdrop="" {...backdrop}>
      <div
        ref={card}
        className={css.card}
        role="dialog"
        aria-label={PURPOSE_WORDS.label(purpose.name)}
        tabIndex={-1}
        data-lane-purpose-card={lane}
        style={style}
      >
        <span className={css.title} data-lane-purpose-title="">{PURPOSE_WORDS.label(purpose.name)}</span>
        <p className={css.paragraph} data-lane-purpose-paragraph="">{purpose.paragraph}</p>
        <button
          type="button"
          className={css.edit}
          data-lane-purpose-edit=""
          onClick={() => {
            onClose();
            onEdit();
          }}
        >
          {PURPOSE_WORDS.edit}
        </button>
      </div>
    </div>,
    document.body,
  );
}
