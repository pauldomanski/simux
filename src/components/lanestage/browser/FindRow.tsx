/**
 * THE FIND ROW OF THE BROWSER ON THE STAGE (the basics batch, 15 Nov 2026, ask ef3981).
 *
 * Command F while the browser's page holds the keyboard opens this row under the page bar (lib/pageFind says how the
 * chord reaches it). It is an ORDINARY ROW of the body's column, as the suggestions band is, so the page is pushed down by
 * it and nothing of SIMUX's ever stands over the page.
 *
 * Typing finds as he types: each change asks WebKit's own find forward for the new text. Return goes to the next match,
 * Shift Return to the one before, both wrapping at the ends. The line beside the field says "Found" or "Not found" for
 * the last answer (WebKit gives no count, so none is shown). Escape closes the row and gives the page the keyboard back;
 * it calls preventDefault and stopPropagation, as the address field's Escape does, so the sheet, which folds on an
 * Escape nothing took, stays up. The close key does the same. Only the newest find's answer is shown: an answer that
 * comes back after a newer find was asked is dropped.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { failureText, reportFailure } from '../../../lib/alert';
import { FIND_HINT, findInPage, findWords, type FindAnswer } from '../../../lib/pageFind';
import { useTip } from '../../../lib/tips';
import css from './FindRow.module.css';

/** The height of the find row, in points. */
export const BROWSER_FIND_ROW = 40;

/** The close key's words, which are its tip and its aria label. */
export const FIND_CLOSE_TIP = 'Close find';

const CLOSE = (
  <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 4.5l7 7" /><path d="M11.5 4.5l-7 7" />
  </svg>
);

export interface FindRowProps {
  /** The browser's view name, whose page is searched. */
  view: string;
  /** Bumped each time Command F asks for the row, so a row already open takes the keyboard and selects its text again. */
  asked: number;
  /** Escape or the close key: the row closes and the page takes the keyboard back (the page bar does both). */
  onClose: () => void;
}

export function FindRow({ view, asked, onClose }: FindRowProps): JSX.Element {
  const tip = useTip();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<FindAnswer>('none');
  const field = useRef<HTMLInputElement>(null);
  /* Each find's number: only the newest one's answer is shown. */
  const latest = useRef(0);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [asked]);

  const find = (what: string, backwards: boolean): void => {
    const n = latest.current + 1;
    latest.current = n;
    if (what.trim() === '') {
      setAnswer('none');
      return;
    }
    void findInPage(view, what, backwards).then(
      (found) => { if (latest.current === n) setAnswer(found ? 'found' : 'not-found'); },
      (err: unknown) => {
        if (latest.current !== n) return;
        setAnswer('none');
        reportFailure('Could not find in this page.', failureText(err));
      },
    );
  };

  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      find(text, event.shiftKey);
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  const words = findWords(answer);
  return (
    <div className={css.row} style={{ height: BROWSER_FIND_ROW }} data-browser-find="">
      <input
        ref={field}
        className={css.field}
        aria-label={FIND_HINT}
        placeholder={FIND_HINT}
        data-browser-find-field=""
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        value={text}
        onChange={(event) => { setText(event.target.value); find(event.target.value, false); }}
        onKeyDown={keys}
      />
      <span className={css.words} data-browser-find-words={answer} aria-live="polite">{words}</span>
      <button
        type="button"
        className={css.close}
        aria-label={FIND_CLOSE_TIP}
        data-tip={tip(FIND_CLOSE_TIP)}
        data-browser-find-close=""
        onClick={onClose}
      >
        {CLOSE}
      </button>
    </div>
  );
}
