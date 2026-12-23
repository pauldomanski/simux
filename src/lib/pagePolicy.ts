/* A PAGE'S OWN POLICY, READ AS DATA (moved whole from lib/laneProto, 24 Oct 2026, so the kinds seam can read it too
 * without the door's store: components/kinds/slug `handedPageReads`).
 *
 * PURE: no store, no DOM. */

/** The script sources a page's own policies name, one list a policy (its `script-src`, else its `default-src`), lower
 *  case, in the order the head holds them. A policy that names neither is left out. */
function scriptSourceLists(head: string): string[][] {
  const lists: string[][] = [];
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/http-equiv\s*=\s*["']?content-security-policy["']?/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const policy = (content?.[1] ?? content?.[2] ?? '').toLowerCase();
    const directives = new Map<string, string[]>();
    for (const part of policy.split(';')) {
      const [name, ...sources] = part.trim().split(/\s+/);
      if (name !== undefined && name !== '' && !directives.has(name)) directives.set(name, sources);
    }
    const scripts = directives.get('script-src') ?? directives.get('default-src');
    if (scripts !== undefined) lists.push(scripts);
  }
  return lists;
}

/**
 * A PAGE WHOSE OWN HEAD FORBIDS EVERY SCRIPT IS A DOCUMENT, NOT A PROTOTYPE: a Content-Security-Policy in a meta tag
 * whose script sources (its `script-src`, else its `default-src`) are `'none'` alone. That is the policy the estate's
 * details tool wrote into every report and details page until 17 Nov 2026 09:16Z (~/.dmux/bin/answers-detail-html.py).
 * A page with no such policy, or one that lets any script run, may run.
 */
export function pageRunsNothing(head: string): boolean {
  return scriptSourceLists(head).some((scripts) => scripts.length === 1 && scripts[0] === "'none'");
}

/** A script source that names one script by the hash of its own bytes, and nothing else. */
const HASH_SOURCE = /^'sha(?:256|384|512)-[a-z0-9+/_-]+={0,2}'$/i;

/** The estate's details tool's own meta line (components/kinds/slug `DETAILS_PAGE_META`). */
const DETAILS_META = /<meta\b(?=[^>]*\bname\s*=\s*["']?simux-page["'\s>])(?=[^>]*\bcontent\s*=\s*["']?details["'\s/>])[^>]*>/i;

/** A script element that runs (a data block, a template or an import map runs nothing), the media door's own Escape
 *  forwarder (`data-simux-escape`, lib/frameKeys `ESCAPE_FORWARDER`, added by the door to every page it serves) left
 *  out, since it is SIMUX's and never the page's. */
function ownScripts(markup: string): number {
  let n = 0;
  for (const found of markup.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = found[1] ?? '';
    if (/\bdata-simux-escape\b/i.test(attrs)) continue;
    if (/\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|text\/(?:template|x-template|html|plain)|importmap|speculationrules)/i.test(attrs)) continue;
    n += 1;
  }
  return n;
}



export function detailsPageRunsNothing(markup: string): boolean {
  const headEnd = /<\/head\s*>/i.exec(markup);
  const head = headEnd === null ? markup.slice(0, 8_192) : markup.slice(0, headEnd.index + headEnd[0].length);
  if (pageRunsNothing(head)) return true;
  const lists = scriptSourceLists(head);
  if (lists.length === 0) return false;
  if (!lists.every((scripts) => scripts.length > 0 && scripts.every((source) => HASH_SOURCE.test(source)))) return false;
  if (!DETAILS_META.test(head)) return false;
  return ownScripts(markup) === 0;
}
