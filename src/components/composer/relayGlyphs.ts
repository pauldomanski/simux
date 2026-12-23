


import type { GlyphName } from './Glyph';

 
export const RELAY_GLYPHS: Readonly<Record<string, GlyphName>> = {
  '\u{1F464}': 'acct', // the seat segment's head
  '\u{1F916}': 'model', // the model segment's head; the word picks no model here
  '\u{1F9E0}': 'ctx', // the context segment's head
  '\u{1F41A}': 'shell', // the shells row's head
  '\u{1F9E9}': 'run', // the sub-agent row's head; the chip's own agent emblem
  '⏳': 'hourglass', // the reset stamp, the same glyph the strip draws for it
  '\u{1F504}': 'rotate', // the compaction badge
};

/** One run of a relayed row: a drawn glyph, or a run of the row's own text. */
export interface RelayRun {
  glyph: GlyphName | null;
  text: string;
}

const PICTOGRAPH = /\p{Extended_Pictographic}/u;

/**
 * Split a relayed row into drawable runs: every pictograph becomes its drawn
 * glyph or vanishes, and every other character survives verbatim, in order.
 * Pure, so the sweep can drive it over the live script without a mount.
 */
export function relayRuns(row: string): RelayRun[] {
  const runs: RelayRun[] = [];
  let text = '';
  const chars = [...row];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (!PICTOGRAPH.test(ch)) {
      text += ch;
      continue;
    }
    if (text) {
      runs.push({ glyph: null, text });
      text = '';
    }
    const drawn = RELAY_GLYPHS[ch];
    if (drawn) runs.push({ glyph: drawn, text: '' });
    // The emoji presentation selector rides with the pictograph it follows.
    if (chars[i + 1] === '\uFE0F') i += 1;
  }
  if (text) runs.push({ glyph: null, text });
  return runs;
}



export function relayWords(row: string): string {
  return relayRuns(row).map((run) => run.text).join('').replace(/\s+/g, ' ').trim();
}
