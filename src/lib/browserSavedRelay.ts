

import { emitTo, listen } from '@tauri-apps/api/event';
import { failureText, reportFailure } from './alert';
import { browserWindowLabelFor } from './browserWindowLabel';
import { EVENT_READY, projectOfView } from './browserWindow';
import { hasNativeShell } from './reveal';
import { readSavedPlaces, savedOf, type SavedPlace } from './savedPlaces';
import { isTabAway } from './webTab';
import { thisWindowLabel } from './webLink';
import { setSavedPlacesRelay, useStore, type SavedPlacesWrite } from '../store/useStore';

/** The window to main: one write to a browser's saved places. */
export const EVENT_SAVED = 'browser://saved';
/** Main to the window: that browser's whole list, newest first, after a write or a change. */
export const EVENT_SAVED_LIST = 'browser://saved-list';

/** The line the window says when main could not be reached, so nothing was saved or removed. */
export const RELAY_FAILED = 'This window could not reach SIMUX\'s main window, so your saved places did not change.';

/** What main sends back. */
interface SavedList { view?: unknown; places?: unknown }

/** A browser's view name, or null. */
function viewOf(raw: unknown): string | null {
  return typeof raw === 'string' && projectOfView(raw) !== undefined ? raw : null;
}

/** One place as the estate's reader keeps it, or null. */
function placeOf(view: string, raw: unknown): SavedPlace | null {
  return readSavedPlaces({ [view]: [raw] })[view]?.[0] ?? null;
}

/** A write as it arrived, checked, or null. */
export function readSavedWrite(raw: unknown): SavedPlacesWrite | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const view = viewOf(r.view);
  if (view === null) return null;
  if (r.op === 'save') {
    const place = placeOf(view, r.place);
    return place === null ? null : { op: 'save', view, place };
  }
  if (r.op === 'remove' && typeof r.address === 'string' && r.address !== '') return { op: 'remove', view, address: r.address };
  return null;
}

/* ---------- main's half ---------- */

/** Send `view`'s list to its window. A window that is not there is no fault: it hears the list when it next says ready. */
async function sendList(view: string): Promise<void> {
  const label = browserWindowLabelFor(view);
  if (label === null) return;
  await emitTo(label, EVENT_SAVED_LIST, { view, places: savedOf(useStore.getState().savedPlaces, view) });
}

/** MAIN APPLIES EACH WRITE A WINDOW SENDS, and sends that browser's list back (see the header). Returns what stops it. */
export async function armSavedPlacesMain(): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  const here = { target: thisWindowLabel() };
  let applying = false;
  const offWrite = await listen<unknown>(EVENT_SAVED, ({ payload }) => {
    const write = readSavedWrite(payload);
    if (write === null) return;
    applying = true;
    try {
      if (write.op === 'save') useStore.getState().savePlace(write.view, write.place);
      else useStore.getState().removePlace(write.view, write.address);
    } finally {
      applying = false;
    }
    void sendList(write.view).catch(() => undefined);
  }, here);
  const offReady = await listen<{ pane?: unknown }>(EVENT_READY, ({ payload }) => {
    const view = viewOf(payload?.pane);
    if (view !== null) void sendList(view).catch(() => undefined);
  }, here);
  /* A change of main's own, while a browser's page is in its window, reaches that window too. */
  let before = useStore.getState().savedPlaces;
  const stop = useStore.subscribe((state) => {
    const now = state.savedPlaces;
    if (now === before) return;
    const was = before;
    before = now;
    if (applying) return;
    for (const view of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (savedOf(was, view) !== savedOf(now, view) && isTabAway(view)) void sendList(view).catch(() => undefined);
    }
  });
  return () => { stop(); offWrite(); offReady(); };
}

/* ---------- the window's half ---------- */

/** THE WINDOW HANDS ITS WRITES TO MAIN AND TAKES MAIN'S LIST (see the header). Returns what stops it. */
export async function armSavedPlacesWindow(view: string): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  const off = await listen<SavedList>(EVENT_SAVED_LIST, ({ payload }) => {
    if (viewOf(payload?.view) !== view) return;
    const list = readSavedPlaces({ [view]: payload?.places })[view] ?? [];
    useStore.setState((s) => {
      const { [view]: _old, ...rest } = s.savedPlaces;
      return { savedPlaces: list.length === 0 ? rest : { ...rest, [view]: list } };
    });
  }, { target: thisWindowLabel() });
  setSavedPlacesRelay((write) => {
    void emitTo('main', EVENT_SAVED, write).catch((err: unknown) => reportFailure(RELAY_FAILED, failureText(err)));
  });
  return () => { setSavedPlacesRelay(null); off(); };
}
