

import {
  CHAT_TURNS_KEPT, chatShows, DRAWN_TURNS_CAP, freshChatScan, laneChatModel, sayKey, type ChatEarlier, type ChatTurn,
  type LaneChatModel,
} from './laneChat';
import type { LaneChatRead } from './laneChatFollow';
import type { LabSwitch } from './labSwitch';

export type ThreadSide = 'claude' | 'codex';
type ReadyChat = Extract<LaneChatRead, { kind: 'ready' }>;

interface Placed {
  turn: ChatTurn;
  side: ThreadSide;
  /** The turn's own start, or the start of the last turn before it that has one. */
  at: number;
}

/** A turn of his as words alone: what he said and what the lane said back. Null for a turn with nothing to compare. */
function turnWords(turn: ChatTurn): string | null {
  if (turn.you === null) return null;
  const said = turn.rows.flatMap((row) => (row.kind === 'say' ? [row.parts] : []));
  return said.length === 0 ? null : `${sayKey(turn.you.text)}\u0000${JSON.stringify(said)}`;
}

/** Turns oldest first with each copied turn left out, the first of each standing. */
export function dropCopiedTurns(turns: readonly ChatTurn[]): ChatTurn[] {
  const seen = new Set<string>();
  return turns.filter((turn) => {
    const words = turnWords(turn);
    if (words === null) return true;
    if (seen.has(words)) return false;
    seen.add(words);
    return true;
  });
}

function placed(read: ReadyChat | null, side: ThreadSide): Placed[] {
  let at = Number.NEGATIVE_INFINITY;
  return (read?.model.turns ?? []).map((turn) => {
    at = turn.startedAt ?? at;
    return { turn, side, at };
  });
}

/** The newest `show` of his turns and all that came after the oldest of them, and whether anything was left out. */
function newestTurns(all: readonly Placed[], show: number): { kept: Placed[]; cut: boolean } {
  let start = all.length;
  let his = 0;
  for (let i = all.length - 1; i >= 0 && his < show; i -= 1) {
    start = i;
    if (chatShows(all[i].turn) === 'turn') his += 1;
  }
  const from = his < show ? 0 : start;
  const kept = all.slice(Math.max(from, all.length - DRAWN_TURNS_CAP));
  return { kept, cut: kept.length < all.length };
}

/** A session that is over ends its open turn where the next one began: only the lane's live session can be at work. */
function closed(kept: readonly Placed[], live: ThreadSide): Placed[] {
  return kept.map((item, i) => {
    if (item.side === live || item.turn.endedAt !== null) return item;
    const end = kept[i + 1]?.at ?? item.at;
    return Number.isFinite(end) ? { ...item, turn: { ...item.turn, endedAt: end } } : item;
  });
}

/** "Latest update" is drawn once, on the newest turn that earned it. */
function oneUpdate(kept: readonly Placed[]): ChatTurn[] {
  let last = -1;
  kept.forEach((item, i) => { if (item.turn.update === true) last = i; });
  return kept.map((item, i) => (item.turn.update === true && i !== last ? { ...item.turn, update: false } : item.turn));
}

/** A divider at each change of runtime, and a soft one under the last turn when the lane has moved and said nothing yet. */
function switchesOf(kept: readonly Placed[], live: ThreadSide): LabSwitch[] {
  const out: LabSwitch[] = [];
  kept.forEach((item, i) => {
    if (i > 0 && item.side !== kept[i - 1].side && Number.isFinite(item.at)) out.push({ at: item.at, to: item.side });
  });
  const last = kept[kept.length - 1];
  if (last !== undefined && last.side !== live) {
    const end = Math.max(last.at, last.turn.endedAt ?? last.at);
    if (Number.isFinite(end)) out.push({ at: end + 1, to: live, soft: true });
  }
  return out;
}

function earlierOf(cut: boolean, count: number, one: ChatEarlier | undefined, two: ChatEarlier | undefined): ChatEarlier {
  if (cut) return count >= DRAWN_TURNS_CAP ? 'terminal' : 'show';
  if (one === 'show' || two === 'show') return 'show';
  return one === 'terminal' || two === 'terminal' ? 'terminal' : null;
}

let nothingYet: LaneChatModel | null = null;
const noModel = (): LaneChatModel => (nothingYet ??= laneChatModel(freshChatScan(), { show: CHAT_TURNS_KEPT }));

const latest = (a: number | null | undefined, b: number | null | undefined): number | null => {
  if (a == null) return b ?? null;
  return b == null ? a : Math.max(a, b);
};

/** THE LANE'S TWO SESSIONS AS ONE READ. `live` is the runtime the lane is on now; a side not read yet is null. */
export function threadRead(live: ThreadSide, claude: ReadyChat | null, codex: ReadyChat | null): ReadyChat {
  const now = live === 'claude' ? claude : codex;
  const base = now?.model ?? noModel();
  const show = Math.max(claude?.show ?? CHAT_TURNS_KEPT, codex?.show ?? CHAT_TURNS_KEPT);
  const inTime = [...placed(claude, 'claude'), ...placed(codex, 'codex')].sort((a, b) => a.at - b.at);
  const { kept, cut } = newestTurns(inTime, show);
  const ended = closed(kept, live);
  const turns = oneUpdate(ended);
  const heardKeys = new Set(base.heard.map((h) => h.key));
  const other = now === claude ? codex : claude;
  return {
    kind: 'ready',
    model: {
      ...base,
      turns,
      heard: [...(other?.model.heard ?? []).filter((h) => !heardKeys.has(h.key)), ...base.heard],
      lastYouAt: latest(claude?.model.lastYouAt, codex?.model.lastYouAt),
      earlier: earlierOf(cut, turns.length, claude?.model.earlier, codex?.model.earlier),
    },
    lastLineAt: latest(claude?.lastLineAt, codex?.lastLineAt),
    youSeenAt: latest(claude?.youSeenAt, codex?.youSeenAt),
    ...(claude?.key !== undefined ? { key: claude.key } : {}),
    seeking: turns.length === 0 && (claude?.seeking === true || codex?.seeking === true),
    show,
    switches: switchesOf(ended, live),
  };
}
