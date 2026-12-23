


import {
  BG_WAITING_NOW, BG_WAITING_ON, BG_WAITING_UNBOUND,
  type BackgroundBlock, type BgTaskRecord, type BgWaiting, type BgWaitingRule,
} from './backgroundTypes';

/** The status the task tools write for a task being worked now. */
const IN_PROGRESS = 'in_progress';
/** The status the far side filters out; a `K` that still carries it is not open. */
const COMPLETED = 'completed';

/** The word Wait leading the words, in the forms a checklist writes (Wait, Waits, Waiting), any
 *  case. The lookahead keeps "Waitlist the partners" from reading as a wait. */
const LEADS_WITH_WAIT = /^(?:wait|waits|waiting)(?=[\s:;,.!?]|$)/i;

/** The continuous form every branch 2 line leads with. */
const WAITING = 'Waiting';

export function waitingOn(block: BackgroundBlock): BgWaiting | null {
  if (block.session === null) {
    return { rule: 'unbound', text: BG_WAITING_UNBOUND, taskId: null, more: 0 };
  }

  const open = block.tasks.filter((task) => task.status !== COMPLETED).sort(byId);
  const going = open.filter((task) => task.status === IN_PROGRESS);
  if (going.length === 0) return null;

  const waits = going.flatMap((task) => {
    const text = waitWords(task);
    return text === null ? [] : [{ task, text }];
  });
  if (waits.length > 0) return line('wait', waits[0].text, waits[0].task, waits.length - 1);

  const openById = new Map<string, BgTaskRecord>();
  for (const task of open) if (!openById.has(task.id)) openById.set(task.id, task);
  const blocked = going.flatMap((task) => {
    const blocker = openBlocker(task, openById);
    return blocker === null ? [] : [{ task, blocker }];
  });
  if (blocked.length > 0) {
    const { task, blocker } = blocked[0];
    const text = BG_WAITING_ON + (words(blocker.subject) ?? words(blocker.activeForm) ?? taskWords(blocker));
    return line('blocked', text, task, blocked.length - 1);
  }

  const now = going[0];
  const text = BG_WAITING_NOW + (words(now.activeForm) ?? words(now.subject) ?? taskWords(now));
  return line('now', text, now, going.length - 1);
}

function line(rule: BgWaitingRule, text: string, task: BgTaskRecord, more: number): BgWaiting {
  return { rule, text, taskId: task.id, more };
}

/** Branch 2's words for one task, or null when neither its activeForm nor its subject leads with
 *  Wait. The activeForm is tried first. */
function waitWords(task: BgTaskRecord): string | null {
  for (const raw of [task.activeForm, task.subject]) {
    const text = words(raw);
    if (text !== null && LEADS_WITH_WAIT.test(text)) return text.replace(LEADS_WITH_WAIT, WAITING);
  }
  return null;
}

/** The first open task, in id order, that this task's blockedBy names; never the task itself. */
function openBlocker(task: BgTaskRecord, openById: ReadonlyMap<string, BgTaskRecord>): BgTaskRecord | null {
  const blockers = task.blockedBy
    .filter((id) => id !== task.id)
    .flatMap((id) => {
      const blocker = openById.get(id);
      return blocker === undefined ? [] : [blocker];
    })
    .sort(byId);
  return blockers[0] ?? null;
}

/** The lane's words on one line: every run of whitespace folded to one space, trimmed. Empty is
 *  none. */
function words(raw: string | null): string | null {
  if (raw === null) return null;
  const text = raw.replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/** The last resort for a task that carries no words at all. The task tools require a subject, so
 *  this is a record another writer made, and it still reads as a sentence. */
function taskWords(task: BgTaskRecord): string {
  return `task ${task.id}`;
}

/** Numeric id order ("2" before "10"); ids that are not numbers follow, in string order. The sort
 *  is stable, so equal ids keep the block's order. lib/waitingOnLane takes tasks in the same order. */
export function byId(a: BgTaskRecord, b: BgTaskRecord): number {
  const na = numericId(a.id);
  const nb = numericId(b.id);
  if (na !== null && nb !== null) return na - nb;
  if (na !== null) return -1;
  if (nb !== null) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function numericId(id: string): number | null {
  return /^\d{1,15}$/.test(id) ? Number(id) : null;
}
