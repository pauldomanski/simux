

import { memo, useEffect, useRef, useState } from 'react';
import type { Agent } from '../../types/estate';
import StatusStrip, {
  type StripAccount, type StripCtx, type StripIdentity, type StripModel, type StripRead,
} from '../composer/StatusStrip';
import NoticePills from '../composer/NoticePills';
import { BypassBandGlyph, PERMISSION_TIPS, PermissionGlyph, type PermissionMode } from '../composer/ComposerDock';
import cd from '../composer/ComposerDock.module.css';
import { buildLabRoutes } from '../../lib/labReal';
import { modelDisplayName } from '../../lib/modelName';
import { readTranscriptTail, TRANSCRIPT_TAIL_BYTES } from '../../lib/transcriptTail';
import type { LaneTranscriptRef } from '../../lib/laneChatFollow';
import { useTip } from '../../lib/tips';
import { useBandLadder } from '../../lib/bandLadder';
import { DOCK_BAND_DROP_ORDER } from '../../lib/bandDrops';
import { meterWindowRow, stripResetTime } from '../chat/ChatComposer';
import { contextReadingFromStatusline } from '../chat/seatBand';
import {
  ESTATE_HOST, fetchSeatUsage, modelGlyph, residentByHomeLogin, residentRead, seatHostFor, seatWindow, seatWindowAge,
  seatWindowFreshness, seatWindowNote, seatWindowState, type Seat, type SeatUsage,
} from '../../lib/seats';
import { backText, percentText, resetText, spentFor, tone, toneVar, windowsFor } from '../../lib/headroom';
import { USAGE_UNREAD } from '../../lib/bandRead';
import { keptAgeWord } from '../../lib/laneKeptReading';
import { readRemoteText } from '../../lib/doc';
import { isPublicEdition } from '../../lib/edition';
import { onBackgroundEnd } from '../../lib/backgroundCadence';
import { DOCK_CLOCK_MS } from '../../lib/dock';

/** The meter's cadence and its hold: an answer younger than this is drawn as it stands and nothing is asked (the dock's
 *  METER_REFRESH_MS and METER_HOLD_MS, a minute each). */
export const HER_METER_MS = 60_000;
/** How often her live context figure is read: a 70 byte file, a quarter of the meter's minute, so it follows her turns. */
export const HER_CONTEXT_MS = 15_000;
/** Late, not gone: a read cut at its clock, or one the core's wire gate turned away (the dock's own test, fix 606). */
const LATE = /timed out|^server busy\b|\(server busy:|^never started\b/i;
/** Before any answer: the chat band's own words for a seat the meter has not answered about yet. */
export const NOT_READ_YET = 'no reading yet';
/** A session the CLI names: the transcript's own uuid, the only spelling that is ever put in a path. */
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Her seat's row as the meter last answered it, and when that read was asked. */
export interface HerAnswer { seat: Seat; at: number }

/** What her line draws from: the last answer, whether the newest read is late, and whether the reader refused. */
export interface HerMeter { answer: HerAnswer | null; late: boolean; refused: boolean }

/* Her last answer, per meter host, lane and family, for the life of the window. */
const answers = new Map<string, HerAnswer>();

/* The read out for her lane, at most one at a time: a second mount while it is out (her floating sheet giving way to the
 * right side as the console lends its place) waits on the same answer and asks nothing. */
const reading = new Map<string, { answer: Promise<SeatUsage>; at: number }>();

/** Tests only. */
export function resetAssistantStripForTest(): void {
  answers.clear();
  reading.clear();
}

/** Ask the meter about her lane, or join the read already out. Its answer lands in her kept answers whoever asked, even
 *  after her chat closed, so the next open draws it; a refusal clears them. `fetchSeatUsage` never throws, and a promise
 *  that rejects all the same is a late read, never a lost figure. */
function readHerMeter(key: string, host: string, lane: string, family: string): { answer: Promise<SeatUsage>; at: number } {
  const out = reading.get(key);
  if (out !== undefined) return out;
  const at = Date.now();
  const answer = fetchSeatUsage(host, lane, family).then((usage) => usage, (err: unknown): SeatUsage => (
    { kind: 'unavailable', detail: `timed out: ${err instanceof Error ? err.message : String(err)}` }
  )).then((usage) => {
    if (reading.get(key)?.answer === answer) reading.delete(key);
    const seat = herSeat(usage, lane);
    if (seat !== null) answers.set(key, { seat, at });
    else if (!(usage.kind === 'unavailable' && LATE.test(usage.detail.trim()))) answers.delete(key);
    return usage;
  });
  reading.set(key, { answer, at });
  return { answer, at };
}

/** The account resident in her lane's seat home, from an answer about her lane; null for any other answer. */
export function herSeat(usage: SeatUsage, lane: string): Seat | null {
  if (usage.kind !== 'seats' || usage.lane !== lane) return null;
  const read = residentByHomeLogin(usage) ?? residentRead(usage);
  return read.kind === 'resident' ? read.seat : null;
}

/** Her readings in the bar's vocabulary. Pure: the clock is handed in. */
export function herRead(meter: HerMeter, contextLeft: number | null, family: string, nowMs: number): StripRead {
  const ctx: StripCtx | null = contextLeft === null ? null : {
    pct: percentText(contextLeft),
    color: toneVar(tone(contextLeft)),
    compactions: null,
    tip: null,
  };
  const seat = meter.answer?.seat ?? null;
  if (meter.answer === null || seat === null) {
    return {
      tip: null, ctx, banner: null, windows: [], reset: null,
      absent: meter.refused ? USAGE_UNREAD : NOT_READ_YET,
    };
  }
  const fiveAt = seat.resets['5h']?.at ?? null;
  const sevenAt = seat.resets['7d']?.at ?? null;
  const spent = spentFor(family, seat.fiveHour, seat.sevenDay);
  const windows = windowsFor(family, spent)
     
    .filter((key) => !(key === '5h' && seatWindowState(seat, '5h') === 'untracked'))
    .flatMap((key) => {
      const left = seatWindow(seat, key);
      /* A pool the meter did not report is no slot at all (the chat band's rule). */
      if (key === 'scoped:fable' && left === null) return [];
      const reset = key === '5h' && fiveAt !== null ? stripResetTime(fiveAt, nowMs) : null;
      const row = meterWindowRow(key, left, reset, seatWindowFreshness(seat, key), seatWindowAge(seat, key),
        seatWindowNote(seat, key));
      /* A KEPT READING WEARS THE QUIET TONE (fix 599), its age said once after the figures. */
      return [meter.late ? { ...row, pctColor: toneVar('unknown') } : row];
    });
  const spentAt = spent === 'weekly' ? sevenAt : spent === 'session' ? fiveAt : null;
  return {
    tip: null,
    ctx,
    banner: spentAt !== null ? backText(spentAt, nowMs, spent === 'session' ? '5h' : '7d') : null,
    windows,
    absent: null,
    reset: sevenAt !== null ? { form: 'time', text: resetText(sevenAt, nowMs), tip: null } : null,
    kept: meter.late ? keptAgeWord(nowMs - meter.answer.at) : null,
  };
}

/** The estate meter for her lane: asked at once unless a minute old answer is held, then once a minute and on the
 *  window's return. A null host is a machine nobody named (the public edition), which is a refusal, never a wait. */
function useHerMeter(host: string | null, lane: string, family: string): HerMeter {
  const key = host === null ? '' : `${host}\u0000${lane}\u0000${family}`;
  const [meter, setMeter] = useState<HerMeter>(() => {
    const held = host === null ? null : answers.get(key) ?? null;
    return { answer: held, late: held !== null && Date.now() - held.at >= HER_METER_MS, refused: host === null };
  });
  useEffect(() => {
    if (host === null) {
      setMeter({ answer: null, late: false, refused: true });
      return undefined;
    }
    let live = true;
    let asking = false;
    const ask = (): void => {
      if (asking) return;
      asking = true;
      const out = readHerMeter(key, host, lane, family);
      void out.answer.then((usage) => {
        asking = false;
        if (!live) return;
        const seat = herSeat(usage, lane);
        if (seat !== null) {
          setMeter({ answer: { seat, at: out.at }, late: false, refused: false });
        } else if (usage.kind === 'unavailable' && LATE.test(usage.detail.trim())) {
          setMeter((was) => ({ ...was, late: true }));
        } else {
          setMeter({ answer: null, late: false, refused: true });
        }
      });
    };
    /* HER LAST ANSWER, AT ONCE: inside the minute it is drawn as it stands and nothing is asked; older, it is drawn as a
     * kept reading, quiet and aged, while the new read is out, and the new answer replaces it. */
    const held = answers.get(key) ?? null;
    const old = held !== null && Date.now() - held.at >= HER_METER_MS;
    setMeter({ answer: held, late: old, refused: false });
    if (held === null || old) ask();
    const timer = window.setInterval(ask, HER_METER_MS);
    const offReturn = onBackgroundEnd(ask);
    return () => { live = false; window.clearInterval(timer); offReturn(); };
  }, [host, key, lane, family]);
  return meter;
}

/** Her live session's context left, as her statusline prints it; null until a read lands, kept through a miss. */
function useHerContext(host: string, session: string | null): number | null {
  const [held, setHeld] = useState<{ session: string; left: number } | null>(null);
  useEffect(() => {
    if (session === null || !SESSION.test(session)) return undefined;
    let live = true;
    let asking = false;
    const path = `~/.dmux/state/ctx/${session}.json`;
    const ask = (): void => {
      if (asking) return;
      asking = true;
      void readRemoteText(host, path).then((got) => {
        asking = false;
        if (!live || got.kind !== 'text') return;
        const figure = contextReadingFromStatusline(got.text, null, 0);
        if (figure !== null) setHeld({ session, left: figure.remainingPercentage });
      }, () => { asking = false; });
    };
    ask();
    const timer = window.setInterval(ask, HER_CONTEXT_MS);
    const offReturn = onBackgroundEnd(ask);
    return () => { live = false; window.clearInterval(timer); offReturn(); };
  }, [host, session]);
  return held !== null && held.session === session ? held.left : null;
}

/* ---- HER OWN RECORD: her model, her effort and her permission mode, from her transcript ---------------------------- */

/** What her own transcript last said: the model and the effort of her newest reply, and her newest permission mode. */
export interface HerRecord { model: string | null; effort: string | null; mode: string | null }
export const NO_RECORD: HerRecord = { model: null, effort: null, mode: null };
/** How often her record is read for what her transcript has added: her context's own cadence. */
export const HER_RECORD_MS = 15_000;
/** Her transcript's newest bytes read when her chat opens: her newest reply and her mode stood inside its last 32 KB on
 *  20 Nov 2026 (12.3 MB transcript); a read that finds neither reads once more, as far back as one range goes. */
export const HER_RECORD_FIRST_BYTES = 64 * 1024;

const recordOf = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const wordOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** Her record from these transcript rows, newest first, over what she last read. Pure. A row that does not parse (the
 *  first of a range, cut mid row) is passed over, and so is a helper's (`isSidechain`). Her reply names its model and its
 *  effort together, so a newer reply with no effort says none; the CLI's own `<synthetic>` rows name no model and are
 *  passed over. */
export function herRecordFrom(text: string, was: HerRecord): HerRecord {
  let reply: { model: string; effort: string | null } | null = null;
  let mode: string | null = null;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0 && (reply === null || mode === null); i -= 1) {
    const line = lines[i].trim();
    if (line === '') continue;
    let row: Record<string, unknown> | null = null;
    try {
      row = recordOf(JSON.parse(line));
    } catch {
      continue;
    }
    /* A helper's own rows (a sub-agent's, `isSidechain`) are not hers: its model is not the one answering him. */
    if (row === null || row.isSidechain === true) continue;
    if (reply === null && row.type === 'assistant') {
      const model = wordOf(recordOf(row.message)?.model);
      if (model !== null && !model.startsWith('<')) reply = { model, effort: wordOf(row.effort) };
    }
    if (mode === null && (row.type === 'permission-mode' || row.type === 'user')) mode = wordOf(row.permissionMode);
  }
  return {
    model: reply?.model ?? was.model,
    effort: reply !== null ? reply.effort : was.effort,
    mode: mode ?? was.mode,
  };
}

/** Her permission mode in the dock's four words (ComposerDock `PermissionMode`), or null for her default mode, which the
 *  dock draws nothing for. */
export function herPermission(mode: string | null): PermissionMode | null {
  if (mode === 'bypassPermissions') return 'bypass';
  if (mode === 'acceptEdits' || mode === 'auto') return 'auto';
  if (mode === 'plan') return 'plan';
  return null;
}

/** Her record, read from her live transcript: its newest range when her chat opens, then only what it has added. */
function useHerRecord(host: string, transcript: LaneTranscriptRef | null): HerRecord {
  const home = transcript?.configDir ?? null;
  const path = transcript?.transcript ?? null;
  const [held, setHeld] = useState<{ path: string; record: HerRecord } | null>(null);
  useEffect(() => {
    if (home === null || path === null) return undefined;
    let live = true;
    let asking = false;
    /* Where the next read starts (null: her newest bytes), how many it asks for, and the cut row it carries over. */
    let from: number | null = null;
    let want = HER_RECORD_FIRST_BYTES;
    let carry = '';
    let record = NO_RECORD;
    const decoder = new TextDecoder('utf-8');
    const ask = (): void => {
      if (asking) return;
      asking = true;
      const start = from;
      void readTranscriptTail(host, home, path, start, want).then((tail) => {
        asking = false;
        if (!live || tail.kind !== 'tail') return;
        /* A transcript shorter than where she stopped is a new one under the same name: her newest bytes again. */
        if (start !== null && tail.size < start) { from = null; want = HER_RECORD_FIRST_BYTES; carry = ''; return; }
        const text = carry + decoder.decode(tail.bytes, { stream: true });
        const cut = text.lastIndexOf('\n');
        carry = cut < 0 ? text : text.slice(cut + 1);
        record = herRecordFrom(cut < 0 ? '' : text.slice(0, cut), record);
        from = tail.offset + tail.bytes.byteLength;
        /* Her first range held neither her reply nor her mode (a long row stood across it): once more from her newest
         * bytes, a whole range this time. */
        if (start === null && record.model === null && record.mode === null && want < TRANSCRIPT_TAIL_BYTES) {
          from = null;
          want = TRANSCRIPT_TAIL_BYTES;
          carry = '';
        } else {
          want = TRANSCRIPT_TAIL_BYTES;
        }
        setHeld({ path, record });
      }, () => { asking = false; });
    };
    ask();
    const timer = window.setInterval(ask, HER_RECORD_MS);
    const offReturn = onBackgroundEnd(ask);
    return () => { live = false; window.clearInterval(timer); offReturn(); };
  }, [host, home, path]);
  return held !== null && held.path === path ? held.record : NO_RECORD;
}

/* ---- HER ROW'S PARTS, in the dock's own descriptors ---------------------------------------------------------------- */

/** Her account and plan in the dock's chip words (lib/labSwitch `labChipWords` over lib/labReal `buildLabRoutes`):
 *  "estate · Claude Ultra", from the account the meter names resident in her lane's seat home; null before one is read. */
export function herAccountWords(seat: Seat | null, family: string): { word: string; plan: string; mark: 'claude' | 'codex' } | null {
  if (seat === null) return null;
  const codex = family === 'codex';
  const route = buildLabRoutes(codex ? { claude: null, codex: seat, credits: null } : { claude: seat, codex: null, credits: null });
  const way = codex ? route.codex : route.claude;
  if (way === undefined) return null;
  return codex
    ? { word: 'Codex', plan: way.plan || 'ChatGPT', mark: 'codex' }
    : { word: way.account, plan: way.plan ? `Claude ${way.plan}` : 'Claude', mark: 'claude' };
}

/** The dock's own sentence for a mode, without the key it names: her mode word is not a door here. */
const modeSentence = (mode: PermissionMode): string => PERMISSION_TIPS[mode].split(' \u00b7 ')[0];

export interface AssistantStripProps {
  /** Her lane's host (the project's), where her session runs. */
  host: string;
  /** Her lane as named now (lib/assistantLane `ASSISTANT_LANE_NOW` for any address she has had). */
  lane: string;
  /** Her seat's family, from her runtime (lib/seats `seatFamily`). */
  family: string;
  /** Her live session, from her lane's own read, or null while it is not known. */
  session: string | null;
  /** Her seat: her plate and her name's tip. */
  seat: Agent;
  /** Her project's name, for her mark's tip. */
  projectName: string;
  /** Her live transcript, from her lane's own read, where her model, effort and mode are read; null while not known. */
  transcript: LaneTranscriptRef | null;
  className?: string;
}

const NOTHING = (): void => undefined;

function AssistantStrip({ host, lane, family, session, seat, projectName, transcript, className }: AssistantStripProps): JSX.Element {
  const tip = useTip();
  

  const meterHost = isPublicEdition() ? seatHostFor(host) : ESTATE_HOST;
  const meter = useHerMeter(meterHost, lane, family);
  const contextLeft = useHerContext(host, session);
  const record = useHerRecord(host, transcript);
  /* The clock the reset and back times read, and, while a reading is kept, its age, once a second. */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), meter.late ? 1_000 : DOCK_CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [meter.late, meter.answer]);

  /* ONE ROW AT EVERY WIDTH, BY THE DOCK'S OWN LADDER (lib/bandLadder, `DOCK_BAND_DROP_ORDER`; ask 7dd1ea): on a narrow chat
   * her row first closes up as the dock's does (`air`, `meters`: ComposerDock.module.css names her bar beside the dock in
   * every rule of its row), then whole parts leave in the dock's order, never a part cut, and come back as the room does. */
  const band = useBandLadder(DOCK_BAND_DROP_ORDER);
  const units = band.units;
  const identity: StripIdentity = {
    

    dot: null,
    asking: false,
    plate: { kind: 'agent', id: seat.id },
    word: units.name ? 'Assistant' : '',
    tip: `${projectName} \u00b7 ${lane}`,
    herChat: true,
  };
  const words = herAccountWords(meter.answer?.seat ?? null, family);
  const account: StripAccount | null = words === null ? null : {
    form: 'read',
    word: words.word,
    plan: words.plan,
    planPlain: true,
    family: words.mark,
    label: `Assistant runs on ${words.word}, ${words.plan}`,
    alertClass: null,
    open: false,
    disabled: true,
    plain: true,
    tip: `Assistant runs on ${words.word} \u00b7 ${words.plan}, the account her own seat home holds.`,
    onOpen: NOTHING,
    wordShown: units.accountWord,
  };
  const modelWord = record.model === null ? null : modelDisplayName(record.model);
  const model: StripModel | null = modelWord === null || modelWord === '' || !units.model ? null : {
    glyph: modelGlyph(family, modelWord),
    word: modelWord,
    effort: record.effort,
    effortVisible: units.effort,
    speed: null,
    version: null,
    note: null,
    open: false,
    disabled: true,
    plain: true,
    tip: 'The model answering Assistant, off her own record.',
    onOpen: NOTHING,
  };
  const permission = herPermission(record.mode);
  const whole = herRead(meter, contextLeft, family, now);
  /* What fits: the whole reading, less the parts the ladder has taken (the dock's own filter). */
  const read: StripRead = {
    ...whole,
    windows: whole.windows
      .filter((w) => (w.key === '7d' ? units.sevenDay : w.key === '5h' ? units.fiveHour : true))
      .map((w) => (w.key === '5h' && !units.fiveHourBack ? { ...w, reset: null } : w)),
    reset: units.clock ? whole.reset : null,
  };
  /* The row's source, before the ladder took anything, and what it draws now: a source that moves is measured afresh. */
  const source = JSON.stringify([words, modelWord, record.effort, permission, whole]);
  const drawn = JSON.stringify([band.drops, read, account?.wordShown ?? null, model?.effortVisible ?? null]);
  const { remeasure, contentChanged } = band;
  const heldSource = useRef(source);
  useEffect(() => {
    if (heldSource.current === source) { remeasure(); return; }
    heldSource.current = source;
    contentChanged(source);
  }, [remeasure, contentChanged, source, drawn]);
  return (
    <div className={`${cd.strip}${className ? ` ${className}` : ''}`} data-assistant-strip="" data-assistant-strip-lane={lane}
      data-band-drops={band.drops} data-band-fit={units.air ? undefined : units.meters ? 'close' : 'bare'}>
      <StatusStrip
        surface="chat"
        rowRef={band.rowRef}
        identity={identity}
        account={account}
        model={model}
        read={read}
        trailing={<>
          {/* THE NOTICES' PILLS, as the dock's row ends with them: the app's own notices, never one lane's. */}
          <NoticePills pillClassName={`${cd.count} ${cd.countOpener}`} openClassName={cd.countOpen} />
          {/* HER MODE, in the dock's word and mark at the row's end, with no door: the dock's mode menu types into the
              lane in front. */}
          {permission !== null ? (
            <button
              type="button"
              className={`mono ${cd.permWord}${permission === 'bypass' ? ` ${cd.permWordBypass}` : ''}`}
              data-permission-mode={permission}
              data-door-plain=""
              disabled
              style={{ cursor: 'default' }}
              aria-label={`Assistant: ${modeSentence(permission)}`}
              data-tip={tip(`Assistant: ${modeSentence(permission)}.`)}
            >
              {permission === 'bypass' ? <BypassBandGlyph /> : <PermissionGlyph mode={permission} />}
              <span>{permission}</span>
            </button>
          ) : null}
        </>}
      />
    </div>
  );
}

export default memo(AssistantStrip);
