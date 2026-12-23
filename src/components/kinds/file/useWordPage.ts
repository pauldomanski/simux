

import { useEffect, useMemo, useState } from 'react';
import { readFile } from '@tauri-apps/plugin-fs';
import { useStore } from '../../../store/useStore';
import { readRemoteBytes } from '../../../lib/doc';
import { readWordFile, wordPageDocument, WORD_UNREADABLE, type WordRead } from '../../../lib/docxPage';
import { readSheetFile, sheetPageDocument, SHEET_UNREADABLE, type SheetRead } from '../../../lib/xlsxPage';
import { deckPageDocument, readPptxFile, DECK_UNREADABLE, type DeckRead } from '../../../lib/pptxPage';
import { READER_PAGE_TOKENS, type ReaderLook, type ReaderPageToken } from '../../../lib/readerPage';
import { extensionOf } from '../../../lib/openTarget';
import { expandHome } from '../../../lib/reveal';
import { selectedTheme } from '../../../lib/themes';
import { documentKey, type ReadableLocation } from '../../../types/estate';
import type { PageReader } from '../slug';

/** How many files are kept read: the newest go on, the oldest go first. Each holds its pictures inline. */
export const WORD_PAGES_KEPT = 6;

/** The most a file may weigh here. The core's own read holds a lane host's file to 4 MB already. */
const FILE_MAX = 32 * 1024 * 1024;

/** Each reader's one plain line for a file it cannot read here. */
export const PAGE_UNREADABLE: Readonly<Record<PageReader, string>> = {
  word: WORD_UNREADABLE, sheet: SHEET_UNREADABLE, deck: DECK_UNREADABLE,
};

/** A file read by its reader: its page's makings, or the reader's one line. */
export type PageRead = WordRead | SheetRead | DeckRead;

const kept = new Map<string, PageRead>();
const going = new Map<string, Promise<PageRead>>();

/** The kept read's key: the file, and the reader it was read by. */
const keyOf = (target: ReadableLocation, reader: PageReader): string => `${reader}\n${documentKey(target)}`;

/** A file's bytes: off its lane host by the held connection, or off this Mac. */
async function bytesOf(target: ReadableLocation): Promise<{ bytes: Uint8Array } | { detail: string }> {
  if (target.kind === 'remote') return readRemoteBytes(target.host, target.path);
  try {
    return { bytes: await readFile(await expandHome(target.path)) };
  } catch (error) {
    return { detail: error instanceof Error ? error.message : String(error) };
  }
}

/** The bytes through the file's own reader. */
function readBytes(bytes: Uint8Array, reader: PageReader, target: ReadableLocation): PageRead {
  if (reader === 'word') return readWordFile(bytes);
  if (reader === 'deck') return readPptxFile(bytes);
  const name = target.path.split('/').pop() ?? target.path;
  return readSheetFile(bytes, extensionOf(target.path), name.replace(/\.[^.]+$/, ''));
}

/** The file as last read here, or null when it has not been read yet. */
export function filePageNow(target: ReadableLocation, reader: PageReader): PageRead | null {
  return kept.get(keyOf(target, reader)) ?? null;
}

/** A Word file as last read here, or null. */
export function wordPageNow(target: ReadableLocation): WordRead | null {
  return filePageNow(target, 'word') as WordRead | null;
}

/** READ THE FILE, once at a time, and keep a page that read. A file that did not read is answered and not kept, so the
 *  next open asks again. Never rejects. */
export function readFilePage(target: ReadableLocation, reader: PageReader): Promise<PageRead> {
  const key = keyOf(target, reader);
  const now = going.get(key);
  if (now !== undefined) return now;
  const line = PAGE_UNREADABLE[reader];
  const asked = bytesOf(target).then((got): PageRead => {
    if ('detail' in got) return { kind: 'failed', line, detail: got.detail };
    if (got.bytes.length > FILE_MAX) return { kind: 'failed', line, detail: `${got.bytes.length} bytes is more than a file read here` };
    return readBytes(got.bytes, reader, target);
  }, (error: unknown): PageRead => ({
    kind: 'failed', line, detail: error instanceof Error ? error.message : String(error),
  })).then((read) => {
    going.delete(key);
    if (read.kind !== 'failed') {
      kept.delete(key);
      kept.set(key, read);
      while (kept.size > WORD_PAGES_KEPT) {
        const oldest = kept.keys().next().value;
        if (oldest === undefined) break;
        kept.delete(oldest);
      }
    }
    return read;
  });
  going.set(key, asked);
  return asked;
}

/** A Word file, read once at a time and kept. */
export function readWordPage(target: ReadableLocation): Promise<WordRead> {
  return readFilePage(target, 'word') as Promise<WordRead>;
}

/** Every file forgotten, for a test. */
export function forgetWordPagesForTest(): void {
  kept.clear();
  going.clear();
}

/** The app's own `@font-face` rules for its two faces, Inter and JetBrains Mono, read off its own sheets, each file they
 *  name made a whole address (against its sheet's own), so the reader's frame fetches the same files the app does. */
function appFaces(): string {
  const rules: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    const base = sheet.href ?? document.baseURI;
    for (const rule of Array.from(list)) {
      const text = rule.cssText;
      if (!text.startsWith('@font-face') || !/font-family:\s*["']?(Inter Variable|JetBrains Mono Variable)/i.test(text)) continue;
      rules.push(text.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, quote: string, address: string) => {
        if (/^data:/i.test(address)) return whole;
        try {
          return `url(${quote}${new URL(address, base).href}${quote})`;
        } catch {
          return whole;
        }
      }));
    }
  }
  return rules.join('\n');
}

/** The register in front, as a page wears it: its light, and its token values off the app's root. */
export function pageLook(root: HTMLElement = document.documentElement): ReaderLook {
  const style = getComputedStyle(root);
  const tokens: Partial<Record<ReaderPageToken, string>> = {};
  for (const name of READER_PAGE_TOKENS) {
    const value = style.getPropertyValue(name).trim();
    if (value !== '') tokens[name] = value;
  }
  return { scheme: root.dataset.register === 'paper' ? 'light' : 'dark', tokens, fonts: appFaces() };
}

/** The register in front, as a Word page wears it. */
export const wordPageLook = pageLook;

/** A read file's page, as the reader's frame draws it, in this look. */
function pageDocumentOf(read: PageRead, look: ReaderLook): string | null {
  switch (read.kind) {
    case 'page': return wordPageDocument(read, look);
    case 'sheets': return sheetPageDocument(read, look);
    case 'deck': return deckPageDocument(read, look);
    default: return null;
  }
}

/** What the stage draws for a file: still reading, its page as the reader's frame draws it, or the one line. */
export type FilePage =
  | { state: 'reading' }
  | { state: 'page'; title: string | null; document: string }
  | { state: 'failed'; line: string };

/** A Word file's page, as the stage draws it. */
export type WordPage = FilePage;

/** THE FILE'S PAGE for the stage: read once and kept, worn in the register in front, drawn again on a flip. */
export function useFilePage(target: ReadableLocation | null, reader: PageReader): FilePage {
  const key = target === null ? '' : keyOf(target, reader);
  const [read, setRead] = useState<PageRead | null>(() => (target === null ? null : filePageNow(target, reader)));
  useEffect(() => {
    if (target === null) return undefined;
    const now = filePageNow(target, reader);
    if (now !== null) {
      setRead(now);
      return undefined;
    }
    setRead(null);
    let here = true;
    void readFilePage(target, reader).then((next) => { if (here) setRead(next); });
    return () => { here = false; };
    /* The key names the file and its reader; the target is a new object on every draw. */
  }, [key]);
  /* The register's values are read off the root after the theme has been written there (lib/registerBinding writes it
   * in its own subscription, before this draw), so the page wears the register he just chose. */
  const theme = useStore((s) => selectedTheme(s));
  const look = useStore((s) => s.look);
  const page = useMemo(
    () => (read === null || read.kind === 'failed' ? null : pageDocumentOf(read, pageLook())),
    [read, theme, look],
  );
  const line = PAGE_UNREADABLE[reader];
  if (target === null) return { state: 'failed', line };
  if (read === null) return { state: 'reading' };
  if (read.kind === 'failed' || page === null) return { state: 'failed', line };
  return { state: 'page', title: read.title, document: page };
}

/** THE WORD FILE'S PAGE for the stage. */
export function useWordPage(target: ReadableLocation | null): WordPage {
  return useFilePage(target, 'word');
}
