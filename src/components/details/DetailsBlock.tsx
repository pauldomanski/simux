

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
/* The pasteboard writer alone, never lib/clipboard: that one reads the terminal's selection and so imports the terminal
 * pane, which draws the chat this block is drawn in. */
import { writeClipboard } from '../../lib/pasteboard';
import { reportFailure } from '../../lib/alert';
import { plainCopy, type DetailRow } from '../../lib/detailsBlock';
import { useTip } from '../../lib/tips';
import css from './DetailsBlock.module.css';

export const DETAILS_WORDS = {
  /** The hint in a line's mark while the pointer is over it. */
  copy: 'Copy',
  /** The mark once a value, or the whole message, went to the pasteboard. */
  copied: 'Copied',
  /** The key under a lane's message that copies all of it. */
  copyMessage: 'Copy message',
  /** A line as a screen reader names it: "Account number, 0000000000", or the value alone. */
  row: (row: DetailRow) => (row.label === null ? row.value : `${row.label}, ${row.value}`),
  /** The block, for a screen reader. */
  block: (n: number) => `Details, ${n} ${n === 1 ? 'line' : 'lines'} to copy`,
  copyFailed: 'Could not copy that.',
} as const;

/** How long the Copied mark stays: the phone's own second and a half. */
export const COPIED_MS = 1_500;
/** How long a press is held before it copies the whole message. */
export const HOLD_MS = 500;
/** How far the pointer may drift during a hold before it reads as a drag, a selection, not a hold. */
const HOLD_SLOP_PX = 6;

/** A mark that stands for COPIED_MS after each copy, a second copy starting the time again. */
function useCopied(): [number | null, (which: number) => void] {
  const [shown, setShown] = useState<{ which: number; n: number } | null>(null);
  useEffect(() => {
    if (shown === null) return undefined;
    const timer = window.setTimeout(() => setShown(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  const show = useCallback((which: number) => setShown((was) => ({ which, n: (was?.n ?? 0) + 1 })), []);
  return [shown?.which ?? null, show];
}

/** Two sheets, the copy mark. Also the copy mark on an action card's detail rows (components/kinds/action). */
export function CopyGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"
      strokeLinejoin="round" aria-hidden="true">
      <rect x="3.9" y="3.9" width="6.6" height="6.6" rx="1.4" />
      <path d="M8.1 2.4V2.3a.9.9 0 0 0-.9-.9H2.3a.9.9 0 0 0-.9.9v4.9a.9.9 0 0 0 .9.9h.1" />
    </svg>
  );
}

/** The tick that stands for Copied, here and on an action card's detail rows. */
export function TickGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.3l2.3 2.3 4.7-5" />
    </svg>
  );
}

/** THE BLOCK: one line per row, its label over its value, a press copying the value. */
export default function DetailsBlock({ rows }: { rows: readonly DetailRow[] }): JSX.Element {
  const [copied, showCopied] = useCopied();
  const copy = (which: number, value: string): void => {
    writeClipboard(value).then(() => showCopied(which), () => reportFailure(DETAILS_WORDS.copyFailed));
  };
  return (
    <div className={css.block} role="group" aria-label={DETAILS_WORDS.block(rows.length)} data-details="">
      {rows.map((row, i) => (
        <button
          key={i}
          type="button"
          className={css.row}
          data-details-row={i}
          data-details-copied={copied === i ? '' : undefined}
          aria-label={DETAILS_WORDS.row(row)}
          onClick={(event) => { event.stopPropagation(); copy(i, row.value); }}
        >
          {row.label !== null && <span className={css.label} data-details-label="">{row.label}</span>}
          <span className={css.value} data-details-value="">{row.value}</span>
          <span className={css.mark} aria-hidden="true">
            {copied === i ? <><TickGlyph />{DETAILS_WORDS.copied}</> : <><CopyGlyph />{DETAILS_WORDS.copy}</>}
          </span>
        </button>
      ))}
      <span className={css.spoken} role="status">{copied !== null ? DETAILS_WORDS.copied : ''}</span>
    </div>
  );
}

/**
 * A LANE'S MESSAGE THAT COPIES WHOLE: a press held on its words, or its one quiet key. `text` is the message as the lane
 * wrote it; what goes to the pasteboard is its plain copy (each details block as "Label: value" lines, no fence). A press
 * that starts on a key, a door or a line of a block is that control's own, never a hold.
 *
 * IT IS THE MESSAGE'S OWN ELEMENT, NEVER A BOX AROUND IT: `className` and the `data-` names are the row's own (the chat's
 * `sayRow`), so the chat's rhythm between two messages, read off their being neighbours, stays exactly as it was. The key
 * and the spoken word stand out of the row's flow.
 */
export function CopyMessage({ text, className, children, ...data }: {
  text: string;
  className?: string;
  children: ReactNode;
} & { [name: `data-${string}`]: string | undefined }): JSX.Element {
  const [copied, showCopied] = useCopied();
  const tip = useTip();
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const copyAll = useCallback(() => {
    writeClipboard(plainCopy(text)).then(() => showCopied(0), () => reportFailure(DETAILS_WORDS.copyFailed));
  }, [text, showCopied]);
  const letGo = useCallback(() => {
    if (hold.current !== null) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest('button, a, input, textarea, [role="button"]') !== null) return;
    letGo();
    const timer = window.setTimeout(() => {
      hold.current = null;
      /* A hold that became a selection of his is his: he is choosing words, not the message. */
      if ((window.getSelection?.()?.toString() ?? '') !== '') return;
      copyAll();
    }, HOLD_MS);
    hold.current = { timer, x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const at = hold.current;
    if (at !== null && Math.hypot(event.clientX - at.x, event.clientY - at.y) > HOLD_SLOP_PX) letGo();
  };
  return (
    <div
      {...data}
      className={className === undefined ? css.message : `${className} ${css.message}`}
      data-details-message=""
      data-details-copied={copied !== null ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onPointerLeave={letGo}
    >
      {children}
      <button
        type="button"
        className={css.copyMessage}
        data-details-copy-message={copied !== null ? 'copied' : ''}
        aria-label={copied !== null ? DETAILS_WORDS.copied : DETAILS_WORDS.copyMessage}
        data-tip={tip(copied !== null ? DETAILS_WORDS.copied : DETAILS_WORDS.copyMessage)}
        onClick={(event) => { event.stopPropagation(); copyAll(); }}
      >
        {copied !== null ? <TickGlyph /> : <CopyGlyph />}
      </button>
      <span className={css.spoken} role="status">{copied !== null ? DETAILS_WORDS.copied : ''}</span>
    </div>
  );
}
