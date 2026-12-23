/* Agent header: who this terminal belongs to.
 *
 * This is the whole of DMUX's addition to CMUX, stated once at the top of the
 * column: a workspace id is a seat, with a name, a title and a face. Every
 * value here is read from the estate; nothing is computed, and STATUS is
 * whatever the PTY watcher last derived.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from '../../store/useStore';
import { agentAccount, agentAsking } from '../../lib/attention';
import type { AccountTrouble } from '../../lib/accountTrouble';
import { hostKey, type Presence } from '../../lib/presence';
import { runtimeExitSentence, type RuntimeExit } from '../../lib/runtimeExit';
import { laneWaitFor, onLaneWaitChange, seatWait } from '../../lib/waitingOnLane';
import type { Agent, AgentStatus } from '../../types/estate';
import Plate from '../avatar/Plate';
import css from './AgentHeader.module.css';
import { useTip } from '../../lib/tips';
import { useSeatReadingDrawn } from '../../lib/seatReadingDrawn';
import { backToLane, BROWSER_KEY_WORDS, chatInFront, showTerminal, TERMINAL_KEY_WORDS, useTerminalShown } from '../../lib/chatView';
import { stageFold, useLaneStage, useStageBlank } from '../../lib/laneStage';
import { browserProjectOf, browserViewName } from '../../lib/browserPage';
import { browserTabsOf } from '../../lib/browserTabs';
import { isWebUrl } from '../../lib/openTarget';
import { browserDoorLinks, openBrowserOnStage } from '../../lib/laneStageDoor';
import SetGlyph from '../avatar/SetGlyph';
import { secondWord, useLaneNames } from '../../lib/laneNames';
import { InboxKeyMark, inboxDoorWords, inboxPressAct, laneInboxInView, laneInboxOpen, pressLaneInbox } from '../AnswersBadge';
import { openLaneProto, PROTO_GLYPH, PROTO_KEY_WORDS, protoArrives, protoOnStage, useLaneProto, type LaneProto } from '../../lib/laneProto';
import { useProtoNote } from '../../lib/protoStage';
import { useStageNote } from '../../lib/stageNote';
import protoCss from '../rail/ProtoIcon.module.css';
import railMarks from '../rail/RailMarks.module.css';
import { LaneFilesKey } from '../laneFiles/LaneFiles';
import { HeaderLiveLine } from '../simple/LiveLineLook';
import { lanePurpose, purposeJob } from '../../lib/lanePurpose';
import { projectKind } from '../../lib/projectKind';
import { linePickName } from '../avatar/glyphSet';
import LanePurposeCard, { PURPOSE_WORDS } from './LanePurposeCard';
import { runtimeHasChat } from '../../lib/chatRuntime';
import { useCrewPressed, useProjectChatHere } from '../../lib/projectChat';
import { agentsNarrow, crewSideStands, useAgentsShown } from '../../lib/projectChatPlace';
import { useSplitDrawn } from '../../lib/laneStageSplit';
import { AgentsKey, useColumnOpen } from '../projectChat/AgentsPanel';

interface Props {
  agent: Agent;
  /** This seat's presence on its own host. Optional, so a caller with no
   *  presence reader wired gets exactly today's behaviour: the activity word.
   *  Undefined is not a claim about anything. */
  presence?: Presence;
  /** What the lane host said is running in this seat's pane. Optional, and an
   *  absent or unread answer is not a claim about anything either. */
  runtimeExit?: RuntimeExit;
}



export function metaWord(
  agent: Pick<Agent, 'status'>,
  presence?: Presence,
  runtimeExit?: RuntimeExit,
  reading?: HeaderReading,
): string {
  switch (presence) {
    case 'ABSENT': return 'GONE';
    case 'BLIND': return 'HOST UNREACHED';
    case 'UNPROVEN': return 'PROVING';
    default: {
      if (runtimeExit?.kind === 'mismatch') return 'MISMATCH';
      if (runtimeExit?.kind === 'ended') return 'ENDED';
      const state = headerState(agent.status, reading?.asking ?? false, reading?.waitsOnLane ?? false, reading?.account ?? null);
      return state === null ? agent.status.toUpperCase() : HEADER_STATE_WORD[state];
    }
  }
}

/** What else the header knows of the seat beyond its status: his question on its screen, and a wait on another lane. */
export interface HeaderReading {
  asking: boolean;
  waitsOnLane: boolean;
  /** What is wrong with the lane's account (lib/accountTrouble), or null. Absent reads as null. */
  account?: AccountTrouble | null;
}



export type HeaderState = 'working' | 'waiting' | 'needs' | 'account' | 'idle';

export const HEADER_STATE_WORD: Record<HeaderState, string> = {
  working: 'WORKING',
  waiting: 'WAITING',
  needs: 'NEEDS YOU',
  account: 'ACCOUNT TROUBLE',
  idle: 'IDLE',
};

/**
 * THE STATE THE HEADER SAYS, by the rail's one ranking (lib/waitingOnLane `seatWait`): his question on the seat's screen
 * first (NEEDS YOU, yellow), then working (clay), then a wait on another lane (WAITING, plain: the rail row says on whom),
 * then the PTY's own quiet word (WAITING, plain, or IDLE, plain). A busy lane never says it waits. A blocked or offline
 * seat is a fault of its own process and keeps its own word: null.
 */
export function headerState(
  status: AgentStatus, asking: boolean, waitsOnLane: boolean, account: AccountTrouble | null = null,
): HeaderState | null {
  /* ACCOUNT TROUBLE FIRST, IN RED (lib/accountTrouble, ask 7e7c2e): the account blocks the work, so a lane with a question
   * as well says its account first, as its rail dot does. */
  if (account !== null) return 'account';
  const rank = seatWait(status, asking, waitsOnLane);
  if (rank === null) return null;
  if (asking) return 'needs';
  if (rank === 'working') return 'working';
  if (rank === 'lane' || status === 'waiting') return 'waiting';
  return 'idle';
}



/* MEMOISED, ON THE SEAT'S ID AND WHETHER IT HAS A CHAT (6 Oct 2026, ship Z's suite gate: a lane switch must not repaint
 * the header's control past tests/perfRenders' cap). Every hook runs before any return, so the hook order never
 * changes; the session is read as one yes or no, so a pane focus or a split never repaints the key, and the stage is
 * read as one yes or no the same way.
 *
 * THE INBOX KEY STANDS FIRST IN THE SAME END (option A, 11 Oct 2026), with Chat on or off, for every seat that has a
 * lane: `inboxHost` and `inboxLane` are its address as two plain words, so the memo still compares by value. A seat
 * with no lane and no chat still ends on its identity. */
const TerminalKey = memo(function TerminalKey({ agentId, chat, inboxHost, inboxLane, gone }: {
  agentId: string; chat: boolean; inboxHost: string | null; inboxLane: string; gone: boolean;
}): JSX.Element | null {
  const tip = useTip();
  const on = useStore((st) => st.simpleMode);
  const shown = useTerminalShown(agentId);
  const piece = useLaneStage(agentId);
  const blank = useStageBlank(agentId);
  const up = piece !== null || blank;
  const web = piece !== null && piece.kind === 'web';
  /* The chat alone: in front, its terminal not shown, and no piece beside it (a browser up does not count: the
   * terminal key stays quiet and folds it first). Only then does one press show the terminal. */
  const front = useStore((st) => chatInFront(agentId, st.sessions[agentId])) && !shown && (!up || web);
  /* NO INBOX KEY WHILE THE INBOX STANDS ON THE RIGHT (the first prototype's lane header, passed 16 Oct 2026 at 09:50Z):
   * the panel is the lane's inbox, always open beside the stage (the stage prototype, change b), so a key that opens it
   * would only say what is already in front of him. The terminal key and the browser key stay; both are on his roadmap. */
  const panel = useStore((st) => st.stageProto.inboxPanel);
  const inbox = !panel && inboxHost !== null && inboxLane.trim() !== ''
    ? <InboxKey agentId={agentId} host={inboxHost} lane={inboxLane} />
    : null;
  if (!chat && inbox === null) return null;
  const state: 'show' | 'back' | 'off' = !on ? 'off' : front ? 'show' : 'back';
  const words = state === 'off' ? TERMINAL_KEY_WORDS.on : state === 'show' ? TERMINAL_KEY_WORDS.show : TERMINAL_KEY_WORDS.back;
  const press = () => {
    if (state === 'show') {
      /* The browser folds first, so a native page never stands over the terminal. */
      if (web) stageFold(agentId);
      showTerminal(agentId);
      return;
    }
    /* Chat view off: one press turns it on. Then, as from any other state, back to the chat, on the tab it lives in,
     * with whatever stood beside it folded: the one act the View menu's Back to chat runs too. */
    if (state === 'off') useStore.getState().setSimpleMode(true);
    backToLane(agentId, useStore.getState());
  };
  return (
    <>
      <span className={css.spacer} aria-hidden="true" />
      <span className={css.end}>
      {inbox}
      {chat && inboxHost !== null && inboxLane.trim() !== '' && <ProtoKey agentId={agentId} host={inboxHost} lane={inboxLane} />}
      {chat && inboxHost !== null && inboxLane.trim() !== '' && <LaneFilesKey agentId={agentId} host={inboxHost} lane={inboxLane} />}
      {chat && <button
        type="button"
        className={`${css.shellKey} ${css.termKey} ${css.bareKey}`}
        aria-label={words}
        aria-pressed={state !== 'show'}
        data-dmux-terminal-key={state}
        data-tip={tip(words)}
        onClick={press}
      >
        <span className={css.termMark} aria-hidden="true">
          <SetGlyph name="ctl-terminal" size={15} className={css.shellGlyph} />
          {state !== 'show' && <span className={css.termBar} aria-hidden="true" />}
        </span>
      </button>}
      {/* A LANE THAT IS GONE DRAWS NO BROWSER KEY: the stage there wears the LANE GONE panel (stage/SeatPanel), which would
          cover a browser put on it, so a press would do nothing he could see. Gone is the stage's own reading
          (lib/seatStage: presence ABSENT), never a guess. A live lane's key is untouched. */}
      {chat && !gone && <BrowserKey agentId={agentId} />}
      </span>
    </>
  );
});



const BrowserKey = memo(function BrowserKey({ agentId }: { agentId: string }): JSX.Element {
  const tip = useTip();
  const on = useStore((st) => st.simpleMode);
  const up = useLaneStage(agentId)?.kind === 'web';
  /* A NEW TAB SHOWN (the Chrome quality row, lib/browserTabs `openNewBrowserTab`) empties the record but not the
   * browser: while its other tabs hold pages it still holds a page. Read as the same one yes or no, so no tab change
   * repaints the key; the record's own change (the New Tab shown, filled or closed) is what asks again. */
  const holds = useStore((st) => {
    const view = browserViewName(browserProjectOf(st.projects, agentId));
    if (view === null) return false;
    const record = st.browserPages[view];
    if (record === undefined) return false;
    return isWebUrl(record.address) || (browserTabsOf(view)?.tabs.some((t) => isWebUrl(t.address)) ?? false);
  });
  const state: 'show' | 'back' | 'off' = !on ? 'off' : up ? 'back' : 'show';
  

  const words = state === 'off'
    ? BROWSER_KEY_WORDS.on
    : state === 'show' ? (holds ? BROWSER_KEY_WORDS.held : BROWSER_KEY_WORDS.show) : BROWSER_KEY_WORDS.back;
  const press = () => {
    const st = useStore.getState();
    if (state === 'back') {
      backToLane(agentId, st);
      return;
    }
    if (state === 'off') st.setSimpleMode(true);
    /* The chat first, from the terminal or another tab: the way back the terminal key runs. Then the door. */
    const now = useStore.getState();
    if (state === 'off' || !chatInFront(agentId, now.sessions[agentId])) backToLane(agentId, now);
    openBrowserOnStage(
      agentId,
      { project: browserProjectOf(now.projects, agentId) },
      {
        ensure: (project) => useStore.getState().ensureBrowserPage(project),
        addressOf: (view) => useStore.getState().browserPages[view]?.address ?? '',
        setAddress: (view, address) => useStore.getState().setBrowserAddress(view, address),
        ...browserDoorLinks(),
      },
    );
  };
  return (
    <button
      type="button"
      className={`${css.shellKey} ${css.termKey} ${css.bareKey}`}
      aria-label={words}
      aria-pressed={state === 'back'}
      data-dmux-browser-key={state}
      data-tip={tip(words)}
      onClick={press}
    >
      <span className={css.termMark} aria-hidden="true">
        <SetGlyph name="ctl-browser" size={15} className={css.shellGlyph} />
        {state === 'back' && <span className={css.termBar} aria-hidden="true" />}
        {state === 'show' && holds && <span className={`${railMarks.openDot} ${css.globeDot}`} aria-hidden="true" data-held-dot="page" />}
      </span>
    </button>
  );
});



const ProtoKey = memo(function ProtoKey({ agentId, host, lane }: { agentId: string; host: string; lane: string }): JSX.Element | null {
  const address = useMemo(() => ({ host, lane }), [host, lane]);
  const proto = useLaneProto(address);
  const protoUp = useProtoNote() !== null;
  const standing = useStageNote(agentId) !== null && proto !== null && protoOnStage(agentId, proto);
  if (proto === null || protoUp || standing) return null;
  return <ProtoKeyPress key={proto.file} proto={proto} />;
});

/** The key itself, keyed by the note, so a newer prototype comes up as the first one did. */
function ProtoKeyPress({ proto }: { proto: LaneProto }): JSX.Element {
  const tip = useTip();
  /* Read once, as it mounts: the key coming back after Back to chat is simply there. */
  const [arrives, setArrives] = useState(() => protoArrives(proto));
  return (
    <button
      type="button"
      className={`${css.shellKey} ${css.protoKey} ${arrives ? protoCss.arrive : ''}`}
      aria-label={PROTO_KEY_WORDS.open}
      data-dmux-proto-key=""
      data-proto-arrived={arrives ? '' : undefined}
      data-tip={tip(PROTO_KEY_WORDS.open)}
      onClick={() => { openLaneProto(proto); }}
      onAnimationEnd={() => setArrives(false)}
    >
      <span className={css.termMark} aria-hidden="true">
        <SetGlyph name={PROTO_GLYPH} size={15} className={css.shellGlyph} />
      </span>
      <span className={css.protoWord}>{PROTO_KEY_WORDS.key}</span>
    </button>
  );
}



const InboxKey = memo(function InboxKey({ agentId, host, lane }: { agentId: string; host: string; lane: string }): JSX.Element {
  const tip = useTip();
  const namer = useLaneNames();
  const address = useMemo(() => ({ host, lane }), [host, lane]);
  const open = useStore((st) => laneInboxOpen(st, address, agentId));
  const inView = useStore((st) => laneInboxInView(st, address));
  const laneWord = namer.words(lane, lane, host);
  const words = inboxDoorWords(laneWord, inboxPressAct(open, inView));
  return (
    <button
      type="button"
      className={`${css.shellKey} ${css.bareKey}`}
      data-dmux-inbox-key={open ? 'open' : 'shut'}
      aria-label={words}
      aria-pressed={open}
      data-tip={tip(words)}
      onClick={() => pressLaneInbox(address, laneWord, agentId)}
    >
      <InboxKeyMark open={open} />
    </button>
  );
});



const HeadAgentsKey = memo(function HeadAgentsKey({ agentId }: { agentId: string }): JSX.Element | null {
  const chat = useProjectChatHere(agentId);
  const shown = useAgentsShown(chat?.projectId ?? null);
  const beside = useCrewPressed(chat?.projectId ?? null);
  /* An agent's chat beside that stepped aside for the open inbox column (lib/projectChatPlace `crewSideStands`) leaves the
   * key to bring the side back, as the panel away does; so does one that stepped aside for a web page beside the project
   * chat (1 Dec 2026, lib/laneStageSplit `useSplitDrawn`: the Lead is the seat whose chat the page stands beside). */
  const columnOpen = useColumnOpen();
  const pageBeside = useSplitDrawn(agentId);
  const besideUp = beside !== null && (chat === null || crewSideStands(agentsNarrow(chat.projectId), columnOpen, pageBeside));
  const project = useStore((st) => (chat === null ? null : st.projects.find((p) => p.id === chat.projectId) ?? null));
  if (chat === null || shown || besideUp || project === null) return null;
  return <AgentsKey project={project} />;
});

export default function AgentHeader({ agent, presence, runtimeExit }: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  /* THE WORD THE SEAT READS AS, by the one rule every surface uses (lib/seatReading): WORKING while
   * its lane has proven background work and its PTY reads idle or waiting. The presence words,
   * MISMATCH and ENDED still outrank it in `metaWord`, so a seat that is gone or whose runtime has
   * ended never reads working off what runs under it. */
  /* Woken only when the published sub-agent list moves this seat's own figure (lib/seatReadingDrawn; silk S2): a lane
   * press moves the dock's list from one lane to another inside its own task, and the header rendered again for it. */
  const status = useSeatReadingDrawn(agent, presence) ?? agent.status;
  /* LOOK C'S STATE WORD (SPEC-LC.md: "<lane> · Claude Code · <STATE>"): his question on the seat's screen, and a wait on
   * another lane the dock or the estate sweep read from the lane's own task list, the reading the rail row's second line
   * says. Both are re-read when their sources move: the attention version (subscribed by useSeatReadingDrawn) and,
   * from the wait channel, whether THIS seat waits on a lane (silk S2: the whole channel's version woke the header in
   * every lane press, as the dock withdrew one lane's reading and published the next one's). */
  const host = useStore((st) => {
    const project = st.projects.find((p) => p.agents.some((a) => a.id === agent.id));
    return project === undefined ? null : hostKey(project);
  });
  const readWaitsOnLane = useCallback(
    () => host !== null && laneWaitFor(host, agent.workspace) !== null,
    [host, agent.workspace],
  );
  const waitsOnLane = useSyncExternalStore(onLaneWaitChange, readWaitsOnLane, readWaitsOnLane);
  const reading: HeaderReading = {
    asking: agentAsking(agent.id),
    waitsOnLane,
    account: agentAccount(agent.id),
  };
  const word = metaWord({ status }, presence, runtimeExit, reading);
  const state = presence === undefined || presence === 'PRESENT'
    ? (runtimeExit?.kind === 'mismatch' || runtimeExit?.kind === 'ended' ? null
      : headerState(status, reading.asking, reading.waitsOnLane, reading.account ?? null))
    : null;
  const tone = state === 'waiting' || state === 'idle' ? css.statusCalm : state === 'needs' ? css.statusAsk
    : state === 'account' ? css.statusAccount : '';
  

  

  const dotSays = state !== null;

  

  const namer = useLaneNames();
  const lockedLane = namer.locked(agent.workspace, host ?? undefined);
  const projectName = useStore((st) => st.projects.find((p) => p.agents.some((a) => a.id === agent.id))?.name ?? '');
  const firstWord = namer.name(agent.workspace, agent.name, host ?? undefined);
  /* THE FIRST PROTOTYPE'S HEAD (passed 16 Oct 2026 at 09:50Z; the goal build's look, BRIEF-LOOK difference 2): the
   * lane's name and then its project's ("Lead | SIMUX"), with the harness alone under them ("Claude Code"). The lane's
   * title and its address no longer stand here; the title is still the seat's own and Edit seat still shows it. The
   * second word is the lane names' own rule (lib/laneNames `secondWord`) for every lane: its project's name, or none
   * when the lane's name already holds it ("Globex Store" under Globex) or the lane is in no project. */
  const secondWordShown = secondWord(lockedLane ?? { name: firstWord, project: null, box: null }, projectName);
  

  const [purposeOpen, setPurposeOpen] = useState(false);
  const nameRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setPurposeOpen(false); }, [agent.id]);
  const ownProject = useStore((st) => st.projects.find((p) => p.agents.some((a) => a.id === agent.id)) ?? null);
  const pick = useStore((st) => linePickName(st.images[`agent:${agent.id}`]));
  const purpose = purposeOpen ? lanePurpose({
    name: firstWord,
    projectName: ownProject?.name ?? null,
    projectKind: ownProject === null ? null : projectKind(ownProject, namer.projectKinds()),
    title: agent.title ?? '',
    desc: agent.desc ?? '',
    job: purposeJob(agent, pick, firstWord),
    runtime: agent.runtime,
    host: host ?? '',
  }) : null;
  const nameRow = (
    <button
      ref={nameRef}
      type="button"
      className={css.nameRow}
      data-dmux-edit-seat
      data-lane-purpose-key={purposeOpen ? 'open' : 'shut'}
      aria-label={secondWordShown === null ? `About ${firstWord}` : `About ${firstWord}, ${secondWordShown}`}
      aria-haspopup="dialog"
      aria-expanded={purposeOpen}
      data-tip={tip(PURPOSE_WORDS.key)}
      onClick={() => setPurposeOpen((was) => !was)}
    >
      <span className={css.name}>{firstWord}</span>
      {secondWordShown === null ? null : <span className={css.divider} aria-hidden="true" />}
      {secondWordShown === null ? null : <span className={css.title}>{secondWordShown}</span>}
    </button>
  );

  return (
    <header className={css.header} data-header-lane={agent.workspace}>
      <Plate kind="agent" id={agent.id} size={40} active />

      <div className={css.identity} data-lane-identity="">
        {
}
        {nameRow}

        <div className={css.meta}>
          {/* The RUNTIME, and not the model. The operator: "it doesn't need to
              tell me the model because that is clear in the status bar." The
              status bar relays the lane's own live model; this line was showing
              the estate file's idea of it, which is a second source of truth
              for one number and was reading `Sonnet` on a lane running Opus.
              What this line is for is which harness a seat runs: Claude Code
              here, Codex on the auditor. */}
          {host !== null
            ? <HeaderLiveLine host={host} lane={agent.workspace} runtime={agent.runtime} />
            : <span>{agent.runtime}</span>}
          {dotSays ? null : <span className={css.sep} aria-hidden="true">·</span>}
          {/* THE RECEIPT IS ON THE WORD IT JUSTIFIES. When this slot says ENDED
              it is making a claim about a process on another machine, so the
              tip says what was read, from which pane and when - the lane host's
              own answer, quoted rather than summarised. Null on every other
              state, so the tip exists exactly when there is a receipt behind
              it. */}
          {dotSays ? null : (
            <span
              className={tone === '' ? css.status : `${css.status} ${tone}`}
              data-header-state={state ?? 'other'}
              data-tip={tip(runtimeExit ? runtimeExitSentence(runtimeExit, agent.runtime) : null)}
            >
              {word}
            </span>
          )}
        </div>
      </div>

      <TerminalKey agentId={agent.id} chat={runtimeHasChat(agent.runtime)} inboxHost={host} inboxLane={agent.workspace} gone={presence === 'ABSENT'} />
      <HeadAgentsKey agentId={agent.id} />
      {purpose !== null && (
        <LanePurposeCard
          purpose={purpose}
          lane={agent.workspace}
          anchorRef={nameRef}
          onClose={() => setPurposeOpen(false)}
          onEdit={() => useStore.getState().setEditAgentOpen(true)}
        />
      )}
    </header>
  );
}
