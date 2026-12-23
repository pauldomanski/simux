

import { chatShows, type ChatTurn } from './laneChat';

/** One turn the thread draws: the whole turn, or (`question`) only the lane's question waiting on him. `index` is its
 *  place among the chat's turns. */
export interface ThreadItem {
  turn: ChatTurn;
  index: number;
  question: boolean;
  /** A machine's row that came with his marks, drawn as one quiet line (lib/laneChat `ChatMachine`). */
  line?: boolean;
  /** A run the lane began itself that did work, drawn as its steps and words (lib/laneChat `chatShows` 'run'). */
  run?: boolean;
}

/** THE THREAD'S PLAN: the turns the chat draws, in order. `askingKey` is the turn whose question still waits on him. */
export function threadPlan(turns: readonly ChatTurn[], view: { askingKey: string | null }): ThreadItem[] {
  return turns.flatMap((turn, index) => {
    const shown = chatShows(turn, turn.key === view.askingKey);
    if (shown === null) return [];
    if (shown === 'line') return [{ turn, index, question: false, line: true }];
    return shown === 'run' ? [{ turn, index, question: false, run: true }] : [{ turn, index, question: shown === 'question' }];
  });
}

/** WHERE A NOTE OPEN IN THE CHAT STANDS IN THE PLAN. `at` is its place among the turns (lib/chatNote `chatNoteSlot`:
 *  before the turn at that index, the turns' length being the foot); the answer is the same place among the plan's
 *  items: before the first item that starts at or after it. */
export function planSlot(plan: readonly ThreadItem[], at: number): number {
  const n = plan.findIndex((item) => item.index >= at);
  return n === -1 ? plan.length : n;
}
