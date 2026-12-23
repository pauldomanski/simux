


import { Suspense, lazy, useEffect, useRef, useState, type DragEvent } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { useStore } from '../../store/useStore';
import { useAgentStarts } from '../../store/agentStarts';
import { isPublicEdition } from '../../lib/edition';
import { withThe } from '../../lib/theWord';
import {
  addAgentModelPin, checkLaneFolder, codexModel, folderShown, folderTyped, hostLabel, isLocalHost,
  laneBootVerb, projectFolderMatches, projectHost, projectLane, serverFolderFor, standardFolderFor,
  type FolderAnswer,
} from '../../lib/lanes';
import {
  coreRefusalSentence, FIRST_TAB, failureOf, startAgent, startSentence, writeBackFolder,
} from '../../lib/addAgentStart';
import { useBackdropDismiss } from './useBackdropDismiss';
import { fetchSeatHomes, fetchSeatUsage, modelGlyph, type Seat } from '../../lib/seats';
import { hasNativeShell } from '../../lib/reveal';
import {
  adoptImageFile,
  adoptImagePath,
  IMAGE_EXTENSIONS,
} from '../../lib/images';
import Glyph from '../composer/Glyph';
import { registerDropSurface } from '../../lib/nativeDrop';
import { mappingConflict, seatIdFor } from '../../lib/mapping';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { nextStageKey, releaseStagedImages } from '../../lib/persist';
import { ADOPTED_LANE, type Agent, type Project, type Runtime } from '../../types/estate';
import { laneNameFor, laneSlug, projectPrefix } from '../../lib/projectPrefix';
import { SAFE_LANE_NAME } from '../../lib/launchTarget';
import { sessionsOn } from '../../lib/cmux';
import { fetchLaneFolder } from '../../lib/laneFolder';
import { fetchPaneProcesses, paneProfile } from '../../lib/runtimeExit';
import { GlyphTile } from './GlyphTile';
import { useGlyphOwner } from './useGlyphOwner';
import ov from './overlay.module.css';
import css from './AddAgentDialog.module.css';

/* Both dialogs used to create seats, so the mapping rule was one module they
 * shared. Add project creates a project only now, but this is still where
 * callers and tests reach for these. */
export { mappingConflict, seatIdFor };
export { SAFE_LANE_NAME };
export { coreRefusalSentence };

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}



const MODEL: Record<Exclude<Runtime, 'Codex'>, string> = {
  'Claude Code': 'Opus 5.5',
  // Antigravity is never added from this dialog (the estate adds its one lane by a row), and its model is agy's own.
  Antigravity: '-',
  Shell: '-',
};

/** The model a runtime stamps, given the plan of the home it boots on. */
export function modelFor(runtime: Runtime, plan: string): string {
  return runtime === 'Codex' ? codexModel(plan) : MODEL[runtime];
}

/** Which runtime family a seat is read as. */
export type SeatFamily = 'claude' | 'codex' | 'shell';

/** The runtime a family stamps. Plain terminal is an explicit choice. */
export function runtimeForFamily(family: SeatFamily): Runtime {
  if (family === 'codex') return 'Codex';
  if (family === 'shell') return 'Shell';
  return 'Claude Code';
}

/* THE RUNS WITH CHIPS, in the design's own words (design.md, More options). */
const RUNS_WITH: [SeatFamily, string][] = [
  ['claude', 'Claude'],
  ['codex', 'Codex'],
  ['shell', 'Plain terminal'],
];

/**
 * THE MODEL CHIPS A FAMILY OFFERS, AND ONLY MODELS THEY START.
 *
 * A chip never names a model it does not start (MODEL-CHOICE-CANON.md, and
 * DIAGNOSIS.md RC7: a "Sonnet 5" chip pinned the family word `sonnet`, which the
 * managed settings map to Opus 5.5, so it booted Opus under a Sonnet label).
 * Claude offers Opus 5.5 alone. Codex offers the one model its boot verb will
 * carry for the chosen account's plan.
 */
export function modelChoicesFor(family: SeatFamily, plan = ''): string[] {
  if (family === 'codex') return [codexModel(plan)];
  if (family === 'claude') return [MODEL['Claude Code']];
  return [];
}

/** The launch line a seat runs for a lane: the canonical attach. */
export function launchLineForLane(lane: string): string {
  return `online ${lane}`;
}

/** The launch line for a display name, slugged. Kept for callers and tests. */
export function launchLineForName(name: string): string {
  return launchLineForLane(laneSlug(name));
}

/** The BASE a dropped avatar is staged under before the seat that will own it
 *  exists. Each opening mints its own key from this with `nextStageKey`, so two
 *  openings never share a hold; the estate write that follows the start adopts
 *  the file under `agent:<id>`, and a start put away releases it. Shared with
 *  Edit agent, which stages the same shape and mints from the same base. */
export const AGENT_STAGE_KEY = 'staged:agent-avatar';

/** Browser-preview fallback: no native picker there, so read a data URL. */
function pickImageFile(onReject?: (reason: string) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) {
        resolve(null);
        return;
      }
      // Same validation as a drop: `accept` is a filter, not a guarantee.
      void adoptImageFile(AGENT_STAGE_KEY, file).then(({ src, reason }) => {
        if (reason) onReject?.(reason);
        resolve(src);
      });
    };
    input.click();
  });
}

/** Pick an avatar or a logo. Inside the shell this is the same native picker
 *  the inspector uses, and it yields the file path `images` stores. Shared with
 *  the glyph picker from here. */
export async function pickDialogImage(onReject?: (reason: string) => void): Promise<string | null> {
  if (!hasNativeShell()) return pickImageFile(onReject);
  const picked = await openFileDialog({
    multiple: false,
    directory: false,
    filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
  });
  if (typeof picked !== 'string') return null;
  const { src, reason } = await adoptImagePath(picked);
  if (reason) onReject?.(reason);
  return src;
}

/** Everything the dialog holds between opening and pressing. One object so a
 *  reset is one assignment and cannot leave a field behind. */
export interface AgentForm {
  name: string;
  /** ROLE on the page, the seat's title. */
  title: string;
  /** WHAT IT DOES on the page, the seat's description. */
  desc: string;
  /** `preset:<token>`, a file path, or a data URL. Whatever the images map holds. */
  avatar: string;
  /** RUNS WITH, in More options. Claude unless pressed otherwise. */
  family: SeatFamily;
  /** He pressed a RUNS WITH chip himself. */
  familyTouched: boolean;
  /** An account he picked in More options, as its home on the host, or blank
   *  for Pick for me. */
  seatHome: string;
  /** That account's plan, which a Codex seat's model follows. */
  seatPlan: string;
  /** SERVER FOLDER as he typed it, when he did. */
  cwd: string;
  cwdTouched: boolean;
  /** An agent already running for this project, chosen to be added. */
  adoptWorkspace: string;
  /** More options, open only by his own press. */
  advanced: boolean;
}

/** An empty form. */
export function blankForm(): AgentForm {
  return {
    name: '',
    title: '',
    desc: '',
    avatar: '',
    family: 'claude',
    familyTouched: false,
    seatHome: '',
    seatPlan: '',
    cwd: '',
    cwdTouched: false,
    adoptWorkspace: '',
    advanced: false,
  };
}

/**
 * THE ONE SENTENCE FOR A CREATE OUTCOME, for callers that hold an outcome
 * rather than a failure: the core's own sentence where it wrote one, and the
 * design's sentence for the failure otherwise.
 */
export function createFailureSentence(outcome: unknown, name = ''): string {
  if (!outcome || typeof outcome !== 'object' || !('kind' in outcome)) {
    return startSentence('other', name);
  }
  const kind = (outcome as { kind?: unknown }).kind;
  if (kind !== 'refused' && kind !== 'transportMissing') return startSentence('other', name);
  const refusal = outcome as Parameters<typeof failureOf>[0];
  return startSentence(failureOf(refusal), name);
}

/** The accounts a family offers, or why none were read. */
type HomeList =
  | { kind: 'reading' }
  | { kind: 'homes'; seats: Seat[] }
  | { kind: 'unread' };

/** An account's email as a person reads it, or blank when the host named none.
 *  The login the home is bound to wins over the estate's own label. */
export function accountEmail(seat: Pick<Seat, 'login' | 'email'>): string {
  const login = (seat.login ?? '').trim();
  if (login.includes('@')) return login;
  const email = (seat.email ?? '').trim();
  return email.includes('@') ? email : '';
}

/** One chip per account email, the first home for each. */
function accountChoices(list: HomeList): Seat[] {
  if (list.kind !== 'homes') return [];
  const seen = new Set<string>();
  return list.seats.filter((seat) => {
    const email = accountEmail(seat);
    if (!email || !seat.home || seen.has(email)) return false;
    seen.add(email);
    return true;
  });
}

/** A folder as the host would compare it: no trailing slash. */
function sameFolder(a: string, b: string): boolean {
  const trim = (p: string) => p.trim().replace(/\/+$/, '');
  return Boolean(trim(a)) && trim(a) === trim(b);
}

export interface AddAgentDialogProps {
  /** Called once a seat exists here, so the terminal can take focus. */
  onFocusTerminal?: () => void;
}



const AgentSheet = lazy(() => import('../onboarding/SetupSheet'));

export function AddAgentDialog(props: AddAgentDialogProps) {
  return isPublicEdition() ? <PublicAddAgentDialog /> : <EstateAddAgentDialog {...props} />;
}

function PublicAddAgentDialog() {
  const open = useStore((s) => s.addAgentOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <AgentSheet
        mode="dialog"
        entry="agent"
        onClose={() => useStore.getState().setAddAgentOpen(false)}
      />
    </Suspense>
  );
}

type Read<T> = { kind: 'reading' } | T;

function EstateAddAgentDialog({ onFocusTerminal }: AddAgentDialogProps) {
  const open = useStore((s) => s.addAgentOpen);
  const projects = useStore((s) => s.projects);
  const projectId = useStore((s) => s.addAgentProject);

  const [form, setForm] = useState<AgentForm>(blankForm);
  /** Why the last dropped or picked file was refused. */
  const [imageError, setImageError] = useState<string | null>(null);
  /* Starts SHUT, whatever the flag reads: this surface is its own chunk
   * (components/LazyView), and one first mounted by the press that opened it
   * must still count that press as an opening, fresh form and fresh key. */
  const [wasOpen, setWasOpen] = useState(false);
  /** Bumped by Try again, which asks the host every question again. */
  const [recheck, setRecheck] = useState(0);
  /* THE STAGING KEY FOR THIS OPENING, minted fresh on every open. Held in a
   * ref because the drop surface, the picker, the staged file and its release
   * all have to name the same key. */
  const stageKey = useRef('');
  /** One press per opening: a second click in the same batch sees this. */
  const pressed = useRef(false);
  const { picking } = useGlyphOwner('add-agent', (value) => {
    setForm((f) => ({ ...f, avatar: value }));
    setImageError(null);
  });
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal, suspended: picking });

  const project: Project | undefined = projects.find((p) => p.id === projectId);
  const host = project ? projectHost(project) : '';

  

  if (open !== wasOpen) {
    pressed.current = false;
    setWasOpen(open);
    const draft = open ? useAgentStarts.getState().draft : null;
    setForm(draft && draft.projectId === projectId
      ? { ...blankForm(), name: draft.name, title: draft.title, desc: draft.desc, avatar: draft.avatar }
      : blankForm());
    setImageError(null);
    setRecheck(0);
    if (open) stageKey.current = nextStageKey(AGENT_STAGE_KEY);
  }
  /* The draft is spent once the opening has taken it. Cleared in an effect,
   * because writing another store during this render would re-render the rail
   * in the middle of it. */
  useEffect(() => {
    if (!open) return;
    const starts = useAgentStarts.getState();
    if (starts.draft && starts.draft.projectId === projectId) starts.setDraft(null);
  }, [open, projectId]);

  const patch = (fields: Partial<AgentForm>) => setForm((f) => ({ ...f, ...fields }));

  /* Every way out that is not a press: the staged face is nobody's now. */
  const close = () => {
    releaseStagedImages(stageKey.current);
    useStore.getState().setAddAgentOpen(false);
  };
  const backdrop = useBackdropDismiss(close);
  useEffect(() => {
    if (!open || picking) return undefined;
    return armEscapeLayer(() => close());
  }, [open, picking]);

  /* A native Finder drop is delivered by the WINDOW, not by the DOM. */
  const [avatarOver, setAvatarOver] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const token = stageKey.current;
    return registerDropSurface({
      key: token,
      kind: 'image',
      onOver: setAvatarOver,
      onResult: ({ src, reason }) => {
        if (stageKey.current !== token) return;
        setImageError(reason);
        if (src) setForm((f) => ({ ...f, avatar: src }));
      },
    });
  }, [open]);

  /* THE HOST'S SESSIONS, read once per opening and again on Try again: the
   * names a new agent must not take, and the one that may already be his. */
  const [hostSessions, setHostSessions] = useState<Read<{ kind: 'read'; names: string[] } | { kind: 'unread' }>>(
    { kind: 'reading' },
  );
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setHostSessions({ kind: 'reading' });
    void sessionsOn(host).then((listing) => {
      if (!live) return;
      setHostSessions(listing.kind === 'workspaces'
        ? { kind: 'read', names: listing.names }
        : { kind: 'unread' });
    });
    return () => { live = false; };
  }, [open, host, recheck]);

  /* THE ACCOUNTS, for More options only. Nothing waits on this list any more
   * (DIAGNOSIS.md RC5). An agent runs on the account the person picks here; the host never picks one. */
  const [claudeHomes, setClaudeHomes] = useState<HomeList>({ kind: 'reading' });
  const [codexHomes, setCodexHomes] = useState<HomeList>({ kind: 'reading' });
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setClaudeHomes({ kind: 'reading' });
    setCodexHomes({ kind: 'reading' });
    let inventory: ReturnType<typeof fetchSeatHomes> | undefined;
    const ask = (family: 'claude' | 'codex', put: (l: HomeList) => void) => {
      void fetchSeatUsage(host, 'dmux', family).then(async (usage) => {
        if (!live) return;
        if (usage.kind === 'seats') {
          put({ kind: 'homes', seats: usage.seats.filter((s) => s.home) });
          return;
        }
        if (host) {
          const found = await (inventory ??= fetchSeatHomes(host));
          if (!live) return;
          if (found.kind === 'homes') {
            put({ kind: 'homes', seats: found[family] });
            return;
          }
        }
        put({ kind: 'unread' });
      }, () => {
        if (live) put({ kind: 'unread' });
      });
    };
    ask('claude', setClaudeHomes);
    ask('codex', setCodexHomes);
    return () => { live = false; };
  }, [open, host]);

  /* THE FOLDER THIS PROJECT'S LANE IS STANDING IN, for an old project whose
   * agents were adopted and never recorded one: rule 3 of serverFolderFor, and
   * how a project that leans on the mount keeps its folder (risk 3). */
  const ownLane = project ? projectLane(project) : '';
  const needsLive = Boolean(project && ownLane && !(project.hostPath ?? '').trim()
    && !project.agents.some((a) => (a.laneCwd ?? '').trim()));
  const [liveSibling, setLiveSibling] = useState<{ lane: string; path: string } | null>(null);
  useEffect(() => {
    if (!open || !needsLive) return undefined;
    let live = true;
    void fetchLaneFolder(host, ownLane).then((folder) => {
      if (live) setLiveSibling({ lane: ownLane, path: folder.kind === 'read' ? folder.path : '' });
    });
    return () => { live = false; };
  }, [open, host, ownLane, needsLive]);
  const siblingRead = needsLive && liveSibling?.lane === ownLane ? liveSibling.path : '';
  /* WHILE THAT FOLDER IS STILL BEING READ, the press waits for it: a quick
   * press would otherwise make the standard folder beside the one this
   * project's own agents already use. The read always answers, so this is
   * brief, and an answer with no folder settles it too. */
  const siblingPending = needsLive && liveSibling?.lane !== ownLane;

  /* WHERE THE AGENT WORKS: the rule's folder, or the one he typed. */
  const ruled = serverFolderFor(project, siblingRead);
  const cwd = form.cwdTouched ? folderTyped(form.cwd, host) : ruled;
  const matches = projectFolderMatches(project, cwd);
  const matchKey = matches.join('\u0000');

  /* THE HOST'S ANSWER ABOUT THAT FOLDER, read only, asked while the dialog is
   * open (DIAGNOSIS.md 3.3). Debounced while he types a folder; asked again on
   * Try again. */
  const [folder, setFolder] = useState<{ key: string; answer: FolderAnswer } | null>(null);
  const folderKey = `${host}\u0000${cwd}\u0000${matchKey}\u0000${recheck}`;
  useEffect(() => {
    if (!open || !cwd.trim()) return undefined;
    let live = true;
    const wait = form.cwdTouched ? 400 : 0;
    const timer = setTimeout(() => {
      void checkLaneFolder(host, cwd, matches).then((answer) => {
        if (live) setFolder({ key: folderKey, answer });
      });
    }, wait);
    return () => { live = false; clearTimeout(timer); };
  }, [open, folderKey]);
  const folderAnswer: Read<FolderAnswer> = folder?.key === folderKey ? folder.answer : { kind: 'reading' };

  /* THE SESSION NAME: the project's prefix and the name's slug, with NO
   * numbered suffix. A name already running is either his to add or another
   * agent's, and the page says which (design.md); DMUX never makes name-2 by
   * itself. */
  const prefix = project ? projectPrefix(projects, project.id) : '';
  const lane = laneNameFor(prefix, form.name, []);
  const laneValid = Boolean(lane) && SAFE_LANE_NAME.test(lane);
  const sessionNames = hostSessions.kind === 'read' ? hostSessions.names : [];
  const mapped = new Set(projects.flatMap((p) => p.agents.map((a) => a.workspace)));
  const running = laneValid && sessionNames.includes(lane);

  /* WHERE A RUNNING LANE OF THIS NAME IS STANDING, when the folder verb could
   * not say: a host whose script predates it still answers this. */
  const [runningFolder, setRunningFolder] = useState<{ lane: string; path: string } | null>(null);
  useEffect(() => {
    if (!open || !running || mapped.has(lane)) return undefined;
    let live = true;
    void fetchLaneFolder(host, lane).then((read) => {
      if (live) setRunningFolder({ lane, path: read.kind === 'read' ? read.path : '' });
    });
    return () => { live = false; };
  }, [open, host, lane, running]);

  /* THE AGENTS ALREADY RUNNING FOR THIS PROJECT: lanes working in its folder
   * that no project shows yet. Only these, never every lane on the host. */
  const projectFolders = [cwd, ...matches];
  const inFolder = new Map<string, string>();
  if (folderAnswer.kind === 'answered') {
    for (const row of folderAnswer.lanes) {
      if (!mapped.has(row.name)) inFolder.set(row.name, row.cwd);
    }
  }
  if (running && runningFolder?.lane === lane && !mapped.has(lane)
    && projectFolders.some((p) => sameFolder(p, runningFolder.path))) {
    inFolder.set(lane, runningFolder.path);
  }
  const runningHere = running && inFolder.has(lane);
  const nameTaken = laneValid && !runningHere && (running || mappingConflict(projects, lane) !== null);

  /* WHAT AN AGENT BEING ADDED IS RUNNING, read off its own pane, so a Codex
   * lane is added as Codex without his having to say so. */
  const adoptTarget = form.adoptWorkspace || (runningHere ? lane : '');
  const [profile, setProfile] = useState<{ lane: string; runtime: Runtime | ''; model: string } | null>(null);
  useEffect(() => {
    if (!open || !adoptTarget) return undefined;
    let live = true;
    void fetchPaneProcesses(host, adoptTarget).then((processes) => {
      if (!live) return;
      const read = processes.kind === 'read' ? paneProfile(processes.receipt.screen ?? []) : null;
      setProfile({ lane: adoptTarget, runtime: read?.runtime ?? '', model: read?.model ?? '' });
    });
    return () => { live = false; };
  }, [open, host, adoptTarget]);
  const family: SeatFamily = form.familyTouched || !profile || profile.lane !== adoptTarget || !profile.runtime
    ? form.family
    : profile.runtime === 'Codex' ? 'codex' : 'claude';
  const runtime = runtimeForFamily(family);
  /* A client's own server sets a Claude lane's model (the box kit), so no chip
   * is drawn there, exactly as before. An agent being added carries what its own
   * pane says, when it could be read. */
  const hostSetsModel = Boolean(host) && runtime === 'Claude Code';
  const adoptedProfile = profile && profile.lane === (form.adoptWorkspace || (runningHere ? lane : ''))
    ? profile : null;
  const model = adoptedProfile?.model
    || (hostSetsModel ? 'Unknown' : modelFor(runtime, form.seatPlan));
  const modelChoices = hostSetsModel ? [] : modelChoicesFor(family, form.seatPlan);
  const who = form.name.trim() || 'Your agent';

  /* WHAT THE ONE SLOT SAYS, in the order he meets the reasons. */
  const adopting = adoptTarget;
  const unreachable = hostSessions.kind === 'unread' && folderAnswer.kind === 'unreached';
  const folderRefused = folderAnswer.kind === 'answered' && folderAnswer.state === 'refuse';
  const standard = standardFolderFor(project);

  /** The next name that is free on the host and in DMUX: Lead 2, Lead 3. */
  const nextName = (() => {
    if (!nameTaken) return '';
    for (let n = 2; n < 100; n += 1) {
      const candidate = `${form.name.trim()} ${n}`;
      const next = laneNameFor(prefix, candidate, []);
      if (next && !sessionNames.includes(next) && mappingConflict(projects, next) === null) return candidate;
    }
    return '';
  })();

  type Slot =
    | { kind: 'where' }
    | { kind: 'running'; name: string }
    | { kind: 'error'; sentence: string };
  const slot: Slot = form.adoptWorkspace
    ? { kind: 'running', name: form.name.trim() || form.adoptWorkspace }
    : unreachable
      ? { kind: 'error', sentence: startSentence('unreachable', who, Boolean(host)) }
      : runningHere
        ? { kind: 'running', name: who }
        : nameTaken
          ? { kind: 'error', sentence: startSentence('nameTaken', who) }
          : folderRefused
            ? { kind: 'error', sentence: startSentence('folder', who) }
            : { kind: 'where' };

  /* THE ACCOUNT THE LANE BOOTS ON: his pick, else the project's own created
   * agent of the same runtime, else nothing and the host picks. */
  const sibling = project?.agents.find((agent) => (
    !agent.archived && agent.runtime === runtime && agent.origin.kind === 'created'
    && Boolean(agent.origin.seatHome?.trim())
  ));
  const seatHome = form.seatHome
    || (sibling?.origin.kind === 'created' ? sibling.origin.seatHome?.trim() ?? '' : '');

  /* ---- the acts ---- */

  /** Add an agent that is already running: no lane is made, none is owned. */
  const adopt = (workspace: string) => {
    if (!project || pressed.current) return;
    pressed.current = true;
    const store = useStore.getState();
    const laneCwd = inFolder.get(workspace) ?? '';
    const id = seatIdFor(workspace);
    const agent: Agent = {
      id,
      name: form.name.trim() || workspace,
      title: form.title.trim() || 'Untitled account',
      workspace,
      runtime,
      model,
      status: 'offline',
      desc: form.desc.trim() || 'No description yet. SIMUX shows what the repo already says.',
      tabs: [FIRST_TAB[runtime]],
      origin: ADOPTED_LANE,
      ...(laneCwd ? { laneCwd } : {}),
    };
    store.addAgent(project.id, agent);
    if (form.avatar) store.setImage(`agent:${id}`, form.avatar);
    void store.recheckSeat(id, projectHost(project), workspace, { force: true });
    if (laneCwd) writeBackFolder(project.id, laneCwd);
    onFocusTerminal?.();
  };

  /** Start the agent in the background and close at once. */
  const add = () => {
    if (!project || !laneValid || pressed.current) return;
    pressed.current = true;
    startAgent({
      projectId: project.id,
      host,
      lane,
      name: form.name.trim(),
      title: form.title,
      desc: form.desc,
      runtime,
      model,
      boot: laneBootVerb(runtime, lane, model),
      seat: runtime === 'Shell' ? '' : seatHome,
      cwd,
      modelPin: addAgentModelPin(host, runtime, model, false),
      avatar: form.avatar,
      stageKey: stageKey.current,
    });
    // The start owns the staged face now, so nothing is released here.
    useStore.getState().setAddAgentOpen(false);
  };

  /** The fix for a folder the server cannot use: the rule's own folder. */
  const useStandardFolder = () => {
    if (!project || !standard) return;
    const store = useStore.getState();
    store.editProject(project.id, {
      name: project.name,
      path: project.path,
      branch: project.branch,
      host: project.host ?? '',
      hostPath: standard,
      chat: project.chat ?? null,
    });
    patch({ cwd: '', cwdTouched: false });
    setRecheck((n) => n + 1);
  };

  if (!open) return null;

  /* THE PRIMARY BUTTON IS THE ONE FIX, when there is something to fix. */
  const primary: { label: string; onPress: () => void; enabled: boolean } = slot.kind === 'running'
    ? { label: 'ADD IT', onPress: () => adopt(adopting), enabled: Boolean(adopting) }
    : slot.kind === 'error' && unreachable
      ? { label: 'TRY AGAIN', onPress: () => setRecheck((n) => n + 1), enabled: true }
      : slot.kind === 'error' && nameTaken
        ? {
          label: nextName ? `USE ${nextName.toUpperCase()}` : 'TRY AGAIN',
          onPress: () => (nextName ? patch({ name: nextName }) : setRecheck((n) => n + 1)),
          enabled: true,
        }
        : slot.kind === 'error' && folderRefused
          ? standard && !sameFolder(standard, cwd)
            ? { label: 'USE THE STANDARD FOLDER', onPress: useStandardFolder, enabled: true }
            : { label: 'TRY AGAIN', onPress: () => setRecheck((n) => n + 1), enabled: true }
          : {
            label: 'ADD AGENT',
            onPress: add,
            enabled: Boolean(project && form.name.trim() && laneValid && !siblingPending),
          };

  /* A client's server by the project name it serves, and never by its ssh
   * line: when more than one project shares it, it is this project's server. */
  const hostName = host && !isLocalHost(host) ? hostLabel(host, projects) : '';
  const where = isLocalHost(host)
    ? 'on this Mac'
    : !host
      ? 'on the server'
      : projects.some((p) => p.name === hostName) ? `on ${withThe(hostName)} server` : "on this project's server";
  const whereLead = `${who} runs ${where}, in ${withThe(project?.name ?? 'project')} folder.`;
  const whereNote = seatHome && form.seatHome
    ? 'SIMUX makes the folder if it is missing, and starts it on the account you picked.'
    : 'SIMUX makes the folder if it is missing. Pick the account it runs on under More options.';

  const accounts = family === 'shell' ? [] : accountChoices(family === 'codex' ? codexHomes : claudeHomes);
  const alreadyRunning = Array.from(inFolder.keys());
  const initials = (form.name || '··').slice(0, 2).toUpperCase();

  const openPicker = () => {
    setImageError(null);
    useStore.getState().openGlyphPicker({
      owner: 'add-agent',
      value: form.avatar,
      stage: stageKey.current,
      scope: `${form.name.trim() || 'new seat'} · ${project ? project.name : 'no project'}`,
    });
  };

  const drop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const token = stageKey.current;
    const { src, reason } = await adoptImageFile(token, file);
    if (stageKey.current !== token) {
      if (src) releaseStagedImages(token);
      return;
    }
    setImageError(reason);
    if (src) patch({ avatar: src });
  };

  return (
    <div
      className={`${ov.overlay} ${ov.overlayAgent}`}
      role="presentation"
      {...backdrop}
    >
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.panelForm}`}
        role="dialog"
        aria-modal="true"
        aria-label="Add agent"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// ADD AGENT</span>
          {/* The project, and nothing else: no host, no path (design.md). */}
          <span className={`mono ${ov.scope}`}>{project ? project.name : 'No project'}</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        <div className={ov.body}>
          <div className={ov.tileSlot}>
            <GlyphTile
              value={form.avatar}
              initials={initials}
              hint={['CLICK TO PICK', 'OR DROP AN IMAGE']}
              label="Pick a glyph"
              stage={stageKey.current}
              over={avatarOver}
              onOpen={openPicker}
              onDrop={(e) => void drop(e)}
              notice={imageError ? (
                <span className={`mono ${ov.notice}`} role="status">
                  {imageError}
                </span>
              ) : undefined}
            />
          </div>

          <div className={`${ov.fields} ${ov.calmFields}`}>
            <label className={ov.field} data-six-answer="name">
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>NAME</span>
              </div>
              <input
                className={ov.input}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value, adoptWorkspace: '' })}
                placeholder="Lead"
                spellCheck={false}
                autoFocus
              />
            </label>

            <label className={ov.field} data-six-answer="title">
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>ROLE</span>
                <span className={`mono ${ov.aside}`}>Optional.</span>
              </div>
              <input
                className={ov.input}
                value={form.title}
                onChange={(e) => patch({ title: e.target.value })}
                placeholder="Account Lead"
              />
            </label>
            <label className={ov.field} data-six-answer="description">
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>WHAT IT DOES</span>
                <span className={`mono ${ov.aside}`}>Optional.</span>
              </div>
              <input
                className={ov.input}
                value={form.desc}
                onChange={(e) => patch({ desc: e.target.value })}
                placeholder="Oversees sales and delivery."
              />
            </label>

            {family !== 'shell' && (
              <div className={`${css.group} ${css.modelGroup}`} data-six-answer="model">
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>MODEL</span>
                </div>
                {modelChoices.length > 0 && (
                  <div className={ov.chips}>
                    {modelChoices.map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        className={cn('mono', ov.chip, ov.chipOn)}
                        aria-pressed
                        data-model-choice={choice}
                      >
                        <span className={css.modelIdent}>
                          <Glyph name={modelGlyph(family, choice)} size={12} />
                          {choice}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {hostSetsModel && (
                  <span className={`mono ${css.derived}`}>This project&apos;s server sets the model.</span>
                )}
              </div>
            )}

            {/* THE ONE SLOT: where it runs, the agent already running, or the one
                sentence of what is wrong. Never a path, never a code. */}
            {slot.kind === 'where' && (
              <div className={ov.where} data-add-agent-slot="where" role="status">
                <span className={ov.whereDot} aria-hidden="true" />
                <div>
                  <p className={ov.whereLead}>{whereLead}</p>
                  <p className={ov.whereNote}>{whereNote}</p>
                </div>
              </div>
            )}
            {slot.kind === 'running' && (
              <div className={ov.where} data-add-agent-slot="running" role="status">
                <span className={cn(ov.whereDot, ov.whereDotQuiet)} aria-hidden="true" />
                <div>
                  <p className={ov.whereLead}>{startSentence('running', slot.name)}</p>
                  <p className={ov.whereNote}>Add it to show it here. Nothing new is started.</p>
                </div>
              </div>
            )}
            {slot.kind === 'error' && (
              <div className={cn(ov.where, ov.whereErr)} data-add-agent-slot="error" role="alert">
                <span className={cn(ov.whereDot, ov.whereDotClay)} aria-hidden="true" />
                <div>
                  <p className={ov.whereLead} data-add-agent-error>{slot.sentence}</p>
                  <p className={ov.whereNote}>Nothing was made, and your words stay in the form.</p>
                </div>
              </div>
            )}

            {/* MORE OPTIONS, and only his own press opens it. */}
            <button
              type="button"
              className={`mono ${ov.advancedButton} ${ov.moreRow}`}
              aria-expanded={form.advanced}
              onClick={() => patch({ advanced: !form.advanced })}
            >
              MORE OPTIONS
            </button>

            <div className={ov.advancedFields} hidden={!form.advanced} data-more-options>
              <div className={`${css.group} ${ov.ruled}`} data-runtime-choice>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>RUNS WITH</span>
                </div>
                <div className={ov.chips}>
                  {RUNS_WITH.map(([chipFamily, label]) => (
                    <button
                      key={chipFamily}
                      type="button"
                      className={cn('mono', ov.chip, family === chipFamily && ov.chipOn)}
                      aria-pressed={family === chipFamily}
                      onClick={() => patch({ family: chipFamily, familyTouched: true, seatHome: '', seatPlan: '' })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {family !== 'shell' && (
                <div className={css.group} data-account-choice>
                  <div className={ov.labelRow}>
                    <span className={`mono ${ov.fieldLabel}`}>ACCOUNT</span>
                    <span className={`mono ${ov.aside}`}>SIMUX picks one if you leave this.</span>
                  </div>
                  <div className={ov.chips}>
                    <button
                      type="button"
                      className={cn('mono', ov.chip, !form.seatHome && ov.chipOn)}
                      aria-pressed={!form.seatHome}
                      onClick={() => patch({ seatHome: '', seatPlan: '' })}
                    >
                      Pick for me
                    </button>
                    {accounts.map((seat) => (
                      <button
                        key={seat.home}
                        type="button"
                        className={cn('mono', ov.chip, form.seatHome === seat.home && ov.chipOn)}
                        aria-pressed={form.seatHome === seat.home}
                        data-account={accountEmail(seat)}
                        onClick={() => patch({ seatHome: seat.home, seatPlan: seat.plan })}
                      >
                        {accountEmail(seat)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className={ov.field}>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>SERVER FOLDER</span>
                  <span className={`mono ${ov.aside}`}>Made for you if it is missing.</span>
                </div>
                <input
                  className={`${ov.input} ${css.laneInput}`}
                  value={form.cwdTouched ? form.cwd : folderShown(ruled)}
                  aria-label="Server folder"
                  spellCheck={false}
                  onChange={(e) => patch({ cwd: e.target.value, cwdTouched: true })}
                />
              </label>

              {alreadyRunning.length > 0 && (
                <div className={css.group} data-adopt-lanes>
                  <div className={ov.labelRow}>
                    <span className={`mono ${ov.fieldLabel}`}>USE AN AGENT THAT IS ALREADY RUNNING</span>
                  </div>
                  <div className={ov.chips}>
                    {alreadyRunning.map((workspace) => (
                      <button
                        key={workspace}
                        type="button"
                        className={cn('mono', ov.chip, form.adoptWorkspace === workspace && ov.chipOn)}
                        aria-pressed={form.adoptWorkspace === workspace}
                        data-adopt-lane={workspace}
                        onClick={() => patch({
                          adoptWorkspace: form.adoptWorkspace === workspace ? '' : workspace,
                        })}
                      >
                        {workspace}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className={ov.footer}>
          <button type="button" className={`mono ${ov.cancel}`} onClick={close}>
            CANCEL
          </button>
          <button
            type="button"
            className={cn('mono', ov.primary, !primary.enabled && ov.primaryOff)}
            disabled={!primary.enabled}
            data-add-agent-primary
            onClick={primary.onPress}
          >
            {primary.label}
          </button>
        </div>
      </div>
    </div>
  );
}
