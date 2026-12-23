


/** How long a first e stays armed. The one named constant; tests/inboxKeyArm.test.tsx holds it. */
export const KEY_E_ARM_MS = 4000;
/** The one quiet line an armed row shows. */
export const KEY_E_ARM_WORDS = 'Press e again to file this note';

export interface KeyArm {
  /** A press of e on this row: `arm` when it was only armed, `file` when it is the second press in time. */
  press(id: string): 'arm' | 'file';
  /** Silent disarm; files nothing. */
  disarm(): void;
  armedId(): string | null;
}

/** `onArm` and `onDisarm` paint and unpaint the row; `now` is injectable for tests.
 *
 *  `shows` answers whether the row STILL SHOWS it is armed. The look is drawn on the row's
 *  own node by hand (`paintKeyArm`), outside React, so a list that puts a new node in the
 *  row's place (a poll that lists the note again somewhere else) loses the look while this
 *  clock still runs. A second e files only a row that shows it is armed; on a row that
 *  does not, the press is a first press again. */
export function createKeyArm(hooks: {
  onArm(id: string): void;
  onDisarm(id: string): void;
  shows?(id: string): boolean;
  now?: () => number;
}): KeyArm {
  const now = hooks.now ?? (() => Date.now());
  let armed: { id: string; at: number; timer: ReturnType<typeof setTimeout> } | null = null;
  const disarm = (): void => {
    if (!armed) return;
    const { id, timer } = armed;
    armed = null;
    clearTimeout(timer);
    hooks.onDisarm(id);
  };
  return {
    press(id) {
      if (armed && armed.id === id && now() - armed.at <= KEY_E_ARM_MS && (hooks.shows?.(id) ?? true)) {
        disarm();
        return 'file';
      }
      disarm();
      armed = { id, at: now(), timer: setTimeout(disarm, KEY_E_ARM_MS) };
      hooks.onArm(id);
      return 'arm';
    },
    disarm,
    armedId: () => armed?.id ?? null,
  };
}

/** The row's look while armed: an attribute the stylesheet reads (the tick takes its
 *  hover look) and one quiet polite line. The line is added empty and filled a tick
 *  later, because a live region announces a change, not its first appearance. */
export function paintKeyArm(row: HTMLElement): void {
  row.setAttribute('data-key-armed', '');
  const line = row.ownerDocument.createElement('span');
  line.setAttribute('data-key-armed-line', '');
  line.setAttribute('role', 'status');
  line.setAttribute('aria-live', 'polite');
  row.appendChild(line);
  setTimeout(() => { if (line.isConnected) line.textContent = KEY_E_ARM_WORDS; }, 0);
}

/** Does this row show it is armed: the attribute and its line, both on the node itself. */
export function keyArmShown(row: HTMLElement): boolean {
  return row.hasAttribute('data-key-armed') && row.querySelector(':scope > [data-key-armed-line]') !== null;
}

export function unpaintKeyArm(row: HTMLElement): void {
  row.removeAttribute('data-key-armed');
  row.querySelectorAll(':scope > [data-key-armed-line]').forEach((line) => line.remove());
}
