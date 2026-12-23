

import { laneChatRead } from './laneChatFollow';
import { heldLaneTranscript, laneTranscriptsBefore, laneWorkExtrasFor } from './laneWork';
import { chatPlaceKey, chatPlaceOf } from './chatPlace';

/** One lane's last drawn chat. */
export interface KeptChat {
  /** The chat's own root node as it was last drawn (`[data-lane-chat]`), out of the document. */
  node: HTMLElement;
  /** The conversation it was drawn from (lib/laneChatFollow `laneChatKey`); '' when the chat read none. */
  key: string;
  /** When it was kept, epoch ms (for a reader; nothing decides on it). */
  at: number;
}

/** The most lanes whose last chat is kept: the brief's cap of three (S2 change a). */
export const KEPT_CHATS_MAX = 3;

/** By lane (`chatPlaceKey`): insertion order is the order kept, so the first entry is the oldest. */
const kept = new Map<string, KeptChat>();

/** Anything that plays, loads or holds state of its own when put back in the document: never kept. */
const LIVE_INSIDE = 'iframe, video, audio, canvas, object, embed';
/** A chat in any of these states is not the chat the lane will draw when he comes back to it: never kept. */
const NOT_THE_CHAT = '[data-lane-chat-loading], [data-lane-chat-reading], [data-lane-chat-failed], [data-lane-sheet], '
  + '[data-hairline-view], [data-lane-chat-viewer], [data-lane-chat-press]';

/** May this drawn chat stand in for the lane's chat in a later press frame? */
export function keepable(node: Element | null, lane: string): node is HTMLElement {
  if (node === null || !(node instanceof HTMLElement)) return false;
  if (node.getAttribute('data-lane-chat') !== lane || node.hasAttribute('data-lane-chat-press')) return false;
  if (node.querySelector('[data-lane-chat-scroll]') === null) return false;
  return node.querySelector(`${NOT_THE_CHAT}, ${LIVE_INSIDE}`) === null;
}

/** Keep `node` as the lane's last drawn chat, when it may stand in for it; else forget whatever the lane had kept. */
export function keepChat(host: string, lane: string, node: Element | null, key: string, at = Date.now()): boolean {
  const id = chatPlaceKey(host, lane);
  kept.delete(id);
  if (!keepable(node, lane)) return false;
  kept.set(id, { node, key, at });
  while (kept.size > KEPT_CHATS_MAX) {
    const oldest = kept.keys().next();
    if (oldest.done) break;
    kept.delete(oldest.value);
  }
  return true;
}

/** The lane's last drawn chat, when one is kept. */
export function keptChatOf(host: string, lane: string): KeptChat | null {
  return kept.get(chatPlaceKey(host, lane)) ?? null;
}

/** How many lanes' chats are kept now (never above {@link KEPT_CHATS_MAX}). */
export function keptChatCount(): number {
  return kept.size;
}

/** Forget every kept chat, for a test. */
export function forgetKeptChatsForTest(): void {
  kept.clear();
}

/**
 * THE CONVERSATION THE LANE'S CHAT READS NOW, when it reads one ready to draw; else null. Resolved exactly as
 * components/simple/LaneChat resolves the transcript its chat reads (`chatTranscriptOf` and `laneChatHeldNow`): what the
 * dock names, else the last one it named, held past it, with the ones it named before. Nothing is read, followed or
 * subscribed here, so it is safe in a render, as `laneChatHeldNow` is.
 */
export function laneChatReadyKey(host: string, lane: string, claude: boolean): string | null {
  const lastNamed = laneWorkExtrasFor(host, lane)?.transcript ?? heldLaneTranscript(host, lane);
  if (!claude || !lastNamed) return null;
  const before = laneTranscriptsBefore(host, lane).filter((b) => b.transcript !== lastNamed.transcript);
  const read = laneChatRead(host, lastNamed, before);
  return read.kind === 'ready' ? read.key ?? '' : null;
}

/** The lane's kept chat, only when it is the conversation its chat reads now. */
export function keptChatNow(host: string, lane: string, claude: boolean): KeptChat | null {
  const held = keptChatOf(host, lane);
  if (held === null) return null;
  const now = laneChatReadyKey(host, lane, claude);
  return now !== null && now === held.key ? held : null;
}

/**
 * PUT A KEPT CHAT UP in `cover` (the pane's chat cover, components/terminal/PaneStage `PaneStageKept`), at the place he
 * left it, and answer the act that takes it down again. The nodes are made inert: nothing in them answers a press, a key
 * or a reader for the frame or two they stand. THE PLACE IS SET AFTER THE FRAME'S OWN LAYOUT, never by a read in the
 * press's task: a resize observer's first notice comes once the frame is laid out and before it is painted, so the
 * scroll is put where he left it with no layout forced from script, and the frame paints with it there. Where he left
 * the chat is lib/chatPlace's, exactly what the live chat restores once it lands: at its newest unless he scrolled up.
 */
export function showKeptChat(cover: HTMLElement, held: KeptChat, host: string, lane: string): () => void {
  const node = held.node;
  node.setAttribute('inert', '');
  node.setAttribute('data-lane-chat-kept', '');
  cover.appendChild(node);
  const scroll = node.querySelector<HTMLElement>('[data-lane-chat-scroll]');
  const place = chatPlaceOf(chatPlaceKey(host, lane));
  let watch: ResizeObserver | null = null;
  const settle = (): void => {
    if (scroll === null) return;
    scroll.scrollTop = place === null ? scroll.scrollHeight : place.scrollTop;
  };
  if (scroll !== null) {
    if (typeof ResizeObserver === 'function') {
      watch = new ResizeObserver(() => {
        watch?.disconnect();
        watch = null;
        settle();
      });
      watch.observe(scroll);
    } else {
      settle();
    }
  }
  return () => {
    watch?.disconnect();
    watch = null;
    if (node.parentNode === cover) cover.removeChild(node);
    node.removeAttribute('inert');
    node.removeAttribute('data-lane-chat-kept');
  };
}

/* ------------------------------------------------------------------------------------------------
 * THE PRESS FRAME'S FADE, HANDED ON TO THE PANE THAT TAKES ITS PLACE
 * --------------------------------------------------------------------------------------------- */

/* EVERY PANE ARRIVES COMPOSED (components/terminal/PaneStage.module.css, `.stage > *`: a pane that mounts on the stage
 * fades in from nothing over the layout duration). The frame a press paints is such a mount (`PaneStageKept` or
 * `PaneStageAtPress`), so the lane's pane starts its fade at the press, exactly where it started when the press drew the
 * pane itself. The live pane that takes the press frame's place a few frames later is a second mount, and left alone it
 * would start the fade again from nothing: the lane would fade in, drop back and fade in again. So the press frame says
 * when its fade began, and the pane that replaces it in the same commit takes the fade on from there (a negative delay on
 * its own animation, components/terminal/TerminalPane): one fade, from the press, as the stage always drew it. */

/** The press frame up now: what it was handed (ms into the fade, or null), and when its own fade really began. */
let pressFade: { origin: number | null; handed: number | null } | null = null;
let pressFadeHanded: { origin: number | null; handed: number | null } | null = null;

/** The frame a press paints is up (its stage mounted), its fade taken on at `handed` ms, or from nothing (null). */
export function notePressFrameUp(handed: number | null = null): void {
  pressFade = { origin: null, handed };
}

/** The press frame's fade has begun on screen, at `at` (the page's clock): the engine starts a newly drawn card's fade
 *  with the frame that first paints it, so the frame's own start is an early mark (`frame`), and the task right after its
 *  paint a closer one (`painted`), which wins when it comes in time. (The card's `animationstart` is no mark: the main
 *  thread hears of the start only once it is free again, which is after the deferred render that replaces the card.) */
export function notePressFadeStarted(at: number, by: 'frame' | 'painted'): void {
  if (pressFade === null) return;
  if (by === 'frame' && pressFade.origin !== null) return;
  pressFade.origin = at - (pressFade.handed ?? 0);
}

/** The frame a press paints leaves: what replaces it in this commit takes its fade on. Only within this commit: the
 *  hand is let go in the microtask after it. */
export function notePressFrameGone(): void {
  if (pressFade === null) return;
  pressFadeHanded = pressFade;
  pressFade = null;
  queueMicrotask(() => { pressFadeHanded = null; });
}

/** How far into the lane's fade the press frame that just left had come, in ms, for the pane that takes its place; null
 *  when no press frame left in this commit, or when its fade had not yet begun and it was handed none (the pane then
 *  fades in from nothing, as the press frame was about to). Taken once. */
export function takePressFade(now = performance.now()): number | null {
  const fade = pressFadeHanded;
  pressFadeHanded = null;
  if (fade === null) return null;
  return fade.origin !== null ? Math.max(0, now - fade.origin) : fade.handed;
}
