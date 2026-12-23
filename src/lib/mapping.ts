/* The one rule about mapping a seat onto a CMUX workspace.
 *
 * It lives here rather than inside a dialog because it used to be spelled twice:
 * Add Project carried its own weaker check - project-id uniqueness and a
 * non-empty workspace - and happily mapped a second seat onto a workspace the
 * estate already held. Two copies of a rule is how that happened, so there is
 * one copy. Add Project creates no seats at all now (Stage D), which leaves Add
 * Agent as the only caller; the rule stays here anyway, because where a rule
 * lives is what decided the defect and one caller is not a reason to inline it
 * back into a dialog.
 *
 * The answer is read from the estate, never from a rendered list: a list is a
 * render, and the estate is the fact.
 */

import type { Project } from '../types/estate';

/** The seat id a workspace produces. Mapping is one seat per workspace, so the
 *  id is derived rather than typed.
 *
 *  IT DERIVES THE ID AT BIRTH AND THE ID MAY NEVER MOVE, so after a seat is
 *  re-pointed by its launch line the two disagree by design: the id keys
 *  `sessions` and `images['agent:<id>']`, and `readEstateText` deletes a session
 *  with no live seat, so a rekey would destroy the seat's tabs and layout on the
 *  next launch. Every reader that treats a seat id as a workspace is therefore
 *  wrong; see SEAT-LIFECYCLE-decision.md §13.10. */
export function seatIdFor(workspace: string): string {
  return workspace.replace(/\./g, '-');
}

/**
 * Why this workspace cannot be mapped in THIS estate, or null when it is free.
 *
 * Two questions, because a seat has two identities: the workspace CMUX knows it
 * by, and the id that keys its session, its avatar and its status routing. A
 * workspace nothing has mapped can still derive an id another seat already
 * answers to - `dovetail` and `dovetail-ai` both derive `dovetail-ai` - and
 * taking it would hand the new seat the other one's tabs on the next launch.
 *
 * ESTATE-WIDE and not per project. A seat id has to be unique across the file
 * because `sessions` and `images` are flat maps keyed by it, and a workspace
 * name only has to be unique on its own HOST - but two projects on two hosts
 * with a same-named lane would still collide here, and this refuses that
 * conservatively rather than reasoning about which host each is on. Named as a
 * limit rather than left as a surprise.
 *
 * `exceptSeatId` IS THE SEAT BEING RE-POINTED, and it exempts both arms for two
 * different reasons. The workspace arm: a seat re-saving its own launch line
 * would otherwise be told it clashes with itself. The id arm: a re-point KEEPS
 * the seat's id, so no id is being minted and the clash the second question asks
 * about cannot arise - `seatIdFor` derives an id at BIRTH and after a re-point
 * it no longer describes the workspace at all. Absent means a CREATE, where both
 * questions are live because a new id really is about to be taken.
 */
export function mappingConflict(
  projects: Project[],
  workspace: string,
  exceptSeatId?: string,
): string | null {
  if (!workspace) return null;
  const seatId = seatIdFor(workspace);
  for (const p of projects) {
    for (const a of p.agents) {
      if (exceptSeatId && a.id === exceptSeatId) continue;
      if (a.workspace === workspace) return `${workspace} is already mapped to ${a.name} · ${p.name}`;
      if (!exceptSeatId && a.id === seatId) {
        return `seat id ${seatId} is already taken by ${a.name} · ${p.name}`;
      }
    }
  }
  return null;
}

/* ---- the same rule, asked about a PROJECT ----
 *
 * A project has two identities and both have to hold. Its id keys the estate
 * file, the session map and the image store, so it must be non-empty and
 * unique. Its name is the only thing the rail ever shows, so two projects
 * carrying the same visible name are indistinguishable to the operator even
 * when their ids differ — which is exactly what a legacy or hand-authored id
 * spelled under a different normalisation produces. Both are refused here,
 * in one place, for the same reason `mappingConflict` is one place.
 */

/** The project id a client name derives to. ASCII lower-alphanumeric, because
 *  that is what the estate file, the tmux session names and the `proj:<id>`
 *  image keys have always held. A name that derives to nothing is NOT mangled
 *  into a substitute — `projectConflict` refuses it and says so. */
export function projectIdFor(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** The spelling two display names are compared under: trimmed, inner runs of
 *  whitespace collapsed, case folded. Deliberately NOT the id — comparing ids
 *  is what let `Round Eight Ω` (`round-eight`) and `Round Eight Ω`
 *  (`roundeight`) both exist under one visible name. */
export function normalizedProjectName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

/** Why this client name cannot become a project, or null when it can.
 *
 *  An empty or whitespace-only name returns null: that is the form's own
 *  emptiness rule and it already says so by leaving CREATE off, so this would
 *  only add a scolding notice to an untouched field. Everything else that can
 *  make a name uncreatable is answered here, from the estate as it stands at
 *  the moment of the call — render or submit. */
export function projectConflict(projects: Project[], name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const id = projectIdFor(trimmed);
  if (!id) {
    return `${trimmed} has no letters or digits to build a project id from · add at least one a to z or 0 to 9 character`;
  }
  const label = normalizedProjectName(trimmed);
  for (const p of projects) {
    if (p.id === id) return `a project with id ${id} already exists · ${p.name}`;
    if (normalizedProjectName(p.name) === label) return `a project named ${p.name} already exists`;
  }
  return null;
}
