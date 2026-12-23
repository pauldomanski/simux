

import { useEffect, useRef, useState } from 'react';
import { reportFailure } from '../../lib/alert';
import { MEDIA_DOOR_TIMEOUT_MS } from '../../lib/mediaDoor';
import { writeClipboard } from '../../lib/pasteboard';
import { saveDataLink, saveFailedLine } from '../../lib/webLink';
import type { PageExtras } from '../../lib/pageExtras';
import css from './HtmlPage.module.css';

export const EXTRAS_WORDS = {
  copy: 'Copy text',
  copied: 'Copied',
  save: 'Save',
  saveFailed: 'That file could not be read',
} as const;

const COPIED_MS = 2_000;

/** His pasteboard through the app's own door (the route kinds/writing uses), and in a plain browser the browser's. */
async function copyText(text: string): Promise<void> {
  try {
    await writeClipboard(text);
    return;
  } catch { /* outside the Mac app there is no native pasteboard; the browser's own is next */ }
  const board = (globalThis.navigator as Navigator | undefined)?.clipboard;
  if (board?.writeText === undefined) throw new Error('no pasteboard');
  await board.writeText(text);
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { resolve(typeof reader.result === 'string' ? reader.result : ''); };
    reader.onerror = () => { reject(new Error(EXTRAS_WORDS.saveFailed)); };
    reader.readAsDataURL(blob);
  });
}

/** Fetch one door file and save it under its name. Never throws: one plain line on any failure. */
async function saveFromDoor(address: string, name: string): Promise<void> {
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control === null ? null : setTimeout(() => { control.abort(); }, MEDIA_DOOR_TIMEOUT_MS * 4);
  try {
    const answer = await fetch(address, { cache: 'no-store', ...(control === null ? {} : { signal: control.signal }) });
    if (!answer.ok) throw new Error(EXTRAS_WORDS.saveFailed);
    const url = await readAsDataUrl(await answer.blob());
    if (!url.startsWith('data:')) throw new Error(EXTRAS_WORDS.saveFailed);
    await saveDataLink(url, name);
  } catch {
    saveFailedLine('it could not be read');
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export default function PageExtrasRow({ extras, canSave }: { extras: PageExtras; canSave: boolean }): JSX.Element | null {
  const [copied, setCopied] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  const links = canSave ? extras.links : [];
  if (extras.texts.length === 0 && links.length === 0) return null;
  const copy = (index: number): void => {
    void copyText(extras.texts[index] ?? '').then(() => {
      setCopied(index);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => { setCopied(null); }, COPIED_MS);
    }, () => {
      reportFailure('That text could not be copied.');
    });
  };
  return (
    <div className={css.extras} data-page-extras="">
      {extras.texts.map((_, index) => (
        <button
          // eslint-disable-next-line react/no-array-index-key
          key={`copy-${index}`}
          type="button"
          className={css.extrasDoor}
          data-page-extras-copy=""
          onClick={() => { copy(index); }}
        >
          {copied === index ? EXTRAS_WORDS.copied : extras.texts.length > 1 ? `${EXTRAS_WORDS.copy} ${index + 1}` : EXTRAS_WORDS.copy}
        </button>
      ))}
      {links.map((link, index) => (
        <button
          // eslint-disable-next-line react/no-array-index-key
          key={`save-${index}`}
          type="button"
          className={css.extrasDoor}
          data-page-extras-save=""
          onClick={() => { void saveFromDoor(link.address, link.name); }}
        >
          {`${EXTRAS_WORDS.save} ${link.name}`}
        </button>
      ))}
    </div>
  );
}
