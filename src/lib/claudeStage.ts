


/** Is this a claude.ai design project or artifact link, with an id? */
export function isClaudeStageLink(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'claude.ai') return false;
  const m = /^\/(design\/p|artifact)\/([^/]+)/.exec(u.pathname);
  return !!m && m[2].length > 0;
}

/** The piece's name: the design (with its page when the link names one), or an artifact. */
export function claudeStageName(url: string): string {
  try {
    const u = new URL(url.trim());
    if (u.pathname.startsWith('/design/')) {
      const file = u.searchParams.get('file');
      return file ? `Claude Design, ${file}` : 'Claude Design';
    }
  } catch {
    /* A junk link falls to the artifact name. */
  }
  return 'Claude artifact';
}

/** The first line of a message sent while a page is up. */
export function aboutLine(link: string): string {
  return `About ${link}:`;
}

/** A message with its About line in front. */
export function withAbout(message: string, link: string): string {
  return `${aboutLine(link)}\n${message}`;
}
