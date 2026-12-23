


import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { isTauri } from './pty';
import { ESTATE_BUILD, isPublicEdition } from './edition';
import { askUsageReader } from './usageReaderLacks';
import { noteSeatReading } from './seatReadings';
import { LOCAL_HOST } from './onboarding/types';
import {
  MAX_RESET_AT, bindingLeft, meteredWindows, percentText, resetClockText, resetText, spentFor, windowsFor,
  type WindowKey as MeterWindow,
} from './headroom';
import type { Runtime } from '../types/estate';
import type { GlyphName } from '../components/composer/Glyph';

/** A blank transport host names the workspace server in every seat command. */
export const ESTATE_HOST = '';

/** What a reader says when a public project names no machine: the core's own
 *  refusal for a blank host (`CHOOSE_A_MACHINE`, crates/dmux-pty/src/edition.rs)
 *  and DESIGN.md section 8's "Project with no machine" row, so the words are
 *  the same whether the core refused or the reader never asked. */
export const NO_MACHINE = 'Choose a machine for this project first.';



export function seatHostFor(laneHost: string | null | undefined): string | null {
  if (!isPublicEdition()) return ESTATE_HOST;
  const machine = (laneHost ?? '').trim();
  return machine === '' ? null : machine;
}



export function batteryHostsFor(onScreen: string | null | undefined, machines: readonly string[]): string[] {
  const others = [...new Set(machines.map((host) => host.trim()).filter(Boolean))].sort();
  if (!isPublicEdition()) return [ESTATE_HOST, ...others];
  const first = (onScreen ?? '').trim() || LOCAL_HOST;
  return [first, ...others.filter((host) => host !== first)];
}

/** One account, as the estate reports it. Percentages are REMAINING, never
 *  used, a locked estate law, because the batteries read as batteries. */
export interface Seat {
  removable?: boolean;
  name: string;
  email: string;
  plan: string;
  /** The account home ON THE LANE HOST. A `.lanes.conf` row names a seat home
   *  in column 3, so choosing "which identity should this lane boot on" needs
   *  the path and not just the label. Empty when the estate did not say. */
  home: string;
  /** The account that home's own `auth-resident.json` marker says is resident
   *  there, or '' where no marker exists. A home that has never been rotated
   *  carries no marker, so EMPTY IS NOT A MISMATCH: it is the ordinary case
   *  and the seat is placeable. See {@link seatPlacement}. */
  resident?: string;
  /**
   * THE LOGIN THIS ROW'S HOME IS ACTUALLY BOUND TO, and the one identity two
   * lists may be matched on.
   *
   * `name` and `email` are the estate's own LABELS: `system` and
   * `claude-main`. A client box names the same home `claude-main` and puts
   * a REAL ADDRESS in its `email`, so the two fields carry different kinds of
   * value on different hosts and neither is an identity. This one is read from
   * the home itself by the reader's `bound_identity`.
   *
   * NULL IS A STATE AND NEVER A KEY. A home whose address could not be read
   * answers null with `loginSource` saying why; such a row is drawn on its own
   * and never merged, because "both unreadable" is not "the same account".
   * Older readers do not send this field at all, which reads as null and is the
   * same safe answer.
   */
  login?: string | null;
  /** How {@link login} was read, or the reason it could not be. */
  loginSource?: string;
  /**
   * The OTHER names the estate gives this same login, folded in when one login
   * turned out to wear two of them. Measured 2026-09-22: `claude-gamma` and
   * `claude-delta` are one account, so one of those names rides here
   * rather than drawing a second row with the same meter.
   */
  alsoKnownAs?: readonly string[];
  

  boxEmail?: string;
  /**
   * This row is a HOME whose bound login could not be read, so it stands alone.
   * It is never merged with another unreadable home: two unknowns are not one
   * account. {@link loginSource} carries the reason.
   */
  unbound?: boolean;
  /**
   * The meter family this row was listed under, stamped by the reader off the
   * answer's own `family`.
   *
   * IT IS NOT A NEW FACT, it is one the row already travelled beside and lost.
   * `seat-usage.py` is asked for one family and answers with it, and every
   * judgement about which WINDOWS a seat has is that family's
   * (`meteredWindows`). Without it on the row, the two functions that rank the
   * list had no family to ask and judged every seat as though it had a five
   * hour window: a Codex seat, whose family this app has measured as having
   * only the weekly, could be banded SPENT off a five hour figure its own row
   * never draws.
   *
   * Optional because it is a reading of the estate's answer, and a `Seat`
   * assembled in a harness has no answer to read. Absent reads as `claude`,
   * which is the family every caller meant while there was only one list.
   */
  family?: string;
  /** Percent of the 5-hour window left, or null when the meter is blind. */
  fiveHour: number | null;
  /** THE METER'S OWN WORD FOR WHY A WINDOW HAS NO FIGURE, when it has one.
   *  `untracked` means the PLAN omits this window, so there is no limit for a
   *  percentage to be a percentage OF; that is a different fact from a blind
   *  read and the panel says it in different words. A missing reset time is
   *  NOT this: a tracked window whose rollover instant was not reported keeps
   *  its real figure and says n/a in the reset column, which is what the two
   *  Claude seats beside claude-gamma proved on 2026-09-16. */
  fiveHourState?: WindowState | null;
  fiveHourFreshness?: WindowFreshness;
  

  fiveHourObservedMinutesAgo?: number | null;
  /** The meter's own sentence for a window that is not live: why it is held
   *  or absent, how old it is, and the collector's words where it has any. */
  fiveHourNote?: string | null;
  /** Percent of the 7-day window left, or null when the meter is blind. */
  sevenDay: number | null;
  sevenDayState?: WindowState | null;
  sevenDayFreshness?: WindowFreshness;
  sevenDayObservedMinutesAgo?: number | null;
  sevenDayNote?: string | null;
  

  fiveHourRefilledAt?: number | null;
  sevenDayRefilledAt?: number | null;
  

  /** The requested family's own window, when that family is metered. */
  scoped: number | null;
  scopedFreshness?: WindowFreshness;
  scopedObservedMinutesAgo?: number | null;
  scopedNote?: string | null;
  /** The Fable sub-window by name, whatever family was asked for. The lane's
   *  own statusline prints it (the `ƒ` segment), so the switcher has to be
   *  able to show the same number or the two surfaces disagree. */
  fable: number | null;
  fableFreshness?: WindowFreshness;
  fableObservedMinutesAgo?: number | null;
  fableNote?: string | null;
  /** Would the automatic router pick this seat? Not "may the operator". */
  available: boolean;
  /** Why the router would skip it. Present exactly when `available` is false. */
  reason: string | null;
  /** A closed account state the picker can act on. Unknown states are dropped. */
  status?: 'unpaid';
  /** The registry note behind an unpaid state. It is data, never surface copy. */
  unpaidWhy?: string;
  reserved: boolean;
  /** Why the roster reserved it, relayed for the reservation icon. */
  reservation?: string | null;
  /** True when the numbers are the LAST GOOD reading rather than a current one.
   *  Never hidden: the operator is deciding whether to trust them. */
  stale: boolean;
  /** Age of the reading in whole minutes, or null when unknown. */
  observedMinutesAgo: number | null;
  

  machine?: string;
  /** Where the reading came from, in the far side's own words ("Acme box
   *  kit"). Provenance for a seat read on another box; absent when the meter
   *  read it here. Data, drawn beside the age chip and never invented. */
  source?: string | null;
  /** The meter's own sentence for a row with nothing to draw ("usage endpoint
   *  refused this credential recently"). Drawn under such a row, after the
   *  router's hold word and before the registry's unpaid note. */
  note?: string | null;
  /** When each window rolls over, and how long it runs. Absent for a window the
   *  meter had no reading for, which is not the same as a window with no reset:
   *  see `WindowReset`. */
  resets: Partial<Record<WindowKey, WindowReset>>;
}

/** The windows a seat reports on, in the order a row shows them. */
export type WindowKey = '5h' | '7d' | 'scoped' | 'fable';

/** Whether one window is current, retained from an older read, or unread. */
export type WindowFreshness = 'live' | 'stale' | 'blind';

/** The meter's own word for a window's state, when it says one. `untracked` is
 *  a plan that omits the window; `not_started` is an idle window that IS
 *  metered and genuinely has all of itself left. Only the first is an absence. */
export type WindowState = 'untracked' | 'not_started';

/** A window's rollover, straight off the meter. */
export interface WindowReset {
  /** Epoch SECONDS, as headroom reports it. */
  at: number;
  /** The window's length in minutes, when the meter said. Null leaves a
   *  countdown able to say WHEN, but not how far through it is. */
  minutes: number | null;
}




/** Why there is no resident account to name. Machine tokens, never prose: a
 *  surface draws these as the named absences it already has.
 *
 *   - `noLane`         the lane name did not travel with the request.
 *   - `registryUnread` the lane registry itself could not be read, so nothing is
 *                      known about any lane's row. Distinct from `noLaneRow` on
 *                      purpose: that one is a POSITIVE claim that the registry
 *                      was read and this lane is not in it, and the far side
 *                      answered it for an unreadable file too until the split.
 *                      They send a reader to different repairs.
 *   - `noLaneRow`      the registry was read and has no row for this lane.
 *   - `noSeatHome`     the row is there and its column 3 is empty.
 *   - `noSeatDir`      the row names a seat home that is not a directory on the
 *                      lane host: deleted, a dangling symlink, a path that is a
 *                      file, a `~` nobody expanded. A claim about the ROW, and
 *                      split off `noBinding` because "no credential in the home"
 *                      is a claim about the contents of a home there is no
 *                      evidence exists, and it sends a reader to re-login a seat
 *                      when the repair is a registry row. The estate's own
 *                      repair path refuses the same shape: `lane-heal.sh` exits
 *                      2 with "registry row is malformed" when column 3 is not a
 *                      directory.
 *   - `noProvider`     the estate maps no credential provider onto the family
 *                      that was asked for, so no file can be said to name the
 *                      home's identity. Never a default: guessing the file is
 *                      how a Claude account gets named off a Codex login.
 *   - `noBinding`      the home holds no readable credential to identify. ONLY
 *                      that: it used to be the far side's catch-all, which put
 *                      faults with nothing to do with a credential under a token
 *                      naming one.
 *   - `unlisted`       the bound identity matches no account the meter listed.
 *   - `duplicateIdentity` the identity bound in the home belongs to MORE than
 *                      one account the meter listed. The estate's own sweep has
 *                      a name for two accounts resolving to one identity,
 *                      DUPLICATE IDENTITY, and files it rather than resolving
 *                      it; a surface that took the first of the two would be
 *                      naming a contested account beside a lane.
 *   - `conflict`       the auth-resident marker and the credential disagree.
 *                      HISTORICAL: the current script does not send it. An
 *                      uncorroborated marker is ignored there, which is what
 *                      guard.py and collect.py do with one. Kept because the Mac
 *                      ships ahead of the estate and an older far side still
 *                      answers with it.
 *   - `readFailed`     the resident read raised on the far side. A fault in the
 *                      script, not evidence about the lane, and it costs the
 *                      resident block only - never the seat list.
 *   - `unread`         the meter answered without a resident block at all: an
 *                      older script on the far side, which is a fact about the
 *                      ESTATE and not about the lane. Also what an absence token
 *                      this build cannot interpret reads as.
 */
export type ResidentAbsence =
  | 'noLane' | 'registryUnread' | 'noLaneRow' | 'noSeatHome' | 'noSeatDir' | 'noProvider'
  | 'noBinding' | 'unlisted' | 'duplicateIdentity' | 'conflict' | 'readFailed' | 'unread';

/**
 * The resident read, DECODED INTO THE TWO STATES THE ESTATE CAN BE IN.
 *
 * The wire is still the flat seven-key object `seat-usage.py` prints, and this
 * file is the only place that reads it: `readResident` decodes, every consumer
 * reads this union. That is the whole of the change. The flat form had seven
 * fields that were each `T | null` and only two lawful combinations between
 * them, so it could spell states the estate never produces - a name beside a
 * stated absence, an absence with a receipt on it, a `source` for a home nobody
 * identified - and each consumer had to rebuild the same rule to rule them out.
 * `readResident` already knew that rule; it wrote its answer back into a shape
 * that had forgotten it.
 *
 * WHAT THE TWO SHAPES CARRY IS UNCHANGED, field for field, and that is
 * deliberate. `source` and `marker` are receipts for an account that was named,
 * so they live only on the named shape, which is exactly what the flat reader
 * already did with them (its absence branch left both null whatever the payload
 * said). `email` and `home` ride on BOTH, because an absence knows them often:
 * `noBinding` names the home it could not read a credential in, and
 * `duplicateIdentity` names the identity two accounts answer to. Dropping them
 * from the absence would lose evidence the far side went to the trouble of
 * sending.
 */
export type Residency = ResidentIdentity | ResidentAbsent;

/** The lane's seat home serves this account, and here is what proved it. */
export interface ResidentIdentity {
  kind: 'resident';
  /** The account named. Never empty: a blank name is not a residency. */
  account: string;
  /** The identity actually bound in the home, which is what named the account. */
  email: string | null;
  /** The seat home read, straight off `.lanes.conf` column 3. */
  home: string | null;
  /** WHICH FILE said so, in the estate guard's own wording. The receipt. */
  source: string | null;
  /** What the home's auth-resident marker names, when it carries one. Null is
   *  the ordinary case: no codex home on this estate carried a marker on
   *  2026-08-16, and the credential is the primary source either way. */
  marker: string | null;
}

/** No account could be named, and this is why, in the far side's own token. */
export interface ResidentAbsent {
  kind: 'absent';
  reason: ResidentAbsence;
  /** The absence in one sentence, for a title. Never drawn as a line. */
  detail: string | null;
  /** The identity read before the absence, when the far side got that far. */
  email: string | null;
  /** The seat home the registry named, when the row got that far. */
  home: string | null;
}

export type SeatUsage =
  | { kind: 'transportMissing' }
  | { kind: 'unavailable'; detail: string; emptyRoster?: true }
  | {
    kind: 'seats'; seats: Seat[]; lane: string; family: string;
    /** Who is resident on this lane's seat home. Always present: a meter that
     *  said nothing about it reads as `unread`, which is a named absence and
     *  not an absent field. */
    resident: Residency;
  };

interface RawSeats {
  kind: 'transportMissing' | 'unavailable' | 'seats';
  detail?: string;
  json?: string;
}





export interface SeatPlacement {
  /** True when a run may be sent here. */
  placeable: boolean;
  /** Who actually lives in the home, when that is not this seat. */
  heldBy: string | null;
}

export function seatPlacement(seat: Pick<Seat, 'name' | 'resident'>): SeatPlacement {
  const resident = (seat.resident ?? '').trim();
  if (resident === '') return { placeable: true, heldBy: null };
  const bare = (word: string): string => word.replace(/^claude-/, '');
  if (bare(resident) === bare(seat.name)) return { placeable: true, heldBy: null };
  return { placeable: false, heldBy: bare(resident) };
}

/** The harness word the bar's account door names: "Codex", "Antigravity" or "Claude". */
export function seatWord(runtime: Runtime | null | undefined): string {
  if (runtime === 'Codex') return 'Codex';
  return ESTATE_BUILD && runtime === 'Antigravity' ? 'Antigravity' : 'Claude';
}

export function seatFamily(runtime: Runtime): string {
  /* Antigravity is its own family: it holds no Claude or Codex account, so a usage or account read keyed on the family
   * finds no row for it and draws nothing, rather than another family's meter under its name. */
  if (ESTATE_BUILD && runtime === 'Antigravity') return 'antigravity';
  return runtime === 'Codex' ? 'codex' : 'claude';
}



export function modelGlyph(family: string, model: string | null | undefined): GlyphName {
  if (family.trim().toLowerCase() === 'codex') return 'codex';
  const first = (model ?? '').trim().split(/\s+/)[0].toLowerCase();
  if (first === 'fable') return 'fable';
  if (first === 'opus') return 'opus';
  return 'model';
}

/** Ask the project host. Never throws: a switcher that cannot reach the meter has to
 *  say so on the surface, not blow up the caller. */
export function fetchSeatUsage(
  host: string,
  lane: string,
  family = 'claude',
): Promise<SeatUsage> {
  

  if (isTauri() && isPublicEdition()) return askUsageReader(host, () => readSeatUsage(host, lane, family));
  return readSeatUsage(host, lane, family);
}

/** The one `seat_usage` read behind `fetchSeatUsage`, as it was. Never throws. */
async function readSeatUsage(host: string, lane: string, family: string): Promise<SeatUsage> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'no estate link in the browser harness' };
  let raw: RawSeats;
  try {
    raw = await invoke<RawSeats>('seat_usage', { host, lane, family });
  } catch (err) {
    return { kind: 'unavailable', detail: err instanceof Error ? err.message : String(err) };
  }
  /* "NEVER THROWS" HAS TO INCLUDE THIS. The `catch` above only covers a command
   * that REJECTED; a command that RESOLVED with something other than the struct
   * this signature promises - a null, a string, an older backend's shape - hit
   * `raw.kind` a line later and threw past every caller. The dock calls this
   * without a `.catch` (its `void fetch(...).then(...)` has nowhere to put
   * one), so that throw surfaced as an unhandled rejection rather than as a
   * named absence, which is the one outcome this function's contract rules out.
   * Same law as `readSeatJson` below: a far side that changed costs a reading,
   * never the caller. */
  if (!raw || typeof raw !== 'object') {
    return { kind: 'unavailable', detail: 'the meter answered in a shape this app cannot read' };
  }
  if (raw.kind === 'transportMissing') return { kind: 'transportMissing' };
  if (raw.kind !== 'seats' || !raw.json) {
    return { kind: 'unavailable', detail: raw.detail ?? 'the meter said nothing' };
  }
  const usage = readSeatJson(raw.json);
  /* EVERY GOOD ANSWER IS SHARED (ask 226e4d, lib/seatReadings): whichever surface asked, the tray and the top bar can draw
   * it, so one surface never holds a reading while the next says the meter did not answer. */
  noteSeatReading(host, family, usage);
  return usage;
}

export type SeatHomes =
  | { kind: 'homes'; claude: Seat[]; codex: Seat[] }
  | { kind: 'unavailable' };

/** Validate configured homes independently of usage and account routing. */
export function readSeatHomes(json: string): SeatHomes {
  const unread = { kind: 'unavailable' } as const;
  try {
    const inventory = JSON.parse(json);
    if (inventory?.version !== 1 || !Array.isArray(inventory.homes)) return unread;
    const result: Extract<SeatHomes, { kind: 'homes' }> = { kind: 'homes', claude: [], codex: [] };
    const names = new Set<string>();
    const homes = new Set<string>();
    for (const row of inventory.homes) {
      if (!row || (row.family !== 'claude' && row.family !== 'codex')) return unread;
      const family: 'claude' | 'codex' = row.family;
      const markers = family === 'claude' ? ['.claude.json', '.credentials.json'] : ['auth.json', 'config.toml'];
      if (typeof row.name !== 'string' || !new RegExp(`^${family}-[A-Za-z0-9][A-Za-z0-9_-]*$`).test(row.name)
        || !markers.includes(row.evidence) || typeof row.home !== 'string'
        || !row.home.startsWith('/') || /[\u0000-\u001f\u007f]/.test(row.home)
        || row.home.split('/').some((part: string) => part === '.' || part === '..')
        || !row.home.endsWith(`/ai-accounts/homes/${row.name}`)
        || names.has(row.name) || homes.has(row.home)) return unread;
      names.add(row.name);
      homes.add(row.home);
      result[family].push({
        name: row.name, home: row.home, family, email: '', plan: '',
        fiveHour: null, sevenDay: null, scoped: null, fable: null,
        available: false, reason: 'Usage is unavailable for accounts on this host.',
        reserved: false, stale: false, observedMinutesAgo: null, resets: {},
      });
    }
    return result;
  } catch {
    return unread;
  }
}

/** One fixed native operation; the remote command is owned by the core. */
export async function fetchSeatHomes(host: string): Promise<SeatHomes> {
  if (!isTauri() || !host.trim()) return { kind: 'unavailable' };
  try {
    const raw = await invoke<RawSeats>('seat_usage', { host, lane: 'dmux', homesOnly: true });
    return raw?.kind === 'seats' && typeof raw.json === 'string'
      ? readSeatHomes(raw.json) : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}



/** Parse the estate's answer defensively, the way persist.ts reads the estate
 *  file: a field the far side changed costs a column, never the list. */
export function readSeatJson(text: string): SeatUsage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'unavailable', detail: 'the meter did not answer in JSON' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { kind: 'unavailable', detail: 'the meter answered with nothing usable' };
  }
  const body = parsed as Record<string, unknown>;
  if (typeof body.error === 'string' && body.error) {
    return { kind: 'unavailable', detail: body.error };
  }
  /* A FAULT THE FAR SIDE DID NOT PUT IN WORDS IS STILL A FAULT. The test above
   * passes an error object, or an error number, straight through to the roster
   * read below, which then answers "the meter listed no accounts" - a positive
   * claim that the meter answered with an empty roster, made about a payload
   * that was reporting a fault. The sentence is the one `fetchSeatUsage`
   * already uses for an answer in a shape this app cannot read, because that
   * is what this is.
   *
   * TRUTHINESS, AND NOT "ANYTHING THAT IS NOT EMPTY". The first spelling of
   * this test treated every value except `undefined`, `null` and `''` as a
   * fault, which reads `error: false` and `error: 0` - the two values that
   * conventionally mean NO error - as one, and costs the operator the entire
   * roster on a far side that grows a boolean flag. The target is an error
   * object or an error number carrying a fault, and both of those are truthy. */
  if (body.error) {
    return { kind: 'unavailable', detail: 'the meter answered in a shape this app cannot read' };
  }
  const family = typeof body.family === 'string' && body.family.trim()
    ? body.family.trim()
    : 'claude';
  const rows = Array.isArray(body.seats) ? body.seats : [];
  const seats = rows.map((row) => readSeat(row, family)).filter((s): s is Seat => s !== null);
  if (!seats.length) {
    return { kind: 'unavailable', detail: 'the meter listed no accounts',
      ...(Array.isArray(body.seats) && body.seats.length === 0 ? { emptyRoster: true } : {}) };
  }
  return {
    kind: 'seats',
    seats,
    lane: typeof body.lane === 'string' ? body.lane : '',
    family,
    resident: readResident(body.resident),
  };
}

/** Every absence the far side can name, as a set this file can test against.
 *  A token this app has never heard of is NOT silently accepted: it reads as
 *  `unread`, which says the estate answered with something this build cannot
 *  interpret, rather than passing an unknown string to a surface. */
const RESIDENT_ABSENCES: readonly ResidentAbsence[] = [
  'noLane', 'registryUnread', 'noLaneRow', 'noSeatHome', 'noSeatDir', 'noProvider',
  'noBinding', 'unlisted', 'duplicateIdentity', 'conflict', 'readFailed', 'unread',
];

/** The resident block, read the same defensive way every other field is.
 *
 *  A MISSING BLOCK IS `unread` AND NOT AN EMPTY OBJECT. The far side is a script
 *  on the estate that this app ships but does not deploy, so a Mac running a new
 *  DMUX against a server carrying the old `seat-usage.py` is a real state, and
 *  it is a fact about the estate rather than about the lane. Collapsing it into
 *  "no account" would blame the lane for the script's age. */
function readResident(v: unknown): Residency {
  const unread: ResidentAbsent = {
    kind: 'absent', reason: 'unread', detail: null, email: null, home: null,
  };
  if (!v || typeof v !== 'object') return unread;
  const r = v as Record<string, unknown>;
  const text = (key: string): string | null => (
    typeof r[key] === 'string' && (r[key] as string).trim() ? (r[key] as string).trim() : null
  );
  const account = text('account');
  const absent = RESIDENT_ABSENCES.find((a) => a === r.absent) ?? null;
  /* WAS AN ABSENCE STATED AT ALL, which is a different question from whether
   * this build can name it - and running the two together was a defect. `absent`
   * above collapses an unrecognised token to null, so a payload carrying BOTH a
   * name and a token from a newer far side passed the guard below with
   * `!absent` true, drew the name, and erased the absence: exactly the shape the
   * comment under it forbids, arrived at through the one door nobody watched.
   * A field that says something this reader cannot interpret is still a field
   * that says something. */
  const stated = r.absent !== null && r.absent !== undefined
    && !(typeof r.absent === 'string' && r.absent.trim() === '');
  // Named AND absent is a shape the script never prints, and a reader that
  // accepted both would have to pick one. The absence wins: a surface that draws
  // a name over a stated absence is the failure this whole block exists to stop.
  if (account && !stated) {
    return {
      kind: 'resident',
      account,
      email: text('email'),
      home: text('home'),
      source: text('source'),
      marker: text('marker'),
    };
  }
  /* THE RECEIPTS DO NOT TRAVEL ON AN ABSENCE, and they never did: the flat
   * reader spread a blank over them here, so a payload carrying a `source` or a
   * `marker` beside a stated absence had both dropped. The union is the same
   * rule written where a consumer can see it, rather than as a spread nobody
   * reading a call site would find. */
  return {
    kind: 'absent',
    reason: absent ?? 'unread',
    detail: text('detail'),
    email: text('email'),
    home: text('home'),
  };
}

/** The lane's resident account joined to the meter row that carries its
 *  windows, or the named absence standing in for it. */
export type ResidentRead =
  | { kind: 'resident'; account: string; seat: Seat; resident: ResidentIdentity }
  | { kind: 'absent'; reason: ResidentAbsence; detail: string | null };

/**
 * Join the resident account to its own metered seat.
 *
 * THE JOIN IS BY NAME AND THE NAME IS THE REGISTRY'S, so there is no
 * reconciliation to get wrong here: the far side found the account by matching
 * the home's bound email against these very rows, so it is naming a row from
 * this list. The lookup is repeated on this side anyway, because the row is what
 * carries the reset a surface wants and a name with no row behind it can put no
 * countdown on screen - and if the two ever disagree, `unlisted` is the honest
 * answer rather than a name floating free of a reading.
 *
 * `isCurrentSeat` is deliberately NOT used. That function reconciles the LANE's
 * own statusline spelling against a registry name and tolerates one family
 * prefix to do it; both names here are the registry's own, so an exact match is
 * available and a tolerance would only widen what can be mistaken for what.
 */
export function residentRead(usage: SeatUsage): ResidentRead {
  if (usage.kind !== 'seats') {
    // No list means no join. The caller already knows the meter did not answer;
    // this says the resident read is unavailable for that same reason.
    return { kind: 'absent', reason: 'unread', detail: null };
  }
  const { resident } = usage;
  /* THE `?? 'unread'` THAT USED TO STAND HERE IS GONE, and nothing replaced it.
   * The flat read could hand this join a row with no account and no absence
   * either, a state the far side never sends, so the join had to invent a
   * reason for it. `Residency` cannot spell that row, so there is no state left
   * to invent a reason for: an absence arrives carrying its own. */
  if (resident.kind === 'absent') {
    return { kind: 'absent', reason: resident.reason, detail: resident.detail };
  }
  const seat = usage.seats.find((s) => s.name === resident.account);
  if (!seat) {
    return {
      kind: 'absent',
      reason: 'unlisted',
      detail: `the meter listed no seat named ${resident.account}`,
    };
  }
  return { kind: 'resident', account: resident.account, seat, resident };
}



export function residentByHomeLogin(usage: SeatUsage): ResidentRead | null {
  if (usage.kind !== 'seats' || usage.resident.kind !== 'absent' || usage.resident.reason !== 'unlisted') return null;
  const { home, email } = usage.resident;
  if (!home || !email) return null;
  const wanted = email.trim().toLowerCase();
  const bound = usage.seats.filter((seat) => seat.home === home
    && (seat.login ?? '').trim().toLowerCase() === wanted);
  if (bound.length !== 1) return null;
  const seat = bound[0];
  return { kind: 'resident', account: seat.name, seat, resident: {
    kind: 'resident', account: seat.name, home: seat.home, email,
    source: 'the login bound in the lane home', marker: null,
  } };
}

/** The epoch seconds of a passed reset, or null when the field is absent or not a plain positive number. */
function refilledAt(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function readSeat(v: unknown, family: string): Seat | null {
  if (!v || typeof v !== 'object') return null;
  const s = v as Record<string, unknown>;
  const name = typeof s.name === 'string' ? s.name.trim() : '';
  // Without a name there is no seat to switch to, whatever else came back.
  if (!name) return null;
  const fiveHour = percent(s.fiveHour);
  const sevenDay = percent(s.sevenDay);
  /* ONLY THE TWO WORDS THE METER SAYS, and anything else is dropped rather than
   * carried through as a state this app has no rendering for. */
  const windowState = (v: unknown): WindowState | null =>
    v === 'untracked' || v === 'not_started' ? v : null;
  const scoped = percent(s.scoped);
  const fable = percent(s.fable);
  const stale = s.stale === true;
  const status = s.status === 'unpaid' ? 'unpaid' as const : null;
  const unpaidWhy = status && typeof s.unpaidWhy === 'string' && s.unpaidWhy.trim()
    ? s.unpaidWhy.trim()
    : null;
  return {
    name,
    ...(typeof s.removable === 'boolean' ? { removable: s.removable } : {}),
    email: typeof s.email === 'string' ? s.email : '',
    plan: typeof s.plan === 'string' ? s.plan : '',
    home: typeof s.home === 'string' ? s.home : '',
    resident: typeof s.resident === 'string' ? s.resident.trim() : '',
    /* The answer's family, not the row's: `seat-usage.py` is asked for one
     * family and every row it prints is a seat in that family's list. */
    family,
    fiveHour,
    fiveHourState: windowState(s.fiveHourState),
    sevenDayState: windowState(s.sevenDayState),
    fiveHourFreshness: readWindowFreshness(s.fiveHourFreshness, fiveHour, stale),
    ...ownAge(s, 'fiveHourObservedMinutesAgo'),
    fiveHourNote: sentence(s.fiveHourNote),
    sevenDay,
    sevenDayFreshness: readWindowFreshness(s.sevenDayFreshness, sevenDay, stale),
    ...ownAge(s, 'sevenDayObservedMinutesAgo'),
    sevenDayNote: sentence(s.sevenDayNote),
    ...(refilledAt(s.fiveHourRefilledAt) !== null ? { fiveHourRefilledAt: refilledAt(s.fiveHourRefilledAt) } : {}),
    ...(refilledAt(s.sevenDayRefilledAt) !== null ? { sevenDayRefilledAt: refilledAt(s.sevenDayRefilledAt) } : {}),
    scoped,
    scopedFreshness: readWindowFreshness(s.scopedFreshness, scoped, stale),
    ...ownAge(s, 'scopedObservedMinutesAgo'),
    scopedNote: sentence(s.scopedNote),
    fable,
    fableFreshness: readWindowFreshness(s.fableFreshness, fable, stale),
    ...ownAge(s, 'fableObservedMinutesAgo'),
    fableNote: sentence(s.fableNote),
    available: s.available === true,
    reason: typeof s.reason === 'string' && s.reason ? s.reason : null,
    ...(status ? { status, ...(unpaidWhy ? { unpaidWhy } : {}) } : {}),
    reserved: s.reserved === true,
    reservation:
      typeof s.reservation === 'string' && s.reservation.trim()
        ? s.reservation.trim()
        : null,
    stale,
    /* THE LOGIN BOUND IN THE ROW'S HOME, when the reader says it: the key the
     * dock's resident join falls back on (`residentByHomeLogin`). Absent from
     * an older reader's rows, and then absent here too. */
    ...(typeof s.login === 'string' && s.login.trim() ? { login: s.login.trim() }
      : s.login === null ? { login: null } : {}),
    observedMinutesAgo: minutes(s.observedMinutesAgo),
    source: sentence(s.source),
    note: sentence(s.note),
    resets: readResets(s.resets),
  };
}

/** A window's own age, kept apart from an ABSENT one. A far side that
 *  predates the per window fields sends no key, and that is the only case
 *  `seatWindowAge` may fall back to the row's stamp; a far side that sent
 *  `null` said this window has no date, and null it stays. Spreading nothing
 *  for the absent key is what keeps the two apart on the `Seat`. */
function ownAge(
  s: Record<string, unknown>,
  key: 'fiveHourObservedMinutesAgo' | 'sevenDayObservedMinutesAgo'
    | 'scopedObservedMinutesAgo' | 'fableObservedMinutesAgo',
): Partial<Pick<Seat, typeof key>> {
  return key in s ? { [key]: minutes(s[key]) } : {};
}

/** An age in whole minutes, or null: the same read the row's age has always
 *  had, spelled once for the five fields that carry one. */
function minutes(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null;
}

/** A non-empty sentence from the far side, or null. */
function sentence(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function readWindowFreshness(
  value: unknown,
  left: number | null,
  legacyStale: boolean,
): WindowFreshness {
  if (value === 'live' || value === 'stale' || value === 'blind') return value;
  if (left === null) return 'blind';
  return legacyStale ? 'stale' : 'live';
}

/** The reset map, read the same defensive way every other field is: a shape the
 *  far side changed costs a countdown, never the row.
 *
 *  `MAX_RESET_AT` is the line past which nothing downstream can draw the
 *  number: finite is not the same as renderable, and `1e300` used to pass here
 *  and then make `resetText`, `untilText` and the countdown bar's own
 *  `windowProgress` say three different things about one window. Two of those
 *  three are left: the bar and its reader went on 2026-08-20 and the threshold
 *  did not. It is `lib/headroom`'s constant rather
 *  than a second copy, because a threshold spelled twice is a threshold that
 *  drifts. `scripts/seat-usage.py` refuses the same value at the meter; this is
 *  the rail under it, for a payload from an older far side. */
function readResets(v: unknown): Partial<Record<WindowKey, WindowReset>> {
  const out: Partial<Record<WindowKey, WindowReset>> = {};
  if (!v || typeof v !== 'object') return out;
  const body = v as Record<string, unknown>;
  for (const key of ['5h', '7d', 'scoped', 'fable'] as const) {
    const entry = body[key];
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const at = typeof e.at === 'number' && Number.isFinite(e.at)
      && e.at > 0 && e.at <= MAX_RESET_AT ? e.at : null;
    if (at === null) continue;
    const minutes = typeof e.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes > 0
      ? e.minutes
      : null;
    out[key] = { at, minutes };
  }
  return out;
}

/** A reading, or null. Anything that is not a real number in range is BLIND,
 *  never 0, the difference between "this seat is empty" and "I cannot see
 *  this seat" is the whole decision the operator is making. */
function percent(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < 0 || v > 100) return null;
  return v;
}

/**
 * What the row shows on the right: the tightest true summary of a seat.
 *
 * Three states, kept apart because confusing any two of them sends the operator
 * to the wrong account:
 *
 *   - a current reading      `5H 100% · 7D 41%`
 *   - a LAST GOOD reading    `5H 98% · 7D 38% · 87M OLD`
 *   - nothing at all         `NO READING`
 *
 * The middle one is why this function was rewritten. It used to collapse into
 * `NO READING`, which contradicted the operator's own usage widget: the widget
 * merges the last good reading and marks it stale, so it was showing gmail with
 * 98% of its 5h window free while this said the seat was unreadable. He was
 * right to disbelieve it. An old number, labelled old, beats no number.
 *
 * OVER THE WINDOWS THE FAMILY HAS, the same correction `seatGroup` and
 * `seatRank` already carry, and this was the one of the three left behind. The
 * two hard windows were spelled in here, so a Codex seat drew a named absence
 * for a five hour window that family does not have, which is verbatim the
 * defect `meteredWindows` was written to remove. It is latent while the only
 * caller asks for the claude list and every row is stamped claude, and a
 * one-token change at that call site lights it up on every Codex row.
 *
 * Fable is still not on this line and that is not this rule's doing: the row
 * has never carried more than the two hard windows and this fix does not add
 * one.
 */
export function seatHint(seat: Seat): string {
  const has = meteredWindows(seatMeterFamily(seat));
  const reads = ([['5h', '5H'], ['7d', '7D']] as [MeterWindow, string][])
    .filter(([key]) => has.includes(key))
    .map(([key, label]) => ({ label, left: seatWindow(seat, key) }));
  if (!reads.some((r) => r.left !== null)) return '';
  const head = reads
    .map((r) => `${r.label} ${r.left === null ? '\u2014' : `${Math.round(r.left)}%`}`)
    .join(' · ');
  if (!seat.stale) return head;
  const held = seatHeldAge(seat, seatMeterFamily(seat));
  const age = held === null ? 'OLD' : `${held}M OLD`;
  return `${head} · ${age}`;
}


/* ------------------------------------------------------------------------ */
/* THE ONE LINE A REFUSED CLICK SHOWS                                         */
/* ------------------------------------------------------------------------ */















/* ---------- what the panel says about a seat ----------
 *
 * Three pure functions, kept out of the component on purpose. Each one is a
 * RULE about seats rather than a piece of layout, each is the kind of rule that
 * gets respelled slightly differently the second time somebody writes it, and
 * each can be put under test without mounting a popover. `lib/headroom` still
 * owns every judgement about a NUMBER; these only arrange, name and describe
 * what it decided.
 */

/** The reading a meter window names on a seat. ONE lookup, exported, so the
 *  panel and this file cannot end up drawing the Fable battery over the weekly
 *  figure in one place and not the other. */
export function seatWindow(seat: Seat, key: MeterWindow): number | null {
  if (key === '5h') return seat.fiveHour;
  if (key === '7d') return seat.sevenDay;
  if (key === 'scoped:fable') return seat.fable;
  /* MONTHLY IS A ROW'S WINDOW, NOT A SEAT'S. `seat-usage.py` reports fiveHour,
   * sevenDay, scoped and fable and no monthly figure at all, so the meter has
   * nothing to answer with here and null is the honest answer. This used to be
   * the fall-through, which would have handed the FABLE reading back under the
   * monthly name the moment anything asked - a wrong number wearing a real
   * label, which is worse than an absence. */
  return null;
}

/** The meter's own word for why a window has no figure, for the same window
 *  {@link seatWindow} resolves, or null when the meter said nothing.
 *
 *  ONLY `5h` AND `7d` CARRY ONE. The scoped and fable windows have no state
 *  field on the payload, and answering with a neighbour's word here is the
 *  mistake `seatWindow` records for monthly: a real label over the wrong fact.
 */


export function planLabel(plan: string | null | undefined): string | null {
  /* Claude renamed Max 20x to Ultra on 30 Oct 2026 and the collector still sends "Max 20x" (also max_20x,
   * default_claude_max_20x), so both read Ultra. Max 5x stays unlabelled. */
  return typeof plan === 'string' && /\bultra\b|max[\s_-]*20x/i.test(plan) ? 'Ultra' : null;
}



export const SEAT_READING_STALE_MINUTES = 30;

/** A reading's age beside its figure: "40m old" under an hour, "3h old" from an hour on (whole hours, rounded down). */
export function staleAgeWord(minutesAgo: number): string {
  const m = Math.max(0, Math.round(minutesAgo));
  return m < 60 ? `${m}m old` : `${Math.floor(m / 60)}h old`;
}
export function seatWindowState(seat: Seat, key: MeterWindow): WindowState | null {
  if (key === '5h') return seat.fiveHourState ?? null;
  if (key === '7d') return seat.sevenDayState ?? null;
  return null;
}

/** The freshness word for the same window {@link seatWindow} resolves. */
export function seatWindowFreshness(seat: Seat, key: MeterWindow): WindowFreshness {
  const explicit = key === '5h' ? seat.fiveHourFreshness
    : key === '7d' ? seat.sevenDayFreshness
      : key === 'scoped:fable' ? seat.fableFreshness
        : undefined;
  if (explicit === 'blind') return 'blind';
  const left = seatWindow(seat, key);
  /* THE APP JUDGES AGE ITSELF: a window with a figure whose own observed age is past the stale line is stale whatever
   * the payload says. A window with no figure keeps the payload's own word, as before. */
  if (left !== null && (key === '5h' || key === '7d' || key === 'scoped:fable')) {
    const age = seatWindowAge(seat, key);
    if (age !== null && age > SEAT_READING_STALE_MINUTES) return 'stale';
  }
  if (explicit === 'live' || explicit === 'stale') return explicit;
  if (left === null) return 'blind';
  return seat.stale ? 'stale' : 'live';
}




/** How old this window's own observation is, in whole minutes, or null. */
export function seatWindowAge(seat: Seat, key: MeterWindow): number | null {
  if (key === 'monthly') return null;
  const own = key === '5h' ? seat.fiveHourObservedMinutesAgo
    : key === '7d' ? seat.sevenDayObservedMinutesAgo
      : seat.fableObservedMinutesAgo;
  /* Present, even as null, is the meter's own answer about this window.
   * Only an ABSENT field (an older far side) falls back to the row's stamp. */
  if (own !== undefined) return own;
  return seat.observedMinutesAgo;
}

/** Oldest polled observation. Fable has its own age inside its column. */
export function seatPolledAge(seat: Seat): number | null {
  const ages = [seatWindowAge(seat, '5h'), seatWindowAge(seat, '7d')]
    .filter((age): age is number => age !== null);
  return ages.length ? Math.max(...ages) : null;
}



const PLAIN_NOTE_PARTS: readonly RegExp[] = [
  /^not read for [0-9]+ hours?$/,
  /^the server's sign in to this account has lapsed$/,
  /^read on the Acme box (?:[0-9]+ minutes? ago|an unknown time ago)$/,
  /^the Acme box cannot read it either \((?:its sign in check fails|its reading is from before the week reset)\)$/,
  /^Signed out$/,
  /^Plan ended [0-9]{1,2} [A-Z][a-z]{2}$/,
];

export function plainWindowNote(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const body = text.trim();
  if (!body) return null;
  const parts = body.split('; ');
  return parts.every((part) => PLAIN_NOTE_PARTS.some((pattern) => pattern.test(part))) ? parts.join('; ') : null;
}

export function seatWindowNote(seat: Seat, key: MeterWindow): string | null {
  const note = key === '5h' ? seat.fiveHourNote
    : key === '7d' ? seat.sevenDayNote
      : key === 'scoped:fable' ? seat.fableNote
        : null;
  return plainWindowNote(note);
}

/** The age a row's chip carries: the OLDEST held window's own age over the
 *  windows this family has, so the row's number never stands in for the
 *  window that is actually old. Null when no held window is dated. */
export function seatHeldAge(seat: Seat, family: string): number | null {
  let oldest: number | null = null;
  for (const key of meteredWindows(family)) {
    if (seatWindowFreshness(seat, key) !== 'stale') continue;
    const age = seatWindowAge(seat, key);
    if (age !== null && (oldest === null || age > oldest)) oldest = age;
  }
  return oldest;
}

/** One plain clause for an age: `observed 3 minutes ago`, `observed 1 hour
 *  27 minutes ago`, or `observation time not reported`. */
export function windowAgeText(minutesAgo: number | null): string {
  if (minutesAgo === null) return 'observation time not reported';
  if (minutesAgo < 60) return `observed ${minutesAgo} minute${minutesAgo === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutesAgo / 60);
  const mins = minutesAgo % 60;
  return `observed ${hours} hour${hours === 1 ? '' : 's'}${mins ? ` ${mins} minute${mins === 1 ? '' : 's'}` : ''} ago`;
}

/** The meter family a seat was listed under. One lookup, so every judgement
 *  about a seat's windows asks the same question the same way, and a harness
 *  row with no family reads as the claude list every caller meant before there
 *  was a second one. */
export function seatMeterFamily(seat: Seat): string {
  return seat.family?.trim() ? seat.family.trim() : 'claude';
}

/**
 * Which band of the list a seat belongs in: routable 0, held 1, spent 2.
 *
 * `Seat` carries none of these. Routable versus held is `available`, which is
 * "would the ROUTER pick it" and never "may the operator". SPENT is derived
 * from `spentFor` and it OUTRANKS held, because a spent seat is nearly
 * always held as well (`reason: '7d 0% left'`) and "it is finished" is the more
 * useful of the two facts to read first.
 *
 * `spentFor` AND NOT `spentWindow`, which is the family-blind one. Asking the
 * blind rule put a Codex seat in the SPENT band off a five hour figure, while
 * the row beside it drew a healthy weekly and no five hour window at all,
 * because `meteredWindows` says that family has none: the band and the row were
 * reading two different rules about one seat. The panel already asks
 * `spentFor(family, ...)` for what the row draws; this is the same question.
 */
export function seatGroup(seat: Seat): 0 | 1 | 2 {
  if (spentFor(seatMeterFamily(seat), seat.fiveHour, seat.sevenDay) !== null) return 2;
  return seat.available ? 0 : 1;
}

/**
 * How full a seat is, for the row order: its tightest READ window.
 *
 * `bindingLeft` over the two hard windows, which is the design's
 * `min(fiveH, sevenD)` for every seat that has a reading, and NULL rather than
 * a number when the meter read neither. Null is a missing rank, not a low one:
 * `lib/headroom` is built on blind and spent being different claims, and a rank
 * of 0 for an unread seat would sink a healthy account to the bottom of the
 * list on no evidence.
 *
 * OVER THE WINDOWS THE FAMILY HAS, same correction as `seatGroup`. A window a
 * family does not have is not a tight window, it is not a window: ranking a
 * Codex seat by a five hour figure its row never draws would order the list on
 * evidence the operator cannot see.
 */
export function seatRank(seat: Seat): number | null {
  const has = meteredWindows(seatMeterFamily(seat));
  return bindingLeft([
    has.includes('5h') ? seat.fiveHour : null,
    has.includes('7d') ? seat.sevenDay : null,
  ]);
}

/**
 * The panel's row order: group ascending, then fullest first, unread last.
 *
 * The design ranks an unread window as 101, which floats a seat NOBODY HAS READ
 * to the top of the list. That is a departure this file makes deliberately and
 * the reason is that the estate already has an order for this: the panel's rows
 * come from `scripts/seat-usage.py`, which walks headroom's own
 * `route.candidates()`, and that sort puts eligible seats first, then the most
 * Fable room, and "no readable scoped reading" LAST. Presenting the router's
 * least preferred candidate as the operator's first choice is the same defect
 * class as two surfaces disagreeing about a number.
 *
 * An unread seat is never HIDDEN and never demoted out of its group, because
 * the operator can know a seat is fine when the meter cannot and that is the
 * whole reason this override exists. It is only sorted below the seats that
 * have evidence, and its row still says `n/a` in the unknown tone.
 *
 * The sort is stable, so the estate's own order survives inside a tie.
 */
export function orderSeats(seats: readonly Seat[]): Seat[] {
  return [...seats].sort((a, b) => {
    const group = seatGroup(a) - seatGroup(b);
    if (group !== 0) return group;
    

    if (seatGroup(a) === 2) {
      const back = (seat: Seat): number => {
        const spent = spentFor(seatMeterFamily(seat), seat.fiveHour, seat.sevenDay);
        return seat.resets?.[spent === 'session' ? '5h' : '7d']?.at ?? Infinity;
      };
      const order = back(a) - back(b);
      if (order !== 0 && Number.isFinite(order)) return order;
      if (back(a) !== back(b)) return back(a) === Infinity ? 1 : -1;
    }
    const ra = seatRank(a);
    const rb = seatRank(b);
    if (ra === null && rb === null) return 0;
    if (ra === null) return 1;
    if (rb === null) return -1;
    return rb - ra;
  });
}

/**
 * Is this the seat the lane says it is already on?
 *
 * The two names come from different places and they are NOT always the same
 * spelling. `Seat.name` is the registry's own label (`gmail`), while the lane's
 * statusline prints the account (`👤 claude-gamma`), which carries the family
 * the panel asked the meter for. So an exact comparison marks nothing and every
 * row gets a rotate control, including the one the lane is sitting on.
 *
 * The tolerance is exactly one family prefix, in either direction, and the
 * family is the ESTATE's own word for it: it comes back on the meter's answer
 * beside the seats. Nothing else is normalised. A looser match would start
 * declaring one seat to be another, and marking the wrong row as current is
 * worse than marking none: it hides the rotate control on the seat the operator
 * meant to move to.
 */
export function isCurrentSeat(
  name: string,
  laneSeat: string | null,
  family: string,
): boolean {
  if (!laneSeat) return false;
  const a = name.trim().toLowerCase();
  const b = laneSeat.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const prefix = family.trim().toLowerCase();
  if (!prefix) return false;
  return a === `${prefix}-${b}` || b === `${prefix}-${a}`;
}

export type StatuslineSeatMatch = { seat: Seat; by: 'email' | 'login' | 'name' };



export function canonicalSeatName(
  laneSeat: string | null,
  seats: readonly Pick<Seat, 'name' | 'email'>[],
): string | null {
  if (!laneSeat || !laneSeat.includes('@')) return laneSeat;
  const named = laneSeat.trim().toLowerCase();
  const matches = seats.filter((seat) => seat.email.trim().toLowerCase() === named);
  return matches.length === 1 && matches[0].name ? matches[0].name : laneSeat;
}

type SeatIdentity = Pick<Seat, 'name' | 'email'> & { signedIn?: boolean };

/** How long a lane host's identity read may hold the panel's choices back. */
export const LANE_IDENTITY_TIMEOUT_MS = 20_000;

/** The box collector keeps unredacted identities in its private document. */
async function fetchLaneSeatIdentities(host: string, family: string): Promise<SeatIdentity[]> {
  if (!isTauri()) return [];
  try {
    const raw = await invoke<{ kind: string; base64?: string } | null>('read_doc', {
      host, path: '~/.dmux/state/usage-private.json',
    });
    if (raw?.kind !== 'file' || typeof raw.base64 !== 'string') return [];
    const bytes = Uint8Array.from(atob(raw.base64), (char) => char.charCodeAt(0));
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!Array.isArray(body?.accounts)) return [];
    return body.accounts.flatMap((row: unknown): SeatIdentity[] => {
      if (!row || typeof row !== 'object') return [];
      const account = row as { provider?: unknown; name?: unknown; email?: unknown;
        ok?: unknown; identity_verified?: unknown; stale?: unknown; captured_at?: unknown; error_code?: unknown };
      if (account.provider !== family) return [];
      // Keep unnamed email matches so they cannot turn an ambiguity into a match.
      return [{
        name: typeof account.name === 'string' ? account.name.trim() : '',
        email: typeof account.email === 'string' ? account.email : '',
        signedIn: account.ok === true && account.identity_verified === true && account.stale === false
          && !account.error_code && typeof account.email === 'string' && Boolean(account.email.trim())
          && typeof account.captured_at === 'number' && Number.isFinite(account.captured_at)
          && Date.now() / 1000 - account.captured_at >= 0 && Date.now() / 1000 - account.captured_at <= 3900,
      }];
    });
  } catch {
    return [];
  }
}

/** Offer only accounts whose login is proven by this box's own usage state. */
export function boxSeatChoices(seats: readonly Seat[], identities: readonly SeatIdentity[], family: string): Seat[] {
  const name = (value: string): string => value.replace(new RegExp(`^${family}-`), '');
  const email = (value: string): string => value.trim().toLowerCase();
  

  const address = (seat: Seat): string => {
    const login = email(seat.login ?? '');
    if (login) return login;
    const text = email(seat.email);
    return text.includes('@') ? text : '';
  };
  /* A box row BELONGS BY NAME to an estate row of its name only when the two agree: the same address,
   * or, for an estate row that holds none, the 27 Sep name rule. A row whose name matches but whose
   * address differs is not that row's home at all. */
  const agrees = (seat: Seat, row: SeatIdentity): boolean => {
    const held = address(seat);
    return held ? email(row.email) === held : !seat.email.trim() && seat.login !== null;
  };
  const claimedByName = (row: SeatIdentity): boolean => seats.some((candidate) =>
    name(candidate.name) === name(row.name) && agrees(candidate, row));
  return seats.flatMap((seat) => {
    const named = identities.filter((row) => name(row.name) === name(seat.name));
    const held = address(seat);
    

    const byAddress = held ? identities.filter((row) => name(row.name) !== name(seat.name)
      && email(row.email) === held && !claimedByName(row)
      && seats.filter((candidate) => address(candidate) === held).length === 1) : [];
    const pool = named.some((row) => row.signedIn && row.name && agrees(seat, row)) ? named : [...named, ...byAddress];
    const matches = pool.filter((row) => row.signedIn && row.name && (held
      ? email(row.email) === held
      : !seat.email.trim() && seat.login !== null && name(row.name) === name(seat.name)));
    /* The row takes the BOX's name for the home and, beside it, the address that home holds, as the
     * box's own collector read it. signedIn already requires a real address, so a row is never
     * offered without one. */
    return matches.length === 1 ? [{ ...seat, name: name(matches[0].name), boxEmail: matches[0].email.trim() }] : [];
  });
}



export const ACCOUNT_NOT_READ = 'account not read';
export function homeWithEmail(name: string, email: string | null | undefined): string {
  const shown = name.trim();
  if (!shown || shown.includes('@')) return shown;
  const address = (email ?? '').trim();
  return address.includes('@') ? `${shown} · ${address}` : `${shown} · ${ACCOUNT_NOT_READ}`;
}

/** The address a lane host's roster gives a printed seat, or null when it names none or more than one.
 *  A printed address is its own answer; a printed name is looked up by name, family prefix either way. */
export function laneSeatEmail(
  printed: string | null,
  seats: readonly Pick<Seat, 'name' | 'email'>[],
  family: string,
): string | null {
  const text = printed?.trim() ?? '';
  if (!text) return null;
  if (text.includes('@')) return text;
  const addresses = new Set(seats.filter((seat) => isCurrentSeat(seat.name, text, family))
    .map((seat) => seat.email.trim().toLowerCase()).filter((value) => value.includes('@')));
  return addresses.size === 1 ? [...addresses][0] : null;
}



export function estateSeatEmail(
  name: string | null,
  seats: readonly (Pick<Seat, 'name' | 'email'> & { login?: string | null })[],
): string | null {
  const text = name?.trim() ?? '';
  if (!text) return null;
  if (text.includes('@')) return text;
  const address = (seat: Pick<Seat, 'email'> & { login?: string | null }): string => {
    const email = seat.email.trim().toLowerCase();
    if (email.includes('@')) return email;
    const login = (seat.login ?? '').trim().toLowerCase();
    return login.includes('@') ? login : '';
  };
  const addresses = new Set(seats.filter((seat) => seat.name === text || seat.email.trim() === text)
    .map(address).filter((value) => value !== ''));
  return addresses.size === 1 ? [...addresses][0] : null;
}

/** A box read gates lane choices only; the estate and battery lists are unchanged. */
export function useBoxSeatChoices(host: string, lane: string, family: string, usage: SeatUsage | null): SeatUsage | null {
  const key = JSON.stringify([host, lane, family]);
  const [roster, setRoster] = useState<{ key: string; identities: SeatIdentity[] } | null>(null);
  useEffect(() => {
    if (!host.trim() || !lane) return;
    let live = true;
    const timer = setTimeout(() => { if (live) setRoster({ key, identities: [] }); }, LANE_IDENTITY_TIMEOUT_MS);
    void fetchLaneSeatIdentities(host, family).then((identities) => {
      if (live) { clearTimeout(timer); setRoster({ key, identities }); }
    });
    return () => { live = false; clearTimeout(timer); };
  }, [host, lane, family, key]);
  if (!host.trim() || !lane || usage?.kind !== 'seats') return usage;
  if (roster?.key !== key) return null;
  return { ...usage, seats: boxSeatChoices(usage.seats, roster.identities, family) };
}

/** Resolve identity on the lane host without changing the estate meter path. */
export function useLaneSeatIdentity(
  host: string,
  lane: string,
  family: string,
  printed: string | null,
  localSeats: readonly Seat[],
): { name: string | null; email: string | null; pending: boolean } {
  const remoteEmail = Boolean(host.trim() && lane && printed?.includes('@'));
  /* A PRINTED NAME ON A LANE HOST IS LOOKED UP TOO (dmux, 2026-09-27), for the address beside it. Only an
   * address holds the panel's picks back while it resolves, as before; a name draws at once and gains its
   * address, or the words that it has none, when the host answers.
   * THE PUBLIC EDITION LOOKS UP AN ADDRESS ONLY, as before (onboarding T2.6d): the address feeds the box
   * door's words, which it never draws, and its machines keep no box roster, so a name there is not
   * looked up and reads as T2.6 drew it. */
  const remote = remoteEmail || (!isPublicEdition() && Boolean(host.trim() && lane && printed?.trim()));
  const key = JSON.stringify([host, lane, family, printed]);
  const [roster, setRoster] = useState<{ key: string; seats: SeatIdentity[] } | null>(null);
  useEffect(() => {
    setRoster(null);
    if (!remote) return;
    let live = true;
    // A host that never answers settles as a miss, so the panel never waits for ever.
    const timeout = new Promise<SeatIdentity[]>((resolve) => { setTimeout(() => resolve([]), LANE_IDENTITY_TIMEOUT_MS); });
    void Promise.race([fetchLaneSeatIdentities(host, family), timeout]).then((seats) => {
      if (live) setRoster({ key, seats });
    });
    return () => { live = false; };
  }, [host, family, key, remote]);
  // A pending or failed host read cannot borrow an identity from the estate.
  const seats = host.trim() ? (roster?.key === key ? roster.seats : []) : localSeats;
  /* THE ADDRESS, ON A LANE HOST ONLY (dmux, 2026-09-27): what the lane printed when it printed one,
   * else the one address the host's own roster gives that name. Never the estate's: the estate's
   * row of a similar name may be a different account. On an estate lane (no host) the estate's own
   * seat list is canonical for its own names (lead ruling, 2026-09-29): the email of the row whose name
   * is the canonical seat name, else null. */
  const name = canonicalSeatName(printed, seats);
  return {
    name,
    email: !lane ? null
      : host.trim() ? laneSeatEmail(printed, seats, family)
        : estateSeatEmail(name, localSeats),
    pending: remoteEmail && roster?.key !== key,
  };
}

/** Join the account text printed by a statusline to one fetched meter row.
 *
 * A foreign host can print the bare account email where a local lane prints a
 * registry label. Email therefore has first claim on the join. Only when no
 * email matches does the existing one family prefix rule compare labels. */
export function matchStatuslineSeat(
  seats: readonly Seat[],
  laneSeat: string | null,
  family: string,
): StatuslineSeatMatch | null {
  const named = laneSeat?.trim().toLowerCase() ?? '';
  if (!named) return null;
  const email = seats.find((seat) => seat.email.trim().toLowerCase() === named);
  if (email) return { seat: email, by: 'email' };
  

  if (named.includes('@')) {
    const bound = seats.filter((seat) => (seat.login ?? '').trim().toLowerCase() === named);
    if (bound.length === 1) return { seat: bound[0], by: 'login' };
  }
  const name = seats.find((seat) => isCurrentSeat(seat.name, laneSeat, family));
  return name ? { seat: name, by: 'name' } : null;
}

/** What a window is called inside the confirmation sentence. The long labels
 *  belong to the widget's own vocabulary; this is prose, so it reads as prose. */
function clauseWord(key: MeterWindow): string {
  if (key === '5h') return 'session';
  if (key === '7d') return 'weekly';
  return 'Fable';
}




/** A resident absence in words.
 *
 *  THE ESTATE'S OWN SENTENCE FIRST. `seat-usage.py` files every absence with a
 *  `detail` written for a reader ("no row for 'auditor' in the lane registry",
 *  "the registry row for 'auditor' names /x, which is not a directory on this
 *  host"), so the fallback below is only reached when the far side sent a token
 *  and no sentence - a `unread`, or an older `seat-usage.py` than this build.
 *  The TOKEN NEVER GOES ON A SURFACE: it is the wire's word, not the
 *  operator's, and it named nothing a reader could act on. */
export function residentAbsenceText(reason: ResidentAbsence, detail: string | null): string {
  if (detail) return detail;
  switch (reason) {
    case 'noLane': return 'the lane name did not travel with the request';
    case 'registryUnread': return 'the lane registry could not be read';
    case 'noLaneRow': return 'the lane registry has no row for this lane';
    case 'noSeatHome': return 'the lane registry names no seat home for this lane';
    case 'noSeatDir': return 'the seat home the registry names is not on this host';
    case 'noProvider': return 'the estate maps no credential onto this lane\'s family';
    case 'noBinding': return 'the seat home holds no readable credential to identify';
    case 'unlisted': return 'the meter listed no account for the identity bound in the home';
    case 'duplicateIdentity': return 'two accounts answer to the identity bound in the home';
    case 'conflict': return 'the home\'s marker and its credential name different accounts';
    case 'readFailed': return 'the resident read failed';
    case 'unread': return 'the meter has not answered for this lane yet';
    default: return 'the estate gave no reason';
  }
}

/** The collector's machine token inside a hold reason, or null when the reason
 *  is already written in words. `held: ` is the prefix `block_reason` puts in
 *  front of an `error_code`; a bare token is accepted too, because the shape is
 *  what identifies it and not the prefix. */
export function holdToken(reason: string | null): string | null {
  if (!reason) return null;
  const body = reason.trim().replace(/^held:\s*/i, '').trim();
  return /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(body) ? body : null;
}

/** The far side's own sentence for a file that is not there, printed by
 *  `read_doc_with`'s `DMUX-ERR` channel in crates/dmux-pty/src/lib.rs.
 *
 *  IT IS A SENTINEL, NOT A GUESS AT ENGLISH. The exit code cannot carry the
 *  difference between a missing file and a dead box, so the remote shell says
 *  which in words this repo writes; matching it is matching our own script,
 *  and tests/seats.test.ts pins the two spellings together. Every other
 *  refusal - an unreachable box, a timeout, a file that will not open - is
 *  UNKNOWN, and unknown never signs anybody in. */
export const NO_SUCH_FILE = 'no such file on this host';

/** The hold as a sentence clause, from the closed list only (lib/accountWords): never the estate's own words. */
export function holdSentence(reason: string | null): string {
  if (!reason) return 'the meter did not say why';
  if (/display.only|not routable/i.test(reason)) return 'it is read only';
  if (holdToken(reason)?.startsWith('codex_') || /re-?login|sign.?in|authentication/i.test(reason)) {
    return 'it needs a new sign in';
  }
  return 'the meter did not say why';
}

/**
 * The one sentence the confirmation makes about a seat before it moves a lane
 * onto it.
 *
 * IT DEGRADES PER WINDOW, and that is the whole of the work here. Every figure
 * on a `Seat` is `number | null`, and a rate-limited seat has all three null:
 * the naive interpolation prints `null% session`, and running it through
 * `percentText` prints `n/a% session`, which is a sentence claiming a reading
 * exists. This is the most likely place in the panel for the surface to invent
 * a fact, so a window with no number contributes NO CLAUSE at all, and a seat
 * with no numbers at all says so in words.
 *
 * WHICH windows are eligible is `windowsFor`, never a ternary written here.
 * A spent weekly therefore says nothing about the five hour window, exactly as
 * the row above it does, and the two cannot drift apart - and a Codex seat says
 * nothing about a five-hour window or a Fable pool it does not have, exactly as
 * its row does not draw them.
 *
 * `family` is the seat's own and not the app's guess: the meter answers with it
 * beside the seats, and `readSeat` stamps it on every row.
 *
 * SO THE DEFAULT IS THE ROW'S STAMP, not the word `claude`. A literal default
 * is a trap on a family-aware function - it answers for the wrong family the
 * moment a caller forgets the second argument, and it does it silently, in the
 * one direction that draws a window the seat does not have. The panel passes
 * the family it asked the meter for, which is the same string, so this changes
 * no sentence it prints; it removes the way to get a different one.
 */
export function meterLine(seat: Seat, family = seatMeterFamily(seat)): string {
  const spent = spentFor(family, seat.fiveHour, seat.sevenDay);
  const reads = windowsFor(family, spent)
    .map((key) => ({ key, left: seatWindow(seat, key) }))
    .filter((w) => w.left !== null)
    .map((w) => `${percentText(w.left)} ${clauseWord(w.key)}`);

  const clauses: string[] = [];
  if (spent === 'weekly') {
    const at = seat.resets['7d']?.at;
    clauses.push(at ? `Its week is done, back ${resetText(at)}` : 'Its week is done');
  } else if (spent === 'session') {
    const at = seat.resets['5h']?.at;
    const head = at
      ? `Its session window is done, it refills at ${resetClockText(at)}`
      : 'Its session window is done';
    clauses.push(reads.length ? `${head}, and the meter reads ${reads.join(', ')}` : head);
  } else {
    clauses.push(reads.length
      ? `The meter reads ${reads.join(', ')}`
      : 'The meter has no reading for this seat');
  }

  

  return `${clauses.join('; ')}.`;
}
