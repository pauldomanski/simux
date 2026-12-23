


import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { flatten, seatEditRefusal, useStore } from '../../store/useStore';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { hostCwdFor, hostTarget, projectHost } from '../../lib/lanes';
import { saveSeat } from '../../lib/seatVerbs';
import { useLaneNames } from '../../lib/laneNames';
import { BOX_LANE_KEPT, isBoxLaneHost, isEstateLaneHost, TABLE_NAME_KEPT } from '../../lib/estateLane';
import { reportNotice } from '../../lib/alert';
import { LANE_RENAME_TEST_COPY, notedPressCopy } from '../../lib/pressCopy';
import { adoptImageFile } from '../../lib/images';
import { registerDropSurface } from '../../lib/nativeDrop';
import { nextStageKey, releaseStagedImages } from '../../lib/persist';
import { launchLine, type Agent, type Runtime, type SeatIdentity } from '../../types/estate';
import {
  laneRuntimeMismatch,
  onRuntimeExitChange,
  refreshRuntimeExit,
  runtimeExitVersion,
} from '../../lib/runtimeExit';
import { AGENT_STAGE_KEY } from './AddAgentDialog';
import { GlyphTile } from './GlyphTile';
import { useGlyphOwner } from './useGlyphOwner';
import { useLaunchLine } from './useLaunchLine';
import { useBackdropDismiss } from './useBackdropDismiss';
import ov from './overlay.module.css';
import css from './EditAgentDialog.module.css';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export interface EditAgentDialogProps {
  /** Where focus goes if whatever opened this dialog is gone by the time it
   *  closes. NOT called after SAVE, even though a save can now re-attach the
   *  pane: the operator's hand is on this panel, so `useModalFocus` putting focus
   *  back on the header button or the inspector row is still the right
   *  destination, and stealing it for a terminal that is only just spawning would
   *  undo that. */
  onFocusTerminal?: () => void;
}

/** The seat as the estate holds it NOW. Read on every open, every close and
 *  every change of selected seat, because the estate moves while the dialog is
 *  shut.
 *
 *  `launch` is the seat's OWN line and never `launchLine(agent)`. Prefilling the
 *  computed default would turn "this seat has never been given a line" into
 *  "this seat runs `online dovetail-ai` explicitly" the first time the operator
 *  pressed SAVE, writing a key that was deliberately absent and with no way back
 *  to the first state. The default belongs on the placeholder and in WILL RUN,
 *  where it says what would run without claiming the operator asked for it. */
export function seatIdentity(agent: Agent): SeatIdentity {
  return { name: agent.name, title: agent.title, desc: agent.desc, launch: agent.launch ?? '' };
}

const BLANK: SeatIdentity = { name: '', title: '', desc: '', launch: '' };

/** The refusal's element id, so the NAME input can point `aria-describedby` at
 *  it. A literal is safe here where a generated id would not be: only one Edit
 *  seat panel is ever mounted, because the store holds one `editAgentOpen` flag
 *  and one selected seat. */
const REFUSAL_ID = 'dmux-edit-seat-name-refusal';

/** The seat's avatar as the estate holds it NOW: the images map's value under
 *  the seat's key, or '' when it wears none. This is what the grid marks on open
 *  and what SAVE compares against, so a save that changed no picture writes no
 *  picture. */
function currentAvatar(images: Record<string, string>, agentId: string): string {
  return images[`agent:${agentId}`] ?? '';
}

export function EditAgentDialog({ onFocusTerminal }: EditAgentDialogProps) {
  const open = useStore((s) => s.editAgentOpen);
  const projects = useStore((s) => s.projects);
  const agentId = useStore((s) => s.agent);
  const images = useStore((s) => s.images);

  /* The subject is resolved the way the inspector and the palette resolve it -
   * from the selected seat - rather than from a store field of this dialog's
   * own. A second answer to "which seat is being looked at" is a second thing to
   * keep in step with the rail. */
  const project = projects.find((p) => p.agents.some((a) => a.id === agentId));
  const agent = project?.agents.find((a) => a.id === agentId);
  /* A LANE WITH A ROW IN THE ESTATE'S TABLE OF LANE NAMES: the NAME box opens on that name, which SIMUX does not change. */
  const namer = useLaneNames();
  const lockedRow = agent && project ? namer.locked(agent.workspace, projectHost(project)) : null;
  

  /* AND AN ESTATE LANE WITH NO ROW (28 Nov 2026, the bf3aba press reader): its save goes through the same rename door, so
   * a copy closes its NAME box too; otherwise the copy saved the typed name in its own file while the server kept the old. */
  const renameClosed = notedPressCopy() !== null
    && (lockedRow !== null || (project !== undefined && isEstateLaneHost(projectHost(project))));

  /* The draft CARRIES the seat it was armed on, so the identity guard is in the
   * data and not only in the render path. The avatar rides beside the four text
   * fields and not inside them: `SeatIdentity` is exactly what `editAgent`
   * assigns by name, and the picture lives in the images map under the seat's
   * key, written by `setImage` in the same click. */
  const [draft, setDraft] = useState<{
    seat: string;
    fields: SeatIdentity;
    avatar: string;
    folder: string;
    runtime: Runtime;
    model: string;
  }>(() => ({
    seat: agentId,
    fields: agent ? { ...seatIdentity(agent), name: lockedRow !== null ? lockedRow.name : agent.name } : BLANK,
    avatar: currentAvatar(images, agentId),
    folder: agent?.laneCwd ?? '',
    runtime: agent?.runtime ?? 'Claude Code',
    model: agent?.model ?? '',
  }));
  /* Starts SHUT, whatever the flag reads: this surface is its own chunk now
   * (components/LazyView), and one first mounted by the press that opened it
   * must still count that press as an opening, fresh form and fresh key. */
  const [wasOpen, setWasOpen] = useState(false);
  const [wasSeat, setWasSeat] = useState(agentId);
  /** What the lane host said about the last save, on the field it is about.
   *  Cleared by typing in the line, exactly as the create dialog clears its own
   *  refusals: nothing changed between two presses, so a second press would spend
   *  another round trip to be told the same thing. */
  const [refused, setRefused] = useState<{ detail: string; field: string } | null>(null);
  /* Crossing the link, so the button must not be clickable twice: a save can
   * CREATE a lane now, and a second click would ask the estate to make a session
   * that exists and be refused, which reads as the first click having failed. */
  const [busy, setBusy] = useState(false);
  /** Why the last dropped or picked file was refused. Its own state, beside the
   *  grid it is about, exactly as Add agent keeps it apart from the line's
   *  refusals: two failures, two places to say so. */
  const [imageError, setImageError] = useState<string | null>(null);
  /** A native drag is over the tile, so it lights. */
  const [avatarOver, setAvatarOver] = useState(false);
  /* THE STAGING KEY FOR THIS OPENING, minted fresh below on every open. Add
   * agent and this panel stage the same shape, and used to share one fixed key;
   * a per-open key means a drop still settling from one cannot land on or
   * release the other's hold. The ref keeps every operation for the opening,
   * the drop surface, the picker, the file and its release, naming one key. */
  const stageKey = useRef('');
  /* THE TILE'S PICKER. The answer lands in the DRAFT; SAVE is still the only
   * thing that writes `images['agent:<id>']`. */
  const { picking } = useGlyphOwner('edit-agent', (value) => {
    setDraft((d) => ({ ...d, avatar: value }));
    setImageError(null);
  });
  /* The one focus trap, shared with the palette and both create dialogs.
   * `aria-modal` on the panel below is a claim about this.
   *
   * SUSPENDED WHILE THIS PANEL'S OWN PICKER IS UP, and only then. See
   * `lib/modalFocus`: suspended is not closed, so the opener and the field the
   * caret was in both survive the layering. */
  const panelRef = useModalFocus(open, { onOpenerLost: onFocusTerminal, suspended: picking });

  

  if (open !== wasOpen || agentId !== wasSeat) {
    setWasOpen(open);
    setWasSeat(agentId);
    setDraft({
      seat: agentId,
      fields: agent ? { ...seatIdentity(agent), name: lockedRow !== null ? lockedRow.name : agent.name } : BLANK,
      avatar: currentAvatar(images, agentId),
      /* THE SEAT'S OWN FOLDER, and never the project's. Prefilling the
       * project's folder would turn "this seat has never been given one" into
       * "this seat works in the project folder explicitly" the first time SAVE
       * was pressed, writing a key that was deliberately absent. The project's
       * folder is the PLACEHOLDER, where it says what blank does without
       * claiming the operator asked for it. */
      folder: agent?.laneCwd ?? '',
      runtime: agent?.runtime ?? 'Claude Code',
      model: agent?.model ?? '',
    });
    setRefused(null);
    setImageError(null);
    setBusy(false);
    // Only on the way IN, and not when the SEAT changes under an open panel: a
    // fresh opening gets a fresh hold, while switching seats keeps the one key
    // `close` will release, exactly as the fixed key behaved before.
    if (open && open !== wasOpen) stageKey.current = nextStageKey(AGENT_STAGE_KEY);
  }

  /* Every way out of this dialog that is not SAVE. The staged avatar is released
   * here, for the reason Add agent gives: a file this dialog wrote and is now
   * abandoning is nobody's. SAVE does not come through here; the estate write
   * that follows it adopts the staged file under the seat's own key. */
  const close = () => {
    releaseStagedImages(stageKey.current);
    useStore.getState().setEditAgentOpen(false);
  };

  /* A press that began in a field and a release on the dim area is a text drag
   * that overshot the panel, not a dismissal. See useBackdropDismiss. */
  const backdrop = useBackdropDismiss(close);

  /* If the seat this panel is about leaves the estate while the panel is up, the
   * panel LEAVES. Rendering null under a raised flag would mark all three bands
   * inert with nothing on screen for the operator to close, and a reason about a
   * seat that is no longer anywhere is worse than the surface simply going.
   * Through `close`, so a picture staged for a seat that has gone is let go. */
  useEffect(() => {
    if (open && !agent) close();
  }, [open, agent]);

  /* This form joins the shared top layer order only while its picker is down.
   * One Escape puts the grid away and leaves this panel exactly as it was. */
  useEffect(() => {
    if (!open || picking) return undefined;
    return armEscapeLayer(() => close());
  }, [open, picking]);

  /* A native Finder drop is delivered by the WINDOW, not by the DOM, so the drop
   * cell registers itself while the dialog is open, under the same key Add
   * agent registers, which is the key on the cell's `data-drop-key`. `setDraft`
   * and the two setters are stable, so this registration survives every
   * keystroke rather than being torn down under the operator's cursor. */
  useEffect(() => {
    if (!open) return undefined;
    // The key this opening registers under, captured so a native drop that
    // settles after the panel has closed and reopened can see it is stale and
    // stay off the draft. A native drop stages no file, so there is nothing to
    // release when it is dropped.
    const token = stageKey.current;
    return registerDropSurface({
      key: token,
      kind: 'image',
      onOver: setAvatarOver,
      onResult: ({ src, reason }) => {
        if (stageKey.current !== token) return;
        setImageError(reason);
        if (src) setDraft((d) => ({ ...d, avatar: src }));
      },
    });
  }, [open]);

  /* SETTLED BEFORE THE EARLY RETURN, because a hook may not be conditional. The
   * hook itself does nothing while the panel is shut: `open` is one of its own
   * inputs and it spends no ssh on a closed dialog. */
  const line = useLaunchLine({
    open,
    line: draft.fields.launch,
    host: project ? projectHost(project) : '',
    workspace: agent?.workspace,
    exceptSeatId: agent?.id,
    /* WHAT THIS SEAT RUNS TODAY, so the readout can say when a save will act on
     * nothing (round 5, 2026-08-17). `saveSeat` creates only on a line the
     * operator really changed, and without this the panel drew WILL CREATE over
     * a save that created nothing, returned ok and closed. It is
     * `launchLine(agent)` and never the DRAFT: the question is what the seat runs
     * NOW, and comparing the draft with itself would answer `stays` to
     * everything. */
    runs: agent ? launchLine(agent) : undefined,
  });
  useSyncExternalStore(onRuntimeExitChange, runtimeExitVersion, () => 0);

  if (!open || !agent || !project) return null;

  const form = draft.fields;
  const mismatch = laneRuntimeMismatch(projectHost(project), agent.workspace);
  const patch = (fields: Partial<SeatIdentity>) =>
    setDraft((d) => ({ ...d, fields: { ...d.fields, ...fields } }));

  /* THE TILE OPENS THE PICKER, exactly as Add agent's does and into the same one
   * dialog. `scope` names the seat this panel is about, which is what the page's
   * head slot holds. */
  const openPicker = () => {
    setImageError(null);
    useStore.getState().openGlyphPicker({
      owner: 'edit-agent',
      value: draft.avatar,
      stage: stageKey.current,
      scope: `${project.name} · ${agent.workspace}`,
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
    if (src) setDraft((d) => ({ ...d, avatar: src }));
  };

  const refusal = seatEditRefusal(form);
  /* NOT false merely because nothing changed: an unchanged save closes honestly
   * and writes no file, and "disable when clean" only buys a dead button the
   * operator then has to be told about.
   *
   * A BLOCKED LINE DISARMS IT, and only a blocked one. `MATCHES SEVERAL`, a
   * workspace another seat already maps and a name the estate will not create
   * are all answers the operator has to act on by typing, so the button is off
   * and the reason is on screen. A host that did not answer leaves it ARMED:
   * §5.1 forbids disabling creation for blindness, and the create receipt is what
   * answers the question the resolve could not. */
  const ready = refusal === null
    && draft.model.trim() !== ''
    && line.settled.kind !== 'blocked'
    && !busy;
  /* WHAT A BLANK LINE RUNS, spelled exactly as it runs. It is the field's
   * PLACEHOLDER, which is where v2 puts it, and it is `launchLine`'s own default
   * so this panel and the inspector's LAUNCH row cannot disagree about which
   * command a seat runs. */
  const defaultLine = launchLine({ workspace: agent.workspace });

  const save = async () => {
    if (!ready) return;
    const store = useStore.getState();
    /* Re-checked against the live estate rather than against the render that
     * drew this button, the way `AddAgentDialog.create` re-checks the mapping and
     * for the same stated reason: this click is the only place the edit actually
     * happens, so it is the only place the answer has to be current. A draft
     * armed on another seat, or a seat that has since gone, is not saved onto
     * whatever is selected now. */
    const live = flatten(store.projects).find(({ a }) => a.id === draft.seat);
    if (!live || draft.seat !== agentId) {
      close();
      return;
    }
    const runtimeChanged = live.a.runtime !== draft.runtime;
    /* AND THE WHOLE OF WHAT A SAVE IS LIVES IN `saveSeat`. It classifies the
     * line, resolves it AGAIN on the project's own host, adopts or creates,
     * writes identity and target in one store call, and re-boots the pane when
     * the line it is attached on moved. Nothing about that law is spelled here:
     * a dialog holding its own copy of it is how a readout and the act it
     * describes come to disagree. */
    setBusy(true);
    setRefused(null);
    

    const typed = form.name.trim();
    let serverLine: string | null = null;
    if (lockedRow !== null && !renameClosed) {
      if (typed !== '' && typed !== lockedRow.name) {
        setBusy(false);
        setRefused({ detail: TABLE_NAME_KEPT, field: 'name' });
        return;
      }
    } else if (lockedRow === null && isBoxLaneHost(projectHost(live.p)) && typed !== '' && typed !== live.a.name) {
      /* A CLIENT BOX LANE is renamed in SIMUX only, and one plain line says its box keeps the old name (the steward's
       * ruling of 24 Nov 03:24Z: a box lane's name lives on its box). */
      serverLine = BOX_LANE_KEPT;
    }
    const done = await saveSeat(
      { project: live.p, agent: live.a },
      lockedRow !== null || renameClosed ? { ...form, name: live.a.name } : form,
      draft.folder,
      { runtime: draft.runtime, model: draft.model.trim() },
    )
      .catch((err): { ok: false; detail: string; field: 'line' } => ({
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
        field: 'line',
      }));
    setBusy(false);
    /* ON A REFUSAL THE PANEL STAYS OPEN with the far side's own words on the
     * field they are about, which is the only state in which the reason can be
     * read. `saveSeat` closed nothing and wrote nothing. */
    if (!done.ok) {
      setRefused({ detail: done.detail, field: done.field });
      return;
    }
    /* THE FOLDER, IN THE SAME CLICK. `saveSeat` writes the folder only when a
     * settlement moved the seat, because that is the one door a move travels
     * through; the ordinary edit - the folder is wrong and the seat is going
     * nowhere - is this line. Written AFTER `saveSeat` said ok, so a refused
     * line leaves no half a save behind, and `setLaneCwd` writes nothing when
     * the seat already has this folder. */
    useStore.getState().setLaneCwd(draft.seat, draft.folder);
    if (runtimeChanged) {
      const current = useStore.getState();
      const currentProject = current.projects.find((candidate) => (
        candidate.agents.some((candidateAgent) => candidateAgent.id === draft.seat)
      ));
      const currentAgent = currentProject?.agents.find((candidate) => candidate.id === draft.seat);
      const currentSession = current.sessions[draft.seat];
      if (currentProject && currentAgent && currentSession) {
        for (const tab of currentSession.tabs) {
          for (const pane of tab.panes) {
            if (pane.ptyId) {
              refreshRuntimeExit(
                pane.ptyId,
                projectHost(currentProject),
                currentAgent.workspace,
                currentAgent.runtime,
              );
            }
          }
        }
      }
    }
    /* THE AVATAR, IN THE SAME CLICK, and only if it moved. Under `agent:<id>`,
     * which is the key the rail row and the inspector plate read, so a face
     * picked here shows where a face picked in Add agent shows. '' deletes the
     * key, exactly as the inspector's REMOVE does, and the seat falls back to
     * its id glyph. Written AFTER `saveSeat` said ok, so a refused line does not
     * leave half a save behind; and not written at all when the value is the
     * one the seat already had, so a save that changed no picture writes no
     * picture and the persistence fingerprint stays still. */
    const now = useStore.getState();
    if (draft.avatar !== currentAvatar(now.images, draft.seat)) {
      now.setImage(`agent:${draft.seat}`, draft.avatar || null);
    }
    /* `editAgent` closes the panel from inside its own write, so the dialog and
     * the estate cannot be one frame out of step. A save that changed nothing
     * still closes, and still writes no file. */
    useStore.getState().setEditAgentOpen(false);
    if (serverLine !== null) reportNotice(serverLine);
  };

  return (
    <div
      className={`${ov.overlay} ${ov.overlayEdit}`}
      role="presentation"
      {...backdrop}
    >
      <div
        ref={panelRef}
        className={`${ov.panel} ${ov.panelForm}`}
        role="dialog"
        aria-modal="true"
        aria-label="Edit agent"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={ov.head}>
          <span className={`mono ${ov.eyebrow}`}>// EDIT AGENT</span>
          {/* WHICH SEAT this panel is about, in the head's scope slot, the way
              Add agent names the project it is creating in. */}
          <span className={`mono ${ov.scope}`}>{`${project.name} · ${agent.workspace}`}</span>
          <button type="button" className={`${ov.close} hit-target`} aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        {/* The page's calm-text pass on this body: labels lead, hints recede
            to the right edge on one clipped line (`ov.calmBody`). */}
        <div className={`${ov.body} ${ov.calmBody}`}>
          {/* THE SEAT'S OWN FACE, as one tile, and a click opens the picker.
              The 66 cell grid that used to sit in this panel is
              {@link GlyphPicker} now, shared with all three other tiles. */}
          <GlyphTile
            value={draft.avatar}
            initials={(form.name || agent.name || '··').slice(0, 2).toUpperCase()}
            hint={['CLICK TO CHANGE']}
            label="Change glyph"
            stage={stageKey.current}
            over={avatarOver}
            onOpen={openPicker}
            onDrop={(e) => void drop(e)}
            notice={imageError ? (
              <span className={`mono ${ov.warn}`} role="status" data-dmux-avatar-refusal>
                {imageError}
              </span>
            ) : undefined}
          />

          <div className={ov.fields}>
          <div className={`${ov.fieldRow} ${ov.fieldRowWideLast}`}>
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>NAME</span>
              </div>
              <input
                className={ov.input}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
                spellCheck={false}
                autoFocus
                disabled={renameClosed}
                data-dmux-rename-closed={renameClosed ? '' : undefined}
              />
              {renameClosed && <span className={`mono ${ov.aside}`}>{LANE_RENAME_TEST_COPY}</span>}
              {/* The reason, under the field it is about. A disabled SAVE with
                  nothing on screen explaining it is the same defect as no check
                  at all.

                  `role="status"` is what makes that sentence true for an
                  operator who is not looking at it, and it is the ONLY thing
                  this span needs. The gap it closes is one of TIMING, not of
                  presence: this span sits inside the field's own `label`, so
                  the refusal is already part of the input's accessible name
                  the moment it renders. What that cannot do is announce
                  itself, and the operator who hits this is typing IN the name
                  field, where the accessible name is not read again. The live
                  region is what speaks at the moment the refusal appears.

                  So no `aria-describedby` here, and that is deliberate rather
                  than forgotten. Pointing one at this same span would make the
                  refusal both the name and the description of one input, and
                  the operator would hear it twice for tabbing back into the
                  field they never left. Add project's identical span carries
                  `role="status"` and nothing else, for the same reason. */}
              {refusal && (
                <span id={REFUSAL_ID} role="status" className={`mono ${ov.warn}`}>
                  {refusal}
                </span>
              )}
            </label>
            <label className={ov.field}>
              <span className={`mono ${ov.fieldLabel}`}>TITLE</span>
              <input
                className={ov.input}
                value={form.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
          </div>

          <label className={ov.field}>
            <div className={ov.labelRow}>
              <span className={`mono ${ov.fieldLabel}`}>DESCRIPTION</span>
              
            </div>
            {/* ONE LINE AGAIN, and it is the Dialogs v2 page's own control. The
                Edit Agent page before it drew three rows, on the reasoning that
                "the description is a paragraph"; v2 draws every field on this
                panel as one input under one hint, and the hint is what carries
                the length rule now. Listed as a delta in the round report so the
                change is his to confirm rather than mine to assume. */}
            <input
              className={ov.input}
              value={form.desc}
              onChange={(e) => patch({ desc: e.target.value })}
            />
          </label>

          {/* The workspace and the launch line, in one block, because reading
              them apart is exactly how an operator comes to believe the name
              they typed is what boots the seat. */}
          <div className={`${css.group} ${ov.ruled}`}>
            <div className={ov.labelRow}>
              <span className={`mono ${ov.fieldLabel}`}>WORKSPACE</span>
              <span className={`mono ${ov.aside}`}>Read only.</span>
            </div>
            {/* Text, never an input and never a disabled input: a greyed field is
                a promise that some other state would let you type in it, and
                there is no such state. `readAgent` returns null without a
                workspace and the count check then refuses the WHOLE FILE, so
                this is the one field a rename surface must not offer. The LINE
                is the door, and it is the field below. */}
            <span className={css.fixedValue} data-dmux-workspace>{agent.workspace}</span>

            <div className={ov.labelRow}>
              <span className={`mono ${ov.fieldLabel}`}>LAUNCH LINE</span>
              
            </div>
            {/* THE PLACEHOLDER IS THE DEFAULT, SPELLED EXACTLY AS IT RUNS, and
                that is what makes "Blank runs the default." a checkable sentence
                rather than a promise. `launchLine` is the frontend's one copy of
                that spelling and the core has the same rule in
                `dmux_pty::default_launch` (`ONLINE_BIN OWN_SIZE_FLAG session`),
                which is why the flag is in this string: DMUX's attach is the
                lane's one size voter since FW1. `tests/launch.test.ts` holds the
                two spellings together and `tests/dialogsV2.test.tsx` holds this
                field to it. */}
            <input
              className={ov.input}
              value={form.launch}
              aria-label="Launch line"
              onChange={(e) => { patch({ launch: e.target.value }); setRefused(null); }}
              /* THE HOST IS ASKED ON BLUR WITHOUT WAITING OUT THE DEBOUNCE. A
                 hand leaving the field is a hand that has finished typing, and
                 the answer is what the button is armed on. */
              onBlur={() => line.ask()}
              placeholder={defaultLine}
              spellCheck={false}
            />

            {
}
            <div className={css.willRun}>
              <span className={`mono ${ov.fieldLabel}`}>RESOLVES TO</span>
              <span className={`mono ${css.willRunValue}`} data-dmux-readout>{line.readout}</span>
            </div>

            {
}
            <div className={ov.labelRow}>
              <span className={`mono ${ov.fieldLabel}`}>SERVER</span>
              <span className={`mono ${ov.aside}`}>
                {`Folder on ${hostTarget(projectHost(project)) || 'the workspace server'}.`}
              </span>
            </div>
            <input
              className={ov.input}
              value={draft.folder}
              aria-label="Server folder"
              placeholder={hostCwdFor(project)}
              spellCheck={false}
              onChange={(e) => {
                setDraft((d) => ({ ...d, folder: e.target.value }));
                setRefused(null);
              }}
            />

            {/* The far side's own words, on the field they are about. */}
            {refused && (
              <span className={`mono ${ov.warn}`} role="status" data-dmux-save-refusal>
                {refused.field === 'line' ? refused.detail : `${refused.field.toUpperCase()} · ${refused.detail}`}
              </span>
            )}
          </div>

          <div className={`${css.group} ${ov.ruled}`}>
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>RUNTIME</span>
                <span
                  className={`mono ${ov.aside}`}
                  data-runtime-mismatch={mismatch ? 'true' : undefined}
                >
                  {mismatch ? `Pane looks like ${mismatch}.` : null}
                </span>
              </div>
              <select
                className={ov.input}
                aria-label="Runtime"
                value={draft.runtime}
                onChange={(e) => {
                  setDraft((current) => ({
                    ...current,
                    runtime: e.target.value as Runtime,
                  }));
                  setRefused(null);
                }}
              >
                <option value="Claude Code">Claude Code</option>
                <option value="Codex">Codex</option>
                <option value="Shell">Shell</option>
                {draft.runtime === 'Antigravity' ? <option value="Antigravity">Antigravity</option> : null}
              </select>
            </label>
            <label className={ov.field}>
              <div className={ov.labelRow}>
                <span className={`mono ${ov.fieldLabel}`}>MODEL</span>
              </div>
              <input
                className={ov.input}
                aria-label="Model"
                value={draft.model}
                onChange={(e) => {
                  setDraft((current) => ({ ...current, model: e.target.value }));
                  setRefused(null);
                }}
                spellCheck={false}
              />
            </label>
          </div>
          </div>
        </div>

        <div className={ov.footer}>
          {/* WHAT SAVING DOES, in v2's own words. It is not decoration: `saveSeat`
              re-boots the pane when the line it is attached on moved, so a save
              really does re-attach this seat, now, and the operator is owed that
              before they press it rather than after the terminal restarts. */}
          <span className={`mono ${ov.note} ${ov.noteDim}`}>Saving re-attaches this agent now.</span>
          <button type="button" className={`mono ${ov.cancel}`} onClick={close}>
            CANCEL
          </button>
          <button
            type="button"
            className={cn('mono', ov.primary, !ready && ov.primaryOff)}
            disabled={!ready}
            onClick={() => { void save(); }}
          >
            {busy ? 'SAVING…' : 'SAVE'}
          </button>
        </div>
      </div>
    </div>
  );
}
