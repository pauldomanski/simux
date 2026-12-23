


import { useEffect, useRef, type RefObject } from 'react';
import { lastKeyboardHolder } from './focusReturn';

/** What the platform will hand the keyboard. Kept as a selector rather than a
 *  tag list because `[tabindex]` is how this app makes its drop tiles and rows
 *  focusable, and a list of tags would miss every one of them. */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(',');

/** Where TerminalPane parks an unmounted terminal. It is in the document, so
 *  `isConnected` says nothing useful about it; focus restored into it would go
 *  to a terminal the operator cannot see. */
const PARKED = '#dmux-parked';

/** Every element inside `root` that can take focus, in document order.
 *
 *  Deliberately free of layout questions — no `offsetParent`, no
 *  `getBoundingClientRect`. Those answer nothing in jsdom, which would make the
 *  tests for this file agree with anything. Visibility is read from the
 *  attributes that carry it instead: `hidden`, `inert`, `aria-hidden`,
 *  `disabled`, and a negative tabindex. */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR).forEach((el) => {
    if (el.hasAttribute('disabled')) return;
    if (el.getAttribute('type') === 'hidden') return;
    // `tabIndex` is the resolved value: 0 for a button, -1 for tabindex="-1".
    if (el.tabIndex < 0) return;
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return;
    out.push(el);
  });
  return out;
}

/** The next element in a wrapping cycle. Pure, so the wrap at both ends can be
 *  asserted without a document. An unknown `current` starts at whichever end
 *  the direction implies. */
export function nextInCycle<T>(items: readonly T[], current: T | null, back: boolean): T | undefined {
  if (!items.length) return undefined;
  const at = current === null ? -1 : items.indexOf(current);
  if (at === -1) return back ? items[items.length - 1] : items[0];
  return items[(at + (back ? -1 : 1) + items.length) % items.length];
}

/** Is this element somewhere focus may usefully be restored to? */
function restorable(el: HTMLElement | null): el is HTMLElement {
  return !!el && el.isConnected && !el.closest(PARKED) && typeof el.focus === 'function';
}

/** The element that will get focus back when the surface closes. Read during
 *  render (see the header). `<body>` means nothing had it, unless the keyboard
 *  was taken from an element on the way in: a lazily mounted surface renders
 *  only after App.tsx has made the bands inert, and the inert band has already
 *  taken the keyboard from the message box. That element is the opener
 *  (lib/focusReturn, measured in tests/keys/steps.keys.test.ts; silk build S11). */
function currentOpener(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return lastKeyboardHolder();
  return el;
}

export interface ModalFocusOptions {
  /** Where focus goes when the opener is gone by the time the surface closes —
   *  a seat that was switched away from, a pane that was closed. The app hands
   *  this the terminal. */
  onOpenerLost?: () => void;
  /**
   * THIS SURFACE HAS DELIBERATELY LAYERED ANOTHER MODAL OVER ITSELF.
   *
   * The one case a seal must not fight, and Dialogs v2 is what created it: every
   * glyph tile opens the picker OVER the dialog it lives in, so for as long as
   * the picker is up there are two `aria-modal` panels on screen and the lower
   * one is not the operator's any more. Without this the lower panel's SEAL wins
   * every `focusin` the picker takes, because it is registered first, in capture,
   * on the document, and the picker's grid can never hold the keyboard at all.
   *
   * SUSPENDED IS NOT CLOSED, which is the whole reason this is an option rather
   * than passing `open: false`. Closing would run guarantee 4 and hand focus back
   * to whatever opened the dialog, taking the keyboard out of the surface that
   * was just raised, and it would re-record the opener on the way back so the
   * dialog's own eventual close returned focus to the wrong place. So the CYCLE
   * and the SEAL go quiet, ENTER does not re-run, RETURN does not fire, and the
   * remembered opener and the remembered held element both survive untouched.
   *
   * Read through a ref inside the handlers rather than through the effect's
   * dependency list, precisely so the effect is not town down and rebuilt: a
   * re-run would call the cleanup, which is guarantee 4.
   */
  suspended?: boolean;
}

/**
 * Contain focus inside one modal surface for as long as `open` is true.
 *
 * Returns the ref to put on the surface's own element — the panel, not the
 * backdrop. The backdrop is a click target, not a focus scope.
 */
export function useModalFocus(
  open: boolean,
  options: ModalFocusOptions = {},
): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const lost = useRef(options.onOpenerLost);
  /** The last element INSIDE the surface that held the keyboard. What the SEAL
   *  gives back to, so a foreign focus move costs the operator nothing. */
  const held = useRef<HTMLElement | null>(null);
  /** See {@link ModalFocusOptions.suspended}. A ref, so a surface that layers a
   *  picker over itself does not tear down and rebuild its own trap. */
  const asleep = useRef(!!options.suspended);
  asleep.current = !!options.suspended;

  /* Render-phase, and it has to be. By the time an effect runs, the commit that
   * mounted this surface has already moved focus into it (`autoFocus`), so an
   * effect would record the surface's own first field as its opener and
   * "restore" focus to an element that no longer exists. Reading
   * `document.activeElement` is a pure read; the ref write is idempotent under
   * StrictMode's double render because the flag flips on the first one. */
  if (open && !wasOpen.current) opener.current = currentOpener();
  wasOpen.current = open;

  useEffect(() => {
    lost.current = options.onOpenerLost;
  });

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return undefined;

    // 1. ENTER. Only if the surface has not already taken focus itself.
    if (!panel.contains(document.activeElement)) {
      const first = focusableWithin(panel)[0];
      if (first) first.focus();
      else {
        panel.tabIndex = -1;
        panel.focus();
      }
    }
    /* Whatever the surface opened on is the first thing the SEAL owes back. A
     * dialog that autofocused its own field opens with the caret there, and a
     * background focus move in the next second must not be allowed to promote
     * the ✕ over it. */
    held.current = panel.contains(document.activeElement) && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    // 2. CYCLE.
    const onKeyDown = (e: KeyboardEvent) => {
      // A layered modal owns the keyboard; this surface neither cycles nor
      // cancels the platform's Tab while that is true.
      if (asleep.current) return;
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      const items = focusableWithin(panel);
      const active = document.activeElement;
      const next = nextInCycle(items, active instanceof HTMLElement ? active : null, e.shiftKey);
      // Always cancelled: even with nothing to move to, the platform's own Tab
      // is what leaves the surface.
      e.preventDefault();
      next?.focus();
    };

    /* 3. SEAL. Capture, because a focus move is not something the surface's own
     * subtree gets to see first.
     *
     * TWO JOBS, and the first one is what makes the second honest. Every focus
     * move that lands INSIDE the surface is recorded, because that is the
     * operator putting the keyboard somewhere on purpose: clicking into the
     * WORKING DIRECTORY field, tabbing to the boot chips, going back to NAME.
     * A move that lands OUTSIDE is undone, and undone to the recorded place
     * rather than to the top of the surface.
     *
     * The recorded element is re-checked rather than trusted: a field can be
     * unmounted between the moment it held the keyboard and the moment
     * something outside grabs it (a refusal appearing, a chip list arriving),
     * and focusing a detached node moves nothing at all, which would leave the
     * surface sealed in name only. `focusableWithin` is the same reader the
     * cycle uses, so "still there and still focusable" means one thing here. */
    const onFocusIn = (e: FocusEvent) => {
      /* SUSPENDED, so a focus move OUTSIDE is left alone: it is the picker this
       * surface itself raised taking the keyboard, and pulling it back here
       * would make the layered dialog unusable. A move that lands INSIDE is
       * still recorded below, so the element the operator was last in is what
       * the seal gives back to when the picker goes away. */
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (asleep.current && !panel.contains(target)) return;
      if (panel.contains(target)) {
        if (target instanceof HTMLElement) held.current = target;
        return;
      }
      const items = focusableWithin(panel);
      /* The surface itself is a place the keyboard is held too: a surface that starts the keyboard on itself, so that
       * nothing wears a ring before a key is pressed (the project folder), gets it back on itself, not on its first
       * control. */
      const back = held.current && (held.current === panel || items.includes(held.current)) ? held.current : items[0];
      (back ?? panel).focus();
    };

    panel.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn, true);

    return () => {
      panel.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn, true);

      // 4. RETURN. Not if something has deliberately taken focus already — a
      // palette row that selects a seat hands the terminal the keyboard, and
      // that is a decision, not a leak.
      const active = document.activeElement;
      const settled =
        active instanceof HTMLElement &&
        active !== document.body &&
        !panel.contains(active) &&
        active.isConnected;
      const target = opener.current;
      opener.current = null;
      held.current = null;
      if (settled) return;
      if (restorable(target)) target.focus();
      else lost.current?.();
    };
  }, [open]);

  return ref;
}
