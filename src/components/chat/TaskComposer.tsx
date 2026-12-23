/* The task composer: TASKS.md section 3, in the Add Agent family's dress.
 *
 *   // CREATE TASK                                            Dovetail
 *
 *     OBJECTIVE      one line, required
 *     INSTRUCTIONS   the packet's body, multi-line
 *     ASSIGNEE       [ Forge ] [ Reviewer ] [ ... ]   the project's own roster
 *     ACCEPTANCE     one per line, optional
 *
 *     This sends a packet, not this conversation.        CANCEL    CREATE
 *
 * THE LAST SENTENCE IS LOAD BEARING and it is TRUE IN CODE, not drawn as a
 * reassurance. What CREATE produces is a `CreateTaskInput` carrying the four
 * fields on this form and the ids of the thread it was opened from; the
 * packet built from it later is a `TaskDispatch`, a type with no field that
 * can hold a message. There is no parameter anywhere on that path through
 * which the transcript could travel, which is what makes the sentence a
 * fact. `tests/tasks.test.ts` sends a thread with distinctive words in it and
 * asserts none of them are in the bytes.
 *
 * IT SEEDS FROM THE SELECTION when there is one, per section 2: instructions
 * open holding whatever the operator had selected in the thread, so the
 * ordinary act is select, chord, press.
 *
 * THE DIALOG CHROME IS `overlay.module.css`, which is the wiring's own
 * instruction for this dialog (CHAT_SPEC section 12), including the modal
 * focus trap, the escape layer and the backdrop dismiss every other dialog in
 * the app already shares.
 */

import { useEffect, useMemo, useState } from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useModalFocus } from '../../lib/modalFocus';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import ov from '../dialogs/overlay.module.css';
import type { Project } from '../../types/estate';
import css from './ProjectChat.module.css';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';

/** Everything the form holds. One object, so a reset is one assignment. */
export interface TaskForm {
  objective: string;
  instructions: string;
  assignee: string;
  acceptance: string;
}

export function blankTaskForm(seed = ''): TaskForm {
  return { objective: '', instructions: seed, assignee: '', acceptance: '' };
}

/** The form as the service wants it: one criterion per non blank line. */
export function criteriaFrom(acceptance: string): string[] {
  return acceptance.split('\n').map((line) => line.trim()).filter((line) => line !== '');
}

export const PACKET_PROMISE = 'This sends a packet, not this conversation.';

interface Props {
  project: Project;
  /** Text the operator had selected in the thread when the composer opened.
   *  Empty is the ordinary case and seeds nothing. */
  seed: string;
  

  onCancel: () => void;
  onCreate: (form: TaskForm) => void;
}

export default function TaskComposer({
  project, seed, onCancel, onCreate,
}: Props): JSX.Element {
  const namer = useLaneNames();
  const [form, setForm] = useState<TaskForm>(() => blankTaskForm(seed));
  const panelRef = useModalFocus(true);
  const backdrop = useBackdropDismiss(onCancel);

  useEffect(() => armEscapeLayer(onCancel), [onCancel]);

  const roster = useMemo(() => project.agents.filter((a) => !a.archived), [project.agents]);
  const ready = form.objective.trim() !== '' && form.instructions.trim() !== '';
  const patch = (fields: Partial<TaskForm>): void => setForm((f) => ({ ...f, ...fields }));

  return (
    <div className={`${ov.overlay} ${ov.overlayAgent}`} role="presentation" data-task-composer="" {...backdrop}>
      <div
        ref={panelRef}
        className={`${ov.panel} ${css.taskPanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Create task"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// CREATE TASK</span>
          <span className={`mono ${ov.aside}`}>{project.name}</span>
        </div>

        <div className={css.taskPanelBody}>
          <div className={`${ov.fields} ${ov.calmFields}`}>
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>OBJECTIVE</span>
                
              </div>
              <input
                className={ov.input}
                data-task-objective=""
                value={form.objective}
                onChange={(e) => patch({ objective: e.target.value })}
                placeholder="Implement task persistence"
                spellCheck={false}
                autoFocus
              />
            </label>

            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>INSTRUCTIONS</span>
                
              </div>
              <textarea
                className={`${ov.input} ${css.taskArea}`}
                data-task-instructions=""
                rows={6}
                value={form.instructions}
                onChange={(e) => patch({ instructions: e.target.value })}
                placeholder="What the worker is to do, as the worker will read it."
                spellCheck={false}
              />
            </label>

            <div className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>ASSIGNEE</span>
                <span className={`mono ${ov.aside}`}>
                  {roster.length ? null : 'This project has no seats yet.'}
                </span>
              </div>
              <div className={ov.chips}>
                {roster.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    className={`mono ${ov.chip} ${form.assignee === agent.id ? ov.chipOn : ''}`}
                    data-task-assignee={agent.id}
                    aria-pressed={form.assignee === agent.id}
                    onClick={() => patch({ assignee: form.assignee === agent.id ? '' : agent.id })}
                  >
                    {namer.name(agent.workspace, agent.name, projectHost(project))}
                  </button>
                ))}
              </div>
            </div>

            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>ACCEPTANCE</span>
                
              </div>
              <textarea
                className={`${ov.input} ${css.taskArea}`}
                data-task-acceptance=""
                rows={3}
                value={form.acceptance}
                onChange={(e) => patch({ acceptance: e.target.value })}
                placeholder="The gate is green"
                spellCheck={false}
              />
            </label>
          </div>
        </div>

        <div className={ov.footer}>
          
          <button type="button" className={`mono ${ov.cancel}`} data-task-cancel="" onClick={onCancel}>
            CANCEL
          </button>
          <button
            type="button"
            className={`mono ${ov.primary} ${ready ? '' : ov.primaryOff}`}
            data-task-create=""
            disabled={!ready}
            onClick={() => { if (ready) onCreate(form); }}
          >
            CREATE
          </button>
        </div>
      </div>
    </div>
  );
}
