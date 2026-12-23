/**
 * THE CHIPS IN A SMALL BOX: one for each picture or file he pasted or dropped there (lib/boxAttach), the chat box's own
 * reference chip (RefChip.module.css, which components/chat/ChatComposer draws too): the picture small and square, the
 * name in the chip's mono, a turning ring while it lands, a mark and the reason when it did not, and the ✕ that takes
 * it off. A box may draw chips of its own first in the same row (`lead`: the points on a page, which the page's chat
 * box carries beside his pictures).
 * Never a path on screen.
 */
import type { ReactNode } from 'react';
import type { BoxAttachment } from '../../lib/boxAttach';
import { refusalReason } from '../composer/AttachmentTray';
import { useTip } from '../../lib/tips';
import { FlowSpinner } from './TurnFlow';
import chip from './RefChip.module.css';

export function AttachChips({ items, onRemove, className, lead = null }: {
  items: readonly BoxAttachment[];
  onRemove: (id: number) => void;
  /** The box's own placement of the row. */
  className?: string;
  /** Chips of the box's own drawn first in the same row (the points on a page, components/media/PagePoints), or null. */
  lead?: ReactNode;
}): JSX.Element | null {
  const tip = useTip();
  if (items.length === 0 && lead === null) return null;
  return (
    <div className={`${chip.refs} ${className ?? ''}`} data-box-chips="">
      {lead}
      {items.map((item) => (
        <span
          key={item.id}
          className={item.state === 'failed' ? `${chip.refChip} ${chip.refChipFailed}` : chip.refChip}
          data-attachment-card=""
          data-attachment-state={item.state === 'landing' ? 'working' : item.state}
          data-attachment-picture={item.picture ? '' : undefined}
          data-tip={tip(item.state === 'failed' ? item.why : null)}
        >
          {item.thumb !== null && <img className={chip.refChipThumb} data-attachment-thumb="" src={item.thumb} alt="" />}
          {item.state === 'landing' && <FlowSpinner />}
          {item.state === 'failed' && <span className={chip.refChipWarn} aria-hidden="true">!</span>}
          <span className={chip.refChipLabel} data-attachment-label="">{item.label}</span>
          {item.state === 'failed' && <span className={chip.refChipWhy}>{refusalReason(item.why)}</span>}
          <button
            type="button"
            className={chip.refChipDrop}
            aria-label={`Remove ${item.label}`}
            data-attachment-remove=""
            onClick={() => onRemove(item.id)}
          >
            ✕
          </button>
        </span>
      ))}
    </div>
  );
}
