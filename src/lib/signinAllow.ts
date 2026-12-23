/* WHICH SIGN IN ADDRESSES THE APP MAY OPEN. The command writes the address into a file; before the app opens it, this
 * says whether it is one of the provider sign in pages, or the local callback on the one port the SIGNIN line named.
 * Standard URL parsing only; any throw is a refusal. */

export const SIGNIN_HOSTS: readonly string[] = Object.freeze(['claude.ai', 'claude.com', 'console.anthropic.com', 'auth.openai.com']);

const LOCAL_HOSTS: readonly string[] = Object.freeze(['localhost', '127.0.0.1']);

function rawScheme(url: string): string {
  const m = /^\s*([A-Za-z][A-Za-z0-9+.-]*):/.exec(String(url));
  return m ? m[1].toLowerCase() : '';
}

export function signinAddressAllowed(url: string, port: number): { ok: true } | { ok: false; host: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, host: rawScheme(url) };
  }
  try {
    const host = parsed.hostname;
    const bare = parsed.username === '' && parsed.password === '';
    if (parsed.protocol === 'https:' && bare && parsed.port === '' && SIGNIN_HOSTS.includes(host)
      && !/^https:\/\/[^/?#]*:/.test(url.trim())) {
      return { ok: true };
    }
    if (parsed.protocol === 'http:' && bare && LOCAL_HOSTS.includes(host)
      && Number.isInteger(port) && parsed.port === String(port)) {
      return { ok: true };
    }
    return { ok: false, host: host !== '' ? host : rawScheme(url) };
  } catch {
    return { ok: false, host: rawScheme(url) };
  }
}
