import { cacheReady, cacheStore, type CacheStore } from './cacheFiles';




/** Where the record lives between app loads. `localStorage` is the right
 *  weight for it: it is a per operator convenience, it is worthless to anyone
 *  else, and losing it costs one re-pick rather than any correctness. Every
 *  access is wrapped, because a private window and a browser set to block site
 *  data both throw on the accessor itself rather than answering empty. */
const STORE_KEY = 'dmux.laneEffort.v1';
/** In the app the record lives in this file under the app's own folder (lib/cacheFiles), never in page storage. */
const STORE_FILE = 'lane-effort.json';

function store(): CacheStore | null {
  try { return cacheStore(STORE_KEY, STORE_FILE); } catch { return null; }
}

/** Resolves when the record can be read: at once in a browser, after the file is read in the app. */
export function laneEffortReady(): Promise<void> {
  return cacheReady(STORE_KEY, STORE_FILE);
}

/** The app's file was read after the first call read nothing: read the record again. A pick made since stands. */
export function reloadLaneEffortFromStore(): void {
  loaded = false;
  load();
}

/**
 * THE LAUNCH NONCE, minted once per webview load and never persisted.
 *
 * A PTY ID ALONE IS NOT A SESSION, and a reviewer proved it. `PtyManager::new`
 * seeds its counter at 1 per app PROCESS (crates/dmux-pty, main.rs), and ids are
 * `pty-N` off that counter; this record lives in `localStorage`, which outlives
 * the process. Panes respawn in store order, so after a quit and a relaunch the
 * very same `pty-3` comes back and matched a record written by the previous
 * launch: seed on `pty-3`, restore the same stored blob, and the read answered
 * `ultracode` for a session that had never picked it.
 *
 * So the record is stamped with a value that CANNOT repeat across launches. It
 * is minted here, in module scope, which runs once per webview load, and it is
 * deliberately not written anywhere that survives one: its whole job is to be
 * different next time.
 *
 * `crypto.randomUUID` is the source where there is one. The fallback is not a
 * security question and is not treated as one: this value only has to differ
 * from the PREVIOUS launch's, and a random draw plus the clock does that. A
 * collision would restore one stale record for one lane until its next pick,
 * which is the same cost the bug had and vanishingly less likely.
 */
function mintLaunch(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  } catch { /* fall through to the draw below */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

let launch = mintLaunch();

/**
 * THE RECORD NAMES ITS OWN SESSION, and that is what stops it lying.
 *
 * `ultracode` is SESSION ONLY, so a lane that rotates comes back on the seat's
 * own level, its row says `x-hi` like any xhigh lane, and a record with no
 * expiry upgraded that row to ULTRACODE forever. The record outlived the only
 * session it was ever true of.
 *
 * The cure is not a hook on the spawn path, which a later round can forget to
 * call. It is that a read has to match BOTH stamps: the pty, which is reborn
 * whenever a lane is, and the launch, which is reborn whenever the app is. Miss
 * either and the answer is null and the band falls back to the row. The record
 * cannot outlive its session because it cannot be READ outside it.
 */
interface LanePick {
  word: string;
  /** The pty the pick was made on. A different one means a different lane
   *  session, and a session only level does not cross that line. */
  pty: string;
  /** The webview load the pick was made on. A pty id repeats across launches,
   *  so this is the half that makes the pair unrepeatable. */
  launch: string;
}

/** The live record, and the authority while the app is running. The store is
 *  a rehydration seam and a crash net, never the read path: a lane picked and
 *  then read back in the same tick must answer with the pick. */
const picks = new Map<string, LanePick>();

let loaded = false;

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = store()?.getItem(STORE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return;
    for (const [lane, row] of Object.entries(parsed as Record<string, unknown>)) {
      if (row === null || typeof row !== 'object') continue;
      const { word, pty, launch: madeOn } = row as
        { word?: unknown; pty?: unknown; launch?: unknown };
      if (typeof word === 'string' && word !== '' && typeof pty === 'string'
        && typeof madeOn === 'string') {
        /* Records from an earlier launch are kept rather than pruned, and they
         * are inert: nothing can read them, because the comparison in
         * `laneEffort` is what refuses them. Pruning here would hide which rule
         * is doing the work, and the rule is the thing under test. A record
         * missing either stamp is dropped, because it is from a shape this app
         * no longer writes and cannot be judged. */
        if (!picks.has(lane)) picks.set(lane, { word, pty, launch: madeOn });
      }
    }
  } catch {
    

  }
}

function save(): void {
  try {
    store()?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(picks)));
  } catch {
    /* Same trade as the read: the in-memory record still serves this session. */
  }
}

/** Record what this lane was last picked onto, and on which session. An empty
 *  lane or pty records nothing: a pick with nothing to hang on is not a pick,
 *  and a record with no session could never be invalidated. */
export function rememberLaneEffort(lane: string, pty: string, word: string): void {
  if (!lane || !pty || !word) return;
  load();
  picks.set(lane, { word: word.trim().toLowerCase(), pty, launch });
  save();
}

/**
 * The level this lane was picked onto ON THIS SESSION OF THIS LAUNCH, or null.
 *
 * Null covers four states and the caller treats them alike, which is correct:
 * never picked, picked on a lane session that has since been replaced, picked
 * before this app was last restarted, or picked in another browser. In every
 * one of them the lane's own row is the only honest reading, and that is what
 * the band falls back to.
 *
 * BOTH STAMPS ARE COMPARED. The pty alone is not enough: ids are `pty-N` off a
 * counter seeded at 1 per app process, so the same id comes back after a quit
 * and a relaunch while the stored record does not go away.
 */
export function laneEffort(lane: string, pty: string): string | null {
  if (!lane || !pty) return null;
  load();
  const pick = picks.get(lane);
  return pick && pick.pty === pty && pick.launch === launch ? pick.word : null;
}



export function witnessLaneEffort(
  lane: string,
  pty: string,
  mark: string | null,
  proven: boolean,
): void {
  if (!lane || !pty || !proven) return;
  load();
  const held = picks.get(lane);
  const mine = held && held.pty === pty && held.launch === launch ? held : null;
  if ((mark ?? '').trim().toLowerCase() === 'ultracode') {
    /* Idempotent by design: this runs off a scan tick, and rewriting an
     * identical record would put a `localStorage` write on every frame. */
    if (mine && mine.word === 'ultracode') return;
    picks.set(lane, { word: 'ultracode', pty, launch });
    save();
    return;
  }
  /* ONLY THE ULTRACODE RECORD ANSWERS TO THE BADGE. `max` is never badged on
   * the rule, so a bare rule says nothing at all about it; a max record is
   * retired by the ROW, in `reconcileLaneEffort`. */
  if (mine && mine.word === 'ultracode') {
    picks.delete(lane);
    save();
  }
}

/**
 * THE RECORD, CHECKED AGAINST THE LEVEL THE LANE IS RELAYING.
 *
 * A record is a reading of the lane and never a claim about it, so a row that
 * contradicts it retires it. `ultracode` RESOLVES to xhigh, which is what a
 * lane on it actually relays, so an `x-hi` row AGREES with an ultracode record
 * and may not retire it; every other level is the lane saying it has moved.
 *
 * WHAT IT COSTS TO SKIP THIS: the old law called a stale record inert because
 * the band only ever consults it on an `xhigh` row. That is true one step at a
 * time and false over two. A lane driven to `low` by hand and then back up to
 * `xhigh` by hand read ULTRACODE again off a press that was two levels ago,
 * because nothing had ever retired the record in between.
 */
export function reconcileLaneEffort(lane: string, pty: string, relayed: string | null): void {
  if (!lane || !pty || !relayed) return;
  load();
  const held = picks.get(lane);
  if (!held || held.pty !== pty || held.launch !== launch) return;
  const resolved = held.word === 'ultracode' ? 'xhigh' : held.word;
  const row = relayed.trim().toLowerCase();
  if (row === held.word || row === resolved) return;
  picks.delete(lane);
  save();
}

/** Forget a lane, for a lane that is being retired rather than restarted. */
export function forgetLaneEffort(lane: string): void {
  if (!lane) return;
  load();
  if (picks.delete(lane)) save();
}

/**
 * Test seam: drop the record, the rehydration latch AND the launch nonce, so a
 * test starts on a genuinely empty store rather than on whatever the last one
 * left.
 *
 * RE-MINTING THE NONCE IS WHAT MAKES THIS A FRESH LAUNCH rather than a cleared
 * one, and that is the only way a test can reach the state the reviewer's probe
 * found: the same stored blob, the same pty ids, a different run of the app.
 * Production never calls this; the nonce is otherwise minted exactly once, at
 * module load.
 */
export function resetLaneEffortsForTest(): void {
  picks.clear();
  loaded = false;
  launch = mintLaunch();
  try {
    store()?.removeItem(STORE_KEY);
  } catch { /* nothing to clear if the accessor itself refuses */ }
}
