


export interface PageSaveLink {
  /** The download attribute, else the link's own text, else the sha. */
  name: string;
  /** The door address to fetch: absolute when the door's origin is known, else the page's own `/m/<sha>`. */
  address: string;
}

export interface PageExtras {
  /** Each `<pre>`'s text, byte exact. */
  texts: string[];
  /** Each `a[download]` that points at the door. */
  links: PageSaveLink[];
}

const DOOR_PATH = /^\/m\/[0-9a-f]{64}$/;

/** The door address a href names, or null: `/m/<64 hex>`, or the same on the door's own origin. */
function doorAddress(href: string, doorOrigin: string | null): string | null {
  const text = href.trim();
  if (DOOR_PATH.test(text)) return doorOrigin === null ? text : `${doorOrigin}${text}`;
  if (doorOrigin === null) return null;
  try {
    const url = new URL(text);
    if (url.origin !== doorOrigin || url.search !== '' || url.hash !== '' || !DOOR_PATH.test(url.pathname)) return null;
    return `${doorOrigin}${url.pathname}`;
  } catch {
    return null;
  }
}

/** One trailing line break comes off; nothing else is trimmed. */
function withoutOneTrailingBreak(text: string): string {
  if (text.endsWith('\r\n')) return text.slice(0, -2);
  if (text.endsWith('\n')) return text.slice(0, -1);
  return text;
}

export function readPageExtras(html: string, doorOrigin: string | null = null): PageExtras {
  const none: PageExtras = { texts: [], links: [] };
  if (typeof DOMParser !== 'function' || html.trim() === '') return none;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return none;
  }
  const texts: string[] = [];
  doc.querySelectorAll('pre').forEach((pre) => {
    const text = withoutOneTrailingBreak(pre.textContent ?? '');
    if (text.trim() !== '') texts.push(text);
  });
  const links: PageSaveLink[] = [];
  doc.querySelectorAll('a[download]').forEach((link) => {
    const address = doorAddress(link.getAttribute('href') ?? '', doorOrigin);
    if (address === null) return;
    const named = (link.getAttribute('download') ?? '').trim() || (link.textContent ?? '').trim();
    links.push({ name: named || (address.split('/').pop() ?? 'download'), address });
  });
  return { texts, links };
}

export function hasPageExtras(extras: PageExtras): boolean {
  return extras.texts.length > 0 || extras.links.length > 0;
}
