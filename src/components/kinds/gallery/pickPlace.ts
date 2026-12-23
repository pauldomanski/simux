

import { useSyncExternalStore } from 'react';

/** The place, and the id of the row it stands under (lib/answers `rowId`). */
export interface PickPlace {
  id: string;
  node: HTMLElement;
}

let place: PickPlace | null = null;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The place as it stands, or none. */
export function pickPlace(): PickPlace | null {
  return place;
}

/** The panel lends its place under a row, or takes it back (null). The same place again tells nobody. */
export function lendPickPlace(next: PickPlace | null): void {
  if (next === place) return;
  if (next !== null && place !== null && next.id === place.id && next.node === place.node) return;
  place = next;
  for (const listen of Array.from(listeners)) listen();
}

/** The place under this row, kept current, or null while there is none under it. */
export function usePickPlace(id: string | null): HTMLElement | null {
  const now = useSyncExternalStore(subscribe, pickPlace, pickPlace);
  return id !== null && now !== null && now.id === id ? now.node : null;
}
