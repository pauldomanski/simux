


import { wireFaultLine } from './wireFault';
import { useStore } from '../store/useStore';
import { useAgentStarts, type AgentDraft, type StartFailure } from '../store/agentStarts';
import {
  createLane, isLocalHost, isMountedMacPath, laneBirth, laneBootVerb, laneCreationToken, projectHost, revokeLane,
  serverFolderFor, type ClaudeModelFamily, type CreateLaneResult, type LaneLifecycle,
} from './lanes';
import { laneNameFor, projectPrefix } from './projectPrefix';
import { SAFE_LANE_NAME } from './launchTarget';
import { receiptIdentity } from './persistence/laneOrigin';
import { seatIdFor } from './mapping';
import { releaseStagedImages } from './persist';
import { noteRemoved } from './laneAdoptRecord';
import { reportFailure, reportNotice } from './alert';
import { LANE_CREATE_CLOSED, notedPressCopy } from './pressCopy';
import { linePickName, linePickToken } from '../components/avatar/glyphSet';
import { ADOPTED_LANE, type Agent, type LaneOrigin, type Project, type Runtime } from '../types/estate';
import { useLaneAddField } from '../store/laneAddField';
import { ESTATE_BUILD } from './edition';

/** The first tab a runtime opens on. */
export const FIRST_TAB: Record<Runtime, string> = {
  'Claude Code': 'Claude',
  Codex: 'Codex',
  Antigravity: 'Antigravity',
  Shell: 'Shell',
};

/* THE CLOSED SET OF SENTENCES THE CORE WRITES FOR A PERSON (moved here from the
 * dialog, 29 Sep, so the background start and the dialog read one list).
 *
 * A refusal detail is NOT always the core's prose: the core returns the first
 * line of the host's STDERR when the far side prints no JSON, so a detail is
 * shown only when it is one of these. Two carry a value the core interpolates,
 * so those two match on their own fixed shape. */
const CORE_REFUSAL_SENTENCES: readonly string[] = [
  'create requires one valid creation token, so nothing was touched',
  'a seat home, working directory or boot verb containing a quote is refused',
  'a model pin requires a valid estate Claude operator pick',
  'the lane host said nothing',
  /* A press copy's create, two click create and revoke (`dmux_pty::LANE_CREATE_CLOSED`), written before any host. */
  LANE_CREATE_CLOSED,
];
const CORE_REFUSAL_ACTIONS: readonly string[] = [
  'a design project switch',
  'a model pick',
  'a placement',
  'a rotate',
];
const CORE_REFUSAL_ENDINGS: readonly string[] = [
  /* The core names its owner in this one; the public app does not show it, so his name is not in its bundle. */
  ...(ESTATE_BUILD ? ["uses Operator's authority."] : []),
  'needs a real pointer click.',
];
const CORE_AGENT_REFUSALS: ReadonlySet<string> = new Set(
  CORE_REFUSAL_ACTIONS.flatMap((action) => CORE_REFUSAL_ENDINGS.map(
    (ending) => `Refused: this DMUX is the agent instance, and ${action} ${ending}`,
  )),
);
const CORE_NAME_REFUSAL =
  // eslint-disable-next-line no-control-regex
  /^"[^"\n\r\t\u0000-\u001f/\\]{0,60}" is not a name this will create: letters, digits, dash and underscore, starting with a letter or digit, up to 40$/u;

/** The core's own sentence for this refusal, or null when the detail is not one of them. */
export function coreRefusalSentence(detail: unknown): string | null {
  if (typeof detail !== 'string') return null;
  const said = detail.trim();
  if (said === '' || said.includes('\n')) return null;
  if (CORE_REFUSAL_SENTENCES.includes(said)) return said;
  if (CORE_AGENT_REFUSALS.has(said)) return said;
  if (CORE_NAME_REFUSAL.test(said)) return said;
  return null;
}

/**
 * THE ONE SENTENCE FOR EACH WAY ADDING AN AGENT CAN STOP, in the design's own
 * words (design.md, "When something goes wrong"). Every one is a plain sentence
 * with no path, no code and none of the estate's own words. The workspace server
 * is named as such; a client's own server is named as the project's server.
 */
export function startSentence(failure: StartFailure, name: string, onClientServer = false): string {
  const who = name.trim() || 'This agent';
  switch (failure) {
    case 'unreachable':
      return onClientServer
        ? "SIMUX cannot reach this project's server right now."
        : 'SIMUX cannot reach the workspace server right now.';
    case 'folder':
      return 'The server cannot use the folder this project names.';
    case 'nameTaken':
      return 'Another agent already has this name.';
    case 'running':
      return `${who} is already running for this project.`;
    case 'noRoom':
      return 'The account for this agent could not be found, so nothing was started.';
    case 'didNotStart':
      return `${who} did not start, so SIMUX took it back.`;
    case 'timedOut':
      return `${who} took too long to start on the server, so SIMUX stopped waiting.`;
    default:
      return 'SIMUX could not add this agent, and nothing was made.';
  }
}

/** Which failures are fixed by choosing again in the dialog, rather than by trying again. */
export function fixedInDialog(failure: StartFailure): boolean {
  return failure === 'folder' || failure === 'nameTaken' || failure === 'running';
}

type CreateRefusal = Exclude<LaneLifecycle<CreateLaneResult>, { kind: 'done' }>;

/** How the core begins the sentence for a wait it gave up on (`TIMED_OUT` in crates/dmux-pty). */
export const TIMED_OUT = 'timed out after';



export function startFace(request: Pick<AgentStartRequest, 'name' | 'lane' | 'projectId' | 'avatar'>): {
  display: string; glyph: string; project: string;
} {
  const picked = linePickName(request.avatar);
  return {
    display: request.name.trim() || request.lane,
    glyph: picked !== null ? linePickToken(picked) : '',
    project: request.projectId,
  };
}

/** Which failure a refused create is, read off its flags and never its prose. */
export function failureOf(outcome: CreateRefusal): StartFailure {
  if (outcome.kind === 'transportMissing') return 'unreachable';
  /* A CREATE THAT RAN OUT OF TIME IS NOT A SERVER OUT OF REACH. The core stops waiting after LIFECYCLE_TIMEOUT and
   * says so with its own TIMED_OUT prefix, which exists so a caller can tell the two apart; the server was reached
   * and was still booting the lane. */
  if (outcome.unreached && outcome.detail.trim().startsWith(TIMED_OUT)) return 'timedOut';
  if (outcome.existed) return 'nameTaken';
  if (outcome.cwdMissing) return 'folder';
  if (outcome.seatMissing) return 'noRoom';
  if (outcome.bootFailed || outcome.registryMismatch) return 'didNotStart';
  if (outcome.unreached && !coreRefusalSentence(outcome.detail)) return 'unreachable';
  return 'other';
}

/** Everything one start needs, settled by the dialog at the press. */
export interface AgentStartRequest {
  projectId: string;
  /** The project's host: blank is the workspace server. */
  host: string;
  /** The session name to create. */
  lane: string;
  /** What he called it, and the two optional answers. */
  name: string;
  title: string;
  desc: string;
  runtime: Runtime;
  model: string;
  /** The registry boot verb; blank is the Claude boot path. */
  boot: string;
  /** An account home he picked, or blank for the host's own pick. */
  seat: string;
  /** The working folder on the host, made there if it is missing. */
  cwd: string;
  modelPin?: ClaudeModelFamily;
  /** A picked face, staged under `stageKey` until the seat exists. */
  avatar: string;
  stageKey: string;
  /** A lane he added in two clicks (lib/laneAdd, ask 031924): its row shows its face while it starts, and a name
   *  already in use reopens the field under its project head rather than Add agent. */
  twoClick?: boolean;
}

/** What a project's own lane is called, in the rail and in its lane name (`<prefix>-lead`): the estate's own word,
 *  and the name Add agent's placeholder offers. */
export const PROJECT_LANE_NAME = 'Lead';



export function projectLaneRequest(project: Project, projects: readonly Project[]): AgentStartRequest | null {
  if (isLocalHost(project.host)) return null;
  const lane = laneNameFor(projectPrefix(projects, project.id), PROJECT_LANE_NAME, []);
  if (!lane || !SAFE_LANE_NAME.test(lane)) return null;
  const host = projectHost(project);
  /* The model Add agent stamps (AddAgentDialog's MODEL), and on a client's own server the one its kit sets. */
  const model = host ? 'Unknown' : 'Opus 5.5';
  return {
    projectId: project.id,
    host,
    lane,
    name: PROJECT_LANE_NAME,
    title: PROJECT_LANE_NAME,
    desc: '',
    runtime: 'Claude Code',
    model,
    boot: laneBootVerb('Claude Code', lane, model),
    seat: '',
    cwd: serverFolderFor(project, ''),
    avatar: '',
    stageKey: '',
  };
}

/** The request each live start was made from, so Try again repeats it exactly. */
const requests = new Map<string, AgentStartRequest>();
let counter = 0;

/** Start an agent in the background. Returns the start's key at once. */
export function startAgent(request: AgentStartRequest): string {
  counter += 1;
  const key = `start-${Date.now()}-${counter}`;
  requests.set(key, request);
  void run(key, request);
  return key;
}

/** Try a failed start again with exactly what was asked the first time. */
export function retryStart(key: string): void {
  const request = requests.get(key);
  if (!request) return;
  void run(key, request);
}



export function dismissStart(key: string, reopen = false): void {
  const request = requests.get(key);
  requests.delete(key);
  useAgentStarts.getState().dropStart(key);
  if (!request) return;
  if (reopen && request.twoClick) {
    useLaneAddField.getState().open(request.projectId, request.name);
    return;
  }
  if (reopen) {
    const draft: AgentDraft = {
      projectId: request.projectId,
      name: request.name,
      title: request.title,
      desc: request.desc,
      avatar: request.avatar,
    };
    useAgentStarts.getState().setDraft(draft);
    useStore.getState().setAddAgentOpen(true, request.projectId);
    return;
  }
  if (request.stageKey) releaseStagedImages(request.stageKey);
}



async function run(key: string, request: AgentStartRequest): Promise<void> {
  /* A PRESS COPY STARTS NO AGENT (SIMUX lead, 10 Nov 2026). The core refuses every create and the two click create in
   * a copy before any ssh, and lib/lanes asks nothing there; this is where he would read why, so
   * a copy (lib/pressCopy) draws no Starting row and says the core's own sentence. */
  if (notedPressCopy() !== null) {
    requests.delete(key);
    useAgentStarts.getState().dropStart(key);
    reportNotice(`${request.name.trim() || 'This agent'} was not added here, and the server was not asked.`, LANE_CREATE_CLOSED);
    return;
  }
  try {
    await runStart(key, request);
  } catch {
    // Held again, so TRY AGAIN on the row repeats exactly this start.
    requests.set(key, request);
    fail(key, request, 'other');
  }
}

/** The row a start draws while it runs; a two click start carries its face. */
function putStarting(key: string, request: AgentStartRequest): void {
  useAgentStarts.getState().putStart({
    key,
    projectId: request.projectId,
    name: request.name,
    lane: request.lane,
    state: 'starting',
    ...(request.twoClick ? { face: request.avatar } : {}),
  });
}

async function runStart(key: string, request: AgentStartRequest): Promise<void> {
  putStarting(key, request);
  const token = laneCreationToken();
  const outcome = await createLane({
    host: request.host,
    name: request.lane,
    token,
    seat: request.seat,
    cwd: request.cwd,
    boot: request.boot,
    makeCwd: true,
    ...(request.modelPin ? { modelPin: request.modelPin } : {}),
    face: startFace(request),
  }).catch((err): CreateRefusal => ({
    kind: 'refused', detail: err instanceof Error ? err.message : String(err), unreached: true,
  }));

  if (outcome.kind !== 'done') {
    const failure = failureOf(outcome);
    /* A REFUSAL THAT MAY HAVE LEFT A LANE BEHIND IS TAKEN BACK BY ITS TOKEN. The
     * flags that refuse before tmux (folder, account, boot program, a name
     * already running) made nothing; anything else, a boot that failed or an
     * answer that never came back, may have. The revoke kills only the session
     * carrying this create's own token, so it can never touch another lane. */
    const madeNothing = outcome.kind === 'transportMissing'
      || outcome.existed || outcome.cwdMissing || outcome.seatMissing || outcome.bootMissing;
    if (!madeNothing) {
      await revokeLane({ host: request.host, name: request.lane, token }).catch(() => null);
    }
    fail(key, request, failure, outcome.kind === 'refused' ? outcome.detail : undefined);
    return;
  }

  const result = outcome.result;
  /* A HOST WITH NO REGISTRY CANNOT REGISTER, AND THE CREATE IS STILL WHOLE
   * (Acme, 3 Sep). Where the host keeps lanes, a create is whole only
   * when registered and booted; where it does not, only `booted` can say. */
  const hostKeepsLanes = result.hostRegistry !== false;
  const incomplete = hostKeepsLanes
    ? result.registry !== 'registered' || result.booted !== true
    : result.booted !== true;
  if (incomplete) {
    await revokeLane({ host: request.host, name: result.session, token }).catch(() => null);
    fail(key, request, 'didNotStart');
    return;
  }
  born(key, request, result);
}

function fail(key: string, request: AgentStartRequest, failure: StartFailure, said?: string): void {
  /* THE CORE'S WIRE GATE SPOKE: the server was too busy, so the plain line stands in for any other sentence. */
  const sentence = (said !== undefined ? wireFaultLine(said) : null)
    ?? startSentence(failure, request.name, Boolean(request.host.trim()));
  useAgentStarts.getState().putStart({
    key,
    projectId: request.projectId,
    name: request.name,
    lane: request.lane,
    state: 'failed',
    failure,
    sentence,
    ...(request.twoClick ? { face: request.avatar } : {}),
  });
  // A hidden start row reports its failure in the notice area without changing his folds.
  const state = useStore.getState();
  const project = state.projects.find((p) => p.id === request.projectId);
  if (!project || project.archived || state.collapsed[project.id]) reportFailure(sentence);
}

/** The seat, written once from the receipt, exactly as the dialog wrote it. */
function born(key: string, request: AgentStartRequest, result: CreateLaneResult): void {
  const store = useStore.getState();
  const project = store.projects.find((p) => p.id === request.projectId);
  requests.delete(key);
  useAgentStarts.getState().dropStart(key);
  /* THE PROJECT WAS REMOVED WHILE ITS AGENT STARTED. The lane stands on the
   * host and DMUX made it, but there is no project to hold its seat, so the
   * lane is left for the next Add Agent in its folder to add. That is said, in
   * one sentence, rather than ending in nothing; and the lane is noted as one
   * he took off the rail, so the adopt sweep (lib/laneAdopt) does not put it
   * back into another project he never chose. */
  if (!project) {
    const who = request.name.trim() || 'This agent';
    reportFailure(`${who} started after its project was removed, so SIMUX left it off the rail.`);
    store.setLaneAdopt(noteRemoved(store.laneAdopt, [result.session]));
    if (request.stageKey) releaseStagedImages(request.stageKey);
    return;
  }
  const identity = receiptIdentity(result);
  const seatHome = (result.seatHome ?? request.seat).trim();
  const origin: LaneOrigin = result.rowExisted === true
    ? ADOPTED_LANE
    : {
      kind: 'created',
      ...(identity ? { identity } : {}),
      ...(seatHome && request.runtime !== 'Shell' ? { seatHome } : {}),
    };
  const id = seatIdFor(result.session);
  const laneCwd = (result.cwd ?? request.cwd).trim();
  const agent: Agent = {
    id,
    name: request.name.trim() || result.session,
    title: request.title.trim() || 'Untitled account',
    workspace: result.session,
    runtime: request.runtime,
    model: request.model,
    status: 'offline',
    desc: request.desc.trim() || 'No description yet. SIMUX shows what the repo already says.',
    tabs: [FIRST_TAB[request.runtime]],
    origin,
    ...(laneCwd ? { laneCwd } : {}),
  };
  const at = Date.now();
  store.addAgent(project.id, agent, { keepDialogs: true });
  if (request.avatar) store.setImage(`agent:${id}`, request.avatar);
  store.recordLaneBirth(id, laneBirth(result, at));
  store.provePresent(id, at);
  writeBackFolder(project.id, laneCwd);
}

/**
 * THE FIRST AGENT'S FOLDER BECOMES THE PROJECT'S (DIAGNOSIS.md 3.2): a project
 * that declared no server folder now does, so its next agent, its chat and its
 * files all agree on where it lives. Never a folder under the Mac mount.
 */
export function writeBackFolder(projectId: string, folder: string): void {
  const store = useStore.getState();
  const project = store.projects.find((p) => p.id === projectId);
  const path = folder.trim();
  if (!project || !path || (project.hostPath ?? '').trim() || isMountedMacPath(path)) return;
  if (isLocalHost(project.host)) return;
  /* Every other field goes back as it stands, the chat block included: an
   * absent chat in this panel's shape DELETES the project's own. */
  store.editProject(project.id, {
    name: project.name,
    path: project.path,
    branch: project.branch,
    host: project.host ?? '',
    hostPath: path,
    chat: project.chat ?? null,
  });
}

/** For the tests: forget every live request between cases. */
export function resetStartsForTest(): void {
  requests.clear();
  counter = 0;
  useAgentStarts.setState({ starts: [], draft: null });
}
