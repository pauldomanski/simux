/* THE STAGE BROWSER'S PAGE, KEPT ACROSS A RESTART (the basics batch, 15 Nov 2026, ask ef3981: SIMUX's browser should do
 * what Chrome does, and Chrome opens where he left it).
 *
 * Pure: the read and the write of estate.json's `browserPages`, a top level key like `savedPlaces`. Each project's
 * browser keeps ONE page (lib/browserPage), held in the store's `browserPages` by the browser's VIEW NAME; this keeps
 * that page's last address and title, and boot puts them back in the store. Nothing loads at boot: the view is made
 * only when he opens the browser, which is what the stage did before (components/lanestage/StageWeb).
 *
 * The project is never written: it is the view name's own (`browser` is General's, `browser-<id>` a project's), so a
 * row can never name one project's page under another's view. A browser with no address keeps no row, and with no row
 * the key is not written at all, so an estate that never opened a page writes the file it always did.
 */
import type { BrowserPage } from '../types/estate';
import { browserViewName, BROWSER_VIEW_PREFIX, GENERAL_BROWSER_VIEW } from './browserPage';
import { isWebUrl } from './openTarget';

/** One browser's page as estate.json keeps it: where it was, and what it was called. */
export interface SavedBrowserPage { address: string; title: string }

/** Every browser's page, by view name. */
export type SavedBrowserPages = Record<string, SavedBrowserPage>;

/** The longest title kept, in characters: a page title is a line, never a document. */
export const SAVED_TITLE_MAX = 300;

/** The project a view name belongs to (null for General's), or undefined for a name no browser has. */
export function projectOfView(view: string): string | null | undefined {
  if (view === GENERAL_BROWSER_VIEW) return null;
  if (!view.startsWith(BROWSER_VIEW_PREFIX)) return undefined;
  const project = view.slice(BROWSER_VIEW_PREFIX.length);
  return browserViewName(project) === view ? project : undefined;
}

/** The pages an estate file holds, read defensively: a key that is not a browser's view name, a row whose address is not
 *  an http or https address, and a title that is not text each cost that one row, never the read. A title is cut to
 *  {@link SAVED_TITLE_MAX}. The project is the view name's own. */
export function readBrowserPages(raw: unknown): Record<string, BrowserPage> {
  const out: Record<string, BrowserPage> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [view, row] of Object.entries(raw as Record<string, unknown>)) {
    const project = projectOfView(view);
    if (project === undefined || typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.address !== 'string' || !isWebUrl(r.address)) continue;
    const title = typeof r.title === 'string' ? r.title.slice(0, SAVED_TITLE_MAX) : '';
    out[view] = { project, address: r.address.trim(), title };
  }
  return out;
}

/** estate.json's browserPages: each browser that holds an address, with its title. Null while none does (the key is
 *  then not written at all). */
export function savedBrowserPages(pages: Readonly<Record<string, BrowserPage>>): SavedBrowserPages | null {
  const out: SavedBrowserPages = {};
  for (const [view, page] of Object.entries(pages)) {
    if (projectOfView(view) === undefined || !isWebUrl(page.address)) continue;
    out[view] = { address: page.address.trim(), title: page.title.slice(0, SAVED_TITLE_MAX) };
  }
  return Object.keys(out).length === 0 ? null : out;
}
