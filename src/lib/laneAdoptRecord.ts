


export interface LaneAdoptRecord {
  /** The lanes left out at the first sweep, sorted. Null until that sweep has run. */
  leftOut: string[] | null;
  /** The lanes whose seats he deleted, sorted. */
  removed: string[];
  /** The registry lanes a seat on the workspace server carried at a whole read, sorted. Absent when there are none. */
  seen?: string[];
  /** The seen lanes missing from the last whole read, sorted. Absent when there are none. */
  absent?: string[];
  /** The lanes held back by the mass bound, sorted. Absent when there are none. */
  held?: string[];
  /** The lanes whose seats the leave rule archived, sorted. Absent when there are none. */
  swept?: string[];
  /** The lanes whose seat the sweep moved out of the fallback project into the project its face names, sorted. Each
   *  is moved once and never again, even when he moves it back. Absent when there are none (11 Oct 2026). */
  rehomed?: string[];
  /** EVERY RENAME A FACE FILE HAS SHOWN (14 Nov 2026): a registered lane to the lane it was renamed from, by its face's
   *  `formerly`, kept only while the new lane is in the registry and the old one is not. Absent when there are none. */
  formerly?: Record<string, string>;
  /** WHERE THE SWEEP PUT EACH RENAMED LANE'S SEAT (14 Nov 2026): the lane to the project its face named when the sweep
   *  moved the seat there, or found it there already. A face that later names another project moves it once more; a
   *  move he makes himself is never undone. Absent when there are none. */
  renameHomes?: Record<string, string>;
}

/** The record of an estate that has never swept. */
export const NO_ADOPT_RECORD: LaneAdoptRecord = { leftOut: null, removed: [] };

/** The shape estate.json carries. `leftOut` is absent until recorded, and each of the leave rule's four lists is
 *  absent while it is empty. */
export interface SavedLaneAdopt {
  leftOut?: string[];
  removed: string[];
  seen?: string[];
  absent?: string[];
  held?: string[];
  swept?: string[];
  rehomed?: string[];
  formerly?: Record<string, string>;
  renameHomes?: Record<string, string>;
}

/**
 * THE SEATS THE LEAVE RULE ARCHIVED, AS THE INBOX'S READERS TAKE THEM (10 Oct 2026).
 *
 * The rule archives a seat with the same flag his own archive sets, and the inbox hides the notes of a lane he put
 * away (lib/laneMap `laneArchived`, his ruling of 25 Aug 2026). A lane that files its delivery note and is then
 * destroyed was never put away by him, so every reader of that question is handed this list and leaves the seats on
 * it alone: their notes stay in the inbox and in the counts exactly as a live lane's. It is the record's own `swept`
 * list, absent while it is empty, and the SAME ARRAY from sweep to sweep until it changes ({@link withLeaveLists}),
 * so a surface that holds it in a memo recomputes only when a seat joins or leaves it.
 */
export type SweptLanes = readonly string[] | undefined;

/** No seat was archived by the leave rule: what a reader that must not follow the rule hands over, by name. */
export const NO_SWEPT_LANES: SweptLanes = undefined;

/** The swept list off a record, for a reader that holds the store's record or none at all. */
export function sweptOf(record: Pick<LaneAdoptRecord, 'swept'> | null | undefined): SweptLanes {
  return record?.swept;
}

/** The leave rule's four lists, by the key each is kept under. */
export const LEAVE_LISTS = ['seen', 'absent', 'held', 'swept'] as const;
export type LeaveList = (typeof LEAVE_LISTS)[number];

/** A lane name the estate's registry readers accept. */
const LANE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** At most this many names per list, so a file that grows by hand cannot grow without end. */
const MAX_NAMES = 2000;

/* ---------- the press lanes ---------- */



export const PRESS_LANE_PREFIX = 'hubpress-';

/** Is this lane one a hub press made? The reserved word alone, or the prefix and more, in any case. */
export function isPressLane(lane: string): boolean {
  const name = lane.toLowerCase();
  return name === PRESS_LANE_PREFIX.slice(0, -1) || name.startsWith(PRESS_LANE_PREFIX);
}

/* ---------- reading and writing ---------- */

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string' && LANE_NAME.test(item)) out.add(item);
    if (out.size >= MAX_NAMES) break;
  }
  return [...out].sort();
}

/** A project id as estate.json holds one: a short word with no line break, so a hand edited value cannot grow. */
const PROJECT_ID = /^[^\r\n]{1,120}$/;

/** A map of lane to lane (or lane to project) read off estate.json: an entry that is not two such words costs only
 *  itself, and the map is kept in key order. */
function pairMap(value: unknown, to: RegExp): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const at = (value as Record<string, unknown>)[key];
    if (!LANE_NAME.test(key) || typeof at !== 'string' || !to.test(at) || at === key) continue;
    out[key] = at;
    count += 1;
    if (count >= MAX_NAMES) break;
  }
  return out;
}

/** Are these two maps the same, key for key? */
function sameMap(a: Readonly<Record<string, string>> | undefined, b: Readonly<Record<string, string>> | undefined): boolean {
  const left = Object.keys(a ?? {});
  const right = Object.keys(b ?? {});
  return left.length === right.length && left.every((key) => (a ?? {})[key] === (b ?? {})[key]);
}

/** Read the record from estate.json. Anything mangled costs that list, never the read. A file written before the
 *  leave rule carries none of its lists and reads exactly as it always did. */
export function readLaneAdoptRecord(value: unknown): LaneAdoptRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const record: LaneAdoptRecord = {
    leftOut: Array.isArray(raw.leftOut) ? names(raw.leftOut) : null,
    removed: names(raw.removed),
  };
  for (const key of LEAVE_LISTS) {
    const list = names(raw[key]);
    if (list.length > 0) record[key] = list;
  }
  const rehomed = names(raw.rehomed);
  if (rehomed.length > 0) record.rehomed = rehomed;
  const formerly = pairMap(raw.formerly, LANE_NAME);
  if (Object.keys(formerly).length > 0) record.formerly = formerly;
  const renameHomes = pairMap(raw.renameHomes, PROJECT_ID);
  if (Object.keys(renameHomes).length > 0) record.renameHomes = renameHomes;
  return record;
}

/** What estate.json carries for this record, or undefined when there is nothing to write, so an estate that has
 *  never swept and never deleted a seat is written exactly as before. */
export function savedLaneAdopt(record: LaneAdoptRecord): SavedLaneAdopt | undefined {
  const leave: Partial<Record<LeaveList | 'rehomed', string[]>> = {};
  for (const key of LEAVE_LISTS) {
    const list = record[key];
    if (list && list.length > 0) leave[key] = [...list];
  }
  if (record.rehomed && record.rehomed.length > 0) leave.rehomed = [...record.rehomed];
  const maps: Pick<SavedLaneAdopt, 'formerly' | 'renameHomes'> = {};
  if (record.formerly && Object.keys(record.formerly).length > 0) maps.formerly = { ...record.formerly };
  if (record.renameHomes && Object.keys(record.renameHomes).length > 0) maps.renameHomes = { ...record.renameHomes };
  if (record.leftOut === null && record.removed.length === 0 && Object.keys(leave).length === 0
    && Object.keys(maps).length === 0) return undefined;
  return record.leftOut === null
    ? { removed: [...record.removed], ...leave, ...maps }
    : { leftOut: [...record.leftOut], removed: [...record.removed], ...leave, ...maps };
}

/** The record with its renames set to this map (lib/laneAdopt), dropped when empty. The SAME OBJECT when nothing moved. */
export function withFormerly(record: LaneAdoptRecord, formerly: Readonly<Record<string, string>>): LaneAdoptRecord {
  if (sameMap(record.formerly, formerly)) return record;
  const next: LaneAdoptRecord = { ...record };
  const sorted = Object.fromEntries(Object.keys(formerly).sort().map((key) => [key, formerly[key]]));
  if (Object.keys(sorted).length > 0) next.formerly = sorted;
  else delete next.formerly;
  return next;
}

/** The record with these renamed lanes noted as placed in these projects (lib/laneAdopt `planRehome`). The SAME OBJECT
 *  when nothing new is noted. */
export function withRenameHomes(record: LaneAdoptRecord, placed: Iterable<readonly [string, string]>): LaneAdoptRecord {
  const homes: Record<string, string> = { ...(record.renameHomes ?? {}) };
  let changed = false;
  for (const [lane, project] of placed) {
    if (!LANE_NAME.test(lane) || !PROJECT_ID.test(project) || homes[lane] === project) continue;
    homes[lane] = project;
    changed = true;
  }
  if (!changed) return record;
  return { ...record, renameHomes: Object.fromEntries(Object.keys(homes).sort().map((key) => [key, homes[key]])) };
}

/** The renames a record holds, as the names resolver takes them (lib/laneNames `setFaceFormer`): new lane to old. */
export function formerlyOf(record: Pick<LaneAdoptRecord, 'formerly'> | null | undefined): ReadonlyMap<string, string> {
  return new Map(Object.entries(record?.formerly ?? {}));
}

/** The record with these lanes noted as moved out of the fallback once (lib/laneAdopt `planRehome`). The same object
 *  when nothing new is noted. */
export function withRehomed(record: LaneAdoptRecord, lanes: Iterable<string>): LaneAdoptRecord {
  const rehomed = new Set(record.rehomed ?? []);
  const before = rehomed.size;
  for (const lane of lanes) if (LANE_NAME.test(lane)) rehomed.add(lane);
  if (rehomed.size === before) return record;
  return { ...record, rehomed: [...rehomed].sort() };
}

/** The record with these lanes noted as removed. The same object when nothing new is noted. */
export function noteRemoved(record: LaneAdoptRecord, lanes: Iterable<string>): LaneAdoptRecord {
  const removed = new Set(record.removed);
  const before = removed.size;
  for (const lane of lanes) if (LANE_NAME.test(lane)) removed.add(lane);
  if (removed.size === before) return record;
  return { ...record, removed: [...removed].sort() };
}

/**
 * The record with the leave rule's four lists set to these, each kept sorted and dropped when empty. The SAME OBJECT
 * when none of the four changed, so a sweep that learned nothing writes nothing.
 */
export function withLeaveLists(
  record: LaneAdoptRecord,
  lists: Record<LeaveList, Iterable<string>>,
): LaneAdoptRecord {
  const next: LaneAdoptRecord = { ...record };
  let changed = false;
  for (const key of LEAVE_LISTS) {
    const now = [...new Set(lists[key])].sort();
    const was = record[key] ?? [];
    /* A LIST THAT DID NOT MOVE KEEPS ITS ARRAY, so a reader holding one list (the inbox holds `swept`) is not told
     * it changed because another list did. */
    if (now.length === was.length && now.every((lane, i) => lane === was[i])) continue;
    changed = true;
    if (now.length > 0) next[key] = now;
    else delete next[key];
  }
  return changed ? next : record;
}

/**
 * The record with these lanes off the swept list: the seat is HIS again. Called when he restores a seat himself
 * (store `unarchiveAgent`), so a seat he then archives is a lane he put away from that moment, before any sweep
 * runs. The same object when none of them was on the list.
 */
export function withoutSwept(record: LaneAdoptRecord, lanes: Iterable<string>): LaneAdoptRecord {
  const drop = new Set(lanes);
  const was = record.swept ?? [];
  const swept = was.filter((lane) => !drop.has(lane));
  if (swept.length === was.length) return record;
  const next: LaneAdoptRecord = { ...record };
  if (swept.length > 0) next.swept = swept;
  else delete next.swept;
  return next;
}

/** Why the store did not place a lane the sweep meant to add (store `holdRegisteredLanes`): its project is not in
 *  the estate, its project is put away, or a seat already holds its name. */
export type HoldSkip = 'project missing' | 'project archived' | 'name taken';

/** One lane the store did not place, with the seat it would have been. */
export interface HoldDrop {
  lane: string;
  agentId: string;
  reading: HoldSkip;
}

