


import type { ChatMessage, ThreadHandover } from '../../types/chat';
import { type ContextFragment, LAYER_PRIORITY } from '../../types/context';
import { estimateTokens, messageTokens } from '../context/tokens';
import { mintMessageId } from './ChatService';

/** The live tail estimate that rotates, against a budget of 136000. It fires
 *  BEFORE the budget starts silently dropping, so the notes are written while
 *  the words are still reaching the model rather than after they were lost. */
export const HANDOVER_AT_TOKENS = 60_000;
/** What stays verbatim after a rotation. */
export const HANDOVER_KEEP_TOKENS = 20_000;
/** Below this many covered messages there is nothing worth writing. */
export const HANDOVER_MIN_COVER = 6;
/** Characters of body, roughly 1500 tokens on the wire. */
export const HANDOVER_BODY_CAP = 6_000;
export const HANDOVER_TITLE = 'Earlier in this conversation';
/** Verbatim quotes are cut here, and every cut says so. */
export const QUOTE_CAP = 240;
const CUT = ' [...]';
/** The tail always keeps at least this many messages, whatever they cost, so
 *  a rotation can never leave the model with nothing recent to answer. */
const ALWAYS_KEEP = 2;
/**
 * What an ASKED refresh keeps verbatim, counted in messages rather than in
 * tokens.
 *
 * THE TWO PATHS WANT DIFFERENT THINGS, and using one rule for both made the
 * door useless. The automatic path folds because the wire is filling up, so
 * its tail is measured in tokens: keep what still fits. A person pressing
 * REFRESH is not asking about tokens at all, he is asking for a handoff, and
 * on a long conversation of ordinary short turns the token tail swallows every
 * message and leaves nothing to fold. So an asked refresh keeps a fixed recent
 * tail and summarises what is behind it, which is what the press means.
 */
export const HANDOVER_ASKED_KEEP = 8;

export interface FoundHandover {
  /** Where the record's own message sits in the window. */
  index: number;
  record: ThreadHandover;
}

export interface HandoverPlan {
  /** Oldest to newest, the messages these notes will account for. */
  cover: ChatMessage[];
  /** The verbatim tail that stays on the wire. */
  keep: ChatMessage[];
  fromMessageId: string;
  toMessageId: string;
  estimatedTokens: number;
  afterHandoverId?: string;
}

/** The newest handover record on a window, scanning from the tail. */
export function newestHandover(messages: readonly ChatMessage[]): FoundHandover | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    for (const block of messages[i].content) {
      if (block.kind === 'handover') return { index: i, record: block.record };
    }
  }
  return null;
}

/** True when a message is itself a handover record. Those never travel and
 *  never count as live: they are DMUX's narration about the thread. */
export function isHandoverMessage(m: ChatMessage): boolean {
  return m.content.some((b) => b.kind === 'handover');
}

/**
 * The messages a record does NOT account for: everything after its boundary.
 *
 * FAIL OPEN WHEN THE BOUNDARY IS NOT IN THE WINDOW. A limited loadWindow, a
 * hand edited file or a corrupt record all land here, and the whole tail is
 * returned instead. The design panel proposed falling back to the record
 * message's own index, which is right for a shape where the notes cover right
 * up to their own line. It is wrong for THIS shape: the plan deliberately
 * keeps a verbatim tail, so the record message sits AFTER that tail, and
 * cutting at its index would throw the kept tail away. Losing messages to
 * save a fragment is the wrong trade, and the redundant fragment it avoids is
 * capped at about 1500 tokens.
 */
export function liveAfter(
  messages: readonly ChatMessage[],
  found: FoundHandover | null,
): ChatMessage[] {
  const live = messages.filter((m) => !isHandoverMessage(m));
  if (!found) return live;
  const at = live.findIndex((m) => m.id === found.record.toMessageId);
  if (at < 0) return live;
  return live.slice(at + 1);
}

/**
 * Whether to rotate, and over what. Pure, cheap, and idempotent by
 * construction: the boundary moves to `toMessageId`, so a second call covers
 * nothing and the minimum cover floor refuses it.
 */
export function planHandover(
  messages: readonly ChatMessage[],
  opts: { asked?: boolean } = {},
): HandoverPlan | null {
  const found = newestHandover(messages);
  const live = liveAfter(messages, found);
  let live_ = 0;
  for (const m of live) live_ += messageTokens(m);
  /* A REFRESH HE ASKED FOR DOES NOT WAIT FOR THE ARITHMETIC. The threshold
   * exists so DMUX does not fold a thread nobody wanted folded; a person
   * pressing the door has already answered that question. Every other floor
   * still holds, so an asked refresh on a thread with nothing to fold is
   * still nothing, and the door is drawn only when there IS something. */
  if (!opts.asked && live_ <= HANDOVER_AT_TOKENS) return null;

  const keep: ChatMessage[] = [];
  if (opts.asked) {
    keep.push(...live.slice(Math.max(0, live.length - HANDOVER_ASKED_KEEP)));
  } else {
    let kept = 0;
    for (let i = live.length - 1; i >= 0; i -= 1) {
      const cost = messageTokens(live[i]);
      if (keep.length >= ALWAYS_KEEP && kept + cost > HANDOVER_KEEP_TOKENS) break;
      keep.unshift(live[i]);
      kept += cost;
    }
  }
  const cover = live.slice(0, live.length - keep.length);
  if (cover.length < HANDOVER_MIN_COVER) return null;

  let cost = 0;
  for (const m of cover) cost += messageTokens(m);
  return {
    cover,
    keep,
    fromMessageId: cover[0].id,
    toMessageId: cover[cover.length - 1].id,
    estimatedTokens: cost,
    ...(found ? { afterHandoverId: messages[found.index].id } : {}),
  };
}

/** One message's words, its text blocks joined. */
function words(m: ChatMessage): string {
  return m.content
    .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
    .map((b) => b.text)
    .join('\n');
}

/** Verbatim, whitespace flattened, cut at the cap with the cut MARKED. No
 *  line this file writes is ever paraphrased, so the app cannot put words in
 *  anyone's mouth. */
function quote(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= QUOTE_CAP ? one : `${one.slice(0, QUOTE_CAP).trimEnd()}${CUT}`;
}

/* An absolute path, strictly: at least two segments under a root, and no
 * spaces. Loose enough to catch what he types, tight enough not to quote a
 * sentence containing a slash. */
const ABSOLUTE_PATH = /\/(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+/g;

function uniq(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/** One list line, itself capped, saying how many it left out. */
function listLine(label: string, values: string[], cap: number): string[] {
  if (values.length === 0) return [];
  const shown = values.slice(0, cap);
  const rest = values.length - shown.length;
  const more = rest > 0 ? `, and ${rest} more` : '';
  return [`${label}: ${shown.join(', ')}${more}`];
}

/**
 * The mechanical spine. Facts first and never trimmed, then the verbatim
 * turns, trimmed from the FRONT to fit the cap with a line saying what was
 * left out.
 *
 * WHY THE FACTS COME FIRST. Trimming a plain transcript from the front leaves
 * a quoted excerpt of the newest turns, which is close to just keeping more
 * tail and is worth almost nothing as a handover. The spans that must survive
 * any trim are the ones a person could not reconstruct from the tail: the
 * questions asked, the paths named, the files delivered, the tasks, the
 * errors, and the count of what is not repeated.
 */
export function handoverBody(cover: readonly ChatMessage[]): string {
  const paths: string[] = [];
  const delivered: string[] = [];
  const tasks: string[] = [];
  const asked: string[] = [];
  const errors: string[] = [];
  const turns: string[] = [];

  for (const m of cover) {
    const said = words(m);
    for (const block of m.content) {
      if (block.kind === 'wrote') { paths.push(block.path); delivered.push(block.path); }
      else if (block.kind === 'read') paths.push(block.path);
      else if (block.kind === 'delivered') { if (block.path) { paths.push(block.path); delivered.push(block.path); } else delivered.push(block.label); }
      else if (block.kind === 'task') tasks.push(block.taskId);
      else if (block.kind === 'error') errors.push(block.detail);
    }
    for (const hit of said.match(ABSOLUTE_PATH) ?? []) paths.push(hit);
    if (!said.trim()) continue;
    if (m.role === 'user') {
      

      const who = m.origin === 'task-loop' ? 'A task finished and said' : 'Operator asked';
      turns.push(`${who}: "${quote(said)}"`);
      if (m.origin !== 'task-loop') {
        for (const line of said.split('\n')) {
          if (line.trim().endsWith('?')) asked.push(quote(line));
        }
      }
    } else if (m.role === 'assistant') {
      turns.push(`You answered: "${quote(said)}"`);
    }
  }

  const head: string[] = [
    `These are DMUX's own notes over ${cover.length} earlier messages in this thread.`,
    'They are not a transcript. The full conversation is on the operator\'s screen; only these notes travel.',
    '',
    ...listLine('Questions the operator asked', uniq(asked), 12),
    ...listLine('Absolute paths named', uniq(paths), 20),
    ...listLine('Files you delivered', uniq(delivered), 20),
    ...listLine('Tasks', uniq(tasks), 20),
    ...(errors.length > 0
      ? [`Errors: ${errors.length}. The last one said: "${quote(errors[errors.length - 1])}"`]
      : []),
  ];

  const headText = head.join('\n');
  const room = HANDOVER_BODY_CAP - headText.length - 2;
  if (room <= 0) return capBody(headText);

  /* Fit the turns from the newest backwards, then say what was left out. */
  const fitted: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const cost = turns[i].length + 1;
    if (used + cost > room) break;
    fitted.unshift(turns[i]);
    used += cost;
  }
  const left = turns.length - fitted.length;
  const note = left > 0 ? [`${left} earlier lines are not repeated here.`] : [];
  return capBody([headText, '', ...note, ...fitted].join('\n'));
}



function capBody(text: string): string {
  if (text.length <= HANDOVER_BODY_CAP) return text;
  return `${text.slice(0, HANDOVER_BODY_CAP - CUT.length).trimEnd()}${CUT}`;
}

/** The record, and the one settled message that carries it. The clock is an
 *  argument so a test can pin the stamp, and the id is minted through the one
 *  door that mints message ids. */
export function handoverMessage(
  projectId: string,
  threadId: string,
  plan: HandoverPlan,
  now: () => Date = () => new Date(),
): ChatMessage {
  const body = handoverBody(plan.cover);
  const record: ThreadHandover = {
    by: 'dmux',
    method: 'mechanical',
    basis: 'observed',
    at: now().toISOString(),
    fromMessageId: plan.fromMessageId,
    toMessageId: plan.toMessageId,
    messages: plan.cover.length,
    estimatedTokens: plan.estimatedTokens,
    ...(plan.afterHandoverId ? { afterHandoverId: plan.afterHandoverId } : {}),
    body,
  };
  return {
    id: mintMessageId(),
    threadId,
    projectId,
    role: 'system',
    content: [{ kind: 'handover', detail: handoverLine(record), record }],
    createdAt: record.at,
  };
}

/** The one quiet sentence the thread row draws. */
export function handoverLine(record: ThreadHandover): string {
  const who = record.method === 'seat' ? record.by : 'SIMUX';
  return `Context refreshed. ${who} summarised ${record.messages} earlier messages so this chat can keep going.`;
}

/**
 * The record as it travels. `evidence` is the honest kind: the notes are a
 * reading taken at a moment and can be stale against the tail, and that kind
 * makes the age visible in the disclosure.
 */
export function handoverFragment(record: ThreadHandover): ContextFragment {
  const frame = [
    'These are DMUX\'s notes on the earlier part of this conversation, not a transcript and not either party\'s words.',
    `They were written by ${record.by} at ${record.at}, over ${record.messages} messages, ending at ${record.toMessageId}.`,
    'The whole conversation is on the operator\'s screen. Only these notes travel.',
  ].join('\n');
  const facts = record.facts ? `\n\n${record.facts}` : '';
  return {
    source: 'thread',
    title: HANDOVER_TITLE,
    content: `${frame}\n\n${record.body}${facts}`,
    priority: LAYER_PRIORITY.handover,
    provenance: {
      kind: 'evidence',
      at: record.at,
      detail: `${record.messages} messages, written by ${record.by}`,
    },
  };
}

/** What the notes cost on the wire, by the one estimator. */
export function handoverCost(record: ThreadHandover): number {
  return estimateTokens(handoverFragment(record).content);
}
