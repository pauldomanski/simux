

import { displayImageSrc } from '../../../lib/images';
import { answerBody } from '../../../lib/answers';
import type { UploadProgress } from '../../../lib/upload';

/** The picture types SIMUX writes and carries (lib/pastedPill's list, HEIC added for the Mac's own camera files). */
const PICTURE_NAME = /\.(png|jpe?g|gif|webp|heic)$/i;

/** The name a pasted picture's chip carries (AskCard `paste`), and the name he reads for it. */
const PASTED = /^pasted image( \d+)?$/i;

const pictures = new Map<number, string>();
const made = new Set<string>();

/* EACH CHIP'S UPLOAD, by its id, so Try again runs the same upload again (AskCard `retryAttachment`). */
const uploads = new Map<number, (progress: UploadProgress) => Promise<string>>();

/** Is this chip a picture: pasted, or a file whose name says it is one. */
export function isPictureName(name: string): boolean {
  return PASTED.test(name.trim()) || PICTURE_NAME.test(name.trim());
}

 
export function chipName(name: string): string {
  const pasted = PASTED.exec(name.trim());
  if (pasted !== null) return `Pasted picture${pasted[1] ?? ''}`;
  return name;
}

/** Keep the picture a chip carries, by its id: the pasted bytes, or the Mac's path of a picked picture; and its upload,
 *  for Try again. */
export function keepReplyPicture(
  id: number, source: Blob | string, upload?: (progress: UploadProgress) => Promise<string>,
): void {
  if (upload !== undefined) uploads.set(id, upload);
  if (typeof source === 'string') {
    if (PICTURE_NAME.test(source)) pictures.set(id, displayImageSrc(source));
    return;
  }
  try {
    if (typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(source);
    pictures.set(id, url);
    made.add(url);
  } catch {
    /* The engine made no address; the chip draws its quiet tile. */
  }
}

/** The kept picture of a chip, or null. */
export function replyPictureOf(id: number): string | null {
  return pictures.get(id) ?? null;
}

/** The upload to run again for Try again, when one was kept. */
export function replyUploadOf(id: number): ((progress: UploadProgress) => Promise<string>) | undefined {
  return uploads.get(id);
}

/** A chip he removed: its picture goes too, unless his sent answer still shows it. */
export function forgetReplyPicture(id: number): void {
  const url = pictures.get(id);
  pictures.delete(id);
  uploads.delete(id);
  if (url === undefined || !made.has(url)) return;
  for (const kept of answers.values()) if (kept.pictures.some((p) => p.src === url)) return;
  made.delete(url);
  try { URL.revokeObjectURL(url); } catch { /* none was made */ }
}

/* ---- HIS ANSWER, KEPT AT THE PRESS ------------------------------------------------------------------------------- */

export interface KeptPicture {
  name: string;
  src: string | null;
}

export interface KeptAnswer {
   
  label: string | null;
  words: string;
  pictures: readonly KeptPicture[];
}

const answers = new Map<string, KeptAnswer>();

/** Keep the answer a card sent, by the card's key. */
export function keepAnswer(key: string, answer: KeptAnswer): void {
  answers.set(key, answer);
}

/** The answer this card sent in this run, or null. */
export function keptAnswerOf(key: string): KeptAnswer | null {
  return answers.get(key) ?? null;
}

/** A send that failed hands the card back: what was kept for it goes. */
export function dropAnswer(key: string): void {
  answers.delete(key);
}

/** Tests and the picture route only. */
export function resetReplyLookMemoryForTest(): void {
  pictures.clear();
  uploads.clear();
  answers.clear();
  made.clear();
}



export function replyParts(reply: string, steps: readonly string[]): { label: string | null; words: string; paths: string[] } {
  let label: string | null = null;
  const words: string[] = [];
  const paths: string[] = [];
  for (const line of answerBody(reply).replace(/\r\n/g, '\n').split('\n')) {
    const at = line.indexOf(':');
    const said = at < 0 ? '' : line.slice(at + 1).trim();
    if (at > 0 && steps.includes(line.slice(0, at)) && (said === 'Done' || said === 'Could not')) {
      label = label ?? said;
      continue;
    }
    if (line.startsWith('/') && line.endsWith(' ') && !line.trim().includes(' ')) {
      paths.push(line.trim());
      continue;
    }
    words.push(line);
  }
  return { label, words: words.join('\n').trim(), paths };
}
