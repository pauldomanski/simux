/* S13. Choose a project folder: one folder on one machine, with the right
 * defaults and no estate fields.
 *
 * The same screen in setup and as the public edition's Add project (DESIGN.md
 * principle 6 and section 7: the rail's plus opens S13 as a dialog, through
 * AddProjectDialog). On This Mac the folder comes from the macOS folder picker,
 * a recent folder chip, or NEW FOLDER in ~/Projects; on a server it is typed and
 * checked. Either way the machine's own host tools say what the folder is
 * (./folder.ts), so the Git line is a measurement: "A Git repository on
 * {branch}." for a repository, otherwise a checkbox that is on for a new or
 * empty folder and off for one that already has files.
 *
 * Nothing is made until the person presses: CREATE IT makes a server's missing
 * folder, and CREATE PROJECT makes a new folder, starts the repository when the
 * box is ticked, and records the project. In setup the record is the step's
 * proof, because the saved projects are first written when the first agent
 * exists (DESIGN.md section 9); as a dialog the project joins the rail at once.
 * The name and the folder are checked again against the live projects after
 * the machine answers (lib/projectCreation, createMachineProject). */

import { Suspense, lazy, useEffect, useRef, useState, type DragEvent } from 'react';
import type { Project } from '../../../types/estate';
import { adoptImageFile } from '../../../lib/images';
import { projectIdFor } from '../../../lib/mapping';
import { firstRunHeld, nextStageKey, releaseStagedImages } from '../../../lib/persist';
import { createMachineProject, projectFolderOwnerOn, projectNamedLike } from '../../../lib/projectCreation';
import { projectPrefixes, uniquePrefix } from '../../../lib/projectPrefix';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { useStore } from '../../../store/useStore';
import { GlyphTile } from '../../dialogs/GlyphTile';
import overlay from '../../dialogs/overlay.module.css';
import { useGlyphOwner } from '../../dialogs/useGlyphOwner';
import { StepFrame } from '../StepFrame';
import type { StepProps } from '../steps';
import sheet from '../SetupSheet.module.css';
import { useSeatMachines } from '../seats/flow';
import { SeatProblem, type Problem } from '../seats/SeatProblem';
import seats from '../seats/Seats.module.css';
import * as copy from './copy';
import {
  checkFolder, folderName, macPrivacyFolder, makeFolder, newFolderPath, openPrivacySettings, pickFolder,
  recentFolders, startGit, type FolderFacts, type FolderRead, type RecentFolder,
} from './folder';
import css from './Project.module.css';

/* The app's own glyph picker lives in the main app, which setup does not draw,
 * so setup raises the same picker itself. */
const GlyphPicker = lazy(() => import('../../dialogs/GlyphPicker').then((m) => ({ default: m.GlyphPicker })));

const NO_PROJECTS: readonly Project[] = [];

/** The projects this person has. A public first run holds only the app's
 *  example projects in memory, which are nobody's (lib/persist, the first run
 *  hold), so no name or folder clashes with them. */
function ownedProjects(): readonly Project[] {
  return firstRunHeld() ? NO_PROJECTS : useStore.getState().projects;
}

type Busy = 'checking' | 'making' | 'cloning' | 'creating';

const BUSY_WORDS: Record<Busy, string> = {
  checking: copy.CHECKING,
  making: copy.MAKING,
  cloning: copy.CLONING,
  creating: copy.CREATING,
};

type Failed = { kind: 'failed'; problem?: Problem; taken?: string };

export default function ProjectStep({ step, mode, go, back, canGoBack, prove, close }: StepProps): JSX.Element {
  const machines = useSeatMachines();
  const storeProjects = useStore((s) => s.projects);
  const projects = firstRunHeld() ? NO_PROJECTS : storeProjects;
  const [host, setHost] = useState<string | null>(null);
  const machine = machines.find((m) => m.host === host) ?? machines[0] ?? null;

  const [folder, setFolder] = useState<FolderFacts | null>(null);
  /** NEW FOLDER's name while it is being typed, This Mac only. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [freshTaken, setFreshTaken] = useState<string | null>(null);
  const [serverPath, setServerPath] = useState('');
  const [more, setMore] = useState(false);
  const [cloneUrl, setCloneUrl] = useState('');
  const [name, setName] = useState('');
  const touched = useRef(false);
  const [nameRejected, setNameRejected] = useState<string | null>(null);
  const [git, setGit] = useState(true);
  const [logo, setLogo] = useState('');
  const [busy, setBusy] = useState<Busy | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [recent, setRecent] = useState<RecentFolder[]>([]);
  /** Every answer is for the choice that asked; a later choice makes it old. */
  const epoch = useRef(0);
  const stage = useRef('');
  if (!stage.current) stage.current = nextStageKey('staged:project-logo');
  const created = useRef(false);

  const { picking } = useGlyphOwner('add-project', (value) => setLogo(value));
  const pickerUp = useStore((s) => s.glyphPicker !== null);

  /* A logo staged for a project that was never made is nobody's. */
  useEffect(() => () => {
    epoch.current += 1;
    if (!created.current) releaseStagedImages(stage.current);
  }, []);

  const local = machine?.local ?? false;
  const machineHost = machine?.host ?? '';
  useEffect(() => {
    if (!machineHost || !local) {
      setRecent([]);
      return undefined;
    }
    let live = true;
    void recentFolders(machineHost).then((found) => { if (live) setRecent(found); });
    return () => { live = false; };
  }, [machineHost, local]);

  const follow = (path: string): void => {
    if (!touched.current) setName(folderName(path));
  };

  const adopt = (facts: FolderFacts): void => {
    setFolder(facts);
    setGit(facts.kind === 'missing' || (!facts.git && (facts.empty || facts.created)));
    follow(facts.path);
  };

  /** A refusal from the machine as its one sentence and its one action. */
  const failure = (read: FolderRead, path: string, made: boolean, retry: () => void): Problem => {
    if (read.kind === 'refused' && read.code === 'denied' && local) {
      return { sentence: copy.blocked(path), action: { label: copy.OPEN_PRIVACY, onPress: () => { void openPrivacySettings(); } } };
    }
    const where = machine?.name ?? '';
    return {
      sentence: made ? copy.notMade(path, where) : copy.notChecked(path, where),
      action: { label: copy.TRY_AGAIN, onPress: retry },
    };
  };

  const clearFolder = (): void => {
    epoch.current += 1;
    setFolder(null);
    setFresh(null);
    setFreshTaken(null);
    setProblem(null);
    setBusy(null);
  };

  const choose = async (path: string): Promise<void> => {
    if (!machine) return;
    clearFolder();
    const mine = epoch.current;
    setBusy('checking');
    const read = await checkFolder(machine.host, path);
    if (epoch.current !== mine) return;
    setBusy(null);
    if (read.kind === 'refused') {
      setProblem(failure(read, path, false, () => { void choose(path); }));
      return;
    }
    adopt(read);
  };

  const pick = async (): Promise<void> => {
    const path = await pickFolder();
    if (path) await choose(path);
  };

  const startNew = (): void => {
    clearFolder();
    setFresh('');
    setGit(true);
    if (!touched.current) setName('');
  };

  const createIt = async (): Promise<void> => {
    if (!machine || folder?.kind !== 'missing') return;
    const path = folder.path;
    const url = more ? cloneUrl.trim() : '';
    epoch.current += 1;
    const mine = epoch.current;
    setProblem(null);
    setBusy(url ? 'cloning' : 'making');
    const read = await makeFolder(machine.host, path, url ? { clone: url } : {});
    if (epoch.current !== mine) return;
    setBusy(null);
    if (read.kind === 'found') {
      adopt(read);
      return;
    }
    const retry = () => { void createIt(); };
    setProblem(read.kind === 'refused' && read.code === 'clone_failed'
      ? { sentence: copy.notCloned(path), action: { label: copy.TRY_AGAIN, onPress: retry } }
      : failure(read, path, true, retry));
  };

  const chosenPath = fresh !== null ? newFolderPath(fresh) : folder?.kind === 'found' ? folder.path : null;
  const trimmed = name.trim();
  const named = trimmed ? projectNamedLike(projects, name) : null;
  const nameProblem = nameRejected ?? (!trimmed ? null
    : !projectIdFor(name) ? copy.NAME_NEEDS_LETTER
      : named ? copy.nameTaken(named.name) : null);
  const owner = machine && chosenPath ? projectFolderOwnerOn(projects, machine.host, chosenPath) : null;
  const ready = !!machine && !!chosenPath && !!trimmed && !nameProblem && !owner && !busy && !freshTaken;

  const finish = (project: Project): void => {
    created.current = true;
    if (mode === 'setup') {
      prove({ project, ...(logo ? { logo } : {}) });
      go('agent');
      return;
    }
    const live = useStore.getState();
    live.addProject(project);
    if (logo) live.setImage(`proj:${project.id}`, logo);
    close();
  };

  const createProject = async (): Promise<void> => {
    if (!machine || !ready || !chosenPath) return;
    const on = machine;
    const path = chosenPath;
    const isFresh = fresh !== null;
    const facts = folder;
    const wantGit = git;
    const draft: Project = {
      id: projectIdFor(name),
      name: trimmed,
      path,
      branch: 'main',
      prefix: uniquePrefix(name, projectPrefixes(ownedProjects()).values()),
      host: on.host,
      ...(on.local ? {} : { transport: 'ssh' as const }),
      agents: [],
    };
    epoch.current += 1;
    const mine = epoch.current;
    const retry = () => { void createProject(); };
    setProblem(null);
    setNameRejected(null);
    setBusy(isFresh ? 'making' : 'creating');
    const outcome = await createMachineProject<Failed>(draft, {
      currentProjects: ownedProjects,
      prepare: async () => {
        if (isFresh) {
          const read = await makeFolder(on.host, path, { fresh: true, ...(wantGit ? { git: 'main' } : {}) });
          if (read.kind === 'refused' && read.code === 'exists') return { kind: 'failed', taken: path };
          if (read.kind !== 'found') return { kind: 'failed', problem: failure(read, path, true, retry) };
          if (epoch.current === mine) {
            // The folder exists now: a second press uses it rather than
            // making it again.
            setFresh(null);
            setFolder(read);
          }
          return { kind: 'ready', path: read.path, branch: read.branch ?? 'main' };
        }
        if (facts?.kind !== 'found') return { kind: 'failed' };
        if (wantGit && !facts.git) {
          const read = await startGit(on.host, facts.path, 'main');
          if (read.kind !== 'found' || !read.git) {
            return { kind: 'failed', problem: { sentence: copy.noGit(facts.path), action: { label: copy.TRY_AGAIN, onPress: retry } } };
          }
          if (epoch.current === mine) setFolder(read);
          return { kind: 'ready', path: read.path, branch: read.branch ?? 'main' };
        }
        return { kind: 'ready', path: facts.path, branch: facts.branch ?? 'main' };
      },
      commit: (project) => {
        if (epoch.current !== mine) return false;
        finish(project);
        return true;
      },
    });
    if (epoch.current !== mine || outcome.kind === 'created') return;
    setBusy(null);
    if (outcome.kind === 'nameRefused') {
      setNameRejected(projectIdFor(draft.name) ? copy.nameTaken(outcome.project.name) : copy.NAME_NEEDS_LETTER);
    } else if (outcome.kind === 'folderTaken') {
      setProblem({ sentence: copy.folderTaken(outcome.owner) });
    } else if (outcome.kind === 'failed') {
      if (outcome.taken) setFreshTaken(copy.newFolderTaken(outcome.taken));
      else if (outcome.problem) setProblem(outcome.problem);
    }
  };

  const addMachine = (): void => {
    if (mode === 'dialog') {
      close();
      useOnboardingStore.getState().openAddMachine(true);
    } else {
      go('machine-choice');
    }
  };

  const escape = mode === 'dialog' && !canGoBack ? close : undefined;

  if (!machine) {
    return (
      <StepFrame step={step} heading={copy.TITLE} back={canGoBack ? back : undefined} onEscape={escape}>
        <div className={seats.stack}>
          <SeatProblem problem={{ sentence: copy.NO_MACHINE, action: { label: copy.ADD_MACHINE, onPress: addMachine } }} />
        </div>
      </StepFrame>
    );
  }

  const openPicker = (): void => {
    useStore.getState().openGlyphPicker({
      owner: 'add-project',
      value: logo,
      stage: stage.current,
      scope: trimmed || 'new project',
    });
  };

  const drop = async (e: DragEvent<HTMLElement>): Promise<void> => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const { src } = await adoptImageFile(stage.current, file);
    if (src) setLogo(src);
  };

  const initials = (trimmed || '·').slice(0, 2).toUpperCase();
  const privacy = local && chosenPath && macPrivacyFolder(machine.host, chosenPath) ? copy.PRIVACY_LINE : undefined;
  const clash = named && !nameRejected && mode === 'dialog'
    ? { label: copy.OPEN_IT, onPress: () => { useStore.getState().focusProject(named.id); close(); } }
    : null;

  const status = (): JSX.Element | null => {
    if (busy === 'checking' || busy === 'cloning' || (busy === 'making' && fresh === null)) {
      return <p className={seats.status} data-project-status="">{BUSY_WORDS[busy]}</p>;
    }
    if (folder?.kind === 'missing') {
      return (
        <div className={seats.question}>
          <p className={css.line} data-project-status="">{copy.MISSING}</p>
          <button type="button" className={`${overlay.cancel} ${css.inlineAction}`} onClick={() => { void createIt(); }}>
            {copy.CREATE_IT}
          </button>
        </div>
      );
    }
    if (folder?.kind !== 'found' || fresh !== null) return null;
    if (local) return <p className={css.path} data-project-path="">{folder.path}</p>;
    const line = folder.created ? copy.CREATED
      : folder.git && folder.branch ? copy.foundRepository(folder.branch) : copy.FOUND;
    return <p className={css.line} data-project-status="">{line}</p>;
  };

  const gitLine = (): JSX.Element | null => {
    if (fresh === null && folder?.kind === 'found' && folder.git) {
      if (!local || !folder.branch) return null;
      return <p className={css.line} data-project-git="">{copy.repositoryOn(folder.branch)}</p>;
    }
    return (
      <label className={css.gitCheck} data-project-git="">
        <input type="checkbox" checked={git} onChange={(e) => setGit(e.target.checked)} />
        <span>{copy.START_GIT}</span>
      </label>
    );
  };

  return (
    <>
      <StepFrame
        step={step}
        heading={copy.TITLE}
        body={copy.BODY}
        back={canGoBack ? back : undefined}
        onEscape={escape}
        foot={privacy}
        primary={{ label: copy.CREATE_PROJECT, onPress: () => { void createProject(); }, disabled: !ready }}
        announce={busy ? BUSY_WORDS[busy] : problem?.sentence}
      >
        <div className={seats.stack}>
          {machines.length > 1 && (
            <div className={seats.question}>
              <span className={overlay.fieldLabel} id="project-machine-label">{copy.MACHINE_LABEL}</span>
              <div className={overlay.chips} role="radiogroup" aria-labelledby="project-machine-label">
                {machines.map((m) => (
                  <button
                    key={m.host}
                    type="button"
                    role="radio"
                    aria-checked={m.host === machine.host}
                    className={`${overlay.chip} ${m.host === machine.host ? overlay.chipOn : ''}`}
                    onClick={() => { clearFolder(); setServerPath(''); setHost(m.host); }}
                    data-project-machine={m.host}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {local ? (
            <>
              <div className={css.pick}>
                <button type="button" className={css.choose} onClick={() => { void pick(); }} disabled={!!busy}>
                  {copy.CHOOSE_FOLDER}
                </button>
                <button type="button" className={css.choose} onClick={startNew} disabled={!!busy}>
                  {copy.NEW_FOLDER}
                </button>
              </div>
              {recent.length > 0 && (
                <div className={overlay.chips} role="group" aria-label={copy.RECENT_LABEL}>
                  {recent.map((r) => (
                    <button
                      key={r.path}
                      type="button"
                      className={`${overlay.chip} ${folder?.kind === 'found' && folder.path === r.path ? overlay.chipOn : ''}`}
                      onClick={() => { void choose(r.path); }}
                      data-project-recent={r.path}
                    >
                      {r.name}
                    </button>
                  ))}
                </div>
              )}
              {fresh !== null && (
                <label className={overlay.field}>
                  <span className={overlay.fieldLabel}>{copy.NEW_FOLDER_LABEL}</span>
                  <input
                    className={overlay.input}
                    value={fresh}
                    placeholder={copy.NEW_FOLDER_PLACEHOLDER}
                    spellCheck={false}
                    autoFocus
                    onChange={(e) => {
                      setFresh(e.target.value);
                      setFreshTaken(null);
                      if (!touched.current) setName(e.target.value.trim());
                    }}
                    data-project-new=""
                  />
                  {freshTaken && <span className={css.warn} role="status">{freshTaken}</span>}
                </label>
              )}
            </>
          ) : (
            <>
              <label className={overlay.field}>
                <span className={overlay.fieldLabel}>{copy.serverFolderLabel(machine.name)}</span>
                <div className={css.checkRow}>
                  <input
                    className={overlay.input}
                    value={serverPath}
                    placeholder={copy.SERVER_PLACEHOLDER}
                    spellCheck={false}
                    onChange={(e) => { clearFolder(); setServerPath(e.target.value); }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (serverPath.trim() && !busy) void choose(serverPath.trim());
                    }}
                    data-project-server=""
                  />
                  <button
                    type="button"
                    className={overlay.cancel}
                    disabled={!serverPath.trim() || !!busy}
                    onClick={() => { void choose(serverPath.trim()); }}
                  >
                    {copy.CHECK}
                  </button>
                </div>
              </label>
              <button
                type="button"
                className={`mono ${overlay.advancedButton}`}
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                {copy.MORE_OPTIONS}
              </button>
              {more && (
                <div className={seats.question} data-project-more="">
                  <p className={css.line}>{copy.CLONE}</p>
                  <label className={overlay.field}>
                    <span className={overlay.fieldLabel}>{copy.CLONE_LABEL}</span>
                    <input
                      className={overlay.input}
                      value={cloneUrl}
                      placeholder={copy.CLONE_PLACEHOLDER}
                      spellCheck={false}
                      onChange={(e) => setCloneUrl(e.target.value)}
                      data-project-clone=""
                    />
                  </label>
                  <p className={seats.muted}>{copy.CLONE_NOTE}</p>
                </div>
              )}
            </>
          )}

          {status()}

          {chosenPath && (
            <div className={css.chosen}>
              <GlyphTile
                value={logo}
                initials={initials}
                hint={[]}
                label={copy.TILE_LABEL}
                stage={stage.current}
                over={false}
                kind="project"
                onOpen={openPicker}
                onDrop={(e) => { void drop(e); }}
              />
              <div className={css.chosenFields}>
                <label className={overlay.field}>
                  <span className={overlay.fieldLabel}>{copy.NAME_LABEL}</span>
                  <input
                    className={overlay.input}
                    value={name}
                    spellCheck={false}
                    onChange={(e) => {
                      touched.current = true;
                      setName(e.target.value);
                      setNameRejected(null);
                    }}
                    data-project-name=""
                  />
                  {nameProblem && <span className={css.warn} role="status" data-project-name-problem="">{nameProblem}</span>}
                  {clash && (
                    <button type="button" className={sheet.link} onClick={clash.onPress}>{clash.label}</button>
                  )}
                </label>
                {owner && <p className={css.warn} role="status">{copy.folderTaken(owner.name)}</p>}
                {gitLine()}
              </div>
            </div>
          )}

          {problem && <SeatProblem problem={problem} />}
        </div>
      </StepFrame>
      {mode === 'setup' && pickerUp && picking && (
        <Suspense fallback={null}><GlyphPicker /></Suspense>
      )}
    </>
  );
}
