/**
 * THE SUGGESTIONS BAND UNDER THE ADDRESS (browser build 1, step B1, 16 Oct 2026), drawn from the sheet's `.bs-sug` and
 * `.bs-sg` (tiles/stage/browser-stage.css and browser-stage.js `suggestions`) in the app's own tokens.
 *
 * It is an ORDINARY ROW OF THE BODY'S COLUMN, right under the page bar, so it pushes the page down by its height and
 * nothing of SIMUX's stands over the page. Its height is the band's padding (6 above, 8 below) and 34 points for each row,
 * set inline from these constants so a test reads it. The rows come from lib/browserWords `suggestionRows`: the first is
 * what Enter does, then up to three of the browser's session pages. No request of any kind is made here.
 *
 * A press takes a row on the pointer's DOWN, with its default prevented, so the field never loses the keyboard first (its
 * blur would close the band before the press landed). The press also answers a click, for a keyboard-less pointer.
 */
import type { SuggestionRow } from '../../../lib/browserWords';
import css from './SuggestionBand.module.css';

/** The height of one row, in points. */
export const BROWSER_SUGGESTION_ROW = 34;
/** The band's padding above and below its rows, in points. */
export const BROWSER_SUGGESTION_PAD = { top: 6, bottom: 8 } as const;

/** The band's height for this many rows. */
export function suggestionBandHeight(rows: number): number {
  return BROWSER_SUGGESTION_PAD.top + BROWSER_SUGGESTION_PAD.bottom + rows * BROWSER_SUGGESTION_ROW;
}

const Glyph = ({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const SEARCH = <Glyph><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2 13.4 13.4" /></Glyph>;
const ARROW = <Glyph><path d="M3 8h9.5" /><path d="M8.5 4l4 4-4 4" /></Glyph>;
const CLOCK = <Glyph><circle cx="8" cy="8" r="5.2" /><path d="M8 5v3.2l2 1.2" /></Glyph>;

export interface SuggestionBandProps {
  rows: readonly SuggestionRow[];
  /** The highlighted row. */
  lit: number;
  /** A row was pressed. */
  onTake: (index: number) => void;
  /** The pointer is over a row. */
  onLight: (index: number) => void;
}

export function SuggestionBand({ rows, lit, onTake, onLight }: SuggestionBandProps): JSX.Element {
  return (
    <div
      className={css.band}
      style={{ height: suggestionBandHeight(rows.length) }}
      role="listbox"
      aria-label="Suggestions"
      data-browser-suggestions=""
    >
      {rows.map((row, i) => (
        <div
          key={`${row.kind}:${row.address}`}
          className={i === lit ? `${css.row} ${css.lit}` : css.row}
          style={{ height: BROWSER_SUGGESTION_ROW }}
          role="option"
          aria-selected={i === lit}
          data-browser-suggestion={row.kind}
          data-lit={i === lit ? '' : undefined}
          onMouseEnter={() => onLight(i)}
          onMouseDown={(event) => { event.preventDefault(); onTake(i); }}
          onClick={() => onTake(i)}
        >
          <span className={css.glyph}>{row.kind === 'page' ? CLOCK : row.via === 'search' ? SEARCH : ARROW}</span>
          {row.kind === 'go'
            ? <span className={css.query}><b>{row.text}</b></span>
            : <span className={css.query}>{row.text}</span>}
          {row.kind === 'page' && <span className={css.host}>{row.host}</span>}
          <span className={css.tag}>{row.tag}</span>
        </div>
      ))}
    </div>
  );
}
