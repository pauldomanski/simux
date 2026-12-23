


import { useEffect, useState } from 'react';
import {
  ESTATE_HOST, NO_MACHINE, fetchSeatUsage, seatHostFor, type Seat, type SeatUsage,
} from '../../lib/seats';
import { isPublicEdition } from '../../lib/edition';
import { readRemoteText } from '../../lib/doc';
import { laneConfigDir } from '../../lib/laneConfigDir';
import { estimateTokens } from '../../services/context/ContextAssembler';
import type { ChatMessage } from '../../types/chat';
import type { ContextSnapshot } from '../../types/context';
import { decodeProviderRunRef, type ProviderRunInput } from '../../types/providers';

export { ESTATE_HOST };

/**
 * The CTX read: how full the last send's context was, as a whole percent of
 * the model window, off the assembler's OWN record (the snapshot the settled
 * answer carries) plus the same four-chars-a-token estimate it budgeted the
 * thread with. An estimate, from the instrument that made the send; never a
 * number invented at the surface. Null when no send has left yet, and the
 * band simply does not draw a CTX window then, because a reading nobody took
 * is not a percent.
 */
export function ctxPercent(
  snapshot: ContextSnapshot,
  messages: ChatMessage[],
): number | null {
  const window = typeof snapshot.window === 'number' && snapshot.window > 0 ? snapshot.window : null;
  if (window === null) return null;
  const fragments = snapshot.included.reduce((sum, f) => sum + (f.estimatedTokens ?? 0), 0);
  const carried = snapshot.thread?.included ?? 0;
  const tail = carried > 0 ? messages.slice(-carried) : [];
  const thread = tail.reduce((sum, m) => sum + m.content.reduce(
    (inner, b) => inner + ('text' in b && typeof b.text === 'string' ? estimateTokens(b.text) : 0),
    0,
  ), 0);
  return Math.min(100, Math.round(((fragments + thread) / window) * 100));
}

export interface ChatContextReading {
  usedTokens: number;
  windowTokens: number;
  usedPercentage: number;
  remainingPercentage: number;
  compactions: number;
  source: 'statusline' | 'transcript';
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function whole(value: number): number {
  return Math.max(0, Math.round(value));
}

function transcriptRecords(text: string): JsonRecord[] {
  const rows: JsonRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = record(JSON.parse(line));
      if (row) rows.push(row);
    } catch {
      // A partial tail is not the newest complete assistant record.
    }
  }
  return rows;
}



const MODEL_WINDOW_TOKENS: ReadonlyArray<readonly [string, number]> = [
  ['claude-fable-5', 1000000],
  ['claude-mythos-5', 1000000],
  ['claude-opus-5-5', 1000000],
  ['claude-opus-5', 1000000],
  ['claude-opus-4-8', 1000000],
  ['claude-opus-4-7', 1000000],
  ['claude-opus-4-6', 1000000],
  ['claude-sonnet-5', 1000000],
  ['claude-sonnet-4-6', 1000000],
  ['claude-haiku-4-5', 200000],
];

/** The window a model id names, or null when this table cannot say. */
export function modelWindowTokens(model: unknown): number | null {
  if (typeof model !== 'string') return null;
  const id = model.trim();
  for (const [prefix, window] of MODEL_WINDOW_TOKENS) {
    if (id === prefix || id.startsWith(`${prefix}-`)) return window;
  }
  return null;
}

/**
 * The window this session ran in, walked newest first over three rungs: the
 * harness's own figure where it writes one, the model the newest assistant
 * record names, then the caller's fallback. The order is capability, not
 * preference: rung one is the runtime speaking about itself and outranks a
 * table, rung two is a fact the transcript always carries, and rung three is
 * the last resort that used to be the only answer.
 */
/*
 * A MODEL THE TABLE DOES NOT KNOW HAS NO WINDOW HERE (the owner, 11 Nov 2026: a new model runs the day a server lists
 * it). The newest assistant record that names a model decides: a model the table knows gives its window; one it does
 * not know gives NULL, never the caller's fallback, because 200000 for a model with a million would draw a percentage
 * five times too high. The CLI's own `<synthetic>` records name no model. Null then draws no percentage from the
 * transcript; the harness statusline's percentages, which the CLI computed against its own window, still draw.
 */
function contextWindowSize(rows: readonly JsonRecord[], fallback: number): number | null {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const usage = record(rows[i].modelUsage);
    if (!usage) continue;
    for (const value of Object.values(usage)) {
      const window = finite(record(value)?.contextWindow);
      if (window !== null && window > 0) return whole(window);
    }
  }
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].type !== 'assistant') continue;
    const model = record(rows[i].message)?.model;
    if (typeof model !== 'string' || model.trim() === '' || model.trim().startsWith('<')) continue;
    return modelWindowTokens(model);
  }
  return fallback > 0 ? whole(fallback) : 200000;
}

/** The harness statusline's per-session JSON. The sidecar carries percentages
 * and the transcript carries the model window needed to turn them into the
 * token figure shown beside the percentage. */
export function contextReadingFromStatusline(
  text: string,
  window: number | null,
  compactions: number,
): ChatContextReading | null {
  let parsed: JsonRecord | null = null;
  try {
    parsed = record(JSON.parse(text));
  } catch {
    return null;
  }
  if (parsed === null || (window !== null && window <= 0)) return null;
  const usedPct = finite(parsed.used_percentage);
  const remainingPct = finite(parsed.remaining_percentage);
  if (usedPct === null && remainingPct === null) return null;
  const usedPercentage = Math.max(0, Math.min(100, usedPct ?? (100 - remainingPct!)));
  const remainingPercentage = Math.max(0, Math.min(100, remainingPct ?? (100 - usedPercentage)));
  /* The percentages are the CLI's own, against its own window, so they stand with no window here; the token figures
   * need one, and with none they are zero rather than a guess (only the percentage is drawn). */
  return {
    usedTokens: window === null ? 0 : whole(window * usedPercentage / 100),
    windowTokens: window === null ? 0 : whole(window),
    usedPercentage,
    remainingPercentage,
    compactions,
    source: 'statusline',
  };
}

/** Read the transcript fallback. The newest assistant's three input buckets
 * are summed and divided by that run's model window. */
export function contextReadingFromTranscript(
  text: string,
  fallbackWindow: number,
  sidecarCompactions: number | null = null,
): ChatContextReading | null {
  const rows = transcriptRecords(text);
  const transcriptCompactions = rows.filter(
    (row) => row.type === 'system' && row.subtype === 'compact_boundary',
  ).length;
  const compactions = sidecarCompactions ?? transcriptCompactions;

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].type !== 'assistant') continue;
    const message = record(rows[i].message);
    const usage = record(message?.usage);
    if (!usage) continue;
    const input = finite(usage.input_tokens);
    const cacheRead = finite(usage.cache_read_input_tokens);
    const cacheCreate = finite(usage.cache_creation_input_tokens);
    if (input === null && cacheRead === null && cacheCreate === null) continue;
    const window = contextWindowSize(rows, fallbackWindow);
    if (window === null) return null;
    const usedTokens = whole((input ?? 0) + (cacheRead ?? 0) + (cacheCreate ?? 0));
    const usedPercentage = Math.max(0, Math.min(100, usedTokens * 100 / window));
    return {
      usedTokens,
      windowTokens: window,
      usedPercentage,
      remainingPercentage: 100 - usedPercentage,
      compactions,
      source: 'transcript',
    };
  }
  return null;
}

/** Select the statusline sidecar first, then the newest assistant transcript
 * record. This is the product's complete source priority in one pure gate. */
export function contextReadingFromSources(
  statuslineText: string | null,
  transcriptText: string,
  fallbackWindow: number,
  sidecarCompactions: number | null = null,
): ChatContextReading | null {
  const rows = transcriptRecords(transcriptText);
  const transcriptCompactions = rows.filter(
    (row) => row.type === 'system' && row.subtype === 'compact_boundary',
  ).length;
  const compactions = sidecarCompactions ?? transcriptCompactions;
  const window = contextWindowSize(rows, fallbackWindow);
  if (statuslineText !== null) {
    const statusline = contextReadingFromStatusline(statuslineText, window, compactions);
    if (statusline !== null) return statusline;
  }
  return contextReadingFromTranscript(transcriptText, fallbackWindow, sidecarCompactions);
}

/**
 * THE CLI'S OWN PROJECT DIRECTORY NAME for a working directory, or null when
 * this side cannot spell what the host will.
 *
 * MEASURED, NOT GUESSED. The CLI's slug function is
 * `replace(/[^a-zA-Z0-9]/g, "-")` on the cwd, read off the installed 2.1.241
 * binary, and the core spells the same rule as `tr -c 'A-Za-z0-9' '-'` over
 * `pwd -P` for the resume lookup it does on the host
 * (`dmux_pty::seat_turn_remote`). EVERY byte that is not ASCII alphanumeric
 * becomes a dash. This file used to replace the slashes and nothing else, so
 * `/home/operator/dovetail` was read as `-home-operator-dovetail`
 * and `/srv/my_repo` as `-srv-my_repo`, folders the CLI never writes: on a
 * project whose host path carried a dot, an underscore or a space the meter
 * read a file that was not there and CTX stayed dark for the life of the
 * thread.
 *
 * AND THE PATH HAS TO BE THE ONE THE HOST STOOD IN. `pwd -P` answers an
 * absolute path with no trailing slash, no doubled slash and no `.` or `..`
 * segment. The first two are punctuation and are normalised here; the rest is
 * a spelling only the host can resolve, and it is refused rather than guessed
 * at. A leading `~` is expanded by the HOST's shell, which is exactly how the
 * ladder sends it (`dmux_pty::shell_path_word` writes `"$HOME"'/...'`), and
 * `~/dmux` is a real `hostPath` spelling in this estate: slugged here it would
 * name `~-dmux`, which is nobody's folder. Null is the honest answer, and
 * {@link readChatContext} already has a home for it, since a read that does
 * not land leaves the header holding the last reading it had.
 *
 * WHAT IS STILL BEYOND IT, said rather than glossed: `pwd -P` resolves
 * symlinks too, and no reader on this Mac can know what a link on the host
 * points at. The cure for that one is the core's own answer for where the turn
 * ran, which rides on every run as `DMUX-WORKSPACE` and is on the thread's
 * workspace note already.
 */
export function transcriptSlug(cwd: string): string | null {
  const path = cwd.trim();
  if (!path.startsWith('/')) return null;
  if (path.split('/').some((part) => part === '.' || part === '..')) return null;
  const walked = path.replace(/\/+/g, '/').replace(/\/+$/, '');
  return (walked || '/').replace(/[^A-Za-z0-9]/g, '-');
}

/** The CLI session a run reference carries, or null when it carries none.
 * Read in one place because the transcript, the harness sidecar and the
 * compaction file are all named by it. */
function sessionOf(providerRun: ProviderRunInput): string | null {
  const ref = decodeProviderRunRef(providerRun);
  if (ref?.kind !== 'seat') return null;
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ref.session)
    ? ref.session
    : null;
}

/** Claude stores a session transcript under the CONFIG directory it was told to
 * use, in the folder its own slug rule gives the cwd. The run id already carries
 * the session. That directory is the seat home for a lane that has not moved and
 * the lane's own directory for one that has; the slug rule is the same either
 * way, which is the system steward's contract of 2026-08-25 in one line: "Its
 * transcripts live at that directory/projects/<slug>/<session>.jsonl, same slug
 * rule as a seat home." */
export function chatTranscriptPath(seatHome: string, cwd: string, providerRun: ProviderRunInput): string | null {
  const session = sessionOf(providerRun);
  if (session === null) return null;
  const projectDir = transcriptSlug(cwd);
  if (projectDir === null) return null;
  return `${seatHome.replace(/\/$/, '')}/projects/${projectDir}/${session}.jsonl`;
}

/**
 * THE TWO RUNGS THE TRANSCRIPT READ WALKS, in the order it walks them, and
 * `null` for a rung this side cannot spell.
 *
 * The system steward's contract, 2026-08-25 09:05Z: "A lane has moved if and
 * only if the directory ~/.dmux/state/lane-config-dirs/<lane> exists ... So:
 * check the lane dir first, fall back to the seat home."
 *
 * THE ORDER IS THE WHOLE RULE, and it is stated as data rather than buried in a
 * control flow so a test can hold it. The lane rung comes first because a moved
 * lane's CLI writes there and nowhere else; the seat rung comes second because
 * on the day this lands no lane has moved and the seat home is every thread's
 * only transcript. A lane rung that cannot be spelled - no lane name, or a name
 * outside the estate's own `[A-Za-z0-9_-]` - is simply absent from the ladder,
 * which is the same shape as a workspace this side cannot slug: it costs the
 * rung and never the reading.
 */
export function chatTranscriptLadder(
  seatHome: string | null,
  cwd: string,
  providerRun: ProviderRunInput,
  lane: string,
): string[] {
  const rungs: string[] = [];
  const laneDir = laneConfigDir(lane);
  if (laneDir) {
    const laneRung = chatTranscriptPath(laneDir, cwd, providerRun);
    if (laneRung !== null) rungs.push(laneRung);
  }
  /* A SEAT HOME THIS SIDE DOES NOT KNOW COSTS ITS RUNG AND NOTHING ELSE, which
   * is the same rule the lane rung already had. The home comes from the METER,
   * and the meter is about CAPACITY: a seat it cannot read, or a thread whose
   * account it cannot name, used to take the whole reading down with it even
   * though a moved lane's transcript sits at a path that never needed the seat
   * home to spell. Two unrelated instruments were joined by an argument. */
  if (seatHome !== null) {
    const seatRung = chatTranscriptPath(seatHome, cwd, providerRun);
    if (seatRung !== null) rungs.push(seatRung);
  }
  return rungs;
}

/** Walk the ladder and answer with the first rung that reads. A rung that is
 *  simply not there costs one read and the walk goes on; the LAST refusal is
 *  the one carried out, because it names the seat home, which is where a reader
 *  looking for a missing transcript should look first. */
async function readTranscriptLadder(
  host: string,
  rungs: readonly string[],
): Promise<{ kind: 'text'; text: string } | { kind: 'absent'; detail: string }> {
  if (rungs.length === 0) {
    return { kind: 'absent', detail: 'this chat workspace has no folder name this side can spell' };
  }
  let last: { kind: 'absent'; detail: string } = {
    kind: 'absent', detail: 'no transcript rung was read',
  };
  for (const path of rungs) {
    // eslint-disable-next-line no-await-in-loop -- the rungs are a ladder: the
    // second read is only worth making once the first has answered absent, and
    // firing both would spend an ssh on every thread whose lane has moved.
    const read = await readRemoteText(host, path);
    if (read.kind === 'text') return read;
    last = read;
  }
  return last;
}

/** Read the harness context JSON first, then the transcript fallback and the
 * compaction sidecar from the lane host. A refused read leaves the last good
 * header reading held. */
export async function readChatContext(
  host: string,
  seatHome: string | null,
  cwd: string,
  providerRun: ProviderRunInput,
  fallbackWindow: number,
  lane = '',
): Promise<ChatContextReading | null> {
  const session = sessionOf(providerRun);
  if (session === null) return null;
  /* THREE READS, AND ONLY ONE OF THEM NEEDS THE FOLDER NAME. The harness
   * sidecar and the compaction file are named by the SESSION and sit on the
   * seat home whatever directory the turn ran in, so a workspace this side
   * cannot spell (a `~` hostPath, a project that names no path at all) costs
   * the transcript FALLBACK and must not cost the reading: headroom's own
   * percentage outranks the transcript anyway, and refusing all three would
   * leave CTX dark with the better source sitting there unread.
   *
   * AND THE TRANSCRIPT READ IS A LADDER NOW, not one path (2026-08-25, the
   * estate's per lane config directory program). The steward's contract:
   * "check the lane dir first, fall back to the seat home." The other two reads
   * stay on the seat home and are right to: the harness sidecar is written by
   * headroom, which identifies a session by its SEAT, and the compaction file
   * is in `/tmp` and belongs to no config directory at all. So exactly one of
   * the three moves when a lane moves, which is the one the CLI writes. */
  /* TWO OF THE THREE READS NEED A SEAT HOME AND ONE DOES NOT, so an unknown
   * home costs those two and leaves the transcript. Skipping them is not the
   * same as their answering absent: they are not asked at all, which is the
   * honest shape when there is no path to ask about. */
  const absent = { kind: 'absent' as const, detail: 'no seat home to read from' };
  const home = seatHome === null ? null : seatHome.replace(/\/$/, '');
  const [statusline, transcript, compact] = await Promise.all([
    home === null
      ? Promise.resolve(absent)
      : readRemoteText(host, `${home}/.dmux/state/ctx/${session}.json`),
    readTranscriptLadder(host, chatTranscriptLadder(seatHome, cwd, providerRun, lane)),
    home === null
      ? Promise.resolve(absent)
      : readRemoteText(host, `/tmp/claude_compact_${session}`),
  ]);
  const count = compact.kind === 'text' && /^\s*\d+\s*$/.test(compact.text)
    ? Number.parseInt(compact.text, 10)
    : null;
  return contextReadingFromSources(
    statusline.kind === 'text' ? statusline.text : null,
    transcript.kind === 'text' ? transcript.text : '',
    fallbackWindow,
    count,
  );
}

export interface SeatBand {
  /** The seat the band names: the picked account, or null when none is picked. */
  seatName: string | null;
  /** The named seat's meter row, when the meter listed it. */
  row: Seat | null;
  /** The meter answered and the row carries readings. */
  read: boolean;
  /** The meter answered about the seat and could not read its windows. */
  blind: boolean;
  

  seatHost?: string | null;
}

/** Join the thread's binding to the meter, the band's one data source. */
export function bandRead(accountId: string | null, usage: SeatUsage | null): SeatBand {
  const seatName = accountId;
  const row = usage?.kind === 'seats' && seatName !== null
    ? usage.seats.find((s) => s.name === seatName) ?? null
    : null;
  const blind = row !== null
    && row.fiveHour === null && row.sevenDay === null && row.fable === null;
  return {
    seatName,
    row,
    read: row !== null && !blind,
    blind,
  };
}



export function useSeatBand(host: string, accountId: string | null, family: string): SeatBand {
  const [usage, setUsage] = useState<SeatUsage | null>(null);
  

  const seatHost = isPublicEdition() ? seatHostFor(host) : ESTATE_HOST;

  useEffect(() => {
    let liveRead = true;
    if (seatHost === null) {
      setUsage({ kind: 'unavailable', detail: NO_MACHINE });
      return () => { liveRead = false; };
    }
    void fetchSeatUsage(seatHost, 'dmux', family).then(
      (answer) => { if (liveRead) setUsage(answer); },
      (err) => {
        if (liveRead) {
          setUsage({ kind: 'unavailable', detail: err instanceof Error ? err.message : String(err) });
        }
      },
    );
    return () => { liveRead = false; };
    /* The read depends on the model family, never the account pick. A Fable
     * thread must read the Fable router refusal and windows, while changing
     * only the account still avoids another twenty second meter request. */
  }, [host, family]);

  if (isPublicEdition()) return { ...bandRead(accountId, usage), seatHost };
  return bandRead(accountId, usage);
}
