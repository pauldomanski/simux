/* The two witnesses the task state machine spends, and what each is FOR.
 *
 * TaskService's law 2 says `dispatched` is written only against a transport
 * RECEIPT and `acknowledged` only when the far side emitted this task's own
 * id. Both were public structural literals once, so the law held only for as
 * long as every caller chose to keep it: a fake dispatcher returning
 * `{ kind: 'receipt' }` earned `dispatched` without a byte moving, and a call
 * to the exported `noteSignal` with `{ kind: 'done' }` earned a completion no
 * lane ever claimed. Round 19 gave each one an identity, recorded in a
 * collection this module never exports, and that closed the literal.
 *
 * WHAT ROUND 19 LEFT OPEN, AND ROUND 20 REPRODUCED. An identity is not an
 * address and it is not a ticket. A receipt minted while dispatching task A
 * answered `true` for ever and named no task, so holding it and returning it
 * from task B's dispatcher moved B to `dispatched` without B's packet going
 * anywhere. A signal parsed off task A's own marker line carried the same
 * four fields for anybody, so handing it to `noteSignal(project, B)`
 * completed B. And nothing consumed either one, so the same object could be
 * submitted again and again.
 *
 * SO A WITNESS NOW CARRIES ITS TARGET AND IS SPENT ON USE:
 *
 *  1. IT IS MINTED FOR ONE PROJECT AND ONE TASK. The delivery path knows
 *     which packet it just wrote; the marker parser knows which task's id it
 *     just matched. Neither has to be asked.
 *  2. IT IS CLAIMED AGAINST THAT TARGET. A claim for another task is refused,
 *     and refused for the reason rather than by accident.
 *  3. IT IS CLAIMED ONCE. The claim deletes before it returns, with no await
 *     in between, so the second attempt on the same witness is refused
 *     whether it comes later or in the same tick.
 *
 * WHAT THIS DOES NOT DO, plainly: the minters are exported functions, so a
 * determined module in this bundle can import one and call it. That is a
 * smaller door than it was, because minting now requires naming the project
 * and task the witness is for, and the state machine will only spend it
 * there. It is still a door, and the reason it is not closed the way the
 * press mint was closed is that these two mints have no drawn control to live
 * inside: one belongs to the transport and one to the parser, which are
 * modules, not buttons. `tests/pressReach.test.ts` scans for the call sites
 * as a secondary regression guard and says so in its own header.
 */

import type { DispatchReceipt, ReceiptFacts, TaskSignal, TaskSignalFacts } from '../../types/tasks';

/** The one task a witness may be spent on. */
export interface EvidenceTarget {
  readonly projectId: string;
  readonly taskId: string;
}

/* Identity AND address, and neither map is ever exported. WeakMap so a
 * witness is collectable the moment the act that made it is over. */
const receipts = new WeakMap<object, EvidenceTarget>();
const signals = new WeakMap<object, EvidenceTarget>();

function held(map: WeakMap<object, EvidenceTarget>, v: unknown, target: EvidenceTarget): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const at = map.get(v);
  if (at === undefined) return false;
  if (at.projectId !== target.projectId || at.taskId !== target.taskId) return false;
  /* SPENT BEFORE THIS RETURNS, and there is no await above this line. */
  map.delete(v);
  return true;
}

/** Mint one receipt for one task. Called from the delivery path and nowhere
 *  else: it is the one place in this app that runs after a transport has said
 *  every write landed, and it knows which packet it just wrote. */
export function mintReceipt(facts: ReceiptFacts, target: EvidenceTarget): DispatchReceipt {
  const receipt = { kind: 'receipt', ...facts } as unknown as DispatchReceipt;
  receipts.set(receipt, { projectId: target.projectId, taskId: target.taskId });
  return receipt;
}

/** Mint one signal for one task. Called from the marker parser and nowhere
 *  else, which matched this task's own id to produce it. */
export function mintSignal(facts: TaskSignalFacts, target: EvidenceTarget): TaskSignal {
  const signal = { ...facts } as unknown as TaskSignal;
  signals.set(signal, { projectId: target.projectId, taskId: target.taskId });
  return signal;
}

/**
 * Did the transport hand this back for THIS task, and is it still unspent?
 *
 * Answering yes spends it. A receipt is proof that one packet left, so it
 * buys one move and then it is a record like any other object.
 */
export function claimReceipt(v: unknown, target: EvidenceTarget): boolean {
  return held(receipts, v, target);
}

/**
 * Did the marker parser read this off THIS task's lane, and is it still
 * unspent? Answering yes spends it, for the same reason.
 */
export function claimSignal(v: unknown, target: EvidenceTarget): boolean {
  return held(signals, v, target);
}

/** What a task is told when something claimed a receipt it cannot show. */
export const UNPROVEN_RECEIPT = 'the dispatcher claimed a receipt no transport minted for this task, so nothing is proven to have left';
