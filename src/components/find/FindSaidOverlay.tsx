


import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { openAssistantChat, showAgent, useStore } from '../../store/useStore';
import {
  allSaid, askSaidFocus, findSaid, FIND_ROWS_MOST, lanesStillReading, markedPieces, markSaidStale, readSaid, rowWindow,
  useSaidVersion, type SaidHit, type SaidLane, type SaidTurn,
} from '../../lib/findSaid';
import { projectHost } from '../../lib/lanes';
import { heldLaneTranscript } from '../../lib/laneWork';
import { laneTranscriptFromIntel } from '../../lib/chatWarm';
import { useLaneNames, type LaneNamer } from '../../lib/laneNames';
import { sastWhen } from '../../lib/requestsQueue';
import { isTauri } from '../../lib/pty';
import { runBackToChat } from '../../lib/shortcuts';
import { useModalFocus } from '../../lib/modalFocus';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import SetGlyph from '../avatar/SetGlyph';
import type { Project } from '../../types/estate';
import ov from '../dialogs/overlay.module.css';
import palette from '../palette/CommandPalette.module.css';
import css from './FindSaidOverlay.module.css';

/** Every word the panel says, in one place. */
export const FIND_SAID_WORDS = {
  title: 'Find what you said',
  placeholder: 'Words you said to any lane',
  start: 'Type a few words you said to any lane.',
  none: 'No message of yours has these words yet.',
  keys: 'Up and down move, Enter opens',
  reading: (n: number) => (n === 1 ? 'Still reading 1 lane' : `Still reading ${n} lanes`),
  newest: (n: number) => `The newest ${n} shown`,
  close: 'Close find',
  noTime: 'Time unknown',
} as const;

export function FindSaidOverlay(): JSX.Element | null {
  const open = useStore((s) => s.findSaid);
  return open ? <FindSaidDialog /> : null;
}

/** Every lane in his rail, archived lanes and archived projects included, as find reads them. */
export function saidLanes(projects: readonly Project[], namer: LaneNamer): SaidLane[] {
  const out: SaidLane[] = [];
  for (const project of projects) {
    const host = projectHost(project);
    for (const agent of project.agents) {
      if (!agent.workspace.trim()) continue;
      out.push({
        agentId: agent.id,
        host,
        lane: agent.workspace,
        name: namer.name(agent.workspace, agent.name, host),
        archived: project.archived === true || agent.archived === true,
      });
    }
  }
  /* Lanes at work first, archived lanes last, so the newest words come in first. */
  return [...out.filter((l) => !l.archived), ...out.filter((l) => l.archived)];
}

/** One row's words, the matched ones marked. */
function Words({ hit }: { hit: SaidHit }): JSX.Element {
  const shown = rowWindow(hit);
  return <span className={css.words} data-find-said-words="">
    {markedPieces(shown.text, shown.marks).map((piece, i) => (piece.marked
      ? <mark key={i} className={css.mark} data-find-said-mark="">{piece.text}</mark>
      : <span key={i}>{piece.text}</span>))}
  </span>;
}

export function FindSaidDialog({ read = isTauri() }: { read?: boolean }): JSX.Element {
  const projects = useStore((s) => s.projects);
  const namer = useLaneNames();
  const lanes = useMemo(() => saidLanes(projects, namer), [projects, namer]);
  const lanesNow = useRef(lanes);
  lanesNow.current = lanes;
  const names = useMemo(() => new Map(lanes.map((l) => [l.agentId, l.name])), [lanes]);
  const version = useSaidVersion();
  const [query, setQuery] = useState('');
  const [held, setHeld] = useState(0);
  const [reading, setReading] = useState(read ? lanes.length : 0);
  const input = useRef<HTMLInputElement>(null);
  const rowsRef = useRef(new Map<number, HTMLButtonElement>());

  const panel = useModalFocus(true);
  const close = () => useStore.getState().setFindSaid(false);
  const backdrop = useBackdropDismiss(close);

   
  useEffect(() => {
    if (!read) return undefined;
    let going = true;
    markSaidStale();
    const tick = window.setInterval(() => setReading(lanesStillReading()), 1_000);
    void readSaid({
      lanes: () => lanesNow.current,
      held: heldLaneTranscript,
      name: laneTranscriptFromIntel,
      going: () => going,
    }).finally(() => { if (going) setReading(lanesStillReading()); });
    setReading(lanesStillReading());
    return () => { going = false; window.clearInterval(tick); };
  }, [read]);

  useEffect(() => { input.current?.focus(); }, []);

  const hits = useMemo(() => {
    void version;
    return findSaid(allSaid(), query);
  }, [query, version]);
  const index = hits.length === 0 ? -1 : Math.min(held, hits.length - 1);
  useEffect(() => { rowsRef.current.get(index)?.scrollIntoView?.({ block: 'nearest' }); }, [index]);

  /* The lane comes to the front with its chat in front of its terminal (View, Back to chat's own act), however he left
   * it, so the chat that answers the ask is the one on screen. */
  const open = (turn: SaidTurn) => {
    close();
    if (!openAssistantChat(turn.agentId)) {
      showAgent(turn.agentId);
      runBackToChat(useStore.getState());
    }
    askSaidFocus(turn);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length === 0) return;
      setHeld(Math.max(0, Math.min(hits.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
      return;
    }
    if (event.key === 'Enter' && index >= 0) {
      event.preventDefault();
      open(hits[index].turn);
    }
  };

  const now = Date.now();
  const words = query.trim();
  return <div className={ov.overlay} role="presentation" {...backdrop}>
    <section ref={panel} className={`${ov.panel} ${ov.clip} ${css.panel}`} role="dialog"
      aria-modal="true" aria-label={FIND_SAID_WORDS.title} onKeyDown={onKeyDown} data-find-said="">
      <div className={palette.inputRow}>
        <SetGlyph name="top-search" size={15} className={palette.searchMark} />
        <input
          ref={input}
          className={palette.input}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setHeld(0); }}
          placeholder={FIND_SAID_WORDS.placeholder}
          spellCheck={false}
          role="combobox"
          aria-expanded
          aria-controls="dmux-find-said-rows"
          aria-label={FIND_SAID_WORDS.title}
          aria-activedescendant={index >= 0 ? `dmux-find-said-${index}` : undefined}
          data-find-said-input=""
        />
        <button type="button" className={`mono ${palette.kcap} ${css.esc}`} aria-label={FIND_SAID_WORDS.close} onClick={close}>esc</button>
      </div>
      <div className={css.list} id="dmux-find-said-rows" role="listbox" aria-label={FIND_SAID_WORDS.title}>
        {words === '' && <p className={css.sentence} role="status" data-find-said-start="">{FIND_SAID_WORDS.start}</p>}
        {words !== '' && hits.length === 0 && <p className={css.sentence} role="status" data-find-said-none="">{reading > 0 ? FIND_SAID_WORDS.reading(reading) : FIND_SAID_WORDS.none}</p>}
        {hits.map((hit, i) => (
          <button key={hit.turn.key} type="button" id={`dmux-find-said-${i}`}
            ref={(el) => { if (el) rowsRef.current.set(i, el); else rowsRef.current.delete(i); }}
            className={`${css.row} ${i === index ? css.held : ''}`}
            role="option" aria-selected={i === index} tabIndex={-1}
            data-find-said-row={hit.turn.key}
            onMouseMove={() => { if (i !== index) setHeld(i); }}
            onClick={() => open(hit.turn)}>
            <span className={css.head}>
              <span className={css.lane} data-find-said-lane="">{names.get(hit.turn.agentId) ?? hit.turn.lane}</span>
              <span className={css.when} data-find-said-when="">
                {hit.turn.at === null ? FIND_SAID_WORDS.noTime : sastWhen(hit.turn.at, now)}
              </span>
            </span>
            <Words hit={hit} />
          </button>
        ))}
      </div>
      <div className={palette.footer}>
        <span>{FIND_SAID_WORDS.keys}</span>
        <span className={palette.spacer} />
        {hits.length >= FIND_ROWS_MOST && <span data-find-said-capped="">{FIND_SAID_WORDS.newest(FIND_ROWS_MOST)}</span>}
        {read && reading > 0 && <span data-find-said-reading="">{FIND_SAID_WORDS.reading(reading)}</span>}
      </div>
    </section>
  </div>;
}
