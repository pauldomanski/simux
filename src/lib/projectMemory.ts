/* Project memory on disk: memory/project.md and memory/state.json.
 *
 * CHAT_WIRING step E2, the plan's section 8.2. The memory layer is CURATED
 * durable conclusions, never raw conversation history: project.md is the
 * human readable half, hand editable on purpose, and state.json is the
 * structured metadata beside it. Both live in the per project tree
 * (lib/persistence/projectFiles), because bodies stay out of estate.json.
 *
 * THE READ IS THREE ANSWERS, NOT TWO, and the third is the point:
 *
 *   - `text`: the file was read, here is what it holds;
 *   - `none`: PROVEN empty, the file does not exist. A project that has
 *     never recorded a conclusion is the ordinary first run, and saying
 *     "none recorded yet" is a fact, not a failure;
 *   - `unreadable`: the file may exist and the read was refused. This is a
 *     NAMED ABSENCE and it carries the refusal's own words, because a
 *     context assembled while memory was unreadable must say so rather
 *     than quietly claim the project remembers nothing.
 *
 * Conflating the last two is exactly the guess the round's honesty laws
 * forbid: "could not read" presented as "nothing there".
 *
 * WRITES ARE ATOMIC, temp then rename, chatFiles' own discipline: the file
 * is only ever the complete old memory or the complete new one. state.json
 * writes what it is given; carrying a newer build's unknown keys forward is
 * the READER'S contract (the caller reads, merges, writes back the whole).
 *
 * TWO HOMES, exactly as chatFiles: real files in the app, localStorage in
 * the browser harness, and that is the only reason localStorage appears.
 */

import { exists, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from './pty';
import { ensureDir, memoryDir, safeId } from './persistence/projectFiles';

export type MemoryRead =
  | { kind: 'text'; text: string }
  | { kind: 'none' }
  | { kind: 'unreadable'; detail: string };

export const PROJECT_MEMORY_CONCLUSION_MAX_CHARS = 4000;

export interface ProjectMemoryRecord {
  conclusion: string;
  seat: string;
  at: string;
}

export interface ProjectMemoryWrite {
  entry: string;
  path: string;
  created: boolean;
}

const LS_PREFIX = 'dmux.memory';

/* One memory mutation at a time. The app has one chat run, but this also
 * keeps a direct memory edit and a chat record from reading the same old
 * text and replacing each other. */
let writing: Promise<void> = Promise.resolve();

function chain<T>(job: () => Promise<T>): Promise<T> {
  const run = writing.then(job, job);
  writing = run.then(() => undefined, () => undefined);
  return run;
}

function lsKey(projectId: string, file: 'md' | 'state'): string {
  return `${LS_PREFIX}.${projectId}.${file}`;
}

async function fileFor(projectId: string, name: string): Promise<string> {
  return `${await memoryDir(safeId(projectId))}/${name}`;
}

/** Where the project memory file a write just landed in actually is, said the
 *  way a reader can open it. Absolute on a real app, and the relative form
 *  outside Tauri where the write went to localStorage and no file exists. */
async function writtenPath(projectId: string): Promise<string> {
  if (!isTauri()) return `projects/${safeId(projectId)}/memory/project.md`;
  return fileFor(projectId, 'project.md');
}

/** Why a read was refused, in the platform's own words. */
function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function readMemoryFile(projectId: string, name: string, ls: 'md' | 'state'): Promise<MemoryRead> {
  if (!isTauri()) {
    try {
      const held = localStorage.getItem(lsKey(safeId(projectId), ls));
      return held === null ? { kind: 'none' } : { kind: 'text', text: held };
    } catch (err) {
      return { kind: 'unreadable', detail: reason(err) };
    }
  }
  let path: string;
  try {
    path = await fileFor(projectId, name);
    /* `exists` first, so a missing file is PROVEN missing rather than
     * inferred from a refusal. A read that fails after `exists` said true
     * is the unreadable case, with the refusal named. */
    if (!(await exists(path))) return { kind: 'none' };
  } catch (err) {
    return { kind: 'unreadable', detail: reason(err) };
  }
  try {
    return { kind: 'text', text: await readTextFile(path) };
  } catch (err) {
    return { kind: 'unreadable', detail: reason(err) };
  }
}

async function writeMemoryFile(projectId: string, name: string, ls: 'md' | 'state', text: string): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem(lsKey(safeId(projectId), ls), text);
    return;
  }
  const path = await fileFor(projectId, name);
  await ensureDir(path.slice(0, path.lastIndexOf('/')));
  const tmp = `${path}.tmp`;
  await writeTextFile(tmp, text);
  await rename(tmp, path);
}

/** The curated conclusions, memory/project.md. */
export async function readProjectMemory(projectId: string): Promise<MemoryRead> {
  return readMemoryFile(projectId, 'project.md', 'md');
}

export async function writeProjectMemory(projectId: string, text: string): Promise<void> {
  await chain(() => writeMemoryFile(projectId, 'project.md', 'md', text));
}

/** Append one curated conclusion without replacing what the project already
 * remembers. An unreadable file is a refusal, never permission to overwrite
 * it with a new first entry. */
export async function appendProjectMemoryRecord(
  projectId: string,
  record: ProjectMemoryRecord,
): Promise<ProjectMemoryWrite> {
  return chain(async () => {
    if (!record.conclusion.trim()) throw new Error('the conclusion is empty');
    if (record.conclusion.length > PROJECT_MEMORY_CONCLUSION_MAX_CHARS) {
      throw new Error(`the conclusion is longer than ${PROJECT_MEMORY_CONCLUSION_MAX_CHARS} characters`);
    }
    const seat = record.seat.trim();
    if (!seat || /[\u0000-\u001f\u007f]/.test(seat)) {
      throw new Error('the seat name is empty or contains a control character');
    }
    if (!record.at || !Number.isFinite(Date.parse(record.at))) {
      throw new Error('the record time is not an ISO timestamp');
    }

    const held = await readProjectMemory(projectId);
    if (held.kind === 'unreadable') {
      throw new Error(`project memory could not be read (${held.detail})`);
    }
    const entry = `### ${record.at} | ${seat}\n${record.conclusion}`;
    const before = held.kind === 'text' ? held.text.replace(/\s+$/, '') : '';
    const next = before ? `${before}\n\n${entry}\n` : `${entry}\n`;
    await writeMemoryFile(projectId, 'project.md', 'md', next);
    return {
      entry,
      

      path: await writtenPath(projectId),
      created: held.kind === 'none',
    };
  });
}

/**
 * The structured metadata, memory/state.json, parsed defensively: a file
 * that is not a JSON object answers `unreadable` with the parse named,
 * never a silent empty object. Unknown keys are the value: the caller gets
 * the whole object and writes the whole object back, which is how a newer
 * build's keys survive an older build's rewrite.
 */
export async function readMemoryState(
  projectId: string,
): Promise<{ kind: 'state'; state: Record<string, unknown> } | { kind: 'none' } | { kind: 'unreadable'; detail: string }> {
  const read = await readMemoryFile(projectId, 'state.json', 'state');
  if (read.kind !== 'text') return read;
  try {
    const parsed: unknown = JSON.parse(read.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind: 'unreadable', detail: 'state.json is not a JSON object' };
    }
    return { kind: 'state', state: parsed as Record<string, unknown> };
  } catch {
    return { kind: 'unreadable', detail: 'state.json did not parse as JSON' };
  }
}

export async function writeMemoryState(projectId: string, state: Record<string, unknown>): Promise<void> {
  await writeMemoryFile(projectId, 'state.json', 'state', `${JSON.stringify(state, null, 2)}\n`);
}
