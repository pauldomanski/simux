

import { useEffect, useState } from 'react';
import { loadDoc } from '../../../lib/doc';
import type { ReadableLocation } from '../../../types/estate';
import type { Size } from './view';

export type PictureRead =
  | { kind: 'reading' }
  | { kind: 'picture'; src: string; own: Size | null }
  | { kind: 'miss'; detail: string };

/** How many pictures are kept. A server picture is kept as its bytes, so the list stays short. */
export const PICTURES_KEPT = 8;

const kept = new Map<string, { src: string; own: Size | null }>();

function keyOf(target: ReadableLocation): string {
  return JSON.stringify(target.kind === 'remote' ? ['remote', target.host, target.path] : ['local', target.path]);
}

function keep(key: string, value: { src: string; own: Size | null }): void {
  kept.delete(key);
  kept.set(key, value);
  while (kept.size > PICTURES_KEPT) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

/** What is kept for a picture, if anything. */
export function keptPicture(target: ReadableLocation): { src: string; own: Size | null } | null {
  return kept.get(keyOf(target)) ?? null;
}

/** Note a picture's own size once the page has drawn it, so the next opening lays it out before it decodes. */
export function keepPictureSize(target: ReadableLocation, src: string, own: Size): void {
  const key = keyOf(target);
  const was = kept.get(key);
  if (was !== undefined && was.src === src) keep(key, { src, own });
}

/** Forget every kept picture (for tests). */
export function forgetPictures(): void {
  kept.clear();
}

/** Read the picture a target names, at once from what is kept, else through the app's reader. */
export function usePictureSrc(target: ReadableLocation | null, missWords: string): PictureRead {
  const [read, setRead] = useState<PictureRead>(() => {
    const was = target === null ? null : keptPicture(target);
    return was === null ? { kind: 'reading' } : { kind: 'picture', ...was };
  });
  useEffect(() => {
    if (target === null) return undefined;
    const was = keptPicture(target);
    if (was !== null) {
      setRead((now) => (now.kind === 'picture' && now.src === was.src ? now : { kind: 'picture', ...was }));
      return undefined;
    }
    let live = true;
    setRead({ kind: 'reading' });
    void loadDoc(target, 'image').then((got) => {
      if (!live) return;
      if (got.kind === 'image') {
        keep(keyOf(target), { src: got.src, own: null });
        setRead({ kind: 'picture', src: got.src, own: null });
      } else {
        setRead({ kind: 'miss', detail: got.kind === 'failed' ? got.detail : missWords });
      }
    }).catch(() => {
      if (live) setRead({ kind: 'miss', detail: missWords });
    });
    return () => { live = false; };
  }, [target, missWords]);
  return read;
}
