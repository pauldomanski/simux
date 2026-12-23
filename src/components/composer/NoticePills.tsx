

import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  claimNoticeHost, hideNotice, holdNotice, noticesSnapshot, subscribeNotices, type Notice,
} from '../../lib/notices';
import { HOST_REACH_KEY } from '../../lib/hostReachNotice';
import { ESTATE_SERVER_KEY, ESTATE_SERVER_SLOW_KEY } from '../../lib/estateServerWatch';
import { noticeDetails, orderNotices } from '../NoticeArea';
import { PANE_WRITE_FAILED_WORDS } from '../../lib/paneWriteWords';
import css from './NoticePills.module.css';

/** THE PILL'S FEW WORDS for a notice. The known conditions have their own
 *  short names; any other line is its own sentence without the full stop, cut
 *  to a pill's width, with the count in front when there is more than one. */
export function noticePillWord(n: Notice): string {
  const count = n.count;
  if (n.key === ESTATE_SERVER_KEY) return 'Server not answering';
  /* SLOW IS NOT DEAD (fix 599): the server answered, late; the sheet says how late. */
  if (n.key === ESTATE_SERVER_SLOW_KEY) return 'Server slow';
  if (n.key === HOST_REACH_KEY) return count > 1 ? `${count} machines unreachable` : 'Machine unreachable';
  if (n.key === `problem:${PANE_WRITE_FAILED_WORDS}`) {
    return count === 1 ? '1 key missed' : `${count} keys missed`;
  }
  const words = n.text.replace(/[.\s]+$/u, '');
  const cut = words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words;
  return count > 1 && !n.countInText ? `${count} × ${cut}` : cut;
}

/** The live lines this row draws: shown, not resolved, most important first. */
export function pillNotices(list: readonly Notice[]): Notice[] {
  return orderNotices(list.filter((n) => !n.hidden && n.phase !== 'resolved'
    && !(n.phase === 'fading' && n.count === 0)));
}

function NoticePills({ pillClassName, openClassName }: {
  pillClassName?: string;
  openClassName?: string;
}): JSX.Element | null {
  const notices = useSyncExternalStore(subscribeNotices, noticesSnapshot, noticesSnapshot);
  const [open, setOpen] = useState<string | null>(null);
  const [place, setPlace] = useState<{ left: number; bottom: number } | null>(null);
  const pills = useRef(new Map<string, HTMLButtonElement>());
  const sheet = useRef<HTMLDivElement | null>(null);

  useEffect(() => claimNoticeHost(), []);

  const shown = pillNotices(notices);
  const current = open === null ? null : shown.find((n) => n.key === open) ?? null;

  /* An open sheet holds its line still, as the notice area did for a line
   * being read, and lets go when it closes or its line leaves. */
  useEffect(() => {
    if (open === null) return undefined;
    holdNotice(open, true);
    return () => holdNotice(open, false);
  }, [open]);
  useEffect(() => { if (open !== null && current === null) setOpen(null); }, [open, current]);

  useLayoutEffect(() => {
    if (open === null) return;
    const pill = pills.current.get(open);
    if (!pill) return;
    const rect = pill.getBoundingClientRect();
    setPlace({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 348)),
      bottom: Math.max(8, window.innerHeight - rect.top + 6),
    });
  }, [open]);

  useEffect(() => {
    if (open === null) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      const pill = pills.current.get(open);
      setOpen(null);
      pill?.focus();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (sheet.current?.contains(target) || pills.current.get(open)?.contains(target))) return;
      setOpen(null);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [open]);

  if (shown.length === 0) return null;
  const details = current ? noticeDetails(current) : [];
  const listed = details;

  return (
    <span className={css.row} data-notice-pills="">
      {shown.map((n) => {
        const word = noticePillWord(n);
        const isOpen = open === n.key;
        return (
          <Fragment key={n.key}>
          <button
            ref={(el) => { if (el) pills.current.set(n.key, el); else pills.current.delete(n.key); }}
            type="button"
            className={[pillClassName, isOpen ? openClassName : '', css.pill].filter(Boolean).join(' ')}
            data-notice-pill={n.key}
            data-notice-tone={n.tone}
            aria-expanded={isOpen}
            aria-haspopup="dialog"
            aria-label={`${n.text} Show more.`}
            onClick={() => setOpen((was) => (was === n.key ? null : n.key))}
          >
            <span className={n.tone === 'problem' ? css.dotProblem : css.dotInfo} aria-hidden="true" />
            <span>{word}</span>
          </button>
          {n.open && (
            <button
              type="button"
              className={[pillClassName, css.pill].filter(Boolean).join(' ')}
              data-notice-open={n.key}
              onClick={() => { const door = n.open; if (door) door.run(); }}
            >
              <span>{n.open.words}</span>
            </button>
          )}
          </Fragment>
        );
      })}
      {current ? createPortal(
        <div
          ref={sheet}
          role="dialog"
          aria-label={noticePillWord(current)}
          className={css.sheet}
          data-notice-sheet={current.key}
          style={place ? { left: place.left, bottom: place.bottom } : undefined}
        >
          <p className={css.sentence} data-notice-sentence="">{current.text}</p>
          {listed.map((row) => <span key={row} className={`mono ${css.detail}`}>{row}</span>)}
          {current.persistent && (
            <span className={css.note}>It clears by itself when it stops being true.</span>
          )}
          <button
            type="button"
            className={`mono ${css.dismiss}`}
            data-notice-dismiss=""
            onClick={() => {
              const key = current.key;
              setOpen(null);
              hideNotice(key);
            }}
          >
            Dismiss
          </button>
        </div>,
        document.body,
      ) : null}
    </span>
  );
}



export default memo(NoticePills);
