/* The project activity log on disk: one append only jsonl per project.
 *
 * The plan's section 12 bus, kept the way every other durable record in this
 * app is kept: one line per event at the end of the file, complete lines
 * only on the way back, a malformed line skipped and counted rather than
 * fatal, and two homes so the browser harness has somewhere honest to put
 * the same text.
 *
 * THE BUS IS BOUNDED BY WHAT PUBLISHES INTO IT, not by this file. The plan's
 * own rule is "do not stream every PTY byte into it", and the enforcement
 * lives at ActivityService, which is the only writer and names its
 * publishers. This layer would happily write a million lines; nothing asks
 * it to.
 */

import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../pty';
import type { ProjectActivityEvent } from '../../types/activity';
import { activityDir, activityFile, ensureDir, safeId } from './projectFiles';

const LS_PREFIX = 'dmux.activity';

function lsKey(projectId: string): string {
  return `${LS_PREFIX}.${projectId}.events`;
}

export interface ActivityRead {
  events: (ProjectActivityEvent & { [key: string]: unknown })[];
  skipped: number;
  partialTail: boolean;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

let writing: Promise<void> = Promise.resolve();

export async function appendActivity(event: ProjectActivityEvent): Promise<void> {
  const line = `${JSON.stringify(event)}\n`;
  const job = async (): Promise<void> => {
    if (!isTauri()) {
      const key = lsKey(safeId(event.projectId));
      localStorage.setItem(key, `${localStorage.getItem(key) ?? ''}${line}`);
      return;
    }
    await ensureDir(await activityDir(event.projectId));
    await writeTextFile(await activityFile(event.projectId), line, { append: true });
  };
  const run = writing.then(job, job);
  writing = run.then(() => undefined, () => undefined);
  await run;
}

export async function readActivity(projectId: string): Promise<ActivityRead> {
  let text: string | null;
  if (!isTauri()) {
    try {
      text = localStorage.getItem(lsKey(safeId(projectId)));
    } catch {
      text = null;
    }
  } else {
    try {
      text = await readTextFile(await activityFile(safeId(projectId)));
    } catch {
      text = null;
    }
  }
  if (!text) return { events: [], skipped: 0, partialTail: false };
  const partialTail = text.length > 0 && !text.endsWith('\n');
  const lines = text.split('\n');
  lines.pop();
  let skipped = 0;
  const events: ActivityRead['events'] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || typeof raw.summary !== 'string') {
      skipped += 1;
      continue;
    }
    events.push(raw as ActivityRead['events'][number]);
  }
  return { events, skipped, partialTail };
}

/** Wait for every activity write already handed over. */
export async function flushActivityFiles(): Promise<void> {
  await writing;
}
