


import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect } from 'react';

import { readRemoteText } from './doc';
import { isPublicEdition } from './edition';
import { OBSERVATION_TICK_MS } from './estateInstruments';
import { holdOnlyReadNames, LANE_NAMES_SCHEMA, laneNamer, laneNamesHeldAt, setLaneNames } from './laneNames';
import { notedPressCopy } from './pressCopy';
import { hasNativeShell } from './reveal';
import { sweepCadence } from './viewVisibility';

export const LANE_NAMES_PATH = '~/.dmux/estate/lane-names.json';
/** The workspace server. */
export const LANE_NAMES_HOST = '';
/** 60 seconds, the app's own slow clock. */
export const LANE_NAMES_POLL_MS = OBSERVATION_TICK_MS;
/** A burst of coming-to-the-front signals within this many milliseconds is one read. */
export const LANE_NAMES_FRONT_DEBOUNCE_MS = 400;
/** A read that started under this many milliseconds ago is not repeated for a front. */
export const LANE_NAMES_FRONT_FLOOR_MS = 5000;

/** `none`: nothing held and nothing read. `saved`: the saved copy is held and no read has answered yet. `read`: the
 *  last read was a table. `unreadable`: the last read failed or was not a table, and what was held stands. */
export type LaneNamesState = 'none' | 'saved' | 'read' | 'unreadable';

export interface LaneNamesStanding {
  state: LaneNamesState;
  /** The app's clock at the read, or, for `saved`, the moment the saved copy was kept. */
  at: number | null;
  /** Why a read was unreadable, in the far side's own words where it gave any. */
  detail: string | null;
}

const NOT_A_TABLE = `the file is not a ${LANE_NAMES_SCHEMA} table`;
const SAID_NOTHING = 'the read answered nothing';
/** Why a press copy read no table: the core named no file beside its press tree. */
export const PRESS_COPY_NO_NAMES = 'this test copy has no names file of its own';

/** The path a press copy reads, asked of the core once per window: '' reads nothing. null until asked. */
let copyPath: Promise<string> | null = null;

/**
 * The path this window reads: {@link LANE_NAMES_PATH} outside a press copy, asked of nobody; in a copy, the core's own
 * derived path (`dmux_press_lane_names`), or '' when it named none, answered not a copy, or the ask failed, which reads
 * nothing. The first ask in a copy also drops the held names and the saved copy, so nothing real stands in.
 */
export function laneNamesPathToRead(): string | Promise<string> {
  if (notedPressCopy() === null) return LANE_NAMES_PATH;
  if (copyPath === null) {
    holdOnlyReadNames();
    copyPath = (async () => {
      try {
        const path = await invoke<string | null>('dmux_press_lane_names');
        return typeof path === 'string' ? path.trim() : '';
      } catch {
        return '';
      }
    })();
  }
  return copyPath;
}

/** What the last read said, or null before any read. */
let last: LaneNamesStanding | null = null;
/** Moves when a test resets the feed, so a read or a mount from before the reset changes nothing after it. */
let epoch = 0;
let holders = 0;
let stopShared: (() => void) | null = null;
let stopFront: (() => void) | null = null;
let reading = false;
let again = false;
let startedAt = 0;

function unreadable(at: number, detail: unknown): LaneNamesStanding {
  const said = typeof detail === 'string' && detail.trim() !== '' ? detail : SAID_NOTHING;
  return { state: 'unreadable', at, detail: said };
}

/** What the last read said, for a diagnostic. Nothing draws it in this build. */
export function laneNamesStanding(): LaneNamesStanding {
  if (last !== null) return last;
  const at = laneNamesHeldAt();
  if (at === null && laneNamer().stamp === '') return { state: 'none', at: null, detail: null };
  return { state: 'saved', at, detail: null };
}

/**
 * One read: `readRemoteText(LANE_NAMES_HOST, LANE_NAMES_PATH)`, then `setLaneNames`. Never throws. In the public
 * edition it reads nothing and answers the standing as it is. In a press copy the path is the copy's own
 * ({@link laneNamesPathToRead}), and a copy with none reads nothing and is `unreadable`, holding no names.
 *
 * THE CATCH IS HERE ON PURPOSE. `readRemoteText` names every refusal it knows, but a command that answers nothing at
 * all gets past it as a throw, and a thrown read inside a sweep would be a rejected promise nobody hears.
 */
export async function readLaneNamesOnce(now: number): Promise<LaneNamesStanding> {
  if (isPublicEdition()) return laneNamesStanding();
  const asked = epoch;
  let next: LaneNamesStanding;
  try {
    /* Outside a copy the path is a plain string and nothing is awaited here, so his read runs exactly as before. */
    const where = laneNamesPathToRead();
    const path = typeof where === 'string' ? where : await where;
    if (asked !== epoch) return laneNamesStanding();
    const answer = path === ''
      ? { kind: 'absent' as const, detail: PRESS_COPY_NO_NAMES }
      : await readRemoteText(LANE_NAMES_HOST, path);
    if (asked !== epoch) return laneNamesStanding();
    if (answer.kind !== 'text') next = unreadable(now, answer.detail);
    else if (setLaneNames(answer.text, now)) next = { state: 'read', at: now, detail: null };
    else next = unreadable(now, NOT_A_TABLE);
  } catch (err) {
    if (asked !== epoch) return laneNamesStanding();
    next = unreadable(now, err instanceof Error ? err.message : String(err));
  }
  last = next;
  return next;
}

/** The one flight: a call while a read runs asks for one more read after it and returns. */
async function readShared(): Promise<void> {
  if (reading) {
    again = true;
    return;
  }
  const mine = epoch;
  reading = true;
  try {
    do {
      again = false;
      startedAt = Date.now();
      await readLaneNamesOnce(startedAt);
    } while (again && mine === epoch);
  } finally {
    if (mine === epoch) reading = false;
  }
}

/** Arm the front hook: Tauri's window focus (true only) and the page becoming visible, merged and floored. */
function armFront(): () => void {
  const mine = epoch;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stops: Array<() => void> = [];
  let off = false;
  const fire = (): void => {
    timer = null;
    if (off || mine !== epoch) return;
    if (reading) {
      again = true;
      return;
    }
    if (Date.now() - startedAt < LANE_NAMES_FRONT_FLOOR_MS) return;
    void readShared();
  };
  const front = (): void => {
    if (off || timer !== null) return;
    timer = setTimeout(fire, LANE_NAMES_FRONT_DEBOUNCE_MS);
  };
  const visible = (): void => {
    if (typeof document !== 'undefined' && !document.hidden) front();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', visible);
    stops.push(() => document.removeEventListener('visibilitychange', visible));
  }
  try {
    const current = getCurrentWindow();
    if (typeof current.onFocusChanged === 'function') {
      void current.onFocusChanged(({ payload: focused }) => {
        if (focused) front();
      }).then((unlisten) => {
        if (off) unlisten();
        else stops.push(unlisten);
      }).catch(() => undefined);
    }
  } catch {
    /* No window to ask: the page's own visibility still stands. */
  }
  return () => {
    off = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    stops.forEach((stop) => {
      try {
        stop();
      } catch {
        /* A listener that will not come off must not cost the others. */
      }
    });
  };
}

/** ONE READ FOR EVERY MOUNT, lib/requestsFeed's shape: the first holder starts the cadence, the last one stops it. */
function hold(): () => void {
  if (isPublicEdition() || !hasNativeShell()) return () => undefined;
  const held = epoch;
  holders += 1;
  if (holders === 1) {
    stopShared = sweepCadence({
      every: LANE_NAMES_POLL_MS,
      run: async () => { await readShared(); },
    });
    stopFront = armFront();
  }
  let released = false;
  return () => {
    if (released || held !== epoch) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    stopShared?.();
    stopShared = null;
    stopFront?.();
    stopFront = null;
  };
}

/** Mounted ONCE, in src/App.tsx beside its other sweeps: reads at once, then every {@link LANE_NAMES_POLL_MS}
 *  through `sweepCadence` (so a hidden window does not read and a window that comes back reads at once). */
export function useLaneNamesFeed(): void {
  useEffect(() => hold(), []);
}

/** Tests only: stop the cadence and forget what the last read said. */
export function resetLaneNamesFeedForTest(): void {
  epoch += 1;
  stopShared?.();
  stopShared = null;
  stopFront?.();
  stopFront = null;
  reading = false;
  again = false;
  startedAt = 0;
  holders = 0;
  last = null;
  copyPath = null;
}
