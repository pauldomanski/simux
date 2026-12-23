/* WHERE ASSISTANT'S CHAT STANDS: ON THE RIGHT SIDE, LIKE ANY LANE'S CHAT (the folding inbox page draws it there; the SIMUX lead,
 * 13 Nov 2026, 23:0xZ, on that page: "when Assistant is pressed, her chat opens on the RIGHT side like any lane's chat ... not
 * as the floating sheet over the rail and column"). Her row stays at the foot of the left side (components/rail/AssistantCorner).
 *
 * The right side, the console (components/terminal/Console), lends its place for her chat while her chat is open, over
 * the lane's own view, which stays mounted under it exactly as it was; her chat (components/rail/AssistantChat) draws itself
 * into that place. A window with no console to lend one (a page or a browser of its own) keeps her floating sheet.
 *
 * The one memory, read with useSyncExternalStore as lib/protoStage's slots are. ALL MACS: a DOM node handed over; no
 * platform feature. */
import { useSyncExternalStore } from 'react';

let side: HTMLElement | null = null;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The console lends the place on the right her chat draws itself in (a ref callback: null when it goes). */
export function lendAssistantSide(el: HTMLElement | null): void {
  if (el === side) return;
  side = el;
  for (const listen of [...listeners]) listen();
}

/** The place on the right her chat draws itself in, or null while no console lends one. */
export function assistantSide(): HTMLElement | null {
  return side;
}

/** {@link assistantSide}, kept current. */
export function useAssistantSide(): HTMLElement | null {
  return useSyncExternalStore(subscribe, assistantSide, assistantSide);
}
