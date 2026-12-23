/* Browser context: UNTRUSTED, always, and in this build a named absence.
 *
 * CHAT_WIRING step E1, the plan's section 41. Two laws live at this seam
 * and both outlive this build's empty runtime:
 *
 *   1. `untrusted` is the browser's provenance kind, ALWAYS. Every fragment
 *      this source emits wears it, and the assembler forces it again on
 *      anything whose source says 'browser', so a future page reader that
 *      forgets the label cannot smuggle page text in as evidence.
 *   2. Page text is data, never authority. The assembler wraps every
 *      untrusted fragment in the section 41 banner; nothing here or there
 *      lets a page's words change what DMUX may do.
 *
 * No browser runtime exists in this build (PR G owns it), so a browser-tab
 * reference can only be answered with the absence, named. When PR G lands,
 * the page read replaces the absence and the two laws above stay exactly
 * where they are.
 */

import type { ChatReference } from '../../types/chat';
import { LAYER_PRIORITY, type ContextFragment } from '../../types/context';

export function browserFragments(
  references: ChatReference[],
  now = (): Date => new Date(),
): ContextFragment[] {
  const asked = references.filter((r) => r.kind === 'browser-tab');
  const at = now().toISOString();
  return asked.map((ref) => ({
    source: 'browser',
    title: `browser tab ${ref.label}`,
    content: `The browser tab ${ref.label} was asked for and cannot be read: no browser runtime exists in this build.`,
    priority: LAYER_PRIORITY.retrieved,
    provenance: { kind: 'untrusted', at, detail: `browser tab ${ref.id} (runtime not built)` },
  }));
}
