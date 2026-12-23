


import { useEffect, useState } from 'react';
import { useStore, canRemoveAgent } from '../../store/useStore';
import { presenceAddress, seatAttachGuard, useLaneNames } from '../../lib/laneNames';
import { absentFactsOf, hostKey, proofFresh, provenAt } from '../../lib/presence';
import { hostTarget, projectHost } from '../../lib/lanes';
import { BLIND_DELETE_AFTER_MS, stageVerbs, type Stage, type Verb } from '../../lib/seatStage';
import {
  attachAnyway, bringUp, deleteConfirmLabel, deleteSeat, recheck, recreate,
} from '../../lib/seatVerbs';
import type { Agent, Project } from '../../types/estate';
import css from './SeatPanel.module.css';
import { useTip } from '../../lib/tips';

interface Props {
  /** LIVE never reaches here: it is the state in which a terminal mounts. */
  stage: Exclude<Stage, 'LIVE'>;
  project: Project;
  agent: Agent;
  /** How the last attach under this seat ended, when one did. Handed in rather
   *  than read off the terminal registry, so this panel carries no dependency on
   *  xterm and can be driven by a fixture. */
  exit: { code: number | null } | null;
}

/** The state word each dress wears, and the only word on the panel that is a
 *  claim. Spelled here once so the word, the aria label and the tests are the
 *  same string. */
const TITLE: Record<Props['stage'], string> = {
  PROVING: 'PROVING',
  GONE: 'AGENT GONE',
  'HOST UNREACHED': 'HOST UNREACHED',
};

/** What a verb says while it is out. Only the two that take a round trip have
 *  one - a press that returns in the same tick has nothing to report - and the
 *  table is spelled per verb rather than derived, so a verb added later gets its
 *  own word or keeps its own name, and never borrows somebody else's. */
const RUNNING_LABEL: Partial<Record<Verb, string>> = {
  'RE-CHECK': 'RE-CHECKING',
  RECREATE: 'RECREATING',
};

/** A blank host IS the workspace server - `lane_host_or` resolves it there on the
 *  far side - so the fact line says which machine rather than showing an empty
 *  value the operator has to know how to read. */
function hostLabel(project: Pick<Project, 'host'>): string {
  return hostTarget(hostKey(project)) || 'estate server';
}

/** The exit code as a receipt, and never as a diagnosis. An exit code belongs to
 *  the local attach process, which knows nothing about the session on the far
 *  side; it is carried here because it is the last thing this app witnessed, not
 *  because it explains anything. A signalled child reports no code at all, and
 *  that is a different fact from code 0. */
function exitLabel(exit: { code: number | null }): string {
  return exit.code === null ? 'NO EXIT CODE' : `EXIT CODE ${exit.code}`;
}

/** WHICH SEAT A PRESS WAS ABOUT, as one comparable string.
 *
 *  A lane is a name ON A HOST and a seat is the estate row that points at it, so
 *  all three of these move the subject: the seat id, the host the project
 *  resolves to, and the workspace every verb here acts on. `recheck` and
 *  `recreate` are handed exactly those three, and `recreate` already refuses to
 *  credit a receipt that came back for another one, so this is the same question
 *  the store side asks, asked at the surface about a LABEL rather than about a
 *  write.
 *
 *  The id is in the string even though the column keys this component by it and
 *  a change there remounts. A guard that is correct on its own does not go
 *  quietly wrong if the key is ever dropped, and a subject that named only two
 *  thirds of a seat would be the smaller version of the bug this replaced.
 *
 *  NUL joins the parts because it cannot occur in a seat id, a host field or a
 *  workspace name, so no two different seats can spell the same subject. Same
 *  idiom, and same reason, as `PaneChooser`'s recents shelf. */
function seatSubject(
  project: Pick<Project, 'host'>,
  agent: Pick<Agent, 'id' | 'workspace'>,
): string {
  return `${agent.id}\u0000${hostKey(project)}\u0000${agent.workspace}`;
}

export default function SeatPanel({ stage, project, agent, exit }: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const absentFacts = useStore((s) => s.absentFacts);
  const hostPresence = useStore((s) => s.hostPresence);
  const projects = useStore((s) => s.projects);
  const namer = useLaneNames();
  

  const lockedName = namer.name(agent.workspace, agent.name, hostKey(project));
  /** Which verb is in flight AND WHICH SEAT PRESSED IT, so its own label can say
   *  so, a second press cannot start a second one, and an answer that lands
   *  after the seat moved cannot be mistaken for this seat's. Null when nothing
   *  is running. */
  const [running, setRunning] = useState<{ verb: Verb; subject: string } | null>(null);
  /** The delete's second press. It is the one act here with no undo. It is not
   *  paired with a subject because it does not need to be: the column keys this
   *  component by the seat id, so a seat switch takes the whole instance and the
   *  arming with it, and within one instance the second press acts on the seat
   *  read out of the CURRENT props. */
  const [confirming, setConfirming] = useState(false);

  const facts = absentFactsOf(absentFacts[agent.id]);
  const host = hostPresence[hostKey(project)];
  const seat = { project, agent };
  const subject = seatSubject(project, agent);

  /** The verb THIS seat has out, which is the only one this panel may draw. A
   *  `running` entry belonging to another subject is a press about a seat that
   *  is no longer on screen: it may not grey these buttons, it may not rename
   *  one of them, and it may not swallow a press on the seat now here. */
  const inFlight = running && running.subject === subject ? running.verb : null;

  /* SELECTION ASKS AGAIN, and this is the whole of "on seat selection when the
   * seat is not PRESENT-fresh". A listing proves a session gone and NOTHING
   * about the registry, so a seat that lands here off the launch sweep has no
   * `registered` bit and would be offered no repair at all; and on a host whose
   * tmux server is down the listing can only ever read blind, so the point probe
   * is the prover of record. One probe per selection, guarded by the same TTL
   * the attach path uses.
   *
   * PROVING IS DELIBERATELY EXCLUDED. Nothing has answered yet because the
   * launch sweep is still out; asking again from here would only add a second
   * ssh to the slowest moment the app has.
   *
   * AND THE GATE ASKS ABOUT THE PROOF, never about the record that happens to be
   * on file. This line read `Date.now() - recorded.at < PRESENCE_TTL_MS`, which
   * is the point record's own ARRIVAL and is kind-agnostic - the shape
   * `lib/presence` says was deleted from every acting path, still standing on
   * the one gate that fills in the `registered` bit the verbs below are chosen
   * from. Two measured seats, both of them silent:
   *
   *   - a live pane re-files a receipt every fifteen seconds while the proof
   *     underneath it is an hour old, so the record arrived seconds ago and
   *     proves nothing about now. The listing that proved the seat GONE ages
   *     past the TTL, the operator selects the seat, and the gate skips: no
   *     probe, `registered: null`, and `stageVerbs` offers neither BRING UP nor
   *     RECREATE. The effect's deps are the seat and the stage, so it never
   *     retries and the panel sits repair-less until a hand presses RE-CHECK.
   *   - a REFUSED probe is not a proof going stale, it is no proof at all, and a
   *     refusal that landed five seconds ago silenced this gate exactly as a
   *     fresh receipt would.
   *
   * `proofFresh(provenAt(...))` asks the seat's whole evidence instead: which
   * receipt is deciding this seat, and how old the thing it LOOKED at is. Null
   * is never fresh, so a blind seat asks; a re-file answers the moment its
   * carried proof looked, so an hour-old proof asks. Loop 3, 2026-08-17.
   *
   * IT IS A PROBE. It repaints and it starts nothing - the verbs below are the
   * only things on this surface that act, and every one of them is a press. */
  useEffect(() => {
    if (stage === 'PROVING') return;
    const s = useStore.getState();
    const evidence = {
      host: s.hostPresence[hostKey(project)],
      point: s.absentFacts[agent.id],
      workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(s, agent)),
    };
    if (proofFresh(provenAt(evidence), Date.now())) return;
    void useStore.getState()
      .recheckSeat(agent.id, hostKey(project), agent.workspace)
      .catch(() => undefined);
  }, [stage, agent.id, agent.workspace, project.host]);

  /* A BLIND HOST'S SILENCE, read against the clock, so DELETE SEAT waits until the silence has lasted (lib/seatStage
   * `blindDeleteOffered`). The panel draws again the moment it crosses the bar, because no new answer may land then. */
  const lastProven = stage === 'HOST UNREACHED' && host?.kind === 'blind' ? host.lastProven : undefined;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (lastProven === undefined) return undefined;
    const left = lastProven + BLIND_DELETE_AFTER_MS - Date.now();
    if (left <= 0) return undefined;
    const timer = setTimeout(() => redraw((n) => n + 1), left + 1);
    return () => clearTimeout(timer);
  }, [lastProven]);
  const verbs = stageVerbs(stage, {
    registered: facts ? facts.registered : null,
    origin: agent.origin,
    ...(stage === 'HOST UNREACHED' && host?.kind === 'blind'
      ? { blind: { ...(lastProven === undefined ? {} : { lastProven }), now: Date.now() } }
      : {}),
  });

  const removeBlock = canRemoveAgent(projects)
    ? null
    : 'the estate cannot be left with no seats, so its last one cannot be deleted';

  /** Run a verb that takes a round trip, with its label saying so and no second
   *  press possible while it is out.
   *
   *  THE ANSWER IS COMPARED WITH THE SUBJECT THAT ASKED. `act` closed over the
   *  seat as it was at the press, so the WORK is already about the right seat;
   *  what needed guarding is the state write that follows it, which lands on
   *  whatever this panel is drawing by then. The clear therefore names both the
   *  verb and the seat it was pressed on and goes through a functional update,
   *  so it can only ever retire its own entry: a press made on the seat that
   *  arrived in the meantime keeps its label. */
  const runVerb = (verb: Verb, act: () => Promise<void>) => {
    if (inFlight) return;
    const pressedOn = subject;
    setRunning({ verb, subject: pressedOn });
    void act().finally(() => {
      setRunning((cur) => (cur && cur.verb === verb && cur.subject === pressedOn ? null : cur));
    });
  };

  const press = (verb: Verb) => {
    switch (verb) {
      case 'BRING UP': bringUp(seat); return;
      case 'ATTACH ANYWAY': attachAnyway(seat); return;
      case 'RE-CHECK': runVerb(verb, () => recheck(seat)); return;
      case 'RECREATE': runVerb(verb, () => recreate(seat)); return;
      case 'DELETE SEAT':
        if (removeBlock) return;
        if (!confirming) { setConfirming(true); return; }
        setConfirming(false);
        deleteSeat(seat);
    }
  };

  /** The label a verb wears right now. A verb in flight says what it is doing,
   *  and the delete's armed state says what it is about to delete - which is the
   *  one thing its first press cannot say.
   *
   *  ON AN ADOPTED SEAT IT IS A DIFFERENT ACT and now says so. The lane existed
   *  before DMUX and is kept; `seatVerbs.deleteSeat` has always kept it, and
   *  R14-P2-1 is that neither delete surface ever mentioned it. The promise is
   *  spelled in one place, `keepsLaneLabel`, next to the guard that honours it. */
  const label = (verb: Verb): string => {
    if (inFlight === verb) return RUNNING_LABEL[verb] ?? verb;
    if (verb !== 'DELETE SEAT') return verb;
    if (removeBlock) return 'CANNOT DELETE SEAT';
    if (!confirming) return 'DELETE SEAT';
    return `${deleteConfirmLabel(agent, `DELETE ${lockedName.toUpperCase()}`)} - CONFIRM`;
  };

  return (
    <div className={css.stage}>
      <section className={css.panel} data-seat-stage={stage} aria-label={TITLE[stage]}>
        <span className={css.state}>{TITLE[stage]}</span>
        {!project.archived && !agent.archived && (
          <p className={css.value} role="status">
            Waiting for {lockedName} to come back on {hostLabel(project)}
          </p>
        )}

        <dl className={css.facts}>
          {/* The lane's own name, on every dress but the blind one. A host that
              did not answer is a fact about the HOST, and naming the lane there
              would put the reader's attention on the half of the pair that is
              not the subject. */}
          {stage !== 'HOST UNREACHED' && (
            <div className={css.fact}>
              <dt className={css.label}>AGENT</dt>
              <dd className={css.value} data-tip={tip(agent.workspace)} data-seat-lane={agent.workspace}>{lockedName}</dd>
            </div>
          )}
          <div className={css.fact}>
            <dt className={css.label}>HOST</dt>
            {
}
            <dd className={css.value} data-tip={tip(hostKey(project) || 'the workspace server')}>
              {hostLabel(project)}
            </dd>
          </div>
          {/* LAST PROVEN, and only when there IS one. It is a record of a proof
              that happened and never a claim about now: a host sighted at 10:04
              and silent since proves nothing at all about 10:09, which is why it
              is drawn as a moment and never as a presence. */}
          {stage === 'HOST UNREACHED' && host?.kind === 'blind' && host.lastProven !== undefined && (
            <div className={css.fact}>
              <dt className={css.label}>LAST SEEN</dt>
              <dd className={css.value}>{new Date(host.lastProven).toLocaleTimeString()}</dd>
            </div>
          )}
        </dl>

        {stage === 'GONE' && exit && (
          <span className={css.micro}>{exitLabel(exit)}</span>
        )}

        {verbs.length > 0 && (
          <div className={css.verbs}>
            {verbs.map((verb) => (
              <button
                key={verb}
                type="button"
                className={`${css.verb} ${verb === 'DELETE SEAT' && confirming ? css.armed : ''}`}
                disabled={(verb === 'DELETE SEAT' && removeBlock !== null) || (!!inFlight && inFlight !== verb)}
                aria-disabled={verb === 'DELETE SEAT' && removeBlock !== null}
                data-tip={tip(verb === 'DELETE SEAT' && removeBlock ? removeBlock : undefined)}
                onClick={() => press(verb)}
              >
                {label(verb)}
              </button>
            ))}
            {confirming && removeBlock === null && (
              <button type="button" className={css.verb} onClick={() => setConfirming(false)}>
                KEEP IT
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
