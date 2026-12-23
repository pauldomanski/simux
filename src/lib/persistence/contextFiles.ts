/* Context snapshots on disk: chat/context/<snapshotId>.json, write once.
 *
 * PR E's file keeper, the door the E manifest implies: CHAT_CONTEXT section
 * 5 says the disclosure "is kept (contextSnapshotId), so a question about an
 * old answer can still be checked", and a record that must outlive the run
 * needs a file. One JSON file per snapshot, written ONCE when the send
 * assembles and never rewritten: a snapshot is a record of what happened,
 * and records do not change.
 *
 * The write is atomic (temp then rename), chatFiles' discipline, so the
 * file is the whole record or it is not there. The read answers three ways,
 * exactly as lib/projectMemory does and for the same honesty reason:
 *
 *   - `snapshot`: the record, validated through every required nested field;
 *   - `none`: PROVEN missing. An answer written before PR E has no
 *     snapshot, and that is a fact about the past, not a failure;
 *   - `unreadable`: the read or the parse was refused, with the refusal
 *     named, so the disclosure says "could not be read" and never dresses
 *     a refusal as an answer that used no context.
 *
 * TWO HOMES, exactly as chatFiles: real files in the app, localStorage in
 * the browser harness, and that is the only reason localStorage appears.
 */

import { exists, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../pty';
import type { ContextSnapshot } from '../../types/context';
import { contextDir, contextFile, ensureDir, safeId } from './projectFiles';

export type SnapshotRead =
  | { kind: 'snapshot'; snapshot: ContextSnapshot }
  | { kind: 'none' }
  | { kind: 'unreadable'; detail: string };

const LS_PREFIX = 'dmux.chat';

function lsKey(projectId: string, snapshotId: string): string {
  return `${LS_PREFIX}.${projectId}.context.${snapshotId}`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Write one snapshot, once. The caller mints a fresh id per send, so there
 *  is nothing to overwrite; a second write to the same id would be a caller
 *  defect, not a feature, and the rename would make it latest-wins whole. */
export async function writeSnapshot(snapshot: ContextSnapshot): Promise<void> {
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  if (!isTauri()) {
    localStorage.setItem(lsKey(safeId(snapshot.projectId), safeId(snapshot.id)), text);
    return;
  }
  await ensureDir(await contextDir(snapshot.projectId));
  const file = await contextFile(snapshot.projectId, snapshot.id);
  const tmp = `${file}.tmp`;
  await writeTextFile(tmp, text);
  await rename(tmp, file);
}

type DecodedRecord =
  | { ok: true; snapshot: ContextSnapshot }
  | { ok: false; reason: string };

const PROVENANCE_KINDS = new Set(['durable', 'evidence', 'untrusted']);

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function provenanceReason(value: unknown, where: string): string | null {
  const provenance = objectRecord(value);
  if (!provenance) return `The ${where} field "provenance" is not an object.`;
  if (typeof provenance.kind !== 'string' || !PROVENANCE_KINDS.has(provenance.kind)) {
    return `The ${where} provenance kind is not durable, evidence, or untrusted.`;
  }
  for (const key of ['at', 'detail']) {
    if (provenance[key] !== undefined && typeof provenance[key] !== 'string') {
      return `The ${where} provenance field "${key}" is not a string.`;
    }
  }
  return null;
}

function fragmentReason(value: unknown, where: string, dropped: boolean): string | null {
  const fragment = objectRecord(value);
  if (!fragment) return `The ${where} is not an object.`;
  const strings = dropped ? ['source', 'title', 'reason'] : ['source', 'title', 'content'];
  for (const key of strings) {
    if (typeof fragment[key] !== 'string') return `The ${where} field "${key}" is not a string.`;
  }
  if (typeof fragment.priority !== 'number' || !Number.isFinite(fragment.priority)) {
    return `The ${where} field "priority" is not a finite number.`;
  }
  if (fragment.estimatedTokens !== undefined
    && (typeof fragment.estimatedTokens !== 'number' || !Number.isFinite(fragment.estimatedTokens))) {
    return `The ${where} field "estimatedTokens" is not a finite number.`;
  }
  return provenanceReason(fragment.provenance, where);
}

/** Decode the full shape while returning the original object with unknown keys. */
function readRecord(raw: unknown): DecodedRecord {
  const record = objectRecord(raw);
  if (!record) return { ok: false, reason: 'The snapshot is not an object.' };
  for (const key of ['id', 'projectId', 'threadId', 'at']) {
    if (typeof record[key] !== 'string') {
      return { ok: false, reason: `The snapshot field "${key}" is not a string.` };
    }
  }
  for (const key of ['window', 'reserve']) {
    if (typeof record[key] !== 'number' || !Number.isFinite(record[key])) {
      return { ok: false, reason: `The snapshot field "${key}" is not a finite number.` };
    }
  }
  if (!Array.isArray(record.included)) {
    return { ok: false, reason: 'The snapshot field "included" is not an array.' };
  }
  if (!Array.isArray(record.dropped)) {
    return { ok: false, reason: 'The snapshot field "dropped" is not an array.' };
  }
  for (let index = 0; index < record.included.length; index += 1) {
    const reason = fragmentReason(record.included[index], `included fragment at index ${index}`, false);
    if (reason) return { ok: false, reason };
  }
  for (let index = 0; index < record.dropped.length; index += 1) {
    const reason = fragmentReason(record.dropped[index], `dropped fragment at index ${index}`, true);
    if (reason) return { ok: false, reason };
  }
  const thread = objectRecord(record.thread);
  if (!thread) return { ok: false, reason: 'The snapshot field "thread" is not an object.' };
  for (const key of ['included', 'droppedOlder']) {
    if (typeof thread[key] !== 'number' || !Number.isFinite(thread[key])) {
      return { ok: false, reason: `The snapshot thread field "${key}" is not a finite number.` };
    }
  }
  if (thread.summarized !== undefined
    && (typeof thread.summarized !== 'number' || !Number.isFinite(thread.summarized))) {
    return { ok: false, reason: 'The snapshot thread field "summarized" is not a finite number.' };
  }
  return { ok: true, snapshot: raw as ContextSnapshot };
}

export async function readSnapshot(projectId: string, snapshotId: string): Promise<SnapshotRead> {
  let text: string | null;
  if (!isTauri()) {
    try {
      text = localStorage.getItem(lsKey(safeId(projectId), safeId(snapshotId)));
    } catch (err) {
      return { kind: 'unreadable', detail: reason(err) };
    }
    if (text === null) return { kind: 'none' };
  } else {
    let file: string;
    try {
      file = await contextFile(safeId(projectId), safeId(snapshotId));
      /* `exists` first, so missing is PROVEN missing rather than inferred
       * from a refusal, the projectMemory rule. */
      if (!(await exists(file))) return { kind: 'none' };
    } catch (err) {
      return { kind: 'unreadable', detail: reason(err) };
    }
    try {
      text = await readTextFile(file);
    } catch (err) {
      return { kind: 'unreadable', detail: reason(err) };
    }
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'unreadable', detail: 'the snapshot did not parse as JSON' };
  }
  const decoded = readRecord(raw);
  if (!decoded.ok) return { kind: 'unreadable', detail: decoded.reason };
  return { kind: 'snapshot', snapshot: decoded.snapshot };
}
