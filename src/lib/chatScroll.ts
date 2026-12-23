


/** At the foot: the view's foot within this many points of the newest. */
export const AT_FOOT_PX = 24;
/** A wheel, a scrolling key or a press on the scroll is his hand for this long. */
export const HIS_HAND_MS = 1_000;

/** The keys that move a scroll, which are his hand when they land in the chat. */
export const SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
/** The scroll keys that move up. */
export const UP_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'PageUp', 'Home']);

/** The chat's lines, in the order they stand: his messages, the lane's names and replies, its steps, its questions. The
 *  "Show earlier" key over the oldest turn is not one: earlier turns join under it, so the line he reads is the first
 *  line below it, which they push down and the chat moves back, as the first turn's repair always did. */
export const ANCHOR_LINES = [
  '[data-lane-chat-you]', '[data-lane-chat-eyebrow]', '[data-lane-chat-say-row]', '[data-lane-chat-steps]',
  '[data-lane-chat-agent-ask]', '[data-lane-chat-run]', '[data-lane-chat-rest]', '[data-lane-chat-quiet]',
  '[data-lane-chat-waiting-line]', '[data-lane-chat-live-steps]',
].join(',');
/** Inside a reply, its paragraphs and blocks: a reply taller than the view is read by the block he reads. */
const REPLY_BLOCKS = ':scope [data-lane-chat-say] > p, :scope [data-lane-chat-say] > div > *';

/** The line he reads, as the chat holds it. */
export interface ReadingAnchor {
  /** The chat it was read in: a line of another lane's chat is never this one's. */
  scope: string;
  el: Element;
  /** The key of the line, or of the reply that holds it, for finding it again once it is drawn again. */
  key: string | null;
  /** Which block of that reply it is, or null for the line itself. */
  block: number | null;
  /** How far its top stands below the view's top, in points (negative when it starts above the view). */
  offset: number;
  /** Where its top stands in the content itself (the view's offset plus the scroll), so a move of the view alone can be
   *  told from a move of the line in the content. */
  contentTop: number;
}

function keyOf(el: Element): string | null {
  return el.getAttribute('data-lane-chat-key');
}

/** The first line in the view whose foot is below the view's top (and, in a reply that starts above the view, the first
 *  such block of it), with how far it stands from the top. Null when the chat draws no line in view. */
export function readingAnchor(scroll: HTMLElement, scope: string): ReadingAnchor | null {
  const top = scroll.getBoundingClientRect().top;
  for (const el of Array.from(scroll.querySelectorAll(ANCHOR_LINES))) {
    const r = el.getBoundingClientRect();
    if (r.height <= 0 || r.bottom <= top + 2) continue;
    if (r.top < top && el.matches('[data-lane-chat-say-row]')) {
      const blocks = Array.from(el.querySelectorAll(REPLY_BLOCKS));
      for (let i = 0; i < blocks.length; i += 1) {
        const b = blocks[i]!.getBoundingClientRect();
        if (b.height > 0 && b.bottom > top + 2) {
          return { scope, el: blocks[i]!, key: keyOf(el), block: i, offset: b.top - top, contentTop: b.top - top + scroll.scrollTop };
        }
      }
    }
    return { scope, el, key: keyOf(el), block: null, offset: r.top - top, contentTop: r.top - top + scroll.scrollTop };
  }
  return null;
}

/** A line he read, held by its key alone, for a chat drawn again (a return to the lane he left scrolled up). */
export interface HeldLine {
  key: string;
  block: number | null;
  offset: number;
}

/** The line drawn with this key (and that block of it), or null. */
function lineByKey(scroll: HTMLElement, key: string, block: number | null): Element | null {
  const line = Array.from(scroll.querySelectorAll('[data-lane-chat-key]')).find((el) => keyOf(el) === key) ?? null;
  if (line === null || block === null) return line;
  return line.querySelectorAll(REPLY_BLOCKS)[block] ?? null;
}

function driftOf(scroll: HTMLElement, el: Element | null, offset: number): number | null {
  if (el === null) return null;
  const r = el.getBoundingClientRect();
  if (r.height <= 0) return null;
  return r.top - scroll.getBoundingClientRect().top - offset;
}

/** How far the line he reads has moved since it was read, in points (down is positive): the same element while it
 *  stands, else the line drawn again with the same key; null when it is gone or the chat is another lane's. */
export function anchorDrift(scroll: HTMLElement, anchor: ReadingAnchor, scope: string): number | null {
  if (anchor.scope !== scope) return null;
  if (anchor.el.isConnected && scroll.contains(anchor.el)) return driftOf(scroll, anchor.el, anchor.offset);
  return anchor.key === null ? null : driftOf(scroll, lineByKey(scroll, anchor.key, anchor.block), anchor.offset);
}

/** How far a line held by its key stands from where it stood, in points; null when the chat does not draw it. */
export function heldLineDrift(scroll: HTMLElement, line: HeldLine): number | null {
  return driftOf(scroll, lineByKey(scroll, line.key, line.block), line.offset);
}

/** How far the line he reads has moved IN THE CONTENT since it was read (something above it grew or shrank), whoever
 *  moved the view meanwhile; null when it is gone or the chat is another lane's. */
export function anchorShift(scroll: HTMLElement, anchor: ReadingAnchor, scope: string): number | null {
  const drift = anchorDrift(scroll, anchor, scope);
  if (drift === null) return null;
  return anchor.offset + drift + scroll.scrollTop - anchor.contentTop;
}

/** The same line, read again where it stands now (after the chat moved the view to keep it). */
export function anchorAgain(scroll: HTMLElement, anchor: ReadingAnchor, scope: string): ReadingAnchor | null {
  const drift = anchorDrift(scroll, anchor, scope);
  if (drift === null) return null;
  const offset = anchor.offset + drift;
  return { ...anchor, offset, contentTop: offset + scroll.scrollTop };
}

/** Move the view so its top stands at `top`, clamped to what it can scroll; nothing is written when the view already
 *  stands there (within a point, as the follow has always read its foot). Answers whether it wrote. */
export function moveView(scroll: HTMLElement, top: number): boolean {
  const end = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
  const to = Math.max(0, Math.min(end, top));
  if (Math.abs(scroll.scrollTop - to) < 1) return false;
  scroll.scrollTop = to;
  return true;
}
