/* AN OFFICE FILE'S PACKAGE, OPENED IN THE WINDOW: the one unzip SIMUX's readers share (lib/docxPage for a Word file,
 * lib/xlsxPage for a spreadsheet, lib/pptxPage for a slide deck). Moved whole out of lib/docxPage on 24 Oct 2026, so the
 * three readers open a package one way.
 *
 * A .docx, .xlsx or .pptx is a zip of XML parts. It is opened here, in the window, with no server tool and no network:
 * the zip's central directory is read from its end (a writer may leave the sizes out of each part's own header), each
 * part a reader asks for is expanded by fflate's inflateSync (../vendor/fflate, vendored because DecompressionStream is
 * not in every WebKit the app supports), read once and kept, and an XML part is parsed with DOMParser.
 *
 * A FAULT IS THROWN AS {@link PackageFault}; each reader catches it into its own one plain line, and never throws.
 *
 * PURE: no store, no fetch, no DOM beyond DOMParser. */
import { inflateSync } from '../vendor/fflate/inflate';

/** The most one part may expand to. A file over the core's 4 MB read never reaches here; this bounds a part that claims
 *  more than any real document holds. */
export const PART_MAX = 64 * 1024 * 1024;

/* ---- THE ZIP ---------------------------------------------------------------------------------------------------- */

interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  packed: number;
  size: number;
  at: number;
}

/** What stops a package being read. Each reader catches it into its own one plain line. */
export class PackageFault extends Error {}

/** Stop reading, with what stopped it. */
export const packageFault = (why: string): never => { throw new PackageFault(why); };
const fault = packageFault;

/** Every entry the zip's central directory names, by its name in lower case (a package's part names ignore case). */
function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let i = bytes.length - 22; i >= floor; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) fault('not a zip: it has no end of central directory');
  const count = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  if (count === 0xffff || start === 0xffffffff) fault('a zip64 archive, which no Office file this small needs');
  const entries = new Map<string, ZipEntry>();
  const utf8 = new TextDecoder('utf-8');
  let at = start;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) fault('a broken central directory');
    const nameLength = view.getUint16(at + 28, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name.toLowerCase(), {
      name,
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      packed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      at: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** One entry's bytes: stored as they are, or deflated and expanded here. */
function entryBytes(bytes: Uint8Array, entry: ZipEntry): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if ((entry.flags & 1) !== 0) fault(`${entry.name} is encrypted`);
  if (entry.at + 30 > bytes.length || view.getUint32(entry.at, true) !== 0x04034b50) fault(`${entry.name} has no header`);
  const from = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
  if (from + entry.packed > bytes.length) fault(`${entry.name} runs past the end of the file`);
  if (entry.size > PART_MAX) fault(`${entry.name} is larger than any document part`);
  const packed = bytes.subarray(from, from + entry.packed);
  if (entry.method === 0) return packed;
  if (entry.method === 8) return entry.size === 0 ? new Uint8Array(0) : inflateSync(packed, { out: new Uint8Array(entry.size) });
  return fault(`${entry.name} is packed a way SIMUX does not read (method ${entry.method})`);
}

/** The package: its entries, read on demand and kept. */
export class Package {
  private readonly entries: Map<string, ZipEntry>;
  private readonly read = new Map<string, Uint8Array>();

  constructor(private readonly bytes: Uint8Array) {
    this.entries = zipEntries(bytes);
  }

  has(path: string): boolean {
    return this.entries.has(path.toLowerCase());
  }

  bytesOf(path: string): Uint8Array | null {
    const key = path.toLowerCase();
    const kept = this.read.get(key);
    if (kept !== undefined) return kept;
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    const got = entryBytes(this.bytes, entry);
    this.read.set(key, got);
    return got;
  }

  xmlOf(path: string): Document | null {
    const got = this.bytesOf(path);
    return got === null ? null : parseXml(textOf(got), path);
  }
}

/** A part's text: UTF-8 unless it opens with a UTF-16 mark. */
export function textOf(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

export function parseXml(text: string, path: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || doc.documentElement === null) fault(`${path} is not XML`);
  return doc;
}

/* ---- RELATIONSHIPS ---------------------------------------------------------------------------------------------- */

export interface Rel {
  type: string;
  target: string;
  external: boolean;
}

/** The folder a part stands in, with its trailing slash. */
export function folderOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? '' : path.slice(0, at + 1);
}

/** A target relative to a folder, its dot steps walked, as a package path with no leading slash. */
export function joinPath(folder: string, target: string): string {
  const parts = (target.startsWith('/') ? target.slice(1) : `${folder}${target}`).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** A part's relationships, by id; internal targets made package paths. */
export function relsOf(pkg: Package, part: string): Map<string, Rel> {
  const folder = folderOf(part);
  const name = part.slice(folder.length);
  const doc = pkg.xmlOf(`${folder}_rels/${name}.rels`);
  const rels = new Map<string, Rel>();
  if (doc === null) return rels;
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (el.localName !== 'Relationship') continue;
    const id = el.getAttribute('Id');
    const target = el.getAttribute('Target');
    if (id === null || target === null) continue;
    const external = (el.getAttribute('TargetMode') ?? '').toLowerCase() === 'external';
    rels.set(id, { type: el.getAttribute('Type') ?? '', target: external ? target : joinPath(folder, target), external });
  }
  return rels;
}

export const relOfType = (rels: Map<string, Rel>, ending: string): Rel | null => (
  [...rels.values()].find((rel) => !rel.external && rel.type.endsWith(ending)) ?? null
);

/* ---- WRITING HTML ----------------------------------------------------------------------------------------------- */

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The pictures a page can draw, by extension. EMF, WMF and TIFF are left out: the WebView draws none of them. */
export const PICTURE_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
  svg: 'image/svg+xml',
};

export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
