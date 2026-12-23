


import { invoke } from '@tauri-apps/api/core';
import { useStore, type State } from '../store/useStore';
import { useAgentStarts } from '../store/agentStarts';
import { linePickTokenName, linePickValue } from '../components/avatar/glyphSet';
import { isTauri } from './pty';
import { ESTATE_BUILD, isPublicEdition } from './edition';
import { estateBootRead } from './persist';
import { isAgentInstance } from './hubHold';
import { laneForSeat, type LaneMapFeed } from './laneMap';
import { mappingConflict, seatIdFor } from './mapping';
import { canonicalHost } from './lanes';
import { ESTATE_HOST, NO_SUCH_FILE } from './seats';
import { noteBoot } from './bootJournal';
import { sweepCadence } from './viewVisibility';
import {
  NO_ADOPT_RECORD, isPressLane, sweptOf, withFormerly, withLeaveLists, withRehomed, withRenameHomes,
  type LaneAdoptRecord, type LeaveList,
} from './laneAdoptRecord';
import { waitingNotes } from './waitingLanes';
import { holdsPressAnswersRoot } from './replyGrammar';
import { isAssistantLane } from './assistantLane';
import { ADOPTED_LANE, type Agent, type Project, type Runtime } from '../types/estate';

/** The host's own list of agents and the folder each one runs from. */
const LANES_CONF_PATH = '~/.lanes.conf';

/** Where `lane-lifecycle.py` writes each lane's face, on the workspace server. */
export const LANE_FACES_DIR = '~/.dmux/state/lane-faces';

/** Where the estate keeps each archived lane's marker, an empty file named for the lane (lib/laneMap
 *  `markLaneArchived` writes the same file). */
export const LANE_ARCHIVED_MARKERS = '~/.dmux/state/lane-archived';

/** How often the registry is read while the window is in front. One small file, served from the core's stamp cache
 *  when it has not changed, so a lane appears within this long of its create. */
export const LANE_ADOPT_TICK_MS = 15_000;

/** A HIDDEN WINDOW STILL ADOPTS, SLOWLY (1 Dec 2026). Measured at 20:2xZ: nightjar was registered at 20:22Z and
 *  neither his Mac nor the hub attached it, because his window was hidden and the cadence pauses a hidden view, so the
 *  sweep waited until he next looked. On his own SIMUX a hidden view now runs one sweep at most this often. The registry
 *  is about 106 KB over his link, which is why it is slow and not the 15 second beat. The agent instance is unchanged. */
export const LANE_ADOPT_HIDDEN_EVERY_MS = 120_000;

/** How often a left out lane's face file is asked after again. Those are lanes he hid, so the question is only
 *  whether an agent has since made one again with a face; it does not need asking every tick. */
export const LEFT_OUT_FACE_EVERY_MS = 120_000;

/** How soon a covered lane's face is asked again when its last read found no face file (task 497, 8 Nov 2026). A
 *  renamed lane's face file can land a moment after its first read; waiting the full {@link LEFT_OUT_FACE_EVERY_MS}
 *  kept the old and new rows side by side. A missing face is asked again on this shorter beat, still bounded to the
 *  lanes in a project that holds an orphan seat. */
export const COVERED_FACE_MISSING_EVERY_MS = 30_000;

/** Whether a covered lane's face is due to be asked: never asked, or past its beat, which is shorter while its last
 *  read found no face file. */
export function coveredFaceDue(last: number | undefined, now: number, missing: boolean): boolean {
  if (last === undefined) return true;
  return now - last >= (missing ? COVERED_FACE_MISSING_EVERY_MS : LEFT_OUT_FACE_EVERY_MS);
}

/** How often an adopted seat's face is asked again for the rename rule when its last read showed no rename (rule 15).
 *  A face carries `formerly` from the create that made the lane, so a seat read once as not renamed needs only a slow
 *  check; a renamed one is asked every {@link LEFT_OUT_FACE_EVERY_MS}, so a fixed project is followed within minutes. */
export const RENAME_FACE_QUIET_EVERY_MS = 30 * 60_000;

/** At most this many faces are asked for the rename rule in one sweep, so a first sweep over a full rail is spread
 *  over a few ticks and never holds one sweep long (the 7 Nov let go). */
export const RENAME_FACES_PER_SWEEP = 6;

/** The estate reader's own lane rule: letters, digits, dash, underscore. */
const LANE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** More seats than this leaving in ONE sweep reads as a broken registry, not as destroys, and none is archived. */
export const MAX_LEAVE_AT_ONCE = 2;

/** The boot journal's key for a line about the whole sweep rather than about one seat. */
export const LANE_ADOPT_JOURNAL = 'lane-adopt';

/** The one line the boot journal gets when the mass bound holds seats back. */
export function massLeaveLine(lanes: readonly string[]): string {
  return `lane adopt: ${lanes.length} registry lanes left the registry at once (${lanes.join(', ')}), which reads as `
    + `a broken registry and not as ${lanes.length} destroys, so no seat was archived`;
}

/** What a seat adopted here says about itself, the words Add agent writes for an adopted lane with nothing typed. */
export const ADOPTED_DESC = 'No description yet. SIMUX shows what the repo already says.';
export const ADOPTED_TITLE = 'Lead';

/* ---------- reading the two files ---------- */

/** One registry row, as the adopt reads it: the lane, its working folder and its boot verb. */
export interface RegistryLane {
  lane: string;
  cwd: string;
  boot: string;
}

/** Read `.lanes.conf`: comments and blank lines skipped, a row whose lane is not a lane name skipped, and a lane named
 *  twice kept at its first row, the rule lib/seatLanes keeps. The row is `lane|cwd|seat home|baton|boot`. */
export function readRegistryLanes(text: string): RegistryLane[] {
  const rows: RegistryLane[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const cols = line.split('|');
    const lane = (cols[0] ?? '').trim();
    if (!LANE_NAME.test(lane) || seen.has(lane)) continue;
    seen.add(lane);
    const boot = (cols[4] ?? '').trim();
    rows.push({ lane, cwd: (cols[1] ?? '').trim(), boot: boot === '-' ? '' : boot });
  }
  return rows;
}

/** A lane's face, as `lane-lifecycle.py` writes it. */
export interface LaneFace {
  lane: string;
  display: string;
  glyph: string | null;
  project: string | null;
  /** The lane this one was renamed from, when its face names one (1 Nov 2026). Absent when the face names none or names
   *  something that is not a lane name. */
  formerly?: string;
}

/** What one face read proved: a face, no face file at all, or nothing (the read failed, so nothing may be decided). */
export type FaceRead =
  | { kind: 'face'; face: LaneFace }
  | { kind: 'none' }
  | { kind: 'unread' };

function decode(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Read one face file from the core's `read_doc` answer. A file that is not a face for this lane reads as no face,
 *  so the lane is still adopted under its own name rather than lost. */
export function readLaneFace(lane: string, raw: unknown): FaceRead {
  if (!raw || typeof raw !== 'object') return { kind: 'unread' };
  const body = raw as { kind?: unknown; base64?: unknown; detail?: unknown };
  if (body.kind === 'file' && typeof body.base64 === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(decode(body.base64));
    } catch {
      return { kind: 'none' };
    }
    if (!parsed || typeof parsed !== 'object') return { kind: 'none' };
    const face = parsed as Record<string, unknown>;
    if (face.lane !== lane) return { kind: 'none' };
    const display = typeof face.display === 'string' ? face.display.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    /* A FORMER NAME THAT IS NOT A LANE NAME IS IGNORED, NEVER A REFUSAL OF THE FACE (1 Nov 2026). */
    const former = typeof face.formerly === 'string' ? face.formerly.trim() : '';
    const formerly = LANE_NAME.test(former) && former !== lane ? former : undefined;
    return {
      kind: 'face',
      face: {
        lane,
        display: display || lane,
        glyph: typeof face.glyph === 'string' && face.glyph.trim() ? face.glyph.trim() : null,
        project: typeof face.project === 'string' && face.project.trim() ? face.project.trim() : null,
        ...(formerly ? { formerly } : {}),
      },
    };
  }
  const detail = typeof body.detail === 'string' ? body.detail.toLowerCase() : '';
  if (body.kind === 'unavailable' && detail.includes(NO_SUCH_FILE)) return { kind: 'none' };
  return { kind: 'unread' };
}

/** What one archived marker read proved: the estate archived the lane, it did not, or nothing (the read failed). */
export type MarkerRead = 'archived' | 'live' | 'unread';

/** Read one lane's archived marker from the core's `read_doc` answer. The marker is an empty file, so any file there
 *  is the answer yes; the core's own "no such file" is the answer no; anything else decides nothing. */
export function readLaneMarker(raw: unknown): MarkerRead {
  if (!raw || typeof raw !== 'object') return 'unread';
  const body = raw as { kind?: unknown; detail?: unknown };
  if (body.kind === 'file') return 'archived';
  const detail = typeof body.detail === 'string' ? body.detail.toLowerCase() : '';
  return body.kind === 'unavailable' && detail.includes(NO_SUCH_FILE) ? 'live' : 'unread';
}

/* ---------- the plan ---------- */

/** The project a lane lands in when its face names none, or one this estate does not have or has archived: the first
 *  project on the workspace server in rail order, else the first project at all. */
export function defaultAdoptProject(projects: readonly Project[]): Project | null {
  const open = projects.filter((p) => !p.archived);
  return open.find((p) => canonicalHost(p.host) === '') ?? open[0] ?? null;
}

/** The runtime a registry boot verb boots: a Codex booter in column 5 is a Codex lane, the Antigravity booter
 *  (lane-boot-agy.sh) is an Antigravity lane, anything else is Claude Code. The agy word is matched as a whole word
 *  of the booter's file name, so no other name that merely contains the letters counts. */
export function runtimeOf(boot: string): Runtime {
  const program = (boot.split(/\s+/)[0] ?? '').split('/').pop() ?? '';
  if (/codex/i.test(program)) return 'Codex';
  if (ESTATE_BUILD && /(^|[-_.])(agy|antigravity)([-_.]|$)/i.test(program)) return 'Antigravity';
  return 'Claude Code';
}

/** The model a Codex verb names after the lane, when it names one. */
function codexModelOf(boot: string): string {
  const last = boot.trim().split(/\s+/).slice(2)[0] ?? '';
  return /^gpt-[a-z0-9.-]+$/.test(last) ? last : '';
}

/** The seat an adopted lane becomes: estate-seats.py's shape, with the face's name. */
export function adoptedSeat(row: RegistryLane, face: LaneFace | null): Agent {
  const runtime = runtimeOf(row.boot);
  /* A DISPLAY THAT IS THE OLD ADDRESS FOLLOWS THE RENAME (rule 18): the face of a renamed lane may carry its old
   * address as its display, and the seat is stored under its new one. */
  const display = face?.display && !(face.formerly && face.display.trim() === face.formerly) ? face.display : '';
  return {
    id: seatIdFor(row.lane),
    name: display || row.lane,
    title: ADOPTED_TITLE,
    workspace: row.lane,
    runtime,
    model: runtime === 'Codex' ? codexModelOf(row.boot) : runtime === 'Antigravity' ? '' : 'Opus 5.5',
    status: 'offline',
    desc: ADOPTED_DESC,
    tabs: [runtime === 'Codex' ? 'Codex' : runtime === 'Antigravity' ? 'Antigravity' : 'Claude'],
    origin: ADOPTED_LANE,
    ...(row.cwd && row.cwd !== '-' ? { laneCwd: row.cwd } : {}),
  };
}

/** What the plan reads. A slice, so a test can hand it an estate without a store. */
export interface AdoptEvidence {
  projects: readonly Project[];
  laneMap: LaneMapFeed;
  record: LaneAdoptRecord;
  rows: readonly RegistryLane[];
  /** The face read for each lane the plan asked about. A lane missing here is unread. */
  faces: ReadonlyMap<string, FaceRead>;
  /** Lanes this app is creating right now, or failed to and still shows: theirs, not the sweep's. */
  starting: ReadonlySet<string>;
  /** Does this copy hold the press answers root? Only the hub's press copy does, and only it adopts a press lane.
   *  Absent means no, which is his own DMUX. */
  pressCopy?: boolean;
  /** The lanes that hold a note needing an act from him ({@link decisionLanes}). Absent means none. Such a lane is
   *  never left out for want of a face file, once the lane map is read. */
  decisions?: ReadonlySet<string>;
  /** The archived marker read for each lane the plan asked about (rule 13). A lane missing here is unread. Absent
   *  means no marker was asked for at all, which reads every lane as not archived. */
  markers?: ReadonlyMap<string, MarkerRead>;
}

/** What the plan knows of one lane's archived marker. */
function markerOf(e: Pick<AdoptEvidence, 'markers'>, lane: string): MarkerRead {
  if (!e.markers) return 'live';
  return e.markers.get(lane) ?? 'unread';
}

/** No lane holds a card: what a plan handed no `decisions`, or an unread lane map, decides with. */
const NO_DECISIONS: ReadonlySet<string> = new Set();

/** Why one registry lane is not being adopted. `null` means it is. `press lane` is a hub press's scratch lane, read
 *  by a copy that does not hold the press answers root. */
export type AdoptSkip =
  | 'held' | 'removed' | 'starting' | 'left out' | 'face unread' | 'no project' | 'press lane' | 'archived'
  | 'marker unread' | null;

/** One seat the leave rule moves, with the lane it stands for. */
export interface LeaveMove {
  lane: string;
  agentId: string;
}

export interface AdoptPlan {
  adopt: Array<{ projectId: string; agent: Agent; image: string | null }>;
  /** Seats whose lane left the registry: archived with the store's own flag, never deleted. */
  archive: LeaveMove[];
  /** Seats the leave rule archived whose lane is back in the registry. */
  restore: LeaveMove[];
  /** The lanes held back because more than {@link MAX_LEAVE_AT_ONCE} seats would have left in this one sweep, or
   *  null. `say` is true only on the sweep that first holds exactly these lanes, which is when the journal is told. */
  mass: { lanes: string[]; say: boolean } | null;
  /** The record after this sweep; the same object when nothing in it changed. */
  record: LaneAdoptRecord;
  readings: Array<{ lane: string; skip: AdoptSkip }>;
}

/** Every lane some seat of this estate already stands for: its workspace, its id and the lane map's name for it. */
export function coveredLanes(projects: readonly Project[], laneMap: LaneMapFeed): Set<string> {
  const out = new Set<string>();
  for (const project of projects) {
    for (const agent of project.agents) {
      out.add(agent.workspace);
      out.add(agent.id);
      out.add(laneForSeat(laneMap, project as Project, agent));
    }
  }
  return out;
}

/** The lanes a seat stands for ONLY through the lane map's ladder: a legacy seat whose workspace is an alias
 *  (`starkdigital-sales` for the lane `stark-sales`). The map is a file read on its own clock, so one that failed to read
 *  would leave such a lane looking seatless; the first sweep puts these on the left out list, so they are never
 *  adopted a second time without a face file of their own. */
function aliasLanes(projects: readonly Project[], laneMap: LaneMapFeed): Set<string> {
  const direct = new Set<string>();
  for (const project of projects) for (const agent of project.agents) { direct.add(agent.workspace); direct.add(agent.id); }
  const out = new Set<string>();
  for (const lane of coveredLanes(projects, laneMap)) if (!direct.has(lane)) out.add(lane);
  return out;
}

/** Is this lane a hub press's scratch lane that this copy must leave alone? Every copy but the press copy. */
function pressLaneOfAnother(e: Pick<AdoptEvidence, 'pressCopy'>, lane: string): boolean {
  return isPressLane(lane) && e.pressCopy !== true;
}

/** The lanes whose face the plan needs: no seat carries them, he did not delete them, no start of this app owns
 *  them, and they are not a press lane on a copy that is not the press copy. The driver reads exactly these. */
export function lanesToAsk(e: Omit<AdoptEvidence, 'faces'>): RegistryLane[] {
  const covered = coveredLanes(e.projects, e.laneMap);
  const removed = new Set(e.record.removed);
  return e.rows.filter((row) => !covered.has(row.lane) && !pressLaneOfAnother(e, row.lane)
    && !removed.has(row.lane) && !e.starting.has(row.lane));
}

/** The projects (no host, not archived) that hold a LIVE seat of any origin for a lane the registry does not have and
 *  no start of this app owns: an orphan seat. The old seat of a renamed lane is one, until the leave rule archives it. */
function orphanProjectIds(e: Omit<AdoptEvidence, 'faces'>): Set<string> {
  const registered = new Set(e.rows.map((row) => row.lane));
  const out = new Set<string>();
  for (const project of e.projects) {
    if (project.archived || canonicalHost(project.host) !== '') continue;
    if (project.agents.some((a) => !a.archived && !registered.has(a.workspace) && !e.starting.has(a.workspace))) out.add(project.id);
  }
  return out;
}

/** The registered lanes that already have a seat whose face the leave rule also needs (1 Nov 2026): only the lanes
 *  seated in a project that holds an orphan seat, so the extra reads are rare and bounded. A seat he archived counts as
 *  covering the lane. With no orphan seat, no face is asked. The driver reads exactly these, beside {@link lanesToAsk}. */
export function coveredFacesToAsk(e: Omit<AdoptEvidence, 'faces'>): RegistryLane[] {
  const orphans = orphanProjectIds(e);
  if (orphans.size === 0) return [];
  const ask = new Set(lanesToAsk(e).map((row) => row.lane));
  const removed = new Set(e.record.removed);
  const seated = new Set<string>();
  for (const project of e.projects) {
    if (!orphans.has(project.id)) continue;
    for (const agent of project.agents) seated.add(agent.workspace);
  }
  return e.rows.filter((row) => seated.has(row.lane) && !ask.has(row.lane) && !removed.has(row.lane)
    && !e.starting.has(row.lane) && !pressLaneOfAnother(e, row.lane));
}

/* ---------- a lane that left the registry ---------- */

/** A seat the leave rule may move, with the project it sits in. */
interface EstateSeat {
  project: Project;
  agent: Agent;
}

/** The seats on the workspace server that stand for a lane under its own name: the adopted origin, in a project that
 *  names no host, keyed by the workspace. The lane map's ladder is NOT asked, which is what keeps an alias seat
 *  (`starkdigital-sales` for the lane `stark-sales`) out: its workspace is never a registry lane. */
function estateSeats(projects: readonly Project[], renamed: ReadonlySet<string> = new Set()): Map<string, EstateSeat> {
  const out = new Map<string, EstateSeat>();
  for (const project of projects) {
    if (canonicalHost(project.host) !== '') continue;
    for (const agent of project.agents) {
      /* A SEAT OF ANY ORIGIN IS A CANDIDATE ONLY FOR A LANE A RENAME NAMED (1 Nov 2026): the old seat of a renamed lane
       * was made in the app, so the adopted origin alone would never reach it. */
      if (agent.origin.kind !== 'adopted' && !renamed.has(agent.workspace)) continue;
      /* An adopted seat still wins over one made in the app for the same lane, whatever order the projects are in. */
      const prior = out.get(agent.workspace);
      if (prior && (prior.agent.origin.kind === 'adopted' || agent.origin.kind !== 'adopted')) continue;
      out.set(agent.workspace, { project, agent });
    }
  }
  return out;
}

/**
 * What a whole registry read says about the lanes that left it and the lanes that came back. PURE, and a part of
 * {@link planLaneAdopt}, which is where it is called.
 *
 * `lists` is null when this read decides nothing (no rows at all), so the record is left exactly as it was.
 */
function planLeave(e: AdoptEvidence, adopting: readonly string[]): {
  archive: LeaveMove[];
  restore: LeaveMove[];
  mass: AdoptPlan['mass'];
  lists: Record<LeaveList, Set<string>> | null;
} {
  const archive: LeaveMove[] = [];
  const restore: LeaveMove[] = [];
  /* A READ WITH NO ROWS DECIDES NOTHING. The estate never has no lanes, so an empty read is a registry caught mid
   * write, truncated or replaced, and every seat he has would look destroyed. */
  if (e.rows.length === 0) return { archive, restore, mass: null, lists: null };
  const seen = new Set(e.record.seen ?? []);
  const absent = new Set(e.record.absent ?? []);
  const held = new Set(e.record.held ?? []);
  const swept = new Set(e.record.swept ?? []);
  const registered = new Set(e.rows.map((row) => row.lane));
  /* A LANE'S FORMER NAME: its face read this sweep, else the rename the record kept from an earlier read (rule 17), so a
   * sweep that did not ask the face still knows the rename. */
  const formerOf = (lane: string): string | undefined => {
    const read = e.faces.get(lane);
    if (read?.kind === 'face') return read.face.formerly;
    return read?.kind === 'none' ? undefined : e.record.formerly?.[lane];
  };
  /* A RENAMED LANE'S OLD SEAT LEAVES IN THE SAME SWEEP THAT ADOPTS THE NEW ONE (1 Nov 2026). A face this sweep adopts
   * may name the lane it was renamed from (`formerly`). When that old lane is no longer in the registry and is not
   * being started, its seat, of any origin, is due at once, with no second absent read, and goes on the swept list so
   * a rollback restores it. Without such a face a seat made in the app is never touched. */
  const formerlyNow = new Set<string>();
  for (const lane of adopting) {
    const old = formerOf(lane);
    if (old && old !== lane && !registered.has(old) && !e.starting.has(old)) formerlyNow.add(old);
  }
  /* THE SAME RULE FOR A LANE THAT ALREADY HAS A SEAT (1 Nov 2026). A registered lane covered by a seat, his archived one
   * included, whose face names a former lane OLD: OLD is due at once when its seat is live, in a project not put away,
   * and in the SAME project as the covered lane's seat. The covered lane's own seat is never touched by this. */
  const coveredIn = new Map<string, string>();
  for (const project of e.projects) {
    if (canonicalHost(project.host) !== '') continue;
    for (const agent of project.agents) if (registered.has(agent.workspace) && !coveredIn.has(agent.workspace)) coveredIn.set(agent.workspace, project.id);
  }
  const inProject = new Map<string, string>();
  for (const lane of registered) {
    const home = coveredIn.get(lane);
    if (home === undefined || adopting.includes(lane)) continue;
    const old = formerOf(lane);
    if (!old || old === lane || registered.has(old) || e.starting.has(old)) continue;
    formerlyNow.add(old);
    inProject.set(old, home);
  }
  const seats = estateSeats(e.projects, new Set([...swept, ...held, ...formerlyNow]));
  const immediate = new Set<string>();
  for (const old of formerlyNow) {
    const at = seats.get(old);
    if (!at || at.agent.archived || at.project.archived) continue;
    const home = inProject.get(old);
    if (home !== undefined && at.project.id !== home) continue;
    seen.add(old);
    immediate.add(old);
  }
  const forget = (lane: string): void => { seen.delete(lane); absent.delete(lane); held.delete(lane); };

  /* IN THE REGISTRY AT THIS READ. A lane a seat carries is seen, and any absence noted against it is over. */
  for (const lane of registered) {
    if (e.starting.has(lane)) continue;
    const at = seats.get(lane);
    if (!at) { forget(lane); swept.delete(lane); continue; }
    seen.add(lane);
    absent.delete(lane);
    held.delete(lane);
    if (!swept.has(lane)) continue;
    /* IT CAME BACK. Not archived any more: he brought the seat back himself, so there is nothing to restore. Its
     * project put away: the seat waits in the drawer with it, still on the list, until the project is back. */
    if (!at.agent.archived) { swept.delete(lane); continue; }
    if (at.project.archived) continue;
    restore.push({ lane, agentId: at.agent.id });
    swept.delete(lane);
  }
  /* A lane this very sweep adopts is in the registry and is about to have its seat, so it is seen from now. */
  for (const lane of adopting) seen.add(lane);

  /* SEEN AT AN EARLIER READ AND ABSENT FROM THIS ONE. The first absence is noted; the second is due. A lane whose
   * seat he deleted, moved off the workspace server or archived himself has nothing left to take away. */
  const due: LeaveMove[] = [];
  for (const lane of [...seen].sort()) {
    if (registered.has(lane) || e.starting.has(lane)) continue;
    const at = seats.get(lane);
    if (!at || at.agent.archived) { forget(lane); continue; }
    if (!absent.has(lane) && !held.has(lane) && !immediate.has(lane)) { absent.add(lane); continue; }
    due.push({ lane, agentId: at.agent.id });
  }
  /* A lane on the swept list that is still gone stays there only while its seat is still archived: a seat he
   * restored or deleted himself is his again. */
  for (const lane of [...swept]) {
    if (registered.has(lane)) continue;
    const at = seats.get(lane);
    if (!at || !at.agent.archived) swept.delete(lane);
  }

  /* A RENAME IS NOT A DESTROY (rule 16, 14 Nov 2026): an old address a registered lane's face names as `formerly` is
   * archived as swept whatever else leaves in this sweep, and is not counted toward the mass bound. On 13 Nov three
   * renamed lanes left at once and all three stayed on his rail as live twins. */
  const renames = due.filter((move) => formerlyNow.has(move.lane));
  const leaves = due.filter((move) => !formerlyNow.has(move.lane));
  const go = (move: LeaveMove): void => {
    archive.push(move);
    forget(move.lane);
    swept.add(move.lane);
  };
  let mass: AdoptPlan['mass'] = null;
  if (leaves.length > MAX_LEAVE_AT_ONCE) {
    /* A MASS DISAPPEARANCE IS A BROKEN REGISTRY, NOT DESTROYS. None is archived. The lanes stay held, so the next
     * sweep judges again: when the registry is whole they are simply present, and when they have dwindled to the
     * few that really left, those go. */
    for (const { lane } of leaves) { absent.delete(lane); held.add(lane); }
    const now = [...held].filter((lane) => !renames.some((move) => move.lane === lane)).sort();
    const was = e.record.held ?? [];
    mass = { lanes: leaves.map((move) => move.lane), say: now.length !== was.length || now.some((lane, i) => lane !== was[i]) };
  } else {
    for (const move of leaves) go(move);
  }
  for (const move of renames) go(move);
  /* Only a lane that was seen can be absent or held. */
  for (const lane of [...absent]) if (!seen.has(lane)) absent.delete(lane);
  for (const lane of [...held]) if (!seen.has(lane)) held.delete(lane);
  return { archive, restore, mass, lists: { seen, absent, held, swept } };
}

/**
 * What this sweep should add to the rail, take off it and put back on it, and the record after it.
 *
 * PURE. The whole rule is here so it can be pinned without a store or a host. On the FIRST sweep (no `leftOut`
 * recorded yet) every candidate's face must have been read: one that could not be is a lane that cannot be sorted
 * into adopted or left out, so that sweep decides nothing and the next one tries again. A registry that read as no
 * rows at all is not a first sweep either.
 */
export function planLaneAdopt(e: AdoptEvidence): AdoptPlan {
  const plan: AdoptPlan = { adopt: [], archive: [], restore: [], mass: null, record: e.record, readings: [] };
  const first = e.record.leftOut === null;
  /* AN EMPTY READ AT THE VERY FIRST SWEEP DECIDES NOTHING (10 Oct 2026). The left out list is recorded once, from the
   * lanes with no seat and no face at the first sweep. A registry that read as no rows at all (a comment, a blank
   * file, a file caught mid write) would fix that list as empty, and every lane with no face would be adopted at the
   * next whole read. So the first sweep is still to come, and the record is left exactly as it was. */
  if (first && e.rows.length === 0) return plan;
  const leftOut = new Set(e.record.leftOut ?? []);
  const asked = lanesToAsk(e);
  if (first && asked.some((row) => (e.faces.get(row.lane) ?? { kind: 'unread' }).kind === 'unread')) {
    for (const row of asked) plan.readings.push({ lane: row.lane, skip: 'face unread' });
    return plan;
  }
  const askedLanes = new Set(asked.map((row) => row.lane));
  const covered = coveredLanes(e.projects, e.laneMap);
  const removed = new Set(e.record.removed);
  const fallback = defaultAdoptProject(e.projects);
  const newlyLeft: string[] = [];
  let unleft = false;
  /* A CARD DECIDES ONLY ONCE THE LANE MAP IS READ (rule 9). A legacy seat stands for its lane only through the map
   * (`starkdigital-sales` for `stark-sales`), so with the map unread that lane looks seatless and a card on it would add
   * a second seat for one lane. The left out list is what holds it until the map is read. */
  const cards = e.laneMap.kind === 'read' ? (e.decisions ?? NO_DECISIONS) : NO_DECISIONS;
  for (const row of e.rows) {
    const reading = (skip: AdoptSkip): void => { plan.readings.push({ lane: row.lane, skip }); };
    if (!askedLanes.has(row.lane)) {
      reading(covered.has(row.lane) ? 'held'
        : pressLaneOfAnother(e, row.lane) ? 'press lane'
          : removed.has(row.lane) ? 'removed' : 'starting');
      continue;
    }
    const read: FaceRead = e.faces.get(row.lane) ?? { kind: 'unread' };
    if (read.kind === 'unread') { reading('face unread'); continue; }
    /* A LANE THE ESTATE ARCHIVED IS NEVER ADOPTED LIVE (rule 13), card or face. */
    const marker = markerOf(e, row.lane);
    if (marker === 'archived') { reading('archived'); continue; }
    /* A LANE WITH AN OPEN CARD FOR HIM IS NEVER LEFT OUT FOR WANT OF A FACE FILE (rules 9 and 11): it falls through
     * and is adopted below under its lane name, and `leftOut.delete` takes it off the list. A FIRST SWEEP PUTS NO
     * FACELESS LANE ON THE LIST (rule 12): only a lane already on it is left out. */
    if (read.kind === 'none' && !cards.has(row.lane) && leftOut.has(row.lane)) { reading('left out'); continue; }
    if (marker === 'unread') { reading('marker unread'); continue; }
    const face = read.kind === 'face' ? read.face : null;
    const named = face?.project ? e.projects.find((p) => p.id === face.project && !p.archived) : undefined;
    const project = named ?? fallback;
    if (!project) { reading('no project'); continue; }
    const agent = adoptedSeat(row, face);
    if (mappingConflict(e.projects as Project[], agent.workspace) !== null) { reading('held'); continue; }
    /* A FACE FILE'S GLYPH IS STORED ONLY WHEN IT IS A PICK OF THE NEW SET (14 Oct 2026): a word of the old role sheet,
     * which left the build, stores nothing, so the lane draws its job's glyph and nothing old enters his file. */
    const pick = linePickTokenName(face?.glyph ?? null);
    plan.adopt.push({ projectId: project.id, agent, image: pick !== null ? linePickValue(pick) : null });
    if (leftOut.delete(row.lane)) unleft = true;
    reading(null);
  }
  if (first) {
    const registered = new Set(e.rows.map((row) => row.lane));
    for (const lane of aliasLanes(e.projects, e.laneMap)) if (registered.has(lane)) newlyLeft.push(lane);
    plan.record = { ...e.record, leftOut: [...new Set(newlyLeft)].sort() };
  } else if (unleft) {
    plan.record = { ...e.record, leftOut: [...leftOut].sort() };
  }
  const leave = planLeave(e, plan.adopt.map(({ agent }) => agent.workspace));
  plan.archive = leave.archive;
  plan.restore = leave.restore;
  plan.mass = leave.mass;
  if (leave.lists) plan.record = withLeaveLists(plan.record, leave.lists);
  if (e.rows.length > 0) plan.record = withFormerly(plan.record, formerlyAfter(e.record, e.rows, e.faces));
  return plan;
}

/**
 * THE RENAMES THE RECORD KEEPS AFTER THIS READ (rule 17). PURE. A face read this sweep that names a former lane sets
 * the pair, and one that names none drops it; a lane whose face was not read keeps what the record had. A pair stands
 * only while the new lane is in the registry and the old one is not, so a rename rolled back drops it. A registry that
 * read as no rows changes nothing.
 */
export function formerlyAfter(
  record: Pick<LaneAdoptRecord, 'formerly'>,
  rows: readonly RegistryLane[],
  faces: ReadonlyMap<string, FaceRead>,
): Record<string, string> {
  const out: Record<string, string> = { ...(record.formerly ?? {}) };
  if (rows.length === 0) return out;
  const registered = new Set(rows.map((row) => row.lane));
  for (const [lane, read] of faces) {
    if (read.kind !== 'face') continue;
    if (read.face.formerly) out[lane] = read.face.formerly;
    else delete out[lane];
  }
  for (const lane of Object.keys(out)) {
    if (!registered.has(lane) || registered.has(out[lane]) || out[lane] === lane) delete out[lane];
  }
  return out;
}

/**
 * THE SEATS WHOSE STORED NAME STILL READS THEIR LANE'S OLD ADDRESS (rule 18). PURE. A seat on the workspace server whose
 * lane the record knows as renamed, and whose name is exactly the old address, is named its new address. A name he
 * gave it is never touched, and neither is Assistant's seat.
 */
export function renameNameFixes(
  projects: readonly Project[],
  record: Pick<LaneAdoptRecord, 'formerly'>,
): Array<{ agentId: string; from: string; to: string }> {
  const out: Array<{ agentId: string; from: string; to: string }> = [];
  const formerly = record.formerly ?? {};
  for (const project of projects) {
    if (canonicalHost(project.host) !== '') continue;
    for (const agent of project.agents) {
      const old = formerly[agent.workspace];
      if (!old || isAssistantLane(agent.workspace) || agent.name.trim() !== old) continue;
      out.push({ agentId: agent.id, from: old, to: agent.workspace });
    }
  }
  return out;
}

/* ---------- the lanes with a card, and the lanes with no row ---------- */

/**
 * The workspace server lanes that hold a note needing an act from him, read off the inbox's own waiting list
 * (lib/waitingLanes `waitingNotes`, the list the top bar's inbox, "Needs you" and the island read) by each item's
 * own need (lib/inboxWaiting `waitingNeed`): `decision`, `ask` or `blocked`, every need but `read` (rule 11). So a
 * card he ticked, a card that was struck or replaced, a card he snoozed, a card of a lane he put away and a note only
 * to read are none of them a reason to add a row. EMPTY WHILE THE LANE MAP IS UNREAD, because the waiting list cannot
 * tell a lane he put away until it is read. The name is the one the first build gave it; it now means any card.
 */
export function decisionLanes(s: Parameters<typeof waitingNotes>[0]): Set<string> {
  const out = new Set<string>();
  if (s.laneMap.kind !== 'read') return out;
  for (const item of waitingNotes(s)) {
    if (item.address.host !== ESTATE_HOST || item.need === 'read') continue;
    out.add(item.address.lane);
  }
  return out;
}

/* ---------- a seat adopted into the fallback finds its project once (rule 14) ---------- */

/** What the rehome reads. */
export interface RehomeEvidence {
  projects: readonly Project[];
  record: LaneAdoptRecord;
  /** The face read for each candidate's lane ({@link rehomeCandidates}). A lane missing here moves nothing. */
  faces: ReadonlyMap<string, FaceRead>;
}

/** One seat the rehome moves, out of the fallback project into the project its face names, or, for a renamed lane
 *  (`rename`), out of any project into the one its face names (rule 15). */
export interface RehomeMove {
  lane: string;
  agentId: string;
  from: string;
  to: string;
  rename?: true;
}

/** The adopted seats the rename rule asks about (rule 15): live, in an open project on the workspace server, one seat a
 *  lane, never Assistant's. */
export function renameCandidates(projects: readonly Project[]): Agent[] {
  const out = new Map<string, Agent>();
  for (const project of projects) {
    if (project.archived || canonicalHost(project.host) !== '') continue;
    for (const agent of project.agents) {
      if (agent.origin.kind !== 'adopted' || agent.archived === true || !LANE_NAME.test(agent.workspace)) continue;
      if (isAssistantLane(agent.workspace) || out.has(agent.workspace)) continue;
      out.set(agent.workspace, agent);
    }
  }
  return [...out.values()];
}

/**
 * Which of these lanes' faces the rename rule asks this sweep (rule 15). PURE. A lane is due when it was never asked,
 * when it is known renamed (`renamed`, from the record or the last read) and {@link LEFT_OUT_FACE_EVERY_MS} has passed,
 * or when its last read showed no rename and {@link RENAME_FACE_QUIET_EVERY_MS} has passed. Known renames first, then
 * lanes never asked, then the longest waiting; at most `cap`.
 */
export function renameFacesDue(
  lanes: readonly string[],
  asked: ReadonlyMap<string, number>,
  renamed: ReadonlySet<string>,
  now: number,
  cap: number = RENAME_FACES_PER_SWEEP,
): string[] {
  const due = lanes.filter((lane) => {
    const last = asked.get(lane);
    if (last === undefined) return true;
    return now - last >= (renamed.has(lane) ? LEFT_OUT_FACE_EVERY_MS : RENAME_FACE_QUIET_EVERY_MS);
  });
  const rank = (lane: string): number => (renamed.has(lane) ? 0 : asked.has(lane) ? 2 : 1);
  return due
    .map((lane, i) => ({ lane, i }))
    .sort((a, b) => rank(a.lane) - rank(b.lane) || (asked.get(a.lane) ?? 0) - (asked.get(b.lane) ?? 0) || a.i - b.i)
    .slice(0, Math.max(0, cap))
    .map(({ lane }) => lane);
}

/** The seats the rehome may move: the adopted origin, live, standing in the project {@link defaultAdoptProject}
 *  returns, and not moved by it before. A seat he put anywhere else is never one of them. */
export function rehomeCandidates(projects: readonly Project[], record: LaneAdoptRecord): Agent[] {
  const fallback = defaultAdoptProject(projects);
  if (!fallback) return [];
  const done = new Set(record.rehomed ?? []);
  /* Assistant's seat is never moved by a sweep (14 Nov 2026), as no sweep archives or renames it. */
  return fallback.agents.filter((agent) => agent.origin.kind === 'adopted' && agent.archived !== true
    && LANE_NAME.test(agent.workspace) && !done.has(agent.workspace) && !isAssistantLane(agent.workspace));
}

/**
 * Which fallback seats move to the project their face now names, and the record after. PURE. A face that names no
 * project, the fallback itself, a project this estate does not have or one he archived moves nothing and records
 * nothing, so the seat can still move once that project is open.
 */
export function planRehome(e: RehomeEvidence): {
  moves: RehomeMove[];
  /** Renamed seats found already in the project their face names: recorded, never moved (rule 15). */
  settled: Array<{ lane: string; project: string }>;
  record: LaneAdoptRecord;
} {
  const fallback = defaultAdoptProject(e.projects);
  const moves: RehomeMove[] = [];
  const settled: Array<{ lane: string; project: string }> = [];
  /* A RENAMED LANE'S SEAT TAKES ITS FACE'S PROJECT (rule 15), from any project, once for each project a face names. */
  const renamed = new Set<string>();
  for (const agent of renameCandidates(e.projects)) {
    const read = e.faces.get(agent.workspace);
    if (read?.kind !== 'face' || !read.face.formerly) continue;
    renamed.add(agent.workspace);
    const to = read.face.project ? e.projects.find((p) => p.id === read.face.project && !p.archived) : undefined;
    if (!to || e.record.renameHomes?.[agent.workspace] === to.id) continue;
    const from = e.projects.find((p) => p.agents.some((a) => a.id === agent.id));
    if (!from) continue;
    if (from.id === to.id) settled.push({ lane: agent.workspace, project: to.id });
    else moves.push({ lane: agent.workspace, agentId: agent.id, from: from.id, to: to.id, rename: true });
  }
  if (fallback) {
    for (const agent of rehomeCandidates(e.projects, e.record)) {
      if (renamed.has(agent.workspace)) continue;
      const read = e.faces.get(agent.workspace);
      const named = read?.kind === 'face' ? read.face.project : null;
      if (!named || named === fallback.id) continue;
      const to = e.projects.find((p) => p.id === named && !p.archived);
      if (!to) continue;
      moves.push({ lane: agent.workspace, agentId: agent.id, from: fallback.id, to: to.id });
    }
  }
  const record = withRenameHomes(
    withRehomed(e.record, moves.filter((move) => !move.rename).map((move) => move.lane)),
    [...settled.map(({ lane, project }) => [lane, project] as const), ...moves.filter((move) => move.rename).map((move) => [move.lane, move.to] as const)],
  );
  return { moves, settled, record };
}

/* ---------- the sweep ---------- */

/** When each left out lane's face was last asked, for this run. */
const leftOutAsked = new Map<string, number>();

/** The last archived marker read of each lane, for this run: what a lane at rest reads in the ticks it is not asked. */
const markerSeen = new Map<string, MarkerRead>();

/** When each fallback seat's face was last asked for the rehome rule, for this run. */
const rehomeAsked = new Map<string, number>();
/** When each covered lane's face was last asked for the leave rule. */
const coveredAsked = new Map<string, number>();
/** The covered lanes whose last face read found no face file, asked again sooner ({@link coveredFaceDue}). */
const coveredMissing = new Set<string>();
/** When each adopted seat's face was last asked for the rename rule, for this run (rule 15). */
const renameAsked = new Map<string, number>();
/** The adopted seats whose last face read showed a rename, for this run. */
const renameSeen = new Set<string>();

/** The last cards the sweep worked out, and the store objects it worked them out from. */
let cardsMemo: { from: readonly unknown[]; lanes: Set<string> } | null = null;

/** The lanes with a card, worked out again only when one of the things the waiting list reads off the store is a
 *  different object from the last read. The same objects give the same answer, so the inbox is not walked for it. */
function cardLanesNow(s: State): Set<string> {
  const from = [s.answers, s.answerDispositions, s.answerSnoozes, s.snoozeClock, s.lanesQuiet, s.projects, s.laneMap, sweptOf(s.laneAdopt)];
  if (cardsMemo && cardsMemo.from.every((value, i) => value === from[i])) return cardsMemo.lanes;
  const lanes = decisionLanes(s);
  cardsMemo = { from, lanes };
  return lanes;
}

/** Read the registry off the workspace server, or null when it was not read. */
async function readRegistry(): Promise<RegistryLane[] | null> {
  try {
    const raw = await invoke<{ kind?: string; base64?: string } | null>('read_doc', {
      host: ESTATE_HOST, path: LANES_CONF_PATH,
    });
    if (raw?.kind !== 'file' || typeof raw.base64 !== 'string') return null;
    return readRegistryLanes(decode(raw.base64));
  } catch {
    return null;
  }
}

async function readFace(lane: string): Promise<FaceRead> {
  try {
    return readLaneFace(lane, await invoke<unknown>('read_doc', { host: ESTATE_HOST, path: `${LANE_FACES_DIR}/${lane}.json` }));
  } catch {
    return { kind: 'unread' };
  }
}

async function readMarker(lane: string): Promise<MarkerRead> {
  try {
    return readLaneMarker(await invoke<unknown>('read_doc', { host: ESTATE_HOST, path: `${LANE_ARCHIVED_MARKERS}/${lane}` }));
  } catch {
    return 'unread';
  }
}

/** The lanes this app's own starts hold: in flight, or failed and still on the rail with their sentence. */
function startingLanes(): Set<string> {
  return new Set(useAgentStarts.getState().starts.map((start) => start.lane));
}

function evidence(
  s: State,
  rows: readonly RegistryLane[],
  faces: ReadonlyMap<string, FaceRead>,
  decisions: ReadonlySet<string> = NO_DECISIONS,
  markers?: ReadonlyMap<string, MarkerRead>,
): AdoptEvidence {
  return {
    projects: s.projects, laneMap: s.laneMap, record: s.laneAdopt ?? NO_ADOPT_RECORD, rows, faces,
    starting: startingLanes(), pressCopy: holdsPressAnswersRoot(), decisions, ...(markers ? { markers } : {}),
  };
}



export async function sweepLaneAdopt(o: { now?: () => number } = {}): Promise<AdoptPlan | null> {
  if (!isTauri() || isPublicEdition() || estateBootRead() !== 'loaded') return null;
  const rows = await readRegistry();
  if (rows === null) return null;
  const now = (o.now ?? Date.now)();
  const before = useStore.getState();
  const record = before.laneAdopt ?? NO_ADOPT_RECORD;
  /* STOPPED BEFORE PLANNING: a registry that read as no rows, while the left out list is not recorded yet, is not
   * the first sweep (see {@link planLaneAdopt}). No face is asked for and nothing is written. */
  if (rows.length === 0 && record.leftOut === null) return null;
  const leftOut = new Set(record.leftOut ?? []);
  const faces = new Map<string, FaceRead>();
  const markers = new Map<string, MarkerRead>();
  /* A LANE AT REST is one on the left out list or one the estate archived at the last read: its face and marker are
   * asked only every {@link LEFT_OUT_FACE_EVERY_MS}, and in between it reads as no face and its last marker. */
  const ask = lanesToAsk(evidence(before, rows, faces)).filter((row) => {
    if (!leftOut.has(row.lane) && markerSeen.get(row.lane) !== 'archived') return true;
    const last = leftOutAsked.get(row.lane);
    if (last !== undefined && now - last < LEFT_OUT_FACE_EVERY_MS) {
      faces.set(row.lane, { kind: 'none' });
      markers.set(row.lane, markerSeen.get(row.lane) ?? 'unread');
      return false;
    }
    leftOutAsked.set(row.lane, now);
    return true;
  });
  /* THE FALLBACK SEATS WHOSE FACE MAY NOW NAME A PROJECT (rule 14): registry lanes only, each asked at most every
   * {@link LEFT_OUT_FACE_EVERY_MS}. */
  const registered = new Set(rows.map((row) => row.lane));
  /* THE COVERED LANES THE LEAVE RULE NEEDS (1 Nov 2026): a registered lane with a seat, asked only while an orphan seat
   * exists in its project, and then at most every {@link LEFT_OUT_FACE_EVERY_MS}. */
  const coveredAsk = coveredFacesToAsk(evidence(before, rows, faces)).filter((row) => {
    if (!coveredFaceDue(coveredAsked.get(row.lane), now, coveredMissing.has(row.lane))) return false;
    coveredAsked.set(row.lane, now);
    return true;
  });
  const homeFaces = new Map<string, FaceRead>();
  const homeAsk = rehomeCandidates(before.projects, record).filter((agent) => {
    if (!registered.has(agent.workspace)) return false;
    const last = rehomeAsked.get(agent.workspace);
    if (last !== undefined && now - last < LEFT_OUT_FACE_EVERY_MS) return false;
    rehomeAsked.set(agent.workspace, now);
    return true;
  });
  /* THE ADOPTED SEATS WHOSE FACE MAY NAME A RENAME (rule 15): registry lanes only, a few a sweep, none already asked
   * this sweep, known renames first. */
  const askedNow = new Set([...ask.map((row) => row.lane), ...coveredAsk.map((row) => row.lane), ...homeAsk.map((agent) => agent.workspace)]);
  const knownRenamed = new Set([...renameSeen, ...Object.keys(record.formerly ?? {})]);
  const renameAsk = renameFacesDue(
    renameCandidates(before.projects).map((agent) => agent.workspace).filter((lane) => registered.has(lane) && !askedNow.has(lane)),
    renameAsked, knownRenamed, now,
  );
  for (const lane of renameAsk) renameAsked.set(lane, now);
  await Promise.all([
    ...ask.map(async (row) => {
      const [face, marker] = await Promise.all([readFace(row.lane), readMarker(row.lane)]);
      faces.set(row.lane, face);
      markers.set(row.lane, marker);
      if (marker !== 'unread') markerSeen.set(row.lane, marker);
    }),
    ...coveredAsk.map(async (row) => {
      const face = await readFace(row.lane);
      faces.set(row.lane, face);
      if (face.kind === 'face') coveredMissing.delete(row.lane); else coveredMissing.add(row.lane);
    }),
    ...homeAsk.map(async (agent) => { homeFaces.set(agent.workspace, await readFace(agent.workspace)); }),
    ...renameAsk.map(async (lane) => { homeFaces.set(lane, await readFace(lane)); }),
  ]);
  /* EVERY FACE OF A SEATED LANE READ THIS SWEEP serves the leave rule, the renames and the rehome alike. */
  for (const [lane, read] of homeFaces) if (!faces.has(lane)) faces.set(lane, read);
  for (const [lane, read] of faces) {
    if (read.kind !== 'face') continue;
    if (read.face.formerly) renameSeen.add(lane); else renameSeen.delete(lane);
    if (registered.has(lane)) renameAsked.set(lane, now);
  }
  /* PLANNED AGAINST THE STORE AS IT IS NOW, not as it was when the reads went out: a seat he added or deleted while
   * they were in the air is in the plan's evidence, and a lane whose start began meanwhile is that start's. */
  const s = useStore.getState();
  /* THE CARDS ARE READ ONLY WHEN THEY CAN DECIDE SOMETHING: for a lane the left out list holds. With no list yet, or
   * an empty one, a faceless lane is adopted anyway, card or not (rule 12). And then only when what the waiting
   * list reads has moved since the last read ({@link cardLanesNow}). */
  const listed = (s.laneAdopt ?? NO_ADOPT_RECORD).leftOut;
  const cards = listed !== null && listed.length > 0 ? cardLanesNow(s) : NO_DECISIONS;
  const plan = planLaneAdopt(evidence(s, rows, faces, cards, markers));
  /* A STORED NAME THAT STILL READS THE OLD ADDRESS FOLLOWS THE RENAME (rule 18), in the same act as the adopt. */
  const names = renameNameFixes(s.projects, plan.record);
  if (plan.adopt.length > 0 || plan.archive.length > 0 || plan.restore.length > 0 || names.length > 0) {
    /* ONLY THE FLAG MOVES for a lane that left or came back: the store's hold writes no archived marker and starts
     * no lane, which is right both ways, because the lane is already gone, or came back by itself. */
    s.holdRegisteredLanes({
      adopt: plan.adopt.map(({ projectId, agent }) => ({ projectId, agent })),
      archive: plan.archive.map((move) => move.agentId),
      restore: plan.restore.map((move) => move.agentId),
      names,
    });
    for (const { agentId, from, to } of names) {
      noteBoot(agentId, `lane adopt: seat named ${from}, its lane's old address, is named ${to} after the rename`);
    }
    const after = useStore.getState();
    for (const { lane, agentId } of plan.archive) {
      noteBoot(agentId, `lane adopt: registry lane ${lane} left the registry, so its seat is archived here`);
    }
    for (const { lane, agentId } of plan.restore) {
      noteBoot(agentId, `lane adopt: registry lane ${lane} is back in the registry, so its seat is restored here`);
    }
    for (const { projectId, agent, image } of plan.adopt) {
      const landed = after.projects.find((p) => p.id === projectId)?.agents.some((a) => a.id === agent.id) ?? false;
      if (!landed) continue;
      if (image) after.setImage(`agent:${agent.id}`, image);
      noteBoot(agent.id, `lane adopt: registry lane ${agent.workspace} added to ${projectId}`);
    }
  }
  if (plan.mass?.say) noteBoot(LANE_ADOPT_JOURNAL, massLeaveLine(plan.mass.lanes));
  if (plan.record !== s.laneAdopt) useStore.getState().setLaneAdopt(plan.record);
  /* A SEAT ADOPTED INTO THE FALLBACK MOVES ONCE TO THE PROJECT ITS FACE NOW NAMES (rule 14), and a renamed seat takes
   * its face's project (rule 15), through the store's own "Move to project" act, planned against the store as it is after the adopt. Only a move that landed is recorded. */
  if (faces.size > 0) {
    const now2 = useStore.getState();
    const home = planRehome({ projects: now2.projects, record: now2.laneAdopt ?? NO_ADOPT_RECORD, faces });
    const moved: string[] = [];
    /* A renamed seat found already where its face says is recorded as placed; a moved one only once it landed. */
    const placed: Array<readonly [string, string]> = home.settled.map(({ lane, project }) => [lane, project] as const);
    for (const move of home.moves) {
      now2.moveAgentToProject(move.agentId, move.to);
      const landed = useStore.getState().projects.find((p) => p.id === move.to)?.agents.some((a) => a.id === move.agentId);
      if (!landed) continue;
      if (move.rename) placed.push([move.lane, move.to]);
      else moved.push(move.lane);
      noteBoot(move.agentId, move.rename
        ? `lane adopt: renamed lane ${move.lane} moved from ${move.from} to ${move.to}, the project its face names`
        : `lane adopt: registry lane ${move.lane} moved from ${move.from} to ${move.to}, the project its face names`);
    }
    if (moved.length > 0 || placed.length > 0) {
      const held = useStore.getState().laneAdopt ?? NO_ADOPT_RECORD;
      const next = withRenameHomes(withRehomed(held, moved), placed);
      if (next !== held) useStore.getState().setLaneAdopt(next);
    }
  }
  return plan;
}

/** For the tests: forget when each left out lane was last asked. */
export function resetLaneAdoptForTest(): void {
  leftOutAsked.clear();
  markerSeen.clear();
  rehomeAsked.clear();
  coveredAsked.clear();
  coveredMissing.clear();
  renameAsked.clear();
  renameSeen.clear();
  cardsMemo = null;
}

/** How long one adopt sweep may stay unsettled before it is let go so the next tick can run. */
export const LANE_ADOPT_LET_GO_MS = 120_000;

/** The one line the boot journal gets when a sweep is let go for time. */
export const LANE_ADOPT_LET_GO_LINE = 'lane adopt: a sweep took over 2 minutes and was let go';



export function letGoAfter(sweep: () => Promise<unknown>, ms: number = LANE_ADOPT_LET_GO_MS): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      noteBoot(LANE_ADOPT_JOURNAL, LANE_ADOPT_LET_GO_LINE);
      resolve();
    }, ms);
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    let pending: Promise<unknown>;
    try { pending = sweep(); } catch { finish(); return; }
    pending.then(finish, finish);
  });
}

/**
 * Keep the rail holding every lane the registry gains, for the life of the window: a sweep at start, on every
 * return to the window, and every {@link LANE_ADOPT_TICK_MS} while it is in front. A no op in the browser harness,
 * in the public edition and on the hub's own DMUX, the agent instance; the hub's press copy, an agent instance with
 * a press answers root, sweeps (see WHERE IT RUNS above).
 */
export function startLaneAdopt(
  o: { agentInstance?: () => Promise<boolean>; sweep?: () => Promise<unknown> } = {},
): () => void {
  if (!isTauri() || isPublicEdition()) return () => undefined;
  let stopped = false;
  let stop: () => void = () => undefined;
  void (o.agentInstance ?? isAgentInstance)().then((agent) => {
    if (stopped) return;
    /* AN AGENT INSTANCE ASKS AT EVERY SWEEP, because the press root lands with the copy's first answers listing,
     * after the instance was asked. With no root it reads nothing, so the hub's own DMUX pays one check a sweep. */
    let lastIssued = 0;
    stop = sweepCadence({
      every: LANE_ADOPT_TICK_MS,
      run: () => {
        lastIssued = Date.now();
        return agent && !holdsPressAnswersRoot() ? undefined : letGoAfter(o.sweep ?? sweepLaneAdopt);
      },
      /* Plain Date.now and setInterval underneath: nothing newer than Safari 16. */
      owedWhileHidden: () => !agent && Date.now() - lastIssued >= LANE_ADOPT_HIDDEN_EVERY_MS,
    });
  });
  return () => {
    stopped = true;
    stop();
  };
}
