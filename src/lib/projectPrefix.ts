


import type { Project } from '../types/estate';

/** Two to eight lowercase letters or digits. The rail reads it in mono beside
 *  the client name, and it leads every session name the project makes. */
export const PREFIX_RULE = /^[a-z0-9]{2,8}$/;

/** The longest slug a display name contributes to a session name. */
const SLUG_MAX = 40;

/** Whether a stored or typed prefix is one this app will use. */
export function validPrefix(prefix: unknown): prefix is string {
  return typeof prefix === 'string' && PREFIX_RULE.test(prefix);
}

/** The ASCII words of a client name, lowercased. `Dovetail` is two words
 *  and `Globex` is two; `vandelay` is two as well. */
export function prefixWords(name: string): string[] {
  return name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Every prefix this name could take, best first.
 *
 * Two or more words give their initials (`Globex` is `pb`, `Acme
 * Brands` is `mb`, `Dovetail` is `da`); a collision lengthens the first
 * word's share (`bls`, then `blus`). One word gives its first two letters
 * (`Initech` is `ba`), then three, then four. When every spelling is taken a
 * digit follows the shortest one, so the list never runs dry for a caller
 * that has to answer. Empty for a name with no letters or digits, which the
 * project name rule already refuses.
 */
export function prefixCandidates(name: string): string[] {
  const words = prefixWords(name);
  if (words.length === 0) return [];
  const out: string[] = [];
  const push = (candidate: string) => {
    const clipped = candidate.slice(0, 8);
    if (PREFIX_RULE.test(clipped) && !out.includes(clipped)) out.push(clipped);
  };
  if (words.length === 1) {
    const [word] = words;
    push(word.slice(0, 2));
    push(word.slice(0, 3));
    push(word.slice(0, 4));
    if (word.length < 2) push(`${word}${word}`);
  } else {
    const rest = words.slice(1, 3).map((word) => word[0]).join('');
    push(`${words[0][0]}${rest}`);
    push(`${words[0].slice(0, 2)}${rest}`);
    push(`${words[0].slice(0, 3)}${rest}`);
  }
  const base = out[0] ?? `${words[0].slice(0, 2)}`;
  for (let n = 2; n < 100; n += 1) push(`${base}${n}`);
  return out;
}

/** The prefix a client name derives to before any collision is considered. */
export function derivedPrefix(name: string): string {
  return prefixCandidates(name)[0] ?? '';
}

/** The first candidate nothing in `taken` holds. */
export function uniquePrefix(name: string, taken: Iterable<string>): string {
  const held = new Set(taken);
  return prefixCandidates(name).find((candidate) => !held.has(candidate)) ?? '';
}



export function projectPrefixes(projects: readonly Project[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const project of projects) {
    if (validPrefix(project.prefix)) {
      out.set(project.id, project.prefix);
      taken.add(project.prefix);
    }
  }
  for (const project of projects) {
    if (out.has(project.id)) continue;
    const prefix = uniquePrefix(project.name, taken);
    out.set(project.id, prefix);
    if (prefix) taken.add(prefix);
  }
  return out;
}

/** One project's effective prefix, or '' for a project this estate does not
 *  hold or a name nothing can be derived from. */
export function projectPrefix(projects: readonly Project[], projectId: string): string {
  return projectPrefixes(projects).get(projectId) ?? '';
}

/**
 * Why this prefix cannot be saved on this project, or null when it can.
 *
 * `exceptId` is the project being edited, so its own current prefix does not
 * read as a clash with itself. An empty prefix is refused too: a project
 * with no prefix would name its seats `-website`.
 */
export function prefixConflict(
  projects: readonly Project[],
  prefix: string,
  exceptId?: string,
): string | null {
  const typed = prefix.trim();
  if (!validPrefix(typed)) {
    return 'a prefix is two to eight lowercase letters or digits';
  }
  for (const [id, held] of projectPrefixes(projects)) {
    if (id === exceptId) continue;
    if (held === typed) {
      const owner = projects.find((project) => project.id === id);
      return `prefix ${typed} is already used by ${owner?.name ?? id}`;
    }
  }
  return null;
}

/** A display name as a session name segment: lowercase, runs of anything
 *  else become one dash, no dash at either end, at most forty characters. */
export function laneSlug(name: string): string {
  return name.trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

/**
 * The session name a seat takes: `<prefix>-<slug>`, with a numbered suffix
 * only when that exact name is taken (`globex-website`, then `globex-website-2`).
 * A slug already starting with `<prefix>-` keeps that prefix once.
 *
 * `taken` is every name the caller knows about: the sessions the project's
 * host listed and the workspaces the estate already maps. Blank when the
 * name slugs to nothing, which is the form's own emptiness rule.
 */
export function laneNameFor(prefix: string, name: string, taken: Iterable<string>): string {
  const slug = laneSlug(name);
  if (!slug) return '';
  const base = prefix && !slug.startsWith(`${prefix}-`) ? `${prefix}-${slug}` : slug;
  const held = new Set(taken);
  if (!held.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base}-${n}`;
    if (!held.has(candidate)) return candidate;
  }
  return base;
}
