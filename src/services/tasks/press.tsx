


import type { MouseEvent as ReactMouseEvent } from 'react';

/** Every drawn control that may dispatch, and the list is exactly the
 *  controls that exist. Adding a door is a row here plus a call site that
 *  draws the control, in one edit, on purpose. */
export const PRESS_SOURCES = [
  /** DISPATCH on the task card in a chat thread (TASKS.md section 4). */
  'task-card',
] as const;

export type PressSource = typeof PRESS_SOURCES[number];

/** The one task a press may be spent on. */
export interface PressTarget {
  readonly projectId: string;
  readonly taskId: string;
}

declare const PRESS_BRAND: unique symbol;

/**
 * Proof that a person pressed a drawn control, and there is NOTHING to read
 * on it.
 *
 * The old shape published `source`, so a forged `{ source: 'task-card' }`
 * satisfied the type and only the run time check refused it. This one has no
 * structural shape at all: an object literal cannot be assigned to it
 * without a cast, and a cast still fails the claim below. What the press was
 * for is held here, beside the identity, so the event log records the source
 * this module minted rather than a field on an object a caller handed in.
 */
export interface HumanPress { readonly [PRESS_BRAND]: true }

interface Minted {
  readonly source: PressSource;
  readonly target: PressTarget;
}

/* Identity, not shape, and the map is never exported. WeakMap so a press is
 * collectable the moment the gesture that made it is over. */
const minted = new WeakMap<HumanPress, Minted>();
/* Spent presses, kept so the refusal can say "already used" rather than the
 * blanket sentence. A WeakSet, for the same reason. */
const spent = new WeakSet<HumanPress>();

/**
 * Is this the platform's own word that a person did this?
 *
 * `isTrusted` is the only signal a web view offers that separates a gesture
 * from a script, and the WebIDL marks it [LegacyUnforgeable]: the property
 * lives on the event instance, not the prototype, and is non configurable.
 * Both halves are checked here, so an ordinary object wearing
 * `isTrusted: true` is refused even if it also passes `instanceof`.
 *
 * ONE EVENT TYPE, `click`, because both a mouse and a keyboard activation of
 * a button arrive as a trusted click. Anything else is not a press.
 */
export function trustedGesture(gesture: unknown): boolean {
  if (typeof Event === 'undefined') return false;
  if (!(gesture instanceof Event)) return false;
  if (gesture.type !== 'click') return false;
  const own = Object.getOwnPropertyDescriptor(gesture, 'isTrusted');
  if (!own || own.configurable !== false) return false;
  return gesture.isTrusted === true;
}

/* ---- the harness door, and it is not in the shipped app ----
 *
 * jsdom cannot produce a trusted event: `isTrusted` is unforgeable there too,
 * so it is always false and no test can mint a press by driving the DOM. The
 * door below is the whole answer to that, and it is guarded by
 * `import.meta.env.DEV`, which `vite build` replaces with the literal
 * `false`. The branch and every path to it are therefore removed from the
 * bundle DMUX ships: the shipped app has no way to mint a press without a
 * trusted gesture, and that is a property of the artefact rather than of
 * anybody's discipline. `tests/pressReach.test.ts` fails if the guard is
 * dropped or if any file under src/ calls the opener.
 */
let untrustedAllowed = false;

/** TEST HARNESS ONLY. Lets a run with no real user agent mint presses, and
 *  returns the closer. Dead code in a production build. */
export function allowUntrustedPressForTest(): () => void {
  untrustedAllowed = true;
  return () => { untrustedAllowed = false; };
}

/**
 * Mint one press for one task, against the gesture that caused it.
 *
 * NOT EXPORTED, AND THAT IS THE ENFORCEMENT. No import form reaches a
 * function a module does not export: not a named import, not a namespace
 * import, not an alias, not a re-export and not `await import()`. The only
 * caller is the control below.
 *
 * A gesture the platform did not vouch for produces an object of the right
 * TYPE that is in no map, so it is refused by the claim with the same
 * sentence a forged literal earns. The mint does not throw: a control that
 * fired without a person is a refusal to draw, not an exception to raise.
 */
function mintPress(source: PressSource, target: PressTarget, gesture: unknown): HumanPress {
  const press = {} as unknown as HumanPress;
  const real = trustedGesture(gesture) || (import.meta.env.DEV && untrustedAllowed);
  if (!real) return press;
  minted.set(press, { source, target: { projectId: target.projectId, taskId: target.taskId } });
  return press;
}

/** The attribute names the control writes and the handler reads back. One
 *  place, because the two halves are the same fact. */
const SOURCE_ATTR = 'data-press-source';
const PROJECT_ATTR = 'data-press-project';
const TASK_ATTR = 'data-press-task';

/**
 * Does the button the click landed on agree with the control that drew it?
 *
 * TWO HALVES OF ONE FACT, AND BOTH HAVE TO SAY IT. The target a press names
 * is the control's own `projectId` and `taskId`, which arrive as props and
 * which no other module can reach or change. The element the platform
 * delivered the click to is then required to carry the SAME three values,
 * and that half is what refuses a click routed here from somewhere else, or
 * a button whose marks a module rewrote in the DOM before a person pressed
 * it. Reading the target off the element alone would have opened exactly
 * that door; requiring agreement closes it in the safe direction, because a
 * disagreement mints nothing at all.
 */
function agrees(element: Element, drawn: Minted): boolean {
  return element.getAttribute(SOURCE_ATTR) === drawn.source
    && element.getAttribute(PROJECT_ATTR) === drawn.target.projectId
    && element.getAttribute(TASK_ATTR) === drawn.target.taskId;
}

/** Everything the card decides about how the one press control looks. The
 *  project and the task are not among them by accident: they are what the
 *  press will name, so they are written onto the element and read back from
 *  it rather than travelling in a closure. */
export interface TaskPressControlProps {
  source: PressSource;
  projectId: string;
  taskId: string;
  /** The word on the button: DISPATCH for a task a person wrote, CONFIRM for
   *  one the model proposed. The act is identical, per TASKS.md section 4. */
  label: string;
  className?: string;
  disabled?: boolean;
  tip?: string;
  /** What the card does with the press. It is spendable on this task alone
   *  and exactly once, so there is nothing here to hand anywhere else. */
  onPress: (press: HumanPress) => void;
}

/**
 * The one control in DMUX that can produce a press.
 *
 * The handler is not exported, takes no target, and reads the task off the
 * button the click landed on. A module that wants a press has to draw this
 * and wait for a finger.
 */
export function TaskPressControl({
  source, projectId, taskId, label, className, disabled, tip, onPress,
}: TaskPressControlProps): JSX.Element {
  /* NO HOOK HERE, ON PURPOSE. This control is the only mint, so a test has
   * to render it to get a press, and a test that re-imports the module tree
   * would hold a second React instance whose hook dispatcher is not the
   * renderer's. A handler built at render time needs no dispatcher at all. */
  const onClick = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    if (!projectId || !taskId) return;
    const drawn: Minted = { source, target: { projectId, taskId } };
    if (!agrees(event.currentTarget, drawn)) return;
    onPress(mintPress(drawn.source, drawn.target, event.nativeEvent));
  };
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      data-task-dispatch=""
      {...{ [SOURCE_ATTR]: source, [PROJECT_ATTR]: projectId, [TASK_ATTR]: taskId }}
      {...(tip === undefined ? {} : { 'data-tip': tip })}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

/** The refusal's own words, one place, so the service and its tests agree. */
export const NO_PRESS_REFUSAL = 'This task was not dispatched: nothing dispatches without a human press.';
export const PRESS_ALREADY_SPENT = 'This task was not dispatched: that press was already used, so press again.';
export const PRESS_OTHER_TASK = 'This task was not dispatched: that press was made for a different task.';

/** What a claim answers: the control the press named, or the refusal in the
 *  words the card will draw. */
export type PressClaim =
  | { kind: 'spent'; source: PressSource }
  | { kind: 'refused'; detail: string };

/**
 * Spend this press on this task, once.
 *
 * SYNCHRONOUS ON PURPOSE, AND IT DELETES BEFORE IT RETURNS. There is no
 * await between the lookup and the delete, so two dispatch calls holding the
 * same press in the same tick cannot both be told yes, and a press kept by a
 * caller cannot be replayed on the next task.
 */
export function claimHumanPress(press: unknown, target: PressTarget): PressClaim {
  if (typeof press !== 'object' || press === null) {
    return { kind: 'refused', detail: NO_PRESS_REFUSAL };
  }
  const held = minted.get(press as HumanPress);
  if (held === undefined) {
    return spent.has(press as HumanPress)
      ? { kind: 'refused', detail: PRESS_ALREADY_SPENT }
      : { kind: 'refused', detail: NO_PRESS_REFUSAL };
  }
  if (held.target.projectId !== target.projectId || held.target.taskId !== target.taskId) {
    return { kind: 'refused', detail: PRESS_OTHER_TASK };
  }
  minted.delete(press as HumanPress);
  spent.add(press as HumanPress);
  return { kind: 'spent', source: held.source };
}
