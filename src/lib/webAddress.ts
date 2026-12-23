


import { isWebUrl } from './openTarget';

/** Two spellings of one address give one key: the scheme and host are read
 *  the way a browser reads them, and a bare host gains its slash. A string
 *  that is not a web address keys as itself. */
export function webAddressKey(url: string): string {
  const t = url.trim();
  if (!isWebUrl(t)) return t;
  try {
    return new URL(t).href;
  } catch {
    return t;
  }
}

/** The host, without a leading `www.`, or '' when there is none. */
export function webHost(url: string): string {
  if (!isWebUrl(url)) return '';
  try {
    return new URL(url.trim()).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/** The longest title a tab wears; the strip trims further by width. */
const TITLE_MAX = 80;

/** What a browser tab is called: its page's own title, else its host, else
 *  the word for a tab with no address yet. */
export function webTabLabel(url: string, title?: string): string {
  const named = (title ?? '').replace(/\s+/g, ' ').trim();
  if (named) return named.length > TITLE_MAX ? `${named.slice(0, TITLE_MAX - 1).trimEnd()}...` : named;
  return webHost(url) || 'New tab';
}

/** What the address field makes of what he typed. */
export type TypedAddress =
  | { kind: 'address'; url: string }
  | { kind: 'refused'; reason: string };

/**
 * READ WHAT HE TYPED AS AN ADDRESS, OR SAY WHY NOT.
 *
 * A full `http` or `https` address is taken as it is. A bare host with a dot
 * (`adsmanager.facebook.com`, `dovetail/proof`) gains `https://`, and
 * `localhost` or a numeric address gains `http://`, which is what every
 * browser does. Anything with a space, or with no dot at all, is words and not
 * an address, and v1 has no search engine to send words to, so it is refused
 * in a sentence rather than guessed at.
 */
export function readTypedAddress(typed: string): TypedAddress {
  const t = typed.trim();
  if (!t) return { kind: 'refused', reason: 'Type a web address to open.' };
  if (isWebUrl(t)) return { kind: 'address', url: t };
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/:]+:\d+(\/|$)/.test(t)) {
    return { kind: 'refused', reason: 'A browser tab opens web pages, which start with https:// or http://.' };
  }
  if (/\s/.test(t)) {
    return { kind: 'refused', reason: 'That reads as words, not an address, and SIMUX has no search engine to send words to.' };
  }
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:\d+)?(\/|$)/i.test(t);
  const hosty = /^[^/?#]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(t);
  if (!local && !hosty) {
    return { kind: 'refused', reason: 'That is not a web address. Try the full address, such as business.facebook.com.' };
  }
  const url = `${local ? 'http' : 'https'}://${t}`;
  return isWebUrl(url) ? { kind: 'address', url } : { kind: 'refused', reason: 'That address does not read.' };
}
