/* Which surface each project's middle band shows.
 *
 * A second store rather than more keys on useStore, on the wiring's own order
 * (CHAT_WIRING A2): `proj` and `agent` keep their meaning exactly where they
 * are, and this store holds the third fact beside them, the active
 * ProjectSurfaceSelection, plus two memories that make switching honest:
 *
 *   - `surfaceByProject` is the per project preference. Reopening a project
 *     returns to the surface last used there, and it survives a restart
 *     because persist.ts writes it into estate.json beside `collapsed`,
 *     which is the same class of thing: how the operator left a project
 *     sitting, keyed by project id.
 *   - `lastAgentByProject` remembers which seat the operator left when a chip
 *     took them to chat or the browser, so returning to the agent surface
 *     returns to that seat. Runtime memory only: across a restart the
 *     estate's own `agent` key is the remembered seat, exactly as before.
 *
 * It holds NO chat data and NO browser data. Surfaces are navigation.
 *
 * Navigation transitions live beside the main store. Each transition computes
 * both stores' next facts before either write and commits the surface during
 * the main store notification, before later subscribers can read the pair.
 */

import { create } from 'zustand';
import { SEED_PROJECTS } from '../data/estate.seed';
import { isRestorableSurface, type ProjectSurfaceKind, type ProjectSurfaceSelection } from '../types/surfaces';

/**
 * Why the browser chip and the browser surface's controls refuse, in this
 * build, stated once so the chip's tip, the panel and every control say the
 * same sentence.
 *
 * A BUILD fact, not a probe result: nothing here claims to have looked for
 * Chromium, and nothing invents a discovery that never ran.
 *
 * THE SENTENCE MOVED ON 2026-08-22 and the move is the point. It used to say
 * the browser runtime had not landed in this build, and after PR G's first
 * commit that was false: `crates/dmux-browser` had landed, with its state
 * machine, its loopback proof and its tab reconciliation. What is still true
 * is narrower, and the sentence now says exactly it: the crate exists and no
 * Tauri command connects it to this window. The next commit that changes that
 * changes this line, and `useBrowserStore.PROFILE_CREATION_LANDED` is the
 * matching flag on the store's side.
 */


export const BROWSER_RUNTIME_ABSENT = 'This control has no command behind it yet, so pressing it would do nothing.';

/* BROWSER_HARNESS_ABSENT STOOD HERE AND IT IS GONE (2026-08-25). It was the
 * sentence the rail's browser chip wore while the web harness could hold no
 * runtime, and the workspace door retired that chip: the globe is half of one
 * control now and the browser's own named door is in the project row menu.
 * Nothing refuses BEFORE the press any more, because the browser surface names
 * its own absence once it is on screen, which is where a build fact about a
 * missing runtime belongs and where the surface's own test already held it. A
 * second copy of that sentence with no control under it is how a refusal drifts
 * out of step with the thing that refuses. */

/** The selection a bare kind means for `projectId`. `agent` needs a seat, so
 *  it is the one kind with a second id. */
export function selectionFor(
  kind: ProjectSurfaceKind,
  projectId: string,
  agentId: string,
): ProjectSurfaceSelection {
  if (kind === 'agent') return { kind: 'agent', projectId, agentId };
  return { kind, projectId };
}

export interface SurfaceState {
  /** What the middle band is showing. Always present: the app opens on the
   *  agent surface of the restored selection. */
  surface: ProjectSurfaceSelection;
  /** The surface last used per project. Persisted (estate.json `surfaces`). */
  surfaceByProject: Record<string, ProjectSurfaceKind>;
  /** The seat the operator left per project, for the return trip. Runtime. */
  lastAgentByProject: Record<string, string>;
  setSurface: (sel: ProjectSurfaceSelection) => void;
  /**
   * Adopt what the estate file remembered, then land the active surface on
   * the restored project's own preference. Called by persist.ts once, after
   * the main store hydrates, with the restored `proj` and `agent`.
   */
  hydrateSurfaces: (byProject: Record<string, ProjectSurfaceKind>, proj: string, agent: string) => void;
}

function initialSurface(): ProjectSurfaceSelection {
  return {
    kind: 'agent',
    projectId: SEED_PROJECTS[0].id,
    agentId: SEED_PROJECTS[0].agents[0].id,
  };
}

export const useSurfaceStore = create<SurfaceState>((set) => ({
  surface: initialSurface(),
  surfaceByProject: {},
  lastAgentByProject: {},

  setSurface: (sel) => set((s) => ({
    surface: sel,
    surfaceByProject: { ...s.surfaceByProject, [sel.projectId]: sel.kind },
    lastAgentByProject: sel.kind === 'agent'
      ? { ...s.lastAgentByProject, [sel.projectId]: sel.agentId }
      : s.lastAgentByProject,
  })),

  hydrateSurfaces: (byProject, proj, agent) => set(() => {
    const kept: Record<string, ProjectSurfaceKind> = {};
    for (const [id, kind] of Object.entries(byProject)) if (isRestorableSurface(kind)) kept[id] = kind;
    /* The restored project reopens on the surface it was left on. A project
     * with no preference, or a mangled one, opens on the agent surface, which
     * is the app as it has always been. */
    const kind = kept[proj] ?? 'agent';
    return {
      surfaceByProject: kept,
      surface: selectionFor(kind, proj, agent),
      lastAgentByProject: agent ? { [proj]: agent } : {},
    };
  }),
}));
