

import { useState } from 'react';
import type { ReplyAttachment } from '../../../lib/askMemory';
import { uploadPercent } from '../../../lib/uploadProgress';
import { useTip } from '../../../lib/tips';
import { chipName, isPictureName, replyPictureOf } from './replyPictures';
import css from './ReplyLook.module.css';

export const CHIP_WORDS = {
  sent: 'Sent',
  notSent: 'Not sent',
  retry: 'Try again',
  remove: (name: string) => `Remove ${name}`,
  uploading: 'Uploading picture',
} as const;

export function Cross(): JSX.Element {
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
      <path d="M1.5 1.5 6.5 6.5M6.5 1.5 1.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function Tick(): JSX.Element {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2.2 5.3 4.1 7.1 7.9 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The picture's own pixels, or a quiet tile when there are none to draw (a file, or a picture this run never held). */
export function Thumb({ src, name, className }: { src: string | null; name: string; className: string }): JSX.Element {
  const [broken, setBroken] = useState(false);
  const picture = src !== null && !broken;
  return (
    <span className={className} data-reply-thumb={picture ? 'picture' : 'tile'}>
      {picture
        ? <img src={src} alt="" draggable={false} onError={() => setBroken(true)} />
        : (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            {isPictureName(name)
              ? <path d="M2.5 3.5h11v9h-11z M2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5 M10.5 6.2a.9.9 0 1 0 0-.01" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
              : <path d="M4 1.75h5.25L12.5 5v9.25H4z M9 1.75V5.25h3.5" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />}
          </svg>
        )}
    </span>
  );
}

function Chip({ item, locked, onRemove, onRetry }: {
  item: ReplyAttachment;
  locked: boolean;
  onRemove: (id: number) => void;
  onRetry: ((id: number) => void) | undefined;
}): JSX.Element {
  const tip = useTip();
  const name = chipName(item.name);
  const src = replyPictureOf(item.id);
  const percent = item.state === 'uploading' ? uploadPercent(item.sent, item.total) : null;
  const state = item.state === 'uploading'
    ? (
      <span className={css.chipBar} role="progressbar" aria-label={CHIP_WORDS.uploading} aria-valuemin={0}
        aria-valuemax={100} aria-valuenow={percent ?? undefined} data-reply-chip-bar="">
        <span className={percent === null ? css.chipBarWait : css.chipBarFill}
          style={percent === null ? undefined : { width: `${percent}%` }} />
      </span>
    )
    : item.state === 'uploaded'
      ? <span className={css.chipSent} data-reply-chip-state="sent"><Tick />{CHIP_WORDS.sent}</span>
      : (
        <span className={css.chipRefused} data-reply-chip-state="not-sent">
          <span data-tip={tip(item.failure ?? null)}>{CHIP_WORDS.notSent}</span>
          {onRetry !== undefined && (
            <button type="button" className={css.chipRetry} data-reply-chip-retry="" disabled={locked}
              onClick={(event) => { event.stopPropagation(); onRetry(item.id); }}>
              {CHIP_WORDS.retry}
            </button>
          )}
        </span>
      );
  return (
    <div className={css.chipA} data-reply-attachment={item.state} data-reply-chip="">
      <Thumb src={src} name={item.name} className={css.thumbA} />
      <span className={css.chipText}>
        <span className={css.chipName} data-tip={tip(item.name)}>{name}</span>
        {state}
      </span>
      <button type="button" className={css.chipRemove} data-reply-chip-remove="" disabled={locked}
        aria-label={CHIP_WORDS.remove(name)} data-tip={tip(CHIP_WORDS.remove(name))}
        onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}>
        <Cross />
      </button>
    </div>
  );
}

export default function ReplyChips({ items, locked, onRemove, onRetry }: {
  items: readonly ReplyAttachment[];
  locked: boolean;
  onRemove: (id: number) => void;
  onRetry: ((id: number) => void) | undefined;
}): JSX.Element {
  return (
    <div className={css.chipsA} data-reply-attachments="" data-cardfoot="" aria-live="polite">
      {items.map((item) => (
        <Chip key={item.id} item={item} locked={locked} onRemove={onRemove} onRetry={onRetry} />
      ))}
    </div>
  );
}
