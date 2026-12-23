/* FIND IN PAGE (the basics batch, 15 Nov 2026, ask ef3981: SIMUX's browser should do what Chrome does).
 *
 * Command F while a browser's page holds the keyboard opens a small find row under that browser's page bar. A page that
 * holds the keyboard sends SIMUX no keydown, so the chord is the menu's (src-tauri/src/menu.rs FIND): the native half
 * asks AppKit which browser's page has the keyboard and tells this window `page-find:` and that browser's view name
 * (`PAGE_FIND_PREFIX`, dmux_webtab::page_find_payload). lib/menu hands it here, and the page bar that registered for
 * that view opens its row. Anywhere else the item is find in this chat, as the keydown was.
 *
 * WHO OPENS. A page bar registers its opener here only while its browser's page is the one this window shows (not
 * away in a window of its own, not standing in for a page that did not load), so main and the page's own window can
 * never both open a row for one press, and a press for a browser that is not on screen opens nothing.
 *
 * THE FINDING IS WEBKIT'S OWN (`webtab_find`, WKWebView findString:withConfiguration:completionHandler:, macOS 11 and
 * later): it selects the match and scrolls to it, forward or backward, wrapping, without case. Nothing is scripted into
 * the page. WebKit's answer says only whether a match was found, never how many, so the row's words are "Found" and
 * "Not found" (`findWords`), never a count. Escape closes the row and gives the page the keyboard back (`webtab_focus`).
 */
import { invoke } from '@tauri-apps/api/core';

/** What the native half prefixes to a browser's view name. src-tauri's dmux_webtab::PAGE_FIND_PREFIX holds the same
 *  string. No menu item's id holds a colon, so this can never be read as one. */
export const PAGE_FIND_PREFIX = 'page-find:';

/** The field's hint, which is also its aria label. */
export const FIND_HINT = 'Find in page';

/** What the row says about the last find: nothing until one has answered, then found or not. */
export type FindAnswer = 'none' | 'found' | 'not-found';

/** The plain line for an answer. WebKit gives no count, so there is none to say. */
export function findWords(answer: FindAnswer): string {
  if (answer === 'found') return 'Found';
  if (answer === 'not-found') return 'Not found';
  return '';
}

const openers = new Map<string, () => void>();

/** A page bar on screen hands in the act that opens its find row for `view`; the returned function takes it back. */
export function registerPageFind(view: string, open: () => void): () => void {
  openers.set(view, open);
  return () => { if (openers.get(view) === open) openers.delete(view); };
}

/** The view name a menu payload names, or null when the payload is not a page find. */
export function pageFindView(payload: string): string | null {
  if (!payload.startsWith(PAGE_FIND_PREFIX)) return null;
  const view = payload.slice(PAGE_FIND_PREFIX.length);
  return view === '' ? null : view;
}

/** Open the find row of browser `view`, when its page bar is on screen in this window. True when one opened. */
export function openPageFind(view: string): boolean {
  const open = openers.get(view);
  if (open === undefined) return false;
  open();
  return true;
}

/** Find `text` in browser `view`'s page, forward, or backward from the current match. True when WebKit found one.
 *  Empty or blank text asks nothing and is not found. */
export async function findInPage(view: string, text: string, backwards: boolean): Promise<boolean> {
  if (text.trim() === '') return false;
  return (await invoke<boolean>('webtab_find', { pane: view, text, backwards })) === true;
}

/** Give browser `view`'s page the keyboard back, as it held it when Command F opened the row. */
export async function givePageKeyboard(view: string): Promise<void> {
  await invoke<void>('webtab_focus', { pane: view });
}
