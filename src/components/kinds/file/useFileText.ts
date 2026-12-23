

import { useEffect, useState } from 'react';
import { loadDoc } from '../../../lib/doc';
import type { ReadableLocation } from '../../../types/estate';
import { LruMap } from '../../../lib/lruMap';
import { registerPageMemory } from '../../../lib/pageMemory';

export type FileText =
  | { state: 'reading' }
  | { state: 'read'; text: string; bytes: number }
  | { state: 'failed'; detail: string };

/** PAGE MEMORY CAP (task 1028): at most 16 (lib/lruMap PAGE_CACHE_ENTRIES) files' words are kept, the least recently used dropped;
 *  a dropped file is read again the next time it is opened. */
const READ = new LruMap<string, FileText>();
const READING = new Map<string, Promise<FileText>>();

function keyOf(location: ReadableLocation): string {
  return `${location.kind}\n${location.kind === 'remote' ? location.host : ''}\n${location.path}`;
}

/** What the file words cache holds, for the page memory line (lib/pageMemory). */
export function fileTextsSize(): { entries: number; chars: number } {
  let chars = 0;
  for (const v of READ.values()) if (v.state === 'read') chars += v.text.length;
  return { entries: READ.size, chars };
}
registerPageMemory('fileText', () => fileTextsSize());

/** What has been read for a file already, or null: the first frame's words. */
export function fileTextNow(location: ReadableLocation | null): FileText | null {
  return location === null ? null : READ.get(keyOf(location)) ?? null;
}

/** Read a file's words once; a second ask for the same file shares the first read. */
export function readFileText(location: ReadableLocation, kind: 'text' | 'markdown'): Promise<FileText> {
  const key = keyOf(location);
  const done = READ.get(key);
  if (done !== undefined && done.state !== 'reading') return Promise.resolve(done);
  const going = READING.get(key);
  if (going !== undefined) return going;
  const read = loadDoc(location, kind).then(
    (load): FileText => {
      if (load.kind === 'text' || load.kind === 'markdown') {
        return { state: 'read', text: load.text, bytes: new TextEncoder().encode(load.text).byteLength };
      }
      return { state: 'failed', detail: load.kind === 'failed' ? load.detail : 'SIMUX cannot show this file as words' };
    },
    (err: unknown): FileText => ({ state: 'failed', detail: err instanceof Error ? err.message : String(err) }),
  ).then((settled) => {
    READING.delete(key);
    /* A failed read is not kept, so the next open asks again: a file that was not there yet may be there now. */
    if (settled.state === 'read') READ.set(key, settled);
    return settled;
  });
  READING.set(key, read);
  return read;
}

/** THE FILE'S WORDS FOR A CARD: what was read already in the first frame, else `reading` until the one read lands.
 *  Null for a file SIMUX does not read (no location or no kind). */
export function useFileText(location: ReadableLocation | null, kind: 'text' | 'markdown' | null): FileText | null {
  const [text, setText] = useState<FileText | null>(() => (
    location === null || kind === null ? null : fileTextNow(location) ?? { state: 'reading' }
  ));
  const key = location === null || kind === null ? null : `${kind}\n${keyOf(location)}`;
  useEffect(() => {
    if (location === null || kind === null) {
      setText(null);
      return undefined;
    }
    const now = fileTextNow(location);
    if (now !== null) {
      setText(now);
      return undefined;
    }
    let here = true;
    setText((was) => (was !== null && was.state === 'reading' ? was : { state: 'reading' }));
    void readFileText(location, kind).then((settled) => { if (here) setText(settled); });
    return () => { here = false; };
    // The key names the file and the kind; the location object may be remade on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return text;
}

/** Every kept read forgotten, for a test. */
export function forgetFileTextsForTest(): void {
  READ.clear();
  READING.clear();
}
