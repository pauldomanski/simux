


import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import {
  docPlaceSaver, DOC_PLACE_RESTORE_MS, PLACED_TAG, parsePlace, placetoMessage, readDocPlace,
} from './docPlace';

/** THE LANE THE STAGE PIECE BELONGS TO, for the key a place is kept by: the lane's box and lane (lib/chatPlace
 *  `chatPlaceKey`). Outside a lane's stage there is none, and the key reads empty. */
export const DocPlaceScope = createContext('');

export function useDocPlaceScope(): string {
  return useContext(DocPlaceScope);
}

export interface FramePlace {
  /** The ref of the frame that draws `src`: `ref={frames.ref(src)}`. */
  ref: (src: string) => (node: HTMLIFrameElement | null) => void;
  /** Call from the frame's load: restores his place (if one is kept), then calls `done` once, in under a second. */
  arrive: (src: string, done: () => void) => void;
  /** A frame taken back loaded (lib/keptFrame): it stands at his place already, so it is heard at once. */
  settle: (src: string) => void;
}

/**
 * @param placeKey the document's key (lib/docPlace `docPlaceKey`), or null for a surface that keeps no place (a tile).
 * @param readOnly true for a tile: it opens at his place but never writes one (it is a preview he never scrolls).
 * @param shownSrc the address of the frame on screen, or null while none is.
 */
export function useFramePlace(placeKey: string | null, shownSrc: string | null, readOnly = false): FramePlace {
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const settled = useRef(new Set<string>());
  const waiting = useRef(new Map<string, () => void>());
  const shown = useRef(shownSrc);
  shown.current = shownSrc;
  const saver = useRef<ReturnType<typeof docPlaceSaver> | null>(null);

  /* THE SAVER FOR THIS DOCUMENT, flushed when the document changes and when the piece goes. */
  useEffect(() => {
    if (placeKey === null || readOnly) {
      saver.current = null;
      return undefined;
    }
    const mine = docPlaceSaver(placeKey);
    saver.current = mine;
    return () => {
      mine.flush();
      if (saver.current === mine) saver.current = null;
    };
  }, [placeKey, readOnly]);

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      let from: string | null = null;
      for (const [src, el] of frames.current) {
        if (el.contentWindow !== null && el.contentWindow === event.source) { from = src; break; }
      }
      if (from === null) return;
      if (event.data === PLACED_TAG) {
        waiting.current.get(from)?.();
        return;
      }
      const place = parsePlace(event.data);
      if (place === null) return;
      if (from !== shown.current || !settled.current.has(from)) return;
      saver.current?.push(place);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      for (const finish of Array.from(waiting.current.values())) finish();
    };
  }, []);

  const ref = useCallback((src: string) => (node: HTMLIFrameElement | null): void => {
    if (node === null) frames.current.delete(src);
    else frames.current.set(src, node);
  }, []);

  const arrive = useCallback((src: string, done: () => void): void => {
    const key = placeKey;
    /* What he scrolled a moment ago is written first, so a frame swapped in over the one on screen takes it too. */
    saver.current?.flush();
    const place = key === null || settled.current.has(src) ? null : readDocPlace(key);
    const win = frames.current.get(src)?.contentWindow ?? null;
    if (place === null || win === null) {
      settled.current.add(src);
      done();
      return;
    }
    let over = false;
    const timer = setTimeout(() => finish(), DOC_PLACE_RESTORE_MS);
    function finish(): void {
      if (over) return;
      over = true;
      clearTimeout(timer);
      waiting.current.delete(src);
      settled.current.add(src);
      done();
    }
    waiting.current.set(src, finish);
    try {
      win.postMessage(placetoMessage(place), '*');
    } catch {
      finish();
    }
  }, [placeKey]);

  const settle = useCallback((src: string): void => { settled.current.add(src); }, []);

  return { ref, arrive, settle };
}
