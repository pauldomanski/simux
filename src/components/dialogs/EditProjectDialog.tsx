


import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useLaneNames } from '../../lib/laneNames';
import { PROJECT_KIND_CHOICES, PROJECT_KIND_LABEL, projectKind, type ProjectKind } from '../../lib/projectKind';
import {
  canRemoveProject, LAST_SEATS_REFUSAL, useStore, type ProjectEdit,
} from '../../store/useStore';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import {
  canonicalHost, hostRefusal, hostTarget, isMountedMacPath, macFolderOnServer,
  MAC_DOCUMENTS, SERVER_MAC_DOCUMENTS,
} from '../../lib/lanes';
import { nextStageKey, releaseStagedImages } from '../../lib/persist';
import { adoptImageFile } from '../../lib/images';
import { registerDropSurface } from '../../lib/nativeDrop';
import type { ChatWorkspace, Project } from '../../types/estate';
import { prefixConflict, projectPrefix } from '../../lib/projectPrefix';
import { GlyphTile } from './GlyphTile';
import { ESTATE_BUILD } from '../../lib/edition';
import { useGlyphOwner } from './useGlyphOwner';
import { useBackdropDismiss } from './useBackdropDismiss';
import ov from './overlay.module.css';
import css from './EditProjectDialog.module.css';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** The BASE a dropped logo is staged under while the panel holds it. The project
 *  already exists, so this could be its own key. It is a STAGING key anyway,
 *  because a logo dropped and then cancelled must not become the project's, and
 *  each opening mints its own key from this base with `nextStageKey` so two
 *  openings never share a hold. The estate write after SAVE adopts the file
 *  under `proj:<id>` and sweeps this copy. */
export const PROJECT_EDIT_STAGE_KEY = 'staged:project-logo';

/** The project as the estate holds it NOW, in the five fields this panel may
 *  move. Read on every open and every change of subject, because the estate
 *  moves while the panel is shut.
 *
 *  ABSENT KEYS READ BACK AS BLANK, which is exactly what they mean: blank `host`
 *  is the workspace server and blank `hostPath` is the repo path. So a project that
 *  never had either opens with two empty fields and saving changes nothing. */
export function projectFields(project: Project, projects: readonly Project[] = [project]): ProjectEdit {
  return {
    name: project.name,
    path: project.path,
    branch: project.branch,
    host: project.host ?? '',
    hostPath: project.hostPath ?? '',
    /* THE EFFECTIVE PREFIX, stored or derived, so the field opens on the code
     * the project's seats would take today. Saving writes it; see
     * `Project.prefix` for why a derived one is not written until then. */
    prefix: projectPrefix(projects, project.id),
    /* COPIED AND NEVER SHARED. The other five are strings, which cannot be
     * edited in place; this one is an object, and handing the estate's own
     * record to a draft would let a chip press mutate the live project before
     * SAVE. `null` is the project that has no chat workspace, which is every
     * project written before the field existed. */
    chat: project.chat ? { ...project.chat } : null,
  };
}

/** WHERE THE CHAT RUNS, as the panel asks it. Three answers and no more:
 *  `server` a folder on the workspace server, `lane` wherever the lane runs, and
 *  `mac` his own Mac folder as the server sees it through the mount. */
export type ChatChoice = 'server' | 'lane' | 'mac';

/**
 * WHICH CHOICE A SAVED PROJECT IS SITTING ON, read off the record rather than
 * held beside it.
 *
 * A second piece of state saying which chip is lit is a second thing to keep in
 * step with the path under it, and they drift the first time a path is typed.
 * So the chip is a READING of the draft: no chat block is the lane, a mounted
 * path is the Mac folder, anything else is a folder on the server.
 */
export function chatChoiceOf(chat: ChatWorkspace | null): ChatChoice {
  if (!chat) return 'lane';
  return isMountedMacPath(chat.cwd) ? 'mac' : 'server';
}

/**
 * WHAT A CHIP PRESS PUTS IN THE DRAFT.
 *
 * `lane` DELETES THE BLOCK, which is the default every project already has.
 *
 * `mac` FILLS THE PATH ITSELF, from the project's own Mac path through the
 * mount, because "in my Mac folder" is not a directory the operator should have
 * to spell for the server. The panel refuses the chip when that mapping has no
 * answer, so a blank here is a state the surface cannot reach.
 *
 * `server` KEEPS WHAT IS TYPED, unless what is typed is the MAC folder, and
 * that exception is the whole reason this is a function. The two remote choices
 * differ only in which directory they name, so leaving the mounted path in
 * place would light the Mac chip again and the press would look like it did
 * nothing. Clearing it makes the pick visible and puts the caret's work back
 * where it belongs, on the operator naming the server folder he means.
 */
export function chatChoiceFields(
  choice: ChatChoice,
  held: ChatWorkspace | null,
  macPath: string,
): ChatWorkspace | null {
  if (choice === 'lane') return null;
  if (choice === 'mac') return { host: '', cwd: macFolderOnServer(macPath) };
  return {
    host: held?.host ?? '',
    cwd: held && !isMountedMacPath(held.cwd) ? held.cwd : '',
  };
}

/**
 * WHAT THIS CHOICE MEANS FOR ROTATION, in one sentence beside the label.
 *
 * It is computed from the host the chat would actually run on rather than from
 * the chip, because those two can disagree: a project whose LANE is on the
 * estate server rotates under "where the lane runs" as surely as it does under
 * "on the workspace server", and a chat host written into estate.json by hand is a
 * host this panel never drew. The sentence has to be about the machine.
 */


export const CHAT_CHIPS: { choice: ChatChoice; text: string }[] = [
  { choice: 'server', text: 'On the workspace server, in a folder' },
  { choice: 'lane', text: 'Where the lane runs' },
  { choice: 'mac', text: 'In my Mac folder' },
];

export function chatRunsAside(chatHost: string): string {
  const target = hostTarget(canonicalHost(chatHost));
  return target
    ? `On ${target}, which signs in with its own one login.`
    : 'On the workspace server, which can rotate this thread\'s login between turns.';
}

export interface ProjectPathHints {
  placeholder: string;
  repoHint: string;
  laneHint: string;
}

/** Path examples follow the lane host currently written in the form. A remote
 * target gets that target's user home; a blank host keeps the Mac example. */
export function projectPathHints(host: string): ProjectPathHints {
  const field = canonicalHost(host);
  if (!field) {
     
    const placeholder = ESTATE_BUILD ? '~/Documents/DovetailAI/clients/northgate' : '~/Documents/Projects/northgate';
    return {
      placeholder,
      repoHint: `Example: ${placeholder}`,
      laneHint: 'Blank = the same as the Mac.',
    };
  }
  const target = hostTarget(field);
  const user = /^([^@\s]+)@/.exec(target)?.[1] ?? 'operator';
  const placeholder = `/home/${user}/northgate`;
  return {
    placeholder,
    repoHint: `Example on ${target}: ${placeholder}`,
    laneHint: `Blank = the same as the Mac. Example on ${target}: ${placeholder}`,
  };
}

const BLANK: ProjectEdit = {
  name: '', path: '', branch: '', host: '', hostPath: '', prefix: '', chat: null,
};

/** The doors that can open this panel with a caret request, in the order the
 *  panel draws the things they point at. */
export const CARET_FIELDS = ['name', 'host', 'path'] as const;

export type CaretField = (typeof CARET_FIELDS)[number];

/**
 * Whether one field claims the caret for the door that opened this panel.
 *
 * EXACTLY ONE FIELD MAY CLAIM IT, and that is the law this function exists to
 * make checkable. The rule used to be written inline as `focusField !== 'host'`
 * on the name input, which was correct while there were two doors and became
 * silently wrong when the browser chip added a third: on a browser open, the
 * name input claimed the caret AND so did the section below it. React focuses
 * each `autoFocus` element on commit in tree order, so the later one wins and
 * nothing looks broken, while the name field has already taken and lost the
 * caret, which a screen reader announces on the way past.
 *
 * A MUTATION FOUND THIS. Restoring the old inline rule broke no test, because
 * the visible outcome was identical. So the rule moved here and
 * `tests/browserSettingsSurface.test.tsx` asserts the property that actually
 * matters: for every door, exactly one field claims the caret.
 */
export function caretClaims(field: CaretField, focus: CaretField): boolean {
  return field === focus;
}

/** The project's logo as the estate holds it NOW: the images map's value under
 *  the project's key, or '' when it wears none. What the tile shows on open and
 *  what SAVE compares against, so a save that changed no picture writes none. */
function currentLogo(images: Record<string, string>, projectId: string): string {
  return images[`proj:${projectId}`] ?? '';
}

export interface EditProjectDialogProps {
  /** Where focus goes if whatever opened this panel is gone by the time it
   *  closes. The app hands this the terminal. */
  onFocusTerminal?: () => void;
}

export function EditProjectDialog({ onFocusTerminal }: EditProjectDialogProps) {
  const open = useStore((s) => s.editProjectOpen);
  const projectId = useStore((s) => s.editProjectId);
  /* WHICH FIELD THE CARET STARTS IN, settled by the door that opened this
   * panel. The rail's host fault mark asks for LANE HOST, because it is a mark
   * ABOUT that field and dropping the operator into CLIENT NAME would leave
   * them to find the broken one themselves. Every other door asks for nothing
   * and gets the name. See `State.editProjectFocus`. */
  const focusField = useStore((s) => s.editProjectFocus);
  const projects = useStore((s) => s.projects);
  const images = useStore((s) => s.images);

  const project = projects.find((p) => p.id === projectId);

  /* The draft CARRIES the project it was armed on, so the identity guard is in
   * the data and not only in the render path. The logo rides beside the fields
   * and not inside them: `ProjectEdit` is exactly what `editProject` assigns by
   * name, and the picture lives in the images map under the project's key. */
  const [draft, setDraft] = useState<{ subject: string; fields: ProjectEdit; logo: string }>(() => ({
    subject: projectId,
    fields: project ? projectFields(project, projects) : BLANK,
    logo: currentLogo(images, projectId),
  }));
  /* Starts SHUT, whatever the flag reads: this surface is its own chunk now
   * (components/LazyView), and one first mounted by the press that opened it
   * must still count that press as an opening, fresh form and fresh key. */
  const [wasOpen, setWasOpen] = useState(false);
  /** Yours or a client's, only once he has pressed one; null means he has not, and the project's own answer (its
   *  stored kind, else the locked table's seed, else a client) is what the choice shows. */
  const [pickedKind, setPickedKind] = useState<ProjectKind | null>(null);
  const seed = useLaneNames().projectKinds();
  const [wasSubject, setWasSubject] = useState(projectId);
  /** Why the last dropped or picked file was refused. */
  const [imageError, setImageError] = useState<string | null>(null);
  /** A native drag is over the tile, so it lights. */
  const [logoOver, setLogoOver] = useState(false);
  /* THE STAGING KEY FOR THIS OPENING, minted fresh below on every open. The ref
   * keeps every operation for the opening naming one key: the drop surface, the
   * picker, the staged file and its release. A drop settling after the panel has
   * gone reads a key that is no longer live and abandons its file instead of
   * hanging it on whatever opened next. */
  const stageKey = useRef('');

  /* THE LOGO TILE'S PICKER, the same one every other tile raises. */
  const { picking } = useGlyphOwner('edit-project', (value) => {
    setDraft((d) => ({ ...d, logo: value }));
    setImageError(null);
  });
  /* The one focus trap, shared with the palette and the three other dialogs.
   * Suspended while this panel's own picker is up; see `lib/modalFocus`. */
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal, suspended: picking });

  /* Refill on every open AND close transition, and whenever the subject moves,
   * adjusted during render rather than in an effect so the operator never sees
   * one frame of the last form. React re-renders this component before
   * committing, which is what makes setting state here legal. */
  if (open !== wasOpen || projectId !== wasSubject) {
    setWasOpen(open);
    setWasSubject(projectId);
    setPickedKind(null);
    setDraft({
      subject: projectId,
      fields: project ? projectFields(project, projects) : BLANK,
      logo: currentLogo(images, projectId),
    });
    setImageError(null);
    // Only on the way IN, and not when the SUBJECT changes under an open panel:
    // a fresh opening gets a fresh hold, while switching projects keeps the one
    // key `close` will release, exactly as the fixed key behaved before.
    if (open && open !== wasOpen) stageKey.current = nextStageKey(PROJECT_EDIT_STAGE_KEY);
  }

  /* Every way out that is not SAVE. The staged logo is released here: a file
   * this panel wrote and is now abandoning is nobody's. SAVE does not come
   * through here; the estate write that follows it adopts the staged file under
   * the project's own key. */
  const close = () => {
    releaseStagedImages(stageKey.current);
    useStore.getState().setEditProjectOpen(false);
  };

  /* A press that began in a field and a release on the dim area is a text drag
   * that overshot the panel, not a dismissal. See useBackdropDismiss. */
  const backdrop = useBackdropDismiss(close);

  /* If the project this panel is about leaves the estate while the panel is up,
   * the panel LEAVES. Rendering null under a raised flag would mark the
   * background inert with nothing on screen to close. */
  useEffect(() => {
    if (open && !project) close();
  }, [open, project]);

  /* This form joins the shared top layer order only while its picker is down. */
  useEffect(() => {
    if (!open || picking) return undefined;
    return armEscapeLayer(() => close());
  }, [open, picking]);

  /* A native Finder drop is delivered by the WINDOW, not by the DOM, so the tile
   * says where it is while this panel is up. */
  useEffect(() => {
    if (!open) return undefined;
    // The key this opening registers under, captured so a native drop that
    // settles after the panel has closed and reopened can see it is stale and
    // stay off the draft. A native drop stages no file, so there is nothing to
    // release when a stale one is dropped.
    const token = stageKey.current;
    return registerDropSurface({
      key: token,
      kind: 'image',
      onOver: setLogoOver,
      onResult: ({ src, reason }) => {
        if (stageKey.current !== token) return;
        setImageError(reason);
        if (src) setDraft((d) => ({ ...d, logo: src }));
      },
    });
  }, [open]);

  if (!open || !project) return null;

  const form = draft.fields;
  const pathHints = projectPathHints(form.host);
  const patch = (fields: Partial<ProjectEdit>) =>
    setDraft((d) => ({ ...d, fields: { ...d.fields, ...fields } }));

  const openPicker = () => {
    setImageError(null);
    useStore.getState().openGlyphPicker({
      owner: 'edit-project',
      value: draft.logo,
      stage: stageKey.current,
      scope: project.name,
    });
  };

  const drop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const token = stageKey.current;
    const { src, reason } = await adoptImageFile(token, file);
    // Closed and reopened while the bytes were being written: the file is under
    // a key nobody holds now, so it is let go rather than left in images/, and
    // it never reaches the draft that opened after it.
    if (stageKey.current !== token) {
      if (src) releaseStagedImages(token);
      return;
    }
    setImageError(reason);
    if (src) setDraft((d) => ({ ...d, logo: src }));
  };

  /* A BLANK NAME IS THE ONLY REFUSAL, and it is a data rule rather than
   * fussiness: a module row with nothing in it is a project the operator cannot
   * find again. Said out loud under the field, because a dead SAVE with no
   * reason on screen is treated here as the same defect as no check at all. */
  const refusal = form.name.trim()
    ? null
    : 'A project with no name is a rail row with nothing in it, so SIMUX will not save one.';
  

  const prefixRefusal = prefixConflict(projects, form.prefix ?? '', project.id);
  /* THE SECOND REFUSAL, under the section it is about, on the first one's own
   * terms. A chat that runs somewhere other than the lane has to name the
   * directory it runs in: the blank is not "the workspace server's home", it is a
   * choice the operator has started and not finished, and saving it would
   * silently put the thread back where the lane runs. */
  const chatRefusal = form.chat && !form.chat.cwd.trim()
    ? 'A chat that does not follow the lane needs a folder to run in, so SIMUX will not save this one yet.'
    : null;
  const chatChoice = chatChoiceOf(form.chat);
  /* THE HOST THE CHAT WOULD ACTUALLY RUN ON, which is the chat block's own host
   * when there is one and the lane's otherwise. Read off the DRAFT, so the
   * sentence answers the chips as they are set now. */
  const chatHost = form.chat ? form.chat.host : form.host;
  /* HIS MAC FOLDER FOR THIS PROJECT, as the server sees it, or blank when the
   * repo path is not one the mount reaches. Blank is what disarms the chip. */
  const macFolder = macFolderOnServer(form.path);
  /* IS THIS SAVE GOING TO MOVE THE CHAT, measured against the estate rather
   * than against the last chip press, so a press and a press back says nothing.
   *
   * IT COSTS THE THREAD ITS CLI SESSION, and he should read that here rather
   * than discover it on the next answer. The CLI keys a session by the
   * directory it runs in, so a new folder is a new session file and `--resume`
   * finds nothing; the far side says so in its own words when it happens
   * (DMUX-RESUME-DROPPED). What does NOT go is the thread: DMUX owns the
   * messages, and they are on this surface whatever the CLI remembers. */
  const chatMoved = (project.chat?.cwd ?? '') !== (form.chat?.cwd ?? '')
    || (project.chat?.host ?? '') !== (form.chat?.host ?? '');
  const mayRemove = canRemoveProject(projects, project.id);
  const shownKind: ProjectKind = pickedKind ?? projectKind(project, seed);
  /* Read off the DRAFT rather than off the project, so the sentence answers the
   * line being typed and not the one that was saved an hour ago. */
  const hostFault = hostRefusal(form.host);

  const save = () => {
    if (refusal || chatRefusal || prefixRefusal) return;
    const store = useStore.getState();
    /* Re-checked against the live estate rather than against the render that
     * drew this button: this click is the only place the edit happens, so it is
     * the only place the answer has to be current. A draft armed on another
     * project, or a project that has since gone, is not saved onto whatever is
     * selected now.
     *
     * IT IS A BELT AND NOT A GATE ANYTHING REACHES TODAY, said out loud because
     * a mutation proved it: replacing this whole condition with `false` kills no
     * test, and no test could be written for it honestly. The render-phase
     * refill above resets the draft whenever `editProjectId` moves, so the
     * subjects are equal by construction, and a project that leaves the estate
     * takes this panel with it before a click can land (`if (!open || !project)
     * return null`). It is kept because both of those are properties of code
     * ABOVE it: the day either changes, this is what stops one client's name
     * being written onto another. */
    if (draft.subject !== projectId || !store.projects.some((p) => p.id === draft.subject)) {
      close();
      return;
    }
    store.editProject(draft.subject, form);
    /* YOURS OR A CLIENT'S, written only when he changed the answer the choice showed him. */
    if (pickedKind !== null && project && pickedKind !== projectKind(project, seed)) {
      useStore.getState().setProjectKind(draft.subject, pickedKind);
    }
    /* THE LOGO, IN THE SAME CLICK, and only if it moved. Under `proj:<id>`,
     * which is the key the rail's own plate reads. '' deletes the key and the
     * project falls back to its registered logo or its initial. Not written at
     * all when the value is the one it already had, so a save that changed no
     * picture writes no picture and the persistence fingerprint stays still. */
    const now = useStore.getState();
    if (draft.logo !== currentLogo(now.images, draft.subject)) {
      now.setImage(`proj:${draft.subject}`, draft.logo || null);
    }
    useStore.getState().setEditProjectOpen(false);
  };

  const remove = () => {
    if (!mayRemove) return;
    /* NO LANE VERB, and that is the whole of it. `removeProject` drops the group
     * and the records keyed to its seats; nothing here or there reaches a PTY, a
     * tmux session or the lane host. It closes the panel from inside its own
     * write, so the panel and the estate cannot be one frame out of step. */
    useStore.getState().removeProject(draft.subject);
  };

  return (
    <div className={`${ov.overlay} ${ov.overlayProject}`} role="presentation" {...backdrop}>
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.panelForm}`}
        role="dialog"
        aria-modal="true"
        aria-label="Edit project"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// EDIT PROJECT</span>
          {/* WHICH project this panel is about, in the head's own scope slot,
              as the page draws it. It is the project's name AS THE ESTATE
              HOLDS IT and never the draft's, so a half typed rename in the
              field below cannot make the header claim the panel moved to
              another client. */}
          <span className={`mono ${ov.scope}`}>{project.name}</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        <div className={ov.body}>
          <GlyphTile
            value={draft.logo}
            initials={(form.name || project.name || '·').slice(0, 1).toUpperCase()}
            hint={['CLICK TO CHANGE']}
            label="Change logo"
            stage={stageKey.current}
            over={logoOver}
            kind="project"
            projectId={project.id}
            onOpen={openPicker}
            onDrop={(e) => void drop(e)}
            notice={imageError ? (
              <span className={`mono ${ov.notice}`} role="status">
                {imageError}
              </span>
            ) : undefined}
          />

          <div className={`${ov.fields} ${ov.calmFields}`}>
            <div className={ov.fieldRow}>
              <label className={ov.field}>
                <span className={`mono ${ov.fieldLabel}`}>CLIENT NAME</span>
                <input
                  className={ov.input}
                  value={form.name}
                  onChange={(e) => patch({ name: e.target.value })}
                  spellCheck={false}
                  /* THE CARET IS CLAIMED, NEVER INFERRED. See `caretClaims`: an
                     inline rule written as "anything but host" was correct with
                     two doors and quietly wrong the moment a third landed. */
                  autoFocus={caretClaims('name', focusField)}
                />
                {refusal && (
                  <span className={`mono ${ov.warn}`} role="status">
                    {refusal}
                  </span>
                )}
              </label>
              {
}
              <label className={ov.field}>
                <div className={ov.labelRow}>
                  <span className={`mono ${ov.fieldLabel}`}>PREFIX</span>
                  
                </div>
                <input
                  className={`${ov.input} ${css.prefixInput}`}
                  value={form.prefix}
                  aria-label="Prefix"
                  onChange={(e) => patch({ prefix: e.target.value })}
                  placeholder="pb"
                  spellCheck={false}
                  data-project-prefix
                />
                {prefixRefusal && (
                  <span className={`mono ${ov.warn}`} role="status">
                    {prefixRefusal}
                  </span>
                )}
              </label>
            </div>

            <div className={ov.field}>
              <span className={`mono ${ov.fieldLabel}`}>{PROJECT_KIND_LABEL}</span>
              <div className={ov.chips} role="group" aria-label={PROJECT_KIND_LABEL}>
                {PROJECT_KIND_CHOICES.map((choice) => (
                  <button
                    key={choice.kind}
                    type="button"
                    className={cn('mono', ov.chip, shownKind === choice.kind && ov.chipOn)}
                    aria-pressed={shownKind === choice.kind}
                    data-project-kind={choice.kind}
                    onClick={() => setPickedKind(choice.kind)}
                  >
                    {choice.text}
                  </button>
                ))}
              </div>
            </div>

            <label className={ov.field}>
              <span className={`mono ${ov.fieldLabel}`}>BRANCH</span>
              <input
                className={ov.input}
                value={form.branch}
                onChange={(e) => patch({ branch: e.target.value })}
                placeholder="main"
                spellCheck={false}
              />
            </label>

            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>MAC LOCAL</span>
                
              </div>
              <input
                className={ov.input}
                value={form.path}
                aria-label="Mac local"
                onChange={(e) => patch({ path: e.target.value })}
                placeholder={pathHints.placeholder}
                spellCheck={false}
                /* THE CARET LANDS HERE when a chat thread's workspace bubble
                   opened this panel. That bubble says the project names a path
                   the host running the turn does not have, and this is the
                   field it is about. See `State.editProjectFocus`. */
                autoFocus={caretClaims('path', focusField)}
              />
            </label>

            {/* LANE PATH, WHICH THE v2 ARTBOARD DOES NOT DRAW AND THIS PANEL
                OFFERS ANYWAY. Said out loud because it is a deviation from the
                page: the Edit Project artboard has four fields and this is not
                one of them, while Add Project has five and this is the fifth.
                Every field a project can be CREATED with has to be editable, or
                the one thing this surface exists to end (a fact about a project
                that can only be changed by hand editing estate.json) survives
                in the field nobody can reach. `ProjectEdit` already carries it,
                and without the field the panel would still be WRITING it, from
                a draft the operator cannot see. Same hint as Add project, word
                for word, because it is the same field. */}
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>SERVER</span>
                
              </div>
              <input
                className={ov.input}
                value={form.hostPath}
                aria-label="Server path"
                onChange={(e) => patch({ hostPath: e.target.value })}
                placeholder={pathHints.placeholder}
                spellCheck={false}
              />
            </label>

            {/* THE LANE HOST, AND NOTHING IS PROBED ABOUT IT. Every lane fact
                this project's seats use follows this field, AT ATTACH, on the
                seat that needs it. Changing it here changes where those seats
                will look next time; it does not reach a machine now. */}
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>SERVER HOST</span>
                
              </div>
              <input
                className={ov.input}
                value={form.host}
                aria-label="Server host"
                onChange={(e) => patch({ host: e.target.value })}
                placeholder="user@192.0.2.4"
                spellCheck={false}
                /* THE CARET LANDS HERE when the rail's host fault mark opened
                   this panel, and nowhere else. A mark about one field that
                   opened a five field form on a different one would be half a
                   repair. */
                autoFocus={caretClaims('host', focusField)}
              />
              {/* WHY THE CORE WILL REFUSE THIS FIELD, in the core's own words,
                  under the field it is about. The same sentence the rail's mark
                  carries, from the same reader, so the thing that sent the
                  operator here and the thing they are now looking at cannot
                  word one refusal two ways. It is a WARNING and not a gate: a
                  host is a claim about another machine, this panel probes
                  nothing, and SAVE stays armed because a half typed line is
                  what a field being edited looks like. */}
              {hostFault && (
                <span className={`mono ${ov.warn}`} role="status" data-dmux-host-fault>
                  {hostFault}
                </span>
              )}
            </label>

            {
}
            <div className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>CHAT RUNS</span>
                
              </div>
              <div className={ov.chips} role="group" aria-label="Chat runs">
                {CHAT_CHIPS.map(({ choice, text }) => {
                  /* THE MAC CHIP IS DEAD WHEN THE MAPPING HAS NO ANSWER, with
                     the reason under it. Only his Documents folder is mounted,
                     so a project living anywhere else on the Mac has no server
                     spelling at all and a chip that filled a blank path would
                     be an offer this build cannot keep. */
                  const off = choice === 'mac' && !macFolder;
                  return (
                    <button
                      key={choice}
                      type="button"
                      className={cn('mono', ov.chip, chatChoice === choice && ov.chipOn,
                        off && css.chipOff)}
                      aria-pressed={chatChoice === choice}
                      disabled={off}
                      data-chat-choice={choice}
                      onClick={() => patch({
                        chat: chatChoiceFields(choice, form.chat, form.path),
                      })}
                    >
                      {text}
                    </button>
                  );
                })}
              </div>
              {!macFolder && (
                <span className={`mono ${ov.aside}`} role="status">
                  {`This project's Mac folder is not inside ${MAC_DOCUMENTS}, so SIMUX cannot say where it is on the server.`}
                </span>
              )}
              {form.chat !== null && (
                <input
                  className={ov.input}
                  value={form.chat.cwd}
                  aria-label="Chat folder"
                  onChange={(e) => patch({ chat: { host: chatHost, cwd: e.target.value } })}
                  placeholder={`${SERVER_MAC_DOCUMENTS}/AcmeClientA`}
                  spellCheck={false}
                />
              )}
              {chatMoved && !chatRefusal && (
                <span className={`mono ${ov.aside}`} role="status" data-chat-fresh-session>
                  Changing where the chat runs starts a fresh session for this thread; the
                  thread&apos;s messages stay here.
                </span>
              )}
              {chatRefusal && (
                <span className={`mono ${ov.warn}`} role="status">
                  {chatRefusal}
                </span>
              )}
            </div>

            {/* PROJECT SETTINGS GAINS ITS BROWSER SECTION, `SETUP_LOGIC.md`
                section 2 and phase 6 item 6. It is a READING and not a form:
                nothing in it is a field on this dialog's draft, nothing in it
                is carried into SAVE, and every control on it refuses out loud
                with the reason that is its own. The readings arrive from
                `unreadSettings()` because no command in this build answers any
                of them, and they are handed in rather than decided inside the
                panel so the branch where a control CAN act is one a test
                drives rather than one nobody has ever run. */}
            <div className={`${ov.ruled} ${css.removeRow}`}>
              <button
                type="button"
                className={cn('mono', ov.cancel, css.remove, !mayRemove && css.removeOff)}
                disabled={!mayRemove}
                onClick={remove}
              >
                REMOVE PROJECT
              </button>
              {/* THE SAFETY CLAIM, beside the control that performs the act, in
                  the page's own words. When the act is refused, the reason
                  replaces it: a dead button with nothing on screen explaining it
                  is the same defect as no check at all. */}
              <span className={`mono ${ov.aside} ${css.removeNote}`} role={mayRemove ? undefined : 'status'}>
                {mayRemove ? 'Seats stay with their lanes. Only the group goes.' : LAST_SEATS_REFUSAL}
              </span>
            </div>
          </div>
        </div>

        <div className={ov.footer}>
          
          <button type="button" className={`mono ${ov.cancel}`} onClick={close}>
            CANCEL
          </button>
          <button
            type="button"
            className={cn('mono', ov.primary, Boolean(refusal || chatRefusal) && ov.primaryOff)}
            disabled={Boolean(refusal || chatRefusal || prefixRefusal)}
            onClick={save}
          >
            SAVE
          </button>
        </div>
      </div>
    </div>
  );
}
