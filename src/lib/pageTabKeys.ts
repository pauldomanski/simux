


/** What the native half prefixes to a tab chord. src-tauri's dmux_webtab holds the same string. No menu item's id holds a
 *  colon, so this can never be read as one. */
export const PAGE_TAB_PREFIX = 'page-tab:';

/** One tab chord, as the front end acts on it. */
export type PageTabKey =
  | { kind: 'new' }
  | { kind: 'close' }
  | { kind: 'reopen' }
  | { kind: 'reload' }
  | { kind: 'pick'; n: number }
  | { kind: 'next' }
  | { kind: 'prev' };

const PICK = /^pick-([1-9])$/;

/** The act and the browser view a menu payload names, or null when the payload is not a tab chord (no prefix, an empty view,
 *  an unknown word, or a pick outside 1 to 9). */
export function pageTabKey(payload: string): { view: string; key: PageTabKey } | null {
  if (!payload.startsWith(PAGE_TAB_PREFIX)) return null;
  const rest = payload.slice(PAGE_TAB_PREFIX.length);
  const at = rest.indexOf(':');
  if (at < 0) return null;
  const word = rest.slice(0, at);
  const view = rest.slice(at + 1);
  if (view === '') return null;
  const key = readWord(word);
  return key === null ? null : { view, key };
}

function readWord(word: string): PageTabKey | null {
  if (word === 'new') return { kind: 'new' };
  if (word === 'close') return { kind: 'close' };
  if (word === 'reopen') return { kind: 'reopen' };
  if (word === 'reload') return { kind: 'reload' };
  if (word === 'next') return { kind: 'next' };
  if (word === 'prev') return { kind: 'prev' };
  const pick = PICK.exec(word);
  return pick === null ? null : { kind: 'pick', n: Number(pick[1]) };
}

const runners = new Map<string, (key: PageTabKey) => void>();

/** A browser body on screen hands in the act that runs a tab chord for `view`; the returned function takes it back, and
 *  only if it is still the one registered (a newer body's own is never removed by an older one's cleanup). */
export function registerPageTabKeys(view: string, run: (key: PageTabKey) => void): () => void {
  runners.set(view, run);
  return () => { if (runners.get(view) === run) runners.delete(view); };
}

/** Run a tab chord in browser `view`, when its body is on screen in this window. True when one ran. */
export function runPageTabKey(view: string, key: PageTabKey): boolean {
  const run = runners.get(view);
  if (run === undefined) return false;
  run(key);
  return true;
}

/** Which tab to show for a pick, next or previous press: the id, or null when no tab is meant. Pick n is the nth tab in the
 *  row's order and pick 9 is the last one; a pick past the end is null. Next and previous wrap round the row. Null for any
 *  other kind and for an empty list. A shown id that is not in the list steps from the first tab (next) or the last (prev). */
export function tabToShow(tabs: readonly { id: string }[], shown: string, key: PageTabKey): string | null {
  if (tabs.length === 0) return null;
  if (key.kind === 'pick') {
    if (key.n === 9) return tabs[tabs.length - 1].id;
    return tabs[key.n - 1]?.id ?? null;
  }
  if (key.kind === 'next' || key.kind === 'prev') {
    const at = tabs.findIndex((t) => t.id === shown);
    const step = key.kind === 'next' ? 1 : -1;
    const to = at < 0 ? (step === 1 ? 0 : tabs.length - 1) : (at + step + tabs.length) % tabs.length;
    return tabs[to].id;
  }
  return null;
}
