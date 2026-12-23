/* THE BROWSER OUTSIDE SIMUX, BY ITS OWN NAME (the browser audit's fix 5, front half, 16 Nov 2026; the SIMUX build law
 * of 22 Oct, rule 1: never assume his Mac).
 *
 * The page bar's key and every "open in Chrome" route used to hand the page to the Mac's default opener and say Chrome,
 * so on a Mac whose default browser is Safari the words named one browser and another opened. The native half
 * (src-tauri/src/reveal.rs, b8acf348c) now answers two things: `outside_browser`, the Mac's default browser for web
 * addresses by its application name and whether Chrome is installed; and `open_in_chrome`, which opens a web address in
 * Chrome by its identifier, whatever the default is.
 *
 * READ ONCE PER WINDOW: the first ask starts one read and every later ask shares it (a cached promise). Outside the native
 * shell, or when the read fails, it is null, and the words fall back to "your Mac's browser", which is always true.
 *
 * WHERE A PAGE GOES (`openOutside`): with Chrome installed, to Chrome by its own command, and the words say Chrome; if
 * that call fails, to the Mac's default opener, and one plain line names the browser it went to. Without Chrome, to the
 * default opener, and the words name that browser, or "your Mac's browser" with no name read.
 *
 * ALL MACS: both native calls exist on every macOS SIMUX supports (NSWorkspace since 10.6, /usr/bin/open -b); nothing
 * here reads a path, a user name or a setting made by hand, and a Mac with no answer gets words that are still true.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

/** What the native half says of the browser outside SIMUX. */
export interface OutsideBrowser {
  /** The Mac's default browser by its application name ("Safari"), or null when macOS names none. */
  defaultName: string | null;
  /** Is Google Chrome installed on this Mac? */
  chrome: boolean;
}

/** The browser's name when none could be read: always true, whatever the Mac. */
export const MAC_BROWSER = "your Mac's browser";

/** Chrome's name wherever he reads it. */
export const CHROME_NAME = 'Chrome';

let asked: Promise<OutsideBrowser | null> | null = null;
let known: OutsideBrowser | null = null;
const subs = new Set<() => void>();

function hasShell(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** The native answer, read defensively: anything that is not the shape is no answer. */
export function readOutsideAnswer(raw: unknown): OutsideBrowser | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.defaultName === 'string' ? r.defaultName.trim() : '';
  return { defaultName: name === '' || name.length > 80 ? null : name, chrome: r.chrome === true };
}

/** THE ONE READ, once per window: null outside the native shell or when the read fails. */
export function readOutsideBrowser(): Promise<OutsideBrowser | null> {
  if (asked === null) {
    asked = hasShell()
      ? invoke<unknown>('outside_browser').then(readOutsideAnswer, () => null)
      : Promise.resolve(null);
    void asked.then((answer) => {
      known = answer;
      subs.forEach((cb) => cb());
    });
  }
  return asked;
}

/** What has been read so far, outside React: null until the read lands, and for good with no answer. */
export function outsideBrowserNow(): OutsideBrowser | null {
  return known;
}

/** React reader: what has been read so far (null until the read lands, and for good with no answer). */
export function useOutsideBrowser(): OutsideBrowser | null {
  useEffect(() => { void readOutsideBrowser(); }, []);
  return useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    () => known,
    () => known,
  );
}

/** The name of the browser a page sent out of SIMUX opens in, on this Mac. */
export function outsideName(browser: OutsideBrowser | null): string {
  if (browser?.chrome) return CHROME_NAME;
  return browser?.defaultName ?? MAC_BROWSER;
}

/** The page bar key's words: its tip and its name. */
export function outsideKeyWords(browser: OutsideBrowser | null): string {
  return `Open in ${outsideName(browser)}`;
}

/** Where a page went, and whether Chrome refused it on the way. */
export interface OutsideOpen {
  went: string;
  fellBack: boolean;
}

/**
 * SEND A PAGE OUT OF SIMUX: to Chrome by its own command where Chrome is installed, else by the Mac's default opener.
 * A Chrome call that fails opens the page by the default opener instead, and the answer says so (`fellBack`). Throws,
 * with the reason, only when the default opener refuses too.
 */
export async function openOutside(url: string): Promise<OutsideOpen> {
  const browser = await readOutsideBrowser();
  if (browser?.chrome) {
    try {
      await invoke('open_in_chrome', { url });
      return { went: CHROME_NAME, fellBack: false };
    } catch {
      await openUrl(url);
      return { went: browser.defaultName ?? MAC_BROWSER, fellBack: true };
    }
  }
  await openUrl(url);
  return { went: browser?.defaultName ?? MAC_BROWSER, fellBack: false };
}

/** Forget the read, so a test can ask again. */
export function resetOutsideBrowserForTest(): void {
  asked = null;
  known = null;
}
