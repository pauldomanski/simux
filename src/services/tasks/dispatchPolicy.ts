


import { appDataDir, join } from '@tauri-apps/api/path';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../../lib/pty';

export const TASK_POLICY_FILE = 'task-policy.json';

/** What the policy needs to know about a project to answer for it. */
export interface PolicyProject {
  id: string;
  /** The project's own directory, which is what a grant can be pinned to. */
  path: string;
  host?: string;
}



export async function autoDispatchAllowed(project: PolicyProject): Promise<boolean> {
  try {
    if (!isTauri()) return false;
    const path = await join(await appDataDir(), TASK_POLICY_FILE);
    const raw = JSON.parse(await readTextFile(path)) as unknown;
    if (!raw || typeof raw !== 'object') return false;
    const table = (raw as { autoDispatch?: unknown }).autoDispatch;
    if (!table || typeof table !== 'object') return false;
    const entry = (table as Record<string, unknown>)[project.id];
    if (entry === true) return true;
    if (!entry || typeof entry !== 'object') return false;
    const named = entry as { path?: unknown; host?: unknown };
    /* An object entry that names nothing is a malformed grant, not a wide one. */
    if (typeof named.path !== 'string' || named.path.length === 0) return false;
    if (named.path !== project.path) return false;
    /* A named host must match too. Blank is the workspace server, on both sides. */
    if (named.host !== undefined && named.host !== (project.host ?? '')) return false;
    return true;
  } catch {
    /* No file, no read, no parse: the loop keeps its CONFIRM control. */
    return false;
  }
}
