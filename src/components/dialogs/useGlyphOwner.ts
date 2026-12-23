/* OWNING THE GLYPH PICKER, from the dialog's side.
 *
 * Four dialogs raise one picker, and each of them needs the same three things:
 * to know whether the picker up right now is ITS picker, to take the answer when
 * one is filed for it, and to say so once so the answer is never taken twice.
 * Written once here, because four copies of "is this mine" is four chances for
 * one of them to take another surface's answer and put a face on the wrong seat.
 *
 * THE ANSWER IS TAKEN IN AN EFFECT, not during render, and that is deliberate:
 * `clearGlyphAnswer` is a store write, and a store write during another
 * component's render is how React ends up rendering with two different versions
 * of one store in one commit. The effect runs immediately after the commit that
 * first saw the answer, so the operator never sees a frame of the old value.
 *
 * WHAT IT DOES NOT DO: it does not open the picker. The tile does that, with its
 * own owner name, its own staging key, its own scope line and the value it wears
 * right now: four facts only the owner has.
 */

import { useEffect } from 'react';
import { useStore, type GlyphOwner } from '../../store/useStore';

export interface GlyphOwnership {
  /** Is the picker on screen RIGHT NOW, and is it this dialog's?
   *
   *  Two things ride on it and both are the layered-modal case: the dialog stops
   *  listening for Escape (so one Escape closes the picker and leaves the form
   *  standing), and it suspends its own focus seal (so the picker's grid can
   *  actually hold the keyboard). See `lib/modalFocus`'s `suspended`. */
  picking: boolean;
}

/**
 * Take this dialog's picker answers, and say when its picker is up.
 *
 * `onPick` is called at most once per answer, with the value in the images map's
 * own terms: '' for nothing, `preset:<token>`, a file path or a data URL. It is
 * read through a ref-free closure on purpose, because the effect depends on the answer
 * object, which the store replaces on every `takeGlyph`, so a stale closure
 * cannot deliver an old value.
 */
export function useGlyphOwner(owner: GlyphOwner, onPick: (value: string) => void): GlyphOwnership {
  const picker = useStore((s) => s.glyphPicker);
  const answer = useStore((s) => s.glyphAnswer);
  const picking = picker !== null && picker.owner === owner;

  useEffect(() => {
    if (!answer || answer.owner !== owner) return;
    onPick(answer.value);
    useStore.getState().clearGlyphAnswer();
    // `onPick` is a fresh closure on every render of the owning dialog and is
    // deliberately not a dependency: adding it would re-run this effect on every
    // keystroke in the form, and the answer it re-delivered would overwrite a
    // choice the operator had since changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, owner]);

  return { picking };
}
