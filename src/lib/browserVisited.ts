/* THE PAGES HE LANDED ON IN A PROJECT'S BROWSER SINCE SIMUX STARTED (browser build 1, step B1, 16 Oct 2026).
 *
 * For each browser view (lib/browserPage `browserViewName`) this keeps the pages he landed on: address, title and the time,
 * newest first, one entry for each address, at most VISITED_MAX for each browser. The browser's address field lists them as
 * suggestions while he types (components/lanestage/browser/PageBar).
 *
 * IN MEMORY ONLY. It is never written to the estate file, never a log and never read across browsers: each view has its own
 * list, and the list goes when the browser's record does (`dropVisited`, called where the store drops the record).
 *
 * NOTHING LEAVES THE MAC AS HE TYPES. This module makes no request of any kind and the suggestions built from it make none:
 * no search engine hears a letter until he takes a row. Build 1 has no completions from a search engine for that reason.
 */

/** A page he landed on. */
export interface VisitedPage {
  address: string;
  title: string;
  /** Milliseconds since the epoch, as `Date.now` gives them. */
  at: number;
}

/** The most pages kept for one browser. */
export const VISITED_MAX = 50;

const lists = new Map<string, VisitedPage[]>();

/** Note that the browser `view` stands at `address` with `title` (the record's own, as they change). The page moves to the
 *  front with the time now, and keeps the title it had when the new one is empty (an address often lands before its title). */
export function noteVisit(view: string, address: string, title: string, at: number = Date.now()): void {
  const where = address.trim();
  if (where === '') return;
  const list = lists.get(view) ?? [];
  const kept = list.find((p) => p.address === where);
  const next: VisitedPage = { address: where, title: title !== '' ? title : kept?.title ?? '', at };
  const rest = list.filter((p) => p !== kept);
  lists.set(view, [next, ...rest].slice(0, VISITED_MAX));
}

/** This browser's pages, newest first. A new array each call, so nothing outside can change the list. */
export function visitedFor(view: string): VisitedPage[] {
  return [...(lists.get(view) ?? [])];
}

/** The browser's record went: its pages go with it. */
export function dropVisited(view: string): void {
  lists.delete(view);
}

/** Forget every browser's pages (a test's reset; nothing in the app calls it). */
export function resetVisitedForTest(): void {
  lists.clear();
}
