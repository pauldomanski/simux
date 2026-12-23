/* The estate model.
 *
 * DMUX is presentation. CMUX is the engine. AGENTS.md, the constitutions and
 * the loops are the authority. DMUX owns exactly what it created, and nothing
 * else: {@link Agent.origin} is that line, and a seat that says nothing about
 * where its lane came from is adopted.
 *
 * The practical consequence for these types: `workspace` is the only field
 * CMUX cares about, and `status` is derived from a live PTY at runtime — it is
 * never read from, or written to, config.
 */

export type AgentStatus = 'working' | 'waiting' | 'idle' | 'blocked' | 'offline';

export type Runtime = 'Claude Code' | 'Codex' | 'Antigravity' | 'Shell';

export type Register = 'dark' | 'light';


export type Look = 'standard' | 'studio';

export type Layout = 'single' | 'v' | 'h' | 'tri';

/**
 * WHICH SESSION a seat's destroy claim is about, whole.
 *
 * The three stored facts as ONE VALUE, because they are one fact. The stamp is
 * a unix SECOND and two sessions of one name can share it; the id is unique only
 * for the life of one tmux SERVER; and a server that restarts inside one second
 * reissues the id AND stamps it in the same second, so the pair matches a
 * session that no longer exists. Each member covers a hole the other two leave
 * open, which means no member of it is an identity on its own, and a claim that
 * cannot be compared whole is not a weaker claim, it is no claim.
 *
 * It is the shape the core takes too, `dmux_pty::OwnedLaneIdentity`, and that
 * type cannot be built partial or blank. Carrying the same shape on this side is
 * what lets a caller PROVE it holds one before it asks for a destroy, rather
 * than handing over three fields that a boundary somewhere else has to re-check.
 *
 * IT LIVES ON THE MODEL NOW, not in `lib/lanes.ts` where it was declared, and
 * the move is the point of this slice: the seat's own type is what has to refuse
 * a partial identity, because the seat is where a partial one used to be
 * spellable. `lanes.ts` imports it and still owns every RULE about comparing
 * one.
 */
export interface OwnedLaneIdentity {
  /** The `#{session_created}` stamp of the session DMUX made: a unix second. */
  created: number;
  /** Its `#{session_id}` handle: a dollar sign and digits. */
  instance: string;
  /** The `#{pid}` of the tmux server that issued both. */
  server: string;
}



export type LaneOrigin =
  | { kind: 'adopted' }
  | {
    kind: 'created';
    /**
     * WHICH session DMUX made, whole, or absent because it cannot say. Never
     * one or two of the three: {@link OwnedLaneIdentity} is the shape, and
     * `persist` refuses a mangled member by refusing the whole identity.
     */
    identity?: OwnedLaneIdentity;
    /**
     * The account home this lane was created to boot on, an absolute path on
     * the lane host. Written only by the create flow.
     *
     * Absent means DMUX does not know the boot home and must not guess one, so
     * RECREATE is only offered when it is recorded. A recreate that does not
     * know the boot home would run `createLane` with no `--seat`, the script
     * would answer `registered: false`, and every future death would land the
     * operator back on RECREATE forever with each press presented as a
     * restoration it did not deliver.
     *
     * It hangs off `created` rather than off the seat because it describes the
     * lane DMUX made. Left on an adopted seat it would offer RECREATE on a
     * re-pointed seat and mint a lane from a boot home describing something
     * else, which is a rule `useStore.editAgent` used to carry by hand.
     */
    seatHome?: string;
  };

/** The adopted origin, shared because it is immutable and because a seat that
 *  says nothing about where its lane came from is adopted rather than unstated.
 *  Frozen so a reader that reaches for it cannot make it mean something else for
 *  every other seat holding it. */
export const ADOPTED_LANE: LaneOrigin = Object.freeze({ kind: 'adopted' });

/**
 * Do two origins say the same thing?
 *
 * Spelled out rather than compared with `JSON.stringify`, because key order is
 * not part of what an origin means and a stringify would call two identical
 * origins different the day a writer builds one in a different order. The union
 * has four facts in it and this asks about all four, so a member added to
 * {@link LaneOrigin} and forgotten here is a change nothing would notice: keep
 * them together.
 *
 * WHAT IT IS FOR. `useStore.editAgent` asks whether a settlement actually moved
 * the seat, because a save that changes nothing must not write the estate. That
 * used to be six comparisons of nullable fields written out at the call site,
 * which is the shape this slice removed everywhere else.
 */
export function sameLaneOrigin(a: LaneOrigin, b: LaneOrigin): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'created' || b.kind !== 'created') return true;
  if ((a.seatHome ?? '') !== (b.seatHome ?? '')) return false;
  if (!a.identity || !b.identity) return !a.identity && !b.identity;
  return a.identity.created === b.identity.created
    && a.identity.instance === b.identity.instance
    && a.identity.server === b.identity.server;
}

export interface Agent {
  /** Stable presentation id, e.g. 'auditor', 'acme-research'. */
  id: string;
  /**
   * Display name. The operator's to choose, and the only field on this seat
   * they may rename freely.
   *
   * NOT quite presentation only, and the exception is worth knowing before you
   * rename anything: `seatDefinition` in lib/reveal.ts derives the AGENTS.md
   * heading anchor from this string, so a rename moves where OPEN AGENT
   * DEFINITION jumps. It costs a jump, never a boot. What it must never move is
   * {@link Agent.launch} or {@link Agent.workspace} - see the note on `launch`.
   */
  name: string;
  title: string;
  /** The ONLY field CMUX cares about. */
  workspace: string;
  runtime: Runtime;
  model: string;
  /** Derived at runtime from the PTY. Never persisted. */
  status: AgentStatus;
  desc: string;
  /** Initial tab labels, e.g. ['Claude', 'Parity', 'Logs']. */
  tabs: string[];
  /**
   * Is this seat in the Archived drawer rather than its project's live list?
   *
   * Archiving is presentation only. The seat stays inside the same Project
   * record, which is also the durable record of where it came from. Its lane,
   * sessions, images, ownership and evidence remain keyed by the same id.
   * Restoring deletes this flag and returns the seat to that owning project.
   * Absent means active, and only boolean true is read from disk.
   */
  archived?: boolean;
  /**
   * WHERE THIS SEAT'S LANE CAME FROM, and therefore whether DMUX may close it.
   *
   * Always present, because a seat that says nothing about its origin is
   * ADOPTED, which is a named origin and not an absent field. Every seat written
   * before any of this existed reads that way, and that is the whole migration:
   * no data moves and nothing is inferred. {@link LaneOrigin} carries the rest,
   * including why it is one value and not the four flat fields it replaces.
   *
   * ON THE WIRE IT IS STILL FLAT. estate.json keeps `owned`, `ownedSession`,
   * `ownedInstance`, `ownedServer` and `seatHome` exactly as it always wrote
   * them, and `persistence/laneOrigin.ts` is the codec between the two. The
   * audit kept the schema rewrite separate on purpose: an estate.json this build
   * writes still opens in the build before it.
   */
  origin: LaneOrigin;
  /**
   * The directory this seat's lane started in on the lane host.
   *
   * Written from the create receipt, because Add Agent may use a lane CWD that
   * differs from the project's default. Absent means DMUX has no seat-specific
   * base. Terminal links may then use an explicit {@link Project.hostPath}; if
   * neither value exists, a relative lane path is declined rather than rooted
   * at a Mac path or a guessed home directory.
   */
  laneCwd?: string;
  

  launch?: string;
  

  seat?: string;
  /**
   * How much this agent does on its own (DESIGN.md S14). Public edition only.
   * Absent means the agent's own runtime default, which is every estate agent.
   */
  autonomy?: Autonomy;
}



export type Autonomy = 'ask' | 'edits' | 'auto';

export const AUTONOMY_VALUES: readonly Autonomy[] = ['ask', 'edits', 'auto'];

 
export type MachineRuntime = 'dmux' | 'estate';

/**
 * A computer where agents run: This Mac (host `local`) or a server reached
 * over SSH (onboarding PLAN.md, A10). Saved as the top level `machines` list in
 * estate.json, written only when the list is not empty, so an estate with no
 * machines is byte for byte what it was.
 */
export interface Machine {
  /** Stable id, for example `this-mac` or `server-1`. */
  id: string;
  /** What DMUX calls it: "This Mac", or the name the person gave a server. */
  label: string;
  /** `local` for This Mac, otherwise the host field ssh is given. */
  host: string;
  

  runtime: MachineRuntime;
  /** When it was added, ISO 8601 UTC. */
  addedAt: string;
}



export interface SeatIdentity extends Pick<Agent, 'name' | 'title' | 'desc'> {
  launch: string;
}

/** Runtime metadata changed by Edit agent without moving or restarting a pane. */
export type SeatRuntimeEdit = Pick<Agent, 'runtime' | 'model'>;

/**
 * THE PAGE OF A PROJECT'S BROWSER, as the store holds it (browser build 1,
 * 14 Oct 2026): the project's id, or null for General's browser (a lane in no
 * project); the address, '' until he goes somewhere; and the title the page
 * reported. Nothing else yet. It lives in the store under its view name
 * (`lib/browserPage`), never in a seat's tabs, so the older tab strip never
 * shows it. Its address and title are written to the estate file and put
 * back at launch since the basics batch (15 Nov 2026, lib/browserPagesSaved);
 * the project is the view name's own and is not written. The page loads only
 * when he opens the browser.
 */
export interface BrowserPage {
  project: string | null;
  address: string;
  title: string;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  branch: string;
  

  prefix?: string;
  /** True only for Dovetail — uses the D.AI emblem rather than a logo file. */
  brand?: boolean;
  /** Yours or a client's: `own` draws a rounded square on the left side, `client` a ring. Absent means the locked
   *  names table's `projects` seed, else a client (read it through `lib/projectKind`). */
  kind?: 'own' | 'client';
  

  host?: string;
  /**
   * The project's directory ON THE LANE HOST, when it differs from `path`.
   *
   * TWO MACHINES, TWO PATHS, and this field exists because one value was being
   * asked to be both. `path` is the MAC path: it is what OPEN REPOSITORY
   * reveals and what a pane's local PTY starts in. A lane runs on `host`, and a
   * Mac path is meaningless over there. Codex proved the cost in R14-P1-3, with
   * `/Users/operator/Documents/dmux` sent to the workspace server as a lane's working
   * directory. The server does not have it, so the lane was created in
   * `/home/operator` and `.lanes.conf` recorded THAT as the project's own
   * directory: a wrong fact written into the estate's registry, where every
   * later heal reads it.
   *
   * ABSENT MEANS "THE SAME STRING", which is why nothing written before this
   * field existed changes behaviour. That is a DEFAULT and not a claim about any
   * host - the paragraph above is a project where the two paths differ, so a
   * sentence here calling them the same everywhere would be refuted eight lines
   * up. What proves the directory is there is the create receipt, and the
   * lifecycle script refuses rather than substituting when it is not.
   */
  hostPath?: string;
  

  transport?: 'ssh';
  

  archived?: boolean;
  

  archivePressAt?: number;
  

  chat?: ChatWorkspace;
  agents: Agent[];
}

/**
 * The project's chat workspace: one host and one directory on it.
 *
 * IT IS A PAIR AND NEVER A SINGLE FIELD, for the reason `Project.hostPath`
 * exists at all: one string asked to be both a Mac path and a server path cost
 * the estate a lane created in the wrong directory (R14-P1-3). A directory
 * without the machine it is on is half a fact.
 *
 * `host` BLANK IS THE ESTATE SERVER, the same reading `Project.host` has, and
 * it is the reading that carries the whole feature: the workspace server is the
 * machine with `~/headroom` on it, so a blank chat host is a thread whose
 * login the router may rotate between turns. A named host is a machine with
 * its own single login, which is honest and is not rotation.
 */
export interface ChatWorkspace {
  /** The ssh target the chat turn runs on. Blank is the workspace server, which
   *  is the host that can rotate this thread's login. */
  host: string;
  /** The directory on that host the turn runs in. Absolute, or a `~` path the
   *  far side expands for itself. It is still the ladder's FIRST RUNG and not
   *  a demand: a host that does not have it runs the turn in the project's own
   *  lane pane or at its own home and says so (`SeatWorkspaceRung`). */
  cwd: string;
}



export type PaneKind = 'chooser' | 'terminal' | 'doc' | 'web' | 'answers' | 'eval';



export interface EvalOf {
  host: string;
  lane: string;
  file: string;
}

/** Where a terminal process lives. Missing means the seat lane so panes saved
 * before terminal targets existed keep their exact behavior. */
export type TerminalTarget = 'lane' | 'mac' | 'estate';

/** The base used to turn a relative document link into `source`.
 *
 *  It travels with the source so a failed remote read can name both the base
 *  and the code path that supplied it. Absent means no base was applied or
 *  recorded for that source. */
export interface DocSourceBase {
  path: string;
  from: 'terminal working directory' | 'document directory' | 'answer note convention';
}

/** WHY the app believes a path is on a machine it cannot prove it is on.
 *
 *  A HINT IS NOT A FACT AND THIS TYPE EXISTS TO KEEP THE TWO APART. The app
 *  has exactly one hint rule and it is a good one: `/Users/` and
 *  `/var/folders/` are macOS roots with no Linux counterpart, so a path under
 *  either, seen on a Linux lane, is very probably his Mac's. Very probably is
 *  not certainly, and the estate has paid twice for the difference. The server
 *  carries a real `/Users/operator/Documents` tree of its own, and it also mounts
 *  his Mac at `/home/operator/mac`, where the file IS on his Mac and the
 *  path is spelled exactly like the server's own.
 *
 *  `path` is where the file would be ON `machine`, which is not always the
 *  path it was seen as: a mounted file is `/home/operator/mac/...` to the
 *  server and `/Users/operator/...` to the Mac, and both spellings are true. */
export interface MachineHint {
  /** The machine the hint points at. Only the Mac has a hint rule today. */
  machine: 'mac';
  /** The path on that machine. */
  path: string;
  /** WHAT KIND OF THING THE HINT IS, which is what a reader acts on.
   *
   *  `root` is a GUESS from the path's spelling: the path is under a macOS
   *  only root, so the lane it was seen on very probably cannot reach it at
   *  all. Acting means reading it off the Mac instead.
   *
   *  `mount` is a FACT about a copy, and the seen host is not wrong: the file
   *  is addressable on it at the path as seen, and the same bytes are on his
   *  Mac at {@link MachineHint.path}. Nothing has to move for a read to work,
   *  so a reader keeps the seen host and `lib/docLocalFirst` decides at the
   *  read whether the Mac's copy is the faster one. */
  from: 'root' | 'mount';
  /** The rule that produced it, in words a plaque can print. */
  why: string;
}

/** WHERE a document a pane shows actually lives: this Mac, or a named lane
 *  host reached through a base. A present host includes the empty string,
 *  which means the estate's default lane host.
 *
 *  A location a reader can actually be pointed at. Every fetch, every save and
 *  every pane takes one of these two, because both name a filesystem and a path
 *  on it without anything left to decide. */
export type ReadableLocation =
  | { kind: 'local'; path: string }
  | { kind: 'remote'; host: string; path: string; base?: DocSourceBase };

/** THE SAME QUESTION WITH THE HONEST THIRD ANSWER ADDED.
 *
 *  Task 168, ruling 1: a type that cannot say unknown forces every reader to
 *  guess, and the app's shape rule was that guess wearing a constant's clothes.
 *  A resolver handed a path NOBODY DECLARED may now say so, and carry both the
 *  facts it does hold: the host whose screen the text appeared on, at which the
 *  path is addressable, and the hint about which machine the bytes are really
 *  on. Ruling 4: only a resolver permitted to hold both can describe the mount,
 *  which is server addressable AND Mac originated at the same time.
 *
 *  IT IS A RESOLVER'S ANSWER, NEVER A PANE'S STATE. A surface that must read
 *  the file resolves it first through `lib/termLinks.actOnHint`, which is the
 *  ONE place the app is allowed to act on a hint, so the guess has a name, a
 *  single call site and a test rather than being spread through the readers. */
export type DocumentLocation =
  | ReadableLocation
  | { kind: 'unknown'; path: string; seenOn: string; hint: MachineHint; base?: DocSourceBase };

export interface Pane {
  /** This pane, for as long as it exists. See {@link mkPane}. */
  id: string;
  label: string;
  /** Handle for the PTY backing this pane. Empty until the core spawns one. */
  ptyId: string;
  /** What this pane shows. Absent means `terminal`, which is what every pane
   *  written before the split surface existed was. */
  kind?: PaneKind;
  /** Which process a terminal pane opens. Meaningless for other pane kinds. */
  terminalTarget?: TerminalTarget;
  /** What a `doc` pane is pointed at, including whose filesystem owns
   *  the path. Meaningless for other pane kinds and absent there.
   *
   *  READABLE, never unknown: a pane is pointed at a file to read, so whatever
   *  the app was going to do about a hint it has already done. That keeps the
   *  estate's flat `source` and `sourceHost` fields able to say everything a
   *  pane holds, and it keeps a guess from being written to disk as a fact. */
  location?: ReadableLocation;
  /** What an `eval` pane is reviewing. Absent on every other pane kind. */
  evalOf?: EvalOf;
  

  url?: string;
  /** WHICH PROJECT'S BROWSER A `web` PANE BELONGS TO: the id of the project of the
   *  lane it was opened from, which names the WebKit data store its sign ins live
   *  in (`dmux_webtab::store_for`). ABSENT MEANS GENERAL, the store every tab used
   *  before projects had their own: a tab opened from no lane or from a lane in no
   *  project, and a tab restored from a row written before this field existed.
   *  It IS written to the estate file on a browser tab, and read back only when it
   *  is shaped like a project id, so a project's tab keeps its sign ins across a
   *  restart. Absent on every other pane kind. */
  browserProject?: string;
  

  inboxLane?: { host: string; lane: string } | null;
}

/** A location is one sum type instead of three optional fields that can drift
 *  out from under each other.
 *
 *  It earns its place first as a KEY, not as storage. A doc pane fetches over
 *  the network, both to read a file and, in BRING TO MAC, to pull a file it
 *  will not draw, and a pane is reused for a second document while the first
 *  fetch is still in the air. A fetch that settles late has to land on the
 *  document it was asked about and no other, so its answer is tagged with
 *  `documentKey` at the moment it is issued and dropped once the location has
 *  moved on. A settle that crosses documents is that same wrong-host bug
 *  wearing a clock in place of a path.
 *
 *  ABSENT host is the Mac and a PRESENT host is a lane, the empty string among
 *  lane values being a real one that means the estate's default host, exactly
 *  as the estate file reads it. So `local` and `remote` split on host presence
 *  and never on its truth. The estate codec alone folds the flat wire fields
 *  into this type and unfolds them on save. */

/** The canonical request key for a document location. Two locations that name
 *  the same file on the same filesystem through the same base share a key, and
 *  any difference in kind, host, path or base gives a different one. A late
 *  network answer carries the key it was issued under, and the surface keeps it
 *  only while that key still names what the pane is showing.
 *
 *  Built as a JSON array so every field is quoted and escaped: no separator a
 *  path or host could itself contain can forge a collision, and a path that
 *  literally holds the delimiter cannot be made to key as a different document.
 *  `null` fills the two base slots for an absent base, which stays distinct
 *  from a base whose own fields are empty strings, with the same care that
 *  keeps an empty remote host distinct from a local location. */
export function documentKey(location: DocumentLocation): string {
  if (location.kind === 'local') return JSON.stringify(['local', location.path]);
  /* AN UNKNOWN IS A THIRD ANSWER ABOUT THE PATH, not a remote one missing a
   * host, and its hint is part of what the app is about to do with it. Two
   * unknowns whose hints point at different files would be acted on
   * differently, so they are not one document. Before the arm existed they
   * both fell into the branch below, keyed as a remote with a null host, and
   * the whole hint was dropped. */
  if (location.kind === 'unknown') {
    return JSON.stringify([
      'unknown',
      location.seenOn,
      location.path,
      location.hint.machine,
      location.hint.path,
      location.hint.why,
      location.base?.from ?? null,
      location.base?.path ?? null,
    ]);
  }
  return JSON.stringify([
    'remote',
    location.host,
    location.path,
    location.base?.from ?? null,
    location.base?.path ?? null,
  ]);
}

/** A pane's kind, with the default applied. One reading, so a pane written
 *  before `kind` existed cannot be mistaken for something other than the
 *  terminal it is. */
export function paneKind(pane: Pick<Pane, 'kind'>): PaneKind {
  return pane.kind ?? 'terminal';
}

/** Does this pane carry its own composer? Only a terminal does.
 *
 *  IT ANSWERS ABOUT THE PANE AND NEVER ABOUT THE RUNTIME. `ComposerDock` reads
 *  it for the send gate and the life banner, which ask whether there is a PTY to
 *  type into. Which SURFACE draws the composer is the seat's declared runtime
 *  (`nativeComposer`), and the two were briefly combined: a Claude Code seat then
 *  restored the whole DMUX composer whenever a doc or a questions pane took the
 *  focus. Keep them apart. */
export function paneTerminalTarget(
  pane: Pick<Pane, 'kind' | 'terminalTarget'>,
): TerminalTarget {
  return pane.terminalTarget ?? 'lane';
}

export function paneHasComposer(
  pane: Pick<Pane, 'kind' | 'terminalTarget'>,
): boolean {
  return paneKind(pane) === 'terminal' && paneTerminalTarget(pane) === 'lane';
}

/**
 * Mint a pane with an identity that does not move.
 *
 * Everything else about a pane is positional — its index in `panes`, its cell
 * in the grid, its label — and every one of those shifts the moment a sibling
 * closes. Closing the first of two splits used to renumber the survivor from 1
 * to 0, which was enough to make React reuse the closed pane's component for
 * the surviving pane and leave the live terminal parked offscreen behind an
 * empty frame. A React key, the xterm registry and the spawn callback all have
 * to be able to say WHICH pane they mean after that shift; only this can.
 *
 * Runtime-only, exactly like `ptyId`. A restored pane is a new pane with a new
 * terminal, so an id read back off disk would name a terminal that does not
 * exist — which is the same lie as a stale PTY id, and estate.json holds
 * neither.
 */
let paneSerial = 0;
export function mkPane(
  label: string,
  kind: PaneKind = 'terminal',
  terminalTarget?: TerminalTarget,
): Pane {
  paneSerial += 1;
  return {
    id: `pane-${paneSerial}`,
    label,
    ptyId: '',
    // Written only when it is not the default, so an estate file stays as
    // small and as readable as it was.
    ...(kind === 'terminal' ? {} : { kind }),
    ...(kind === 'terminal' && terminalTarget ? { terminalTarget } : {}),
  };
}



export interface Tab {
  /** Minted by {@link mkTabId}. Unique for the life of the window. */
  id: string;
  label: string;
  layout: Layout;
  /** Index into `panes` of the focused pane. */
  focus: number;
  panes: Pane[];
  

  docTab?: DocTab;
}

/**
 * What a DOCUMENT TAB knows about itself beyond an ordinary tab.
 *
 * `pinned` is his "have it pinned and refer to it": a pinned tab sits at the
 * left of the document tabs, draws no close mark, and refuses `closeTab`, so a
 * stray press or the Delete key cannot lose it. Every tab in a seat's session
 * is written to the estate file and restored after a restart, a document tab
 * included, and its pane reads the file again when it is next shown.
 */
export interface DocTab {
  pinned: boolean;
}

/** The tab serial, beside the pane serial above and kept for its reasons. */
let tabSerial = 0;

/** One tab identity. Every construction of a {@link Tab} calls this, including
 *  the two in `lib/persist` that rebuild a session off the estate file. */
export function mkTabId(): string {
  tabSerial += 1;
  return `tab-${tabSerial}`;
}

/** One session per agent, keyed by agent.id. Never reset on seat switch. */
export interface Session {
  active: number;
  tabs: Tab[];
}

/** A logo shipped with the app, keyed by project id. */
export interface LogoSpec {
  src: string;
  /** background-size — 'cover' or a percentage for wordmarks needing air. */
  size: string;
  /** The ground the mark sits on. */
  bg: string;
}

/* WHAT ESTATE.JSON HOLDS IS NOT DECLARED HERE.
 *
 * This file owns the LIVE estate: the project, the seat, the tab and the pane
 * the app works with. The wire shape those become on disk, the version number
 * that names it, the keys this build claims and the projections that emit a
 * row all belong to `lib/persistence/estateContract.ts`.
 *
 * There used to be a `PersistedEstate` interface here that said it was the
 * persisted shape and was not. Nothing imported it, so nothing made it true,
 * and by the time the simplification audit read it the real file had gained
 * `tooltips`, three answers keys and `surfaces` that it did not mention, and it
 * still denied that an operator's own keys ride through a save untouched. A
 * second declaration of a wire format is not documentation, it is a claim
 * nobody has to keep, so it is gone rather than corrected.
 */

/** What a seat actually runs to come online: its own line, or the default.
 *
 *  The one place the frontend spells that default, so a pane, an inspector and
 *  an exit plaque cannot disagree about which command a seat is running. The
 *  core has the same rule in `dmux_pty::default_launch`, and
 *  `tests/launch.test.ts` holds the two spellings together.
 *
 *  SINCE FW1 (size ownership, 2026-08-18) the default carries `--own-size`:
 *  DMUX's attach is the lane's one size voter, so the shared tmux window
 *  follows this pane's grid and the accounts bar cannot sit below a viewport
 *  tmux is panning for a smaller client. Only the DEFAULT carries the flag; a
 *  line the operator typed runs exactly as typed. */
export function launchLine(agent: Pick<Agent, 'workspace' | 'launch'>): string {
  const own = agent.launch?.trim();
  return own || `online --own-size ${agent.workspace}`;
}

export const MAX_PANES = 3;

/* Terminal type size, in px.
 *
 * One copy of the range, because four surfaces have to agree about it: the
 * store clamps to it, persistence refuses a file outside it, and the palette
 * and the menu may only offer a row while it would still move. R12-P1-1 was
 * what happens when a setter exists and no surface reaches it — the size was
 * remembered perfectly and the operator could not change it.
 */
export const TERMINAL_SCALE_MIN = 11;
export const TERMINAL_SCALE_MAX = 16;
/** What `Actual size` returns to, and what a fresh estate starts at. */
export const TERMINAL_SCALE_DEFAULT = 13;
