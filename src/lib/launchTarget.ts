


import { mappingConflict } from './mapping';
import type { LaneResolution } from './lanes';
import type { Project } from '../types/estate';

/**
 * The name `lane-lifecycle.py` is willing to CREATE, mirrored client-side.
 *
 * SAFE_NAME from that script, character for character. Mirrored rather than
 * merely trusted so the operator learns at the keystroke what the estate would
 * otherwise tell them after a round trip - and the script's own refusal stays
 * the backstop, because a mirror that drifts is worse than no mirror.
 *
 * THE TWO HALVES ARE PINNED DIFFERENTLY AND ONLY ONE IS A LITERAL. Change THIS
 * spelling and `tests/launchTarget.test.ts` and `tests/addAgent.test.tsx` fail,
 * because both pin `SAFE_LANE_NAME.source` against the string. Change the
 * SCRIPT's and no pin reads it: nothing anywhere greps the Python for its
 * pattern, and what covers that side is BEHAVIOUR, in
 * `tests/laneLifecycle.script.test.ts`, which asserts the script refuses
 * `create -sales`. The sentence here used to claim the pair failed together,
 * which would have let the script's regex widen in silence.
 *
 * IT MOVED HERE FROM `AddAgentDialog` when the launch line became the thing that
 * names a lane: it is now the test a stored LINE has to pass before this app
 * will interpolate its target into a remote command, which is a rule about lines
 * and not about a dialog's field. The dialog re-exports it, so every existing
 * importer is untouched.
 */
export const SAFE_LANE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

/** What a launch line is, once read. */
export type LaunchTarget =
  /** Blank: the seat runs `online <its own workspace>`, the estate's default. */
  | { kind: 'default' }
  /** The estate verb with its target, which is the alias a host will resolve. */
  | { kind: 'online'; name: string }
  /** Anything else. It runs EXACTLY as typed and moves no workspace. */
  | { kind: 'free'; line: string };

/**
 * Read a launch line.
 *
 * A line is the ONLINE VERB when, after trimming, it is exactly two
 * whitespace-separated words, the first is `online` in lower case (the spelling
 * `dmux_pty::default_launch` writes), and the second passes
 * {@link SAFE_LANE_NAME}. Everything else is FREE TEXT and is honoured exactly
 * as it is today: it runs as typed on the lane host and the seat's workspace
 * does not move.
 *
 * WHY THE SHAPE IS THE TEST AND NOT A PREFIX MATCH. `online ops --resume` is a
 * line whose target this cannot honestly claim to know; a prefix test would file
 * it as `online ops` and re-point the seat on the strength of a flag it ignored.
 * Refusing to classify is free and guessing costs a workspace. The same reading
 * covers `online` alone (the estate's interactive "pick the one waiting session"
 * form, which DMUX must not guess at), `online --list`, `ONLINE ops`, a
 * different verb entirely, and a target carrying a character this app will not
 * interpolate into a remote command.
 */
export function readLaunchTarget(line: string): LaunchTarget {
  const trimmed = line.trim();
  if (!trimmed) return { kind: 'default' };
  const words = trimmed.split(/\s+/);
  if (words.length === 2 && words[0] === 'online' && SAFE_LANE_NAME.test(words[1])) {
    return { kind: 'online', name: words[1] };
  }
  return { kind: 'free', line: trimmed };
}

/**
 * ONE SPELLING FOR ONE COMMAND. `online   ops`, `online ops` and ` online ops `
 * are the same command on the lane host, so every place that asks "is this the
 * line the seat already runs" compares THIS and never the raw string. The two
 * askers are `decideTarget`'s `stays` (does this save create anything) and
 * `seatVerbs.settleBoot` (does this save re-boot the pane), and 2026-08-17 round
 * 5 broke both by comparing a raw stored line against a spelled one: a stored
 * `online   ops` never read as unchanged, so a display-name edit created a lane
 * and a blind-host save blanked a working pane. A free-text line canonicalises
 * to its trimmed self, because free text runs exactly as typed.
 */
export function canonicalLine(line: string): string {
  const read = readLaunchTarget(line);
  return read.kind === 'online' ? `online ${read.name}` : read.kind === 'free' ? read.line : '';
}

/** What a settled line means for the seat. */
export type Settled =
  /** The line names a session that EXISTS. Adopt it: the workspace becomes this
   *  and the seat's origin stays adopted, because DMUX did not make this lane. */
  | { kind: 'attach'; workspace: string; matched: 'exact' | 'substring' }
  /** The line names nothing on that host. Create it under the EXACT typed name. */
  | { kind: 'create'; name: string }
  /** The line hands the seat no lane, AND it is the line the seat is already
   *  running, so nothing is created and the seat STAYS where it is.
   *
   *  14.15.2 is the rule: probes repaint, HANDS ACT, so a create fires only when
   *  the line the operator submitted is a different command from the one the seat
   *  runs today. This is that rule expressed as a settlement rather than as a
   *  gate `saveSeat` keeps to itself, which is what let the panel promise WILL
   *  CREATE over a save that created nothing (round 5, 2026-08-17).
   *
   *  `because` SPLITS THE TWO, exactly as it does for `keep`, because the two are
   *  different things to say. `none` is a host that answered and matched nothing:
   *  the lane is GONE and this save will not rebuild it. `blind` is a host that
   *  did not answer at all: the lane may be alive or dead and DMUX does not know,
   *  and all that can honestly be promised is that this save creates nothing. */
  | { kind: 'stays'; name: string; because: 'none' | 'blind' }
  /** Free text or the default line. Nothing is resolved and nothing moves.
   *
   *  `because` SPLITS THE TWO, and the readout is why it has to. They settle
   *  identically - no ssh, no move - but they are different things to say to an
   *  operator: a free-text line runs exactly as typed, and a BLANK line runs the
   *  seat's default, `online <workspace>`. 14.10 gives "RUNS AS TYPED" to the
   *  first only, and without this field a seat with an empty field was told it
   *  runs as typed while nothing was typed. */
  | { kind: 'keep'; because: 'free' | 'default' }
  /** The host did not answer, or has not been asked yet. The create path is
   *  still lawful from here (§5.1 forbids disabling creation for blindness) and
   *  the create receipt answers what the resolve could not: `done` made it,
   *  `existed: true` adopts it. A host that ANSWERED and refused is not this: it
   *  is `blocked`, because a script that does not understand the verb is a fact
   *  and not a silence. */
  | { kind: 'unknown'; name: string; detail: string }
   
  | { kind: 'blocked'; state: string };



export function decideTarget(
  target: LaunchTarget,
  resolution: LaneResolution | null,
  estate: { projects: Project[]; exceptSeatId?: string; runs?: string },
): Settled {
  /* FREE TEXT AND THE DEFAULT LINE NAME NO LANE, so nothing is resolved and
   * nothing moves. This is the carve-out §14.4 states, and it is first because
   * it is the only branch that must never spend an ssh. */
  if (target.kind !== 'online') {
    return { kind: 'keep', because: target.kind === 'free' ? 'free' : 'default' };
  }
  /* WHICH NAME WOULD THIS SEAT END ON, asked once, of every branch that can end
   * on one.
   *
   * MAPPING IS ONE SEAT PER WORKSPACE and it is not a fact about how the name
   * was reached. This used to be asked only inside the RESOLVED arm, so the same
   * name gave opposite answers depending on whether a session happened to be
   * alive: a seat mapped to a lane that had DIED could be taken by another seat's
   * line (the resolve answers `none`, so the create arm ran and stamped a created
   * origin over it), and a blind host reached the same place through the
   * unknown arm. Two seats on one workspace, with the newer one holding destroy
   * rights over the lane the older one draws. `AddAgentDialog.create` has always
   * asked this unconditionally; there were two create paths disagreeing. */
  const clash = (name: string): Settled | null => {
    const said = mappingConflict(estate.projects, name, estate.exceptSeatId);
    return said ? { kind: 'blocked', state: said } : null;
  };
  /* AND NEITHER IS A CREATE WHEN NOBODY TYPED ONE. 14.15.2's rule, asked here
   * rather than in `saveSeat`, so the readout and the act cannot differ.
   *
   * THE COMPARISON IS THE CANONICAL SPELLING ON BOTH SIDES, through
   * {@link canonicalLine}. `online   ops` and `online ops` are one command.
   * HISTORICAL, round 5 of 2026-08-17: this compared `runs` RAW against a
   * spelling built from the parsed name, on the reasoning that `launchLine`
   * trims. It trims the ENDS and leaves the interior, so a stored `online   ops`
   * never read as unchanged, a display-name edit settled as a create, and a
   * blind-host save re-booted a working pane. Measured through the real dialog
   * and the real `saveSeat` (the round 5 verify lens's B-chain), fixed the same
   * hour by canonicalising both sides.
   *
   * ORDER: `clash` still comes FIRST everywhere it did. A name another seat holds
   * refuses the whole save in `saveSeat` whether or not a create was ever going to
   * fire, so a readout that answered `stays` there would be promising a save that
   * is about to be refused. */
  const stays = (name: string, because: 'none' | 'blind'): Settled | null =>
    estate.runs !== undefined && canonicalLine(estate.runs) === `online ${name}`
      ? { kind: 'stays', name, because }
      : null;
  if (!resolution) {
    return clash(target.name)
      ?? stays(target.name, 'blind')
      ?? { kind: 'unknown', name: target.name, detail: 'the host has not answered yet' };
  }
  if (resolution.kind === 'transportMissing') {
    return clash(target.name) ?? stays(target.name, 'blind') ?? {
      kind: 'unknown',
      name: target.name,
      detail: 'ssh is not installed on this Mac, so the lane host could not be reached',
    };
  }
  if (resolution.kind === 'refused') {
    

    if (resolution.answered) {
      return { kind: 'blocked', state: `${resolution.detail} · THE HOST ANSWERED, SO NOTHING IS CREATED` };
    }
    return clash(target.name)
      ?? stays(target.name, 'blind')
      ?? { kind: 'unknown', name: target.name, detail: resolution.detail };
  }
  if (resolution.how === 'several') {
    /* AMBIGUOUS IS ITS OWN ANSWER AND NOTHING IS CREATED ON IT. `online` picks
     * nothing here either; what DMUX adds is the list, because the operator can
     * only act by typing one of these names. */
    return { kind: 'blocked', state: `MATCHES SEVERAL: ${resolution.candidates.join(', ')}` };
  }
  if (resolution.resolved) {
    return clash(resolution.resolved) ?? {
      kind: 'attach',
      workspace: resolution.resolved,
      matched: resolution.how === 'exact' ? 'exact' : 'substring',
    };
  }
  

  if (SAFE_LANE_NAME.test(target.name)) {
    return clash(target.name)
      ?? stays(target.name, 'none')
      ?? { kind: 'create', name: target.name };
  }
  /* UNREACHABLE THROUGH {@link readLaunchTarget}, which applies the same regex
   * before it will call a line the online verb at all. Kept because the input
   * here is a TYPE and not a promise about its producer, and because the two
   * rules must not be allowed to drift apart silently: if the classifier ever
   * loosens, this is what refuses rather than a create going out with a name
   * the script would reject. The wording is AddAgentDialog's own. */
  return {
    kind: 'blocked',
    state: `${target.name} is not a name the estate will create · letters, digits, dash and underscore, starting with a letter or digit, up to 40`,
  };
}



export function launchReadout(
  settled: Settled,
  ctx: {
    /** The alias as typed, so a SUBSTRING match can show what was matched. */
    typed?: string;
    /** The workspace the seat holds now, for the free-text case. */
    workspace?: string;
    /** The project's host, blank for the workspace server. */
    host: string;
    /** A resolve is in flight for this line right now. */
    asking?: boolean;
  },
): string {
  const where = ctx.host || 'the workspace server';
  if (settled.kind === 'keep') {
    /* A BLANK LINE IS NOT A TYPED ONE, and saying so is the whole of this
     * branch's split. `decideTarget` answers `keep` for both the free-text case
     * and the DEFAULT, because neither moves a workspace, but 14.10 gives
     * "RUNS AS TYPED" to free text only: a seat with no line of its own was
     * being told it runs as typed while its own field sat empty and its aside
     * read `default`. The default IS `online <workspace>`, so it names a lane
     * and the sentence says which. */
    if (settled.because === 'default') {
      return ctx.workspace
        ? `RUNS THE DEFAULT · ONLINE ${ctx.workspace}`
        : 'RUNS THE DEFAULT';
    }
    return ctx.workspace
      ? `RUNS AS TYPED · WORKSPACE ${ctx.workspace}`
      : 'RUNS AS TYPED · NAMES NO LANE';
  }
  if (settled.kind === 'attach') {
    

    return settled.matched === 'substring' && ctx.typed && ctx.typed !== settled.workspace
      ? `WILL ATTACH ${settled.workspace} · MATCHED ${ctx.typed}`
      : `WILL ATTACH ${settled.workspace}`;
  }
  if (settled.kind === 'create') return `WILL CREATE ${settled.name}`;
  if (settled.kind === 'stays') {
    /* THE STATE A SAVE THAT ACTS ON NOTHING IS OWED (round 5, 2026-08-17). This
     * settlement used to be `create` or `unknown`, so the panel drew WILL CREATE
     * over a save that created nothing and closed on `{ ok: true }`. What it says
     * now is the seat's OWN state and it names the two halves separately: the
     * lane, and what this button will do about it.
     *
     * THE BLIND HALF KEEPS THE ASKING BRANCH BELOW IT, because a resolve still in
     * the air is not a host that failed to answer, and telling an operator
     * mid-flight that nothing will be created is a readout about a question DMUX
     * has not had back yet.
     *
     * IT NAMES NO BUTTON. Which repair a dead lane is offered, BRING UP or
     * RECREATE, is `seatStage.repairs`' answer off the seat's facts, and some
     * seats are offered neither; this function is pure and holds no facts, so it
     * points at the surface that decides rather than promising a control. */
    if (settled.because === 'blind') {
      return ctx.asking
        ? `ASKING ${where}`
        : `${where} DID NOT ANSWER · THIS SAVE WILL NOT CREATE ${settled.name}`;
    }
    return `LANE GONE · THIS SAVE WILL NOT REBUILD ${settled.name} · THE SEAT PANEL REPAIRS A DEAD LANE`;
  }
  if (settled.kind === 'blocked') return settled.state;
  return ctx.asking
    ? `ASKING ${where}`
    : `${where} DID NOT ANSWER · WILL ATTACH OR CREATE ${settled.name}`;
}
