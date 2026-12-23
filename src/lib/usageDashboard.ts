


import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

export type UsageWindow = '5h' | 'today' | '7d';
export const USAGE_WINDOWS: readonly UsageWindow[] = ['5h', 'today', '7d'];

/** Claude output by series: Opus 5.5 in a sub-agent or workflow step, Opus 5.5 in a lane's own pane, Sonnet 5.5,
 *  and any other Claude model. */
export interface ClaudeMix { opus_sub: number; opus_main: number; sonnet: number; other: number }

export interface UsageHour extends ClaudeMix { hour: string }

export interface UsageLane {
  lane: string;
  name: string;
  project: string;
  tokens: number;
  share: number;
  mix: ClaudeMix;
}

export interface CodexModel { model: string; label: string; tokens: number; sessions: number; desk_rounds: number }

export interface UsageKind {
  kind: string;
  jobs: number;
  tokens: number;
  share: number;
  /** Claude kinds only; a job runs in a sub-agent or workflow step, so there is no own pane series. */
  mix: { opus_sub: number; sonnet: number; other: number } | null;
}

export interface UsageView {
  state: 'ready';
  window: UsageWindow;
  since: string;
  until: string;
  /** The window in SAST, as the server writes it ("Thu 1 Oct, 00:00 to 14:00 (SAST)"). */
  label: string;
  /** When the server last read the records, UTC. */
  readAt: string;
  hours: number;
  headline: {
    claudeOutput: number;
    busiestLane: { lane: string; name: string; tokens: number; share: number } | null;
    subagents: { share: number; count: number };
    advisor: { calls: number; lanes: number };
    codex: { tokens: number; sessions: number };
  };
  series: UsageHour[];
  byModel: { claude: ClaudeMix; advisorCalls: number; codex: CodexModel[] };
  byLane: UsageLane[];
  byTask: { ownPaneShare: number; claude: UsageKind[]; codex: UsageKind[]; jobs: number };
  notes: string[];
}

export type UsageDashboard =
  | UsageView
  /** The server has not built its first views yet (a fresh install, before minute 12 of the hour). */
  | { state: 'building' }
  | { state: 'transportMissing' }
  | { state: 'unavailable'; detail: string };

interface RawUsage {
  kind: 'transportMissing' | 'unavailable' | 'view';
  detail?: string;
  json?: string;
}

/**
 * Ask the server for one window's view. `host` blank means the workspace server, as every seat reader asks it.
 * Never throws: a screen that cannot be filled says so in place.
 */
export async function fetchUsageDashboard(host: string, window: UsageWindow): Promise<UsageDashboard> {
  if (!isTauri()) return { state: 'unavailable', detail: 'no estate link in the browser harness' };
  let raw: RawUsage;
  try {
    raw = await invoke<RawUsage>('usage_dashboard', { host, window });
  } catch (err) {
    return { state: 'unavailable', detail: err instanceof Error ? err.message : String(err) };
  }
  if (raw?.kind === 'transportMissing') return { state: 'transportMissing' };
  if (raw?.kind !== 'view' || !raw.json) return { state: 'unavailable', detail: raw?.detail || 'the server said nothing' };
  return readUsageDashboardJson(raw.json);
}

/** Parse the script's answer. Exported so the shape can be pinned without a server to ask. */
export function readUsageDashboardJson(text: string): UsageDashboard {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { state: 'unavailable', detail: 'the server did not answer in JSON' };
  }
  const body = obj(parsed);
  if (!body) return { state: 'unavailable', detail: 'the server answered with nothing usable' };
  if (body.schema !== 'usage-dashboard@1') return { state: 'unavailable', detail: 'the server answered in a shape this SIMUX does not read' };
  if (body.state === 'building') return { state: 'building' };
  if (body.state !== 'ready') return { state: 'unavailable', detail: str(body.detail) || 'the server did not say the view was ready' };
  const window = USAGE_WINDOWS.find((w) => w === body.window);
  if (!window) return { state: 'unavailable', detail: 'the server answered for a window this SIMUX does not know' };
  const head = obj(body.headline) ?? {};
  const busy = obj(head.busiest_lane);
  const subs = obj(head.subagents) ?? {};
  const adv = obj(head.advisor) ?? {};
  const cx = obj(head.codex) ?? {};
  const model = obj(body.by_model) ?? {};
  const task = obj(body.by_task) ?? {};
  return {
    state: 'ready',
    window,
    since: str(body.since),
    until: str(body.until),
    label: str(body.label),
    readAt: str(body.read_at),
    hours: num(body.hours),
    headline: {
      claudeOutput: num(head.claude_output),
      busiestLane: busy && str(busy.lane)
        ? { lane: str(busy.lane), name: str(busy.name) || str(busy.lane), tokens: num(busy.tokens), share: frac(busy.share) }
        : null,
      subagents: { share: frac(subs.share), count: num(subs.count) },
      advisor: { calls: num(adv.calls), lanes: num(adv.lanes) },
      codex: { tokens: num(cx.tokens), sessions: num(cx.sessions) },
    },
    series: list(body.series).map((h) => ({ hour: str(h.hour), ...mix(h) })).filter((h) => h.hour !== ''),
    byModel: {
      claude: mix(obj(model.claude) ?? {}),
      advisorCalls: num(model.advisor_calls),
      codex: list(model.codex)
        .map((m) => ({ model: str(m.model), label: str(m.label) || str(m.model), tokens: num(m.tokens),
          sessions: num(m.sessions), desk_rounds: num(m.desk_rounds) }))
        .filter((m) => m.model !== ''),
    },
    byLane: list(body.by_lane)
      .map((l) => ({ lane: str(l.lane), name: str(l.name) || str(l.lane), project: str(l.project), tokens: num(l.tokens),
        share: frac(l.share), mix: mix(obj(l.mix) ?? {}) }))
      .filter((l) => l.lane !== ''),
    byTask: {
      ownPaneShare: frac(task.own_pane_share),
      claude: list(task.claude).map((k) => kind(k, true)).filter((k): k is UsageKind => k !== null),
      codex: list(task.codex).map((k) => kind(k, false)).filter((k): k is UsageKind => k !== null),
      jobs: num(task.jobs),
    },
    notes: Array.isArray(body.notes) ? body.notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : [],
  };
}

function kind(v: Record<string, unknown>, claude: boolean): UsageKind | null {
  const name = str(v.kind);
  if (!name) return null;
  const m = obj(v.mix);
  return {
    kind: name,
    jobs: num(v.jobs),
    tokens: num(v.tokens),
    share: frac(v.share),
    mix: claude ? { opus_sub: num(m?.opus_sub), sonnet: num(m?.sonnet), other: num(m?.other) } : null,
  };
}

function mix(v: Record<string, unknown>): ClaudeMix {
  return { opus_sub: num(v.opus_sub), opus_main: num(v.opus_main), sonnet: num(v.sonnet), other: num(v.other) };
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function list(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(obj).filter((x): x is Record<string, unknown> => x !== null) : [];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

function frac(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}



export function tokensShort(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e8) return `${(v / 1e6).toFixed(0)}M`;
  if (v >= 1e7) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}

/** A share as the board writes it: 38%, 0% below a half percent. */
export function sharePercent(share: number): string {
  return `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
}
