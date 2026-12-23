


import { answerBody, answerDelivers, type Delivery } from '../../../lib/answers';
import { answerAsk, type AskForm } from '../../../lib/ask';
import { deliveryPath } from '../../../lib/artifactDelivery';
import { deliveredName } from '../../../lib/deliveryDownload';
import { isActionForm } from '../../../lib/noteKind';
import { isDetailsPage } from '../slug';

/** One file the email carries. */
export interface EmailAttachment {
  /** The name it travels under, as the lane wrote it (or the delivered file's own name). */
  name: string;
  /** The note's delivery that is this file, or null when the note hands no file by that name. */
  delivery: Delivery | null;
}

/** The email, as it will go. */
export interface ActionEmail {
  from: string | null;
  to: string;
  cc: string | null;
  bcc: string | null;
  subject: string;
  /** The body exactly as written: its line breaks kept, the blank lines around it taken off. */
  body: string;
  attachments: EmailAttachment[];
  /** The paths of the files the email carries, so the sheet draws no second door for them. */
  carried: ReadonlySet<string>;
}

/** The headers the block may carry. A name not here makes the block not an email. */
const HEADERS = ['from', 'to', 'cc', 'bcc', 'subject', 'attachment', 'attachments', 'attach'] as const;
type Header = (typeof HEADERS)[number];

const OPEN = /^\s*(`{3,}|~{3,})\s*email\s*$/i;
const HEADER = /^([A-Za-z-]+)\s*:\s*(.*)$/;

/** The lines of the first ```email block in the note's body, or null when it has none or it never closes. */
function blockLines(body: string): string[] | null {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => OPEN.test(line));
  if (start < 0) return null;
  const fence = OPEN.exec(lines[start])![1];
  const close = new RegExp(`^\\s*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
  for (let i = start + 1; i < lines.length; i += 1) {
    if (close.test(lines[i])) return lines.slice(start + 1, i);
  }
  return null;
}

/** A file name as an `Attachment:` line names it: anything in brackets at its end is the lane's own note. */
export function attachmentName(said: string): string {
  return said.replace(/\s*\([^()]*\)\s*$/, '').trim();
}

/** Is this delivery a file the email could carry: a file with a path, never the estate's details page or a web page? */
function carriable(item: Delivery): boolean {
  if (item.kind === 'url' || item.kind === 'deploy') return false;
  const path = deliveryPath(item);
  return path !== null && !isDetailsPage(path);
}

/** THE EMAIL IN A NOTE'S TEXT, or null when the note carries none this reader can draw whole. */
export function emailOf(text: string): ActionEmail | null {
  const lines = blockLines(answerBody(text));
  if (lines === null) return null;
  const said: Record<Header, string[]> = {
    from: [], to: [], cc: [], bcc: [], subject: [], attachment: [], attachments: [], attach: [],
  };
  let at = 0;
  for (; at < lines.length; at += 1) {
    const line = lines[at];
    if (line.trim() === '') break;
    const m = HEADER.exec(line.trim());
    if (m === null) return null;
    const name = m[1].toLowerCase() as Header;
    if (!HEADERS.includes(name)) return null;
    const value = m[2].trim();
    if (value !== '') said[name].push(value);
  }
  const to = said.to.join(', ');
  const subject = said.subject.join(' ');
  if (to === '' || subject === '') return null;
  const body = lines.slice(at + 1).join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '');

  const delivers = answerDelivers(text);
  const files = delivers.filter(carriable);
  /* One file a line: a file name may hold a comma, so a line is never split. */
  const named = [...said.attachment, ...said.attachments, ...said.attach]
    .map(attachmentName)
    .filter((name) => name !== '');
  const attachments: EmailAttachment[] = named.length > 0
    ? named.map((name) => ({
      name,
      delivery: files.find((item) => deliveredName(deliveryPath(item) ?? '').toLowerCase() === name.toLowerCase()) ?? null,
    }))
    : files.map((item) => ({ name: deliveredName(deliveryPath(item) ?? ''), delivery: item }));
  const carried = new Set<string>();
  for (const item of attachments) {
    const path = item.delivery === null ? null : deliveryPath(item.delivery);
    if (path !== null) carried.add(path);
  }

  return {
    from: said.from.length > 0 ? said.from.join(', ') : null,
    to,
    cc: said.cc.length > 0 ? said.cc.join(', ') : null,
    bcc: said.bcc.length > 0 ? said.bcc.join(', ') : null,
    subject,
    body,
    attachments,
    carried,
  };
}

/** The name an address goes by, for the words after he sends: "Jordan" from "Jordan <jordan@example.com>", the
 *  address itself when it has no name, and the first of several. */
export function firstRecipient(to: string): string {
  const first = to.split(/\s*,\s*/)[0] ?? to;
  const named = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(first);
  return (named?.[1] ?? first).trim();
}

/** THE EMAIL A ONE STEP ACTION SENDS, or null: only a one step action can send one, so a step list never hides behind
 *  an email it did not mean. The presenter's draw (./index `actionEmailOf`) and the door's place (../placement
 *  `notePlacement`) both read this, so the door never stands on the stage what the presenter would draw as a plain step. */
export function stepEmailOf(body: string, form: AskForm | null): ActionEmail | null {
  if (form === null || form.questions.length !== 1) return null;
  return emailOf(body);
}

/** Does this note's text carry an email to send: a one step action whose body holds an email block drawn whole. */
export function sendsEmail(text: string): boolean {
  const form = answerAsk(text);
  return stepEmailOf(text, form !== null && isActionForm(form) ? form : null) !== null;
}
