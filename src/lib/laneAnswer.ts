


import { chromeAsksOperator, CHOICE_FLOOR, type ChromeScan, type DialogChoice } from './chrome';
import { paneScan } from './veil';
import { deliverSequence, type DeliveryFailure } from './composer';
import { writePty } from './pty';
import type { AttentionMarker } from './laneIntel';

export type { DialogChoice } from './chrome';

/**
 * The chooser rows a scan proved, or none.
 *
 * GATED ON `actionable` AND NOTHING ELSE. This never decides that a screen is
 * a dialog; the scanner already did, with both of its anchors (two numbered
 * rows AND either a question mark or a confirm instruction), and a reader that
 * re-derived that from the rows alone would light a door over numbered prose
 * the scanner had refused.
 */
export function dialogChoices(scan: ChromeScan | null): readonly DialogChoice[] {
  if (!chromeAsksOperator(scan) || !scan) return [];
  const rows = scan.choices ?? [];
  if (rows.length < CHOICE_FLOOR) return [];
  return rows;
}



export function choiceKeys(choice: DialogChoice): readonly string[] {
  if (!Number.isInteger(choice.n) || choice.n < 1 || choice.n > 9) return [];
  return [String(choice.n)];
}

/** Whether this app will offer a press for a choice at all. */
export function choicePressable(choice: DialogChoice): boolean {
  return choiceKeys(choice).length > 0;
}

/** The seams `sendLaneAnswer` writes through, so a test can hold the bytes
 *  without a core. Both default to the app's own transport. */
export interface AnswerDeps {
  write?: (ptyId: string, data: string) => Promise<void>;
  sequence?: typeof deliverSequence;
}

/**
 * PRESS ONE CHOICE ON ONE LANE'S PANE. The app's only key sender for an
 * answer, reached by the dock's chip and by the stage banner alike.
 *
 * IT RIDES THE PER LANE QUEUE like every other write this app makes
 * (`deliverSequence`), so a press can never interleave with a message being
 * sent to the same pane. It never throws: a transport that did not answer
 * comes back as a {@link DeliveryFailure}, which is what the caller reports.
 */
export async function sendLaneAnswer(
  ptyId: string,
  choice: DialogChoice,
  deps: AnswerDeps = {},
): Promise<DeliveryFailure | null> {
  const keys = choiceKeys(choice);
  if (keys.length === 0) {
    return { stage: 'payload', error: new Error(`no key answers option ${choice.n}`) };
  }
  const write = deps.write ?? writePty;
  const sequence = deps.sequence ?? deliverSequence;
  return sequence((data) => write(ptyId, data), keys, undefined, { lane: ptyId });
}

/* ---------- the sentence ---------- */

/**
 * A SIGN IN IS NAMED BY THE CLI, NEVER GUESSED AT BY THE KIND.
 *
 * The marker's `kind` has three values and none of them is `signin`
 * (lane-attention-hook.sh's schema). What the marker does carry is
 * `evidence`, the CLI's own one line message, and a login wall says so in it.
 * So the sentence is upgraded on the evidence's own words and on nothing else:
 * a permission chooser whose evidence says nothing about signing in keeps the
 * permission sentence, which is the fail closed direction.
 */
const SIGN_IN = /\b(?:sign[ -]?in|sign[ -]?on|log[ -]?in|login|re-?authenticate|authentication required|session expired)\b/i;



export function askSentence(marker: Pick<AttentionMarker, 'askKind' | 'evidence'> | null): string {
  if (marker && typeof marker.evidence === 'string' && SIGN_IN.test(marker.evidence)) {
    return 'is waiting at a sign in';
  }
  switch (marker?.askKind) {
    case 'permission': return 'wants permission for a command';
    case 'question': return 'asked you a question';
    case 'idle': return 'is standing idle';
    default: return 'needs you';
  }
}



export function askAge(since: number | null | undefined, now: number = Date.now()): string | null {
  if (typeof since !== 'number' || !Number.isFinite(since)) return null;
  const ms = now - since * 1000;
  if (ms < 0) return null;
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'just now';
  if (mins === 1) return '1 minute';
  if (mins < 60) return `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours === 1) return '1 hour';
  if (hours < 24) return `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

/** The chooser rows on a pane, by its pty id, or none. The banner's own read:
 *  it asks the veil store exactly as `paneAsking` does, so a row's inline door
 *  and the flash beside it stand on one scan. */
export function paneChoices(ptyId: string | null | undefined): readonly DialogChoice[] {
  if (!ptyId) return [];
  return dialogChoices(paneScan(ptyId));
}

/**
 * The dialog's own words above its chooser, as a scan read them, or none.
 *
 * GATED EXACTLY AS {@link dialogChoices} IS: on `actionable` and on the
 * chooser's rows, so words are only ever quoted over a chooser this app may
 * offer, and never over a screen nobody proved.
 */
export function dialogLines(scan: ChromeScan | null): readonly string[] {
  if (dialogChoices(scan).length === 0 || !scan) return [];
  return scan.dialogLines ?? [];
}

/** The dialog's own words on a pane, by its pty id, or none: the chat's request
 *  card reads them beside {@link paneChoices}, off the same scan. */
export function paneDialogLines(ptyId: string | null | undefined): readonly string[] {
  if (!ptyId) return [];
  return dialogLines(paneScan(ptyId));
}
