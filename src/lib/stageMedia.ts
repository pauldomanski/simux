

import { answerAsk } from './ask';
import { answerDelivers, rowType, typeAsksHim, type AnswerRowRead, type Delivery } from './answers';
import { deliveryPath } from './artifactDelivery';
import { extensionOf } from './openTarget';
import { primaryDeliveryIndex } from './primaryAction';

/** How a note that is not an eval stands on the stage. */
export type StageLook = 'page' | 'pdf' | 'picture' | 'card';

export interface StagePresentation {
  look: StageLook;
  /** The delivery the stage presents; null for the card. */
  delivery: Delivery | null;
}

const CARD: StagePresentation = { look: 'card', delivery: null };

/** The picture formats a WebView draws by itself. */
const PICTURE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);
const PAGE = new Set(['html', 'htm']);

/** Which presentation a listed note opens in on the stage. A note whose body did not travel keeps the card, which reads
 *  it on demand as it always has. */
export function stagePresentation(row: AnswerRowRead): StagePresentation {
  if (typeof row.body !== 'string') return CARD;
  /* A NOTE THAT ASKS HIM SOMETHING is answered, not looked at: its own card (and, for the asks without media, the lane's
   * chat) is where it lives. */
  const type = rowType(row);
  if (typeAsksHim(type) || type === 'decision' || answerAsk(row.body) !== null) return CARD;
  const delivers = answerDelivers(row.body);
  const at = primaryDeliveryIndex(delivers);
  const delivery = at >= 0 ? delivers[at] ?? null : null;
  if (delivery === null) return CARD;
  const path = deliveryPath(delivery);
  if (path === null) return CARD;
  const ext = extensionOf(path);
  if (PAGE.has(ext)) return { look: 'page', delivery };
  if (ext === 'pdf') return { look: 'pdf', delivery };
  if (PICTURE.has(ext)) return { look: 'picture', delivery };
  return CARD;
}

/* ---- A PICTURE AT TRUE SIZE ---------------------------------------------------------------------------------------- */

export interface Size {
  width: number;
  height: number;
}

/** A PICTURE'S BOX ON THE STAGE: its own pixels shown as his screen's own pixels (its size over the device pixel ratio)
 *  where that fits the room, else the largest box the room holds at its aspect. Never larger than true size, so a
 *  small picture is never stretched soft. `scale` is the drawn size over true size: 1 is true size. */
export function trueSizeBox(own: Size, room: Size, pixelRatio: number): { box: Size; scale: number; fits: boolean } | null {
  if (!(own.width > 0) || !(own.height > 0) || !(room.width > 0) || !(room.height > 0)) return null;
  const ratio = pixelRatio > 0 && Number.isFinite(pixelRatio) ? pixelRatio : 1;
  const trueWidth = own.width / ratio;
  const trueHeight = own.height / ratio;
  const scale = Math.min(1, room.width / trueWidth, room.height / trueHeight);
  return {
    box: { width: Math.max(1, Math.floor(trueWidth * scale)), height: Math.max(1, Math.floor(trueHeight * scale)) },
    scale,
    fits: scale >= 0.999,
  };
}

/** The size line under a picture: its own pixels, then true size or the share of it drawn. */
export function pictureSizeLine(own: Size, scale: number): string {
  const pixels = `${own.width} × ${own.height}`;
  if (scale >= 0.999) return `${pixels} · true size`;
  return `${pixels} · shown at ${Math.max(1, Math.round(scale * 100))} percent`;
}

/* ---- A PDF'S OWN FACTS --------------------------------------------------------------------------------------------- */

export interface PdfFacts {
  /** How many pages it holds, or null when its page tree is packed where a plain read cannot count it. */
  pages: number | null;
  /** Its first page's size in points, or null. */
  page: Size | null;
}

/** THE FACTS A PDF CARRIES IN THE OPEN: how many pages and the first page's size, read off the bytes as text. A PDF
 *  whose objects are packed into compressed streams says neither, and the stage then draws an A4 page and no count. */
export function pdfFacts(bytes: Uint8Array): PdfFacts {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const pages = (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  const box = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/.exec(text);
  const page = box === null ? null : {
    width: Math.abs(Number(box[3]) - Number(box[1])),
    height: Math.abs(Number(box[4]) - Number(box[2])),
  };
  return {
    pages: pages > 0 ? pages : null,
    page: page !== null && page.width > 0 && page.height > 0 ? page : null,
  };
}

/** A4, in points: the page the stage draws while a PDF's own size is not known. */
export const A4: Size = { width: 595, height: 842 };

/** The name a page size goes by, when it is one of the common ones; else null. */
export function pageSizeName(page: Size): string | null {
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 3;
  const named: Array<[string, number, number]> = [['A4', 595, 842], ['Letter', 612, 792], ['A3', 842, 1191], ['A5', 420, 595]];
  for (const [name, w, h] of named) {
    if ((near(page.width, w) && near(page.height, h)) || (near(page.width, h) && near(page.height, w))) return name;
  }
  return null;
}

/** The facts line under a PDF: its pages and its page size, in words. */
export function pdfFactsLine(facts: PdfFacts): string {
  const parts: string[] = [];
  if (facts.pages !== null) parts.push(facts.pages === 1 ? 'one page' : `${facts.pages} pages`);
  const name = facts.page === null ? null : pageSizeName(facts.page);
  if (name !== null && facts.page !== null) parts.push(`${name} ${facts.page.width > facts.page.height ? 'landscape' : 'portrait'}`);
  return parts.join(' · ');
}
