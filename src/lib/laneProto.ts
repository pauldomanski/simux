

import { useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react';
import { closeAssistantChat, showAgent, useStore } from '../store/useStore';
import {
  answerGroups, feedRows, filingStampTime, noteRowOf, rowHost, struckAnswers, type AnswerMarks, type AnswerRowRead, type AnswersFeed,
} from './answers';
import { deliveryTarget } from './artifactDelivery';
import type { AskItem } from './ask';
import { backToLane, chatInFront } from './chatView';
import type { AnswerSnoozes } from './inboxSnooze';
import { rowWaitsOnHim } from './inboxPanelLook';
import { listedByDefault } from './laneInboxList';
import { laneAddressKey, seatForAddress, type LaneAddress } from './laneMap';
import { MEDIA_DOOR_TIMEOUT_MS, mediaAddress, mediaDoorReading, onMediaDoorChange } from './mediaDoor';
import { reopenPrototype, usePrototyped, type PrototypeOption } from './prototypeThis';
import { stagePresentation } from './stageMedia';
import { stageNoteOf } from './stageNote';
import { openPageOnStage, STAGE_PAGE_ID, stagePageDoor } from './stagePage';
import { detailsPageRunsNothing, pageRunsNothing } from './pagePolicy';
import { assistantSeatFor } from './assistantSeat';
import { isWebPageMedia } from './protoAddress';
import { openExternal } from './reveal';
import { reportFailure } from './alert';

/** Every word the prototype's doors put on screen. */
export const PROTO_KEY_WORDS = {
  /** The header key's one word. */
  key: 'Prototype',
  /** What one press does: the tooltip and the name of both doors. */
  open: 'Open the prototype',
} as const;

/** The set's glyph both doors wear (src/assets/glyphs/ctl-prototype.svg). */
export const PROTO_GLYPH = 'ctl-prototype';

/** A lane's prototype: the note that hands it to him, by its box, lane and file, with what one press puts up. */
export interface LaneProto {
  host: string;
  lane: string;
  file: string;
  /** The page the door serves for the note, as the stage runs it: present once the door has said it runs. */
  page?: AskItem;
  /** The option he prototyped, when it is newer than the lane's page (lib/prototypeThis). */
  option?: PrototypeOption;
}

/** One of a lane's newest delivered pages, before the door is asked: its note, the page's path and its name. */
export interface ProtoCandidate {
  host: string;
  lane: string;
  file: string;
  media: string;
  label: string;
  /** When the note was filed, or null for a stamp that does not read. */
  at: number | null;
}

/** One prototype as one word: its box, lane and file. */
export function protoKey(proto: Pick<LaneProto, 'host' | 'lane' | 'file'>): string {
  return `${proto.host}\n${proto.lane}\n${proto.file}`;
}

/** How many of a lane's newest delivered pages are read for its prototype. */
export const PROTO_PAGE_NOTES = 3;

/** The page door a note hands him, read as lib/protoStage `pageNoteAsksDoor` reads it: the page's path and its name. */
function noteDoor(row: AnswerRowRead): { media: string; label: string } | null {
  const presented = stagePresentation(row);
  if (presented.look !== 'page' || presented.delivery === null) return null;
  const host = rowHost(row);
  const target = deliveryTarget(presented.delivery, '~', host);
  if (target === null) return null;
  const door = stagePageDoor(presented.delivery, target, host, { lane: row.lane, file: row.file });
  return door === null ? null : { media: door.media, label: door.label };
}

/**
 * EVERY LANE'S PAGES, by the lane's address key (lib/laneMap `laneAddressKey`): its newest delivered notes that hand him
 * a page, newest first, one for each page path (the newest note for it), at most {@link PROTO_PAGE_NOTES}. A delivered
 * note with no page is passed over: it never takes the prototype away (a). The groups come newest first (lib/answers
 * `answerGroups`). The door is asked about them by {@link useLaneProto}.
 */
export function laneProtos(
  answers: AnswersFeed,
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
): Map<string, ProtoCandidate[]> {
  const rows = feedRows(answers);
  const struck = struckAnswers(rows);
  const out = new Map<string, ProtoCandidate[]>();
  for (const group of answerGroups(rows)) {
    const head = group.head;
    if (!listedByDefault(group, marks, struck, snoozes, now) || rowWaitsOnHim(head)) continue;
    const door = noteDoor(head);
    if (door === null) continue;
    const address = laneAddressKey({ host: rowHost(head), lane: head.lane });
    const pages = out.get(address) ?? [];
    if (pages.length >= PROTO_PAGE_NOTES || pages.some((page) => page.media === door.media)) continue;
    pages.push({ host: rowHost(head), lane: head.lane, file: head.file, media: door.media, label: door.label, at: filingStampTime(head.asked) });
    out.set(address, pages);
  }
  return out;
}

/* ---- THE ONE READING, SHARED --------------------------------------------------------------------------------------- *
 * Every row and the header ask for their own lane, so the reading is made once for the inputs it reads and handed to
 * each of them; an inbox sweep that brought nothing new keeps the same answer, and no door draws again. */

interface Reading {
  answers: AnswersFeed;
  marks: AnswerMarks;
  snoozes: AnswerSnoozes;
  now: number;
  on: boolean;
  candidates: ReadonlyMap<string, ProtoCandidate[]>;
}

let last: Reading | null = null;

/** THE ARRIVALS: the pages seen so far (null until the first reading of an inbox that was read, with notes opening on
 *  the stage), and when each one that came later was first seen. */
let known: Set<string> | null = null;
const arrivals = new Map<string, number>();

/** How long after its note arrives a prototype's icon still makes its entrance as it mounts, in ms: room for the door to
 *  answer, and no more. */
export const PROTO_ARRIVAL_MS = 10_000;

/** Every lane's pages, read off the store's inbox (lib/stagePage reads the stage's switch from the store itself). */
export function protoCandidatesOf(s: {
  answers: AnswersFeed;
  answerDispositions: AnswerMarks;
  answerSnoozes: AnswerSnoozes;
  snoozeClock: number;
  stageProto: { openOnStage: boolean };
}): ReadonlyMap<string, ProtoCandidate[]> {
  const on = s.stageProto.openOnStage;
  if (last !== null && last.answers === s.answers && last.marks === s.answerDispositions
    && last.snoozes === s.answerSnoozes && last.now === s.snoozeClock && last.on === on) return last.candidates;
  const candidates = laneProtos(s.answers, s.answerDispositions, s.answerSnoozes, s.snoozeClock);
  noteArrivals(candidates, s.answers.kind === 'read' && on);
  last = { answers: s.answers, marks: s.answerDispositions, snoozes: s.answerSnoozes, now: s.snoozeClock, on, candidates };
  return candidates;
}

function noteArrivals(candidates: ReadonlyMap<string, ProtoCandidate[]>, read: boolean): void {
  if (!read) return;
  const keys = [...candidates.values()].flat().map(protoKey);
  if (known === null) {
    known = new Set(keys);
    return;
  }
  const at = Date.now();
  for (const key of keys) {
    if (known.has(key)) continue;
    known.add(key);
    arrivals.set(key, at);
  }
}

/** True for a prototype whose note arrived a moment ago, after the app's first reading: its icon comes up as it mounts.
 *  An option he prototyped himself is simply there. */
export function protoArrives(proto: Pick<LaneProto, 'host' | 'lane' | 'file'> & { option?: unknown }, now: number = Date.now()): boolean {
  if (proto.option !== undefined) return false;
  const at = arrivals.get(protoKey(proto));
  return at !== undefined && now - at < PROTO_ARRIVAL_MS;
}

/* ---- WHETHER A PAGE CAN RUN (b) ---------------------------------------------------------------------------------------- */

/** How much of a page's start is read for its head, in bytes. */
export const PROTO_HEAD_BYTES = 8_192;

/** A page whose own head forbids every script is a document, not a prototype (lib/pagePolicy, read by the kinds seam
 *  too). */
export { pageRunsNothing };

/* ---- THE DOOR, ASKED LITTLE (c) ---------------------------------------------------------------------------------------- */

/** What the door said of one page path: being asked, a page it serves that runs (live), a page it serves that cannot
 *  run (document), none it serves (not), or no door to ask (shut). */
type DoorWord =
  | { word: 'asking' }
  | { word: 'live'; sha: string; w: number; h: number }
  | { word: 'document' }
  | { word: 'not' }
  | { word: 'shut' };

/** The most questions asked for a path under no folder the door has answered from, shortest tail first: a lane's pages
 *  sit one level below their door root, a studio's a few, and the walk stops at the first that answers (the same bound
 *  as the page's own window, lib/livePage PAGE_TOKEN_TRIES). */
export const PROTO_DOOR_TAILS = 9;

/** How long a shut door waits before a page is asked about again, in ms (lib/mediaDoor MISSING_RETRY_MS). */
export const PROTO_DOOR_RETRY_MS = 30_000;

/** How many pages the door is asked about at once, so the first reading is spread out rather than sent in one burst. */
export const PROTO_DOOR_ASKS_AT_ONCE = 2;

/** The least time between two wakes of the door's index, in ms (lib/livePage PAGE_REINDEX_GAP_MS). */
const WAKE_GAP_MS = 30_000;

const doorWords = new Map<string, DoorWord>();
/** The folders the door has answered from: a path under one is asked with one question. */
const roots = new Set<string>();
/** The pages a door on screen is showing, so a retry asks only for what is still wanted. */
const wanted = new Map<string, { media: string; fresh: boolean; n: number }>();
const doorListeners = new Set<() => void>();
let healHeard: (() => void) | null = null;
let wokeAt = Number.NEGATIVE_INFINITY;
/** Every question the icon has sent the door, counted for the request budget's own test. */
let asked = 0;

function setWord(key: string, word: DoorWord): void {
  const was = doorWords.get(key);
  if (was !== undefined && was.word === word.word && (word.word !== 'live' || (was.word === 'live' && was.sha === word.sha))) return;
  doorWords.set(key, word);
  for (const listen of [...doorListeners]) listen();
}

function subscribeDoor(listen: () => void): () => void {
  doorListeners.add(listen);
  return () => { doorListeners.delete(listen); };
}

/** The door's own fetch, or none. */
function doorFetch(): ((address: string, init?: RequestInit) => Promise<Response>) | null {
  const found = (globalThis as { fetch?: (address: string, init?: RequestInit) => Promise<Response> }).fetch;
  return typeof found === 'function' ? found.bind(globalThis) : null;
}

/** One path segment, percent encoded as the door decodes it (lib/livePage `pageTokens`). */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** The questions for one path: the one token under a folder the door has answered from, else the shortest tails first. */
function tokensFor(media: string): string[] {
  const parts = media.split('/').filter((part) => part !== '');
  for (const root of roots) {
    if (media.startsWith(root) && media.length > root.length) {
      return [media.slice(root.length).split('/').filter((part) => part !== '').map(encodeSegment).join('/')];
    }
  }
  const out: string[] = [];
  for (let take = 1; take <= Math.min(parts.length, PROTO_DOOR_TAILS); take += 1) {
    out.push(parts.slice(parts.length - take).map(encodeSegment).join('/'));
  }
  return out;
}

type SidecarSaid =
  | { kind: 'page'; sha: string; trusted: boolean; w: number; h: number; path: string | null }
  | { kind: 'missing' }
  | { kind: 'other' }
  | { kind: 'unreachable' };

async function askSidecar(origin: string, token: string): Promise<SidecarSaid> {
  const fetcher = doorFetch();
  if (fetcher === null) return { kind: 'unreachable' };
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control === null ? null : setTimeout(() => { control.abort(); }, MEDIA_DOOR_TIMEOUT_MS);
  asked += 1;
  try {
    const answer = await fetcher(`${origin}/s/${token}`, { cache: 'no-store', ...(control === null ? {} : { signal: control.signal }) });
    if (answer.status === 404) return { kind: 'missing' };
    if (!answer.ok) return { kind: 'other' };
    const doc = await answer.json() as Record<string, unknown> | null;
    if (doc === null || typeof doc !== 'object' || doc.kind !== 'page') return { kind: 'other' };
    const side = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000 ? value : 0);
    return {
      kind: 'page',
      sha: typeof doc.sha256 === 'string' ? doc.sha256 : '',
      trusted: doc.trusted === true,
      w: side(doc.w),
      h: side(doc.h),
      path: typeof doc.path === 'string' ? doc.path : null,
    };
  } catch {
    return { kind: 'unreachable' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** THE PAGE'S HEAD: its first few kilobytes, read off the door's `/m` and let go, or null when they could not be read. */
async function readHead(origin: string, sha: string): Promise<string | null> {
  const fetcher = doorFetch();
  if (fetcher === null) return null;
  asked += 1;
  try {
    const answer = await fetcher(`${origin}/m/${sha}`);
    if (!answer.ok) return null;
    const reader = answer.body?.getReader?.();
    if (reader === undefined) return typeof answer.text === 'function' ? (await answer.text()).slice(0, PROTO_HEAD_BYTES) : null;
    const decoder = new TextDecoder();
    let head = '';
    while (head.length < PROTO_HEAD_BYTES && !/<\/head>/i.test(head)) {
      const { done, value } = await reader.read();
      if (done || value === undefined) break;
      head += decoder.decode(value, { stream: true });
    }
    void reader.cancel().catch(() => undefined);
    return head;
  } catch {
    return null;
  }
}

/** One wake of the door's index (one `/m` miss rebuilds it, media-door.py REINDEX_COOLDOWN_S), at most one a gap. */
async function wake(origin: string): Promise<boolean> {
  const fetcher = doorFetch();
  const now = Date.now();
  if (fetcher === null || now - wokeAt < WAKE_GAP_MS) return false;
  wokeAt = now;
  asked += 1;
  try {
    await fetcher(`${origin}/m/${'0'.repeat(64)}`, { method: 'HEAD', cache: 'no-store' });
    return true;
  } catch {
    return false;
  }
}

/** THE DOOR'S ANSWER FOR ONE PAGE PATH: whether it serves a page there, and whether that page can run. `fresh` is a page
 *  that arrived while the app is open, the one case the door's index is woken for. */
async function readDoor(media: string, fresh: boolean): Promise<DoorWord> {
  const origin = (await mediaDoorReading().catch(() => null))?.replace(/\/+$/, '') ?? null;
  if (origin === null) return { word: 'shut' };
  /* What one page the door serves comes to: a page that is not trusted yet is none, one whose head forbids every
   * script is a document, and any other runs. */
  const runs = async (said: Extract<SidecarSaid, { kind: 'page' }>): Promise<DoorWord> => {
    if (!said.trusted || !/^[0-9a-f]{64}$/.test(said.sha)) return { word: 'not' };
    const head = await readHead(origin, said.sha);
    return head !== null && detailsPageRunsNothing(head) ? { word: 'document' } : { word: 'live', sha: said.sha, w: said.w, h: said.h };
  };
  const once = async (): Promise<DoorWord | 'missing'> => {
    let missed = false;
    let other: Extract<SidecarSaid, { kind: 'page' }> | null = null;
    for (const token of tokensFor(media)) {
      const said = await askSidecar(origin, token);
      if (said.kind === 'unreachable') return { word: 'shut' };
      if (said.kind !== 'page') { missed = missed || said.kind === 'missing'; continue; }
      /* A short tail can name another root's file of the same name: the page must be this path's own, and only its own
       * folder is learned. A sidecar that names its path another way is taken from the longest tail that answers. */
      if (said.path !== null && said.path !== media) { other = said; continue; }
      const parts = media.split('/').filter((part) => part !== '');
      roots.add(`/${parts.slice(0, parts.length - token.split('/').length).join('/')}/`);
      return runs(said);
    }
    if (other !== null) return runs(other);
    return missed ? 'missing' : { word: 'not' };
  };
  const first = await once();
  if (first !== 'missing') return first;
  if (!fresh || !await wake(origin)) return { word: 'not' };
  const again = await once();
  return again === 'missing' ? { word: 'not' } : again;
}

const queue: string[] = [];
let running = 0;
/** Moved by a test's reset, so an answer asked before it lands on nothing. */
let generation = 0;

/** Ask the door about one page path, unless it has answered or is being asked. */
function askDoor(key: string): void {
  if (doorWords.has(key)) return;
  hearHeals();
  setWord(key, { word: 'asking' });
  queue.push(key);
  pump();
}

/** Ask the next pages in line, a few at a time; a page no door on screen wants any more is not asked about. */
function pump(): void {
  while (running < PROTO_DOOR_ASKS_AT_ONCE && queue.length > 0) {
    const key = queue.shift()!;
    const want = wanted.get(key);
    if (want === undefined) {
      doorWords.delete(key);
      continue;
    }
    running += 1;
    const round = generation;
    void readDoor(want.media, want.fresh).then((word) => {
      if (round !== generation) return;
      running -= 1;
      setWord(key, word);
      if (word.word === 'shut') {
        setTimeout(() => {
          if (doorWords.get(key)?.word !== 'shut') return;
          doorWords.delete(key);
          if (wanted.has(key)) askDoor(key);
        }, PROTO_DOOR_RETRY_MS);
      }
      pump();
    });
  }
}

/** A DOOR THAT HEALS OR MOVES IS ASKED AGAIN about every page it was not reached for. */
function hearHeals(): void {
  if (healHeard !== null) return;
  healHeard = onMediaDoorChange(() => {
    for (const [key, word] of [...doorWords]) {
      if (word.word !== 'shut') continue;
      doorWords.delete(key);
      if (wanted.has(key)) askDoor(key);
    }
  });
}

/** A door on screen wants this page's answer: asked now if it has none; the return lets it go. */
function wantDoor(key: string, media: string, fresh: boolean): () => void {
  const was = wanted.get(key);
  wanted.set(key, { media, fresh: fresh || (was?.fresh ?? false), n: (was?.n ?? 0) + 1 });
  askDoor(key);
  return () => {
    const now = wanted.get(key);
    if (now === undefined) return;
    if (now.n <= 1) wanted.delete(key);
    else wanted.set(key, { ...now, n: now.n - 1 });
  };
}

/** The page path's word key: one per box and path, shared by every note and lane that hands him it. */
function pageKey(host: string, media: string): string {
  return `${host}\n${media}`;
}

/** WHICH OF A LANE'S PAGES IS ITS PROTOTYPE, as the door has said so far: the newest that runs live, once every newer
 *  one is known not to; and the one to ask about next, while none is. */
export function protoVerdict(
  pages: readonly ProtoCandidate[],
  wordOf: (key: string) => DoorWord['word'] | undefined,
): { proto: number; ask: number } {
  for (let i = 0; i < pages.length; i += 1) {
    const word = wordOf(pageKey(pages[i]!.host, pages[i]!.media));
    if (word === 'live') return { proto: i, ask: -1 };
    if (word === 'document' || word === 'not') continue;
    return { proto: -1, ask: i };
  }
  return { proto: -1, ask: -1 };
}

/* ---- ON SCREEN ----------------------------------------------------------------------------------------------------- */

let seen: IntersectionObserver | null = null;
const seenBy = new Map<Element, (on: boolean) => void>();

/** True while `watch` stands in the window's view (no `watch`: always). A window with no observer counts it in view. */
function useOnScreen(watch: RefObject<Element> | undefined): boolean {
  const [on, setOn] = useState(watch === undefined || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = watch?.current ?? null;
    if (el === null || typeof IntersectionObserver === 'undefined') return undefined;
    if (seen === null) {
      seen = new IntersectionObserver((entries) => {
        for (const entry of entries) seenBy.get(entry.target)?.(entry.isIntersecting);
      });
    }
    seenBy.set(el, setOn);
    seen.observe(el);
    return () => {
      seenBy.delete(el);
      seen?.unobserve(el);
    };
  }, [watch]);
  return on;
}

/**
 * THIS LANE'S PROTOTYPE, kept current, or null. The store is asked for one word (the lane's pages, by file and path),
 * the door's answers are read as one word (which page is the prototype, and which is asked next), and an option he
 * prototyped in the lane stands for it while it is the newer. `watch` is the element that shows it: the door is asked
 * only while that element is on screen.
 */
export function useLaneProto(address: LaneAddress | null, watch?: RefObject<Element>): LaneProto | null {
  const host = address?.host ?? null;
  const lane = address?.lane ?? null;
  const list = useStore((s) => {
    if (host === null || lane === null) return '';
    const pages = protoCandidatesOf(s).get(laneAddressKey({ host, lane })) ?? [];
    return pages.map((page) => [page.file, page.media, page.label, String(page.at ?? '')].join('\u0000')).join('\n');
  });
  const pages = useMemo((): ProtoCandidate[] => {
    if (host === null || lane === null || list === '') return [];
    return list.split('\n').map((line) => {
      const [file = '', media = '', label = '', at = ''] = line.split('\u0000');
      return { host, lane, file, media, label, at: at === '' ? null : Number(at) };
    });
  }, [host, lane, list]);
  const verdict = useSyncExternalStore(
    subscribeDoor,
    () => { const v = protoVerdict(pages, (key) => doorWords.get(key)?.word); return `${v.proto}\n${v.ask}`; },
    () => '-1\n-1',
  );
  const [protoAt, askAt] = verdict.split('\n').map(Number) as [number, number];
  const onScreen = useOnScreen(watch);
  const ask = askAt >= 0 ? pages[askAt] ?? null : null;
  const askKey = ask === null ? null : pageKey(ask.host, ask.media);
  const askFresh = ask !== null && protoArrives(ask);
  useEffect(() => {
    if (!onScreen || ask === null || askKey === null) return undefined;
    return wantDoor(askKey, ask.media, askFresh);
    // The key names the page; the candidate object is a new one on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onScreen, askKey, askFresh]);
  const prototyped = usePrototyped(address);
  const found = protoAt >= 0 ? pages[protoAt] ?? null : null;
  const word = found === null ? undefined : doorWords.get(pageKey(found.host, found.media));
  const live = word !== undefined && word.word === 'live' ? word : null;
  return useMemo((): LaneProto | null => {
    const page = found === null || live === null ? null : {
      host: found.host, lane: found.lane, file: found.file,
      page: {
        id: STAGE_PAGE_ID, media: found.media, sha256: live.sha, thumbSha256: '', posterSha256: null, w: live.w, h: live.h,
        kind: 'page' as const, duration: null, alt: found.label, compare: null, compareSha256: null, checks: [], refusal: null,
      },
    };
    /* AN OPTION HE PROTOTYPED IS THE LANE'S PROTOTYPE while it is newer than the lane's page. */
    if (prototyped !== null && (page === null || found === null || found.at === null || prototyped.at >= found.at)) {
      const { option } = prototyped;
      return { host: option.host, lane: option.lane, file: option.file, option };
    }
    return page;
  }, [found, live, prototyped]);
}

/* ---- THE ONE PRESS ---------------------------------------------------------------------------------------------- */

/** The prototype stands on its seat's stage already, as its page or as the note whose door is being asked. */
export function protoOnStage(seat: string, proto: Pick<LaneProto, 'host' | 'lane' | 'file'>): boolean {
  const up = stageNoteOf(seat);
  return up !== null && up.kind !== 'eval' && up.host === proto.host && up.lane === proto.lane && up.file === proto.file;
}

/** Assistant has no stage lane. Her prototype keeps its exact page and opens through the browser's existing door. */
async function openAssistantPrototype(proto: LaneProto): Promise<void> {
  closeAssistantChat();
  try {
    const item = proto.option?.item ?? proto.page;
    if (item !== undefined) {
      if (item.refusal !== null) throw new Error('The page is unavailable.');
      const address = isWebPageMedia(item.media) ? item.media
        : mediaAddress(await mediaDoorReading() ?? '', 'm', item.sha256);
      if (address === null || address === '') throw new Error('The page is unavailable.');
      await openExternal(address);
      return;
    }
    const row = noteRowOf(useStore.getState().answers, proto);
    const delivery = row === undefined ? null : stagePresentation(row).delivery;
    if (row !== undefined && delivery !== null) {
      const { pressDelivery } = await import('./deliveryPress');
      await pressDelivery(row, 0, { delivers: [delivery], inTab: true });
      return;
    }
    const opened = useStore.getState().openAnswer(proto.lane, proto.file, proto.host);
    if (!opened.ok) throw new Error('The note is unavailable.');
  } catch {
    reportFailure("Assistant's prototype could not open. Open its note in the inbox and try again.");
  }
}

/**
 * OPEN THE PROTOTYPE, IN ONE PRESS, FROM ANYWHERE: the lane comes to the front (as a press on its row brings it, the
 * inbox following it under This lane), with its chat in front (Chat view turned on, the lane's own tab, its terminal
 * put back), and the page goes on the stage running, from the door's own answer, as the design stage. An option he
 * prototyped opens again with nothing sent. A prototype already standing on the stage in front is left as it is, so a
 * second press never swaps a running page for its card. True when it is up or already was.
 */
export function openLaneProto(proto: LaneProto): boolean {
  const s = useStore.getState();
  const seat = seatForAddress(s.projects, { host: proto.host, lane: proto.lane });
  if (seat === null) return false;
  if (assistantSeatFor(s, seat.id) !== null) { void openAssistantPrototype(proto); return true; }
  if (s.agent === seat.id && protoOnStage(seat.id, proto)) return true;
  if (!s.simpleMode) s.setSimpleMode(true);
  if (useStore.getState().agent !== seat.id) showAgent(seat.id);
  const now = useStore.getState();
  if (now.stageProto.inboxThisLane) now.setAnswersLane({ host: proto.host, lane: proto.lane });
  if (!chatInFront(seat.id, now.sessions[seat.id])) backToLane(seat.id, useStore.getState());
  if (proto.option !== undefined) return reopenPrototype(proto.option);
  if (proto.page !== undefined) return openPageOnStage({ host: proto.host, lane: proto.lane, file: proto.file }, proto.page);
  /* No page from the door yet: the note on the stage by its View (the store's `openNoteFull`), where its window asks the
   * door, since its row's own door now opens a page under its row in the inbox (components/kinds/placement). */
  return useStore.getState().openNoteFull({ host: proto.host, lane: proto.lane, file: proto.file });
}

/** How many questions the icon has sent the door since the last reset, for the request budget's own test. */
export function protoDoorQuestionsForTest(): number {
  return asked;
}

/** Back to the module's first state, for a test. */
export function resetLaneProtoForTest(): void {
  last = null;
  known = null;
  arrivals.clear();
  doorWords.clear();
  roots.clear();
  wanted.clear();
  queue.length = 0;
  running = 0;
  generation += 1;
  asked = 0;
  wokeAt = Number.NEGATIVE_INFINITY;
  seen?.disconnect();
  seen = null;
  seenBy.clear();
  healHeard?.();
  healHeard = null;
}
