// Assistant's one chat belongs to her corner. It never selects or mounts a stage lane.
//
// IT STANDS ON THE RIGHT SIDE, LIKE ANY LANE'S CHAT (the folding inbox page; the SIMUX lead, 13 Nov 2026, 23:0xZ: "when
// Assistant is pressed, her chat opens on the RIGHT side like any lane's chat"): while the console lends its place
// (lib/assistantSide), her chat draws itself there, over the lane's own view, with her name and Close in its head and no
// backdrop; her row stays at the foot of the left side. A window with no console keeps the floating sheet below.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { Agent, Project } from '../../types/estate';
import { closeAssistantChat, useStore } from '../../store/useStore';
import { assistantSeatFor } from '../../lib/assistantSeat';
import { ASSISTANT_LANE_NOW } from '../../lib/assistantLane';
import { seatFamily } from '../../lib/seats';
import { projectHost } from '../../lib/lanes';
import { useLaneNamesChange } from '../../lib/laneNames';
import { heldLaneTranscript, TRANSCRIPTS_NAMED_KEPT } from '../../lib/laneWork';
import { laneTranscriptFromIntel } from '../../lib/chatWarm';
import { useLaneChat, type LaneTranscriptRef } from '../../lib/laneChatFollow';
import { armEscapeLayer } from '../../lib/escapeLayer';
import LaneChat, { CHAT_LOAD_BOUND_MS } from '../simple/LaneChat';
import { useCodexLaneChat } from '../../lib/codexChat';
import { useModalFocus } from '../../lib/modalFocus';
import { useAssistantSide } from '../../lib/assistantSide';
import { passPane } from './PassBox';
import { CrewSideBox } from '../projectChat/CrewSideBox';
import AssistantStrip from './AssistantStrip';
import css from './AssistantChat.module.css';

function close() {
  closeAssistantChat();
}

function AssistantChatView({ project, agent }: { project: Project; agent: Agent }) {
  const host = projectHost(project);
  const [refs, setRefs] = useState<readonly LaneTranscriptRef[]>(() => {
    const held = heldLaneTranscript(host, agent.workspace);
    return held === null ? [] : [held];
  });
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [late, setLate] = useState(false);
  /* ON THE RIGHT SIDE when the console lends its place, as any lane's chat stands; else the floating sheet, which holds
   * the keyboard as a dialog does. */
  const side = useAssistantSide();
  const panel = useModalFocus(side === null, { onOpenerLost: () => document.querySelector<HTMLElement>('[data-assistant-corner]')?.focus() });
  const ptyId = useStore((s) => passPane(s.sessions, agent.id)?.ptyId || null);
  const [position, setPosition] = useState<CSSProperties>({});
  const claude = agent.runtime === 'Claude Code';
  const transcript = useLaneChat(host, claude ? refs[0] ?? null : null, claude ? refs.slice(1) : []);
  const codex = useCodexLaneChat(host, agent.workspace, agent.runtime === 'Codex');
  const source = agent.runtime === 'Codex' ? (codex?.kind === 'chat' ? codex.read : null) : transcript;
  const ready = source?.kind === 'ready';
  useEffect(() => {
    setLate(false);
    if (ready) return;
    const timer = window.setTimeout(() => setLate(true), CHAT_LOAD_BOUND_MS);
    return () => window.clearTimeout(timer);
  }, [ready, host, agent.workspace, retry]);

  // The corner has no dock to discover the current transcript. Read it here, including after a handoff.
  useEffect(() => {
    if (agent.runtime !== 'Claude Code') return;
    let live = true;
    let busy = false;
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = await laneTranscriptFromIntel(host, agent.workspace);
        if (!live) return;
        setFailed(next === null);
        if (next !== null) setRefs((was) => JSON.stringify(was[0]) === JSON.stringify(next) ? was
          : [next, ...was.filter((old) => old.transcript !== next.transcript)].slice(0, TRANSCRIPTS_NAMED_KEPT));
      } catch { if (live) setFailed(true); }
      finally { busy = false; }
    };
    void read();
    const timer = window.setInterval(() => { void read(); }, 3_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [host, agent.workspace, agent.runtime, retry]);

  // A panel with a dialog role also works on macOS 11 WebKit, without the native dialog API.
  useLayoutEffect(() => {
    const place = () => {
      const box = document.querySelector('[data-assistant-corner]')?.getBoundingClientRect();
      const left = box && box.width > 0 ? Math.max(12, box.left) : 12;
      const bottom = box && box.height > 0 ? Math.max(12, window.innerHeight - box.top + 8) : 96;
      setPosition({ '--assistant-chat-left': `${left}px`, '--assistant-chat-bottom': `${bottom}px` } as CSSProperties);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);

  useEffect(() => armEscapeLayer(close), []);
  const unreadable = !ready && (late || failed || source?.kind === 'unavailable' || codex?.kind === 'failed');
  /* On the right side her box takes the keyboard as she opens, as a lane's message box does when its chat comes up. */
  const sideRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (side === null) return;
    sideRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true });
  }, [side]);
  /* HER STATUS LINE UNDER HER BOX (ask 178ec6, 16 Nov 2026; rail/AssistantStrip): her own seat's Context, 5 hours and 7 days,
   * as the dock drew them under her box until 13 Nov, read for her lane as named now, never for the lane in front. This
   * chat is only ever hers (assistantSeatFor), so her lane is ASSISTANT_LANE_NOW whatever address the seat was saved under, an old
   * address or one known only through the lane map. */
  

  const strip = (
    <AssistantStrip className={css.strip} host={host} lane={ASSISTANT_LANE_NOW} family={seatFamily(agent.runtime)}
      session={claude ? refs[0]?.sessionId ?? null : null} seat={agent} projectName={project.name}
      transcript={claude ? refs[0] ?? null : null} />
  );
  if (side !== null) {
    return createPortal(
      <div ref={sideRef} className={css.side} role="region" aria-label="Assistant's chat" data-assistant-chat="" data-assistant-chat-place="right">
        <header className={css.sideHead}>
          <strong className={css.sideName}>Assistant</strong>
          <button type="button" className={css.sideClose} onClick={close} aria-label="Close Assistant's chat">
            Close<kbd className={css.sideKey}>Esc</kbd>
          </button>
        </header>
        <div className={css.thread}>
          <LaneChat project={project} agent={agent} ptyId={ptyId} read={source} bare
            failed={unreadable}
            onOpenElsewhere={close} />
        </div>
        {unreadable && <div className={css.retry}>
          <button type="button" onClick={() => { setRetry((value) => value + 1); }}>Try again</button>
        </div>}
        <CrewSideBox agentId={agent.id} name="Assistant" line="assistant" />
        {strip}
      </div>, side,
    );
  }
  return createPortal(
    <>
    <div className={css.backdrop} aria-hidden="true" onClick={close} />
    <div ref={panel} className={css.panel} style={position} role="dialog" aria-modal="true" aria-label="Assistant's chat" data-assistant-chat="">
      <header className={css.head}>
        <strong>Assistant</strong>
        <button type="button" onClick={close} aria-label="Close Assistant's chat">Close</button>
      </header>
      <div className={css.thread}>
        <LaneChat project={project} agent={agent} ptyId={ptyId} read={source} bare
          failed={unreadable}
          onOpenElsewhere={close} />
      </div>
      {unreadable && <div className={css.retry}>
        <button type="button" onClick={() => { setRetry((value) => value + 1); }}>Try again</button>
      </div>}
      <CrewSideBox agentId={agent.id} name="Assistant" line="assistant" />
      {strip}
    </div>
    </>, document.body,
  );
}

export default function AssistantChat() {
  useLaneNamesChange();
  const id = useStore((s) => s.assistantChatAgent ?? null);
  const projects = useStore((s) => s.projects);
  const laneMap = useStore((s) => s.laneMap);
  const assistant = id === null ? null : assistantSeatFor({ projects, laneMap }, id);
  const missing = id !== null && assistant === null;
  useLayoutEffect(() => { if (missing) closeAssistantChat(); }, [missing]);
  return assistant === null ? null : <AssistantChatView key={assistant.seat.id} project={assistant.project} agent={assistant.seat} />;
}
