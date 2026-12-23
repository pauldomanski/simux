

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent,
} from 'react';
import { useStore } from '../../store/useStore';
import {
  filingStampTime, isCleared, rowAnswerHeadline, rowAnswerSubheadline, rowHost, rowId, rowQuestionLine,
  type AnswerRowRead,
} from '../../lib/answers';
import { askGeneration } from '../../lib/askMemory';
import { focusComposer } from '../../lib/composer';
import { unmarkCut } from '../../lib/cutMark';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { lanePane } from '../../lib/reply';
import { DECISION_KEY_EVENT, ReplyScope, type ReplyTarget } from '../inbox/AskCard';
import { presenterOf } from '../kinds/registry';
import { kindSlugOf } from '../kinds/slug';
import { AnswerCard, useAnswerCards } from '../terminal/AnswersPane';
import NoteRowGlyph from '../inbox/NoteRowGlyph';
import { dayTime } from './chatTime';
import { CHAT_NOTE_SENT_MS } from './ChatNote';
import chatCss from './LaneChat.module.css';
import noteCss from './ChatNote.module.css';

/** A field he is typing in keeps its own keys: a number there is a number. */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') !== null;
}

/** The words a reader of this node sees, less what is drawn hidden (./ChatNote's own reading). */
function shownWords(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (node.hasAttribute('data-answer-arrow') || node.getAttribute('aria-hidden') === 'true') return '';
  let out = '';
  node.childNodes.forEach((child) => { out += ` ${shownWords(child)}`; });
  return out;
}

const plain = (text: string): string => unmarkCut(text).replace(/\s+/g, ' ').replace(/[.!?…]+$/, '').trim();

/** The end of a press, or a wheel, inside the note is the note's own. */
function keepPressInNote(event: SyntheticEvent): void {
  event.stopPropagation();
}

/** What a type with no chat form of its own draws: the inbox's own card, held open, its row laid aside. */
function TurnToday({ row }: { row: AnswerRowRead }): JSX.Element {
  const id = rowId(row);
  const [openRows, setOpenRows] = useState<Record<string, true>>({ [id]: true });
  useEffect(() => { if (openRows[id] !== true) setOpenRows({ [id]: true }); }, [openRows, id]);
  const drawn = useMemo(() => [row], [row]);
  const cards = useAnswerCards(openRows, setOpenRows, drawn);
  return (
    <div className={`sidePane ${noteCss.today}`} data-turn-note-today={id}>
      <AnswerCard row={row} opts={{ read: true, card: false, onTick: null }} cards={cards} />
    </div>
  );
}

export default function TurnNote({ row }: { row: AnswerRowRead }): JSX.Element | null {
  const root = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const id = rowId(row);
  const host = rowHost(row);
  const slug = kindSlugOf(row);
  const Presenter = presenterOf(slug);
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

  /* ANSWERED: one answered before the chat drew it is not drawn; one answered here stays for the beat, then goes. */
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  const [clearedFirst] = useState(cleared);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!cleared || clearedFirst) return undefined;
    const timer = window.setTimeout(() => setGone(true), CHAT_NOTE_SENT_MS);
    return () => window.clearTimeout(timer);
  }, [cleared, clearedFirst]);

  /* EACH LINE IS SAID ONCE, as ./ChatNote measures it before the paint. */
  const [shown, setShown] = useState({ title: true, line: true });
  useLayoutEffect(() => {
    const node = body.current;
    if (node === null) return;
    const said = plain(shownWords(node));
    const next = { title: !said.includes(plain(title)), line: line === '' || !said.includes(plain(line)) };
    setShown((was) => (was.title === next.title && was.line === next.line ? was : next));
  }, [title, line, row.body]);

  /* IT NEVER TAKES THE KEYBOARD BY ITSELF. A presenter that takes it on its first paint (a question's answer box) does
   * so for a note he opened; nobody opened this one, so the keyboard goes back to where it stood before the note did,
   * on the paint and once on the frame after, as late as a presenter takes it. Where it stood is read as the note is
   * first drawn, before any presenter in it mounts: a presenter takes it in its own layout effect, ahead of this file's. */
  const [before] = useState<Element | null>(() => document.activeElement);
  useEffect(() => {
    const was = before;
    const giveBack = (): void => {
      const node = root.current;
      const now = document.activeElement;
      if (node === null || now === null || !node.contains(now) || (was !== null && node.contains(was))) return;
      if (was instanceof HTMLElement && was.isConnected && was !== document.body) was.focus({ preventScroll: true });
      else if (now instanceof HTMLElement) now.blur();
    };
    giveBack();
    const frame = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(giveBack) : null;
    return () => { if (frame !== null) window.cancelAnimationFrame(frame); };
  }, [before]);

  const close = useCallback(() => {
    const node = root.current;
    const here = node !== null && node.contains(document.activeElement);
    setGone(true);
    if (here) focusComposer();
  }, []);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      if (event.shiftKey || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      markEscapeSpent();
      focusComposer();
      return;
    }
    if (/^[1-9]$/.test(event.key) && !event.shiftKey && !event.repeat && !typing(event.target)) {
      const option = root.current?.querySelector<HTMLElement>(`[data-decision-key="${event.key}"]`) ?? null;
      if (option === null || option.hasAttribute('disabled')) return;
      event.preventDefault();
      event.stopPropagation();
      option.focus({ preventScroll: true });
      option.dispatchEvent(new CustomEvent(DECISION_KEY_EVENT, { bubbles: true, detail: Number(event.key) }));
    }
  }, []);

  if (clearedFirst || gone) return null;
  return (
    <section
      ref={root}
      className={`${noteCss.note} ${chatCss.turnNote}`}
      data-turn-note={slug}
      data-turn-note-row={id}
      aria-label={title}
      onKeyDown={onKeyDown}
      onMouseUp={keepPressInNote}
      onWheel={keepPressInNote}
    >
      <div className={noteCss.head}>
        <span className={noteCss.glyph} aria-hidden="true"><NoteRowGlyph row={row} /></span>
        <div className={noteCss.words}>
          {shown.title && <p className={noteCss.title} data-turn-note-title="">{title}</p>}
          {line !== '' && shown.line && <p className={noteCss.line} data-turn-note-line="">{line}</p>}
        </div>
        {at !== null && <span className={`${chatCss.sayTime} ${noteCss.time}`}>{dayTime(at)}</span>}
      </div>
      <div ref={body} className={noteCss.body} data-turn-note-body="">
        <ReplyScope key={target.generation ?? ''} target={target}>
          <Presenter slug={slug} where="chat" row={row} note={null} onClose={close} doorsSlot={null} today={<TurnToday row={row} />} />
        </ReplyScope>
      </div>
    </section>
  );
}
