/* THE KEYBOARD COMES BACK TO THE MESSAGE BOX IN THE TASK AFTER THE PAINT (speed wave 2, `focus`, 21 Oct 2026; the stall
 * hunt's cause 6, RECEIPT.md in scratch/dmux/stall-hunt-20261021).
 *
 * A note opened from the inbox ticks `focusSeq`, and the dock's effect gave the keyboard back to its box inside the
 * commit: a focus call makes the engine work out the page's styles and layout on the spot, before the note's first
 * frame (64 ms of native focus in one note press at four times slower). The same call a frame later costs the press
 * nothing, because the frame is already drawn.
 *
 * So the move waits for the paint. It is the same move, decided against what stands then: the keyboard goes to the box
 * only if it is still where it was when the dock asked, and `leave` (a reading gesture on, the box taken away, the
 * settings open) does not say to leave it. A keyboard that has moved meanwhile (the note's own field took it, he pressed
 * somewhere) is his, and is not taken. The returned function takes the move back (the dock's effect runs again, or goes). */
import { afterPaint } from './coveredGrid';

export function keysBackToBoxAfterPaint(
  box: () => HTMLTextAreaElement | null,
  leave: () => boolean,
  doc: Document = document,
): () => void {
  const heldThen = doc.activeElement;
  return afterPaint(() => {
    const area = box();
    if (area === null || doc.activeElement === area) return;
    if (doc.activeElement !== heldThen || leave()) return;
    area.focus({ preventScroll: true });
  });
}
