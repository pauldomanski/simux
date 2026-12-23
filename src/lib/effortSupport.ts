/**
 * DOES THE MODEL THIS LANE IS ON TAKE AN EFFORT LEVEL AT ALL, answered before
 * a rung is offered rather than after one is pressed.
 *
 * THE DEFECT THIS CLOSES (independent read of `effort/rungs-are-real`,
 * 2026-08-26, at ModelMenu.tsx line 687): "a model whose picker says effort is
 * unsupported still shows Max and Ultracode as pickable, then refuses only
 * after opening the picker." On a Haiku lane every rung was live. The press
 * opened the operator's own picker, `runModelPick` read the CLI's refusal row,
 * and the pick stopped with the dialog standing on his screen. Nothing was
 * wrong with that refusal except its timing: the menu had every fact it needed
 * to draw the road closed, and offered it instead. A rung that always refuses
 * is the dead control this menu already learned once.
 *
 * THE GATE IS A READING, NOT A TABLE, and that distinction is the whole of
 * this file. Two things speak, and the second one always wins:
 *
 *   1. THE MEASUREMENT ALREADY IN THE TREE, as the OPENING reading, so the
 *      first press after a launch is not the one that finds out. Measured
 *      2026-08-25 on 2.1.245 (lib/effortPick's header carries the rig;
 *      receipts at dmux-round-logs/effort/lane-effort-report.md): with the
 *      caret on Haiku the picker's ladder row reads
 *      `○ Effort not supported for Haiku`, and with the caret back on Sonnet
 *      the ladder returns. The typed door met the same gate from the other
 *      side: `/effort ultracode` at a live Haiku lane answered "Ultracode runs
 *      at xhigh effort, which claude-haiku-4-5-20251001 doesn't support"
 *      (lib/modelCommand's header, probe A).
 *   2. THE LANE'S OWN PICKER, which is the CLI stating it rather than this app
 *      remembering it. `readEffortLadder` already lifts that refusal row and
 *      names the model in it, and `runModelPick` already stops on it. What was
 *      missing is that nobody kept what the lane said, so the same refusal was
 *      earned again on every press.
 *
 * SO A READING ALWAYS BEATS THE MEASUREMENT, IN BOTH DIRECTIONS. The vendor
 * owns this gate and may move it on any release: a picker that draws a ladder
 * for a model this file opened closed RE-OPENS it, and that is why the answer
 * below is a reading with three values rather than a boolean. `unknown` is the
 * honest word for a model nothing has read and no measurement covers, and it
 * closes nothing: this app may not refuse a road on a name it has never seen.
 *
 * IT IS KEYED ON THE MODEL AND NOT ON THE LANE, because the gate is a property
 * of the binary and the model rather than of a session. A picker read on one
 * lane is evidence about the model everywhere, exactly as the vendor's own
 * refusal sentence is. Runtime only, like every other reading in this app: a
 * relaunch starts from the measurement above.
 */

/** Models whose picker drew no effort ladder when this was measured. The
 *  FIRST TOKEN, lowercased, which is the token every model reader in this app
 *  compares on (`rowNamesWord` in lib/modelPick, the menu's own row word). */
const MEASURED_CLOSED: ReadonlySet<string> = new Set(['haiku']);

/** What a lane's own picker was last seen to say about a model: true for a
 *  ladder drawn, false for the CLI's refusal row. */
const readings = new Map<string, boolean>();

/** The comparable word in a model name: `Haiku 4.5` and `haiku` and the
 *  refusal row's own `Haiku` all answer `haiku`. Blank for a name that is not
 *  one, which every reader here treats as "no reading", never as a match. */
export function modelWord(model: string | null | undefined): string {
  return ((model ?? '').trim().split(/\s+/)[0] ?? '').toLowerCase();
}

/** What the lane's picker just said about the model its caret is on. Called by
 *  the driver, which is the one thing in this app that reads that row. */
export function witnessEffortLadder(model: string | null | undefined, open: boolean): void {
  const word = modelWord(model);
  if (!word) return;
  readings.set(word, open);
}

/** Whether this model's picker carries an effort ladder: `open`, `closed`, or
 *  `unknown` for a model nothing has read and no measurement covers. */
export function effortLadderState(
  model: string | null | undefined,
): 'open' | 'closed' | 'unknown' {
  const word = modelWord(model);
  if (!word) return 'unknown';
  const seen = readings.get(word);
  if (seen !== undefined) return seen ? 'open' : 'closed';
  return MEASURED_CLOSED.has(word) ? 'closed' : 'unknown';
}



export function effortClosedReason(model: string | null | undefined): string | null {
  if (effortLadderState(model) !== 'closed') return null;
  return `${(model ?? '').trim()} doesn't take effort levels, so there's nothing to pick here.`;
}

/** Tests only: forget every picker reading, back to the measurement. */
export function resetEffortSupportForTest(): void {
  readings.clear();
}
