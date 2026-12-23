

import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode,
} from 'react';
import { useStore } from '../../store/useStore';
import { HQ_WORDS, openProjectChatAt } from '../../lib/hq';
import { useHqGist } from '../../lib/hqGistFeed';
import { resetHqTrail, setHqUp } from '../../lib/hqTrail';
import { hostKey } from '../../lib/presence';
import { useLaneNames } from '../../lib/laneNames';
import { useRosterProjects } from '../../lib/rosterKey';
import { railEntries } from '../../lib/railFolders';
import { pressInboxFold, useInboxFold } from '../../lib/inboxFold';
import { useInboxSplit, useWaitingList } from '../../lib/inboxSharesLive';
import { topBarInboxCount } from '../../lib/inboxWaiting';
import { crewLine } from '../../lib/projectChat';
import { projectChatOf, subscribeChats } from '../../lib/projectChatPlace';
import { useSafeView } from '../../lib/safeView';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useTip } from '../../lib/tips';
import { macZone, zoneLabel } from '../../lib/macClock';
import { projectNote, useRailNotes, useRailOpenNotes } from '../rail/railNotes';
import { OneDot, ProjectMark } from '../rail/RailMarks';
import { HqMark } from './HqMark';
import { heldModel, liveAgentsOf, readAgent, useReadingsVersion } from './agentReading';
import {
  hqAge, hqAgo, hqHistoryOf, hqLateLine, hqStamp, hqTodayOf, hqWallColumns, hqWallCompact, hqWallOf,
  type HqCard, type HqProjectRead, type HqRestRow, type HqStreamRow, type HqWallModel,
} from './hqWall';
import css from './HqView.module.css';

/** How long the old words take to fade before the new ones come in, the page's own 230 ms. */
const FADE_MS = 230;
/** How long a closing drawer slides before it leaves the page: the exit length (--dur-exit, 0.18 s). */
const SIDE_EXIT_MS = 180;
/** How often the ages move on between reads: every 30 seconds. */
const TICK_MS = 30 * 1000;

/* ---- SMALL PARTS ---------------------------------------------------------------------------------------------------- */

const ICONS = {
  right: <path d="M9.5 6l6 6-6 6" />,
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  stream: <path d="M5 6.5h14M5 12h10M5 17.5h6" />,
  chat: <path d="M5 6.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5.5L8 19v-3.5H7a2 2 0 0 1-2-2z" />,
} as const;

function Icon({ name, size }: { name: keyof typeof ICONS; size: number }): JSX.Element {
  return (
    <svg className={css.ic} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

/** A clock for the ages: the wall draws again every {@link TICK_MS}, so they keep counting between reads. */
function useTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const at = window.setInterval(() => { setTick((n) => n + 1); }, TICK_MS);
    return () => { window.clearInterval(at); };
  }, []);
  return tick;
}

/** Which projects have their one chat, kept current (lib/projectChatPlace): a number that moves with each change. */
let chatsStamp = 0;
function subscribeChatsStamp(listen: () => void): () => void {
  return subscribeChats(() => { chatsStamp += 1; listen(); });
}
const readChatsStamp = (): number => chatsStamp;
function useChatsStamp(): number {
  return useSyncExternalStore(subscribeChatsStamp, readChatsStamp, readChatsStamp);
}

/**
 * NEW WORDS ARRIVE IN PLACE: when `swap` changes, the old words stay a moment with `out` (they fade and lift), then the
 * new ones come in. While `swap` holds, the children draw as they are, so an age or a mark never waits on it.
 */
function FadeSwap({ swap, className, outClass, children, ...rest }: {
  swap: string; className: string; outClass: string; children: ReactNode; [data: `data-${string}`]: string | undefined;
}): JSX.Element {
  const held = useRef<{ swap: string; node: ReactNode }>({ swap, node: children });
  const [leaving, setLeaving] = useState<ReactNode | null>(null);
  if (held.current.swap === swap) held.current.node = children;
  useLayoutEffect(() => {
    if (held.current.swap === swap) return undefined;
    const old = held.current.node;
    held.current = { swap, node: children };
    /* A second change mid fade keeps the words that were on screen fading, and swaps straight to the newest. */
    setLeaving((was) => was ?? old);
    const at = window.setTimeout(() => { setLeaving(null); }, FADE_MS);
    return () => { window.clearTimeout(at); };
    // The swap key alone decides; the children it holds are read off the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swap]);
  return <span className={`${className} ${leaving !== null ? outClass : ''}`} {...rest}>{leaving ?? children}</span>;
}

/** A gist as the card draws it: the first sentence strong, the second quiet. */
function GistWords({ now, next }: { now: string; next: string | null }): JSX.Element {
  return (
    <>
      <span className={css.s1} data-hq-now="">{now}</span>
      {next !== null && <>{' '}<span className={css.s2} data-hq-next="">{next}</span></>}
    </>
  );
}

/* ---- A CARD --------------------------------------------------------------------------------------------------------- */

interface CardProps {
  card: HqCard;
  now: number;
  safe: boolean;
  /** The words that came in last, while the wall was up: a clay hairline and a clay age. */
  fresh: boolean;
  /** How many times new words have come in while the wall was up: each one a new wash. */
  wash: number;
  drawn: boolean;
  onWords: (projectId: string) => void;
}

const Card = memo(function Card({ card, now, safe, fresh, wash, drawn, onWords }: CardProps): JSX.Element {
  const { project, words, read } = card;
  const gist = words.kind === 'gist' ? words.gist : null;
  const age = gist === null ? null : hqAge(gist.writtenAt, now);
  const said = gist === null ? '' : gist.next === null ? gist.now : `${gist.now} ${gist.next}`;
  const inbox = (): void => { pressInboxFold(false); };
  const tip = useTip();
  const name = (
    <>
      <ProjectMark project={project} size={22} />
      <span className={css.nm}>{project.name}</span>
    </>
  );
  /* THE WORDS: a gist, or the Lead's own line under its small label; in safe view only moving or at rest. */
  const body = safe ? (
    <span className={css.words}><span className={css.s1}>{read.working ? HQ_WORDS.safeMoving : HQ_WORDS.safeQuiet}</span></span>
  ) : (
    <FadeSwap
      swap={gist !== null ? `g${gist.writtenAt}` : `t${words.kind === 'task' ? `${words.eye}|${words.line}` : ''}`}
      className={css.words}
      outClass={css.out}
      data-hq-fallback={gist === null ? '' : undefined}
    >
      {gist !== null ? <GistWords now={gist.now} next={gist.next} />
        : words.kind === 'task' ? <><span className={css.eye}>{words.eye}</span><span className={css.s1}>{words.line}</span></> : null}
    </FadeSwap>
  );
  /* A gist opens its earlier gists; without one, the words open the project's chat as its name does. */
  const press = safe ? null : gist !== null ? () => { onWords(project.id); }
    : read.chat ? () => { openProjectChatAt(project.id, 'hq'); } : null;
  return (
    <article className={`${css.card} ${fresh ? css.fresh : ''}`} data-hq-tile={project.id} data-hq-fresh={fresh ? '' : undefined} aria-label={project.name}>
      {wash > 0 && <span key={wash} className={css.wash} data-hq-wash={wash} aria-hidden="true" />}
      <div className={css.cHead}>
        {read.chat ? (
          <button
            type="button"
            className={css.cName}
            data-hq-tile-head={project.id}
            aria-label={HQ_WORDS.nameSaid(project.name)}
            onClick={() => { openProjectChatAt(project.id, 'hq'); }}
          >
            {name}
            <span className={css.go} aria-hidden="true"><Icon name="right" size={14} /></span>
          </button>
        ) : (
          <span className={`${css.cName} ${css.cNamePlain}`} data-hq-tile-head={project.id}>{name}</span>
        )}
        {age !== null && !safe && (
          <span className={css.age} data-hq-age={project.id} data-tip={tip(HQ_WORDS.changedSaid(age))}>{age.words}</span>
        )}
        <span className={css.marks} data-hq-marks={project.id}>
          {card.yellow === 'both' && (
            <button type="button" className={css.mkKey} data-hq-mark="both" data-tip={tip(HQ_WORDS.newMark)} aria-label={HQ_WORDS.newMarkSaid(project.name)} onClick={inbox}>
              <span className={css.mk}><OneDot tone="read" motion="row" working /></span>
            </button>
          )}
          {card.yellow === 'new' && (
            <button type="button" className={css.mkKey} data-hq-mark="new" data-tip={tip(HQ_WORDS.newMark)} aria-label={HQ_WORDS.newMarkSaid(project.name)} onClick={inbox}>
              <span className={css.mk}><OneDot tone="read" motion="row" /></span>
            </button>
          )}
          {card.yellow === 'open' && (
            <button type="button" className={css.mkKey} data-hq-mark="open" data-tip={tip(HQ_WORDS.openMark)} aria-label={HQ_WORDS.openMarkSaid(project.name)} onClick={inbox}>
              <span className={css.mk}><span className={css.small} /></span>
            </button>
          )}
          {card.ring && (
            <span className={css.mk} data-hq-mark="working" role="img" data-tip={tip(HQ_WORDS.workingMark)} aria-label={HQ_WORDS.workingMark}>
              <OneDot tone="working" motion="row" />
            </span>
          )}
        </span>
      </div>
      {press === null ? (
        <div className={`${css.cBody} ${css.cBodyPlain}`} data-hq-words={project.id}>{body}</div>
      ) : (
        <button
          type="button"
          className={css.cBody}
          data-hq-words={project.id}
          aria-label={gist !== null ? HQ_WORDS.wordsSaid(project.name, said) : HQ_WORDS.nameSaid(project.name)}
          aria-expanded={gist !== null ? drawn : undefined}
          onClick={press}
        >
          {body}
        </button>
      )}
    </article>
  );
});

/* ---- AT REST: THE FOOT ---------------------------------------------------------------------------------------------- */

function RestRow({ row, safe, onWords }: { row: HqRestRow; safe: boolean; onWords: (projectId: string) => void }): JSX.Element {
  const { project, entry, read } = row;
  const inner = (
    <>
      <span className={css.rPic}><ProjectMark project={project} size={18} /></span>
      <span className={css.rw}><b>{project.name}</b>{safe ? null : row.words}</span>
      {row.day !== '' && <span className={css.rd}>{row.day}</span>}
    </>
  );
  const press = safe ? null : entry !== null ? () => { onWords(project.id); }
    : read.chat ? () => { openProjectChatAt(project.id, 'hq'); } : null;
  if (press === null) return <div className={`${css.r} ${css.rPlain}`} data-hq-rest={project.id}>{inner}</div>;
  return (
    <button
      type="button"
      className={css.r}
      data-hq-rest={project.id}
      aria-label={entry !== null ? HQ_WORDS.restSaid(project.name, row.day, row.words) : HQ_WORDS.nameSaid(project.name)}
      onClick={press}
    >
      {inner}
    </button>
  );
}

/* ---- THE DRAWER ----------------------------------------------------------------------------------------------------- */

function StreamRow({ row, first, now, who }: { row: HqStreamRow; first: boolean; now: number; who: boolean }): JSX.Element {
  return (
    <div className={`${css.srow} ${first ? css.srowNow : ''}`} data-hq-stream={row.project.id}>
      <span className={css.sAt}>{hqStamp(row.gist.writtenAt, now)}</span>
      <div className={css.sMain}>
        {who && (
          <div className={css.sWho}>
            <ProjectMark project={row.project} size={18} />
            <span>{row.project.name}</span>
          </div>
        )}
        <div className={css.sWords}><GistWords now={row.gist.now} next={row.gist.next} /></div>
      </div>
    </div>
  );
}

function Side({ at, leaving, model, now, onClose, onToday }: {
  at: string; leaving: boolean; model: HqWallModel; now: number; onClose: () => void; onToday: () => void;
}): JSX.Element | null {
  const zone = zoneLabel(macZone(), now);
  const tip = useTip();
  const close = (
    <button type="button" className={css.xKey} data-hq-side-close="" aria-label={HQ_WORDS.close} data-tip={tip(HQ_WORDS.closeTip)} onClick={onClose}>
      <Icon name="x" size={15} />
    </button>
  );
  const frame = (label: string, head: ReactNode, list: ReactNode, foot: ReactNode = null): JSX.Element => (
    <aside className={`${css.side} ${leaving ? css.sideLeaving : ''}`} data-hq-side={at} data-hq-side-leaving={leaving ? '' : undefined} aria-label={label}>
      <div className={css.pHead}>{head}{close}</div>
      <div className={css.pList}>{list}</div>
      {foot}
    </aside>
  );
  if (at === 'today') {
    const rows = hqTodayOf(model, now);
    return frame(
      HQ_WORDS.todayTitle,
      <>
        <HqMark size={26} />
        <div className={css.pWho}><div className={css.pTitle}>{HQ_WORDS.todayTitle}</div><div className={css.pSub}>{HQ_WORDS.todaySub(zone)}</div></div>
      </>,
      rows.length === 0 ? <p className={css.nSay}>{HQ_WORDS.todayEmpty}</p>
        : rows.map((row, i) => <StreamRow key={`${row.project.id}:${row.gist.writtenAt}`} row={row} first={i === 0} now={now} who />),
    );
  }
  const card = model.cards.find((c) => c.project.id === at);
  const resting = card === undefined ? model.rest.find((r) => r.project.id === at) : undefined;
  const one = card ?? resting;
  if (one === undefined || one.entry === null) return null;
  const { project, entry } = one;
  const rows = hqHistoryOf(project, entry);
  return frame(
    project.name,
    <>
      <ProjectMark project={project} size={26} />
      <div className={css.pWho}>
        <div className={css.pTitle}>{project.name}</div>
        <div className={css.pSub}>{resting !== undefined ? HQ_WORDS.restSub(resting.day) : HQ_WORDS.projectSub(zone)}</div>
      </div>
    </>,
    rows.map((row, i) => <StreamRow key={row.gist.writtenAt} row={row} first={i === 0} now={now} who={false} />),
    <div className={css.pFoot}>
      {one.read.chat && (
        <button type="button" className={css.door} data-hq-side-chat={project.id} onClick={() => { openProjectChatAt(project.id, 'hq'); }}>
          <Icon name="chat" size={14} /><span>{HQ_WORDS.openChat}</span>
        </button>
      )}
      <button type="button" className={`${css.door} ${css.doorPlain}`} data-hq-side-today="" onClick={onToday}>{HQ_WORDS.wholeToday}</button>
    </div>,
  );
}

/* ---- THE WALL ------------------------------------------------------------------------------------------------------- */

export default function HqView(): JSX.Element {
  const roster = useRosterProjects();
  /* THE LEFT SIDE'S OWN ORDER (lib/railFolders `railEntries`, as rail/EstateRail lays its list): his saved order and his
   * folders, each folder's projects in its place, archived projects left out. */
  const folders = useStore((s) => s.folders);
  const railOrder = useStore((s) => s.railOrder);
  const projects = useMemo(() => {
    const byId = new Map(roster.map((p) => [p.id, p] as const));
    return railEntries(roster, { folders, railOrder })
      .flatMap((e) => (e.kind === 'project' ? [e.projectId] : e.projectIds))
      .flatMap((id) => { const p = byId.get(id); return p === undefined || p.archived === true ? [] : [p]; });
  }, [roster, folders, railOrder]);
  const laneMap = useStore((s) => s.laneMap);
  const laneShow = useStore((s) => s.laneShow) as Readonly<Record<string, string>>;
  /* Every reading his marks and the Lead's line draw from, so a change to any of them draws the wall again. */
  const attention = useStore((s) => s.attentionVersion);
  const feed = useStore((s) => s.subagentsFeed);
  const presence = useStore((s) => s.hostPresence);
  const absent = useStore((s) => s.absentFacts);
  const statuses = useStore((s) => s.projects);
  const notes = useRailNotes();
  const openNotes = useRailOpenNotes();
  const split = useInboxSplit();
  const namer = useLaneNames();
  const version = useReadingsVersion();
  const chats = useChatsStamp();
  const tick = useTick();
  const waiting = useWaitingList();
  const read = useStore((s) => s.answers.kind === 'read');
  const forYou = useMemo(() => (read ? topBarInboxCount(waiting) : 0), [read, waiting]);
  const fold = useInboxFold();
  const safe = useSafeView();
  const tip = useTip();
  const now = Date.now();
  const gist = useHqGist(now);

  /* SIMUX'S OWN READING OF EACH PROJECT: the ring, the two gold marks, its chat, and its Lead's own line. Each agent is
   * read from the store's live list (`statuses`), never from the roster above it: the roster keeps its identity while
   * only a seat's status moves (lib/rosterKey), so its agents carry the status they had when the roster last changed,
   * and a lane that started work since would never turn its ring. */
  const reads = useMemo<ReadonlyMap<string, HqProjectRead>>(() => {
    void attention; void feed; void presence; void absent; void version; void chats; void tick;
    const at = Date.now();
    const live = new Map(statuses.map((p) => [p.id, p] as const));
    const seats = statuses.flatMap((p) => p.agents);
    const out = new Map<string, HqProjectRead>();
    for (const listed of projects) {
      const project = live.get(listed.id) ?? listed;
      const host = hostKey(project);
      const agents = liveAgentsOf(project, laneMap, laneShow);
      const agentReads = agents.map((a) => readAgent(project, a, notes[a.id], namer, seats, at, heldModel(host, a)));
      const leadId = projectChatOf(project.id)?.lead ?? null;
      const leadAt = Math.max(0, agents.findIndex((a) => a.id === leadId));
      const lead = agents[leadAt];
      const leadRead = agentReads[leadAt];
      const working = agentReads.some((r) => r.state === 'working');
      out.set(project.id, {
        working,
        fresh: (projectNote(split, project.id)?.n ?? 0) > 0,
        open: agents.some((a) => openNotes.has(a.id)),
        chat: projectChatOf(project.id) !== null,
        lead: lead === undefined || leadRead === undefined ? null : {
          name: leadRead.name,
          task: crewLine(heldModel(host, lead), leadRead.state === 'working').words,
          working: leadRead.state === 'working',
          line: leadRead.line,
        },
      });
    }
    return out;
  }, [projects, laneMap, laneShow, notes, openNotes, split, namer, attention, feed, presence, absent, statuses, version, chats, tick]);
  const model = useMemo(() => hqWallOf(projects, reads, gist, now),
    // The wall's words move with the feed's own reading and the clock's tick, never with each render's Date.now().
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, reads, gist.kind, gist.kind === 'fresh' || gist.kind === 'late' ? gist.projects : null, tick]);

  /* THE WALL SAYS IT STANDS (lib/hqTrail): Esc on it is spent and goes nowhere, and the path down starts here. */
  useLayoutEffect(() => {
    setHqUp(true);
    resetHqTrail();
    return () => { setHqUp(false); };
  }, []);

  /* HOW MANY COLUMNS, AND HOW CLOSE THE MEASURES, read off the wall's own width (its scrollbar included, so a scrollbar
   * that comes and goes never moves the count). */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return undefined;
    const measure = (): void => {
      const style = window.getComputedStyle(wrap);
      const inner = wrap.offsetWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      setWidth((was) => (was === inner ? was : inner));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(wrap);
    return () => { watch.disconnect(); };
  }, []);
  const cols = hqWallColumns(width);
  const compact = hqWallCompact(width);

  /* A NEW GIST ARRIVES IN PLACE: the project whose words changed while the wall was up takes the wash and the clay age;
   * the first words the wall draws arrive quietly. */
  const sig = gist.kind === 'fresh' || gist.kind === 'late'
    ? [...gist.projects].map(([id, p]) => `${id}:${p.gist.writtenAt}`).join('|') : '';
  const seen = useRef<Map<string, number> | null>(null);
  const [arrived, setArrived] = useState<{ fresh: string | null; wash: Readonly<Record<string, number>> }>({ fresh: null, wash: {} });
  useEffect(() => {
    if (sig === '') return;
    const nowSeen = new Map(sig.split('|').map((pair) => {
      const cut = pair.lastIndexOf(':');
      return [pair.slice(0, cut), Number(pair.slice(cut + 1))] as const;
    }));
    const was = seen.current;
    seen.current = nowSeen;
    if (was === null) return;
    let newest: { id: string; at: number } | null = null;
    const moved: string[] = [];
    for (const [id, at] of nowSeen) {
      const before = was.get(id);
      if (before !== undefined && at <= before) continue;
      moved.push(id);
      if (newest === null || at > newest.at) newest = { id, at };
    }
    if (newest === null) return;
    const freshId = newest.id;
    setArrived((prev) => {
      const wash = { ...prev.wash };
      for (const id of moved) wash[id] = (wash[id] ?? 0) + 1;
      return { fresh: freshId, wash };
    });
  }, [sig]);

  /* THE DRAWER: the day's stream, or one project's earlier gists, sliding in over the wall and out again. Its presses are
   * steady across draws, so a card that has not changed is not drawn again for them. */
  const [side, setSide] = useState<{ at: string; leaving: boolean } | null>(null);
  const words = model.feed === 'fresh' || model.feed === 'late';
  const sideOpen = side !== null && !side.leaving ? side.at : null;
  const sideNow = useRef(sideOpen);
  sideNow.current = sideOpen;
  const leaveTimer = useRef<number | null>(null);
  const openSide = useCallback((at: string): void => {
    if (leaveTimer.current !== null) { window.clearTimeout(leaveTimer.current); leaveTimer.current = null; }
    setSide({ at, leaving: false });
  }, []);
  const closeSide = useCallback((): void => {
    setSide((was) => (was === null || was.leaving ? was : { at: was.at, leaving: true }));
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => { leaveTimer.current = null; setSide(null); }, SIDE_EXIT_MS);
  }, []);
  const toggleSide = useCallback((at: string): void => {
    if (sideNow.current === at) closeSide(); else openSide(at);
  }, [openSide, closeSide]);
  const openToday = useCallback((): void => { openSide('today'); }, [openSide]);
  useEffect(() => () => { if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current); }, []);
  /* Esc closes the drawer first; the wall itself spends the next one (lib/chatHome, HQ is the top). */
  useEffect(() => {
    if (sideOpen === null) return undefined;
    return armEscapeLayer(() => { closeSide(); });
  }, [sideOpen, closeSide]);
  /* Safe view, a feed with no words, or a project whose words have gone leaves nothing for the drawer to show. */
  const sideHolds = sideOpen === null || sideOpen === 'today'
    || [...model.cards, ...model.rest].some((one) => one.project.id === sideOpen && one.entry !== null);
  useEffect(() => {
    if (sideOpen !== null && (safe || !words || !sideHolds)) closeSide();
  }, [safe, words, sideHolds, sideOpen, closeSide]);

  /* THE HEAD'S LINE: the newest change anywhere, the late line, or what stands in for the feed. */
  const zone = zoneLabel(macZone(), now);
  const lineState = safe ? 'safe' : model.feed;
  const latest = model.latest;
  let eye: string | null = null;
  let line: ReactNode;
  let lineKey: string;
  if (safe) { line = HQ_WORDS.safeLine; lineKey = 'safe'; }
  else if (model.feed === 'missing') { eye = HQ_WORDS.missingEye; line = HQ_WORDS.missingLine; lineKey = 'missing'; }
  else if (model.feed === 'reading') { line = HQ_WORDS.readingLine; lineKey = 'reading'; }
  else if (model.feed === 'late' && gist.kind === 'late') {
    eye = HQ_WORDS.lateEye;
    line = hqLateLine(gist.readAt, now, zone);
    lineKey = `late${gist.readAt}`;
  } else if (latest === null) { line = HQ_WORDS.noLatest; lineKey = 'none'; }
  else {
    eye = HQ_WORDS.latestEye(hqAgo(latest.gist.writtenAt, now));
    line = <><b>{latest.project.name}</b>{latest.gist.now}</>;
    lineKey = `${latest.project.id}:${latest.gist.writtenAt}`;
  }
  const lineInner = (
    <>
      <span className={css.pulse} aria-hidden="true" />
      {safe ? (
        <span className={css.ltIn}><span className={css.ltWords}>{line}</span></span>
      ) : (
        <FadeSwap swap={lineKey} className={css.ltIn} outClass={css.out}>
          {eye !== null && <span className={css.ltEye}>{eye}</span>}
          <span className={css.ltWords}>{line}</span>
        </FadeSwap>
      )}
    </>
  );
  const columnOpen = fold.column !== 'none' && !fold.state.folded;

  return (
    <section
      className={`${css.hq} ${compact ? css.compact : ''}`}
      data-hq=""
      data-hq-feed={model.feed}
      data-hq-cols={cols}
      aria-label={HQ_WORDS.wall}
    >
      <header className={css.head} data-hq-head="">
        <span className={css.hqName}>
          <HqMark size={36} />
          <span className={css.hName}>{HQ_WORDS.name}</span>
        </span>
        <span className={css.hSep} aria-hidden="true" />
        {words && !safe ? (
          <button
            type="button"
            className={css.latest}
            data-hq-latest={lineState}
            aria-label={HQ_WORDS.latestSaid}
            aria-expanded={sideOpen === 'today'}
            onClick={() => { toggleSide('today'); }}
          >
            {lineInner}
          </button>
        ) : (
          <span className={`${css.latest} ${css.latestPlain}`} data-hq-latest={lineState}>{lineInner}</span>
        )}
        <span className={css.hDoors}>
          {words && !safe && (
            <button
              type="button"
              className={css.hDoor}
              data-hq-door="today"
              aria-pressed={sideOpen === 'today'}
              data-tip={tip(HQ_WORDS.todayTip)}
              onClick={() => { toggleSide('today'); }}
            >
              <Icon name="stream" size={14} />
              <span>{HQ_WORDS.today}</span>
            </button>
          )}
          <button
            type="button"
            className={`${css.hDoor} ${forYou > 0 ? '' : css.hDoorNone}`}
            data-hq-door="foryou"
            aria-pressed={columnOpen}
            aria-label={HQ_WORDS.forYouSaid(forYou)}
            data-tip={tip(HQ_WORDS.forYouTip)}
            onClick={() => { pressInboxFold(columnOpen); }}
          >
            {forYou > 0 && <span className={css.mk}><OneDot tone="read" motion="row" /></span>}
            <span>{HQ_WORDS.forYou(forYou)}</span>
          </button>
        </span>
      </header>
      <div className={css.below}>
        <div
          className={css.wallWrap}
          ref={wrapRef}
          data-hq-wall=""
          onClick={(e) => { if (sideOpen !== null && (e.target as Element).closest('button') === null) closeSide(); }}
        >
          {model.cards.length === 0 && model.rest.length === 0 ? (
            <p className={css.empty}>{HQ_WORDS.empty}</p>
          ) : (
            <div className={`${css.wall} ${css[`cols${cols}`]}`}>
              {model.cards.map((card) => (
                <Card
                  key={card.project.id}
                  card={card}
                  now={now}
                  safe={safe}
                  fresh={arrived.fresh === card.project.id}
                  wash={arrived.wash[card.project.id] ?? 0}
                  drawn={sideOpen === card.project.id}
                  onWords={toggleSide}
                />
              ))}
            </div>
          )}
          {model.rest.length > 0 && (
            <div className={css.restSec} data-hq-rests="">
              <div className={css.restHead}>{HQ_WORDS.restHead}</div>
              <div className={`${css.rest} ${css[`cols${cols}`]}`}>
                {model.rest.map((row) => <RestRow key={row.project.id} row={row} safe={safe} onWords={toggleSide} />)}
              </div>
            </div>
          )}
        </div>
        {side !== null && !safe && words && (
          <Side at={side.at} leaving={side.leaving} model={model} now={now} onClose={closeSide} onToday={openToday} />
        )}
      </div>
    </section>
  );
}
