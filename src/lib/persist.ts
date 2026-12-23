import { isThemeId } from './themes';



import { emit, listen } from '@tauri-apps/api/event';
import { homeDir } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  remove,
  rename,
  stat,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs';
import {
  MAX_PANES,
  documentKey,
  mkPane,
  mkTabId,
  sameLaneOrigin,
  type Agent,
  type ChatWorkspace,
  type DocSourceBase,
  type ReadableLocation,
  type Layout,
  type Machine,
  type PaneKind,
  type Project,
  type Session,
  type Tab,
  AUTONOMY_VALUES,
  type Autonomy,
} from '../types/estate';
import { isSurfaceKind, type ProjectSurfaceKind } from '../types/surfaces';
import {
  AGENT_KEYS,
  ANSWERS_FORMAT,
  ESTATE_VERSION,
  NOTHING_CARRIED,
  PROJECT_KEYS,
  TOP_KEYS,
  savedProject,
  savedSession,
  unknownKeys,
  type Carried,
  type SavedEstate,
} from './persistence/estateContract';
import {
  ESTATE_HOUSE_VALUE, ESTATE_IMAGE_KEY, LANE_PRESETS_CLEARED_KEY, estateHouseDue, isPreset, sweepLanePresets,
} from '../components/avatar/glyphs';
import { CLIENT_LOGOS_CLEARED_KEY, sweepClientLogos } from '../components/avatar/glyphSet';
import { openEveryLaneOnChat, restoreNavigation, useStore, type State } from '../store/useStore';
import { useSurfaceStore } from '../store/useSurfaceStore';
import { readLaneOrigin } from './persistence/laneOrigin';
import { flushChatFiles } from './persistence/chatFiles';
import { flushTaskFiles } from './persistence/taskFiles';
import { flushActivityFiles } from './persistence/activityFiles';
import { decodeMarks, encodeCleared, encodeRead, type AnswerMarks } from './answers';
import { readRailKeys, reconcileRail } from './railFolders';
import { cleanPins, readPinnedLanes } from './railPins';
import { readSnoozes } from './inboxSnooze';
import { readNoteMarks } from './noteMarkFollow';
import { readQuiet } from './laneQuiet';
import { readQuietProjects } from './projectQuiet';
import { readBuildCommit } from './whatsNew/whatsNew';
import { readLaneAdoptRecord, savedLaneAdopt } from './laneAdoptRecord';
import { readDocPlaces, savedDocPlaces } from './docPlace';
import { readSavedPlaces, savedSavedPlaces } from './savedPlaces';
import { readBrowserPages, savedBrowserPages } from './browserPagesSaved';
import { alignBrowserRecords, moveHeldWebPanes, readBrowserTabs, savedBrowserTabs, type TabListRead } from './browserTabsSaved';
import { allBrowserTabs, restoreBrowserTabs, subscribeBrowserTabs } from './browserTabs';
import { readRequestPictures } from './requestPictureRecord';
import { readLaneKept, savedLaneKept } from './laneSaved';
import { failureText, reportFailure, retractFailure, type OperatorFailure } from './alert';
import { isTauri } from './pty';
import { canonicalHost } from './lanes';
import { validPrefix } from './projectPrefix';
import { ESTATE_BUILD, isPublicEdition } from './edition';
import { useOnboardingStore } from '../store/onboardingStore';
import { isWebUrl } from './openTarget';
import { INBOX_SOUND_NAMES, type InboxSoundName } from './inboxSoundNames';

export { NOTHING_CARRIED } from './persistence/estateContract';
export type { Carried, SavedProjectExtensions } from './persistence/estateContract';

const FILE = 'estate.json';
/**
 * The sibling a save is built in before it becomes the estate.
 *
 * Named next to the file it will become, in the same directory, on the same
 * volume - a rename is only atomic within one filesystem, and a temp directory
 * elsewhere would turn the swap back into a copy. Deliberately NOT hidden and
 * deliberately not random: if a save is interrupted between the write and the
 * rename, the operator is left with one obvious leftover beside their estate
 * rather than a growing litter of unexplained dotfiles, and the next save
 * overwrites it.
 */
const TMP_FILE = 'estate.json.tmp';
const LS_KEY = 'dmux.estate';
/** Long enough that a drag across the terminal-scale range writes once. */
const DEBOUNCE_MS = 600;

/**
 * Native → webview: "this process is ending; put the estate on disk now."
 *
 * The contract with `src-tauri/src/app.rs`. macOS ⌘Q and a plain `TERM` both
 * end the process without raising the per-window close-requested event, so the
 * webview cannot see them coming; the native side can. It emits this, waits a
 * BOUNDED time for {@link EVENT_FLUSHED} carrying the same token back, and then
 * exits whether or not the reply came. Nothing here may block a quit forever:
 * an app that will not close is a worse defect than a lost trailing change, and
 * a save interrupted anyway now costs the change and never the file, because
 * the file is replaced by rename and never written in place.
 */
export const EVENT_FLUSH = 'dmux://flush-persistence';
/**
 * Webview → native: "the estate is on disk; you may exit."
 *
 * Echoes the request's `token` so a slow reply to an earlier request can never
 * release a later quit, and names this page's `window` label. Every page hears
 * the request and answers it, but only main owns estate.json: a detached chat
 * window writes no estate, so it can answer before main has saved. The native
 * side waits for main's reply (`OWNER_WINDOW` in src-tauri/src/shutdown.rs,
 * task 67, 25 Oct 2026) and reads the others without ending the wait on them.
 */
export const EVENT_FLUSHED = 'dmux://persistence-flushed';

/** The reply to {@link EVENT_FLUSH}: the request's token and this page's window label. A page that cannot read its
 *  label names none, and the native side takes that reply as it always did. */
function flushedReply(token: unknown): { token: unknown; window?: string } {
  try {
    const label: unknown = getCurrentWindow().label;
    if (typeof label === 'string' && label) return { token, window: label };
  } catch { /* No window to name. */ }
  return { token };
}

/* ---------- on-disk shape ----------
 *
 * The shape itself, the version, the keys this build claims and the
 * projections that emit a project, a seat and a session row all live in
 * `persistence/estateContract.ts`. They used to be spread between this file
 * and a second exported copy in `types/estate.ts` that nothing imported and
 * that had fallen five fields behind the truth. What stays here is everything
 * that DECIDES rather than declares: the reader's per field gates, the atomic
 * save, and the rebase against a second writer.
 */

/* ---------- paths ---------- */

/** The handoff pins this location by name; it is where the estate is expected
 *  to be found by a human with a text editor, not an implementation detail. */
async function baseDir(): Promise<string> {
  const home = (await homeDir()).replace(/\/+$/, '');
  return `${home}/Library/Application Support/DMUX`;
}

async function ensureDir(dir: string): Promise<void> {
  if (!(await exists(dir))) await mkdir(dir, { recursive: true });
}

/** Everything DMUX owns as a file lives here, and nothing outside it is ever
 *  written or deleted. The one directory both adoption and cleanup trust. */
export async function imagesDir(): Promise<string> {
  return `${await baseDir()}/images`;
}

/** Keys a surface uses before it has an id of its own - a dialog holding an
 *  avatar for a seat that does not exist yet. Must match the dialogs. */
const STAGE_PREFIX = 'staged:';

/**
 * Staged files written in THIS run and not yet adopted, each against the
 * staging key that owns it.
 *
 * Session-scoped on purpose: a staged file left by a previous run is an orphan,
 * and the first sweep of the next run is exactly where it should go.
 *
 * Keyed rather than a flat set because the hold has to be releasable by whoever
 * took it. A dialog that is cancelled, or that takes a second image over the
 * first, is no longer holding the file it staged, and a hold nothing can drop
 * is a hold that lasts the whole run - which is exactly how cancelled artwork
 * used to survive every sweep until the app was next restarted.
 */
const staged = new Map<string, string>();

/**
 * Drop the hold `key` has on whatever it staged, so the next fenced prune may
 * take it. Only that key's file: another dialog's staged image, and every file
 * the estate points at, are untouched.
 */
export function releaseStagedImages(key: string): void {
  for (const [path, owner] of staged) if (owner === key) staged.delete(path);
}

/**
 * A staging key that belongs to exactly one dialog opening.
 *
 * `base` names the SHAPE of the hold, a seat's avatar or a project's logo, and
 * the generation appended here makes it this OPENING's alone. The four estate
 * dialogs used to stage under one fixed key per shape, and Add agent and Edit
 * agent shared even that: two openings of the same shape wrote into a single
 * hold, so a drop still settling from the first opening landed its file on the
 * second's, and a release from either dropped the other's file out from under
 * it. A key minted per open is owned by one opening, so a completion that
 * arrives after its opening is gone can see its key is no longer the live one
 * and let its file go rather than attach it to whatever opened next.
 *
 * The generation only has to be unique within the run, which a monotonic
 * counter gives for free: the map is session-scoped and cleared by the next
 * launch, so a key never has to outlive a restart or collide with one that did.
 * The `#` before it keeps the slug readable and stays inside `STAGE_PREFIX`, so
 * the sweep still knows a staged file when it sees one.
 */
let stageGeneration = 0;
export function nextStageKey(base: string): string {
  stageGeneration += 1;
  return `${base}#${stageGeneration}`;
}

/** The key, as a filename fragment: greppable next to the estate.json that
 *  points into it, and stable for the life of the key. */
function managedSlug(key: string): string {
  return key.replace(/[^a-zA-Z0-9]+/g, '-');
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(bytes: Uint8Array, seed: number): number {
  let h = seed;
  for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i], FNV_PRIME);
  return h >>> 0;
}

/**
 * A short digest of the bytes, used to name the file they are written to.
 *
 * NOT a cryptographic hash and not asked to be one: its whole job is that
 * DIFFERENT pixels get a DIFFERENT filename. A managed name that was a pure
 * function of key and extension meant a PNG replaced by another PNG kept its
 * path - so the store saw no new value, the `<img>` kept the same asset URL,
 * and WebKit went on serving the pixels it had already cached. The operator
 * saw the old picture until the app was restarted.
 *
 * Two FNV-1a passes from different offsets, plus the length, make 64 bits;
 * `Math.imul` keeps both in 32-bit integer arithmetic so a 2 MiB image costs
 * a couple of passes and no allocation. Content-addressed rather than a
 * cache-busting query string on purpose: this value is PERSISTED, and
 * `estate.json` holds a filesystem path, never a URL with a `?v=` on it.
 */
export function contentTag(bytes: Uint8Array): string {
  const lo = fnv1a(bytes, FNV_OFFSET);
  const hi = (fnv1a(bytes, 0x0f5d3ac1) ^ bytes.length) >>> 0;
  return `${hi.toString(16).padStart(8, '0')}${lo.toString(16).padStart(8, '0')}`;
}

/** One file per image key AND per set of bytes: named after the key so the
 *  directory reads like the estate, tagged with the content so a replacement
 *  is a different file rather than the same file with new insides. */
export function managedName(key: string, ext: string, tag: string): string {
  return `${managedSlug(key)}-${tag}.${ext}`;
}

/** True when `path` is already this key's managed copy - the name DMUX itself
 *  would have written. Cheap on purpose: the persistence loop asks this on
 *  every write, and re-reading every avatar to re-derive its tag would put a
 *  file read behind every keystroke that touches the estate. */
export function isManagedName(name: string, key: string, ext: string): boolean {
  return new RegExp(`^${managedSlug(key)}-[0-9a-f]{16}\\.${ext}$`).test(name);
}

/* ---------- reading ---------- */

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function rec(v: unknown): Record<string, unknown> {
  return isPlainObject(v) ? v : {};
}

/** What the top level of the file actually is, for the card the operator reads.
 *  "it is a list" is an answer they can act on; "invalid" is not. */
function shapeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  switch (typeof v) {
    case 'object': return 'an object';
    case 'string': return 'a string';
    case 'number': return 'a number';
    case 'boolean': return 'a boolean';
    default: return typeof v;
  }
}

/* The keys this build claims, and the ones it does not, are the contract
 * owner's: see `persistence/estateContract.ts`. They are re-exported below
 * because the estate's unknown-key handling is part of this module's published
 * surface and was before the contract had a home of its own.
 */


function readAgent(v: unknown): Agent | null {
  const a = rec(v);
  const id = str(a.id);
  const workspace = str(a.workspace);
  // Without an id there is nothing to key a session, an image or a status on;
  // without a workspace there is no seat to attach. Either one missing means
  // this is not an agent, whatever else the object carries.
  if (!id || !workspace) return null;
  const runtime = a.runtime === 'Codex' || (ESTATE_BUILD && a.runtime === 'Antigravity') || a.runtime === 'Shell' ? a.runtime : 'Claude Code';
  return {
    id,
    name: str(a.name, id),
    title: str(a.title),
    workspace,
    runtime,
    model: str(a.model),
    // Never read from the file. The PTY watcher overwrites this before the
    // first dot is painted.
    status: 'offline',
    desc: str(a.desc),
    tabs: Array.isArray(a.tabs) ? a.tabs.filter((t): t is string => typeof t === 'string') : [],
    // Presentation only, written only while true. The owning project remains
    // the seat's origin, so no second project id can drift away from it.
    ...(a.archived === true ? { archived: true } : {}),
    // Absent, blank or mangled all mean the same thing: this seat has never
    // been given a line of its own, so it gets the default. A launch line is
    // the one field here that RUNS, so it is taken only when it is a real
    // string with something in it.
    ...(typeof a.launch === 'string' && a.launch.trim() ? { launch: a.launch.trim() } : {}),
    /* WHERE THE LANE CAME FROM, decoded into the one value the model carries.
     *
     * The file still spells it flat, as `owned` with the three identity members
     * and the boot home beside it, and it always will: this build's estate.json
     * opens in the build before it. `persistence/laneOrigin.ts` is the only
     * decoder and the only encoder, and it holds the gates that used to sit
     * here, unchanged in what they refuse. What changed is where a refusal
     * lands: a mangled member fails the WHOLE identity rather than two thirds of
     * it, because the model has no way to spell two thirds and never had a
     * reader that would act on one. Both readings reach the destroy boundary as
     * ADOPTED, which is round 3's rule and is what a seat written before any of
     * these fields existed already gets. */
    origin: readLaneOrigin(a),
    /* The host-confirmed lane directory. Blank or mangled means unknown, so a
     * terminal cannot turn it into a guessed base. It is independent of
     * ownership because a create over an existing registry row still returns
     * the directory of the tmux session it just started. */
    ...(typeof a.laneCwd === 'string' && a.laneCwd.trim() ? { laneCwd: a.laneCwd.trim() } : {}),
    /* THE PUBLIC EDITION'S TWO AGENT FIELDS (onboarding PLAN.md, A10). Only a
     * nonblank seat name and only the three autonomy words are read; anything
     * else reads as ABSENT, which is what every estate agent is. */
    ...(typeof a.seat === 'string' && a.seat.trim() ? { seat: a.seat.trim() } : {}),
    ...(isAutonomy(a.autonomy) ? { autonomy: a.autonomy } : {}),
  };
}

function isAutonomy(value: unknown): value is Autonomy {
  return typeof value === 'string' && (AUTONOMY_VALUES as readonly string[]).includes(value);
}



export function readMachines(v: unknown): Machine[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: Machine[] = [];
  for (const entry of v) {
    const m = rec(entry);
    const id = str(m.id).trim();
    const host = str(m.host).trim();
    if (!id || !host || seen.has(id)) continue;
    if (m.runtime !== 'dmux' && m.runtime !== 'estate') continue;
    seen.add(id);
    out.push({ id, label: str(m.label, id), host, runtime: m.runtime, addedAt: str(m.addedAt) });
  }
  return out;
}

function readProject(v: unknown): Project | null {
  const p = rec(v);
  const id = str(p.id);
  if (!id) return null;
  const agents = Array.isArray(p.agents)
    ? p.agents.map(readAgent).filter((a): a is Agent => a !== null)
    : [];
  return {
    id,
    name: str(p.name, id),
    path: str(p.path),
    branch: str(p.branch),
    ...(p.brand === true ? { brand: true } : {}),
    // Yours or a client's: only the two words; anything else reads as absent.
    ...(p.kind === 'own' || p.kind === 'client' ? { kind: p.kind } : {}),
    

    ...(typeof p.host === 'string' && canonicalHost(p.host) ? { host: p.host } : {}),
    // The project's directory ON THAT HOST, when it is not the same string as
    // `path`. Absent means the same, which is true for every project written
    // before the field existed. Read `Project.hostPath` for what one field
    // playing both parts cost (R14-P1-3).
    ...(typeof p.hostPath === 'string' && p.hostPath.trim() ? { hostPath: p.hostPath.trim() } : {}),
    /* THE PROJECT PREFIX, only in the exact shape this app writes: two to
     * eight lowercase letters or digits. Anything else reads as ABSENT, which
     * is DERIVED from the name at read time, the same answer every project
     * written before the field existed gets. See `Project.prefix`. */
    ...(validPrefix(p.prefix) ? { prefix: p.prefix } : {}),
    

    ...(p.transport === 'ssh' ? { transport: 'ssh' as const } : {}),
    

    ...(p.archived === true ? { archived: true } : {}),
    /* WHEN HE LAST PRESSED ARCHIVE OR UNARCHIVE, as an earlier build saved it:
     * kept and written back so the file round trips, though this build records
     * no press. Only a finite positive number says so. */
    ...(typeof p.archivePressAt === 'number' && Number.isFinite(p.archivePressAt) && p.archivePressAt > 0
      ? { archivePressAt: p.archivePressAt }
      : {}),
    ...readChatWorkspace(p.chat),
    agents,
  };
}



function readChatWorkspace(value: unknown): { chat?: ChatWorkspace } {
  if (!isPlainObject(value)) return {};
  const cwd = typeof value.cwd === 'string' ? value.cwd.trim() : '';
  if (!cwd) return {};
  const host = typeof value.host === 'string' && canonicalHost(value.host) ? value.host : '';
  return { chat: { host, cwd } };
}

/** The layout a restored pane count can actually be rendered in.
 *
 *  There are four layouts and no more, so the pane count decides the shape and
 *  the file only gets a say where two panes leave a real choice of axis. A file
 *  claiming `tri` with one pane, or `single` with three, would otherwise put the
 *  grid in a state the splitter can never produce. Two panes with a mangled or
 *  absent layout land on `h`, the same side-by-side shape a first split-right
 *  makes and the one `closePane` demotes a tri-pane back to. */
function readLayout(count: number, v: unknown): Layout {
  if (count >= 3) return 'tri';
  if (count <= 1) return 'single';
  return v === 'v' ? 'v' : 'h';
}

/** The only reader of the estate's flat document fields. Host presence, not
 *  host truth, decides whether the location is remote.
 *
 *  READABLE, never unknown: the wire carries a path and a host, which is a
 *  settled answer, and a pane holds nothing else. A guess is acted on before a
 *  pane is ever pointed at a file. */
export function readDocumentLocation(v: unknown): ReadableLocation | undefined {
  const pane = rec(v);
  const path = typeof pane.source === 'string' ? pane.source : '';
  if (!path) return undefined;
  if (typeof pane.sourceHost !== 'string') return { kind: 'local', path };
  const rawBase = rec(pane.sourceBase);
  const from = rawBase.from === 'terminal working directory'
    || rawBase.from === 'document directory'
    || rawBase.from === 'answer note convention'
    ? rawBase.from
    : null;
  const base: DocSourceBase | undefined = from && typeof rawBase.path === 'string'
    ? { path: rawBase.path, from }
    : undefined;
  return {
    kind: 'remote',
    host: pane.sourceHost,
    path,
    ...(base ? { base } : {}),
  };
}

/** A saved pane that says nothing of what it is: no terminal target this build
 *  can spawn, no document and no web address. See readSession. */
function isBarePane(v: unknown): boolean {
  const rp = rec(v);
  const target = rp.terminalTarget === 'mac' || rp.terminalTarget === 'estate' || rp.terminalTarget === 'lane';
  const url = typeof rp.url === 'string' && isWebUrl(rp.url);
  return !target && !readDocumentLocation(rp) && !url;
}

function readSession(v: unknown): Session | null {
  const s = rec(v);
  if (!Array.isArray(s.tabs)) return null;
  const tabs: Tab[] = s.tabs.map((raw) => {
    const t = rec(raw);
    // MAX_PANES is an invariant of the grid, not a rule of the split action:
    // a hand-edited or corrupt estate carrying a fourth pane must lose the
    // extras here, or it restores panes into a layout that cannot show them.
    

    const rawPanes = Array.isArray(t.panes)
      ? t.panes.filter((rawPane, i) => i === 0 || !isBarePane(rawPane))
      : [];
    const panes = (rawPanes.length
      ? rawPanes.map((rawPane, i) => {
        const rp = rec(rawPane);
        const location = readDocumentLocation(rp);
        /* Only a target this build can spawn survives the read: a mangled
         * word restores the default, which is the lane, exactly as a file
         * written before the field existed does. */
        const target = rp.terminalTarget === 'mac' || rp.terminalTarget === 'estate' || rp.terminalTarget === 'lane'
          ? rp.terminalTarget
          : undefined;
        /* A BROWSER TAB is a pane with a web address and no document. Only an
         * http or https address survives the read, so a hand edited row can
         * never make a tab of something else. */
        const url = !location && typeof rp.url === 'string' && isWebUrl(rp.url) ? rp.url.trim() : undefined;
        const kind: PaneKind = location ? 'doc' : url ? 'web' : 'terminal';
        /* ITS PROJECT'S BROWSER survives only as a string shaped like a project
         * id (what dmux_webtab::store_for accepts); anything else is dropped,
         * which means General, never an open that Rust would refuse. */
        const browserProject = url && typeof rp.browserProject === 'string'
          && /^[a-z0-9_-]{1,64}$/.test(rp.browserProject) ? rp.browserProject : undefined;
        return {
          ...mkPane(str(rp.label, `PANE ${i + 1}`), kind, target),
          ...(location ? { location } : {}),
          ...(url ? { url } : {}),
          ...(browserProject ? { browserProject } : {}),
        };
      })
      : [mkPane('MAIN')]
    ).slice(0, MAX_PANES);
    const layout = readLayout(panes.length, t.layout);
    const focus = typeof t.focus === 'number' ? Math.min(Math.max(0, Math.trunc(t.focus)), panes.length - 1) : 0;
    /* A FRESH IDENTITY FOR EVERY RESTORED TAB. The id is runtime, like a pane's:
     * nothing writes it and nothing reads it off the file, so a tab restored
     * from disk is a new tab as far as anything holding an identity is
     * concerned, which is the honest answer after a relaunch. */
    /* A DOCUMENT TAB comes back as one, pinned or not, only when it still
     * holds a document: a hand edited row with no source is an ordinary tab. */
    const doc = rec(t.docTab);
    const docTab = typeof t.docTab === 'object' && t.docTab !== null && panes.some((p) => p.location || p.url)
      ? { docTab: { pinned: doc.pinned === true } }
      : {};
    return { id: mkTabId(), label: str(t.label, 'Shell'), layout, focus, panes, ...docTab };
  });
  if (!tabs.length) return null;
  const active = typeof s.active === 'number'
    ? Math.min(Math.max(0, Math.trunc(s.active)), tabs.length - 1)
    : 0;
  return { active, tabs };
}

function readStrings(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, value] of Object.entries(rec(v))) if (typeof value === 'string') out[k] = value;
  return out;
}

function readTimes(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, value] of Object.entries(rec(v))) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) out[k] = value;
  }
  return out;
}

function readLaneShow(v: unknown): Record<string, 'always' | 'hidden'> {
  const out: Record<string, 'always' | 'hidden'> = {};
  for (const [k, value] of Object.entries(rec(v))) if (value === 'always' || value === 'hidden') out[k] = value;
  return out;
}

function readBooleans(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, value] of Object.entries(rec(v))) if (value === true) out[k] = true;
  return out;
}

/** Per project surface preferences, on `collapsed`'s own terms: only a value
 *  that is one of the surface kinds is kept, so a mangled entry costs that one
 *  preference and reads as the agent surface, never the read. */
function readSurfaceKinds(v: unknown): Record<string, ProjectSurfaceKind> {
  const out: Record<string, ProjectSurfaceKind> = {};
  for (const [k, value] of Object.entries(rec(v))) if (isSurfaceKind(value)) out[k] = value;
  return out;
}

/**
 * Why a file this app could parse still cannot be used.
 *
 * `json` is a syntax error - the case that already worked. `shape` is a file
 * that is valid JSON and is not this app's estate. `newer` is the one that
 * frightened Round 9 most: an estate written by a LATER DMUX, which the old
 * reader loaded as if it were version 1 and then wrote back as version 1, with
 * every field the newer build had added deleted in the process.
 */
export type UnusableWhy = 'json' | 'shape' | 'newer';

export type EstateParse =
  | {
      ok: true;
      patch: Partial<State>;
      carried: Carried;
      /** Per project surface preferences, for `useSurfaceStore`. Not part of
       *  `patch` because they live in the surface store, not in `State`. */
      surfaces: Record<string, ProjectSurfaceKind>;
      /** The machines list, for the onboarding store. Empty in every estate
       *  written before the field existed. */
      machines: Machine[];
      /** Does the file carry the mark that the one time switch of The Estate's tile to the house has been judged
       *  (`estateHouseDefaulted`, exactly true)? Not part of `patch` because the store keeps no such fact: the start
       *  asks it once (`startPersistence`) and every save writes the mark (`toEstate`). */
      estateHouseDefaulted: boolean;
      /** Each browser's tabs as the file keeps them (lib/browserTabsSaved), and whether the file carries the mark that the
       *  older browser's pages have become tabs (`browserTabsMigrated`, exactly true). Not part of `patch` because the
       *  tabs live in lib/browserTabs, not the store: the start puts them back, once (`startPersistence`). */
      browserTabs: Record<string, TabListRead>;
      browserTabsMigrated: boolean;
    }
  | { ok: false; why: UnusableWhy; reason: string };

const bad = (why: UnusableWhy, reason: string): EstateParse => ({ ok: false, why, reason });

/**
 * Read an estate file, or say precisely why it is not one.
 *
 * **Structure is refused; presentation is normalised.** Those are two different
 * kinds of wrong and Round 9 proved that treating them alike destroys files.
 *
 *  - STRUCTURE - the top-level shape, the version, and every project and agent
 *    entry. If reading the file would drop or invent a project or a seat, this
 *    is not a file this build understands, and the only safe thing it can do is
 *    say so and never write again this run. Silently seeding over it is how a
 *    3-byte `[]`, a 136-byte partial object and a 67 MB version-99 estate were
 *    all replaced by an 8 KB seed.
 *  - PRESENTATION - a theme that is not a register, a focus index past the last
 *    pane, a fourth pane in a three-pane grid. Normalising these cannot lose
 *    anything the operator meant, so they still cost one setting and never the
 *    read.
 *
 * Never throws.
 */
export function readEstateText(text: string): EstateParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad('json', 'not readable JSON');
  }

  if (!isPlainObject(raw)) {
    return bad('shape', `the top level of the file is ${shapeOf(raw)}, not a settings object`);
  }
  const e = raw;

  /* The version gate, before anything is read out of the file.
   *
   * A missing or nonsense version means this is some other JSON that happens to
   * live at the estate's path. A HIGHER version means a newer DMUX wrote it,
   * and this build cannot know what it would be throwing away - so it reads
   * nothing, writes nothing, and says which build to open it with. */
  const version = e.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return bad('shape', 'it has no usable "version", so it is not a SIMUX estate');
  }
  if (version > ESTATE_VERSION) {
    return bad(
      'newer',
      `it is version ${version} and this build of SIMUX writes version ${ESTATE_VERSION}`,
    );
  }

  if (!Array.isArray(e.projects)) {
    return bad('shape', '"projects" is missing or is not a list');
  }

  const carried: Carried = { top: unknownKeys(e, TOP_KEYS), projects: {}, agents: {} };
  const projects: Project[] = [];
  for (let i = 0; i < e.projects.length; i += 1) {
    const rawProject = e.projects[i];
    if (!isPlainObject(rawProject)) {
      return bad('shape', `projects[${i}] is ${shapeOf(rawProject)}, not a project`);
    }
    const project = readProject(rawProject);
    if (!project) return bad('shape', `projects[${i}] has no "id"`);
    if (!Array.isArray(rawProject.agents)) {
      return bad('shape', `project "${project.id}" has no "agents" list`);
    }
    // Every agent entry in the file must survive the read. One that does not is
    // a seat the operator can see in their own file and DMUX would delete from
    // it on the next click - R9's `1 project · 0 agents` row, which rewrote a
    // 457-byte estate as a 290-byte empty one.
    if (rawProject.agents.length !== project.agents.length) {
      return bad(
        'shape',
        `project "${project.id}" has an agent without an "id" or a "workspace"`,
      );
    }
    carried.projects[project.id] = unknownKeys(rawProject, PROJECT_KEYS);
    for (const rawAgent of rawProject.agents) {
      const a = rec(rawAgent);
      carried.agents[str(a.id)] = unknownKeys(a, AGENT_KEYS);
    }
    projects.push(project);
  }
  // An empty estate is not an estate, and it is not a first run either: there is
  // a file, and seeding over it would replace whatever the operator has with
  // eight kilobytes of example.
  if (!projects.some((p) => p.agents.length)) {
    return bad('shape', 'no project in it has a usable agent');
  }

  const patch: Partial<State> = { projects };

  // The named choice wins; old estate files keep their Paper or Ink choice.
  if (isThemeId(e.themeId)) patch.themeId = e.themeId;
  else if (e.theme === 'light' || e.theme === 'dark') patch.themeId = e.theme === 'light' ? 'office' : 'ink';
  if (typeof e.matchMac === 'boolean') patch.matchMac = e.matchMac;
  if (isThemeId(e.dayTheme)) patch.dayTheme = e.dayTheme;
  if (isThemeId(e.nightTheme)) patch.nightTheme = e.nightTheme;
  

  if (e.look === 'standard' || e.look === 'studio') patch.look = 'studio';
  // Only a real boolean. Anything else is a mangled field and costs a setting,
  // never the read - the file keeps whatever the store already has.
  if (typeof e.compact === 'boolean') patch.compact = e.compact;
  // Terminal type size, honoured only inside the range the app itself can set.
  // A number outside 11-16, or something that is not a number at all, is not a
  // size this app has any way of showing.
  if (typeof e.terminalScale === 'number'
    && Number.isFinite(e.terminalScale)
    && e.terminalScale >= 11
    && e.terminalScale <= 16) {
    patch.terminalScale = e.terminalScale;
  }
  // Native tooltips, on the same terms as `compact` above: only a real boolean,
  // and a mangled one costs this one preference rather than the read. A file
  // written before this field existed carries no key at all and leaves the
  // store's default of on, which is the app as it has always been.
  if (typeof e.tooltips === 'boolean') patch.tooltips = e.tooltips;
  

  if (e.chatDoor === 'shown' || e.chatDoor === 'hidden') patch.chatDoor = e.chatDoor;
  if (e.composerField === 'open' || e.composerField === 'closed') {
    patch.composerField = e.composerField;
  }
  // The inbox sound switch, on the same terms as `tooltips`: only a real boolean.
  if (typeof e.inboxSound === 'boolean') patch.inboxSound = e.inboxSound;
  // Which approved sound, on the same terms: only a known name, else it is left to the store's clay.
  if (typeof e.inboxSoundPick === 'string' && INBOX_SOUND_NAMES.includes(e.inboxSoundPick as InboxSoundName)) {
    patch.inboxSoundPick = e.inboxSoundPick as InboxSoundName;
  }
  

  if (e.chatDefaulted === true) {
    if (typeof e.simpleMode === 'boolean') patch.simpleMode = e.simpleMode;
  } else {
    patch.simpleMode = true;
  }
  // The build the What's new card was closed on: only a full commit, and a
  // mangled value costs this one setting rather than the read. A file from a
  // run that never closed the card has no key and leaves the default of never.
  const whatsNewShown = readBuildCommit(e.whatsNewShown);
  if (whatsNewShown !== null) patch.whatsNewShown = whatsNewShown;
  // The lanes the adopt sweep keeps off the rail: only a real record, and a mangled list costs that list, never the
  // read. A file with no key leaves the store's default of not recorded yet.
  const laneAdopt = readLaneAdoptRecord(e.laneAdopt);
  if (laneAdopt !== null) patch.laneAdopt = laneAdopt;
  // Where he left each document on a lane's stage (lib/docPlace): a mangled row costs that row, never the read.
  const docPlaces = readDocPlaces(e.docPlaces);
  if (docPlaces.length > 0) patch.docPlaces = docPlaces;
  // The browser's saved places (lib/savedPlaces): a mangled row costs that row, never the read.
  const savedPlaces = readSavedPlaces(e.savedPlaces);
  if (Object.keys(savedPlaces).length > 0) patch.savedPlaces = savedPlaces;
  // Each browser's page (lib/browserPagesSaved, the basics batch): a mangled row costs that row, never the read. Put back
  // in the store only; nothing loads until he opens the browser, and no visit is noted for a page he did not open.
  const browserPages = readBrowserPages(e.browserPages);
  if (Object.keys(browserPages).length > 0) patch.browserPages = browserPages;
  // The pictures a project request set (lib/projectRequests, S4b): only whole rows, no key leaves an empty record.
  const requestPictures = readRequestPictures(e.requestPictures);
  if (requestPictures !== null) patch.requestPictures = requestPictures;
  // Every lane's folder (lib/laneSaved, ask eac10a): a mangled row costs that row, never the read.
  const laneKept = readLaneKept(e.laneKept);
  if (Object.keys(laneKept).length > 0) patch.laneKept = laneKept;
  

  if (typeof e.archiveOpen === 'boolean') patch.archiveOpen = e.archiveOpen;
  patch.collapsed = readBooleans(e.collapsed);
  /* ONLY THE LANES HE USES (lib/laneUse.ts), on `collapsed`'s own terms: an entry that is not a real time, or not one
   * of the two choices, costs that one entry and reads as no record and no choice, which hides nothing it should
   * not. A file written before this build carries none of the three and reads as a record not yet started. */
  patch.laneUse = readTimes(e.laneUse);
  patch.laneShow = readLaneShow(e.laneShow);
  /* FOLDERS ON THE LEFT SIDE (lib/railFolders.ts): read beside the projects and cleaned against them by the rule that
   * keeps nothing lost, so a file written by an older app that added or moved a project reads whole. A file with no key
   * reads as no folder, which is the rail as it was. */
  {
    const kept = reconcileRail(patch.projects ?? [], readRailKeys(e.folders, e.railOrder));
    patch.folders = kept.folders;
    patch.railOrder = kept.railOrder;
  }
  /* PIN A LANE (lib/railPins.ts), on the folders' own terms: read beside the projects and cleaned against them, so a pin
   * naming a lane the file no longer holds is skipped, and a mangled value costs the value, never the read. A file with
   * no key reads as no pin, which is the rail as it was. */
  patch.pinnedLanes = cleanPins(patch.projects ?? [], readPinnedLanes(e.pinnedLanes));
  if (typeof e.laneUseSince === 'number' && Number.isFinite(e.laneUseSince) && e.laneUseSince > 0) {
    patch.laneUseSince = e.laneUseSince;
  }
  

  const answersRead = readBooleans(e.answersRead);
  

  const answersCleared = !Object.prototype.hasOwnProperty.call(e, 'answersFormat')
    && !Object.prototype.hasOwnProperty.call(e, 'answersCleared')
    ? { ...answersRead }
    : readBooleans(e.answersCleared);
  /* THE FILE STAYS TWO MAPS, THE STORE HOLDS ONE. The wire keeps `answersRead`
   * and `answersCleared` for the round trip's own tests and for older builds;
   * this decodes them into the single disposition the store keeps, and every
   * legacy seed above has already run against the two boolean maps `decodeMarks`
   * is handed. Cleared wins in the decode, which is where a file that carried
   * `cleared` without `read` for some id is finally made coherent instead of
   * hydrated into a contradiction the store cannot otherwise reach. */
  patch.answerDispositions = decodeMarks(answersRead, answersCleared);
  /* THE CLEARED FAULTS, on `collapsed`'s own terms and through its own reader:
   * only a real `true` is a mark, so a mangled entry reads as NOT CLEARED. That
   * direction is the safe one here for the same reason it is safe above: a
   * refusal wrongly shown costs him a glance, a refusal wrongly hidden is a
   * message the estate could not show him and this app then did not either. */
  patch.answerFaultsCleared = readBooleans(e.answersFaults);
  /* THE SNOOZES, read entry by entry: a mangled one costs that one snooze and
   * its note is simply on the list again, which is the safe direction for the
   * same reason the marks above are. */
  patch.answerSnoozes = readSnoozes(e.answersSnoozed);
  /* THE MARKS BY NOTE (lib/noteMarkFollow, fix A): an entry this cannot read costs only itself. */
  patch.answerNoteMarks = readNoteMarks(e.answersNoteMarks);
  /* THE QUIET LANES (lib/laneQuiet): an entry whose hour ended while the app was shut is read as spent at the next move
   * of the clock; an unreadable one costs that lane's quiet, the loud direction. */
  patch.lanesQuiet = readQuiet(e.lanesQuiet);
  /* THE QUIET PROJECTS (lib/projectQuiet, ask cea239): a quiet whose morning came while the app was shut is over, and an
   * entry this cannot read costs only that project's quiet, the loud direction. */
  patch.projectsQuiet = readQuietProjects(e.projectsQuiet);
  

  const lanePresets = sweepLanePresets(
    readStrings(e.images),
    isPublicEdition() || Object.prototype.hasOwnProperty.call(e, LANE_PRESETS_CLEARED_KEY),
  );
  

  const clientLogos = sweepClientLogos(
    lanePresets.images,
    isPublicEdition() || Object.prototype.hasOwnProperty.call(e, CLIENT_LOGOS_CLEARED_KEY),
  );
  patch.images = clientLogos.images;
  if (lanePresets.cleared) carried.top[LANE_PRESETS_CLEARED_KEY] = lanePresets.cleared;
  if (clientLogos.cleared) carried.top[CLIENT_LOGOS_CLEARED_KEY] = clientLogos.cleared;

  const sessions: Record<string, Session> = {};
  for (const [id, value] of Object.entries(rec(e.sessions))) {
    const session = readSession(value);
    if (session) sessions[id] = session;
  }
  // A session only means something with a seat behind it, and a seat with no
  // session must get one - the store's actions all assume `sessions[agent]`.
  const live = new Set(projects.flatMap((p) => p.agents.map((a) => a.id)));
  for (const id of Object.keys(sessions)) if (!live.has(id)) delete sessions[id];
  for (const project of projects) {
    for (const agent of project.agents) {
      if (!sessions[agent.id]) {
        const labels = agent.tabs.length ? agent.tabs : ['Shell'];
        sessions[agent.id] = {
          active: 0,
          tabs: labels.map((label) => ({
            id: mkTabId(),
            label,
            layout: 'single' as const,
            focus: 0,
            panes: [mkPane('MAIN')],
          })),
        };
      }
    }
  }
  patch.sessions = sessions;

  /* Which seat the app opens on.
   *
   * The hard rule first: the selection has to land on something that exists in
   * the file we just read, never on the seed's first seat, because the store's
   * actions all index `sessions[agent]` and the projects about to be hydrated
   * are the file's.
   *
   * R12-P2-1 is the second half. This used to be the WHOLE rule, so the app
   * opened on the file's first seat every launch - ten out of ten in round 12,
   * with the tabs, splits, register and avatar of the seat the operator had
   * actually left all returning perfectly around it. The recorded seat is now
   * preferred, and the first-seat rule is what answers when there is nothing
   * trustworthy to prefer: an estate written before this build recorded one, or
   * one naming a seat the operator has since deleted.
   *
   * The pair is restored together. `proj` is the weaker half and falls back to
   * the seat's OWN project - a rail selection pointing at a module that is gone
   * is a cosmetic wrong, and losing the seat over it would not be.
   */
  const remembered = typeof e.agent === 'string'
    ? projects.find((p) => p.agents.some((a) => a.id === e.agent))
    : undefined;
  const first = projects.find((p) => p.agents.length);
  if (remembered && typeof e.agent === 'string') {
    patch.agent = e.agent;
    patch.proj = typeof e.proj === 'string' && projects.some((p) => p.id === e.proj)
      ? e.proj
      : remembered.id;
  } else if (first && first.agents[0]) {
    patch.proj = first.id;
    patch.agent = first.agents[0].id;
  }

  /* THE MARK OF THE ESTATE'S HOUSE, read on `chatDefaulted`'s own terms: only the exact mark counts as the switch
   * having been judged, so a missing key and a mangled one both read as a file that has never been through it. The
   * reader only reports it. The switch itself is one act at the start (`startPersistence`), never a way of reading:
   * this function also reads every save's rebase and every test's file, and none of those may move a picture. */
  const estateHouseDefaulted = e.estateHouseDefaulted === true;

  return {
    ok: true, patch, carried, surfaces: readSurfaceKinds(e.surfaces), machines: readMachines(e.machines),
    estateHouseDefaulted, browserTabs: readBrowserTabs(e.browserTabs), browserTabsMigrated: e.browserTabsMigrated === true,
  };
}

/** Whatever of an estate file is usable, as a store patch, or `null` when the
 *  file is not one this build may write over. {@link readEstateText} says why. */
export function parseEstate(text: string): Partial<State> | null {
  const parsed = readEstateText(text);
  return parsed.ok ? parsed.patch : null;
}

/* ---------- writing ---------- */

/**
 * What the last file this run synced held that this build does not understand.
 *
 * Module state rather than a parameter because it is the fallback copy when
 * the current file cannot be read. Boot supplies the first copy, and each
 * successful save replaces it with unknown keys from the current readable
 * file. A run that started with no file, or on a file it refused, carries
 * nothing until it completes such a save.
 */
let carried: Carried = NOTHING_CARRIED;



let baseline: SavedEstate | null = null;
let projectionCalls = 0;

export function resetEstateProjectionCallsForTest(): void {
  projectionCalls = 0;
}

export function estateProjectionCallsForTest(): number {
  return projectionCalls;
}

function toEstate(s: State): SavedEstate {
  projectionCalls += 1;
  const savedPlaces = savedSavedPlaces(s.savedPlaces);
  const browserPages = savedBrowserPages(s.browserPages);
  /* THE TABS LIVE IN lib/browserTabs, read live here as the surface store's preference is below; each list's shown tab
   * is written at its record's address, the page it is on now. */
  const browserTabs = savedBrowserTabs(allBrowserTabs(), (view) => s.browserPages[view]?.address ?? '');
  const laneKept = savedLaneKept(s.laneKept);
  return {
    // Unknown keys first, so a field this build later learns to write always
    // wins over the copy it used to carry blindly.
    ...carried.top,
    version: ESTATE_VERSION,
    projects: s.projects.map((p) => savedProject(p, carried)),
    proj: s.proj,
    agent: s.agent,
    themeId: s.themeId,
    matchMac: s.matchMac,
    dayTheme: s.dayTheme,
    nightTheme: s.nightTheme,
    look: s.look,
    compact: s.compact,
    terminalScale: s.terminalScale,
    tooltips: s.tooltips,
    chatDoor: s.chatDoor,
    composerField: s.composerField,
    inboxSound: s.inboxSound,
    inboxSoundPick: s.inboxSoundPick,
    simpleMode: s.simpleMode,
    // The mark that the one time step to Chat has run (`readEstateText`): from
    // this save on, the file's `simpleMode` is his own choice and is kept.
    chatDefaulted: true,
    // The mark that the one time switch of The Estate's tile to the house has been judged (`startPersistence`), on
    // the same terms: from this save on the file's picture for The Estate is his own choice and is never switched.
    estateHouseDefaulted: true,
    // The mark that the older browser's pages have become tabs (`startPersistence`, lib/browserTabsSaved), on the same
    // terms: written by every save from this build on, so the move runs once.
    browserTabsMigrated: true,
    // Written only once the card has been closed, so a run that never closed it
    // writes the file it always did.
    ...(s.whatsNewShown === null ? {} : { whatsNewShown: s.whatsNewShown }),
    // Written only once it holds something, so an estate that never swept writes the file it always did.
    ...(savedLaneAdopt(s.laneAdopt) ? { laneAdopt: savedLaneAdopt(s.laneAdopt) } : {}),
    // Written only once he has scrolled a stage document, so an estate that never did writes the file it always did.
    ...(savedDocPlaces(s.docPlaces) ? { docPlaces: savedDocPlaces(s.docPlaces) } : {}),
    // Written only once a browser holds a saved place, so an estate that never saved one writes the file it always did.
    ...(savedPlaces === null ? {} : { savedPlaces }),
    // Written only while a browser holds an address, so an estate that never opened a page writes the file it always did.
    ...(browserPages === null ? {} : { browserPages }),
    // Written only while a browser holds a tab, so an estate with no tab list writes the file it always did.
    ...(browserTabs === null ? {} : { browserTabs }),
    // Written only once a request has set a picture, so an estate that never had one writes the file it always did.
    ...(Object.keys(s.requestPictures).length > 0 ? { requestPictures: s.requestPictures } : {}),
    // Written only while a lane keeps something in its folder, so an estate that never kept a thing writes the file it
    // always did.
    ...(laneKept === null ? {} : { laneKept }),
    collapsed: s.collapsed,
    archiveOpen: s.archiveOpen,
    // Written only while there is a folder, so an estate with none writes the file it always did.
    ...savedRail(s),
    // Written only while a lane is pinned, so an estate with none writes the file it always did.
    ...savedPins(s),
    laneUse: s.laneUse,
    laneShow: s.laneShow,
    laneUseSince: s.laneUseSince,
    answersRead: marksWire(s.answerDispositions).read,
    answersFormat: ANSWERS_FORMAT,
    answersCleared: marksWire(s.answerDispositions).cleared,
    answersFaults: s.answerFaultsCleared,
    answersSnoozed: s.answerSnoozes,
    // Written only once a mark has its note, so an estate with none writes the file it always did.
    ...(Object.keys(s.answerNoteMarks).length > 0 ? { answersNoteMarks: s.answerNoteMarks } : {}),
    lanesQuiet: s.lanesQuiet,
    // Written only while a project is quiet, so an estate with none writes the file it always did.
    ...(Object.keys(s.projectsQuiet).length > 0 ? { projectsQuiet: s.projectsQuiet } : {}),
    // Read live from the surface store: this file's writers snapshot the main
    // store, and the surface preference is the one presentation fact that
    // lives beside it (CHAT_WIRING A2). Same debounce, same file, same rules.
    surfaces: useSurfaceStore.getState().surfaceByProject,
    images: s.images,
    sessions: Object.fromEntries(
      Object.entries(s.sessions).map(([id, session]) => [id, savedSession(session)]),
    ),
    

    ...savedMachines(useOnboardingStore.getState().machines),
  };
}

function savedRail(s: State): { folders?: SavedEstate['folders']; railOrder?: string[] } {
  const clean = reconcileRail(s.projects, { folders: s.folders, railOrder: s.railOrder });
  return clean.folders.length === 0
    ? {}
    : { folders: clean.folders.map((f) => ({ id: f.id, name: f.name, folded: f.folded, projects: [...f.projects] })), railOrder: clean.railOrder };
}

function savedPins(s: State): { pinnedLanes?: string[] } {
  const clean = cleanPins(s.projects, s.pinnedLanes);
  return clean.length === 0 ? {} : { pinnedLanes: [...clean] };
}

function savedMachines(machines: readonly Machine[]): { machines?: Machine[] } {
  return machines.length
    ? { machines: machines.map(({ id, label, host, runtime, addedAt }) => ({ id, label, host, runtime, addedAt })) }
    : {};
}



let marksMemo: { src: AnswerMarks; read: Record<string, boolean>; cleared: Record<string, boolean>; text: string } | null = null;

function marksWire(marks: AnswerMarks): { read: Record<string, boolean>; cleared: Record<string, boolean>; text: string } {
  if (marksMemo && marksMemo.src === marks) return marksMemo;
  const read = encodeRead(marks);
  const cleared = encodeCleared(marks);
  marksMemo = { src: marks, read, cleared, text: JSON.stringify(read) + JSON.stringify(cleared) };
  return marksMemo;
}

/* THE LANE USE STAMPS REACH A SAVE AT MOST ONCE A MINUTE. Every lane click stamps `laneUse` with the clock, which
 * changed the fingerprint and cost a whole save; the fingerprint now reads the map as it stood at the last minute
 * mark, unless a lane is new to it. A quit flush takes the current map (`laneUseForce`), so no stamp is lost. */
const LANE_USE_SAVE_MS = 60_000;
let laneUseGate: { map: State['laneUse']; at: number } | null = null;
let laneUseForce = false;

function gatedLaneUse(current: State['laneUse']): State['laneUse'] {
  const now = Date.now();
  const held = laneUseGate;
  if (held && !laneUseForce && held.map !== current && now - held.at < LANE_USE_SAVE_MS) {
    let sameKeys = true;
    for (const id in current) if (!(id in held.map)) { sameKeys = false; break; }
    if (sameKeys) return held.map;
  }
  if (held && held.map === current) return current;
  laneUseGate = { map: current, at: now };
  return current;
}

/** The slice a write depends on. Everything absent from here is runtime. The marks ride as their cached text, so this
 *  stringifies the core (about 108 KB), not the 1.4 MB of marks. */
function fingerprint(s: State): string {
  const estate = toEstate(s);
  const marks = marksWire(s.answerDispositions);
  return JSON.stringify({ ...estate, answersRead: 0, answersCleared: 0, answersNoteMarks: 0, laneUse: gatedLaneUse(s.laneUse) })
    + marks.text + noteMarksText(s.answerNoteMarks);
}

/** The marks by note as text, cached by identity like {@link marksWire}, so a pass that changed nothing else does not
 *  stringify a map of thousands of entries again (fix A). */
let noteMarksMemo: { src: State['answerNoteMarks']; text: string } | null = null;
function noteMarksText(notes: State['answerNoteMarks']): string {
  if (noteMarksMemo && noteMarksMemo.src === notes) return noteMarksMemo.text;
  noteMarksMemo = { src: notes, text: JSON.stringify(notes) };
  return noteMarksMemo.text;
}

/** Surfaces by value: a setSurface always builds a new map, so identity filters nothing. */
function sameSurfaces(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameSavedAgent(a: Agent, b: Agent): boolean {
  return a === b || (
    a.id === b.id
    && a.name === b.name
    && a.title === b.title
    && a.workspace === b.workspace
    && a.runtime === b.runtime
    && a.model === b.model
    && a.desc === b.desc
    && sameStrings(a.tabs, b.tabs)
    && a.archived === b.archived
    && a.launch === b.launch
    && a.laneCwd === b.laneCwd
    && a.seat === b.seat
    && a.autonomy === b.autonomy
    && sameLaneOrigin(a.origin, b.origin)
  );
}

function sameChatWorkspace(a: ChatWorkspace | undefined, b: ChatWorkspace | undefined): boolean {
  return a === b || (!!a && !!b && a.host === b.host && a.cwd === b.cwd);
}

function sameSavedProject(a: Project, b: Project): boolean {
  return a === b || (
    a.id === b.id
    && a.name === b.name
    && a.path === b.path
    && a.branch === b.branch
    && a.brand === b.brand
    && a.kind === b.kind
    && a.host === b.host
    && a.hostPath === b.hostPath
    && a.prefix === b.prefix
    && a.transport === b.transport
    && a.archived === b.archived
    && a.archivePressAt === b.archivePressAt
    && sameChatWorkspace(a.chat, b.chat)
    && a.agents.length === b.agents.length
    && a.agents.every((agent, index) => sameSavedAgent(agent, b.agents[index]))
  );
}

function sameSavedProjects(a: Project[], b: Project[]): boolean {
  return a === b || (
    a.length === b.length
    && a.every((project, index) => sameSavedProject(project, b[index]))
  );
}

function sameSavedSession(a: Session, b: Session): boolean {
  if (a === b) return true;
  if (a.active !== b.active || a.tabs.length !== b.tabs.length) return false;
  return a.tabs.every((tab, tabIndex) => {
    const other = b.tabs[tabIndex];
    if (tab === other) return true;
    if (
      tab.label !== other.label
      || tab.layout !== other.layout
      || tab.focus !== other.focus
      || tab.panes.length !== other.panes.length
    ) return false;
    return tab.panes.every((pane, paneIndex) => {
      const otherPane = other.panes[paneIndex];
      return pane === otherPane
        || (pane.label === otherPane.label
          && pane.terminalTarget === otherPane.terminalTarget
          && pane.url === otherPane.url
          && ((!pane.location && !otherPane.location)
            || (!!pane.location && !!otherPane.location
              && documentKey(pane.location) === documentKey(otherPane.location))));
    });
  });
}

function sameSavedSessions(a: Record<string, Session>, b: Record<string, Session>): boolean {
  if (a === b) return true;
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length
    && ids.every((id) => b[id] !== undefined && sameSavedSession(a[id], b[id]));
}

function sameDurableEstate(a: State, b: State): boolean {
  return a.proj === b.proj
    && a.agent === b.agent
    && a.themeId === b.themeId
    && a.matchMac === b.matchMac
    && a.dayTheme === b.dayTheme
    && a.nightTheme === b.nightTheme
    && a.look === b.look
    && a.compact === b.compact
    && a.terminalScale === b.terminalScale
    && a.tooltips === b.tooltips
    && a.chatDoor === b.chatDoor
    && a.composerField === b.composerField
    && a.inboxSound === b.inboxSound
    && a.inboxSoundPick === b.inboxSoundPick
    && a.simpleMode === b.simpleMode
    && a.whatsNewShown === b.whatsNewShown
    && a.laneAdopt === b.laneAdopt
    && a.docPlaces === b.docPlaces
    && a.savedPlaces === b.savedPlaces
    && a.browserPages === b.browserPages
    && a.requestPictures === b.requestPictures
    && a.laneKept === b.laneKept
    && a.collapsed === b.collapsed
    && a.archiveOpen === b.archiveOpen
    && a.folders === b.folders
    && a.railOrder === b.railOrder
    && a.pinnedLanes === b.pinnedLanes
    && a.laneUse === b.laneUse
    && a.laneShow === b.laneShow
    && a.laneUseSince === b.laneUseSince
    && a.answerDispositions === b.answerDispositions
    && a.answerFaultsCleared === b.answerFaultsCleared
    && a.answerSnoozes === b.answerSnoozes
    && a.answerNoteMarks === b.answerNoteMarks
    && a.lanesQuiet === b.lanesQuiet
    && a.projectsQuiet === b.projectsQuiet
    && a.images === b.images
    && sameSavedProjects(a.projects, b.projects)
    && sameSavedSessions(a.sessions, b.sessions);
}

function scheduleDurable(next: State, previous: State): void {
  if (!sameDurableEstate(next, previous)) schedule();
}

/**
 * The preferences a save rebases onto the file as it stands, by key.
 *
 * Membership is earned, not assumed. A field is here only when BOTH hold:
 *
 *  1. it is a scalar the boot reader already gates, so an adopted value has
 *     passed exactly the checks a restart would apply to it; and
 *  2. it can be written into a LIVE store without touching anything a running
 *     surface owns. Register, rail density, terminal type size, tooltips and
 *     the archive drawer repaint and nothing else happens. The build the What's
 *     new card was closed on is the same: a card closed in another window
 *     simply goes, and without the rebase a second window's later save would
 *     write the old value back and bring the card back on the next launch
 *     (tests/whatsNew.persist.test.ts).
 *
 * What is deliberately NOT here, and why:
 *  - `projects` and `sessions`: the live store's copies carry runtime that the
 *    file does not (pane ids, PTY ids), so adopting the file's copy mid-run
 *    would tear panes out from under their terminals. They keep the old rule:
 *    this run's save wins.
 *  - `proj` and `agent`: adopting them would move the operator's selection
 *    while they are looking at it, which is worse than the staleness it cures.
 *  - `collapsed`, `answerDispositions`, `images`: maps, not
 *    scalars; a per key merge is a different machine and none of them is the
 *    setting that kept resetting. A later round widening this list must widen
 *    the survival tests with it.
 */
const REBASED_PREFERENCES = ['themeId', 'matchMac', 'dayTheme', 'nightTheme', 'look', 'compact', 'terminalScale', 'tooltips', 'chatDoor', 'composerField', 'inboxSound', 'inboxSoundPick', 'simpleMode', 'archiveOpen', 'whatsNewShown'] as const;

function knownValues(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
): Record<string, unknown> {
  const known: Record<string, unknown> = {};
  for (const [key, held] of Object.entries(value)) if (keys.has(key)) known[key] = held;
  return known;
}

/** Rebuild the wire shape with current unknown keys under this build's keys. */
function rebaseUnknownFields(ours: SavedEstate, current: Carried): SavedEstate {
  const projects = ours.projects.map((project) => {
    const agents = project.agents.map((agent) => ({
      ...current.agents[agent.id],
      ...knownValues(agent, AGENT_KEYS),
    }));
    return {
      ...current.projects[project.id],
      ...knownValues(project, PROJECT_KEYS),
      agents,
    };
  });
  return {
    ...current.top,
    ...knownValues(ours, TOP_KEYS),
    projects,
  } as SavedEstate;
}

/**
 * Rebase `ours` onto the estate file as it stands right now, and return what
 * the save should actually write.
 *
 * For each key in {@link REBASED_PREFERENCES}: if THIS RUN has not changed the
 * field since it last synced with the file (`ours` equals {@link baseline}),
 * and the file on disk now carries a different usable value, the disk value is
 * the newer fact and is adopted, into the returned estate AND into the live
 * store, so the surface the operator is looking at agrees with the file that
 * outlives it. A field this run DID change keeps this run's value: per field,
 * the last writer wins, which is the only order two instances with no shared
 * clock can agree on.
 *
 * The disk file is read through {@link readEstateText}, the same gate a boot
 * applies, so a mangled field can no more sneak in here than it can at launch.
 * Three outcomes short of a merge:
 *  - no file, or an unreadable one: `ours` stands, exactly as before.
 *  - a file some newer DMUX wrote: this save REFUSES, by throwing. Writing
 *    `ours` over it would destroy fields this build cannot even name, which is
 *    the boot rule (R9-P0-2) applied at the only other moment it can matter.
 *    The throw lands in `writeFailed`, so the operator sees the standing "not
 *    being saved" card rather than silence, and a later save retries against
 *    whatever is on disk by then.
 *  - JSON or shape damage: `ours` stands. Mid-run this store IS the operator's
 *    live estate, and replacing a broken file with a complete one is recovery,
 *    not loss.
 *
 * What this does NOT close: two instances saving in the same instant can still
 * race between this read and the rename, because the fs plugin has no file
 * lock to offer. The window falls from the length of a run to the length of
 * one save, and a race lost there costs one preference until the next save,
 * never the file: the rename is still atomic.
 */
let ownWrite: { at: number; size: number } | null = null;

async function rebaseOnDisk(dir: string, ours: SavedEstate): Promise<SavedEstate> {
  /* Our own last write is still the file (same mtime and size): nothing on disk can differ from what this run wrote,
   * so no read and no parse. Any doubt (no stat, a different stamp) falls through to the full read. */
  if (ownWrite) {
    try {
      const info = await stat(`${dir}/${FILE}`);
      const at = info.mtime ? info.mtime.getTime() : null;
      if (at !== null && at === ownWrite.at && info.size === ownWrite.size) return rebaseUnknownFields(ours, carried);
    } catch {
      /* Fall through to the read. */
    }
  }
  let text: string;
  try {
    text = await readTextFile(`${dir}/${FILE}`);
  } catch {
    return ours;
  }
  const parsed = readEstateText(text);
  if (!parsed.ok) {
    if (parsed.why === 'newer') {
      throw new Error(`estate.json is now ${parsed.reason}; saving over it would destroy that build's fields`);
    }
    return ours;
  }
  const disk = parsed.patch;
  const merged = rebaseUnknownFields(ours, parsed.carried);
  const adopt: Partial<State> = {};
  let adopted = false;
  if (baseline) {
    for (const key of REBASED_PREFERENCES) {
      const diskValue = disk[key];
      if (diskValue === undefined) continue;
      if (ours[key] !== baseline[key]) continue;
      if (diskValue === ours[key]) continue;
      (merged as Record<string, unknown>)[key] = diskValue;
      (adopt as Record<string, unknown>)[key] = diskValue;
      adopted = true;
    }
  }
  // Into the store BEFORE the write lands: the subscriber will schedule one
  // follow-up save, which then finds store, baseline and disk in agreement and
  // settles. Adopting into the file alone would leave the store re-asserting
  // its stale value on the very next save, which is the defect wearing a
  // one-save delay.
  if (adopted) useStore.getState().hydrate(adopt);
  return merged;
}

const EXT = /\.(png|jpe?g|webp|svg|gif)$/i;

/**
 * Write bytes the operator dropped straight into `images/` and hand back the
 * path the estate should hold.
 *
 * This is the app-side half of the storage rule: in the app an avatar is a
 * FILE and estate.json holds its path. base64 belongs to the browser harness,
 * which has nowhere to put a file. A drop that skipped this ended up inlined
 * in estate.json, which is the one shape the handoff rules out.
 *
 * `key` may be a staging key (a dialog takes an image before its seat has an
 * id); the next write adopts that file under the real key and the sweep below
 * removes the staging copy.
 */
export async function saveImageBytes(key: string, ext: string, bytes: Uint8Array): Promise<string> {
  const home = await imagesDir();
  await ensureDir(home);
  const dest = `${home}/${managedName(key, ext, contentTag(bytes))}`;
  await writeFile(dest, bytes);
  // Nothing in the estate points at a staged file yet, so the sweep would take
  // it out from under the dialog still showing it. Held until it is adopted,
  // until the dialog releases it, or until the next run - which starts with an
  // empty map and clears it.
  if (key.startsWith(STAGE_PREFIX)) {
    // A second drop into the same dialog supersedes the first, and a superseded
    // file is nobody's. Only this key's hold is dropped.
    releaseStagedImages(key);
    staged.set(dest, key);
  }
  return dest;
}

/**
 * Copy picked avatars and logos into `images/` so the estate keeps its own
 * copy of the artwork instead of pointing at a file the operator may move.
 * One file per key AND per set of bytes: the destination is a function of the
 * key, the extension and a digest of the content, so a key still owns exactly
 * one live file - the sweep below takes the predecessor - while a replacement
 * lands at a name of its own instead of overwriting the one the WebView has
 * already cached.
 *
 * Read-then-write rather than `copyFile`: the capability grants reads across
 * $HOME (the operator picks avatars from anywhere, and the asset protocol
 * already renders those files) but writes ONLY into this directory. A single
 * copy command would have to be scoped to both ends, which would widen the
 * write surface to everything the read surface covers.
 *
 * Best effort by design: a source the app cannot read (already deleted, on an
 * ejected volume) keeps its original path, which still renders. Losing the copy
 * is a smaller failure than losing the image.
 */
async function adoptImages(images: Record<string, string>, home: string): Promise<Record<string, string>> {
  const out = { ...images };
  let made = false;
  for (const [key, src] of Object.entries(images)) {
    if (!src || src.startsWith('data:')) continue;
    /* A PRESET IS NOT A FILE. `preset:<token>` names artwork this app ships, so
     * there is nothing on disk to copy and nothing to adopt: reading it would
     * throw on every estate write and be swallowed by the catch below, which is
     * a failure the operator can neither see nor fix. Skipped by name, next to
     * the data-URL skip, because both are "this value is already what the estate
     * should hold". */
    if (isPreset(src)) continue;
    const ext = EXT.exec(src)?.[1]?.toLowerCase() ?? 'png';
    // Already this key's managed copy - nothing to do, and nothing to read.
    // The test is on the NAME rather than on the bytes: a file DMUX wrote is
    // named after the bytes it wrote, so re-deriving the tag would only prove
    // what the name already says, once per estate write. Note it is this key's
    // shape, not merely the directory: a file staged under another key still
    // has to be adopted under this one.
    if (src.startsWith(`${home}/`) && isManagedName(src.slice(home.length + 1), key, ext)) continue;
    try {
      if (!made) {
        await ensureDir(home);
        made = true;
      }
      const bytes = await readFile(src);
      // The same picture picked again under the same key lands on the same
      // name, which is the point of naming it after its content.
      const dest = `${home}/${managedName(key, ext, contentTag(bytes))}`;
      await writeFile(dest, bytes);
      out[key] = dest;
      // Adopted under a real key: the staged copy is now superseded like any
      // other, and the sweep may have it.
      staged.delete(src);
    } catch {
      // Keep the path we were given.
    }
  }
  return out;
}

/**
 * Delete the managed artwork nothing points at any more.
 *
 * Removing an image, replacing one with a different extension, or staging a
 * drop before a seat exists all leave a file behind that estate.json no longer
 * names. This is the only delete in DMUX and it is fenced three ways: it never
 * leaves `images/`, it only considers plain files with an image extension, and
 * it only removes paths absent from the map that was just written. Anything it
 * cannot delete is left alone - an orphan file costs disk, a wrong delete
 * costs the operator their artwork.
 */
async function pruneImages(home: string, keep: Set<string>): Promise<void> {
  if (!(await exists(home))) return;
  for (const entry of await readDir(home)) {
    if (!entry.isFile || !EXT.test(entry.name)) continue;
    const path = `${home}/${entry.name}`;
    if (keep.has(path)) continue;
    try {
      await remove(path);
    } catch {
      // Leave it. It is unreferenced, not dangerous.
    }
  }
}

/**
 * Make `images/` match the map about to be written: every entry adopted, every
 * file nothing points at gone. Returns the map as it should appear in
 * estate.json - paths, in the app, never bytes.
 *
 * Order matters. Adoption runs first so a replacement is on disk before its
 * predecessor is swept, and so a copy that failed still leaves a file the
 * estate names behind.
 */
export async function syncImages(images: Record<string, string>): Promise<Record<string, string>> {
  const home = await imagesDir();
  const adopted = await adoptImages(images, home);
  try {
    await pruneImages(home, new Set([...Object.values(adopted), ...staged.keys()]));
  } catch {
    // Cleanup is housekeeping. It must never cost the estate its write.
  }
  return adopted;
}

/**
 * Save the estate without ever putting the old file at risk.
 *
 * R9-P0-1, exactly: `writeTextFile` on the live path opens it with `O_TRUNC`,
 * so from the first byte until the last the operator's estate is a PREFIX of
 * the new one. A 67 MB estate, a register change, and a `TERM` in that interval
 * left a watcher seeing size 0 and a survivor of 9,437,184 bytes of
 * unterminated JSON - the whole configuration gone, with no crash and nothing
 * on screen to say so.
 *
 * So the new estate is built in a sibling temp file and only then swapped in.
 * `rename(2)` on the same filesystem replaces the destination in one step: any
 * reader, at any instant, sees either the complete old file or the complete new
 * one. Everything that can fail - serialising, the whole write - happens before
 * the swap, so a failure at any point up to the rename leaves the old estate
 * untouched, and there is no window in which a partial file is the estate.
 *
 * A failed rename leaves `estate.json.tmp` beside the estate. It is not cleaned
 * up here on purpose: `remove` is granted only inside `images/`, and widening
 * DMUX's one delete so it can reach the estate directory would trade a harmless
 * leftover for the ability to unlink the operator's file. The next save
 * overwrites it.
 *
 * What this does NOT claim: durability against power loss. The bytes are handed
 * to the kernel and the file is closed, which is what makes this safe against a
 * killed PROCESS - the case R9 reproduced. Surviving a lost power rail as well
 * would need an `fsync` on the temp file and on the directory, and the fs
 * plugin exposes neither; it is a Rust command, and it is noted as such.
 */
async function writeApp(state: State): Promise<void> {
  const dir = await baseDir();
  await ensureDir(dir);
  const adopted = await syncImages(state.images);
  // Rebase before the write: another instance, or another writer entirely, may
  // have moved the file since this run last synced with it, and a preference
  // this run did not change must not be dragged back to this run's boot value.
  const estate = await rebaseOnDisk(dir, toEstate(state));
  estate.images = adopted;
  const text = `${JSON.stringify(estate, null, 2)}\n`;
  const tmp = `${dir}/${TMP_FILE}`;
  await writeTextFile(tmp, text);
  await rename(tmp, `${dir}/${FILE}`);
  // The estate as it now stands on disk, which is what the NEXT save's rebase
  // measures "did this run change it" against.
  baseline = estate;
  ownWrite = null;
  try {
    const info = await stat(`${dir}/${FILE}`);
    if (info.mtime) ownWrite = { at: info.mtime.getTime(), size: info.size };
  } catch {
    /* No stamp, no skip: the next rebase reads the file. */
  }
  const written = readEstateText(text);
  if (written.ok) carried = written.carried;
  // Only now, once the paths are on disk, point the store at the copies.
  const store = useStore.getState();
  for (const [key, path] of Object.entries(adopted)) {
    if (store.images[key] !== path) store.setImage(key, path);
  }
}

function writeBrowser(state: State): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(toEstate(state)));
    writeLanded();
  } catch (err) {
    // A full or blocked localStorage costs the harness its memory. Small, but
    // it is still an operator asking for something and not getting it.
    writeFailed(err);
  }
}

/* ---------- the loop ---------- */

/**
 * What a read of the estate found.
 *
 * The distinction this type exists to keep is the one the app got wrong: NO
 * ESTATE and AN ESTATE THIS APP CANNOT READ are not the same answer. The first
 * is an ordinary first run and the seed is the right thing to show. The second
 * means the operator has a file, DMUX is about to ignore it, and anything they
 * do next would be written over it - so it is a fault, it is shown, and nothing
 * is written for the rest of the run.
 *
 * A denied capability lands in `unreadable`, which is how the packaged build
 * used to start from the seed with no sign that anything was wrong.
 */
export type EstateRead =
  | { kind: 'absent' }
  | {
      kind: 'loaded';
      patch: Partial<State>;
      carried: Carried;
      surfaces: Record<string, ProjectSurfaceKind>;
      machines: Machine[];
      /** The file carries the mark that the switch to The Estate's house has been judged (`readEstateText`). */
      estateHouseDefaulted: boolean;
      /** Each browser's tabs, and the mark that the older browser's pages have become tabs (`readEstateText`). */
      browserTabs: Record<string, TabListRead>;
      browserTabsMigrated: boolean;
    }
  | { kind: 'unreadable'; where: string; detail: string }
  | { kind: 'unusable'; where: string; detail: string; why: UnusableWhy };

/** One parse result, as the answer the loop acts on. */
/** Put each browser's tabs back, moving the older browser's held pages in first when the file has never been through the
 *  move (`startPersistence`). A record that takes a moved page's address takes it without a visit noted: he did not open
 *  it this run. */
function restoreTabsAtStart(lists: Record<string, TabListRead>, migrated: boolean): void {
  const s = useStore.getState();
  const move = migrated ? null : moveHeldWebPanes(s.sessions, s.browserPages, lists, s.projects);
  const aligned = alignBrowserRecords(move?.lists ?? lists, move?.pages ?? s.browserPages);
  if (aligned.changed || (move !== null && move.moved > 0)) useStore.setState({ browserPages: aligned.pages });
  restoreBrowserTabs(aligned.lists);
}

function fromParse(where: string, parsed: EstateParse): EstateRead {
  return parsed.ok
    ? {
        kind: 'loaded',
        patch: parsed.patch,
        carried: parsed.carried,
        surfaces: parsed.surfaces,
        machines: parsed.machines,
        estateHouseDefaulted: parsed.estateHouseDefaulted,
        browserTabs: parsed.browserTabs,
        browserTabsMigrated: parsed.browserTabsMigrated,
      }
    : { kind: 'unusable', where, detail: parsed.reason, why: parsed.why };
}

export async function readEstate(): Promise<EstateRead> {
  if (!isTauri()) {
    const where = `localStorage/${LS_KEY}`;
    let text: string | null;
    try {
      text = typeof localStorage === 'undefined' ? null : localStorage.getItem(LS_KEY);
    } catch (err) {
      return { kind: 'unreadable', where, detail: failureText(err) };
    }
    if (!text) return { kind: 'absent' };
    return fromParse(where, readEstateText(text));
  }

  let where = FILE;
  try {
    where = `${await baseDir()}/${FILE}`;
    // Asking whether it is there can itself fail. That answer is not "no": a
    // failed question must never be reported as a first run.
    if (!(await exists(where))) return { kind: 'absent' };
  } catch (err) {
    return { kind: 'unreadable', where, detail: failureText(err) };
  }
  let text: string;
  try {
    text = await readTextFile(where);
  } catch (err) {
    return { kind: 'unreadable', where, detail: failureText(err) };
  }
  return fromParse(where, readEstateText(text));
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** The newest fingerprint the subscriber has looked at. */
let seen = '';
/** The newest fingerprint actually handed to a writer. */
let committed = '';
let writing: Promise<void> = Promise.resolve();
let lastCommit = 0;
/** The zero delay check that follows a store change is pending; changes before it fires ride it. */
let checking = false;
let checkTimer: ReturnType<typeof setTimeout> | null = null;
/** Only main owns estate presentation. A detached chat still hydrates so it can
 * find its project and still flushes chat files, but it never writes an estate
 * snapshot whose answer receipts may be stale. */
let estateOwner = true;
/**
 * Set when the run started on an estate DMUX could not read. Writing then would
 * put the seed over the operator's file, so the run writes nothing at all and
 * says so on screen for its whole length.
 */
let readOnly = false;


let firstRunHold = false;
/** What the boot read found, for the setup gate. */
let bootRead: EstateRead['kind'] | 'pending' = 'pending';
/**
 * The standing "your changes are not being saved" card, while it is standing.
 *
 * Held rather than a `shown` flag because it is the operator's only handle on
 * that card: the alert is sticky, so it has no dismiss control, so nothing but
 * this reference can ever take it down. Told once while it is true - a fault is
 * news, a repeat is noise - and told again after a recovery, because a fault
 * that comes back is news again.
 */
let writeFault: OperatorFailure | null = null;

/**
 * A write reached the disk.
 *
 * If the operator is currently looking at a card saying writes are failing,
 * this is the evidence that they are not, so the card comes down (R10-P1-4:
 * denying permission raised the card, restoring permission and changing the
 * register wrote the file, and the card still said nothing would survive a
 * restart half a minute later). The alert stays for exactly as long as the
 * fault is real, which is the whole of what sticky was ever supposed to mean.
 *
 * Note what this does NOT clear: `readOnly`. A run that started on an estate
 * DMUX could not read never writes at all, so no write can ever land to
 * contradict it, and that card is correct until the app is restarted.
 */
function writeLanded(): void {
  if (!writeFault) return;
  retractFailure(writeFault.id);
  writeFault = null;
}

function writeFailed(err: unknown): void {
  if (writeFault) return;
  writeFault = reportFailure(
    `${isTauri() ? 'estate.json' : 'the browser estate'} could not be saved, so nothing you change now will survive a restart`,
    failureText(err),
    true,
    'Your changes are being saved again.',
  );
}

/** Hand the store's estate to whichever home this build has, now. The zero delay check hands over the state and the
 *  fingerprint it worked out in this same tick, so a click costs one fingerprint, not two; every other caller (the
 *  trailing save, a quit, the first run release) passes nothing and works it out from the store as it stands. */
function commit(state?: State, known?: string): void {
  if (readOnly || !estateOwner || firstRunHold) return;
  const now = state ?? useStore.getState();
  const next = known ?? fingerprint(now);
  if (next === committed) return;
  committed = next;
  seen = next;
  lastCommit = Date.now();
  if (!isTauri()) {
    writeBrowser(now);
    return;
  }
  /* Serialise writes, and now more than ever: every save builds itself in the
   * SAME temp sibling, so two overlapping saves would interleave their bytes
   * there and then rename the result over the estate - a corrupt file produced
   * by the very mechanism that exists to prevent one. One chain, one save at a
   * time, always. */
  writing = writing
    .then(() => writeApp(now))
    .then(writeLanded, writeFailed);
}

/**
 * Leading edge, then trailing edge.
 *
 * The trailing timer is the original bargain: a burst of store changes writes
 * once, at the end. The leading write is what stops that bargain costing the
 * operator their last action: writing the first change of a quiet period
 * straight away costs one extra small write per burst and takes the window in
 * which an action can be lost from DEBOUNCE_MS down to the length of one write.
 *
 * It was not enough on its own, which is R9-P1-1: macOS terminates on ⌘Q
 * without raising a close-requested event, so a change made 10 ms after another
 * - still inside the trailing timer - went with the process. Shortening this
 * window further is the wrong lever; the answer is that the quit now WAITS, on
 * {@link EVENT_FLUSH}. This bargain is free to stay a bargain.
 */
function schedule(): void {
  if (readOnly || !estateOwner || firstRunHold) return;
  /* NOTHING IS WORKED OUT INSIDE THE CLICK. A lane click moves the main store and the surface store in one call stack,
   * and each used to fingerprint the whole estate. Now the first change only arms a zero delay check; the check runs
   * once, after the click has returned, and reads the store as it stands then, so every change in the stack is one
   * fingerprint. A quit takes the same path by flushPersistence, which commits from the store directly. */
  if (checking) return;
  checking = true;
  checkTimer = setTimeout(() => {
    checkTimer = null;
    checking = false;
    if (readOnly || !estateOwner || firstRunHold) return;
    const now = useStore.getState();
    const next = fingerprint(now);
    if (next === seen) return;
    seen = next;
    if (!timer && Date.now() - lastCommit >= DEBOUNCE_MS) {
      commit(now, next);
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      commit();
    }, DEBOUNCE_MS);
  }, 0);
}

/**
 * Write whatever the debounce is still holding, and wait for it to land.
 *
 * This is what makes every way out of the app safe, and there are three: the
 * red button (`onCloseRequested`), ⌘Q and a signal (both through
 * {@link EVENT_FLUSH}, because neither raises a window close), and the
 * webview's own teardown. It is idempotent and cheap when there is nothing
 * pending: an unchanged fingerprint writes nothing.
 */
export async function flushPersistence(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (checkTimer) {
    clearTimeout(checkTimer);
    checkTimer = null;
    checking = false;
  }
  laneUseForce = true;
  try {
    commit();
  } finally {
    laneUseForce = false;
  }
  await writing;
  /* The chat tree rides the same three ways out of the app (the red button,
   * the native flush request, pagehide): its index keeps a two second
   * debounce of its own, and a quit inside that window must not cost the
   * operator a thread row. This file is the compatibility facade, so the
   * one flush every exit path already awaits is the one that covers both
   * trees. Cheap when nothing is pending, exactly like the commit above.
   *
   * A REFUSED CHAT INDEX MUST NOT COST THE TREES BEHIND IT THEIR OWN FLUSH.
   * The chat flush writes every project it can and then throws one error
   * naming the ones it could not; rethrowing it here would skip the task
   * tree, the activity log and the lane map on the last call of the session,
   * which is the same abort one level up. The chat layer has already kept the
   * blocked change pending, so what is left is to say so where a surviving
   * window can show it, and carry on. */
  try {
    await flushChatFiles();
  } catch (err) {
    reportFailure(
      'SIMUX could not write every chat change before this exit',
      failureText(err),
    );
  }
  /* The task tree and the activity log ride the same exits. Neither
   * debounces, so neither has a pending burst to lose; what these two await
   * is the WRITE CHAIN, which is what an exit inside a dispatch would
   * otherwise cut in half, and a task whose event landed and whose index did
   * not is a task the app would offer to send a second time. */
  await flushTaskFiles();
  await flushActivityFiles();
}

/**
 * Hydrate from disk, then keep the file in step with the store.
 *
 * Returns an unsubscribe that also drops the close hooks. The teardown path
 * does not flush - by then the close hook already has.
 */
/** The headline for a file that is there and is not one this build may write.
 *
 *  Four different conditions, four different sentences: an operator who is told
 *  "could not be parsed" about a perfectly well-formed file written by a newer
 *  DMUX has been told something false, and will go looking for a typo that does
 *  not exist. The tail is identical in all of them because the CONSEQUENCE is
 *  identical, and it is the part that matters most: your file is still there
 *  and DMUX will not touch it. */
function refusalHeadline(read: EstateRead & { kind: 'unreadable' | 'unusable' }): string {
  const tail = '. SIMUX is showing the seed estate and will not save over your file';
  if (read.kind === 'unreadable') return `estate.json could not be read${tail}`;
  switch (read.why) {
    case 'json': return `estate.json could not be parsed${tail}`;
    case 'newer': return `estate.json was saved by a NEWER version of SIMUX${tail}`;
    default: return `estate.json is not an estate this SIMUX can use${tail}`;
  }
}

/** What the boot read of estate.json found. `pending` until
 *  {@link startPersistence} has read it. The setup gate reads this. */
export function estateBootRead(): EstateRead['kind'] | 'pending' {
  return bootRead;
}

/** Is this run holding every estate write back until the first agent exists? */
export function firstRunHeld(): boolean {
  return firstRunHold;
}

/**
 * Let the first estate.json be written: the public edition's first agent now
 * exists and the store holds it. Called once by the agent step after it has put
 * the new project into the store; it writes at once. A no op in any other run.
 */
export function releaseFirstRunHold(): void {
  if (!firstRunHold) return;
  firstRunHold = false;
  commit();
}

/** Tests only: forget the boot read and the hold between runs. */
export function resetFirstRunForTest(): void {
  firstRunHold = false;
  bootRead = 'pending';
  readOnly = false;
}

export async function startPersistence(
  { ownsInbox = true }: { ownsInbox?: boolean } = {},
): Promise<() => void> {
  estateOwner = ownsInbox;
  

  useStore.setState({ simpleMode: true });
  const read = await readEstate();
  bootRead = read.kind;
  firstRunHold = read.kind === 'absent' && isPublicEdition();
  // Whatever this build does not understand about the file it just read, held
  // for every write this run makes. Set before the hydrate so the fingerprint
  // seeded below already contains it and an unchanged run still writes nothing.
  carried = read.kind === 'loaded' ? read.carried : NOTHING_CARRIED;
  if (read.kind === 'loaded') {
    const { proj, agent, ...rest } = read.patch;
    useStore.getState().hydrate(rest, { restoreFolds: true });
    /* EVERY LANE OPENS ON ITS CHAT (15 Oct 2026): no page held in a tab comes back in front of a lane's chat. */
    openEveryLaneOnChat();
    const s = useStore.getState();
    restoreNavigation(read.surfaces, proj ?? s.proj, agent ?? s.agent);
    if (read.machines.length) useOnboardingStore.getState().setMachines(read.machines);
  }

  if (read.kind === 'unreadable' || read.kind === 'unusable') {
    /* There IS an estate and this build cannot use it. Two things follow, and
     * both are the point of this branch: the operator is told, in a card that
     * stays for the run because the condition does; and nothing is written,
     * because the alternative is saving the seed over the file they still
     * have. A silent seed is how a denied capability looked like a fresh
     * install - and, until R9-P0-2, how a version-99 estate lost every field a
     * newer DMUX had put in it. */
    readOnly = true;
    reportFailure(refusalHeadline(read), `${read.where} · ${read.detail}`, true);
    return () => undefined;
  }

  /* THE RECORD OF USE STARTS HERE (lib/laneUse.ts): the first run of this build that can keep a file notes the day,
   * so the 14 day rule knows how much of the fortnight its own record covers. Before the fingerprint, so a run that
   * changes nothing else still writes nothing, and the day is written with the first save that does. */
  if (useStore.getState().laneUseSince === null) useStore.setState({ laneUseSince: Date.now() });
  /* EACH BROWSER'S TABS COME BACK (the browser audit's fix 1, lib/browserTabsSaved), in the window that owns the estate
   * only: a page's own window and a detached chat window keep no tab list of their own, so they never draw a row main
   * does not hold. For a file that carries the move's mark, before the fingerprint, so a start that changes nothing
   * writes nothing; the first run's move comes after the subscriptions, below. */
  const tabsHere = read.kind === 'loaded' && ownsInbox;
  if (tabsHere && read.browserTabsMigrated) restoreTabsAtStart(read.browserTabs, true);
  // Seed the fingerprint from what is already on disk so a run that changes
  // nothing writes nothing.
  seen = fingerprint(useStore.getState());
  committed = seen;
  // And the rebase ground with it: from here on, "this run changed it" means
  // "differs from what the boot read said", until the first save moves the
  // ground to what that save wrote. A first run has no file and no ground, and
  // rebaseOnDisk adopts nothing until the first save creates both.
  baseline = read.kind === 'loaded' ? toEstate(useStore.getState()) : null;
  const stop: (() => void)[] = [
    useStore.subscribe(scheduleDurable),
    useSurfaceStore.subscribe((next, previous) => {
      if (!sameSurfaces(next.surfaceByProject, previous.surfaceByProject)) schedule();
    }),
    // The machines list lives in the onboarding store; only its own changes
    // schedule a save, never a step change in setup.
    useOnboardingStore.subscribe((next, previous) => {
      if (next.machines !== previous.machines) schedule();
    }),
    // The browsers' tabs live in lib/browserTabs: a tab opened, shown or closed schedules a save, as a store change does.
    subscribeBrowserTabs(() => schedule()),
  ];

  /* THE OLDER BROWSER'S PAGES BECOME TABS ONCE (the browser audit's fix 1, the lead's decision (a) of 16 Nov 2026,
   * 13:50Z; lib/browserTabsSaved). One act on one launch, never a way of reading, like the Estate's house below, in the
   * window that owns the estate only. After the fingerprint and the subscriptions, so the move is a change like any tab
   * change and the save it starts writes the tabs and the mark together. A file WITHOUT the mark has each held web pane
   * of every seat moved into its project's browser (General's for none); a file WITH it had its tabs put back above. The
   * held panes stay in the sessions, and so in the file, untouched, for one build: a rollback build still finds them. */
  if (tabsHere && !read.browserTabsMigrated) restoreTabsAtStart(read.browserTabs, false);

  

  if (
    read.kind === 'loaded'
    && !isPublicEdition()
    && !read.estateHouseDefaulted
    && estateHouseDue(useStore.getState().images)
  ) {
    useStore.getState().setImage(ESTATE_IMAGE_KEY, ESTATE_HOUSE_VALUE);
  }

  /* The native close. Tauri does not close a window that has a JS
   * close-requested listener - it waits for the app to destroy it - so this
   * handler is given the whole write before the window goes. `onCloseRequested`
   * destroys the window itself once the handler resolves and nothing prevented
   * the default, which is why the capability grants `core:window:allow-destroy`
   * and why this must never throw: a close hook that fails is a window that
   * will not close. */
  if (isTauri()) {
    try {
      stop.push(await getCurrentWindow().onCloseRequested(async () => {
        await flushPersistence().catch(() => undefined);
      }));
    } catch (err) {
      reportFailure(
        'SIMUX could not watch for the window closing, so a change made in the last moment before a quit may not be saved',
        failureText(err),
      );
    }

    /* ⌘Q and TERM, which the window never hears about.
     *
     * The close hook above covers exactly one route out of the app: the red
     * button. macOS ⌘Q terminates without raising a close-requested event at
     * all, and a signal does not go near the webview, so R9 could split a pane
     * and quit 10 ms later and watch the split disappear - the trailing change
     * was still in the debounce, and with `TERM` even the leading write could
     * be cut off. Neither is visible from here; both are visible to the native
     * side, which asks for a flush on {@link EVENT_FLUSH} and waits, bounded,
     * for {@link EVENT_FLUSHED}.
     *
     * The reply is emitted whatever happens, including when the flush itself
     * fails: this handler's job is to release the quit, not to succeed. Sitting
     * silent on a failed write would hold the app open for the native side's
     * whole timeout and still lose the change. */
    try {
      stop.push(await listen<{ token?: unknown } | null>(EVENT_FLUSH, (event) => {
        const token = event.payload && typeof event.payload === 'object'
          ? (event.payload as { token?: unknown }).token
          : undefined;
        void flushPersistence()
          .catch(() => undefined)
          .then(() => emit(EVENT_FLUSHED, flushedReply(token)))
          .catch(() => undefined);
      }));
    } catch (err) {
      reportFailure(
        'SIMUX could not watch for the app quitting, so a change made in the last moment before ⌘Q may not be saved',
        failureText(err),
      );
    }
  }

  /* The webview's own teardown, as a second net rather than the answer: it is
   * the only hook the browser harness has (where the write is synchronous, so
   * it does land), and in the app it fires too late to await anything. */
  if (typeof window !== 'undefined') {
    const onHide = () => { void flushPersistence(); };
    window.addEventListener('pagehide', onHide);
    stop.push(() => window.removeEventListener('pagehide', onHide));
  }

  return () => stop.forEach((fn) => fn());
}
