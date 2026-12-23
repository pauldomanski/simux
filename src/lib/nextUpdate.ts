


import { OBSERVATIONS_DIR, ageWords, type Observation } from './estateInstruments';
import { zoneLabel, zoneOffsetMinutes } from './macClock';

export const NEXT_UPDATE_PATH = `${OBSERVATIONS_DIR}/next-update.json`;
export const NEXT_UPDATE_SCHEMA = 'next_update@1';

/** Where the next update stands. `none` is the estate's word for nothing on its way. */
export type UpdateStage = 'testing' | 'building' | 'checking' | 'ready' | 'held' | 'none';
/** One item's check on the hub. */
export type ItemCheck = 'waiting' | 'passed' | 'failed' | 'not_checkable';

export const UPDATE_STAGES: readonly UpdateStage[] = ['testing', 'building', 'checking', 'ready', 'held', 'none'];
export const ITEM_CHECKS: readonly ItemCheck[] = ['waiting', 'passed', 'failed', 'not_checkable'];

export interface UpdateItem {
   
  words: string;
  check: ItemCheck;
}

/** The feed's body, read. */
export interface NextUpdate {
  stage: UpdateStage;
  /** The held reason, in the estate's words; set only when the stage is held. */
  heldReason: string | null;
  items: UpdateItem[];
  /** The measured install time, a UTC stamp, or null when none is measured. */
  installAt: string | null;
  /** The step not yet proven, in the estate's words; null only when an install time is measured. */
  unproven: string | null;
}

/** An update on its way, as the bar draws it: the body, and whether the feed's own expiry has passed. */
export interface ComingUpdate {
  update: NextUpdate;
  stale: boolean;
  observedAt: string;
}

/** The stage lines, as the card and the mark say them. Held says its reason instead (`stageLine`). */
export const STAGE_WORDS: Record<Exclude<UpdateStage, 'held' | 'none'>, string> = {
  testing: 'Testing on the server',
  building: 'Building on the hub',
  checking: 'Checking on the hub',
  ready: 'Ready for your Mac',
};

/** The hub check states, in words. */
export const CHECK_WORDS: Record<ItemCheck, string> = {
  waiting: 'Waiting',
  passed: 'Passed',
  failed: 'Failed',
  not_checkable: 'Not checkable on the hub',
};

/** The estate's words, trimmed, with one closing full stop dropped, since the card writes each after a colon on a line
 *  of its own; null when there are none. */
function estateWords(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/\.$/, '').trim();
  return text === '' ? null : text;
}

/** A UTC stamp the clock can read, or null. */
function stamp(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  return Number.isFinite(Date.parse(raw)) ? raw.trim() : null;
}

/**
 * The feed's body, read whole or not at all (null). `none` reads as itself, whatever else the file holds, so the file the
 * estate leaves between updates needs nothing but its stage.
 */
export function decodeNextUpdate(body: Record<string, unknown>): NextUpdate | null {
  const stage = UPDATE_STAGES.find((s) => s === body.stage);
  if (stage === undefined) return null;
  if (stage === 'none') return { stage, heldReason: null, items: [], installAt: null, unproven: null };
  if (!Array.isArray(body.items) || body.items.length === 0) return null;
  const items: UpdateItem[] = [];
  for (const raw of body.items) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    const words = typeof row.words === 'string' ? row.words.trim() : '';
    const check = ITEM_CHECKS.find((c) => c === row.check);
    if (words === '' || check === undefined) return null;
    items.push({ words, check });
  }
  const heldReason = stage === 'held' ? estateWords(body.held_reason) : null;
  if (stage === 'held' && heldReason === null) return null;
  const hasTime = body.install_at !== null && body.install_at !== undefined;
  const installAt = hasTime ? stamp(body.install_at) : null;
  if (hasTime && installAt === null) return null;
  const unproven = estateWords(body.unproven);
  if (installAt === null && unproven === null) return null;
  return { stage, heldReason, items, installAt, unproven };
}

/** True for a body this module wrote: an observation handed in by anything else draws no mark. */
function isNextUpdate(body: unknown): body is NextUpdate {
  if (body === null || typeof body !== 'object') return false;
  const b = body as Partial<NextUpdate>;
  return UPDATE_STAGES.includes(b.stage as UpdateStage) && Array.isArray(b.items);
}

/** The update on its way, or null for no mark: the feed was not read, says `none`, or holds nothing. A stale reading
 *  still draws, with its age (`staleLine`): an update the estate has stopped speaking of is still the last thing it
 *  said, and hiding a held update because its writer is late would hide the very news this card is for. */
export function updateOnItsWay(observation: Observation<NextUpdate> | null): ComingUpdate | null {
  if (observation === null || observation.kind !== 'read') return null;
  const update = observation.body;
  if (!isNextUpdate(update) || update.stage === 'none' || update.items.length === 0) return null;
  return { update, stale: observation.stale, observedAt: observation.observedAt };
}

/** The stage in one plain line. */
export function stageLine(update: NextUpdate): string {
  if (update.stage === 'held') return `Held: ${update.heldReason ?? 'no reason given'}`;
  if (update.stage === 'none') return 'Nothing on its way';
  return STAGE_WORDS[update.stage];
}

/** The tone the stage's dot and the bar's mark wear: working while it moves, red while it is held, green when ready. */
export function stageTone(stage: UpdateStage): 'working' | 'held' | 'ready' {
  if (stage === 'held') return 'held';
  if (stage === 'ready') return 'ready';
  return 'working';
}

/** An item's hub check, in words. */
export function checkWord(check: ItemCheck): string {
  return CHECK_WORDS[check];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;

/** `at` on the wall clock of `zone`: "at 22:25 (SAST)", "tomorrow at 06:10 (SAST)", or "on Tue 27 Oct at 06:10 (SAST)"
 *  for any other day, the day judged against `now` in that same zone. */
export function wallTimeWords(at: number, now: number, zone: string): string {
  const offset = zoneOffsetMinutes(zone, at) ?? 0;
  const wall = new Date(at + offset * 60_000);
  const nowOffset = zoneOffsetMinutes(zone, now) ?? 0;
  const nowWall = new Date(now + nowOffset * 60_000);
  const two = (n: number): string => String(n).padStart(2, '0');
  const time = `${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())} (${zoneLabel(zone, at)})`;
  const dayOf = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((dayOf(wall) - dayOf(nowWall)) / DAY_MS);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${WEEKDAYS[wall.getUTCDay()]} ${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]} at ${time}`;
}

/** The install line: the measured time in his zone, or "No time yet:" and the step not yet proven. */
export function installLine(update: NextUpdate, now: number, zone: string): string {
  if (update.installAt !== null) {
    const at = Date.parse(update.installAt);
    if (at > now) return `Installs on your Mac ${wallTimeWords(at, now, zone)}`;
    return `No time yet: it was due ${wallTimeWords(at, now, zone)}`;
  }
  return `No time yet: ${update.unproven ?? 'a step is not proven yet'}`;
}

/** Whether the install line names a measured time still ahead. */
export function installMeasured(update: NextUpdate, now: number): boolean {
  return update.installAt !== null && Date.parse(update.installAt) > now;
}

/** The age line a stale reading draws under its stage. */
export function staleLine(observedAt: string, now: number): string {
  const at = Date.parse(observedAt);
  const age = Number.isFinite(at) ? ageWords(Math.max(0, now - at)) : null;
  return age === null
    ? 'This reading has stopped updating, so it may be out of date'
    : `Last read ${age} ago, so this may be out of date`;
}

/** How many changes the update carries, in words. */
export function changesWords(update: NextUpdate): string {
  const n = update.items.length;
  return n === 1 ? '1 change' : `${n} changes`;
}

/** The mark's accessible name: what a press does, then the stage. */
export function markLabel(update: NextUpdate, open: boolean): string {
  return `${open ? 'Close' : 'Open'} your next update. ${stageLine(update)}.`;
}

/** The mark's tip: what the update carries, then the stage. */
export function markTip(update: NextUpdate): string {
  return `Your next update: ${changesWords(update)}. ${stageLine(update)}.`;
}
