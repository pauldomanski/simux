

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { inCommas, PLATE_LINE_FALLBACK, useAssistantLine } from '../../lib/assistantLineFeed';
import { useLiveLine, WORKING_ON_IT, type LiveLine } from '../../lib/liveLine';
import { OneDot } from '../rail/RailMarks';
import css from './LiveLineLook.module.css';
import { isAssistantLane } from '../../lib/assistantLane';

/** The most characters the line holds: a guard where the page cannot be measured (a test's page, a stage not laid out).
 *  Where it can, the words are measured against the line's own room as well. */
export const LINE_FITS = 96;

/** The words a look draws: the line's own words when they fit its one line, else the task line when that fits, else
 *  `fallback`. Never a cut word. */
export function lineWords(line: Pick<LiveLine, 'words' | 'short'>, fits: (text: string) => boolean, fallback: string): string {
  if (fits(line.words)) return line.words;
  if (line.short !== null && fits(line.short)) return line.short;
  return fallback;
}

/* ---- MEASURING THE ONE LINE ------------------------------------------------------------------------------------------- */

let pen: CanvasRenderingContext2D | null | undefined;

/** How wide `text` is set in `font`, or null where the page has no way to say. */
function textWidth(text: string, font: string): number | null {
  if (pen === undefined) {
    try { pen = document.createElement('canvas').getContext('2d'); } catch { pen = null; }
  }
  if (pen === null) return null;
  pen.font = font;
  return pen.measureText(text).width;
}

/** Does a text fit the words' box? Its room and its face are read from the page as it lays the line out, and read
 *  again when the room changes; with no layout to read (a test's page) only the look's count of characters decides. */
function useFits(box: RefObject<HTMLElement>, most: number): (text: string) => boolean {
  const [read, setRead] = useState<{ room: number; font: string } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    const take = (): void => {
      const s = getComputedStyle(el);
      const room = el.clientWidth;
      const font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      setRead((was) => (room <= 0 ? null : was !== null && was.room === room && was.font === font ? was : { room, font }));
    };
    take();
    const watch = new ResizeObserver(take);
    watch.observe(el);
    return () => watch.disconnect();
  }, [box]);
  return useCallback((text: string) => {
    if (text.length > most) return false;
    if (read === null) return true;
    const wide = textWidth(text, read.font);
    return wide === null || wide <= read.room;
  }, [most, read]);
}

/* ---- THE ROLL ---------------------------------------------------------------------------------------------------------- */

/** The words, rolled in place when they change: the old words rise and fade over the new, which come up from below.
 *  A change before the line was first painted (its first fitting) is a plain swap; `enter` brings the first words in
 *  with the same rise. ONE COMMIT A ROLL: the old words stay, gone at the end of their leaving, until the next roll
 *  replaces them, so nothing on the page changes at a roll's end (WebKit showed the roll's first picture again when the
 *  roll's end changed the page; the films of 22 Oct 2026). */
function Roll({ text, quiet = false, enter = false }: { text: string; quiet?: boolean; enter?: boolean }): JSX.Element {
  const [roll, setRoll] = useState<{ text: string; quiet: boolean; was: { text: string; quiet: boolean } | null; n: number }>(
    () => ({ text, quiet, was: null, n: 0 }),
  );
  const [entered] = useState(enter);
  const painted = useRef(false);
  useEffect(() => { painted.current = true; }, []);
  if (roll.text !== text || roll.quiet !== quiet) {
    setRoll({ text, quiet, was: painted.current ? { text: roll.text, quiet: roll.quiet } : null, n: roll.n + 1 });
  }
  const turn = roll.n;
  const rolls = roll.was !== null || (turn === 0 && entered);
  return (
    <>
      {roll.was !== null && (
        <span key={`was${turn}`} className={`${css.word} ${css.wordOut} ${roll.was.quiet ? css.runtime : ''}`} aria-hidden="true">
          {roll.was.text}
        </span>
      )}
      <span
        key={`now${turn}`}
        className={`${css.word} ${rolls ? css.wordIn : ''} ${roll.quiet ? css.runtime : ''}`}
        data-live-line-words={roll.quiet ? undefined : ''}
      >
        {roll.text}
      </span>
    </>
  );
}

/** The rail's own ring, in the line's mark box. */
function Ring(): JSX.Element {
  return <span className={css.mark} aria-hidden="true"><OneDot tone="working" motion="row" /></span>;
}

/* ---- THE HEADER LINE --------------------------------------------------------------------------------------------------- */

/**
 * The line under the lane's name: the harness at rest ("Claude Code", as the header draws it), the ring and
 * the step's words while the lane works. Its words' box always stands, so the room it has is known before the first
 * words come; rest and work cross by one rise of the new words, never a roll beside a ring that has just come or gone.
 */
const HeaderLine = memo(function HeaderLine({ host, lane, runtime, rest }: { host: string; lane: string; runtime: string; rest: string | null }): JSX.Element {
  const address = useMemo(() => ({ host, lane }), [host, lane]);
  const line = useLiveLine(address);
  const box = useRef<HTMLSpanElement>(null);
  const fits = useFits(box, LINE_FITS);
   
  /* AT REST the line is the runtime's words, except in Assistant's lane, where it is her status (`rest`), never the harness. */
  const resting = rest === null ? runtime : fits(rest) ? rest : inCommas(PLATE_LINE_FALLBACK);
  const stepped = line === null || line.words === WORKING_ON_IT ? null : lineWords(line, fits, resting);
  const words = stepped ?? resting;
  const live = stepped !== null && stepped !== resting;
  /* Once the header has been drawn, a crossing between rest and work brings its words in with the rise. */
  const drawn = useRef(false);
  useEffect(() => { drawn.current = true; }, []);
  return (
    <span className={`${css.line} ${css.head}`} data-live-line-look="a" data-live-line={live ? 'a' : undefined}>
      {live && <Ring />}
      <span className={css.words} ref={box}>
        <Roll key={live ? 'live' : 'rest'} text={words} quiet={!live} enter={drawn.current} />
      </span>
    </span>
  );
});

/** Assistant's lane at rest draws her status, the one line her corner shows (lib/assistantLineFeed); every other lane, its runtime. */
function AssistantHeaderLine({ host, lane, runtime }: { host: string; lane: string; runtime: string }): JSX.Element {
  return <HeaderLine host={host} lane={lane} runtime={runtime} rest={useAssistantLine()} />;
}

export const HeaderLiveLine = memo(function HeaderLiveLine({ host, lane, runtime }: { host: string; lane: string; runtime: string }): JSX.Element {
  return isAssistantLane(lane)
    ? <AssistantHeaderLine host={host} lane={lane} runtime={runtime} />
    : <HeaderLine host={host} lane={lane} runtime={runtime} rest={null} />;
});

