/* Creating and destroying a lane.
 *
 * DMUX asks; it does not implement. The far side is
 * `scripts/lane-lifecycle.py` on whichever host the project uses, and that
 * script owns the estate policy: creating a lane is a tmux session PLUS a
 * manifest declaration PLUS a `.lanes.conf` registration, and the two registry
 * writes are the ones that make it survive. Read its header before changing
 * anything here.
 *
 * THE ONE RULE THIS FILE EXISTS TO HOLD. A session is destroyed only when DMUX
 * created it. Most seats in this estate are ADOPTED - they map onto lanes that
 * existed long before DMUX and that other things depend on - so deleting the
 * Sales seat from a UI must never kill the live sales pipeline lane. The
 * seat's `origin` is that boundary, and a seat that says nothing is adopted.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { SAFE_LANE_NAME } from './launchTarget';
import { ESTATE_BUILD, isPublicEdition } from './edition';
import { LANE_CREATE_CLOSED, notedPressCopy } from './pressCopy';
import type { Agent, ChatWorkspace, OwnedLaneIdentity, Project, Runtime } from '../types/estate';

/** A stored envelope line, with its newline intact, and the file it came from. */
export interface LifecycleReceipt {
  line: string;
  path: string;
}

export function readLifecycleReceipt(name: string, event: 'create' | 'destroy'): Promise<LifecycleReceipt> {
  return invoke<LifecycleReceipt>('read_lifecycle_receipt', { name, event });
}

/** What one readable `.lanes.conf` lookup proved. An absent or unreadable file
 * proves neither row presence nor row absence. */
export type RegistryFact = 'registered' | 'unregistered' | 'unknown';

interface LaneResultBase {
  ok: true;
  session: string;
}

export type ClaudeModelFamily = 'opus' | 'fable' | 'sonnet' | 'haiku';
export interface ModelPinReceipt {
  family: ClaudeModelFamily;
  at: string;
  source: 'Add Agent operator pick';
  path: string;
  backup?: string;
}

/** A changed Claude choice on the estate is a lane pin, never a seat setting. */
export function addAgentModelPin(host: string, runtime: Runtime, model: string, changed: boolean): ClaudeModelFamily | undefined {
  if (host.trim() || runtime !== 'Claude Code' || !changed) return undefined;
  const family = model.trim().toLowerCase().split(/\s+/)[0];
  return ['opus', 'fable', 'sonnet', 'haiku'].includes(family) ? family as ClaudeModelFamily : undefined;
}

/** The create verb's receipt, and no field produced only by another verb. */
export interface CreateLaneResult extends LaneResultBase {
  modelPin?: ModelPinReceipt;
  asked?: string;
  renamedByTmux?: boolean;
  cwd?: string;
  /** The far side MADE the working folder for this lane (`--make-cwd`). */
  cwdCreated?: boolean;
  /** The account home the lane was made on, as the far side used it. */
  seatHome?: string;
  declared?: boolean;
  declaredNote?: string;
  registry: RegistryFact;
  /** Whether the LANE HOST has a `.lanes.conf` at all.
   *
   *  Told apart from `registry`, which answers `unknown` both for a host that
   *  has no registry and for one whose registry could not be read. A client box
   *  cannot register a lane and cannot heal one, so a create there is complete
   *  without a row; a server that failed to read its own registry is a fault and
   *  its lane is not complete. One field, two different acts. */
  hostRegistry?: boolean;
  registeredNote?: string;
  boot?: string;
  rowExisted?: boolean;
  bootNote?: string;
  rowUpgraded?: boolean;
  bootMissing?: boolean;
  booted?: true;
  created?: number;
  instance?: string;
  server?: string;
}

/** A cancel revoke proved its create token and removed that lane. */
export interface RevokeLaneResult extends LaneResultBase {
  revoked: true;
  undeclared?: boolean;
  unregistered?: boolean;
  undeclaredNote?: string;
  unregisteredNote?: string;
  partialNote?: string;
}

/** The destroy verb's receipt, and no create or status fields. */
export interface DestroyLaneResult extends LaneResultBase {
  undeclared?: boolean;
  unregistered?: boolean;
  undeclaredNote?: string;
  unregisteredNote?: string;
  partialNote?: string;
  wasRunning?: boolean;
  existed?: boolean;
}

/** The status verb's point receipt, and no fields produced by an acting verb. */
export interface StatusLaneResult extends LaneResultBase {
  running?: boolean;
  declared?: boolean;
  registry: RegistryFact;
  created?: number;
  instance?: string;
  server?: string;
}

export type LaneResult = CreateLaneResult | RevokeLaneResult | DestroyLaneResult | StatusLaneResult;

export type LaneLifecycle<T extends LaneResult = LaneResult> =
  | { kind: 'transportMissing' }
  /**
   * The far side spoke and said no.
   *
   * CREATE FLAGS OF A REFUSAL BODY SURVIVE THE READ because they are facts that
   * decide field copy or exact rollback, not server prose for the operator.
   *
   * `existed` is `lane-lifecycle.py` refusing to adopt a session that is already
   * running - the estate telling DMUX the NAME IS TAKEN, which is a named state
   * on the lane field (§5.2) and good news to a RECREATE.
   *
   * `cwdMissing` is the script refusing a working directory that is not on the
   * lane host. It used to have nothing to say, because the script silently swapped
   * the missing path for the home directory and REGISTERED the swap (R14-P1-3), so
   * a project lane was created in `/home/operator` and the registry recorded
   * that as the project's directory. Now it refuses, and this flag is what puts
   * the refusal on the LANE CWD field rather than in a sentence about the lane.
   *
   * `bootMissing` is the script refusing a boot verb it cannot execute on the
   * lane host. Column 5 would name a program that is not there and lane-heal
   * would exec it, so the create is refused rather than quietly writing a Codex
   * seat that heals as Claude. It is a fact about THIS APP's deployment on that
   * host and not about the operator's name, cwd or seat, so it is carried out
   * separately and drawn beside the runtime choice rather than in the lane
   * name's slot, which §5.2 reserves for name states.
   *
   * Everything else a refusal carries is a sentence for the operator and stays in
   * `detail`. Absent means the refusal was about something else, never that the
   * question was not asked.
   */
  | {
    kind: 'refused'; detail: string;
    existed?: boolean; cwdMissing?: boolean; bootMissing?: boolean;
    seatMissing?: boolean; bootFailed?: boolean; registryMismatch?: boolean;
    /** The far side's code for WHY a folder cannot be a lane folder there
     *  (`lane-lifecycle.py` FOLDER_PROBLEMS), beside `cwdMissing`. */
    cwdRefused?: string;
    /** The account named or routed is held for other work (the A3 gate). */
    seatReserved?: boolean;
    /**
     * THE HOST WAS NEVER HEARD FROM. The core returned no JSON body: ssh could
     * not connect, the transport refused, or the call threw. Add Agent reads
     * this as the server being out of reach, unless the detail is one of the
     * core's own sentences, which the core writes before any host is asked.
     */
    unreached?: boolean;
    

    rebuilt?: boolean;
    /** Revoke found no lane carrying this create token. */
    tokenMismatch?: boolean;
  }
  | { kind: 'done'; result: T };

interface RawLifecycleEnvelope {
  kind: 'transportMissing' | 'refused' | 'done';
  detail?: string;
  json?: string;
}

/**
 * THE CODEX BOOTER THIS REPO SHIPS, at the path it is deployed to.
 *
 * `~` is the LANE HOST's home directory and not this Mac's, which is why it
 * travels unexpanded: `lane-lifecycle.py::resolve_boot` expands it over there,
 * checks the file is executable over there, and refuses the create when it is
 * not. A tilde resolved here would name a directory on the wrong machine.
 *
 * It sits beside `lane-lifecycle.py` because the estate's other codex booter,
 * `~/.dmux/bin/auditor-boot.sh`, is hardcoded to the sworn witness's brief and
 * model, and `~/.dmux/bin` is the steward's seam, which an app does not write
 * into. The steward blessed this one IN PLACE on 2026-08-16:
 * `~/.dmux/bin/codex-lane-boot.sh` is a symlink to the repo file, so the
 * estate and the app run the same bytes and there is still one source. Read
 * `scripts/codex-lane-boot.sh` for what it does and how the two differ.
 *
 * MEASURED 2026-09-18, AND THE SENTENCE ABOVE IS NOW HALF TRUE. That estate
 * symlink points at `~/dmux/scripts/codex-lane-boot.sh`, and this constant no
 * longer does: the app reads the SHIPPED tree, because ~/dmux on this server is
 * whichever worktree happens to sit there. The two files are byte identical
 * today, so nothing diverges yet, and repointing the estate symlink at
 * ~/.dmux/shipped is the steward's seam to move, not the app's. Until it does,
 * "one source" means one source for the app.
 */
export const CODEX_BOOTER = '~/.dmux/runtime/current/scripts/codex-lane-boot.sh';



export function codexModel(plan: string): string {
  return /\bpro\b/i.test(plan) ? 'gpt-5.6-sol' : 'gpt-5.5';
}

/**
 * The column-5 boot verb a Codex lane is registered with.
 *
 * The lane name is diagnostic text for the booter's corpse marker; the model is
 * the decision this dialog took and the one it stamps on the seat, so the seat's
 * MODEL and the process that boots cannot disagree. A Claude or Shell seat sends
 * nothing, which the script writes as `-`; lane-heal's own reading of `-` is
 * `lane-boot.sh`, which boots Claude Code, and that IS the intent for those two.
 */
export function codexBootVerb(lane: string, model: string): string {
  /* A MODEL THE BOOTER WOULD NOT RECOGNISE IS LEFT OFF, not passed on. Codex
   * model ids are lowercase (`gpt-5.5`, `gpt-5.6-sol`); `GPT-5` is the LABEL
   * this app used to draw before R14-P1-1, and it is still sitting on every
   * Codex seat created under that build. Handed to `codex -m` it is a lane that
   * 400s on its first turn, so a RECREATE of such a seat sends no model and the
   * booter's own documented default applies instead. */
  const known = /^gpt-[a-z0-9.-]+$/.test(model.trim()) ? ` ${model.trim()}` : '';
  return `${CODEX_BOOTER} ${lane}${known}`;
}

/** The registry boot verb for one runtime. */
export function laneBootVerb(runtime: Agent['runtime'], lane: string, model: string): string {
  if (runtime === 'Codex') return codexBootVerb(lane, model);
  if (runtime === 'Shell') return '/bin/bash';
  return '';
}

/**
 * The host-side working directory a project's lanes start in.
 *
 * TWO PATHS, NOT ONE, and this function is the whole of the separation. `path`
 * is the MAC path: it is what OPEN REPOSITORY reveals and what a pane's local
 * PTY starts in. The lane runs on another machine, and R14-P1-3 is what happened
 * while one field played both parts: `/Users/operator/Documents/dmux` was sent to
 * the workspace server, which does not have it. `hostPath` is the declared host-side
 * path when a project has one; falling back to `path` keeps every project written
 * before this field existed behaving exactly as it did, on the hosts where the
 * two genuinely are the same string.
 */
export function hostCwdFor(project: Pick<Project, 'path' | 'hostPath'> | undefined): string {
  // Trimmed BEFORE the fallback, not after: a `hostPath` of spaces is truthy,
  // so trimming last let a whitespace-only value swallow a perfectly good
  // `path` and send the lane host an empty working directory.
  return (project?.hostPath ?? '').trim() || (project?.path ?? '').trim();
}

/**
 * A LANE NAME THIS APP MAY PUT IN A REMOTE COMMAND, mirrored from
 * `dmux_pty::is_shell_safe`: not empty, at most forty characters, and nothing
 * but ASCII letters, digits, `-` and `_`.
 *
 * MIRRORED SO A DOOMED TURN NEVER LEAVES THIS MAC, the same job
 * `lanePins.agentIdPinnable` does for an agent id. The core's own refusal
 * stays the backstop, because a mirror that drifts is worse than no mirror,
 * and this copy exists only to keep a round trip that can only end in a
 * refusal off the wire.
 *
 * IT IS NOT {@link SAFE_LANE_NAME}, and the two say different things. That one
 * is the name `lane-lifecycle.py` will CREATE, so it also insists on an
 * alphanumeric first character; this one is the name the core will SEND. A
 * lane called `_ops` was adopted, not created, and every verb this app has
 * still works on it.
 */
export function laneNameSendable(name: string): boolean {
  return /^[A-Za-z0-9_-]{1,40}$/.test(name.trim());
}



export function projectLane(project: Pick<Project, 'agents'> | undefined): string {
  /* `laneNameSendable` refuses a blank, so it carries the old "a seat without
   * a workspace names no lane" test as well as the new one. */
  const seat = (project?.agents ?? []).find((a) => !a.archived && laneNameSendable(a.workspace));
  return seat?.workspace.trim() ?? '';
}

/** One account home that can back a newly registered lane. */
export interface CreateLaneSeat {
  name: string;
  home: string;
  plan?: string;
}

/**
 * Derive the account for Add Agent without inventing a second router.
 *
 * An active sibling of the same runtime is the project-local default. If there is
 * none, the account named by headroom is resolved through the host roster so
 * the value sent to create is the account home required by `.lanes.conf`.
 */
export function createLaneSeat(
  project: Pick<Project, 'agents'> | undefined,
  runtime: Agent['runtime'],
  routedName: string,
  seats: readonly CreateLaneSeat[],
): { home: string; plan: string } | null {
  const sibling = (project?.agents ?? []).find((agent) => (
    !agent.archived
    && agent.runtime === runtime
    && agent.origin.kind === 'created'
    && Boolean(agent.origin.seatHome?.trim())
  ));
  if (sibling?.origin.kind === 'created' && sibling.origin.seatHome?.trim()) {
    const home = sibling.origin.seatHome.trim();
    const rosterSeat = seats.find((seat) => seat.home.trim() === home);
    return { home, plan: rosterSeat?.plan?.trim() ?? '' };
  }
  const routed = routedName.trim();
  const estateDefault = seats.find((seat) => seat.name === routed && seat.home.trim());
  return estateDefault
    ? { home: estateDefault.home.trim(), plan: estateDefault.plan?.trim() ?? '' }
    : null;
}



export function projectHost(project: Pick<Project, 'host'>): string {
  return canonicalHost(project.host);
}

/** THE RESERVED HOST FOR THIS MAC (onboarding PLAN.md A3). A project whose host
 *  is exactly this word runs its lanes on the Mac DMUX runs on, with no ssh.
 *  Mirrors `dmux_pty::transport::LOCAL_HOST`; `tests/lanesLocalHost.test.ts`
 *  holds the two together. `localhost` and `Local` are not it: they are
 *  machine names and keep the ssh road, exactly as the core reads them. */
export const LOCAL_HOST = 'local';

/** What a person reads for the host `local` (DESIGN.md section 3, Machine). */
export const THIS_MAC = 'This Mac';

/** Is this host field This Mac? The core's own test: the exact word after the
 *  core's trim (`transport::is_local_host`). */
export function isLocalHost(host: string | undefined): boolean {
  return canonicalHost(host) === LOCAL_HOST;
}

/** The core's sentence for a blank host in the public edition, said before any
 *  process starts (`dmux_pty::edition::CHOOSE_A_MACHINE`). */
export const CHOOSE_A_MACHINE = 'Choose a machine for this project first.';

 
/** A value no real path can match (a path cannot hold a NUL), for the estate-only paths in a public build. */
const NO_PATH = '\u0000';

export const MAC_DOCUMENTS = ESTATE_BUILD ? '/Users/operator/Documents' : NO_PATH;

/** The workspace server's mount point for his Mac. Everything under it is sshfs
 *  over the reverse tunnel, so it is present exactly while the Mac is home and
 *  the tunnel is up. */
export const SERVER_MAC_MOUNT = ESTATE_BUILD ? '/home/operator/mac' : NO_PATH;

/** His Documents folder, as the workspace server sees it through that mount. */
export const SERVER_MAC_DOCUMENTS = `${SERVER_MAC_MOUNT}/Documents`;

/**
 * HIS MAC FOLDER, SPELLED FOR THE ESTATE SERVER, or blank when the path he
 * gave is not one the server can reach.
 *
 * `/Users/operator/Documents/AcmeClientA` and `~/Documents/AcmeClientA` are the same
 * directory said two ways, and the server sees both at
 * `/home/operator/mac/Documents/AcmeClientA`. Both spellings are accepted
 * because both are in his estate already: he types `~/Documents/...` into
 * project records on his Mac and the create dialog writes `/Users/operator/...`.
 *
 * ONLY DOCUMENTS IS MOUNTED, so only Documents maps. A path anywhere else on
 * the Mac has no server spelling at all, and answering one would name a
 * directory that will never exist there. Blank is the whole refusal, and the
 * caller says what it means to the operator.
 *
 * A `..` SEGMENT IS REFUSED RATHER THAN NORMALISED. `~/Documents/../.ssh` is a
 * path that leaves the mount, and the honest answer to "where is that on the
 * server" is that this function does not know: the operator has typed a walk
 * out of the one folder that maps.
 */
export function macFolderOnServer(macPath: string): string {
  const path = macPath.trim().replace(/\/+$/, '');
  if (!path) return '';
  if (path.split('/').includes('..')) return '';
  const rest = path === MAC_DOCUMENTS || path === '~/Documents'
    ? ''
    : path.startsWith(`${MAC_DOCUMENTS}/`)
      ? path.slice(MAC_DOCUMENTS.length + 1)
      : path.startsWith('~/Documents/')
        ? path.slice('~/Documents/'.length)
        : null;
  if (rest === null) return '';
  return rest ? `${SERVER_MAC_DOCUMENTS}/${rest}` : SERVER_MAC_DOCUMENTS;
}

/**
 * THE SAME FACT READ THE OTHER WAY: a server path that IS a file on his Mac.
 *
 * `/home/operator/mac/Documents/AcmeClientA/day31.html` and
 * `/Users/operator/Documents/AcmeClientA/day31.html` are one file. The server sees it
 * over sshfs through the reverse tunnel; the Mac has it on its own disk. So a
 * chat door pointed at the first can be answered by reading the second, which
 * is a disk read instead of a round trip out to the server and back through the
 * tunnel to the very machine that is asking.
 *
 * THIS IS NOT A GUESS ABOUT A PATH'S SHAPE, and that distinction is the whole
 * of why it is allowed where `chatDeliveryTarget` forbids one. The mount is a
 * fact this estate already writes down in {@link macFolderOnServer}: only
 * Documents is mounted, and it is mounted at exactly one place. Every other
 * server path answers blank, because every other server path names a directory
 * that has no copy on the Mac at all.
 *
 * A `..` SEGMENT IS REFUSED RATHER THAN NORMALISED, for the reason its twin
 * gives: a path with a walk out of the mount in it is one this function does
 * not know the answer for.
 */
export function serverFolderOnMac(serverPath: string): string {
  const path = serverPath.trim().replace(/\/+$/, '');
  if (!path) return '';
  if (path.split('/').includes('..')) return '';
  if (path === SERVER_MAC_DOCUMENTS) return MAC_DOCUMENTS;
  if (!path.startsWith(`${SERVER_MAC_DOCUMENTS}/`)) return '';
  return `${MAC_DOCUMENTS}/${path.slice(SERVER_MAC_DOCUMENTS.length + 1)}`;
}

/** Is this server path inside the Mac mount, so its absence is the TUNNEL and
 *  never a typo? The dialog reads it to know which choice a saved project is
 *  sitting on, and the core has its own copy for the sentence it composes
 *  (`is_mounted_mac_path`), because a notice is written where the rung is
 *  known. */
export function isMountedMacPath(cwd: string): boolean {
  const path = cwd.trim();
  return path === SERVER_MAC_MOUNT || path.startsWith(`${SERVER_MAC_MOUNT}/`);
}

/** The workspace server user's home, where a relative server folder is read from. */
export const ESTATE_HOME = ESTATE_BUILD ? '/home/operator' : NO_PATH;

/**
 * WHERE A NEW CLIENT'S AGENTS WORK ON THE ESTATE SERVER: this folder, then the
 * project's id. ONE CONSTANT, on the steward's ruling of 2026-09-29 11:33Z
 * (scratch/dmux/add-agent-redesign-20260929/ROOT-RULING.txt): "new project
 * folders DMUX makes go under /home/operator/clients/<id>, outside the
 * ~/DovetailAI mirror". Projects whose lanes already run elsewhere keep their
 * folders through the rules above this one in {@link serverFolderFor}.
 */
export const ESTATE_CLIENT_ROOT = `${ESTATE_HOME}/clients`;

/** The estate's operational mirror of his DovetailAI folder, on the server. */
export const SERVER_DOVETAILAI = `${ESTATE_HOME}/DovetailAI`;

/**
 * THE STANDARD FOLDER FOR A PROJECT'S AGENTS, by the rule alone: the clients
 * folder and the project id on the workspace server, and `~/<id>` on a client's
 * own server, where the far side expands `~` to its own user's home. Blank for
 * a project with no id, and for This Mac, whose folder is the Mac path itself.
 */
export function standardFolderFor(project: Pick<Project, 'id' | 'host'> | undefined): string {
  const id = (project?.id ?? '').trim();
  if (!project || !id || isLocalHost(project.host)) return '';
  return projectHost(project) ? `~/${id}` : `${ESTATE_CLIENT_ROOT}/${id}`;
}

/** Is this an absolute path the workspace server could have, rather than a Mac one? */
function serverSpelling(path: string): boolean {
  const p = path.trim();
  return p.startsWith('/') && !p.startsWith('/Users/') && p !== '/Users';
}

/** The folder a project's own created agents registered, when one did. */
function siblingFolder(project: Pick<Project, 'agents'>): string {
  const seat = (project.agents ?? []).find((agent) => !agent.archived && (agent.laneCwd ?? '').trim());
  return seat?.laneCwd?.trim() ?? '';
}

/**
 * WHERE THIS PROJECT'S NEXT AGENT WORKS, ON THE MACHINE ITS AGENTS RUN ON.
 *
 * THE RULE THAT REPLACED A GUESS (DIAGNOSIS.md 3.1 and 3.2, 29 Sep 2026). The
 * old default spelled his Mac folder through the server's sshfs mount, which is
 * the HUB's Documents: a project made on his new Mac was never there, and every
 * first agent in a new project refused. The first match wins:
 *
 *   1. the folder the project declares (`hostPath`);
 *   2. for This Mac, the Mac folder itself;
 *   3. the folder the project's own agents already work in (a created seat's
 *      `laneCwd`, then `live`, the folder its lane's pane was read standing in),
 *      which is how an old project that leans on the mount keeps working;
 *   4. a project path the server could hold as spelled, which is every project
 *      written before `hostPath` existed and still running;
 *   5. {@link standardFolderFor}: the clients folder on the estate, `~/<id>` on
 *      a client's server.
 *
 * NOTHING HERE DERIVES A FOLDER THROUGH THE MAC MOUNT. Rules 4 and 5 never name
 * one; only a folder the project or its own lanes already declared can.
 */
export function serverFolderFor(
  project: Pick<Project, 'id' | 'host' | 'path' | 'hostPath' | 'agents'> | undefined,
  live = '',
): string {
  if (!project) return '';
  const declared = (project.hostPath ?? '').trim();
  if (declared) return declared;
  if (isLocalHost(project.host)) return (project.path ?? '').trim();
  const own = siblingFolder(project) || live.trim();
  if (own) return own;
  const path = (project.path ?? '').trim().replace(/\/+$/, '');
  if (serverSpelling(path) && !isMountedMacPath(path)) return path;
  return standardFolderFor(project);
}

/**
 * THE OTHER FOLDERS THIS PROJECT'S LANES MAY ALREADY BE WORKING IN, asked
 * beside {@link serverFolderFor} so an agent that is already running for the
 * project is found and added rather than started twice (DIAGNOSIS.md 3.6).
 *
 * His Mac folder under ~/Documents/DovetailAI is spelled two more ways on the
 * estate server: the operational mirror, where the steward made egret's
 * folder by hand on 29 Sep, and the old mount. Plus every folder a seat of this
 * project registered. Never the primary folder itself, and never blank.
 */
export function projectFolderMatches(
  project: Pick<Project, 'host' | 'path' | 'hostPath' | 'agents'> | undefined,
  primary: string,
): string[] {
  if (!project) return [];
  const found: string[] = [];
  if (!projectHost(project)) {
    const mounted = macFolderOnServer(project.path ?? '');
    if (mounted) {
      found.push(mounted);
      const rest = mounted.slice(SERVER_MAC_DOCUMENTS.length);
      if (rest.startsWith('/DovetailAI/') || rest === '/DovetailAI') {
        found.push(`${ESTATE_HOME}${rest}`);
      }
    }
  }
  for (const agent of project.agents ?? []) {
    const cwd = (agent.laneCwd ?? '').trim();
    if (cwd) found.push(cwd);
  }
  const hostPath = (project.hostPath ?? '').trim();
  if (hostPath) found.push(hostPath);
  return Array.from(new Set(found)).filter((p) => p && p !== primary.trim());
}

/** A server folder as a person reads it: relative to the estate home when it
 *  is under it, and as given otherwise. */
export function folderShown(path: string): string {
  const p = path.trim();
  return p.startsWith(`${ESTATE_HOME}/`) ? p.slice(ESTATE_HOME.length + 1) : p;
}

/** What a person typed into a server folder field, as the path the host gets.
 *  A relative entry is read from the estate home on the workspace server and from
 *  `~` on a client's server, exactly as {@link folderShown} drew it. */
export function folderTyped(typed: string, host: string): string {
  const t = typed.trim();
  if (!t || t.startsWith('/') || t === '~' || t.startsWith('~/')) return t;
  return canonicalHost(host) ? `~/${t}` : `${ESTATE_HOME}/${t}`;
}

/**
 * WHERE THIS PROJECT'S CHAT TURN RUNS: the host and the directory, together.
 *
 * ONE FUNCTION, EVERY CHAT CALL SITE. It is the whole of the separation
 * between a conversation and a lane, the way {@link hostCwdFor} is the whole of
 * the separation between a Mac path and a host path. Everything a turn is
 * follows this: the CLI's cwd, the context layers read beside it, the uploads a
 * drop lands in, the file a chip opens, and the seat meter the account chip
 * draws. Everything a LANE is keeps following {@link projectHost} and
 * {@link hostCwdFor}: attach, tmux, launch, create, destroy.
 *
 * ABSENT MEANS THE LANE'S OWN HOST AND PATH, so every project written before
 * `Project.chat` existed answers exactly what it answered before, and a project
 * whose chat has never been moved keeps chatting where its lane runs. That
 * fallback is `hostCwdFor` rather than `path` on purpose: the ladder round of
 * this morning found the turn running in the repo path while the context read
 * beside it used the lane path, one project with two answers to where it is,
 * and this function is where that stays fixed.
 *
 * A CHAT BLOCK WITH NO `cwd` NAMES NO WORKSPACE and reads as absent. That is
 * the same side every mangled field in this file lands on: the state every
 * project already has, rather than a turn sent to a host with an empty working
 * directory.
 */
export function chatWorkspaceFor(
  project: Pick<Project, 'chat' | 'host' | 'path' | 'hostPath'> | undefined,
): ChatWorkspace {
  /* AS DEFENSIVE AS THE READER THAT FILLS IT. `persist.readChatWorkspace`
   * only ever writes a string here, but the store is a live object a hand
   * edited file, a test or a future writer can reach, and a `.trim()` on a
   * number is a thrown TypeError inside the one function every chat surface
   * calls. A field that is not a string is a field this app does not
   * understand, which reads as absent, the same side every other mangled value
   * in this file lands on. */
  const named = project?.chat?.cwd;
  const cwd = typeof named === 'string' ? named.trim() : '';
  if (cwd) {
    const host = project?.chat?.host;
    return { host: typeof host === 'string' ? canonicalHost(host) : '', cwd };
  }
  return { host: canonicalHost(project?.host), cwd: hostCwdFor(project) };
}



const RUST_SPACE_EDGE = /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/gu;
const RUST_SPACE_RUN = /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u;

/** Rust's trim set. U+FEFF stays named and reaches the core unchanged. */
export function canonicalHost(value: string | undefined): string {
  return (value ?? '').replace(RUST_SPACE_EDGE, '');
}

export function hostRefusal(host: string): string | null {
  const field = canonicalHost(host);
  

  if (!field) return isPublicEdition() ? CHOOSE_A_MACHINE : null;
  // This Mac is a machine the core reaches directly, never a parse fault.
  if (field === LOCAL_HOST) return null;
  /* THE GUARD RUNS BEFORE EITHER BRANCH, exactly as it does in the core: Codex
   * host round 1 P1-1 moved it there because the plain one token branch used to
   * return first and let `a;b` ride into a transport argv. */
  for (const ch of field) {
    if (HOST_META.includes(ch) || isControlChar(ch)) {
      return `the host field carries ${rustChar(ch)}, a character this app will not put in a transport argv`;
    }
  }
  const tokens = field.split(RUST_SPACE_RUN);
  const first = tokens[0];
  if (tokens.length === 1 && first !== 'ssh') {
    if (first.startsWith('-')) {
      return `${rustStr(first)} begins with a dash, which ssh would read as an option, not a host`;
    }
    if (first.startsWith('ssh://')) {
      return `${rustStr(first)} is a URL; the host field takes user@host, an ssh config alias, or a full ssh line`;
    }
    return null;
  }
  if (first !== 'ssh') {
    return `a host field with spaces must be a full ssh line starting with the word ssh, not ${rustStr(first)}`;
  }
  let identity = false;
  let port = false;
  let target = '';
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (target) {
      return `the ssh line goes on after its target ${target} with ${rustStr(tok)}; a host field carries one target and no remote command`;
    }
    if (tok === '-i') {
      if (identity) return 'the ssh line names -i twice';
      const value = tokens[i + 1];
      if (value === undefined) return '-i names no identity file';
      if (value.startsWith('-')) {
        return `-i is followed by ${rustStr(value)}, which reads as another flag`;
      }
      // `~` and `~/...` are the core's own HOME spelling; `~user` needs a passwd
      // lookup no pure function does, and the core refuses it by name.
      if (value.startsWith('~') && value !== '~' && !value.startsWith('~/')) {
        return `${rustStr(value)} names another user's home; write the identity path in full`;
      }
      identity = true;
      i += 1;
      continue;
    }
    if (tok === '-p') {
      if (port) return 'the ssh line names -p twice';
      const value = tokens[i + 1];
      if (value === undefined) return '-p names no port';
      

      const n = /^[0-9]+$/.test(value) ? Number(value) : NaN;
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        return `${rustStr(value)} is not a port between 1 and 65535`;
      }
      port = true;
      i += 1;
      continue;
    }
    if (tok.startsWith('-')) {
      return `${tok} is not a flag this host field accepts; only -i <path> and -p <port> are`;
    }
    target = tok;
  }
  return target ? null : 'the ssh line names no target';
}

/** The characters `dmux_pty::HOST_META` refuses wherever they appear. One list,
 *  mirrored from the core, and `~` is deliberately absent there and here: an
 *  identity path legitimately starts with one. */
const HOST_META = [
  '\'', '"', '`', '$', ';', '&', '|', '<', '>', '(', ')', '{', '}', '[', ']', '*', '?', '!',
  '\\', '#',
];

/** What Rust's `char::is_control` answers: the C0 range, DEL, and C1. */
function isControlChar(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c <= 0x1f || (c >= 0x7f && c <= 0x9f);
}

/** A string as Rust's `{:?}` writes it. Every caller here has already passed
 *  the metacharacter guard, so no quote, backslash or control byte can be in
 *  the value and the quoting is exact. */
function rustStr(value: string): string {
  return `"${value.replaceAll('\ufeff', '\\u{feff}')}"`;
}

/** A char as Rust's `{:?}` writes it, for the one sentence that names the
 *  offending character. `escape_debug` spells a quote and a backslash with a
 *  backslash, a handful of control bytes by name, and everything else it will
 *  not print as `\u{hex}`. */
function rustChar(ch: string): string {
  if (ch === '\'') return "'\\''";
  if (ch === '\\') return "'\\\\'";
  if (ch === '\n') return "'\\n'";
  if (ch === '\r') return "'\\r'";
  if (ch === '\t') return "'\\t'";
  if (ch === '\0') return "'\\0'";
  if (isControlChar(ch)) return `'\\u{${(ch.codePointAt(0) ?? 0).toString(16)}}'`;
  return `'${ch}'`;
}





export function hostLabel(host: string, projects: readonly Pick<Project, 'name' | 'host'>[]): string {
  const target = hostTarget(host);
  if (!host) return target;
  // This Mac already has the name the person knows it by.
  if (isLocalHost(host)) return THIS_MAC;
  const named = projects
    .filter((project) => projectHost(project) === host)
    .map((project) => project.name)
    .filter((name): name is string => Boolean(name));
  return named.length === 1 ? named[0] : target;
}

export function hostTarget(host: string): string {
  const field = canonicalHost(host);
  // The reserved host reads as the machine it is (PLAN.md A3).
  if (field === LOCAL_HOST) return THIS_MAC;
  /* The core refuses these wherever they appear, so a field carrying one is
   * never the clean shape and the honest label is the field as written.
   * PARITY IS THE CONTRACT and it is exact, both directions (Codex host
   * round 2, P2 enumerated every divergence this rewrite closes): duplicate
   * flags refuse, nothing may follow the target, the control sweep covers
   * the C1 range Rust's is_control covers, a bare `~` identity is the core's
   * own HOME spelling and shortens, and a port is DIGITS between 1 and
   * 65535, the digits rule now spelled on both sides. */
  if (/['"\`$;&|<>(){}[\]*?!\\#]/.test(field)) return field;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(field)) return field;
  /* U+FEFF IS NOT WHITESPACE HERE. JavaScript's trim and \s eat a BOM while
   * Rust's trim and split_whitespace do not, so a field carrying one reads
   * differently on the two sides; the honest label for any BOM bearing field
   * is the field as written (Codex ship round, P2: the last parity gap). */
  if (field.includes('\ufeff') || host.includes('\ufeff')) return field;
  const tokens = field.split(RUST_SPACE_RUN);
  if (tokens.length < 2 || tokens[0] !== 'ssh') return field;
  let target = '';
  let sawIdentity = false;
  let sawPort = false;
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    // The core refuses anything after the target, flags included.
    if (target) return field;
    if (tok === '-i') {
      const value = tokens[i + 1];
      // Present, not a flag, and a tilde only as `~` itself or the `~/`
      // spelling the core expands; a `~user` form the core refuses.
      if (sawIdentity || !value || value.startsWith('-')) return field;
      if (value.startsWith('~') && value !== '~' && !value.startsWith('~/')) return field;
      sawIdentity = true;
      i += 1;
      continue;
    }
    if (tok === '-p') {
      const value = tokens[i + 1];
      const port = value && /^\d+$/.test(value) ? Number(value) : NaN;
      if (sawPort || !Number.isInteger(port) || port < 1 || port > 65535) return field;
      sawPort = true;
      i += 1;
      continue;
    }
    // A remote command or a flag this grammar does not know: not the clean
    // shape, so the whole field is the honest label.
    if (tok.startsWith('-')) return field;
    target = tok;
  }
  return target || field;
}

/**
 * Create the lane a new seat will attach to, and register it.
 *
 * `seat` is an account home ON THE LANE HOST and `cwd` the lane's working
 * directory; both are what the `.lanes.conf` row needs to heal the lane later,
 * and without them the row is not written and the reply says so.
 */
export async function createLane(o: {
  host: string;
  name: string;
  /** The cancel ownership token. Omitted callers receive a fresh one here. */
  token?: string;
  seat?: string;
  cwd?: string;
  /**
   * The boot verb the `.lanes.conf` row will carry in column 5.
   *
   * Absent means column 5 is `-`, which lane-heal reads as `lane-boot.sh` and
   * BOOTS CLAUDE CODE. A Codex seat must pass one or it is a Claude seat with a
   * Codex label (R14-P1-1). Sent as written, `~` and all: the tilde belongs to
   * the lane host's home directory and the script expands it there, checks the
   * program is executable there, and refuses the create when it is not.
   */
  boot?: string;
  modelPin?: ClaudeModelFamily;
  

  makeCwd?: boolean;
  

  face?: { display: string; glyph?: string; project?: string };
}): Promise<LaneLifecycle<CreateLaneResult>> {
  /* A PRESS COPY ASKS NO HOST TO CREATE A LANE (SIMUX lead, 10 Nov 2026). The core refuses every create in a copy
   * before any ssh (crates/dmux-pty `create_lane_with_face`), which is the wall; this is the webview's half, so a copy
   * (lib/pressCopy, the core's own answer) crosses nothing and answers with the core's sentence, whichever control
   * asked: Add agent, RECREATE, a seat save that creates, or the onboarding step. */
  if (notedPressCopy() !== null) return { kind: 'refused', detail: LANE_CREATE_CLOSED };
  const token = o.token ?? laneCreationToken();
  return call('create_lane', {
    host: o.host, name: o.name, token,
    seat: o.seat ?? '', cwd: o.cwd ?? '', boot: o.boot ?? '',
    ...(o.modelPin && !o.host.trim() && !o.boot ? { modelPin: o.modelPin } : {}),
    ...(o.makeCwd && (o.cwd ?? '').trim() ? { makeCwd: true } : {}),
    ...(o.face ? { display: o.face.display, glyph: o.face.glyph ?? '', project: o.face.project ?? '' } : {}),
  }, readCreateLaneJson);
}

/** A running lane the host found working in one of the asked folders. */
export interface FolderLane {
  name: string;
  cwd: string;
}

/**
 * WHAT THE HOST SAID ABOUT A LANE FOLDER, before anything is pressed.
 *
 * `unreached`: the host was not heard from at all. `unanswered`: it was, but it
 * could not answer this question (a script from before the folder verb, a box
 * whose kit is older), so the create stays armed and is the real check.
 */
export type FolderAnswer =
  | { kind: 'unreached' }
  | { kind: 'unanswered' }
  | {
    kind: 'answered';
    path: string;
    state: 'ready' | 'make' | 'refuse';
    problem?: string;
    lanes: FolderLane[];
  };

/** Read the folder verb's JSON, field by field. */
export function readFolderAnswer(text: string): FolderAnswer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'unanswered' };
  }
  if (!parsed || typeof parsed !== 'object') return { kind: 'unanswered' };
  const body = parsed as Record<string, unknown>;
  const state = body.state;
  if (body.ok !== true || (state !== 'ready' && state !== 'make' && state !== 'refuse')) {
    return { kind: 'unanswered' };
  }
  const lanes = Array.isArray(body.lanes)
    ? body.lanes.flatMap((row): FolderLane[] => {
      if (!row || typeof row !== 'object') return [];
      const { name, cwd } = row as Record<string, unknown>;
      return typeof name === 'string' && name && typeof cwd === 'string' ? [{ name, cwd }] : [];
    })
    : [];
  return {
    kind: 'answered',
    path: typeof body.path === 'string' ? body.path : '',
    state,
    ...(typeof body.problem === 'string' && body.problem ? { problem: body.problem } : {}),
    lanes,
  };
}

/**
 * Ask the project's host, READ ONLY, whether `path` can be the lane folder and
 * which running lanes already work in it or in one of `matches`. Never throws.
 */
export async function checkLaneFolder(host: string, path: string, matches: readonly string[] = []): Promise<FolderAnswer> {
  /* No estate link at all (the browser harness) is not a server out of reach:
   * there is simply nobody to ask, and the create is the real check. */
  if (!path.trim() || !isTauri()) return { kind: 'unanswered' };
  const raw = await invokeLifecycle('lane_folder_check', { host, path, matches: [...matches] });
  if (raw.kind === 'json') return readFolderAnswer(raw.text);
  return { kind: 'unreached' };
}

/**
 * Make a new project's folder on its host ahead of its first agent, under the
 * far side's own rule. Best effort and never throws: Add Agent's create makes
 * the folder anyway if this could not.
 */
export async function makeLaneFolder(host: string, path: string): Promise<boolean> {
  if (!path.trim()) return false;
  const raw = await invokeLifecycle('lane_make_folder', { host, path });
  if (raw.kind !== 'json') return false;
  try {
    const body = JSON.parse(raw.text) as Record<string, unknown>;
    return body.ok === true;
  } catch {
    return false;
  }
}

/** Mint the ownership value shared by one create and its possible revoke. */
export function laneCreationToken(): string {
  const random = globalThis.crypto;
  if (typeof random?.randomUUID === 'function') return random.randomUUID();
  if (typeof random?.getRandomValues !== 'function') {
    throw new Error('this webview cannot mint a lane creation token');
  }
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Revoke only a lane carrying the token from this exact create. */
export async function revokeLane(o: {
  host: string;
  name: string;
  token: string;
}): Promise<LaneLifecycle<RevokeLaneResult>> {
  /* A copy makes no create, so it has none to take back; the core refuses a revoke in a copy too (`revoke_lane`). */
  if (notedPressCopy() !== null) return { kind: 'refused', detail: LANE_CREATE_CLOSED };
  return call('revoke_lane', o, readRevokeLaneJson);
}

/**
 * Destroy a lane DMUX created.
 *
 * Call {@link mayDestroyLane} first. This function does not re-check ownership
 * because the answer lives on the agent, not here, and a guard in two places is
 * a guard that will disagree with itself.
 */
export async function destroyLane(
  o: {
    host: string;
    name: string;
    /**
     * WHICH SESSION the caller believes it is closing, whole: the `created`
     * stamp, the `instance` handle and the `server` pid its create receipt
     * carried, read off the seat by {@link ownedLaneIdentity}.
     *
     * Sent so the far side can refuse a lane that died and was rebuilt under the
     * same name by somebody else, which is the only place the comparison and the
     * kill are ONE act. A check made here would be older than the request it
     * authorised by a whole ssh round trip.
     *
     * REQUIRED, AND ONE VALUE. The stamp is a unix SECOND and two sessions of
     * one name can share it; the id is unique only for the life of one tmux
     * server, which a restart replaces. So no member of the triple is an
     * identity on its own and none of them travels on its own. The core takes
     * `OwnedLaneIdentity`, which cannot be built partial or blank, so a claim
     * that is not one is refused at the boundary rather than sent.
     *
     * HISTORICAL: these were three OPTIONAL fields, and all three absent meant a
     * NAME-LEVEL kill on the far side. `deleteSeat` stopped taking that route in
     * round 3, when {@link destroyClaim} began reading a seat with no stored
     * identity as `ADOPTED`, but the SHAPE stayed reachable until C14-R1
     * (2026-08-24). The hand run's unclaimed destroy lives in the core under its
     * own name and is not a command the webview can invoke. This note also said
     * "BOTH OR NEITHER" and named a pair; round 4 (2026-08-17) made it a triple,
     * on the same-second server restart.
     */
    identity: OwnedLaneIdentity;
  },
): Promise<LaneLifecycle<DestroyLaneResult>> {
  return call('destroy_lane', {
    host: o.host,
    name: o.name,
    /* The stamp crosses as TEXT, which is the wire the far side's
     * `--created` flag has always read: `lane-lifecycle.py` compares it as a
     * string inside one tmux format, and the core refuses anything that is not
     * digits rather than escaping it. */
    identity: {
      created: String(o.identity.created),
      instance: o.identity.instance,
      server: o.identity.server,
    },
  }, readDestroyLaneJson);
}

/**
 * Ask ONE host whether ONE named session exists. The point probe.
 *
 * READ ONLY, and that is a property of the verb rather than a promise made
 * here: `lane-lifecycle.py status` runs `tmux has-session` and reads two
 * registry files. It creates nothing, kills nothing and registers nothing, and
 * no caller of this may use its answer to start one, because every spawn in this design
 * is a verb an operator pressed.
 *
 * It answers in the same shape `createLane` and `destroyLane` answer in, so
 * `refused` and `transportMissing` keep meaning transport failure and `done`
 * keeps meaning the far side spoke. `lib/presence.readLaneStatus` is what turns
 * that into a presence fact; nothing else may.
 */
export async function laneStatus(o: { host: string; name: string }): Promise<LaneLifecycle<StatusLaneResult>> {
  return call('lane_status', { host: o.host, name: o.name }, readStatusLaneJson);
}



export type LaneResolution =
  | { kind: 'transportMissing' }
  | {
    kind: 'refused'; detail: string;
    

    answered?: boolean;
  }
  | {
    kind: 'resolved';
    /** The alias the operator typed, echoed by the far side. */
    typed: string;
    /** The session the host would attach, or null for a miss and for several. */
    resolved: string | null;
    /** How the host matched it. `exact` is `tmux has-session -t =<typed>`;
     *  `substring` is the unique case-insensitive whole-name match `online`
     *  makes; `several` and `none` both resolve nothing. */
    how: 'exact' | 'substring' | 'several' | 'none';
    /** The substring match list: empty on an exact hit and on a miss, and every
     *  candidate on `several`, because the operator needs the names to choose
     *  between. */
    candidates: string[];
    /**
     * What one `.lanes.conf` read proved about the RESOLVED name. Absent when
     * nothing resolved, because the script only asks about a name it found.
     * `unknown` covers a missing field from an older host, an absent registry
     * and an unreadable registry. None of those facts permits a repair that
     * assumes the row is missing.
     */
    registry?: RegistryFact;
  };

/** The four spellings the script's `how` may carry. Anything else is a script
 *  this build does not understand, and a reader that guessed at an unknown
 *  answer is how a build comes to disagree silently with the script it ships
 *  beside. */
const RESOLUTION_HOW = ['exact', 'substring', 'several', 'none'] as const;



export async function resolveLane(o: { host: string; name: string }): Promise<LaneResolution> {
  const raw = await invokeLifecycle('resolve_lane', { host: o.host, name: o.name });
  return raw.kind === 'json' ? readResolutionJson(raw.text) : raw;
}

/** Parse the `resolve` verb's reply. Its own reader refuses neither a missing
 *  `session` nor a null resolution, because this verb's honest answer can be
 *  that there is no session. */
export function readResolutionJson(text: string): LaneResolution {
  /* EVERY REFUSAL FROM THIS READER IS AN ANSWERED ONE. Bytes came back from the
   * host, so whatever is wrong with them is a fact about the SCRIPT over there
   * and not about the link. `decideTarget` stops a save on that and lets a
   * transport failure through to the create, which is the difference between
   * "the host is down" and "the host does not understand this verb". */
  const spoke = (detail: string): LaneResolution => ({ kind: 'refused', detail, answered: true });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return spoke('the lane host did not answer in JSON');
  }
  if (!parsed || typeof parsed !== 'object') {
    return spoke('the lane host answered with nothing usable');
  }
  const body = parsed as Record<string, unknown>;
  if (body.ok !== true) {
    const detail = typeof body.detail === 'string' ? body.detail : '';
    return spoke(detail || 'the lane host refused');
  }
  const how = RESOLUTION_HOW.find((h) => h === body.how);
  const resolved = typeof body.resolved === 'string' && body.resolved.trim()
    ? body.resolved.trim()
    : null;
  /* AN UNKNOWN `how`, OR A `resolved` THAT IS NEITHER A NAME NOR NULL, IS A
   * REFUSAL. Both are the same class of unusable: this reader would have to
   * guess which stage the far side took, and a guess about which lane a seat is
   * about to point at is the one guess this round exists to remove. A
   * `resolved` that is not null with a `how` of `none` or `several` is the same
   * contradiction from the other side and is refused with it. */
  if (!how || (body.resolved !== null && typeof body.resolved !== 'string')) {
    return spoke('the lane host answered with nothing usable');
  }
  if (Boolean(resolved) !== (how === 'exact' || how === 'substring')) {
    return spoke('the lane host answered with nothing usable');
  }
  /* AND THE NAME THAT COMES BACK IS GUARDED LIKE THE ONE THAT WENT OUT.
   *
   * The core's `is_shell_safe` guards the TYPED ALIAS, which is the half that
   * leaves this Mac. It says nothing about the answer, and it cannot: the far
   * side chose that string. A safe alias can be a unique substring of an UNSAFE
   * session name - tmux is more permissive than either guard - and the resolved
   * name becomes the seat's `workspace`, which `launchLine` spells into
   * `online <workspace>` and the core hands to `bash -lc` on the lane host. A
   * session called `evil;id` would carry a second command through with it.
   *
   * REFUSED RATHER THAN ESCAPED, and refused HERE rather than at the pane: this
   * is where the name arrives, and one guard at the door beats three at the
   * exits. What it costs is the limit `dmux_pty::resolve_lane` and
   * SEAT-LIFECYCLE §13.8 already state: a lane whose tmux name is outside this
   * set cannot be adopted, and the way back is a hand edit of estate.json. */
  if (resolved && !SAFE_LANE_NAME.test(resolved)) {
    return spoke(
      `the lane host resolved ${resolved}, which is not a name this app will put in a launch line`,
    );
  }
  const candidates = Array.isArray(body.candidates)
    ? body.candidates.filter((c): c is string => typeof c === 'string' && Boolean(c.trim()))
    : [];
  return {
    kind: 'resolved',
    /* The script always echoes the alias, so a missing one reads as "the far
     * side did not say" rather than as a name. Blank is never used to decide
     * anything: the caller already holds what it typed. */
    typed: typeof body.typed === 'string' ? body.typed : '',
    resolved,
    how,
    candidates,
    ...(resolved ? { registry: readRegistryFact(body) } : {}),
  };
}

/**
 * WHY DMUX MAY OR MAY NOT CLOSE THE SESSION BEHIND THIS SEAT, as a named answer
 * rather than a boolean, because two of the three reasons have to be SAID.
 *
 * - `MAY`: DMUX made this session and nothing has contradicted that.
 * - `ADOPTED`: DMUX did not make it, or cannot say WHICH session it made. The
 *   oldest rule in this file, widened by round 3 to the second case.
 * - `REBUILT`: DMUX made a session of this NAME and the one running now is a
 *   different session. Reads as adopted for every destructive purpose.
 */
export type DestroyClaim = 'MAY' | 'ADOPTED' | 'REBUILT';

/**
 * The seat's claim, whole, or nothing at all. THE ONE READER of the seat's
 * origin for destructive purposes.
 *
 * WHERE THE THREE CHECKS WENT. This used to take four flat fields off the seat
 * and ask, one member at a time, whether they added up to an identity, because
 * the seat's type let them not add up to one. They cannot fail to now: a
 * {@link LaneOrigin} is `adopted` or it is `created`, and a `created` origin
 * carries a whole {@link OwnedLaneIdentity} or none at all. The gates moved to
 * the one place a partial identity can still arrive, which is the file on disk,
 * and `persistence/laneOrigin.ts` holds them.
 *
 * THE QUESTION IT ANSWERS IS UNCHANGED, and so is its cost. An origin with no
 * identity answers about a NAME, and a name is not an identity, so a seat that
 * says DMUX made a lane of this name and cannot say which session holds nothing
 * this may act on. That is round 3's ruling, and {@link destroyClaim} states
 * what it costs: every seat created before the identity existed loses its
 * destroy rights until it is created through DMUX again.
 *
 * WHY IT IS STILL A FUNCTION: {@link destroyClaim} asks whether the claim is
 * whole in order to answer `ADOPTED`, and `deleteSeat` needs the VALUE in order
 * to send it. Written twice, those two are free to disagree about what whole
 * means, and the one that drifts wide is the one that reaches a kill.
 */
export function ownedLaneIdentity(
  agent: Pick<Agent, 'origin'>,
): OwnedLaneIdentity | undefined {
  return agent.origin.kind === 'created' ? agent.origin.identity : undefined;
}

/**
 * A NAME IS NOT AN IDENTITY, and this is where that stopped being true silently.
 *
 * A bare `created` origin answers "did DMUX create a lane called this", which
 * survives the lane itself: DMUX creates `operations`, the session dies,
 * lane-heal or a hand rebuilds it under the same name, and a DELETE SEAT months
 * later closes a session DMUX never made while the origin still says it did. So
 * ownership is bound to the SESSION INSTANCE: an {@link OwnedLaneIdentity}
 * carries the `#{session_created}` stamp, the `#{session_id}` handle and the
 * `#{pid}` of the tmux server that issued both, all three off the create receipt
 * of the lane DMUX made, and a live identity that disagrees with ANY of them
 * reads as `REBUILT`, which is `ADOPTED` with a reason.
 *
 * THE THIRD MEMBER IS ROUND 4's (2026-08-17). HISTORICAL: this paragraph named
 * the stamp and the handle and stopped, and 14.14.2 claimed each covered the
 * other's blind spot. They do not: a tmux server that dies and restarts inside
 * one second hands its first session `$0` again AND stamps it in the same
 * second, so both members of the pair match a session that no longer exists. The
 * server pid is the one member a restart cannot repeat.
 *
 * NO STORED IDENTITY IS `ADOPTED`, AND THAT IS THE ROUND 3 RULING. This used to
 * answer `MAY` for any created seat unless BOTH stamps existed and
 * differed, so a seat carrying no instance fact kept a NAME-LEVEL claim: its
 * session dies, somebody creates another under the same name, and DELETE SEAT
 * reaches an unguarded kill. That is the exact construction 14.13 was written to
 * forbid, surviving inside the thing written to forbid it. A claim that cannot
 * be checked is not a weaker claim, it is no claim, so it reads as adopted.
 *
 * WHAT THAT COSTS, said out loud because it is a capability loss: every seat
 * created before this landing, and every create whose lane host runs a script too
 * old to send an identity, loses its destroy rights until it is created again
 * through DMUX. DELETE SEAT removes the seat and keeps the lane. The
 * conservative direction is the right one here because the two errors are not
 * the same size: a leftover session is a session the operator can close on the
 * estate, and a wrong kill is somebody's running agent.
 *
 * `seen` IS AN OBSERVATION AND NOT A PROMISE, which is why an ABSENT one does
 * not refuse. Only the point probe carries an identity; a host LISTING proves a
 * session exists without saying which session it is, and most seats are proven
 * that way. Refusing without an observation would strip destroy rights from
 * every seat DMUX has ever created, which the paragraph above already does for
 * the seats that CANNOT be checked and must not do for the ones that can. The
 * guarantee is not dropped there, it is MOVED to the only side of the ssh hop
 * where the check and the kill are one act: {@link destroyLane} sends the stored
 * identity and `lane-lifecycle.py destroy` compares it inside a single
 * `tmux if-shell -F`, refusing a mismatch itself. This function is what keeps a
 * KNOWN rebuild off the surface; the script is what keeps an unobserved one out
 * of the kill.
 */
export function destroyClaim(
  agent: Pick<Agent, 'origin'>,
  /** WHICH session is running under that name NOW, when something has actually
   *  seen one. Any member absent is an unobserved half of the identity, not a
   *  mismatch. */
  seen?: { created?: number; instance?: string; server?: string },
): DestroyClaim {
  /* NO WHOLE CLAIM IS `ADOPTED`, and the two reasons a seat can lack one are the
   * same answer: DMUX did not make a lane of this name, or it cannot say WHICH
   * session it made. {@link ownedLaneIdentity} asks both, in one place, because
   * the other caller of that question is `deleteSeat`, which has to send the
   * value this function only inspects. */
  const mine = ownedLaneIdentity(agent);
  if (!mine) return 'ADOPTED';
  if (typeof seen?.created === 'number' && seen.created !== mine.created) return 'REBUILT';
  if (typeof seen?.instance === 'string' && seen.instance !== ''
    && seen.instance !== mine.instance) {
    return 'REBUILT';
  }
  if (typeof seen?.server === 'string' && seen.server !== '' && seen.server !== mine.server) {
    return 'REBUILT';
  }
  return 'MAY';
}

/**
 * May DMUX destroy the session behind this seat?
 *
 * The boolean face of {@link destroyClaim}, kept because it is the guard every
 * caller asks and asking it twice in two shapes is how a boundary comes to
 * disagree with itself.
 */
export function mayDestroyLane(
  agent: Pick<Agent, 'origin'>,
  seen?: { created?: number; instance?: string; server?: string },
): boolean {
  return destroyClaim(agent, seen) === 'MAY';
}

/**
 * What a lifecycle command may be handed: text, or the ONE nested value this
 * file sends, a destroy's identity.
 *
 * The identity crosses as three STRINGS rather than a stamp as a number, because
 * the far side's `--created` flag has always compared text: `lane-lifecycle.py`
 * puts the claim inside a tmux format and the core refuses anything that is not
 * digits rather than escaping it. C14-R1 changed where the app proves the claim
 * is whole, and deliberately changed nothing about what the wire carries.
 */
type LifecycleArgs = Record<string, string | boolean | string[] | { created: string; instance: string; server: string }>;

/**
 * The TRANSPORT half of every lifecycle call, split out so the rule that an
 * unusable reply is a REFUSAL and never a throw lives in exactly one place.
 *
 * Five verb readers sit on top of it and they cannot be one. Create, revoke,
 * destroy and status each accept only their own fields and require a session,
 * while resolve may honestly answer with no session at all.
 */
async function invokeLifecycle(command: string, args: LifecycleArgs): Promise<
  { kind: 'transportMissing' } | { kind: 'refused'; detail: string; unreached?: boolean } | { kind: 'json'; text: string }
> {
  if (!isTauri()) {
    return { kind: 'refused', detail: 'no estate link in the browser harness', unreached: true };
  }
  let raw: RawLifecycleEnvelope;
  try {
    raw = await invoke<RawLifecycleEnvelope>(command, args);
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err), unreached: true };
  }
  /* A REPLY THAT IS NOT A REPLY IS A REFUSAL, never a throw. This used to read
   * `raw.kind` straight off whatever came back, so a core that answered null -
   * or a harness that mocks `invoke` and does - crashed the reader with a
   * TypeError instead of answering. It went unnoticed while the only callers
   * were create and destroy, which nothing calls unattended; the presence probe
   * fires on every pty exit, and an unhandled rejection there would take out a
   * pane's teardown over a question that had already been answered honestly by
   * "we do not know". Under the receipt law an unusable answer is exactly that
   * and it must reach the caller as one. */
  if (!raw || typeof raw !== 'object') {
    return { kind: 'refused', detail: 'the lane host answered with nothing usable', unreached: true };
  }
  if (raw.kind === 'transportMissing') return { kind: 'transportMissing' };
  if (raw.kind !== 'done' || !raw.json) {
    return { kind: 'refused', detail: raw.detail ?? 'the lane host said nothing', unreached: true };
  }
  return { kind: 'json', text: raw.json };
}

async function call<T extends LaneResult>(
  command: string,
  args: LifecycleArgs,
  read: (text: string) => LaneLifecycle<T>,
): Promise<LaneLifecycle<T>> {
  const raw = await invokeLifecycle(command, args);
  return raw.kind === 'json' ? read(raw.text) : raw;
}

type ParsedLaneBody =
  | { kind: 'body'; body: Record<string, unknown> }
  | { kind: 'refused'; detail: string };

function parseLaneBody(text: string): ParsedLaneBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'refused', detail: 'the lane host did not answer in JSON' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { kind: 'refused', detail: 'the lane host answered with nothing usable' };
  }
  return { kind: 'body', body: parsed as Record<string, unknown> };
}

function laneSession(body: Record<string, unknown>): string {
  return typeof body.session === 'string' ? body.session.trim() : '';
}

function carries(body: Record<string, unknown>, fields: readonly string[]): boolean {
  return fields.some((field) => Object.prototype.hasOwnProperty.call(body, field));
}

function foreignField(verb: string): LaneLifecycle<never> {
  return {
    kind: 'refused',
    detail: `The lane host answered ${verb} with a field from another lifecycle verb.`,
  };
}

function readRegistryFact(body: Record<string, unknown>): RegistryFact {
  return body.registry === 'registered'
    || body.registry === 'unregistered'
    || body.registry === 'unknown'
    ? body.registry
    : 'unknown';
}

const CREATE_FOREIGN_FIELDS = [
  'running', 'undeclared', 'unregistered', 'undeclaredNote', 'unregisteredNote',
  'partialNote', 'wasRunning', 'revoked', 'tokenMismatch',
] as const;

const REVOKE_FOREIGN_FIELDS = [
  'running', 'asked', 'renamedByTmux', 'cwd', 'cwdCreated', 'seatHome', 'declared', 'declaredNote', 'registry',
  'registered', 'registeredNote', 'boot', 'rowExisted', 'bootNote', 'rowUpgraded',
  'bootMissing', 'booted', 'bootFailed', 'seatMissing', 'registryMismatch',
  'created', 'instance', 'server',
  'wasRunning', 'existed', 'rebuilt',
] as const;

const DESTROY_FOREIGN_FIELDS = [
  'running', 'asked', 'renamedByTmux', 'cwd', 'cwdCreated', 'seatHome', 'declared', 'declaredNote', 'registry',
  'registered', 'registeredNote', 'boot', 'rowExisted', 'bootNote', 'rowUpgraded',
  'bootMissing', 'booted', 'bootFailed', 'seatMissing', 'registryMismatch',
  'created', 'instance', 'server',
  'revoked', 'tokenMismatch',
] as const;

const STATUS_FOREIGN_FIELDS = [
  'asked', 'renamedByTmux', 'cwd', 'cwdCreated', 'seatHome', 'declaredNote', 'boot', 'rowExisted', 'bootNote',
  'rowUpgraded', 'bootMissing', 'booted', 'bootFailed', 'seatMissing', 'registryMismatch',
  'undeclared', 'unregistered', 'undeclaredNote',
  'unregisteredNote', 'partialNote', 'wasRunning', 'existed', 'revoked', 'tokenMismatch',
] as const;

function readModelPin(value: unknown): ModelPinReceipt | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const p = value as Record<string, unknown>;
  if (!['opus', 'fable', 'sonnet', 'haiku'].includes(String(p.family))
    || typeof p.at !== 'string' || !Number.isFinite(Date.parse(p.at))
    || p.source !== 'Add Agent operator pick' || typeof p.path !== 'string' || !p.path) return undefined;
  return { family: p.family as ClaudeModelFamily, at: p.at, source: p.source, path: p.path,
    ...(typeof p.backup === 'string' ? { backup: p.backup } : {}) };
}

/** Decode only the fields the create verb can produce. */
export function readCreateLaneJson(text: string): LaneLifecycle<CreateLaneResult> {
  const parsed = parseLaneBody(text);
  if (parsed.kind === 'refused') return parsed;
  const { body } = parsed;
  if (carries(body, CREATE_FOREIGN_FIELDS)) return foreignField('create');
  const detail = typeof body.detail === 'string' ? body.detail : '';
  if (body.ok !== true) {
    return {
      kind: 'refused',
      detail: detail || 'the lane host refused',
      ...(body.existed === true ? { existed: true } : {}),
      ...(body.cwdMissing === true ? { cwdMissing: true } : {}),
      ...(body.bootMissing === true ? { bootMissing: true } : {}),
      ...(body.seatMissing === true ? { seatMissing: true } : {}),
      ...(body.bootFailed === true ? { bootFailed: true } : {}),
      ...(body.registryMismatch === true ? { registryMismatch: true } : {}),
      ...(typeof body.cwdRefused === 'string' && body.cwdRefused ? { cwdRefused: body.cwdRefused } : {}),
      ...(body.seatReserved === true ? { seatReserved: true } : {}),
    };
  }
  const session = laneSession(body);
  if (!session) {
    return { kind: 'refused', detail: 'the lane host reported no session name' };
  }
  return {
    kind: 'done',
    result: {
      ok: true,
      session,
      registry: readRegistryFact(body),
      ...(readModelPin(body.modelPin) ? { modelPin: readModelPin(body.modelPin) } : {}),
      ...(typeof body.hostRegistry === 'boolean' ? { hostRegistry: body.hostRegistry } : {}),
      ...(typeof body.asked === 'string' ? { asked: body.asked } : {}),
      ...(typeof body.renamedByTmux === 'boolean' ? { renamedByTmux: body.renamedByTmux } : {}),
      ...(typeof body.cwd === 'string' && body.cwd.trim() ? { cwd: body.cwd.trim() } : {}),
      ...(typeof body.cwdCreated === 'boolean' ? { cwdCreated: body.cwdCreated } : {}),
      ...(typeof body.seatHome === 'string' && body.seatHome.trim() ? { seatHome: body.seatHome.trim() } : {}),
      ...(typeof body.declared === 'boolean' ? { declared: body.declared } : {}),
      ...(typeof body.declaredNote === 'string' ? { declaredNote: body.declaredNote } : {}),
      ...(typeof body.registeredNote === 'string' ? { registeredNote: body.registeredNote } : {}),
      ...(typeof body.boot === 'string' ? { boot: body.boot } : {}),
      ...(typeof body.rowExisted === 'boolean' ? { rowExisted: body.rowExisted } : {}),
      ...(typeof body.bootNote === 'string' ? { bootNote: body.bootNote } : {}),
      ...(typeof body.rowUpgraded === 'boolean' ? { rowUpgraded: body.rowUpgraded } : {}),
      ...(typeof body.bootMissing === 'boolean' ? { bootMissing: body.bootMissing } : {}),
      ...(body.booted === true ? { booted: true } : {}),
      ...(typeof body.created === 'number' && Number.isFinite(body.created) ? { created: body.created } : {}),
      ...(typeof body.instance === 'string' ? { instance: body.instance } : {}),
      ...(typeof body.server === 'string' ? { server: body.server } : {}),
    },
  };
}

/** Decode only the fields the revoke verb can produce. */
export function readRevokeLaneJson(text: string): LaneLifecycle<RevokeLaneResult> {
  const parsed = parseLaneBody(text);
  if (parsed.kind === 'refused') return parsed;
  const { body } = parsed;
  if (carries(body, REVOKE_FOREIGN_FIELDS)) return foreignField('revoke');
  const detail = typeof body.detail === 'string' ? body.detail : '';
  const cleanupFailed = typeof body.undeclaredNote === 'string'
    || typeof body.unregisteredNote === 'string';
  if (cleanupFailed) {
    return {
      kind: 'refused',
      detail: 'the lane host could not retire the canceled lane registry rows',
    };
  }
  if (body.ok !== true || body.revoked !== true) {
    return {
      kind: 'refused',
      detail: detail || 'the lane host refused',
      ...(body.tokenMismatch === true ? { tokenMismatch: true } : {}),
    };
  }
  const session = laneSession(body);
  if (!session) {
    return { kind: 'refused', detail: 'the lane host reported no session name' };
  }
  return {
    kind: 'done',
    result: {
      ok: true,
      session,
      revoked: true,
      ...(typeof body.undeclared === 'boolean' ? { undeclared: body.undeclared } : {}),
      ...(typeof body.unregistered === 'boolean' ? { unregistered: body.unregistered } : {}),
      ...(typeof body.undeclaredNote === 'string' ? { undeclaredNote: body.undeclaredNote } : {}),
      ...(typeof body.unregisteredNote === 'string' ? { unregisteredNote: body.unregisteredNote } : {}),
      ...(typeof body.partialNote === 'string' ? { partialNote: body.partialNote } : {}),
    },
  };
}

/** Decode only the fields the destroy verb can produce. */
export function readDestroyLaneJson(text: string): LaneLifecycle<DestroyLaneResult> {
  const parsed = parseLaneBody(text);
  if (parsed.kind === 'refused') return parsed;
  const { body } = parsed;
  if (carries(body, DESTROY_FOREIGN_FIELDS)) return foreignField('destroy');
  const detail = typeof body.detail === 'string' ? body.detail : '';
  if (body.ok !== true) {
    return {
      kind: 'refused',
      detail: detail || 'the lane host refused',
      ...(body.rebuilt === true ? { rebuilt: true } : {}),
    };
  }
  const session = laneSession(body);
  if (!session) return { kind: 'refused', detail: 'the lane host reported no session name' };
  return {
    kind: 'done',
    result: {
      ok: true,
      session,
      ...(typeof body.undeclared === 'boolean' ? { undeclared: body.undeclared } : {}),
      ...(typeof body.unregistered === 'boolean' ? { unregistered: body.unregistered } : {}),
      ...(typeof body.undeclaredNote === 'string' ? { undeclaredNote: body.undeclaredNote } : {}),
      ...(typeof body.unregisteredNote === 'string' ? { unregisteredNote: body.unregisteredNote } : {}),
      ...(typeof body.partialNote === 'string' ? { partialNote: body.partialNote } : {}),
      ...(typeof body.wasRunning === 'boolean' ? { wasRunning: body.wasRunning } : {}),
      ...(typeof body.existed === 'boolean' ? { existed: body.existed } : {}),
    },
  };
}

/** Decode only the fields the status verb can produce. */
export function readStatusLaneJson(text: string): LaneLifecycle<StatusLaneResult> {
  const parsed = parseLaneBody(text);
  if (parsed.kind === 'refused') return parsed;
  const { body } = parsed;
  if (carries(body, STATUS_FOREIGN_FIELDS)) return foreignField('status');
  const detail = typeof body.detail === 'string' ? body.detail : '';
  if (body.ok !== true) return { kind: 'refused', detail: detail || 'the lane host refused' };
  const session = laneSession(body);
  if (!session) return { kind: 'refused', detail: 'the lane host reported no session name' };
  return {
    kind: 'done',
    result: {
      ok: true,
      session,
      registry: readRegistryFact(body),
      ...(typeof body.running === 'boolean' ? { running: body.running } : {}),
      ...(typeof body.declared === 'boolean' ? { declared: body.declared } : {}),
      ...(typeof body.created === 'number' && Number.isFinite(body.created) ? { created: body.created } : {}),
      ...(typeof body.instance === 'string' ? { instance: body.instance } : {}),
      ...(typeof body.server === 'string' ? { server: body.server } : {}),
    },
  };
}

/* ---- THE BIRTH RECEIPT, kept on the seat it made ----
 *
 * A create dialog closes the moment the seat exists, so the sentence it printed
 * about the registries goes with it - and that sentence is the one thing about a
 * new lane the operator cannot find out any other way. `lane-lifecycle.py` only
 * registers AT CREATE (§5.3 item 4 names the steward's re-register entrypoint as
 * unbuilt), so "this lane came up unprotected" stays true for the whole run and
 * the seat is where it belongs: §7's "the registration state named on the new
 * seat".
 *
 * RUNTIME ONLY, like every other piece of evidence in this app. It is what one
 * receipt said at one moment; a later run did not see that receipt and must not
 * pretend it did, so nothing here is ever written to estate.json.
 */

/** What a create receipt said about the two registries. */
export interface LaneBirth {
  modelPin?: ModelPinReceipt;
  /** Declared in the tmux manifest, so the estate will not reap it. */
  declared: boolean;
  /** What the create receipt proved about `.lanes.conf`. */
  registry: RegistryFact;
  /**
   * THE LANE SUMMARY, in the app's closed vocabulary. The host's diagnostic
   * notes are not operator copy and do not cross into a surface.
   *
   * A surface hangs this on a title, never draws it: the purge law leaves this
   * app two sentence slots and a rail row is neither.
   */
  note: string;
  at: number;
}

/** The receipt, as the fact it records. */
export function laneBirth(result: CreateLaneResult, at: number): LaneBirth {
  return {
    declared: result.declared === true,
    registry: result.registry,
    note: laneSummary(result),
    ...(result.modelPin ? { modelPin: result.modelPin } : {}),
    at,
  };
}

/**
 * The one word a surface puts on a seat whose birth was incomplete, or null when
 * both registries took it.
 *
 * A word rather than a sentence: §7's purge law leaves this app exactly two
 * sentence slots and a rail row is neither of them. The full wording lives in
 * the receipt's own `note` and belongs on a title.
 */
export function birthMark(birth: LaneBirth | undefined): string | null {
  if (!birth) return null;
  

  if (birth.registry === 'unknown') return null;
  if (!birth.declared && birth.registry === 'unregistered') return 'UNPROTECTED';
  if (birth.registry === 'unregistered') return 'UNREGISTERED';
  if (!birth.declared) return 'UNDECLARED';
  return null;
}



export function laneSummary(result: CreateLaneResult): string {
  const parts = [`${result.session} is up`];
  if (result.renamedByTmux && result.asked) {
    parts.push(`tmux named it ${result.session}, not ${result.asked}`);
  }
  parts.push(result.declared
    ? 'declared, so the estate will not reap it'
    : 'NOT declared, so nothing here protects it');
  /* REGISTERED IS NOT THE SAME CLAIM AS "DMUX REGISTERED IT". The script leaves
   * a row that is already there exactly as it is, and a summary that said
   * "registered" over a row nobody here wrote is a sentence about work that did
   * not happen - which is how the receipt came to certify R14-P1-1. `rowExisted`
   * is the script saying so; `rowUpgraded` is the one case where a row that was
   * already there WAS changed, because it was DMUX's own and had no column 5. */
  parts.push(result.registry === 'unknown'
    ? 'Registry status unknown, so no repair is assumed'
    : result.registry === 'unregistered'
      ? 'NOT registered, so it will not come back on its own'
      : result.rowExisted && !result.rowUpgraded
      ? 'already registered · the row was there and SIMUX left it as it was'
      : result.rowUpgraded
        ? 'registered · SIMUX added the missing boot column to its own row'
        : 'registered, so online can heal it');
  /* AND WHAT IT WILL COME BACK AS, when the ROW names a booter of its own.
   * `result.boot` is column 5 read back off the row, never the verb the create
   * sent, so this sentence cannot promise a Codex boot over a row that says
   * otherwise. Silent for `-`, for an absent column and for an unregistered
   * lane: those all heal as `lane-boot.sh` and a sentence about the ordinary
   * path on every create would be furniture. A NAMED booter is the opposite -
   * it is the seat's whole claim to be a Codex seat, and R14-P1-1 is what
   * happens when that claim is made only in the UI. */
  const verb = bootVerbName(result.boot);
  if (verb) parts.push(`boots through ${verb}`);
  return parts.join(' · ');
}

/** The booter a column-5 verb names, as a file name. Blank for `-`, absent, or
 *  a verb that is only arguments. The full line is a path plus a lane name plus
 *  a model, which is a registry row rather than a sentence. */
export function bootVerbName(boot: string | undefined): string {
  const program = (boot ?? '').trim().split(/\s+/)[0] ?? '';
  if (!program || program === '-') return '';
  return program.split('/').pop() || '';
}

/**
 * Host and lane, joined into the ONE key the app identifies a lane by.
 *
 * AT THE END OF THE FILE ON PURPOSE: tests/ipcContract.test.ts pins the
 * lifecycle helper's computed invoke by its line number, so a helper added
 * above it would move that pin for no reason.
 *
 * A workspace name is unique on ITS OWN host and nowhere else, so every map
 * keyed by a lane is keyed by both halves. One spelling, exported, because two
 * hand-rolled joins are how two surfaces come to disagree about which `busy`
 * they mean. The separator is a NUL: neither a host nor a tmux session name can
 * contain one, so no pair can forge another pair's key.
 */
export function laneKey(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}
