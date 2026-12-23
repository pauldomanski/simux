

import { useCallback, useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import { answerAsk } from '../../../lib/ask';
import { EvalKeys } from '../../prototype/PrototypeKey';
import type { KindProps } from '../types';
import css from './Pair.module.css';

/** Is this note a round of pairs and nothing else? Only then is it drawn as the pair's own round; a form that mixes
 *  pairs with other things to answer keeps the eval screen's look, which draws every kind of question. */
export function isPairRound(body: unknown): boolean {
  if (typeof body !== 'string') return false;
  const form = answerAsk(body);
  return form !== null && form.questions.length > 0 && form.questions.every((question) => question.kind === 'pair');
}

/** THE KEY A PRESS ON A SHEET STANDS FOR, or null when the press is not a pick: a press on a control of its own (a
 *  key, the retry, a field, a link), a press while words are selected (he is copying, not choosing), or a key that
 *  cannot be pressed (the round is answered or on its way). Read off the screen's own attributes, so the pick goes
 *  through the screen's own key and nothing here holds a verdict. */
export function sheetPick(target: Element, root: Element): HTMLButtonElement | null {
  const side = target.closest('[data-eval-pair-side]');
  if (side === null || !root.contains(side)) return null;
  if (target.closest('button, a, input, textarea, select, [contenteditable="true"]') !== null) return null;
  const selected = typeof window.getSelection === 'function' ? window.getSelection()?.toString() ?? '' : '';
  if (selected.trim() !== '') return null;
  const letter = side.getAttribute('data-eval-pair-side');
  if (letter !== 'A' && letter !== 'B') return null;
  const key = root.querySelector<HTMLButtonElement>(`[data-eval-word="${letter}"]`);
  return key === null || key.disabled ? null : key;
}

export default function PairPresenter({ where, row, note, doorsSlot, today }: KindProps): JSX.Element {
  const body = row?.body;
  const round = useMemo(() => where === 'stage' && isPairRound(body), [where, body]);
  const onClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const key = sheetPick(event.target as Element, event.currentTarget);
    if (key !== null) key.click();
  }, []);
  /* ONE ELEMENT, WHATEVER IT DRAWS: a row that arrives after the stage opened turns the look on without remounting the
   * screen under it, so nothing he has picked or typed is lost. */
  return (
    <div
      className={round ? css.round : css.plain}
      data-kind-pair={round ? 'round' : 'plain'}
      onClick={round ? onClick : undefined}
    >
      {today}
      {/* PROTOTYPE THIS (lib/prototypeThis): Prototype A and Prototype B in the sheet's head, for the pair in front. */}
      {where === 'stage' && <EvalKeys row={row} note={note} doorsSlot={doorsSlot} />}
    </div>
  );
}
