/* Read-only open actions.
 *
 * These functions hand a path to macOS, or to the operator's `$EDITOR`, and
 * stop. Nothing here edits, creates or moves a file, and nothing here parses
 * what it opened beyond finding the seat's heading line. (The app is not
 * read-only as a whole any more, because `lib/lanes` creates and destroys the
 * lanes DMUX itself made, but this module is, and that is a property of these
 * functions rather than a slogan borrowed from elsewhere.)
 *
 * Two rules, both learned the hard way:
 *
 *   1. CAPABILITY IS NOT A CALLBACK. A control is enabled when the shell exists
 *      AND the thing it points at exists — never because some component was
 *      handed a function. Callers ask `revealBlock()`/`probeReveal()` first and
 *      disable with the returned reason as the tooltip. A button that silently
 *      does nothing is a lie about capability.
 *   2. NOTHING IS SWALLOWED. Every function here throws on failure, and the
 *      only correct catch is `revealFailed(...)`, which puts the message in
 *      front of the operator. `.catch(() => undefined)` is banned in this file's
 *      callers for the same reason a fabricated terminal is banned.
 */

import { invoke } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { failureText, reportFailure } from './alert';
import { openWebLink } from './webLink';
import type { Agent, Project } from '../types/estate';

/** Tooltip for the disabled state. */
export const NO_SHELL_HINT = 'Needs the SIMUX app. The browser preview cannot open files.';

/** Tauri 2 stamps its bridge on the window; its absence means browser preview. */
export function hasNativeShell(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Where a seat's definition lives. `anchor` is the seat's heading in
 *  AGENTS.md; the core jumps `$EDITOR` to that line. */
export interface DefinitionTarget {
  repoPath: string;
  anchor: string;
}

export function seatDefinition(agent: Agent, project: Project): DefinitionTarget {
  return { repoPath: project.path, anchor: agent.name.toLowerCase() };
}

/** The estate stores paths the way the operator writes them, `~` and all.
 *  macOS-only app, so a literal '/' join is safe. Exported because the doc pane
 *  opens the same paths this file reveals, and two expansions of `~` is two
 *  places for them to disagree about which home. */
export async function expandHome(path: string): Promise<string> {
  if (path !== '~' && !path.startsWith('~/')) return path;
  const home = (await homeDir()).replace(/\/+$/, '');
  return home + path.slice(1);
}

/* ---------- capability ---------- */

/** Why a reveal control cannot run, or null when it can. `checking` is the
 *  honest answer while the core is still looking: unknown, so not offered. */
export type RevealBlock =
  | 'no-shell'
  | 'no-seat'
  | 'bad-path'
  | 'checking'
  | 'unreadable'
  | 'missing-repo'
  | 'missing-file';

/** Short enough for the palette's 10px hint column. */
export const BLOCK_HINT: Record<RevealBlock, string> = {
  'no-shell': 'NEEDS THE APP',
  'no-seat': 'NO SEAT',
  'bad-path': 'BAD PATH',
  checking: 'CHECKING',
  unreadable: 'UNCHECKED',
  'missing-repo': 'NO SUCH REPO',
  'missing-file': 'NO AGENTS.md',
};

/** The long form, for a tooltip. */
export function blockReason(block: RevealBlock, path?: string): string {
  switch (block) {
    case 'no-shell': return NO_SHELL_HINT;
    case 'no-seat': return 'No seat is selected';
    case 'bad-path': return `Not an absolute path: ${path ?? ''}`.trim();
    case 'checking': return 'Checking that the path is there…';
    case 'unreadable': return `SIMUX could not check whether ${path ?? 'the path'} is there`;
    case 'missing-repo': return `No such directory on this Mac: ${path ?? ''}`.trim();
    case 'missing-file': return `No AGENTS.md in ${path ?? ''}`.trim();
  }
}

/** The syntactic half of validity, answerable without touching the disk: the
 *  estate writes repo paths absolute or `~`-rooted, and anything else is a
 *  typo the operator should see before a control offers to act on it. */
export function isRepoPathShaped(path: string | undefined | null): boolean {
  if (!path) return false;
  const p = path.trim();
  return p.startsWith('/') || p === '~' || p.startsWith('~/');
}

/** What the core found at a repo path. Every field is observed, never assumed. */
export interface RevealProbe {
  repoExists: boolean;
  definitionExists: boolean;
  /** The AGENTS.md path that was looked for, absolute. */
  definitionPath: string;
}

/** Ask the core what is actually on disk. Throws outside the native shell —
 *  there is no filesystem to ask, and a guessed answer is worse than none. */
export async function probeReveal(repoPath: string): Promise<RevealProbe> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  return invoke<RevealProbe>('reveal_probe', { repo: await expandHome(repoPath) });
}

/** What a caller knows about the disk: an answer, a check still in flight, or
 *  a check that failed. The last one is NOT the same as "missing" — DMUX says
 *  it could not look rather than reporting an absence it never observed. */
export type ProbeState = RevealProbe | 'checking' | 'unreadable';

/** The blocking reason for a reveal control, or null when it can run. */
export function revealBlock(
  repoPath: string | undefined | null,
  probe: ProbeState,
  target: 'definition' | 'repository',
): RevealBlock | null {
  if (!hasNativeShell()) return 'no-shell';
  if (!repoPath) return 'no-seat';
  if (!isRepoPathShaped(repoPath)) return 'bad-path';
  if (probe === 'checking') return 'checking';
  if (probe === 'unreadable') return 'unreadable';
  if (!probe.repoExists) return 'missing-repo';
  if (target === 'definition' && !probe.definitionExists) return 'missing-file';
  return null;
}

/* ---------- the actions ---------- */

/** What the core did with a definition request — the mirror of
 *  `DefinitionOutcome` in src-tauri/src/reveal.rs. `note` is set when the
 *  editor opened the file but not at the seat's heading; `fallback` is the case
 *  where there was no usable editor at all. */
type DefinitionOutcome =
  | { kind: 'editor'; editor: string; path: string; line: number | null; note: string | null }
  | { kind: 'fallback'; path: string; reason: string };

/**
 * Open the seat's entry in AGENTS.md in `$EDITOR`, at its heading.
 *
 * The anchor is the point of this action — "open the definition" means the
 * seat's section, not the top of a 400-line file. When DMUX cannot honour it
 * (no `$EDITOR`, or one that needs a terminal DMUX has no window to give it)
 * the file still opens, through the OS default, and the operator is told which
 * half of the promise was kept. That notice is not an error the caller has to
 * catch: the file did open.
 */
export async function openAgentDefinition(target: DefinitionTarget): Promise<void> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  const repo = (await expandHome(target.repoPath)).replace(/\/+$/, '');
  const outcome = await invoke<DefinitionOutcome>('reveal_definition', {
    repo,
    anchor: target.anchor,
  });

  if (outcome.kind === 'fallback') {
    await openPath(outcome.path);
    reportFailure(
      `Opened AGENTS.md in the default app instead of your editor, so the "${target.anchor}" heading was not jumped to.`,
      outcome.reason,
    );
    return;
  }
  // The file opened. If the anchor did not, staying quiet about it would leave
  // the operator hunting for a heading DMUX never delivered them to.
  if (outcome.note) reportFailure(outcome.note, outcome.path);
}

/** Reveal the repo in Finder — the `open -R` of the handoff. Throws, with the
 *  path named, when there is nothing there to reveal. */
export async function openRepository(repoPath: string): Promise<void> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  const repo = await expandHome(repoPath);
  const probe = await invoke<RevealProbe>('reveal_probe', { repo });
  if (!probe.repoExists) throw new Error(`no such directory on this Mac: ${repo}`);
  await revealItemInDir(repo);
}



export async function openExternal(target: string): Promise<void> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  const t = target.trim();
  if (/^https?:\/\//i.test(t)) {
    await openWebLink(t);
    return;
  }
  await openPath(await expandHome(t));
}

export interface DocumentOpenReceipt {
  application: string;
  applicationPath: string;
}

/** Open a viewer document in the Mac's registered default browser.
 *
 * This is distinct from `openExternal`: a PDF still belongs in Preview and an
 * unknown file still belongs in its file handler. The viewer row promises an
 * outside browser, so the native side resolves the current HTTP handler and
 * gives that application the local path without activating it. */
export async function openDocumentOutside(target: string): Promise<DocumentOpenReceipt> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  return invoke<DocumentOpenReceipt>('open_document_outside', {
    path: await expandHome(target.trim()),
  });
}

/** The only correct catch for the functions above: the operator is told what
 *  failed and what the OS said about it. Nothing in this file is allowed a
 *  `.catch(() => undefined)`, because a control that silently does nothing is
 *  indistinguishable from one that is broken. */
export function revealFailed(
  what: 'definition' | 'repository' | 'document' | 'link' | 'media',
): (err: unknown) => void {
  const subject = {
    definition: 'the agent definition',
    repository: 'the repository',
    document: 'the document',
    link: 'that link',
    /* The gallery's reveal, which is three steps rather than one: the check,
       the download and the reveal. They share a subject because he pressed one
       control, and the OS sentence beside it names the step that failed. */
    media: 'that file on your Mac',
  }[what];
  return (err: unknown) => {
    reportFailure(mediaHeadline(what, err) ?? `Could not open ${subject}.`, failureText(err));
  };
}



function mediaHeadline(what: string, err: unknown): string | null {
  if (what !== 'media') return null;
  const step = (err as { mediaStep?: unknown } | null | undefined)?.mediaStep;
  switch (step) {
    case 'not-delivered': return 'That file has not finished being delivered yet.';
    case 'no-place': return 'There is nowhere on your Mac for that file to go.';
    case 'fetch': return 'Could not fetch that file from the media door.';
    case 'write': return 'Could not write that file to your Mac.';
    case 'open': return 'Could not open that file on your Mac.';
    default: return null;
  }
}
