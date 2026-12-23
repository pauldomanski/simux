/* A project card and the seats inside it.
 *
 * `open` comes from the operator's collapsed map in the rail, including during search.
 */

import { type KeyboardEvent, type MouseEvent } from 'react';
import type { Agent, Project } from '../../types/estate';
import type { ProjectSurfaceKind } from '../../types/surfaces';
import { hostKey, type Presence } from '../../lib/presence';
import { birthMark, type LaneBirth } from '../../lib/lanes';
import type { RowGrip } from './RowReorder';
import { hostRefusal, hostTarget } from '../../lib/lanes';
import SetGlyph from '../avatar/SetGlyph';
import { HEAD_OPEN_WORK_SAID, MARK_HEAD_PX, OneDot, OneFaultHold, OpenDot, ProjectMark } from './RailMarks';
import { oneMark, useHeadOpenWork } from './openWork';
import type { RailNote } from './railNotes';
import { HEAD_ACCOUNT_SAID, HEAD_ACCOUNT_WAITING_SAID, HEAD_FOR_HIM_SAID, bothMark, headBothSaid, headDot, headWorkingSaid } from './oneDot';
import { agentAccount, agentAsking } from '../../lib/attention';
import { presentForReading, seatReading } from '../../lib/seatReading';
import AgentRow, { type SeatBelow } from './AgentRow';
import StartRows from './StartRows';
import LaneAddField from './LaneAddField';
import RowRename from './RowRename';
import { useSeatReorder } from './SeatReorder';
import FaultMark from '../FaultMark';
import { openProjectChat, PROJECT_CHAT_WORDS, useHasProjectChat, useProjectChatOpen } from '../../lib/projectChat';
import { openProjectInbox } from '../../lib/inboxDoor';
import { openProjectChatAt } from '../../lib/hq';
import { resetHqTrail } from '../../lib/hqTrail';
import { useStore } from '../../store/useStore';
import css from './ProjectModule.module.css';
import { QuietMark, useProjectQuietUntil } from './ProjectQuietMark';
import { useTip } from '../../lib/tips';
import { useHeldFor } from '../../lib/heldFor';
import { useWorkspaceStanding } from '../../store/useChatStore';
import { ADD_AGENT_WORDS, addAgentSaid } from './addLane';
import { isAssistantLane } from '../../lib/assistantLane';

/* THE HEAD'S TWO GLYPHS, made once: the same element every render, so a head that draws again on a lane switch does
 * not draw its glyphs again (tests/perfRenders.test.tsx counts the renders a switch costs). */
const ADD_GLYPH = <SetGlyph name="ctl-add" size={14} />;
const FOLD_GLYPH = <SetGlyph name="ctl-fold" size={12} />;




/** THE CREW MARK: the page's own 12px robot beside the seat count. It replaced
 *  the 21px count disc in the 2026-08-22 rail states polish, so the head's
 *  number reads as "this many seats" without a second disc grammar beside the
 *  summons circle on the plate. Drawn, not typed, for the same audit reason as
 *  every other head mark. */

interface Props {
  project: Project;
  /** The seats to render, already filtered by the rail's search and, outside a search, by the lanes he uses. */
  agents: Agent[];
  /**
   * EVERY LIVE LANE OF THE PROJECT, drawn or not (slim line 2: "A project head's counts cover every lane in the
   * project, drawn or not"). The head's three counts read it, and a drag among the drawn rows is placed by it. Absent
   * means `agents`, which is every lane when nothing is hidden.
   */
  allAgents?: Agent[];
  /** The seats that need him now (the Needs you list): each row's `needsYou`. */
  needs?: ReadonlySet<string>;
  /**
   * WHAT IS FOR HIM IN EACH LANE, by agent id (rail/railNotes.ts): what turns each row's one dot gold, and the head's,
   * which reads every lane of the project, drawn or not (rail/oneDot.ts). Absent: nothing is for him anywhere.
   */
  notes?: Readonly<Record<string, RailNote>>;
  /** THIS PROJECT'S SHARE OF THE ONE WAITING LIST (lib/inboxShares; ask 0137f9, 12 Nov 2026): the head's number and its
   *  gold. Every row any agent or helper of the project filed counts here, a row from an agent put away included. Absent
   *  or null: nothing in this project counts. */
  inbox?: RailNote | null;
  /** THE SEATS WITH A NOTE HE OPENED AND LEFT UNTICKED (rail/railNotes.ts `useRailOpenNotes`), one case of his open
   *  work for the open Dot (rail/openWork.ts). Absent: none. */
  openNotes?: ReadonlySet<string>;
  /**
   * A ONE LANE PROJECT IS ITS ONE ROW (slim line 2: "A one lane project shows as its one row"). The module draws no
   * head; its one row wears the project's mark and name and carries the head's own acts: its menu, its drag grip, its
   * fault mark. Decided by the rail, never here.
   */
  single?: boolean;
  

  onAddLane?: () => void;
  open: boolean;
  /** True when this is the active project (its module wears a clay border). */
  active: boolean;
  activeAgentId: string;
  compact: boolean;
  /** This project's host did not answer. A HOST fact, drawn ONCE here rather
   *  than repeated on every row, because one thing went wrong and not one thing
   *  per seat. Unproven is not blind: a host nobody has asked yet has not
   *  failed to answer, and this stays false for it. */
  hostBlind?: boolean;
  /** Each seat's presence by agent id, for the rows. Absent leaves a row drawing
   *  activity, exactly as it did before there was a presence axis. */
  presence?: Record<string, Presence>;
  /** The create receipt each seat was born with, by agent id. Only a seat DMUX
   *  created THIS RUN has one; every other row gets nothing to say, which is the
   *  truth about a seat whose birth this app did not witness. */
  births?: Record<string, LaneBirth>;
  /**
   * What is running UNDER each seat, by agent id, for the orbit around its
   * activity dot. See AgentRow's {@link SeatBelow}: any positive running count
   * turns the standard orbit, and a seat with no entry draws no ring.
   */
  below?: Record<string, SeatBelow>;
  /**
   * The lane each seat waits on, by agent id, as its row draws it ("The
   * Lead"). A seat with no entry waits on no lane. See AgentRow's `waitLane`.
   */
  waits?: Record<string, string>;
  /** The same waits as each lane wrote them, for the row's machine hook. See AgentRow's `waitAddress`. */
  waitsWritten?: Record<string, string>;
  /**
   * Which surface is active FOR THIS PROJECT, or null when the active surface
   * belongs to another project. Per project on purpose: two projects'
   * browser chips can never both read pressed (rule 3).
   */
  activeSurface?: ProjectSurfaceKind | null;
  onToggle: () => void;
  onSelectAgent: (id: string) => void;
  

  onMenu?: (e: MouseEvent) => void;
  /** The right click on one SEAT row inside this module. Handed straight
   *  through to the rail beside the seat it happened on. */
  onAgentMenu?: (e: MouseEvent, agentId: string) => void;
  

  onEditHost?: () => void;
  /**
   * WHICH ROW HAS AN OPEN RENAME FIELD, if any: this project's id, or one of
   * its seats'. One prop rather than one per kind, because the rail only ever
   * has one field open and a row can answer for itself by comparing its own id.
   */
  renameId?: string | null;
  /** Commit the open rename. Already bound to whichever row opened it, so it
   *  takes the name and nothing else. */
  onRenameSubmit?: (name: string) => void;
  /** Put the open rename field away without renaming anything. */
  onRenameCancel?: () => void;
  /**
   * The press half of "drag this module to reorder the rail", from
   * `useProjectReorder`.
   *
   * IT GOES ON THE HEADER AND NOWHERE ELSE. This module contains seat rows that
   * drag in their own right, so a press on a seat may never arm a project lift
   * as well; the header is the one part of a module that belongs to the module
   * itself. Absent means this mount cannot be reordered, and then the header is
   * exactly the header it always was.
   */
  grip?: RowGrip;
  /**
   * THIS PROJECT'S CHAT HAS SOMETHING NEW HE HAS NOT SEEN (lib/projectChatNew: its Lead finished a turn after the last
   * time its chat was in front of him). A folded head draws its gold dot after the name for it. Absent: nothing new.
   */
  chatNew?: boolean;
}

export default function ProjectModule({
  project,
  agents,
  open,
  active,
  activeAgentId,
  compact,
  hostBlind,
  presence,
  births,
  below,
  waits,
  waitsWritten,
  activeSurface,
  allAgents,
  needs,
  notes,
  inbox,
  openNotes,
  single,
  onAddLane,
  onToggle,
  onSelectAgent,
  onMenu,
  onAgentMenu,
  onEditHost,
  renameId,
  onRenameSubmit,
  onRenameCancel,
  grip,
  chatNew,
}: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const quietUntil = useProjectQuietUntil(project.id);
  /* Drag to reorder, on pointer events, owned entirely by
   * rail/SeatReorder.tsx: this module only wears what the hook hands it, a
   * ref on the list and a wrapper around each row. `agents` is the rail's
   * filtered list, and the hook's own search gate keeps every drag off a
   * filtered row, so an index here is an index into the project whenever it
   * is used. */
  const every = allAgents ?? agents;
  const reorder = useSeatReorder(project.id, agents, every);
  

  const renaming = renameId !== undefined && renameId === project.id;
  

  const hasChat = useHasProjectChat(project.id);
  const chatOpen = useProjectChatOpen(project.id);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (renaming) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      letInboxGo();
      onToggle();
    }
  };
  

  const nameOpensChat = !renaming && !open && hasChat;
  /* A PROJECT HEAD PRESSED IS CHOSEN, and HQ is not (it is chosen only after its own press); a press on the left side
   * also spends Esc's path down from HQ (lib/hqTrail). */
  const letInboxGo = (): void => { useStore.getState().setInboxChosen(false); resetHqTrail(); };
  

  const openChat = (): void => {
    letInboxGo();
    if (!openProjectChatAt(project.id, 'left')) openProjectChat(project.id);
  };
  const onHeadClick = renaming ? undefined
    : hasChat ? openChat
    : () => { letInboxGo(); onToggle(); };
  const nameKeys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    openChat();
  };
  

  const inboxPress = renaming ? {} : {
    role: 'button' as const,
    tabIndex: 0,
    onClick: (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); openProjectInbox(project.id); },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      openProjectInbox(project.id);
    },
    style: { cursor: 'pointer' },
  };
  const nameSaid = chatOpen ? PROJECT_CHAT_WORDS.keyOpen(project.name) : PROJECT_CHAT_WORDS.key(project.name);

  

  const chatOn = activeSurface === 'chat';
  

  const standing = useWorkspaceStanding(project.id);
  /* THE HEAD'S RING is the MAIN WINDOW'S SELECTION RULE and it is unchanged: a
   * project wears the clay ring while its chat is the thing on screen here, or
   * while its workspace is standing in its own window. Those are two different
   * questions from the door's, and joining them was this control's first
   * mistake.
   *
   * IT READS THE SHARED FACT. Closing stays standing until the shell confirms
   * that the window is gone, so the ring, the door and the away card cannot
   * part over one window. */
  const chatPressed = chatOn || standing;
  

  const head = [
    css.head, open ? css.headOpen : '', active ? css.headActive : '',
    chatPressed ? css.headChatOn : '', chatOpen ? css.headProjectChat : '',
  ].join(' ');
  /* WHY THIS PROJECT'S HOST FIELD CANNOT BE USED, if it cannot. Read from the
   * field itself, so it is true the moment the operator saves a bad one and
   * needs no probe, no ssh and no round trip to say so. See `lib.lanes`. */
  const fault = hostRefusal(project.host ?? '');
  const presenceTarget = hostTarget(project.host ?? '') || 'the workspace server';
  

  const presenceFailureLabel = `SIMUX can't reach ${presenceTarget} right now. It keeps trying.`;
  /* DRAWN ONLY ONCE THE READ HAS FAILED FOR A FEW SECONDS, so a blip on the
   * link draws nothing and the head never flickers. See lib/heldFor. */
  const quietBlind = useHeldFor(hostBlind === true && !fault);
  

  /* CHANGED 12 Nov 2026 (ask 0137f9, his fault that morning: a gold head opened an empty inbox): what is for him on the
   * head is no longer read lane by lane from a pane's flash and the rows' own readings; it is the project's share of the
   * one waiting list (`inbox`), so the gold stands exactly while a row of that share waits on him. Account trouble and
   * work are still read lane by lane. */
  const laneReadings = every.filter((a) => !isAssistantLane(a.workspace)).map((a) => {
    const asking = agentAsking(a.id);
    const present = presentForReading(presence?.[a.id]);
    return {
      account: agentAccount(a.id) !== null,
      question: false,
      read: false,
      working: present && seatReading(a.status, { asking, present, provenWork: below?.[a.id]?.proven ?? 0 }) === 'working',
    };
  });
  /* Absent (a head mounted on its own, with its rows' numbers only), the head reads the sum of its rows. */
  const share = inbox !== undefined ? inbox : every.reduce<RailNote | null>((sum, a) => {
    const note = notes?.[a.id];
    if (!note || isAssistantLane(a.workspace)) return sum;
    return { n: (sum?.n ?? 0) + note.n, question: (sum?.question ?? false) || note.question };
  }, null);
  

  const shareReading = { account: false, question: share?.question === true, read: (share?.n ?? 0) > 0, working: false };
  const headReading = headDot(Boolean(fault) || quietBlind, [...laneReadings, shareReading]);
  

  const headOpenWork = useHeadOpenWork(project, every.filter((a) => !isAssistantLane(a.workspace)), !open, activeAgentId, openNotes);
  

  const headDrawn = oneMark(headReading, headOpenWork);
  const headTone = headDrawn.dot;
  

  /* THE CHAT'S NEWS IS NO LONGER A GOLD DOT ON THE HEAD (12 Nov 2026, ask 0137f9: every mark reads the one waiting list,
   * and a head is gold only while a row of its project waits on him). The chat's news reaches him as rows of the project
   * inbox and lines in the project chat (lib/inboxChatAsks, lib/projectChatLines), so the dot of 10 Nov stands down;
   * `chatNew` is still handed in and kept for a build that draws the chat's news another way. */
  void chatNew;
  /* THE COUNT IS STILL SPOKEN (the folded head's count said "2 agents are working in this project" until 13 Oct 2026):
   * only the drawn figure went. Counted off the readings the dot itself reads, so the dot and its sentence agree. */
  const workingLanes = laneReadings.filter((lane) => lane.working).length;
  /* The mark itself, at the end, just before the fold: the host fault keeps its press, its tip and its sentence as a
   * dot (FaultMark's `dot`), a host that did not answer keeps its quiet grey and its sentence, and gold and clay each
   * speak a sentence. */
  const headMark = ((): JSX.Element | null => {
    if (headTone === null) return null;
    /* RIGHT AFTER THE NAME, as the page he passed on 14 Oct 2026 draws a project's ring and ping (the core's ruling on
     * the card's open point: after the name, not by the fold). One place for the head's mark whatever its tone, so a
     * fault stays where the ring and the ping stand, red and still. */
    /* AT THE END, after the count (variant Number, 12 Nov 2026); the fault and the quiet grey keep the same place. */
    const place = `${css.headDot} ${css.headDotAfter} ${css.headDotEnd}`;
    if (headTone === 'fault') {
      return fault ? (
        

        <span className={place} data-head-dot="fault">
          <OneFaultHold>
            <FaultMark reason={fault} onPress={onEditHost} stopPress tip={tip} where="host" dot />
          </OneFaultHold>
        </span>
      ) : (
        /* ONE QUIET DOT FOR ONE REAL FAILED READING (2026-09-24): the rail's own muted grey, drawn only after the read
           has failed for a few seconds, and the hover says the whole thing in a sentence. The accessible name carries
           it even when tooltips are off. The notice area says it once for every machine together
           (lib/hostReachNotice). */
        <span
          className={`${place} ${css.blind}`}
          data-head-dot="fault"
          data-host-presence-failed=""
          role="img"
          aria-label={presenceFailureLabel}
          data-tip={tip(presenceFailureLabel)}
        >
          <span className={`${css.blindDot} ${css.blindDotOne}`} aria-hidden="true" />
        </span>
      );
    }
    

    const waiting = headTone === 'account' && ((share?.n ?? 0) > 0 || share?.question === true);
    

    const both = bothMark(headTone, workingLanes > 0);
    const said = headTone === 'working' ? headWorkingSaid(workingLanes)
      : headTone === 'account' ? (waiting ? HEAD_ACCOUNT_WAITING_SAID : HEAD_ACCOUNT_SAID)
        : both ? headBothSaid(workingLanes) : HEAD_FOR_HIM_SAID;
    return (
      <span className={place} data-head-dot={headTone} role="img" aria-label={said} data-tip={tip(said)} {...(headTone === 'question' || headTone === 'read' ? inboxPress : {})}>
        <OneDot tone={headTone} motion="head" waiting={waiting} working={workingLanes > 0} />
      </span>
    );
  })();
  /* THE SUMMONS LEFT THE HEAD (left side option A, 11 Oct 2026). It drew an orange disc with the number of notes
   * waiting on the project's mark, the literal sum of the rows' tray dots. The trays left the rows, and the approved
   * mail frame (left-mail-ink.png, panel 2: "The badge on a project's face" goes) and frame A draw no badge: a note
   * only to read draws nothing on the left side, and the header's Inbox key carries it. AnswersSummons.tsx is
   * untouched. */

  /* A ONE LANE PROJECT IS ITS ONE ROW (slim line 2): no head, and the row carries the head's acts. The project's own
   * drag grip goes on the row's wrapper, the menu the rail hands down is the project's and the lane's together, and the
   * host fault mark and the quiet failed reading are drawn on the row, in the slot the head drew them in. */
  if (single && agents.length === 1) {
    const seat = agents[0];
    const rowRenaming = renameId !== undefined && renameId !== null && (renameId === project.id || renameId === seat.id);
    return (
      <div
        className={`${css.module} ${css.moduleSingle} ${active ? css.moduleActive : ''}`}
        data-project-module={project.id}
        data-single-project=""
      >
        <div {...(rowRenaming ? {} : (grip ?? {}))}>
          <AgentRow
            agent={seat}
            address={{ host: hostKey(project), lane: seat.workspace }}
            active={seat.id === activeAgentId}
            compact={compact}
            presence={presence?.[seat.id]}
            birthMark={birthMark(births?.[seat.id])}
            birthNote={births?.[seat.id]?.note}
            below={below?.[seat.id] ?? null}
            waitLane={waits?.[seat.id] ?? null}
            waitAddress={waitsWritten?.[seat.id] ?? null}
            needsYou={needs?.has(seat.id) === true}
            noteCount={notes?.[seat.id]?.n ?? 0}
            noteQuestion={notes?.[seat.id]?.question === true}
            openNote={openNotes?.has(seat.id) === true}
            onSelect={() => onSelectAgent(seat.id)}
            onMenu={onMenu}
            renaming={rowRenaming}
            renameKind={renameId === project.id ? 'project' : 'agent'}
            onRenameSubmit={onRenameSubmit}
            onRenameCancel={onRenameCancel}
            single={project}
            projectHead={project.id}
            hostFault={fault}
            hostBlind={quietBlind}
            hostBlindLabel={presenceFailureLabel}
            onEditHost={onEditHost}
            onAddLane={onAddLane}
          />
        </div>
        {/* THE FIELD THE ROW'S PLUS OPENS (the two click add), under the row as it stands under a head. */}
        <LaneAddField project={project} />
        <StartRows projectId={project.id} />
      </div>
    );
  }

  return (
    <div className={`${css.module} ${active ? css.moduleActive : ''}`} data-project-module={project.id}>
      {/* THE HEAD IS A GROUP, AND ITS THREE PRESSES ARE SIBLINGS INSIDE IT (9 Nov 2026, the desk's reading of a folded
          head on the hub: "no control named Open the The Estate chat"). The head was itself `role="button"` with the
          plus and the chat bubble inside it, and a button's children are presentational by the standard (WAI-ARIA 1.2,
          button, "Children Presentational: True"): WebKit's own tree marks every control inside one as ignored, so no
          reader, and no press by Accessibility, could reach the bubble or the plus on any Mac. So the head is a
          `group` named for its project, and the fold key at its end is the button that says open or folded. Since the
          calm head (10 Nov 2026) the plus and the bubble are gone from it; a folded head's name with a chat is its
          own button, beside the fold key, each reachable. The head keeps its own click, its right click and its drag
          grip.

          `aria-expanded` stays on the head AS WELL, as the state the sheets, the walk scripts and the tests read
          from the element that carries `data-project-head`; a group exposes none of it to a reader (WAI-ARIA 1.1
          allowed it there, 1.2 does not), and tests/railHeadAxWebkit reads WebKit's answer for both. */}
      <div
        className={head}
        role="group"
        aria-label={project.name}
        aria-expanded={open}
        data-project-head={project.id}
        data-project-chat-on={chatPressed ? '' : undefined}
        data-project-chat-open={chatOpen ? '' : undefined}
        {...(headTone !== null ? { 'data-one-dot-tone': headTone } : {})}
        onClick={onHeadClick}
        

        onContextMenu={onMenu}
        

        {...(renaming ? {} : (grip ?? {}))}
      >
        {/* THE MARK, held in a box its own size. The wrapper is layout neutral (flex: none, inline-flex, no padding);
            it gave the summons a corner to sit on, and the summons left the head in option A. */}
        <span className={css.plateHold}>
          {/* THE FOLD KEY STOOD HERE, laid over the whole head, from 9 Nov 2026 until the calm head of 10 Nov 2026 made
              the drawn fold itself the key, at the end (`foldZone` below): the name has its own press now, so a key
              over the whole head would say the wrong thing. The walk steps and the painted tests still read the mark
              as the head's first child and the name as its second (scripts/real-app-mac-walk.steps 38 and 42). */}
          { }
          <ProjectMark project={project} size={MARK_HEAD_PX} />
        </span>
        {
}
        {renaming ? (
          <RowRename
            id={project.id}
            value={project.name}
            className={`${css.name} ${css.nameField}`}
            what={`project ${project.name}`}
            onCommit={(name) => onRenameSubmit?.(name)}
            onCancel={() => onRenameCancel?.()}
          />
        ) : nameOpensChat ? (
          /* FOLDED WITH A CHAT, THE NAME IS THE CHAT'S OWN KEY (the calm head above): named and pressed as the bubble
             was, Enter and Space as a button's. Its mouse press is the head's own click above, so a press anywhere on
             the head but the fold's zone opens the chat; the drag grip's click eater still swallows the click that
             ends a drag. */
          <span
            className={`${css.name} ${css.nameKey}`}
            role="button"
            tabIndex={0}
            data-project-name-key={project.id}
            aria-pressed={chatOpen}
            aria-label={nameSaid}
            data-tip={tip(nameSaid)}
            onKeyDown={nameKeys}
          >
            {project.name}
          </span>
        ) : (
          <span className={css.name}>{project.name}</span>
        )}
        {
}
        {
}
        {/* QUIET UNTIL MORNING (ask cea239, lib/projectQuiet): a small moon right after the name while the project is
            quiet, as the demo he saw drew it; it leaves by itself at 07:00 (SAST). */}
        {!renaming && quietUntil !== null && <QuietMark until={quietUntil} tip={tip} />}
        {!renaming && headMark}
        {
}
        {!renaming && headDrawn.open && <OpenDot place="project" said={HEAD_OPEN_WORK_SAID} />}
        {/* NOTHING STANDS AFTER THE NAME (13 Oct 2026): the folded head's working count, the number of what is for him
            and the host's exclamation mark stood here. The head's one dot, at the end before the fold, says all three
            (`headMark` above). */}
        {
}
        {
}
        {
}
        {
}
        {
}
        {/* THE FOLD AT THE RIGHT END (slim line 2 change 2): the set's fold glyph, pointing down while
            the project is open and to the right while it is folded. */}
        {/* THE HEAD'S ONE DOT stood here, at the end just before the fold, from 13 Oct 2026 until the ring of 14 Oct moved
            it right after the name (above). */}
        {
}
        {
}
        {
}
        {/* THE CALM HEAD'S FOLD: a zone at the head's end, laid over the room the head's end padding keeps free, that
            takes every press inside it. Its first 12 points do nothing at all, so the name and the fold never touch;
            the fold's own key is the 28 point square after them, centred where the fold stood before, and it is the
            head's fold key for the keyboard and for a reader (named for the project, open or folded). A press on it
            folds or unfolds and never reaches the name's act. */}
        <span className={css.foldZone} data-fold-zone="" onClick={(e) => e.stopPropagation()}>
          <span
            role="button"
            tabIndex={0}
            className={css.foldKey}
            data-project-fold-key={project.id}
            aria-expanded={open}
            aria-label={project.name}
            onClick={(e) => {
              e.stopPropagation();
              if (!renaming) { letInboxGo(); onToggle(); }
            }}
            onKeyDown={onKeyDown}
          >
            <span className={`${css.arrow} ${open ? css.arrowOpen : ''}`} data-fold={open ? 'open' : 'shut'} aria-hidden="true">
              {FOLD_GLYPH}
            </span>
          </span>
        </span>
      </div>
      {/* The field stands under the head whether the project is open or folded. A start preserves that fold. */}
      <LaneAddField project={project} />
      {open && (
        <div className={css.list} {...reorder.list}>
          {agents.map((a, i) => {
            const seatRenaming = renameId !== undefined && renameId === a.id;
            /* A SEAT ROW IS ITS OWN GRIP: the press lives on the wrapper, not
               inside AgentRow, so this is the only place the drag can be
               withheld while that seat's name is being typed. The ref, the
               identity, the lift dress and the transform all stay, because the
               row is still in the list and still has to part for a drag on one
               of its neighbours. */
            const { onPointerDown, ...hold } = reorder.row(a, i);
            return (
            <div key={a.id} {...hold} {...(seatRenaming ? {} : { onPointerDown })}>
              <AgentRow
                agent={a}
                address={{ host: hostKey(project), lane: a.workspace }}
                active={a.id === activeAgentId}
                compact={compact}
                presence={presence?.[a.id]}
                birthMark={birthMark(births?.[a.id])}
                birthNote={births?.[a.id]?.note}
                below={below?.[a.id] ?? null}
                waitLane={waits?.[a.id] ?? null}
                waitAddress={waitsWritten?.[a.id] ?? null}
                needsYou={needs?.has(a.id) === true}
                noteCount={notes?.[a.id]?.n ?? 0}
                noteQuestion={notes?.[a.id]?.question === true}
                openNote={openNotes?.has(a.id) === true}
                onSelect={() => onSelectAgent(a.id)}
                /* The seat's own right click, reported up with the seat it
                   happened on. Nothing is withheld for the button itself: a
                   right click never arms a drag, and that is `RowReorder`'s own
                   `e.button !== 0` gate rather than anything added here. */
                onMenu={onAgentMenu ? (e) => onAgentMenu(e, a.id) : undefined}
                renaming={seatRenaming}
                onRenameSubmit={onRenameSubmit}
                onRenameCancel={onRenameCancel}
              />
            </div>
            );
          })}
          {
}
          <StartRows projectId={project.id} />
          {/* THE PLUS IS THIS ONE QUIET ROW (the calm head, 10 Nov 2026): "Add agent" with the set's own plus, in the
              quiet words' tone, a lane row's height, at the foot of the list, making the act the head's plus made (the
              two click field under the head). Not the dashed row cut on 4 Oct 2026: no edge, no capitals, no box. */}
          {onAddLane && (
            <button
              type="button"
              className={css.addAgent}
              data-add-agent-row={project.id}
              aria-label={addAgentSaid(project.name)}
              onClick={() => onAddLane()}
            >
              <span className={css.addAgentPlus} aria-hidden="true">{ADD_GLYPH}</span>
              <span className={css.addAgentWords}>{ADD_AGENT_WORDS}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
