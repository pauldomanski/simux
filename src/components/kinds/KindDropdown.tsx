

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { rowHost, type AnswerRowRead } from '../../lib/answers';
import { cardMoreKey } from '../../lib/cardFold';
import { CardFoldScope, useCardMore } from './CardMore';
import NoteBox, { NoteFootContext, type NoteFootSlot } from './NoteBox';
import { sendsEmailNote } from './placement';
import { presenterOf } from './registry';
import { KIND_SLUG_WORDS, type KindSlug } from './slug';
import { useOpensInSight, useSaysItOnce } from './dropdownView';
import css from './KindDropdown.module.css';
import { plainEscape } from '../../lib/keyMap';



export const OWN_NOTE: ReadonlySet<KindSlug> = new Set<KindSlug>(['action', 'question', 'decision', 'sound']);

/** Does the dropdown add the note box at this note's foot? */
export function addsNoteBox(slug: KindSlug, row: AnswerRowRead): boolean {
  return !OWN_NOTE.has(slug) || (slug === 'action' && sendsEmailNote(row));
}

/** The dropdown's id for a row, for the row press's `aria-controls`. */
export function kindDropdownId(rowKey: string): string {
  return `kind-dropdown-${rowKey.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

export default function KindDropdown({ rowKey, slug, row, onClose, children }: {
  rowKey: string;
  slug: KindSlug;
  row: AnswerRowRead;
  onClose: () => void;
  /** What the row draws unfolded today. */
  children: ReactNode;
}): JSX.Element {
  const Presenter = presenterOf(slug);
  const noteBox = addsNoteBox(slug, row);
  /* A card that draws its own act (./NoteRead `NoteAct`) claims the note box for its keys' line; the foot box is drawn
   * only for a card that does not, so the note is never offered twice. */
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback(() => { setClaimed(true); }, []);
  const foot = useMemo<NoteFootSlot | null>(() => (noteBox ? { row, claim } : null), [noteBox, row, claim]);
  const box = useRef<HTMLDivElement>(null);
  useSaysItOnce(box);
  useOpensInSight(box, 'row', rowKey);
  /* The card holds its More row in its own column, unless the dropdown ends it with a note box, which the row stands
   * under. */
  const more = useCardMore(cardMoreKey(rowHost(row), rowKey), box, !(noteBox && !claimed));
  return (
    <div
      ref={box}
      id={kindDropdownId(rowKey)}
      role="region"
      aria-label={`${KIND_SLUG_WORDS[slug]}: ${row.question}`}
      className={css.dropdown}
      data-kind-dropdown={slug}
      data-kind-note-box={noteBox ? '' : undefined}
      onKeyDown={(event) => {
        if (!plainEscape(event.nativeEvent) || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <CardFoldScope fold={more.fold}>
        <NoteFootContext.Provider value={foot}>
          <Presenter slug={slug} where="inline" row={row} note={null} onClose={onClose} doorsSlot={null} today={children} />
        </NoteFootContext.Provider>
        {noteBox && !claimed && <NoteBox row={row} />}
      </CardFoldScope>
      {more.foot}
    </div>
  );
}
