/* The console: the terminal column, with the dock lying over its bottom edge.
 *
 * This exists as its own component for exactly one reason, and it is the gate.
 * The dock is a SIBLING of the terminal column rather than a child of it - it is
 * pinned over the console's bottom edge, opaque, above the terminals in the
 * stack - so the two surfaces the seat lifecycle governs are mounted in two
 * different places, and the decision about whether either may exist has to be
 * taken somewhere that can see both.
 *
 * A present lane gets its dock. A blind read during its link gap leaves the
 * box available for held sends. A proven absence takes the dock down.
 *
 * THE BELT IS STILL IN THE DOCK, and it has to be. Presence can flip while a
 * dock is mounted - a cadence answer, an exit's re-probe - and React unmounts on
 * the NEXT render, so there is a frame in which a mounted dock is standing over
 * a seat that has just been proven gone. `sendBlock`'s `sessionAbsent` clause is
 * ordered above `attached` for that frame: SEND refuses with its own sentence
 * before this gate takes the surface away. A structural guarantee and a belt,
 * not two structures averaged.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ComposerDock } from '../composer/ComposerDock';
import { RegionBoundary } from '../ErrorBoundary';
import TerminalColumn from './TerminalColumn';
import { useSeatStage } from './useSeatStage';
import { dockMounts } from '../../lib/seatStage';
import { focusComposer } from '../../lib/composer';
import {
  dockIsAway, holdDockAway, lendProtoFooterSlot, lendProtoSheetSlot, useProtoFooterSlot, useProtoLeaving, useProtoNote,
  useProtoSheetUp,
} from '../../lib/protoStage';
import css from './Console.module.css';
import InboxPanel from './InboxPanel';
import PageChat from './PageChat';
import { closeAssistantChat, openAssistantChat, useStore } from '../../store/useStore';
import { noteRowOf, type AnswerRowRead } from '../../lib/answers';
import { prototypeControlsShown, useHandedPageRead } from '../kinds/page/pageDoc';
import { isAssistantSeat } from '../../lib/assistantSeat';
import { useLaneNamesChange } from '../../lib/laneNames';
import { pageChatKey } from '../../lib/pageChatFold';
import { lendAssistantSide } from '../../lib/assistantSide';
import { useColumnOpenBeside, useInboxColumn, useInboxFolded } from '../../lib/inboxFold';
import { useStageNote } from '../../lib/stageNote';
import { useLaneStage } from '../../lib/laneStage';
import { useAwayPage } from '../../lib/secondScreen';



/** THE DOCK'S OWN NODE: the one ComposerDock is drawn into it, and it is this node, never the dock, that is carried
 *  between the lane's view and the design stage's foot (lib/protoStage). A portal whose container changed would mount
 *  the dock again, and a dock mounted again withdraws its band and wakes every card under it. */
function makeDockHome(): HTMLDivElement {
  const home = document.createElement('div');
  home.setAttribute('data-dock-home', '');
  return home;
}

function LaneConsole() {
  const { presence, recovering } = useSeatStage();
  /* THE STAGE PROTOTYPE (lib/stageProto). With the inbox a permanent panel (b) and the dock the stage's own (c), the
   * panel stands in the window's middle band beside this console (App.tsx), so the message box and the bottom bar end
   * where the stage ends, and the bar fits every part into the stage's width. With the panel and not c, the panel
   * stands inside this console and the dock runs under both, as the dock runs under an inbox split today. */
  const inboxPanel = useStore((s) => s.stageProto.inboxPanel);
  const dockUnderStage = useStore((s) => s.stageProto.dockUnderStage);
  const panelInside = inboxPanel && !dockUnderStage;
  const dockUp = dockMounts(presence, recovering);

  

  const protoNote = useProtoNote();
  const sheetUp = useProtoSheetUp();
  const leaving = useProtoLeaving();
  const footer = useProtoFooterSlot();
  const proto = protoNote !== null && !panelInside;
  

  const chatInColumn = useInboxColumn();
  /* THE COLUMN FOLDED BESIDE THE STAGE: the inbox's handle then stands out over the stage's first points
   * (components/terminal/InboxHandle), so the stage's head starts clear of it (Console.module.css). */
  const columnFolded = useInboxFolded();
  /* THE COLUMN OPENED OVER A DESIGN STAGE THAT DRAWS ITS OWN CHAT (a window under the column's floor, about 1100 points;
   * the final sweep of 14 Nov 2026): the newest press wins, as the Agents panel and the inbox take turns, so the stage's
   * chat steps aside for the column and the page keeps the rest; folding the column brings the chat back as it was. */
  const columnOpen = useColumnOpenBeside();
  const chatAside = !chatInColumn && columnOpen;
  /* THE PAGE'S OWN CHAT IS ONE OF THE PROTOTYPE'S CONTROLS (task 848, ask 52dbd4; components/kinds/page/pageDoc
   * `prototypeControlsShown`): while the page standing may still be the estate's report, the stage draws no chat of its
   * own; it comes in beside the page the moment the page's word says 'page'. */
  const protoRow = useStore((s): AnswerRowRead | null => (protoNote === null ? null : noteRowOf(s.answers, protoNote) ?? null));
  useHandedPageRead(protoRow);
  const protoControls = prototypeControlsShown(protoRow);
  /* THE PAGE ON HIS OTHER SCREEN (lib/secondScreen): while it stands over there the stage folds behind the chat, which
   * takes the width; the stage's head keeps one slim line. */
  const pageAway = useAwayPage(protoNote === null ? null : pageChatKey(protoNote));
  const staged = proto && sheetUp;
  const consoleRef = useRef<HTMLDivElement>(null);
  /* ASSISTANT'S CHAT, ON THE RIGHT SIDE LIKE ANY LANE'S CHAT (lib/assistantSide; the folding inbox page; the SIMUX lead, 13 Nov
   * 2026, 23:0xZ): while her chat is open this console lends its whole place to it, over the lane's view, which stays
   * mounted and laid out exactly as it was, made inert; her row stays at the foot of the left side. */
  const assistantOpen = useStore((s) => s.assistantChatAgent != null);
  /* AND A PRESS ELSEWHERE TAKES HER CHAT AWAY, as it took her floating sheet: another lane chosen on the left, or a note
   * or a piece put on this lane's stage, stands on the right in her place (the page: a lane's press shows its chat). */
  const seatNow = useStore((s) => s.agent);
  const noteNow = useStageNote(seatNow);
  const pieceNow = useLaneStage(seatNow);
  const openedOver = useRef<{ seat: string; note: unknown; piece: unknown } | null>(null);
  useEffect(() => {
    if (!assistantOpen) { openedOver.current = null; return; }
    const was = openedOver.current;
    if (was === null) { openedOver.current = { seat: seatNow, note: noteNow, piece: pieceNow }; return; }
    const moved = was.seat !== seatNow || (noteNow !== null && noteNow !== was.note) || (pieceNow !== null && pieceNow !== was.piece);
    if (moved) closeAssistantChat();
  }, [assistantOpen, seatNow, noteNow, pieceNow]);

  /* THE DOCK'S NODE, made once, and the layer it lives in under the stage. The layer's ref takes it in as the layer
   * mounts, before the dock inside it measures anything. */
  const [dockHome] = useState<HTMLDivElement | null>(() => (typeof document === 'undefined' ? null : makeDockHome()));
  const layerRef = useRef<HTMLDivElement | null>(null);
  const takeDockHome = useCallback((layer: HTMLDivElement | null) => {
    layerRef.current = layer;
    if (layer !== null && dockHome !== null && !dockIsAway() && dockHome.parentElement !== layer) layer.appendChild(dockHome);
  }, [dockHome]);

  /* WHERE THE BAR STANDS: at the design stage's foot while the stage is up, else under the lane's chat. Its height is
   * held while it is away, and published again by its own observer once it is home. The foot and the lane's own bar
   * stand on the same line, so the bar never moves between them. On the way out it goes home at once, so the lane's view
   * the stage fades to is whole, its message box easing back in as the chat and the page ease out, and the status bar
   * holding still through the foot, which keeps its height and lets it show. */
  const away = staged && footer !== null && !leaving;
  useLayoutEffect(() => {
    if (dockHome === null) return;
    if (away && footer !== null) {
      holdDockAway(true);
      if (dockHome.parentElement !== footer) footer.appendChild(dockHome);
      return;
    }
    const layer = layerRef.current;
    if (layer !== null && dockHome.parentElement !== layer) layer.appendChild(dockHome);
    holdDockAway(false);
  }, [away, footer, dockHome, dockUp]);

  /* EVERYTHING THE STAGE COVERS IS INERT while it is up: no key or press reaches a header, a chat or a box he cannot
   * see. Set on the nodes themselves, as the inbox panel sets its own, and taken off the moment the stage goes. */
  useLayoutEffect(() => {
    const box = consoleRef.current;
    if (box === null || !staged) return undefined;
    const covered = [...box.children].filter((el) => !el.hasAttribute('data-proto-stage') && !el.hasAttribute('data-assistant-side'));
    covered.forEach((el) => { el.setAttribute('inert', ''); });
    return () => { covered.forEach((el) => { el.removeAttribute('inert'); }); };
  }, [staged]);
  /* Under Assistant's chat everything of the lane's is inert too, the design stage included, and given back when she closes. */
  useLayoutEffect(() => {
    const box = consoleRef.current;
    if (box === null || !assistantOpen) return undefined;
    const covered = [...box.children].filter((el) => !el.hasAttribute('data-assistant-side'));
    const was = covered.map((el) => el.hasAttribute('inert'));
    covered.forEach((el) => { el.setAttribute('inert', ''); });
    return () => { covered.forEach((el, i) => { if (!was[i]) el.removeAttribute('inert'); }); };
  }, [assistantOpen]);

  /* BACK TO THE CHAT, THE KEYBOARD IN THE LANE'S BOX: once the page has left and the bar is home again, never before,
   * because a node that moves loses the keyboard. */
  const wasStaged = useRef(false);
  useLayoutEffect(() => {
    if (wasStaged.current && !staged) focusComposer();
    wasStaged.current = staged;
  }, [staged]);

  return (
    <div ref={consoleRef} data-composer-column="" className={`${css.console} ${panelInside ? css.consolePanel : ''}`}>
      {/* TWO BOUNDARIES, ONE PER LAYER (components/ErrorBoundary): a throw in
          the terminal area leaves the bottom bar drawing, and a throw in the
          bar leaves the terminals. Neither adds a box while healthy. */}
      <RegionBoundary region="terminal-area">
        <TerminalColumn />
      </RegionBoundary>
      {panelInside && <InboxPanel inside />}
      {dockUp && (
        <div ref={takeDockHome} className={css.dockLayer} data-dock-under-stage={dockUnderStage ? '' : undefined} />
      )}
      {/* THE DOCK, drawn into its own node, which stands in the layer above (or at the design stage's foot, under the
          chat and the page). After the layer, so the layer has taken the node in before the dock measures. */}
      {dockUp && dockHome !== null && createPortal(
        <RegionBoundary region="bottom-bar">
          <ComposerDock />
        </RegionBoundary>,
        dockHome,
      )}
      {/* THE DESIGN STAGE, over the lane's whole view: the lane's chat in the column on the left, the place the page's
          sheet draws itself in on the right, and the foot the bar stands in under both. Hidden until the sheet stands in
          its place, so the stage never stands empty over the lane. */}
      {proto && protoNote !== null && (
        <div
          className={css.protoStage}
          data-proto-stage={leaving ? 'leaving' : sheetUp ? 'up' : 'coming'}
          data-proto-away={pageAway === null ? undefined : pageAway.how}
          data-proto-chat-place={chatInColumn ? 'column' : chatAside ? 'aside' : 'stage'}
          data-proto-column={chatInColumn && columnFolded ? 'folded' : undefined}
        >
          {!chatInColumn && !chatAside && protoControls && (
            <div className={css.protoChat} data-proto-chat="">
              <RegionBoundary region="page-chat">
                <PageChat note={protoNote} />
              </RegionBoundary>
            </div>
          )}
          <div ref={lendProtoSheetSlot} className={css.protoSheet} data-proto-sheet-place="" />
          <div ref={lendProtoFooterSlot} className={css.protoFoot} data-proto-footer="" />
        </div>
      )}
      {/* ASSISTANT'S CHAT, on the right side, over the lane's whole view (components/rail/AssistantChat draws itself here). */}
      {assistantOpen && <div ref={lendAssistantSide} className={css.assistantSide} data-assistant-side="" />}
    </div>
  );
}

/** Old saved selections cannot mount Assistant as a lane, even before navigation repairs them. */
export default function Console() {
  useLaneNamesChange();
  const agentId = useStore((s) => s.agent);
  const assistant = useStore((s) => s.projects.some((p) => p.agents.some((a) => a.id === s.agent && isAssistantSeat(p, a, s.laneMap))));
  useLayoutEffect(() => { if (assistant) openAssistantChat(agentId); }, [assistant, agentId]);
  return assistant ? null : <LaneConsole />;
}
