/* The project step's calls into a machine (DESIGN.md S13).
 *
 * ONE ROUTE FOR BOTH MACHINES. A folder is checked and made by the host tools
 * through `runtimeExec`, on This Mac (host `local`, which runs the program
 * locally, receipt T1.2) and on a server alike, so the Git line and the
 * privacy refusal read the same facts everywhere. This Mac adds only the native
 * folder picker.
 *
 * THE VERB is `dmux-agent folder` in host-runtime/agents (T2.3b), printing one
 * JSON value as every runtime program does, to the contract below; the screen's
 * tests run against its fixture in tests/onboarding/projectHarness.ts, and
 * tests/hostRuntime/folder.script.test.ts holds the verb to the contract.
 *
 *   dmux-agent folder check PATH
 *     {"ok":true,"path":ABS,"exists":false}
 *     {"ok":true,"path":ABS,"exists":true,"empty":BOOL,"git":BOOL,"branch":STR|null}
 *   dmux-agent folder create PATH [--new] [--clone URL] [--git BRANCH]
 *     the check answer for the folder it made, plus "created":true. `--new`
 *     refuses a folder that exists (code "exists"); `--clone` clones into a
 *     missing or empty folder; `--git` starts a repository on BRANCH.
 *   dmux-agent folder git PATH --branch BRANCH
 *     starts a repository in a folder that exists; the check answer after it.
 *   dmux-agent folder recent
 *     {"ok":true,"folders":[{"path":ABS,"name":STR}]}: the folders in
 *     ~/Developer, ~/Projects and ~/Code, newest first, at most six.
 *
 * PATH may start with `~/` (a relative PATH is read from the home folder); the
 * answer's `path` is always absolute. `empty` is true for a folder holding
 * nothing but, at most, its own `.git`. A refusal is
 * {"ok":false,"code":C,"message":M}; C is "denied" when the system refused
 * access (macOS privacy), "not_folder", "exists", "outside_home" (create
 * makes folders only inside the home folder), "clone_failed" or
 * "git_failed". */

import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import { callOnboard, runtimeExec } from '../../../lib/onboarding/client';
import { LOCAL_HOST } from '../../../lib/onboarding/types';
import { readAnswer } from '../seats/flow';

/** What a machine said about one folder. */
export type FolderFacts =
  | { kind: 'missing'; path: string }
  | { kind: 'found'; path: string; empty: boolean; git: boolean; branch: string | null; created: boolean };

export type FolderRead =
  | FolderFacts
  | { kind: 'refused'; code: string };

function facts(body: Record<string, unknown>): FolderFacts | null {
  const path = typeof body.path === 'string' ? body.path : '';
  if (!path) return null;
  if (body.exists === false) return { kind: 'missing', path };
  if (body.exists !== true) return null;
  return {
    kind: 'found',
    path,
    empty: body.empty === true,
    git: body.git === true,
    branch: typeof body.branch === 'string' && body.branch ? body.branch : null,
    created: body.created === true,
  };
}

async function folderVerb(host: string, args: string[]): Promise<FolderRead> {
  const answer = readAnswer(await runtimeExec(host, 'dmux-agent', ['folder', ...args]));
  if (!answer.ok) return { kind: 'refused', code: answer.code };
  return facts(answer.body) ?? { kind: 'refused', code: 'unreadable' };
}

export function checkFolder(host: string, path: string): Promise<FolderRead> {
  return folderVerb(host, ['check', path]);
}

export interface MakeOptions {
  /** Refuse a folder that is already there (NEW FOLDER). */
  fresh?: boolean;
  clone?: string;
  /** Start a repository on this branch. */
  git?: string;
}

export function makeFolder(host: string, path: string, options: MakeOptions = {}): Promise<FolderRead> {
  const args = ['create', path];
  if (options.fresh) args.push('--new');
  if (options.clone) args.push('--clone', options.clone);
  if (options.git) args.push('--git', options.git);
  return folderVerb(host, args);
}

export function startGit(host: string, path: string, branch: string): Promise<FolderRead> {
  return folderVerb(host, ['git', path, '--branch', branch]);
}

export interface RecentFolder {
  path: string;
  name: string;
}

/** The chips under CHOOSE FOLDER. Anything but a clean answer is no chips. */
export async function recentFolders(host: string): Promise<RecentFolder[]> {
  const answer = readAnswer(await runtimeExec(host, 'dmux-agent', ['folder', 'recent']));
  if (!answer.ok || !Array.isArray(answer.body.folders)) return [];
  return answer.body.folders.flatMap((row: unknown) => {
    const r = row as Record<string, unknown> | null;
    return r && typeof r.path === 'string' && r.path && typeof r.name === 'string' && r.name
      ? [{ path: r.path, name: r.name }]
      : [];
  }).slice(0, 6);
}

/** The macOS folder picker. Null when the person closed it. */
export async function pickFolder(): Promise<string | null> {
  try {
    const chosen = await openFolderDialog({ directory: true, multiple: false });
    return typeof chosen === 'string' && chosen ? chosen : null;
  } catch {
    return null;
  }
}

/** OPEN PRIVACY SETTINGS: System Settings at Files and Folders. The command is
 *  Track 1's (onboard_open_system_settings, pane `files-and-folders`); its
 *  typed wrapper `openSystemSettings` lives on the Track 1 branch. */
export function openPrivacySettings(): Promise<unknown> {
  return callOnboard('onboard_open_system_settings', { pane: 'files-and-folders' });
}

/** A folder macOS guards with its own question: in Documents, Desktop or
 *  Downloads, spelled from the home folder or from /Users. */
export function macPrivacyFolder(host: string, path: string): boolean {
  if (host.trim() !== LOCAL_HOST) return false;
  return /^(~|\/Users\/[^/]+)\/(Documents|Desktop|Downloads)(\/|$)/.test(path.trim());
}

/** The last part of a folder's path, for NAME and the chips. */
export function folderName(path: string): string {
  const parts = path.trim().replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] ?? '';
}

/** A folder name NEW FOLDER can make: one part, no dots only, no slash. */
export function newFolderPath(name: string): string | null {
  const clean = name.trim();
  if (!clean || clean === '.' || clean === '..' || clean.includes('/')) return null;
  return `~/Projects/${clean}`;
}
