

import { useEffect, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { failureText, reportFailure } from './alert';
import { browserViewName, BROWSER_VIEW_PREFIX, GENERAL_BROWSER_VIEW } from './browserPage';
import { browserWindowLabelFor } from './browserWindowLabel';
import { hasNativeShell } from './reveal';
import { adoptTab, isTabAway, moveTabBack, moveTabOut } from './webTab';
import { thisWindowLabel } from './webLink';
import { useStore } from '../store/useStore';

/** Every word the browser's own window adds. */
export const BROWSER_WINDOW_WORDS = {
  /** The key in the browser's sheet head that pulls the page out: its label and its tip. */
  open: 'Open in its own window',
  /** The window's key that puts the page back on the stage: its words and its tip. */
  putBack: 'Put back on the stage',
  /** The line when a page could not move out; the reason is its detail. */
  openFailed: 'Could not open this page in its own window.',
  /** The line when a page could not come back, the stage's own (StageWeb's Bring it back). */
  backFailed: 'Could not bring the page back.',
  /** The line when the page came home and its window would not close. */
  notClosed: 'The page is back on the stage, but its window did not close.',
  /** The window's one line when it was opened with no page to hold. */
  noPage: 'This window has no page to show. Close it, and open the page again from its stage.',
} as const;

/** Main to the window: the page is this window's now. */
export const EVENT_YOURS = 'webwin://yours';
/** The window to main: its page listens, so it can be told. */
export const EVENT_READY = 'webwin://ready';

/** The query keys the window's page is opened with. */
export const WINDOW_QUERY = {
  view: 'dmux-webwin-view',
  address: 'dmux-webwin-address',
  title: 'dmux-webwin-title',
} as const;

/** The window's size when it opens, and the least it gives way to, in points. */
export const WINDOW_SIZE = { width: 960, height: 720 } as const;
export const WINDOW_LEAST = { width: 640, height: 440 } as const;
/** Where the Mac's lights sit, as on main (src-tauri/tauri.conf.json `trafficLightPosition`). */
export const WINDOW_LIGHTS = { x: 14, y: 17 } as const;
/** How long main waits for the window's page to listen before it gives up, in milliseconds. */
export const READY_WAIT_MS = 15000;
/** Where the window first stands, as the prototype's frame stood (tests/prototype/browserWindowFrame.tsx `firstPlace`, its
 *  EDGE and SIMUX_BAR): this much air inside main's edges, under SIMUX's own top bar, in points. */
export const WINDOW_EDGE = 24;
export const WINDOW_UNDER_BAR = 46;

/* ---------- where the window opens ---------- */

/** A window's frame or a screen's work area, in logical points: its top left corner, its width and its height. */
export interface WindowFrame { x: number; y: number; width: number; height: number }

/** A frame Tauri read in physical pixels, put in logical points by its own scale factor (one Mac's screens can differ, so
 *  no factor is assumed); null for a factor that is not a positive number. */
export function toPoints(
  at: { x: number; y: number },
  size: { width: number; height: number },
  scale: number,
): WindowFrame | null {
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return { x: at.x / scale, y: at.y / scale, width: size.width / scale, height: size.height / scale };
}

/** A frame in whole points (and never a negative zero, which `+ 0` turns into zero). */
function whole(frame: WindowFrame): WindowFrame {
  const round = (n: number): number => Math.round(n) + 0;
  return { x: round(frame.x), y: round(frame.y), width: round(frame.width), height: round(frame.height) };
}

/** Does `frame` lie wholly inside `area`? */
function liesIn(frame: WindowFrame, area: WindowFrame): boolean {
  return frame.x >= area.x && frame.y >= area.y
    && frame.x + frame.width <= area.x + area.width && frame.y + frame.height <= area.y + area.height;
}



export function openPlace(main: WindowFrame, work: WindowFrame): WindowFrame {
  const width = Math.max(WINDOW_LEAST.width, Math.min(WINDOW_SIZE.width, main.width - 2 * WINDOW_EDGE));
  const height = Math.max(WINDOW_LEAST.height, Math.min(WINDOW_SIZE.height, main.height - WINDOW_UNDER_BAR - 2 * WINDOW_EDGE));
  const right = whole({
    x: main.x + Math.max(WINDOW_EDGE, main.width - WINDOW_EDGE - width),
    y: main.y + WINDOW_UNDER_BAR + WINDOW_EDGE,
    width,
    height,
  });
  const roomy = main.width >= WINDOW_LEAST.width + 2 * WINDOW_EDGE
    && main.height >= WINDOW_LEAST.height + WINDOW_UNDER_BAR + 2 * WINDOW_EDGE;
  if (roomy && liesIn(right, work)) return right;
  const centredWidth = Math.max(WINDOW_LEAST.width, Math.min(WINDOW_SIZE.width, work.width));
  const centredHeight = Math.max(WINDOW_LEAST.height, Math.min(WINDOW_SIZE.height, work.height));
  return whole({
    x: Math.max(work.x, work.x + (work.width - centredWidth) / 2),
    y: Math.max(work.y, work.y + (work.height - centredHeight) / 2),
    width: centredWidth,
    height: centredHeight,
  });
}

/** The window module, as the door loads it. */
type WindowModule = typeof import('@tauri-apps/api/window');

/** WHERE THE WINDOW OPENS (`openPlace`), from main's own outer frame and the work area of the screen main stands on, each
 *  read through Tauri now and put in points by its own scale factor. The door runs in main (its key is drawn on a stage
 *  only, StageWeb), so this window is main. Null when any read fails or a screen cannot be told, and the window is centred. */
async function placeBesideMain({ getCurrentWindow, currentMonitor }: WindowModule): Promise<WindowFrame | null> {
  try {
    const main = getCurrentWindow();
    const [at, size, scale, screen] = await Promise.all([
      main.outerPosition(), main.outerSize(), main.scaleFactor(), currentMonitor(),
    ]);
    if (screen === null) return null;
    const frame = toPoints(at, size, scale);
    const work = toPoints(screen.workArea.position, screen.workArea.size, screen.scaleFactor);
    if (frame === null || work === null) return null;
    const place = openPlace(frame, work);
    return [place.x, place.y, place.width, place.height].every(Number.isFinite) ? place : null;
  } catch {
    return null;
  }
}

/* ---------- the window's ground ---------- */

/** A colour as Tauri takes it (its `Color`): red, green, blue and alpha, each a whole number from 0 to 255. */
export type GroundColor = [number, number, number, number];

/** A plain number, as getComputedStyle writes one. */
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/** One channel of rgb(), held to 0 to 255. */
function channelOf(text: string): number | null {
  return NUMBER.test(text) ? Math.min(255, Math.max(0, Math.round(Number(text)))) : null;
}

/** The alpha of rgba(), a number from 0 to 1 or a percentage, as 0 to 255. */
function alphaOf(text: string): number | null {
  const percent = text.endsWith('%');
  const number = percent ? text.slice(0, -1) : text;
  if (!NUMBER.test(number)) return null;
  return Math.round(Math.min(1, Math.max(0, Number(number) / (percent ? 100 : 1))) * 255);
}

/**
 * A CSS COLOUR AS TAURI TAKES IT, from the forms WebKit's getComputedStyle gives: `rgb(21, 18, 16)`, `rgba(21, 18, 16, 0.5)`,
 * the space form with its slash (`rgb(21 18 16 / 50%)`), `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, and `transparent`.
 * Anything else is null.
 */
export function groundColor(css: string): GroundColor | null {
  const text = css.trim().toLowerCase();
  if (text === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    const digits = hex[1]!;
    const pairs = digits.length <= 4 ? [...digits].map((d) => d + d) : digits.match(/../g)!;
    const [r = '', g = '', b = '', a = 'ff'] = pairs;
    return [parseInt(r, 16), parseInt(g, 16), parseInt(b, 16), parseInt(a, 16)];
  }
  const call = /^rgba?\((.*)\)$/.exec(text);
  if (!call) return null;
  const inner = call[1]!.trim();
  let channels: string[];
  let alpha: string | undefined;
  if (inner.includes(',')) {
    channels = inner.split(',').map((part) => part.trim());
    if (channels.length === 4) alpha = channels.pop();
  } else {
    const halves = inner.split('/').map((part) => part.trim());
    if (halves.length > 2) return null;
    channels = halves[0]!.split(/\s+/);
    alpha = halves[1];
  }
  if (channels.length !== 3) return null;
  const [r, g, b] = channels.map(channelOf);
  const a = alpha === undefined ? 255 : alphaOf(alpha);
  if (r == null || g == null || b == null || a === null) return null;
  return [r, g, b, a];
}

/** THE RUNNING LOOK'S GROUND, as this page paints it now: its body's background colour (base.css paints the body with the
 *  look's `--t-bg`), else its root's, read by getComputedStyle, never a colour typed here. Null for a ground that is not
 *  painted (alpha 0) or cannot be read, which leaves the colour to the Mac, as before. */
export function readGround(doc: Document = document): GroundColor | null {
  try {
    const view = doc.defaultView;
    if (view === null) return null;
    for (const element of [doc.body, doc.documentElement]) {
      if (!element) continue;
      const ground = groundColor(view.getComputedStyle(element).backgroundColor);
      if (ground !== null && ground[3] > 0) return ground;
    }
  } catch {
    /* A page whose style cannot be read gives no ground. */
  }
  return null;
}

/** One event's payload naming a page. */
interface PanePayload { pane?: unknown }

/** What main keeps of a window it opened. */
interface Held { destroy(): Promise<void>; show(): Promise<void>; setFocus(): Promise<void> }

/** The windows main opened and that still stand, by view. */
const standing = new Map<string, Held>();
/** The opens still under way, by view, so a second press waits for the first. */
const opening = new Map<string, Promise<void>>();

/** The project a view name belongs to: null for General's, undefined for a name that is no browser's. */
export function projectOfView(view: string): string | null | undefined {
  if (view === GENERAL_BROWSER_VIEW) return null;
  if (!view.startsWith(BROWSER_VIEW_PREFIX)) return undefined;
  const id = view.slice(BROWSER_VIEW_PREFIX.length);
  return browserViewName(id) === view ? id : undefined;
}

/** The address the window's page loads: the app's own page, with the view, its address and its title in the query. */
export function windowAddress(here: Pick<Location, 'href'>, view: string, address: string, title: string): string {
  const url = new URL(here.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set(WINDOW_QUERY.view, view);
  url.searchParams.set(WINDOW_QUERY.address, address);
  url.searchParams.set(WINDOW_QUERY.title, title);
  return `${url.pathname}${url.search}`;
}

/** A plain window found by its label (never a webview window: see the header). */
async function plainWindow(label: string): Promise<Held | null> {
  const { Window } = await import('@tauri-apps/api/window');
  return Window.getByLabel(label);
}

/** Wait for the window's page to say it listens, for this view. Armed before the window is made, so it is never missed. */
function readyFrom(view: string): { heard: Promise<void>; stop: () => void } {
  let off: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const heard = new Promise<void>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('the window opened, but its page did not start')), READY_WAIT_MS);
    void listen<PanePayload>(EVENT_READY, ({ payload }) => {
      if (payload?.pane === view) resolve();
    }, { target: thisWindowLabel() }).then((un) => {
      if (stopped) un(); else off = un;
    }, reject);
  });
  return {
    heard,
    stop: () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      off?.();
    },
  };
}

/** OPEN `view`'s PAGE IN A WINDOW OF ITS OWN, in the order the header gives. */
export function openBrowserWindow(view: string): Promise<void> {
  const under = opening.get(view);
  if (under) return under;
  const run = openNow(view).finally(() => { opening.delete(view); });
  opening.set(view, run);
  return run;
}

async function openNow(view: string): Promise<void> {
  if (!hasNativeShell()) throw new Error('a page opens in a window of its own only in the SIMUX app');
  const label = browserWindowLabelFor(view);
  if (label === null || projectOfView(view) === undefined) throw new Error(`${view} is not a browser SIMUX made`);
  /* A SECOND PRESS, while the page is in its window, brings that window to the front. */
  if (isTabAway(view)) {
    const held = standing.get(view) ?? await plainWindow(label);
    if (held) {
      await held.show();
      await held.setFocus();
      return;
    }
  }
  /* With the page at home, a window under this label holds nothing: it is left over, and goes before a new one is made. */
  standing.delete(view);
  const stale = await plainWindow(label);
  if (stale) await stale.destroy();
  const page = useStore.getState().browserPages[view];
  if (!page || page.address === '') throw new Error('this browser has no page to move');
  const [{ WebviewWindow }, { LogicalPosition }, windowModule] = await Promise.all([
    import('@tauri-apps/api/webviewWindow'),
    import('@tauri-apps/api/dpi'),
    import('@tauri-apps/api/window'),
  ]);
  /* Where it opens, from main's frame and its screen as they stand now; centred, as before, when either cannot be read. */
  const place = await placeBesideMain(windowModule);
  /* The ground the Mac paints before the page does: the running look's, as main's page paints it now. */
  const ground = readGround();
  const ready = readyFrom(view);
  let child: InstanceType<typeof WebviewWindow> | null = null;
  try {
    /* 1. The window, made as main is made, where the prototype stood it and on the look's ground. */
    child = new WebviewWindow(label, {
      url: windowAddress(window.location, view, page.address, page.title),
      title: page.title || page.address,
      ...(place === null
        ? { width: WINDOW_SIZE.width, height: WINDOW_SIZE.height, center: true }
        : { x: place.x, y: place.y, width: place.width, height: place.height }),
      minWidth: WINDOW_LEAST.width,
      minHeight: WINDOW_LEAST.height,
      ...(ground === null ? {} : { backgroundColor: ground }),
      focus: true,
      resizable: true,
      titleBarStyle: 'overlay',
      hiddenTitle: true,
      trafficLightPosition: new LogicalPosition(WINDOW_LIGHTS.x, WINDOW_LIGHTS.y),
    });
    const made = child;
    /* 2. It stands, and its page listens. */
    await new Promise<void>((resolve, reject) => {
      void made.once('tauri://created', () => resolve());
      void made.once('tauri://error', (event) => reject(new Error(String(event.payload))));
    });
    void made.once('tauri://destroyed', () => {
      if (standing.get(view) === made) standing.delete(view);
    });
    await ready.heard;
    /* 3. The page moves into it. */
    await moveTabOut(view);
    standing.set(view, made);
    /* 4. The window alone is told. */
    await emitTo(label, EVENT_YOURS, { pane: view });
  } catch (err) {
    standing.delete(view);
    if (isTabAway(view)) await moveTabBack(view).catch(() => undefined);
    if (child !== null) await child.destroy().catch(() => undefined);
    throw err;
  } finally {
    ready.stop();
  }
}

/** BRING IT BACK, from the stage: the page comes home, then its window goes. A refused move is the answer; a window that
 *  will not close after its page came home is said in its own line, since the page itself is back. */
export async function bringBrowserBack(view: string): Promise<void> {
  await moveTabBack(view);
  if (!hasNativeShell()) return;
  try {
    const label = browserWindowLabelFor(view);
    const held = standing.get(view) ?? (label === null ? null : await plainWindow(label));
    standing.delete(view);
    if (held) await held.destroy();
  } catch (err) {
    reportFailure(BROWSER_WINDOW_WORDS.notClosed, failureText(err));
  }
}

/* ---------- the window's own half ---------- */

/** What the window was opened with. */
export interface WindowQuery { view: string; address: string; title: string }

/** The window's view, address and title from its query, or null when it names no browser. */
export function readWindowQuery(search: string): WindowQuery | null {
  const query = new URLSearchParams(search);
  const view = query.get(WINDOW_QUERY.view)?.trim() ?? '';
  if (view === '' || browserWindowLabelFor(view) === null || projectOfView(view) === undefined) return null;
  return { view, address: query.get(WINDOW_QUERY.address)?.trim() ?? '', title: query.get(WINDOW_QUERY.title) ?? '' };
}

/** THE WINDOW'S RECORD OF ITS BROWSER: estate.json does not keep browser records, so the window's store is given the one
 *  it holds, from the query; the page's own events keep it current from then on. */
export function seedWindowPage({ view, address, title }: WindowQuery): void {
  const project = projectOfView(view) ?? null;
  useStore.setState((s) => ({ browserPages: { ...s.browserPages, [view]: { project, address, title } } }));
}

/** The views whose page this window holds, and who hears it. */
const holds = new Set<string>();
const holdWatchers = new Set<() => void>();

/** Does this window hold `view`'s page? */
export function windowHolds(view: string): boolean {
  return holds.has(view);
}

/** Whether this window holds `view`'s page, for a component. */
export function useWindowHolds(view: string): boolean {
  const [held, setHeld] = useState(() => holds.has(view));
  useEffect(() => {
    const read = (): void => setHeld(holds.has(view));
    read();
    holdWatchers.add(read);
    return () => { holdWatchers.delete(read); };
  }, [view]);
  return held;
}

function holdNow(view: string): void {
  if (holds.has(view)) return;
  holds.add(view);
  adoptTab(view);
  for (const tell of [...holdWatchers]) tell();
}

/** THE WINDOW LISTENS FOR ITS PAGE, then says it is ready (see the header). Returns what stops it. */
export async function armWindowPage(view: string): Promise<() => void> {
  const off = await listen<PanePayload>(EVENT_YOURS, ({ payload }) => {
    if (payload?.pane === view) holdNow(view);
  }, { target: thisWindowLabel() });
  try {
    await emitTo('main', EVENT_READY, { pane: view });
  } catch (err) {
    off();
    throw err;
  }
  return off;
}

/** PUT BACK ON THE STAGE, from the window: the page comes home, then this window goes. */
export async function putBackOnStage(view: string): Promise<void> {
  await moveTabBack(view);
  holds.delete(view);
  for (const tell of [...holdWatchers]) tell();
  if (!hasNativeShell()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().destroy();
  } catch (err) {
    reportFailure(BROWSER_WINDOW_WORDS.notClosed, failureText(err));
  }
}

/** Tests only: forget every window, every open under way and every page held, as a fresh window starts. */
export function resetBrowserWindowForTest(): void {
  standing.clear();
  opening.clear();
  holds.clear();
  for (const tell of [...holdWatchers]) tell();
}
