


import { fileName, plainName, plainSentence } from './plainWords';
import { CHAT_TOOL_FAILURE_DETAILS } from '../types/chat';
import type { ChatContentBlock, FlowIcon } from '../types/chat';

/**
 * WHAT A ROW SAYS WHEN THE SEAT'S OWN WORDS CANNOT BE SHOWN.
 *
 * Codex critic V refused this round because raw seat strings reached the
 * screen. `lib/plainWords` reads every one of them and answers nothing for a
 * machine line, and this is what the row says instead: the plain true thing
 * the icon already knows, claiming no detail at all. A row that says
 * `Ran a command` is worth more than a row that says
 * `npx vitest run --no-file-parallelism`.
 */
const PLAINLY: Record<FlowIcon, string> = {
  command: 'Ran a command',
  skill: 'Used a skill',
  search: 'Searched the files',
  tasks: 'Updated the task list',
  agents: 'Started a worker',
  file: 'Read a file',
  page: 'Visited a page',
  failure: 'The tool could not finish',
  thought: 'Thought it through',
};

/**
 * THE ROWS WHOSE SENTENCE IS ENTIRELY OURS.
 *
 * A search's subject is a pattern or a query, and neither is ever prose: the
 * critic caught `Searched for liveRow` and `Searched the web for vitest
 * sequential` on screen, and no formatter can tell a tool's name from an
 * ordinary word. So these rows relay nothing at all. The block's text is kept
 * only when it is one of the sentences this build itself writes, which is what
 * lets a web search stay a web search without letting its query through.
 */
const OURS: Partial<Record<FlowIcon, readonly string[]>> = {
  search: ['Searched the files', 'Searched the web'],
  tasks: ['Updated the task list'],
  failure: CHAT_TOOL_FAILURE_DETAILS,
};

/** One row of the turn's timeline. */
export interface FlowStep {
  icon: FlowIcon;
  text: string;
  toolId?: string;
  state?: 'failed' | 'denied';
  action?: string;
  /** The file this row is about, where the row is about one. A read is not a
   *  delivery, so it earns no card, but the file is still worth opening and
   *  the row is the door onto it (the receipt it replaces was one). */
  path?: string;
}

/** One tile of the agents card. */
export interface FlowAgent {
  id: string;
  task: string;
  status: string;
  done: boolean;
}



export const RECEIPT_WORDS = 'Received, starting';

/** The blocks the progress block gathers, and only those.
 *
 *  The answer's own prose, the files it delivered, the pages it visited, the
 *  tasks it put up and any error it ended on stay in the thread as themselves.
 *  Each of those is a DOOR the operator presses, carrying its own durable
 *  record, and a second copy of one inside a timeline would be a second answer
 *  to where it opens. A file the turn only READ is not a delivery, so it is a
 *  row, and the row is the door the receipt it replaced was. */
export function isFlowBlock(block: ChatContentBlock): boolean {
  switch (block.kind) {
    case 'thinking':
    case 'step':
    case 'agent':
    case 'read':
    case 'tool-outcome':
    case 'tool-denial':
      return true;
    default:
      return false;
  }
}

/** Did this pass share any words? A pass that shared none says nothing. */
function passSpoke(block: ChatContentBlock): boolean {
  return block.kind === 'thinking' && block.text.trim() !== '';
}

/** What one step row says, composed here and relayed nowhere. */
function stepWords(icon: FlowIcon, text: string): string {
  const ours = OURS[icon];
  if (ours) return ours.includes(text.trim()) ? text.trim() : PLAINLY[icon];
  return plainSentence(text) ?? PLAINLY[icon];
}

/** The timeline, one row per step, in the order the steps happened.
 *
 *  The agents are absent on purpose: they have a card of their own directly
 *  under these rows, and a row per agent beside it would say the same fact
 *  twice in the same block. */
export function flowSteps(blocks: readonly ChatContentBlock[]): FlowStep[] {
  const out: FlowStep[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case 'step':
        /* COMPOSED AT THE POINT OF DRAWING, whatever wrote the block. A thread
         * file written by an older build, or a seat that phrases its own tool
         * call badly, both reach this line, and neither gets to put a machine
         * word on his screen. */
        out.push({
          icon: block.icon,
          text: stepWords(block.icon, block.text),
          ...(block.toolId ? { toolId: block.toolId } : {}),
        });
        break;
      case 'read':
        out.push({
          icon: 'file',
          text: `Read ${fileName(block.path)}`,
          path: block.path,
          ...(block.toolId ? { toolId: block.toolId } : {}),
        });
        break;
      case 'tool-outcome':
        if (block.outcome.status === 'failed') {
          out.push({
            icon: 'failure',
            text: stepWords('failure', block.outcome.detail),
            state: 'failed',
            toolId: block.toolId,
          });
        } else if (block.outcome.status !== 'pending' || !block.receipt) {
          break;
        } else if (block.receipt.kind === 'wrote') {
          out.push({
            icon: 'file', text: `Saving ${fileName(block.receipt.path)}`, toolId: block.toolId,
          });
        } else if (block.receipt.kind === 'read') {
          out.push({
            icon: 'file', text: `Reading ${fileName(block.receipt.path)}`, toolId: block.toolId,
          });
        } else {
          out.push({ icon: 'page', text: 'Fetching a page', toolId: block.toolId });
        }
        break;
      case 'tool-denial':
        out.push({
          icon: 'failure',
          text: block.outcome.detail,
          state: 'denied',
          action: block.outcome.action,
          toolId: block.toolId,
        });
        break;
      case 'thinking':
        if (passSpoke(block)) out.push({ icon: 'thought', text: 'Thought it through' });
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * THE TIMELINE AS IT IS DRAWN: the steps in order, with the agents card in the
 * ONE place the workers started.
 *
 * Drawn last, the card is pushed down the page by every row that lands after
 * it, and a card that moves while its own chips are changing their words is
 * exactly the jump the brief forbids. Measured in the browser walk before this
 * existed: the card and all four tiles travelled 33 pixels between the two
 * second and the four second frame, because one file read landed above them.
 *
 * The card's place is the first agent block's place, so every later step lands
 * UNDER it and nothing above a landing row ever moves.
 */
export type FlowRow =
  | { kind: 'step'; step: FlowStep }
  | { kind: 'agents' };

export function flowRows(blocks: readonly ChatContentBlock[]): FlowRow[] {
  const out: FlowRow[] = [];
  let placed = false;
  for (const block of blocks) {
    if (block.kind === 'agent') {
      if (!placed) {
        out.push({ kind: 'agents' });
        placed = true;
      }
      continue;
    }
    for (const step of flowSteps([block])) out.push({ kind: 'step', step });
  }
  return out;
}

/** The tiles, one per agent, keyed so a later word replaces an earlier one in
 *  the same place rather than pushing a second tile in beside it. */
export function flowAgents(blocks: readonly ChatContentBlock[]): FlowAgent[] {
  const order: string[] = [];
  const held = new Map<string, FlowAgent>();
  for (const block of blocks) {
    if (block.kind !== 'agent') continue;
    if (!held.has(block.agentId)) order.push(block.agentId);
    held.set(block.agentId, {
      id: block.agentId,
      /* THE SAME RULE ON THE TILES, and the task is held to the stricter half
       * of it. A worker's task is a SENTENCE the caller wrote, so anything
       * that is not one is not a description: `general-purpose` is a worker
       * type, and the lane lead's ruling of 2026-08-26 keeps worker types
       * banned. A worker running unnamed is still a fact the card must show,
       * and the tile says exactly that. */
      task: plainSentence(block.task) ?? 'A worker',
      status: plainSentence(block.status) ?? plainName(block.status) ?? 'Working',
      done: block.done === true,
    });
  }
  return order.map((id) => held.get(id)!);
}

/** `1 command` or `5 commands`, with `a` for the single one, which is how a
 *  person reads a list of things they just did. */
function count(n: number, one: string, many: string): string {
  if (n !== 1) return `${n} ${many}`;
  return `${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}`;
}

/**
 * THE SUMMARY LINE, in outcomes.
 *
 * Cowork's own line is the model: "Ran 5 commands, updated tasks, used a
 * skill". Verbs the seat did, counts a person cares about, nothing about how
 * any of it was carried out. The first clause carries the capital and the rest
 * run on in lower case, so the whole thing reads as one sentence.
 */
export function flowSummary(blocks: readonly ChatContentBlock[]): string {
  let commands = 0;
  let skills = 0;
  let searches = 0;
  let reads = 0;
  let tasks = 0;
  let failed = 0;
  let denied = 0;
  let thought = false;
  for (const block of blocks) {
    switch (block.kind) {
      case 'step':
        if (block.icon === 'command') commands += 1;
        else if (block.icon === 'skill') skills += 1;
        else if (block.icon === 'search') searches += 1;
        else if (block.icon === 'tasks') tasks += 1;
        break;
      case 'read': reads += 1; break;
      case 'tool-outcome': if (block.outcome.status === 'failed') failed += 1; break;
      case 'tool-denial': denied += 1; break;
      case 'thinking': if (passSpoke(block)) thought = true; break;
      default: break;
    }
  }
  const agents = flowAgents(blocks).length;
  const parts: string[] = [];
  if (commands > 0) parts.push(`ran ${count(commands, 'command', 'commands')}`);
  if (agents > 0) parts.push(`ran ${count(agents, 'agent', 'agents')}`);
  if (reads > 0) parts.push(`read ${count(reads, 'file', 'files')}`);
  if (searches > 0) parts.push(`ran ${count(searches, 'search', 'searches')}`);
  if (tasks > 0) parts.push('updated tasks');
  if (skills > 0) parts.push(`used ${count(skills, 'skill', 'skills')}`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (denied > 0) parts.push(`${denied} denied`);
  if (parts.length === 0 && thought) parts.push('thought it through');
  if (parts.length === 0) return '';
  const line = parts.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The present tense of one step's glyph, for the foot line. */
const DOING: Record<FlowIcon, string> = {
  command: 'running a command',
  skill: 'using a skill',
  search: 'searching',
  tasks: 'putting up a task',
  agents: 'starting a worker',
  file: 'reading a file',
  page: 'reading a page',
  failure: 'finishing a tool',
  thought: 'thinking it over',
};

/** What the turn is doing right now, from the last thing it said. */
function doingNow(blocks: readonly ChatContentBlock[]): string {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    switch (block.kind) {
      case 'step': return DOING[block.icon];
      case 'read': return `reading ${fileName(block.path)}`;
      case 'page': return `visiting ${block.title}`;
      case 'task': return 'putting up a task';
      case 'thinking': return 'thinking it over';
      case 'text': return 'writing the answer';
      case 'agent': return 'starting a worker';
      case 'tool-outcome':
        if (block.outcome.status === 'failed') return 'a tool failed';
        if (block.outcome.status !== 'pending' || !block.receipt) return '';
        if (block.receipt.kind === 'wrote') {
          return `saving ${fileName(block.receipt.path)}`;
        }
        if (block.receipt.kind === 'read') {
          return `reading ${fileName(block.receipt.path)}`;
        }
        return 'fetching a page';
      case 'tool-denial': return 'a request was denied';
      default: break;
    }
  }
  return '';
}

/**
 * THE FOOT LINE'S WORDS: what is happening now, in the present.
 *
 * Empty blocks are the receipt, which is the state a turn is in for the frame
 * between his Enter and the seat's first event. More than one agent still
 * going earns Cowork's own opening word, because that is the honest name for
 * what the seat is doing while four of them read at once.
 */
export function flowActivity(blocks: readonly ChatContentBlock[]): string {
  if (blocks.length === 0) return RECEIPT_WORDS;
  const doing = doingNow(blocks);
  if (doing === '') return RECEIPT_WORDS;
  const busy = flowAgents(blocks).filter((a) => !a.done).length;
  const words = busy > 1 ? `Multitasking, ${doing}` : doing;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The elapsed clock, spelled the way a person says it: seconds under a
 *  minute, minutes and seconds over one. Never a fraction, because a tenth
 *  ticking under a turn that runs for minutes is a stopwatch and not a fact. */
export function elapsedWords(ms: number): string {
  const whole = Math.max(0, Math.floor(ms / 1000));
  if (whole < 60) return `${whole}s`;
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
}
