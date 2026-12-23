/**
 * A BROWSER PAGE'S OWN WINDOW TAKES EACH NEW LOOK, AND THE MAC PAINTS ITS GROUND (browser build C, step 3, 25 Oct 2026; the
 * SIMUX lead's ruling, 08:37Z, on the looks step 2 did not carry: "give the new window the current look's ground colour (Ink
 * or Paper) before the page paints, so no Mac ground flashes; read the look at open time and on a look change").
 *
 * WHERE A LOOK IS APPLIED: lib/registerBinding `bindTheme`, armed by main.tsx in every window role, writes the store's theme
 * onto the page's root (lib/register `applyTheme`) at boot and on every change. A window's store reads the theme from
 * estate.json once, as it starts (lib/persist), and before this step nothing carried a later pick across, so a page's own
 * window kept the look it opened with; only a turn of the Mac reached it, which each window's own reading of the Mac follows
 * under Match the Mac.
 *
 * MAIN TELLS EACH STANDING WINDOW THE THEME (`EVENT_LOOK`, to that window by its label): the four picks the theme is chosen
 * from (lib/themes `selectedTheme`), whenever one changes in main while a browser's page is in its window, and when a window
 * says it is ready (lib/browserWindow `EVENT_READY`), so a pick main had not yet saved when the window read estate.json is
 * not missed. The window's store takes them, checked (`readWindowLook`), and the window's own bindTheme repaints its page.
 * The Studio look is permanent and has no setter (tests/studioPermanent.test.tsx), so it is never sent; `macDark` is each
 * window's own reading of the Mac.
 *
 * THE WINDOW SETS ITS OWN GROUND (`followWindowGround`): as it starts, and whenever its root's look changes, it reads the
 * ground its own page paints (lib/browserWindow `readGround`) and gives it to its own Mac window. So wherever the Mac draws
 * before the page has painted (a first frame, the edge of a resize), it draws the page's own ground, in step with the page
 * whichever way the look changed. Main gives the first ground as it makes the window (lib/browserWindow
 * `openBrowserWindow`).
 *
 * THE CORE'S COMMAND IS CALLED BY NAME, NOT THROUGH THE API'S METHOD: @tauri-apps/api 2.11.1's `setBackgroundColor` sends
 * `{ color }`, while the 2.11.5 core's `set_background_color` reads `label` and `value` (tauri src/window/plugin.rs, its
 * setter macro), so the method sets no colour at all on the window that calls it, which the Mac then draws as its own default
 * ground. This sends `value`, and no label, so the core acts on the window that asks: this one. It is granted by
 * `core:window:allow-set-background-color` (src-tauri/capabilities/default.json).
 *
 * ALL MACS: a window background colour is in every macOS SIMUX supports (11.0 and later), and the colour is read from the
 * running page, never typed; an event by label and a MutationObserver are in the oldest WebKit SIMUX supports.
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { EVENT_READY, projectOfView, readGround } from './browserWindow';
import { browserWindowLabelFor } from './browserWindowLabel';
import { hasNativeShell } from './reveal';
import { isThemeId, type ThemePreferences } from './themes';
import { isTabAway } from './webTab';
import { thisWindowLabel } from './webLink';
import { useStore } from '../store/useStore';

/** Main to a page's own window: the theme it wears now. */
export const EVENT_LOOK = 'webwin://look';

/** The theme a window is told: the four picks lib/themes chooses it from. */
export type WindowLook = Pick<ThemePreferences, 'themeId' | 'matchMac' | 'dayTheme' | 'nightTheme'>;

/** The theme main's store holds now. */
function lookNow(): WindowLook {
  const { themeId, matchMac, dayTheme, nightTheme } = useStore.getState();
  return { themeId, matchMac, dayTheme, nightTheme };
}

/** A theme as it arrived, checked: four picks lib/themes knows, or null. */
export function readWindowLook(raw: unknown): WindowLook | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { themeId, matchMac, dayTheme, nightTheme } = raw as Record<string, unknown>;
  if (!isThemeId(themeId) || typeof matchMac !== 'boolean' || !isThemeId(dayTheme) || !isThemeId(nightTheme)) return null;
  return { themeId, matchMac, dayTheme, nightTheme };
}

/* ---------- main's half ---------- */

/** Tell `view`'s window the theme. A window that is not there is no fault: it is told when it next says ready. */
async function tellLook(view: string): Promise<void> {
  const label = browserWindowLabelFor(view);
  if (label === null) return;
  await emitTo(label, EVENT_LOOK, lookNow());
}

/** MAIN TELLS EACH STANDING WINDOW THE THEME (see the header). Returns what stops it. */
export async function armWindowLookMain(): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  const offReady = await listen<{ pane?: unknown }>(EVENT_READY, ({ payload }) => {
    const view = payload?.pane;
    if (typeof view === 'string' && projectOfView(view) !== undefined) void tellLook(view).catch(() => undefined);
  }, { target: thisWindowLabel() });
  const stop = useStore.subscribe((s, prev) => {
    if (s.themeId === prev.themeId && s.matchMac === prev.matchMac && s.dayTheme === prev.dayTheme
      && s.nightTheme === prev.nightTheme) return;
    for (const view of Object.keys(s.browserPages)) {
      if (isTabAway(view)) void tellLook(view).catch(() => undefined);
    }
  });
  return () => { stop(); offReady(); };
}

/* ---------- the window's half ---------- */

/** THE WINDOW TAKES THE THEME MAIN TELLS IT (see the header), armed before it says ready. Returns what stops it. */
export async function armWindowLook(): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  return listen<unknown>(EVENT_LOOK, ({ payload }) => {
    const look = readWindowLook(payload);
    if (look !== null) useStore.setState(look);
  }, { target: thisWindowLabel() });
}

/** The root attributes a look is written in (lib/register `applyTheme`). */
const LOOK_ATTRIBUTES = ['data-theme', 'data-register', 'data-look'];

/** THE WINDOW SETS ITS OWN GROUND, now and on each look its root takes (see the header). Returns what stops it. */
export function followWindowGround(root: HTMLElement = document.documentElement): () => void {
  if (!hasNativeShell()) return () => undefined;
  let given = '';
  const give = (): void => {
    const ground = readGround(root.ownerDocument);
    if (ground === null) return;
    const key = ground.join(',');
    if (key === given) return;
    given = key;
    void invoke('plugin:window|set_background_color', { value: ground }).catch(() => {
      /* The page still paints its own ground over the Mac's, and the next look tries again. */
      if (given === key) given = '';
    });
  };
  give();
  const watch = new MutationObserver(give);
  watch.observe(root, { attributes: true, attributeFilter: LOOK_ATTRIBUTES });
  return () => watch.disconnect();
}
