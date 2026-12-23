

import {
  lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject,
} from 'react';
import { useStore } from '../../store/useStore';
import { feedRows, filingStampTime, rowHost } from '../../lib/answers';
import { useChatNote, type ChatNote } from '../../lib/chatNote';

/** The note's own drawing: its type's presenter in the chat, in a reply scope of its own. */
const ChatNoteBody = lazy(() => import('./ChatNote'));

export interface ChatNoteHere {
  /** The note open in this seat's chat, when it is this lane's on this box; else null. */
  note: ChatNote | null;
  /** When it was filed, ms since the epoch, or null when the list does not say. */
  filedAt: number | null;
}

/** The note open in this seat's chat, when it belongs to the lane this chat draws, and when it was filed. */
export function useChatNoteHere(seat: string, host: string, lane: string): ChatNoteHere {
  const open = useChatNote(seat);
  const note = open !== null && open.host === host && open.lane === lane ? open : null;
  const filedAt = useStore((s) => {
    if (note === null) return null;
    const row = feedRows(s.answers).find((r) => r.lane === note.lane && r.file === note.file && rowHost(r) === note.host);
    return row === undefined ? null : filingStampTime(row.asked ?? '');
  });
  return { note, filedAt };
}

export interface ChatNoteSlotProps {
  note: ChatNote;
  /** The seat whose chat it stands in. */
  seat: string;
  /** The lane's name, as the chat's eyebrow says it. */
  who: string;
  /** Hand the note's node to the chat's view (`useChatNoteView`), once it stands and at every new press. */
  onShow: (node: HTMLElement) => void;
  /** A STANDING LINE OF THE FOLDED PROJECT'S CHAT (components/projectChat/ChatLines, 12 Nov 2026): the note's own answer
   *  controls, drawn where it fell in time and left there, so it neither takes the keyboard, nor moves the chat's view,
   *  nor draws its own eyebrow (the line's head says who). Absent: the note he opened in this chat, as before. */
  quiet?: boolean;
}

/** The note at its place in the thread. Nothing stands there while its drawing is first fetched. */
export function ChatNoteSlot(props: ChatNoteSlotProps): JSX.Element {
  return (
    <Suspense fallback={null}>
      <ChatNoteBody {...props} />
    </Suspense>
  );
}

/** The thread's turns with the note stood before the turn at `at` (lib/chatNote `chatNoteSlot`; the turns' own length
 *  is the foot). One list, so a turn keeps its node whatever the note does. */
export function withChatNote(drawn: JSX.Element[], note: JSX.Element | null, at: number): JSX.Element[] {
  if (note === null) return drawn;
  const i = Math.max(0, Math.min(drawn.length, at));
  return [...drawn.slice(0, i), note, ...drawn.slice(i)];
}

/** How far from the view's edges a note brought into view stands, so the thread's fades never cover it. */
const NOTE_MARGIN = 28;
/** As LaneChat reads "at the newest": the view within this many points of the end. */
const AT_END = 48;

/**
 * BRING THE NOTE INTO VIEW: nothing moves when it already stands whole in the view; one that fits is centred, so the
 * turns around it read too; a taller one shows its head. True when the view ends at the newest after the move.
 */
export function revealNote(scroll: HTMLElement, node: HTMLElement): boolean {
  const room = scroll.clientHeight;
  const max = Math.max(0, scroll.scrollHeight - room);
  const box = node.getBoundingClientRect();
  const top = box.top - scroll.getBoundingClientRect().top + scroll.scrollTop;
  const whole = top >= scroll.scrollTop + NOTE_MARGIN && top + box.height <= scroll.scrollTop + room - NOTE_MARGIN;
  if (!whole) {
    const to = box.height + NOTE_MARGIN * 2 <= room ? top - (room - box.height) / 2 : top - NOTE_MARGIN;
    const clamped = Math.min(max, Math.max(0, Math.round(to)));
    if (Math.abs(clamped - scroll.scrollTop) >= 1) scroll.scrollTop = clamped;
  }
  return max - scroll.scrollTop < AT_END;
}

/** After the commit and before the paint: a frame where the browser has one, else the next turn. */
function afterCommit(run: () => void): () => void {
  if (typeof window.requestAnimationFrame === 'function') {
    const frame = window.requestAnimationFrame(run);
    return () => window.cancelAnimationFrame(frame);
  }
  const timer = window.setTimeout(run, 0);
  return () => window.clearTimeout(timer);
}

/** THE CHAT'S VIEW OF ITS NOTE. LaneChat hands over its own scroll and its follow; the answer is the act the note calls
 *  with its node. */
export function useChatNoteView({ note, scrollRef, pinned, moved, verdict }: {
  note: ChatNote | null;
  scrollRef: RefObject<HTMLDivElement>;
  /** LaneChat's follow: true while the chat keeps itself at the newest. */
  pinned: MutableRefObject<boolean>;
  /** LaneChat's record of where it last moved the view itself. */
  moved: MutableRefObject<number | null>;
  /** LaneChat's away verdict, which stands the new messages pill. */
  verdict: (away: boolean) => void;
}): (node: HTMLElement) => void {
  /* The view he had before a note opened: the newest, or a place he had scrolled to. */
  const before = useRef<{ pinned: boolean; top: number } | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const show = useCallback((node: HTMLElement) => {
    const scroll = scrollRef.current;
    if (scroll === null) return;
    if (before.current === null) before.current = { pinned: pinned.current, top: scroll.scrollTop };
    cancel.current?.();
    cancel.current = afterCommit(() => {
      cancel.current = null;
      if (!node.isConnected) return;
      const atEnd = revealNote(scroll, node);
      /* At the newest the chat goes on following, the note with it; anywhere else the view holds on the note. */
      pinned.current = atEnd;
      moved.current = atEnd ? scroll.scrollTop : null;
      verdict(!atEnd);
    });
  }, [scrollRef, pinned, moved, verdict]);
  /* THE NOTE WENT: back to the view he had, the newest if he was there. */
  const open = note !== null;
  useLayoutEffect(() => {
    if (open) return;
    cancel.current?.();
    cancel.current = null;
    const was = before.current;
    before.current = null;
    const scroll = scrollRef.current;
    if (was === null || scroll === null) return;
    if (was.pinned) {
      pinned.current = true;
      scroll.scrollTop = scroll.scrollHeight;
      moved.current = scroll.scrollTop;
      verdict(false);
    } else {
      scroll.scrollTop = was.top;
    }
  }, [open, scrollRef, pinned, moved, verdict]);
  useEffect(() => () => { cancel.current?.(); }, []);
  return show;
}
