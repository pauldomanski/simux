

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import {
  laneTimeline, TIMELINE_WORDS, waitsOnHim, type LaneTimeline, type TimelineAsks, type TimelineLaneName, type TimelineStep,
} from '../../lib/laneTimeline';
import type { LaneChatModel, NowState } from '../../lib/laneChat';
import { agentAsking } from '../../lib/attention';
import { isAssistantLane } from '../../lib/assistantLane';
import { useLaneNames } from '../../lib/laneNames';
import { useTip } from '../../lib/tips';
import { useStore } from '../../store/useStore';
import css from './TimelineBand.module.css';

/** The band's one height, in points: the Hairline way's. It never changes. */
export const TIMELINE_BAND_HEIGHT = 48;
/** How long the step now takes to fill its segment, in milliseconds: about nine seconds, as the design draws it. */
export const TIMELINE_FILL_MS = 9_000;
/** Where a fill starts and where it rests: it never claims the step is finished. */
const FILL_FROM = 0.05;
const FILL_TO = 0.92;
/** Under Reduce Motion the fill stands still, never under this, so the step now always reads as begun. */
const FILL_STILL_MIN = 0.4;
/** How long the end dot's one ping is on screen: one turn of its ring, on the left side's ping curve. */
export const TIMELINE_PING_MS = 1_600;

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/** Reduce Motion, as the system says it now. */
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Is the window in front and shown? The ring turns only then (the roadmap's own reading, RoadmapSide.tsx). */
function useWindowFront(): boolean {
  const read = () => typeof document === 'undefined' || typeof document.hasFocus !== 'function' || (document.hasFocus() && !document.hidden);
  const [front, setFront] = useState(read);
  useEffect(() => {
    const update = () => setFront(read());
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return front;
}

/** The 10 point ring beside the step now: a quiet track and a quarter arc in clay that turns. */
function Ring(): JSX.Element {
  return (
    <svg className={css.ring} viewBox="0 0 10 10" aria-hidden="true" data-timeline-ring="">
      <circle className={css.ringTrack} cx="5" cy="5" r="4.1" fill="none" strokeWidth="1.3" />
      <circle className={css.ringArc} cx="5" cy="5" r="4.1" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="6.44 19.32" />
    </svg>
  );
}

function Tick(): JSX.Element {
  return (
    <span className={css.tick} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}

/** The mark before the line's words, by the band's state. */
function Lead({ timeline }: { timeline: LaneTimeline }): JSX.Element {
  switch (timeline.state) {
    case 'working': return <Ring />;
    case 'done': return <Tick />;
    default: return <i className={css.hollow} aria-hidden="true" data-timeline-mark="hollow" />;
  }
}

/**
 * THE STEP NOW'S FILL: a transform from where the step has got to toward nine tenths, over what is left of nine
 * seconds, started again for every new step now (the segment is keyed by the step). Stopped while the run waits on his
 * answer; still where it stands under Reduce Motion or while the window is not in front.
 */
function Fill({ since, moving }: { since: number | null; moving: boolean }): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const ran = since === null ? 0 : (Date.now() - since) / TIMELINE_FILL_MS;
    const from = Math.min(FILL_TO, Math.max(FILL_FROM, ran));
    if (!moving || reducedMotion()) {
      el.style.transition = 'none';
      el.style.transform = `scaleX(${Math.max(FILL_STILL_MIN, from).toFixed(3)})`;
      return;
    }
    el.style.transition = 'none';
    el.style.transform = `scaleX(${from.toFixed(3)})`;
    void el.offsetWidth;
    el.style.transition = `transform ${Math.max(0, Math.round((FILL_TO - from) * TIMELINE_FILL_MS))}ms linear`;
    el.style.transform = `scaleX(${FILL_TO})`;
  }, [since, moving]);
  return <i ref={ref} className={css.fill} aria-hidden="true" data-timeline-fill="" />;
}

/** THE LANE'S NOW STATE ON THE BAND (14 Oct 2026): with no roadmap beside the chat, the band is what says the lane's
 *  state, so it carries the chat's own `data-lane-chat-now` word (lib/laneChat `NowState`), as the side and the top card
 *  carried it before it. None while the chat is still being read. */
const NOW_OF: Record<LaneTimeline['state'], NowState | null> = {
  loading: null, idle: 'idle', working: 'working', waits: 'needs', waiting: 'waiting', done: 'done',
};

const MARK_CLASS: Record<TimelineStep['mark'], string> = {
  done: css.done, now: css.now, wait: css.wait, next: css.next,
};

/**
 * THE GOLD DOT AT THE BAND'S END and its one ping. A wait key the band has not seen while this lane was on screen pings
 * the dot once; a lane that comes on screen already waiting shows the dot with no ping, and Reduce Motion pings nothing.
 */
function usePing(lane: string, waits: readonly string[]): number {
  const seen = useRef<{ lane: string; keys: ReadonlySet<string> } | null>(null);
  const [ping, setPing] = useState(0);
  const waitsKey = waits.join('\u0001');
  useEffect(() => {
    const was = seen.current;
    seen.current = { lane, keys: new Set(waits) };
    if (was === null || was.lane !== lane) {
      setPing(0);
      return;
    }
    if (waits.some((key) => !was.keys.has(key)) && !reducedMotion()) setPing((n) => Math.abs(n) + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lane, waitsKey]);
  useEffect(() => {
    if (ping <= 0) return undefined;
    const timer = window.setTimeout(() => setPing((n) => (n === ping ? -n : n)), TIMELINE_PING_MS);
    return () => window.clearTimeout(timer);
  }, [ping]);
  return ping;
}

/** The dot itself, drawn by the band's line; its ping is the band's own memory (`usePing`), so a line that is drawn
 *  again for new words never loses a ping. */
function EndDot({ waits, ping }: { waits: readonly string[]; ping: number }): JSX.Element | null {
  if (waits.length === 0) return null;
  return (
    <span className={css.end} data-timeline-waits="" aria-hidden="true">
      <i className={css.goldDot} />
      {ping > 0 && <i key={ping} className={css.ping} data-timeline-ping="" />}
    </span>
  );
}

export interface TimelineBandProps {
  /** The lane's chat model, the one the chat draws; null while it loads. */
  model: LaneChatModel | null;
  /** The lane's own address, so a lane switch starts the end dot's memory again. */
  lane: string;
  /** The seat, for a request the lane holds on its screen (lib/attention `agentAsking`), which lights the end dot. */
  agentId: string;
  /** His open asks to the lane, as the roadmap reads them (lib/nextAsks); one that waits on him lights the end dot. */
  asks?: TimelineAsks;
  /** How many of the lane's helpers are live: they keep it working, as they keep the roadmap. */
  helpersLive: number;
  /** The clock the minutes are counted to: the chat's own five second tick. */
  now: number;
  /** A lane's name as the estate draws it, for a wait on another lane. */
  name: TimelineLaneName;
  /** THE BAND IS ONE BUTTON (the Drop list, 14 Oct 2026; the design, "The hairline at rest": "With the Hairline setting
   *  the whole band is one button ... a press opens the longer view"): a press, Enter or Space opens or closes the
   *  lane's day (./HairlineView). With none, the band is not a button. */
  onPress?: () => void;
  /** The lane's day is open under the band. */
  open?: boolean;
  /** The band's own node, so a press on it is never read as a press outside the lane's day. */
  bandRef?: Ref<HTMLElement>;
}

export default function TimelineBand({ model, lane, agentId, asks, helpersLive, now, name, onPress, open = false, bandRef }: TimelineBandProps): JSX.Element {
  const tip = useTip();
  /* A request on the lane's screen is read here, in the band alone, so its moves repaint the band and never the chat. */
  useStore((st) => st.attentionVersion);
  useLaneNames();
  const workspace = useStore((s) => s.projects
    .flatMap((project) => project.agents).find((agent) => agent.id === agentId)?.workspace);
   
  const asking = isAssistantLane(workspace) && agentAsking(agentId);
  const waitsList = waitsOnHim(model, asks, asking);
  const waitsKey = waitsList.join('\u0001');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const waits = useMemo(() => waitsList, [waitsKey]);
  const front = useWindowFront();
  const timeline = useMemo(() => laneTimeline(model, helpersLive, now, name), [model, helpersLive, now, name]);
  const ping = usePing(lane, waits);
  /* The line's words, as one key: a change fades the line in again; the minutes ticking on do not. */
  const lineKey = `${timeline.state}\u0001${timeline.lead}\u0001${timeline.action ?? ''}`;
  const spoken = [timeline.lead, timeline.action, timeline.side, waits.length > 0 ? TIMELINE_WORDS.waitsOnYou : null]
    .filter((w): w is string => w !== null && w !== '').join(', ');
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (onPress === undefined || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    onPress();
  };
  return (
    <section
      ref={bandRef}
      className={cx(css.band, onPress !== undefined && css.press, open && css.open)}
      role={onPress !== undefined ? 'button' : undefined}
      tabIndex={onPress !== undefined ? 0 : undefined}
      aria-expanded={onPress !== undefined ? open : undefined}
      onClick={onPress}
      onKeyDown={onPress !== undefined ? onKey : undefined}
      aria-label={`${TIMELINE_WORDS.name}: ${spoken}`}
      data-timeline-band={timeline.state}
      data-lane-chat-now={NOW_OF[timeline.state] ?? undefined}
      data-timeline-still={front ? undefined : ''}
    >
      <div key={lineKey} className={css.line} data-timeline-line="">
        <Lead timeline={timeline} />
        <span className={cx(css.lead, (timeline.state === 'idle' || timeline.state === 'loading') && css.leadQuiet)} data-timeline-lead="">
          {timeline.lead}
        </span>
        {timeline.action !== null && timeline.action !== '' && (
          <>
            <i className={css.sep} aria-hidden="true" />
            <span className={css.action} data-timeline-action="">{timeline.action}</span>
          </>
        )}
        {timeline.side !== null && (
          <span
            className={cx(css.side, !timeline.sideLive && css.sideQuiet)}
            data-timeline-side=""
            data-lane-chat-clock={timeline.sideLive ? '' : undefined}
          >
            {timeline.side}
          </span>
        )}
        <EndDot waits={waits} ping={ping} />
      </div>
      <div className={css.track} aria-hidden="true" data-timeline-track="">
        {timeline.steps.length === 0
          ? <span className={css.segment} data-timeline-step="none" />
          : timeline.steps.map((step) => (
            <span
              key={step.key}
              className={cx(css.segment, MARK_CLASS[step.mark])}
              data-timeline-step={step.mark}
              data-tip={tip(step.words)}
            >
              {(step.mark === 'now' || step.mark === 'wait') && (
                <Fill key={timeline.nowKey ?? step.key} since={timeline.nowSince} moving={step.mark === 'now' && front} />
              )}
            </span>
          ))}
      </div>
    </section>
  );
}
