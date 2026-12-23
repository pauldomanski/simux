/**
 * THE FIND BAR AT THE TOP OF A LANE'S CHAT (pitch 86, ask 5a986a; lib/chatFind says what it finds and in what order).
 *
 * One field, the count ("3 of 12"), the two steps and the close. Enter steps to the next match back in time, Shift
 * Enter to the one before; each is scrolled into view (through the chat's own `onReveal`, so the chat reads the move as
 * his hand and does not pull him back to the newest) and marked. Escape closes the bar and clears the marks, from the
 * field or from anywhere while it is open (lib/escapeLayer), and the keyboard goes back to the message box.
 *
 * Past the oldest match drawn, and while nothing at all is found, it asks the chat for its earlier turns
 * (`onShowEarlier`, the "Show earlier" press) for as long as the chat says there are more, and steps on once their
 * matches are drawn.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import {
  CHAT_FIND_WORDS, chatMatches, clearFindMarks, closeChatFind, findCountWords, matchKey, paintFindMarks, stepMatch,
  type ChatMatch,
} from '../../lib/chatFind';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { isComposingKey, plainEnter } from '../../lib/keyMap';
import { focusComposer } from '../../lib/composer';
import type { ChatEarlier } from '../../lib/laneChat';
import css from './ChatFind.module.css';

export interface ChatFindBarProps {
  /** The chat's column: where the messages find reads are drawn. */
  columnRef: RefObject<HTMLElement | null>;
  query: string;
  onQuery: (query: string) => void;
  /** Command F presses so far: a new one takes the keyboard back to the field. */
  asked: number;
  /** Anything the chat draws changed (a new read of the lane): the matches are read again. */
  drawn: unknown;
  /** How many turns the chat draws now: an ask for earlier turns is made once for each count. */
  turnsDrawn: number;
  /** What lies before the oldest turn drawn (lib/laneChat `ChatEarlier`): 'show' while more can be read. */
  earlier: ChatEarlier;
  onShowEarlier: () => void;
  /** Bring this place in the chat into view: the box of the match, in the window's own coordinates. */
  onReveal: (box: { top: number; height: number }) => void;
}

/** Where the match is on screen: its own words where the engine can measure a range, else its message. */
function boxOf(match: ChatMatch): { top: number; height: number } {
  try {
    const range = match.block.ownerDocument.createRange();
    range.setStart(match.start.node, match.start.offset);
    range.setEnd(match.end.node, match.end.offset);
    if (typeof range.getBoundingClientRect === 'function') {
      const r = range.getBoundingClientRect();
      if (r.height > 0) return { top: r.top, height: r.height };
    }
  } catch {
    /* The message's own box below. */
  }
  const r = match.block.getBoundingClientRect();
  return { top: r.top, height: r.height };
}

function UpIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 6.5L5 3l3.5 3.5" />
    </svg>
  );
}

function DownIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 3.5L5 7l3.5-3.5" />
    </svg>
  );
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" aria-hidden="true">
      <path d="M2 2l6 6M8 2L2 8" />
    </svg>
  );
}

function FindIcon(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.4"
      strokeLinecap="round" aria-hidden="true">
      <circle cx="5.6" cy="5.6" r="4.1" />
      <path d="M8.6 8.6L12 12" />
    </svg>
  );
}

export default function ChatFindBar({
  columnRef, query, onQuery, asked, drawn, turnsDrawn, earlier, onShowEarlier, onReveal,
}: ChatFindBarProps): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const matches = useRef<ChatMatch[]>([]);
  /** The match he is on, by its key, so a new read of the chat keeps him on it. */
  const current = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  /** He stepped past the oldest match drawn and earlier turns were asked for: step on once their matches come. */
  const stepOn = useRef<number | null>(null);
  /** The turn count an ask for earlier turns was last made at, so one count asks once. */
  const askedAt = useRef<number | null>(null);
  /** The view moves to the match he is on after the next reading (a new query, a step), never on a lane's new line. */
  const revealNext = useRef(false);
  const [shown, setShown] = useState<{ at: number; total: number }>({ at: 0, total: 0 });
  const [looking, setLooking] = useState(false);

  const close = useCallback(() => {
    closeChatFind();
    focusComposer();
  }, []);

  /* THE KEYBOARD COMES TO THE FIELD as the bar opens and at every Command F after, its words selected. */
  useLayoutEffect(() => {
    const el = field.current;
    if (el === null) return;
    el.focus({ preventScroll: true });
    el.select();
  }, [asked]);

  /* ESCAPE CLOSES THE BAR from wherever the keyboard is while it is open: the top layer (lib/escapeLayer), so the press
   * never reaches the lane behind it. */
  useEffect(() => armEscapeLayer(() => close()), [close]);

  /* THE MARKS COME OFF when the bar closes. */
  useEffect(() => {
    const column = columnRef.current;
    return () => clearFindMarks(column);
  }, [columnRef]);

  const askEarlier = useCallback(() => {
    if (earlier !== 'show' || askedAt.current === turnsDrawn) return false;
    askedAt.current = turnsDrawn;
    onShowEarlier();
    return true;
  }, [earlier, turnsDrawn, onShowEarlier]);

  /* EVERY READING OF THE CHAT: the matches found again, the one he is on kept by its key, the marks painted. */
  useLayoutEffect(() => {
    const column = columnRef.current;
    if (column === null) return;
    const found = chatMatches(column, query);
    matches.current = found;
    let at = 0;
    if (stepOn.current !== null && found.length > stepOn.current) {
      /* The earlier turns he stepped into came with matches: the first of them, the next one back in time. */
      at = stepOn.current;
      stepOn.current = null;
      revealNext.current = true;
    } else if (current.current.key !== null) {
      const again = found.findIndex((m) => matchKey(m, found) === current.current.key);
      at = again >= 0 ? again : Math.min(current.current.at, Math.max(0, found.length - 1));
    }
    if (stepOn.current !== null && earlier !== 'show') {
      /* Nothing more can be read: the step wraps to the newest. */
      stepOn.current = null;
      at = 0;
      revealNext.current = true;
    }
    current.current = { key: found[at] === undefined ? null : matchKey(found[at], found), at };
    paintFindMarks(column, found, at);
    if (revealNext.current && found[at] !== undefined) {
      revealNext.current = false;
      onReveal(boxOf(found[at]));
    }
    /* NOTHING FOUND YET, OR A STEP PAST THE OLDEST: the chat's earlier turns, while it has more. */
    const wants = query.trim() !== '' && earlier === 'show' && (found.length === 0 || stepOn.current !== null);
    if (wants) askEarlier();
    setLooking((was) => (was === wants ? was : wants));
    setShown((was) => (was.at === at && was.total === found.length ? was : { at, total: found.length }));
  }, [columnRef, query, drawn, turnsDrawn, earlier, askEarlier, onReveal]);

  const step = useCallback((dir: 1 | -1) => {
    const found = matches.current;
    if (found.length === 0) return;
    const { at } = current.current;
    if (dir === 1 && at === found.length - 1 && earlier === 'show') {
      /* Past the oldest drawn: ask for earlier turns and step on when they come. */
      stepOn.current = found.length;
      askedAt.current = null;
      askEarlier();
      setLooking(true);
      return;
    }
    const next = stepMatch(at, found.length, dir);
    current.current = { key: matchKey(found[next], found), at: next };
    const column = columnRef.current;
    if (column !== null) paintFindMarks(column, found, next);
    onReveal(boxOf(found[next]));
    setShown({ at: next, total: found.length });
  }, [earlier, askEarlier, columnRef, onReveal]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLInputElement>) => {
    const e = event.nativeEvent;
    if (isComposingKey(e)) return;
    if (plainEnter(e) || (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)) {
      event.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  }, [step]);

  const onChange = useCallback((value: string) => {
    current.current = { key: null, at: 0 };
    stepOn.current = null;
    askedAt.current = null;
    revealNext.current = true;
    onQuery(value);
  }, [onQuery]);

  const words = findCountWords(shown.at, shown.total, query, looking);
  const none = shown.total === 0;
  return (
    <div className={css.bar} data-chat-find-bar="" role="search">
      <span className={css.glyph}><FindIcon /></span>
      <input
        ref={field}
        className={css.field}
        type="text"
        value={query}
        placeholder={CHAT_FIND_WORDS.placeholder}
        aria-label={CHAT_FIND_WORDS.field}
        spellCheck={false}
        autoComplete="off"
        data-chat-find-field=""
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <span className={css.count} data-chat-find-count="" aria-live="polite">{words}</span>
      <button type="button" className={css.key} aria-label={CHAT_FIND_WORDS.previous} disabled={none} data-chat-find-step="newer" onClick={() => step(-1)}>
        <UpIcon />
      </button>
      <button type="button" className={css.key} aria-label={CHAT_FIND_WORDS.next} disabled={none} data-chat-find-step="older" onClick={() => step(1)}>
        <DownIcon />
      </button>
      <button type="button" className={css.key} aria-label={CHAT_FIND_WORDS.close} data-chat-find-close="" onClick={close}>
        <CloseIcon />
      </button>
    </div>
  );
}
