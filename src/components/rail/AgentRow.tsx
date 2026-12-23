


import { memo, useCallback, useReducer, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { Agent, AgentStatus, Project } from '../../types/estate';
import { agentAccount, agentAsking } from '../../lib/attention';
import { useStore } from '../../store/useStore';
import { openLaneInboxDoor } from '../../lib/inboxDoor';
import { withThe } from '../../lib/theWord';
import type { Presence } from '../../lib/presence';
import SetGlyph from '../avatar/SetGlyph';
import { OneDot, OneFaultHold, OpenDot, OPEN_WORK_SAID, ProjectMark, RailFace, MARK_HEAD_PX, useProjectHasLogo } from './RailMarks';
import {
  laneInboxInView, laneInboxOpen, POINTER_AT_REST, rowPointed, rowPointer,
} from '../AnswersBadge';
import RowRename from './RowRename';
import PassBox from './PassBox';
import { usePassRow } from '../../lib/notePass';
import FaultMark from '../FaultMark';
import MovingEdge from './MovingEdge';
import css from './AgentRow.module.css';
import moduleCss from './ProjectModule.module.css';
import { useTip } from '../../lib/tips';
import type { LaneAddress } from '../../lib/laneMap';
import { isPublicEdition } from '../../lib/edition';
import { laneWaitLine, seatWait } from '../../lib/waitingOnLane';
import { seatReading } from '../../lib/seatReading';
import { plusKeys } from './addLane';
import { useAgentStartWord } from '../onboarding/agent/startWord';
import { useLaneNames } from '../../lib/laneNames';
import { projectKind } from '../../lib/projectKind';
import { railState, type RailState } from './railState';
import { ONE_DOT_SAID, bothMark, oneDot, oneDotSaid } from './oneDot';
import { accountTroubleSaid } from '../../lib/accountTrouble';
import { drawsOpenDot, oneMark, useSeatOpenWork } from './openWork';
import { useLaneProto } from '../../lib/laneProto';
import ProtoIcon from './ProtoIcon';
import { nextLaneFold } from './laneFold';
import { laneAddressKey } from '../../lib/laneMap';
import { quietEndWords, quietKeyIsQuiet, quietZoneWord } from '../../lib/laneQuiet';
import { QuietMark, useProjectQuietUntil } from './ProjectQuietMark';

/** The plus on a row that stands for a whole project, made once so a row that draws again does not draw it again. */
const ADD_GLYPH = <SetGlyph name="ctl-add" size={14} />;

/**
 * THE WORDS A ROW SPEAKS FOR ITS STATE (RULED.md item 5, the lane's words, 11 Oct 2026): a row draws no state word; its
 * spoken label is the lane's name, then one of these; a quiet row says its name only.
 */
export const RAIL_STATE_SAID: Readonly<Record<RailState, string | null>> = Object.freeze({
  fault: 'has a fault',
  needs: 'needs you',
  inbox: 'inbox open',
  working: 'working',
  waiting: 'waiting',
  quiet: null,
});

/** The title a seat is given when nobody typed one. Written, not changed, by
 *  AddAgentDialog, lib/addAgentStart and lib/hubHold; a test pins all three to
 *  this same spelling so the row below and the writers cannot drift apart. */
export const DEFAULT_SEAT_TITLE = 'Untitled seat';



export function drawsSeatTitle(title: string): boolean {
  return title.trim().toLowerCase() !== DEFAULT_SEAT_TITLE.toLowerCase();
}



export type SeatBelow = {
  kind: 'working';
  n: number;
  codex?: number;
  /** The part of `n` that is declared jobs, said as `1 job running`, never as a
   *  Codex agent or a sub-agent. Absent means none. */
  jobs?: number;
  /** The part of `n` that is the lane's own long jobs (lib/laneJobs), said as `1 background job
   *  running`. Absent means none. */
  running?: number;
  /** How many of the SUB-AGENT part of `n` the lane could not vouch for, the
   *  chip's own NOT PROVEN figure. Absent and zero both mean nothing to
   *  qualify. See {@link slotSaid}. */
  unproven?: number;
  

  proven?: number;
};

/** The slot's word for each activity state, the page's own: the waiting row's
 *  label reads "waiting on you" on the board, the rest carry the bare word. */
export const SLOT_WORD: Record<AgentStatus, string> = {
  working: 'working',
  waiting: 'waiting on you',
  idle: 'idle',
  blocked: 'blocked',
  offline: 'offline',
};




interface Props {
  agent: Agent;
  address: LaneAddress;
  active: boolean;
  compact: boolean;
  /** Whether this seat's LANE is there, on this seat's own host. Optional so a
   *  surface with no probe wired reads exactly as it did before; absent means
   *  the row keeps drawing activity, which is what it always drew. */
  presence?: Presence;
  /**
   * The one word the CREATE receipt left on this seat, when its lane came up
   * without both registry rows: UNKNOWN, UNPROTECTED, UNREGISTERED, UNDECLARED.
   * Null and absent both mean nothing to say - a seat DMUX did not create this
   * run has no receipt, and a lane that registered cleanly has nothing to report.
   *
   * NOT a presence claim and it must never be read as one. It says what the
   * estate managed at BIRTH; whether the session is there right now is the
   * presence axis, which is proven separately and drawn by the dot.
   *
   * NOT DRAWN ON THE LEFT SIDE since option A (11 Oct 2026): a row holds its face, its name and one state. The
   * receipt keeps the word; the row no longer shows it.
   */
  birthMark?: string | null;
  /** The script's own wording for the registry it could not write, for the
   *  title. The purge law leaves a rail row no sentence slot. */
  birthNote?: string;
  

  below?: SeatBelow | null;
  

  waitLane?: string | null;
  /**
   * The same wait as the lane wrote it ("starling"), for the machine hook `data-wait-on`, which keeps the
   * address while the words read the name (the locked lane names, 11 Oct 2026: NAMES-CONTRACT.md section 5). Absent,
   * the hook reads the shown name, as it did before. Since option A the hook stands on the state slot.
   */
  waitAddress?: string | null;
  onSelect: () => void;
  

  onMenu?: (e: MouseEvent) => void;
  

  single?: Project | null;
  /** Which name the open rename field types over on a single project row: the project's or the lane's. */
  renameKind?: 'agent' | 'project';
  /** A few quiet words after the name in place of the title, such as the project a hidden lane belongs to. Not drawn on
   *  the left side since option A (a row holds three things); kept so a caller that hands it compiles unchanged. */
  role?: string | null;
  

  origin?: string | null;
  /** On a row that stands for a whole project: the project's id, so the row answers to its head's name in the DOM
   *  (`data-project-head`) as the head did, and the head's host fault mark and quiet failed reading, drawn here. */
  projectHead?: string;
  hostFault?: string | null;
  hostBlind?: boolean;
  hostBlindLabel?: string;
  onEditHost?: () => void;
   
  onAddLane?: () => void;
  /**
   * THIS LANE IS ON THE NEEDS YOU LIST (a pane ask, or a note in its inbox that needs more than a read; rail/needsYouRows.ts),
   * so its own row wears the gold dot as chat frame 1b draws The Steward's and Westbrook Wines' rows (passed 04:15Z on
   * 9 Oct 2026), and the head's gold count has a row to point at. Absent: the pane ask alone decides, as before.
   */
  needsYou?: boolean;
  /**
   * WHAT IS FOR HIM IN THIS LANE (rail/railNotes.ts): how many notes, and whether one is a question (`noteQuestion`).
   * Any of them turns the row's one dot gold (rail/oneDot.ts; his pick of 13 Oct 2026); no number is drawn. A row that
   * needs him with none counted is gold too, so a need is never hidden. Absent or zero: nothing for him.
   */
  noteCount?: number;
  noteQuestion?: boolean;
  /**
   * A NOTE HE OPENED AND LEFT UNTICKED in this lane (rail/railNotes.ts `useRailOpenNotes`): one of the cases of his open
   * work, beside the lane's draft, its stage and its open inbox, which the row reads itself (rail/openWork.ts). Absent:
   * none.
   */
  openNote?: boolean;
  addLaneLabel?: string;
  /** This seat's name is being typed over right now, in place of its label. */
  renaming?: boolean;
  /** Commit the open rename, with the new name. */
  onRenameSubmit?: (name: string) => void;
  /** Put the field away without renaming anything. */
  onRenameCancel?: () => void;
}

function AgentRowBody({
  agent, address, active, compact, presence, below, waitLane, waitAddress,
  onSelect, onMenu, renaming, onRenameSubmit, onRenameCancel, single, renameKind, onAddLane, addLaneLabel,
  projectHead, hostFault, hostBlind, hostBlindLabel, onEditHost, needsYou, noteCount, noteQuestion, openNote, origin,
}: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  /* THE LOCKED NAME of this lane (the estate's table of lane names), by its address and its host. */
  const namer = useLaneNames();
  const locked = namer.locked(agent.workspace, address.host);
  

  const laneName = locked === null ? namer.name(agent.workspace, agent.name, address.host) : locked.name;
  const rowName = single ? single.name : laneName;
  const laneTip = single && laneName.trim().toLowerCase() !== single.name.trim().toLowerCase() ? laneName : null;
  /* YOURS OR A CLIENT'S, on a row that stands for a whole project (lib/projectKind: stored, then the seed, then a
   * client). It chooses the row's face: his own project's mark, a client's logo when the project has one, else the
   * client's lane face. */
  const kind = single ? projectKind(single, namer.projectKinds()) : null;
  const singleLogo = useProjectHasLogo(single);
  /* The indexed reading folds pane scans and lane markers before rows repaint. */
  useStore((st) => st.attentionVersion);
  const startWord = useAgentStartWord(agent.id);
  const asking = agentAsking(agent.id);
  /* ACCOUNT TROUBLE (lib/accountTrouble, ask 7e7c2e): the usage limit chooser, a spent account or a lapsed sign in. Never
   * part of `asking`, so it draws no yellow; the one dot below draws it red and the slot says it in words. */
  const account = agentAccount(agent.id);
  

  const [pointer, sayPointer] = useReducer(rowPointer, POINTER_AT_REST);
  const pointed = rowPointed(pointer);
  /* THE CLOSE, BY ANY DOOR: this lane's inbox stops being open, or stops being
   * in front of him. Two bits, so the row repaints only when one flips. The
   * edge is read while rendering, so the commit that takes the inbox away
   * takes the slot's clay tray with it and no frame draws the tray over a shut inbox. */
  const inbox = useStore((s) => (laneInboxOpen(s, address, agent.id) ? 1 : 0)
    | (laneInboxInView(s, address) ? 2 : 0));
  const [inboxWas, setInboxWas] = useState(inbox);
  if (inboxWas !== inbox) {
    setInboxWas(inbox);
    if ((inboxWas & ~inbox) !== 0) sayPointer({ kind: 'inboxClosed' });
  }
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    sayPointer({
      kind: 'focus',
      fromOutside: !e.currentTarget.contains(e.relatedTarget),
      keyboard: focusFromKeyboard(e.target),
    });
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    sayPointer({ kind: 'blur', leavesRow: !e.currentTarget.contains(e.relatedTarget) });
  };
  

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  };

  /* PRESENCE SITS UNDER ACTIVITY, so the row shows one or the other and never
   * both. `working` on a seat whose session is proven gone is the app asserting
   * a fact it cannot prove; activity readings only mean anything inside PRESENT,
   * because they come from a PTY that is attached to something. */
  /* The rule's own presence test (lib/seatReading `presentForReading`), spelled inline so the
   * presence branch below keeps its narrowed type. */
  const present = presence === undefined || presence === 'PRESENT';
  

  const shown = seatReading(agent.status, { asking, present, provenWork: below?.proven ?? 0 });
  

  const laneWait = present && waitLane != null && waitLane !== ''
    && seatWait(shown, asking, true) === 'lane'
    ? waitLane
    : null;
  const onLane = laneWait !== null;

  /* THE ONE STATE (rail/railState.ts, the one ladder; left side option A, 11 Oct 2026): a fault the row would mark,
   * then what needs him, then his own open inbox, then work, then a wait; else quiet, and a quiet row draws nothing.
   * Working and waiting are activity, so they are read inside PRESENT alone. A fault is the host field the core
   * refuses or the host that did not answer: the marks this row drew beside its name before. */
  const hostRefused = typeof hostFault === 'string' && hostFault !== '';
  const state = railState({
    fault: hostRefused || hostBlind === true,
    /* ONE LIST BEHIND EVERY MARK (ask 0137f9, 12 Nov 2026): a need is a row of the inbox's waiting list for this lane,
     * a question asked in its chat included (lib/inboxChatAsks); the pane's flash alone no longer lights it. */
    needs: needsYou === true,
    inboxOpen: (inbox & 1) !== 0,
    working: present && shown === 'working',
    waiting: present && (shown === 'waiting' || onLane),
  });
  

  const needsNow = needsYou === true;
  const noteN = Math.max(noteCount ?? 0, needsNow ? 1 : 0);
  const noteAsks = needsNow || noteQuestion === true;
  /* A LANE FOLDS ONCE EVERY NOTE IS READ AND HE HAS LEFT IT (rail/laneFold.ts; ask dc11c4): the row draws in its compact
   * form until a note comes in or he opens it again. Decided while rendering, as the inbox close edge above is. */
  const [fold, setFold] = useState({ folded: false, active, notes: noteN });
  if (fold.active !== active || fold.notes !== noteN) {
    setFold({
      folded: nextLaneFold(fold.folded, { active: fold.active, notes: fold.notes }, { active, notes: noteN }),
      active,
      notes: noteN,
    });
  }
  const laneFolded = fold.folded;
  

  /* THE ROW'S WORK READING, ONE VALUE: the one rule reads it, and the both mark below reads the very same value. */
  const workingNow = present && shown === 'working';
  const reading = oneDot({
    fault: hostRefused || hostBlind === true,
    account: account !== null,
    question: noteN > 0 && noteAsks,
    read: noteN > 0,
    working: workingNow,
  });
  

  const openHere = useSeatOpenWork(agent.id, address, openNote === true, active);
  

  const drawn = oneMark(reading, drawsOpenDot(openHere, active));
  const tone = drawn.dot;
  const openDot = drawn.open;
  

  const both = bothMark(tone, workingNow);
  /* The row says what its mark means, so a gold dot for a note to read is spoken too; with no mark it keeps the
   * ladder's own word (an open inbox, a wait) or its name alone. It reads the one rule's tone, not the drawn one, so a
   * lane whose ring gave way to the Dot still says "working" in words. The both mark says both, gold words first. */
  /* A RED DOT SAYS ITS ACCOUNT'S TROUBLE WORD FOR WORD, and a lane that also has a question or a note for him says that
   * too, so the tip names both (ask 7e7c2e). */
  const said = reading === 'account' && account !== null
    ? accountTroubleSaid(account, noteN > 0 ? (noteAsks ? 'question' : 'read') : null)
    : reading !== null ? oneDotSaid(reading, both) : noteN > 0 ? ONE_DOT_SAID.read : RAIL_STATE_SAID[state];
  

  /* (c) The door is asked about this lane's pages only while its row is in view (lib/laneProto). */
  const rowRef = useRef<HTMLDivElement>(null);
  /* A note held over this row lights it, and a note dropped on it opens its box (lib/notePass). */
  const pass = usePassRow(agent.id);
  const laneProto = useLaneProto(address, rowRef);
  /* THE QUIET MARK (pitch 89): while this lane is quiet for an hour (lib/laneQuiet) its row wears a small mark with the
   * time the hour ends, in his zone. Read against the snooze clock, which the store moves when the hour ends. */
  const quietUntil = useStore((st) => {
    const key = laneAddressKey(address);
    return quietKeyIsQuiet(st.lanesQuiet, key, st.snoozeClock) ? st.lanesQuiet[key].until : null;
  });
  const quietWords = quietUntil === null ? null : quietEndWords(quietUntil, quietZoneWord(new Date(quietUntil)));
  /* A ONE LANE PROJECT'S QUIET UNTIL MORNING (ask cea239, lib/projectQuiet): this row is the project's head, so it wears
   * the project's moon, as a head does. */
  const projectQuietUntil = useProjectQuietUntil(single ? single.id : null);
  const proto = laneProto !== null && agent.runtime === 'Claude Code' && presence !== 'ABSENT' && !renaming ? laneProto : null;
  /* THE ROW'S SPOKEN LABEL (RULED.md item 5): the lane's name, then what its dot says, else its one state word; a
   * quiet row says its name only. The row draws no state word. The open Dot is spoken last, when it shows. */
  /* A pinned row says its project after its name, as it draws it. */
  const namedAs = origin != null && origin !== '' ? `${rowName}, ${origin}` : rowName;
  const rowLabel = (said === null ? namedAs : `${namedAs}, ${said}`) + (openDot ? `, ${OPEN_WORK_SAID}` : '');
  /* WHO IT WAITS ON, for the ring's tip and its spoken label: the words the second line said before, built the same
   * way (the rail turns the address into the locked name, `laneWaitLine` says it). */
  const waitWords = state === 'waiting' && laneWait !== null ? laneWaitLine(laneWait) : null;
  /* What the slot says, when it says anything: who it waits on, else its state's word. A quiet slot is empty and says
   * nothing; a fault slot holds the fault mark, which speaks for itself and keeps its press. */
  /* A RED DOT ALWAYS SPEAKS (ask 7e7c2e): a lane held up by its account and nothing else is quiet on the ladder, and its
   * red dot still says its trouble word for word, as its tip and its spoken label, ahead of who the lane waits on. */
  const slotWords = tone === 'account' ? said
    : state === 'quiet' || state === 'fault' || tone === 'fault' ? null : waitWords ?? said;
  const slotTip = tone === 'account' ? slotWords : waitWords;
  const ring = present && below && below.n > 0 ? below : null;
  /* THE SLOT HOLDS THE ROW'S ONE DOT, 5 px, still (his pick of 13 Oct 2026): the fault colour for a fault, gold for
   * what is for him, clay for work, by the one rule above. Waiting, quiet and an open inbox draw nothing. The ladder
   * still names the one state: the slot keeps `data-rail-state`, its spoken word and, on a wait, the tip that says who.
   * A lane not proven present reads quiet and draws nothing for work: a gone lane's row keeps its dimmed face (`.gone`)
   * and its `data-presence`.
   *
   * THE FAULT IS THE SAME SMALL DOT in the fault mark's own colour, and it keeps the mark's press, its tip and its
   * sentence (FaultMark's `dot`); a host that did not answer keeps its quiet grey, at the dot's size. */
  const faultMark = (): JSX.Element => (
    hostRefused ? (
      <FaultMark reason={hostFault ?? ''} onPress={onEditHost} stopPress tip={tip} where="host" dot />
    ) : (
      <span
        className={moduleCss.blind}
        data-host-presence-failed=""
        role="img"
        aria-label={hostBlindLabel}
        data-tip={tip(hostBlindLabel)}
      >
        <span className={`${moduleCss.blindDot} ${moduleCss.blindDotOne}`} aria-hidden="true" />
      </span>
    )
  );
  /* THE ONE RULE FOR WORK ON A ROW (lib/seatReading, 4 Oct 2026): the pane's own word, or work proven to run under the
   * seat. A desk round, a declared job or a sub-agent nothing proved leaves the seat on its own word, as before. */
  const mark = tone === null ? null
    : tone === 'fault' ? <OneFaultHold>{faultMark()}</OneFaultHold>
      

      : <OneDot tone={tone} slot motion="row" waiting={tone === 'account' && noteN > 0} working={workingNow} />;

  

  const goldPress = !renaming && (tone === 'question' || tone === 'read')
    ? {
        role: 'button' as const,
        tabIndex: 0,
        'data-gold-door': '',
        style: { cursor: 'pointer' },
        onClick: (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); openLaneInboxDoor(address, withThe(address.lane)); },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          openLaneInboxDoor(address, withThe(address.lane));
        },
      }
    : {};

  /* A GONE SEAT IS DIMMED, NOT HIDDEN, and its identity stays lit. Who the seat
   * is has not changed - the name, the face and the title are the operator's
   * configuration and they are still true. Only its lane is missing. A blind row
   * is NOT dimmed: nothing about it is known to be wrong. */
  const cls = [
    css.row,
    active ? css.active : '',
    compact || laneFolded ? css.compact : '',
    presence === 'ABSENT' ? css.gone : '',
    /* THE ROW WEARS IT TOO, not only the dot: a 7px mark in a background row
     * is precisely what went invisible. The compact row wears it identically,
     * because compact is a SIZE and not a quieter state. */
    asking ? css.rowAsking : '',
    noteN > 0 ? css.rowNoted : '',
    

    single ? css.projectRow : '',
  ].join(' ');
  /* AND ITS NAME IS DRAWN BY THE HEAD'S OWN RULE: the class a project head puts on its name (ProjectModule.module.css
   * `.name`), in place of a lane row's, so the size, the weight and the tracking are the head's by construction and no
   * value is written twice. A lane row's name rules (the lighter weight, the step up beside a number) do not reach it. */
  const nameClass = single ? `${moduleCss.name} ${css.projectName}` : css.name;
  const fieldClass = single ? `${moduleCss.name} ${moduleCss.nameField}` : `${css.name} ${css.nameField}`;

  return (
    <>
    <div
      ref={rowRef}
      className={cls}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      aria-label={rowLabel}
      data-presence={presence}
      data-agent-row={agent.id}
      {...(pass.lit ? { 'data-pass-lit': '' } : {})}
      {...(laneFolded ? { 'data-lane-folded': 'true' } : {})}
      {...(projectHead ? { 'data-project-head': projectHead, 'data-single-row': '' } : {})}
      {...(laneTip !== null ? { 'data-tip': tip(laneTip), 'data-lane-name': laneTip } : {})}
      {...(kind ? { 'data-project-kind': kind } : {})}
      {...(asking ? { 'data-row-asking': 'true' } : {})}
      {...(pointed ? { 'data-row-pointed': '' } : {})}
      {...(tone !== null ? { 'data-one-dot-tone': tone } : {})}
      {...(proto !== null ? { 'data-row-proto': '' } : {})}
      onClick={renaming ? undefined : onSelect}
      onKeyDown={onKeyDown}
      onMouseEnter={() => sayPointer({ kind: 'enter' })}
      onMouseLeave={() => sayPointer({ kind: 'leave' })}
      onFocus={onFocus}
      onBlur={onBlur}
      /* THE RIGHT CLICK. `preventDefault` lives in the rail beside the open, so
         a press the rail refuses (a dialog is holding the app) still gets the
         platform's own menu rather than nothing at all. */
      onContextMenu={onMenu}
    >
      {
}
      {single && (kind === 'own' || singleLogo)
        ? <ProjectMark project={single} size={MARK_HEAD_PX} />
        : <RailFace agentId={agent.id} />}
      <div className={css.text}>
        {
}
        {renaming ? (
          <RowRename
            id={single && renameKind === 'project' ? single.id : agent.id}
            value={single && renameKind === 'project' ? single.name : (locked !== null ? locked.name : agent.name)}
            className={fieldClass}
            what={single && renameKind === 'project' ? `project ${single.name}` : `agent ${agent.name}`}
            onCommit={(name) => onRenameSubmit?.(name)}
            onCancel={() => onRenameCancel?.()}
          />
        ) : (
          <span className={nameClass}>{rowName}</span>
        )}
        {
}
        {!renaming && openDot && <OpenDot place={single ? 'project' : 'row'} />}
        {/* A PINNED ROW'S PROJECT, quietly after the name (lib/railPins): the role's own quiet words, which always show. */}
        {!renaming && origin != null && origin !== '' && (
          <span className={`${css.title} ${css.role} ${css.origin}`} data-pinned-origin="">{origin}</span>
        )}
      </div>
      {/* THE QUIET PLUS on a row that stands for a whole project: shown on hover and on keyboard focus, like the plus on
          every project head (EstateRail `addLaneTo`). Its press is stopped so the row does not select, and it is a
          `role="button"` span, never a native button, so an accessibility press on the row chooses the lane (addLane `plusKeys`). */}
      {single && onAddLane && (
        <span
          role="button"
          tabIndex={0}
          className={css.addLane}
          data-add-lane={single.id}
          data-lane-add-plus={single.id}
          aria-label={addLaneLabel ?? `Add an agent to ${single.name}`}
          data-tip={tip(addLaneLabel ?? `Add an agent to ${single.name}`)}
          onClick={(e) => { e.stopPropagation(); onAddLane(); }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => plusKeys(e, onAddLane)}
        >
          {ADD_GLYPH}
        </span>
      )}
      {projectQuietUntil !== null && !renaming && <QuietMark until={projectQuietUntil} tip={tip} />}
      {quietWords !== null && !renaming && (
        <span
          className={`mono ${css.quietMark}`}
          data-lane-quiet={quietUntil}
          data-tip={tip(`Quiet until ${quietWords}`)}
          role="img"
          aria-label={`Quiet until ${quietWords}`}
        >
          {`Quiet ${quietWords}`}
        </span>
      )}
      {startWord !== null && isPublicEdition() && (
        <span className={`mono ${css.startWord}`} data-agent-start={startWord}>{startWord}</span>
      )}
      {/* THE PROTOTYPE'S ICON (components/rail/ProtoIcon), just before the state slot, so the slot keeps its x on every
          row. Keyed by the note, so a newer prototype comes up as the first one did. */}
      {proto !== null && <ProtoIcon key={proto.file} proto={proto} place="row" />}
      {/* THE ONE STATE SLOT, 18 px on both axes since the 2026-08-22 rail states polish and at the same x on every row,
          so the column cannot jump as a lane changes state. It carries the state (`data-rail-state`) and keeps its
          machine fields: `data-status-slot`, `data-needs-you`, `data-wait-on` and the count of what runs under the seat
          (`data-below`), which the slot no longer says in words. A quiet slot is empty and keeps its width. */}
      {present ? (
        <span
          className={css.slot}
          {...(slotWords !== null ? { role: 'img', 'aria-label': slotWords } : {})}
          {...(slotTip !== null ? { 'data-tip': tip(slotTip) } : {})}
          {...(account !== null ? { 'data-account-trouble': account } : {})}
          {...(laneWait !== null ? { 'data-wait-on': waitAddress ?? laneWait } : {})}
          data-status-slot={asking ? 'asking' : onLane ? 'waiting-on-lane' : shown}
          data-rail-state={state}
          {...(needsYou === true ? { 'data-needs-you': '' } : {})}
          {...(ring ? { 'data-below': `${ring.kind}:${ring.n}` } : {})}
          {...goldPress}
        >
          {mark}
        </span>
      ) : (
        <span
          className={css.slot}
          {...(slotWords !== null ? { role: 'img', 'aria-label': slotWords } : {})}
          {...(slotTip !== null ? { 'data-tip': tip(slotTip) } : {})}
          {...(account !== null ? { 'data-account-trouble': account } : {})}
          data-rail-state={state}
          {...(needsYou === true ? { 'data-needs-you': '' } : {})}
          {...goldPress}
        >
          {mark}
        </span>
      )}
      {
}
      {active && <MovingEdge />}
    </div>
    {/* PASS A NOTE ON (rail/PassBox): the one line box under this row, once a note is dropped on it. */}
    {pass.box !== null && <PassBox seat={agent.id} laneName={rowName} note={pass.box} />}
    </>
  );
}

/** Did this focus arrive by the keyboard? The browser's own reading
 *  (`:focus-visible`); an engine with no such reading counts every focus, which
 *  is the direction that leaves a keyboard user his tray. */
function focusFromKeyboard(target: Element): boolean {
  try {
    return target.matches(':focus-visible');
  } catch {
    return true;
  }
}

/* A LANE SWITCH REPAINTS TWO ROWS, NOT THE RAIL (perf round 1, 2026-09-24).
 *
 * The rail re-renders on every switch, and it hands each row a fresh address
 * object and fresh arrow functions, so before this every row, its face, its
 * glyph, its dot and its inbox mark re-rendered on every switch: measured at
 * 168 component renders for a nine seat rail, growing with every lane added.
 *
 * The row's own facts decide now. Its callbacks are forwarded through the latest
 * props, so the body keeps one stable function for each and never runs an old
 * one; the address compares by host and lane; everything else is compared as it
 * is. What the row reads from the store itself (the attention version)
 * still repaints it on its own, exactly as before.
 * tests/perfRenders.test.tsx pins the count. */
function sameRowProps(a: Props, b: Props): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Props>;
  for (const key of keys) {
    if (key === 'address') {
      if (a.address.host !== b.address.host || a.address.lane !== b.address.lane) return false;
    } else if (!Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

const MemoRow = memo(AgentRowBody, sameRowProps);

export default function AgentRow(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const onSelect = useCallback(() => latest.current.onSelect(), []);
  const onMenu = useCallback((e: MouseEvent) => latest.current.onMenu?.(e), []);
  const onRenameSubmit = useCallback((name: string) => latest.current.onRenameSubmit?.(name), []);
  const onRenameCancel = useCallback(() => latest.current.onRenameCancel?.(), []);
  const onAddLane = useCallback(() => latest.current.onAddLane?.(), []);
  const onEditHost = useCallback(() => latest.current.onEditHost?.(), []);
  return (
    <MemoRow
      {...props}
      onSelect={onSelect}
      onMenu={props.onMenu ? onMenu : undefined}
      onRenameSubmit={props.onRenameSubmit ? onRenameSubmit : undefined}
      onRenameCancel={props.onRenameCancel ? onRenameCancel : undefined}
      onAddLane={props.onAddLane ? onAddLane : undefined}
      onEditHost={props.onEditHost ? onEditHost : undefined}
    />
  );
}
