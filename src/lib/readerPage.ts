/* THE PAGE A FILE IS READ AS, AROUND ITS BODY: the shell the spreadsheet reader (lib/xlsxPage) and the slide deck reader
 * (lib/pptxPage) hand SIMUX's stage reader, beside the Word reader's own (lib/docxPage `wordPageDocument`).
 *
 * The reader's frame is sealed from the app's own sheets, so the page carries its whole look in its own sheet, in the
 * register's token values the reader reads off the app's root and hands in (components/kinds/file/useWordPage
 * `pageLook`), and the app's own two faces. Ink and Paper each draw it in their own light.
 *
 * PURE: no store, no fetch, no DOM. */
import { escapeHtml } from './ooxmlPackage';
import { WORD_PAGE_TOKENS, type WordPageLook } from './docxPage';

/** The register tokens a sheet or a deck page uses: the Word page's, and the few a grid and its names add. */
export const READER_PAGE_TOKENS = [
  ...WORD_PAGE_TOKENS,
  '--t-active', '--t-line', '--type-label', '--type-small', '--type-small-lg', '--type-body-lg', '--type-title',
  '--type-prose', '--radius-card', '--radius-row', '--ring', '--ring-offset',
] as const;

export type ReaderPageToken = (typeof READER_PAGE_TOKENS)[number];

/** What the page wears: the register's light, its token values, and the app's own faces. */
export interface ReaderLook {
  scheme: WordPageLook['scheme'];
  tokens: Readonly<Partial<Record<ReaderPageToken, string>>>;
  fonts: string;
}

/** A token value that stays a value: nothing that could close the rule or the sheet. */
const cleanValue = (value: string): string | null => (/[<>{};]/.test(value) || value.trim() === '' ? null : value.trim());

/** THE PAGE: its title, its sheet over the register's own values, and its body. */
export function readerPageDocument(title: string | null, look: ReaderLook, sheet: string, body: string): string {
  const tokens = READER_PAGE_TOKENS.flatMap((name) => {
    const value = cleanValue(look.tokens[name] ?? '');
    return value === null ? [] : [`${name}:${value}`];
  });
  const fonts = /</.test(look.fonts) ? '' : look.fonts;
  const named = title === null ? '' : `<title>${escapeHtml(title)}</title>`;
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `${named}<style>${fonts}:root{color-scheme:${look.scheme === 'light' ? 'light' : 'dark'};${tokens.join(';')}}${sheet}</style>`
    + `</head><body>${body}</body></html>`;
}

/** The document's own title, from its core properties, or null. */
export function coreTitleOf(doc: Document | null): string | null {
  if (doc === null) return null;
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (el.localName === 'title') {
      const title = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      return title === '' ? null : title;
    }
  }
  return null;
}
