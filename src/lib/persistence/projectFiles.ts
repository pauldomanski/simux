/* The per project file tree: one place that knows it.
 *
 * CHAT_DATA.md section 3 draws the tree this file resolves:
 *
 *   ~/Library/Application Support/DMUX/
 *     estate.json                      persist.ts's own, untouched here
 *     projects/supervision.json        one estate-wide observer state
 *     projects/<projectId>/
 *       chat/index.json
 *       chat/threads/<threadId>.jsonl
 *       tasks/index.json
 *       tasks/events/<taskId>.jsonl
 *       tasks/settlements.json
 *       memory/project.md
 *       memory/state.json
 *       activity/events.jsonl
 *
 * Bodies stay OUT of estate.json (the plan's section 3.8); this tree is where
 * they live instead. Directories are created on demand by the writer that
 * needs them, never at project creation: an empty project creates nothing in
 * this application support tree, the same rule SETUP_LOGIC keeps for the
 * browser profile. Its repository folder is prepared by lib/projectCreation.
 *
 * The root spelling mirrors persist.ts's `baseDir` by name and on purpose.
 * It is not imported from there because persist.ts is the estate.json owner
 * and this file is the tree's; the handoff pins the location itself, so the
 * spelling is a documented constant of the app, not a private of one module.
 */

import { homeDir } from '@tauri-apps/api/path';
import { exists, mkdir } from '@tauri-apps/plugin-fs';

/** Everything DMUX owns as files lives under here. */
export async function dmuxDir(): Promise<string> {
  const home = (await homeDir()).replace(/\/+$/, '');
  return `${home}/Library/Application Support/DMUX`;
}

/**
 * Refuse an id that could walk the tree. Estate ids are derived slugs
 * (lib/mapping) so a real id always passes; this is the boundary check that
 * keeps a hand-mangled estate.json from turning a project id into a path.
 */
export function safeId(id: string): string {
  if (!id || id.includes('/') || id.includes('\\') || id.includes('..') || id.startsWith('.')) {
    throw new Error(`not a usable id for a project file path: "${id}"`);
  }
  return id;
}

export async function projectDir(projectId: string): Promise<string> {
  return `${await dmuxDir()}/projects/${safeId(projectId)}`;
}

export async function chatDir(projectId: string): Promise<string> {
  return `${await projectDir(projectId)}/chat`;
}

export async function chatIndexFile(projectId: string): Promise<string> {
  return `${await chatDir(projectId)}/index.json`;
}

export async function threadsDir(projectId: string): Promise<string> {
  return `${await chatDir(projectId)}/threads`;
}

export async function threadFile(projectId: string, threadId: string): Promise<string> {
  return `${await threadsDir(projectId)}/${safeId(threadId)}.jsonl`;
}

/** Context snapshots live inside the chat tree: they are chat facts, joined
 *  from messages by `contextSnapshotId` (PR E). */
export async function contextDir(projectId: string): Promise<string> {
  return `${await chatDir(projectId)}/context`;
}

export async function contextFile(projectId: string, snapshotId: string): Promise<string> {
  return `${await contextDir(projectId)}/${safeId(snapshotId)}.json`;
}

export async function memoryDir(projectId: string): Promise<string> {
  return `${await projectDir(projectId)}/memory`;
}

export async function activityDir(projectId: string): Promise<string> {
  return `${await projectDir(projectId)}/activity`;
}

/** Create `dir` if it is not there. The one mkdir the tree uses, recursive,
 *  so a writer needs one call whatever depth it writes at. */
export async function ensureDir(dir: string): Promise<void> {
  if (!(await exists(dir))) await mkdir(dir, { recursive: true });
}

/** Tasks live beside chat in the project tree, not inside it: a task
 *  outlives the thread that proposed it, and most tasks in the estate's
 *  future will not come from a thread at all (TASKS.md section 2). */
export async function tasksDir(projectId: string): Promise<string> {
  return `${await projectDir(projectId)}/tasks`;
}

export async function taskIndexFile(projectId: string): Promise<string> {
  return `${await tasksDir(projectId)}/index.json`;
}

export async function taskSettlementsFile(projectId: string): Promise<string> {
  return `${await tasksDir(projectId)}/settlements.json`;
}

/** One estate-wide supervision document. It is outside a project because its
 *  lease elects one main-window supervisor for every target in the app. */
export async function supervisionFile(): Promise<string> {
  return `${await dmuxDir()}/projects/supervision.json`;
}

export async function taskEventsDir(projectId: string): Promise<string> {
  return `${await tasksDir(projectId)}/events`;
}

export async function taskEventFile(projectId: string, taskId: string): Promise<string> {
  return `${await taskEventsDir(projectId)}/${safeId(taskId)}.jsonl`;
}

/** Where FILE TO BATON parks a packet a person asked to keep.
 *
 *  Under DMUX's own tree on purpose, and it is the same boundary bringToMac
 *  states: this app reads the estate and the one place it writes is its own
 *  working set. A packet filed here is a FILE and nothing more, which is
 *  exactly what the control that writes it says. */
export async function batonDir(projectId: string): Promise<string> {
  return `${await tasksDir(projectId)}/baton`;
}

export async function taskBatonFile(projectId: string, taskId: string): Promise<string> {
  return `${await batonDir(projectId)}/${safeId(taskId)}.md`;
}

/** The project's one activity log: the plan's section 12 bus, append only. */
export async function activityFile(projectId: string): Promise<string> {
  return `${await activityDir(projectId)}/events.jsonl`;
}
