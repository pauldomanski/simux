


import {
  BG_ESTATE_WORDS, BG_KIND_SENTENCES, bgSpanWords, isDeskWorker, purposeReading,
} from './backgroundStates';
import { BG_STATE_ORDER, BG_STUCK_WORD, type BgRow, type BgState } from './backgroundTypes';
import { hubComputers, type HubComputer } from './hubComputers';
import type { HubWaitingJob } from './hubWaiting';

/** The words a pill leads with when its job's computer is not named. */
export const HUB_PILL_WORDS = 'The hub';

/** The key of the one pill a lane that only waits shows. No row key has this form. */
export const BG_HUB_WAITING_KEY = 'hub:waiting';

/** What the pill says in place of a title that cannot be shown (a code, a path, an estate word). */
export const HUB_PILL_NO_TITLE = 'A job for this lane';

/** What the dock hands the bar from the lane's worker file, beside the Background model's rows. */
export interface HubBarFeed {
  /** The lane's `hub_waiting` list, in the writer's order. */
  waiting: readonly HubWaitingJob[];
  /** True while the list's stamp is fresh on the server's clock (lib/hubWaiting `hubPlacesFresh`).
   *  Only then do a pill's tip and name say a number about the jobs that wait: a place in line
   *  ("waiting, 12 of 14") or how many wait behind it ("and 10 waiting"). Stale, they say "waiting"
   *  and "and more waiting" (CONTRACT-9.md 9b and 9e, the lead's ruling 9j R1). The face says no
   *  number either way. */
  fresh: boolean;
  /** Epoch ms, for the time a job has run ("10 min"). */
  now: number;
  /** The file's `hub_slots`: a live job's take id to the value the hub gives its computer.
   *  Absent or null when the file names none, and then every pill reads "The hub". */
  slots?: Readonly<Record<string, string>> | null;
}

/** Everything one pill draws and says. */
export interface HubPillRead {
  key: string;
  /** The running job's own row, which a press opens. Null on a lane that only waits. */
  row: BgRow | null;
  /** "Computer 2" when the job's computer is named, else "The hub". */
  words: string;
  /** The computer the job runs on, or null when none is named (lib/hubComputers). */
  computer: HubComputer | null;
  title: string;
  /** Working while a job runs, waiting while the lane only waits, stuck and done as the row says. */
  state: BgState;
  /** The state as the FACE says it, after the computer: the time a job has run ("17 min"),
   *  "waiting", the stuck word or "done", and never a count or a place in line. Empty for a running
   *  job whose start is not on record: the face then reads the computer alone, and the tip still
   *  says it runs. */
  stateWords: string;
  /** The state as the tip and the accessible name say it, a sentence part: "running 17 min",
   *  "running", "waiting, 12 of 14", the stuck word, "done". */
  spoken: string;
  /** What waits behind the pill as the accessible name says it: "and 10 waiting", "and 1 more",
   *  "and more waiting" or "and more" when stale, or null. Never drawn on the face. */
  tail: string | null;
  /** How many jobs the pill stands for. */
  pieces: number;
  label: string;
  tip: string;
}

/** Is this row a job running on the hub? The lane's worker file item of kind `desk`. */
export function isHubRow(row: BgRow): boolean {
  return row.kind === 'codex' && row.source.kind === 'codex' && isDeskWorker(row.source);
}

/** The job's own id on the hub, from its worker file item's desk block, or null. */
function takeIdOf(row: BgRow): string | null {
  if (row.source.kind !== 'codex' && row.source.kind !== 'job') return null;
  const id = row.source.entry.item?.deskTakeId;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** The value the hub gives the computer this job runs on, or null when `hub_slots` names none. */
function slotOf(row: BgRow, slots: Readonly<Record<string, string>> | null): string | null {
  const id = takeIdOf(row);
  if (id === null || slots === null) return null;
  const value = Object.prototype.hasOwnProperty.call(slots, id) ? slots[id] : undefined;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** THE WORDS A HUB JOB'S TITLE MAY NOT BRING ONTO THE PILL: the bar's own list, plus the three the
 *  contract's section 4 names for this pill and the bar's list has not ("never desk, slot, round,
 *  take, Astra, queue id"). The bar's list was the only one asked until the sign off check of 2 Oct
 *  fed the pill "Run the Astra round for the sales lane" and "Repeat take 1147 after the plan is
 *  cancelled" and read both back whole, on the face, the label and the tip. Whole words and their
 *  forms only (rounds, takes, Astra's), never a longer word that holds one (around, mistake,
 *  intake). THE COST: take and round are plain English too, so "Take a picture of the page" gives
 *  way to the plain stand in as well, beside press, gate and walk. The contract line rules it. */
export const HUB_TITLE_AVOID: readonly string[] = [...BG_ESTATE_WORDS, 'astra', 'round', 'take'];

/** The one thing on the contract's line that is two words, which a judge of single words cannot
 *  see: "queue id", with or without a hyphen, one or many. */
const HUB_TITLE_PHRASE = /\bqueue[\s-]+ids?\b/iu;

/** A title as the pill may show it: the plain sentence rule's own judge, asked with this pill's
 *  own list, so a code, a path, a command or an estate word never reaches the bar, and a plain
 *  stand in does. Every title the pill shows comes through here: a waiting job's and, by
 *  `rowTitle`, the running job's. */
function shownTitle(candidates: readonly (string | null)[]): string {
  const reading = purposeReading(
    'codex',
    candidates.filter((c): c is string => c !== null && c.trim() !== '' && !HUB_TITLE_PHRASE.test(c)),
    HUB_TITLE_AVOID,
  );
  return reading.plain ? reading.sentence : HUB_PILL_NO_TITLE;
}

function rowTitle(row: BgRow): string {
  return row.purpose === BG_KIND_SENTENCES.codex ? HUB_PILL_NO_TITLE : shownTitle([row.purpose]);
}

/** What a hub job's detail and its sheet row lead with. */
export const HUB_JOB_LEAD = 'Testing on the hub';



export function hubJobSentence(row: BgRow): string {
  const title = rowTitle(row);
  return title === HUB_PILL_NO_TITLE ? HUB_JOB_LEAD : `${HUB_JOB_LEAD}: ${title.replace(/\.+$/u, '')}`;
}

/** "and 10 waiting" behind a running job, "and 1 more" behind a waiting one, for the accessible name
 *  only (the face carries no count since 4 Oct 2026). WITH STALE PLACES NO
 *  NUMBER IS SAID ("and more waiting", "and more"), because the list the count comes from is as old
 *  as the places: CONTRACT-9.md 9b's last sentence binds over section 4 (the lead's ruling 9j R1,
 *  2 Oct 2026). Counts and places show only while the worker file's stamp is fresh. */
function tailWords(count: number, noun: 'waiting' | 'more', fresh: boolean): string | null {
  if (count <= 0) return null;
  if (!fresh) return noun === 'waiting' ? 'and more waiting' : 'and more';
  return `and ${count} ${noun}`;
}

/** THE TAIL AS A SENTENCE OF THE TIP: what waits behind the pill, said in the hover tip because the
 *  face never says it (4 Oct 2026, the merge for ship V). No number when stale (9j R1). */
function behindWords(count: number, fresh: boolean): string {
  if (count <= 0) return '';
  if (!fresh) return ' More jobs of this lane wait for the hub.';
  return ` ${count === 1 ? '1 more job of this lane waits' : `${count} more jobs of this lane wait`} for the hub.`;
}

function waitingWords(job: HubWaitingJob, fresh: boolean): string {
  return fresh && job.queuePlace !== null && job.queueTotal !== null
    ? `waiting, ${job.queuePlace} of ${job.queueTotal}`
    : 'waiting';
}

/** A running job's state, on the face and in the tip. The face carries the time alone ("17 min") and
 *  never the word running (audit cut 8). A job that holds the hub and has not proved itself yet reads
 *  "waiting" on the face, and its why, in the row's own words, is the tip's (4 Oct 2026: the job's
 *  sentence leaves the face, and the why is a sentence too). */
function runningWords(row: BgRow, now: number): { face: string; spoken: string } {
  if (row.state === 'stuck') return { face: BG_STUCK_WORD, spoken: BG_STUCK_WORD };
  if (row.state === 'done') return { face: 'done', spoken: 'done' };
  if (row.state === 'waiting') return { face: 'waiting', spoken: 'waiting' };
  if (row.startedAt !== null && now >= row.startedAt) {
    const span = bgSpanWords(now - row.startedAt);
    return { face: span, spoken: `running ${span}` };
  }
  return { face: '', spoken: 'running' };
}

function wordsOf(computer: HubComputer | null): string {
  return computer === null ? HUB_PILL_WORDS : computer.name;
}

/** The second fact about a named computer, as its own sentence for the tip, or nothing. */
function factOf(computer: HubComputer | null): string {
  return computer !== null && computer.fact !== null ? ` ${computer.fact}.` : '';
}



function finish(head: Omit<HubPillRead, 'label' | 'tip'>, tipState: string): HubPillRead {
  const said = head.tail === null ? head.spoken : `${head.spoken}, ${head.tail}`;
  const title = head.title.replace(/\.+$/u, '');
  return {
    ...head,
    label: `${head.words}: ${title}, ${said}`,
    tip: `${title}. ${tipState}`,
  };
}

/** One live job's pill. `waiting` is the lane's waiting list on the first pill and empty on the rest. */
function runningPill(
  row: BgRow, key: string, computer: HubComputer | null, waiting: readonly HubWaitingJob[], fresh: boolean,
  now: number,
): HubPillRead {
  const words = wordsOf(computer);
  const state = runningWords(row, now);
  const tipState = row.state === 'stuck'
    ? `${words}, stuck: ${row.why}.`
    : row.state === 'waiting' ? `${words}: ${row.why}.` : `${words}, ${state.spoken}.`;
  return finish(
    {
      key, row, words, computer, title: rowTitle(row), state: row.state, stateWords: state.face,
      spoken: state.spoken, tail: tailWords(waiting.length, 'waiting', fresh), pieces: 1 + waiting.length,
    },
    `${tipState}${factOf(computer)}${behindWords(waiting.length, fresh)}`,
  );
}

/** Every pill's key, unique on the bar: the job's own id when it has one, else its row's key. */
function keysOf(rows: readonly BgRow[]): string[] {
  const used = new Set<string>();
  return rows.map((row) => {
    const id = takeIdOf(row);
    const key = id !== null && !used.has(`hub:${id}`) ? `hub:${id}` : `hub:${row.key}`;
    used.add(key);
    return key;
  });
}

/**
 * THE PILLS, ONE A JOB ON THE HUB, OR NONE WHEN THE LANE HAS NOTHING ON THE HUB AND NOTHING WAITING.
 *
 * `rows` are the bar's pills (the Background model's order: stuck, working, waiting, done); the hub
 * rows among them are found here. Each live job is its own pill, in that order, and the first one
 * carries what waits behind it. A lane with no live job shows one pill for its first waiting job,
 * in the writer's order. A job in its done minute is drawn only when nothing else is, because a
 * finished job is no longer named in `hub_slots` and would read as a nameless pill beside its
 * neighbours.
 *
 * The computers are named in ONE call over every live job, so a value with no number takes the
 * next number above the others on the bar (lib/hubComputers). Among jobs in the same state the
 * pills stand in their computers' order, Computer 1 before Computer 2, so a pill keeps its place
 * while another job starts or finishes; a job whose computer is not named comes after them.
 */
export function hubPills(rows: readonly BgRow[], feed: HubBarFeed | null): HubPillRead[] {
  const hub = rows.filter(isHubRow);
  const running = hub.filter((row) => row.state !== 'done');
  const waiting = feed?.waiting ?? [];
  const fresh = feed?.fresh ?? false;
  const now = feed?.now ?? Date.now();
  const slots = feed?.slots ?? null;
  if (running.length > 0) {
    const computers = hubComputers(running.map((row) => slotOf(row, slots)));
    const keys = keysOf(running);
    const rank = (i: number): number => BG_STATE_ORDER.indexOf(running[i].state);
    const place = (i: number): number => computers[i]?.number ?? Number.MAX_SAFE_INTEGER;
    const order = running.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || place(a) - place(b));
    return order.map((i, at) => runningPill(running[i], keys[i], computers[i], at === 0 ? waiting : [], fresh, now));
  }
  if (waiting.length > 0) {
    const job = waiting[0];
    /* The face says "waiting" alone; the place in line is the tip's and the name's. */
    const spoken = waitingWords(job, fresh);
    const tipState = fresh && job.queuePlace !== null && job.queueTotal !== null
      ? `Waiting for the hub, ${job.queuePlace} of ${job.queueTotal} in line.`
      : 'Waiting for the hub. Its place in line is not shown, because the last reading of the line is not fresh.';
    return [finish(
      {
        key: BG_HUB_WAITING_KEY, row: null, words: HUB_PILL_WORDS, computer: null,
        title: shownTitle([job.title, job.purpose]), state: 'waiting', stateWords: 'waiting', spoken,
        tail: tailWords(waiting.length - 1, 'more', fresh), pieces: waiting.length,
      },
      `${tipState}${behindWords(waiting.length - 1, fresh)}`,
    )];
  }
  const computers = hubComputers(hub.map((row) => slotOf(row, slots)));
  const keys = keysOf(hub);
  return hub.map((row, i) => {
    const words = wordsOf(computers[i]);
    return finish(
      {
        key: keys[i], row, words, computer: computers[i], title: rowTitle(row), state: 'done',
        stateWords: 'done', spoken: 'done', tail: null, pieces: 1,
      },
      `${words}, done.${factOf(computers[i])}`,
    );
  });
}

/** The lane's first pill, the one that carries what waits, or null: for a caller that reads one. */
export function hubPill(rows: readonly BgRow[], feed: HubBarFeed | null): HubPillRead | null {
  return hubPills(rows, feed)[0] ?? null;
}
