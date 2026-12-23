

import { memo, useCallback, useLayoutEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { Agent, Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import { projectHost } from '../../lib/lanes';
import { useLaneNames } from '../../lib/laneNames';
import { hqTally } from '../../lib/hq';
import { pressCrewChip, useCrewModel, useProjectHandoffs, type Handoff } from '../../lib/projectChat';
import {
  agentsNarrow, agentsPanelStands, askSideCard, noteAgentsShown, setAgentsPanel, useAgentsPanelHand,
} from '../../lib/projectChatPlace';
import { columnOpenNow, inboxFold, settleInboxFold, useColumnOpenBeside } from '../../lib/inboxFold';
import { useTip } from '../../lib/tips';
import { useRailNotes } from '../rail/railNotes';
import { OneDot, RailFace } from '../rail/RailMarks';
import { dayTime } from '../simple/chatTime';
import { TickIcon } from '../simple/NowCard';
import { countStates, heldModel, liveAgentsOf, readAgent, useReadingsVersion, type HqAgentRead } from '../hq/agentReading';
import { ReadMark } from '../hq/ReadMark';
import { hqStamp } from '../hq/hqWall';
import { GlyphMarkup } from '../avatar/SetGlyph';
import HeadGlyph from '../avatar/HeadGlyph';
import {
  glyphByName, HELPER_MARK, helperClock, helperGlyph, useProjectHelpers, type ProjectHelper, type ProjectHelperLanded,
} from '../../lib/projectHelpers';
import { LENS_WORDS, useProjectLenses, type ProjectLens } from '../../lib/projectLenses';
import { markEscapeSpent } from '../../lib/escapeLayer';
import stage from '../lanestage/LaneStage.module.css';
import keys from '../lanestage/HeadKey.module.css';
import css from './AgentsPanel.module.css';

/** Every word the panel draws or speaks, written once. */
export const AGENTS_PANEL_WORDS = {
  title: 'Agents',
  fold: 'Fold the agents away',
  show: (tally: string): string => (tally === '' ? 'Show the agents' : `Show the agents: ${tally}`),
  thisChat: 'This chat',
  back: 'Back to the agents',
  landed: 'Landed today',
  row: (name: string, line: string): string => `${name}: ${line}. Show its chat beside this one`,
  self: (name: string, line: string): string => `${name}: ${line}. This chat is its own`,
  landedRow: (name: string, at: string, words: string): string => `${name}, ${at}: ${words}`,
  

  helpers: 'Helpers',
  helperRow: (words: string, clock: string | null): string => (clock === null ? `A helper: ${words}` : `A helper, ${clock}: ${words}`),
  helperLanded: (at: string, words: string, found: string): string => `A helper, ${at}: ${words}. ${found}`,
  /** The head's tally with the helpers at work beside the agents: "1 working, 2 helpers". */
  tally: (agents: string, helpers: number): string => {
    const said = helpers === 0 ? '' : helpers === 1 ? '1 helper' : `${helpers} helpers`;
    return [agents, said].filter((part) => part !== '').join(', ');
  },
} as const;

/** The fold key's panel, its divider at the right and its chevron pointing out (the page's `foldR`). */
export function FoldRightGlyph({ open = false }: { open?: boolean }): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false" data-agents-glyph={open ? 'open' : 'fold'}>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M15 5v14" />
      {open ? <path d="M10.8 9.6L8.4 12l2.4 2.4" /> : <path d="M8.4 9.6l2.4 2.4-2.4 2.4" />}
    </svg>
  );
}

/** Keeps one agent's chat followed live while the panel stands, as a handoff card does; it draws nothing. */
function Follow({ host, agent }: { host: string; agent: Agent }): null {
  useCrewModel(host, agent);
  return null;
}

/** EVERY AGENT OF THE PROJECT, READ: the one reading (../hq/agentReading), over what this Mac holds of each chat, which
 *  the panel's own followers keep live. */
export function useProjectReadings(project: Project): HqAgentRead[] {
  const laneMap = useStore((s) => s.laneMap);
  const laneShow = useStore((s) => s.laneShow) as Readonly<Record<string, string>>;
  const attention = useStore((s) => s.attentionVersion);
  const feed = useStore((s) => s.subagentsFeed);
  const presence = useStore((s) => s.hostPresence);
  const absent = useStore((s) => s.absentFacts);
  const statuses = useStore((s) => s.projects);
  const notes = useRailNotes();
  const namer = useLaneNames();
  const version = useReadingsVersion();
  return useMemo(() => {
    void attention; void feed; void presence; void absent; void version;
    const host = projectHost(project);
    const seats = statuses.flatMap((p) => p.agents);
    const now = Date.now();
    return liveAgentsOf(project, laneMap, laneShow)
      .map((a) => readAgent(project, a, notes[a.id], namer, seats, now, heldModel(host, a)));
  }, [project, laneMap, laneShow, notes, namer, attention, feed, presence, absent, statuses, version]);
}

const AgentRowPress = memo(function AgentRowPress({ projectId, read, self }: {
  projectId: string; read: HqAgentRead; self: boolean;
}): JSX.Element {
  const body = (
    <>
      <span className={css.face} aria-hidden="true"><RailFace agentId={read.agent.id} /></span>
      <span className={css.main}>
        <span className={css.name}>
          <span>{read.name}</span>
          {self && <span className={css.tag}>{AGENTS_PANEL_WORDS.thisChat}</span>}
        </span>
        <span className={css.task} data-agents-line="">{read.line}</span>
      </span>
      <ReadMark read={read} className={css.mk} />
    </>
  );
  const cls = `${css.row} ${read.state === 'waiting' ? css.rowWait : ''} ${read.quiet ? css.rowRest : ''}`;
  if (self) {
    return (
      <div className={`${cls} ${css.self}`} data-agents-row={read.agent.id} data-agents-state={read.state} data-agents-self=""
        aria-label={AGENTS_PANEL_WORDS.self(read.name, read.line)} role="group">
        {body}
      </div>
    );
  }
  return (
    <button type="button" className={cls} data-agents-row={read.agent.id} data-agents-state={read.state}
      aria-label={AGENTS_PANEL_WORDS.row(read.name, read.line)} onClick={() => { pressCrewChip(projectId, read.agent.id); }}>
      {body}
    </button>
  );
});

/** What landed today: each job the Lead handed out whose turn ended today, newest first, with its own last words. */
function landedToday(handoffs: readonly Handoff[], now: number): Handoff[] {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return handoffs.filter((h) => h.endedAt !== null && h.endedAt >= day.getTime() && h.landed !== null)
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
}

/** THE INBOX COLUMN STANDS OPEN BESIDE THE STAGE (lib/inboxFold): the column, not folded and not standing away. */
export function useColumnOpen(): boolean {
  return useColumnOpenBeside();
}

/** THE PANEL, OR NOTHING: it stands while the stage has the room, or he brought it in and the inbox column is not open
 *  beside it (lib/projectChatPlace `agentsPanelStands`), and it tells the head whether it stands. A web page beside the
 *  project chat (`pageBeside`, 1 Dec 2026) has the side while it stands there, so the panel steps aside until it goes. */
export function AgentsPanel({ project, leadId, narrow, pageBeside = false }: {
  project: Project; leadId: string; narrow: boolean; pageBeside?: boolean;
}): JSX.Element | null {
  const hand = useAgentsPanelHand(project.id);
  const columnOpen = useColumnOpen();
  const up = agentsPanelStands(hand, narrow, columnOpen, pageBeside);
  useLayoutEffect(() => {
    noteAgentsShown(project.id, up, narrow);
    return () => { noteAgentsShown(project.id, false, narrow); };
  }, [project.id, up, narrow]);
  return up ? <AgentsCard project={project} leadId={leadId} /> : null;
}

/** A glyph of the set or the lane drawings by name, at a size; the plain helper mark for a name neither holds, so a
 *  lens whose Lead named an icon the app does not draw never shows an empty box. */
function NamedGlyph({ name, size }: { name: string; size: number }): JSX.Element | null {
  const own = glyphByName(name);
  const svg = own ?? glyphByName(HELPER_MARK);
  return svg === null ? null : <GlyphMarkup svg={svg} name={own === null ? HELPER_MARK : name} size={size} />;
}

/** ONE HELPER AT WORK: its icon in the face's place, its sentence, how long it has worked and the lens it serves under
 *  it, and the turning ring at the end. Not pressable: what it finds lands below and in the Lead's own words. */
const HelperRow = memo(function HelperRow({ helper, glyph, lens, now }: {
  helper: ProjectHelper; glyph: string; lens: string | null; now: number;
}): JSX.Element {
  const clock = helperClock(helper.since, now);
  return (
    <div className={`${css.row} ${css.helper}`} data-agents-helper={helper.key} role="group"
      aria-label={AGENTS_PANEL_WORDS.helperRow(helper.words, clock)}>
      <span className={`${css.face} ${css.helperFace}`} aria-hidden="true"><NamedGlyph name={glyph} size={17} /></span>
      <span className={css.main}>
        <span className={css.helperWords}>{helper.words}</span>
        {(clock !== null || lens !== null) && (
          <span className={css.helperMeta} aria-hidden="true">
            {clock !== null && <span className={css.helperClock} data-agents-helper-clock="">{clock}</span>}
            {clock !== null && lens !== null && <span className={css.metaDot}>·</span>}
            {lens !== null && <span>{lens}</span>}
          </span>
        )}
      </span>
      <span className={css.mk} aria-hidden="true"><OneDot tone="working" motion="row" /></span>
    </div>
  );
});

/** What landed today, as one list: each job the Lead handed an agent, and each helper that ended with what it found,
 *  newest first. */
type LandedItem =
  | { kind: 'agent'; at: number; handoff: Handoff }
  | { kind: 'helper'; at: number; helper: ProjectHelperLanded };

/** ONE LENS: its icon, its name over its sentence, and when that sentence was written. A press opens it here. */
const LensRowPress = memo(function LensRowPress({ lens, now, onOpen }: {
  lens: ProjectLens; now: number; onOpen: (id: string) => void;
}): JSX.Element {
  return (
    <button type="button" className={`${css.row} ${css.lens}`} data-agents-lens={lens.id}
      aria-label={LENS_WORDS.open(lens.name, lens.says)} onClick={() => { onOpen(lens.id); }}>
      <span className={`${css.face} ${css.lensFace}`} aria-hidden="true"><NamedGlyph name={lens.icon} size={17} /></span>
      <span className={css.main}>
        <span className={css.name}><span>{lens.name}</span></span>
        <span className={css.task}>{lens.says}</span>
      </span>
      {lens.writtenAt !== null && <span className={css.lensAge} aria-hidden="true">{hqStamp(lens.writtenAt, now)}</span>}
    </button>
  );
});

/** A LENS OPENED IN THE PANEL'S OWN CARD: its rows, each a line with its day. */
function LensBody({ lens, now }: { lens: ProjectLens; now: number }): JSX.Element {
  return (
    <div className={css.list} data-agents-lens-open={lens.id}>
      <p className={css.lensSays}>{lens.says}</p>
      {lens.rows.length === 0 ? <p className={css.lensEmpty}>{LENS_WORDS.empty}</p> : lens.rows.map((row, i) => (
        <div key={`${lens.id}:${i}`} className={css.lensRow} data-agents-lens-row="">
          <span className={css.lensRowText}>{row.text}</span>
          {row.at !== null && <span className={css.lensAge}>{hqStamp(row.at, now)}</span>}
        </div>
      ))}
    </div>
  );
}

function AgentsCard({ project, leadId }: { project: Project; leadId: string }): JSX.Element {
  const tip = useTip();
  const host = projectHost(project);
  const reads = useProjectReadings(project);
  const helpers = useProjectHelpers(project);
  const lenses = useProjectLenses(project.id);
  const tally = AGENTS_PANEL_WORDS.tally(hqTally(countStates(reads)), helpers.live.length);
  const handoffs = useProjectHandoffs(project.id);
  const now = helpers.now;
  const named = new Map(reads.map((r) => [r.agent.id, r.name]));
  const lensName = new Map(lenses.map((l) => [l.id, l.name]));
  const landed: LandedItem[] = [
    ...landedToday(handoffs, now).map((h): LandedItem => ({ kind: 'agent', at: h.endedAt ?? h.at, handoff: h })),
    ...helpers.landed.map((h): LandedItem => ({ kind: 'helper', at: h.at, helper: h })),
  ].sort((a, b) => b.at - a.at);
  /* A LENS OPENED HERE stands in the list's place, under a head with the way back, as an agent's chat beside does. */
  const [openLens, setOpenLens] = useState<string | null>(null);
  const lens = openLens === null ? null : lenses.find((l) => l.id === openLens) ?? null;
  const back = useCallback(() => { setOpenLens(null); }, []);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (lens === null || event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    markEscapeSpent();
    back();
  }, [lens, back]);
  const foldKey = (
    <button
      type="button"
      className={keys.key}
      data-agents-fold=""
      aria-label={AGENTS_PANEL_WORDS.fold}
      data-tip={tip(AGENTS_PANEL_WORDS.fold)}
      onClick={() => { setAgentsPanel(project.id, 'folded'); }}
    >
      <FoldRightGlyph />
    </button>
  );
  return (
    <section className={`${stage.card} ${css.panel}`} data-agents-panel={project.id} aria-label={AGENTS_PANEL_WORDS.title}
      onKeyDown={onKeyDown}>
      {reads.map((r) => <Follow key={r.agent.id} host={host} agent={r.agent} />)}
      {lens !== null ? (
        <header className={stage.head} data-agents-head="" data-agents-lens-head={lens.id}>
          <button type="button" className={keys.key} data-agents-lens-back="" aria-label={LENS_WORDS.back}
            data-tip={tip(LENS_WORDS.back)} onClick={back}>
            <HeadGlyph name="back" className={keys.glyph} />
          </button>
          <span className={stage.tile} aria-hidden="true"><NamedGlyph name={lens.icon} size={16} /></span>
          <span className={stage.words}>
            <span className={stage.name}>{lens.name}</span>
            <span className={stage.source}>{LENS_WORDS.section}</span>
          </span>
          <span className={stage.keys}>{foldKey}</span>
        </header>
      ) : (
        <header className={stage.head} data-agents-head="">
          <span className={stage.words}>
            <span className={stage.name}>{AGENTS_PANEL_WORDS.title}</span>
            <span className={stage.source} data-agents-tally="">{tally}</span>
          </span>
          <span className={stage.keys}>
            {foldKey}
          </span>
        </header>
      )}
      <div className={`${stage.body} ${css.body}`}>
        {lens !== null ? <LensBody lens={lens} now={now} /> : (
          <div className={css.list} data-agents-list="">
            {reads.map((r) => <AgentRowPress key={r.agent.id} projectId={project.id} read={r} self={r.agent.id === leadId} />)}
            {helpers.live.length > 0 && (
              <>
                <div className={css.sec} data-agents-sec="helpers">{AGENTS_PANEL_WORDS.helpers}</div>
                {helpers.live.map((h) => (
                  <HelperRow key={h.key} helper={h} glyph={helperGlyph(h, lenses)} now={now}
                    lens={h.lens === null ? null : lensName.get(h.lens) ?? null} />
                ))}
              </>
            )}
            {landed.length > 0 && (
              <>
                <div className={css.sec} data-agents-sec="landed">{AGENTS_PANEL_WORDS.landed}</div>
                {landed.map((item) => {
                  if (item.kind === 'helper') {
                    const h = item.helper;
                    const at = dayTime(h.at);
                    return (
                      <div key={h.key} className={`${css.landed} ${css.landedHelper}`} data-agents-landed-helper={h.key}
                        role="group" aria-label={AGENTS_PANEL_WORDS.helperLanded(at, h.words, h.landed)}>
                        <span className={css.landedMeta}>
                          <span className={css.tick} aria-hidden="true"><TickIcon /></span>
                          <span className={css.landedWhat}>{at} · {h.words}</span>
                        </span>
                        <span className={css.landedWords}>{h.landed}</span>
                      </div>
                    );
                  }
                  const h = item.handoff;
                  const name = named.get(h.agentId) ?? h.agentId;
                  const at = dayTime(h.endedAt ?? h.at);
                  return (
                    <button key={h.key} type="button" className={css.landed} data-agents-landed={h.agentId}
                      aria-label={AGENTS_PANEL_WORDS.landedRow(name, at, h.landed ?? '')}
                      onClick={() => { pressCrewChip(project.id, h.agentId); }}>
                      <span className={css.landedMeta}><span className={css.tick} aria-hidden="true"><TickIcon /></span><span>{name} · {at}</span></span>
                      <span className={css.landedWords}>{h.landed}</span>
                    </button>
                  );
                })}
              </>
            )}
            {lenses.length > 0 && (
              <>
                <div className={css.sec} data-agents-sec="lenses">{LENS_WORDS.section}</div>
                {lenses.map((l) => <LensRowPress key={l.id} lens={l} now={now} onOpen={setOpenLens} />)}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** THE HEAD'S AGENTS KEY (the page's `crewkey`): while the project chat stands and its panel is folded or stands away,
 *  one quiet key at the head's end with the project's one mark and how its agents stand, and one press brings the panel
 *  back. Drawn by the lane's head (components/terminal/AgentHeader) for the Lead of a folded project only. */
export function AgentsKey({ project }: { project: Project }): JSX.Element {
  const tip = useTip();
  const reads = useProjectReadings(project);
  const counts = countStates(reads);
  const tally = hqTally(counts);
  const short = tally.split(', ').slice(0, 2).join(', ');
  const working = counts.working > 0;
  const gold = reads.some((r) => r.tone === 'question' || r.tone === 'read');
  const red = reads.some((r) => r.tone === 'account');
  const said = AGENTS_PANEL_WORDS.show(tally);
  return (
    <button
      type="button"
      className={css.key}
      data-agents-key={project.id}
      aria-label={said}
      data-tip={tip(said)}
      onClick={() => {
        setAgentsPanel(project.id, 'open');
        /* THE NEWEST PRESS WINS, as on the page: on a stage too narrow for the chat and the panel side by side, the
         * inbox column beside it folds to give the panel its room, for the room and never as his fold (lib/inboxFold
         * `nextFold`: the next lane, scope or stage gives it back, and nothing is kept for the next launch); its handle
         * brings it back at once. */
        if (agentsNarrow(project.id) && columnOpenNow()) settleInboxFold({ ...inboxFold().state, folded: true, why: 'room' });
        /* And a web page beside the project chat gives the side back by filling the stage (lib/projectChatPlace, THE PAGE
         * BESIDE THE PROJECT CHAT). */
        askSideCard(project.id);
      }}
    >
      <span className={css.mk} aria-hidden="true">
        {red ? <OneDot tone="account" motion="row" />
          : gold ? <OneDot tone="read" motion="row" working={working} />
            : working ? <OneDot tone="working" motion="row" /> : null}
      </span>
      {short !== '' && <span className={css.keyWords}>{short}</span>}
      <FoldRightGlyph open />
    </button>
  );
}
