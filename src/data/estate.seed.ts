/* Seed estate.
 *
 * An example estate so a fresh install draws a populated rail before you map
 * your own lanes. Every value here is a placeholder: replace the projects,
 * workspaces and paths with your own, or use Add Project and Add Agent in the
 * app, which write to your own estate file and leave this seed alone.
 *
 * Every `workspace` is a tmux session name on the host DMUX attaches to. A seat
 * whose session does not exist draws dark until the session appears.
 *
 * `path` is the folder the reveal actions open on the Mac. `~` is expanded
 * downstream.
 *
 * `status` is overwritten with a PTY-derived value before first paint, so
 * nothing downstream may treat a seeded status as fact.
 */

import { ADOPTED_LANE, type Agent, type LogoSpec, type Project, type Runtime } from '../types/estate';

function A(
  id: string,
  name: string,
  title: string,
  workspace: string,
  runtime: Runtime,
  model: string,
  desc: string,
  tabs: string[],
): Agent {
  /* Seeded seats start offline. The PTY decides what they really are, and every
   * one of them is ADOPTED: these lanes existed on the workspace server long before
   * DMUX, so nothing here may ever close one. */
  return {
    id, name, title, workspace, runtime, model, status: 'offline', desc, tabs,
    origin: ADOPTED_LANE,
  };
}

export const SEED_PROJECTS: Project[] = [
  {
    id: 'demo-studio',
    name: 'Studio',
    brand: true,
    path: '~/Documents/Studio',
    branch: 'main',
    agents: [
      A('demo-review', 'Auditor', 'Independent Systems Auditor', 'demo-review', 'Codex', 'GPT-5',
        'Reads the work cold. Verifies claims against source and never accepts a self-report as evidence.',
        ['Codex', 'Parity', 'Logs']),
      A('demo-operations', 'System', 'Autonomy Kernel', 'demo-operations', 'Claude Code', 'Opus',
        'Owns the loop: dispatch, watchdog and recovery. Everything scheduled runs through this seat.',
        ['Tasks', 'Status', 'Logs']),
      A('demo-sales', 'Sales', 'Sales & Pipeline', 'demo-sales', 'Claude Code', 'Sonnet',
        'Owns outbound execution, pipeline state and follow-ups.',
        ['Claude', 'Pipeline', 'Logs']),
      A('demo-web', 'Web', 'Web / GEO', 'demo-web', 'Claude Code', 'Sonnet',
        'Website build, deploy and search presence.',
        ['Claude', 'Deploy']),
      A('demo-office', 'House.Ops', 'House Lane', 'demo-office', 'Claude Code', 'Sonnet',
        'Finance and operations. Work that does not belong to a named seat.',
        ['Claude']),
    ],
  },
  {
    id: 'client-a',
    name: 'Client A',
    path: '~/Documents/ClientA',
    branch: 'main',
    agents: [
      A('client-a-sales', 'Sales', 'Client Sales Lane', 'client-a', 'Claude Code', 'Sonnet',
        'Outbound and follow-up for an example client.',
        ['Claude', 'Brief']),
    ],
  },
];

/** Brand logos shipped with the app, keyed by project id. Level 2 of the
 *  avatar fallback. None ship in the public tree: a project without a logo
 *  falls through to its geometric glyph, and a brand project uses the emblem.
 *  Add entries here with files under `public/logos/`. */
export const LOGOS: Record<string, LogoSpec> = {};

/**
 * Lanes the BROWSER HARNESS pretends the estate is running, beside the seeded
 * seats' own.
 *
 * There is no estate link in the browser, so nothing there can be proven and
 * every seat would sit UNPROVEN for the life of the page - literally true and
 * useless, because the harness exists to draw the app's surfaces for review and
 * a rail of hollow rings reviews nothing. `App.tsx` seeds `hostPresence` from
 * this list plus the seeded workspaces, and does it on the harness side of
 * `isTauri()` so nothing may seed presence in the shipped app.
 *
 * It used to be `HARNESS_FREE_WORKSPACES`, feeding the add-agent dialog's
 * adoption chips. Those are gone (Stage D): a seat is created, never adopted,
 * so the only thing a harness lane is good for now is standing in for a session
 * a probe would have sighted. The names are unchanged so a harness screenshot
 * from either side of the round shows the same estate. NAME COLLISIONS are what
 * the create dialog checks a listing for, and in the harness these are the names
 * it will refuse - which is the point: the refusal path is reviewable without a
 * server.
 */
export const HARNESS_LANES = [
  'dovetail.content',
  'dovetail.scout',
  'acme.production',
  'demo.fieldwork',
];
