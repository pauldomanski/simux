import type { ThemeId } from '../themes';



import type {
  Agent,
  DocSourceBase,
  Machine,
  ReadableLocation,
  Project,
  Register,
  Look,
  Session,
  Tab,
  TerminalTarget,
} from '../../types/estate';
import { wireOwnership, type WireOwnership } from './laneOrigin';
import type { ProjectSurfaceKind } from '../../types/surfaces';
import type { SavedLaneAdopt } from '../laneAdoptRecord';
import type { SavedDocPlace } from '../docPlace';
import type { SavedPlaces } from '../savedPlaces';
import type { SavedBrowserPages } from '../browserPagesSaved';
import type { SavedBrowserTabs } from '../browserTabsSaved';
import type { RequestPictureRecord as SavedRequestPicture } from '../requestPictureRecord';
import type { SavedKept } from '../laneSaved';

/** Bump only for a shape change a reader in `persist.ts` cannot absorb
 *  silently. Beside the shape it names, so the two move together. */
export const ESTATE_VERSION = 1;

/** The answer map contract written with every save. Format 2 is where opening
 * and ticking became separate receipts. The field matters because a missing
 * key is the only evidence that an estate predates that split; any present key
 * means a newer writer attempted the two map shape and a missing cleared key
 * must not acquire marks it did not write. */
export const ANSWERS_FORMAT = 2;

/* ---------- the rows ---------- */

/**
 * An agent as written down: everything except the two fields the file does not
 * carry, plus the flat ownership keys it does.
 *
 * `status` is derived from a live PTY. `origin` is the model's shape and never
 * the file's: estate.json spells where a lane came from as `owned` with the
 * three identity members and the boot home beside it, exactly as it always did,
 * and `persistence/laneOrigin.ts` is the codec. That is the audit's own rule for
 * this slice, that a wire stays put behind a narrow codec while the model gets
 * the shape it needed, and it is why a file this build writes still opens in the
 * build before it.
 *
 * The index signature is for the keys this build does not know, see
 * {@link Carried}.
 */
export type SavedAgent =
  Omit<Agent, 'status' | 'origin'> & WireOwnership & { [key: string]: unknown };

export type SavedProject = Omit<Project, 'agents'> & { agents: SavedAgent[]; [key: string]: unknown };

/**
 * The project level extensions the chat and browser features add to the
 * estate shape (CHAT_DATA.md section 3, the plan's section on estate
 * extensions). Declared here, with the rest of the contract, because this file
 * is the freeze point for what the estate file may hold.
 *
 * WRITTEN ONLY WHEN NON-EMPTY, AND NOTHING WRITES THEM YET. In this build no
 * code path puts either key on a project row: the per project surface
 * preference lives at the TOP level (`surfaces` beside `collapsed`), which is
 * master's own idiom for per project presentation maps, and `defaultChat`
 * arrives with the chat surface PR. Until a build really writes one of these
 * onto a project row, {@link ESTATE_VERSION} stays 1, per CHAT_DATA section 4;
 * the commit that first writes one must bump it to 2 and wire
 * `persistence/migrateEstate.ts` in the same change.
 *
 * A file that already carries these keys, written by hand or by a newer
 * build, survives every rewrite byte for byte through {@link Carried}. They
 * are deliberately NOT in {@link PROJECT_KEYS}: a key this build claims but
 * does not write would be DELETED on the next save, which is the `archived`
 * lesson read in the other direction.
 */
export interface SavedProjectExtensions {
  /** Reserved: per project surface preferences, if they ever move off the
   *  top level map. */
  surfaces?: Record<string, unknown>;
  /** The project's default chat provider binding, once the chat surface
   *  writes one. A binding names a credentialRef; never a secret. */
  defaultChat?: Record<string, unknown>;
}

/** A pane on disk keeps the flat document fields older estates already use.
 *  The live pane folds them into one DocumentLocation, while its PTY and id
 *  still belong only to the run that spawned them.
 *
 *  `terminalTarget` joined 2026-08-22 (SPLITHUNT): the field was runtime only,
 *  so a Command-D split (a Mac shell) came back after a restart as a SECOND
 *  LANE VIEWER on the same session, silently. Written only when set, the same
 *  economy `mkPane` keeps, so an estate written before the field existed is
 *  byte identical and restores exactly as it always did. */
/* `id` IS LEFT OUT ON PURPOSE, the same way a pane's is. It is minted per
 * window and means nothing outside the run that made it, so writing one would
 * put a value in the estate file that a restore is required to ignore, and a
 * reader who saw it would reasonably believe a tab kept its name across a
 * relaunch. `readSession` mints a fresh id for every tab it restores. */
export interface SavedPane {
  label: string;
  terminalTarget?: TerminalTarget;
  source?: string;
  sourceHost?: string;
  sourceBase?: DocSourceBase;
  /** A browser tab's address (2026-09-26), written only on a browser tab. Its
   *  presence is what makes the pane a browser tab again after a restart. */
  url?: string;
  /** The id of the project whose browser a browser tab belongs to (13 Oct), written
   *  only on a browser tab that has one. Without it a restart would send a tab he
   *  signed in to in a project back to General's store. A row written before this
   *  field carries none and restores to General, which is where it always was. */
  browserProject?: string;
}

export type SavedTab = Omit<Tab, 'panes' | 'id'> & { panes: SavedPane[] };

export interface SavedSession { active: number; tabs: SavedTab[] }

/* ---------- the file ---------- */

/**
 * Every top level field this build claims, and no index signature.
 *
 * Split out from {@link SavedEstate} so that `keyof` still names something: an
 * index signature would swallow the union and {@link TOP_KEYS} could then drift
 * away from the shape without the compiler noticing, which is the exact failure
 * this file exists to end.
 */
/** The two states the project row's chat door can be in. */
export type ChatDoor = 'shown' | 'hidden';
 
export type ComposerField = 'open' | 'closed';

export interface KnownEstate {
  version: number;
  projects: SavedProject[];
  /**
   * The seat the operator was working in, and the module the rail had selected.
   *
   * R12-P2-1: everything else about a seat came back, its tabs, its splits, its
   * avatar, the register it was read in, and the app still opened on the first
   * seat of the seed every time, because WHICH seat was the one runtime value
   * in that set. A desk that forgets which lane you were in is a desk you
   * re-navigate every morning, so the selection is a presentation preference
   * like the others and is written down with them.
   *
   * The pair is stored rather than just `agent` because they can legitimately
   * disagree: clicking a module header moves the rail's selection without
   * moving the seat.
   */
  proj: string;
  agent: string;
  /** Read only migration input from estates saved before named themes. */
  theme?: Register;
  themeId: ThemeId;
  matchMac: boolean;
  dayTheme: ThemeId;
  nightTheme: ThemeId;
  

  look: Look;
  /** Rail density. Presentation, and an operator preference, so it persists
   *  exactly as the register does. */
  compact: boolean;
  /** Terminal type size, 11 to 16 px. The last presentation preference that
   *  used to live only in the run that set it. */
  terminalScale: number;
  /** Native tooltips. Presentation, and an operator preference, so it persists
   *  exactly as the register does. Absent from a file written before the
   *  Settings dialog existed, which reads back as the store's default of on. */
  tooltips: boolean;
  

  chatDoor: ChatDoor;
  composerField: ComposerField;
  

  inboxSound: boolean;
  /** Which approved sound that tap is: clay, wood, glass or felt. Absent from a file written before the
   *  choice existed, or holding any other word, which reads back as clay. */
  inboxSoundPick: string;
  

  simpleMode: boolean;
  

  chatDefaulted?: boolean;
  

  estateHouseDefaulted?: boolean;
  /** The build the What's new card was last closed on, a full commit. Written
   *  only once it is set, so a file from a run that never closed the card
   *  carries no key and reads back as the store's default of never. */
  whatsNewShown?: string;
  collapsed: Record<string, boolean>;
  /** Is the archive drawer at the foot of the rail expanded? Beside `collapsed`
   *  because it is the same class of thing: how the operator left the rail
   *  sitting. Absent from a file written before the drawer existed, which reads
   *  back as the store's default of closed. */
  archiveOpen: boolean;
  /** ONLY THE LANES HE USES (slim line 2, 8 Oct 2026; lib/laneUse.ts): the last open of each seat, epoch ms, by seat
   *  id, his Always show and Hide from the list choices, and the day the record started. Beside `collapsed` because
   *  they are the same class of thing. Absent from a file written before this build: no record, nothing hidden. */
  laneUse: Record<string, number>;
  laneShow: Record<string, 'always' | 'hidden'>;
  

  folders?: Array<{ id: string; name: string; folded: boolean; projects: string[] }>;
  /** The top level's keys, each "p:<project id>" or "f:<folder id>", written with `folders` and only then. */
  railOrder?: string[];
  

  pinnedLanes?: string[];
  laneUseSince: number | null;
  

  answersRead: Record<string, boolean>;
  /** Which answer map contract wrote this estate. Every save carries it now so
   * the reader can distinguish an old one map file from an incomplete save by
   * a build that already knew opening and ticking were different gestures. */
  answersFormat: number;
  

  answersCleared: Record<string, boolean>;
  

  answersFaults: Record<string, boolean>;
  /**
   * Which answers he has snoozed, by answer group key: when each comes back,
   * when he snoozed it and which filing was the newest then.
   *
   * Beside `answersCleared` because it is the same class of thing: a mark this
   * Mac keeps on a note, where a missing key is the default (not snoozed) and
   * nothing on the estate is touched either way. Absent from a file written
   * before snoozing existed, which reads back as nothing snoozed.
   *
   * Bounded by `lib/inboxSnooze.snooze`, so this key cannot grow without end.
   */
  answersSnoozed: Record<string, { until: number; at: number; head: string }>;
  /**
   * The same read and cleared marks kept by the NOTE, `<host>::<file>#<digest>` to `read` or `cleared`
   * (lib/noteMarkFollow, fix A of 10 Nov 2026), so a lane rename that lists a note under a new address cannot bring
   * back a note he cleared. Written only once it holds a mark; bounded there.
   */
  answersNoteMarks?: Record<string, 'read' | 'cleared'>;
  /** The lanes he quieted for an hour, by lane address key (lib/laneQuiet): when it ends and when he pressed it. */
  lanesQuiet: Record<string, { until: number; at: number }>;
  /** The projects he quieted until 07:00 (SAST), by project id (lib/projectQuiet): when it ends and when he pressed it.
   *  Written only while one is quiet. */
  projectsQuiet?: Record<string, { until: number; at: number }>;
  /**
   * The surface each project's middle band was left showing, by project id.
   *
   * Beside `collapsed` because it is the same class of thing: how the operator
   * left a project sitting, keyed by project id, where a missing key is the
   * default (the agent surface, which is the app as it has always been). It is
   * read and written for `useSurfaceStore`, the store the surface seam added
   * (CHAT_WIRING A2): reopening a project returns to the surface last used
   * there, and that promise is only worth making if it survives a restart.
   * A mangled entry costs that one preference, never the read.
   */
  surfaces: Record<string, ProjectSurfaceKind>;
  images: Record<string, string>;
  sessions: Record<string, SavedSession>;
  

  machines?: Machine[];
  

  laneAdopt?: SavedLaneAdopt;
  

  docPlaces?: SavedDocPlace[];
  

  savedPlaces?: SavedPlaces;
  /**
   * Each browser's page (lib/browserPagesSaved, the basics batch of 15 Nov 2026, ask ef3981), by the browser's view name:
   * its last address and title, so the stage's browser comes back where he left it after a restart. A top level key, so
   * no version bump. WRITTEN ONLY WHILE A BROWSER HOLDS AN ADDRESS, so an estate that never opened a page stays byte for
   * byte what it was, and an older SIMUX carries the key through a save as an unknown key.
   */
  browserPages?: SavedBrowserPages;
  /**
   * Each browser's tabs (lib/browserTabsSaved, the browser audit's fix 1, 16 Nov 2026), by the browser's view name: the
   * tabs in order, the one shown, a note's own tab by its owner, and whether the row has stood. A top level key, so no
   * version bump. WRITTEN ONLY WHILE A BROWSER HOLDS A TAB, so an estate with no tab list stays byte for byte what it was,
   * and an older SIMUX carries the key through a save as an unknown key.
   */
  browserTabs?: SavedBrowserTabs;
  /**
   * The mark that the older browser's held pages have become tabs of their project's browser (lib/browserTabsSaved
   * `moveHeldWebPanes`), exactly true. Written by every save from this build on, beside `chatDefaulted`; a file without
   * it moves them once at the next start. The held panes themselves stay in `sessions`, untouched, for one build.
   */
  browserTabsMigrated?: boolean;
  /**
   * Which picture a project request set, by request id (lib/requestPictureRecord, 19 Oct 2026): the project, the saved
   * image path, the picture file's name and stamp. WRITTEN ONLY ONCE IT HOLDS SOMETHING, so an estate that never had a
   * request picture stays byte for byte what it was. Without this claim a save drops it (rebaseUnknownFields).
   */
  requestPictures?: Record<string, SavedRequestPicture>;
  

  laneKept?: SavedKept[];
}

/** The estate file as a whole: what this build claims, plus whatever else the
 *  operator or a newer DMUX put in it. */
export type SavedEstate = KnownEstate & {
  /** Keys this build does not know, written back exactly as they were read. */
  [key: string]: unknown;
};

/* ---------- keys this build claims ----------
 *
 * Everything NOT in these sets is somebody else's: a note the operator added by
 * hand, or a field a newer DMUX writes. Round 9 found the app silently deleting
 * both on the next rewrite, so they are collected on read and written back
 * verbatim. See {@link Carried} for why preserving beat refusing.
 *
 * Each list is checked against its shape below, so the sets cannot fall behind
 * the DTO the way the old exported copy fell behind the real one.
 */

/**
 * Every top level key this build claims, as a map the compiler has to see
 * filled in.
 *
 * A map rather than a list, because `Record<keyof KnownEstate, true>` is
 * checked in BOTH directions at once and a list is checked in neither. A field
 * added to the DTO and not named here is a missing property; a key named here
 * that the DTO does not have is an excess one. Both are errors at this line
 * rather than a quiet loss in somebody's estate.json.
 *
 * The direction that costs data is the first one. A field this build WRITES and
 * does not CLAIM is held from the read in {@link Carried} and spread back under
 * the live row on the next save. On an optional field, which is where it always
 * bites, the live row has no key to overwrite the stale copy with, so the
 * operator's change is undone on the next launch. That is the `archived` trap
 * described below, and it now fails to compile instead of shipping.
 *
 * `Object.keys` keeps the order these are written in, so the emitted file and
 * this file stay readable side by side.
 */
const TOP_KEY_CLAIMS: Record<keyof KnownEstate, true> = {
  version: true, projects: true, proj: true, agent: true, theme: true, themeId: true, matchMac: true, dayTheme: true, nightTheme: true, look: true, compact: true,
  terminalScale: true, tooltips: true, chatDoor: true, composerField: true, inboxSound: true, inboxSoundPick: true, simpleMode: true, chatDefaulted: true, estateHouseDefaulted: true, whatsNewShown: true, collapsed: true, archiveOpen: true,
  laneUse: true, laneShow: true, laneUseSince: true, folders: true, railOrder: true, pinnedLanes: true,
  answersRead: true, answersFormat: true, answersCleared: true, answersFaults: true, answersSnoozed: true, answersNoteMarks: true, lanesQuiet: true, projectsQuiet: true,
  surfaces: true,
  images: true, sessions: true, machines: true, laneAdopt: true, docPlaces: true, savedPlaces: true, requestPictures: true,
  laneKept: true, browserPages: true, browserTabs: true, browserTabsMigrated: true,
};



const PROJECT_KEY_CLAIMS: Record<keyof Project, true> = {
  id: true, name: true, path: true, branch: true, brand: true, kind: true, host: true,
  hostPath: true, prefix: true, transport: true, archived: true, archivePressAt: true, chat: true,
  agents: true,
};

/** `status` and `origin` are known and deliberately not persisted, and they are
 *  listed for opposite halves of the same reason. `status` is derived from a
 *  live PTY, so a file claiming to know it would be lying about a process it
 *  cannot see. `origin` is the model's shape for facts the file spells FLAT, so
 *  a row carrying one was written by nothing this build ships. Listing both is
 *  what stops them being carried through as "unknown" and written back for ever.
 *
 *  KEYED ON THE MODEL AND ON THE WIRE AT ONCE, which is the mechanism this file
 *  exists for: a field added to {@link Agent} or a key added to
 *  {@link WireOwnership} and left out of this map stops the build here, so the
 *  keys the projection emits and the keys this build claims cannot drift. */
const AGENT_KEY_CLAIMS: Record<keyof Agent | keyof WireOwnership, true> = {
  id: true, name: true, title: true, workspace: true, runtime: true, model: true,
  status: true, desc: true, tabs: true, launch: true, origin: true, owned: true,
  ownedSession: true, ownedInstance: true, ownedServer: true, laneCwd: true,
  seatHome: true, archived: true, seat: true, autonomy: true,
};

export const TOP_KEYS: ReadonlySet<string> = new Set(Object.keys(TOP_KEY_CLAIMS));
export const PROJECT_KEYS: ReadonlySet<string> = new Set(Object.keys(PROJECT_KEY_CLAIMS));
export const AGENT_KEYS: ReadonlySet<string> = new Set(Object.keys(AGENT_KEY_CLAIMS));

/* ---------- keys this build does not claim ---------- */

/**
 * The parts of the operator's file this build does not understand, held for the
 * next write.
 *
 * R9-P0-2 forced an explicit choice between preserving unknown keys and
 * refusing any file that has them. **Preserve**: refusing would mean a single
 * hand written note in estate.json costs the operator every save for the rest
 * of the run, and the file is documented as human editable, so that is a
 * punishment for using it as documented. Preserving costs nothing: an unknown
 * key is data DMUX has no opinion about, and writing it back is the only
 * outcome in which the operator's file survives contact with this app. What is
 * NOT allowed, and is what the round found, is dropping it silently.
 *
 * Keyed by id rather than by position so a project or seat added, removed or
 * reordered during the run still gets its own keys back. An index would hand
 * one seat's extra fields to another the first time the rail changed.
 *
 * Panes and sessions are deliberately absent: `id`, `ptyId` and `scrollback` in
 * a pane are runtime, and R9 verified they are neither restored nor written.
 * Carrying "unknown" pane keys would put those straight back.
 */
export interface Carried {
  top: Record<string, unknown>;
  /** project id to its unknown keys. */
  projects: Record<string, Record<string, unknown>>;
  /** agent id to its unknown keys. */
  agents: Record<string, Record<string, unknown>>;
}

export const NOTHING_CARRIED: Carried = { top: {}, projects: {}, agents: {} };

export function unknownKeys(o: Record<string, unknown>, known: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!known.has(k)) out[k] = v;
  return out;
}

/* ---------- projections ----------
 *
 * The only writers of a project row, a seat row and a session row. They are
 * here rather than inside the save because the keys they emit are the keys the
 * sets above claim, and a projection that drifts from its key set is the whole
 * defect class this file closes. The carried keys go FIRST in every one of
 * them, so a field this build later learns to write always wins over the copy
 * it used to carry blindly.
 */

/**
 * A seat as it goes on the wire. THE ONLY ENCODER of a seat row.
 *
 * `status` is dropped because it is derived from a live PTY and a file that
 * claimed to know it would be lying about a process it cannot see. `origin` is
 * dropped and re-spelled flat, through the one codec, so the file keeps the
 * shape every build before this one wrote and read.
 *
 * THE OWNERSHIP KEYS GO ON LAST, AFTER THE SPREAD, and that ordering is
 * load-bearing rather than cosmetic. `carried` holds the keys this build does
 * not claim, and it is spread FIRST so a field this build learns to write always
 * wins over the copy it used to carry blindly. The ownership keys have to beat
 * the seat's own spread as well: a seat that has just become adopted emits no
 * `owned`, and if the old value could survive from anywhere the file would put
 * a destroy right back on a lane the operator re-pointed.
 */
export function savedAgent(agent: Agent, carried: Carried): SavedAgent {
  const { status: _status, origin, ...rest } = agent;
  return { ...carried.agents[agent.id], ...rest, ...wireOwnership(origin) };
}

/** A project as it goes on the wire, its seats projected with it. `agents` is
 *  reassigned after the spread rather than destructured out of it, so the key
 *  keeps its place in the emitted object and an estate.json diff stays as small
 *  and as readable as the file is meant to be. */
export function savedProject(project: Project, carried: Carried): SavedProject {
  return {
    ...carried.projects[project.id],
    ...project,
    agents: project.agents.map((agent) => savedAgent(agent, carried)),
  };
}

/** The only writer of the estate's flat document fields.
 *
 *  READABLE, never unknown: two flat fields can say a path and a host and
 *  nothing more, and a location the app is still guessing about has no business
 *  on disk wearing the clothes of a fact. */
export function savedDocumentLocation(
  location: ReadableLocation | undefined,
): Pick<SavedPane, 'source' | 'sourceHost' | 'sourceBase'> {
  if (!location) return {};
  if (location.kind === 'local') return { source: location.path };
  return {
    source: location.path,
    sourceHost: location.host,
    ...(location.base ? { sourceBase: location.base } : {}),
  };
}

/** A seat's tabs as they go on the wire: labels, layout, focus and the pane
 *  targets, and nothing that belongs to the run that spawned them. */
export function savedSession(session: Session): SavedSession {
  /* A REVIEW TAB IS NOT WRITTEN (2026-09-25). It is opened from its note, and
   * a restored one would come back as an ordinary pane with nothing in it.
   * NOR IS A BROWSER TAB THAT NEVER GOT AN ADDRESS (2026-09-26): with nothing
   * to reopen it would come back as a terminal. */
  

  const comesBack = (pane: Tab['panes'][number]) => pane.kind !== 'answers' && pane.kind !== 'chooser';
  const kept = session.tabs.filter((tab) => !tab.panes.some(
    (pane) => pane.kind === 'eval' || (pane.kind === 'web' && !pane.url),
  ) && tab.panes.some(comesBack));
  const activeId = session.tabs[session.active]?.id;
  const active = Math.max(0, kept.findIndex((tab) => tab.id === activeId));
  return {
    active: kept.length === session.tabs.length ? session.active : active,
    tabs: kept.map((tab) => {
      const panes = tab.panes.filter(comesBack);
      const whole = panes.length === tab.panes.length;
      const layout: Tab['layout'] = whole
        ? tab.layout
        : panes.length === 1 ? 'single' : tab.layout === 'tri' ? 'h' : tab.layout;
      const focusedPane = tab.panes[tab.focus];
      const focused = focusedPane ? panes.indexOf(focusedPane) : -1;
      const focus = whole
        ? tab.focus
        : focused >= 0 ? focused : Math.min(Math.max(tab.focus, 0), panes.length - 1);
      return {
      label: tab.label,
      layout,
      focus,
      panes: panes.map((pane) => ({
        label: pane.label,
        /* Written only when the pane carries one, the same economy the
         * runtime pane keeps, so an estate with no split panes stays as
         * small and as readable as it was. An EXPLICIT 'lane' is written
         * too: it is what makes a split lane pane an ignore-size viewer,
         * and dropping it would restore a second size voter onto the
         * same tmux session. */
        ...(pane.terminalTarget ? { terminalTarget: pane.terminalTarget } : {}),
        ...savedDocumentLocation(pane.location),
        /* A BROWSER TAB keeps its address and nothing else: the page, his
         * sign ins and his history stay in WebKit's own store on his Mac. */
        ...(pane.kind === 'web' && pane.url ? { url: pane.url } : {}),
        /* ITS PROJECT TOO, so the store its sign ins live in is the same one
         * after a restart. Absent means General. */
        ...(pane.kind === 'web' && pane.url && pane.browserProject ? { browserProject: pane.browserProject } : {}),
      })),
      /* A DOCUMENT TAB says so, and says whether it is pinned. Written only on
       * a document tab, so every other tab is byte identical to what it was. */
      ...(tab.docTab ? { docTab: { pinned: tab.docTab.pinned } } : {}),
      };
    }),
  };
}
