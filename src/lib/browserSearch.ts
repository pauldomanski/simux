/* THE BROWSER'S SEARCH ENGINE, IN ONE PLACE (browser build 1, step A4, 14 Oct 2026).
 *
 * Words typed into the browser's address field that are not an address go to a search engine, and this file is the only
 * place that names it and builds its address. SIMUX ruled on 13 Oct 2026 that words search with Google inside SIMUX,
 * signed out, if gate round seven proves the results page draws in our engine; until that verdict DuckDuckGo stands,
 * and that change is its own commit. Google's own addresses open in SIMUX since browser build A (10 Nov 2026), when
 * CHROME_HOSTS (lib/openTarget) was emptied on gate rounds t1a and t1b.
 */

/** The engine's name, as the page bar's placeholder and the search words may say it. */
export const BROWSER_SEARCH_NAME = 'DuckDuckGo';

/** The address of a search for these words: the words, trimmed and encoded, in the engine's query. */
export function browserSearchAddress(words: string): string {
  return `https://duckduckgo.com/?q=${encodeURIComponent(words.trim())}`;
}
