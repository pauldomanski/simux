


import { noteEvalSend } from '../../lib/hisSends';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import {
  composeAskReply, GALLERY_VERDICTS, initialPicks, isPill, marksWithPageWords, OTHER, otherOn, PAIR_VERDICTS, togglePick,
  type AskForm, type AskItem, type AskQuestion,
} from '../../lib/ask';
import { recallAsk, rememberAsk } from '../../lib/askMemory';
import { useKeptTile } from '../../lib/notePlace';
import { takePageWords, usePageWords } from '../../lib/pageAnswerWords';
import { loadDoc } from '../../lib/doc';
import { FILM_ELSEWHERE_WORDS, findFilmSource, isDoorPlayedKind } from '../../lib/livePage';
import { preloadInOrder, type PreloadStep } from '../../lib/roundPreload';
import { downloadMediaToDownloads, downloadSingleToDownloads } from '../../lib/mediaReveal';
import { hasNativeShell } from '../../lib/reveal';
import { failureText, reportFailure } from '../../lib/alert';
import { useTip } from '../../lib/tips';
import { noteBoot } from '../../lib/bootJournal';
import { stepIndex, type MediaItem } from '../../lib/media';
import {
  answeredOn, arrowScroll, decisionQuestions, EVAL_WORDS, evalKey, fitHero, itemRatio, mediaMissLine, nextUnjudged,
  noteOf, NOTHING_TO_SHOW, PAIR_KEYS, pictureAt, pictureLayout, pictureSize, positionLine, readSentAnswers, reviewItems,
  leftElsewhere, scrollKeeping, sendLabel, sendHeldBecause, sendSummary, sentLines, unshownCount, unshownLine, verdictOf, wheelZoomFactor, withNote, withVerdict,
  zoomBy, zoomLabel, zoomStep,
  type PictureLayout, type ReviewAnswers, type ReviewItem, type ReviewVerdict, type Size,
  reviewTally,
} from '../../lib/evalReview';
import { isPublicEdition } from '../../lib/edition';
import { pictureSizeLine } from '../../lib/stageMedia';
import MediaTile from '../media/MediaTile';
import FilmBar from '../stage/FilmBar';
import { pressPlay } from '../../lib/filmPlay';
import TextPiece from '../media/TextPiece';
import { LivePageFrame, LivePageLine, LiveWords, pageSize } from '../media/LivePage';
import {
  askFileLocation, askImageLocation, grow, ReplyAttachments, ReplyField, ReplyScope, useReplyDrop, useReplyScopeIfMounted,
  type ReplyTarget,
} from '../inbox/AskCard';
import {
  doorFile, posterFor, stageTileFor, StripPoster, useMediaDoor, type DoorReading, type StripPlaceholder,
} from '../inbox/GalleryQuestion';
import askCss from '../inbox/AskCard.module.css';
import { useLaneNames } from '../../lib/laneNames';
import { laneWordsFor } from '../../lib/laneWords';
import { useStore } from '../../store/useStore';
import { useEvalKeyOwner } from '../../lib/evalKeyOwner';
import { landedReplyFile, replyAttemptSnapshot, subscribeReplyAttempt } from '../../lib/replyRetry';
import css from './EvalScreen.module.css';

export interface EvalScreenProps {
  form: AskForm;
  /** The note's own words under its front matter (the text of a post, say),
   *  drawn in the panel's head. Blank when it has none. */
  body: string;
  target: ReplyTarget;
  /** The reply he already sent, the estate's reply file, when there is one. */
  sentReply?: string;
  /** Close this tab. */
  onClose?: () => void;
}

/* ---------------- THE PICTURE OF A SINGLE PICTURE VERDICT ---------------- */

type SingleLoad = { state: 'loading' } | { state: 'ready'; src: string } | { state: 'failed'; words?: string };

/** A single picture verdict's picture, through the same ownership rule as every
 *  file door (`askImageLocation`), read once per item and again on Try again. */
function useSinglePictures(items: readonly ReviewItem[], host: string, door: DoorReading): {
  load: (key: string) => SingleLoad;
  retry: (key: string) => void;
} {
  const [loads, setLoads] = useState<Record<string, SingleLoad>>({});
  const [tries, setTries] = useState<Record<string, number>>({});
  const wanted = items.filter((item) => item.item === null && item.question.image !== null);
  const wantKey = wanted.map((item) => `${item.key}\u0000${item.question.image}\u0000${tries[item.key] ?? 0}`).join('\n');
  useEffect(() => {
    let live = true;
    for (const item of wanted) {
      const image = item.question.image ?? '';
      const direct = /^https:\/\//iu.test(image.trim()) ? image.trim() : null;
      if (direct !== null) {
        setLoads((was) => ({ ...was, [item.key]: { state: 'ready', src: direct } }));
        continue;
      }
      

      if (isDoorPlayedKind(item.kind)) {
        if (host !== '') {
          setLoads((was) => ({ ...was, [item.key]: { state: 'failed', words: FILM_ELSEWHERE_WORDS } }));
        } else if (door.state === 'shut') {
          setLoads((was) => ({ ...was, [item.key]: { state: 'failed' } }));
        } else if (door.state !== 'open' || door.origin === null) {
          setLoads((was) => ({ ...was, [item.key]: { state: 'loading' } }));
        } else {
          setLoads((was) => ({ ...was, [item.key]: { state: 'loading' } }));
          void findFilmSource(image, door.origin, item.kind as 'video' | 'audio').then((src) => {
            if (live) setLoads((was) => ({ ...was, [item.key]: src === null ? { state: 'failed' } : { state: 'ready', src } }));
          }, () => { if (live) setLoads((was) => ({ ...was, [item.key]: { state: 'failed' } })); });
        }
        continue;
      }
      const location = askImageLocation(image, host);
      if (location === null) {
        setLoads((was) => ({ ...was, [item.key]: { state: 'failed' } }));
        continue;
      }
      setLoads((was) => ({ ...was, [item.key]: { state: 'loading' } }));
      void loadDoc(location, 'image').then((read) => {
        if (!live) return;
        setLoads((was) => ({ ...was, [item.key]: read.kind === 'image' ? { state: 'ready', src: read.src } : { state: 'failed' } }));
      });
    }
    return () => { live = false; };
    // wantKey names every input that matters: the items, their pictures and his tries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey, host, door.state, door.origin]);
  return {
    load: (key) => loads[key] ?? { state: 'loading' },
    retry: (key) => setTries((was) => ({ ...was, [key]: (was[key] ?? 0) + 1 })),
  };
}

/* ---------------- THE HERO ---------------- */

/** What the hero draws for one item: the media, or why not, in words. */
type HeroMedia =
  | { kind: 'media'; tile: MediaItem }
  | { kind: 'waiting' }
  | { kind: 'miss'; words: string; retry: () => void };

function heroMedia(
  item: ReviewItem, door: DoorReading & { recheck: () => void }, single: SingleLoad, retrySingle: () => void,
): HeroMedia {
  if (item.item === null) {
    /* THE LONE FILE'S TILE IS OF ITS OWN KIND (2026-09-30). It was a picture
     * tile whatever the file was, so a lone sound was handed to an <img>. */
    if (single.state === 'ready') return { kind: 'media', tile: { id: item.key, alt: item.caption, kind: item.kind, src: single.src } };
    if (single.state === 'failed') return { kind: 'miss', words: single.words ?? mediaMissLine(item.kind), retry: retrySingle };
    return { kind: 'waiting' };
  }
  if (door.state === 'shut') return { kind: 'miss', words: mediaMissLine(item.kind), retry: door.recheck };
  if (door.state !== 'open' || door.origin === null) return { kind: 'waiting' };
  const tile = stageTileFor(item.item, door);
  if (tile.error !== undefined) return { kind: 'miss', words: mediaMissLine(item.kind), retry: door.recheck };
  return { kind: 'media', tile: { ...tile, alt: item.caption } };
}

/** ONE SIDE OF A PAIR (2026-10-13), through the same door as a round's tile of
 *  writing. ITS ONLY NAME IS ITS LETTER: the tile's caption, which the piece
 *  speaks as its own name, is "A" or "B", and nothing of the file (no path, no
 *  hash, no id) is handed on to be drawn, titled or spoken. */
function sideMedia(side: AskItem, letter: 'A' | 'B', door: DoorReading & { recheck: () => void }): HeroMedia {
  if (door.state === 'shut') return { kind: 'miss', words: mediaMissLine('text'), retry: door.recheck };
  if (door.state !== 'open' || door.origin === null) return { kind: 'waiting' };
  return { kind: 'media', tile: { ...stageTileFor(side, door), id: letter, alt: letter } };
}

/** The key cap and the tone of each verdict key: a pick wears the tone a pass
 *  does and Neither the tone a fail does, so the screen needs no new colour. */
function verdictKey(word: ReviewVerdict): { cap: string; pass: boolean } {
  if (word === 'Pass') return { cap: 'P', pass: true };
  if (word === 'Fail') return { cap: 'F', pass: false };
  return { cap: PAIR_KEYS[word], pass: word !== 'Neither' };
}



const stripPlaceholder: StripPlaceholder = (state) => (
  <span
    className={state === 'loading' ? css.stripWaiting : css.stripGone}
    data-eval-strip-waiting={state}
    aria-hidden="true"
  />
);

/** A sound has no picture and never will, so its cell draws a sound's mark,
 *  drawn rather than typed, instead of a shimmer that would never end. */
function StripSoundMark() {
  return (
    <svg className={css.stripSound} data-eval-strip-sound="" width="18" height="18" viewBox="0 0 18 18"
      aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 13.5V4l7-1.5V12" />
      <circle cx="5" cy="13.5" r="2" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

/** A live page has no small picture either (15 Oct 2026), so its cell draws a
 *  page's mark, drawn rather than typed: a window with its bar. */
function StripPageMark() {
  return (
    <svg className={css.stripSound} data-eval-strip-page="" width="18" height="18" viewBox="0 0 18 18"
      aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="3.5" width="13" height="11" rx="1.5" />
      <path d="M2.5 6.5h13" />
    </svg>
  );
}

/** A press that must not take the keyboard from the screen. A mouse press on a
 *  button focuses it in some engines, and a focused button would then take
 *  Space for itself rather than the film; the keyboard's own Tab still reaches
 *  every one of these. */
function keepFocus(event: ReactMouseEvent): void {
  event.preventDefault();
}

/** THE WIDTH OF ONE SCROLL BAR HERE, read off a probe, because the app styles
 *  its scroll bars (base.css) and a styled bar takes room in WebKit even where
 *  the system floats its own. A tall sheet opens at the width that is left, so
 *  it never scrolls sideways by the width of the bar. Zero where bars float.
 *  Read once per page: the stylesheet sets the bar, so it does not change. */
let scrollbarRead: number | null = null;
function scrollbarSize(): number {
  if (scrollbarRead !== null) return scrollbarRead;
  if (typeof document === 'undefined' || document.body === null) return 0;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:-10000px;left:-10000px;width:100px;height:100px;overflow:scroll;visibility:hidden';
  document.body.appendChild(probe);
  const size = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  scrollbarRead = Number.isFinite(size) && size > 0 ? size : 0;
  return scrollbarRead;
}

/** A pinch in WebKit, which sends gesture events rather than a wheel with Ctrl. */
interface PinchEvent extends UIEvent {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

/** The four zoom marks, drawn, never typed glyphs. */
function ZoomMark({ which }: { which: 'in' | 'out' | 'fit' | 'actual' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      {which === 'in' && <path d="M3 7h8M7 3v8" />}
      {which === 'out' && <path d="M3 7h8" />}
      {which === 'fit' && <path d="M2 5V2h3M9 2h3v3M12 9v3H9M5 12H2V9" />}
      {which === 'actual' && (
        <>
          <path d="M3.5 4.5 5 3.5v7M9.5 4.5 11 3.5v7" />
          <path d="M7.25 5.6v.01M7.25 8.6v.01" strokeWidth="1.8" />
        </>
      )}
    </svg>
  );
}

/* ---------------- ONE QUESTION IN THE PANEL ---------------- */

function OptionMark({ round, on }: { round: boolean; on: boolean }) {
  return (
    <span className={`${css.mark} ${round ? css.markRound : css.markSquare} ${on ? css.markOn : ''}`} aria-hidden="true">
      {on && <span className={css.markFill} />}
    </span>
  );
}

function PanelQuestion(
  {
    question, answers, readOnly, heading, onPick, onWords,
  }: {
    question: AskQuestion; answers: ReviewAnswers; readOnly: boolean; heading: string | null;
    onPick: (label: string) => void; onWords: (text: string) => void;
  },
) {
  const chosen = new Set(answers.picks[question.id] ?? []);
  const own = answers.words[question.id] ?? '';
  const round = question.kind !== 'multi';
  const pill = isPill(question);
  const otherIsOn = otherOn(question, answers.picks);
  return (
    <div className={css.question} data-eval-question={question.id} data-eval-kind={question.kind}>
      {heading !== null && <p className={`mono ${css.section}`} data-eval-section={heading}>{heading}</p>}
      <p className={css.ask}>{question.text}</p>
      {question.help !== null && <p className={css.help}>{question.help}</p>}
      {question.copy !== null && (
        <div className={css.copy} data-eval-copy="">
          {question.copy.split(/\n{2,}/).map((paragraph, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      )}
      {question.kind === 'text' ? (
        <textarea
          className={css.field}
          rows={question.lines === 'many' ? 2 : 1}
          ref={grow}
          value={own}
          readOnly={readOnly}
          placeholder={question.placeholder ?? (question.lines === 'many' ? 'As much as you like' : 'One line')}
          aria-label={question.text}
          data-eval-text={question.id}
          onChange={(event) => { onWords(event.target.value); grow(event.currentTarget); }}
        />
      ) : pill ? (
        <>
          <div className={css.pill} role="group" aria-label={question.text}>
            {question.options.map((option) => {
              const on = chosen.has(option.label);
              return (
                <button
                  key={option.label}
                  type="button"
                  className={`${css.cell} ${on ? css.cellOn : ''}`}
                  aria-pressed={on}
                  disabled={readOnly}
                  data-eval-option={option.label}
                  data-eval-for={question.id}
                  onClick={() => onPick(option.label)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {question.kind === 'scale' && (question.low !== null || question.high !== null) && (
            <div className={css.ends}><span>{question.low ?? ''}</span><span>{question.high ?? ''}</span></div>
          )}
        </>
      ) : (
        <div className={css.rows} role={round ? 'radiogroup' : 'group'} aria-label={question.text}>
          {question.options.map((option) => {
            const on = chosen.has(option.label);
            return (
              <button
                key={option.label}
                type="button"
                className={`${css.row} ${on ? css.rowOn : ''}`}
                role={round ? 'radio' : 'checkbox'}
                aria-checked={on}
                disabled={readOnly}
                data-eval-option={option.label}
                data-eval-for={question.id}
                onClick={() => onPick(option.label)}
              >
                <OptionMark round={round} on={on} />
                <span className={css.rowText}>
                  <span className={css.rowLabel}>{option.label}</span>
                  {option.gloss !== null && <span className={css.gloss}>{option.gloss}</span>}
                </span>
                {option.recommended === true && (
                  <span className={css.recommend} data-eval-recommend={option.label}>{EVAL_WORDS.recommend}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {question.kind !== 'text' && question.other && (
        <div className={css.rows}>
          <button
            type="button"
            className={`${css.row} ${otherIsOn ? css.rowOn : ''}`}
            role={round ? 'radio' : 'checkbox'}
            aria-checked={otherIsOn}
            disabled={readOnly}
            data-eval-option={EVAL_WORDS.other}
            data-eval-for={question.id}
            onClick={() => onPick(OTHER)}
          >
            <OptionMark round={round} on={otherIsOn} />
            <span className={css.rowText}><span className={css.rowLabel}>{EVAL_WORDS.other}</span></span>
          </button>
          {otherIsOn && (
            <textarea
              className={css.field}
              rows={1}
              ref={grow}
              value={own}
              readOnly={readOnly}
              placeholder={question.placeholder ?? EVAL_WORDS.ownWords}
              aria-label={`${EVAL_WORDS.other}: ${question.text}`}
              data-eval-other={question.id}
              onChange={(event) => { onWords(event.target.value); grow(event.currentTarget); }}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The note's own words, as paragraphs and lists, in the panel's head. */
function NoteBody({ text }: { text: string }) {
  const blocks = text.trim() === '' ? [] : text.trim().split(/\n{2,}/);
  if (blocks.length === 0) return null;
  return (
    <div className={css.noteBody} data-eval-body="">
      {blocks.map((block, index) => {
        const lines = block.split('\n');
        if (lines.every((line) => /^\s*[-*] /.test(line))) {
          return (
            // eslint-disable-next-line react/no-array-index-key
            <ul key={index}>{lines.map((line, at) => <li key={at}>{line.replace(/^\s*[-*] /, '')}</li>)}</ul>
          );
        }
        // eslint-disable-next-line react/no-array-index-key
        return <p key={index}>{lines.join(' ')}</p>;
      })}
    </div>
  );
}

/* ---------------- THE SCREEN ---------------- */

type Mode = 'open' | 'answered' | 'sent';

/** How long a sent eval stays on screen before it closes itself. */
export const EVAL_AUTO_CLOSE_MS = 1500;

/** How long his press counts after he made it: long enough for a redraw or the listing's sweep, short enough that a later reopen reads as answered. */
export const PRESS_HOLD_MS = 30_000;



interface Press {
  attemptId: string;
  /** The summary line he saw under "Sent." when he pressed. */
  summary: string;
  /** When he pressed (Date.now()): the press counts only within PRESS_HOLD_MS of it. */
  at: number;
}
const presses = new Map<string, Press>();
function pressKey(target: Pick<ReplyTarget, 'host' | 'lane' | 'note'>): string {
  return `${target.host}\u0000${target.lane}\u0000${target.note}`;
}

/* ---------------- THE HERO'S BOX FOR A ROOM ---------------- */

/** What the hero's box is made from, besides the room it is given. */
interface HeroHow {
  showsPicture: boolean;
  own: Size | null;
  zoom: number | null;
  bar: number;
  ratio: number;
  /** A PAIR TAKES THE WHOLE ROOM (2026-10-13): two columns of writing have no
   *  shape of their own to keep, so the hero is as wide and as tall as the
   *  stage leaves, and each column scrolls inside it. */
  fill: boolean;
  

  pageCap: Size | null;
  /** TRUE SIZE, NEVER STRETCHED (his 12 Oct pick, "Do only true size pictures"): the most a picture opens at, in its
   *  own pixels per point, which is one over his screen's pixel ratio. A picture smaller than the room opens at his
   *  screen's own pixels rather than blown up to fill it. */
  cap: number;
}

/** THE HERO'S BOX FOR A ROOM: a picture's own layout where it has one, else the
 *  largest box the room holds at the aspect. One function for the draw and for
 *  the measure, so the measure solves for exactly the column the draw gives. */
function heroFit(room: Size | null, how: HeroHow): { picture: PictureLayout | null; fit: Size | null } {
  if (room === null) return { picture: null, fit: null };
  if (how.fill) return { picture: null, fit: { width: Math.floor(room.width), height: Math.floor(room.height) } };
  const picture = how.showsPicture && how.own !== null ? pictureLayout(room, how.own, how.zoom, how.bar, how.cap) : null;
  const fit = picture !== null ? picture.box : fitHero(room, how.ratio);
  if (fit === null || how.pageCap === null || fit.width <= how.pageCap.width) return { picture, fit };
  return { picture, fit: { width: how.pageCap.width, height: how.pageCap.height } };
}

/** THE HERO'S COLUMN, in pixels: the verdict bar, the reason field and the
 *  strip stand in it, at least 600 wide, so Pass and Fail stay against a narrow
 *  portrait film rather than at the far edge of the stage. Null with no box. */
function columnPx(fit: Size | null): number | null {
  return fit === null ? null : Math.max(fit.width, 600);
}

/** The column as the style draws it; empty is no column, the stage's width. */
function columnWidth(px: number | null): string {
  return px === null ? '' : `min(100%, ${px}px)`;
}

/** THE BOXES A MEASURING STANDS IN: the screen's, which the tab sets and the
 *  hero never moves, and the stage's width; on a wide screen the stage's height
 *  too, which the screen sets. A narrow stage's height follows the hero. */
function heroBox(stage: HTMLElement, narrow: boolean): string {
  const screen = stage.parentElement;
  const outer = screen === null ? '' : `${screen.offsetWidth}x${screen.offsetHeight}`;
  return `${outer} ${stage.offsetWidth}${narrow ? '' : `x${stage.offsetHeight}`}`;
}

/** The stage's children that are not the hero's own area. */
function belowHero(stage: HTMLElement, area: HTMLElement | null): HTMLElement[] {
  return Array.from(stage.children).filter((child) => child !== area) as HTMLElement[];
}

/** How many columns one measuring may read while it solves for its own. Two
 *  find any fixed point; past them it is a cycle, and the least room is taken. */
const HERO_SOLVE_READS = 4;

function EvalScreenBody({ form, body, target, sentReply, onClose }: EvalScreenProps) {
  const scope = useReplyScopeIfMounted();
  if (scope === null) throw new Error('The eval screen needs its reply scope');
  const tip = useTip();
  const namer = useLaneNames();
  /* The lane by the name the rail draws, never its address (lib/laneWords; the lead's ruling R3, 17 Oct 2026). */
  const projects = useStore((s) => s.projects);
  const laneWords = laneWordsFor(namer, projects, target.lane, target.host);
  const items = useMemo(() => reviewItems(form), [form]);
  const decisions = useMemo(() => decisionQuestions(form), [form]);
  /* THE REPLY ON FILE: the listing's, once its sweep has brought it back, else the one his own landed answer to this
   * note left (lib/replyRetry `landedReplyFile`), so an eval opened again before that sweep reads as answered. */
  const subscribeLanded = useCallback(
    (listener: () => void) => subscribeReplyAttempt(target, listener),
    [target.host, target.lane, target.note],
  );
  const readLanded = useCallback(() => landedReplyFile(target), [target.host, target.lane, target.note]);
  const landedFile = useSyncExternalStore(subscribeLanded, readLanded, readLanded);
  const onFile = sentReply ?? landedFile ?? undefined;
  const sent = useMemo(() => (onFile === undefined ? null : readSentAnswers(form, onFile)), [form, onFile]);

  /* A NOTE HE ANSWERED OPENS ON WHAT HE SENT, read only. Otherwise his half
   * finished answers live in the note's memory, so a closed tab opens where he
   * left it. */
  const [answers, setAnswers] = useState<ReviewAnswers>(() => {
    if (sent !== null) return { picks: sent.picks, words: sent.words, marks: sent.marks };
    const held = recallAsk(target);
    const touched = held !== null && (Object.keys(held.marks).length > 0 || Object.keys(held.words).length > 0
      || Object.keys(held.picks).length > 0);
    if (touched) return { picks: held.picks, words: held.words, marks: held.marks };
    return { picks: initialPicks(form), words: {}, marks: {} };
  });
  useEffect(() => {
    rememberAsk(target, { picks: answers.picks, words: answers.words, marks: answers.marks });
  }, [target.host, target.lane, target.note, target.generation, answers]);

  /* THE TILE IN FRONT, KEPT BY THE NOTE (lib/notePlace; the folding inbox, 13 Nov 2026): it opens where he left it. */
  const [at, setAt] = useKeptTile(target, () => 0, items.length);
  const current = items[Math.min(at, Math.max(0, items.length - 1))];
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [unlocked, setUnlocked] = useState(false);
  const [sentNow, setSentNow] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const [wantNote, setWantNote] = useState(false);
  

  const [noteFocused, setNoteFocused] = useState(false);

  

  const pageWords = usePageWords(target);
  const replyAnswers = useMemo(
    () => ({ ...answers, marks: marksWithPageWords(form, answers.marks, pageWords) }),
    [form, answers, pageWords],
  );
  const text = composeAskReply(form, replyAnswers.picks, replyAnswers.words, false, replyAnswers.marks);
  const sentText = sent === null ? null : sentLines(form, sent);
  const uploaded = scope.attachments.some((item) => item.state === 'uploaded');
  const attempt = scope.attemptState;
  /* HIS PRESS, made on this screen or on any drawing of this note before it (`presses` above), while the attempt it
   * began is still the note's latest and no close has run for it. */
  const attemptId = replyAttemptSnapshot(target).attemptId;
  const kept = presses.get(pressKey(target));
  const pressed = kept !== undefined && kept.attemptId === attemptId && Date.now() - kept.at <= PRESS_HOLD_MS ? kept : null;
  const ownSend = sentNow !== null || pressed !== null;
  /* SENT is this press, in flight or landed; a tab opened again after the
   * reply is on file reads as ANSWERED, which is the same words with the time.
   * A press still being filed never reads as an old answer either. A LANDED
   * ATTEMPT IS SENT ONLY FOR HIS OWN PRESS (J5, 16 Oct 2026): a screen with no
   * press of its own read a landed attempt with no reply on file as a fresh
   * send, and closed the eval he had just opened again. */
  const inFlight = attempt === 'queued' || attempt === 'delivering';
  const landed = attempt === 'delivered';
  const mode: Mode = inFlight || (landed && ownSend)
    ? 'sent'
    : sent !== null && !unlocked && attempt !== 'failed' && !(ownSend && attempt === 'submitting') ? 'answered' : 'open';
  const sentSummary = sentNow ?? pressed?.summary ?? null;
  const readOnly = mode !== 'open' || scope.sending;
  const unchanged = sentText !== null && text === sentText && scope.draft.trim() === '' && !uploaded;
  const empty = text === '' && scope.draft.trim() === '' && !uploaded;
  const canSend = mode === 'open' && !empty && !unchanged && !scope.sending && !scope.uploading && !scope.picking;
  const summary = sendSummary(form, replyAnswers);
  const heldBecause = mode === 'open' ? sendHeldBecause({
    hasWords: !empty, unchanged, sending: scope.sending, uploading: scope.uploading, picking: scope.picking,
  }) : null;
  const left = mode === 'open' ? leftElsewhere(form, answers, current) : null;

  

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pressAt = useRef(pressKey(target));
  pressAt.current = pressKey(target);
  const autoClose = mode === 'sent' && (attempt === 'delivered' || attempt === 'queued');
  useEffect(() => {
    if (!autoClose) return undefined;
    const timer = window.setTimeout(() => {
      presses.delete(pressAt.current);
      closeRef.current?.();
    }, EVAL_AUTO_CLOSE_MS);
    return () => { window.clearTimeout(timer); };
  }, [autoClose]);
   
  useEvalKeyOwner(rootRef);

  /* THE SCREEN TAKES THE KEYBOARD WHEN THE TAB OPENS, so P, F and the arrows
   * work from the first moment without a click. */
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!wantNote) return;
    const field = noteRef.current;
    if (field !== null) {
      field.focus();
      /* The caret stands at the end of the words, so a judged item's note is edited from its end. */
      const end = field.value.length;
      try { field.setSelectionRange(end, end); } catch { /* a field that cannot hold a caret keeps focus only */ }
    }
    setWantNote(false);
  }, [wantNote]);

  const send = useCallback(() => {
    if (!canSend) return;
    setSentNow(summary);
    /* The page words this reply carries become the items' own notes now, so they go once and stay his on screen. */
    const carried = takePageWords(target);
    if (Object.keys(carried).length > 0) {
      setAnswers((was) => ({ ...was, marks: marksWithPageWords(form, was.marks, carried) }));
    }
    /* The scope begins the reply's attempt in this same call, so the attempt that is new after it is this press's. */
    const before = replyAttemptSnapshot(target).attemptId;
    noteEvalSend(target.host, target.lane, text, reviewTally(form, replyAnswers), 'eval');
    scope.send(text);
    const begun = replyAttemptSnapshot(target).attemptId;
    if (begun !== null && begun !== before) presses.set(pressKey(target), { attemptId: begun, summary, at: Date.now() });
  }, [canSend, scope, summary, text, target, form]);

  

  const caretTo = (to: ReviewItem | undefined): void => {
    if (to !== undefined && to.pair === null) {
      setWantNote(true);
      return;
    }
    setNoteFocused(false);
    rootRef.current?.focus({ preventScroll: true });
  };

  const judge = (item: ReviewItem, word: ReviewVerdict, how: { fromNote?: boolean } = {}): void => {
    if (readOnly) return;
    const held = verdictOf(item, answers);
    /* A CHORD FROM THE NOTE SETS THE MARK and never takes back one the item already holds (15 Oct 2026). */
    const next = held === word && how.fromNote !== true ? null : word;
    const after = withVerdict(item, answers, next);
    /* A mark that does not move him, or one taken back, leaves N meaning the item he is on. */
    justJudged.current = null;
    setAnswers(after);
    

    if (next === 'Neither') {
      setNoteOpen((was) => ({ ...was, [item.key]: true }));
      setWantNote(true);
      return;
    }
    if (next === 'Pass' || next === 'Fail' || next === 'A' || next === 'B') {
      const index = items.indexOf(item);
      const onward = nextUnjudged(items, index, after);
      if (onward !== null) {
        const to = items[onward];
        if (to !== undefined) justJudged.current = { key: item.key, movedTo: to.key };
        setAt(onward);
        if (how.fromNote === true) caretTo(to);
      }
    }
  };

  /* THE ITEM JUST JUDGED, while he is still on the item the mark moved him to. N and the Add a note
   * control then mean that item; once he steps anywhere else they mean the shown one. */
  const justJudged = useRef<{ key: string; movedTo: string } | null>(null);
  /* The item whose note he went back to write: it is shown without its sound starting again. */
  const silentKey = useRef<string | null>(null);

  const openNote = (item: ReviewItem): void => {
    if (readOnly) return;
    const back = justJudged.current;
    justJudged.current = null;
    if (item.pair === null && back !== null && back.movedTo === item.key) {
      const index = items.findIndex((one) => one.key === back.key);
      if (index >= 0) {
        /* Going back to write must not start its sound again. */
        silentKey.current = back.key;
        setAt(index);
        setWantNote(true);
        return;
      }
    }
    /* A single item's note is always drawn (15 Oct 2026), so N only brings the caret; a pair's opens. */
    if (item.pair !== null) setNoteOpen((was) => ({ ...was, [item.key]: true }));
    setWantNote(true);
  };

  const step = (by: -1 | 1, fromNote = false): void => {
    setAt((was) => stepIndex(was, by, items.length));
    /* Arrows from an empty note keep the caret in the note of the item stepped to (15 Oct 2026). */
    if (fromNote) caretTo(items[stepIndex(at, by, items.length)]);
  };

  const heroRef = useRef<HTMLDivElement>(null);
  /* THE FILM ON THE STAGE, for its own bar under it (components/stage/FilmBar, ask 644bc9). */
  const [heroPlayer, setHeroPlayer] = useState<HTMLMediaElement | null>(null);
  /* SPACE PLAYS AND PAUSES WHAT IS ON THE STAGE, a film or a sound (2026-09-30:
   * it looked only for a film, so Space on a sound did nothing). */
  const togglePlay = (): void => {
    const player = heroRef.current?.querySelector<HTMLMediaElement>('video, audio');
    if (player === null || player === undefined) return;
    if (player.paused) pressPlay(player);
    else player.pause?.();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? '';
    const inField = tag === 'TEXTAREA' || tag === 'INPUT' || target?.isContentEditable === true;
    /* The note's own keys (15 Oct 2026) belong to the shown single item's note and no other field. */
    const inNote = inField && current !== undefined && current.pair === null && target === noteRef.current;
    const action = evalKey(
      event, inField, current !== undefined && current.pair !== null,
      inNote && current !== undefined ? (noteOf(current, answers) === '' ? 'empty' : 'words') : null,
    );
    if (action === null) return;
    if (action.kind === 'leaveField') {
      event.preventDefault();
      event.stopPropagation();
      if (current !== undefined && target === noteRef.current && noteOf(current, answers) === '') {
        setNoteOpen((was) => ({ ...was, [current.key]: false }));
      }
      target?.blur();
      rootRef.current?.focus({ preventScroll: true });
      return;
    }
    if (action.kind === 'send') {
      event.preventDefault();
      event.stopPropagation();
      send();
      return;
    }
    /* A BUTTON, OR THE FILM OR SOUND UNDER THE CARET, KEEPS ITS OWN SPACE. */
    if (action.kind === 'play' && (tag === 'BUTTON' || tag === 'VIDEO' || tag === 'AUDIO' || tag === 'A')) return;
    /* THE PICTURE'S OWN KEYS act on a picture only, so a film keeps every key
     * it had; and Up or Down on a picture with nowhere to scroll keeps its own
     * default, which is the screen scrolling where the screen scrolls. */
    if (action.kind === 'zoom' || action.kind === 'scroll') {
      if (!showsPicture) return;
      if (action.kind === 'scroll' && !scrollPicture(action.by)) return;
      if (action.kind === 'zoom') zoomKey(action.zoom);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (current === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'step') step(action.step, inNote);
    else if (action.kind === 'verdict') judge(current, action.verdict, { fromNote: inNote });
    else if (action.kind === 'note') openNote(current);
    else if (action.kind === 'play') togglePlay();
  };

  /* ---- the media door, the single pictures, and the prefetch ---- */
  const door = useMediaDoor();
  const singles = useSinglePictures(items, target.host, door);
  const preloadKey = ((): string => {
    if (door.state !== 'open' || door.origin === null || items.length === 0) return '';
    const from = Math.min(at, items.length - 1);
    const steps: PreloadStep[] = [];
    for (const item of [...items.slice(from), ...items.slice(0, from)]) {
      if (item.item === null) continue;
      const address = stageTileFor(item.item, door).src;
      if (address === undefined) continue;
      if (item.kind === 'video') steps.push({ kind: 'film', address });
      /* A SOUND IS FETCHED AHEAD LIKE A FILM, into the cache the stage plays
       * it from, and never played by the fetch (2026-09-30). */
      else if (item.kind === 'audio') steps.push({ kind: 'sound', address });
      else if (item.kind === 'image') steps.push({ kind: 'picture', address });
      /* A PIECE OF WRITING AND A LIVE PAGE make no step: the piece is read by
       * its own block, and the page by its own frame, live (15 Oct 2026). */
    }
    return steps.map((s) => `${s.kind} ${s.address}`).join('\n');
  })();
  useEffect(() => {
    if (preloadKey === '') return undefined;
    return preloadInOrder(preloadKey.split('\n').map((line) => {
      const space = line.indexOf(' ');
      return { kind: line.slice(0, space) as PreloadStep['kind'], address: line.slice(space + 1) };
    }));
  }, [preloadKey]);

  /* ---- the hero's size: THE ROOM THE STAGE LEAVES once the verdict bar, the
   * reason field and the strip are paid for, measured in the real layout. The
   * hero is then exactly that big at its aspect, and the stage centres the whole
   * group, so Pass and Fail always stand directly under the item they judge and
   * the spare height (if any) sits above and below the group, never between. */
  const stageRef = useRef<HTMLElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);
  

  const areaNow = useRef(area);
  areaNow.current = area;
  /* What the last measuring stood in and read: the boxes, the send bar on a narrow screen, and the
   * height of everything under the hero at the column its answer gives. */
  const heroRead = useRef<{ box: string; narrow: boolean; bar: number | null; heights: Map<Element, number> }>({
    box: '', narrow: false, bar: null, heights: new Map(),
  });
  /* What the hero's box is made from besides the room, as the last draw had it. */
  const heroHow = useRef<HeroHow>({
    showsPicture: false, own: null, zoom: null, bar: 0, ratio: 16 / 9, fill: false, cap: 1, pageCap: null,
  });
  const watchRef = useRef<ResizeObserver | null>(null);
  const watched = useRef<HTMLElement[]>([]);
  /* A picture's own size once its file has loaded, which is the truth where the
   * note gave no numbers or the wrong ones. */
  const [loaded, setLoaded] = useState<Record<string, Size>>({});
  /* A room the observer measured in a pass of boxes inside the screen, waiting for the next frame
   * (the write below), and what drops it. */
  const heldRoom = useRef<{ frame: number; next: Size } | null>(null);
  const dropHeldRoom = useCallback(() => {
    const held = heldRoom.current;
    if (held === null) return;
    heldRoom.current = null;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(held.frame);
  }, []);
  /* `draw` is the measure after a draw; `paint` the observer's, in a pass that holds the screen's
   * box; `frame` the observer's, in a pass of boxes inside the screen only. */
  const measure = useCallback((before: 'draw' | 'paint' | 'frame') => {
    const stage = stageRef.current;
    if (stage === null || typeof getComputedStyle !== 'function') return;
    const style = getComputedStyle(stage);
    const px = (value: string): number => Number.parseFloat(value) || 0;
    const inner = stage.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
    let width = inner;
    const others = belowHero(stage, areaRef.current);
    const columned = others.filter((child) => child.hasAttribute('data-eval-column'));
    const gaps = px(style.rowGap) * others.length;
    /* NARROW, the screen is one column that scrolls with Send sticky at its
     * foot, so the stage has no height of its own: the room is what the screen
     * shows less the sticky bar, so at rest the film, Pass and Fail all stand
     * above Send and none of them is behind it. */
    const screenBox = stage.parentElement;
    const screenStyle = screenBox === null ? null : getComputedStyle(screenBox);
    const narrow = screenBox !== null && screenStyle !== null && screenStyle.display === 'block';
    let space: number;
    let floor = Number.NEGATIVE_INFINITY;
    let sendBar: number | null = null;
    if (narrow) {
      /* THE WIDTH WITH THE SCREEN'S SCROLL BAR ALWAYS PAID FOR. The screen
       * keeps the bar's room (the stylesheet's scrollbar-gutter); where an
       * engine does not, the room still counts as spent, so the width never
       * turns on whether the bar shows. Otherwise a film that just fills the
       * screen loses the bar, grows, needs it again, and the measure chases it
       * until the screen falls over (measured at 720 wide, 29 Sep). */
      const gutter = scrollbarSize();
      if (gutter > 0) {
        const paid = Math.max(0, screenBox.offsetWidth - screenBox.clientWidth
          - px(screenStyle.borderLeftWidth) - px(screenStyle.borderRightWidth));
        width -= Math.max(0, gutter - paid);
      }
      sendBar = screenBox.querySelector<HTMLElement>('[data-eval-send-bar]')?.offsetHeight ?? 0;
      space = screenBox.clientHeight - sendBar - px(style.paddingTop) - px(style.paddingBottom);
      floor = 160;
    } else {
      space = stage.clientHeight - px(style.paddingTop) - px(style.paddingBottom);
    }
    const box = heroBox(stage, narrow);
    const how = heroHow.current;
    /* THE REASON'S HEIGHT IS A PIXEL THE DRAW WRITES (Opus sign off, 4 Oct). Its field is grown by
     * grow() at the column the last draw gave it (the field's ref, below), so at any other column it
     * would read the same height and the solve could not see it wrap. Under a 4:5 picture near the
     * tall sheet line that was a loop: the full column gave the reason one line and room enough for
     * the fitted picture, whose column of 600 gave it two lines and too little room, which read as a
     * tall sheet and gave the full column back, every frame. So each reading grows the field at the
     * column it reads, exactly as the next draw will, and the solve puts back the height and the
     * scroll the draw left. */
    const fields = columned.flatMap((child) => Array.from(child.querySelectorAll('textarea')));
    const grown = fields.map((field) => ({ height: field.style.height, scroll: field.scrollTop }));
    /* THE SOLVE: the room read at a column, for each column it reads at once. */
    const reads = new Map<number, { room: Size; heights: number[] }>();
    const across = (column: number | null): number => (column === null ? inner : Math.min(inner, column));
    const readAt = (column: number | null): { room: Size; heights: number[] } => {
      const key = across(column);
      const held = reads.get(key);
      if (held !== undefined) return held;
      /* No column is the stage's whole width, whatever the draw set beside the width. */
      const css = column === null ? '100%' : columnWidth(column);
      for (const child of columned) child.style.width = css;
      for (const field of fields) grow(field);
      const heights = others.map((child) => child.offsetHeight);
      const used = heights.reduce((sum, height) => sum + height, 0) + gaps;
      const read = { room: { width: Math.floor(width), height: Math.floor(Math.max(floor, space - used)) }, heights };
      reads.set(key, read);
      return read;
    };
    const drawn = columned.map((child) => child.style.width);
    let next: Size;
    let heights: number[];
    let stays = false;
    try {
      let column: number | null = null;
      let read = readAt(column);
      const tried = [across(column)];
      for (;;) {
        const want = columnPx(heroFit(read.room, how).fit);
        const seen = tried.indexOf(across(want));
        if (seen === tried.length - 1) { stays = true; break; }
        if (seen >= 0 || tried.length >= HERO_SOLVE_READS) break;
        column = want;
        read = readAt(column);
        tried.push(across(column));
      }
      next = read.room;
      if (!stays) {
        /* NO ROOM STAYS PUT: the least room it read, and the heights at the column that room gives,
         * which leave it at least that much, so the group never runs past the screen. */
        const least = Math.min(...Array.from(reads.values(), (one) => one.room.height));
        const given = readAt(columnPx(heroFit({ width: next.width, height: least }, how).fit));
        next = { width: next.width, height: Math.min(least, given.room.height) };
        noteBoot('eval-pane', `hero-measure-oscillation settled on ${next.width}x${next.height} in one measure`);
      }
      /* What it records is what the draw of its answer will show: the heights at that room's column. */
      heights = readAt(columnPx(heroFit(next, how).fit)).heights;
    } finally {
      columned.forEach((child, index) => { child.style.width = drawn[index] ?? ''; });
      fields.forEach((field, index) => {
        field.style.height = grown[index]?.height ?? '';
        field.scrollTop = grown[index]?.scroll ?? 0;
      });
    }
    heroRead.current = {
      box, narrow, bar: sendBar, heights: new Map(others.map((child, index) => [child, heights[index] ?? 0])),
    };
    const was = areaNow.current;
    if (was !== null && was.width === next.width && was.height === next.height) return;
    areaNow.current = next;
    

    if (before === 'frame' && typeof requestAnimationFrame === 'function') {
      const waiting = heldRoom.current;
      if (waiting !== null) { waiting.next = next; return; }
      const held: { frame: number; next: Size } = { frame: 0, next };
      heldRoom.current = held;
      held.frame = requestAnimationFrame(() => {
        if (heldRoom.current !== held) return;
        heldRoom.current = null;
        if (stageRef.current === null) return;
        flushSync(() => { setArea(held.next); });
      });
      return;
    }
    dropHeldRoom();
    /* A MEASURE AFTER THE LAYOUT, from the observer, in a pass that holds the screen's own box (a
     * window drag or a pane split), lands before the paint, so the drag is answered in the frame it
     * moved: everything the room changes is inside that box, so deeper than the pass, and nothing is
     * held over. */
    if (before === 'paint') flushSync(() => { setArea(next); });
    else setArea(next);
  }, [dropHeldRoom]);
  /* ONE OBSERVER FOR THE SCREEN'S LIFE: the screen's box, the stage, the send bar, and (below)
   * everything under the hero. It measures only where one of them moved from what was read. */
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (typeof ResizeObserver !== 'function' || stage === null) return undefined;
    const watch = new ResizeObserver((entries) => {
      const read = heroRead.current;
      const moved = entries.some(({ target }) => {
        if (!target.isConnected) return false;
        if (target === stage || target === stage.parentElement) return heroBox(stage, read.narrow) !== read.box;
        if (target.hasAttribute('data-eval-send-bar')) return read.bar !== null && (target as HTMLElement).offsetHeight !== read.bar;
        const height = read.heights.get(target);
        return height === undefined || (target as HTMLElement).offsetHeight !== height;
      });
      /* THE SCREEN'S OWN BOX IN THIS PASS means the pass is no deeper than it, and everything the
       * room changes is inside it, so the room is written now; otherwise on the next frame. */
      if (moved) measure(entries.some(({ target }) => target === stage.parentElement) ? 'paint' : 'frame');
    });
    watchRef.current = watch;
    watch.observe(stage, { box: 'border-box' });
    const screenBox = stage.parentElement;
    if (screenBox !== null) {
      watch.observe(screenBox, { box: 'border-box' });
      const bar = screenBox.querySelector('[data-eval-send-bar]');
      if (bar !== null) watch.observe(bar, { box: 'border-box' });
    }
    return () => {
      watch.disconnect();
      dropHeldRoom();
      watchRef.current = null;
      watched.current = [];
    };
  }, [measure, dropHeldRoom]);
  /* AFTER EACH DRAW, WITHOUT READING THE LAYOUT: what stands under the hero is the same elements,
   * or the measure runs (and the first draw always measures). */
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return;
    const now = belowHero(stage, areaRef.current);
    const was = watched.current;
    if (heroRead.current.box !== '' && now.length === was.length && now.every((child, index) => child === was[index])) return;
    const watch = watchRef.current;
    if (watch !== null) {
      for (const child of was) if (!now.includes(child)) watch.unobserve(child);
      for (const child of now) if (!was.includes(child)) watch.observe(child, { box: 'border-box' });
    }
    watched.current = now;
    measure('draw');
  });
  const media = current === undefined
    ? null
    : heroMedia(current, door, singles.load(current.key), () => singles.retry(current.key));

  

  const shownKey = current?.key ?? '';
  const heroOn = media !== null;
  const shownIsPair = current !== undefined && current.pair !== null;
  /* Stepping anywhere but where the mark moved him ends "the item just judged": N then means the shown one. */
  useEffect(() => {
    if (justJudged.current !== null && justJudged.current.movedTo !== shownKey) justJudged.current = null;
  }, [shownKey]);
  useEffect(() => {
    const hero = heroRef.current;
    if (shownKey === '' || shownIsPair || !heroOn || hero === null) return undefined;
    if (silentKey.current === shownKey) { silentKey.current = null; return undefined; }
    const started = new Set<HTMLMediaElement>();
    const begin = (): boolean => {
      const players = Array.from(hero.querySelectorAll<HTMLMediaElement>('video, audio'));
      if (players.length === 0) return false;
      for (const player of players.slice(0, 1)) {
        started.add(player);
        try {
          const result = player.play?.() as Promise<void> | undefined;
          if (result !== undefined && typeof result.catch === 'function') result.catch(() => undefined);
        } catch {
          /* a refused play leaves the play button as it is */
        }
      }
      return true;
    };
    let watcher: MutationObserver | null = null;
    if (!begin() && typeof MutationObserver !== 'undefined') {
      watcher = new MutationObserver(() => { if (begin()) { watcher?.disconnect(); watcher = null; } });
      watcher.observe(hero, { childList: true, subtree: true });
    }
    return () => {
      watcher?.disconnect();
      for (const player of started) { try { player.pause?.(); } catch { /* nothing to stop */ } }
      for (const player of Array.from(hero.querySelectorAll<HTMLMediaElement>('video, audio'))) {
        try { player.pause?.(); } catch { /* nothing to stop */ }
      }
    };
  }, [shownKey, shownIsPair, heroOn]);


  /* ---- THE PICTURE VIEWER (2026-09-29): a picture sits on a plane that scrolls
   * inside the hero, so a tall sheet opens at the stage's width and scrolls, and
   * a zoomed picture pans. The arithmetic is lib/evalReview's; this reads the
   * pointer and the scroll. A film keeps its tile exactly as it was. ---- */
  const showsPicture = current !== undefined && current.kind === 'image' && media !== null && media.kind === 'media';
  const own = current === undefined ? null : pictureSize(current, loaded[current.key]);
  const ratio = current === undefined ? 16 / 9 : own !== null ? own.width / own.height : itemRatio(current);
  /* THE ZOOM BELONGS TO ONE VISIT TO ONE ITEM: held with the item's key and put
   * back the moment the item changes, in the draw itself rather than an effect
   * that would race it, so every item opens where it should, even one he comes
   * back to. The hero is keyed by the item, so its scroll starts at the top. */
  const [view, setView] = useState<{ key: string; zoom: number | null }>({ key: current?.key ?? '', zoom: null });
  if (view.key !== (current?.key ?? '')) setView({ key: current?.key ?? '', zoom: null });
  const zoom = current !== undefined && view.key === current.key ? view.zoom : null;
  const bar = scrollbarSize();
  /* The measure solves for the column this draw gives, so it reads what the draw reads. */
  const pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const how: HeroHow = {
    showsPicture, own, zoom, bar, ratio, fill: current !== undefined && current.pair !== null, cap: 1 / pixelRatio,
    pageCap: current !== undefined && current.kind === 'page' && current.item !== null
      ? (({ w, h }) => ({ width: w, height: h }))(pageSize(current.item))
      : null,
  };
  heroHow.current = how;
  const { picture, fit } = heroFit(area, how);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<PictureLayout | null>(null);
  /* A ZOOM ASKED FOR AND NOT YET DRAWN: the picture's point to keep in place,
   * and where, so a pinch's run of events zooms about one point. */
  const pending = useRef<
    | { key: string; kind: 'keep'; point: { x: number; y: number }; at: { clientX: number; clientY: number } | null; scale: number }
    | { key: string; kind: 'top' }
    | null
  >(null);
  const pinch = useRef<{ base: number } | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const [panning, setPanning] = useState(false);

  /* The scale drawn now, or the one a zoom in flight asked for. */
  const liveScale = (): number | null => {
    const want = pending.current;
    if (want !== null && want.kind === 'keep' && want.key === current?.key) return want.scale;
    return layoutRef.current?.scale ?? zoom;
  };

  const zoomTo = (next: number | null, at?: { clientX: number; clientY: number }): void => {
    if (current === undefined || !showsPicture) return;
    const key = current.key;
    if (next === null) {
      pending.current = { key, kind: 'top' };
      setView({ key, zoom: null });
      return;
    }
    const was = liveScale();
    if (was !== null && Math.abs(next - was) < 1e-4) return;
    const el = viewportRef.current;
    const lay = layoutRef.current;
    /* NOTHING TO ZOOM until the picture and the room can both be measured. */
    if (el === null || lay === null) return;
    const held = pending.current;
    let point: { x: number; y: number };
    if (held !== null && held.kind === 'keep' && held.key === key) {
      point = held.point;
    } else {
      const box = el.getBoundingClientRect();
      const place = at === undefined
        ? { x: lay.client.width / 2, y: lay.client.height / 2 }
        : { x: at.clientX - box.left, y: at.clientY - box.top };
      point = pictureAt(lay, { left: el.scrollLeft, top: el.scrollTop }, place);
    }
    pending.current = { key, kind: 'keep', point, at: at ?? null, scale: next };
    setView({ key, zoom: next });
  };

  const zoomKey = (which: 'in' | 'out' | 'fit' | 'actual'): void => {
    if (which === 'fit') { zoomTo(null); return; }
    if (which === 'actual') { zoomTo(1); return; }
    const now = liveScale();
    if (now === null) return;
    zoomTo(zoomStep(now, which === 'in' ? 1 : -1));
  };

  /** Up and Down: true when the picture scrolled, false when it has nowhere to go. */
  const scrollPicture = (by: -1 | 1): boolean => {
    const el = viewportRef.current;
    const lay = layoutRef.current;
    if (el === null || lay === null || !lay.down) return false;
    el.scrollTop += by * arrowScroll(lay.client.height);
    return true;
  };

  /* AFTER EVERY DRAW, the scroll a zoom asked for: the kept point back under the
   * pointer (or the middle), or the top when 0 put the picture back. */
  useLayoutEffect(() => {
    layoutRef.current = picture;
    const want = pending.current;
    if (want === null) return;
    pending.current = null;
    const el = viewportRef.current;
    if (el === null || picture === null || want.key !== current?.key) return;
    if (want.kind === 'top') {
      el.scrollTop = 0;
      el.scrollLeft = 0;
      return;
    }
    const box = el.getBoundingClientRect();
    const place = want.at === null
      ? { x: picture.client.width / 2, y: picture.client.height / 2 }
      : { x: want.at.clientX - box.left, y: want.at.clientY - box.top };
    const to = scrollKeeping(picture, want.point, place);
    el.scrollLeft = to.left;
    el.scrollTop = to.top;
  });

  /* CTRL OR CMD WITH THE WHEEL, AND A PINCH, ZOOM ABOUT THE POINTER. A plain
   * wheel is left alone, so it scrolls a tall sheet natively. These are native
   * listeners because React's wheel is passive and cannot keep the page itself
   * from zooming; WebKit's pinch arrives as gesture events, Chromium's as a
   * wheel with Ctrl held, and a gesture in flight owns the pinch. */
  const zoomTools = useRef({ zoomTo, liveScale });
  zoomTools.current = { zoomTo, liveScale };
  const viewerKey = showsPicture && current !== undefined ? current.key : '';
  useEffect(() => {
    const el = viewportRef.current;
    if (viewerKey === '' || el === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const lay = layoutRef.current;
      const now = zoomTools.current.liveScale();
      if (pinch.current !== null || lay === null || now === null) return;
      zoomTools.current.zoomTo(
        zoomBy(now, wheelZoomFactor(event.deltaY, event.deltaMode), lay.fit),
        { clientX: event.clientX, clientY: event.clientY },
      );
    };
    const onPinchStart = (event: Event): void => {
      event.preventDefault();
      const now = zoomTools.current.liveScale();
      pinch.current = now === null ? null : { base: now };
    };
    const onPinch = (event: Event): void => {
      event.preventDefault();
      const gesture = event as PinchEvent;
      const lay = layoutRef.current;
      if (pinch.current === null || lay === null || typeof gesture.scale !== 'number') return;
      const at = typeof gesture.clientX === 'number' && typeof gesture.clientY === 'number'
        ? { clientX: gesture.clientX, clientY: gesture.clientY }
        : undefined;
      zoomTools.current.zoomTo(zoomBy(pinch.current.base, gesture.scale, lay.fit), at);
    };
    const onPinchEnd = (event: Event): void => {
      event.preventDefault();
      pinch.current = null;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onPinchStart);
    el.addEventListener('gesturechange', onPinch);
    el.addEventListener('gestureend', onPinchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onPinchStart);
      el.removeEventListener('gesturechange', onPinch);
      el.removeEventListener('gestureend', onPinchEnd);
      pinch.current = null;
    };
  }, [viewerKey]);

  /* A DRAG PANS wherever there is somewhere to pan to: a zoomed picture, or a
   * tall sheet. A press on a scroll bar is the bar's own. */
  const onViewportDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    rootRef.current?.focus({ preventScroll: true });
    const el = viewportRef.current;
    const lay = layoutRef.current;
    if (el === null || lay === null || !(lay.across || lay.down)) return;
    const box = el.getBoundingClientRect();
    if (event.clientX - box.left >= el.clientWidth || event.clientY - box.top >= el.clientHeight) return;
    event.preventDefault();
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
    /* THE DRAG MAY LEAVE THE PICTURE and keep panning; an engine that cannot
     * capture this pointer still pans while it stays over the picture. */
    try { el.setPointerCapture?.(event.pointerId); } catch { /* no capture here */ }
    setPanning(true);
  };
  const onViewportMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const from = drag.current;
    const el = viewportRef.current;
    if (from === null || el === null || from.id !== event.pointerId) return;
    el.scrollLeft = from.left - (event.clientX - from.x);
    el.scrollTop = from.top - (event.clientY - from.y);
  };
  const onViewportUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag.current === null || drag.current.id !== event.pointerId) return;
    drag.current = null;
    try { viewportRef.current?.releasePointerCapture?.(event.pointerId); } catch { /* never captured */ }
    setPanning(false);
  };

  /* ---- the strip keeps the current item in view, SIDEWAYS AND ONLY ITSELF:
   * scrollIntoView would move every scrolling ancestor too, the screen and the
   * app around it, which is a page that jumps under him. ---- */
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const cell = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (strip === null || strip === undefined || cell === null || cell === undefined) return;
    const edge = strip.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    if (box.left < edge.left) strip.scrollLeft -= edge.left - box.left + 8;
    else if (box.right > edge.right) strip.scrollLeft += box.right - edge.right + 8;
  }, [at]);

  

  const [saving, setSaving] = useState(false);
  const save = (item: ReviewItem): void => {
    if (saving) return;
    const file = item.question.image ?? '';
    if (item.item === null && file.trim() === '') return;
    setSaving(true);
    const drawn = singles.load(item.key);
    const pressed = item.item !== null
      ? downloadMediaToDownloads(item.item.media, doorFile(item.item, door.origin))
      : downloadSingleToDownloads(file, askFileLocation(file, target.host), drawn.state === 'ready' ? drawn.src : null);
    void pressed
      .catch((error) => { reportFailure(EVAL_WORDS.saveFailed, failureText(error)); })
      .finally(() => { setSaving(false); });
  };

  /* THE SAVE AS A DOOR UNDER THE MEDIA (ask 644bc9: the media is the hero and nothing lies over it): at the far end of
   * a film's own bar and of a picture's facts. A sound keeps it in its own frame. */
  const saveable = current !== undefined && current.kind !== 'text' && current.kind !== 'page'
    && (current.item !== null || (current.question.image ?? '').trim() !== '') && hasNativeShell();
  const saveDoor = current === undefined || !saveable ? null : (
    <button
      type="button"
      className={css.saveDoor}
      data-eval-save={current.key}
      aria-label={saving ? EVAL_WORDS.saving : EVAL_WORDS.save}
      data-tip={tip(saving ? EVAL_WORDS.saving : EVAL_WORDS.save)}
      aria-busy={saving || undefined}
      disabled={saving}
      onMouseDown={keepFocus}
      onClick={() => save(current)}
    >
      <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true" fill="none"
        stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 1.5v7.5M4 6.5 7 9.5 10 6.5" />
        <path d="M2 10v2.5h10V10" />
      </svg>
      <span data-eval-save-word="">{EVAL_WORDS.download}</span>
    </button>
  );

  const verdict = current === undefined ? null : verdictOf(current, answers);
  const note = current === undefined ? '' : noteOf(current, answers);
  

  const singleNote = current !== undefined && current.pair === null;
  const noteShown = current !== undefined && (singleNote
    ? !readOnly || note !== ''
    : noteOpen[current.key] === true || note !== '');
  const notePlaceholder = singleNote ? EVAL_WORDS.whyOptional
    : verdict === 'Neither' ? EVAL_WORDS.neitherPlaceholder : EVAL_WORDS.notePlaceholder;
  /* While the caret is in a single item's note the verdict keys are chords. */
  const chordCaps = noteFocused && singleNote;
  useEffect(() => {
    if (!noteShown || !singleNote) setNoteFocused(false);
  }, [noteShown, singleNote]);
  const noteField = current === undefined || !noteShown ? null : (
    <textarea
      ref={(node) => { noteRef.current = node; grow(node); }}
      className={`${css.reasonField} ${singleNote ? css.noteInKeys : ''}`}
      rows={1}
      value={note}
      readOnly={readOnly}
      placeholder={notePlaceholder}
      aria-label={`${notePlaceholder} ${current.caption}`}
      data-eval-note={current.key}
      onFocus={() => setNoteFocused(true)}
      onBlur={() => setNoteFocused(false)}
      onChange={(event) => { setAnswers((was) => withNote(current, was, event.target.value)); grow(event.currentTarget); }}
    />
  );
  const position = positionLine(at, items.length);
  const unshown = unshownLine(unshownCount(form));
  const drop = useReplyDrop();

  let lastSection: string | null = null;
  /* THE HERO'S COLUMN (columnPx), on everything the measure marks as standing in it. */
  const column = fit === null ? undefined : { width: columnWidth(columnPx(fit)), alignSelf: 'center' as const };
  const heroStyle = fit === null
    ? { width: '100%', aspectRatio: String(ratio) }
    : { width: `${fit.width}px`, height: `${fit.height}px` };

  return (
    <div className={css.frame}>
    <div
      ref={rootRef}
      className={css.screen}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-eval-screen={target.id}
      data-eval-mode={mode}
      data-eval-items={String(items.length)}
      aria-label={form.title}
    >
      <section ref={stageRef} className={css.stage} aria-label={EVAL_WORDS.hero} data-eval-stage="">
        {/* THE TASK OF A PAIR STANDS ABOVE BOTH PIECES (2026-10-13), so he reads
            what was asked and then the two answers to it. It is a child of the
            stage like the verdict bar, so the measure pays for it. */}
        {current !== undefined && current.pair !== null && (
          <div className={css.pairTask} style={column} data-eval-column="" data-eval-pair-task={current.key}>
            <p className={css.itemAsk} data-eval-item-ask="">{current.question.text}</p>
            {current.question.help !== null && <p className={css.itemHelp}>{current.question.help}</p>}
          </div>
        )}
        <div
          ref={areaRef}
          className={css.heroArea}
          data-eval-hero-area=""
          data-eval-hero-room={area === null ? '' : `${area.width}x${area.height}`}
          style={fit === null || current === undefined ? undefined : { height: `${fit.height}px` }}
        >
          {current !== undefined && media !== null && (
            <div
              ref={heroRef}
              key={current.key}
              className={css.hero}
              style={heroStyle}
              data-eval-hero={current.key}
              data-eval-hero-kind={current.kind}
              data-eval-hero-fit={fit === null ? '' : `${fit.width}x${fit.height}`}
            >
              {current.pair !== null ? (
                

                <div className={css.pair} data-eval-pair={current.key}>
                  {(['A', 'B'] as const).map((letter) => {
                    const one = sideMedia(letter === 'A' ? current.pair!.a : current.pair!.b, letter, door);
                    return (
                      <div key={letter} className={css.pairSide} data-eval-pair-side={letter}>
                        <h2 className={css.pairLetter} data-eval-pair-letter="">{letter}</h2>
                        <div className={css.pairPiece}>
                          {one.kind === 'media' ? (
                            <TextPiece item={one.tile} frame="fill" />
                          ) : one.kind === 'waiting' ? (
                            <span className={css.heroWaiting} data-eval-hero-waiting="" aria-label={EVAL_WORDS.loading} />
                          ) : (
                            <div className={css.heroMiss} data-eval-hero-miss="">
                              <p>{one.words}</p>
                              <button type="button" className={css.quiet} data-eval-retry-media="" onClick={one.retry}>
                                {EVAL_WORDS.tryAgain}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : media.kind === 'media' && current.kind === 'text' ? (
                /* A PIECE OF WRITING, as the same block at the same measure the
                 * tile draws (2026-10-12), scrolling inside the hero. */
                <TextPiece item={media.tile} frame="fill" />
              ) : media.kind === 'media' && current.kind === 'page' && current.item !== null ? (
                

                <LivePageFrame
                  item={current.item}
                  door={door}
                  surface="stage"
                  fill
                  waiting={<span className={css.heroWaiting} data-eval-hero-waiting="" aria-label={EVAL_WORDS.loading} />}
                />
              ) : media.kind === 'media' && showsPicture ? (
                /* THE PICTURE ON ITS PLANE. Until its size and the room are known
                 * it fills the hero as every tile did, in the same place in the
                 * tree, so the picture is never drawn twice. */
                <div
                  ref={viewportRef}
                  className={css.viewport}
                  data-eval-viewport={current.key}
                  data-eval-zoom-scale={picture === null ? '' : String(Math.round(picture.scale * 10000) / 10000)}
                  data-eval-zoomed={zoom === null ? 'no' : 'yes'}
                  data-eval-tall={picture?.tall === true ? 'yes' : 'no'}
                  data-eval-pan={picture !== null && (picture.across || picture.down) ? 'yes' : 'no'}
                  data-eval-panning={panning ? 'yes' : 'no'}
                  onPointerDown={onViewportDown}
                  onPointerMove={onViewportMove}
                  onPointerUp={onViewportUp}
                  onPointerCancel={onViewportUp}
                >
                  <div
                    className={css.canvas}
                    style={picture === null ? { width: '100%', height: '100%' }
                      : { width: `${picture.canvas.width}px`, height: `${picture.canvas.height}px` }}
                  >
                    <div
                      className={css.picture}
                      data-eval-picture=""
                      style={picture === null ? { inset: 0 } : {
                        left: `${picture.canvas.left}px`, top: `${picture.canvas.top}px`,
                        width: `${picture.drawn.width}px`, height: `${picture.drawn.height}px`,
                      }}
                    >
                      <MediaTile item={media.tile} frame="fill" surface="eval" ahead autoPlay={silentKey.current !== current.key} />
                    </div>
                  </div>
                </div>
              ) : media.kind === 'media' ? (
                /* A FILM WITH NO TRANSPORT OVER IT (ask 644bc9: "Video evals controls cover the film"): its own bar
                 * stands under it, below. */
                <MediaTile
                  item={media.tile}
                  frame="fill"
                  surface="eval"
                  ahead
                  autoPlay={silentKey.current !== current.key}
                  {...(current.kind === 'video' ? { controls: false, onPlayer: setHeroPlayer } : {})}
                />
              ) : media.kind === 'waiting' ? (
                <span className={css.heroWaiting} data-eval-hero-waiting="" aria-label={EVAL_WORDS.loading} />
              ) : (
                <div className={css.heroMiss} data-eval-hero-miss="">
                  <p>{media.words}</p>
                  <button type="button" className={css.quiet} data-eval-retry-media="" onClick={media.retry}>
                    {EVAL_WORDS.tryAgain}
                  </button>
                </div>
              )}
              {/* NO SAVE ON A PIECE OF WRITING: the file it would write carries the
                  file's own name, and the round is blind (2026-10-12). */}
              {/* AND NONE OVER A LIVE PAGE, whose corner is his to press (15 Oct 2026). */}
              {current.kind === 'audio' && saveable && (
                <button
                  type="button"
                  className={css.save}
                  data-eval-save={current.key}
                  aria-label={saving ? EVAL_WORDS.saving : EVAL_WORDS.save}
                  data-tip={tip(saving ? EVAL_WORDS.saving : EVAL_WORDS.save)}
                  aria-busy={saving || undefined}
                  disabled={saving}
                  onMouseDown={keepFocus}
                  onClick={() => save(current)}
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none"
                    stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 1.5v7.5M4 6.5 7 9.5 10 6.5" />
                    <path d="M2 10v2.5h10V10" />
                  </svg>
                  <span data-eval-save-word="">{EVAL_WORDS.download}</span>
                </button>
              )}
              {items.length > 1 && (
                <>
                  <button
                    type="button"
                    className={`${css.arrow} ${css.arrowPrev}`}
                    data-eval-step="-1"
                    aria-label={EVAL_WORDS.prev}
                    disabled={at <= 0}
                    onMouseDown={keepFocus}
                    onClick={() => step(-1)}
                  >
                    <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="none" stroke="currentColor"
                      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2 2 8l6 6" /></svg>
                  </button>
                  <button
                    type="button"
                    className={`${css.arrow} ${css.arrowNext}`}
                    data-eval-step="1"
                    aria-label={EVAL_WORDS.next}
                    disabled={at >= items.length - 1}
                    onMouseDown={keepFocus}
                    onClick={() => step(1)}
                  >
                    <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="none" stroke="currentColor"
                      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m2 2 6 6-6 6" /></svg>
                  </button>
                </>
              )}
              {showsPicture && media.kind === 'media' && (
                <>
                  {picture !== null && (
                  <div
                    className={css.zoom}
                    role="group"
                    aria-label={EVAL_WORDS.zoom}
                    data-eval-zoom-controls={current.key}
                    style={{
                      right: `${10 + (picture.down ? picture.box.width - picture.client.width : 0)}px`,
                      bottom: `${10 + (picture.across ? picture.box.height - picture.client.height : 0)}px`,
                    }}
                  >
                    {([
                      ['out', EVAL_WORDS.zoomOut, EVAL_WORDS.zoomOutTip, '-'],
                      ['level', '', '', ''],
                      ['in', EVAL_WORDS.zoomIn, EVAL_WORDS.zoomInTip, '+'],
                      ['actual', EVAL_WORDS.actual, EVAL_WORDS.actualTip, '1'],
                      ['fit', EVAL_WORDS.fit, EVAL_WORDS.fitTip, '0'],
                    ] as const).map(([which, label, words, shortcut]) => {
                      const { scale } = picture;
                      if (which === 'level') {
                        return (
                          <span key={which} className={css.zoomLevel} data-eval-zoom-level="" role="status" aria-label={EVAL_WORDS.zoomLevel}>
                            {zoomLabel(scale)}
                          </span>
                        );
                      }
                      /* A CONTROL WITH NOTHING TO DO IS QUIET: fit where it opened
                       * (a tall sheet's fit also takes it back to the top), actual
                       * size at actual size, and in or out at the last step. */
                      const idle = which === 'fit'
                        ? zoom === null && !picture.tall
                        : which === 'actual'
                          ? Math.abs(scale - 1) < 1e-4
                          : zoomStep(scale, which === 'in' ? 1 : -1) === scale;
                      return (
                        <button
                          key={which}
                          type="button"
                          className={css.zoomKey}
                          aria-label={label}
                          aria-keyshortcuts={shortcut}
                          data-tip={tip(words)}
                          data-eval-zoom-to={which}
                          disabled={idle}
                          onMouseDown={keepFocus}
                          onClick={() => zoomKey(which)}
                        >
                          <ZoomMark which={which} />
                        </button>
                      );
                    })}
                  </div>
                  )}
                  <img
                    className={css.measure}
                    src={media.tile.src}
                    alt=""
                    aria-hidden="true"
                    onLoad={(event) => {
                      const img = event.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        const size = { width: img.naturalWidth, height: img.naturalHeight };
                        setLoaded((was) => {
                          const held = was[current.key];
                          return held !== undefined && held.width === size.width && held.height === size.height
                            ? was
                            : { ...was, [current.key]: size };
                        });
                      }
                    }}
                  />
                </>
              )}
            </div>
          )}
        </div>
        {
}
        {current !== undefined && current.kind === 'page' && current.item !== null && (
          <div className={css.pageWords} style={column} data-eval-column="" data-eval-page-words={current.key}>
            <LivePageLine item={current.item} door={door} target={target} className={css.pageLine} />
            <LiveWords
              item={current.item}
              door={door}
              target={target}
              frameClassName={css.pageWordsFrame}
              fieldClassName={css.reasonField}
              answer
            />
          </div>
        )}
        {/* UNDER THE MEDIA, never over it (ask 644bc9): a film's own transport, or a picture's size and its true size
            share, each with the Download door at its far end. A child of the stage in the hero's column, so the measure
            pays for it. */}
        {current !== undefined && media !== null && current.pair === null && current.kind === 'video' && (
          <div className={css.mediaBar} style={column} data-eval-column="" data-eval-media-bar="film">
            <FilmBar player={media.kind === 'media' ? heroPlayer : null}>{saveDoor}</FilmBar>
          </div>
        )}
        {current !== undefined && media !== null && current.pair === null
          && current.kind !== 'video' && current.kind !== 'audio' && current.kind !== 'text' && current.kind !== 'page' && (
          <div className={`${css.mediaBar} ${css.pictureBar}`} style={column} data-eval-column="" data-eval-media-bar="picture">
            <span className={css.pictureFacts} data-eval-picture-facts="">
              {showsPicture && own !== null && picture !== null ? pictureSizeLine(own, picture.scale * pixelRatio) : ''}
            </span>
            {saveDoor}
          </div>
        )}
        {current === undefined && (
          <p className={css.nothing} data-eval-nothing="">{NOTHING_TO_SHOW}</p>
        )}
        {current !== undefined && (
          <div
            className={`${css.verdictBar} ${current.pair !== null ? css.verdictBarPair : ''}`}
            style={column}
            data-eval-column=""
            data-eval-verdict-bar={current.key}
          >
            {current.pair === null && (
              <div className={css.itemWords}>
                <p className={css.itemAsk} data-eval-item-ask="">{current.question.text}</p>
                {current.caption !== current.question.text && (
                  <p className={css.itemCaption} data-eval-caption={current.key}>{current.caption}</p>
                )}
                {current.question.help !== null && <p className={css.itemHelp}>{current.question.help}</p>}
              </div>
            )}
            <div
              className={`${css.keys} ${current.pair !== null ? css.keysPair : ''}`}
              role="group"
              aria-label={`${EVAL_WORDS.verdicts}: ${current.caption}`}
            >
              {((current.pair !== null ? PAIR_VERDICTS : GALLERY_VERDICTS) as readonly ReviewVerdict[]).map((word) => {
                const { cap, pass } = verdictKey(word);
                return (
                  <button
                    key={word}
                    type="button"
                    className={[
                      css.key, pass ? css.keyPass : css.keyFail, verdict === word ? css.keyOn : '',
                    ].join(' ')}
                    aria-pressed={verdict === word}
                    aria-keyshortcuts={chordCaps ? `Meta+${cap}` : cap}
                    disabled={readOnly}
                    data-eval-verdict={current.key}
                    data-eval-word={word}
                    onMouseDown={keepFocus}
                    onClick={() => judge(current, word)}
                  >
                    <span className={css.dot} aria-hidden="true" />
                    <span>{word}</span>
                    <span className={css.cap} aria-hidden="true">{chordCaps ? EVAL_WORDS.chordCap(cap) : cap}</span>
                  </button>
                );
              })}
              {singleNote && noteField}
            </div>
          </div>
        )}
        {left !== null && (
          <button
            type="button"
            className={css.leftElsewhere}
            style={column}
            data-eval-column=""
            data-eval-left={left.count}
            disabled={readOnly}
            onClick={() => {
              const index = items.findIndex((item) => item.key === left.key);
              if (index < 0) return;
              justJudged.current = null;
              setAt(index);
              caretTo(items[index]);
            }}
          >
            {left.label}
          </button>
        )}
        {current !== undefined && !singleNote && noteShown && (
          <div className={css.reason} style={column} data-eval-column="">
            {noteField}
          </div>
        )}
        {items.length > 1 && (
          <div className={css.stripRow} style={column} data-eval-column="">
            {position !== null && <span className={css.position} data-eval-position="">{position}</span>}
            <div ref={stripRef} className={css.strip} role="group" aria-label={isPublicEdition() ? EVAL_WORDS.stripPublic : EVAL_WORDS.strip} data-eval-strip="">
              {items.map((item, index) => {
                const said = verdictOf(item, answers);
                const single = item.item === null ? singles.load(item.key) : null;
                /* A lone sound or film is no picture, so its cell draws none. */
                const poster = item.item !== null ? posterFor(item.item, door)
                  : single?.state === 'ready' && item.kind === 'image' ? single.src : null;
                /* WITH NO PICTURE TO DRAW YET: a shimmer while one is still coming
                 * (the door not yet answered, or a lone picture still reading), a
                 * quiet empty cell when none will come, and a sound's mark. */
                const coming = item.item !== null
                  ? door.state === 'checking'
                  : item.kind === 'image' && single?.state === 'loading';
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`${css.stripCell} ${index === at ? css.stripOn : ''}`}
                    aria-current={index === at}
                    aria-label={`${item.caption}, ${said ?? 'not judged yet'}`}
                    data-eval-strip-cell={item.key}
                    data-eval-strip-mark={said ?? ''}
                    onMouseDown={keepFocus}
                    onClick={() => setAt(index)}
                  >
                    {poster !== null
                      ? <StripPoster src={poster} words={item.caption} placeholder={stripPlaceholder} />
                      : item.kind === 'audio'
                        ? <StripSoundMark />
                        : item.kind === 'page'
                          ? <StripPageMark />
                        : item.pair !== null
                          /* A PAIR'S CELL IS ITS PLACE IN THE ROUND, a number: one
                             cell for the task, never one for each piece. */
                          ? <span className={css.stripWords} data-eval-strip-words="">{index + 1}</span>
                        : item.kind === 'text'
                          ? <span className={css.stripWords} data-eval-strip-words="">{item.caption}</span>
                          : stripPlaceholder(coming ? 'loading' : 'gone')}
                    <span
                      className={`${css.stripMark} ${said === null ? '' : verdictKey(said).pass ? css.stripPass : css.stripFail}`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <aside className={css.panel} aria-label={EVAL_WORDS.questions}>
        <div className={css.panelScroll}>
          <header className={css.head}>
            <h1 className={css.title} data-eval-title="">{form.title}</h1>
            {form.intro !== null && form.intro.trim() !== '' && <p className={css.intro}>{form.intro}</p>}
            <p className={`mono ${css.lane}`} data-eval-lane="">{laneWords}</p>
            <NoteBody text={body} />
            {unshown !== null && <p className={css.unshown} data-eval-unshown="">{unshown}</p>}
          </header>
          {decisions.length > 0 && (
            <div className={css.questions}>
              {decisions.map((question) => {
                const heading = question.section !== null && question.section !== lastSection ? question.section : null;
                lastSection = question.section;
                return (
                  <PanelQuestion
                    key={question.id}
                    question={question}
                    answers={answers}
                    readOnly={readOnly}
                    heading={heading}
                    onPick={(label) => setAnswers((was) => ({ ...was, picks: togglePick(question, was.picks, label) }))}
                    onWords={(value) => setAnswers((was) => ({ ...was, words: { ...was.words, [question.id]: value } }))}
                  />
                );
              })}
            </div>
          )}
        </div>
        <footer className={css.sendBar} data-eval-send-bar={mode}>
          {mode === 'answered' && sent !== null && (
            <>
              <p className={css.done} data-eval-answered={sent.replied || 'yes'}>
                <Tick />
                <span>{answeredOn(sent.replied)}</span>
              </p>
              <button type="button" className={css.quiet} data-eval-change="" onClick={() => setUnlocked(true)}>
                {EVAL_WORDS.change}
              </button>
            </>
          )}
          {mode === 'sent' && (
            <>
              <p className={css.done} data-eval-sent={attempt}>
                {attempt === 'delivered' && <Tick />}
                <span>
                  {attempt === 'queued'
                    ? scope.attemptReason ?? `Queued for ${laneWords}.`
                    : attempt === 'delivering' ? `${EVAL_WORDS.sending}.` : EVAL_WORDS.sent}
                </span>
              </p>
              {sentSummary !== null && <p className={css.summary} data-eval-sent-summary="">{sentSummary}</p>}
              {onClose !== undefined && (
                <button
                  type="button"
                  className={css.quiet}
                  data-eval-close=""
                  onClick={() => {
                    /* Close tab spends his press too, so the same eval opened again reads as answered. */
                    presses.delete(pressKey(target));
                    onClose?.();
                  }}
                >
                  {EVAL_WORDS.closeTab}
                </button>
              )}
            </>
          )}
          {mode === 'open' && (
            <>
              <p className={css.summary} data-eval-summary="" role="status">
                {empty ? EVAL_WORDS.nothing : heldBecause ?? summary}
              </p>
              {attempt === 'failed' && (
                <p className={css.fault} data-eval-not-sent="">{EVAL_WORDS.notSent}</p>
              )}
              <div className={css.extra} data-reply-box={target.id} {...drop}>
                <ReplyAttachments />
                <ReplyField>
                  <textarea
                    className={`${askCss.frameField} ${askCss.fieldGrow}`}
                    data-reply-input={target.id}
                    data-eval-extra=""
                    rows={1}
                    ref={grow}
                    value={scope.draft}
                    placeholder={EVAL_WORDS.anythingElse}
                    aria-label={EVAL_WORDS.anythingElse}
                    readOnly={scope.sending}
                    onPaste={scope.paste}
                    onChange={(event) => { scope.setDraft(event.target.value); grow(event.currentTarget); }}
                  />
                </ReplyField>
              </div>
              <button
                type="button"
                className={css.send}
                data-eval-send={target.id}
                disabled={!canSend}
                aria-keyshortcuts="Meta+Enter Control+Enter"
                data-tip={tip(`${EVAL_WORDS.send} (Cmd Enter)`)}
                onClick={send}
              >
                {scope.sending ? EVAL_WORDS.sending : sendLabel(form, answers)}
              </button>
              {(form.onSend !== null || form.onDecide !== null) && (
                <p className={css.caption} data-eval-caption-send="">
                  {[form.onSend, form.onDecide].filter((line): line is string => line !== null).join(' ')}
                </p>
              )}
            </>
          )}
        </footer>
      </aside>
    </div>
    </div>
  );
}

/** The drawn tick of a done state; never a typed glyph. */
function Tick() {
  return (
    <svg className={css.tick} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2.5 7.5 3 3 6-7" />
    </svg>
  );
}

/** A state of the tab that is not the review itself: loading, a failure, gone. */
export function EvalScreenMessage(
  { words, action, busy = false, state }:
  { words: string; action?: { label: string; press: () => void }; busy?: boolean; state: string },
): JSX.Element {
  return (
    <div className={css.message} data-eval-state={state} role="status">
      {busy && <span className={css.spinner} aria-hidden="true" />}
      <p>{words}</p>
      {action !== undefined && (
        <button type="button" className={css.quiet} data-eval-state-action={state} onClick={action.press}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export default function EvalScreen(props: EvalScreenProps): JSX.Element {
  const filing = props.target.generation ?? '';
  /* NO onDelivered: a send from here files the whole answer through the
   * scope's own default (the store's tickAnswerGroup), so an eval filed more
   * than once under one question leaves his inbox whole, as a card does. */
  return (
    <ReplyScope key={filing} target={props.target}>
      <EvalScreenBody key={filing} {...props} />
    </ReplyScope>
  );
}
