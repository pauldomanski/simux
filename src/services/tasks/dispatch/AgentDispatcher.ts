/* What every runtime dispatcher is, and the one delivery they share.
 *
 * The plan's section 11.2 names this file. It holds the interface and the
 * single place that touches the terminal transport, so there is exactly one
 * line in the whole task layer that knows a PTY exists and every dispatcher
 * above it is talking about a protocol rather than about bytes.
 *
 * THE RECEIPT IS EARNED HERE OR NOWHERE. `deliverDraft` answers null when
 * every write landed and a `DeliveryFailure` when one did not, including the
 * case where a write was handed over and NEVER ANSWERED, which it reports as
 * the `submit` stage. That last case is the interesting one for this layer:
 * the bytes may be sitting in the lane's own box this second, and DMUX does
 * not know. It is a REFUSAL here, because a receipt means proof and there is
 * none, and the task therefore fails rather than sitting in `dispatched`
 * claiming something left when nobody can say so. The operator can dispatch
 * again; a task wrongly marked sent cannot be undone by looking at it.
 */

import { deliverDraft } from '../../../lib/composer';
import { writePty } from '../../../lib/pty';
import type { Agent } from '../../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../../types/tasks';
import { mintReceipt } from '../evidence';
import type { DispatchOptions } from '../TaskDispatcher';

export interface RuntimeDispatcher {
  /** The runtime word this dispatcher speaks for, for its own receipts. */
  id: string;
  dispatch(agent: Agent, packet: TaskDispatch, opts: DispatchOptions): Promise<DispatchOutcome>;
}

/** The seat has no terminal to be handed anything through. Said once. */
export const NO_LANE = 'This seat has no lane attached, so there is nothing to hand the packet to.';

/**
 * Deliver one rendered packet down the app's existing runtime delivery path.
 *
 * The transport is `lib/composer`'s own `deliverDraft`, which is the write
 * sequence every measured fact about these TUIs lives in: the payload as a
 * bracketed paste, the submit CR as its OWN write after a settle, one queue
 * per lane so a packet can never interleave with an operator's message. A
 * task that wrote its own bytes would be re-deriving five rounds of measured
 * transport defects from scratch.
 */
export async function deliverPacket(
  transport: string,
  packet: TaskDispatch,
  text: string,
  opts: DispatchOptions,
): Promise<DispatchOutcome> {
  const ptyId = opts.ptyId ?? '';
  if (!ptyId) {
    return { kind: 'refusal', at: new Date().toISOString(), detail: NO_LANE };
  }
  const write = opts.write ?? ((data: string) => writePty(ptyId, data));
  const failed = await deliverDraft(write, text, opts.wait, { lane: ptyId });
  const at = new Date().toISOString();
  if (failed === null) {
    /* THE ONE MINT, AND IT IS ADDRESSED. `deliverDraft` answering null is
     * the transport saying every write landed, and this line is the only
     * place in the app that runs on that fact, which is why the receipt is
     * made here and nowhere else. It names the packet it just wrote, so the
     * state machine can refuse it on any other task: round 19's receipt was
     * an identity with no address and moved whichever task it was shown to. */
    return mintReceipt(
      { at, transport, detail: `every write landed on lane ${ptyId}` },
      { projectId: packet.projectId, taskId: packet.taskId },
    );
  }
  const why = failed.error instanceof Error ? failed.error.message : String(failed.error);
  return {
    kind: 'refusal',
    at,
    detail: failed.stage === 'payload'
      ? `nothing reached the lane: ${why}`
      : `the text may have reached the lane and the submit did not answer: ${why}`,
  };
}
