

import { rowHost, type AnswerRowRead, type Delivery } from '../../lib/answers';
import {
  keptFileTitle, keptId, keptKindOf, keptKindOfDelivery, keptNoteTitle, keptPageOf, type KeepSpec, type KeptRef,
} from '../../lib/laneSaved';
import { deliveryTarget } from '../../lib/artifactDelivery';
import { addressPageItem, stageAddressDoor } from '../../lib/stagePage';
import { useStore } from '../../store/useStore';
import { handedPageRead } from './page/pageDoc';

export function cardKeepOf(row: AnswerRowRead): KeepSpec {
  const host = rowHost(row);
  const address = stageAddressDoor(row);
  const ref: KeptRef = address === null
    ? { kind: 'note', host, lane: row.lane, file: row.file, as: 'card' }
    : { kind: 'page', host, lane: row.lane, file: row.file, page: keptPageOf(addressPageItem(address.address, address.label)) };
  return {
    host,
    lane: row.lane,
    id: keptId(ref),
    thing: () => {
      const now = useStore.getState().answers;
      const live = now.kind === 'read'
        ? now.rows.find((r) => r.file === row.file && r.lane === row.lane && rowHost(r) === host) ?? row
        : row;
      const kind = address === null
        ? keptKindOf(live, 'card', { reads: handedPageRead(live) })
        : keptKindOf(live, 'page', { address: true });
      return { kind, title: keptNoteTitle(live, kind), ref };
    },
  };
}



export function fileKeepOf(row: AnswerRowRead, item: Delivery): KeepSpec | null {
  const host = rowHost(row);
  const location = deliveryTarget(item, '~', host);
  if (location === null) return null;
  const ref: KeptRef = { kind: 'doc', location };
  return {
    host,
    lane: row.lane,
    id: keptId(ref),
    thing: () => {
      const kind = keptKindOfDelivery(item);
      return { kind, title: keptFileTitle(item, kind), ref };
    },
  };
}
