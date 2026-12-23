

import { useMemo, useRef, type ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import { rowHost, type AnswerRowRead, type Delivery } from '../../lib/answers';
import { deliveryPath, deliveryTarget } from '../../lib/artifactDelivery';
import { deliveredName } from '../../lib/deliveryDownload';
import { pressDelivery, pressableDelivers, type DeliveryPressStep } from '../../lib/deliveryPress';
import { primaryAction, primaryDeliveryIndex } from '../../lib/primaryAction';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import NoteRead, { DeliveryDoor, NoteDoors, doorWords } from './NoteRead';
import { useDoneWithNote } from './NoteBox';
import { usePictureSrc } from './picture/usePictureSrc';
import type { KindSlug } from './slug';
import css from './HandedInline.module.css';

/** Every word this form puts on screen that is not the note's own. */
export const HANDED_WORDS = {
  done: 'Done',
  doneTip: 'Clear it from your inbox. The note itself stays on the estate.',
  view: (name: string) => `View ${name}`,
  pictureMissed: 'This picture did not open here.',
} as const;

/** View on the note's own file: the note on its lane's stage, as its row used to put it; where the stage cannot take it,
 *  the file's own door. */
function viewWhole(row: AnswerRowRead, index: number, delivers: readonly Delivery[], report: (step: DeliveryPressStep) => void): void {
  const host = rowHost(row);
  if (useStore.getState().openNoteFull({ host, lane: row.lane, file: row.file })) return;
  void pressDelivery(row, index, { delivers, report }).catch(() => undefined);
}

/** THE PICTURE ITSELF, SMALL, read through the picture type's own keeper (./picture/usePictureSrc), so the stage that
 *  View opens draws it at once. A press on it is View. */
function Thumb({ row, item, index, delivers }: {
  row: AnswerRowRead; item: Delivery; index: number; delivers: readonly Delivery[];
}): JSX.Element | null {
  const target = useMemo(() => deliveryTarget(item, '~', rowHost(row)), [item, row]);
  const read = usePictureSrc(target, HANDED_WORDS.pictureMissed);
  if (read.kind !== 'picture') return null;
  const name = (item.label ?? '').trim() || deliveredName(deliveryPath(item) ?? '');
  return (
    <button
      type="button"
      className={css.thumb}
      data-handed-thumb=""
      aria-label={HANDED_WORDS.view(name)}
      onClick={(event) => { event.stopPropagation(); viewWhole(row, index, delivers, () => undefined); }}
    >
      <img src={read.src} alt="" draggable={false} />
    </button>
  );
}

/** DONE: the row's own tick, so the sweep and the filing are the inbox's, carrying what he wrote (./NoteBox). */
function Done({ row }: { row: AnswerRowRead }): JSX.Element {
  const tip = useTip();
  const box = useRef<HTMLDivElement>(null);
  const done = useDoneWithNote();
  const press = (): void => done(() => {
    const tick = box.current?.closest('[data-answer-row]')?.querySelector<HTMLButtonElement>('[data-answer-tick]') ?? null;
    if (tick !== null && tick.getAttribute('aria-pressed') !== 'true') tick.click();
    else useStore.getState().tickAnswerGroup(row.lane, row.file, rowHost(row));
  });
  return (
    <div ref={box} className={css.foot}>
      <button type="button" className={css.done} data-handed-done="" data-tip={tip(HANDED_WORDS.doneTip)}
        onClick={(event) => { event.stopPropagation(); press(); }}>
        <SetGlyph name="state-done" size={12} />
        <span>{HANDED_WORDS.done}</span>
      </button>
    </div>
  );
}

/** Done alone, for a type whose own card stands above it (./page's card under its row). */
export function HandedDone({ row }: { row: AnswerRowRead }): JSX.Element {
  return <div className={css.doneOnly}><Done row={row} /></div>;
}

export default function HandedInline({ row, slug, today }: { row: AnswerRowRead | null; slug: KindSlug; today: ReactNode }): JSX.Element {
  const body = row !== null && typeof row.body === 'string' ? row.body : null;
  const delivers = useMemo(() => (row === null || body === null ? [] : pressableDelivers(row)), [row, body]);
  if (row === null || body === null) return <>{today}</>;
  const files = delivers
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => primaryAction(item) !== null);
  if (files.length === 0) return <>{today}</>;
  const whole = primaryDeliveryIndex(delivers);
  const picture = slug === 'picture' && whole >= 0 ? delivers[whole] ?? null : null;
  return (
    <div className={css.handedRead} data-handed={slug}>
      <NoteRead row={row} kind={slug} doneAttrs={{ 'data-handed-done': '' }}>
        {picture !== null && <Thumb row={row} item={picture} index={whole} delivers={delivers} />}
        <NoteDoors>
          {files.slice(0, 4).map(({ item, index }) => (
            <DeliveryDoor
              key={index}
              row={row}
              item={item}
              index={index}
              delivers={delivers}
              action={doorWords(item)}
              open={index === whole ? (report) => { viewWhole(row, index, delivers, report); } : undefined}
              attrs={{ 'data-handed-file': index === whole ? 'whole' : 'other' }}
            />
          ))}
        </NoteDoors>
      </NoteRead>
    </div>
  );
}
