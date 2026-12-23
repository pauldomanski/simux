


import { Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useStore } from '../../store/useStore';
import { PROJECT_KIND_CHOICES, PROJECT_KIND_LABEL, type ProjectKind } from '../../lib/projectKind';
import type { Project } from '../../types/estate';
import { GlyphTile } from './GlyphTile';
import { useGlyphOwner } from './useGlyphOwner';
import { useBackdropDismiss } from './useBackdropDismiss';
import { projectConflict, projectIdFor } from '../../lib/mapping';
import { prefixConflict, projectPrefixes, uniquePrefix } from '../../lib/projectPrefix';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { nextStageKey, releaseStagedImages } from '../../lib/persist';
import { adoptImageFile } from '../../lib/images';
import { registerDropSurface } from '../../lib/nativeDrop';
import {
  canonicalHost, folderShown, folderTyped, makeLaneFolder, standardFolderFor,
} from '../../lib/lanes';
import { isPublicEdition } from '../../lib/edition';
import {
  PROJECT_FOLDERS_ROOT, createProject, projectCreateWords, projectFolderOwner,
} from '../../lib/projectCreation';
import { projectLaneRequest, startAgent } from '../../lib/addAgentStart';
import ov from './overlay.module.css';
import css from './AddProjectDialog.module.css';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** The BASE a dropped logo is staged under before the project that will own it
 *  exists. Each opening mints its own key from this with `nextStageKey`, so two
 *  openings never share a hold; the estate write after CREATE adopts the file
 *  under `proj:<id>` and sweeps this copy, and a cancelled dialog leaves it to
 *  the same sweep. */
const PROJECT_STAGE_KEY = 'staged:project-logo';

const PROJECTS_ROOT = PROJECT_FOLDERS_ROOT;

/** The project folder used while the operator has not supplied one. */
function projectPathForName(name: string): string {
  const id = projectIdFor(name);
  return id ? `${PROJECTS_ROOT}/${id}` : `${PROJECTS_ROOT}/`;
}

/** A refusal about the client name or its short name, in plain words. The
 *  shared checks say more than he needs; these say what to change. */
export function projectProblemWords(problem: string | null): string | null {
  if (!problem) return null;
  if (problem.includes('has no letters or digits')) return 'This name needs at least one letter or digit.';
  if (problem.startsWith('a project with id') || problem.startsWith('a project named')) {
    return 'A project with this name already exists.';
  }
  if (problem.startsWith('a prefix is')) return 'A short name is two to eight lowercase letters or digits.';
  if (problem.startsWith('prefix ')) return 'Another project already uses this short name.';
  if (problem === 'this name derives to an empty project id') return 'This name needs at least one letter or digit.';
  return problem;
}

/** Everything the dialog holds between opening and creating. One object so a
 *  reset is one assignment and cannot leave a field behind. */
export interface ProjectForm {
  name: string;
  path: string;
  /** The project's directory ON THE LANE HOST, as he typed it in More
   *  options. Untyped, the rule's folder is written: the estate's clients
   *  folder and the project id (`lanes.standardFolderFor`). */
  hostPath: string;
  /** True once he has typed a server folder himself. */
  hostPathTouched: boolean;
  branch: string;
  /** The ssh target this project's lanes live on. Blank means the estate
   *  server, which is what every project meant before a client had a box. */
  host: string;
  logo: string;
  

  prefix: string;
  /** True once the operator has edited the prefix themselves. */
  prefixTouched: boolean;
  /** Whether the overrides are showing. A project only ever REQUIRED a name,
   *  so everything else lives behind one press. */
  advanced: boolean;
}

/** The documented defaults. This is the whole of what an opened form contains;
 *  anything the last open put in it is gone. */
export function blankProjectForm(): ProjectForm {
  return {
    name: '',
    path: projectPathForName(''),
    hostPath: '',
    hostPathTouched: false,
    branch: 'main',
    host: '',
    logo: '',
    prefix: '',
    prefixTouched: false,
    advanced: false,
  };
}

export interface AddProjectDialogProps {
  /** Called once the project exists, so the terminal can take focus. */
  onFocusTerminal?: () => void;
}



const ProjectSheet = lazy(() => import('../onboarding/SetupSheet'));

export function AddProjectDialog(props: AddProjectDialogProps) {
  return isPublicEdition() ? <PublicAddProjectDialog /> : <EstateAddProjectDialog {...props} />;
}

function PublicAddProjectDialog() {
  const open = useStore((s) => s.addProjectOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <ProjectSheet
        mode="dialog"
        entry="project"
        onClose={() => useStore.getState().setAddProjectOpen(false)}
      />
    </Suspense>
  );
}

function EstateAddProjectDialog({ onFocusTerminal }: AddProjectDialogProps) {
  const open = useStore((s) => s.addProjectOpen);
  const projects = useStore((s) => s.projects);

  const [form, setForm] = useState<ProjectForm>(blankProjectForm);
  /** Yours or a client's. Kept beside the form, not in it, so the form's documented defaults stay what they were. A
   *  client is the answer he never has to give. */
  const [kind, setKind] = useState<ProjectKind>('client');
  /** Why the client name was refused at submit, as opposed to by the form's own
   *  live check. Kept apart so each refusal appears under the field it is about.
   *  The typed name is never rewritten to clear it - the operator's name is
   *  theirs, so the dialog says what is wrong and leaves it alone. */
  const [nameRejected, setNameRejected] = useState<string | null>(null);
  /** The folder refusal is app-owned and separate from the client name. */
  const [pathRejected, setPathRejected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** THE LAST STEP: the project just made, while its lane is on offer (see `LaneOffer` below). */
  const [offer, setOffer] = useState<Project | null>(null);
  /** Why the last dropped or picked file was refused. */
  const [imageError, setImageError] = useState<string | null>(null);
  /* Starts SHUT, whatever the flag reads: this surface is its own chunk now
   * (components/LazyView), and one first mounted by the press that opened it
   * must still count that press as an opening, fresh form and fresh key. */
  const [wasOpen, setWasOpen] = useState(false);
  /* THE STAGING KEY FOR THIS OPENING, minted fresh below on every open. Held in
   * a ref so every operation for the opening names the SAME key: the drop
   * surface, the picker, the staged file and the release that frees it. A drop
   * settling after this opening has gone reads the ref and sees a key that is no
   * longer live, which is how it knows to abandon its file rather than hang it
   * on the form that opened next. */
  const stageKey = useRef('');
  /** The opening whose create is in flight. A second press on that opening is
   *  refused synchronously, before React has to render the busy state. */
  const creatingFor = useRef('');
  

  const { picking } = useGlyphOwner('add-project', (value) => {
    setForm((f) => ({ ...f, logo: value }));
    setImageError(null);
  });
  /* The one focus trap, shared with Add agent and the palette. `aria-modal` on
   * the panel below is a claim about this; without it Tab past the last control
   * left the dialog for the chrome behind it (R10-P1-1). Suspended while this
   * dialog's own picker is up; see `lib/modalFocus`. */
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal, suspended: picking });
  /* The last step keeps the same rules on its own panel: focus inside it while it shows, Escape and a click on the
   * dim area decline it, and the terminal takes focus once it is answered. */
  const offerRef = useModalFocus(offer !== null, { onOpenerLost: onFocusTerminal });
  const declineOffer = () => {
    setOffer(null);
    onFocusTerminal?.();
  };
  const offerBackdrop = useBackdropDismiss(declineOffer);
  useEffect(() => {
    if (!offer) return undefined;
    return armEscapeLayer(() => declineOffer());
  }, [offer]);

  /* Reset on every open AND close transition, adjusted during render rather
   * than in an effect so the operator never sees one frame of the last form.
   * `addProject` closes the dialog, so a successful create arrives here as a
   * close and is reset by the same line. React re-renders this component
   * before committing, which is what makes setting state here legal. */
  if (open !== wasOpen) {
    setWasOpen(open);
    setForm(blankProjectForm());
    setKind('client');
    setNameRejected(null);
    setPathRejected(null);
    setCreating(false);
    setImageError(null);
    // A fresh hold for the fresh opening, minted on the way IN and left as it is
    // on the way out so `close` still releases this opening's key.
    if (open) stageKey.current = nextStageKey(PROJECT_STAGE_KEY);
    // A fresh opening is a fresh form: an offer left from the last project goes.
    // The way OUT keeps it, because a create closes the form to show its offer.
    if (open) setOffer(null);
  }

  const patch = (fields: Partial<ProjectForm>) => setForm((f) => ({ ...f, ...fields }));

  const setName = (name: string) => {
    setForm((f) => ({
      ...f,
      name,
      path: f.path === projectPathForName(f.name) ? projectPathForName(name) : f.path,
    }));
    setNameRejected(null);
    setPathRejected(null);
  };

  /* Every way out of this dialog that is not CREATE. The staged logo is
   * released here: a file this dialog wrote and is now abandoning is nobody's,
   * and holding it for the rest of the run is how a cancelled drop used to sit
   * in images/ until the app was restarted. CREATE does not come through here -
   * the estate write adopts that file under the project's own key. */
  const close = () => {
    releaseStagedImages(stageKey.current);
    useStore.getState().setAddProjectOpen(false);
  };

  /* A press that began in a field and a release on the dim area is a text drag
   * that overshot the panel, not a dismissal. See useBackdropDismiss. */
  const backdrop = useBackdropDismiss(close);

  /* This form joins the shared top layer order only while its picker is down. */
  useEffect(() => {
    if (!open || picking) return undefined;
    return armEscapeLayer(() => close());
  }, [open, picking]);

  /* The same registration the agent dialog makes, for the same reason: in the
   * packaged app a Finder drop arrives as a window event carrying PATHS, and a
   * tile that only listens for DOM `drop` never hears one. */
  const [logoOver, setLogoOver] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    // The key this opening registers under, captured so a native drop that
    // settles after the dialog has closed and reopened can see it is stale and
    // stay off the form. A native drop stages no file, so there is nothing to
    // release when a stale one is dropped.
    const token = stageKey.current;
    return registerDropSurface({
      key: token,
      kind: 'image',
      onOver: setLogoOver,
      onResult: ({ src, reason }) => {
        if (stageKey.current !== token) return;
        setImageError(reason);
        if (src) setForm((f) => ({ ...f, logo: src }));
      },
    });
  }, [open]);

  /* Empty derived id, taken id, taken visible name - one call, the same rule
   * the submit boundary asks. The derived id is NOT held as a render value any
   * more: only `create` needs it and only from the submitted string, and a
   * second copy computed a render earlier is exactly the drift this file's
   * header warns about. */
  const nameConflict = useMemo(() => projectConflict(projects, form.name), [projects, form.name]);
  const folderOwner = useMemo(
    () => projectFolderOwner(projects, form.path),
    [projects, form.path],
  );
  

  const takenPrefixes = useMemo(() => [...projectPrefixes(projects).values()], [projects]);
  const prefix = form.prefixTouched ? form.prefix : uniquePrefix(form.name, takenPrefixes);
  const prefixProblem = useMemo(
    () => (form.name.trim() || form.prefixTouched ? prefixConflict(projects, prefix) : null),
    [projects, prefix, form.name, form.prefixTouched],
  );

  if (!open) {
    if (!offer) return null;
    /* YES STARTS THE LANE THE WAY ADD AGENT DOES (lib/addAgentStart): the dialog goes at once, the project shows its
     * Lead with a Starting mark, and the start ends as the seat on the rail or one plain sentence on its row. */
    const accept = () => {
      const live = useStore.getState();
      const project = live.projects.find((p) => p.id === offer.id);
      const request = project ? projectLaneRequest(project, live.projects) : null;
      setOffer(null);
      if (request) startAgent(request);
      onFocusTerminal?.();
    };
    return (
      <LaneOffer
        project={offer}
        panelRef={offerRef}
        backdrop={offerBackdrop}
        onAccept={accept}
        onDecline={declineOffer}
      />
    );
  }

  /* THE SERVER FOLDER: the rule's, for the workspace server, until he types one.
   * A client's own server spells its home `~`, which that host expands. */
  const typedHost = canonicalHost(form.host);
  const ruledServer = standardFolderFor({ id: projectIdFor(form.name), host: form.host });
  const serverFolder = form.hostPathTouched ? folderTyped(form.hostPath, form.host) : ruledServer;

  const ready = Boolean(form.name.trim() && form.path.trim())
    && !nameConflict && !folderOwner && !prefixProblem && !creating;
  /* A submit refusal outlives the render that produced it; a live one is
   * recomputed per keystroke. Either way it is shown, never only implied by a
   * dead button. */
  const nameProblem = projectProblemWords(nameRejected ?? nameConflict);
  const pathProblem = pathRejected ?? (folderOwner
    ? projectCreateWords({ kind: 'folderTaken', owner: folderOwner.name })
    : null);
  const letter = (form.name || '·').slice(0, 1).toUpperCase();

  

  const openPicker = () => {
    setImageError(null);
    useStore.getState().openGlyphPicker({
      owner: 'add-project',
      value: form.logo,
      stage: stageKey.current,
      scope: form.name.trim() || 'new project',
    });
  };

  const drop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    // Type and size first, then the storage rule: a file under Application
    // Support in the app, a data URL only in the harness.
    const token = stageKey.current;
    const { src, reason } = await adoptImageFile(token, file);
    // Closed and reopened while the bytes were being written: the file is under
    // a key nobody holds now, so it is let go rather than left in images/, and
    // it never reaches the form that opened after it.
    if (stageKey.current !== token) {
      if (src) releaseStagedImages(token);
      return;
    }
    setImageError(reason);
    if (src) patch({ logo: src });
  };

  const create = () => {
    if (!ready) return;
    const token = stageKey.current;
    if (creatingFor.current === token) return;
    const store = useStore.getState();
    /* The id is DERIVED AGAIN here, from the submitted value and against the
     * live estate - not read off the render that drew the button. A project
     * added by another surface while this form sat open, or an id this name
     * cannot produce at all, is refused out loud rather than appended. */
    const submitId = projectIdFor(form.name);
    const nameClash = projectConflict(store.projects, form.name);
    if (nameClash || !submitId) {
      setNameRejected(nameClash ?? 'this name derives to an empty project id');
      return;
    }
    /* THE PREFIX IS SETTLED AGAIN AT THE CLICK, against the live estate, for
     * the reason the id is: a project another surface added while this form
     * sat open may hold the code this one derived. */
    const submitPrefix = form.prefixTouched
      ? form.prefix.trim()
      : uniquePrefix(form.name, projectPrefixes(store.projects).values());
    if (prefixConflict(store.projects, submitPrefix)) return;
    const submitServer = form.hostPathTouched
      ? folderTyped(form.hostPath, form.host)
      : standardFolderFor({ id: submitId, host: form.host });
    const project: Project = {
      id: submitId,
      name: form.name.trim(),
      path: form.path.trim(),
      branch: form.branch.trim() || 'main',
      

      prefix: submitPrefix,
      // Yours or a client's, written on every new project (left side, option A).
      kind,
      

      ...(canonicalHost(form.host) ? { host: form.host } : {}),
      /* Dropped when blank for the same reason, and dropped when it merely
       * repeats REPO PATH: a second copy of one string is a second thing to
       * keep in step. Absent means "the same as the repo path", which is what
       * every project meant before the two were told apart (R14-P1-3). */
      /* THE SERVER FOLDER IS WRITTEN (29 Sep 2026): the rule's, on the estate
       * server, or the one he typed. On a client's own server an untyped folder
       * stays unwritten, because `~` is that host's to expand and every other
       * reader of this field spells it absolutely; its first agent writes the
       * folder it was made in. */
      ...(submitServer && submitServer !== form.path.trim()
        && !(typedHost && !form.hostPathTouched)
        ? { hostPath: submitServer }
        : {}),
      // NO SEATS. The module folds open on its greyed row, which is the empty
      // state, and the first lane is created from there.
      agents: [],
    };
    creatingFor.current = token;
    setCreating(true);
    setPathRejected(null);
    void createProject(project, {
      currentProjects: () => useStore.getState().projects,
      commit: (readyProject) => {
        const live = useStore.getState();
        if (stageKey.current !== token || !live.addProjectOpen) return false;
        // addProject appends, expands the module and makes it the active project.
        // The selection does not move because there is no seat to select.
        live.addProject(readyProject);
        if (form.logo) live.setImage(`proj:${submitId}`, form.logo);
        /* AND ON THE SERVER, at once and best effort: the same guarded rule
         * Add agent's create uses, and that create makes it anyway if this
         * could not reach the server now. */
        if (submitServer) void makeLaneFolder(canonicalHost(form.host), submitServer);
        setForm(blankProjectForm());
        setKind('client');
        setNameRejected(null);
        setPathRejected(null);
        

        if (projectLaneRequest(readyProject, useStore.getState().projects)) setOffer(readyProject);
        else onFocusTerminal?.();
        return true;
      },
    }).then((outcome) => {
      if (stageKey.current !== token || !useStore.getState().addProjectOpen) return;
      creatingFor.current = '';
      setCreating(false);
      if (outcome.kind === 'nameRefused') {
        setNameRejected(projectCreateWords(outcome));
      } else if (outcome.kind !== 'created' && outcome.kind !== 'abandoned') {
        setPathRejected(projectCreateWords(outcome));
      }
    });
  };

  return (
    <div className={`${ov.overlay} ${ov.overlayProject}`} role="presentation" {...backdrop}>
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.panelForm}`}
        role="dialog"
        aria-modal="true"
        aria-label="Add project"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// ADD PROJECT</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        <div className={cn(ov.body, !form.advanced && ov.bodySimple)}>
          {/* THE SAME TILE AND THE SAME PICKER the two seat dialogs draw. A logo
              dropped on it still lands directly, so the fast path never costs a
              dialog; a click opens the grid, where the operator may pick one of
              the 66 marks or reach the file sheet. */}
          <div className={ov.tileSlot} hidden={!form.advanced}>
          <GlyphTile
            value={form.logo}
            initials={letter}
            hint={['DROP THE LOGO', '1:1']}
            label="Client logo"
            stage={stageKey.current}
            over={logoOver}
            kind="project"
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
            <label className={ov.field}>
              <span className={`mono ${ov.fieldLabel}`}>CLIENT NAME</span>
              <input
                className={ov.input}
                value={form.name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Garden Studio"
                spellCheck={false}
                autoFocus
              />
              {/* Said out loud, under the field it is about, in plain words.
                  A refusal about a field inside More options is said here too,
                  so the button is never off with the reason folded away. */}
              {[nameProblem, pathProblem, projectProblemWords(prefixProblem)]
                .filter((said): said is string => Boolean(said))
                .map((said) => (
                  <span key={said} className={`mono ${css.warn}`} role="status">
                    {said}
                  </span>
                ))}
            </label>

            <div className={ov.field}>
              <span className={`mono ${ov.fieldLabel}`}>{PROJECT_KIND_LABEL}</span>
              <div className={ov.chips} role="group" aria-label={PROJECT_KIND_LABEL}>
                {PROJECT_KIND_CHOICES.map((choice) => (
                  <button
                    key={choice.kind}
                    type="button"
                    className={cn('mono', ov.chip, kind === choice.kind && ov.chipOn)}
                    aria-pressed={kind === choice.kind}
                    data-project-kind={choice.kind}
                    onClick={() => setKind(choice.kind)}
                  >
                    {choice.text}
                  </button>
                ))}
              </div>
            </div>

            {/* WHERE THIS CLIENT'S WORK LIVES, in the page's own two sentences. */}
            <div className={ov.where} data-add-project-where role="status">
              <span className={ov.whereDot} aria-hidden="true" />
              <div>
                <p className={ov.whereLead}>SIMUX makes a folder for this client on your Mac and on the server.</p>
                <p className={ov.whereNote}>
                  Agents work in the server folder, so they keep running when your Mac is closed. Files in
                  your Mac folder stay on your Mac.
                </p>
              </div>
            </div>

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
              <div className={ov.fieldRow}>
                {
}
                <label className={ov.field}>
                  <span className={`mono ${ov.fieldLabel}`}>SHORT NAME</span>
                  <input
                    className={`${ov.input} ${css.prefixInput}`}
                    value={prefix}
                    aria-label="Short name"
                    onChange={(e) => patch({ prefix: e.target.value, prefixTouched: true })}
                    placeholder="exampleinterior"
                    spellCheck={false}
                    data-project-prefix
                  />
                </label>
                <label className={ov.field}>
                  <span className={`mono ${ov.fieldLabel}`}>BRANCH</span>
                  <input
                    className={ov.input}
                    value={form.branch}
                    aria-label="Branch"
                    onChange={(e) => patch({ branch: e.target.value })}
                    placeholder="main"
                    spellCheck={false}
                  />
                </label>
              </div>

              <label className={ov.field}>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>MAC FOLDER</span>
                </div>
                <input
                  className={ov.input}
                  value={form.path}
                  aria-label="Mac folder"
                  onChange={(e) => { patch({ path: e.target.value }); setPathRejected(null); }}
                  placeholder="~/Documents/DovetailAI/clients/gardenstudio"
                  spellCheck={false}
                />
              </label>

              {/* THE SAME PROJECT, ON THE SERVER. Prefilled with the rule's
                  folder and made there, so nothing about it has to be typed;
                  R14-P1-3 is why it is its own field and never the Mac path. */}
              <label className={ov.field}>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>SERVER FOLDER</span>
                  <span className={`mono ${ov.aside}`}>Made for you if it is missing.</span>
                </div>
                <input
                  className={ov.input}
                  value={form.hostPathTouched ? form.hostPath : folderShown(serverFolder)}
                  aria-label="Server folder"
                  onChange={(e) => patch({ hostPath: e.target.value, hostPathTouched: true })}
                  placeholder="clients/gardenstudio"
                  spellCheck={false}
                />
              </label>

              {/* WHERE ITS AGENTS RUN. Blank is the workspace server. A client's
                  own server is its ssh line, exactly as typed; nothing is probed
                  here (the 19 Aug refusal of a correct line is why). */}
              <label className={ov.field}>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>RUNS ON</span>
                  <span className={`mono ${ov.aside}`}>Blank means the workspace server.</span>
                </div>
                <input
                  className={ov.input}
                  value={form.host}
                  aria-label="Runs on"
                  onChange={(e) => patch({ host: e.target.value })}
                  placeholder="The workspace server"
                  spellCheck={false}
                />
              </label>
            </div>
          </div>
        </div>

        <div className={ov.footer}>
          {/* WHAT A PROJECT IS, in v2's own eight words, and it is the sentence
              that fixes the flow: a group opens with no seats, so there is
              nothing here to connect to and nothing to fail. */}
          <button type="button" className={`mono ${ov.cancel}`} onClick={close}>
            CANCEL
          </button>
          <button
            type="button"
            className={cn('mono', ov.primary, !ready && ov.primaryOff)}
            disabled={!ready}
            onClick={create}
          >
            {creating ? 'CREATING' : 'ADD PROJECT'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The words of the last step: one plain sentence, naming where the agent will run. */
export function laneOfferSentence(project: Pick<Project, 'name' | 'host'>): string {
  const where = canonicalHost(project.host) ? "on this project's server" : 'on the server';
  return `Start the agent for ${project.name} ${where} now?`;
}

/* THE LAST STEP OF ADD PROJECT (9 Oct 2026). One plain sentence and one button that starts the project's lane on
 * its server, in the frame the form was drawn in; NOT NOW, the close and Escape leave the project exactly as Add
 * Project has always left it, with no lane. */
function LaneOffer({ project, panelRef, backdrop, onAccept, onDecline }: {
  project: Project;
  panelRef: ReturnType<typeof useModalFocus>;
  backdrop: ReturnType<typeof useBackdropDismiss>;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <div className={`${ov.overlay} ${ov.overlayProject}`} role="presentation" {...backdrop}>
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.panelForm}`}
        role="dialog"
        aria-modal="true"
        aria-label="Start this project's agent"
        data-project-lane-offer={project.id}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// ADD PROJECT</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={onDecline}>
            ✕
          </button>
        </div>
        <div className={cn(ov.body, ov.bodySimple)}>
          <div className={ov.where} role="status">
            <span className={ov.whereDot} aria-hidden="true" />
            <div>
              <p className={ov.whereLead} data-project-lane-offer-sentence>{laneOfferSentence(project)}</p>
            </div>
          </div>
        </div>
        <div className={ov.footer}>
          <button type="button" className={`mono ${ov.cancel}`} onClick={onDecline}>
            NOT NOW
          </button>
          <button type="button" className={cn('mono', ov.primary)} onClick={onAccept} autoFocus>
            START AGENT
          </button>
        </div>
      </div>
    </div>
  );
}
