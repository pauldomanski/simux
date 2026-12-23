

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { AnswerRowRead } from '../../lib/answers';
import { takeNoteOffStage, takeNoteOffWhereItStands, type StageNote } from '../../lib/stageNote';
import { focusComposer } from '../../lib/composer';
import { leaveProtoStage } from '../../lib/protoStage';
import { useStore } from '../../store/useStore';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { stepHome } from '../../lib/escapeHome';
import { toggleNotePin } from '../../lib/notePin';
import { escapeHomeState } from '../../lib/shortcuts';
import { openKindOf, type OpenKind } from '../kinds/fold';
import { scrollerOf, scrollTopFor } from '../kinds/dropdownView';
import { RegionBoundary } from '../ErrorBoundary';
import { grow } from '../inbox/AskCard';
import { boxDrawn } from '../media/LivePage';
import { NoteChat } from './PageChat';
import css from './RowChat.module.css';

/** The note open on the right whose row carries the chat, and that row's id (AnswersPane `data-answer-row`). */
export interface RowChatAt {
  note: StageNote;
  row: string;
  /** A pinned note's earlier versions its pin followed it from (lib/notePinFollow): the talk about them stays in its
   *  thread. */
  earlier?: readonly string[];
  /** Only the earlier talk, no box: the note on the right is a kind with its own reply (a steps card, a question), and the
   *  talk about the notes it replaced stays under the row as words to read (lib/threadFollow). */
  readOnly?: boolean;
  /** A pinned note whose chat he folded by its title: still pinned, its pin still on its row, its chat folded. */
  folded?: boolean;
  /** The note's page runs on the design stage (lib/protoStage): the chat is the page's own (./PageChat `NoteChat`,
   *  `page`), its box the one box to the lane, and Escape in it takes the page off the stage, as it always has. */
  page?: boolean;
}

/**
 * THE KINDS WHOSE RIGHT SIDE IS HIS OWN REPLY, which keep it (components/kinds/fold, the fourteen): the eval flow, his
 * verdicts and notes and its Send; a question and lines he answers with, its reply box; a decision, its options and his
 * note; steps, Done and Could not. Words sent aside under the row reach the lane as a reply filed beside the note, and the
 * listing carries a note's newest reply back to every reader of it: a decision reads any reply on file as his answer (its
 * options fold away under the words, its default and deadline with them), a question shows it as what he answered, and
 * steps read it as his answer too. So on those the feedback is the right side's own, and every other kind
 * opened on the right carries the chat under its row: a report, a done note and its file, a document, a picture or a
 * film, and a page standing as made. (A website opens in the lane's own browser, never as the note, so no row is open.)
 */
export const KEEPS_ITS_OWN_REPLY: readonly OpenKind[] = ['looks', 'judge', 'question', 'words', 'decision', 'steps'];

/** Does this note, open on the right, carry the chat under its row? `reads` is the page reader's word on a page it hands
 *  (components/kinds/page/pageDoc `handedPageRead`). */
export function chatsUnderRow(row: AnswerRowRead, reads?: 'document' | 'page'): boolean {
  return !KEEPS_ITS_OWN_REPLY.includes(openKindOf(row, reads));
}

/** How long a slide or a fold may take before its own clock ends it, in ms: the layout length and a margin. */
export const ROW_CHAT_SETTLE_MS = 420;

function reducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** OPEN OR FOLD THE DRAWER IN PLACE, from its height and fade now (mid way, when a choice turns it back) to its height and
 *  fade then; at the end its height is its own again, so it grows with the talk. Under Reduce Motion, at once. Answers the
 *  way to stop following it, which leaves it where it stands for the next move to start from. */
function slide(el: HTMLElement, open: boolean, done: () => void): () => void {
  const end = (): void => {
    el.removeAttribute('data-row-chat-moving');
    el.style.height = '';
    el.style.opacity = '';
  };
  if (reducedMotion()) {
    end();
    if (!open) el.style.height = '0px';
    done();
    return () => undefined;
  }
  const from = el.getBoundingClientRect().height;
  const fade = window.getComputedStyle(el).opacity;
  el.setAttribute('data-row-chat-moving', '');
  el.style.height = `${from}px`;
  el.style.opacity = fade;
  const to = open ? el.scrollHeight : 0;
  /* Read once, so the start is laid out before the end is set and the browser has two heights to move between. */
  void el.offsetHeight;
  el.style.height = `${to}px`;
  el.style.opacity = open ? '1' : '0';
  let live = true;
  const leave = (): void => {
    live = false;
    el.removeEventListener('transitionend', onEnd);
    window.clearTimeout(timer);
  };
  const finish = (): void => {
    if (!live) return;
    leave();
    if (open) end();
    done();
  };
  const onEnd = (event: TransitionEvent): void => {
    if (event.target === el && event.propertyName === 'height') finish();
  };
  el.addEventListener('transitionend', onEnd);
  const timer = window.setTimeout(finish, ROW_CHAT_SETTLE_MS);
  return leave;
}

/** The row with this id in the panel's own list, never a copy on its way out or a filing inside another row. */
export function rowIn(panel: HTMLElement, id: string): HTMLElement | null {
  for (const el of panel.querySelectorAll<HTMLElement>('[data-answer-row]')) {
    if (el.getAttribute('data-answer-row') !== id) continue;
    if (el.closest('[data-departing]') !== null || el.parentElement?.closest('[data-answer-row]') != null) continue;
    return el;
  }
  return null;
}

/** IT OPENS IN SIGHT, as the card's More row opens its region (components/kinds/CardMore, ../kinds/dropdownView): when the
 *  chosen row and its chat stand past the list's edge, the list moves just enough to show them, the row's head first
 *  when they are taller than the list. A row in sight moves nothing. */
function bringIntoSight(row: HTMLElement | null): void {
  if (row === null) return;
  const scroller = scrollerOf(row);
  if (scroller === null) return;
  const top = scrollTopFor(scroller, row);
  if (top === null) return;
  if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  else scroller.scrollTop = top;
}

/** Is any of the row in the list's view now? */
function inView(row: HTMLElement): boolean {
  const scroller = scrollerOf(row);
  if (scroller === null) return false;
  const view = scroller.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  return box.bottom > view.top && box.top < view.bottom;
}

/** THE PIN'S WORDS (ask 83673e). */
export const NOTE_PIN_WORDS = {
  pin: 'Pin this note open',
  unpin: 'Unpin this note',
} as const;

/** THE PIN'S MARK, drawn as the set draws the tick's (src/assets/glyphs/state-done.svg): a 24 point box, a 1.25 stroke and
 *  round ends in the current colour. Its head fills when the note is pinned (RowChat.module.css). It sits one unit (half a
 *  point) below the middle of its box: its head carries its weight, so drawn dead centre its ink stood high beside the
 *  tick (measured on the demo's four times pictures, demos/note-pin.html). */
function PinMark(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path data-pin-head="" d="M9.25 4.75h5.5l-.75 5.5 3.25 3.25v1.25H6.75V13.5L10 10.25Z" />
      <path d="M12 14.75v6.5" />
    </svg>
  );
}

/** The pin on the open chat's row: a press pins the note, and pinned, unpins it. */
function PinKey({ note, pinned }: { note: StageNote; pinned: boolean }): JSX.Element {
  /* The moment it pins, the clay grows in where the tick stood (the demo's B); Reduce Motion stills it. */
  const [grew, setGrew] = useState(false);
  return (
    <button
      type="button"
      className={css.pin}
      data-note-pin=""
      data-pin-moved={grew && pinned ? 'in' : undefined}
      aria-pressed={pinned}
      aria-label={pinned ? NOTE_PIN_WORDS.unpin : NOTE_PIN_WORDS.pin}
      onAnimationEnd={() => { setGrew(false); }}
      onClick={(event) => {
        event.stopPropagation();
        setGrew(toggleNotePin({ host: note.host, lane: note.lane, file: note.file }));
      }}
    >
      <PinMark />
    </button>
  );
}

/** The part of a row that holds its title and its press (AnswersPane's panel summary). */
function summaryOf(row: HTMLElement): HTMLElement | null {
  const press = row.querySelector<HTMLElement>(':scope > * > [data-answer-arrow]');
  return press?.parentElement ?? null;
}

/** ONE CHAT IN ITS PLACE UNDER ITS ROW, sliding out as it comes and folding away as it leaves. */
function Place({ panel, at, leaving, pinned, folded, onGone, onFold, onUnfold, onClose }: {
  panel: RefObject<HTMLElement>;
  at: RowChatAt;
  leaving: boolean;
  /** The note is pinned (lib/notePin): only his press on its title folds this chat, and Escape never does. */
  pinned: boolean;
  /** A pinned chat he folded by its title: the place stays, with the pin on its row, and the chat folded under it. */
  folded: boolean;
  /** His press on a folded pinned chat's title: it opens again. */
  onUnfold: (at: RowChatAt) => void;
  onGone: () => void;
  /** His press on its row's title: fold this chat away, the note left open (Command Return goes by `onClose`). */
  onFold: (at: RowChatAt) => void;
  /** Command Return in its box, once the send has gone: close the note, and the chat folds away with it. */
  onClose: (at: RowChatAt) => void;
}): JSX.Element {
  const [slot] = useState<HTMLDivElement>(() => {
    const el = document.createElement('div');
    el.className = css.place;
    el.setAttribute('data-row-chat', 'opening');
    return el;
  });
  const drawer = useRef<HTMLDivElement | null>(null);
  /* THE PIN'S PLACE, in the row's head just before the tick (ask 83673e). */
  const [pinSlot] = useState<HTMLSpanElement>(() => {
    const el = document.createElement('span');
    el.className = css.pinSlot;
    el.setAttribute('data-note-pin-slot', '');
    return el;
  });

  /* THE PLACE FOLLOWS ITS ROW: straight under the part that holds the title, put back there if the inbox draws the row
   * again, and out of the page while the row is not in the list. The keyboard in its box stays in it across a move. */
  useLayoutEffect(() => {
    const node = panel.current;
    if (node === null) return undefined;
    const follow = (): void => {
      const row = rowIn(node, at.row);
      if (row === null) {
        if (slot.parentElement !== null) slot.remove();
        if (pinSlot.parentElement !== null) pinSlot.remove();
        return;
      }
      const summary = summaryOf(row);
      /* THE PIN STANDS JUST BEFORE THE TICK, so the keys meet them left to right, and keeps the keyboard across a move: a
       * row pinned moves to the Pinned section, drawn there anew. */
      const tick = summary === null ? null : summary.querySelector<HTMLElement>(':scope > [data-answer-tick]');
      if (summary !== null && (pinSlot.parentElement !== summary || pinSlot.nextSibling !== tick)) {
        const pinHeld = pinSlot.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        summary.insertBefore(pinSlot, tick);
        pinHeld?.focus({ preventScroll: true });
      }
      const placed = slot.parentElement === row && (summary === null || slot.previousElementSibling === summary);
      if (placed) return;
      const held = document.activeElement instanceof HTMLElement && slot.contains(document.activeElement) ? document.activeElement : null;
      if (summary !== null) summary.after(slot);
      else row.appendChild(slot);
      held?.focus({ preventScroll: true });
    };
    follow();
    const watch = new MutationObserver(follow);
    watch.observe(node, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      slot.remove();
      pinSlot.remove();
    };
  }, [panel, at.row, slot, pinSlot]);

  /* IT SLIDES OUT AS IT COMES, FROM NOTHING, AND FOLDS AWAY AS IT LEAVES; chosen again on its way out, it slides back
   * from where it stands. The place says which (`data-row-chat`: opening, open, leaving). */
  const goneNow = useRef(onGone);
  goneNow.current = onGone;
  const first = useRef(true);
  /* A PINNED CHAT FOLDED BY ITS TITLE folds as a chat leaving does, and its place stays: `data-row-chat` says folded, and
   * nothing in it takes the keyboard until it opens again. */
  const closed = leaving || folded;
  useLayoutEffect(() => {
    const el = drawer.current;
    slot.setAttribute('data-row-chat', leaving ? 'leaving' : folded ? 'folded' : 'opening');
    if (el === null) return undefined;
    if (closed) el.setAttribute('data-row-chat-leaving', '');
    else el.removeAttribute('data-row-chat-leaving');
    if (folded) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
    if (first.current) {
      first.current = false;
      el.style.height = '0px';
      el.style.opacity = '0';
    }
    

    /* ONLY A BOX THAT IS DRAWN (ask 670306, 20 Nov 2026: "Get that squashed input box."): a chat that comes while its
     * row, or the whole window, is not drawn yet measured nothing here and wrote 0, and the box stood squashed to its
     * padding once it was drawn. Undrawn, it keeps its height, and its own measure takes it when it is first drawn
     * (components/media/LivePage `LiveWords`). */
    if (!closed) {
      for (const box of slot.querySelectorAll<HTMLTextAreaElement>('textarea[data-live-words-input]')) if (boxDrawn(box)) grow(box);
    }
    return slide(el, !closed, () => {
      if (leaving) { goneNow.current(); return; }
      if (folded) return;
      slot.setAttribute('data-row-chat', 'open');
      bringIntoSight(slot.parentElement);
    });
  }, [leaving, folded, closed, slot]);

  

  const inner = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = inner.current;
    if (el === null || closed || typeof ResizeObserver !== 'function') return undefined;
    let last = el.getBoundingClientRect().height;
    const watch = new ResizeObserver(() => {
      const now = el.getBoundingClientRect().height;
      const grew = now > last + 0.5;
      last = now;
      const row = slot.parentElement;
      if (!grew || row === null || slot.getAttribute('data-row-chat') !== 'open') return;
      if (slot.contains(document.activeElement) || inView(row)) bringIntoSight(row);
    });
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, [closed, slot]);

  /* HIS PRESS ON THE ROW'S TITLE (./PageChat `NoteChat`; ask f613e3, 16 Nov 2026): the keyboard goes back to the row's own
   * press first, then the chat folds away. No Close control exists. Escape in its box is `backToRow` below and folds nothing. */
  const foldNow = useRef(onFold);
  foldNow.current = onFold;
  const atNow = useRef(at);
  atNow.current = at;
  /* ESCAPE IN ITS BOX (polish F6, as c9bc5d01f had it): the keyboard goes back to the row's own press and nothing folds; the
   * next Escape, from the row, is the app's own way back. */
  const backToRow = useCallback((): void => {
    const row = slot.parentElement;
    const press = row === null ? null : row.querySelector<HTMLElement>(':scope > * > [data-answer-arrow]');
    press?.focus({ preventScroll: true });
  }, [slot]);
  const foldHere = useCallback((): void => {
    const row = slot.parentElement;
    const press = row === null ? null : row.querySelector<HTMLElement>(':scope > * > [data-answer-arrow]');
    press?.focus({ preventScroll: true });
    foldNow.current(atNow.current);
  }, [slot]);

  /* HIS PRESS ON THE ROW'S TITLE FOLDS IT (ask 971fde): a click on the row's own press while the chat is out, caught on
   * its way down to the press, before the row's own press can put the note up again. Only that press: the row's other
   * keys, and everything in the chat itself, stay as they were. */
  

  const unfoldNow = useRef(onUnfold);
  unfoldNow.current = onUnfold;
  useEffect(() => {
    const node = panel.current;
    if (node === null || leaving) return undefined;
    const onClick = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      

      if (event.detail > 1 && !folded) return;
      const row = slot.parentElement;
      const target = event.target instanceof Element ? event.target : null;
      const press = row === null ? null : row.querySelector<HTMLElement>(':scope > * > [data-answer-arrow]');
      if (press === null || target === null || !press.contains(target)) return;
      if (folded) {
        unfoldNow.current(atNow.current);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      foldHere();
    };
    node.addEventListener('click', onClick, true);
    return () => { node.removeEventListener('click', onClick, true); };
  }, [panel, leaving, folded, slot, foldHere]);

  /* PINNED, ESCAPE IN IT IS ONE STEP HOME AND LEAVES IT OUT (ask 83673e; lib/escapeHome, which reads a pinned note as part
   * of home): a note on the right goes back as every Escape takes it, this chat stays out under its row, and the
   * keyboard goes to the agent's message box. Its box never keeps the press as a field does. */
  const toBox = useCallback((): void => {
    if (stepHome(escapeHomeState())) markEscapeSpent();
    else focusComposer();
  }, []);

  /* A PAGE ON THE DESIGN STAGE: ESCAPE IN ITS BOX IS THE WAY BACK, as it was in the page's chat (./PageChat `ChatFor`):
   * the stage's way out plays, the page leaves the stage it stands on, and the keyboard is in the lane's message box. The
   * list stands where it was, and the chat folds away with the note. */
  const leavePage = useCallback((): void => {
    const note = atNow.current.note;
    leaveProtoStage(() => {
      if (!takeNoteOffWhereItStands(note)) takeNoteOffStage(useStore.getState().agent);
      focusComposer();
    });
  }, []);

  /* COMMAND RETURN, ONCE SENT (ask fa3e2f): the keyboard back on the row first, so it is never left in a drawer on its
   * way out, then the note closes and the chat folds away with it. */
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  const closeHere = useCallback((): void => {
    const row = slot.parentElement;
    const press = row === null ? null : row.querySelector<HTMLElement>(':scope > * > [data-answer-arrow]');
    press?.focus({ preventScroll: true });
    closeNow.current(atNow.current);
  }, [slot]);

  return (
    <>
      {createPortal(
        <div ref={drawer} className={css.drawer} data-row-chat-drawer="" data-row-chat-pinned={pinned ? '' : undefined}
          aria-hidden={closed ? true : undefined}>
          <div ref={inner} className={css.inner}>
            {/* The page chat's own boundary, quiet: one line in the chat's place under the row if it cannot draw, the row
                and the column kept. */}
            <RegionBoundary region="page-chat" quiet>
              {at.page === true
                ? <NoteChat note={at.note} page onLeave={leavePage} />
                : <NoteChat note={at.note} onLeave={pinned ? toBox : backToRow} onSentClose={pinned ? undefined : closeHere}
                  earlier={at.earlier} noBox={at.readOnly === true} />}
            </RegionBoundary>
          </div>
        </div>,
        slot,
      )}
      {!leaving && createPortal(<PinKey note={at.note} pinned={pinned} />, pinSlot)}
    </>
  );
}

const NO_PINS: readonly RowChatAt[] = [];
const NO_UNFOLD = (): void => undefined;

/** One chat by the note it talks about: its box, lane and file. */
function chatKey(at: RowChatAt): string {
  return `${at.note.host}\u0000${at.note.lane}\u0000${at.note.file}\u0000${at.row}`;
}

interface Shown {
  key: string;
  at: RowChatAt;
  leaving: boolean;
}

/** One chat that stands out: the chosen note's, or a pinned note's. */
interface Wanted {
  at: RowChatAt;
  chosen: boolean;
}

/** THE CHAT UNDER THE CHOSEN ROW, the chats of the pinned notes, and the ones on their way out. `at` is the note open on
 *  the right whose row carries it, or null for none; `pinned` the pinned notes whose rows carry theirs (lib/notePin),
 *  each out whatever is on the right unless he folded it by its title (`folded`); `onFold` hears his press on any open
 *  chat's row title (InboxPanel keeps the fold, a pinned note's by its pin; no Close control exists);
 *  `onUnfold` hears his press on a folded pinned chat's title; `onClose` hears Command Return in its box once the send
 *  has gone (InboxPanel closes the note). A pinned chat folds only by its title. */
export default function RowChats({ panel, at, pinned = NO_PINS, onFold, onUnfold, onClose }: {
  panel: RefObject<HTMLElement>;
  at: RowChatAt | null;
  pinned?: readonly RowChatAt[];
  onFold: (at: RowChatAt) => void;
  /** His press on a folded pinned chat's title (InboxPanel opens it again). */
  onUnfold?: (at: RowChatAt) => void;
  onClose: (at: RowChatAt) => void;
}): JSX.Element {
  const [shown, setShown] = useState<readonly Shown[]>([]);
  const wanted = useMemo(() => {
    const out = new Map<string, Wanted>();
    for (const one of pinned) out.set(chatKey(one), { at: one, chosen: false });
    if (at !== null) out.set(chatKey(at), { at, chosen: true });
    return out;
  }, [at, pinned]);
  const pinnedKeys = useMemo(() => new Set(pinned.map(chatKey)), [pinned]);
  const foldedKeys = useMemo(() => new Set(pinned.filter((one) => one.folded === true).map(chatKey)), [pinned]);
  useLayoutEffect(() => {
    setShown((was) => {
      let changed = false;
      const next: Shown[] = was.map((one) => {
        const want = wanted.get(one.key);
        if (want !== undefined) {
          if (!one.leaving && one.at === want.at) return one;
          changed = true;
          return { key: one.key, at: want.at, leaving: false };
        }
        if (one.leaving) return one;
        changed = true;
        return { ...one, leaving: true };
      });
      for (const [key, want] of wanted) {
        if (next.some((one) => one.key === key)) continue;
        changed = true;
        next.push({ key, at: want.at, leaving: false });
      }
      return changed ? next : was;
    });
  }, [wanted]);
  const gone = useCallback((done: string): void => {
    setShown((was) => (was.some((one) => one.key === done && one.leaving) ? was.filter((one) => one.key !== done || !one.leaving) : was));
  }, []);
  return (
    <>
      {shown.map((one) => (
        <Place key={one.key} panel={panel} at={one.at} leaving={one.leaving} pinned={!one.leaving && pinnedKeys.has(one.key)}
          folded={!one.leaving && foldedKeys.has(one.key)} onGone={() => { gone(one.key); }} onFold={onFold}
          onUnfold={onUnfold ?? NO_UNFOLD} onClose={onClose} />
      ))}
    </>
  );
}
