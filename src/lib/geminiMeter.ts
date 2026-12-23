


import { useEffect, useSyncExternalStore } from 'react';

import { readRemoteText } from './doc';
import { ESTATE_BUILD, isPublicEdition } from './edition';
import { batteryState, percentText, resetClockText, resetText, tone, toneVar } from './headroom';
import { keptAgeWord } from './laneKeptReading';
import { answersRoot, holdsPressAnswersRoot, onPressAnswersRootRead, pressAnswersRootNamed, pressAnswersRootRead } from './replyGrammar';
import { hasNativeShell } from './reveal';
import { sweepCadence } from './viewVisibility';
import type { StripRead, StripWindowRow } from '../components/composer/StatusStrip';

/** The file the estate writes. Folded to nothing in the public build, so its path never reaches a stranger's app. */
export const AGY_METER_PATH: string = ESTATE_BUILD ? '~/.dmux/state/agy-meter.json' : '';
/** The file's own schema word. */
export const AGY_METER_SCHEMA: string = ESTATE_BUILD ? 'agy_meter@1' : '';
/** The workspace server. */
export const AGY_METER_HOST = '';

/** WHERE THIS APP READS THE FILE: a press copy reads `<press tree>/agy-meter.json`, any other app the live path. */
export function agyMeterPath(): string {
  if (!holdsPressAnswersRoot()) return AGY_METER_PATH;
  return `${answersRoot().replace(/\/answers$/, '')}/agy-meter.json`;
}

/** Five minutes, the seat meter's own sweep. */
export const GEMINI_METER_POLL_MS = 300_000;
/** A read that gave no figures is asked again after this: 30 seconds. */
export const GEMINI_METER_RETRY_MS = 30_000;
/** A window brought to the front within this long of the last read does not read again: 10 seconds. */
export const GEMINI_METER_FOCUS_GAP_MS = 10_000;
/** A file last read longer ago than this is late: 35 minutes, two 15 minute runs missed plus five. */
export const GEMINI_METER_LATE_MS = 35 * 60_000;
/** Reads in a row with no figures before a window that never had any says no reading yet. */
export const GEMINI_METER_MISSES = 3;
/** How often the drawn ages and the late line move on while figures are drawn: one minute. */
export const GEMINI_METER_CLOCK_MS = 60_000;

/** The lead chip's words, the Claude chip's own shape ("account · plan"): the account, then its plan. Folded to nothing
 *  in the public build, which has no Antigravity lane. */
export const GEMINI_WORD: string = ESTATE_BUILD ? "Operator's Google" : '';
export const GEMINI_PLAN: string = ESTATE_BUILD ? 'Google AI Ultra' : '';
/** The bar's own words for a window with nothing to draw. */
export const GEMINI_NO_READING = 'no reading yet';
export const GEMINI_READING = 'reading';

/** One window: percent left, whole, 0 to 100, and its reset in epoch SECONDS (the unit lib/headroom takes), or null. */
export interface GeminiWindow {
  left: number;
  resetAt: number | null;
}

export type GeminiMeter =
  | { kind: 'fresh' | 'late'; readAt: number; five: GeminiWindow; week: GeminiWindow }
  | { kind: 'missing' };

/** The same, with the moment before the first answer: `reading` is never `missing`. */
export type GeminiMeterRead = GeminiMeter | { kind: 'reading' };

const MISSING: GeminiMeter = Object.freeze({ kind: 'missing' }) as GeminiMeter;

/** A UTC stamp as epoch ms, or null. */
function stamp(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** A percent left as the source prints it: a number from 0 to 100, rounded to whole. Anything else refuses. */
function percentOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value);
}

/** A reset: a real time after the epoch's first day, else null (the unused window's 1970 date, null, or a bad stamp). */
function resetOf(value: unknown): number | null {
  const at = stamp(value);
  return at === null || at < 86_400_000 ? null : Math.floor(at / 1000);
}

interface Parsed { readAt: number; five: GeminiWindow; week: GeminiWindow }

function parseMeter(text: string): Parsed | null {
  if (!ESTATE_BUILD) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { schema, read_at: read, gemini } = parsed as { schema?: unknown; read_at?: unknown; gemini?: unknown };
  if (schema !== AGY_METER_SCHEMA) return null;
  const readAt = stamp(read);
  if (readAt === null) return null;
  if (typeof gemini !== 'object' || gemini === null || Array.isArray(gemini)) return null;
  const g = gemini as Record<string, unknown>;
  const fiveLeft = percentOf(g.five_hour_left_pct);
  const weekLeft = percentOf(g.week_left_pct);
  if (fiveLeft === null || weekLeft === null) return null;
  return {
    readAt,
    five: { left: fiveLeft, resetAt: resetOf(g.five_hour_resets) },
    week: { left: weekLeft, resetAt: resetOf(g.week_resets) },
  };
}

/* The bar draws many times a minute and the text changes at most once a read: the last text's reading is kept. */
let lastText: string | null = null;
let lastParsed: Parsed | null = null;

function parsedOf(text: string | null): Parsed | null {
  if (text === null) return null;
  if (text === lastText) return lastParsed;
  const out = parseMeter(text);
  lastText = text;
  lastParsed = out;
  return out;
}

/** The window lengths, in seconds, for the refill rule. */
const FIVE_SPAN_S = 5 * 3600;
const WEEK_SPAN_S = 7 * 24 * 3600;

/** A window whose reset passed counts as full, its next reset one window length on (lib/seatRefill's rule). */
function refilled(window: GeminiWindow, spanS: number, now: number): GeminiWindow {
  if (window.resetAt === null || window.resetAt * 1000 > now) return window;
  const next = window.resetAt + spanS * (Math.floor((now / 1000 - window.resetAt) / spanS) + 1);
  return { left: 100, resetAt: next };
}

/**
 * THE READER'S RULE, pure: the meter from the text a read answered (null for no answer), at `now` in ms. Missing for no
 * text, bad JSON, the wrong schema, no read time, or a Gemini figure that is not a percent; else fresh while `read_at`
 * is at most {@link GEMINI_METER_LATE_MS} old, and late after. A passed reset reads as refilled.
 */
export function geminiMeterFrom(text: string | null, now: number): GeminiMeter {
  const read = parsedOf(text);
  if (read === null) return MISSING;
  return {
    kind: now - read.readAt > GEMINI_METER_LATE_MS ? 'late' : 'fresh',
    readAt: read.readAt,
    five: refilled(read.five, FIVE_SPAN_S, now),
    week: refilled(read.week, WEEK_SPAN_S, now),
  };
}

/* ---- THE ONE READ, HELD -------------------------------------------------------------------------------------------- */

interface Held {
  /** The last text the rule took, kept through a read that fails. */
  text: string | null;
  /** Whether any read has answered yet. */
  answered: boolean;
  /** Reads in a row that gave no figures, since the last good one. */
  misses: number;
  /** The clock the drawn ages read, moved on each read and once a minute while figures are drawn. */
  clock: number;
}

let held: Held = { text: null, answered: false, misses: 0, clock: Date.now() };
const listeners = new Set<() => void>();
let epoch = 0;
let holders = 0;
let stopShared: (() => void) | null = null;
let stopRoot: (() => void) | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let lastReadAt = 0;

function set(next: Held): void {
  held = next;
  for (const l of [...listeners]) l();
}

/** One read. Never throws. A good text replaces the held one; a failed read or a refused text keeps it. */
export async function readGeminiMeterOnce(now: number): Promise<void> {
  if (!ESTATE_BUILD || isPublicEdition()) return;
  /* Until a listing has said which tree this app reads, it cannot know whether it is a press copy, and the live path
   * must never be read by one: hold the read until that listing lands (onPressAnswersRootRead reads at once then). */
  if (!pressAnswersRootRead()) return;
  /* The core named a root this app's own test refuses: it may be a press copy, so read nothing, never the live path. */
  if (pressAnswersRootNamed() && !holdsPressAnswersRoot()) {
    set({ ...held, answered: true, misses: Math.max(held.misses, GEMINI_METER_MISSES), clock: now });
    return;
  }
  const asked = epoch;
  let text: string | null = null;
  try {
    const answer = await readRemoteText(AGY_METER_HOST, agyMeterPath());
    if (answer.kind === 'text') text = answer.text;
  } catch { text = null; }
  if (asked !== epoch) return;
  const good = text !== null && geminiMeterFrom(text, now).kind !== 'missing';
  set({ text: good ? text : held.text, answered: true, misses: good ? 0 : held.misses + 1, clock: now });
  if (!good) armRetry();
}

/** A read that gave nothing is asked again soon, once at a time, while the cadence is held. */
function armRetry(): void {
  if (retryTimer !== null || holders === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (holders === 0) return;
    lastReadAt = Date.now();
    void readGeminiMeterOnce(lastReadAt);
  }, GEMINI_METER_RETRY_MS);
}

function hold(): () => void {
  if (!ESTATE_BUILD || isPublicEdition() || !hasNativeShell()) return () => undefined;
  const mine = epoch;
  holders += 1;
  if (holders === 1) {
    /* A BAR THAT COMES BACK JUDGES BY TODAY'S CLOCK: while no bar led with Gemini the clock stood still, so it moves on
     * at once, and a reading that went late meanwhile is drawn late (grey, with its age), never in its old tone. */
    set({ ...held, clock: Date.now() });
    stopShared = sweepCadence({
      every: GEMINI_METER_POLL_MS, run: async (reason) => {
        const now = Date.now();
        if (reason === 'shown' && now - lastReadAt < GEMINI_METER_FOCUS_GAP_MS) return;
        lastReadAt = now;
        await readGeminiMeterOnce(now);
      },
    });
    /* The first listing says which tree this app reads: read at once, not at the next sweep. */
    stopRoot = onPressAnswersRootRead(() => { lastReadAt = Date.now(); void readGeminiMeterOnce(lastReadAt); });
    /* The ages and the late line move on with the clock while figures are drawn, once a minute and no more. */
    clockTimer = setInterval(() => { if (held.text !== null) set({ ...held, clock: Date.now() }); }, GEMINI_METER_CLOCK_MS);
  }
  let released = false;
  return () => {
    if (released || mine !== epoch) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    stopAll();
  };
}

function stopAll(): void {
  stopShared?.();
  stopShared = null;
  stopRoot?.();
  stopRoot = null;
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  if (clockTimer !== null) clearInterval(clockTimer);
  clockTimer = null;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The meter now, as the rule reads the held text at `now`: reading before the first answer and while fewer than
 *  {@link GEMINI_METER_MISSES} reads in a row gave a window with no figures none; missing after, in a window that can
 *  never read, and in the public edition. Pure over the held state. */
export function geminiMeterRead(now: number): GeminiMeterRead {
  if (!ESTATE_BUILD || isPublicEdition()) return MISSING;
  if (!held.answered) return hasNativeShell() ? { kind: 'reading' } : MISSING;
  if (held.text === null && held.misses < GEMINI_METER_MISSES) return { kind: 'reading' };
  return geminiMeterFrom(held.text, now);
}

/** The meter and the clock its ages read, for a bar that leads with Gemini (`on`, a lane that runs on Antigravity),
 *  kept current with every read and once a minute while figures are drawn; null where `on` is false and in the public
 *  edition. Holds the one cadence only while some bar is on, so a Claude or Codex lane never reads the file. A window
 *  that can never read (no native shell) holds nothing and reads as missing, so the chip still stands, saying no
 *  reading yet. */
function useGeminiMeterEstate(on: boolean): { read: GeminiMeterRead; now: number } | null {
  useEffect(() => (on ? hold() : undefined), [on]);
  const snap = useSyncExternalStore(subscribe, () => held, () => held);
  if (!on || isPublicEdition()) return null;
  return { read: geminiMeterRead(snap.clock), now: snap.clock };
}

/* THE PUBLIC BUILD CARRIES NONE OF IT: with ESTATE_BUILD folded to false the hook and the bar's builder below are the
 * two no ops, so the reader, its cadence and every word of the chip are left out of the public app as dead code. */
const noMeter = (): null => null;
export const useGeminiMeter: (on: boolean) => { read: GeminiMeterRead; now: number } | null = ESTATE_BUILD
  ? useGeminiMeterEstate : noMeter;

/* ---- WHAT THE BAR DRAWS -------------------------------------------------------------------------------------------- */

/** The lead of a Gemini lane's bar, as the dock hands it to StatusStrip: the account chip's words and the read. */
export interface GeminiLead {
   
  word: string;
  /** "Google AI Pro", drawn quietly after the word, as the Claude chip's plan is. */
  plan: string;
  /** The chip's sentence for a screen reader, and its tip. */
  label: string;
  tip: string;
  /** The readings in the Claude read's own shape: no Context (this lane has no reading of one), 5 HOURS then 7 DAYS,
   *  the week's reset with the hourglass, a late reading's age, or the one word for no reading. */
  read: StripRead;
  /** The same read with every part that moves with the clock (the age and the tips) taken out, for the band's ladder,
   *  which must not measure the row again each minute only because a figure grew older. */
  source: string;
}

/** The two windows' short words, the Claude rows' own (`5H`, `7D`), which the bar swaps for "5 hours" and "7 days". */
const SHORT: Readonly<Record<'5h' | '7d', string>> = { '5h': '5H', '7d': '7D' };
const LONG: Readonly<Record<'5h' | '7d', string>> = { '5h': '5 hours', '7d': '7 days' };

function windowRow(key: '5h' | '7d', window: GeminiWindow, late: boolean, age: string, now: number): StripWindowRow {
  const short = SHORT[key];
  const left = window.left;
  const ahead = window.resetAt !== null && window.resetAt * 1000 > now;
  return {
    key,
    short,
    tomb: false,
    state: batteryState(left),
    left,
    pct: percentText(left),
    /* SLOW IS NOT DEAD: a late reading keeps its figures, in the quiet grey of an older reading, as the Claude bar's
     * kept reading does (ComposerDock `keptWindows`). */
    pctColor: late ? toneVar('unknown') : toneVar(tone(left)),
    batteryLabel: late ? `${short} ${percentText(left)} left, last reading, ${age}` : `${short} ${percentText(left)} left`,
    tip: `Gemini ${LONG[key]}: ${percentText(left)} left${late ? `, as Google last reported it ${age}` : ''}${
      ahead ? `. Back to full ${resetText(window.resetAt as number, now)}` : window.resetAt === null ? ', not used since it last reset' : ''}.`,
    aged: null,
    /* THE FIVE HOUR WINDOW'S BACK TIME, the time alone, as the Claude row draws it (ChatComposer stripResetTime). */
    reset: key === '5h' && ahead ? resetClockText(window.resetAt as number) : null,
  };
}

/** The same read with its moving parts out (see {@link GeminiLead} `source`). */
function sourceOf(read: StripRead): string {
  return JSON.stringify({
    ...read,
    tip: null,
    kept: read.kept ? 'old' : null,
    windows: read.windows.map((w) => ({ ...w, tip: null, batteryLabel: '' })),
    reset: read.reset ? { ...read.reset, tip: null } : null,
  });
}

/** The lead of a Gemini lane's bar from the meter at `now`. Pure. */
function geminiLeadEstate(read: GeminiMeterRead | null, now: number): GeminiLead | null {
  if (read === null) return null;
  const chip = {
    word: GEMINI_WORD,
    plan: GEMINI_PLAN,
    label: `Gemini, Google account ${GEMINI_WORD}, ${GEMINI_PLAN}`,
    tip: `This lane runs on Gemini, on the Google account ${GEMINI_WORD} (${GEMINI_PLAN}).`,
  };
  const none = (absent: string, tip: string): GeminiLead => {
    const strip: StripRead = { tip, ctx: null, banner: null, windows: [], absent, reset: null, kept: null };
    return { ...chip, read: strip, source: sourceOf(strip) };
  };
  if (read.kind === 'reading') return none(GEMINI_READING, 'Reading the Google account\'s Gemini usage.');
  if (read.kind === 'missing') return none(GEMINI_NO_READING, 'No Gemini usage figures yet. SIMUX looks again every 5 minutes.');
  const late = read.kind === 'late';
  const ageWord = keptAgeWord(now - read.readAt);
  const age = ageWord.replace(/ old$/, ' ago');
  const weekAhead = read.week.resetAt !== null && read.week.resetAt * 1000 > now;
  const strip: StripRead = {
    tip: late
      ? `The Google account's Gemini usage as last read, ${age}. SIMUX keeps these figures until the next reading.`
      : `The Google account's Gemini usage, read ${age}.`,
    ctx: null,
    banner: null,
    windows: [windowRow('5h', read.five, late, age, now), windowRow('7d', read.week, late, age, now)],
    absent: null,
    /* THE WEEK'S RESET, the hourglass and a day and a time, as the Claude week's (ComposerDock `reset`). */
    reset: weekAhead
      ? { form: 'time', text: resetText(read.week.resetAt as number, now), tip: 'When the Gemini week is back to full.' }
      : null,
    kept: late ? ageWord : null,
  };
  return { ...chip, read: strip, source: sourceOf(strip) };
}

/** The lead of a Gemini lane's bar, or null where none is drawn (always, in the public build). Pure. */
export const geminiLead: (read: GeminiMeterRead | null, now: number) => GeminiLead | null = ESTATE_BUILD
  ? geminiLeadEstate : noMeter;

/* ---- TESTS ---------------------------------------------------------------------------------------------------------- */

/** Tests and the paint harness: hand the meter a text as if a read had answered it; no text is a meter the reads have
 *  given up on, as after {@link GEMINI_METER_MISSES} misses. */
export function setGeminiMeterForTest(text: string | null, clock: number = Date.now()): void {
  set({ text, answered: true, misses: text === null ? GEMINI_METER_MISSES : 0, clock });
}

/** Tests only: stop the cadence and forget everything held. */
export function resetGeminiMeterForTest(): void {
  epoch += 1;
  stopAll();
  holders = 0;
  lastReadAt = 0;
  lastText = null;
  lastParsed = null;
  held = { text: null, answered: false, misses: 0, clock: Date.now() };
  for (const l of [...listeners]) l();
}
