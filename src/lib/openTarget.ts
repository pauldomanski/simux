


import { isClaudeStageLink } from './claudeStage';

/** What a doc pane knows how to draw. */
export type DocKind = 'markdown' | 'text' | 'image' | 'html';

export type OpenRoute =
  /** DMUX renders it, in a doc pane. */
  | { kind: 'dmux'; path: string; doc: DocKind }
  /** A URL: out to the browser, unchanged. */
  | { kind: 'browser'; url: string }
  /** The OS opens the file, and `reason` says why DMUX did not. */
  | { kind: 'system'; path: string; reason: string };

/** Markdown, which is the format the estate's agents actually deliver. */
const MARKDOWN = ['md', 'markdown', 'mdown', 'mkd'];



const TEXT = [
  'txt', 'log', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'csv',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'sh', 'bash', 'zsh',
  'css', 'scss', 'sql', 'diff', 'patch', 'env', 'lock', 'xml', 'svg', 'output',
];

/** Drawn as an image. `svg` is deliberately NOT here: it is served as text so
 *  the pane never renders markup from a file as live document content. */
const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'];

/** Rendered as a READER VIEW: parsed to data by `lib/html` and drawn in DMUX's
 *  own register, never as live markup. The operator's ruling that earned the
 *  entry: "I render a lot of stuff from Claude in HTML so documents are
 *  priority... I need to be able to open those in beautiful formatting." */
const HTML = ['html', 'htm'];



const FETCH_ONLY = ['pdf'];

/** Is this path a PDF by its name? The bytes are proved by the core, before
 *  anything frames it. */
export function isPdfPath(path: string): boolean {
  return extensionOf(path) === 'pdf';
}

/** Can this file, when it lives on a lane host, be brought to the Mac and
 *  opened by the app macOS uses for it? */
export function canBringToMac(path: string): boolean {
  return FETCH_ONLY.includes(extensionOf(path));
}

/** The extension, lower-cased, without the dot. Empty when there is none, and a
 *  dotfile (`.gitignore`) counts as having none rather than as an extension of
 *  "gitignore" - the leading dot is a name, not a type. */
export function extensionOf(path: string): string {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Is this a web address rather than a path?
 *
 * Only `http` and `https`. Every other scheme a string might carry - `file:`,
 * `mailto:`, and anything a lane could put on a line - is NOT quietly handed to
 * the browser: this function decides what leaves the app, and a permissive
 * scheme test is how a surface starts opening things nobody meant to open.
 */
export function isWebUrl(text: string): boolean {
  const t = text.trim();
  if (!/^https?:\/\//i.test(t)) return false;
  try {
    const url = new URL(t);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Does this string carry a scheme at all, whatever that scheme is?
 *
 * A DIFFERENT QUESTION from `isWebUrl`, and the one a caller resolving a
 * relative href has to ask. `isWebUrl` answers "may this leave for the browser",
 * so it is narrow on purpose - but a caller that treats everything it says no to
 * as a relative path glues a document's directory onto `mailto:user@x`, `tel:`
 * and `ssh:` and produces a filename nobody wrote and nothing can open. A
 * mailto in a README is the ordinary case there.
 *
 * Permissive is safe HERE and only here, because this answers "not a relative
 * path" and nothing else: it decides no destination, and `routeOpen` below still
 * sends everything that is not http(s) to the OS with the reason named.
 *
 * The shape is RFC 3986's: a letter, then letters, digits, `+`, `-` and `.`.
 */
export function hasScheme(text: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(text.trim());
}

/** What DMUX can draw for this path, or null when it cannot draw it at all. */
export function docKind(path: string): DocKind | null {
  const ext = extensionOf(path);
  if (MARKDOWN.includes(ext)) return 'markdown';
  if (IMAGE.includes(ext)) return 'image';
  if (HTML.includes(ext)) return 'html';
  if (TEXT.includes(ext)) return 'text';
  // A file with no extension at all is the estate's own habit - READMEs,
  // scripts, batons written without one - and reading it as text is a better
  // guess than handing it to whatever the OS thinks owns "no type".
  if (!ext) return 'text';
  return null;
}

/**
 * The route for one thing the operator or a lane asked to open.
 *
 * `target` is a URL or an absolute path. A relative path is refused to the
 * system handler rather than resolved here: this module has no idea what it
 * would be relative TO, and guessing a base is how an app opens the wrong file
 * with complete confidence.
 */
export function routeOpen(target: string): OpenRoute {
  const t = target.trim();
  if (isWebUrl(t)) return { kind: 'browser', url: t };

  if (!t.startsWith('/') && !t.startsWith('~')) {
    return {
      kind: 'system',
      path: t,
      reason: 'SIMUX was given a path with no root, so it cannot say which file this is',
    };
  }

  const doc = docKind(t);
  if (doc) return { kind: 'dmux', path: t, doc };
  return {
    kind: 'system',
    path: t,
    reason: `SIMUX has no reader for .${extensionOf(t)}, so this opened in the app macOS uses for it`,
  };
}




/** Where one web link goes. */
export type WebLinkRoute =
  /** A DMUX browser tab in the seat on screen. */
  | { kind: 'tab'; url: string }
  /** A claude.ai design or artifact, on the seat's lane stage when it can. */
  | { kind: 'stage'; url: string }
  /** His Chrome, because the site will not work in DMUX's engine. */
  | { kind: 'chrome'; url: string; reason: string }
  /** Not a web page: mail and phone links are handed to the Mac, as today. */
  | { kind: 'macos'; url: string }
  /** A file the page carries in its own address (a `data:` URL that is not a web page or plain text): it is SAVED to
   *  Downloads by the save door, never opened. */
  | { kind: 'save'; url: string }
  /** Nothing opens, and `reason` says why in one sentence. */
  | { kind: 'refused'; target: string; reason: string };



export const CHROME_HOSTS: readonly string[] = [
  /* No gate round has yet played a watch page in a SIMUX tab, so YouTube waits for one (the SIMUX lead, 10 Nov 2026). */
  'youtube.com',
];

/* Said before it opens, so it names no browser: where it went is said once it has (lib/browserWords
 * `browserOutsideNote`, the browser audit's fix 5). */
const CHROME_REASON = 'This site is set to open outside SIMUX';

/** Is this host one of the list's hosts, or under one? */
export function onChromeList(host: string, list: readonly string[] = CHROME_HOSTS): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return list.some((entry) => {
    const e = entry.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
    return e !== '' && (h === e || h.endsWith(`.${e}`));
  });
}

/** Schemes the Mac has an app for and DMUX's opener may hand over. The opener's
 *  own default scope admits exactly these two besides the web, so a third one
 *  here would be a promise the capability file then breaks. */
const MACOS_SCHEMES = ['mailto', 'tel'];

/**
 * Is this `data:` URL a file to save? Its media type is read from the text before the first comma, and anything
 * other than a web page (`text/html`) or plain text (`text/plain`, which is also what a type-less data URL means)
 * is a file. A malformed address is left to the native side to refuse in a sentence.
 */
export function isSavableDataUrl(target: string): boolean {
  const body = target.trim().slice('data:'.length);
  const comma = body.indexOf(',');
  if (comma < 0) return false;
  const media = (body.slice(0, comma).split(';')[0] ?? '').trim().toLowerCase();
  if (media === '' || media === 'text/html' || media === 'text/plain') return false;
  return media.includes('/');
}

/**
 * THE ROUTE FOR ONE WEB LINK.
 *
 * `appOrigin` is DMUX's own origin (`tauri://localhost` in the app,
 * `http://localhost:5183` under `npm run dev`). A link inside an HTML document
 * that names a file beside it resolves against that origin, because the frame
 * has no directory of its own, and such a link must not open DMUX's own page
 * in a browser tab. It is refused with the reason, rather than guessed at.
 */
export function routeWebLink(
  target: string,
  options: { chromeHosts?: readonly string[]; appOrigin?: string } = {},
): WebLinkRoute {
  const t = target.trim();
  if (!t) return { kind: 'refused', target: t, reason: 'That link has no address' };
  const own = options.appOrigin?.replace(/\/+$/, '').toLowerCase();
  if (own && (t.toLowerCase() === own || t.toLowerCase().startsWith(`${own}/`))) {
    return {
      kind: 'refused',
      target: t,
      reason: 'That link names a file beside the document, and a page in SIMUX cannot open those yet',
    };
  }
  if (isWebUrl(t)) {
    if (isClaudeStageLink(t)) return { kind: 'stage', url: t };
    const host = new URL(t).hostname;
    if (onChromeList(host, options.chromeHosts ?? CHROME_HOSTS)) {
      return { kind: 'chrome', url: t, reason: CHROME_REASON };
    }
    return { kind: 'tab', url: t };
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t)?.[1]?.toLowerCase();
  if (scheme === 'data' && isSavableDataUrl(t)) return { kind: 'save', url: t };
  if (scheme && MACOS_SCHEMES.includes(scheme)) return { kind: 'macos', url: t };
  if (scheme === 'about') {
    return { kind: 'refused', target: t, reason: 'That link points back into the document itself' };
  }
  return {
    kind: 'refused',
    target: t,
    reason: scheme
      ? `SIMUX opens web, mail and phone links, and this one is a ${scheme}: link`
      : 'That link names no web address, so there is nothing to open',
  };
}
