/** Typed model changes are retired; the status bar is the model control.
 *
 * A typed `/effort <word>` is met at the Enter (TerminalPane clears the line
 * first) and runs the bar's own effort pick, lib/effortTyped: the CLI's own
 * `/effort` line into the now empty box, with the menu's words translated
 * (`extra` is `xhigh`). Until 30 Oct 2026 it opened the model picker and
 * walked an effort row that 2.1.312 and 2.1.314 no longer draw, so a typed
 * level was swallowed and nothing changed. */
import { reportFailure } from './alert';
import { deliverSequence } from './composer';
import { runEffortCommand } from './effortTyped';
import { rememberLaneEffort } from './laneEffort';
import type { TypedModelCommand } from './modelCommand';
import { paneScan } from './veil';

export const TYPED_MODEL_REFUSED = 'Use the status bar model picker to change this lane\'s model.';

export interface TypedCommandDeps {
  write(data: string): Promise<void>;
  sequence?: typeof deliverSequence;
  run?: typeof runEffortCommand;
  remember?: typeof rememberLaneEffort;
  report?: typeof reportFailure;
}

export function runTypedCommand(
  ptyId: string,
  cmd: TypedModelCommand,
  deps: TypedCommandDeps,
  lane = '',
  _host = '',
): void {
  const report = deps.report ?? reportFailure;
  if (cmd.model !== null) {
    report(TYPED_MODEL_REFUSED, '');
    return;
  }
  if (!ptyId || cmd.effort === null) return;
  const effort = cmd.effort;
  void (deps.run ?? runEffortCommand)(ptyId, effort, {
    write: deps.write,
    lane,
    ultracodeOn: (paneScan(ptyId)?.mark ?? '').trim().toLowerCase() === 'ultracode',
    sequence: deps.sequence,
  }).then((end) => {
    if (end === 'pressed') (deps.remember ?? rememberLaneEffort)(lane, ptyId, effort);
  });
}
