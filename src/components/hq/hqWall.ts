

import type { Project } from '../../types/estate';
import { HQ_WORDS } from '../../lib/hq';
import type { HqGist, HqGistProject, HqGistRead } from '../../lib/hqGistFeed';

/** A project with no change for this long, and no agent working, rests at the foot: 24 hours. */
export const HQ_REST_MS = 24 * 60 * 60 * 1000;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/* ---- TIME, IN THE VIEWER'S OWN ZONE --------------------------------------------------------------------------------- */

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** A clock time on this Mac's own clock: "17:14". */
export function hqClock(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Midnight of `at`'s own local day, in epoch ms. */
function dayStart(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Whether two moments fall on the same local day. */
export function sameDay(a: number, b: number): boolean {
  return dayStart(a) === dayStart(b);
}

/** The day a moment fell on, as the wall says it: its clock time today, its weekday within the last six days ("Sun"),
 *  else its date ("6 Nov"). */
export function hqDay(at: number, now: number): string {
  if (sameDay(at, now)) return hqClock(at);
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY_MS);
  const d = new Date(at);
  if (days > 0 && days < 7) return WEEKDAYS[d.getDay()]!;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** How old a card's words are: now, minutes, hours, or the day. */
export interface HqAge {
  words: string;
  minutes: number;
  hours: number;
  day: string | null;
}

export function hqAge(writtenAt: number, now: number): HqAge {
  const minutes = Math.max(0, Math.floor((now - writtenAt) / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  if (minutes < 1) return { words: HQ_WORDS.ageNow, minutes: 0, hours: 0, day: null };
  if (minutes < 60) return { words: HQ_WORDS.ageMinutes(minutes), minutes, hours: 0, day: null };
  if (hours < 24) return { words: HQ_WORDS.ageHours(hours), minutes, hours, day: null };
  const day = hqDay(writtenAt, now);
  return { words: day, minutes, hours, day };
}

/** The head's small word over the newest change: "now", "12 min ago", "2 h ago", or the day. */
export function hqAgo(writtenAt: number, now: number): string {
  const age = hqAge(writtenAt, now);
  return age.day !== null || age.minutes === 0 ? age.words : `${age.words} ago`;
}

/** A row's stamp in the drawer: its clock time today, else its day. */
export function hqStamp(at: number, now: number): string {
  return sameDay(at, now) ? hqClock(at) : hqDay(at, now);
}

/** The head's line while the feed is late: "Last read 16:18 (SAST), 42 min ago. These are the last words." */
export function hqLateLine(readAt: number, now: number, zone: string): string {
  if (!sameDay(readAt, now)) return HQ_WORDS.lateLine(`${hqDay(readAt, now)} ${hqClock(readAt)}`, zone, null);
  const age = hqAge(readAt, now);
  return HQ_WORDS.lateLine(hqClock(readAt), zone, age.minutes === 0 ? HQ_WORDS.ageMinutes(1) : age.words);
}

/* ---- THE WALL ------------------------------------------------------------------------------------------------------- */

/** What SIMUX's own readings say of one project; never the feed. */
export interface HqProjectRead {
  /** Any of its agents at work: the turning ring. */
  working: boolean;
  /** His inbox holds something new from it: the blinking yellow dot. */
  fresh: boolean;
  /** Something open from it he may go back to: the small still yellow dot. */
  open: boolean;
  /** Whether the project has its one chat, which a press on its name opens. */
  chat: boolean;
  /** Its Lead, for the words without a feed: its SIMUX name, its task in progress (or a wait it wrote), whether it is at
   *  work, and its own line as the Agents panel draws it (its step, while at work). Null for a project with no live
   *  agent. */
  lead: { name: string; task: string | null; working: boolean; line: string } | null;
}

/** The yellow mark a card draws, if any: both (new, while its agents work), new, or open. */
export type HqYellow = 'both' | 'new' | 'open' | null;

/** A card's words: a gist, or the Lead's own line under a small label. */
export type HqWords =
  | { kind: 'gist'; gist: HqGist }
  | { kind: 'task'; eye: string; line: string };

export interface HqCard {
  project: Project;
  words: HqWords;
  /** The feed's entry, when it has one: the drawer's earlier gists. */
  entry: HqGistProject | null;
  read: HqProjectRead;
  yellow: HqYellow;
  /** The turning ring, drawn on its own beside an open or no yellow mark; the both mark carries it. */
  ring: boolean;
}

export interface HqRestRow {
  project: Project;
  /** Its last first sentence, or the words it rests under without a feed. */
  words: string;
  /** The day its words were written, or empty without a feed. */
  day: string;
  entry: HqGistProject | null;
  read: HqProjectRead;
}

/** One gist in a drawer, with its project. */
export interface HqStreamRow {
  project: Project;
  gist: HqGist;
}

export interface HqWallModel {
  feed: HqGistRead['kind'];
  cards: HqCard[];
  rest: HqRestRow[];
  /** The newest change anywhere in the estate, for the head. */
  latest: HqStreamRow | null;
}

/** The marks, from his own readings: both, new, open or none, and whether the ring stands beside them. */
export function hqMarks(read: Pick<HqProjectRead, 'working' | 'fresh' | 'open'>): { yellow: HqYellow; ring: boolean } {
  if (read.fresh && read.working) return { yellow: 'both', ring: false };
  if (read.fresh) return { yellow: 'new', ring: false };
  return { yellow: read.open ? 'open' : null, ring: read.working };
}

/** A card's words without a feed: the Lead's task, labelled as the Lead's task; with none, its step while it works,
 *  else that it has no task in progress, under its name; or a project with no agent. Never the panel's resting line,
 *  whose bare clock time carries no day and no zone. */
export function hqFallbackWords(read: Pick<HqProjectRead, 'lead'>): Extract<HqWords, { kind: 'task' }> {
  if (read.lead === null) return { kind: 'task', eye: HQ_WORDS.noTaskEye, line: HQ_WORDS.noAgent };
  if (read.lead.task !== null) return { kind: 'task', eye: HQ_WORDS.taskEye(read.lead.name), line: read.lead.task };
  return { kind: 'task', eye: read.lead.name, line: read.lead.working ? read.lead.line : HQ_WORDS.noTask };
}

const QUIET_READ: HqProjectRead = { working: false, fresh: false, open: false, chat: false, lead: null };

/**
 * THE WALL, pure: the projects in the left side's order, SIMUX's own reading of each, the feed's words and the clock.
 * Every project draws a card or a row at the foot; none is ever left out, and none ever moves but to rest or back.
 */
export function hqWallOf(
  projects: readonly Project[], reads: ReadonlyMap<string, HqProjectRead>, feed: HqGistRead, now: number,
): HqWallModel {
  const words = feed.kind === 'fresh' || feed.kind === 'late' ? feed.projects : null;
  const cards: HqCard[] = [];
  const rest: HqRestRow[] = [];
  let latest: HqStreamRow | null = null;
  for (const project of projects) {
    if (project.archived === true) continue;
    const read = reads.get(project.id) ?? QUIET_READ;
    const entry = words?.get(project.id) ?? null;
    if (entry !== null && (latest === null || entry.gist.writtenAt > latest.gist.writtenAt)) {
      latest = { project, gist: entry.gist };
    }
    const quiet = !read.working && !read.fresh;
    if (entry !== null) {
      const old = entry.restingSince !== null || now - entry.gist.writtenAt >= HQ_REST_MS;
      if (quiet && old) {
        rest.push({ project, words: entry.gist.now, day: hqDay(entry.gist.writtenAt, now), entry, read });
        continue;
      }
      cards.push({ project, words: { kind: 'gist', gist: entry.gist }, entry, read, ...hqMarks(read) });
      continue;
    }
    if (quiet && read.lead !== null && read.lead.task === null) {
      rest.push({ project, words: HQ_WORDS.noTask, day: '', entry: null, read });
      continue;
    }
    cards.push({ project, words: hqFallbackWords(read), entry: null, read, ...hqMarks(read) });
  }
  return { feed: feed.kind, cards, rest, latest };
}

/** A project's gists in the drawer, newest first: its words now and its earlier ones. */
export function hqHistoryOf(project: Project, entry: HqGistProject): HqStreamRow[] {
  return [entry.gist, ...entry.earlier].map((gist) => ({ project, gist }));
}

/** THE DAY'S STREAM, newest first: every gist of the wall's projects written today on this Mac's clock. */
export function hqTodayOf(model: Pick<HqWallModel, 'cards' | 'rest'>, now: number): HqStreamRow[] {
  const rows: HqStreamRow[] = [];
  for (const one of [...model.cards, ...model.rest]) {
    if (one.entry === null) continue;
    for (const row of hqHistoryOf(one.project, one.entry)) if (sameDay(row.gist.writtenAt, now)) rows.push(row);
  }
  return rows.sort((a, b) => b.gist.writtenAt - a.gist.writtenAt);
}

/** How many columns the wall draws for its own inner width, in points: the page's own frames, read off the wall and
 *  never the window, since the inbox column beside it takes a share of the window (four from 1484, three from 824, two
 *  from 556, else one; the page's 1760, 1100 and 720 point windows less its 244 point left side and 32 of padding). */
export function hqWallColumns(width: number): 1 | 2 | 3 | 4 {
  if (width >= 1484) return 4;
  if (width >= 824) return 3;
  if (width >= 556) return 2;
  return 1;
}

/** The page's closer measures below a 1280 point window, read off the wall the same way: under 1004 points. */
export function hqWallCompact(width: number): boolean {
  return width > 0 && width < 1004;
}
