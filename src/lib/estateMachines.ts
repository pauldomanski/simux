


import { OBSERVATIONS_DIR } from './estateInstruments';

export const MACHINES_PATH = `${OBSERVATIONS_DIR}/machines.json`;
export const MACHINES_SCHEMA = 'machines@1';

/**
 * THE INSTALLER FLOOR, in blocks of 1024 bytes, and it is not this file's
 * number to choose. ~/.dmux/estate/REAL-APP-PRESS-LAW.md has spelled 12 GiB
 * as this exact block count since 2026-09-09 08:3xZ, the Mac gate's OPEN leg
 * tests the same figure, and the free disk card is drawn against it so the card
 * and the gate cannot drift into disagreeing about what short means.
 */
export const INSTALLER_FLOOR_BLOCKS = 12_582_912;

/** The floor in GiB, which is how many cells the free disk level draws. */
export const INSTALLER_FLOOR_GIB = INSTALLER_FLOOR_BLOCKS / 1024 / 1024;

/**
 * Where the swap bar puts its tick, as a fraction. The swap watch raises its
 * alarm at 8 of the 10 GiB the design drew, and the tick is that line so the bar
 * shows the alarm rather than only the level.
 */
export const SWAP_WATCH_FRACTION = 0.8;

/**
 * macOS memory pressure, the kernel's own three levels from
 * kern.memorystatus_vm_pressure_level. It reports 1, 2 and 4, and the gap at 3
 * is the kernel's, not a hole here.
 */
export const PRESSURE_WORDS: Record<number, string> = { 1: 'Normal', 2: 'Warn', 4: 'Critical' };

/**
 * A tone on a level, a machine or the dial.
 *
 * `blind` IS NOT A FOURTH SEVERITY, it is the absence of a reading, and it must
 * not sort between watch and fault anywhere. Keeping it in the same union is
 * what stops a drawer inventing a number for it.
 */
export type Tone = 'rest' | 'watch' | 'fault' | 'blind';

/** How a level draws itself. Each is one of the design's six instruments. */
export type LevelKind = 'cells' | 'scale' | 'bar' | 'spark' | 'text' | 'blind';

/** One row inside a machine card. */
export interface MachineLevel {
  /** The level's name, stable for tests and data attributes: Free disk, Pressure, Swap. */
  key: string;
   
  label: string;
  kind: LevelKind;
  tone: Tone;
  /** The figure, already in the unit the card shows, or an empty string. */
  value: string;
  /** The small qualifier under the figure, such as `needs 12`, or null. */
  sub: string | null;
  /** The whole row as one plain sentence, for the tip and the aria label. */
  sentence: string;
  /** cells: how many of `cellCount` are lit. */
  lit?: number;
  cellCount?: number;
  /** scale: how many of three segments are lit. */
  segments?: number;
  /** bar: the fill and, when the level has a watch line, where it sits. */
  fill?: number;
  tick?: number | null;
  /** spark: the readings, oldest first, and the floor and ceiling they scale to. */
  series?: number[];
  seriesFloor?: number;
  seriesCeiling?: number;
  /** text: the reading and its category, such as `Google Chrome` and `App`. */
  text?: string;
  tag?: string;
  /** What is wrong, as a phrase for a sentence, or null when nothing is. */
  problem?: string | null;
}

/** What the feed says one machine measured. Every field may be absent, and an
 *  absent field draws that one level blind rather than losing the card. */
export interface MachineReading {
  load1: number | null;
  load5: number | null;
  load15: number | null;
  loadSeries: number[];
  loadFloor: number | null;
  loadCeiling: number | null;
  pressure: number | null;
  swapUsedMib: number | null;
  swapTotalMib: number | null;
  freeDiskBlocks: number | null;
  memoryFreeMib: number | null;
  /** Undefined only for older feeds; a present invalid value draws blind. */
  memoryAvailableMib?: number | null;
  memoryTotalMib: number | null;
  busiestName: string | null;
  busiestTag: string | null;
  busiestShare: number | null;
}

/** One machine as the feed carries it. */
export interface Machine {
  id: string;
  name: string;
   
  role: string;
  /** When this machine last answered, or null when it never has. */
  sampledAt: string | null;
  /** The reading, or null when the machine has never sent one. */
  reading: MachineReading | null;
  /** Why the machine did not answer, in the sampler's own word, or null. */
  unreachable: string | null;
}

export interface MachinesBody {
  machines: Machine[];
}

/* ---------- 1. reading the feed ---------- */

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * A number off the feed, or null.
 *
 * A STRING IS NOT A NUMBER HERE, deliberately. JSON written by a shell script is
 * exactly where `"9873808"` arrives instead of `9873808`, and coercing it would
 * make the app quietly right about a feed that is quietly wrong. Null draws
 * blind and the writer gets fixed.
 */
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

function readReading(raw: unknown): MachineReading | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    load1: num(r.load1),
    load5: num(r.load5),
    load15: num(r.load15),
    loadSeries: numList(r.load_series),
    loadFloor: num(r.load_floor),
    loadCeiling: num(r.load_ceiling),
    pressure: num(r.pressure),
    swapUsedMib: num(r.swap_used_mib),
    swapTotalMib: num(r.swap_total_mib),
    freeDiskBlocks: num(r.free_disk_blocks),
    memoryFreeMib: num(r.memory_free_mib),
    memoryAvailableMib: 'memory_available_mib' in r ? num(r.memory_available_mib) : undefined,
    memoryTotalMib: num(r.memory_total_mib),
    busiestName: str(r.busiest_name),
    busiestTag: str(r.busiest_tag),
    busiestShare: num(r.busiest_share),
  };
}

/**
 * The feed body, or null when it is not this schema.
 *
 * A MACHINE WITH NO id AND NO name IS DROPPED rather than drawn as an unnamed
 * card, because a card nobody can name is a card nobody can act on. Everything
 * else survives: a machine with no reading is exactly the M3 Pro's honest state
 * before its first sample, and it draws.
 */
export function decodeMachines(body: Record<string, unknown>): MachinesBody | null {
  const raw = body.machines;
  if (!Array.isArray(raw)) return null;
  const machines: Machine[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const m = entry as Record<string, unknown>;
    const id = str(m.id);
    const name = str(m.name);
    if (id === null || name === null) continue;
    machines.push({
      id,
      name,
      role: str(m.role) ?? '',
      sampledAt: str(m.sampled_at),
      reading: readReading(m.reading),
      unreachable: str(m.unreachable),
    });
  }
  return { machines };
}

/* ---------- 2. the six levels, each the design's reading of one measurement ---------- */

/** GiB from blocks of 1024 bytes, to one decimal. */
export function gibFromBlocks(blocks: number): number {
  return Math.round((blocks / 1024 / 1024) * 10) / 10;
}

/** GiB from mebibytes, to one decimal. */
export function gibFromMib(mib: number): number {
  return Math.round((mib / 1024) * 10) / 10;
}



function blindLevel(key: string, label: string, why: string): MachineLevel {
  return {
    key, label, kind: 'blind', tone: 'blind', value: '', sub: null, sentence: why,
  };
}



export function freeDiskLevel(machine: string, blocks: number | null): MachineLevel {
  if (blocks === null) {
    return blindLevel('Free disk', 'Free disk', `${machine} has not reported its free disk.`);
  }
  const gib = gibFromBlocks(blocks);
  const cellCount = INSTALLER_FLOOR_GIB;
  const lit = Math.max(0, Math.min(cellCount, Math.floor(gib)));
  const short = Math.round((INSTALLER_FLOOR_GIB - gib) * 10) / 10;
  const tone: Tone = blocks >= INSTALLER_FLOOR_BLOCKS ? 'rest' : short > 4 ? 'fault' : 'watch';
  const sentence = blocks >= INSTALLER_FLOOR_BLOCKS
    ? `Free disk on ${machine}: about ${gib} GiB. An install needs ${INSTALLER_FLOOR_GIB} GiB, so there is room. Each cell is 1 GiB of the ${INSTALLER_FLOOR_GIB}.`
    : `Free disk on ${machine}: about ${gib} GiB. An install needs ${INSTALLER_FLOOR_GIB} GiB, so it is ${short} GiB short. Each cell is 1 GiB of the ${INSTALLER_FLOOR_GIB}.`;
  return {
    key: 'Free disk',
    label: 'Free disk',
    kind: 'cells',
    tone,
    value: `${gib} GiB`,
    sub: `needs ${INSTALLER_FLOOR_GIB}`,
    sentence,
    lit,
    cellCount,
    problem: tone === 'rest' ? null
      : `disk is ${short} GiB short of the ${INSTALLER_FLOOR_GIB} GiB an install needs`,
  };
}

/** MEMORY PRESSURE, the kernel's own level and nothing derived. */
export function pressureLevel(machine: string, level: number | null): MachineLevel {
  if (level === null || !(level in PRESSURE_WORDS)) {
    const why = level === null
      ? `${machine} has not reported its memory pressure.`
      : `${machine} reported memory pressure ${level}, which is not one of the kernel's levels 1, 2 and 4.`;
    return blindLevel('Pressure', 'Pressure', why);
  }
  const word = PRESSURE_WORDS[level];
  const tone: Tone = level === 1 ? 'rest' : level === 2 ? 'watch' : 'fault';
  /* THREE SEGMENTS, AND THE KERNEL'S 4 LIGHTS THE THIRD. The levels are 1, 2 and
   * 4 with no 3, so counting segments by the number itself would leave critical
   * lighting a fourth segment that does not exist. */
  const segments = level === 4 ? 3 : level;
  return {
    key: 'Pressure',
    label: 'Pressure',
    kind: 'scale',
    tone,
    value: word,
    sub: null,
    sentence: `macOS rates the memory pressure on ${machine} as ${word.toLowerCase()}. Its three steps are normal, warn and critical.`,
    segments,
    problem: level === 1 ? null : level === 2 ? 'macOS rates its memory pressure as warn' : 'macOS rates its memory pressure as critical',
  };
}



export function swapLevel(
  machine: string, usedMib: number | null, totalMib: number | null, tight = false,
): MachineLevel {
  if (usedMib === null || totalMib === null || totalMib <= 0) {
    return blindLevel('Swap', 'Swap', `${machine} has not reported its swap.`);
  }
  const used = gibFromMib(usedMib);
  const total = gibFromMib(totalMib);
  const fill = Math.max(0, Math.min(1, usedMib / totalMib));
  const tone: Tone = !tight ? 'rest' : fill >= 0.95 ? 'fault' : fill >= 0.8 ? 'watch' : 'rest';
  const sentence = tone === 'rest'
    ? `Swap in use on ${machine}: about ${used} of ${total} GiB. Swap only matters when memory is short too, and here it is not.`
    : `Swap in use on ${machine}: about ${used} of ${total} GiB, while memory is short too.`;
  return {
    key: 'Swap',
    label: 'Swap',
    kind: 'bar',
    tone,
    value: `${used} GiB`,
    sub: `of ${total}`,
    sentence,
    fill,
    tick: null,
    problem: tone === 'rest' ? null : `swap is ${Math.round(fill * 100)} percent full`,
  };
}

/** Card headroom thresholds, separate from the kernel pressure measurement. */
const MEMORY_WATCH_FRACTION = 0.2;
const MEMORY_FAULT_FRACTION = 0.1;

export function availableMemoryLevel(machine: string, availableMib: number | null, totalMib: number | null): MachineLevel {
  if (availableMib === null || availableMib < 0 || totalMib === null || totalMib <= 0) {
    return blindLevel('Available memory', 'Memory', `${machine} has not reported valid available memory.`);
  }
  const available = gibFromMib(availableMib);
  const total = gibFromMib(totalMib);
  const fill = Math.max(0, Math.min(1, availableMib / totalMib));
  const tone: Tone = fill < MEMORY_FAULT_FRACTION ? 'fault' : fill < MEMORY_WATCH_FRACTION ? 'watch' : 'rest';
  return {
    key: 'Available memory',
    label: 'Memory',
    kind: 'bar',
    tone,
    value: `${available} GiB`,
    sub: `free of ${total}`,
    sentence: `Memory free for new work on ${machine}: about ${available} of ${total} GiB. The mark is 20 percent; under it needs a look, and under 10 percent is trouble.`,
    fill,
    tick: MEMORY_WATCH_FRACTION,
    problem: tone === 'rest' ? null : `only ${available} GiB of its memory is free`,
  };
}

/**
 * FREE MEMORY, for an older feed that carries no available figure.
 *
 * IT CARRIES NO TONE OF ITS OWN, and that is measured rather than tidy. A Mac
 * running well sits with almost no free memory because macOS spends it on cache,
 * and the hub read 0.4 GiB free while its pressure said warn on the same sample.
 * Pressure is the kernel's judgement of the same fact and it already carries a
 * tone, so colouring this row too would say the same thing twice and would call
 * a healthy machine sick.
 */
export function freeMemoryLevel(machine: string, freeMib: number | null, totalMib: number | null): MachineLevel {
  if (freeMib === null || totalMib === null || totalMib <= 0) {
    return blindLevel('Free memory', 'Memory', `${machine} has not reported its memory.`);
  }
  const free = gibFromMib(freeMib);
  const total = gibFromMib(totalMib);
  return {
    key: 'Free memory',
    label: 'Memory',
    kind: 'bar',
    tone: 'rest',
    value: `${free} GiB`,
    sub: `idle of ${total}`,
    sentence: `Idle memory on ${machine}: about ${free} of ${total} GiB. macOS spends idle memory on cache, so a low figure here is ordinary and the pressure row judges it.`,
    fill: Math.max(0, Math.min(1, freeMib / totalMib)),
    tick: null,
    problem: null,
  };
}



export function loadLevel(machine: string, reading: MachineReading): MachineLevel {
  const { load1, load5, load15 } = reading;
  if (load1 === null || load5 === null || load15 === null) {
    return blindLevel('Load', 'Load', `${machine} has not reported its load.`);
  }
  const round = (n: number) => Math.round(n * 10) / 10;
  const floor = reading.loadFloor;
  const ceiling = reading.loadCeiling;
  const range = floor !== null && ceiling !== null ? `${round(floor)} to ${round(ceiling)} today` : null;
  const sentence = range === null
    ? `Load on ${machine}: ${round(load1)} over one minute, ${round(load5)} over five and ${round(load15)} over fifteen.`
    : `Load on ${machine}: ${round(load1)} over one minute, ${round(load5)} over five and ${round(load15)} over fifteen. Today it ranged from ${round(floor as number)} to ${round(ceiling as number)}. A busy machine is not a fault.`;
  return {
    key: 'Load',
    label: 'Load',
    kind: 'spark',
    tone: 'rest',
    value: `${round(load1)} now`,
    sub: range,
    sentence,
    series: reading.loadSeries,
    seriesFloor: floor ?? 0,
    seriesCeiling: ceiling ?? Math.max(load1, load5, load15),
    problem: null,
  };
}

/** How much of the processor a share of one core is, in words. */
export function coreShareWords(share: number): string {
  if (share >= 150) return `${Math.round(share / 10) / 10} cores`;
  if (share >= 95) return 'a full core';
  return `${Math.round(share)}% of a core`;
}



export function busiestLevel(machine: string, reading: MachineReading): MachineLevel {
  const { busiestName, busiestTag, busiestShare } = reading;
  if (busiestName === null) {
    return blindLevel('Busiest', 'Busiest', `${machine} has not reported its busiest process.`);
  }
  const share = busiestShare === null ? null : Math.round(busiestShare);
  const sentence = share === null
    ? `The busiest process on ${machine} right now is ${busiestName}.`
    : `The busiest process on ${machine} right now is ${busiestName}, taking about ${share} percent of one core.`;
  return {
    key: 'Busiest',
    label: 'Busiest',
    kind: 'text',
    tone: 'blind',
    value: '',
    sub: share === null ? null : coreShareWords(share),
    sentence,
    text: busiestName,
    tag: busiestTag ?? '',
    problem: null,
  };
}

/** Whether memory is short on this reading, which is what gives swap a tone. */
function memoryTight(r: MachineReading): boolean {
  if (r.pressure === 2 || r.pressure === 4) return true;
  const available = r.memoryAvailableMib;
  if (available === undefined || available === null || available < 0) return false;
  if (r.memoryTotalMib === null || r.memoryTotalMib <= 0) return false;
  return available / r.memoryTotalMib < MEMORY_WATCH_FRACTION;
}

/**
 * Every level of one machine, in a fixed order: disk, pressure, swap, memory,
 * load, busiest. The card draws them in its own order and hides the ones that
 * say nothing; this list stays whole so every level can be asked about.
 */
export function machineLevels(machine: Machine): MachineLevel[] {
  const who = machine.name;
  const r = machine.reading;
  if (r === null) {
    const why = machine.unreachable === null
      ? `${who} has not sent a reading yet.`
      : `${who} could not be reached: ${machine.unreachable}.`;
    return ([
      ['Free disk', 'Free disk'], ['Pressure', 'Pressure'], ['Swap', 'Swap'],
      ['Available memory', 'Memory'], ['Load', 'Load'], ['Busiest', 'Busiest'],
    ] as const).map(([key, label]) => blindLevel(key, label, why));
  }
  return [
    freeDiskLevel(who, r.freeDiskBlocks),
    pressureLevel(who, r.pressure),
    swapLevel(who, r.swapUsedMib, r.swapTotalMib, memoryTight(r)),
    r.memoryAvailableMib === undefined
      ? freeMemoryLevel(who, r.memoryFreeMib, r.memoryTotalMib)
      : availableMemoryLevel(who, r.memoryAvailableMib, r.memoryTotalMib),
    loadLevel(who, r),
    busiestLevel(who, r),
  ];
}

/** The order the card draws its rows in: the two that decide first. */
const CARD_ORDER = ['Free disk', 'Available memory', 'Free memory', 'Pressure', 'Swap', 'Load', 'Busiest'];

/**
 * THE ROWS A CARD DRAWS: only the ones that are true and say something.
 *
 * A blind level is not drawn, a load with no day's shape is not drawn, and a
 * machine with no reading draws no rows at all, because its sentence already
 * says why. What was missing is said once, by `machineVerdict`.
 */
export function cardLevels(levels: MachineLevel[]): MachineLevel[] {
  return levels
    .filter((level) => level.kind !== 'blind')
    .filter((level) => level.kind !== 'spark' || (level.series?.length ?? 0) >= 2)
    .sort((a, b) => CARD_ORDER.indexOf(a.key) - CARD_ORDER.indexOf(b.key));
}

/* ---------- 3. the machine's own verdict ---------- */

/** The worst tone among levels, with blind never sorting as a severity. */
export function worstTone(levels: MachineLevel[]): Tone {
  let seen: Tone = 'blind';
  for (const level of levels) {
    if (level.tone === 'fault') return 'fault';
    if (level.tone === 'watch') seen = 'watch';
    else if (level.tone === 'rest' && seen !== 'watch') seen = 'rest';
  }
  return seen;
}

/** The levels that judge a machine. Load and the busiest process never do. */
const JUDGED = new Set(['Free disk', 'Pressure', 'Swap', 'Available memory', 'Free memory']);

/** One word, the first thing a card says. */
export type VerdictWord = 'Fine' | 'Check' | 'Trouble' | 'Unreachable' | 'Waiting' | 'Unknown';

export interface MachineVerdict {
  tone: Tone;
  word: VerdictWord;
  /** One or two plain sentences: whether it needs anything, and why. */
  sentence: string;
  /** What is wrong, as phrases for the headline, worst first. Empty when fine. */
  problems: string[];
}

/** A machine's sample older than this is said to be old in its sentence. */
export const STALE_SAMPLE_MS = 20 * 60_000;

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `a`, `a and b`, `a, b and c`. */
export function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A machine's name inside a sentence: `The hub` reads `the hub` there. */
export function nameInSentence(name: string): string {
  return /^The\s/.test(name) ? `the${name.slice(3)}` : name;
}

function twoDigits(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}



export function readWhen(iso: string, now: number): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const ms = now - at;
  if (ms < 60_000) return 'just now';
  if (ms < 60 * 60_000) return `${Math.floor(ms / 60_000)} min ago`;
  const when = new Date(at);
  const today = new Date(now);
  const time = `${twoDigits(when.getHours())}:${twoDigits(when.getMinutes())}`;
  if (when.toDateString() === today.toDateString()) return `at ${time}`;
  return `${when.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}



export function machineVerdict(machine: Machine, levels: MachineLevel[] = machineLevels(machine), now?: number): MachineVerdict {
  if (machine.reading === null) {
    if (machine.unreachable !== null) {
      return {
        tone: 'blind', word: 'Unreachable', problems: [],
        /* The sampler's own reason (an ssh error line, cut at 160 characters) is not drawn: it
         * is operator text. The card says what happened and that the next check is coming. */
        sentence: 'It did not answer the last check. SIMUX keeps trying.',
      };
    }
    return { tone: 'blind', word: 'Waiting', problems: [], sentence: 'It has not sent its first reading yet.' };
  }
  const judged = levels.filter((level) => JUDGED.has(level.key));
  const tone = worstTone(judged);
  const flagged = [...judged.filter((l) => l.tone === 'fault'), ...judged.filter((l) => l.tone === 'watch')];
  const problems = flagged.map((level) => level.problem).filter((p): p is string => typeof p === 'string');
  /* Pressure is a macOS reading and Linux has none, so its absence is not news. */
  const missing = judged
    .filter((level) => level.kind === 'blind' && level.key !== 'Pressure')
    .map((level) => (level.key === 'Free disk' ? 'free disk' : level.label.toLowerCase()));
  const missingLine = missing.length === 0 ? '' : ` It did not report its ${joinAnd(missing)}.`;
  const old = now !== undefined && machine.sampledAt !== null
    && Number.isFinite(Date.parse(machine.sampledAt)) && now - Date.parse(machine.sampledAt) > STALE_SAMPLE_MS
    ? ` Last read ${readWhen(machine.sampledAt, now)}.`
    : '';
  if (tone === 'blind') {
    return {
      tone, word: 'Unknown', problems: [],
      sentence: `It reported, but not its disk or memory, so there is nothing to judge.${old}`,
    };
  }
  if (tone === 'rest') {
    return {
      tone, word: 'Fine', problems: [],
      sentence: missing.length === 0
        ? `Needs nothing. Disk and memory are inside their lines.${old}`
        : `Needs nothing in what it reported.${missingLine}${old}`,
    };
  }
  return {
    tone,
    word: tone === 'fault' ? 'Trouble' : 'Check',
    problems,
    sentence: `${capital(joinAnd(problems))}.${missingLine}${old}`,
  };
}

/* ---------- 4. the tray's headline and the dial ---------- */

export type EstateStateWord = 'Calm' | 'Needs attention' | 'Trouble' | 'Nothing read';

export interface EstateState {
  word: EstateStateWord;
  tone: Tone;
  /** The tray's headline: is any machine in trouble, which, and why. */
  reason: string;
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

function countWord(n: number): string {
  return COUNT_WORDS[n] ?? String(n);
}

/**
 * THE DIAL AND THE MACHINES TRAY'S HEADLINE, moved by the machines and by
 * nothing else.
 *
 * SEATS LEFT THIS READING ON 2026-09-24. Design C's dial read machines and
 * seats together, from before the seats had a pill of their own. With the
 * seats pill beside it, the machines tray opened on "The codex-epsilon seat
 * has 0 percent of its window left" and its pill glowed red for a seat while
 * every machine was fine. The question this tray answers is whether any machine
 * is in trouble, so a seat is the seats pill's to say.
 *
 * `Nothing read` IS THE FOURTH STATE, on task 160's rule: every way the app can
 * fail to learn an answer must read UNKNOWN rather than borrowing the calm one.
 */
export function estateState(machines: Machine[], now?: number): EstateState {
  const cards = machines.map((machine) => ({ machine, verdict: machineVerdict(machine, machineLevels(machine), now) }));
  const read = cards.filter((c) => c.verdict.tone !== 'blind');
  if (read.length === 0) {
    return {
      word: 'Nothing read',
      tone: 'blind',
      reason: machines.length > 0 && cards.every((c) => c.verdict.word === 'Unreachable')
        ? 'No machine could be reached, so there is nothing to judge.'
        : 'No machine has reported yet, so there is nothing to judge.',
    };
  }
  const flagged = [
    ...read.filter((c) => c.verdict.tone === 'fault'),
    ...read.filter((c) => c.verdict.tone === 'watch'),
  ];
  const fine = read.filter((c) => c.verdict.tone === 'rest');
  const lost = cards.filter((c) => c.verdict.tone === 'blind');
  const lostLine = lost.length === 0 ? '' : ` ${capital(joinAnd(lost.map((c) => nameInSentence(c.machine.name))))} ${
    lost.every((c) => c.verdict.word === 'Unreachable') ? 'could not be reached.'
      : lost.length === 1 ? 'has not reported.' : 'have not reported.'}`;
  const tone: Tone = flagged.length === 0 ? 'rest' : flagged[0].verdict.tone;
  const word: EstateStateWord = tone === 'fault' ? 'Trouble' : tone === 'watch' ? 'Needs attention' : 'Calm';
  if (flagged.length === 0) {
    const head = lost.length === 0
      ? `${fine.length === 1 ? 'The machine is' : `All ${countWord(fine.length)} machines are`} fine.`
      : `${capital(joinAnd(fine.map((c) => nameInSentence(c.machine.name))))} ${fine.length === 1 ? 'is' : 'are'} fine.`;
    return { word, tone, reason: `${head}${lostLine}` };
  }
  if (flagged.length === 1) {
    const [only] = flagged;
    const verb = only.verdict.tone === 'fault' ? 'is in trouble' : 'needs a look';
    const why = only.verdict.problems.length === 0 ? '' : `: ${joinAnd(only.verdict.problems)}`;
    return { word, tone, reason: `${only.machine.name} ${verb}${why}.${lostLine}` };
  }
  const names = joinAnd(flagged.map((c) => nameInSentence(c.machine.name)));
  return {
    word,
    tone,
    reason: `${capital(names)} ${tone === 'fault' ? 'need you' : 'need a look'}. Each card says why.${lostLine}`,
  };
}

/* ---------- 5. the dial's geometry ---------- */

/**
 * How far round the dial's arc is drawn, and where its needle points, for one
 * estate state.
 *
 * THE ARC IS PATH LENGTH 100 in the design's SVG, so the dash pair is read
 * straight off the fraction with no path measuring, and this stays a pure
 * function a test can pin. The needle sweeps the same 270 degrees the arc
 * covers, from -135 at empty to +135 at full.
 */
export const DIAL_SWEEP_DEGREES = 270;

export interface DialGeometry {
  /** The fraction of the arc that is drawn, 0 to 1. */
  fraction: number;
  /** The `stroke-dasharray` value for a path of length 100. */
  dashArray: string;
  /** The needle's rotation in degrees, 0 pointing where the arc ends. */
  rotation: number;
}

/**
 * A BLIND DIAL SITS AT ITS FLOOR AND DRAWS NO ARC, which is not the same picture
 * as calm. Calm fills the arc; nothing read leaves it empty with the needle at
 * the start, so the two cannot be mistaken for one another at a glance, which is
 * the whole point of the fourth state.
 */
export function dialGeometry(state: EstateStateWord): DialGeometry {
  const fraction = state === 'Calm' ? 1
    : state === 'Needs attention' ? 0.55
      : state === 'Trouble' ? 0.2
        : 0;
  return {
    fraction,
    dashArray: `${Math.round(fraction * 100)} 100`,
    rotation: Math.round((fraction - 1) * DIAL_SWEEP_DEGREES),
  };
}
