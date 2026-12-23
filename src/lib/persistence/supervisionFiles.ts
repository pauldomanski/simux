/* The durable supervision document: one leader lease and one record per
 * target. The main window is the only checker in production. Detached windows
 * read the same file and never claim the lease.
 */

import { readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../pty';
import { decodeProviderRunRef } from '../../types/providers';
import type {
  SupervisionLease,
  SupervisionObservation,
  SupervisionObservationSource,
  SupervisionRecord,
  SupervisionSnapshot,
  SupervisionState,
  SupervisionTarget,
} from '../../types/supervision';
import { ensureDir, supervisionFile } from './projectFiles';
import { KeyedWriteChain } from './keyedWriteChain';

const VERSION = 1;
const LS_KEY = 'dmux.supervision';
const RESOURCE = 'supervision';
const writing = new KeyedWriteChain<string>();
let tempSequence = 0;

const STATES = new Set<SupervisionState>([
  'idle', 'armed', 'checking', 'overdue', 'unreachable', 'settled',
]);
const SOURCES = new Set<SupervisionObservationSource>([
  'dispatch', 'provider', 'subagent-telemetry', 'attention',
  'task-watch', 'presence', 'settlement',
]);

function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function instant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function readLease(value: unknown): SupervisionLease | null {
  if (!plain(value) || typeof value.owner !== 'string' || !value.owner
    || !instant(value.expiresAt)) return null;
  return { owner: value.owner, expiresAt: value.expiresAt };
}

function readObservation(value: unknown): SupervisionObservation | null {
  if (!plain(value) || !SOURCES.has(value.source as SupervisionObservationSource)
    || !instant(value.at) || typeof value.summary !== 'string' || !value.summary) return null;
  return {
    source: value.source as SupervisionObservationSource,
    at: value.at,
    summary: value.summary,
  };
}

function readTarget(value: unknown): SupervisionTarget | null {
  if (!plain(value)) return null;
  if (value.kind === 'durable-task') {
    if (typeof value.taskId !== 'string' || !value.taskId
      || typeof value.agentId !== 'string' || !value.agentId
      || typeof value.ptyId !== 'string' || !value.ptyId) return null;
    return {
      kind: 'durable-task',
      taskId: value.taskId,
      agentId: value.agentId,
      ptyId: value.ptyId,
    };
  }
  if (value.kind !== 'seat-run' || !Array.isArray(value.workerIds)
    || value.workerIds.some((id) => typeof id !== 'string' || !id)) return null;
  const runRef = decodeProviderRunRef(value.runRef);
  return runRef ? { kind: 'seat-run', runRef, workerIds: [...value.workerIds] as string[] } : null;
}

export function readSupervisionRecord(value: unknown): SupervisionRecord | null {
  if (!plain(value) || typeof value.id !== 'string' || !value.id
    || typeof value.projectId !== 'string' || !value.projectId
    || (value.threadId !== undefined && (typeof value.threadId !== 'string' || !value.threadId))
    || !STATES.has(value.state as SupervisionState)
    || (value.leaseOwner !== null && typeof value.leaseOwner !== 'string')
    || !instant(value.deadlineAt) || !instant(value.nextCheckAt) || !instant(value.updatedAt)) return null;
  const target = readTarget(value.target);
  const lastObservation = readObservation(value.lastObservation);
  if (!target || !lastObservation) return null;
  return {
    id: value.id,
    projectId: value.projectId,
    ...(typeof value.threadId === 'string' ? { threadId: value.threadId } : {}),
    target,
    state: value.state as SupervisionState,
    leaseOwner: value.leaseOwner as string | null,
    lastObservation,
    deadlineAt: value.deadlineAt,
    nextCheckAt: value.nextCheckAt,
    updatedAt: value.updatedAt,
  };
}

function decode(text: string | null): SupervisionSnapshot {
  if (!text) return { lease: null, records: [] };
  try {
    const value = JSON.parse(text) as unknown;
    if (!plain(value) || !Array.isArray(value.records)) return { lease: null, records: [] };
    return {
      lease: readLease(value.lease),
      records: value.records
        .map(readSupervisionRecord)
        .filter((record): record is SupervisionRecord => record !== null),
    };
  } catch {
    return { lease: null, records: [] };
  }
}

async function readHome(): Promise<SupervisionSnapshot> {
  if (!isTauri()) {
    try { return decode(localStorage.getItem(LS_KEY)); } catch { return { lease: null, records: [] }; }
  }
  try { return decode(await readTextFile(await supervisionFile())); } catch { return { lease: null, records: [] }; }
}

async function writeHome(snapshot: SupervisionSnapshot): Promise<void> {
  const text = `${JSON.stringify({ version: VERSION, ...snapshot }, null, 2)}\n`;
  if (!isTauri()) {
    localStorage.setItem(LS_KEY, text);
    return;
  }
  const file = await supervisionFile();
  await ensureDir(file.slice(0, file.lastIndexOf('/')));
  tempSequence += 1;
  const tmp = `${file}.${Date.now()}.${tempSequence}.tmp`;
  await writeTextFile(tmp, text);
  await rename(tmp, file);
}

export function readSupervision(): Promise<SupervisionSnapshot> {
  return writing.run(RESOURCE, readHome);
}

export function updateSupervision(
  update: (current: SupervisionSnapshot) => SupervisionSnapshot,
): Promise<SupervisionSnapshot> {
  return writing.run(RESOURCE, async () => {
    const current = await readHome();
    const next = update(current);
    if (next !== current) await writeHome(next);
    return next;
  });
}

export async function clearSupervisionForTest(): Promise<void> {
  await writing.run(RESOURCE, async () => {
    if (!isTauri()) localStorage.removeItem(LS_KEY);
  });
}
