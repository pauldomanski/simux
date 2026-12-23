


import type { BatteryState, Tone } from './headroom';

/** The band's word for each window it can draw, by the row's own window key. The words are the seats tray's column
 *  heads (AccountSwitcher's tray heads, tile 7 of the nine screens) and the sheet's labels; `Monthly` is the Codex
 *  row's own word, which its short spelling already printed whole. */
export const BAND_WINDOW_WORDS: Readonly<Record<string, string>> = {
  '5h': '5 hours',
  '7d': '7 days',
  'scoped:fable': 'Fable week',
  monthly: 'Monthly',
};

/** The band's word for the context reading. The sheet draws no glyph before it. */
export const CONTEXT_WORD = 'Context';

/**
 * The word the band draws for a window. A key the table does not name keeps the caller's own short word, so a window
 * nobody drew a word for is still named the way it was, never invented.
 */
export function bandWindowWord(key: string, short: string): string {
  return Object.hasOwn(BAND_WINDOW_WORDS, key) ? BAND_WINDOW_WORDS[key] : short;
}

/**
 * The caller's own sentence for a reading, with its short word swapped for the band's word.
 *
 * Only a sentence that STARTS with the short word as a whole word changes: the short word, then the end, a space or a
 * comma. Anything else passes through unchanged, so a sentence that happens to begin with the same letter (`f` before
 * `from`) is never rewritten, and an empty sentence stays empty.
 */
export function bandSentence(sentence: string, short: string, word: string): string {
  if (short === '' || !sentence.startsWith(short)) return sentence;
  const next = sentence.charAt(short.length);
  if (next !== '' && next !== ' ' && next !== ',') return sentence;
  return word + sentence.slice(short.length);
}

/** The percent a printed figure says, or null. Only a figure the strip's callers print (`66%`, `0%`, `7.5%`) reads;
 *  `n/a`, the cut mark, a word, or a figure above a hundred read as nothing. */
export function percentOf(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** The tone a colour names, or null. Only the tone tokens lib/headroom's `toneVar` hands out read. */
export function toneOf(colour: string): Tone | null {
  const m = /^\s*var\(--t-tone-(green|yellow|orange|red|unknown)\)\s*$/.exec(colour);
  return m ? (m[1] as Tone) : null;
}

/** The battery state a tone stands for. `unknown` is the state of a reading nobody vouched for. */
function stateOfTone(tone: Tone): BatteryState {
  return tone === 'unknown' ? 'unread' : tone;
}

/**
 * The context reading as the hairline needs it: the state and the percent left, read back out of the figure and the
 * colour the caller handed over. Null when either cannot be read, and then the band draws the label and the figure
 * with no meter.
 */
export function contextReading(pct: string, colour: string): { state: BatteryState; left: number } | null {
  const left = percentOf(pct);
  const tone = toneOf(colour);
  if (left === null || tone === null) return null;
  return { state: stateOfTone(tone), left };
}
