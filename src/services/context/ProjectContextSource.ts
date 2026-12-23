/* The project's own layers: identity, instructions, memory.
 *
 * CHAT_WIRING step E1, the plan's 8.1 and 8.2, the table in CHAT_CONTEXT
 * section 1. Three fragments, cheapest first:
 *
 *   identity      estate.json's own facts, compact, always;
 *   instructions  AGENTS.md, then CLAUDE.md, from the project's CHAT
 *                 WORKSPACE, which is where the turn beside this read is
 *                 running (`chatWorkspaceFor`), capped;
 *   memory        memory/project.md through lib/projectMemory, capped.
 *
 * EVERY REFUSED READ IS A NAMED ABSENCE FRAGMENT, never a silent skip: a
 * context assembled while the instructions were unreachable must carry that
 * fact where the model and the disclosure both see it. The absence names
 * what was asked, where, and the refusal's own words.
 */

import { readRemoteText } from '../../lib/doc';
import { chatWorkspaceFor, hostTarget } from '../../lib/lanes';
import { readProjectMemory } from '../../lib/projectMemory';
import type { Project } from '../../types/estate';
import { LAYER_PRIORITY, type ContextFragment } from '../../types/context';
import { PROJECT_MEMORY_ROUTE_INSTRUCTION } from '../chat/ProjectMemoryRoute';

/** Instruction and memory caps, in characters (roughly tokens times four).
 *  The table says capped; these are the caps, stated once. */
export const INSTRUCTIONS_CAP_CHARS = 16000;
export const MEMORY_CAP_CHARS = 12000;

/**
 * Bound a text and SAY SO in the text itself. The capped line travels with
 * the content, so the fragment as sent, the model's view and the disclosure
 * chip all carry the same admission; a silent truncation would be a drop
 * the disclosure could not show.
 */
export function capText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[capped: the first ${maxChars} of ${text.length} characters]`;
}

/** Memory is append only from chat, so its newest tail is the part a fresh
 * turn must see. The cap line is included inside the bound. */
export function capTailText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const banner = `[capped: showing the newest memory from ${text.length} characters]\n`;
  const kept = Math.max(0, maxChars - banner.length);
  return `${banner}${text.slice(-kept)}`;
}

/** The host the way a sentence should say it: lib/doc's own rule, an empty
 *  target is the workspace server and must never print as nothing.
 *
 *  IT IS THE CHAT'S HOST AND NOT THE LANE'S, because every sentence that uses
 *  it is about a read this turn just performed, and the reads follow the chat
 *  workspace (`chatWorkspaceFor`). A project with no chat block answers the
 *  lane host, exactly as this did before the field existed. */
export function hostWord(project: Pick<Project, 'chat' | 'host' | 'path' | 'hostPath'>): string {
  return hostTarget(chatWorkspaceFor(project).host) || 'the workspace server';
}

function identityFragment(project: Project, at: string): ContextFragment {
  /* WHERE THIS TURN IS, and not where the project's lane is. The model is
   * reading its own working directory off this line, so it has to be the one
   * the CLI was started in. */
  const chat = chatWorkspaceFor(project);
  const live = project.agents.filter((a) => !a.archived);
  const archived = project.agents.length - live.length;
  const names = live.map((a) => a.name);
  const shown = names.length > 12 ? `${names.slice(0, 12).join(', ')} and ${names.length - 12} more` : names.join(', ');
  /* TWO HOSTS IN ONE PROMPT, EACH SAYING WHICH IT IS. The roster below this
   * fragment names the LANE's host for the same project, because that is where
   * its seats attach, and since a project can chat somewhere else the two can
   * differ. Unlabelled they read as a contradiction, and the model would have
   * to guess which one it is standing on. `chat runs on` is the one about the
   * directory above it; `the lane runs on` is the roster's. */
  const lines = [
    `project    ${project.name}`,
    `workspace  ${chat.cwd || '(no control workspace path is named)'}`,
    ...(project.branch ? [`branch     ${project.branch}`] : []),
    `chat runs on ${hostWord(project)}`,
    `seats      ${live.length}${names.length ? ` (${shown})` : ''}${archived > 0 ? `, ${archived} archived` : ''}`,
  ];
  return {
    source: 'project',
    title: 'Project identity',
    content: lines.join('\n'),
    priority: LAYER_PRIORITY.identity,
    provenance: { kind: 'durable', at, detail: 'estate.json' },
  };
}

/** AGENTS.md first, CLAUDE.md second, the first that reads wins. Both
 *  refusals are named when neither does. */
async function instructionsFragment(project: Project, at: string): Promise<ContextFragment> {
  const priority = LAYER_PRIORITY.instructions;
  /* READ FROM THE CHAT WORKSPACE, which is where the turn beside this read is
   * running. AGENTS.md and CLAUDE.md are instructions about the directory the
   * CLI is in; reading another machine's copy would be instructions for
   * somewhere else. */
  const chat = chatWorkspaceFor(project);
  if (!chat.cwd) {
    return {
      source: 'project',
      title: 'Project instructions',
      content: 'Project instructions were not read: this project names no control workspace path.',
      priority,
      provenance: { kind: 'evidence', at, detail: 'estate.json' },
    };
  }
  const host = chat.host;
  const root = chat.cwd.replace(/\/+$/, '');
  const refusals: string[] = [];
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const read = await readRemoteText(host, `${root}/${name}`);
    if (read.kind === 'text') {
      return {
        source: 'project',
        title: `Project instructions (${name})`,
        content: capText(read.text, INSTRUCTIONS_CAP_CHARS),
        priority,
        provenance: { kind: 'durable', at, detail: `${hostWord(project)}:${root}/${name}` },
      };
    }
    refusals.push(`${name}: ${read.detail}`);
  }
  return {
    source: 'project',
    title: 'Project instructions',
    content: `No project instructions were readable from ${hostWord(project)}:${root}.\n${refusals.join('\n')}`,
    priority,
    provenance: { kind: 'evidence', at, detail: `${hostWord(project)}:${root}` },
  };
}

async function memoryFragment(project: Project, at: string): Promise<ContextFragment> {
  const read = await readProjectMemory(project.id);
  const detail = `projects/${project.id}/memory/project.md`;
  const prefix = `${PROJECT_MEMORY_ROUTE_INSTRUCTION}\n\nRecorded conclusions:\n`;
  const withRoute = (body: string): string => (
    `${prefix}${capTailText(body, Math.max(0, MEMORY_CAP_CHARS - prefix.length))}`
  );
  if (read.kind === 'text') {
    return {
      source: 'memory',
      title: 'Project memory',
      content: withRoute(read.text),
      priority: LAYER_PRIORITY.memory,
      provenance: { kind: 'durable', at, detail },
    };
  }
  if (read.kind === 'none') {
    return {
      source: 'memory',
      title: 'Project memory',
      content: withRoute('No project memory has been recorded yet.'),
      priority: LAYER_PRIORITY.memory,
      provenance: { kind: 'durable', at, detail },
    };
  }
  return {
    source: 'memory',
    title: 'Project memory',
    content: withRoute(`Project memory could not be read: ${read.detail}`),
    priority: LAYER_PRIORITY.memory,
    provenance: { kind: 'evidence', at, detail },
  };
}

/** The three always layers, in the table's own order. */
export async function projectFragments(project: Project, now = (): Date => new Date()): Promise<ContextFragment[]> {
  const at = now().toISOString();
  const [instructions, memory] = await Promise.all([
    instructionsFragment(project, at),
    memoryFragment(project, at),
  ]);
  return [
    identityFragment(project, at),
    instructions,
    memory,
  ];
}
