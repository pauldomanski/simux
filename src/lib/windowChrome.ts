

import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { app as tauriApp } from '../../src-tauri/tauri.conf.json';

/** The attribute on `document.documentElement` that says no Mac buttons stand at the bar's left. */
export const FULLSCREEN_ATTR = 'data-fullscreen';
/** The custom property on the root that carries the zoom button's right edge, in CSS px. */
export const MAC_BUTTONS_END_PROP = '--mac-buttons-end';
/** macOS's three window buttons, from the close button's left edge to the zoom button's right edge: three 12 px discs on
 *  a 20 px pitch. */
export const MAC_BUTTONS_RUN = 52;
/** How long boot waits for the first read before it draws anyway. */
export const FIRST_READ_WAIT_MS = 400;

/** The zoom button's right edge in CSS px: where the main window's config places the close button, plus the run. */
export function macButtonsEnd(): number {
  const main = tauriApp.windows.find((w) => w.label === 'main') ?? tauriApp.windows[0];
  const x = main?.trafficLightPosition?.x;
  return (typeof x === 'number' && Number.isFinite(x) ? x : 0) + MAC_BUTTONS_RUN;
}

/** Is the no buttons layout standing now? For tests and the harness. */
export function noMacButtons(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(FULLSCREEN_ATTR);
}

export interface WindowChrome {
  /** Settles when the first read has landed. */
  ready: Promise<void>;
  /** Removes every listener, the attribute and the property. */
  stop: () => void;
}

let armed: WindowChrome | null = null;

/** Arm the read for the life of the window. Idempotent. */
export function armWindowChrome(): WindowChrome {
  if (armed) return armed;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ready: Promise.resolve(), stop: () => undefined };
  }
  const root = document.documentElement;
  let live = true;
  const stops: Array<() => void> = [];
  const draw = (noButtons: boolean): void => {
    if (live) root.toggleAttribute(FULLSCREEN_ATTR, noButtons);
  };
  root.style.setProperty(MAC_BUTTONS_END_PROP, `${macButtonsEnd()}px`);

  let ready: Promise<void> = Promise.resolve();
  let current: ReturnType<typeof getCurrentWindow> | null = null;
  if (isTauri()) {
    try {
      current = getCurrentWindow();
    } catch {
      current = null;
    }
  }
  if (current === null) {
    /* No Tauri window to ask: a web page. No Mac buttons, ever. */
    draw(true);
  } else {
    const win = current;
    let reading = false;
    let again = false;
    const read = async (): Promise<void> => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          let full: unknown;
          try {
            full = await win.isFullscreen();
          } catch {
            full = undefined;
          }
          /* Only a window that says false shows the Mac's buttons. */
          draw(full !== false);
        } while (again && live);
      } finally {
        reading = false;
      }
    };
    ready = read();
    try {
      void win.onResized(() => { void read(); }).then((unlisten) => {
        if (live) stops.push(unlisten);
        else unlisten();
      }).catch(() => undefined);
    } catch {
      /* No resize events to hear: the first read stands. */
    }
  }

  const stop = (): void => {
    if (!live) return;
    live = false;
    armed = null;
    for (const off of stops) {
      try {
        off();
      } catch {
        /* A listener that will not come off must not cost the others. */
      }
    }
    root.removeAttribute(FULLSCREEN_ATTR);
    root.style.removeProperty(MAC_BUTTONS_END_PROP);
  };
  armed = { ready, stop };
  return armed;
}

/** The first read, or FIRST_READ_WAIT_MS, whichever comes first: boot waits on this before the first paint, and a page
 *  whose window never answers is never held longer. */
export function windowChromeSettled(ms: number = FIRST_READ_WAIT_MS): Promise<void> {
  const chrome = armWindowChrome();
  return Promise.race([
    chrome.ready.catch(() => undefined),
    new Promise<void>((done) => { setTimeout(done, ms); }),
  ]);
}
