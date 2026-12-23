

import { writeClipboard } from './pasteboard';
import { isTauri } from './pty';

/** Which route took the words: the standard, the app's own, or the page's oldest. */
export type CopyRoute = 'standard' | 'app' | 'page';

/** The standard route's writer, bound to its clipboard, or null where the page offers none. */
function standardWriter(): ((text: string) => Promise<void>) | null {
  const clip = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  return clip !== undefined && clip !== null && typeof clip.writeText === 'function' ? clip.writeText.bind(clip) : null;
}

/** THE OLDEST ROUTE: a hidden, read only text box beside the key, its words selected and copied. True only when the
 *  engine says it copied. Anything this route moved (the keyboard, a selection he had made) is put back. */
export function copyThroughPage(text: string, near?: Element | null, doc: Document = document): boolean {
  const host = near ?? doc.body;
  if (host === null || typeof doc.execCommand !== 'function') return false;
  const before = doc.activeElement;
  const selection = doc.getSelection?.() ?? null;
  const ranges = selection === null ? [] : Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  const box = doc.createElement('textarea');
  box.value = text;
  box.readOnly = true;
  box.tabIndex = -1;
  box.setAttribute('aria-hidden', 'true');
  box.setAttribute('data-copy-text', '');
  box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;margin:0;padding:0;border:0;'
    + 'opacity:0;pointer-events:none;';
  host.appendChild(box);
  let copied = false;
  try {
    box.focus({ preventScroll: true });
    box.select();
    box.setSelectionRange(0, box.value.length);
    copied = doc.execCommand('copy') === true;
  } catch {
    copied = false;
  } finally {
    box.remove();
    if (before !== null && before !== doc.body && typeof (before as HTMLElement).focus === 'function') {
      (before as HTMLElement).focus({ preventScroll: true });
    }
    if (selection !== null && ranges.length > 0) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
  return copied;
}

/** The routes after the standard one: the app's own where the native shell is there, then the page's. */
function copyAfterStandard(text: string, near: Element | null | undefined, doc: Document): Promise<CopyRoute> {
  const page = (): Promise<CopyRoute> => (copyThroughPage(text, near, doc)
    ? Promise.resolve('page')
    : Promise.reject(new Error('no route could copy the words')));
  if (!isTauri()) return page();
  return writeClipboard(text).then(() => 'app' as const, page);
}

/** Put `text` on his pasteboard, exactly as given. Call it from the press itself. Resolves with the route that took the
 *  words; rejects when none could, so the caller says so in words. */
export function copyText(text: string, near?: Element | null, doc: Document = document): Promise<CopyRoute> {
  const write = standardWriter();
  if (write === null) return copyAfterStandard(text, near, doc);
  let started: Promise<void>;
  try {
    started = write(text);
  } catch (error) {
    started = Promise.reject(error);
  }
  return started.then(() => 'standard' as const, () => copyAfterStandard(text, near, doc));
}
