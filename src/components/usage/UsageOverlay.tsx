


import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useStore } from '../../store/useStore';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { ESTATE_HOST } from '../../lib/seats';
import { sastWhen } from '../../lib/requestsQueue';
import {
  fetchUsageDashboard,
  sharePercent,
  tokensShort,
  type ClaudeMix,
  type UsageDashboard,
  type UsageHour,
  type UsageKind,
  type UsageLane,
  type UsageView,
  type UsageWindow,
} from '../../lib/usageDashboard';
import { useLaneNames } from '../../lib/laneNames';
import css from './UsageOverlay.module.css';
import { macOffsetMs, macZoneWord } from '../../lib/macClock';

/* ------------------------------------------------------------------------------------------------ words */

/** The window switch, in the order the picture draws it. Today is where it opens. */
export const USAGE_WINDOW_WORDS: ReadonlyArray<{ window: UsageWindow; word: string }> = [
  { window: '5h', word: 'Last 5 hours' },
  { window: 'today', word: 'Today' },
  { window: '7d', word: '7 days' },
];

export const USAGE_BUILDING_LINE = 'Usage is being read for the first time. It appears within the hour.';
export const USAGE_UNAVAILABLE_LINE = 'Usage could not be read.';
/** The app's missing transport sentence, in the words the account meter uses for the same answer. */
export const USAGE_TRANSPORT_LINE = 'SSH is not installed on this Mac, so the workspace server could not be reached.';
export const USAGE_READING_LINE = 'Reading usage.';
export const USAGE_COUNTING_LINE =
  'Claude counts output tokens. Codex counts every token of a session, input included, in the hour it started. The advisor counts calls.';

/** The four Claude series, bottom of the stack to top: the order the colours were validated in as neighbours. */
const SERIES = [
  { key: 'opus_sub', name: 'Opus 5.5 sub-agents', swatch: 'sub' },
  { key: 'opus_main', name: 'Opus 5.5 in lanes', swatch: 'main' },
  { key: 'sonnet', name: 'Sonnet 5.5', swatch: 'sonnet' },
  { key: 'other', name: 'Other Claude', swatch: 'other' },
] as const;
type SeriesKey = typeof SERIES[number]['key'];
type Swatch = typeof SERIES[number]['swatch'] | 'one';

const SWATCH_VAR: Record<Swatch, string> = {
  sub: 'var(--usage-sub)',
  main: 'var(--usage-main)',
  sonnet: 'var(--usage-sonnet)',
  other: 'var(--usage-other)',
  one: 'var(--usage-one)',
};

/** "1 hour", "14 hours". */
function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** An hour key of the feed ("2026-09-30T22") as the moment it starts, or NaN. */
function hourStart(hour: string): number {
  return Date.parse(`${hour}:00:00Z`);
}

/** The Mac's wall clock of an hour key: its hour and its day. */
function sastParts(hour: string): { hour: number; day: string; date: number } | null {
  const at = hourStart(hour);
  if (!Number.isFinite(at)) return null;
  const d = new Date(at + macOffsetMs(at));
  return { hour: d.getUTCHours(), day: DAYS[d.getUTCDay()], date: d.getUTCDate() };
}

function hh(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/* ------------------------------------------------------------------------------------------------ the overlay */

export function UsageOverlay(): JSX.Element | null {
  const open = useStore((s) => s.usage);
  return open ? <UsageSheet /> : null;
}

function UsageSheet(): JSX.Element {
  const [win, setWin] = useState<UsageWindow>('today');
  const [shown, setShown] = useState<UsageDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'lane' | 'task'>('lane');
  /* THE LAST ASK WINS. A slow answer for a window he has already left is dropped, never drawn over the new one. */
  const ticket = useRef(0);

  useEffect(() => {
    const mine = ++ticket.current;
    setLoading(true);
    void fetchUsageDashboard(ESTATE_HOST, win)
      .catch((err: unknown): UsageDashboard => ({
        state: 'unavailable', detail: err instanceof Error ? err.message : String(err),
      }))
      .then((answer) => {
        if (ticket.current !== mine) return;
        setShown(answer);
        setLoading(false);
      });
  }, [win]);
  useEffect(() => () => { ticket.current += 1; }, []);

  const close = useCallback(() => useStore.getState().setUsage(false), []);
  useEffect(() => armEscapeLayer(() => close()), [close]);
  const panel = useModalFocus(true);

  const view = shown?.state === 'ready' ? shown : null;
  return (
    <div ref={panel} className={css.sheet} role="dialog" aria-modal="true" aria-label="Token usage"
      data-usage-sheet="" data-usage-state={shown === null ? 'loading' : shown.state}
      data-usage-loading={loading ? '' : undefined}>
      <header className={css.head}>
        <div className={css.titles}>
          <span className={css.eyebrow}>Usage</span>
          <div className={css.titleRow}>
            <h2 className={css.title}>Token usage</h2>
            {view && <span className={css.label} data-usage-label="">{`${view.label}, as of the last full hour`}</span>}
          </div>
        </div>
        <span className={css.spacer} />
        <div className={css.seg} role="group" aria-label="Window">
          {USAGE_WINDOW_WORDS.map(({ window: each, word }) => (
            <button key={each} type="button" className={css.segButton} aria-pressed={each === win}
              data-usage-window={each} onClick={() => setWin(each)}>{word}</button>
          ))}
        </div>
        <button type="button" className={css.close} onClick={close} aria-label="Close the usage dashboard"
          data-usage-close="">
          <kbd className={css.kbd}>esc</kbd>
          <span>Close</span>
          <span className={css.x} aria-hidden="true">{'×'}</span>
        </button>
      </header>
      {view
        ? <Board view={view} tab={tab} onTab={setTab} dim={loading} />
        : <Plain answer={shown} />}
      <footer className={css.foot} data-usage-foot="">
        <span className={css.footLine}>{USAGE_COUNTING_LINE}</span>
        <span className={css.spacer} />
        {view && view.readAt && (
          <span className={css.footLine} data-usage-read-at="">
            {`Server lanes and the hub desk, read at ${readAtWords(view.readAt)}`}
          </span>
        )}
      </footer>
      {view && view.notes.length > 0 && (
        <p className={css.notes} data-usage-notes="">{view.notes.join(' ')}</p>
      )}
    </div>
  );
}

function readAtWords(readAt: string): string {
  const at = Date.parse(readAt);
  return Number.isFinite(at) ? sastWhen(at, Date.now()) : readAt;
}

/** Every answer but a ready view: one calm sentence, and the detail under it when there is one. */
function Plain({ answer }: { answer: UsageDashboard | null }): JSX.Element {
  let line = USAGE_READING_LINE;
  let detail: string | null = null;
  if (answer?.state === 'building') line = USAGE_BUILDING_LINE;
  if (answer?.state === 'unavailable') { line = USAGE_UNAVAILABLE_LINE; detail = answer.detail; }
  if (answer?.state === 'transportMissing') { line = USAGE_UNAVAILABLE_LINE; detail = USAGE_TRANSPORT_LINE; }
  return (
    <div className={css.plain} role="status">
      <p className={css.plainLine} data-usage-line="">{line}</p>
      {detail && <p className={css.plainDetail} data-usage-detail="">{detail}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ the board */

function Board({ view, tab, onTab, dim }: {
  view: UsageView; tab: 'lane' | 'task'; onTab: (tab: 'lane' | 'task') => void; dim: boolean;
}): JSX.Element {
  return (
    /* SAFE VIEW (lib/safeView): the whole board, its figures, lanes and accounts, blurred while the view is on. */
    <div className={`${css.body} ${dim ? css.dim : ''}`} data-usage-board="" data-safe-usage="">
      <div className={css.left}>
        <Headline view={view} />
        <ChartCard series={view.series} />
        <ModelLedger view={view} />
      </div>
      <RightPanel view={view} tab={tab} onTab={onTab} />
    </div>
  );
}

/* A tile's figure is a number, set in mono as tile 7 of the nine screens draws it, unless it is a `name` (the
 * busiest lane), which keeps the sans. */
function Kpi({ id, eyebrow, figure, small, sub, hero = false, name = false }: {
  id: string; eyebrow: string; figure: string; small?: string; sub: ReactNode; hero?: boolean; name?: boolean;
}): JSX.Element {
  return (
    <div className={`${css.kpi} ${hero ? css.hero : ''}`} data-usage-kpi={id}>
      <span className={css.eyebrow}>{eyebrow}</span>
      <span className={css.kv}>
        <span className={name ? undefined : css.kvFigure} data-usage-figure={name ? 'name' : 'number'}>{figure}</span>
        {small && <span className={css.kvSmall}>{small}</span>}
      </span>
      <span className={css.ks}>{sub}</span>
    </div>
  );
}

function Headline({ view }: { view: UsageView }): JSX.Element {
  const { headline: h } = view;
  const busy = h.busiestLane;
  const namer = useLaneNames();
  return (
    <section className={css.kpis} aria-label="Headline">
      <Kpi id="claude" hero eyebrow="Claude output" figure={tokensShort(h.claudeOutput)}
        sub={<>output tokens, <b>{view.hours}</b>{view.hours === 1 ? ' hour' : ' hours'}</>} />
      <Kpi id="busiest" name eyebrow="Busiest lane" figure={busy ? namer.name(busy.lane, busy.name) : 'None'}
        sub={busy ? <><b>{tokensShort(busy.tokens)}</b>{`, ${sharePercent(busy.share)} of all`}</> : 'no Claude output'} />
      <Kpi id="subagents" eyebrow="Sub-agents" figure={sharePercent(h.subagents.share)}
        sub={<>of output, <b>{h.subagents.count}</b>{h.subagents.count === 1 ? ' sub-agent' : ' sub-agents'}</>} />
      <Kpi id="advisor" eyebrow="Fable advisor" figure={String(h.advisor.calls)} small={h.advisor.calls === 1 ? 'call' : 'calls'}
        sub={<>in <b>{h.advisor.lanes}</b>{h.advisor.lanes === 1 ? ' lane' : ' lanes'}</>} />
      <Kpi id="codex" eyebrow="Codex" figure={tokensShort(h.codex.tokens)} small="tokens"
        sub={<>in <b>{h.codex.sessions}</b>{h.codex.sessions === 1 ? ' session' : ' sessions'}</>} />
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ the chart */

/** The size the passed picture drew the chart at, in a 1512 by 945 window. Used until the box is measured. */
export const CHART_SIZE = { w: 882, h: 258 } as const;

function useBoxSize(ref: RefObject<HTMLElement>, fallback: { w: number; h: number }): { w: number; h: number } {
  const [size, setSize] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      setSize((prev) => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5
        ? prev : { w: r.width, h: r.height }));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

/** Round tick steps for the value axis: 1, 2, 2.5 or 5 of a power of ten, about four of them. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** String(Math.trunc(raw)).length / 10;
  let step = mag * 10;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * mag >= raw) { step = m * mag; break; }
  }
  const steps = Math.trunc(max / step + 0.999);
  return Array.from({ length: steps + 1 }, (_, i) => step * i);
}

/** A tick value as the axis writes it: 0, 500K, 1M, 1.5M. */
export function tickWords(t: number): string {
  if (t === 0) return '0';
  const trim = (v: number) => (Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1));
  if (t >= 1e6) return `${trim(t / 1e6)}M`;
  if (t >= 1e3) return `${trim(t / 1e3)}K`;
  return t.toFixed(0);
}

function hourTotal(h: ClaudeMix): number {
  return h.opus_sub + h.opus_main + h.sonnet + h.other;
}

function ChartCard({ series }: { series: UsageHour[] }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const size = useBoxSize(box, CHART_SIZE);
  return (
    <section className={`${css.card} ${css.chartCard}`} aria-label="Claude output by model">
      <div className={css.chead}>
        <h3 className={css.ctitle}>Claude output by model</h3>
        <span className={css.csub}>output tokens per hour</span>
        <span className={css.legend} data-usage-legend="">
          {SERIES.map((s) => (
            <span key={s.key} className={css.legendItem}>
              <span className={css.swatch} style={{ background: SWATCH_VAR[s.swatch] }} />
              {s.name}
            </span>
          ))}
        </span>
      </div>
      <div ref={box} className={css.chartBox} data-usage-chart-box="">
        <Chart series={series} w={size.w} h={size.h} />
      </div>
    </section>
  );
}

function Chart({ series, w, h }: { series: UsageHour[]; w: number; h: number }): JSX.Element {
  const n = series.length;
  const x0 = 44;
  const x1 = Math.max(x0 + 10, w - 6);
  const y0 = 10;
  const y1 = Math.max(y0 + 10, h - 24);
  const totals = series.map(hourTotal);
  const top = Math.max(0, ...totals);
  const ticks = niceTicks(top * 1.04);
  const yMax = ticks[ticks.length - 1] || 1;
  const yv = (v: number) => y1 - ((y1 - y0) * v) / yMax;
  const xw = n > 0 ? (x1 - x0) / n : 0;
  const xs = series.map((_, i) => x0 + xw * (i + 0.5));
  const f = (v: number) => v.toFixed(1);

  /* The stack, bottom to top, and a 2px surface line between neighbours. THE FULL LOOK (9 Oct 2026; tile 7 of the
   * nine screens, passed 8 Oct 2026 at 03:53Z): each band's fill is softer and its top edge is drawn at full strength
   * in its own colour, so the shape reads as lines over a quiet ground. */
  const bands: JSX.Element[] = [];
  const lines: JSX.Element[] = [];
  const tops: JSX.Element[] = [];
  let base = series.map(() => 0);
  SERIES.forEach((s, k) => {
    const lo = base;
    const hi = series.map((hour, i) => lo[i] + hour[s.key as SeriesKey]);
    base = hi;
    if (n === 0 || !hi.some((v, i) => v - lo[i] > 0)) return;
    const up = hi.map((v, i) => `${f(xs[i])},${f(yv(v))}`).join(' ');
    const back = lo.map((v, i) => `${f(xs[i])},${f(yv(v))}`).reverse().join(' ');
    bands.push(<polygon key={s.key} points={`${up} ${back}`} style={{ fill: SWATCH_VAR[s.swatch], fillOpacity: 0.55 }}
      data-usage-band={s.key} />);
    if (k < SERIES.length - 1) {
      lines.push(<polyline key={s.key} points={up} className={css.seam} />);
    }
    tops.push(<polyline key={s.key} points={up} className={css.bandTop} style={{ stroke: SWATCH_VAR[s.swatch] }}
      data-usage-band-top={s.key} />);
  });

  /* The hour axis in his own zone: every other hour inside a day, the days themselves across a week. */
  const xLabels: JSX.Element[] = [];
  if (n > 30) {
    series.forEach((hour, i) => {
      const p = sastParts(hour.hour);
      if (!p || p.hour !== 0) return;
      xLabels.push(<g key={hour.hour}>
        <line x1={f(xs[i])} x2={f(xs[i])} y1={y1 - 4} y2={y1 + 2} className={css.axis} />
        <text className={css.tickBold} x={f(xs[i] + 4)} y={y1 + 16}>{`${p.day} ${p.date}`}</text>
      </g>);
    });
  } else {
    const every = n > 8 ? 2 : 1;
    series.forEach((hour, i) => {
      const p = sastParts(hour.hour);
      if (!p || i % every !== 0) return;
      xLabels.push(<text key={hour.hour} className={css.tick} x={f(xs[i])} y={y1 + 16} textAnchor="middle">{hh(p.hour)}</text>);
    });
  }

  /* The peak, named once. */
  let peak: JSX.Element | null = null;
  let peakWords = '';
  if (n > 0 && top > 0) {
    const pi = totals.indexOf(top);
    const px = xs[pi];
    const py = yv(top);
    const end = pi > n * 0.6;
    const p = sastParts(series[pi].hour);
    peakWords = `; the peak is ${tokensShort(top)}${p ? ` in the hour from ${hh(p.hour)} (${macZoneWord(hourStart(series[pi].hour))})` : ''}`;
    peak = <g data-usage-peak="">
      <circle cx={f(px)} cy={f(py)} r={4} className={css.peakDot} />
      <text className={css.peak} x={f(end ? px - 9 : px + 9)} y={f(py + 4)} textAnchor={end ? 'end' : 'start'}>
        {`Peak ${tokensShort(top)}`}
      </text>
    </g>;
  }

  return (
    <svg className={css.chart} width={Math.round(w)} height={Math.round(h)} role="img"
      aria-label={`Claude output tokens per hour, by model${peakWords}.`} data-usage-chart="">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={f(yv(t))} y2={f(yv(t))} className={t === 0 ? css.axis : css.grid} />
          <text className={css.tick} x={x0 - 8} y={f(yv(t) + 3.5)} textAnchor="end">{tickWords(t)}</text>
        </g>
      ))}
      {bands}
      {lines}
      {tops}
      {xLabels}
      {peak}
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------ by model */

function LedgerRow({ swatch, name, frac, value, note, id }: {
  swatch: Swatch; name: string; frac: number; value: string; note: string; id: string;
}): JSX.Element {
  const none = frac <= 0;
  return (
    <>
      <span className={css.lm} data-usage-model={id}>
        <span className={css.swatch} style={{ background: SWATCH_VAR[swatch] }} />
        {name}
      </span>
      <span className={css.lb} data-usage-track="">
        {!none && <span className={css.lbFill} data-usage-fill=""
          style={{ width: `${Math.max(frac * 100, 0.6).toFixed(1)}%`, background: SWATCH_VAR[swatch] }} />}
      </span>
      <span className={css.lv}>{none ? '' : value}</span>
      <span className={css.ln}>{none ? 'none this window' : note}</span>
    </>
  );
}

function ModelLedger({ view }: { view: UsageView }): JSX.Element {
  const claude = view.byModel.claude;
  const claudeMax = Math.max(claude.opus_sub, claude.opus_main, claude.sonnet, claude.other);
  const calls = view.byModel.advisorCalls;
  const codex = view.byModel.codex;
  const codexMax = Math.max(0, ...codex.map((m) => m.tokens));
  return (
    <section className={`${css.card} ${css.ledgerCard}`} aria-label="By model">
      <div className={css.chead}>
        <h3 className={css.ctitle}>By model</h3>
        <span className={css.csub}>each counted its own way</span>
      </div>
      <div className={css.led}>
        {SERIES.map((s) => {
          const v = claude[s.key as SeriesKey];
          return <LedgerRow key={s.key} id={s.key} swatch={s.swatch} name={s.name}
            frac={claudeMax > 0 ? v / claudeMax : 0} value={tokensShort(v)} note="output tokens" />;
        })}
        <div className={css.lsec}>
          <span className={css.eyebrow}>Advisor</span>
          <span>Fable reads the whole agent and advises; counted in calls</span>
        </div>
        <LedgerRow id="advisor" swatch="one" name="Fable" frac={calls > 0 ? 1 : 0} value={String(calls)}
          note={calls === 1 ? 'call' : 'calls'} />
        <div className={css.lsec}>
          <span className={css.eyebrow}>Codex</span>
          <span>every token of each session, input included</span>
        </div>
        {codex.length === 0 && <span className={css.ledNone}>No Codex sessions this window.</span>}
        {codex.map((m) => (
          <LedgerRow key={m.model} id={m.model} swatch="one" name={m.label}
            frac={m.sessions > 0 && codexMax > 0 ? m.tokens / codexMax : 0} value={tokensShort(m.tokens)}
            note={`tokens, ${counted(m.sessions, 'session', 'sessions')}, ${counted(m.desk_rounds, 'desk round', 'desk rounds')}`} />
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ the right panel */

/** One model mix bar: `frac` of its column, split by the Claude series in stack order, 2px apart, a pixel at
 *  least each. The column is the bar scale, so the bar keeps its proportion at every window width. */
function MixBar({ mix, frac }: { mix: Partial<ClaudeMix>; frac: number }): JSX.Element | null {
  const parts = SERIES
    .map((s) => ({ s, v: mix[s.key as SeriesKey] ?? 0 }))
    .filter((p) => p.v > 0);
  if (parts.length === 0 || !(frac > 0)) return null;
  /* The box holds what it draws: a sliver of a lane still shows a pixel per series. */
  const floor = parts.length + 2 * (parts.length - 1);
  return (
    <span className={css.mix} style={{ width: `max(${(Math.min(1, frac) * 100).toFixed(2)}%, ${floor}px)` }}
      data-usage-mix="" data-usage-frac={Math.min(1, frac).toFixed(4)}>
      {parts.map(({ s, v }) => (
        <span key={s.key} style={{ flex: `${v} 1 0px`, background: SWATCH_VAR[s.swatch] }} />
      ))}
    </span>
  );
}

/** One single series bar, for Codex, on its own scale. */
function OneBar({ frac }: { frac: number }): JSX.Element | null {
  if (!(frac > 0)) return null;
  return (
    <span className={css.mix} style={{ width: `max(${(Math.min(1, frac) * 100).toFixed(2)}%, 1px)` }}
      data-usage-mix="" data-usage-frac={Math.min(1, frac).toFixed(4)}>
      <span style={{ flex: '1 1 0px', background: SWATCH_VAR.one }} />
    </span>
  );
}

function RightPanel({ view, tab, onTab }: {
  view: UsageView; tab: 'lane' | 'task'; onTab: (tab: 'lane' | 'task') => void;
}): JSX.Element {
  const tabs: Array<{ id: 'lane' | 'task'; word: string; count: number }> = [
    { id: 'lane', word: 'By lane', count: view.byLane.length },
    { id: 'task', word: 'By task', count: view.byTask.jobs },
  ];
  return (
    <section className={`${css.card} ${css.tcard}`} aria-label="Usage by agent and by task">
      <div className={css.tabs} role="tablist" aria-label="Group by">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" className={css.tab} aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1} data-usage-tab={t.id} onClick={() => onTab(t.id)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              /* Two tabs: either arrow moves to the other one, and the keyboard goes with the selection. */
              const other = t.id === 'lane' ? 'task' : 'lane';
              onTab(other);
              e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-usage-tab="${other}"]`)?.focus();
            }}>
            {t.word}
            <span className={css.tabCount}>{t.count}</span>
          </button>
        ))}
        {tab === 'lane' && <span className={css.tabNote}>output tokens, one bar scale</span>}
      </div>
      {tab === 'lane' ? <ByLane lanes={view.byLane} /> : <ByTask view={view} />}
    </section>
  );
}

function ByLane({ lanes }: { lanes: UsageLane[] }): JSX.Element {
  const namer = useLaneNames();
  const max = Math.max(0, ...lanes.map((l) => l.tokens));
  const tall = lanes.length <= 20;
  return (
    <div className={css.tabBody} role="tabpanel" aria-label="By lane" data-usage-panel="lane">
      <div className={`${css.laneGrid} ${css.thead}`} aria-hidden="true">
        <span />
        <span className={css.th}>Agent</span>
        <span className={css.th}>Model mix</span>
        <span className={`${css.th} ${css.thR}`}>Tokens</span>
        <span className={`${css.th} ${css.thR}`}>Share</span>
      </div>
      {lanes.length === 0 && <p className={css.none}>No Claude output this window.</p>}
      <ol className={css.rows}>
        {lanes.map((l, i) => (
          <li key={l.lane} className={`${css.laneGrid} ${css.lrow} ${tall ? '' : css.lrowShort}`} data-usage-lane={l.lane}>
            <span className={css.rk}>{i + 1}</span>
            <span className={css.rn}>
              <b data-usage-lane-name="">{namer.name(l.lane, l.name)}</b>
              <span>{l.project}</span>
            </span>
            <span>{max > 0 && <MixBar mix={l.mix} frac={l.tokens / max} />}</span>
            <span className={css.rv}>{tokensShort(l.tokens)}</span>
            <span className={css.rp}>{sharePercent(l.share)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function KindRow({ kind, family, bar }: { kind: UsageKind; family: 'claude' | 'codex'; bar: ReactNode }): JSX.Element {
  return (
    <li className={`${css.kindGrid} ${css.vrow}`} data-usage-kind={kind.kind} data-usage-family={family}>
      <span className={css.rn}>
        <b>{kind.kind}</b>
        <span className={css.vc}>{kind.jobs}</span>
      </span>
      <span>{bar}</span>
      <span className={css.rv}>{tokensShort(kind.tokens)}</span>
      <span className={css.rp}>{sharePercent(kind.share)}</span>
    </li>
  );
}

function ByTask({ view }: { view: UsageView }): JSX.Element {
  const { byTask, headline } = view;
  const own = byTask.ownPaneShare;
  /* Two bar scales, as the picture has them: every Claude row against the larger of his own pane and the jobs
   * together, every Codex row against the largest Codex kind. */
  const jobTokens = byTask.claude.reduce((sum, k) => sum + k.tokens, 0);
  const jobMix = byTask.claude.reduce((sum, k) => ({
    opus_sub: sum.opus_sub + (k.mix?.opus_sub ?? 0),
    sonnet: sum.sonnet + (k.mix?.sonnet ?? 0),
    other: sum.other + (k.mix?.other ?? 0),
  }), { opus_sub: 0, sonnet: 0, other: 0 });
  const claudeScale = Math.max(headline.claudeOutput * own, jobTokens);
  const codexScale = Math.max(0, ...byTask.codex.map((k) => k.tokens));
  const calls = view.byModel.advisorCalls;
  const jobParts = SERIES.filter((s) => s.key !== 'opus_main' && jobMix[s.key as 'opus_sub' | 'sonnet' | 'other'] > 0);
  return (
    <div className={`${css.tabBody} ${css.taskBody}`} role="tabpanel" aria-label="By task" data-usage-panel="task">
      <div className={`${css.vsec} ${css.vsecFirst}`}><span className={css.eyebrow}>Claude</span></div>
      <div className={css.vsplit} data-usage-split="">
        <span className={css.vl}>Own pane<b>{sharePercent(own)}</b></span>
        <span className={css.vbar} aria-hidden="true">
          {own > 0 && <span className={css.vown} style={{ flex: `${own} 1 0`, background: SWATCH_VAR.main }} />}
          {own < 1 && (
            <span className={css.vpart} style={{ flex: `${1 - own} 1 0` }}>
              {jobParts.map((s) => (
                <span key={s.key} style={{ flex: `${jobMix[s.key as 'opus_sub' | 'sonnet' | 'other']} 1 0`, background: SWATCH_VAR[s.swatch] }} />
              ))}
              {jobParts.length === 0 && <span style={{ flex: '1 1 0', background: SWATCH_VAR.sub }} />}
            </span>
          )}
        </span>
        <span className={css.vl}>Jobs<b>{sharePercent(1 - own)}</b></span>
      </div>
      {byTask.claude.length === 0 && <p className={css.none}>No jobs this window.</p>}
      <ol className={css.kindList}>
        {byTask.claude.map((k) => (
          <KindRow key={k.kind} kind={k} family="claude"
            bar={claudeScale > 0 && k.mix ? <MixBar mix={k.mix} frac={k.tokens / claudeScale} /> : null} />
        ))}
      </ol>
      <div className={css.vsec}><span className={css.eyebrow}>Codex</span></div>
      {byTask.codex.length === 0 && <p className={css.none}>No Codex jobs this window.</p>}
      <ol className={css.kindList}>
        {byTask.codex.map((k) => (
          <KindRow key={k.kind} kind={k} family="codex"
            bar={codexScale > 0 ? <OneBar frac={k.tokens / codexScale} /> : null} />
        ))}
      </ol>
      <div className={css.vsec}><span className={css.eyebrow}>Advisor</span></div>
      <ol className={css.kindList}>
        <li className={`${css.kindGrid} ${css.vrow}`} data-usage-kind="Fable advisor" data-usage-family="advisor">
          <span className={css.rn}><b>Fable advisor</b></span>
          <span />
          <span className={css.rv}>{calls}</span>
          <span className={css.rp}>{calls === 1 ? 'call' : 'calls'}</span>
        </li>
      </ol>
      <p className={css.vfoot}>Kind shares are of jobs.</p>
    </div>
  );
}
