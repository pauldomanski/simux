/* THE BROWSER OF A PROJECT, BY NAME (browser build 1, 14 Oct 2026).
 *
 * Each project's browser has ONE page, held as a record of its own in the store
 * (`browserPages`), never as a pane of a seat's tab, so it never shows in the
 * older tab strip. The native half names a page's view from the name it is
 * given (src-tauri/src/webtab.rs label_of, and `label_for` in crates/dmux-webtab:
 * the view's label is "webtab-" and the name, and the name may hold only a to z,
 * A to Z, 0 to 9, a dash and an underscore, at most 64 bytes). This module makes
 * that name and answers which project's browser a lane belongs to; it holds no
 * state.
 *
 * GENERAL IS THE ABSENCE OF A PROJECT, NEVER A WORD. A lane in no project uses
 * General's browser, whose name is the bare word below; a project is always the
 * word, a dash and its id, so a project whose id is "general" ("browser-general")
 * can never be mistaken for General ("browser").
 */

import type { Project } from '../types/estate';

/** The view name of General's browser: the browser of a lane in no project. */
export const GENERAL_BROWSER_VIEW = 'browser';

/** What every project's view name starts with, before its id. */
export const BROWSER_VIEW_PREFIX = 'browser-';

/** The longest pane name the native half accepts for a view. */
const PANE_NAME_MAX = 64;

/**
 * The view name of the browser of project `projectId`, or of General's when
 * `projectId` is null. Null too for an id the native half could not name: empty,
 * a character outside a to z, 0 to 9, dash and underscore, or too long once the
 * prefix is on. A caller then opens nothing, and never falls back to General,
 * the same refusal the native half gives an id it cannot read.
 *
 * It can never equal the id `mkPane` gives a real pane, which is always
 * "pane-" and a number: every name here starts with "browser", and no name
 * starts with "pane-". So the watcher that closes the view of a tab that went
 * (armWebTabs) can never mistake one for the other.
 */
export function browserViewName(projectId: string | null): string | null {
  if (projectId === null) return GENERAL_BROWSER_VIEW;
  const name = `${BROWSER_VIEW_PREFIX}${projectId}`;
  if (!/^[a-z0-9_-]+$/.test(projectId) || name.length > PANE_NAME_MAX) return null;
  return name;
}

/** The id of the project that holds lane `agentId`, or null for a lane in no
 *  project (which is General's browser), as `openWebTab` finds it. */
export function browserProjectOf(
  projects: readonly Pick<Project, 'id' | 'agents'>[],
  agentId: string,
): string | null {
  return projects.find((p) => p.agents.some((a) => a.id === agentId))?.id ?? null;
}
