/* Inspector: 334px, toggled by ⌘I.
 *
 * Everything on this panel is read from the estate: what the seat is, which
 * workspace it maps to, where its definition lives. The only state it writes is
 * a presentation image, and the only thing it asks the OS to do is open a path.
 * No status is derived here, `agent.status` arrives already decided by the PTY
 * watcher, and this panel prints it unchanged.
 */

import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import Plate from './avatar/Plate';
import { canRemoveAgent, presenceOf, useStore } from '../store/useStore';
import { useLaneNames } from '../lib/laneNames';
import { hostKey } from '../lib/presence';
import { adoptImagePath, IMAGE_EXTENSIONS } from '../lib/images';
import { absentFactsOf } from '../lib/presence';
import { stageVerbs } from '../lib/seatStage';
import { deleteConfirmLabel, deleteSeat, recreate, seenInstance } from '../lib/seatVerbs';
import { destroyClaim, type DestroyClaim } from '../lib/lanes';
import {
  blockReason,
  hasNativeShell,
  isRepoPathShaped,
  NO_SHELL_HINT,
  openAgentDefinition,
  openRepository,
  probeReveal,
  revealBlock,
  revealFailed,
  seatDefinition,
  type ProbeState,
} from '../lib/reveal';
import { modelGlyph, seatFamily } from '../lib/seats';
import { launchLine, type Agent } from '../types/estate';
import Glyph from './composer/Glyph';
import css from './Inspector.module.css';
import { useTip } from '../lib/tips';
import { useSeatReading } from '../lib/useSeatReading';

/**
 * The three answers to "may DMUX close this lane", as words rather than a flag.
 *
 * Named states, not a sentence: §7's purge law leaves this app two sentence
 * slots and a meta row is neither. REBUILT is the one that had nowhere to be
 * said before - the seat DID create a lane of this name, and the session there
 * now is a different one, so DELETE SEAT will keep it.
 */
const OWNERSHIP: Record<DestroyClaim, string> = {
  MAY: 'SIMUX created it · DELETE SEAT closes it',
  ADOPTED: 'adopted · DELETE SEAT keeps it',
  REBUILT: 'rebuilt since SIMUX made it · DELETE SEAT keeps it',
};

/* AND THE FOURTH READING, which is `ADOPTED` at the boundary and a different
 * FACT on the surface. A seat whose origin says created with no stored session
 * identity is one DMUX did create, before it started recording WHICH session it
 * made, or on
 * a lane host whose script would not say. `destroyClaim` answers ADOPTED for it,
 * because a claim that cannot be checked is not a weaker claim but no claim; the
 * word "adopted" would then be a lie about where the lane came from, so the row
 * says the true thing instead. It is deliberately not a fourth `DestroyClaim`:
 * the boundary has three answers and a surface inventing a fourth would be the
 * law written twice. */
const OWNED_NO_INSTANCE =
  'SIMUX made a lane of this name · it cannot tell which session · DELETE SEAT keeps it';

/** The LANE row's sentence: the boundary's answer, with the unstamped case
 *  named. */
function ownershipRow(
  agent: Pick<Agent, 'origin'>,
  seen?: { created?: number; instance?: string; server?: string },
): string {
  const claim = destroyClaim(agent, seen);
  if (claim === 'ADOPTED' && agent.origin.kind === 'created') return OWNED_NO_INSTANCE;
  return OWNERSHIP[claim];
}

/** Native file picker. There is none outside the Tauri shell, so the controls
 *  that would call this are disabled rather than left inert. */
async function pickImagePath(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
  });
  return typeof picked === 'string' ? picked : null;
}

interface MetaRow {
  k: string;
  /** A string on every row but one. The RUNTIME row carries a rendered
   *  fragment, because its model word wears the model's own drawn glyph and a
   *  glyph is not a string; nothing else here needs a node, so nothing else
   *  passes one. */
  v: string | JSX.Element;
  /** STATUS and BRANCH, the two live values, read in clay. */
  accent?: boolean;
}

export default function Inspector(): JSX.Element | null {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const inspector = useStore((s) => s.inspector);
  const projects = useStore((s) => s.projects);
  const agentId = useStore((s) => s.agent);
  const images = useStore((s) => s.images);
  const toggleInspector = useStore((s) => s.toggleInspector);
  const setImage = useStore((s) => s.setImage);
  /* Reset per seat: a confirm the operator armed on one seat must never be
   * standing when they select another, or the second click deletes something
   * they were only looking at. */
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { setConfirming(false); }, [agentId]);
  /* The presence EVIDENCE, subscribed. A probe answering while this panel is
   * open has to repaint it, and these two records are the only things that move
   * when one does; the verdict itself is derived at read time and never held. */
  const namer = useLaneNames();
  const hostPresence = useStore((s) => s.hostPresence);
  const absentFacts = useStore((s) => s.absentFacts);
  const sessions = useStore((s) => s.sessions);
  /** Whether RECREATE is running, so its label says so and a second press
   *  cannot start a second lane. */
  const [recreating, setRecreating] = useState(false);
  useEffect(() => { setRecreating(false); }, [agentId]);
  /* Asked BEFORE the control is offered, never after it is clicked. Null means
   * the delete would really happen. */
  const removeBlock = canRemoveAgent(projects)
    ? null
    : 'This is the last seat in the estate, and an estate with none is a file SIMUX will refuse to read.';

  /** Why the last pick was refused, if it was. */
  const [reject, setReject] = useState<string | null>(null);

  const pick = useCallback(
    (key: string) => {
      // A cancelled or failed picker leaves the image exactly as it was. The OS
      // owns that failure surface; DMUX must not invent one of its own. A file
      // DMUX itself refuses is a different matter, that reason is ours to show.
      void pickImagePath()
        .then(async (path) => {
          if (!path) return;
          // `adoptImagePath` is the whole of native intake, the same call a
          // native Finder drop makes, so a picked file and a dropped one are
          // refused for the same reasons and stored the same way.
          const { src, reason } = await adoptImagePath(path);
          setReject(reason);
          if (src) setImage(key, src);
        })
        .catch(() => undefined);
    },
    [setImage],
  );

  // The owning project, not `state.proj`, clicking a project header moves the
  // active project without moving the seat, and this panel is about the seat.
  const project = projects.find((p) => p.agents.some((a) => a.id === agentId));
  const agent = project?.agents.find((a) => a.id === agentId);
  const repoPath = project?.path ?? '';
  /* THE STATUS ROW READS THE ONE RULE (lib/seatReading), as the lane header does: working while
   * proven background work runs under a seat whose PTY reads idle. Called here, above the early
   * return, because a hook never sits under one; the presence it is given is the same verdict the
   * PRESENCE row prints, so an absent lane never reads working off what ran under it. */
  const readingPresence = project && agent ? presenceOf({ hostPresence, absentFacts, sessions }, project, agent) : undefined;
  const reading = useSeatReading(agent, readingPresence);

  /* The same disk check the palette makes, so the two surfaces cannot disagree
   * about what can be opened. `checking` and `unreadable` both disable: a
   * reveal is offered for a path DMUX has just seen, never for one it assumed. */
  const [probe, setProbe] = useState<ProbeState>('checking');
  useEffect(() => {
    if (!inspector || !hasNativeShell() || !isRepoPathShaped(repoPath)) return undefined;
    let live = true;
    setProbe('checking');
    void probeReveal(repoPath).then(
      (result) => { if (live) setProbe(result); },
      () => { if (live) setProbe('unreadable'); },
    );
    return () => { live = false; };
  }, [inspector, repoPath]);

  if (!inspector || !project || !agent) return null;

  const presence = presenceOf({ hostPresence, absentFacts, sessions }, project, agent);
  /* WHICH SESSION the point channel last saw under this seat's name. Only the
   * point probe carries one, so this is usually absent, and `destroyClaim`
   * treats an absent observation as "nothing has looked" rather than as a
   * match. */
  const seen = seenInstance({ absentFacts }, agent.id);

  const defBlock = revealBlock(repoPath, probe, 'definition');
  const repoBlock = revealBlock(repoPath, probe, 'repository');

  const native = hasNativeShell();
  const avatarKey = `agent:${agent.id}`;
  const logoKey = `proj:${project.id}`;
  const hasAvatar = Boolean(images[avatarKey]);
  const hasLogo = Boolean(images[logoKey]);

  const meta: MetaRow[] = [
    { k: 'PROJECT', v: project.name },
    

    {
      k: 'RUNTIME',
      v: (
        <>
          {`${agent.runtime} · `}
          <span className={css.modelIdent}>
            {agent.runtime !== 'Shell'
              ? <Glyph name={modelGlyph(seatFamily(agent.runtime), agent.model)} size={12} />
              : null}
            {agent.model}
          </span>
        </>
      ),
    },
    { k: 'WORKSPACE', v: `cmux · ${agent.workspace}` },
    /* What this seat RUNS, beside the workspace it resolves against, because the
     * two are read together or they are misread. Until now no surface but an
     * exit plaque said what a seat actually runs. `launchLine` is the one place
     * the frontend spells the default, and the edit dialog's WILL RUN spells its
     * settlement through the same function, so the two rows cannot disagree
     * about which command a seat runs.
     *
     * HISTORICAL: that last clause used to rest on the SHARED FUNCTION alone,
     * which was not enough. WILL RUN was handed the typed alias while this row
     * read the stored workspace, so on a seat carrying `online ops` the two rows
     * said `online ops` and `online house-ops`: both true of `launchLine` and
     * false of each other. The agreement is a fact about what each is handed. */
    { k: 'LAUNCH', v: `${launchLine(agent)} · ${agent.launch ? 'own line' : 'default'}` },
    /* WHO THE LANE BELONGS TO, and it is a fact about a SESSION rather than
     * about a name. A bare created origin outlives its own subject: a lane DMUX
     * created,
     * that died, and that lane-heal or a hand rebuilt under the same name is not
     * the session DMUX made, and DELETE SEAT will refuse it. That refusal used to
     * be visible only after the press, so the panel that carries the seat's
     * record says which of the three it is. `destroyClaim` is asked rather than
     * the seat's origin re-read, because the boundary is one answer and a surface
     * spelling it again is a second copy free to disagree with the guard. */
    { k: 'LANE', v: ownershipRow(agent, seen) },
    { k: 'REPO', v: project.path },
    { k: 'BRANCH', v: project.branch, accent: true },
    /* PRESENCE, ABOVE STATUS, because it is the axis status sits underneath.
     * Activity is only meaningful inside PRESENT: `working` on a seat whose
     * session no longer exists is the last thing a live PTY said, being printed
     * as though it were now. Both rows are shown rather than one replacing the
     * other, because this panel is the seat's record and a reader is entitled to
     * see that the activity word is stale as well as that it is stale. */
    { k: 'PRESENCE', v: presence, accent: true },
    { k: 'STATUS', v: (reading ?? agent.status).toUpperCase(), accent: true },
    { k: 'DEFINITION', v: 'AGENTS.md · CLAUDE.md' },
  ];

  /* RECREATE, MIRRORED. The stage panel is the surface that offers the repairs,
   * and it is unreachable while the operator is looking at a live pane on
   * another seat - so the one repair that is not a spawn is offered here too,
   * from the same implementation and behind the same three recorded facts:
   * owned, a boot home DMUX wrote down, and a registry that answered NO. Never
   * from a guess: `stageVerbs` is the single decision and this asks IT rather
   * than spelling the condition again. */
  const repairs = stageVerbs('GONE', {
    registered: absentFactsOf(absentFacts[agent.id])?.registered ?? null,
    origin: agent.origin,
  });
  const mayRecreate = presence === 'ABSENT' && repairs.includes('RECREATE');

  return (
    <aside className={css.inspector} aria-label="Agent inspector">
      <div className={css.eyebrow}>
        <span className={css.eyebrowLabel}>// AGENT</span>
        <button
          type="button"
          /* 24px target, drawn size unchanged, see `.hit-target` in base.css. */
          className={`${css.close} hit-target`}
          onClick={toggleInspector}
          aria-label="Close inspector"
        >
          ✕
        </button>
      </div>

      <div className={css.card}>
        <span className={`${css.bracket} ${css.bracketTopLeft}`} aria-hidden="true" />
        <span className={`${css.bracket} ${css.bracketBottomRight}`} aria-hidden="true" />

        <div className={css.identity}>
          <Plate
            kind="agent"
            id={agent.id}
            size={96}
            className={css.plate}
            onPick={native ? () => pick(avatarKey) : undefined}
          />

          <div className={css.captionRow}>
            <button
              type="button"
              className={css.caption}
              onClick={() => pick(avatarKey)}
              disabled={!native}
              data-tip={tip(native ? undefined : NO_SHELL_HINT)}
            >
              {hasAvatar ? 'CLICK TO REPLACE' : 'CLICK TO ADD AN IMAGE'}
            </button>
            {hasAvatar && (
              <button
                type="button"
                className={css.remove}
                // Dropping the key is the whole of removal here. The managed
                // file it pointed at is deleted by the next estate write, which
                // is the only code allowed to touch that directory.
                onClick={() => {
                  setReject(null);
                  setImage(avatarKey, null);
                }}
              >
                · REMOVE
              </button>
            )}
          </div>

          <div className={css.logoRow}>
            <Plate
              kind="project"
              id={project.id}
              size={44}
              className={css.plate}
              onPick={native ? () => pick(logoKey) : undefined}
            />
            <button
              type="button"
              className={css.logoCaption}
              onClick={() => pick(logoKey)}
              disabled={!native}
              data-tip={tip(native ? undefined : NO_SHELL_HINT)}
            >
              {project.name} LOGO · {hasLogo ? 'CLICK TO REPLACE' : 'CLICK TO ADD'}
            </button>
          </div>

          {reject && (
            <span className={css.notice} role="status">
              {reject}
            </span>
          )}
        </div>

        <div className={css.names}>
          <span className={css.name}>{namer.name(agent.workspace, agent.name, hostKey(project)).toUpperCase()}</span>
          {namer.locked(agent.workspace, hostKey(project)) === null ? <span className={css.title}>{agent.title}</span> : null}
        </div>

        <p className={css.desc}>{agent.desc}</p>
      </div>

      <div className={css.meta}>
        {meta.map((m) => (
          <div className={css.metaRow} key={m.k}>
            <span className={css.metaKey}>{m.k}</span>
            <span className={m.accent ? `${css.metaValue} ${css.metaValueAccent}` : css.metaValue}>{m.v}</span>
          </div>
        ))}
      </div>

      {/* Editing the seat. Above the two reveal rows and a whole group away from
        * REMOVE SEAT, for the reason stated on that block: a control the operator
        * reaches for often must not sit beside the one that costs them a seat.
        * Not disabled in any state - unlike the two reveal rows this needs no
        * shell and no disk, so there is no capability to ask about, and a seat on
        * screen can always be renamed. The launch line's own rule is stated in
        * the dialog, where the field is. */}
      <div className={css.links}>
        <span className={css.linkSlot}>
          <button
            type="button"
            className={css.link}
            onClick={() => useStore.getState().setEditAgentOpen(true)}
          >
            <span>EDIT SEAT</span>
          </button>
        </span>
      </div>

      {/* The lane repair, offered only when all three recorded facts are there.
        * It mints a NEW lane of the same name from the same boot home and it
        * claims no continuity with the dead one - the rescue contract belongs to
        * the estate, and a presentation app that implied `--resume` would be
        * asserting something it cannot prove. */}
      {mayRecreate && (
        <div className={css.links}>
          <span className={css.linkSlot}>
            <button
              type="button"
              className={css.link}
              disabled={recreating}
              onClick={() => {
                if (recreating) return;
                setRecreating(true);
                void recreate({ project, agent }).finally(() => setRecreating(false));
              }}
            >
              <span>{recreating ? 'RECREATING' : 'RECREATE LANE'}</span>
            </button>
          </span>
        </div>
      )}

      <div className={css.links}>
        <span className={css.linkSlot} data-tip={tip(defBlock ? blockReason(defBlock, repoPath) : undefined)}>
          <button
            type="button"
            className={css.link}
            disabled={defBlock !== null}
            onClick={() => {
              void openAgentDefinition(seatDefinition(agent, project))
                .catch(revealFailed('definition'));
            }}
          >
            <span>OPEN AGENT DEFINITION</span>
            <span className={css.linkArrow}>↗</span>
          </button>
        </span>
        <span className={css.linkSlot} data-tip={tip(repoBlock ? blockReason(repoBlock, repoPath) : undefined)}>
          <button
            type="button"
            className={css.link}
            disabled={repoBlock !== null}
            onClick={() => {
              void openRepository(project.path).catch(revealFailed('repository'));
            }}
          >
            <span>OPEN REPOSITORY</span>
            <span className={css.linkArrow}>↗</span>
          </button>
        </span>
      </div>

      {/* Deleting a seat.
        *
        * Two-step, and the two steps are not decoration. A single click on a
        * destructive control sitting beside two ordinary "open this" buttons is
        * a mis-click that costs the operator a seat, its tabs and its layout,
        * and there is no undo in this app. The confirm step also lets the
        * button say WHAT it is about to delete, which the first step cannot.
        *
        * Disabled on the estate's last seat, with the reason on the control
        * rather than in a failure the operator only sees after clicking:
        * `readEstateText` refuses a file in which no project has a usable
        * agent, so emptying the estate would mean relaunching into the seed
        * while the real file sat on disk unread.
        *
        * AND THE ARMED STEP SAYS WHICH OF THE TWO DELETES THIS IS. On an
        * ADOPTED seat the lane is not DMUX's to close and is kept; the
        * confirmation used to be word for word the one shown for a seat about
        * to be killed (R14-P2-1). `keepsLaneLabel` is that promise, written in
        * `seatVerbs` beside the guard that keeps it. */}
      <div className={css.links}>
        <span className={css.linkSlot} data-tip={tip(removeBlock ?? undefined)}>
          <button
            type="button"
            className={css.link}
            disabled={removeBlock !== null}
            aria-disabled={removeBlock !== null}
            onClick={() => {
              if (removeBlock !== null) return;
              if (!confirming) { setConfirming(true); return; }
              setConfirming(false);
              /* ONE IMPLEMENTATION, called from here and from the state panel's
               * own DELETE SEAT. The panel exists because the inspector unmounts
               * below 1100px and a gone seat must not be undeletable at a narrow
               * window - but a destructive law written in two places is a law
               * that will eventually disagree with itself, and this is the one
               * act in the app with no undo. `lib/seatVerbs.deleteSeat` carries
               * the whole of it: destroy only what DMUX owns, remove the seat
               * either way, announce a destroy that failed rather than trapping
               * the operator with a seat they cannot delete. */
              deleteSeat({ project, agent });
            }}
          >
            <span>
              {removeBlock !== null
                ? 'CANNOT REMOVE SEAT'
                : confirming
                  ? `${deleteConfirmLabel(agent, `REMOVE ${namer.name(agent.workspace, agent.name, hostKey(project)).toUpperCase()}`, seen)} - CONFIRM`
                  : 'REMOVE SEAT'}
            </span>
          </button>
        </span>
        {confirming && removeBlock === null && (
          <span className={css.linkSlot}>
            <button type="button" className={css.link} onClick={() => setConfirming(false)}>
              <span>KEEP IT</span>
            </button>
          </span>
        )}
      </div>

    </aside>
  );
}
