


import {
  canRemoveAgent, presenceOf, seatEditRefusal, useStore, type SeatTarget, type State,
} from '../store/useStore';
import {
  createLane, destroyClaim, destroyLane, hostCwdFor, hostTarget, laneBirth, laneBootVerb,
  laneCreationToken,
  mayDestroyLane, ownedLaneIdentity, projectHost,
  revokeLane,
  type DestroyClaim,
} from './lanes';
import { canonicalLine, readLaunchTarget } from './launchTarget';
import { settleTarget } from './targetSettlement';
import { receiptIdentity } from './persistence/laneOrigin';
import { failureText, reportFailure, reportNotice } from './alert';
import { plainFaultText } from './wireFault';
import type { Presence } from './presence';
import { laneNamer } from './laneNames';
import {
  ADOPTED_LANE, launchLine,
  type Agent, type OwnedLaneIdentity, type Project, type SeatIdentity, type SeatRuntimeEdit,
} from '../types/estate';

/** A lane as these notices name it: its locked name, else the address. The address still goes to every act. */
function laneWord(workspace: string, host?: string): string {
  return laneNamer().name(workspace, workspace, host);
}

/** The seat a verb acts on: the project it belongs to (which is where its HOST
 *  comes from) and the seat itself. Both are needed by every verb here, because
 *  a lane is a name ON A HOST and neither half is optional. */
export interface SeatRef {
  project: Project;
  agent: Agent;
}

/** Clear away the attach that is over, so the next mount starts a new one.
 *
 *  Without this a pressed verb is a no-op that LOOKS like a repair: the pane
 *  still carries the dead terminal's PTY id, the mount effect finds that
 *  terminal in the registry and binds it, and the operator gets the same exit
 *  plaque back with no spawn attempted. */
function clearAttach(agentId: string): void {
  useStore.getState().resetSeatPtys(agentId);
}

/**
 * BRING UP: run the ordinary attach on a lane that is proven gone and still
 * REGISTERED.
 *
 * One of the two lawful spawns outside PRESENT (`seatStage`'s own header names
 * the pair, and ATTACH ANYWAY runs the same launch line, so this is not the only
 * press that can end with a lane coming up). It is lawful because of what the
 * estate documents about the command it runs: `online <lane>` heals before it
 * attaches and can reboot and re-baton a registered lane. What is particular to
 * BRING UP is the RECEIPT it is offered on: a proven-gone lane the registry
 * still has, where healing is the expected outcome rather than a side effect of
 * reaching a host that would not answer. On an unregistered lane `online` would
 * run against nothing, which is why `stageVerbs` only offers this on
 * `registered: true`.
 *
 * ITS FAILURE PATH IS HONEST AND IT IS THE POINT. Nothing here waits for the
 * lane to come up or claims that it did. The attach is armed, the terminal
 * mounts in its own dress, and if it exits the exit's re-probe routes the seat
 * straight back to the state panel it was pressed from.
 */
export function bringUp(seat: SeatRef): void {
  clearAttach(seat.agent.id);
  useStore.getState().armAttach(seat.agent.id, 'BRING UP');
}

/**
 * ATTACH ANYWAY: reach for a seat whose HOST did not answer.
 *
 * The probe of last resort. A blind host proves nothing, and one flaky
 * eight-second ssh timeout must not strand a seat mosh could still reach - so
 * the operator is given an explicit choice rather than a locked door.
 *
 * WHAT IT DOES NOT DO is promote the seat. The terminal mounts in a named dress
 * with the composer unmounted, first output fires a re-probe, and only the
 * PROBE'S ANSWER unlocks the chrome. Promotion on bytes was the rejected design:
 * mosh prints banners and errors, and a surface that reads any byte as life will
 * eventually read an error message as a lane.
 */
export function attachAnyway(seat: SeatRef): void {
  clearAttach(seat.agent.id);
  useStore.getState().armAttach(seat.agent.id, 'ATTACH ANYWAY');
}

/**
 * RE-CHECK: ask again, now.
 *
 * The only verb on every panel, and the only one that acts on nothing. It forces
 * the host listing even when the cadence thinks the answer is fresh, because a
 * press is the operator saying they have reason to believe the world moved.
 */
export function recheck(seat: SeatRef): Promise<void> {
  return useStore.getState().recheckSeat(
    seat.agent.id,
    projectHost(seat.project),
    seat.agent.workspace,
    { force: true },
  );
}

/**
 * RECREATE: make a NEW lane of the same name, on the same host, from the same
 * boot home.
 *
 * IT CLAIMS NO CONTINUITY WITH THE DEAD ONE, and the surface must never imply
 * one. The rescue contract - journal first, refuse over guess - belongs to the
 * estate, so DMUX asserts nothing about `--resume` and nothing about identity:
 * this is a new session that happens to wear a name the operator's seat maps to.
 *
 * ONLY WITH A BOOT HOME ON THE ORIGIN, enforced by `stageVerbs` and relied on
 * here. Without it `createLane` runs with no `--seat`, the script answers
 * `registered: false` with its own note, and every future death lands the
 * operator back on this button - each press presented as a full restoration it
 * did not deliver.
 *
 * `existed: true` IS GOOD NEWS. The script refuses to adopt a session that came
 * back on its own, and that refusal is the authority: the re-check that follows
 * flips the seat to PRESENT and the operator gets their lane rather than an
 * error about a lane that is fine.
 *
 * IT CLAIMS NO CONTINUITY, AND IT DOES RECORD WHICH SESSION IT MADE. Added
 * 2026-08-17 in round 4, and the two are not the same thing: continuity is a
 * claim about the DEAD lane, and the create receipt is a fact about the NEW one.
 * Until then this verb wrote no identity at all, so an owning seat came out of
 * RECREATE still holding the dead session's identity while tmux held a new one.
 * `destroyClaim` answered MAY (the identity was stored and nothing had SEEN a
 * mismatch), so the Inspector's LANE row and the armed label
 * both promised DELETE SEAT would close the lane, and the far side then refused
 * on the comparison with `keptLaneNotice(..., 'REBUILT')`: "was rebuilt since
 * DMUX made it", about a rebuild this very button had just performed. The seat
 * could never close a lane DMUX had just made for it, which is exactly the
 * capability 14.14.4 names RECREATE as the route back to.
 *
 * IT PRESERVES THE ORIGIN AND CANNOT GRANT ONE, the `keepsOwn` rule: an adopted
 * seat that recreates stays adopted, and section 2's refusal to flip ownership
 * on RECREATE stands untouched. What moves is only WHICH SESSION the created
 * origin already on the seat is about.
 */
export async function recreate(seat: SeatRef): Promise<void> {
  const { agent, project } = seat;
  const host = projectHost(project);
  const epoch = useStore.getState().seatEpoch[agent.id] ?? 0;
  const creationToken = laneCreationToken();
  clearAttach(agent.id);
  const outcome = await createLane({
    host,
    name: agent.workspace,
    token: creationToken,
    seat: seatHomeOf(agent),
    /* THE LANE HOST'S PATH. A create receipt may name a seat-specific path;
     * otherwise the project supplies the create default. `project.path` was
     * once sent here as a Mac path, and the host refuses it now. */
    cwd: agent.laneCwd?.trim() || hostCwdFor(project),
    /* AND WHAT IT COMES BACK AS. A Codex seat recreated without a boot verb is a
     * Codex seat that boots Claude Code, which is R14-P1-1 arriving through the
     * repair path instead of the create path. Only writes anything when the row
     * is missing - the script leaves an existing row alone - so this is what
     * makes a recreate after a deregister whole rather than half. */
    boot: laneBootVerb(agent.runtime, agent.workspace, agent.model),
  }).catch((err) => ({ kind: 'refused' as const, detail: failureText(err) }));

  const incomplete = outcome.kind === 'refused'
    && (('bootFailed' in outcome && outcome.bootFailed === true)
      || ('registryMismatch' in outcome && outcome.registryMismatch === true));
  if (incomplete) {
    await revokeLane({ host, name: agent.workspace, token: creationToken }).catch(() => null);
  }

  const current = useStore.getState();
  const currentProject = current.projects.find((candidate) => (
    candidate.agents.some((candidateAgent) => candidateAgent.id === agent.id)
  ));
  const currentAgent = currentProject?.agents.find((candidate) => candidate.id === agent.id);
  const stale = !currentProject
    || currentAgent?.workspace !== agent.workspace
    || projectHost(currentProject) !== host
    || (current.seatEpoch[agent.id] ?? 0) !== epoch;
  if (stale) {
    const namedHost = hostTarget(host) || 'the workspace server';
    const detail = outcome.kind === 'done'
      ? `${namedHost} answered for ${outcome.result.session}, but this seat now names another host. `
        + 'SIMUX discarded that receipt and did not credit it to the current project.'
      : `${namedHost} answered after this seat moved. ${outcome.kind === 'transportMissing'
        ? 'The transport was unavailable.'
        : plainFaultText(outcome.detail)}`;
    reportFailure(`RECREATE finished for ${laneWord(agent.workspace, host)} on its previous host.`, detail);
    return;
  }

  if (outcome.kind === 'done' && outcome.result.session === agent.workspace) {
    /* WHICH SESSION THIS SEAT NOW OWNS, through the SAME DOOR `saveSeat` uses.
     * The `SeatTarget` third argument is the one place a seat's ownership answer
     * may be written (§14.9), so this is not a second law: the workspace is the
     * one the seat already has, where the lane came from is copied across
     * unchanged, and the only new fact is the identity the create receipt just
     * printed.
     *
     * IT CANNOT BE WRITTEN ALONE ANY MORE, which is what the union bought here:
     * an identity lives INSIDE a created origin, so there is no longer a shape
     * in which a stored licence sits beside nothing authorising it. This branch
     * used to spell that rule with three conditional keys and a boolean. */
    const was = agent.origin;
    const madeIdentity = receiptIdentity(outcome.result);
    const cwd = outcome.result.cwd?.trim() || agent.laneCwd?.trim();
    move(agent.id, identityOf(agent), {
      kind: 'move',
      workspace: agent.workspace,
      /* THE SAME ORIGIN, WITH A NEW IDENTITY IN IT. An adopted seat that
       * recreates stays adopted, which is the `keepsOwn` rule read at its
       * strictest: this verb preserves what the seat holds and can never grant
       * it. A created seat keeps the boot home it registered with, because that
       * is what this create was issued against, and takes the identity of the
       * session tmux has just made. An identity the receipt could not spell
       * whole is no identity, so the seat comes back saying DMUX made a lane of
       * this name and cannot say which session, which is exactly true. */
      origin: was.kind === 'created'
        ? {
          kind: 'created',
          ...(madeIdentity ? { identity: madeIdentity } : {}),
          ...(was.seatHome ? { seatHome: was.seatHome } : {}),
        }
        : ADOPTED_LANE,
      ...(cwd ? { laneCwd: cwd } : {}),
    });
    /* THE BIRTH RECEIPT TOO, exactly as the launch path files it below. This
     * verb dropped it, so a lane RECREATE brought up unregistered (the script
     * declines the `.lanes.conf` row and says why in `registeredNote`) wore no
     * UNREGISTERED word and its note reached nobody: the Globex sales
     * lane came up that way on 2026-08-29 and `online` could boot nothing. */
    useStore.getState().recordLaneBirth(agent.id, laneBirth(outcome.result, Date.now()));
    /* THE CREATE RECEIPT IS THE PROOF. tmux printed the name of a session it had
     * just made, on the host this seat attaches to, which is a receipt in
     * exactly the way `running: true` is. The seat goes PRESENT and the ordinary
     * attach path takes it from there - no arm, because nothing here is a spawn
     * outside PRESENT any more. */
    useStore.getState().provePresent(agent.id);
    return;
  }

  /* EVERY OTHER OUTCOME IS AN ANSWER FROM THE HOST AND NOT A VERDICT, so the
   * host is asked again rather than believed about. That covers the refusal that
   * means the lane is already up (`existed: true`), a rename tmux made (the
   * created session is not the name this seat maps to, so nothing about this
   * seat was repaired), and a transport that failed outright. */
  await recheck(seat);
  /* THE DERIVED VERDICT IS THE ANSWER, never the point fact's kind. The good-news
   * case is a lane that came back on its own: the forced listing SEES it, so the
   * re-check has no reason to spend a second ssh point-probing it, and the point
   * fact on record is still the `absent` one that put this panel on screen. Asked
   * about that fact, a seat that is PRESENT and attaching raised a FailureAlert
   * about a lane that is fine - the exact error this verb's own doc says the
   * operator must not get. `presenceOf` is the one place presence is decided, so
   * it is what gets asked. */
  if (!incomplete && presenceOf(useStore.getState(), project, agent) === 'PRESENT') return;

  reportFailure(
    `Could not recreate ${laneWord(agent.workspace, projectHost(project))}.`,
    outcome.kind === 'done'
      ? `the lane host created ${outcome.result.session}, which is not the session this seat maps to`
      : incomplete
        ? 'SIMUX could not finish starting the registered lane.'
        : outcome.kind === 'transportMissing'
        ? 'ssh is not installed on this Mac, so the lane host could not be reached'
        : outcome.detail,
  );
}

/** What a save did, or why nothing was written. `field` is the control the
 *  reason belongs on, so a refusal lands where the operator can act on it
 *  rather than in a sentence about the seat. */
export type SaveOutcome =
  | { ok: true }
  | { ok: false; detail: string; field: 'name' | 'line' | 'cwd' | 'boot' | 'model' };



export async function saveSeat(
  seat: SeatRef,
  identity: SeatIdentity,
  

  laneCwd?: string,
  runtimeEdit?: SeatRuntimeEdit,
): Promise<SaveOutcome> {
  const { agent, project } = seat;
  const host = projectHost(project);
  const target = readLaunchTarget(identity.launch);
  const before = launchLine(agent);

  /* THE STORE'S OWN REFUSAL IS ASKED FIRST, BEFORE ANY SSH, because the store
   * call happens LAST here, after the create. (`editAgent` asks it on its own
   * FIRST statement; what arrives late is this function's call to it.) A blank
   * name is the one identity refusal there is, and
   * `editAgent` answers it by returning the state untouched - which, reached
   * after the create below, is a session made on the lane host, no seat pointing
   * at it, and `{ ok: true }` returned, against this function's own promise that
   * a refusal writes nothing. Unreachable through the dialogs today because both
   * gate their button on the same rule, but a guard that lives only in the
   * caller is a guard this entry point does not have. */
  const wontSave = seatEditRefusal(identity);
  if (wontSave) return { ok: false, detail: wontSave, field: 'name' };
  const runtimeModel = runtimeEdit?.model.trim() ?? '';
  if (runtimeEdit && !runtimeModel) {
    return { ok: false, detail: 'A model is required.', field: 'model' };
  }

  /* FREE TEXT AND THE DEFAULT LINE NAME NO LANE, so this branch spends no ssh
   * and moves no workspace. It is the carve-out §14.4 states, and it is the
   * whole of what an edit used to be. */
  if (target.kind !== 'online') {
    useStore.getState().editAgent(agent.id, identity, undefined, runtimeEdit);
    return settleBoot(seat, before);
  }

  /* THE SEAT'S OWN LINE BECOMES CANONICAL. The typed alias exists only while the
   * operator is typing: what is stored is the workspace, and `launchLine` spells
   * `online <workspace>` from it. */
  const canonical: SeatIdentity = { ...identity, launch: '' };
  const creationToken = laneCreationToken();

  const settled = await settleTarget({
    host,
    target,
    projects: useStore.getState().projects,
    exceptSeatId: agent.id,
    /* THE LINE THIS SEAT RUNS TODAY, which is what makes a create need a hand.
     * It is handed to `decideTarget` rather than asked here (round 5,
     * 2026-08-17) so the dialog's readout and this act are one value again: for
     * one round the condition lived only below, and the panel promised WILL
     * CREATE over a save that created nothing. */
    runs: before,
    create: {
      token: creationToken,
      seat: seatHomeOf(agent),
      // The typed folder first, then the project's. See the `laneCwd` parameter.
      cwd: laneCwd?.trim() || hostCwdFor(project),
      /* The runtime must match the process automatic heal starts. */
      boot: laneBootVerb(
        runtimeEdit?.runtime ?? agent.runtime,
        target.name,
        runtimeModel || agent.model,
      ),
    },
  });

  if (settled.kind === 'blocked') {
    return { ok: false, detail: settled.state, field: 'line' };
  }
  if (settled.kind === 'adopt' && settled.source === 'resolve') {
    /* A LINE THAT LANDS ON THE WORKSPACE THE SEAT ALREADY HAS IS NOT AN ADOPT,
     * and treating it as one would be the worst thing in this file: it would
     * write an adopted origin over a seat's OWN lane, and a created origin is
     * destroy rights. Nothing moved, so nothing is settled; only the line is
     * made canonical.
     *
     * AND KEEPING THE ORIGIN NO LONGER KEEPS A STALE CLAIM WITH IT. What the
     * seat holds names an INSTANCE now (an {@link OwnedLaneIdentity} inside a
     * created origin), so a lane that died and was rebuilt under
     * this name by lane-heal or by a hand is refused by `lanes.destroyClaim` on
     * the evidence and by `lane-lifecycle.py destroy` at the kill. This branch
     * preserving the origin is therefore preserving an answerable claim rather
     * than an unfalsifiable one, and a seat created with no identity in it is
     * already ADOPTED at the boundary whatever this branch does. */
    if (settled.workspace === agent.workspace) {
      useStore.getState().editAgent(agent.id, canonical, undefined, runtimeEdit);
      

      const wasCommand = readLaunchTarget(agent.launch ?? '').kind === 'free';
      return settleBoot(seat, wasCommand ? before : launchLine({ workspace: agent.workspace }));
    }
    /* AN EXISTING LANE IS ADOPTED, AND ADOPTING NEVER OWNS. DMUX did not make
     * this session, so DMUX may not close it: the origin is adopted and
     * `mayDestroyLane` is false afterwards. The boot home goes with it, because
     * a home DMUX recorded describes the lane it created and not this one, and
     * an adopted origin has nowhere to put one. */
    move(agent.id, canonical, {
      kind: 'move', workspace: settled.workspace, origin: ADOPTED_LANE,
    }, runtimeEdit);
    /* AND THE NEW WORKSPACE IS PROVED THE ORDINARY WAY. A resolution is not a
     * presence receipt (§4.1 names the only two shapes that are), so the seat
     * spends one forced listing on a gesture the operator just made rather than
     * inheriting a verdict from a different verb. */
    void recheckLive(project, agent.id);
    return settleBoot(seat, before);
  }

  /* AND A CREATE IS AN ACT, so it needs a hand behind it (round 4, 2026-08-17).
   *
   * THE CONSTRUCTION, driven through the real `saveSeat`: a seat stored as
   * `{ workspace: 'house-ops', launch: 'online ops' }` whose lane has died, or
   * whose host will not answer. The operator renames the seat and touches nothing
   * else. The dialog re-submits the line the seat already holds, `ops` resolves to
   * nothing, and this branch CREATED a brand new session called `ops` on the lane
   * host, re-pointed the seat off `house-ops` onto it, and took a created
   * origin with it: a fresh destroy right over a lane nobody asked for. Measured
   * 2026-08-17, `workspace` went to `ops` with one `createLane` call, on a save
   * whose only real edit was a display name.
   *
   * THE RULE IS THIS FILE'S OWN HEADER: probes repaint, HANDS ACT. Adopting is
   * following the host - it records what the seat's line already names, and the
   * seat must follow it, because the launch line names the lane. Creating is a
   * WRITE on the far side, and a write nobody typed is a verb nobody pressed. So
   * the create fires only when the line the operator submitted is a different
   * command from the one the seat is already running.
   *
   * WHAT THE OPERATOR GETS INSTEAD is what they asked for: the rename is saved,
   * the seat keeps its workspace, the stored line is left exactly as typed (never
   * canonicalised, because nothing settled), and the pane is not re-booted. A
   * dead lane's own repair is a BUTTON, which is a hand: `seatStage.repairs`
   * offers BRING UP or RECREATE off the seat's facts.
   *
   * AND THE QUESTION IS THE SETTLEMENT'S NOW, NOT THIS FUNCTION'S (round 5,
   * 2026-08-17). HISTORICAL: this was
   * `if (launchLine({ workspace: agent.workspace, launch: identity.launch }) === before)`,
   * a string comparison made HERE, after the settlement came back. That is one
   * condition on the act that the readout did not have, and it broke
   * `launchTarget`'s own promise that the two surfaces settle one value: measured
   * on the seat shape above with the lane dead, the panel drew WILL CREATE ops
   * while this line returned `{ ok: true }` having created nothing, and no
   * surface said so. `decideTarget` is handed `runs` and answers `stays`, so the
   * panel draws the same answer this branch acts on. It also closed a hole the
   * string comparison had: `online   ops` is the same command as `online ops`,
   * and the old comparison read the extra space as a changed line and created. */
  if (settled.kind === 'stays') {
    useStore.getState().editAgent(agent.id, identity, undefined, runtimeEdit);
    return settleBoot(seat, before);
  }

  if (settled.kind === 'canceled') {
    return { ok: false, detail: 'the lane create was canceled', field: 'line' };
  }

  if (settled.kind === 'refused' && settled.outcome.kind === 'transportMissing') {
    return {
      ok: false,
      detail: 'ssh is not installed on this Mac, so the lane host could not be reached',
      field: 'line',
    };
  }
  if (settled.kind === 'adopt') {
    /* THE ADOPT CASE ARRIVING ONE TICK LATE. The session appeared between the
     * resolve and the create, so this is somebody else's lane and it is fine:
     * answering it with a NAME TAKEN error would be DMUX arguing with a lane
     * that is up. It adopts, writing an adopted origin, so nothing it does can
     * end in a destroy.
     *
     * WITH ONE EXCEPTION, AND IT IS THE SEAT'S OWN LANE. {@link keepsOwn} is
     * asked here, so a seat re-saving the line of the lane IT created keeps the
     * flag it already holds rather than being silently downgraded to adopted
     * over its own session. It PRESERVES and never grants: an adopted seat
     * reaching this branch stays adopted. The identity travels inside the
     * origin, so the instance the seat owns is still named. */
    const keeps = keepsOwn(agent, settled.workspace);
    move(agent.id, canonical, {
      kind: 'move', workspace: settled.workspace, origin: keeps ? agent.origin : ADOPTED_LANE,
      ...(keeps && agent.laneCwd ? { laneCwd: agent.laneCwd } : {}),
    }, runtimeEdit);
    void recheckLive(project, agent.id);
    return settleBoot(seat, before);
  }
  if (settled.kind === 'refused') {
    const { outcome } = settled;
    if (outcome.kind === 'refused' && (outcome.bootFailed || outcome.registryMismatch)) {
      await revokeLane({ host, name: settled.name, token: creationToken }).catch(() => null);
      return {
        ok: false,
        detail: 'SIMUX could not register and start this lane. No changes were saved.',
        field: 'line',
      };
    }
    if (outcome.kind === 'refused' && outcome.cwdMissing) {
      return { ok: false, detail: outcome.detail, field: 'cwd' };
    }
    if (outcome.kind === 'refused' && outcome.bootMissing) {
      return { ok: false, detail: outcome.detail, field: 'boot' };
    }
    return {
      ok: false,
      detail: outcome.kind === 'refused' ? plainFaultText(outcome.detail) : 'the lane host could not be reached',
      field: 'line',
    };
  }

  /* THE RECEIPT IS READ, NEVER THE REQUEST. `session` is the name tmux ACTUALLY
   * created, which is not always the one asked for, and `rowExisted` is the
   * script saying the estate had already declared this lane's intent. Ownership
   * is destroy rights, so DMUX takes none in that second case: it made a session
   * under a name somebody else registered.
   *
   * AND THE NAME TMUX RETURNED IS THE ONE BRANCH `mappingConflict` IS NEVER
   * RE-ASKED ABOUT. `decideTarget` asked about the name that went OUT; this
   * moves the seat onto the name that came BACK. It cannot bite while
   * `SAFE_LANE_NAME` excludes `.` and `:`, the only two characters tmux
   * rewrites, so `made === name` for every name that can reach a create and
   * never-must 20 is satisfied as written. Said here because the gap re-opens
   * the day that name set widens, and by then nothing would point at it.
   *
   * EXCEPT OVER THE SEAT'S OWN LANE, which is what {@link keepsOwn} is asked
   * about here. A seat that owns `operations` and creates over its OWN registry
   * row would otherwise be downgraded to adopted by the row it wrote itself. The
   * exception preserves an origin the seat already holds and can never grant one,
   * so a `rowExisted` create by an adopted seat still owns nothing.
   *
   * AND WHICH SESSION IT OWNS travels inside that origin. `created` is the
   * receipt's own `#{session_created}` stamp, so the origin names an INSTANCE
   * rather than a name anything could later rebuild (`lanes.destroyClaim`). It
   * comes off THIS receipt on every branch here, `rowExisted` included: `done`
   * means tmux made a session just now, so the session the seat is about to own
   * is the new one whatever the registry already held. An older lane host that
   * sends no stamp leaves it absent, which reads as "DMUX cannot tell which
   * session it made". */
  const born = Date.now();
  const made = settled.result.session;
  const owns = settled.result.rowExisted !== true || keepsOwn(agent, made);
  const madeIdentity = receiptIdentity(settled.result);
  const home = seatHomeOf(agent);
  move(agent.id, canonical, {
    kind: 'move',
    workspace: made,
    origin: owns
      ? {
        kind: 'created',
        ...(madeIdentity ? { identity: madeIdentity } : {}),
        ...(home ? { seatHome: home } : {}),
      }
      : ADOPTED_LANE,
    ...(settled.result.cwd?.trim() ? { laneCwd: settled.result.cwd.trim() } : {}),
  }, runtimeEdit);
  useStore.getState().recordLaneBirth(agent.id, laneBirth(settled.result, born));
  /* THE CREATE RECEIPT IS THE PROOF OF PRESENCE. tmux printed the name of a
   * session it had just made, on the host this seat attaches to, which is a
   * receipt in exactly the way `running: true` is (§4.1). */
  useStore.getState().provePresent(agent.id, born);
  return settleBoot(seat, before);
}

/**
 * DOES THIS SETTLEMENT LAND ON THE SEAT'S OWN LANE, one it already owns?
 *
 * Every other branch here answers "who made this lane" and DMUX takes ownership
 * only when the answer is itself. This asks a narrower question and it exists to
 * stop the answer being applied backwards: a seat that OWNS `operations` and
 * saves the line `online operations` must not be downgraded to adopted by a
 * `rowExisted` (its own row) or an `existed: true` (its own session). Ownership
 * is destroy rights, and a seat losing them silently means DELETE SEAT stops
 * tidying up after a lane DMUX really did create.
 *
 * It never GRANTS ownership: the seat had to hold it already, and nothing here
 * can turn an adopted seat into an owning one.
 */
function keepsOwn(agent: Agent, workspace: string): boolean {
  return workspace === agent.workspace && agent.origin.kind === 'created';
}

/** The boot home DMUX registered this seat's lane with, when DMUX made it.
 *
 *  A created origin is the only shape that can carry one, which is the rule the
 *  union now holds: a boot home on an adopted seat would describe a lane DMUX
 *  did not create, and `createLane` handed one would register the new lane
 *  against somebody else's home. Read here rather than at each call site so the
 *  two verbs that pass `--seat` cannot come to disagree about where it comes
 *  from. */
function seatHomeOf(agent: Pick<Agent, 'origin'>): string | undefined {
  return agent.origin.kind === 'created' ? agent.origin.seatHome : undefined;
}

/** THE SEAT'S OWN IDENTITY, UNCHANGED, for a write that is not an edit.
 *
 *  `editAgent` is the one door a `SeatTarget` may travel through, and it takes
 *  an identity as well because a save moves both halves in one `set()`. RECREATE
 *  moves only the target half, so it hands back exactly what the seat already
 *  holds: no rename, no retitle, and the launch line spelled the way the store
 *  spells an absent one, which is the empty string `editAgent` drops rather than
 *  writes. */
function identityOf(agent: Agent): SeatIdentity {
  return {
    name: agent.name, title: agent.title, desc: agent.desc, launch: agent.launch ?? '',
  };
}

/** The one write. Identity and target land in the SAME `set()`, so the estate
 *  cannot be one frame out of step with itself about which lane a seat is. */
function move(
  seatId: string,
  identity: SeatIdentity,
  target: SeatTarget,
  runtimeEdit?: SeatRuntimeEdit,
): void {
  useStore.getState().editAgent(seatId, identity, target, runtimeEdit);
}

/** Prove the seat's CURRENT workspace, read back from the store rather than from
 *  the caller's snapshot: the write above just moved it, and re-checking the old
 *  name would file a receipt about the lane this seat has stopped pointing at.
 *
 *  AND IT NEVER REJECTS. Both callers fire it as `void recheckLive(...)`, which
 *  is deliberate (14.5: the probe is a belt on top of a lawful listing receipt,
 *  and awaiting it would buy an ssh of delay on every adopt), but a floating
 *  promise has nowhere to land: a rejection out of the probe becomes an
 *  unhandled rejection that takes down a SAVE THAT HAS ALREADY SUCCEEDED and,
 *  in a test runner, a whole file. The probe's own answer for "we could not
 *  find out" is a blindness receipt, so a throw on the way to one is the same
 *  answer arriving badly and is settled here. Measured 2026-08-17: this is what
 *  took `tests/editAgent.test.tsx` to exit 1 while every assertion passed. */
function recheckLive(project: Project, seatId: string): Promise<void> {
  const live = useStore.getState().projects
    .flatMap((p) => p.agents)
    .find((a) => a.id === seatId);
  if (!live) return Promise.resolve();
  return recheck({ project, agent: live }).catch(() => {});
}



function settleBoot(seat: SeatRef, before: string): SaveOutcome {
  const live = useStore.getState().projects
    .flatMap((p) => p.agents)
    .find((a) => a.id === seat.agent.id);
  if (!live) return { ok: true };
  /* CANONICAL ON BOTH SIDES, through `canonicalLine`. `online   ops` and
   * `online ops` are one command, and a `stays` settlement stores the identity
   * verbatim, so a raw comparison here saw a stored `online   ops` against a
   * `before` of `online ops` and re-booted a working pane on a save the panel had
   * just called a no-op (round 5 of 2026-08-17, D1, blind host, `pty-1` blanked).
   * The WORKSPACE half is unchanged: a moved lane re-boots whatever the spelling. */
  if (live.workspace !== seat.agent.workspace
    || canonicalLine(launchLine(live)) !== canonicalLine(before)) {
    clearAttach(seat.agent.id);
  }
  return { ok: true };
}

/**
 * DELETE SEAT: the operator's own configuration, removed.
 *
 * THE DESTROY BOUNDARY IS THE WHOLE SAFETY OF THIS FILE, and it now asks two
 * questions rather than one. `mayDestroyLane` still starts at a created origin,
 * because most seats in this estate are ADOPTED - they map onto lanes that
 * existed long before DMUX and that other things depend on - so deleting a seat
 * from a UI must never kill a live pipeline lane. The second question is WHICH
 * SESSION: a name outlives the session that wore it, so a lane DMUX created,
 * that died, and that lane-heal or a hand rebuilt under the same name is no
 * longer DMUX's to close. {@link seenInstance} hands the observed stamp to
 * `destroyClaim`, and the stored stamp goes over the wire so
 * `lane-lifecycle.py destroy --created` can refuse an UNOBSERVED mismatch at the
 * moment of the kill, which is the only place the check and the kill are one
 * act.
 *
 * ALLOWED FROM EVERY STATE, including a proven-gone one, because the script is
 * idempotent and deregisters only the rows DMUX owns: a seat whose lane is
 * already dead still has registry rows to tidy. And the seat is removed even
 * when the destroy fails, with the failure ANNOUNCED - a lane host that is down
 * must not leave the operator holding a seat they cannot delete.
 *
 * THE ADOPTED BRANCH SAYS SO, and until R14-P2-1 it said nothing at all. The
 * guard was right and silent: Codex deleted an adopted seat, watched it vanish,
 * and `tmux has-session` still answered yes with no surface anywhere having
 * mentioned that the lane was kept. A safety boundary the operator cannot see
 * working is one they will eventually work around. Both halves are named now -
 * {@link keepsLaneLabel} on the armed control before the press, and
 * {@link keptLaneNotice} after it.
 */
export function deleteSeat(seat: SeatRef): void {
  const { agent, project } = seat;
  if (!canRemoveAgent(useStore.getState().projects)) return;
  const claim = destroyClaim(agent, seenInstance(useStore.getState(), agent.id));
  /* AND THE CLAIM ITSELF, because the destroy takes the identity as ONE VALUE
   * and this is the only place that can produce it. `destroyClaim` answering MAY
   * already means the seat holds a whole one - both answers come from
   * `ownedLaneIdentity`, so they cannot disagree - and reading it here is what
   * lets the call below prove it rather than hand over three fields the far side
   * would have to re-check. */
  const identity = ownedLaneIdentity(agent);
  if (claim !== 'MAY') {
    /* A FACT, NOT A FAULT, so it goes through the neutral register: nothing
     * failed here, and a fault edge on a boundary working as designed teaches
     * the operator to distrust the strip. WHAT the fact is comes from
     * `presenceOf` and from the CLAIM, not from this branch - see
     * {@link keptLaneNotice}. */
    reportNotice(
      keptLaneNotice(agent, presenceOf(useStore.getState(), project, agent), claim),
      claim === 'REBUILT'
        ? 'The lane running under that name is not the session SIMUX made, so it does not close it. Nothing on the lane host changed.'
        : 'SIMUX did not create this lane, so it does not close it. Nothing on the lane host changed.',
    );
  }
  /* The identity is redundant with the claim and it is still asked for, because
   * MAY is a WORD and the identity is the thing sent: a future edit that let one
   * of them widen would find the kill on the safe side of the disagreement. */
  if (claim === 'MAY' && identity) {
    void destroyLane({
      host: projectHost(project),
      name: agent.workspace,
      /* AND WHICH SESSION, so the far side can refuse what this side cannot see.
       * The check above ran on the evidence DMUX happens to hold, which is older
       * than this request by at least a round trip and is absent entirely for a
       * seat proven by listing. Sent along, `destroy` compares the TRIPLE against
       * the live session INSIDE one tmux command and refuses on a mismatch,
       * killing nothing. All three members are always present here:
       * `destroyClaim` answered MAY, which since round 4 requires the tmux
       * server's pid as well as the session id and the created stamp.
       *
       * HISTORICAL, CORRECTED 2026-08-17, ROUND 5: this said `destroy` compares
       * "the pair" and that "Both halves are always present here", which round 4
       * falsified in this very hunk by adding the `server` line three lines below
       * it. `lanes.destroyClaim` returns ADOPTED unless the created origin
       * carries a whole identity, all three members of it, and
       * `lane-lifecycle.py destroy` refuses a partial claim before its first
       * subprocess with "an ownership claim is a session id, a created stamp and
       * the tmux server's pid together". 14.15.3 is why there are three: a tmux
       * server that dies and restarts inside one second hands its first session
       * the same id and stamps it in the same second, so the pair matched a
       * REPLACEMENT and would have killed it. Eight siblings of this sentence
       * were corrected in round 4 and this one was missed, which is why a reader
       * deciding whether `server` must be sent could have read a boundary that no
       * longer exists.
       *
       * C14-R1 (2026-08-24): the three fields became one value. The command they
       * cross into required nothing, so three absent fields asked the far side
       * for a NAME-LEVEL kill, and this call site was one forgotten line away
       * from that request. */
      identity,
    })
      .then((outcome) => {
        if (outcome.kind === 'done') return;
        /* THE REBUILD REFUSAL IS NOT A FAILURE. The far side did exactly what it
         * was asked to do: it found a different session wearing the name and left
         * it alone. Announced in the neutral register, in the same words the
         * client-side branch above uses, because it is the same fact arriving one
         * round trip later. */
        if (outcome.kind === 'refused' && outcome.rebuilt) {
          reportNotice(
            keptLaneNotice(agent, presenceOf(useStore.getState(), project, agent), 'REBUILT'),
            `${outcome.detail} Nothing on the lane host changed.`,
          );
          return;
        }
        reportFailure(
          `Removed the seat, but could not close ${laneWord(agent.workspace, projectHost(project))}.`,
          outcome.kind === 'transportMissing'
            ? 'ssh is not installed here, so the lane host could not be reached. The tmux session is still running.'
            : `${plainFaultText(outcome.detail)} The tmux session may still be running.`,
        );
      })
      .catch((err) => reportFailure(
        `Removed the seat, but could not close ${laneWord(agent.workspace, projectHost(project))}.`,
        failureText(err),
      ));
  }
  useStore.getState().disarmAttach(agent.id);
  useStore.getState().removeAgent(agent.id);
}

/**
 * THE INSTANCE STAMP THIS SEAT'S OWN EVIDENCE HAS SEEN, or nothing.
 *
 * Only the point probe carries one: the `status` verb asks tmux about one named
 * session and reports `#{session_created}` with `#{session_id}` and the server's
 * `#{pid}`, while a host LISTING proves a session exists without saying which
 * session it is. So an absent answer here is ordinary and means "nothing has
 * looked at the instance", which is why {@link destroyClaim} does not refuse on
 * one.
 *
 * THE WHOLE IDENTITY OR NOTHING. The point fact cannot carry a partial session
 * identity, so this boundary never has to re-check three optional fields.
 *
 * Read off the point channel rather than kept in a map of its own, for the
 * reason every other derived fact in this app is: a second copy is a copy that
 * can disagree with the receipt it came from.
 */
export function seenInstance(
  s: Pick<State, 'absentFacts'>,
  seatId: string,
): OwnedLaneIdentity | undefined {
  const point = s.absentFacts[seatId];
  if (point?.kind !== 'present' || point.by !== 'point probe') return undefined;
  return point.identity;
}

/**
 * WHAT AN ADOPTED DELETE DID, and only what DMUX can answer for.
 *
 * THE SENTENCE USED TO INVENT A STATUS. It read "Removed the seat. <lane> is
 * still running." on every adopted delete, with nothing anywhere checking
 * whether it was: the round's own test pinned that wording on a seat DMUX had
 * PROVEN gone (`proveGone`, plus an `absent` point fact), so the app announced a
 * live lane over a dead one. README's "invents no status" is the law it broke,
 * and it broke it in the one place a boundary is supposed to be legible.
 *
 * SO THE ACT IS THE HEADLINE AND THE STATE IS AN EXTRA. What DMUX did is known
 * for certain - it removed a seat and did not touch a lane - and that is said
 * always. The lane's state is said only when `presenceOf` PROVES one: PRESENT is
 * a listing or a point probe that saw it, ABSENT is one that looked and did not.
 * UNPROVEN and BLIND get nothing, because "we have not asked" and "the host did
 * not answer" are not facts about the lane.
 */
export function keptLaneNotice(
  agent: Pick<Agent, 'workspace'>,
  lane: Presence,
  /** WHY it was kept. `REBUILT` is a different sentence from `ADOPTED`: the seat
   *  DID own a lane of this name and the session there now is not it, which is a
   *  fact the operator needs in order to make sense of a DELETE that closed
   *  nothing. Defaults to the adopted reading, which is what every caller before
   *  the instance rule meant. */
  claim: DestroyClaim = 'ADOPTED',
): string {
  const kept = claim === 'REBUILT'
    ? `Removed the seat. ${laneWord(agent.workspace)} was rebuilt since SIMUX made it, so SIMUX did not touch it.`
    : `Removed the seat. SIMUX did not touch ${laneWord(agent.workspace)}.`;
  if (lane === 'PRESENT') return `${kept} It is still running.`;
  if (lane === 'ABSENT') return `${kept} It was already proven gone.`;
  return kept;
}

/**
 * WHAT AN ARMED DELETE IS ABOUT TO DO ON AN ADOPTED SEAT, written once.
 *
 * Both delete surfaces used generic seat-removal copy, so the confirmation for
 * a seat whose lane DMUX must not touch read exactly like the confirmation for
 * one it is about to kill (R14-P2-1). A named state rather than a paragraph:
 * §7's purge law leaves this app two sentence slots and a button is neither, so
 * the control says the two things that differ - the seat goes, the lane stays -
 * and the notice after the press carries the rest.
 *
 * The owned label stays each surface's own, because the two say REMOVE and
 * DELETE and neither is wrong about its own control. What may not differ is the
 * ADOPTED promise, and that is the half that lives here.
 */
export function keepsLaneLabel(agent: Pick<Agent, 'workspace'>): string {
  return `REMOVE SEAT · KEEP LANE ${agent.workspace.toUpperCase()}`;
}

/**
 * The armed delete's label, with the ownership question asked ONCE.
 *
 * `ownedLabel` is the surface's own wording for the destructive case - the
 * inspector says REMOVE and the state panel says DELETE, and neither is wrong
 * about its own control. What may not be written twice is which of the two acts
 * this is: `mayDestroyLane` is the whole safety boundary of this file, and a
 * surface re-deriving it from the seat's origin would be the same law in three
 * places, free to disagree with the guard that actually runs.
 */
export function deleteConfirmLabel(
  agent: Pick<Agent, 'name' | 'workspace' | 'origin'>,
  ownedLabel: string,
  /** WHICH session something has SEEN under that name, from
   *  {@link seenInstance}. A surface that has one draws the KEEP LANE label over
   *  a rebuilt lane before the press rather than after it; a surface that does
   *  not still cannot overstate, because a created seat with no STORED identity
   *  already reads as ADOPTED (`destroyClaim`), and `deleteSeat` asks the
   *  instance question again itself. */
  seen?: { created?: number; instance?: string; server?: string },
): string {
  return mayDestroyLane(agent, seen) ? ownedLabel : keepsLaneLabel(agent);
}
