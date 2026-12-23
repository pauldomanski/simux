/* The tasks surface: the project's work, its history, and its packets.
 *
 * CHAT_WIRING PR F, TASKS.md section 4's OPEN door, DECISION D4. One tasks
 * door in the project row menu, and ACTIVITY is a FILTER here rather than a
 * second surface: the two chips on the strip are that decision drawn, and
 * the `activity` surface kind stays in types/surfaces.ts so the decision is
 * reversible without a migration.
 *
 * WHAT IT DRAWS, in three states:
 *
 *   - the list, newest touched first, each row the same card the thread
 *     draws, so a task looks the same wherever it is seen;
 *   - one task, when the selection carries a task id (OPEN on a card), with
 *     its acceptance criteria and its whole append only history;
 *   - the activity log, when the ACTIVITY chip is on.
 *
 * THE HAND OFF, and this is the half the brief asks for in its own words:
 * "the honest minimum is a packet a human can read and a lane can act on,
 * never a claim that something was handed off when only a file was written."
 * So one task's detail carries the PACKET, rendered exactly as the bytes
 * that would leave, COPY, and FILE TO BATON. FILE TO BATON writes a file and
 * its receipt says one thing: a file was written at this path, nothing was
 * handed to anybody, and DISPATCH is what hands it over. The task's status
 * does not move, because nothing happened to it.
 *
 * THE PACKET SHOWN IS THE PACKET SENT. It is built by the same
 * `renderPacket` the dispatchers call, from the same task and the same
 * recorded acceptance criteria, so what a person reads here is not a
 * rehearsal of the bytes: it is the bytes.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { writeClipboard } from '../../lib/clipboard';
import { fileToBaton } from '../../lib/persistence/taskFiles';
import { listActivity, subscribeActivity } from '../../services/activity/ActivityService';
import {
  listTasks, subscribeTasks, taskView, unreadableTasks, type TaskView,
} from '../../services/tasks/TaskService';
import { projectContextLine, renderPacket } from '../../services/tasks/TaskDispatcher';
import { rearmWatches } from '../../services/tasks/TaskWatch';
import { laneFor } from '../../services/tasks/lane';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import type { ProjectActivityEvent } from '../../types/activity';
import type { Project } from '../../types/estate';
import type { Task, TaskDispatch, TaskEvent } from '../../types/tasks';
import TaskCard from '../chat/TaskCard';
import css from './ProjectTasks.module.css';

export const NO_TASKS_LINE = 'This project has no tasks yet.';

/** What a row whose history could not be read is told, and it says what DMUX
 *  did rather than pretending the task is gone. */
export function unreadableLine(count: number): string {
  return `${count} ${count === 1 ? 'task has a history' : 'tasks have histories'} SIMUX could not read, `
    + `so ${count === 1 ? 'its status is not shown and nothing acts on it' : 'their statuses are not shown and nothing acts on them'}. `
    + `${count === 1 ? 'It is' : 'They are'} still on file.`;
}
export const NO_ACTIVITY_LINE = 'Nothing has been recorded on this project yet.';
export const BATON_IS_A_FILE = 'A file was written and nothing was handed to anybody.';

/** A short clock for a row: the time of day, and the date when it is not
 *  today. Never a relative age here, because a history is a record. */
export function stamp(at: string, now = new Date()): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return at;
  const sameDay = when.toDateString() === now.toDateString();
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  return sameDay ? time : `${when.toISOString().slice(5, 10)} ${time}`;
}

/** One event as a sentence. It reports what was recorded and never more:
 *  a payload this build does not recognise draws its type alone. */
export function eventSentence(event: TaskEvent): string {
  const p = event.payload ?? {};
  const detail = typeof p.detail === 'string' ? p.detail : '';
  const held = p.accepted === false;
  switch (event.type) {
    case 'created':
      return p.origin === 'model'
        ? 'The model proposed this task. It was created queued.'
        : 'A person created this task. It was created queued.';
    case 'dispatch_started':
      return p.phase === 'delivered'
        ? `The packet left SIMUX. ${typeof p.receipt === 'string' ? p.receipt : ''}`.trim()
        : event.source === 'human-ask'
          ? 'The packet began to leave because a person asked for it in this chat.'
        : `The packet began to leave, pressed from the ${typeof p.pressedFrom === 'string' ? p.pressedFrom : 'card'}.`;
    case 'dispatch_acknowledged':
      return 'The lane echoed this task id.';
    case 'progress':
      return held ? `The lane reported progress and it was not accepted: ${detail}` : `The lane reported: ${detail}`;
    case 'blocked':
      return held
        ? 'The lane said it is blocked and named no reason, so the task was left where it was.'
        : `The lane said it is blocked: ${detail}`;
    case 'completed':
      return held
        ? 'The lane said it is done and named no files, commit or pull request, so this was not accepted as complete.'
        : `The lane said it is done: ${detail}`;
    case 'failed':
      return held
        ? 'The lane said it failed and named no reason, so the task was left where it was.'
        : `${typeof p.phase === 'string' && p.phase === 'dispatch' ? 'The dispatch failed' : 'The lane said it failed'}: ${detail}`;
    case 'cancelled':
      return `Cancelled: ${typeof p.reason === 'string' ? p.reason : 'no reason was recorded'}`;
    case 'watch':
      return detail || 'The task watch changed without readable detail.';
    default:
      return event.type.replace(/_/g, ' ');
  }
}

/** The packet for one task, built the way a dispatcher builds it. */
export function packetFor(project: Project, view: TaskView): TaskDispatch {
  return {
    taskId: view.task.id,
    projectId: view.task.projectId,
    agentId: view.task.assignedAgentId ?? '',
    objective: view.task.title,
    instructions: view.task.instructions,
    projectContext: projectContextLine(project),
    references: [],
    ...(view.acceptance.length ? { acceptanceCriteria: view.acceptance } : {}),
  };
}

interface Props {
  project: Project;
  /** The task the selection is filtered to, when OPEN sent us here. */
  taskId?: string;
}

export default function ProjectTasks({ project, taskId }: Props): JSX.Element {
  const setSurface = useSurfaceStore((s) => s.setSurface);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [held, setHeld] = useState<Task[]>([]);
  const [view, setView] = useState<TaskView | null>(null);
  const [activity, setActivity] = useState<ProjectActivityEvent[] | null>(null);
  const [showActivity, setShowActivity] = useState(false);
  const [packetOpen, setPacketOpen] = useState(false);
  const [filed, setFiled] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const reload = useCallback(async () => {
    const rows = await listTasks(project.id);
    setTasks([...rows]);
    setHeld(await unreadableTasks(project.id));
    /* Every task that has been sent and has not settled is listened for
     * again here, for the same reason the chat surface does it: a watch is
     * memory and the app may have restarted since the packet went out. */
    rearmWatches(project.id, rows, laneFor);
  }, [project.id]);

  useEffect(() => {
    void reload();
    return subscribeTasks(project.id, () => { void reload(); });
  }, [project.id, reload]);

  useEffect(() => {
    if (!taskId) { setView(null); return undefined; }
    let liveHere = true;
    const read = async (): Promise<void> => {
      const next = await taskView(project.id, taskId);
      if (liveHere) setView(next);
    };
    void read();
    const drop = subscribeTasks(project.id, () => { void read(); });
    return () => { liveHere = false; drop(); };
  }, [project.id, taskId]);

  useEffect(() => {
    if (!showActivity) return undefined;
    let liveHere = true;
    const read = async (): Promise<void> => {
      const log = await listActivity(project.id);
      if (liveHere) setActivity([...log.events].reverse());
    };
    void read();
    const drop = subscribeActivity(project.id, () => { void read(); });
    return () => { liveHere = false; drop(); };
  }, [project.id, showActivity]);

  /* A packet is rebuilt whenever the task moves, so what is on screen is
   * always what would leave now rather than what would have left earlier. */
  const packet = useMemo(() => (view === null ? null : renderPacket(packetFor(project, view))), [project, view]);

  const onFile = useCallback(() => {
    if (view === null || packet === null) return;
    void (async () => {
      const wrote = await fileToBaton(project.id, view.task.id, packet);
      setFiled(wrote.kind === 'wrote'
        ? `${BATON_IS_A_FILE} The file is ${wrote.path}`
        : `Nothing was written: ${wrote.detail}`);
    })();
  }, [project.id, view, packet]);

  const showOne = Boolean(taskId);
  const rows = tasks ?? [];

  return (
    <section
      className={css.tasks}
      data-surface-panel="tasks"
      aria-label={`Project tasks, ${project.name}`}
    >
      <div className={css.head}>
        <span className={css.eyebrow}>PROJECT TASKS</span>
        <span className={css.headName}>{project.name}</span>
        {showOne && (
          <button
            type="button"
            className={css.filter}
            data-tasks-all=""
            onClick={() => setSurface({ kind: 'tasks', projectId: project.id })}
          >
            ALL TASKS
          </button>
        )}
        <button
          type="button"
          className={`${css.filter} ${showActivity ? css.filterOn : ''}`}
          data-tasks-activity=""
          aria-pressed={showActivity}
          onClick={() => setShowActivity((on) => !on)}
        >
          ACTIVITY
        </button>
      </div>

      <div className={css.body} data-tasks-body="">
        {showActivity && (
          <div className={css.section} data-tasks-activity-list="">
            <span className={css.sectionHead}>ACTIVITY</span>
            {activity === null && <span className={css.absent}>Reading the project&apos;s activity.</span>}
            {activity !== null && activity.length === 0 && (
              <span className={css.absent}>{NO_ACTIVITY_LINE}</span>
            )}
            {activity !== null && activity.map((event) => (
              <div key={event.id} className={css.act}>
                <span className={css.actAt}>{stamp(event.at)}</span>
                <span className={css.actWords}>{event.summary}</span>
              </div>
            ))}
          </div>
        )}

        {!showActivity && !showOne && (
          <>
            {tasks === null && <span className={css.absent}>Reading this project&apos;s tasks.</span>}
            {tasks !== null && rows.length === 0 && held.length === 0 && (
              <span className={css.absent} data-tasks-empty="">{NO_TASKS_LINE}</span>
            )}
            {held.length > 0 && (
              <span className={css.absent} data-tasks-unreadable="">
                {`${unreadableLine(held.length)} ${held.map((t) => t.title || t.id).join(', ')}`}
              </span>
            )}
            <div className={css.rowList}>
              {rows.map((task) => (
                <TaskCard key={task.id} projectId={project.id} taskId={task.id} />
              ))}
            </div>
          </>
        )}

        {!showActivity && showOne && taskId && (
          <>
            <TaskCard projectId={project.id} taskId={taskId} />
            {view !== null && view.acceptance.length > 0 && (
              <div className={css.section}>
                <span className={css.sectionHead}>ACCEPTANCE</span>
                {view.acceptance.map((line, i) => (
                  <div key={`${view.task.id}:acc:${i}`} className={css.criterion}>
                    <span className={css.criterionMark}>{i + 1}</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            )}
            {view !== null && (
              <div className={css.section} data-tasks-packet="">
                <span className={css.sectionHead}>THE PACKET</span>
                
                <div className={css.packetRow}>
                  <button
                    type="button"
                    className={css.packetButton}
                    data-packet-show=""
                    aria-expanded={packetOpen}
                    onClick={() => setPacketOpen((on) => !on)}
                  >
                    {packetOpen ? 'HIDE PACKET' : 'SHOW PACKET'}
                  </button>
                  <button
                    type="button"
                    className={css.packetButton}
                    data-packet-copy=""
                    onClick={() => {
                      if (packet === null) return;
                      void writeClipboard(packet);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1400);
                    }}
                  >
                    {copied ? 'COPIED' : 'COPY'}
                  </button>
                  <button
                    type="button"
                    className={css.packetButton}
                    data-packet-file=""
                    onClick={onFile}
                  >
                    FILE TO BATON
                  </button>
                </div>
                {filed && <span className={css.packetNote} data-packet-filed="">{filed}</span>}
                {packetOpen && packet !== null && (
                  <pre className={css.packetBody} data-packet-body="">{packet}</pre>
                )}
              </div>
            )}
            {view !== null && (
              <div className={css.section} data-tasks-history="">
                <span className={css.sectionHead}>HISTORY</span>
                {!view.historyReadable && (
                  <span className={css.packetNote}>
                    Part of this task&apos;s history could not be read, so what follows is
                    incomplete.
                  </span>
                )}
                {view.events.length === 0 && (
                  <span className={css.absent}>No events have been recorded for this task.</span>
                )}
                {view.events.map((event) => (
                  <div key={event.id} className={css.event}>
                    <span className={css.eventAt}>{stamp(event.at)}</span>
                    <span className={css.eventType}>{event.type.replace(/_/g, ' ')}</span>
                    <span className={css.eventWords}>{eventSentence(event)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
