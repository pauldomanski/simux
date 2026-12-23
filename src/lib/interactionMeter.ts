

import { flushBootJournal, noteBoot } from './bootJournal';
import { isTauri } from './pty';
import { listen } from '@tauri-apps/api/event';

/** The core's quit request to the page (persist.ts EVENT_FLUSH): the one hook that fires for the red button, Command Q
 *  and a TERM alike. */
const QUIT_EVENT = 'dmux://flush-persistence';
/** What the core sets on the page at launch when SIMUX_METER_FLUSH_EACH=1 is in the app's environment. */
export const FLUSH_EACH_ENV = 'SIMUX_METER_FLUSH_EACH';

export const INTERACTION_KINDS = [
  'switch-held', 'switch-unseen', 'note-inline', 'note-stage', 'send-bubble', 'send-words', 'done', 'escape',
  'back-chat', 'all-lanes-note',
] as const;
export type InteractionKind = (typeof INTERACTION_KINDS)[number];

/** One journal line at most this often. */
export const INTERACTION_LINE_MS = 60 * 60 * 1000;
/** How long each press's answer is watched for before the press counts as late. */
export const WATCH_MS = { switch: 5_000, note: 4_000, bubble: 2_000, words: 120_000, done: 10_000, escape: 3_000, back: 3_000 } as const;
/** The most samples one kind keeps in an hour (a long hour's later presses still count toward n and late). */
export const SAMPLES_KEPT = 4_000;

/** What stands over the chat, whose going is Escape's answer. */
const OVER = '[data-stage-note],[data-lane-sheet],[data-eval-send],[data-html-frame],[data-kind-dropdown]';

export interface InteractionSample { kind: InteractionKind; first: number | null; ready: number | null }

interface Bucket { first: number[]; ready: number[]; late: number; n: number }

let buckets = new Map<InteractionKind, Bucket>();
let recent: InteractionSample[] = [];
let costMs = 0;
let presses = 0;
/** Where the meter's own time went: its press listeners, and each kind of watch's frames. */
let costBy: Record<string, number> = {};

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function bucketOf(kind: InteractionKind): Bucket {
  let b = buckets.get(kind);
  if (!b) { b = { first: [], ready: [], late: 0, n: 0 }; buckets.set(kind, b); }
  return b;
}

/** Add one sample (a null `ready` is a late press). */
export function recordInteraction(kind: InteractionKind, first: number | null, ready: number | null): void {
  const b = bucketOf(kind);
  b.n += 1;
  if (ready === null) b.late += 1;
  if (b.first.length < SAMPLES_KEPT && first !== null) b.first.push(first);
  if (b.ready.length < SAMPLES_KEPT && ready !== null) b.ready.push(ready);
  recent.push({ kind, first, ready });
  if (recent.length > 400) recent.splice(0, 200);
}

/** The nearest rank percentile (a reading that happened, never an interpolation). */
function rank(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}
const r0 = (n: number): string => String(Math.round(n));
function triple(xs: readonly number[]): string {
  if (xs.length === 0) return 'none';
  const s = [...xs].sort((a, b) => a - b);
  return `${r0(rank(s, 0.5))}/${r0(rank(s, 0.95))}/${r0(s[s.length - 1]!)}`;
}

/** The hour's line, from what was gathered. Pure, so a test can read it. Numbers only: kinds, counts and milliseconds. */
export function interactionWords(
  gathered: ReadonlyMap<InteractionKind, Bucket>,
  cost: { ms: number; presses: number },
): string {
  const parts: string[] = [];
  for (const kind of INTERACTION_KINDS) {
    const b = gathered.get(kind);
    if (!b || b.n === 0) continue;
    parts.push(`${kind} n=${b.n} first=${triple(b.first)} ready=${triple(b.ready)} late=${b.late}`);
  }
  const per = cost.presses === 0 ? 0 : cost.ms / cost.presses;
  parts.push(`meter-ms-per-press=${(Math.round(per * 1000) / 1000).toString()}`);
  return parts.join(' | ');
}

/** The meter's own time: every listener and frame callback it ran, and the presses they served, with where it went. */
export function interactionMeterCost(): { ms: number; presses: number; perPress: number; by: Record<string, number> } {
  return { ms: costMs, presses, perPress: presses === 0 ? 0 : costMs / presses, by: { ...costBy } };
}

/** What the meter gathered since its last line, newest last (at most a few hundred), for the suite. */
export function interactionSamples(): readonly InteractionSample[] {
  return recent.slice();
}

/** Write the line: the hour's (the hour starts over) or, with `startOver` false, the running total (the test switch). */
function emitHour(startOver = true): void {
  if ([...buckets.values()].every((b) => b.n === 0)) return;
  const words = interactionWords(buckets, { ms: costMs, presses });
  if (startOver) buckets = new Map();
  try { noteBoot('interactions', words); } catch { /* Best effort: the meter never breaks the page. */ }
}

/** Is the test only switch on? Read each time, because the core sets it a moment after the page starts. */
function flushEachOn(): boolean {
  return typeof window !== 'undefined' && (window as unknown as Record<string, unknown>)[`__${FLUSH_EACH_ENV}__`] === true;
}

/** The app is going: write what the hour holds and push the journal's queue out at once. */
function emitAtQuit(): void {
  try { emitHour(); } catch { /* Best effort. */ }
  try { flushBootJournal(); } catch { /* Best effort. */ }
}

/** The running meter's way to start a back-chat watch, for lib/chatView's one act (null when no meter runs). */
let backStarter: (() => void) | null = null;

/** Called by the one act every way back to the chat ends in (lib/chatView `backToLane`), before it changes anything. */
export function noteBackToChat(): void {
  backStarter?.();
}

/* ---------------------------------------------------------------------------------------------------------------- */

/** One press being watched: what its frames ask, and when to stop. */
interface Watch {
  group: 'switch' | 'note' | 'allnote' | 'bubble' | 'words' | 'done' | 'escape' | 'back';
  press: number;
  frames: number;
  first: number | null;
  /** The frame index content was seen at, so its paint is stamped one frame on. */
  seen: number | null;
  kind: InteractionKind | null;
  cap: number;
  /** Answers the kind once its content is drawn, else null. Reads attributes and links only. */
  check: () => InteractionKind | null;
  /** A watch whose frames only look when something changed (the long one). */
  dirty?: boolean;
  stop?: () => void;
  /** Runs once the sample is taken (the send's second watch starts here). */
  then?: (w: Watch) => void;
}

/** Start the meter. Returns what stops it. Each start is its own meter; App starts one for the page's life. */
export function startInteractionMeter(o: { untrustedForTest?: boolean } = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  let stopped = false;
  const watches = new Set<Watch>();
  let raf = 0;
  let pending: { target: Element; at: number } | null = null;
  /* The last trusted pointer and key of his, on the page's clock, so a way back that ends in the app's one act (which
   * sees no event) is timed from the press that made it. */
  let lastPointer = -Infinity;
  let lastKey = -Infinity;
  const trusted = (e: Event): boolean => e.isTrusted || o.untrustedForTest === true;

  const timed = <A extends unknown[]>(fn: (...a: A) => void, part = 'press') => (...a: A): void => {
    const t = nowMs();
    try { fn(...a); } catch { /* The meter never breaks the page. */ }
    const spent = nowMs() - t;
    costMs += spent;
    costBy[part] = (costBy[part] ?? 0) + spent;
  };

  const finish = (w: Watch, ready: number | null): void => {
    watches.delete(w);
    w.stop?.();
    const kind = w.kind ?? fallbackKind(w.group);
    recordInteraction(kind, w.first, ready);
    if (flushEachOn()) {
      emitHour(false);
      try { flushBootJournal(); } catch { /* Best effort. */ }
    }
    if (ready !== null) w.then?.(w);
  };

  const frame = timed((t: number): void => {
    raf = 0;
    if (stopped) return;
    const now = Math.max(t, nowMs());
    for (const w of [...watches]) {
      w.frames += 1;
      if (w.frames === 2 && w.first === null) w.first = now - w.press;
      if (w.seen !== null && w.frames > w.seen) { finish(w, now - w.press); continue; }
      if (now - w.press > w.cap) { finish(w, null); continue; }
      if (w.dirty === false) continue;
      if (w.dirty) w.dirty = false;
      const kind = w.check();
      if (kind !== null) { w.kind = kind; w.seen = w.frames; }
    }
    /* A watch that looks only when its list changed asks for no frame of its own until it does. */
    if ([...watches].some((w) => w.dirty !== false || w.seen !== null)) raf = window.requestAnimationFrame(frame);
  }, 'frames');

  const watch = (w: Watch): void => {
    presses += 1;
    watches.add(w);
    if (raf === 0 && typeof window.requestAnimationFrame === 'function') raf = window.requestAnimationFrame(frame);
  };

  /* ---- what each press watches ---- */

  const watchSwitch = (lane: string, at: number): void => {
    let chat: Element | null = null;
    let seenLoader = false;
    watch({
      group: 'switch', press: at, frames: 0, first: null, seen: null, kind: null, cap: WATCH_MS.switch,
      check: () => {
        if (chat === null || !chat.isConnected || chat.hasAttribute('data-lane-chat-press')) {
          const all = document.querySelectorAll(`[data-lane-chat="${cssEscape(lane)}"]`);
          chat = null;
          for (const el of Array.from(all)) if (!el.hasAttribute('data-lane-chat-press')) chat = el;
          if (chat === null && all.length > 0) {
            /* The frame the press paints (its loading line) decides the kind before the chat itself stands. */
            seenLoader ||= all[0]!.querySelector('[data-lane-chat-loading]') !== null;
            return null;
          }
          if (chat === null) return null;
        }
        if (chat.querySelector('[data-lane-chat-loading]') !== null) { seenLoader = true; return null; }
        if (chat.querySelector('[data-lane-chat-turn],[data-lane-chat-empty],[data-lane-chat-failed]') === null) return null;
        return seenLoader ? 'switch-unseen' : 'switch-held';
      },
    });
  };

  /** A note opened from the inbox. In All lanes, another lane's note (the row says so: `data-answer-other-lane`) is its own
   *  kind, drawn under its row or on the stage. */
  const watchNote = (row: Element | null, at: number, other = false): void => {
    const stageBefore = document.querySelector('[data-stage-note]');
    watch({
      group: other ? 'allnote' : 'note', press: at, frames: 0, first: null, seen: null, kind: null, cap: WATCH_MS.note,
      check: () => {
        if (row !== null && row.querySelector('[data-kind-dropdown]') !== null) return other ? 'all-lanes-note' : 'note-inline';
        const stage = document.querySelector('[data-stage-note]');
        return stage !== null && stage !== stageBefore ? (other ? 'all-lanes-note' : 'note-stage') : null;
      },
    });
  };

  /** BACK TO THE CHAT, every route (lib/chatView `backToLane` calls `noteBackToChat` first). Only when the chat is not
   *  already alone in front (something over it, or the terminal or browser key not at rest), so a chord pressed in the
   *  chat itself times nothing. It is timed from the press that made it (a pointer within two seconds, a key within a
   *  tenth), else from the call (the native menu). It is ready when nothing stands over the chat, both header keys are at
   *  rest and the lane's chat is drawn. */
  const stateOf = (selector: string, attribute: string): string | null => document.querySelector(selector)?.getAttribute(attribute) ?? null;
  const startBack = timed((): void => {
    if (stopped) return;
    for (const w of watches) if (w.group === 'back') return;
    const rest = (): boolean => (stateOf('[data-dmux-terminal-key]', 'data-dmux-terminal-key') ?? 'show') === 'show'
      && (stateOf('[data-dmux-browser-key]', 'data-dmux-browser-key') ?? 'show') === 'show'
      && document.querySelector(OVER) === null;
    if (rest()) return;
    const t = nowMs();
    const at = t - lastKey < 100 ? lastKey : t - lastPointer < 2_000 ? lastPointer : t;
    watch({
      group: 'back', press: at, frames: 0, first: null, seen: null, kind: 'back-chat', cap: WATCH_MS.back,
      check: () => (rest() && frontChat() !== null ? 'back-chat' : null),
    });
  });

  /* HIS BUBBLE AND THE LANE'S FIRST WORDS ARE NEW ELEMENTS, never a count: the chat shows his last turns only, so a new
   * turn can push an old one out and a count of rows stands still. The elements there at the press are remembered (by
   * reference, in weak sets), and the answer is the first one of the kind that was not there, with words in it. Whether
   * an element has words is read; what they say is never read or kept. */
  const freshIn = (chat: Element, selector: string, before: WeakSet<Element>): boolean => {
    for (const el of Array.from(chat.querySelectorAll(selector))) {
      if (!before.has(el) && (el.textContent ?? '') !== '') return true;
    }
    return false;
  };

  const watchSend = (at: number): void => {
    const chat = frontChat();
    if (chat === null) return;
    const yours = new WeakSet(Array.from(chat.querySelectorAll('[data-lane-chat-you]')));
    watch({
      group: 'bubble', press: at, frames: 0, first: null, seen: null, kind: 'send-bubble', cap: WATCH_MS.bubble,
      check: () => (chat.isConnected && freshIn(chat, '[data-lane-chat-you]', yours) ? 'send-bubble' : null),
      then: (bubble) => watchWords(chat, yours, bubble),
    });
  };

  /** The lane's first words: looked for only on frames after its chat's own list changed. THE ANSWER IS IN HIS TURN: the
   *  thread's last turn, opened by his own row as the transcript holds it (a bubble drawn from the record, not the one
   *  drawn at his press, and not there before it), with a reply row of the lane's in it that has words. A reply row that
   *  is new as an element is not enough on its own: a reply that finished typing itself onto the screen is drawn again
   *  as a new element, in the turn before. */
  const watchWords = (chat: Element, yoursBefore: WeakSet<Element>, bubble: Watch): void => {
    const list = chat.querySelector('[data-lane-chat-scroll]') ?? chat;
    const answered = (): boolean => {
      const turns = chat.querySelectorAll('[data-lane-chat-turn]');
      const last = turns[turns.length - 1];
      if (last === undefined) return false;
      const his = last.querySelector('[data-lane-chat-you]');
      if (his === null || his.getAttribute('data-lane-chat-you') !== '' || yoursBefore.has(his)) return false;
      for (const say of Array.from(last.querySelectorAll('[data-lane-chat-say]'))) if ((say.textContent ?? '') !== '') return true;
      return false;
    };
    const w: Watch = {
      group: 'words', press: bubble.press, frames: 0, first: bubble.first, seen: null, kind: 'send-words', cap: WATCH_MS.words,
      dirty: false,
      check: () => (chat.isConnected && answered() ? 'send-words' : null),
    };
    /* Its cap is a timer, not a frame: between changes it holds no frame loop open. */
    const late = window.setTimeout(timed(() => { if (watches.has(w)) finish(w, null); }, 'words'), WATCH_MS.words);
    if (typeof MutationObserver === 'function') {
      /* Only a change that touches a reply row of the lane's can be its first words: everything else in the chat (his
       * mark moving on, the live line's clock) wakes nothing. */
      const touchesSay = (records: MutationRecord[]): boolean => {
        for (const r of records) {
          if (r.target instanceof Element && r.target.closest('[data-lane-chat-say]') !== null) return true;
          for (const n of Array.from(r.addedNodes)) {
            if (n instanceof Element && (n.matches('[data-lane-chat-say]') || n.querySelector('[data-lane-chat-say]') !== null)) return true;
          }
        }
        return false;
      };
      const mo = new MutationObserver(timed((records: MutationRecord[]) => {
        if (!watches.has(w) || !touchesSay(records)) return;
        w.dirty = true;
        if (raf === 0) raf = window.requestAnimationFrame(frame);
      }, 'words'));
      mo.observe(list, { childList: true, subtree: true });
      w.stop = () => { mo.disconnect(); window.clearTimeout(late); };
    } else {
      w.dirty = undefined;
      w.stop = () => window.clearTimeout(late);
    }
    /* Counted under the bubble's press: the words are that press's second answer, not a press of their own. */
    watches.add(w);
    if (raf === 0) raf = window.requestAnimationFrame(frame);
  };

  const watchDone = (row: Element, at: number): void => {
    watch({
      group: 'done', press: at, frames: 0, first: null, seen: null, kind: 'done', cap: WATCH_MS.done,
      check: () => (row.isConnected ? null : 'done'),
    });
  };

  /** Escape's answer: what stood over the chat at the press gone, and nothing else over it (looked for again only once
   *  the element held from the press has left). */
  const watchEscape = (at: number): void => {
    let over = document.querySelector(OVER);
    if (over === null) return;
    watch({
      group: 'escape', press: at, frames: 0, first: null, seen: null, kind: 'escape', cap: WATCH_MS.escape,
      check: () => {
        if (over !== null && over.isConnected) return null;
        over = document.querySelector(OVER);
        return over === null ? 'escape' : null;
      },
    });
  };

  /* ---- the press, classified by the app's own hooks ---- */

  const onPointerDown = timed((e: PointerEvent): void => {
    if (!trusted(e) || e.button !== 0) { pending = null; return; }
    const target = e.target instanceof Element ? e.target : null;
    pending = target === null ? null : { target, at: e.timeStamp };
    lastPointer = e.timeStamp;
  });

  const onClick = timed((e: MouseEvent): void => {
    const press = pending;
    pending = null;
    if (!trusted(e) || press === null) return;
    const t = press.target;
    const at = press.at;
    const row = t.closest('[data-agent-row]');
    if (row !== null) {
      if (row.getAttribute('aria-pressed') === 'true') return;
      const lane = row.getAttribute('data-agent-row');
      if (lane) watchSwitch(lane, at);
      return;
    }
    const arrow = t.closest('button[data-answer-arrow]');
    if (arrow !== null) {
      if (arrow.getAttribute('aria-expanded') === 'true') return;
      const answerRow = arrow.closest('[data-answer-row]');
      watchNote(answerRow, at, answerRow !== null && answerRow.hasAttribute('data-answer-other-lane')
        && document.querySelector('[data-inbox-scope="all"]') !== null);
      return;
    }
    const send = t.closest('[data-ask-send]');
    if (send !== null) {
      const answerRow = send.closest('[data-answer-row]');
      if (answerRow !== null) watchDone(answerRow, at);
    }
  });

  const onKeyDown = timed((e: KeyboardEvent): void => {
    if (!trusted(e) || e.isComposing || e.repeat) return;
    lastKey = e.timeStamp;
    if (e.key === 'Escape') {
      if (!(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)) watchEscape(e.timeStamp);
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    const box = e.target instanceof HTMLTextAreaElement ? e.target : null;
    if (box === null || box.closest('[data-message-box]') === null || box.value.trim() === '') return;
    watchSend(e.timeStamp);
  });

  window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  window.addEventListener('click', onClick, { capture: true, passive: true });
  window.addEventListener('keydown', onKeyDown, { capture: true, passive: true });
  const line = window.setInterval(() => emitHour(), INTERACTION_LINE_MS);
  backStarter = startBack;
  /* THE QUIT FLUSH: the core's request on quit, and the page's own teardown as a second net. */
  window.addEventListener('pagehide', emitAtQuit);
  window.addEventListener('beforeunload', emitAtQuit);
  let unlisten: (() => void) | null = null;
  try {
    if (isTauri()) {
      void listen(QUIT_EVENT, emitAtQuit).then((off) => { if (stopped) off(); else unlisten = off; }).catch(() => undefined);
    }
  } catch { /* Best effort: the page's own teardown stays. */ }
  const handle = { samples: interactionSamples, cost: interactionMeterCost };
  (window as unknown as { __simuxInteractions?: typeof handle }).__simuxInteractions = handle;

  return () => {
    stopped = true;
    if (backStarter === startBack) backStarter = null;
    window.removeEventListener('pagehide', emitAtQuit);
    window.removeEventListener('beforeunload', emitAtQuit);
    try { unlisten?.(); } catch { /* Best effort. */ }
    window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('click', onClick, { capture: true });
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.clearInterval(line);
    if (raf && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(raf);
    for (const w of watches) w.stop?.();
    watches.clear();
  };
}

function fallbackKind(group: Watch['group']): InteractionKind {
  switch (group) {
    case 'switch': return 'switch-unseen';
    case 'note': return 'note-inline';
    case 'allnote': return 'all-lanes-note';
    case 'back': return 'back-chat';
    case 'bubble': return 'send-bubble';
    case 'words': return 'send-words';
    case 'done': return 'done';
    default: return 'escape';
  }
}

/** The lane chat in front: the one chat element that is not the frame a press paints. */
function frontChat(): Element | null {
  for (const el of Array.from(document.querySelectorAll('[data-lane-chat]'))) {
    if (!el.hasAttribute('data-lane-chat-press')) return el;
  }
  return null;
}

function cssEscape(s: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}

/** A suite resets the module between cases. */
export function resetInteractionMeterForTest(): void {
  buckets = new Map();
  recent = [];
  costMs = 0;
  presses = 0;
  costBy = {};
}

/** The hour's buckets, for a suite. */
export function interactionBucketsForTest(): ReadonlyMap<InteractionKind, Readonly<Bucket>> {
  return buckets;
}

/** Write the hour's line now (a suite's clock stands in for the hour). */
export function emitInteractionLineForTest(): void {
  emitHour();
}
