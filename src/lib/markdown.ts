/* Markdown, parsed to a block tree DMUX draws itself.
 *
 * WHY THIS IS HAND-WRITTEN and not a dependency. Two reasons, in order:
 *
 *   1. Every renderer worth adding emits HTML, and the only way to get HTML
 *      onto this surface is `dangerouslySetInnerHTML`. The documents this pane
 *      opens are written by AGENTS, on a server, unattended. A pane that turns
 *      agent output into live markup is a pane where a model's prose can reach
 *      the app, and DMUX is a face on the estate: it renders what the estate
 *      says, it never executes it. This parser cannot produce markup because
 *      it does not produce markup - it produces data, and the pane maps that
 *      data to React elements, which escape by construction.
 *   2. The Mac's node_modules is shipped, not resolved, so a new dependency is
 *      a second thing to get onto that machine before a build can succeed.
 *
 * What it supports is what the estate's own documents use: ATX headings, fenced
 * code, lists, block quotes, tables, rules, and inline emphasis, code and links.
 * What it does NOT support it passes through as text rather than mangling:
 * unknown syntax reads as itself, which is the correct failure for a viewer.
 *
 * Raw HTML in the source is TEXT here, deliberately. A `<script>` in a
 * delivered document renders as the characters `<script>`, which is both safe
 * and honest about what is in the file.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; v: Inline[] }
  | { t: 'em'; v: Inline[] }
  | { t: 'strike'; v: Inline[] }
  | { t: 'link'; v: Inline[]; href: string }
  /** `![alt](src)`. The src is DATA here, exactly like a link's href: the pane
   *  decides what may actually be fetched and drawn, and a web src is never
   *  fetched at all. Before this node existed the `!` leaked as a stray
   *  character and the image degraded to a link, which mangled every
   *  screenshot a baton delivered. */
  | { t: 'image'; alt: string; src: string };

/** One list item. `children` carries a nested list; `task` carries the
 *  `- [ ]`/`- [x]` state, null when the item is a plain bullet - absent and
 *  unchecked are different claims. */
export interface ListItem {
  body: Inline[];
  task: 'todo' | 'done' | null;
  children: Block[];
}

/** A table column's declared alignment, off the `:---:` divider. Null when the
 *  divider declared nothing, and the pane keeps its default. */
export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'heading'; level: number; body: Inline[] }
  | { t: 'para'; body: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; ordered: boolean; items: ListItem[] }
  | { t: 'quote'; body: Block[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; aligns: Align[] }
  | { t: 'rule' };

const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Split a table row on its pipes, dropping the leading and trailing ones. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableRow(line: string): boolean {
  return line.includes('|') && line.trim().length > 0;
}

/** The alignments a divider row declares, one per column. `:---:` centres,
 *  `---:` right-aligns, `:---` left-aligns, bare dashes declare nothing. */
function dividerAligns(line: string): Align[] {
  return tableCells(line).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

/** A list line, wherever it is indented: the indent, the marker, the text. */
const LIST_LINE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** A task item's checkbox, at the head of the item's own text. */
const TASK = /^\[( |x|X)\]\s+(.*)$/;

function readItem(text: string): { body: Inline[]; task: ListItem['task'] } {
  const task = TASK.exec(text);
  if (task) {
    return { body: parseInline(task[2]), task: task[1] === ' ' ? 'todo' : 'done' };
  }
  return { body: parseInline(text), task: null };
}

/**
 * One list, at one indent level, with its nested lists inside their items.
 *
 * `base` is the indent of the level being read. A line indented DEEPER whose
 * shape is a list line is a child list of the item above it - the construct
 * Claude writes constantly and the old parser flattened, because its BULLET
 * regex matched any indent as a same-level item. A line indented SHALLOWER
 * belongs to a parent and ends this level. A marker-type change at the same
 * indent ends the list, and the outer loop starts the next one.
 *
 * Termination: every branch either consumes at least one line or returns, and
 * recursion only happens on a strictly deeper indent, which a finite line
 * cannot supply forever.
 */
function parseList(
  lines: string[],
  start: number,
  base: number,
  ordered: boolean,
): { items: ListItem[]; next: number } {
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_LINE.exec(lines[i]);
    if (m) {
      const indent = m[1].length;
      if (indent < base) break;
      if (indent > base) {
        // A deeper item: a nested list under the item above. A deeper FIRST
        // line has no item to nest under and ends this level instead.
        if (!items.length) break;
        const childOrdered = /^\d/.test(m[2]);
        const child = parseList(lines, i, indent, childOrdered);
        items[items.length - 1].children.push({
          t: 'list', ordered: childOrdered, items: child.items,
        });
        i = child.next;
        continue;
      }
      if (/^\d/.test(m[2]) !== ordered) break;
      const { body, task } = readItem(m[3]);
      items.push({ body, task, children: [] });
      i += 1;
      continue;
    }
    // A wrapped item: an indented continuation line joins the item above
    // rather than starting a paragraph in the middle of the list.
    if (items.length && /^\s+\S/.test(lines[i]) && !FENCE.test(lines[i])) {
      const tail = parseInline(` ${lines[i].trim()}`);
      const last = items[items.length - 1];
      last.body = [...last.body, ...tail];
      i += 1;
      continue;
    }
    break;
  }
  return { items, next: i };
}

/**
 * Parse a document into blocks.
 *
 * Line-oriented and single-pass. Every branch either consumes lines or advances
 * one, so a file this parser does not understand costs a paragraph, never a
 * hang: there is no construct here that can fail to terminate.
 */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') { i += 1; continue; }

    // Fenced code first, and before everything else: inside a fence, a `#` is
    // a comment and a `-` is a flag, not a heading and not a bullet.
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2] ?? '';
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith(marker)) {
        body.push(lines[i]);
        i += 1;
      }
      // An unclosed fence at end of file is still code. Refusing it would turn
      // a truncated document into a wall of mis-parsed prose.
      if (i < lines.length) i += 1;
      blocks.push({ t: 'code', lang, text: body.join('\n') });
      continue;
    }

    if (RULE.test(line)) { blocks.push({ t: 'rule' }); i += 1; continue; }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        t: 'heading',
        level: heading[1].length,
        body: parseInline(heading[2].trim()),
      });
      i += 1;
      continue;
    }

    // A table is a row followed by a divider. Checked before lists and quotes
    // because a divider row is otherwise a very convincing bullet.
    if (isTableRow(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      const head = tableCells(line).map(parseInline);
      const aligns = dividerAligns(lines[i + 1]);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && isTableRow(lines[i]) && lines[i].trim() !== '') {
        rows.push(tableCells(lines[i]).map(parseInline));
        i += 1;
      }
      blocks.push({ t: 'table', head, rows, aligns });
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      const body: string[] = [];
      while (i < lines.length) {
        const q = QUOTE.exec(lines[i]);
        if (!q) break;
        body.push(q[1]);
        i += 1;
      }
      blocks.push({ t: 'quote', body: parseMarkdown(body.join('\n')) });
      continue;
    }

    if (BULLET.test(line) || ORDERED.test(line)) {
      const open = LIST_LINE.exec(line);
      const ordered = open ? /^\d/.test(open[2]) : !BULLET.test(line);
      const base = open ? open[1].length : 0;
      const list = parseList(lines, i, base, ordered);
      blocks.push({ t: 'list', ordered, items: list.items });
      // `parseList` always consumes the opening line, so the loop advances.
      i = Math.max(list.next, i + 1);
      continue;
    }

    // A paragraph runs to the next blank line or the next thing that opens a
    // block of its own.
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== '') {
      const l = lines[i];
      if (HEADING.test(l) || FENCE.test(l) || RULE.test(l)
        || BULLET.test(l) || ORDERED.test(l) || QUOTE.test(l)) break;
      para.push(l.trim());
      i += 1;
    }
    if (para.length) blocks.push({ t: 'para', body: parseInline(para.join(' ')) });
    else i += 1;
  }

  return blocks;
}

/* Inline spans.
 *
 * Code first at every position, because a backtick span is opaque: `**` inside
 * one is two asterisks, not emphasis. After that the openers are tried longest
 * first so `**` cannot be read as two `*`.
 */
const INLINE_CODE = /^`+/;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  let i = 0;

  const flush = () => {
    if (text) { out.push({ t: 'text', v: text }); text = ''; }
  };

  while (i < source.length) {
    const rest = source.slice(i);

    // Escapes: a backslash makes the next character literal, which is how a
    // document writes an asterisk it means as an asterisk.
    if (rest[0] === '\\' && rest.length > 1) {
      text += rest[1];
      i += 2;
      continue;
    }

    const ticks = INLINE_CODE.exec(rest);
    if (ticks) {
      const fence = ticks[0];
      const end = rest.indexOf(fence, fence.length);
      if (end > 0) {
        flush();
        out.push({ t: 'code', v: rest.slice(fence.length, end).trim() });
        i += end + fence.length;
        continue;
      }
    }

    /* An image: `!` then a link shape. The `!` used to leak as a stray
     * character with the rest read as a link; now the whole construct is one
     * node and the pane decides how - and whether - the src is drawn. */
    if (rest[0] === '!' && rest[1] === '[') {
      const image = matchLink(rest.slice(1));
      if (image) {
        flush();
        out.push({ t: 'image', alt: image.label, src: image.href });
        i += image.length + 1;
        continue;
      }
    }

    

    if (rest[0] === '<') {
      const anchor = matchAnchor(rest);
      if (anchor) {
        flush();
        out.push({ t: 'link', v: parseInline(anchor.label), href: anchor.href });
        i += anchor.length;
        continue;
      }
    }
    /* Not glued to a word, and not sitting inside an attribute after a quote
     * or an equals sign, which is where an anchor this parser refused keeps
     * its address; that address stays characters with the rest of the tag. */
    if ((rest[0] === 'h') && (i === 0 || !/[A-Za-z0-9_/"'=]/.test(source[i - 1]))) {
      const bare = matchBareUrl(rest);
      if (bare) {
        flush();
        out.push({ t: 'link', v: [{ t: 'text', v: bare.href }], href: bare.href });
        i += bare.length;
        continue;
      }
    }

    // A link, and only a well-formed one. An unbalanced `[` is text.
    if (rest[0] === '[') {
      const link = matchLink(rest);
      if (link) {
        flush();
        out.push({ t: 'link', v: parseInline(link.label), href: link.href });
        i += link.length;
        continue;
      }
    }

    /* Emphasis. Longest opener first, so `**` is never read as two `*`, and a
     * marker with no closer is left as the character it is. */
    let emphasised = false;
    for (const [marker, kind] of MARKERS) {
      if (!rest.startsWith(marker)) continue;
      

      const underscore = marker[0] === '_';
      if (underscore && i > 0 && /[A-Za-z0-9_/]/.test(source[i - 1])) continue;
      let end = rest.indexOf(marker, marker.length);
      if (underscore) {
        while (end > 0 && continuesToken(rest, end + marker.length)) {
          end = rest.indexOf(marker, end + marker.length);
        }
      }
      if (end < 0) continue;
      const inner = rest.slice(marker.length, end);
      // An empty span is the literal characters, not an empty emphasis.
      if (!inner) continue;
      /* CommonMark's flanking rule, in the small: an opener may not be followed
       * by whitespace and a closer may not be preceded by it. Without this,
       * `2 * 3 * 4` is emphasis and renders as `2  3  4` with the operators
       * eaten - and this estate's documents are full of arithmetic, shell
       * globs and `ls *`. */
      if (/^\s/.test(inner) || /\s$/.test(inner)) continue;
      flush();
      out.push({ t: kind, v: parseInline(inner) } as Inline);
      i += end + marker.length;
      emphasised = true;
      break;
    }
    if (emphasised) continue;

    text += rest[0];
    i += 1;
  }

  flush();
  return out;
}

/**
 * DOES THE TOKEN CARRY ON PAST A CLOSING UNDERSCORE RUN?
 *
 * A word character does, and `_` is one, which is the whole of the doubled
 * underscore fix: in `__init__` the run at the end is followed by `.py`, and
 * the run in the middle is followed by another underscore.
 *
 * A PATH'S OWN PUNCTUATION CARRIES ON TOO, but only when a word character
 * follows it. `.py` after `__init__` is a file extension and the token is one
 * file name; `__word__.` at the end of a sentence is a full stop with nothing
 * behind it, so that run closes and the words are strong. This is the one
 * place this parser leaves CommonMark, which would read `__init__.py` as
 * strong emphasis and eat both pairs: this estate's answers name files far
 * more often than they emphasise a word against a full stop.
 */
function continuesToken(rest: string, at: number): boolean {
  const next = rest[at] ?? '';
  if (/[A-Za-z0-9_]/.test(next)) return true;
  return /[./]/.test(next) && /[A-Za-z0-9_]/.test(rest[at + 1] ?? '');
}

/* `__` IS STRONG AND IS LISTED BEFORE `_`, so a doubled run is never read as
 * two single ones. The two guards above apply to both, so `__word__` on its
 * own is strong and `__init__.py` is a file name. */
const MARKERS: [string, 'strong' | 'em' | 'strike'][] = [
  ['***', 'strong'],
  ['**', 'strong'],
  ['~~', 'strike'],
  ['__', 'strong'],
  ['*', 'em'],
  ['_', 'em'],
];

/** `<a href="https://...">label</a>`, one anchor with a web href and a label
 *  with no markup inside it. Anything else, including any other scheme, is
 *  null and stays the characters it is. */
const ANCHOR = /^<a\s+(?:[^>]*?\s)?href=(?:"(https?:\/\/[^"\s]+)"|'(https?:\/\/[^'\s]+)')[^>]*>([^<]*)<\/a>/i;
function matchAnchor(rest: string): { label: string; href: string; length: number } | null {
  const m = ANCHOR.exec(rest);
  if (!m) return null;
  const href = m[1] ?? m[2] ?? '';
  const label = m[3] ?? '';
  if (!href || !label.trim()) return null;
  return { label, href, length: m[0].length };
}



const BARE_URL = /^https?:\/\/[^\s<>()\[\]"'`]+/;
export function matchBareUrl(rest: string): { href: string; length: number } | null {
  const m = BARE_URL.exec(rest);
  if (!m) return null;
  let href = m[0];
  while (href.length > 0 && /[.,;:!?]$/.test(href)) href = href.slice(0, -1);
  if (!/^https?:\/\/[^/]+/.test(href)) return null;
  return { href, length: href.length };
}

/** A trailing link TITLE, the only thing inside a link's parentheses that is
 *  not part of the destination. CommonMark spells a title three ways and all
 *  three are quoted, which is exactly what makes it safe to take everything
 *  else as the path. */
const LINK_TITLE = /\s+("[^"]*"|'[^']*'|\([^()]*\))$/;



function linkDestination(inner: string): string {
  const text = inner.trim();
  if (text.startsWith('<')) {
    const close = text.indexOf('>');
    if (close > 0) return text.slice(1, close);
  }
  return text.replace(LINK_TITLE, '').trim();
}

/** `[label](href)`, with balanced brackets in the label and balanced parens in
 *  the href. Returns null for anything else, which then renders as text. */
function matchLink(rest: string): { label: string; href: string; length: number } | null {
  let depth = 0;
  let close = -1;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '\\') { i += 1; continue; }
    if (rest[i] === '[') depth += 1;
    else if (rest[i] === ']') {
      depth -= 1;
      if (depth === 0) { close = i; break; }
    }
  }
  if (close < 0 || rest[close + 1] !== '(') return null;
  let parens = 0;
  let end = -1;
  for (let i = close + 1; i < rest.length; i += 1) {
    if (rest[i] === '(') parens += 1;
    else if (rest[i] === ')') {
      parens -= 1;
      if (parens === 0) { end = i; break; }
    }
  }
  if (end < 0) return null;
  return {
    label: rest.slice(1, close),
    href: linkDestination(rest.slice(close + 2, end)),
    length: end + 1,
  };
}

/** The document's first heading, for the pane's own label. Null when it has
 *  none, and the caller falls back to the file name rather than inventing one. */
export function documentTitle(blocks: readonly Block[]): string | null {
  const heading = blocks.find((b): b is Extract<Block, { t: 'heading' }> => b.t === 'heading');
  return heading ? inlineText(heading.body) || null : null;
}

/** An inline run as plain text. Used for titles and for finding a heading the
 *  caller was asked to scroll to. */
export function inlineText(body: readonly Inline[]): string {
  return body.map((n) => {
    switch (n.t) {
      case 'text':
      case 'code':
        return n.v;
      // An image reads as its alt text, which is what the author said the
      // picture says.
      case 'image':
        return n.alt;
      default:
        return inlineText(n.v);
    }
  }).join('');
}



export function inlineSourceText(source: string): string {
  return inlineText(parseInline(source));
}
