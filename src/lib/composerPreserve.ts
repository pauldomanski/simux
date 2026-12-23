


import { invoke } from '@tauri-apps/api/core';
import type { ComposerState } from './chrome';
import { restoreWrites } from './composer';
import { clearDraftKeys } from './draftClear';
import { agentIdPinnable } from './lanePins';
import { isTauri } from './pty';

/** The far side's answer to one preserve. */
export type ComposerPreserve =
  | { kind: 'transportMissing' }
  /** The save failed or could not be proven. The pick refuses on this. */
  | { kind: 'refused'; detail: string }
  /** The box is not a shape this app can put back byte for byte. NOTHING was
   *  written on either side, so the pick keeps the picker path. */
  | { kind: 'unreadable'; detail: string }
  | { kind: 'saved'; remotePath: string; text: string; application: boolean };

/** A proven save: the file on the workspace server, its bytes, and the cursor key
 *  mode of the pane they came off. */
export interface SavedDraft {
  remotePath: string;
  text: string;
  application: boolean;
}

/**
 * Save this lane's composer draft on its own host, and prove the save.
 *
 * OUTSIDE TAURI THERE IS NO WIRE, and the honest answer is that the transport
 * is missing. Every answer this side cannot read is a REFUSAL rather than a
 * save: a caller that read a strange answer as a save would clear a box whose
 * words it could not put back, and that is the one outcome the whole path
 * exists to prevent.
 */


const STAND_IN = /\[(?:Pasted text #\d+(?: \+\d+ lines)?|Image #\d+|Audio #\d+|\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.)\]/;
export function holdsStandIn(text: string): boolean { return STAND_IN.test(text); }

export async function preserveLaneComposer(
  host: string,
  agentId: string,
): Promise<ComposerPreserve> {
  const id = agentId.trim();
  if (!agentIdPinnable(id)) {
    return { kind: 'refused', detail: 'the lane has no name this side can send' };
  }
  if (!isTauri()) return { kind: 'transportMissing' };
  try {
    const answer = await invoke<ComposerPreserve | null>('preserve_lane_composer', {
      host, agentId: id,
    });
    if (!answer || typeof answer !== 'object' || typeof answer.kind !== 'string') {
      return { kind: 'refused', detail: 'the host gave no answer this side can read' };
    }
    if (answer.kind === 'saved'
      && (typeof answer.remotePath !== 'string' || !answer.remotePath.startsWith('/')
        || typeof answer.text !== 'string' || answer.text === '')) {
      return { kind: 'refused', detail: 'the host did not confirm the composer save' };
    }
    /* A STAND IN IS NEVER SAVED, CLEARED OR TYPED BACK: `unreadable`, so the caller clears nothing and types nothing
     * into that box, and what Claude Code holds behind the stand in stays whole. */
    if (answer.kind === 'saved' && holdsStandIn(answer.text)) {
      return { kind: 'unreadable', detail: 'the box holds a paste or picture stand in that cannot be typed back' };
    }
    return answer;
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * THE KEYS THAT EMPTY A BOX HOLDING THIS SAVED DRAFT, or '' for a plan this app
 * will not stand behind.
 *
 * The counts are UPPER BOUNDS off the saved text, which is what
 * {@link clearDraftKeys} takes: `cells` is the draft's own code points, which
 * cannot be fewer than its graphemes, and `rows` is its line count, because a
 * line break the TUI drew is a character the editor deletes and no cell holds.
 * The rights are the whole width, which is the worst case that module already
 * plans for: a caret at the very start of the draft.
 *
 * '' IS THE REFUSAL, and the caller types nothing on it. Past
 * `CARET_WALK_MAX_KEYS` the plan refuses whole rather than half clear a box,
 * which for this seam means the pick keeps a path that touches nothing.
 */
export function clearKeysForDraft(text: string, application: boolean): string {
  if (text === '') return '';
  const cells = [...text].length;
  const rows = text.split('\n').length;
  return clearDraftKeys(cells, rows, cells, application);
}

/** How long the app waits for the lane's own scan to prove the box empty. The
 *  pane scans on a 250ms clock, so this is several looks rather than one. */
export const PROOF_WINDOW_MS = 2_000;

/** How often the wait looks at the lane's own published scan. */
export const PROOF_POLL_MS = 100;

/** The lane, as this module needs it: one write, one reading, one clock. Named
 *  and injected so the order above can be driven in a test without a pane. */
export interface DraftBelt {
  /** Write these bytes to the lane. False means nothing reached it. */
  write: (data: string) => Promise<boolean>;
  /** The lane's own published scan of its box, or null when there is none. */
  composer: () => ComposerState | null;
  wait: (ms: number) => Promise<void>;
}

/** Wait for the lane's OWN scan to prove the box empty. `unknown` and
 *  `ambiguous` are not proof: a box nobody proved is a box this app may not
 *  type into. */
async function provenEmpty(belt: DraftBelt, window = PROOF_WINDOW_MS): Promise<boolean> {
  for (let waited = 0; waited <= window; waited += PROOF_POLL_MS) {
    if (belt.composer() === 'empty') return true;
    // eslint-disable-next-line no-await-in-loop
    await belt.wait(PROOF_POLL_MS);
  }
  return belt.composer() === 'empty';
}

/** How a clear ended. Only `empty` lets a pick type anything. */
export type ClearEnd = 'empty' | 'notEmpty' | 'unplanned' | 'writeFailed';

/**
 * Empty the box his draft has already been saved out of, and PROVE it empty
 * from the lane's own scan before anything else is typed.
 *
 * The proof is the lane's, not this app's arithmetic: the keys go out, and the
 * pane's next scans either read an empty box or they do not. A box that never
 * proves empty ends the pick here, with his draft whole on disk and the box
 * still holding whatever the keys left, which is why the caller's sentence
 * names the file.
 */
export async function clearForPick(belt: DraftBelt, saved: SavedDraft): Promise<ClearEnd> {
  const keys = clearKeysForDraft(saved.text, saved.application);
  if (keys === '') return 'unplanned';
  if (!await belt.write(keys)) return 'writeFailed';
  return await provenEmpty(belt) ? 'empty' : 'notEmpty';
}

 
export type RestoreEnd = 'restored' | 'notEmpty' | 'refusedBytes' | 'writeFailed';



export async function restoreDraft(belt: DraftBelt, text: string): Promise<RestoreEnd> {
  if (holdsStandIn(text)) return 'refusedBytes';
  const writes = restoreWrites(text);
  if (writes.length === 0) return 'refusedBytes';
  if (!await provenEmpty(belt)) return 'notEmpty';
  for (const piece of writes) {
    // eslint-disable-next-line no-await-in-loop
    if (!await belt.write(piece)) return 'writeFailed';
  }
  return 'restored';
}
