

import { answerBody, answerDelivers, rowLeadSentence, type AnswerRowRead, type Delivery } from '../../../lib/answers';
import { routeWebLink } from '../../../lib/openTarget';
import { ESTATE_BUILD } from '../../../lib/edition';

/** The kind of place an address is, for its mark. */
export type PlaceMark = 'web' | 'post' | 'mail' | 'calendar' | 'doc' | 'shop' | 'pay';

export interface LinkPlace {
   
  site: string;
  /** Where on the site, when the address says it plainly: "@dovetail_si", "Sent", "Drafts". Null otherwise. */
  where: string | null;
  mark: PlaceMark;
}

/** One address the note hands him, read for the card. */
export interface LinkItem {
  href: string;
  /** What the lane called it, or the place when it named nothing. */
  label: string;
  /** The press's words: the lane's own `action:`, else a plain default. */
  action: string;
  place: LinkPlace;
  /** Null when SIMUX can open it; else the one sentence that says why it cannot. */
  refused: string | null;
  /** The address Download opens, or null when the address names a place with nothing to save ({@link downloadAddress}). */
  download: string | null;
}

/* The sites his notes name most, by host and every host under it, in the words he uses for them. The first match wins,
 * so a narrower host stands before a wider one. Anything else is named by its own host. */
const SITES: readonly { host: string; site: string; mark: PlaceMark }[] = [
  { host: 'mail.google.com', site: 'Gmail', mark: 'mail' },
  { host: 'gmail.com', site: 'Gmail', mark: 'mail' },
  { host: 'calendar.google.com', site: 'Google Calendar', mark: 'calendar' },
  { host: 'docs.google.com', site: 'Google Docs', mark: 'doc' },
  { host: 'drive.google.com', site: 'Google Drive', mark: 'doc' },
  { host: 'x.com', site: 'X', mark: 'post' },
  { host: 'twitter.com', site: 'X', mark: 'post' },
  { host: 'linkedin.com', site: 'LinkedIn', mark: 'post' },
  { host: 'instagram.com', site: 'Instagram', mark: 'post' },
  { host: 'tiktok.com', site: 'TikTok', mark: 'post' },
  { host: 'youtube.com', site: 'YouTube', mark: 'web' },
  { host: 'claude.ai', site: 'Claude', mark: 'web' },
  { host: 'chatgpt.com', site: 'ChatGPT', mark: 'web' },
  { host: 'admin.shopify.com', site: 'Shopify admin', mark: 'shop' },
  { host: 'myshopify.com', site: 'Shopify', mark: 'shop' },
  { host: 'shopify.com', site: 'Shopify', mark: 'shop' },
  { host: 'takealot.com', site: 'Takealot', mark: 'shop' },
  { host: 'checkout.stripe.com', site: 'Stripe checkout', mark: 'pay' },
  { host: 'github.com', site: 'GitHub', mark: 'web' },
   
  ...(ESTATE_BUILD ? [{ host: 'dovetail.example', site: 'Dovetail Co', mark: 'web' as const }] : []),
];

/** Gmail's folders, by the word its address carries after the #. */
const GMAIL_FOLDERS: Readonly<Record<string, string>> = {
  sent: 'Sent',
  drafts: 'Drafts',
  inbox: 'Inbox',
  all: 'All mail',
  starred: 'Starred',
  scheduled: 'Scheduled',
};

function under(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

 
export function placeOf(href: string): LinkPlace {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return { site: href.trim(), where: null, mark: 'web' };
  }
  if (url.protocol === 'mailto:') return { site: 'Mail', where: decodeURIComponent(url.pathname) || null, mark: 'mail' };
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === '') return { site: url.protocol.replace(/:$/, ''), where: null, mark: 'web' };
  /* Google's calendar also answers on google.com itself, under /calendar. */
  if (host === 'google.com' && url.pathname.startsWith('/calendar')) {
    return { site: 'Google Calendar', where: /\/event/.test(url.pathname) ? 'Event' : null, mark: 'calendar' };
  }
  const known = SITES.find((entry) => under(host, entry.host));
  if (known === undefined) return { site: host, where: null, mark: 'web' };
  let where: string | null = null;
  if (known.site === 'Gmail') {
    const folder = /^#([a-z]+)/i.exec(url.hash)?.[1]?.toLowerCase();
    where = folder === undefined ? null : GMAIL_FOLDERS[folder] ?? null;
  } else if (known.site === 'X') {
    const handle = /^\/([A-Za-z0-9_]{1,15})(?:\/|$)/.exec(url.pathname)?.[1];
    where = handle === undefined || ['i', 'home', 'search', 'explore'].includes(handle) ? null : `@${handle}`;
  } else if (known.site === 'Claude') {
    where = url.pathname.startsWith('/design') ? 'Design' : null;
  }
  return { site: known.site, where, mark: known.mark };
}

/** The place in one line: "X · @dovetail_si", "Gmail · Sent", "globexza.com". */
export function placeLine(place: LinkPlace): string {
  return place.where === null ? place.site : `${place.site} · ${place.where}`;
}



const SAVED_IN_PLACE = new Set(['doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'key', 'pages', 'numbers', 'zip', 'dmg']);

/** The address that downloads what `href` names, or null when it names a place rather than a file. */
export function downloadAddress(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'docs.google.com') {
    const m = /^\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)/.exec(url.pathname);
    if (m === null) return null;
    const [, kind, id] = m;
    if (kind === 'document') return `https://docs.google.com/document/d/${id}/export?format=pdf`;
    if (kind === 'spreadsheets') return `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;
    return `https://docs.google.com/presentation/d/${id}/export/pdf`;
  }
  if (host === 'drive.google.com') {
    const id = /^\/file\/d\/([A-Za-z0-9_-]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    return id === null || id === undefined || id === '' ? null : `https://drive.google.com/uc?export=download&id=${id}`;
  }
  const ext = /\.([a-z0-9]+)$/i.exec(url.pathname)?.[1]?.toLowerCase() ?? '';
  return SAVED_IN_PLACE.has(ext) ? url.href : null;
}

/** The press's words when the lane wrote none. Every delivers row should carry `action:`, so this is rare. */
export const DEFAULT_ACTION = 'Open the link';

/** EVERY ADDRESS THE NOTE HANDS HIM, in its own order, read for the card. A row whose body did not travel has none. */
export function linksOf(row: Pick<AnswerRowRead, 'body'> | null): LinkItem[] {
  if (row === null || typeof row.body !== 'string') return [];
  return answerDelivers(row.body)
    .filter((item): item is Delivery & { href: string } => (item.href ?? '').trim() !== '')
    .map((item) => {
      const href = item.href.trim();
      const place = placeOf(href);
      const named = item.label?.trim() ?? '';
      const route = routeWebLink(href);
      return {
        href,
        label: named !== '' && named !== href ? named : placeLine(place),
        action: item.action?.trim() || DEFAULT_ACTION,
        place,
        refused: route.kind === 'refused' ? route.reason : null,
        download: route.kind === 'refused' ? null : downloadAddress(href),
      };
    });
}

/** How long a lead sentence the inbox row is sure to show whole on its two lines; a longer one may be cut short there,
 *  so the dropdown says it in full. Measured on the panel's own row: 14 point title, about 33 letters a line. */
export const ROW_SHOWS_WHOLE = 56;

/** One block of the note's words, as the dropdown draws them. */
export type LinkWords = { kind: 'para'; text: string } | { kind: 'bullets'; items: string[] };

/** THE NOTE'S OWN WORDS, for under its row: every paragraph and bullet, plain, with the lead sentence left out when the
 *  row above already shows it whole, so nothing is said twice. `rowShowsLead` is what the row was measured to show
 *  (true, whole; false, cut short); null when it could not be measured, and then the lead's length decides
 *  ({@link ROW_SHOWS_WHOLE}). Bold marks and a leading "- " are the convention's, and go. */
export function wordsOf(row: Pick<AnswerRowRead, 'body'> | null, rowShowsLead: boolean | null = null): LinkWords[] {
  if (row === null || typeof row.body !== 'string') return [];
  const lead = rowLeadSentence(row as AnswerRowRead)?.trim() ?? '';
  const leadShown = rowShowsLead ?? lead.length <= ROW_SHOWS_WHOLE;
  const plain = (text: string): string => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\s+/g, ' ').trim();
  const out: LinkWords[] = [];
  let dropped = false;
  for (const part of answerBody(row.body).replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = part.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    if (lines.length === 0) continue;
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      out.push({ kind: 'bullets', items: lines.map((line) => plain(line.replace(/^[-*]\s+/, ''))) });
      continue;
    }
    let text = plain(lines.join(' '));
    if (!dropped && lead !== '' && leadShown && text.startsWith(plain(lead))) {
      text = text.slice(plain(lead).length).trim();
      dropped = true;
    }
    if (text !== '') out.push({ kind: 'para', text });
  }
  return out;
}
