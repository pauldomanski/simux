

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AskItem } from '../../lib/ask';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useLivePage } from '../../lib/livePage';
import { publishMediaDoorOrigin } from '../../lib/mediaDoor';
import {
  mirrorPagePoints, notePagePointVersion, onPagePointsChange, PAGE_POINT_WORDS, pagePointKey, pagePoints, togglePointing,
  usePagePoints,
} from '../../lib/pagePoint';
import { sastWhen } from '../../lib/requestsQueue';
import { SECOND_SCREEN_WORDS as W, useSecondScreenDoor, type SecondScreenDoor, type SendHow } from '../../lib/secondScreen';
import type { StageNote } from '../../lib/stageNote';
import { useTip } from '../../lib/tips';
import { useMediaDoor } from '../inbox/GalleryQuestion';
import { changedWords, liveTip, Opening, PAGE_UPDATED_MS, PAGE_WORDS, typesALetter } from '../kinds/page';
import pageCss from '../kinds/page/Page.module.css';
import { LivePageFrame, useLaneDisplayName, type LivePageDoor } from '../media/LivePage';
import { PointLayer, usePointKeys } from '../media/PagePoints';
import css from './PageWindow.module.css';

/** What the main screen sent: the note, its page, how it was sent and the page's name. */
interface Shown {
  note: StageNote;
  item: AskItem;
  how: SendHow;
  title: string;
}

/** A probe line for the prototype's tab, which has no developer tools (tests/prototype index.html `window.__probe`). */
function probe(stage: string, extra?: Record<string, unknown>): void {
  (window as unknown as { __probe?: (s: string, e?: Record<string, unknown>) => void }).__probe?.(stage, extra);
}

/** Where a key or a field of its own keeps the letters typed in it. */
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** The page running, under its head. */
function PageHere({ shown, door, onHome }: { shown: Shown; door: SecondScreenDoor; onHome: () => void }): JSX.Element {
  const tip = useTip();
  const { note, item, how, title } = shown;
  const mediaDoor = useMediaDoor();
  const origin = mediaDoor.state === 'open' ? mediaDoor.origin : null;
  const live = useLivePage(item, origin);
  const lane = useLaneDisplayName({ host: note.host, lane: note.lane });
  const framed = useMemo<LivePageDoor>(
    () => ({ state: mediaDoor.state, origin: mediaDoor.origin, epoch: mediaDoor.epoch, reload: mediaDoor.reload }),
    [mediaDoor.state, mediaDoor.origin, mediaDoor.epoch, mediaDoor.reload],
  );
  /* POINTING HERE, ONE MEMORY WITH THE MAIN SCREEN'S BOX: each change made here goes over at once, and a change from
   * there is written here by the door's listener below without being sent back. */
  const pointKey = pagePointKey({ host: note.host, lane: note.lane, note: note.file, item: item.id });
  const pointing = usePagePoints(pointKey).on;
  usePointKeys(pointKey);
  useEffect(() => {
    notePagePointVersion(pointKey, live.sha);
  }, [pointKey, live.sha]);
  useEffect(() => onPagePointsChange((key, mirrored) => {
    if (key !== pointKey || mirrored) return;
    door.post({ t: 'points', key, state: pagePoints(key) });
  }), [door, pointKey]);
  /* UPDATED, for a moment, when the lane puts up a version after the one this window opened on. */
  const firstSha = useRef(live.sha);
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (live.sha === firstSha.current) return undefined;
    firstSha.current = live.sha;
    setUpdated(true);
    probe('screen2 version', { sha: live.sha.slice(0, 8) });
    const timer = window.setTimeout(() => setUpdated(false), PAGE_UPDATED_MS);
    return () => window.clearTimeout(timer);
  }, [live.sha]);
  /* ESCAPE BRINGS THE PAGE HOME, as Bring back does; pointing, when on, takes the first Escape (its own layer is newer). */
  const home = useRef(onHome);
  home.current = onHome;
  useEffect(() => armEscapeLayer(() => { home.current(); }), []);
  /* A LETTER TYPED HERE GOES TO THE CHAT'S BOX ON THE MAIN SCREEN, which takes the keyboard. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !typesALetter(event)) return;
      const target = event.target;
      if (target instanceof Element && target.closest(OWN_KEYS) !== null) return;
      event.preventDefault();
      door.post({ t: 'type', key: pointKey, letter: event.key });
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [door, pointKey]);
  const state = updated ? 'updated' : 'live';
  const word = updated ? PAGE_WORDS.updated : PAGE_WORDS.live;
  const tipWords = liveTip(lane, live.written, Date.now());
  return (
    <div className={css.window} data-second-screen-window={how} aria-label={W.windowLabel(title)} role="main">
      <header className={css.head} data-second-screen-head="">
        <span className={css.name} data-second-screen-name="">{title}</span>
        <span className={css.doors}>
          {live.written !== null && (
            <span className={pageCss.changed} data-kind-page-changed="">{changedWords(sastWhen(live.written, Date.now()))}</span>
          )}
          <span className={pageCss.state} data-kind-page-state={state} data-tip={tip(tipWords)} tabIndex={0} aria-label={`${word}. ${tipWords}`}>
            <span className={pageCss.stateDot} aria-hidden="true" />
            {word}
          </span>
          <button
            type="button"
            className={pageCss.door}
            aria-pressed={pointing}
            data-kind-page-point={pointing ? 'on' : 'off'}
            data-tip={tip(pointing ? PAGE_POINT_WORDS.stopTip : PAGE_POINT_WORDS.keyTip)}
            onClick={() => togglePointing(pointKey)}
          >
            {PAGE_POINT_WORDS.key}
          </button>
          <button type="button" className={`${pageCss.door} ${css.back}`} data-tip={tip(W.bringBackTip)} data-second-screen-back=""
            onClick={() => onHome()}>
            {W.bringBack}
            <kbd className={css.chord}>Esc</kbd>
          </button>
        </span>
      </header>
      <div className={css.view} data-kind-page={state} data-second-screen-view="">
        <LivePageFrame
          item={item}
          door={framed}
          surface="window"
          fill
          waiting={<Opening />}
          overlay={(layout) => (
            <PointLayer pointKey={pointKey} sha={live.sha} width="full" layout={layout}
              onPointed={() => door.post({ t: 'pointed', key: pointKey })} />
          )}
        />
      </div>
    </div>
  );
}

/** THIS WINDOW CLOSES ITSELF through its door: the real app's destroys its own webview window, which a page's
 *  window.close() cannot; the prototype's closes the page as a page may. */
function closeSelf(door: SecondScreenDoor): void {
  try {
    door.close();
  } catch {
    /* Already going. */
  }
}

/** THE PAGE'S WINDOW: what the main screen sent, or one plain line while there is nothing to show. */
export default function PageWindow(): JSX.Element {
  const door = useSecondScreenDoor();
  const [shown, setShown] = useState<Shown | null>(null);
  const [gone, setGone] = useState(false);
  const shownNow = useRef<Shown | null>(null);
  shownNow.current = shown;
  const goneNow = useRef(gone);
  goneNow.current = gone;
  /* SAY IT IS UP, and again each second until the main screen answers, so a main window that was busy still hears it. */
  useEffect(() => {
    if (door === null) return undefined;
    const off = door.listen((message) => {
      if (message.t === 'show') {
        /* THE MAIN WINDOW'S DOOR, read here as its own: this window opens no forward of its own. */
        if (message.door !== null && message.door !== '') publishMediaDoorOrigin(message.door);
        setShown({ note: message.note, item: message.item, how: message.how, title: message.title });
        setGone(false);
        probe('screen2 shown', { how: message.how });
      } else if (message.t === 'points') {
        mirrorPagePoints(message.key, message.state);
      } else if (message.t === 'back' && message.from === 'main') {
        setShown(null);
        setGone(true);
        probe('screen2 home');
        closeSelf(door);
      }
    });
    door.post({ t: 'hello' });
    probe('screen2 hello');
    const again = window.setInterval(() => {
      if (shownNow.current === null && !goneNow.current) door.post({ t: 'hello' });
    }, 1_000);
    

    const closing = (): void => {
      if (shownNow.current !== null) door.post({ t: 'back', from: 'page', why: 'closed' });
    };
    window.addEventListener('pagehide', closing);
    return () => {
      off();
      window.clearInterval(again);
      window.removeEventListener('pagehide', closing);
    };
  }, [door]);
  const goHome = (): void => {
    if (door === null) return;
    door.post({ t: 'back', from: 'page' });
    setShown(null);
    setGone(true);
    closeSelf(door);
  };
  if (door === null || shown === null) {
    return (
      <div className={css.waiting} data-second-screen-waiting={gone ? 'home' : 'waiting'} role="status">
        <p className={css.waitingWords}>{gone ? W.backHome : W.waiting}</p>
      </div>
    );
  }
  return <PageHere key={`${shown.note.lane}\n${shown.note.file}\n${shown.item.id}`} shown={shown} door={door} onHome={goHome} />;
}
