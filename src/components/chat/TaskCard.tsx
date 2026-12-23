/* The task card: TASKS.md section 4, drawn as the spec draws it.
 *
 *   +-------------------------------------------------------------+
 *   | * TASK . FORGE                                    QUEUED     |
 *   | Implement task persistence                                   |
 *   | index.json + events jsonl, atomic writes, recovery test      |
 *   | created from this thread . 2 acceptance criteria             |
 *   |                                        [ DISPATCH ] [ OPEN ] |
 *   +-------------------------------------------------------------+
 *
 * THE STATUS WORD IS THE TASK'S OWN, LIVE, AND IT NEVER SKIPS A STATE. It
 * comes from the service's index through a subscription, so a card on screen
 * moves when the task moves and shows nothing the service has not written.
 *
 * THIS FILE OWNS ONLY THE DRAWN PRESS DOOR, AND IT DOES NOT MINT ONE. The
 * button is `TaskPressControl`, drawn by services/tasks/press, which mints
 * against the click event the platform delivered. A model task from a human
 * ask has already left through TaskService and reads as sent. A model task
 * from an automatic turn reaches this button wearing CONFIRM when project
 * policy did not send it.
 *
 * WHAT THE CARD SAYS WHILE NOTHING ANSWERS: the sentence the service derives
 * from the delivery's own time, `sent 4m ago, nothing back`. It does not
 * become running and it does not become failed, because neither is known,
 * and the card is where that gets said out loud.
 *
 * OPEN goes to the tasks surface, filtered to this task.
 */

import { useCallback, useEffect, useState } from 'react';
import { useTip } from '../../lib/tips';
import { useStore } from '../../store/useStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import {
  ACK_PATIENCE_MS, dispatch, subscribeTasks, taskView, UNREADABLE_REFUSAL, waitingSentence,
  whyAbsent, type TaskView,
} from '../../services/tasks/TaskService';
import { projectContextLine } from '../../services/tasks/TaskDispatcher';
import { armWatch } from '../../services/tasks/TaskWatch';
import { laneFor } from '../../services/tasks/lane';
import { TaskPressControl, type HumanPress } from '../../services/tasks/press';
import type { TaskStatus } from '../../types/tasks';
import css from './ProjectChat.module.css';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';

/** Which family of tone the mark wears. Five families, so a glance says
 *  waiting, alive, held, done or wrong without reading the word. */
export function markClass(status: TaskStatus): string {
  switch (status) {
    case 'acknowledged':
    case 'running':
      return css.taskMarkLive;
    case 'blocked':
    case 'review':
      return css.taskMarkHeld;
    case 'completed':
      return css.taskMarkDone;
    case 'failed':
      return css.taskMarkFailed;
    default:
      return '';
  }
}

/** The card's own meta line: where it came from and what it will be judged
 *  by. Each clause is drawn only when it is true of this task. */
export function metaLine(view: TaskView): string {
  const parts: string[] = [];
  if (view.task.createdFromThreadId) parts.push('created from this thread');
  if (!view.historyReadable) parts.push('its history could not be read in full');
  else if (view.acceptance.length) {
    parts.push(`${view.acceptance.length} acceptance ${view.acceptance.length === 1 ? 'criterion' : 'criteria'}`);
  }
  return parts.join(' · ');
}

export const NO_SEAT_REASON = 'This task names no seat on this project, so there is nobody to hand it to.';

interface Props {
  projectId: string;
  taskId: string;
}

export default function TaskCard({ projectId, taskId }: Props): JSX.Element {
  const tip = useTip();
  const project = useStore((s) => s.projects.find((p) => p.id === projectId) ?? null);
  const namer = useLaneNames();
  const setSurface = useSurfaceStore((s) => s.setSurface);
  const [view, setView] = useState<TaskView | null>(null);
  const [absence, setAbsence] = useState<'none' | 'absent' | 'unreadable'>('none');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pressing, setPressing] = useState(false);
  /* The waiting sentence grows older with the task, so a dispatched card
   * re-reads the clock. It is state rather than a bare `Date.now()` in the
   * render so that the sentence is a value React can see change; nothing
   * here writes and nothing here changes a status. */
  const [clock, setClock] = useState(() => Date.now());

  const reload = useCallback(async () => {
    const next = await taskView(projectId, taskId);
    setView(next);
    /* A card with no view says WHICH absence it is. A task whose history
     * could not be read is not a task that was never here, and drawing the
     * one sentence for both would be the card guessing. */
    setAbsence(next === null ? await whyAbsent(projectId, taskId) : 'none');
    setClock(Date.now());
  }, [projectId, taskId]);

  useEffect(() => {
    void reload();
    return subscribeTasks(projectId, () => { void reload(); });
  }, [projectId, reload]);

  const waiting = view === null ? null : waitingSentence(view.task, view.events, clock);
  useEffect(() => {
    if (view?.task.status !== 'dispatched') return undefined;
    const timer = setInterval(() => setClock(Date.now()), ACK_PATIENCE_MS / 2);
    return () => clearInterval(timer);
  }, [view?.task.status]);

  const seat = project?.agents.find((a) => a.id === view?.task.assignedAgentId) ?? null;

  /* THE CONTROL HANDS THE PRESS OVER; this card spends it. The press names
   * the task the pressed button was drawn for and nothing here can change
   * that, which is why there is no target argument in sight. */
  const onPress = useCallback((press: HumanPress) => {
    if (!project || view === null || pressing) return;
    setPressing(true);
    setRefusal(null);
    const agent = project.agents.find((a) => a.id === view.task.assignedAgentId) ?? null;
    void (async () => {
      try {
        const outcome = await dispatch(projectId, taskId, press, {
          agent,
          projectContext: projectContextLine(project),
          laneFor,
        });
        if (outcome.kind === 'refusal') setRefusal(outcome.detail);
        else if (agent) armWatch(projectId, taskId, laneFor(agent.id), agent.id);
      } finally {
        setPressing(false);
        void reload();
      }
    })();
  }, [project, view, pressing, projectId, taskId, reload]);

  const onOpen = useCallback(() => {
    setSurface({ kind: 'tasks', projectId, taskId });
  }, [setSurface, projectId, taskId]);

  if (absence !== 'none') {
    return (
      <div
        className={css.objBlock}
        data-block-kind="task"
        data-task-absent=""
        {...(absence === 'unreadable' ? { 'data-task-unreadable': '' } : {})}
      >
        <div className={`${css.objBar} ${css.objBarClosed}`}>
          <span className={css.objBarLabel}>{`TASK · ${taskId}`}</span>
        </div>
        <div className={css.taskBody}>
          <span className={css.taskWait}>
            {absence === 'unreadable'
              ? UNREADABLE_REFUSAL
              : 'This task is not in the project\u2019s task index.'}
          </span>
        </div>
      </div>
    );
  }
  if (view === null) {
    return (
      <div className={css.objBlock} data-block-kind="task" data-task-reading="">
        <div className={`${css.objBar} ${css.objBarClosed}`}>
          <span className={css.objBarLabel}>{`TASK · ${taskId}`}</span>
        </div>
      </div>
    );
  }

  const { task } = view;
  const seatWord = seat ? namer.name(seat.workspace, seat.name, project ? projectHost(project) : undefined).toUpperCase() : 'NO SEAT';
  const canPress = task.status === 'queued';
  const pressWord = view.origin === 'model' ? 'CONFIRM' : 'DISPATCH';

  return (
    <div className={css.objBlock} data-block-kind="task" data-task-id={task.id} data-task-status={task.status}>
      <div className={css.objBar}>
        <span className={`${css.taskBarMark} ${markClass(task.status)}`} aria-hidden="true" />
        <span className={css.objBarLabel}>{`TASK · ${seatWord}`}</span>
        <span className={css.taskState} data-task-state="">{task.status.toUpperCase()}</span>
      </div>
      <div className={css.taskBody}>
        <span className={css.taskTitle}>{task.title}</span>
        {task.instructions.trim() && <span className={css.taskInstr}>{task.instructions.trim()}</span>}
        {metaLine(view) && <span className={css.taskMeta}>{metaLine(view)}</span>}
        {view.origin === 'model' && task.status === 'queued' && (
          <span className={css.taskWait}>
            This task came from an automatic turn. It waits for your press,
            or the project&rsquo;s own standing policy.
          </span>
        )}
        {waiting && <span className={css.taskWait} data-task-waiting="">{waiting}</span>}
        {task.status === 'review' && (
          <span className={css.taskWait}>
            The agent said it is done and named no files, commit or pull request, so this waits for a look.
          </span>
        )}
        {task.resultSummary && <span className={css.taskMeta}>{task.resultSummary}</span>}
        {refusal && (
          <div className={css.errorBlock} data-task-refusal="">
            <div className={css.errorWords}>{refusal}</div>
          </div>
        )}
        {!canPress && task.status === 'failed' && !refusal && (
          <span className={css.taskWait}>
            This task failed. Its reason is in the task history, on the tasks surface.
          </span>
        )}
        <div className={css.taskRow}>
          <span className={css.taskRowSpacer} />
          {canPress && (
            <TaskPressControl
              source="task-card"
              projectId={projectId}
              taskId={taskId}
              label={pressWord}
              className={`${css.taskButton} ${css.taskButtonPress}`}
              disabled={pressing || seat === null}
              tip={tip(seat === null ? NO_SEAT_REASON : 'Send this packet to the seat now')}
              onPress={onPress}
            />
          )}
          <button type="button" className={css.taskButton} data-task-open="" onClick={onOpen}>
            OPEN
          </button>
        </div>
        {canPress && seat === null && (
          <span className={css.taskWait}>{NO_SEAT_REASON}</span>
        )}
      </div>
    </div>
  );
}
