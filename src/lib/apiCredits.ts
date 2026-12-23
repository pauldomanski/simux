

import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Seat } from './seats';

export const API_CREDITS_DIR = '~/.dmux/state/api-credits';

export type ApiCreditsState = 'current' | 'unknown' | 'stale' | 'auth_rejected' | 'throttled' | 'unlinked';
const STATES: readonly ApiCreditsState[] = ['current', 'unknown', 'stale', 'auth_rejected', 'throttled', 'unlinked'];

export interface ApiCredits {
  account: string;
  linked: boolean;
  currency: string;
  monthlyAllowance: number | null;
  left: number | null;
  spentThisCycle: number | null;
  refillsAt: string | null;
  readAt: string | null;
  state: ApiCreditsState;
  /** THE CURRENT ESTIMATE (accounts, 9 Nov 2026 22:12Z): the Console figure less every run recorded since `readAt`,
   *  worked out by the estate's hourly reader at `computedAt`. `left` stays the Console figure as read. A row with no
   *  Console read carries none of the three. */
  leftAfterRuns: number | null;
  runsSpentSinceRead: number | null;
  computedAt: string | null;
}

const money = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** Parse one file. Bad JSON, another schema, or another account's file is refused quietly with null. */
export function parseApiCredits(raw: string, account?: string): ApiCredits | null {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  if (row.schema !== 'api_credits@1') return null;
  const named = text(row.account);
  if (named === null || (account !== undefined && named !== account)) return null;
  const state = typeof row.state === 'string' && (STATES as readonly string[]).includes(row.state)
    ? row.state as ApiCreditsState : 'unknown';
  return {
    account: named,
    linked: row.linked === true && state !== 'unlinked',
    currency: text(row.currency) ?? 'USD',
    monthlyAllowance: money(row.monthly_allowance),
    /* accounts' rule (4 Nov 14:55Z): a figure shows only when the read is current; every other state reads Unknown, never a number. */
    left: state === 'current' ? money(row.left) : null,
    spentThisCycle: money(row.spent_this_cycle),
    refillsAt: text(row.refills_at),
    readAt: text(row.read_at),
    state,
    leftAfterRuns: state === 'current' ? money(row.left_after_runs) : null,
    runsSpentSinceRead: state === 'current' ? money(row.runs_spent_since_read) : null,
    computedAt: text(row.computed_at),
  };
}

/** The ids a seat's file may go by: its registry slug (the email field carries it), else the family and name. */
export function apiCreditsIds(seat: Pick<Seat, 'name' | 'email'>, family: string): string[] {
  const slug = /^(claude|codex)-[a-z0-9][a-z0-9_-]*$/i;
  const ids: string[] = [];
  if (slug.test(seat.email)) ids.push(seat.email);
  const name = seat.name.trim();
  if (name !== '') ids.push(slug.test(name) ? name : `${family}-${name}`);
  return [...new Set(ids)];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1 Dec": a bare date is that calendar day; a full time is the day it falls on in this Mac's own zone. */
export function refillDay(iso: string): string | null {
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (bare) {
    const month = Number(bare[2]) - 1;
    return month >= 0 && month < 12 ? `${Number(bare[3])} ${MONTHS[month]}` : null;
  }
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const day = new Date(at);
  return `${day.getDate()} ${MONTHS[day.getMonth()]}`;
}

/** "5 minutes", "3 hours", "2 days": how long ago, in whole units. */
export function agoWords(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.floor(hours / 24);
  return `${days} days`;
}

const DAY_MS = 24 * 3_600_000;

function amount(value: number, currency: string): string {
  const figure = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return currency.toUpperCase() === 'USD' ? `$${figure}` : `${currency.toUpperCase()} ${figure}`;
}

/** The row's words, or null when nothing is to be drawn. */
export function apiLeftLine(credits: ApiCredits | null, now: number): string | null {
  if (credits === null) return null;
  if (!credits.linked || credits.state === 'unlinked') return 'No API key linked';
  const readAt = credits.readAt === null ? Number.NaN : Date.parse(credits.readAt);
  const age = Number.isNaN(readAt) ? null : Math.max(0, now - readAt);
  if (credits.left === null) {
    const why = credits.state === 'stale' ? (age === null ? '(last read a while ago)' : `(last read ${agoWords(age)} ago)`)
      : credits.state === 'auth_rejected' ? '(sign in needed)'
      : credits.state === 'throttled' ? '(read held)'
      : '';
    return `API left: Unknown${why ? ` ${why}` : ''}`;
  }
  let line = credits.monthlyAllowance === null
    ? `API left: ${amount(credits.left, credits.currency)}`
    : `API left: ${amount(credits.left, credits.currency)} of ${amount(credits.monthlyAllowance, credits.currency)}`;
  const day = credits.refillsAt === null ? null : refillDay(credits.refillsAt);
  if (day !== null) line += ` · refills ${day}`;
  if (age !== null && age > DAY_MS) line += ` (read ${agoWords(age)} ago)`;
  return line;
}



export interface ApiLeftParts {
  figure: string | null;
  of: string | null;
  note: string | null;
  detail: string | null;
  stale: boolean;
}

export function apiLeftParts(credits: ApiCredits | null, now: number): ApiLeftParts | null {
  if (credits === null) return null;
  if (!credits.linked || credits.state === 'unlinked') return { figure: null, of: null, note: 'no key linked', detail: null, stale: false };
  const readAt = credits.readAt === null ? Number.NaN : Date.parse(credits.readAt);
  const age = Number.isNaN(readAt) ? null : Math.max(0, now - readAt);
  const read = age === null ? null : `read ${agoWords(age)} ago`;
  if (credits.left === null) {
    const note = credits.state === 'auth_rejected' ? 'sign in needed' : credits.state === 'throttled' ? 'read held' : 'not read yet';
    return { figure: null, of: null, note, detail: credits.state === 'stale' ? read : null, stale: false };
  }
  const day = credits.refillsAt === null ? null : refillDay(credits.refillsAt);
  const refill = day === null ? null : `Expires ${day}`;
  

  if (credits.leftAfterRuns !== null) {
    const computedAt = credits.computedAt === null ? Number.NaN : Date.parse(credits.computedAt);
    const estimateAge = Number.isNaN(computedAt) ? age : Math.max(0, now - computedAt);
    const made = `Console balance ${amount(credits.left, credits.currency)}${read === null ? '' : `, ${read}`}`
      + `${credits.runsSpentSinceRead === null ? '' : `, less ${amount(credits.runsSpentSinceRead, credits.currency)} of runs since`}`;
    return {
      figure: `about ${amount(Math.round(credits.leftAfterRuns), credits.currency)}`,
      of: credits.monthlyAllowance === null ? null : `of ${amount(credits.monthlyAllowance, credits.currency)}`,
      note: null,
      detail: refill === null ? `${made}.` : `${made}. ${refill}.`,
      stale: estimateAge !== null && estimateAge > DAY_MS,
    };
  }
  const detail = refill !== null && read !== null ? `${refill}, ${read}` : refill ?? (read === null ? null : `R${read.slice(1)}`);
  return {
    figure: amount(credits.left, credits.currency),
    of: credits.monthlyAllowance === null ? null : `of ${amount(credits.monthlyAllowance, credits.currency)}`,
    note: null,
    detail,
    stale: age !== null && age > DAY_MS,
  };
}

/** Read one account's file over the estate route; null for no file, a refused file or no link. */
export async function fetchApiCredits(host: string, ids: readonly string[]): Promise<ApiCredits | null> {
  if (!isTauri()) return null;
  for (const id of ids) {
    try {
      const raw = await invoke<{ kind?: string; base64?: string } | null>('read_doc', { host, path: `${API_CREDITS_DIR}/${id}.json` });
      if (raw?.kind !== 'file' || typeof raw.base64 !== 'string') continue;
      const bytes = Uint8Array.from(atob(raw.base64), (char) => char.charCodeAt(0));
      const parsed = parseApiCredits(new TextDecoder('utf-8', { fatal: true }).decode(bytes), id);
      if (parsed !== null) return parsed;
    } catch { /* an unreadable file draws nothing */ }
  }
  return null;
}
