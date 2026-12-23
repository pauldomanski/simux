


import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { docPlaceSaver, readDocPlace } from './docPlace';

export function useScrollPlace(placeKey: string | null, ready: boolean): (node: HTMLElement | null) => void {
  const key = useRef(placeKey);
  key.current = placeKey;
  const isReady = useRef(ready);
  isReady.current = ready;
  const saver = useRef<ReturnType<typeof docPlaceSaver> | null>(null);
  const box = useRef<HTMLElement | null>(null);
  const off = useRef<(() => void) | null>(null);
  /* The box and key a restore has been tried for. */
  const tried = useRef<{ node: HTMLElement; key: string } | null>(null);

  useEffect(() => {
    if (placeKey === null) {
      saver.current = null;
      return undefined;
    }
    const mine = docPlaceSaver(placeKey);
    saver.current = mine;
    return () => { mine.flush(); if (saver.current === mine) saver.current = null; };
  }, [placeKey]);

  const restore = useCallback((): void => {
    const node = box.current;
    const k = key.current;
    if (node === null || k === null || !isReady.current) return;
    if (tried.current !== null && tried.current.node === node && tried.current.key === k) return;
    tried.current = { node, key: k };
    const want = readDocPlace(k);
    if (want !== null) {
      node.scrollLeft = want.x;
      node.scrollTop = want.y;
    }
  }, []);

  const attach = useCallback((node: HTMLElement | null): void => {
    if (box.current === node) return;
    off.current?.();
    off.current = null;
    box.current = node;
    if (node === null) return;
    const onScroll = (): void => {
      const t = tried.current;
      if (t === null || t.node !== node || t.key !== key.current) return;
      saver.current?.push({ x: node.scrollLeft, y: node.scrollTop });
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    off.current = () => node.removeEventListener('scroll', onScroll);
    restore();
  }, [restore]);

  /* The document may be ready after its box is there (the words arrive), or another document may take the box. */
  useLayoutEffect(() => { restore(); }, [ready, placeKey, restore]);
  useEffect(() => () => { off.current?.(); off.current = null; }, []);
  return attach;
}
