


import type { Block, Inline, ListItem } from './markdown';

/** Where one point stands. Four states and no more: this is a strip beside a
 *  terminal, not a project tool, and a fifth would be a thing to learn. */
export type Beat = 'done' | 'now' | 'next' | 'blocked';

/** The four, in the order a reader would say them. Exported because the pane
 *  draws the word itself - a beat carried by a dot's colour alone would be
 *  unreadable to half the people who might ever look at this screen. */
export const BEATS: readonly Beat[] = ['done', 'now', 'next', 'blocked'] as const;

/** One point on the timeline: the bullet, with what the lane said about it. */
export interface TimelineEntry {
  /** The state the lane declared, or null when it declared none. Absent and
   *  'now' are different claims and are never collapsed. */
  beat: Beat | null;
  /** The time the marker carried, verbatim, or the empty string. Never parsed,
   *  never reformatted, and never minted from anything else. */
  at: string;
  /** The bullet's own inlines with the marker taken off. Everything else about
   *  it - the bold point, the descriptor, any link - is untouched. */
  body: Inline[];
  /** A nested list under the bullet, drawn as it always was. */
  children: Block[];
}

/** The marker, at the very front of a bullet and nowhere else. A `[done]` in
 *  the middle of a descriptor is a descriptor. The time half is bounded so a
 *  runaway bracket cannot become a column: sixteen characters holds `2026-08-21
 *  02:10Z` with room to spare. */
const MARKER = /^\[[ \t]*(done|now|next|blocked)(?:[ \t]+([^\]]{1,16}?))?[ \t]*\][ \t]*/i;

/** The bold points that read as a lane saying it is stuck. Deliberately short
 *  and deliberately anchored: "Blocked on" is a state, "Blocking issues we
 *  fixed" is a sentence about the past. */
const STUCK = /^(blocked|blocked on|blocked by|waiting on|waiting for|needs you|needs operator)\b/i;

/** Every character an inline run would print, with no markup at all. Used to
 *  read a bold point, never to draw one. */
export function inlineText(body: readonly Inline[]): string {
  let out = '';
  for (const node of body) {
    if (node.t === 'text' || node.t === 'code') out += node.v;
    else if (node.t === 'image') out += node.alt;
    else out += inlineText(node.v);
  }
  return out;
}

/**
 * Take a marker off the front of one bullet.
 *
 * IT READS THE FIRST TEXT NODE AND NOTHING DEEPER. The convention's bullets open
 * with a bold point, so a marker is plain text before any markup; a `[done]`
 * that arrived inside a link or a bold run is part of what the lane wrote and
 * this function has no business editing it.
 */
export function readMarker(
  body: readonly Inline[],
): { beat: Beat; at: string; body: Inline[] } | null {
  const first = body[0];
  if (!first || first.t !== 'text') return null;
  const m = MARKER.exec(first.v);
  if (!m) return null;
  const rest = first.v.slice(m[0].length);
  /* THE EMPTIED NODE IS DROPPED RATHER THAN LEFT AS AN EMPTY STRING: a bullet
   * that was nothing but its marker should draw as an empty line, not as a line
   * with an invisible span at the front of it. */
  const tail = body.slice(1);
  return {
    beat: m[1].toLowerCase() as Beat,
    at: (m[2] ?? '').trim(),
    body: rest === '' ? [...tail] : [{ t: 'text', v: rest }, ...tail],
  };
}



export function bulletStuck(body: readonly Inline[]): boolean {
  const first = body[0];
  if (!first || first.t !== 'strong') return false;
  return STUCK.test(inlineText(first.v).trim());
}

/** One list item, read as a timeline entry. */
function entryOf(item: ListItem): TimelineEntry {
  const marked = readMarker(item.body);
  if (marked) {
    return { beat: marked.beat, at: marked.at, body: marked.body, children: item.children };
  }
  /* THE CHECKBOX IS A MARKER TOO, and it costs nothing to honour: `lib/markdown`
   * already reads `- [x]` and `- [ ]` into `task`, so a lane that reaches for
   * the syntax every markdown reader knows gets the timeline it meant. */
  if (item.task === 'done') {
    return { beat: 'done', at: '', body: [...item.body], children: item.children };
  }
  if (item.task === 'todo') {
    return { beat: 'next', at: '', body: [...item.body], children: item.children };
  }
  return { beat: null, at: '', body: [...item.body], children: item.children };
}

/**
 * The bullets of one list, read as a timeline, or null when it is not one.
 *
 * NULL IS THE ANSWER FOR EVERY NOTE FILED BEFORE THIS GRAMMAR EXISTED, and that
 * is the whole compatibility story: the pane draws null the way it drew every
 * note yesterday. A list is a timeline only when a lane SAID SO by marking at
 * least one of its bullets.
 */
export function timelineOf(block: Block): TimelineEntry[] | null {
  if (block.t !== 'list' || block.ordered) return null;
  const entries = block.items.map(entryOf);
  return entries.some((e) => e.beat !== null) ? entries : null;
}



export function blocksOnHim(blocks: readonly Block[]): boolean {
  for (const block of blocks) {
    if (block.t === 'list') {
      for (const item of block.items) {
        const marked = readMarker(item.body);
        if (marked?.beat === 'blocked') return true;
        if (!marked && bulletStuck(item.body)) return true;
        if (blocksOnHim(item.children)) return true;
      }
      continue;
    }
    if (block.t === 'quote' && blocksOnHim(block.body)) return true;
  }
  return false;
}
