

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent,
} from 'react';
import { useStore } from '../../store/useStore';
import {
  feedRows, filingStampTime, isCleared, rowAnswerHeadline, rowAnswerSubheadline, rowHost, rowId, rowQuestionLine,
  type AnswerRowRead,
} from '../../lib/answers';
import { askGeneration } from '../../lib/askMemory';
import { takeNoteOutOfChat } from '../../lib/chatNote';
import { focusComposer } from '../../lib/composer';
import { unmarkCut } from '../../lib/cutMark';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { lanePane } from '../../lib/reply';
import { DECISION_KEY_EVENT, ReplyScope, type ReplyTarget } from '../inbox/AskCard';
import { presenterOf } from '../kinds/registry';
import { useOpensInSight } from '../kinds/dropdownView';
import { kindSlugOf } from '../kinds/slug';
import { AnswerCard, useAnswerCards } from '../terminal/AnswersPane';
import NoteRowGlyph from '../inbox/NoteRowGlyph';
import { dayTime } from './chatTime';
import type { ChatNoteSlotProps } from './ChatNoteSlot';
import chatCss from './LaneChat.module.css';
import css from './ChatNote.module.css';

/** How long an answered note stays in the chat after it has left the inbox, so "Sent" is seen: the stage's own beat. */
export const CHAT_NOTE_SENT_MS = 1_500;

/** A field he is typing in keeps its own keys: a number there is a number. */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') !== null;
}

/** The words a reader of this node sees, less what is drawn hidden: the row a fallback card carries is laid aside here
 *  (its line already stands above), and a mark for the eye only says nothing. */
function shownWords(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (node.hasAttribute('data-answer-arrow') || node.getAttribute('aria-hidden') === 'true') return '';
  let out = '';
  node.childNodes.forEach((child) => { out += ` ${shownWords(child)}`; });
  return out;
}

const plain = (text: string): string => unmarkCut(text).replace(/\s+/g, ' ').replace(/[.!?…]+$/, '').trim();

/** THE END OF A PRESS, OR A WHEEL, INSIDE THE NOTE IS THE NOTE'S OWN: it goes no further up, so the lane's pane never
 *  hands the caret home to the message box from inside a note (this file's header). Its start is stopped by the chat's
 *  cover already. */
function keepPressInNote(event: SyntheticEvent): void {
  event.stopPropagation();
}

/** The note's keyboard: a presenter that takes it itself keeps it (a question's answer box); else its own keys root
 *  (a step's card, where D and C answer; the sound board); else the note, where Escape, Tab and the number keys work.
 *  The inbox's own card a note falls back to is a row of the list, never a keys root. */
function focusInto(root: HTMLElement): void {
  if (root.contains(document.activeElement)) return;
  const keys = root.querySelector<HTMLElement>('[data-chat-note-body] [tabindex="-1"]:not([data-answer-row])');
  (keys ?? root).focus({ preventScroll: true });
}

/** WHAT SIMUX DRAWS FOR THE NOTE TODAY: the inbox's own card, held open, its row laid aside (./ChatNote.module.css). */
function ChatToday({ row }: { row: AnswerRowRead }): JSX.Element {
  const id = rowId(row);
  const [openRows, setOpenRows] = useState<Record<string, true>>({ [id]: true });
  /* Always open here: a fold would leave nothing under the note's line. */
  useEffect(() => { if (openRows[id] !== true) setOpenRows({ [id]: true }); }, [openRows, id]);
  const drawn = useMemo(() => [row], [row]);
  const cards = useAnswerCards(openRows, setOpenRows, drawn);
  return (
    <div className={`sidePane ${css.today}`} data-chat-note-today={id}>
      <AnswerCard row={row} opts={{ read: true, card: false, onTick: null }} cards={cards} />
    </div>
  );
}

function NoteInChat({ row, note, seat, who, onShow, quiet = false }: ChatNoteSlotProps & { row: AnswerRowRead }): JSX.Element {
  const root = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  /* A standing line (`quiet`) is never brought into view by itself: the chat's own order places it. */
  const noBox = useRef<HTMLElement | null>(null);
  /* IT OPENS WHOLE IN SIGHT, and stays so while it grows, until he moves the chat himself (the inbox dropdown's own
   * rule, components/kinds/dropdownView; the lead's ruling R4). The chat's own reveal centres it first (./ChatNoteSlot). */
  useOpensInSight(quiet ? noBox : root, 'self');
  const id = rowId(row);
  const host = rowHost(row);
  const slug = kindSlugOf(row);
  const Presenter = presenterOf(slug);
  /* THE NOTE'S LINE AND THE LINE UNDER IT, as the open row in the inbox says them: a note that leads with its question
   * says the question first. */
  const questionFirst = rowQuestionLine(row) !== null;
  const headline = rowAnswerHeadline(row);
  const subheadline = rowAnswerSubheadline(row);
  const title = questionFirst && subheadline !== '' ? subheadline : headline;
  const line = questionFirst && subheadline !== '' ? headline : subheadline;
  const at = filingStampTime(row.asked ?? '');

  /* THE REPLY GOES WHERE THE INBOX SENDS IT: the lane that filed the note, its pane, this filing. */
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const target = useMemo<ReplyTarget>(() => ({
    host,
    lane: row.lane,
    note: row.file,
    headline,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id,
    generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
  }), [host, row, headline, projects, sessions, id]);

  /* CLOSE: out of the chat, and the keyboard back in the message box when it was here. */
  const close = useCallback(() => {
    const node = root.current;
    const here = node !== null && (node.contains(document.activeElement) || document.activeElement === document.body);
    takeNoteOutOfChat(seat, { host: note.host, lane: note.lane, file: note.file });
    if (here) focusComposer();
  }, [seat, note.host, note.lane, note.file]);

  /* ANSWERED, IT GOES after the stage's beat. Only a filing he makes while it stands here: a note opened already filed
   * (from a search) stays until he closes it. */
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  const clearedAtOpen = useRef(cleared);
  const filedHere = cleared && !clearedAtOpen.current;
  useEffect(() => {
    if (!filedHere) return undefined;
    const timer = window.setTimeout(close, CHAT_NOTE_SENT_MS);
    return () => window.clearTimeout(timer);
  }, [filedHere, close]);

  /* EACH LINE IS SAID ONCE: a presenter that says the note's line, or the line under it, itself keeps it, and the head
   * leaves it out (the inbox's own card a note falls back to says its title in its form), measured before the paint. */
  const [shown, setShown] = useState({ title: true, line: true });
  useLayoutEffect(() => {
    const node = body.current;
    if (node === null) return;
    const said = plain(shownWords(node));
    const next = { title: !said.includes(plain(title)), line: line === '' || !said.includes(plain(line)) };
    setShown((was) => (was.title === next.title && was.line === next.line ? was : next));
  }, [title, line, row.body]);

  /* IN VIEW, WITH THE KEYBOARD, the moment it stands and at every press that opens it again. */
  const onShowNow = useRef(onShow);
  onShowNow.current = onShow;
  useLayoutEffect(() => {
    const node = root.current;
    if (node === null || quiet) return undefined;
    onShowNow.current(node);
    focusInto(node);
    /* Whatever road opened it may hand the keys to the message box after the first paint: they come back once. */
    const frame = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active === null || active === document.body || active.closest('[data-chat-note]') === null) focusInto(node);
      })
      : null;
    return () => { if (frame !== null) window.cancelAnimationFrame(frame); };
  }, [note.at, quiet]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      if (event.shiftKey || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      markEscapeSpent();
      takeNoteOutOfChat(seat, { host: note.host, lane: note.lane, file: note.file });
      focusComposer();
      return;
    }
    /* THE DECISION'S NUMBER KEYS, as the inbox hands them to the option they name (AnswersPane, DECISION_KEY_EVENT). */
    if (/^[1-9]$/.test(event.key) && !event.shiftKey && !event.repeat && !typing(event.target)) {
      const option = root.current?.querySelector<HTMLElement>(`[data-decision-key="${event.key}"]`) ?? null;
      if (option === null || option.hasAttribute('disabled')) return;
      event.preventDefault();
      event.stopPropagation();
      option.focus({ preventScroll: true });
      option.dispatchEvent(new CustomEvent(DECISION_KEY_EVENT, { bubbles: true, detail: Number(event.key) }));
    }
  }, [seat, note.host, note.lane, note.file]);

  return (
    <section
      ref={root}
      className={css.note}
      tabIndex={-1}
      data-chat-note={slug}
      data-chat-note-row={id}
      data-chat-note-standing={quiet ? '' : undefined}
      aria-label={`${who}: ${title}`}
      onKeyDown={onKeyDown}
      onMouseUp={keepPressInNote}
      onWheel={keepPressInNote}
    >
      {/* The open note's mark, drawn again at every press that brings it into view. */}
      {!quiet && <span key={note.at} className={css.mark} aria-hidden="true" />}
      {!quiet && <div className={chatCss.eyebrow} data-lane-chat-eyebrow="">{who}</div>}
      {/* THE NOTE'S HEAD IN THE INBOX ROW'S OWN COLUMNS (its kind's square, then its words), so the compact form under it,
          drawn to stand under that row, stands under this head exactly as it does there. */}
      <div className={css.head}>
        <span className={css.glyph} aria-hidden="true"><NoteRowGlyph row={row} /></span>
        <div className={css.words}>
          {shown.title && <p className={css.title} data-chat-note-title="">{title}</p>}
          {line !== '' && shown.line && <p className={css.line} data-chat-note-line="">{line}</p>}
        </div>
        {at !== null && <span className={`${chatCss.sayTime} ${css.time}`}>{dayTime(at)}</span>}
      </div>
      <div ref={body} className={css.body} data-chat-note-body="">
        <ReplyScope key={target.generation ?? ''} target={target}>
          <Presenter slug={slug} where="chat" row={row} note={null} onClose={close} doorsSlot={null} today={<ChatToday row={row} />} />
        </ReplyScope>
      </div>
    </section>
  );
}

/** The note open in this chat, by its row in his inbox, kept after it leaves the list so its "Sent" is seen. */
export default function ChatNote(props: ChatNoteSlotProps): JSX.Element | null {
  const { note } = props;
  const found = useStore((s) => feedRows(s.answers).find(
    (r) => r.lane === note.lane && r.file === note.file && rowHost(r) === note.host,
  ));
  const held = useRef<AnswerRowRead | null>(null);
  if (found !== undefined) held.current = found;
  const row = held.current;
  if (row === null) return null;
  return <NoteInChat {...props} row={row} />;
}
