/* A PDF'S FACTS (its pages and their size, lib/stageMedia `pdfFacts`), read so the PDF view can stand its one frame as tall
 * as every page (components/stage/PdfView, ask 083851): from the bytes in hand, or from a file on this Mac. Moved here from
 * the document type so the stage's own PDF and the document view read the same facts. A courtesy: a file that cannot be
 * read is null, never a reason the pages do not draw.
 *
 * A PACKED PDF (PDF 1.5 and later keep their page objects inside compressed object streams) says nothing in the open, so
 * each object stream is inflated by the WebView's own DecompressionStream and read the same way. Without it the frame could
 * only stand at the room's own size and WebKit would draw every page small inside it. */
import { readFile, stat } from '@tauri-apps/plugin-fs';
import { expandHome } from './reveal';
import { pdfFacts, type PdfFacts } from './stageMedia';

/** The largest PDF on this Mac read whole for its facts. */
export const LOCAL_FACTS_MAX = 24 * 1024 * 1024;

/** The most object streams inflated for one file, and the most text they may make, so a huge file cannot stall a view. */
const PACKED_STREAMS_MAX = 400;
const PACKED_TEXT_MAX = 16 * 1024 * 1024;

function latin1(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const body = new Response(data as BodyInit).body;
    if (body === null) return null;
    return new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  } catch {
    return null;
  }
}

/** The text of every Flate object stream in the file, inflated, or '' when there is none or nothing can inflate it. Each
 *  `/ObjStm` is found by a plain search, its dictionary read back to its `<<`, its data from after `stream` to its
 *  `/Length` (or to `endstream` when the length is held elsewhere). */
export async function packedPdfText(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === 'undefined') return '';
  const text = latin1(bytes);
  let out = '';
  let seen = 0;
  for (let at = text.indexOf('/ObjStm'); at >= 0 && seen < PACKED_STREAMS_MAX; at = text.indexOf('/ObjStm', at + 7)) {
    const open = text.lastIndexOf('<<', at);
    const keyword = text.indexOf('stream', at);
    if (open < 0 || at - open > 2000 || keyword < 0 || keyword - at > 2000) continue;
    const dict = text.slice(open, keyword);
    if (!/\/Filter\s*\[?\s*\/FlateDecode/.test(dict)) continue;
    let start = keyword + 'stream'.length;
    if (text[start] === '\r') start += 1;
    if (text[start] === '\n') start += 1;
    const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let end = length === null ? -1 : start + Number(length[1]);
    if (end <= start || end > bytes.length) {
      /* The length is held elsewhere: the data runs to `endstream`, less the line end the format puts before it. */
      end = text.indexOf('endstream', start);
      while (end > start && (text[end - 1] === '\n' || text[end - 1] === '\r')) end -= 1;
    }
    if (end <= start) continue;
    seen += 1;
    const inflated = await inflate(bytes.subarray(start, end));
    if (inflated === null) continue;
    out += latin1(inflated);
    if (out.length > PACKED_TEXT_MAX) break;
  }
  return out;
}

/** Latin-1 text back to bytes, one byte per character, so `pdfFacts` reads inflated text exactly as it reads a file. */
function latin1Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

/** A PDF'S FACTS from its bytes: read in the open first, then inside its object streams when the open text says nothing. */
export async function readPdfFacts(bytes: Uint8Array): Promise<PdfFacts> {
  const plain = pdfFacts(bytes);
  if (plain.pages !== null && plain.page !== null) return plain;
  const packed = await packedPdfText(bytes);
  if (packed === '') return plain;
  const inner = pdfFacts(latin1Bytes(packed));
  return {
    pages: plain.pages !== null && inner.pages !== null ? plain.pages + inner.pages : plain.pages ?? inner.pages,
    page: plain.page ?? inner.page,
  };
}

/** A PDF ON THIS MAC, read whole for its facts while it is not large; its weight alone when it is. Null when it cannot
 *  be read. */
export async function localPdfFacts(path: string): Promise<{ facts: PdfFacts | null; bytes: number } | null> {
  try {
    const expanded = await expandHome(path);
    const found = await stat(expanded);
    if (!found.isFile) return null;
    if (found.size > LOCAL_FACTS_MAX) return { facts: null, bytes: found.size };
    const bytes = await readFile(expanded);
    return { facts: await readPdfFacts(bytes), bytes: bytes.length };
  } catch {
    return null;
  }
}
