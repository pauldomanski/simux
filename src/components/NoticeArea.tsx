


import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import {
  dismissNotice, holdNotice, noticeHostClaimed, noticesSnapshot, subscribeNotices, type Notice,
} from '../lib/notices';
import css from './NoticeArea.module.css';

/** How many lines show before "and N more". */
export const NOTICE_CAP = 3;
/** How many detail rows an open line lists before it counts the rest. */

/** Most important first: a standing problem, then a one off problem, then a
 *  line saying something resolved, then plain information; newest first
 *  within each. */
export function orderNotices(list: readonly Notice[]): Notice[] {
  const rank = (n: Notice): number => {
    if (n.phase === 'resolved' || (n.phase === 'fading' && n.count === 0)) return 2;
    if (n.tone === 'info') return 3;
    return n.persistent ? 0 : 1;
  };
  return [...list].sort((a, b) => rank(a) - rank(b) || b.at - a.at);
}

/** The details an open line lists: each source's name and reason, once. */
export function noticeDetails(n: Notice): string[] {
  const seen = new Set<string>();
  for (const s of n.sources) {
    const count = s.count > 1 ? ` (${s.count})` : '';
    const row = s.label
      ? `${s.label}${count}${s.detail ? `: ${s.detail}` : ''}`
      : (s.detail ?? '');
    if (row) seen.add(row);
  }
  return [...seen];
}

function Line({ n, open, onToggle, onHover }: {
  n: Notice;
  open: boolean;
  onToggle: () => void;
  onHover: (over: boolean) => void;
}): JSX.Element {
  const details = noticeDetails(n);
  const shown = details;
  const dismissible = !(n.persistent && n.phase === 'live');
  const counted = n.count > 1 && !n.countInText;
  const dot = n.phase === 'resolved' || (n.phase === 'fading' && n.count === 0 && n.persistent)
    ? css.dotResolved
    : n.tone === 'problem' ? css.dotProblem : css.dotInfo;
  const said = counted ? `${n.text} (${n.count} times)` : n.text;
  return (
    <div
      className={[css.line, n.phase === 'fading' ? css.fading : ''].filter(Boolean).join(' ')}
      data-notice={n.key}
      data-notice-tone={n.tone}
      data-notice-phase={n.phase}
      data-notice-persistent={n.persistent ? '' : undefined}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <button
        type="button"
        className={css.row}
        aria-expanded={open}
        aria-label={said}
        onClick={onToggle}
      >
        <span className={`${css.dot} ${dot}`} aria-hidden="true" />
        <span className={css.text}>{n.text}</span>
        {counted && (
          <span className={`mono ${css.count}`} data-notice-count={n.count} aria-hidden="true">
            {n.count}
          </span>
        )}
      </button>
      {n.open && (
        <button
          type="button"
          className={`mono ${css.more}`}
          data-notice-open=""
          onClick={() => { const door = n.open; if (door) door.run(); }}
        >
          {n.open.words}
        </button>
      )}
      {open && (
        <div className={css.details} data-notice-details="">
          {shown.map((row) => (
            <span key={row} className={`mono ${css.detail}`}>{row}</span>
          ))}
          {shown.length === 0 && (
            <span className={`mono ${css.detail}`}>
              {n.persistent && n.phase === 'live' ? 'This stays here until it is resolved.' : 'No more detail.'}
            </span>
          )}
          {dismissible && (
            <button
              type="button"
              className={`mono ${css.dismiss}`}
              data-notice-dismiss=""
              onClick={() => dismissNotice(n.key)}
            >
              DISMISS
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function NoticeArea(): JSX.Element | null {
  const notices = useSyncExternalStore(subscribeNotices, noticesSnapshot, noticesSnapshot);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const over = useRef<string | null>(null);
  const openRef = useRef<string | null>(null);

  

  const sync = useCallback((key: string) => {
    holdNotice(key, over.current === key || openRef.current === key);
  }, []);

  const toggle = useCallback((key: string) => {
    const prior = openRef.current;
    openRef.current = prior === key ? null : key;
    setOpen(openRef.current);
    if (prior !== null && prior !== key) sync(prior);
    sync(key);
  }, [sync]);

  const hover = useCallback((key: string, inside: boolean) => {
    if (inside) over.current = key;
    else if (over.current === key) over.current = null;
    sync(key);
  }, [sync]);

  

  const shown = notices.filter((n) => !n.hidden);
  if (shown.length === 0 || noticeHostClaimed()) return null;
  const ordered = orderNotices(shown);
  const visible = all ? ordered : ordered.slice(0, NOTICE_CAP);
  const more = ordered.length - visible.length;

  return (
    <div className={css.noticeArea} data-notice-area="" role="status" aria-live="polite">
      <div className={css.card}>
        {visible.map((n) => (
          <Line
            key={n.key}
            n={n}
            open={open === n.key}
            onToggle={() => toggle(n.key)}
            onHover={(inside) => hover(n.key, inside)}
          />
        ))}
        {more > 0 && (
          <button type="button" className={`mono ${css.more}`} data-notice-more={more} onClick={() => setAll(true)}>
            {`and ${more} more`}
          </button>
        )}
        {all && ordered.length > NOTICE_CAP && (
          <button type="button" className={`mono ${css.more}`} data-notice-fewer="" onClick={() => setAll(false)}>
            SHOW FEWER
          </button>
        )}
      </div>
    </div>
  );
}
