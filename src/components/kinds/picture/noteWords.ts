/* THE NOTE'S OWN WORDS, BESIDE ITS PICTURE (the picture type, components/kinds/picture).
 *
 * A note that hands him a picture says why in its words: its lead sentence and its bullets. Until now the stage drew
 * the picture with only the lead sentence cut to one line under it, so the bullets, the news itself, were nowhere on
 * the stage. Here they are read off the note as plain lines: the convention keeps a note to plain sentences (no bold, no
 * code), so plain text loses nothing, and a link reads as its own words.
 *
 * PURE, and read from the row he pressed, so the words stand on the stage the moment it opens, before any file is read. */
import { answerBody, answerDelivers, type AnswerRowRead } from '../../../lib/answers';
import { answerHeader, unquoteScalar } from '../../../lib/answerHeader';
import { inlineText, parseMarkdown, type Block } from '../../../lib/markdown';
import { primaryDeliveryIndex } from '../../../lib/primaryAction';

export interface NoteWords {
  /** The note's first paragraph, its lead sentence: what landed. Null when the note has no words. */
  lead: string | null;
  /** Any paragraph after the lead. */
  more: string[];
  /** The note's bullets, each one plain line. */
  points: string[];
  /** The picture's own name, as the note labels its delivery. Null when the delivery has no label. */
  caption: string | null;
}

function walk(blocks: readonly Block[], words: { paras: string[]; points: string[] }): void {
  for (const block of blocks) {
    if (block.t === 'para' || block.t === 'heading') {
      const text = inlineText(block.body).replace(/\s+/g, ' ').trim();
      if (text !== '') words.paras.push(text);
    } else if (block.t === 'list') {
      for (const item of block.items) {
        const text = inlineText(item.body).replace(/\s+/g, ' ').trim();
        if (text !== '') words.points.push(text);
      }
    } else if (block.t === 'quote') {
      walk(block.body, words);
    }
  }
}

/** EACH DELIVERY'S LABEL AND PATH, read off the header as written. lib/answers `answerDelivers` reads only `kind` off
 *  the line an item's dash opens, so a note that writes `- label: ...` there, as the real note this type is drawn from
 *  does (dmux/20261013T1314Z-project-names.md), loses the picture's own name. Read here and matched by path. */
export function itemLabels(text: string): Array<{ label: string | null; path: string | null }> {
  const lines = answerHeader(text).split('\n');
  const start = lines.findIndex((line) => line.trim() === 'delivers:');
  if (start < 0) return [];
  const out: Array<{ label: string | null; path: string | null }> = [];
  const value = (line: string, key: string): string | null => {
    const m = new RegExp(`^${key}:\\s*(.+)$`).exec(line);
    const said = m === null ? '' : unquoteScalar(m[1].trim()).trim();
    return said === '' ? null : said;
  };
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (!/^\s/.test(line)) break;
    let item = line.trim();
    if (item.startsWith('- ')) {
      out.push({ label: null, path: null });
      item = item.slice(2).trim();
    }
    const now = out[out.length - 1];
    if (now === undefined) continue;
    now.label = now.label ?? value(item, 'label');
    now.path = now.path ?? value(item, 'path');
  }
  return out;
}

/** The words of a note that hands him a picture, read off its row. */
export function noteWords(row: AnswerRowRead): NoteWords {
  if (typeof row.body !== 'string') return { lead: null, more: [], points: [], caption: null };
  const words = { paras: [] as string[], points: [] as string[] };
  walk(parseMarkdown(answerBody(row.body)), words);
  const delivers = answerDelivers(row.body);
  const main = delivers[primaryDeliveryIndex(delivers)] ?? null;
  const caption = main?.label?.trim()
    || itemLabels(row.body).find((item) => main !== null && item.path !== null && item.path === main.path)?.label
    || null;
  return { lead: words.paras[0] ?? null, more: words.paras.slice(1), points: words.points, caption };
}
