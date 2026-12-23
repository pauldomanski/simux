


import { useSyncExternalStore } from 'react';

import { paneKind, paneTerminalTarget, type Project, type Session } from '../types/estate';
import type { ProjectKind } from './projectKind';
import { cacheReady, cacheStore, type CacheStore } from './cacheFiles';
import { setAgentAddressSource } from './agentAddressSource';

export const LANE_NAMES_SCHEMA = 'lane_names@1';
export const LANE_NAMES_KEY = 'dmux.laneNames.lastGood.v1';

/** The longest text read as a table. The file is a few thousand characters (5,582 on 11 Oct 2026, 58 rows), so this
 *  is room for some three thousand lanes; anything longer is not this file and is never handed to the parser. */
export const LANE_NAMES_MAX_CHARS = 200_000;

/** A locked name is 1 to 40 characters after trimming. */
const NAME_MAX_CHARS = 40;

/** One row of the table, flattened. */
export interface LockedLane {
  /** The locked name, trimmed. */
  name: string;
  /** For a row of a box: that box's `project`. For a row of `names`: null. */
  project: string | null;
  /** For a row of a box: the box's key. For a row of `names`: null. */
  box: string | null;
}

export interface LaneNameTable {
  /** `names`, by address. */
  readonly server: ReadonlyMap<string, LockedLane>;
  /** Every `boxes.<box>.names`, by address. The first box in file order that names an address wins. */
  readonly boxes: ReadonlyMap<string, LockedLane>;
  /** The names, folded (one space, lower case), that more than one ADDRESS carries across both sections. An address
   *  that stands in both sections under one name is one address. */
  readonly shared: ReadonlySet<string>;
  

  readonly projects?: ReadonlyMap<string, ProjectKind>;
  /** EVERY ADDRESS AN AGENT HAS HAD (10 Nov 2026): a row's `formerly` list, by the row's address, for `names`. Absent
   *  or empty when no row lists one. See {@link readFormer} for which old addresses count. */
  readonly former?: ReadonlyMap<string, readonly string[]>;
  /** THE LEADS SECTION (16 Nov 2026, ask cebe9d): each Lead's lane address to the project id it leads. Absent or empty
   *  when the file has no such section. */
  readonly leads?: ReadonlyMap<string, string>;
  /** The same for the boxes' rows. */
  readonly boxFormer?: ReadonlyMap<string, readonly string[]>;
  /** Changes when, and only when, the rows change. The empty table's stamp is ''. */
  readonly stamp: string;
}

export const EMPTY_LANE_NAMES: LaneNameTable = Object.freeze({
  server: new Map<string, LockedLane>(),
  boxes: new Map<string, LockedLane>(),
  shared: new Set<string>(),
  stamp: '',
});

/* ------------------------------------------------------------------------------------------------
 * THE TABLE.
 * --------------------------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Fold a name for comparison: one space, any case. */
function fold(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A row's locked name, or null for a row that does not count: not an object, a name that is not a string, an empty
 *  name, or one longer than {@link NAME_MAX_CHARS} characters. Every other field of the row is read past. */
function rowName(row: unknown): string | null {
  if (!isRecord(row) || typeof row.name !== 'string') return null;
  const name = row.name.trim();
  if (name === '') return null;
  if (name.length > NAME_MAX_CHARS && Array.from(name).length > NAME_MAX_CHARS) return null;
  return name;
}

/** One section's rows into the flat map. An address already held stands, so the first box in file order that names
 *  an address wins; a row that does not count is left out and the others arrive. */
function readSection(
  names: Record<string, unknown>,
  project: string | null,
  box: string | null,
  into: Map<string, LockedLane>,
): void {
  for (const key of Object.keys(names)) {
    const address = key.trim();
    if (address === '' || into.has(address)) continue;
    const name = rowName(names[key]);
    if (name === null) continue;
    into.set(address, Object.freeze({ name, project, box }));
  }
}

/**
 * ONE SECTION'S FORMER ADDRESSES (10 Nov 2026). A row may carry `formerly`, the addresses its lane had before a rename
 * (a list, or one address as a string). An old address counts only when it is free: it has no row of its own in the
 * same section (a lane that took that address again is its own lane, never an alias), it is not the row's own address,
 * and no other row of the section also claims it (two claims are a guess, and a guess is refused).
 */
function readFormer(
  names: Record<string, unknown>,
  rows: ReadonlyMap<string, LockedLane>,
  into: Map<string, string[]>,
  claimed: Map<string, number>,
): void {
  for (const key of Object.keys(names)) {
    const address = key.trim();
    const row = names[key];
    if (address === '' || !rows.has(address) || into.has(address) || !isRecord(row)) continue;
    const listed = Array.isArray(row.formerly) ? row.formerly : typeof row.formerly === 'string' ? [row.formerly] : [];
    const olds: string[] = [];
    for (const old of listed) {
      if (typeof old !== 'string') continue;
      const at = old.trim();
      if (at === '' || at === address || rows.has(at) || olds.includes(at)) continue;
      olds.push(at);
      claimed.set(at, (claimed.get(at) ?? 0) + 1);
    }
    if (olds.length > 0) into.set(address, olds);
  }
}

/** The former addresses of one section, with every address two rows claim taken out. */
function settleFormer(into: Map<string, string[]>, claimed: ReadonlyMap<string, number>): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  into.forEach((olds, address) => {
    const kept = olds.filter((old) => (claimed.get(old) ?? 0) === 1);
    if (kept.length > 0) out.set(address, Object.freeze(kept));
  });
  return out;
}

/** The folded names more than one address carries. The two sections are counted together, by ADDRESS, so one
 *  address standing in both under one name is counted once. */
function sharedOf(server: ReadonlyMap<string, LockedLane>, boxes: ReadonlyMap<string, LockedLane>): Set<string> {
  const carriers = new Map<string, Set<string>>();
  const note = (row: LockedLane, address: string): void => {
    const name = fold(row.name);
    const held = carriers.get(name);
    if (held) held.add(address);
    else carriers.set(name, new Set([address]));
  };
  server.forEach(note);
  boxes.forEach(note);
  const shared = new Set<string>();
  carriers.forEach((addresses, name) => { if (addresses.size > 1) shared.add(name); });
  return shared;
}

/** The rows and nothing else, in address order, so two files that hold the same rows in another order, or with
 *  other notes beside them, stamp alike. No rows at all is the empty stamp. */
function stampOf(
  server: ReadonlyMap<string, LockedLane>,
  boxes: ReadonlyMap<string, LockedLane>,
  projects: ReadonlyMap<string, ProjectKind>,
  former?: ReadonlyMap<string, readonly string[]>,
  boxFormer?: ReadonlyMap<string, readonly string[]>,
  leads?: ReadonlyMap<string, string>,
): string {
  const lead = [...(leads ?? new Map<string, string>()).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (server.size === 0 && boxes.size === 0 && projects.size === 0 && lead.length === 0) return '';
  /* The former addresses join the stamp only when a row lists one, so a file without them stamps as before. */
  const olds = (m?: ReadonlyMap<string, readonly string[]>): [string, readonly string[]][] => (
    [...(m ?? new Map<string, readonly string[]>()).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
  const renamed = [olds(former), olds(boxFormer)];
  const plain = stampWithout(server, boxes, projects);
  const base = renamed[0].length === 0 && renamed[1].length === 0 ? plain : JSON.stringify([plain, renamed]);
  /* The leads join the stamp only when they hold something, so a file without them stamps as before. */
  return lead.length === 0 ? base : JSON.stringify(['leads', base, lead]);
}

/** The `leads` section: Lead lane address to project id. Only trimmed, non empty strings on both sides count; any other
 *  entry, or a section that is not an object, is read past. */
function readLeads(section: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!isRecord(section)) return out;
  for (const key of Object.keys(section)) {
    const lane = key.trim();
    const id = section[key];
    if (lane === '' || typeof id !== 'string' || id.trim() === '') continue;
    out.set(lane, id.trim());
  }
  return out;
}

/** Every lane address that is a named Lead of this project: each lane the table maps to it, then its former addresses.
 *  Empty when the table names none. */
export function leadLanesOf(table: LaneNameTable, projectId: string): readonly string[] {
  const out: string[] = [];
  table.leads?.forEach((id, lane) => {
    if (id !== projectId) return;
    out.push(lane, ...(table.former?.get(lane) ?? []));
  });
  return out;
}

/** The stamp of the rows and the projects section alone, as it was before former addresses were read. */
function stampWithout(
  server: ReadonlyMap<string, LockedLane>,
  boxes: ReadonlyMap<string, LockedLane>,
  projects: ReadonlyMap<string, ProjectKind>,
): string {
  const rows = (section: ReadonlyMap<string, LockedLane>): (string | null)[][] => (
    [...section.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([address, row]) => [address, row.name, row.project, row.box])
  );
  /* The projects section joins the stamp only when it holds something, so a file without it stamps as before. */
  const seed = [...projects.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(seed.length === 0 ? [rows(server), rows(boxes)] : [rows(server), rows(boxes), seed]);
}

/** The `projects` section into the seed. Two shapes read: the steward's list (`operators_own`: ids) and one object a
 *  project (`"<id>": { "kind": "own" }`). Only `own` is a seed (a client is the default); anything else is read past. */
function readProjects(section: unknown): Map<string, ProjectKind> {
  const out = new Map<string, ProjectKind>();
  if (!isRecord(section)) return out;
  if (Array.isArray(section.operators_own)) {
    for (const id of section.operators_own) {
      if (typeof id === 'string' && id.trim() !== '') out.set(id.trim(), 'own');
    }
  }
  for (const key of Object.keys(section)) {
    const id = key.trim();
    if (id === '' || id === 'operators_own' || id === 'default' || id === 'about') continue;
    const entry = section[key];
    if (isRecord(entry) && entry.kind === 'own') out.set(id, 'own');
  }
  return out;
}

/**
 * The file's text in, the table or null. NEVER throws, on any text or on a value that is not text. null means "not a
 * table": keep the last good one.
 *
 * A table is JSON whose `schema` is exactly {@link LANE_NAMES_SCHEMA} and whose `names` is an object. A row counts
 * when its `name` is a string of 1 to 40 characters after trimming; any other row is left out and the rest still
 * arrive. `boxes` may be missing; a box counts when its `names` is an object, and its `project` is a string or is read
 * as none. `provisional`, `state`, `note`, `about`, `source_page` and every field or section this build does not know
 * are read past and never kept.
 */
export function parseLaneNames(text: string): LaneNameTable | null {
  try {
    if (typeof text !== 'string' || text.length > LANE_NAMES_MAX_CHARS) return null;
    const read: unknown = JSON.parse(text);
    if (!isRecord(read) || read.schema !== LANE_NAMES_SCHEMA || !isRecord(read.names)) return null;
    const server = new Map<string, LockedLane>();
    readSection(read.names, null, null, server);
    const boxes = new Map<string, LockedLane>();
    const boxSections: Record<string, unknown>[] = [];
    if (isRecord(read.boxes)) {
      for (const box of Object.keys(read.boxes)) {
        const entry = read.boxes[box];
        if (!isRecord(entry) || !isRecord(entry.names)) continue;
        const project = typeof entry.project === 'string' && entry.project.trim() !== '' ? entry.project.trim() : null;
        readSection(entry.names, project, box, boxes);
        boxSections.push(entry.names);
      }
    }
    const projects = readProjects(read.projects);
    const serverOld = new Map<string, string[]>();
    const serverClaims = new Map<string, number>();
    readFormer(read.names, server, serverOld, serverClaims);
    const boxOld = new Map<string, string[]>();
    const boxClaims = new Map<string, number>();
    for (const section of boxSections) readFormer(section, boxes, boxOld, boxClaims);
    const former = settleFormer(serverOld, serverClaims);
    const boxFormer = settleFormer(boxOld, boxClaims);
    const leads = readLeads(read.leads);
    const table: LaneNameTable = { server, boxes, shared: sharedOf(server, boxes), projects, stamp: stampOf(server, boxes, projects, former, boxFormer, leads) };
    const withLeads = leads.size === 0 ? table : { ...table, leads };
    return former.size === 0 && boxFormer.size === 0 ? withLeads : { ...withLeads, former, boxFormer };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------------
 * THE RESOLVER.
 * --------------------------------------------------------------------------------------------- */

export interface LaneNamer {
  readonly stamp: string;
  /** The row for an address, or null. See WHICH SECTION in the header for `host`. */
  locked(address: string, host?: string): LockedLane | null;
  /** The locked name, or `fallback` when the table has no row. Never the empty string unless fallback is. */
  name(address: string, fallback: string, host?: string): string;
  /** The project to draw beside the name, or null. */
  beside(address: string, host?: string): string | null;
   
  projectKinds(): Readonly<Record<string, ProjectKind>>;
  /** `name`, and `${name}, ${project}` when `beside` answers. With no row: `fallback`, alone. */
  words(address: string, fallback: string, host?: string): string;
  /** EVERY ADDRESS OF THE AGENT BEHIND THIS ONE (10 Nov 2026): the asked address first, then the agent's address now,
   *  then its former ones, from the rows' `formerly`. An address no rename touched answers itself alone, and so does
   *  every address while no table is held. The section follows `host` as {@link LaneNamer.locked} reads it. */
  names(address: string, host?: string): readonly string[];
  /** THE ADDRESS THE AGENT HAS NOW (16 Nov 2026): the address itself unless exactly one row lists it as a former one
   *  (the one claimant rule of {@link readFormer}), then that row's address. With no table held, or a table without
   *  such a rename, every address answers itself, so a Mac with no names table behaves as before. */
  current(address: string, host?: string): string;
  /** Are these two addresses the same agent, by {@link LaneNamer.names}? */
  sameAgent(a: string, b: string, host?: string): boolean;
}

/** Rust's trim set at either edge, the character class of lib/lanes `RUST_SPACE_EDGE` copied whole. U+FEFF is not in
 *  it, there or here, so a host of that one character stays a named machine. */
const HOST_EDGE = /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/gu;

/** A host field as lib/lanes `canonicalHost` folds it. The workspace server is the empty string. */
function foldHost(host: string): string {
  return host.replace(HOST_EDGE, '');
}

const namers = new WeakMap<LaneNameTable, LaneNamer>();

/** Pure: a namer over one table, and the SAME namer for the same table. Used by tests and by the paint harness. */
export function namerFor(table: LaneNameTable): LaneNamer {
  const made = namers.get(table);
  if (made) return made;

  /* The pair, worked out once: a row that has a project AND carries a name more than one address carries. */
  const pairs = new Map<LockedLane, string>();
  const pair = (row: LockedLane): void => {
    if (row.project !== null && table.shared.has(fold(row.name))) pairs.set(row, row.project);
  };
  table.server.forEach(pair);
  table.boxes.forEach(pair);

  const locked = (address: string, host?: string): LockedLane | null => {
    if (typeof address !== 'string') return null;
    const at = address.trim();
    if (at === '') return null;
    if (typeof host !== 'string') return table.server.get(at) ?? table.boxes.get(at) ?? null;
    return (foldHost(host) === '' ? table.server.get(at) : table.boxes.get(at)) ?? null;
  };

  const kinds: Readonly<Record<string, ProjectKind>> = Object.freeze(Object.fromEntries(table.projects ?? []));

  /* The agents' addresses, worked out once per section: an address now to its former ones, and each former one back
   * to the address now. */
  const nowOf = (former?: ReadonlyMap<string, readonly string[]>): Map<string, string> => {
    const back = new Map<string, string>();
    former?.forEach((olds, now) => { for (const old of olds) back.set(old, now); });
    return back;
  };
  const serverNow = nowOf(table.former);
  const boxNow = nowOf(table.boxFormer);
  const namesIn = (at: string, former: ReadonlyMap<string, readonly string[]> | undefined, back: ReadonlyMap<string, string>): readonly string[] | null => {
    const now = former?.has(at) ? at : back.get(at);
    if (now === undefined) return null;
    const all = [now, ...(former?.get(now) ?? [])];
    return [at, ...all.filter((n) => n !== at)];
  };
  const current = (address: string, host?: string): string => {
    if (typeof address !== 'string') return address;
    const at = address.trim();
    if (at === '') return address;
    const now = typeof host !== 'string' ? serverNow.get(at) ?? boxNow.get(at) : foldHost(host) === '' ? serverNow.get(at) : boxNow.get(at);
    return now ?? address;
  };
  /* A FORMER ADDRESS DRAWS ITS LANE'S NAME (one name per agent): the row at its own address, else the row of the
   * address it has now. */
  const rowFor = (address: string, host?: string): LockedLane | null => {
    const own = locked(address, host);
    if (own !== null) return own;
    const now = current(address, host);
    return now === address ? null : locked(now, host);
  };
  const names = (address: string, host?: string): readonly string[] => {
    if (typeof address !== 'string') return [];
    const at = address.trim();
    if (at === '') return [];
    const server = (): readonly string[] | null => namesIn(at, table.former, serverNow);
    const boxes = (): readonly string[] | null => namesIn(at, table.boxFormer, boxNow);
    const found = typeof host !== 'string' ? server() ?? boxes() : foldHost(host) === '' ? server() : boxes();
    return found ?? [at];
  };

  const namer: LaneNamer = Object.freeze({
    stamp: table.stamp,
    projectKinds: (): Readonly<Record<string, ProjectKind>> => kinds,
    locked,
    name: (address: string, fallback: string, host?: string): string => rowFor(address, host)?.name ?? fallback,
    beside: (address: string, host?: string): string | null => {
      const row = rowFor(address, host);
      return row === null ? null : pairs.get(row) ?? null;
    },
    words: (address: string, fallback: string, host?: string): string => {
      const row = rowFor(address, host);
      if (row === null) return fallback;
      const project = pairs.get(row);
      return project === undefined ? row.name : `${row.name}, ${project}`;
    },
    names,
    current,
    sameAgent: (a: string, b: string, host?: string): boolean => {
      if (typeof a !== 'string' || typeof b !== 'string') return false;
      const left = a.trim();
      const right = b.trim();
      if (left === '' || right === '') return false;
      return left === right || names(left, host).includes(right);
    },
  });
  namers.set(table, namer);
  return namer;
}

/** Does `name` hold `words` as whole words? Both are already folded. "globex store" holds "globex"; a
 *  name that merely begins with the same letters ("incentive" for "umbrella") does not. */
function holdsWords(name: string, words: string): boolean {
  if (words === '') return false;
  const wordChar = /[\p{L}\p{N}]/u;
  let from = name.indexOf(words);
  while (from !== -1) {
    const before = from === 0 ? '' : name[from - 1];
    const after = name[from + words.length] ?? '';
    if (!wordChar.test(before) && !wordChar.test(after)) return true;
    from = name.indexOf(words, from + 1);
  }
  return false;
}

/**
 * THE SECOND WORD of a lane the table names: its project's name, or null when the locked name already holds the
 * project's name as whole words, in any case, or equals it. So "SIMUX" under The Estate answers "The Estate", and
 * "Globex Store" under Globex, and "Umbrella" under Umbrella, answer null. A lane with no row answers null: its
 * surface draws what it draws today.
 */
export function secondWord(locked: LockedLane | null, projectName: string): string | null {
  if (locked === null || typeof projectName !== 'string') return null;
  const project = projectName.trim();
  if (project === '') return null;
  return holdsWords(fold(locked.name), fold(project)) ? null : project;
}

/** The lane that keeps the list, by its own locked name: the row of the address `system`, read with no host. Before
 *  any table is read it is the older word for that lane. The three sentences about a locked name say it. */
export function keeperName(namer: LaneNamer): string {
  return namer.name('system', 'the steward');
}

/** For the landing note: one seat whose lane has NO row. */
export interface UnnamedLane { address: string; project: string; shown: string; title: string; archived: boolean }

/** Every seat of these projects whose lane has no row, in rail order. Each is asked with its own project's host, so
 *  a server seat is read from `names` only and a seat on another machine from the boxes only. A seat that carries no
 *  lane at all is left out. `archived` is the seat's own flag or its project's. */
export function unnamedLanes(projects: readonly Project[], namer: LaneNamer): UnnamedLane[] {
  const out: UnnamedLane[] = [];
  for (const project of projects) {
    const host = foldHost(typeof project.host === 'string' ? project.host : '');
    for (const agent of project.agents) {
      const address = typeof agent.workspace === 'string' ? agent.workspace.trim() : '';
      if (address === '' || namer.locked(address, host) !== null) continue;
      out.push({
        address,
        project: project.name,
        shown: agent.name,
        title: agent.title,
        archived: agent.archived === true || project.archived === true,
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * THE ONE HELD TABLE, lib/requestsFeed's shape: a module value, a listener set, and a snapshot a
 * `useSyncExternalStore` reader compares. The snapshot is the NAMER, which is the same object for as long as the
 * rows are the same, so a read that found nothing new repaints nothing and a changed row repaints every reader once.
 * --------------------------------------------------------------------------------------------- */

let loaded = false;
let held: LaneNameTable = EMPTY_LANE_NAMES;
let heldAt: number | null = null;
/** The text the saved copy holds, as far as this window knows, so an unchanged file costs no write. */
let savedText: string | null = null;
const listeners = new Set<() => void>();
/** Set in a press copy ({@link holdOnlyReadNames}): the saved copy is never loaded again in this window. */
let savedOff = false;

/** In the app the saved copy lives in this file under the app's own folder (lib/cacheFiles), never in page storage. */
const LANE_NAMES_FILE = 'lane-names-last-good.json';

function storage(): CacheStore | null {
  try {
    return cacheStore(LANE_NAMES_KEY, LANE_NAMES_FILE);
  } catch {
    return null;
  }
}

/** Resolves when the saved copy can be read: at once in a browser, after the file is read in the app. */
export function laneNamesReady(): Promise<void> {
  return cacheReady(LANE_NAMES_KEY, LANE_NAMES_FILE);
}

/** The app's file was read after the first call read nothing: read the saved copy again, unless a feed read has
 *  already landed (that one is newer), and tell every reader once. */
export function reloadLaneNamesFromStore(): void {
  if (savedOff || held !== EMPTY_LANE_NAMES) return;
  loaded = false;
  load();
  if (held !== EMPTY_LANE_NAMES) for (const listener of [...listeners]) listener();
}

/** THE SAVED COPY, read ONCE, at the first call of anything below: `{ "at": <ms>, "text": "<the file's text>" }`. A
 *  value that is missing, unreadable or not a table is the empty table. A pulled out window loads it the same way,
 *  by itself, as any module load does. */
function load(): void {
  if (loaded) return;
  loaded = true;
  if (savedOff) return;
  try {
    const raw = storage()?.getItem(LANE_NAMES_KEY);
    if (typeof raw !== 'string') return;
    const kept: unknown = JSON.parse(raw);
    if (!isRecord(kept) || typeof kept.text !== 'string') return;
    const table = parseLaneNames(kept.text);
    if (table === null) return;
    held = table;
    heldAt = typeof kept.at === 'number' && Number.isFinite(kept.at) ? kept.at : null;
    savedText = kept.text;
  } catch {
    /* Nothing saved that reads: the empty table. */
  }
}

/** Save the last good text. A store that refuses the write leaves the names held in memory, and the next read
 *  tries again. */
function save(text: string, at: number): void {
  if (text === savedText) return;
  try {
    const store = storage();
    if (!store) return;
    store.setItem(LANE_NAMES_KEY, JSON.stringify({ at, text }));
    savedText = text;
  } catch {
    /* Held in memory only. */
  }
}




/** The face renames held now, new lane to old lane, and the table they were last joined to. */
let faceFormer: ReadonlyMap<string, string> = new Map();
let joined: { table: LaneNameTable; faces: ReadonlyMap<string, string>; out: LaneNameTable } | null = null;

/** The held table with the face renames joined into its server section, the SAME OBJECT while neither changed. */
function withFaces(table: LaneNameTable): LaneNameTable {
  if (faceFormer.size === 0) return table;
  if (joined !== null && joined.table === table && joined.faces === faceFormer) return joined.out;
  const former = new Map<string, readonly string[]>(table.former ?? []);
  const owner = new Map<string, string>();
  former.forEach((olds, now) => { for (const old of olds) owner.set(old, now); });
  let added = false;
  for (const [now, old] of [...faceFormer.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (now === old || owner.has(now) || owner.has(old)) continue;
    former.set(now, Object.freeze([...(former.get(now) ?? []), old]));
    owner.set(old, now);
    added = true;
  }
  /* The joined stamp is never the empty one, even on a Mac with no table: a reader keyed on the stamp (lib/safeView)
   * must see the face renames arrive. */
  const stamp = stampOf(table.server, table.boxes, table.projects ?? new Map(), former, table.boxFormer, table.leads);
  const out: LaneNameTable = added
    ? { ...table, former, stamp: stamp === '' || stamp === table.stamp ? JSON.stringify(['faces', table.stamp, [...former]]) : stamp }
    : table;
  joined = { table, faces: faceFormer, out };
  return out;
}

/** The store's one call: the renames the adopt sweep has read off the face files, new lane to old lane. Every reader
 *  repaints once when they change, and not at all for the same pairs. */
export function setFaceFormer(pairs: ReadonlyMap<string, string>): void {
  const same = pairs.size === faceFormer.size && [...pairs].every(([now, old]) => faceFormer.get(now) === old);
  if (same) return;
  faceFormer = new Map(pairs);
  for (const listener of [...listeners]) listener();
}

/** Every address of the agent behind this one, over the table the app holds now ({@link LaneNamer.names}). */
export function agentAddresses(address: string, host?: string): readonly string[] {
  return laneNamer().names(address, host);
}

/** Are these two addresses the same agent, over the table the app holds now ({@link LaneNamer.sameAgent})? */
export function sameAgentAddress(a: string, b: string, host?: string): boolean {
  return laneNamer().sameAgent(a, b, host);
}

/* The avatar faces and Assistant's lane check ask through lib/agentAddressSource, so they import nothing native. */
setAgentAddressSource({ names: agentAddresses, sameAgent: sameAgentAddress });

/** The address an agent has now, over the table the app holds now ({@link LaneNamer.current}). */
export function currentAddress(address: string, host?: string): string {
  return laneNamer().current(address, host);
}

/** THE SESSION NAME A SEAT'S PRESENCE IS READ UNDER (18 Nov 2026). The attach (lib/pty attachName) names the lane by
 *  its current address, so presence must read the host's listing under that same name: a rail row kept under a
 *  former workspace (Assistant's `ops-queen`) with only `assistant` live reads PRESENT, and with neither name live reads
 *  ABSENT. No table, or any failure, answers the stored name. ALL MACS: a table read at run time. */
export function presenceAddress(workspace: string, host?: string, seat?: AttachGuard): string {
  if (seat !== undefined && keepsStoredName(seat)) return workspace;
  try {
    const to = currentAddress(workspace, host);
    return typeof to === 'string' && to !== '' ? to : workspace;
  } catch {
    return workspace;
  }
}

/** What decides whether an attach names the lane by its current address: the seat's own typed launch line and the
 *  pane's terminal target. The one guard lib/pty attachName and {@link presenceAddress} both read. */
export interface AttachGuard { launch?: string; terminalTarget?: string }

/** True when the attach keeps the STORED name: a typed launch line runs as typed, and a pane that is not a lane pane
 *  names no lane. ALL MACS: pure, no table read. */
export function keepsStoredName(o: AttachGuard): boolean {
  if (o.launch !== undefined && o.launch.trim() !== '') return true;
  return o.terminalTarget !== undefined && o.terminalTarget !== 'lane';
}

/** THE ATTACH GUARD OF A SEAT (18 Nov 2026): what lib/pty attachName reads to keep the stored name. The seat's typed
 *  launch line, and a terminal target that is not 'lane' (read from its panes: a seat whose terminal panes are all
 *  non lane attaches by the stored name; one lane pane is enough to attach by the current name). ALL MACS: pure. */
export function seatAttachGuard(
  s: { sessions?: Record<string, Session> },
  agent: { id: string; launch?: string },
): AttachGuard {
  const targets: string[] = [];
  for (const tab of s.sessions?.[agent.id]?.tabs ?? []) {
    for (const pane of tab.panes) if (paneKind(pane) === 'terminal') targets.push(paneTerminalTarget(pane));
  }
  const terminalTarget = targets.length > 0 && !targets.includes('lane') ? targets[0] : undefined;
  return { launch: agent.launch, terminalTarget };
}

/** Calls `listener` whenever the held table changes (a feed read, a face rename). Returns the way to stop. */
export function onLaneNamesChange(listener: () => void): () => void {
  return subscribe(listener);
}

/** The table the app holds now, face renames joined. For code outside React that reads a section of it. */
export function laneNameTable(): LaneNameTable {
  load();
  return withFaces(held);
}

/** The namer over the table the app holds now. For code outside React (a notice, a toast, a tab title). */
export function laneNamer(): LaneNamer {
  load();
  return namerFor(withFaces(held));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The same namer for a component. It is the SAME OBJECT while the stamp is the same, so nothing repaints for a
 *  read that found nothing new, and every reader repaints once when the table changes. */
export function useLaneNames(): LaneNamer {
  return useSyncExternalStore(subscribe, laneNamer, laneNamer);
}

/** The held table itself, for a component that only has to draw again when the table changes and asks nothing of it
 *  (avatar/Plate: its face reads the agent's other addresses inside laneFace). The table is the SAME OBJECT until a
 *  feed read changes it, so a plate draws again for a new table and never for a read that found nothing new. */
function heldTable(): LaneNameTable {
  load();
  return withFaces(held);
}
export function useLaneNamesChange(): LaneNameTable {
  return useSyncExternalStore(subscribe, heldTable, heldTable);
}

/**
 * The feed's one writer. Parses; if it is a table, holds it and saves `{ at, text }` under {@link LANE_NAMES_KEY}; if
 * it is not, holds what was held. Answers whether it was a table. Publishes only when the stamp changed: a file whose
 * rows are the same (the same text, or an edit of a note beside a row) keeps the table and the namer it had.
 */
export function setLaneNames(text: string, at: number): boolean {
  load();
  const table = parseLaneNames(text);
  if (table === null) return false;
  heldAt = Number.isFinite(at) ? at : null;
  save(text, at);
  if (table.stamp === held.stamp) return true;
  held = table;
  for (const listener of [...listeners]) listener();
  return true;
}

export function holdOnlyReadNames(): void {
  savedOff = true;
  loaded = true;
  heldAt = null;
  savedText = null;
  if (held === EMPTY_LANE_NAMES) return;
  held = EMPTY_LANE_NAMES;
  for (const listener of [...listeners]) listener();
}

/** When the held table was last read as a table, on the app's clock: the saved copy's own moment until a read
 *  lands. null while nothing is held. For the feed's diagnostic; nothing draws it. */
export function laneNamesHeldAt(): number | null {
  load();
  return heldAt;
}

/** Tests only: forget the table and the saved copy. A key written after this is read again at the next call. A
 *  reader still mounted keeps the namer it drew until the next table arrives. */
export function resetLaneNamesForTest(): void {
  faceFormer = new Map();
  joined = null;
  loaded = false;
  savedOff = false;
  held = EMPTY_LANE_NAMES;
  heldAt = null;
  savedText = null;
  try {
    storage()?.removeItem(LANE_NAMES_KEY);
  } catch {
    /* No store to forget. */
  }
}
