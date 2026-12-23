/* The acknowledgment reader: what the far side said, off the far side.
 *
 * TASKS.md section 6. `acknowledged`, `running`, `blocked`, `completed` and
 * `failed` are each earned by something the LANE emitted, and this file is
 * the only place in the app that listens for it. It reads the seat's own
 * terminal output, which is the one channel that exists today; when the
 * estate grows a real task protocol the listener changes and the states,
 * the events and the card do not.
 *
 * WHY A WATCH AT ALL, rather than asking: nothing on the far side answers
 * questions. A lane is a stream, so evidence arrives or it does not, and a
 * task that hears nothing keeps its task status, while the supervision record
 * moves to overdue after its named silence deadline. The supervisor observes
 * and schedules only. It never sends lane input and never dispatches.
 *
 * WHAT IT REFUSES TO COUNT: DMUX's own paste. The packet carries the task id
 * by necessity, and a TUI echoes what it is given, so a reader that counted
 * any sighting of the id would acknowledge itself on every dispatch. The
 * anchoring that prevents it lives in `marker.ts` and is pinned by a test
 * that feeds this reader the rendered packet and asserts it says nothing.
 *
 * ONE READER PER LANE. A project owns the targets it placed on that reader,
 * so one surface can reconcile its tasks without disturbing another project
 * and every completed line is scanned once for every target on the lane.
 *
 * AND THE ORDER OF THE STREAM IS THE ORDER OF THE READING, which this file
 * gets for free rather than by arrangement. It starts one `noteSignal` per
 * marker without awaiting between them, and it used to be true that an `ack`
 * and the `progress` line under it both read the task's state before either
 * had written: the progress was then refused for skipping a state the ack was
 * in the middle of earning. TaskService queues per task now, and this loop
 * hands the signals over in source order, so the queue holds that order.
 *
 * REPAINTS ARE NOT REPORTS. Walk r11's read-only tmux client recording made
 * one acknowledgment reach `noteSignal` 26 times while the screen scrolled.
 * A bounded set per lane target remembers each bare marker line handed to
 * `noteSignal`, so the same task id, verb and detail count once,
 * while a changed verb or detail remains a new report.
 *
 * A SURFACE SWITCH IS NOT A DISARM. Walk r12 measured the session resolver
 * briefly answer no PTY while the task's held lane went on to paint done.
 * A missing instant reading now keeps that held lane, and each arm reads the
 * xterm rows once because tmux will not resend a marker already on screen.
 */

import { onPtyData } from '../../lib/pty';
import { terminalRenderedRows } from '../../components/terminal/TerminalRows';
import { markerSignalsForTargets, paintedLineBreaks } from './marker';
import { noteSignal, noteTaskWatchLifecycle, type TaskWatchLifecycle } from './TaskService';
import type { Task } from '../../types/tasks';
import {
  armDurableTaskSupervision,
  reportDurableTaskSupervision,
  settleDurableTaskSupervision,
} from '../supervision/Supervisor';

/** The states a watch is worth holding for: the packet has left and the
 *  task has not settled. Nothing else has anything to hear. */
export function watchable(status: Task['status']): boolean {
  return status === 'dispatched' || status === 'acknowledged'
    || status === 'running' || status === 'blocked' || status === 'review';
}

interface WatchTarget {
  projectId: string;
  taskId: string;
  ptyId: string;
  agentId: string;
  seenMarkers: Set<string>;
}
interface LaneWatch {
  drop: () => void;
  tail: string;
  targets: Map<string, WatchTarget>;
}

const targetsByProject = new Map<string, Map<string, WatchTarget>>();
const lanes = new Map<string, LaneWatch>();

/** How much unterminated tail one watch will hold before it gives up on the
 *  line being finished. A marker line is short; anything past this is a lane
 *  writing a wall without newlines and is not a report. */
const TAIL_CAP = 8192;
const MARKER_MEMORY_CAP = 256;

/**
 * Arm the reader for one task on one lane. Returns its own disarm.
 *
 * The buffer keeps only the tail after the last painted line boundary, so a
 * marker split across two PTY chunks is still read once, whole, and never twice.
 */
function targetKey(projectId: string, taskId: string): string {
  return `${projectId}\u0000${taskId}`;
}

function rememberMarker(target: WatchTarget, line: string): boolean {
  if (target.seenMarkers.has(line)) return false;
  target.seenMarkers.add(line);
  if (target.seenMarkers.size > MARKER_MEMORY_CAP) {
    const oldest = target.seenMarkers.values().next().value;
    if (oldest !== undefined) target.seenMarkers.delete(oldest);
  }
  return true;
}

function readMarkers(lane: LaneWatch, complete: string): void {
  const targets = [...lane.targets.values()].map(({ projectId, taskId }) => ({ projectId, taskId }));
  const at = new Date().toISOString();
  for (const { target, signal } of markerSignalsForTargets(complete, targets, at)) {
    const watched = lane.targets.get(targetKey(target.projectId, target.taskId));
    if (!watched || !rememberMarker(watched, signal.raw)) continue;
    void reportDurableTaskSupervision(target.projectId, target.taskId, {
      at: Date.parse(signal.at),
      summary: 'The task worker reported progress.',
    });
    void noteSignal(target.projectId, target.taskId, signal).then((task) => {
      if (task && (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled')) {
        void settleDurableTaskSupervision(target.projectId, target.taskId, {
          at: Date.parse(signal.at),
          summary: 'The task worker settled.',
        });
      }
    });
  }
}

function readLane(lane: LaneWatch, chunk: string): void {
  const text = paintedLineBreaks(lane.tail + chunk);
  const cut = text.lastIndexOf('\n');
  if (cut === -1) {
    lane.tail = text.length > TAIL_CAP ? text.slice(-TAIL_CAP) : text;
    return;
  }
  const complete = text.slice(0, cut);
  lane.tail = text.slice(cut + 1);
  if (lane.tail.length > TAIL_CAP) lane.tail = lane.tail.slice(-TAIL_CAP);
  readMarkers(lane, complete);
}

function readRenderedRows(lane: LaneWatch, ptyId: string): void {
  const rows = terminalRenderedRows(ptyId);
  if (rows) readMarkers(lane, paintedLineBreaks(rows));
}

function recordLife(projectId: string, taskId: string, life: TaskWatchLifecycle): void {
  void noteTaskWatchLifecycle(projectId, taskId, life);
}

function removeTarget(
  projectId: string,
  taskId: string,
  reason: string,
  record = true,
): WatchTarget | null {
  const projectTargets = targetsByProject.get(projectId);
  const held = projectTargets?.get(taskId);
  if (!held) return null;
  projectTargets!.delete(taskId);
  if (projectTargets!.size === 0) targetsByProject.delete(projectId);
  const lane = lanes.get(held.ptyId);
  if (lane) {
    lane.targets.delete(targetKey(projectId, taskId));
    if (lane.targets.size === 0) {
      lane.drop();
      lanes.delete(held.ptyId);
    }
  }
  if (record) recordLife(projectId, taskId, { action: 'removed', reason });
  return held;
}

function addTarget(
  projectId: string,
  taskId: string,
  ptyId: string,
  agentId: string,
  life: TaskWatchLifecycle,
): WatchTarget {
  const target = { projectId, taskId, ptyId, agentId, seenMarkers: new Set<string>() };
  void armDurableTaskSupervision({ projectId, taskId, ptyId, agentId });
  const projectTargets = targetsByProject.get(projectId) ?? new Map<string, WatchTarget>();
  projectTargets.set(taskId, target);
  targetsByProject.set(projectId, projectTargets);
  recordLife(projectId, taskId, life);
  let lane = lanes.get(ptyId);
  if (!lane) {
    lane = { drop: () => {}, tail: '', targets: new Map([[targetKey(projectId, taskId), target]]) };
    lanes.set(ptyId, lane);
    lane.drop = onPtyData(ptyId, (chunk: string) => { readLane(lane!, chunk); });
  } else {
    lane.targets.set(targetKey(projectId, taskId), target);
  }
  readRenderedRows(lane, ptyId);
  return target;
}

function keepTarget(target: WatchTarget, agentId: string): void {
  target.agentId = agentId;
  void armDurableTaskSupervision({
    projectId: target.projectId,
    taskId: target.taskId,
    ptyId: target.ptyId,
    agentId,
  });
  recordLife(target.projectId, target.taskId, { action: 'kept', ptyId: target.ptyId });
  const lane = lanes.get(target.ptyId);
  if (lane) readRenderedRows(lane, target.ptyId);
}

export function armWatch(
  projectId: string,
  taskId: string,
  ptyId: string,
  agentId = 'unknown-agent',
): () => void {
  if (!ptyId) return () => {};
  const held = targetsByProject.get(projectId)?.get(taskId);
  if (held?.ptyId === ptyId) {
    keepTarget(held, agentId);
    return () => disarmWatch(taskId);
  }
  if (held) {
    removeTarget(projectId, taskId, 'The task watch moved to another PTY.', false);
    addTarget(projectId, taskId, ptyId, agentId, {
      action: 'replaced', oldPtyId: held.ptyId, newPtyId: ptyId,
    });
    return () => disarmWatch(taskId);
  }
  disarmWatch(taskId);
  addTarget(projectId, taskId, ptyId, agentId, { action: 'armed', ptyId });
  return () => disarmWatch(taskId);
}

export function disarmWatch(taskId: string): void {
  for (const [projectId, targets] of targetsByProject) {
    if (targets.has(taskId)) {
      removeTarget(projectId, taskId, 'The task watch was explicitly disarmed.');
    }
  }
}

/** Which task ids are being listened for, for a test and for a surface that
 *  wants to say whether a task is being heard at all. */
export function watchedTasks(): string[] {
  return [...targetsByProject.values()].flatMap((targets) => [...targets.keys()]);
}

/**
 * Re-arm every watchable task in a list, using the caller's own resolver for
 * which lane a seat is running in.
 *
 * A SURFACE MOUNT IS WHEN THIS RUNS, because a watch is memory and the app
 * may have been restarted since the packet went out. Walk r12 measured the
 * resolver answer no PTY during one surface swap while the held PTY remained
 * live, so an empty answer keeps that reader and a different answer replaces
 * it. Only a task that is no longer watchable loses its held reader.
 */
export function rearmWatches(
  projectId: string,
  tasks: Task[],
  ptyFor: (agentId: string) => string,
): void {
  const wanted = new Map<string, { agentId: string; ptyId: string }>();
  for (const task of tasks) {
    if (!watchable(task.status) || !task.assignedAgentId) continue;
    const ptyId = ptyFor(task.assignedAgentId);
    wanted.set(task.id, { agentId: task.assignedAgentId, ptyId });
  }
  for (const [taskId, held] of targetsByProject.get(projectId) ?? []) {
    const next = wanted.get(taskId);
    if (!next) {
      removeTarget(projectId, taskId, 'The task is no longer watchable.');
      continue;
    }
    wanted.delete(taskId);
    if (!next.ptyId || next.ptyId === held.ptyId) {
      keepTarget(held, next.agentId);
      continue;
    }
    removeTarget(projectId, taskId, 'The task watch moved to another PTY.', false);
    addTarget(projectId, taskId, next.ptyId, next.agentId, {
      action: 'replaced', oldPtyId: held.ptyId, newPtyId: next.ptyId,
    });
  }
  for (const [taskId, next] of wanted) {
    if (!next.ptyId) continue;
    addTarget(projectId, taskId, next.ptyId, next.agentId, {
      action: 'armed', ptyId: next.ptyId,
    });
  }
}

/** Drop every watch, for a test whose harness resets the world. */
export function resetWatchesForTest(): void {
  for (const [projectId, targets] of [...targetsByProject]) {
    for (const taskId of [...targets.keys()]) {
      removeTarget(projectId, taskId, 'The test reset the task watch.', false);
    }
  }
}
