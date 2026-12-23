


/** The longest piece the door may send, in bytes. A longer answer is refused. */
export const TEXT_MAX_BYTES = 20_000;

/** What one read came to. `failed` carries no cause: the tile says one sentence
 *  for every way a piece can fail to be read, and a cause it cannot know is not
 *  one it should guess at. */
export type PieceRead = { state: 'ready'; text: string } | { state: 'failed' };

/** A read that is under way is held by its address, so a card and an eval
 *  screen asking for the same piece in the same breath fetch it once. A
 *  finished read is not kept: a piece the door had not written yet must be
 *  askable again, and the reload door puts a new address on the piece. */
const inFlight = new Map<string, Promise<PieceRead>>();

/** The fetch this reader uses, named so a test can hand it one. */
export type PieceFetch = (address: string, init?: RequestInit) => Promise<Response>;

function windowFetch(): PieceFetch | null {
  const found = (globalThis as { fetch?: PieceFetch }).fetch;
  return typeof found === 'function' ? found.bind(globalThis) : null;
}

async function readOnce(address: string, fetcher: PieceFetch): Promise<PieceRead> {
  try {
    const answer = await fetcher(address, { cache: 'no-store' });
    if (!answer.ok) return { state: 'failed' };
    /* THE DOOR SAYS WHAT IT SENT. Anything that is not plain text is not a
       piece of writing, whatever its bytes happen to decode as. */
    const type = (answer.headers?.get('content-type') ?? '').toLowerCase();
    if (!type.startsWith('text/plain')) return { state: 'failed' };
    const said = Number(answer.headers?.get('content-length') ?? '');
    if (Number.isFinite(said) && said > TEXT_MAX_BYTES) return { state: 'failed' };
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (bytes.byteLength > TEXT_MAX_BYTES) return { state: 'failed' };
    /* FATAL: bytes that are not UTF-8 are refused, never drawn as replacement marks. */
    return { state: 'ready', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { state: 'failed' };
  }
}

/** Read one piece through the door, or say it could not be read. */
export function readPiece(address: string, fetcher: PieceFetch | null = windowFetch()): Promise<PieceRead> {
  if (fetcher === null) return Promise.resolve({ state: 'failed' });
  const held = inFlight.get(address);
  if (held !== undefined) return held;
  const reading = readOnce(address, fetcher).finally(() => { inFlight.delete(address); });
  inFlight.set(address, reading);
  return reading;
}
