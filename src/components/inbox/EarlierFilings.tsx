

import { useId, useRef, type ReactNode } from 'react';
import SetGlyph from '../avatar/SetGlyph';
import { useOpensInSight } from '../kinds/dropdownView';
import css from './EarlierFilings.module.css';
import { useTip } from '../../lib/tips';

/** The words, in his register. */
export const EARLIER_WORDS = {
  show: (n: number): string => (n === 1 ? '1 earlier version' : `${n} earlier versions`),
  tip: 'The lane sent this note more than once. This row is the newest.',
} as const;

export default function EarlierFilings({ count, open, onToggle, rowKey, children }: {
  /** How many earlier filings there are. */
  count: number;
  /** Whether they are shown. */
  open: boolean;
  onToggle: () => void;
  /** The row they belong to, for the hooks the tests and the keys read. */
  rowKey: string;
  /** The earlier filings, drawn as rows, newest first. */
  children: ReactNode;
}): JSX.Element | null {
  const listId = useId();
  const tip = useTip();
  if (count <= 0) return null;
  return (
    <div className={css.earlier} data-answer-earlier={rowKey}>
      <button
        type="button"
        className={css.toggle}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-answer-earlier-toggle={rowKey}
        data-tip={tip(EARLIER_WORDS.tip)}
        onClick={(event) => { event.stopPropagation(); onToggle(); }}
      >
        <span className={css.chevron} data-open={open ? '' : undefined} aria-hidden="true">
          <SetGlyph name="compose-chevron" size={12} />
        </span>
        {EARLIER_WORDS.show(count)}
      </button>
      {open && <EarlierList id={listId} rowKey={rowKey}>{children}</EarlierList>}
    </div>
  );
}

/** The earlier rows, brought into sight as they open, the way a dropdown is (kinds/dropdownView). */
function EarlierList({ id, rowKey, children }: { id: string; rowKey: string; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useOpensInSight(box, 'self');
  return (
    <div ref={box} id={id} className={css.list} data-answer-earlier-list={rowKey}>
      {children}
    </div>
  );
}
