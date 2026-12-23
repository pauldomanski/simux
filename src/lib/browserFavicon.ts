


/** The one path asked of a site (term 3). */
export const FAVICON_PATH = '/favicon.ico';

/** THE NAMES THAT ARE NEVER A PUBLIC SITE (term 2), matched as a whole name or as its last labels: the special use names
 *  (localhost, local for the Mac's own network names, test, invalid, example, alt, onion, the home network's home.arpa
 *  and every other arpa name), the private network suffixes in common use (internal, intranet, lan, home, corp,
 *  private, localdomain), and his private network's (ts.net, and the older beta.tailscale.net). */
export const PRIVATE_NAMES: readonly string[] = [
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'corp', 'private',
  'test', 'invalid', 'example', 'alt', 'onion', 'arpa',
  'ts.net', 'beta.tailscale.net',
];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

/** The favicon address a tab on `address` may ask for, or null for the grey globe (see the header). Pure. */
export function browserFaviconUrl(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '') return null;
  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host === '' || host.includes('[') || host.includes(':') || IPV4.test(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  if (PRIVATE_NAMES.some((name) => host === name || host.endsWith(`.${name}`))) return null;
  return `https://${host}${FAVICON_PATH}`;
}
