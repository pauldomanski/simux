

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  lineStage, lineWords, useBoxCarries, wentCount, type PaneLine,
} from '../../lib/reconnectLine';
import { subscribeQueuedMessages } from '../../lib/queuedMessages';
import css from './ReconnectLine.module.css';

/** The fold's length, the app's layout length (tokens.css `--dur-layout`, 0.26s): the line stays this long to fold away. */
const FOLD_MS = 260;

export interface ReconnectLineProps {
  /** The pane's line as it publishes it, or null while its link is well. */
  line: PaneLine | null;
  /** The lane's own name, as the box's placeholder says it. */
  name: string | null;
  /** At the top of the message box, or in the pane's own foot where no box speaks for it. */
  where: 'box' | 'pane';
}

export function ReconnectLine({ line, name, where }: ReconnectLineProps): JSX.Element | null {
  /* The last line said, kept while it folds away, so it never snaps off or loses its words mid fold. */
  const [shown, setShown] = useState<PaneLine | null>(line);
  const [leaving, setLeaving] = useState(false);
  const shownNow = useRef(shown);
  shownNow.current = shown;
  const lastName = useRef(name);
  if (line !== null) lastName.current = name;
  useEffect(() => {
    if (line !== null) {
      setShown(line);
      setLeaving(false);
      return undefined;
    }
    if (shownNow.current === null) return undefined;
    setLeaving(true);
    const timer = window.setTimeout(() => { setShown(null); setLeaving(false); }, FOLD_MS);
    return () => window.clearTimeout(timer);
  }, [line]);

  /* THE CLOCK, only while the link is down: the seconds at the line's end, and the turn to slow at its bar. */
  const now = useClock(shown !== null && shown.phase === 'down' && !leaving);
  const held = shown !== null && shown.phase === 'back' ? shown.held : NONE;
  const went = useSyncExternalStore(subscribeQueuedMessages, () => wentCount(held));

  const said = line ?? shown;
  if (said === null) return null;
  const stage = lineStage(said, now);
  const words = lineWords(stage, lastName.current, now - said.since, went);
  return (
    <div
      className={css.line}
      data-reconnect-line={stage}
      data-reconnect-where={where}
      data-leaving={leaving && line === null ? '' : undefined}
    >
      <span className={css.dot} aria-hidden="true" />
      <span className={css.words} aria-hidden="true">
        <b className={css.lead}>{words.lead}</b>
        {` ${words.rest}`}
      </span>
      {words.secs !== null ? (
        <span className={css.secs} aria-hidden="true" data-reconnect-secs="">{words.secs}</span>
      ) : null}
      <span className={css.spoken} role="status">{leaving && line === null ? '' : words.spoken}</span>
    </div>
  );
}

const NONE: readonly string[] = [];

/** THE PANE'S OWN FOOT: the same line, drawn by the pane only while no message box speaks for it. Its own small part,
 *  so the box taking the line over, or handing it back on a lane press, wakes this and never the whole pane. */
export function ReconnectFoot({ paneId, line, name }: { paneId: string; line: PaneLine | null; name: string | null }): JSX.Element | null {
  const inBox = useBoxCarries(paneId);
  return inBox ? null : <ReconnectLine line={line} name={name} where="pane" />;
}

/** Now, moved on once a second while `ticking`, and read fresh on every render either way. */
function useClock(ticking: boolean): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return Date.now();
}
