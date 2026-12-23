


/** A dropped element's tag, one entry per occurrence. The pane aggregates. */
export type Removed = string[];

/** Inline emphasis kinds, one node shape for all of them. */
export type MarkKind =
  | 'em' | 'strong' | 'strike' | 'underline' | 'mark'
  | 'sub' | 'sup' | 'small' | 'kbd';

/** One table cell. `header` chooses th over td; `align` is the cell's own
 *  declared alignment (the deprecated-but-common `align` attribute), null when
 *  it declared none and the pane keeps its default. */
export interface HtmlCell {
  header: boolean;
  align: 'left' | 'center' | 'right' | null;
  children: HtmlNode[];
}

/**
 * The closed union. This IS the allowlist: the walker can only emit these
 * shapes, the renderer only draws these shapes, and neither `class` nor
 * `style` nor any `on*` attribute has anywhere to live.
 */
export type HtmlNode =
  | { t: 'text'; v: string }
  | { t: 'heading'; level: number; children: HtmlNode[] }
  | { t: 'para'; children: HtmlNode[] }
  /** div, section, article and the rest of the structure soup: a plain block
   *  container whose name carries no behaviour worth preserving. Deliberately
   *  given NO margins by the pane, so arbitrary generated HTML comes out even
   *  instead of gappy - only semantic blocks carry rhythm. */
  | { t: 'block'; children: HtmlNode[] }
  | { t: 'quote'; children: HtmlNode[] }
  | { t: 'pre'; lang: string; text: string }
  | { t: 'code'; children: HtmlNode[] }
  | { t: 'mark'; kind: MarkKind; children: HtmlNode[] }
  /** The href is DATA. The pane renders every link as a button through
   *  routeOpen, so `javascript:`/`file:` are inert by the router that already
   *  exists - and the tests pin it anyway. */
  | { t: 'link'; href: string; children: HtmlNode[] }
  /** The src is DATA. The pane decides what may be drawn: data: URLs of the
   *  trusted image types, local paths through the document's own host, and a
   *  web src is NEVER fetched - it draws as a named chip that clicks out. */
  | { t: 'image'; src: string; alt: string }
  | { t: 'list'; ordered: boolean; start: number | null; items: HtmlNode[][] }
  | { t: 'table'; rows: { cells: HtmlCell[] }[]; caption: HtmlNode[] | null }
  | { t: 'details'; summary: HtmlNode[]; children: HtmlNode[] }
  | { t: 'figure'; children: HtmlNode[]; caption: HtmlNode[] | null }
  | { t: 'rule' }
  | { t: 'break' };

export interface HtmlDoc {
  nodes: HtmlNode[];
  /** `<title>`, or the first h1, or null - the caller falls back to the file
   *  name rather than inventing one. */
  title: string | null;
  removed: Removed;
}

/** Dropped WITH their content, and counted. A closed list of names, but a
 *  closed list on the DENY side is safe: a tag neither here nor in the walker
 *  is unwrapped to its children, so a new dangerous element degrades to its
 *  text, never to its behaviour. */
const DROPPED = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed',
  'applet', 'form', 'input', 'select', 'textarea', 'button', 'option',
  'optgroup', 'fieldset', 'legend', 'video', 'audio', 'source', 'track',
  'canvas', 'svg', 'math', 'link', 'meta', 'base', 'dialog', 'template',
  'slot', 'portal', 'noscript', 'map', 'area', 'title',
]);

const MARKS: Record<string, MarkKind> = {
  em: 'em', i: 'em', cite: 'em', dfn: 'em', var: 'em',
  strong: 'strong', b: 'strong',
  s: 'strike', del: 'strike', strike: 'strike',
  u: 'underline', ins: 'underline',
  mark: 'mark', sub: 'sub', sup: 'sup', small: 'small',
  kbd: 'kbd', samp: 'kbd', tt: 'kbd',
};

/** Structure containers, all rendered as the same plain block. */
const BLOCKS = new Set([
  'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav',
  'hgroup', 'address', 'body',
]);

/** The one thing read out of a class attribute: a `language-x` token for the
 *  code card's chip. The class string itself never passes through - a foreign
 *  class name could address this app's own stylesheet. */
function langOf(el: Element): string {
  const cls = `${el.getAttribute('class') ?? ''} ${el.firstElementChild?.getAttribute('class') ?? ''}`;
  const m = /(?:^|\s)(?:language|lang)-([\w+-]+)/.exec(cls);
  return m ? m[1] : '';
}

/** A cell's declared alignment, and only from the closed set. */
function alignOf(el: Element): HtmlCell['align'] {
  const a = (el.getAttribute('align') ?? '').toLowerCase();
  return a === 'left' || a === 'center' || a === 'right' ? a : null;
}

/** `ol start`, clamped to something a list can actually mean. */
function startOf(el: Element): number | null {
  const raw = el.getAttribute('start');
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : null;
}

function walkAll(nodes: Iterable<Node>, removed: Removed): HtmlNode[] {
  const out: HtmlNode[] = [];
  for (const n of nodes) out.push(...walk(n, removed));
  return out;
}

function tableFrom(el: Element, removed: Removed): HtmlNode {
  const rows: { cells: HtmlCell[] }[] = [];
  let caption: HtmlNode[] | null = null;
  /* A child of a table that is not a row, a section or a caption, and the whole
   * of this repo's "blind is not empty" law in six lines.
   *
   * It cannot be PLACED - a table node carries rows and a caption and nothing
   * else - so the only honest choices are to count it or to lie by omission.
   * `walk` runs first so that whatever is nested inside it reaches the DROPPED
   * list under its own name (a `<script>` really can be a child of a table, and
   * DOMParser leaves it there); the outer tag then joins `removed` only when
   * walking produced something that WOULD have rendered, so a wrapper that held
   * nothing is not reported as content the reader took away. */
  const stray = (child: Element) => {
    const tag = child.tagName.toLowerCase();
    // Layout, not content: `colgroup` and `col` carry column widths and nothing
    // a reader view was ever going to draw.
    if (tag === 'colgroup' || tag === 'col') return;
    if (walk(child, removed).length) removed.push(tag);
  };
  const takeRow = (tr: Element) => {
    const cells: HtmlCell[] = [];
    for (const cell of Array.from(tr.children)) {
      const tag = cell.tagName.toLowerCase();
      if (tag !== 'td' && tag !== 'th') { stray(cell); continue; }
      cells.push({
        header: tag === 'th',
        align: alignOf(cell),
        children: walkAll(cell.childNodes, removed),
      });
    }
    if (cells.length) rows.push({ cells });
  };
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'caption') caption = walkAll(child.childNodes, removed);
    else if (tag === 'tr') takeRow(child);
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      for (const tr of Array.from(child.children)) {
        if (tr.tagName.toLowerCase() === 'tr') takeRow(tr);
        else stray(tr);
      }
    } else stray(child);
  }
  return { t: 'table', rows, caption };
}

function listFrom(el: Element, ordered: boolean, removed: Removed): HtmlNode {
  const items: HtmlNode[][] = [];
  /* `childNodes` AND NOT `children`, because a bare sentence dropped straight
   * into a `<ul>` is a child of it too. Walking the ELEMENTS alone left that
   * text out of the tree and out of `removed` both - the same silence this
   * function was repaired for, one node type further down. */
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 1 && (child as Element).tagName.toLowerCase() === 'li') {
      items.push(walkAll(child.childNodes, removed));
      continue;
    }
    /* The whitespace BETWEEN items is how the file was printed, not content.
     * `walk` renders it as a single space, which appended to the item above
     * would pad every bullet and, before the first `<li>`, would open a bullet
     * the author never wrote. */
    if (child.nodeType === 3 && !(child.nodeValue ?? '').trim()) continue;
    /* NOT AN `li`, AND NOT SILENTLY GONE. This branch used to be a `continue`,
     * which threw the child away without it ever reaching `walk` - so it never
     * joined `removed` either, and the honesty footer stayed off a page that
     * really had lost something. Measured:
     * `<ul><li>one</li><ul><li>nested</li></ul><li>two</li></ul>` gave two
     * items and `removed: []`, while the module header promised "Everything
     * dropped is COUNTED in `removed`".
     *
     * KEPT RATHER THAN COUNTED wherever it can be. A `<ul>` nested directly
     * inside a `<ul>` is the common shape here - invalid HTML that every
     * generator emits - and it belongs to the item above it, which is where the
     * author put it and where the markdown renderer would have drawn it. With
     * no item above it, it opens one, because a list that starts with a nested
     * list is still a list with content in it. A bare sentence between two
     * `<li>`s takes the same road for the same reason - it is words the author
     * wrote, and the item above it is where a reader would read them. What lands in `removed` from
     * this path is whatever `walk` drops INSIDE the stray - a `<script>` in a
     * list is still counted - and nothing more: the stray itself is kept, and
     * content that is drawn was not removed. The old note here said nothing
     * lands in `removed` from this path at all, which the tests beside it
     * already disproved. */
    const nodes = walk(child, removed);
    if (!nodes.length) continue;
    if (items.length) items[items.length - 1].push(...nodes);
    else items.push(nodes);
  }
  return { t: 'list', ordered, start: ordered ? startOf(el) : null, items };
}

/**
 * One DOM node to reader nodes. Every attribute that survives is read here by
 * NAME off a known tag; there is no generic attribute copy anywhere in this
 * file, which is what makes `on*` and `style` structurally impossible rather
 * than filtered.
 */
function walk(node: Node, removed: Removed): HtmlNode[] {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    const v = node.nodeValue ?? '';
    // Formatting whitespace collapses to one space so inline runs keep their
    // word breaks; it never becomes content of its own.
    if (!v.trim()) return v ? [{ t: 'text', v: ' ' }] : [];
    return [{ t: 'text', v }];
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) return []; // comments, doctypes

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (DROPPED.has(tag)) {
    removed.push(tag);
    return [];
  }

  const heading = /^h([1-6])$/.exec(tag);
  if (heading) {
    return [{ t: 'heading', level: Number(heading[1]), children: walkAll(el.childNodes, removed) }];
  }

  switch (tag) {
    case 'p':
      return [{ t: 'para', children: walkAll(el.childNodes, removed) }];
    case 'blockquote':
      return [{ t: 'quote', children: walkAll(el.childNodes, removed) }];
    case 'pre':
      // Verbatim text, exactly like a markdown fence. Whatever markup sat
      // inside renders as its characters, which is both safe and honest.
      return [{ t: 'pre', lang: langOf(el), text: el.textContent ?? '' }];
    case 'code':
      return [{ t: 'code', children: walkAll(el.childNodes, removed) }];
    case 'a': {
      const href = (el.getAttribute('href') ?? '').trim();
      const children = walkAll(el.childNodes, removed);
      // An anchor with no destination is just its text.
      return href ? [{ t: 'link', href, children }] : children;
    }
    case 'img':
      return [{
        t: 'image',
        src: (el.getAttribute('src') ?? '').trim(),
        alt: el.getAttribute('alt') ?? '',
      }];
    case 'ul':
      return [listFrom(el, false, removed)];
    case 'ol':
      return [listFrom(el, true, removed)];
    case 'table':
      return [tableFrom(el, removed)];
    case 'details': {
      let summary: HtmlNode[] = [];
      const rest: HtmlNode[] = [];
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 1
          && (child as Element).tagName.toLowerCase() === 'summary') {
          summary = walkAll(child.childNodes, removed);
        } else rest.push(...walk(child, removed));
      }
      return [{ t: 'details', summary, children: rest }];
    }
    case 'figure': {
      let caption: HtmlNode[] | null = null;
      const rest: HtmlNode[] = [];
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 1
          && (child as Element).tagName.toLowerCase() === 'figcaption') {
          caption = walkAll(child.childNodes, removed);
        } else rest.push(...walk(child, removed));
      }
      return [{ t: 'figure', children: rest, caption }];
    }
    case 'dl': {
      // Definition lists come out as their content: terms strong, details
      // as plain blocks. No dedicated node - the reading survives, the
      // furniture does not.
      const out: HtmlNode[] = [];
      for (const child of Array.from(el.children)) {
        const t = child.tagName.toLowerCase();
        if (t === 'dt') {
          out.push({
            t: 'para',
            children: [{ t: 'mark', kind: 'strong', children: walkAll(child.childNodes, removed) }],
          });
        } else if (t === 'dd') {
          out.push({ t: 'block', children: walkAll(child.childNodes, removed) });
        }
      }
      return [{ t: 'block', children: out }];
    }
    case 'br':
      return [{ t: 'break' }];
    case 'hr':
      return [{ t: 'rule' }];
    default:
      break;
  }

  if (MARKS[tag]) {
    return [{ t: 'mark', kind: MARKS[tag], children: walkAll(el.childNodes, removed) }];
  }
  if (BLOCKS.has(tag)) {
    return [{ t: 'block', children: walkAll(el.childNodes, removed) }];
  }

  /* Unknown-but-harmless: span, abbr, time, center, custom elements, a stray
   * li or td outside its home - UNWRAPPED. The children render, the tag does
   * not. A viewer degrades to content, never to silence. */
  return walkAll(el.childNodes, removed);
}

/**
 * Parse one HTML document into reader nodes.
 *
 * Never throws on document content: `DOMParser` for `text/html` does not
 * throw, and the walk maps whatever it produced. An empty or headless file
 * comes back as empty nodes, which the pane draws as the empty document it is.
 */
export function parseHtml(source: string): HtmlDoc {
  const removed: Removed = [];
  const doc = new DOMParser().parseFromString(source, 'text/html');

  /* The head is counted before it is discarded. Its stylesheet links and
   * scripts are drops the honesty footer must name - a page that arrived with
   * a stylesheet and rendered without one has to say so. `<title>` is not a
   * drop; it becomes the pane's label. */
  for (const el of Array.from(doc.head?.querySelectorAll('script, style, link[rel="stylesheet" i]') ?? [])) {
    removed.push(el.tagName.toLowerCase() === 'link' ? 'stylesheet' : el.tagName.toLowerCase());
  }

  const nodes = doc.body ? walkAll(doc.body.childNodes, removed) : [];

  const title = doc.querySelector('title')?.textContent?.trim()
    || doc.body?.querySelector('h1')?.textContent?.trim()
    || null;

  return { nodes, title, removed };
}

/** The honesty footer's text: what the reader declined to render, aggregated.
 *  Null when nothing was removed and the footer stays off the page. */
export function removedSummary(removed: Removed): string | null {
  if (!removed.length) return null;
  const counts = new Map<string, number>();
  for (const name of removed) counts.set(name, (counts.get(name) ?? 0) + 1);
  const parts = Array.from(counts.entries())
    .map(([name, n]) => (n === 1 ? `1 ${name}` : `${n} ${name}s`));
  return `reader view - removed: ${parts.join(', ')}`;
}
