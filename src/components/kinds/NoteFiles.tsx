

import { useMemo, useState } from 'react';
import { rowHost, type AnswerRowRead, type Delivery } from '../../lib/answers';
import { deliveryPath } from '../../lib/artifactDelivery';
import { pressDelivery, pressDeliveryDoor, pressableDelivers, type DeliveryPressStep } from '../../lib/deliveryPress';
import { deliveredName } from '../../lib/deliveryDownload';
import { primaryAction } from '../../lib/primaryAction';
import DocActions from './DocActions';
import { cardKeepOf } from './cardKeep';
import css from './NoteFiles.module.css';

/** WHAT A DOOR'S PRESS CAME TO, as the pair says it: nothing while it works and nothing when it simply opened; where
 *  the copy landed after a Download; what stopped it, in the door's own sentence, after a fault. Pure. */
export function doorSaid(step: DeliveryPressStep, door: 'view' | 'download'): { tone: 'done' | 'fault'; text: string } | null {
  if (step.kind === 'working') return null;
  if (step.said.tone === 'fault') return { tone: 'fault', text: step.said.text };
  return door === 'download' ? { tone: 'done', text: step.said.text } : null;
}



function DocLine({ row, item, index, delivers, route }: {
  row: AnswerRowRead; item: Delivery; index: number; delivers: readonly Delivery[]; route: string;
}): JSX.Element {
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const [said, setSaid] = useState<{ tone: 'done' | 'fault'; text: string } | null>(null);
  const path = deliveryPath(item);
  const name = (item.label ?? '').trim() || deliveredName(path ?? item.href ?? '');
  const report = (door: 'view' | 'download') => (step: DeliveryPressStep): void => {
    setBusy(step.kind === 'working' ? door : null);
    setSaid(doorSaid(step, door));
  };
  const view = (): void => {
    setSaid(null);
    void pressDelivery(row, index, { delivers, report: report('view') }).catch(() => setBusy(null));
  };
  const download = path === null ? undefined : (): void => {
    setSaid(null);
    void pressDeliveryDoor('download', item, rowHost(row), { report: report('download') }).catch(() => setBusy(null));
  };
  const keep = useMemo(() => cardKeepOf(row), [row.lane, row.file, row.host]);
  const web = route === 'browser' && typeof item.href === 'string' && item.href !== '';
  return (
    <div className={css.docLine} data-action-door={route}>
      <span className={css.docMark} aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14">
          <path d="M4 1.75h5.25L12.5 5v9.25H4z M9 1.75V5.25h3.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      </span>
      <span className={css.docName} data-action-door-name="">{name}</span>
      {web
        ? <DocActions href={item.href!} name={name} tone="quiet" size="sm" />
        : <DocActions onOpen={view} onDownload={download} name={name} busy={busy} said={said} tone="quiet" size="sm" keep={keep} />}
    </div>
  );
}

/** The documents the note hands over, each on its own line under the sentence. Deliveries the email carries are drawn
 *  as its attachments, never again here. */
export function NoteFiles({ row, skip, skipItem, limit = 3 }: {
  row: AnswerRowRead; skip?: ReadonlySet<string>;
  /** A delivery already drawn elsewhere on the card (the question sheet's own door tile): left out here. */
  skipItem?: Delivery | null; limit?: number;
}): JSX.Element | null {
  const delivers = useMemo(() => pressableDelivers(row), [row]);
  const doors = delivers
    .map((item, index) => ({ item, index, press: primaryAction(item) }))
    .filter((door): door is { item: Delivery; index: number; press: NonNullable<ReturnType<typeof primaryAction>> } =>
      door.press !== null && skip?.has(deliveryPath(door.item) ?? '') !== true
      && !(skipItem != null && deliveryPath(door.item) === deliveryPath(skipItem) && door.item.href === skipItem.href
        && door.item.label === skipItem.label))
    .slice(0, limit);
  if (doors.length === 0) return null;
  return (
    <div className={css.doors} data-action-doors="">
      {doors.map(({ item, index, press }) => (
        <DocLine key={index} row={row} item={item} index={index} delivers={delivers} route={press.route} />
      ))}
    </div>
  );
}
