

import { isTauri } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { WebviewWindow, getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { availableMonitors, currentMonitor, getCurrentWindow, type Monitor } from '@tauri-apps/api/window';
import {
  SECOND_SCREEN_WORDS, secondScreenDoor, setSecondScreenDoor, type BackWhy, type ScreensRead, type SecondScreenDoor,
  type SecondScreenMessage, type SendHow,
} from '../../lib/secondScreen';

/** The app's event the two windows talk on. */
export const SECOND_SCREEN_EVENT = 'dmux://second-screen';

/** The page's window's label begins so (App `windowRoleForLabel`), as the detached chat's begins `chat-`. */
export const PAGE_WINDOW_PREFIX = 'page-';

/** How often the displays are read again while the page is over there, in ms. */
export const SCREEN_POLL_MS = 2_000;

/** The page's own window beside the main one, when he pops it out instead with one screen, in points. */
export const POP_SIZE = { w: 1180, h: 780 } as const;
/** How far from the main window's corner a popped out window opens, in points. */
export const POP_OFFSET = { x: 72, y: 56 } as const;

/** One message on the app's event: who said it, to whom, and what. */
export interface SecondScreenWire {
  from: string;
  to: string;
  m: SecondScreenMessage;
}

/** A place and size on his desk, in points. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a display reports of itself (Tauri's Monitor): its place and size in its own pixels, and its scale. */
export interface DisplayRead {
  position: { x: number; y: number };
  size: { width: number; height: number };
  scaleFactor: number;
}

/** A point on his desk, in points. */
export interface Point {
  x: number;
  y: number;
}

/** A display's own scale, never zero. */
function scaleOf(scale: number): number {
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** A DISPLAY'S RECTANGLE IN POINTS: its place and size come in its own pixels, divided by its own scale. */
export function displayRect(monitor: DisplayRead): Rect {
  const s = scaleOf(monitor.scaleFactor);
  return {
    x: monitor.position.x / s,
    y: monitor.position.y / s,
    w: monitor.size.width / s,
    h: monitor.size.height / s,
  };
}

/** Whether a rectangle holds a point. */
export function holds(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x < rect.x + rect.w && point.y >= rect.y && point.y < rect.y + rect.h;
}

/** One display and another are the same display: the same place and size. A display's name can be missing. */
function sameDisplay(a: DisplayRead, b: DisplayRead): boolean {
  return a.position.x === b.position.x && a.position.y === b.position.y
    && a.size.width === b.size.width && a.size.height === b.size.height;
}

/** THE OTHER DISPLAY: the first whose rectangle does not hold the main window's centre; where the centre cannot be
 *  read, the first that is not the main window's own display. Null when there is none. */
export function otherDisplay<T extends DisplayRead>(monitors: readonly T[], centre: Point | null, current: T | null): T | null {
  if (centre !== null) return monitors.find((monitor) => !holds(displayRect(monitor), centre)) ?? null;
  if (current !== null) return monitors.find((monitor) => !sameDisplay(monitor, current)) ?? null;
  return null;
}

/** What a window answers about its place, size and scale. */
interface Placed {
  outerPosition(): Promise<{ x: number; y: number }>;
  outerSize(): Promise<{ width: number; height: number }>;
  scaleFactor(): Promise<number>;
}

/** A WINDOW'S CENTRE IN POINTS, from its place and size in its own pixels; null when it cannot be read. */
export async function windowCentre(win: Placed): Promise<Point | null> {
  try {
    const [position, size, scale] = await Promise.all([win.outerPosition(), win.outerSize(), win.scaleFactor()]);
    const s = scaleOf(scale);
    return { x: (position.x + size.width / 2) / s, y: (position.y + size.height / 2) / s };
  } catch {
    return null;
  }
}

/** A window's place in points; null when it cannot be read. */
async function windowCorner(win: Placed): Promise<Point | null> {
  try {
    const [position, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    const s = scaleOf(scale);
    return { x: position.x / s, y: position.y / s };
  } catch {
    return null;
  }
}

/** The displays now, and where the main window stands among them. */
interface DesksRead {
  monitors: Monitor[];
  current: Monitor | null;
  centre: Point | null;
}

/** READ THE DISPLAYS NOW: availableMonitors(), currentMonitor() and the main window's centre. */
async function readDesk(): Promise<DesksRead> {
  const [monitors, current, centre] = await Promise.all([
    availableMonitors().catch(() => [] as Monitor[]),
    currentMonitor().catch(() => null),
    windowCentre(getCurrentWindow()),
  ]);
  /* A machine that answers nothing, or no list, has no other display to offer. */
  return { monitors: Array.isArray(monitors) ? monitors : [], current: current ?? null, centre };
}

/** HOW MANY DISPLAYS COUNT for the other screen: one when there is no other display to put the page on. */
export function countFor(read: DesksRead): number {
  if (read.monitors.length < 2) return Math.max(read.monitors.length, 1);
  return otherDisplay(read.monitors, read.centre, read.current) === null ? 1 : read.monitors.length;
}

/** WHERE A POPPED OUT PAGE OPENS: beside the main window on its own display, kept inside that display. Null when the
 *  main window cannot be read, and then the window opens in the middle of the main display. */
async function popPlace(read: DesksRead): Promise<Rect | null> {
  const corner = await windowCorner(getCurrentWindow());
  const display = read.current ?? (read.centre === null ? null : read.monitors.find((m) => holds(displayRect(m), read.centre!)) ?? null);
  if (corner === null || display === null) return null;
  const d = displayRect(display);
  const w = Math.min(POP_SIZE.w, d.w);
  const h = Math.min(POP_SIZE.h, d.h);
  const x = Math.min(Math.max(corner.x + POP_OFFSET.x, d.x), d.x + d.w - w);
  const y = Math.min(Math.max(corner.y + POP_OFFSET.y, d.y), d.y + d.h - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** The app's own address, as the detached chat opens it: the window's role comes from its label. */
function ownAddress(): string {
  const url = new URL(window.location.href);
  url.hash = '';
  return `${url.pathname}${url.search}`;
}

/** The page's window standing now, seen from the main window. */
interface Standing {
  label: string;
  how: SendHow;
  win: WebviewWindow | null;
  /** True once the page is on its way home, so its window's own end says nothing more. */
  ending: boolean;
  poll: ReturnType<typeof setInterval> | null;
  offs: Array<() => void>;
}

let seq = 0;

/** A label never used before in this run: `page-<n>`. */
function nextLabel(): string {
  seq += 1;
  return `${PAGE_WINDOW_PREFIX}${seq}`;
}

/** THE MAIN WINDOW'S DOOR: it makes the page's window, places it, watches it, and talks to it. */
export function nativeMainDoor(): SecondScreenDoor {
  const me = getCurrentWebviewWindow().label;
  const hearers = new Set<(message: SecondScreenMessage) => void>();
  let page: Standing | null = null;

  const tell = (message: SecondScreenMessage): void => {
    for (const hear of [...hearers]) hear(message);
  };

  void getCurrentWebviewWindow().listen<SecondScreenWire>(SECOND_SCREEN_EVENT, ({ payload }) => {
    /* Only the window this send opened is heard: a stale page window saying hello never takes a new send. */
    if (payload === null || typeof payload !== 'object' || payload.to !== me) return;
    if (page === null || payload.from !== page.label) return;
    tell(payload.m);
  }).catch(() => undefined);

  const stopWatching = (standing: Standing): void => {
    if (standing.poll !== null) clearInterval(standing.poll);
    standing.poll = null;
    for (const off of standing.offs.splice(0)) {
      try { off(); } catch { /* already gone */ }
    }
  };

  const destroy = (standing: Standing): void => {
    standing.ending = true;
    stopWatching(standing);
    const gone = (win: WebviewWindow | null): void => {
      if (win === null) return;
      void win.destroy().catch(() => undefined);
    };
    if (standing.win !== null) gone(standing.win);
    else void WebviewWindow.getByLabel(standing.label).then(gone, () => undefined);
  };

  /** THE PAGE COMES HOME ON ITS OWN, with its one plain line; what is left of its window closes. */
  const comeHome = (label: string, why: BackWhy): void => {
    const standing = page;
    if (standing === null || standing.label !== label || standing.ending) return;
    standing.ending = true;
    stopWatching(standing);
    tell({ t: 'back', from: 'page', why });
    if (page === standing) {
      page = null;
      destroy(standing);
    }
  };

  /** IS THE PAGE STILL ON ANOTHER SCREEN? One display left, or its window on the main window's display, brings it home. */
  let checking = false;
  const check = async (standing: Standing): Promise<void> => {
    if (checking || standing.ending || standing.win === null) return;
    checking = true;
    try {
      const monitors = await availableMonitors();
      if (standing.ending || !Array.isArray(monitors)) return;
      if (monitors.length < 2) {
        comeHome(standing.label, 'screen');
        return;
      }
      const [mainCentre, pageCentre] = await Promise.all([windowCentre(getCurrentWindow()), windowCentre(standing.win)]);
      if (standing.ending || mainCentre === null || pageCentre === null) return;
      const mainDisplay = monitors.find((monitor) => holds(displayRect(monitor), mainCentre)) ?? null;
      if (mainDisplay !== null && holds(displayRect(mainDisplay), pageCentre)) comeHome(standing.label, 'moved');
    } catch {
      /* A read that fails says nothing; the next one may. */
    } finally {
      checking = false;
    }
  };

  const watch = (standing: Standing, win: WebviewWindow): void => {
    standing.poll = setInterval(() => { void check(standing); }, SCREEN_POLL_MS);
    const on = (listening: Promise<() => void>): void => {
      void listening.then((off) => {
        if (standing.ending) off();
        else standing.offs.push(off);
      }, () => undefined);
    };
    on(win.onMoved(() => { void check(standing); }));
    on(win.onScaleChanged(() => { void check(standing); }));
  };

  /** OPEN THE PAGE'S WINDOW: read the displays, place it, and put it full screen on the other one. */
  const place = async (standing: Standing, title: string): Promise<void> => {
    const read = await readDesk();
    if (page !== standing) return;
    let at: Rect | null = null;
    if (standing.how === 'other') {
      const other = read.monitors.length < 2 ? null : otherDisplay(read.monitors, read.centre, read.current);
      if (other === null) {
        comeHome(standing.label, 'screen');
        return;
      }
      at = displayRect(other);
    } else {
      at = await popPlace(read);
      if (page !== standing) return;
    }
    const win = new WebviewWindow(standing.label, {
      url: ownAddress(),
      title: SECOND_SCREEN_WORDS.windowLabel(title),
      ...(at === null
        ? { width: POP_SIZE.w, height: POP_SIZE.h, center: true }
        : { x: Math.round(at.x), y: Math.round(at.y), width: Math.round(at.w), height: Math.round(at.h) }),
      focus: false,
    });
    standing.win = win;
    void win.once('tauri://destroyed', () => { comeHome(standing.label, 'closed'); }).catch(() => undefined);
    try {
      await new Promise<void>((resolve, reject) => {
        void win.once('tauri://created', () => resolve());
        void win.once('tauri://error', (event) => reject(new Error(String(event.payload))));
      });
    } catch {
      comeHome(standing.label, 'failed');
      return;
    }
    if (standing.ending) return;
    if (standing.how === 'other') {
      try {
        await win.setFullscreen(true);
      } catch {
        /* A window that cannot go full screen still stands on the other display, at its whole size. */
      }
      if (standing.ending) return;
      watch(standing, win);
    }
    /* TYPING STAYS ON SCREEN ONE. */
    try { await getCurrentWindow().setFocus(); } catch { /* the box is ready either way */ }
  };

  return {
    screens: async (): Promise<ScreensRead> => {
      try {
        return { count: countFor(await readDesk()) };
      } catch {
        return { count: 1 };
      }
    },
    open: (how, title) => {
      if (page !== null) {
        const was = page;
        page = null;
        destroy(was);
      }
      const standing: Standing = { label: nextLabel(), how, win: null, ending: false, poll: null, offs: [] };
      page = standing;
      void place(standing, title).catch(() => { comeHome(standing.label, 'failed'); });
      return true;
    },
    close: () => {
      const standing = page;
      if (standing === null) return;
      page = null;
      destroy(standing);
    },
    focusHere: () => {
      void getCurrentWindow().setFocus().catch(() => undefined);
    },
    post: (message) => {
      const standing = page;
      if (standing === null) return;
      const wire: SecondScreenWire = { from: me, to: standing.label, m: message };
      void emitTo(standing.label, SECOND_SCREEN_EVENT, wire).catch(() => undefined);
    },
    listen: (hear) => {
      hearers.add(hear);
      return () => { hearers.delete(hear); };
    },
  };
}

/** THE PAGE'S WINDOW'S DOOR: it hears the main window, answers it, and closes itself, also when the main window goes.
 *  It makes no window. */
export function nativePageDoor(): SecondScreenDoor {
  const own = getCurrentWebviewWindow();
  const me = own.label;
  const hearers = new Set<(message: SecondScreenMessage) => void>();
  void own.listen<SecondScreenWire>(SECOND_SCREEN_EVENT, ({ payload }) => {
    if (payload === null || typeof payload !== 'object' || payload.to !== me || payload.from !== 'main') return;
    for (const hear of [...hearers]) hear(payload.m);
  }).catch(() => undefined);
  /* THE MAIN WINDOW GONE (SIMUX quit or its window closed), this window goes too: a page alone on his other screen
   * would answer to nobody. */
  void WebviewWindow.getByLabel('main').then((main) => {
    if (main === null) return undefined;
    return main.once('tauri://destroyed', () => { void own.destroy().catch(() => undefined); });
  }).catch(() => undefined);
  return {
    screens: () => ({ count: 1 }),
    open: () => false,
    close: () => {
      void own.destroy().catch(() => undefined);
    },
    post: (message) => {
      const wire: SecondScreenWire = { from: me, to: 'main', m: message };
      void emitTo('main', SECOND_SCREEN_EVENT, wire).catch(() => undefined);
    },
    listen: (hear) => {
      hearers.add(hear);
      return () => { hearers.delete(hear); };
    },
  };
}



export const SECOND_SCREEN_IN_APP = false;

/** SET THE REAL APP'S DOOR (main.tsx), for the main window and the page's window, only while {@link SECOND_SCREEN_IN_APP}
 *  is on, only in a real window, and only where no door is set yet (the prototype sets its own before the app's entry
 *  runs). */
export function armSecondScreenNative(role: string, on: boolean = SECOND_SCREEN_IN_APP): void {
  if (!on || !isTauri() || secondScreenDoor() !== null) return;
  if (role === 'main') setSecondScreenDoor(nativeMainDoor());
  else if (role === 'page-window') setSecondScreenDoor(nativePageDoor());
}

/** Back to the first state, for a test. */
export function resetPageWindowNativeForTest(): void {
  seq = 0;
}
