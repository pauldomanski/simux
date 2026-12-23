


import { useCallback, useRef, type MouseEvent } from 'react';

export interface BackdropDismiss {
  onMouseDown: (e: MouseEvent<HTMLElement>) => void;
  onMouseUp: (e: MouseEvent<HTMLElement>) => void;
  onClick: (e: MouseEvent<HTMLElement>) => void;
}

/**
 * The three handlers a dialog's backdrop needs to dismiss honestly.
 *
 * Spread onto the backdrop element, never onto the panel. `close` is called at
 * most once per gesture and only for a press and release that both landed on
 * the backdrop itself.
 */
export function useBackdropDismiss(close: () => void): BackdropDismiss {
  /** Did this gesture START on the backdrop? Down until a press says so. */
  const armed = useRef(false);

  const onMouseDown = useCallback((e: MouseEvent<HTMLElement>) => {
    armed.current = e.target === e.currentTarget;
  }, []);

  /* A release inside the panel disarms whatever the press armed. The panel
   * stops `click` from bubbling but not `mouseup`, so this handler sees the
   * release wherever it landed, which is the only way the second refusal above
   * can be made at all. */
  const onMouseUp = useCallback((e: MouseEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) armed.current = false;
  }, []);

  const onClick = useCallback((e: MouseEvent<HTMLElement>) => {
    const dismissal = armed.current && e.target === e.currentTarget;
    // Consumed either way: an arm may never survive its own gesture and go on
    // to authorise the next one.
    armed.current = false;
    if (dismissal) close();
  }, [close]);

  return { onMouseDown, onMouseUp, onClick };
}
