


import { useDeferredValue, useEffect, useSyncExternalStore } from 'react';
import { useStore } from '../../store/useStore';
import AgentHeader from './AgentHeader';
import PaneStage, { PaneStageAtPress, PaneStageKept } from './PaneStage';
import { laneChatHeldNow } from '../simple/LaneChat';
import { keptChatNow, type KeptChat } from '../../lib/keptChat';
import { projectHost } from '../../lib/lanes';
import SeatPanel from '../stage/SeatPanel';
import stageCss from '../stage/SeatPanel.module.css';
import { reapTerminals, terminalExit } from './TerminalPane';
import { useSeatStage } from './useSeatStage';
import {
  onRuntimeExitChange, paneRuntimeExit, runtimeExitVersion,
} from '../../lib/runtimeExit';
import { useTerminalShown } from '../../lib/chatView';
import { paneKind, paneTerminalTarget, type Agent, type Session } from '../../types/estate';
import css from './TerminalColumn.module.css';

/**
 * DOES THE STAGE A PRESS PAINTS COPY THIS SEAT'S STAGE? Only for the one shape it is a copy of (PaneStage
 * `PaneStageAtPress`): a Claude lane, its tab in front holding one pane at the single layout, that pane the lane's own
 * terminal, and so the chat over it. Chat chosen, the terminal not uncovered and no band are read by the caller. Any
 * other stage is drawn in the press's own frame, as it always was.
 */
export function pressFrameFits(agent: Agent, session: Session | undefined): boolean {
  if (agent.runtime !== 'Claude Code' || !session) return false;
  const tab = session.tabs[session.active];
  if (!tab || tab.panes.length !== 1 || tab.layout !== 'single') return false;
  const pane = tab.panes[0];
  return paneKind(pane) === 'terminal' && paneTerminalTarget(pane) === 'lane';
}

export function TerminalColumn() {
  const sessions = useStore((s) => s.sessions);
  const setAddAgentOpen = useStore((s) => s.setAddAgentOpen);
  /* THE GATE, resolved once for this whole band and shared with the console's
   * dock gate through the same hook. See useSeatStage: two consequences of one
   * question, and answering it twice is how a live composer ends up under a GONE
   * panel. */
  const { project, seat, presence, stage } = useSeatStage();
  

  const liveId = seat?.agent.id ?? '';
  const drawnId = useDeferredValue(liveId);
  const chatChosen = useStore((s) => s.simpleMode && s.stageProto.noBand);
  const terminalUp = useTerminalShown(liveId);

  /* The attach-time exit proof's store, one subscription, snapshot read
   * imperatively below. Same shape as the dock's geometry subscription and for
   * the same reason: the answer lands from an ssh, long after the render that
   * armed it, and the header word it decides must move when it does. */
  useSyncExternalStore(onRuntimeExitChange, runtimeExitVersion, runtimeExitVersion);

  // Every live PTY the estate still references. Anything the registry holds
  // that is NOT in this set belongs to a closed pane or tab: kill it.
  useEffect(() => {
    const keep = new Set<string>();
    Object.values(sessions).forEach((sess) =>
      sess.tabs.forEach((t) => t.panes.forEach((p) => { if (p.ptyId) keep.add(p.ptyId); })),
    );
    reapTerminals(keep);
  }, [sessions]);

  if (project && project.agents.length === 0) {
    return (
      <div className={css.terminalColumn}>
        <div className={stageCss.stage} data-empty-project={project.id}>
          <section className={stageCss.panel} aria-label={`${project.name}, no agents`}>
            <span className={stageCss.state}>NO AGENTS YET</span>
            <p className={stageCss.value}>{project.name} is ready for its first agent.</p>
            <div className={stageCss.verbs}>
              <button
                type="button"
                className={stageCss.verb}
                onClick={() => setAddAgentOpen(true, project.id)}
              >
                ADD AGENT
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }


  if (!seat) return <div className={css.terminalColumn} />;

  /* THE EXIT THE STATE PANEL CARRIES AS A RECEIPT, read here because this file
   * already owns the terminal registry and the panel deliberately does not: a
   * panel that imported the pane would carry xterm into every surface that draws
   * one. The focused pane of the active tab is the PTY process that just ended.
   * The pane keeps its PTY id until a pressed verb clears it, so the terminal
   * is still in the registry to be asked. */
  const session = sessions[seat.agent.id];
  const focused = session?.tabs[session.active]?.panes[session.tabs[session.active].focus];
  const exit = focused?.ptyId ? terminalExit(focused.ptyId) : null;
  /* AND WHAT THE LANE HOST SAID IS RUNNING IN THAT PANE, read here for the same
   * reason the exit is: this file already resolves the focused pane, and the
   * header deliberately holds no pane lookup of its own. `undefined` for a pane
   * with no PTY, which is not a claim about anything. See lib/runtimeExit. */
  const runtimeExit = focused?.ptyId ? paneRuntimeExit(focused.ptyId) : undefined;
  const focusedIsBare = !!focused
    && paneKind(focused) === 'terminal'
    && paneTerminalTarget(focused) !== 'lane';
  

  const pressing = drawnId !== liveId && stage === 'LIVE' && chatChosen && !terminalUp
    && pressFrameFits(seat.agent, session);
  const held = pressing && laneChatHeldNow(seat.project, seat.agent);
  const kept: KeptChat | null = held
    ? keptChatNow(projectHost(seat.project), seat.agent.workspace, seat.agent.runtime === 'Claude Code')
    : null;
  const atPress = pressing && (!held || kept !== null);


  return (
    <div className={css.terminalColumn}>
      <AgentHeader
        agent={seat.agent}
        presence={presence}
        runtimeExit={runtimeExit}
      />
      {stage === 'LIVE' || focusedIsBare
        

        ? (atPress
          ? (kept !== null
            ? <PaneStageKept lane={seat.agent.workspace} host={projectHost(seat.project)} grid={!!focused?.ptyId} kept={kept} />
            : <PaneStageAtPress lane={seat.agent.workspace} grid={!!focused?.ptyId} />)
          : <PaneStage agent={seat.agent} project={seat.project} />)
        /* KEYED BY THE SEAT, so the panel drawing seat B is never the instance
           that was drawing seat A. Without a key this position holds one
           SeatPanel for the whole session and React reuses it across every
           selection, which hands the next seat the previous seat's transient
           state: an armed DELETE SEAT arrives already on its second press, and
           one click on the new seat's own panel deletes it with no confirmation
           the operator ever gave for THAT seat.

           THE REMOUNT DISCARDING THAT STATE IS THE POINT and not a cost. An
           arming is a fact about the seat that was on screen when a hand pressed
           it, so carrying it forward was never a feature to preserve. Nothing
           durable lives in this component: the evidence, the pressed attach and
           the seat rows are all in the store, and the panel reads them fresh on
           the mount that follows. See SeatPanel's header for the other half,
           which the key cannot cover: a seat keeps its id while the Inspector
           re-points its lane or its project's host. */
        : (
          <SeatPanel
            key={seat.agent.id}
            stage={stage}
            project={seat.project}
            agent={seat.agent}
            exit={exit}
          />
        )}
    </div>
  );
}

export default TerminalColumn;
