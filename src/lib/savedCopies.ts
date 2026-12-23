


const STORE_NAME = 'dmux.savedCopies.v1';
const KEEP = 200;

export interface SavedPrior {
  path: string;
  bytes: number;
  source_bytes: number;
  source_mtime: number;
}

type Ledger = Record<string, SavedPrior>;

function read(): Ledger {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_NAME);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Ledger) : {};
  } catch {
    return {};
  }
}

function write(ledger: Ledger): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_NAME, JSON.stringify(ledger));
  } catch {
    /* A full or blocked store only costs a second download. */
  }
}

/** The same file on the same machine is the same key. */
export function savedCopyKey(host: string, path: string): string {
  return `${host}\u0000${path}`;
}

/** A count the core reads as an unsigned 64 bit number (`bytes`,
 *  `source_bytes`). */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Is this entry exactly the shape the core's `SavedPrior` reads? Every field
 *  is checked, because the core refuses the whole call when any one of them
 *  will not read (a string where a number goes, a fraction, a missing field),
 *  and that refusal used to come back to the row as "could not find your
 *  Downloads folder" on every press, with nothing ever forgetting the entry. */
function wellFormed(hit: unknown): hit is SavedPrior {
  if (!hit || typeof hit !== 'object') return false;
  const entry = hit as Record<string, unknown>;
  return typeof entry.path === 'string' && entry.path !== ''
    && isCount(entry.bytes)
    && isCount(entry.source_bytes)
    && typeof entry.source_mtime === 'number' && Number.isSafeInteger(entry.source_mtime);
}

/** The copy to offer the core, or null. A malformed entry is FORGOTTEN here, so
 *  the press falls through to a fresh download and the next one is remembered
 *  in its place. */
export function savedCopyFor(host: string, path: string): SavedPrior | null {
  const key = savedCopyKey(host, path);
  const ledger = read();
  if (!(key in ledger)) return null;
  const hit = ledger[key];
  if (wellFormed(hit)) {
    return { path: hit.path, bytes: hit.bytes, source_bytes: hit.source_bytes, source_mtime: hit.source_mtime };
  }
  delete ledger[key];
  write(ledger);
  return null;
}

export function rememberSavedCopy(host: string, path: string, prior: SavedPrior): void {
  const ledger = read();
  const key = savedCopyKey(host, path);
  delete ledger[key]; // newest last
  ledger[key] = prior;
  const keys = Object.keys(ledger);
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete ledger[old];
  write(ledger);
}

export function forgetSavedCopy(host: string, path: string): void {
  const ledger = read();
  delete ledger[savedCopyKey(host, path)];
  write(ledger);
}
