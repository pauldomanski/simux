

import { noteEvalSend } from '../../../lib/hisSends';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { KindProps } from '../types';
import HandedInline from '../HandedInline';
import { useStore } from '../../../store/useStore';
import { answerBody, rowAnswerHeadline, rowId, type AnswerRowRead } from '../../../lib/answers';
import { answerAsk, composeAskReply, initialPicks, type AskForm } from '../../../lib/ask';
import { askGeneration, recallAsk, rememberAsk } from '../../../lib/askMemory';
import { useKeptTile } from '../../../lib/notePlace';
import { lanePane } from '../../../lib/reply';
import {
  answeredOn, decisionQuestions, EVAL_WORDS, evalKey, nextUnjudged, noteOf, readSentAnswers, reviewItems, sendLabel,
  sendHeldBecause, sendSummary, sentLines, verdictOf, withNote, withVerdict, type ReviewAnswers, type ReviewItem, type ReviewVerdict,
  reviewTally,
} from '../../../lib/evalReview';
import { stepIndex } from '../../../lib/media';
import { useEvalKeyOwner } from '../../../lib/evalKeyOwner';
import { landedReplyFile, replyAttemptSnapshot, subscribeReplyAttempt } from '../../../lib/replyRetry';
import { downloadMediaToDownloads } from '../../../lib/mediaReveal';
import { hasNativeShell } from '../../../lib/reveal';
import { failureText, reportFailure } from '../../../lib/alert';
import { useLaneWords } from '../../../lib/laneWords';
import {
  grow, ReplyAttachments, ReplyField, ReplyScope, useReplyDrop, useReplyScopeIfMounted, type ReplyTarget,
} from '../../inbox/AskCard';
import askCss from '../../inbox/AskCard.module.css';
import { doorFile, posterFor, stageTileFor, StripPoster, useMediaDoor, type DoorReading } from '../../inbox/GalleryQuestion';
import MediaTile from '../../media/MediaTile';
import FilmBar, { filmClock } from '../../stage/FilmBar';
import { pressPlay } from '../../../lib/filmPlay';
import { EVAL_AUTO_CLOSE_MS, PRESS_HOLD_MS } from '../../eval/EvalScreen';
import css from './Film.module.css';

/** Every word the room draws that the eval screen does not already say. */
export const FILM_WORDS = {
  reel: 'The films in this eval',
  film: (at: number, total: number): string => (total > 1 ? `Film ${at + 1} of ${total}` : 'The film'),
  passed: 'Passed',
  failed: 'Failed',
  notYet: 'Not judged yet',
  loading: 'Loading the film.',
  missing: 'This film cannot be shown here.',
} as const;

/* ---------------- WHICH NOTES THE ROOM DRAWS ---------------- */

/** The round of films a note asks him to judge, or null when the note is anything else: the room draws only a note
 *  whose every question is a round and whose every thing to judge is a film from that round. */
export function filmRound(form: AskForm | null): { form: AskForm; items: ReviewItem[] } | null {
  if (form === null || decisionQuestions(form).length > 0) return null;
  if (form.questions.some((q) => q.kind !== 'gallery')) return null;
  const items = reviewItems(form);
  if (items.length === 0 || items.some((item) => item.kind !== 'video' || item.item === null)) return null;
  return { form, items };
}

/** The note's round, read off its row's own body; null when the body did not travel or reads as anything else. */
export function filmRoundOf(row: AnswerRowRead | null): { form: AskForm; items: ReviewItem[]; text: string } | null {
  if (row === null || typeof row.body !== 'string') return null;
  const round = filmRound(answerAsk(row.body));
  return round === null ? null : { ...round, text: row.body };
}

/** The reel card's verdict, in words. */
export function verdictWord(verdict: ReviewVerdict | null): string {
  if (verdict === 'Pass') return FILM_WORDS.passed;
  if (verdict === 'Fail') return FILM_WORDS.failed;
  return FILM_WORDS.notYet;
}

/* ---------------- WHERE THE FILM STANDS ---------------- */

/** A film this much wider than it is tall, or more, is wide: it stands across the room above the deck. */
export const FILM_WIDE_RATIO = 1.2;
/** The least width, in points inside the room's padding, that holds a tall film with a column beside it. */
export const FILM_BESIDE_MIN = 700;



export function filmBeside(ratio: number, roomWidth: number): boolean {
  return ratio < FILM_WIDE_RATIO && roomWidth >= FILM_BESIDE_MIN;
}

/** The room's width inside its padding, the box its layout is decided by; 0 when it cannot be read. */
function roomInnerWidth(el: HTMLElement): number {
  const style = window.getComputedStyle(el);
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return Math.max(0, el.clientWidth - pad);
}

/* ---------------- HIS PRESS, KEPT BESIDE THE NOTE (EvalScreen's own rule, asks b5fbf5) ---------------- */

interface Press { attemptId: string; summary: string; at: number }
const presses = new Map<string, Press>();
function pressKey(target: Pick<ReplyTarget, 'host' | 'lane' | 'note'>): string {
  return `${target.host}\u0000${target.lane}\u0000${target.note}`;
}

type Mode = 'open' | 'answered' | 'sent';

/** A press that must not take the keyboard from the room. */
function keepFocus(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

function Tick(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2.5 7.5 3 3 6-7" />
    </svg>
  );
}

function SaveMark(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 1.5v7.5M4 6.5 7 9.5 10 6.5" />
      <path d="M2 10v2.5h10V10" />
    </svg>
  );
}

/* ---------------- THE REEL ---------------- */

function Reel({ items, at, answers, door, onPick }: {
  items: readonly ReviewItem[];
  at: number;
  answers: ReviewAnswers;
  door: DoorReading;
  onPick: (index: number) => void;
}): JSX.Element {
  return (
    <ol className={css.reel} aria-label={FILM_WORDS.reel} data-film-reel="">
      {items.map((item, index) => {
        const verdict = verdictOf(item, answers);
        const poster = item.item === null ? null : posterFor(item.item, door);
        const tone = verdict === 'Pass' ? 'pass' : verdict === 'Fail' ? 'fail' : 'none';
        return (
          <li key={item.key}>
            <button
              type="button"
              className={css.card}
              aria-current={index === at ? 'true' : undefined}
              aria-label={`${FILM_WORDS.film(index, items.length)}, ${item.caption}, ${verdictWord(verdict)}`}
              data-film-card={item.key}
              data-film-verdict={tone}
              onMouseDown={keepFocus}
              onClick={() => onPick(index)}
            >
              <span className={css.cardFrame} style={{ aspectRatio: item.w > 0 && item.h > 0 ? `${item.w} / ${item.h}` : '16 / 9' }}>
                {poster !== null && <StripPoster src={poster} words="" placeholder={() => <span className={css.cardBlank} />} />}
                <span className={css.cardNumber} aria-hidden="true">{index + 1}</span>
              </span>
              <span className={css.cardWords}>
                <span className={css.cardCaption}>{item.caption}</span>
                <span className={css.cardFacts}>
                  <span className={css.cardLength}>{filmClock(item.duration)}</span>
                  <span className={css.cardVerdict} data-film-card-verdict={tone}>
                    <span className={css.cardDot} aria-hidden="true" />
                    {verdictWord(verdict)}
                  </span>
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------- THE ROOM ---------------- */

function FilmRoomBody({ form, items, body, target, sentReply, onClose }: {
  form: AskForm;
  items: ReviewItem[];
  body: string;
  target: ReplyTarget;
  sentReply: string | undefined;
  onClose: () => void;
}): JSX.Element {
  const scope = useReplyScopeIfMounted();
  if (scope === null) throw new Error('The film room needs its reply scope');
  /* The lane by the name the rail draws, never its address (lib/laneWords; the lead's ruling R3, 17 Oct 2026). */
  const laneWords = useLaneWords().words(target.lane, target.host);
  const door = useMediaDoor();
  const drop = useReplyDrop();

  /* THE REPLY ON FILE: the listing's, else the one his own landed answer left (lib/replyRetry `landedReplyFile`). */
  const subscribeLanded = useCallback(
    (listener: () => void) => subscribeReplyAttempt(target, listener),
    [target.host, target.lane, target.note],
  );
  const readLanded = useCallback(() => landedReplyFile(target), [target.host, target.lane, target.note]);
  const landedFile = useSyncExternalStore(subscribeLanded, readLanded, readLanded);
  const onFile = sentReply ?? landedFile ?? undefined;
  const sent = useMemo(() => (onFile === undefined ? null : readSentAnswers(form, onFile)), [form, onFile]);

  /* A NOTE HE ANSWERED OPENS ON WHAT HE SENT; otherwise his half finished answers come back from the note's memory. */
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
  const current = items[Math.min(at, items.length - 1)]!;
  const [unlocked, setUnlocked] = useState(false);
  const [sentNow, setSentNow] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const [player, setPlayer] = useState<HTMLMediaElement | null>(null);
  /* THE FILM JUST JUDGED, while he is still on the film the mark moved him to; and the film he went back to write
   * about, which opens still rather than playing again. */
  const justJudged = useRef<{ key: string; movedTo: string } | null>(null);
  const silentKey = useRef<string | null>(null);
  const [wantNote, setWantNote] = useState(false);
  useEffect(() => {
    if (!wantNote) return;
    const field = noteRef.current;
    if (field !== null) {
      field.focus();
      const end = field.value.length;
      try { field.setSelectionRange(end, end); } catch { /* a field that holds no caret keeps its focus */ }
    }
    setWantNote(false);
  }, [wantNote]);

  /* THE DISPLAY, by EvalScreen's own rule: sent is this press, in flight or landed; a reply on file reads as answered;
   * a landed attempt reads as sent only for his own press (J5, 16 Oct 2026). */
  const text = composeAskReply(form, answers.picks, answers.words, false, answers.marks);
  const sentText = sent === null ? null : sentLines(form, sent);
  const uploaded = scope.attachments.some((item) => item.state === 'uploaded');
  const attempt = scope.attemptState;
  const attemptId = replyAttemptSnapshot(target).attemptId;
  const kept = presses.get(pressKey(target));
  const pressed = kept !== undefined && kept.attemptId === attemptId && Date.now() - kept.at <= PRESS_HOLD_MS ? kept : null;
  const ownSend = sentNow !== null || pressed !== null;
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
  const summary = sendSummary(form, answers);
  const heldBecause = mode === 'open' ? sendHeldBecause({
    hasWords: !empty, unchanged, sending: scope.sending, uploading: scope.uploading, picking: scope.picking,
  }) : null;

   
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pressAt = useRef(pressKey(target));
  pressAt.current = pressKey(target);
  const autoClose = mode === 'sent' && (attempt === 'delivered' || attempt === 'queued');
  useEffect(() => {
    if (!autoClose) return undefined;
    const timer = window.setTimeout(() => {
      presses.delete(pressAt.current);
      closeRef.current();
    }, EVAL_AUTO_CLOSE_MS);
    return () => { window.clearTimeout(timer); };
  }, [autoClose]);

  /* THE ROOM'S WIDTH, read before its first paint and again whenever the stage resizes, decides where a tall film stands
   * (`filmBeside`). A Mac that cannot watch the size keeps the width it read first. */
  const [roomWidth, setRoomWidth] = useState(0);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el === null) return undefined;
    setRoomWidth(roomInnerWidth(el));
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(() => { setRoomWidth(roomInnerWidth(el)); });
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, []);

  /* THE ROOM KEEPS ITS KEYS over the lane's message box, and has them from its first frame. */
  useEvalKeyOwner(rootRef);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  const send = useCallback(() => {
    if (!canSend) return;
    setSentNow(summary);
    const before = replyAttemptSnapshot(target).attemptId;
    noteEvalSend(target.host, target.lane, text, reviewTally(form, answers), 'film');
    scope.send(text);
    const begun = replyAttemptSnapshot(target).attemptId;
    if (begun !== null && begun !== before) presses.set(pressKey(target), { attemptId: begun, summary, at: Date.now() });
  }, [canSend, scope, summary, text, target]);

  

  const judge = (item: ReviewItem, word: ReviewVerdict, fromNote = false): void => {
    if (readOnly) return;
    const held = verdictOf(item, answers);
    const next = held === word && !fromNote ? null : word;
    const after = withVerdict(item, answers, next);
    /* A mark that does not move him, or one taken back, leaves N meaning the film on the screen. */
    justJudged.current = null;
    setAnswers(after);
    if (next === null) return;
    const onward = nextUnjudged(items, items.indexOf(item), after);
    if (onward === null) return;
    const to = items[onward];
    if (to !== undefined) justJudged.current = { key: item.key, movedTo: to.key };
    setAt(onward);
    /* A mark made from his line keeps the caret in a line: the next film's (EvalScreen's rule, 15 Oct 2026). */
    if (fromNote) setWantNote(true);
  };

  

  const toNote = (): void => {
    if (readOnly) return;
    /* HIS LINE IS ABOUT WHAT HE IS LOOKING AT, so the film holds still where he stopped it while he writes. */
    player?.pause?.();
    const back = justJudged.current;
    justJudged.current = null;
    if (back !== null && back.movedTo === current.key) {
      const index = items.findIndex((one) => one.key === back.key);
      if (index >= 0) {
        silentKey.current = back.key;
        setAt(index);
        setWantNote(true);
        return;
      }
    }
    setWantNote(true);
  };

  const togglePlay = (): void => {
    if (player === null) return;
    if (player.paused || player.ended) pressPlay(player);
    else player.pause?.();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? '';
    const inField = tag === 'TEXTAREA' || tag === 'INPUT' || target?.isContentEditable === true;
    const inNote = inField && target === noteRef.current;
    const action = evalKey(event, inField, false, inNote ? (noteOf(current, answers) === '' ? 'empty' : 'words') : null);
    if (action === null) return;
    if (action.kind === 'scroll' || action.kind === 'zoom') return;
    if (action.kind === 'play' && (tag === 'BUTTON' || tag === 'VIDEO' || tag === 'A')) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'leaveField') { target?.blur(); rootRef.current?.focus({ preventScroll: true }); return; }
    if (action.kind === 'send') { send(); return; }
    if (action.kind === 'play') { togglePlay(); return; }
    if (action.kind === 'step') { setAt((was) => stepIndex(was, action.step, items.length)); return; }
    if (action.kind === 'verdict') { judge(current, action.verdict, inNote); return; }
    if (action.kind === 'note') toNote();
  };

  /* THE ONE SAVE, at the far end of the film's own bar (2026-10-08: "I should be able to instantly download any"). */
  const [saving, setSaving] = useState(false);
  const save = (): void => {
    if (saving || current.item === null) return;
    setSaving(true);
    void downloadMediaToDownloads(current.item.media, doorFile(current.item, door.origin))
      .catch((error) => { reportFailure(EVAL_WORDS.saveFailed, failureText(error)); })
      .finally(() => { setSaving(false); });
  };
  const saveDoor = hasNativeShell() ? (
    <button
      type="button"
      className={css.save}
      data-film-save={current.key}
      aria-label={saving ? EVAL_WORDS.saving : EVAL_WORDS.save}
      aria-busy={saving || undefined}
      disabled={saving}
      onMouseDown={keepFocus}
      onClick={save}
    >
      <SaveMark />
      <span>{EVAL_WORDS.download}</span>
    </button>
  ) : undefined;

  /* Stepping anywhere but where the mark moved him ends "the film just judged". */
  useEffect(() => {
    if (justJudged.current !== null && justJudged.current.movedTo !== current.key) justJudged.current = null;
    if (silentKey.current !== null && silentKey.current !== current.key) silentKey.current = null;
  }, [current.key]);

  const tile = current.item === null || door.origin === null || door.state !== 'open' ? null : stageTileFor(current.item, door);
  const verdict = verdictOf(current, answers);
  const note = noteOf(current, answers);
  const ratio = current.w > 0 && current.h > 0 ? current.w / current.h : 16 / 9;
  const question = current.question;
  /* The lane's own words about the round, and what a send does: under Send, quiet. */
  const afterWords = [body.trim(), form.onSend, form.onDecide].filter((line): line is string => line !== null && line !== '').join(' ');

  const beside = filmBeside(ratio, roomWidth);

  /* WHAT HE IS JUDGING, in the lane's words. */
  const lead = (
    <header key="lead" className={css.lead}>
      <p className={css.ask} data-film-ask="">{question.text}</p>
      {question.help !== null && <p className={css.help}>{question.help}</p>}
    </header>
  );

  /* THE DECK: the film he is watching, with Pass, Fail and his line, and the reel of every film. */
  const deck = (
    <div key="deck" className={`${css.deck} ${items.length > 1 ? '' : css.deckAlone}`}>
      <div className={css.judge} data-film-judge={current.key}>
        <p className={css.which} data-film-which="">
          <span className={css.whichWord}>{FILM_WORDS.film(at, items.length)}</span>
          <span className={css.whichLength}>{filmClock(current.duration)}</span>
        </p>
        <p className={css.caption} data-film-caption="">{current.caption}</p>
        <div className={css.keys} role="group" aria-label={EVAL_WORDS.verdicts}>
          {(['Pass', 'Fail'] as const).map((word) => {
            const on = verdict === word;
            return (
              <button
                key={word}
                type="button"
                className={`${css.key} ${word === 'Pass' ? css.keyPass : css.keyFail} ${on ? css.keyOn : ''}`}
                aria-pressed={on}
                aria-keyshortcuts={word === 'Pass' ? 'P' : 'F'}
                data-film-verdict-key={word}
                disabled={readOnly}
                onMouseDown={keepFocus}
                onClick={() => judge(current, word)}
              >
                <span className={css.keyDot} aria-hidden="true" />
                <span>{word}</span>
                <span className={css.cap} aria-hidden="true">{word === 'Pass' ? 'P' : 'F'}</span>
              </button>
            );
          })}
        </div>
        {(!readOnly || note !== '') && (
          <div className={`${askCss.fieldFrame} ${css.note}`}>
            <textarea
              ref={(el) => { noteRef.current = el; grow(el); }}
              className={`${askCss.frameField} ${askCss.fieldGrow}`}
              data-film-note={current.key}
              rows={1}
              value={note}
              placeholder={EVAL_WORDS.whyOptional}
              aria-label={`${EVAL_WORDS.whyOptional}: ${current.caption}`}
              readOnly={readOnly}
              onChange={(event) => { setAnswers(withNote(current, answers, event.target.value)); grow(event.currentTarget); }}
            />
          </div>
        )}
      </div>
      {items.length > 1 && (
        <Reel items={items} at={at} answers={answers} door={door} onPick={(index) => setAt(index)} />
      )}
    </div>
  );

  const screen = (
    <section key="screen" className={css.screen} aria-label={EVAL_WORDS.hero} data-film-screen="">
      <div className={css.projector} style={{ ['--film-ratio' as string]: String(ratio) }}>
        <div className={css.picture} data-film-picture={current.key}>
          {tile !== null && tile.error === undefined ? (
            <MediaTile
              key={current.key}
              item={{ ...tile, alt: current.caption }}
              frame="fill"
              surface="eval"
              ahead
              autoPlay={silentKey.current !== current.key}
              controls={false}
              onPlayer={setPlayer}
            />
          ) : (
            <span className={css.waiting} role="status" data-film-waiting={door.state}>
              {door.state === 'shut' || tile?.error !== undefined ? FILM_WORDS.missing : FILM_WORDS.loading}
            </span>
          )}
        </div>
        <div className={css.transport}>
          <FilmBar player={tile === null ? null : player}>{saveDoor}</FilmBar>
        </div>
      </div>
    </section>
  );

  /* THE FOOT KEEPS ONE HEIGHT IN EVERY STATE (a row, a status line and the lane's words), so the screen never moves when
   * he sends. */
  const foot = (
    <footer className={css.foot} data-film-foot={mode}>
      {mode === 'open' ? (
        <div className={css.sendRow}>
          <div className={css.extra} data-reply-box={target.id} {...drop}>
            <ReplyAttachments />
            <ReplyField>
              <textarea
                className={`${askCss.frameField} ${askCss.fieldGrow}`}
                data-reply-input={target.id}
                data-film-extra=""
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
            data-film-send={target.id}
            disabled={!canSend}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            onClick={send}
          >
            {scope.sending ? EVAL_WORDS.sending : sendLabel(form, answers)}
            <span className={css.sendCap} aria-hidden="true">Cmd Enter</span>
          </button>
        </div>
      ) : (
        <div className={css.footLine}>
          {mode === 'answered' && sent !== null ? (
            <>
              <p className={css.done} data-film-answered="">
                <Tick />
                <span>{answeredOn(sent.replied)}</span>
              </p>
              <button type="button" className={css.quiet} data-film-change="" onClick={() => setUnlocked(true)}>
                {EVAL_WORDS.change}
              </button>
            </>
          ) : (
            <p className={css.done} data-film-sent={attempt}>
              {attempt === 'delivered' && <Tick />}
              <span>
                {attempt === 'queued'
                  ? scope.attemptReason ?? `Queued for ${laneWords}.`
                  : attempt === 'delivering' ? `${EVAL_WORDS.sending}.` : EVAL_WORDS.sent}
              </span>
            </p>
          )}
        </div>
      )}
      <p className={css.summary} data-film-summary={mode} role="status">
        {mode === 'open' ? (empty ? EVAL_WORDS.nothing : heldBecause ?? summary) : mode === 'sent' ? sentSummary ?? '' : ''}
        {mode === 'open' && attempt === 'failed' && (
          <span className={css.fault} data-film-not-sent="">{` ${EVAL_WORDS.notSent}`}</span>
        )}
      </p>
      {afterWords !== '' && <p className={css.after} data-film-after="">{afterWords}</p>}
    </footer>
  );

  return (
    <div
      ref={rootRef}
      className={css.room}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-kind-film=""
      data-stage-note="eval"
      data-film-mode={mode}
      data-film-shape={ratio >= FILM_WIDE_RATIO ? 'wide' : 'tall'}
      data-film-layout={beside ? 'beside' : 'column'}
      style={{ ['--film-ratio' as string]: String(ratio) }}
      aria-label={form.title}
    >
      {
}
      <div className={css.body}>
        {beside ? (
          <div key="side" className={css.side} data-film-side="">
            {
}
            <div className={css.sideScroll} data-film-side-scroll="">
              {lead}
              {deck}
            </div>
            {foot}
          </div>
        ) : [lead, deck]}
        {screen}
      </div>
      {!beside && foot}
    </div>
  );
}

/** The room, with its reply scope over it, for a note on the stage that is a round of films. */
function FilmRoom({ row, host, round, onClose }: {
  row: AnswerRowRead;
  host: string;
  round: { form: AskForm; items: ReviewItem[]; text: string };
  onClose: () => void;
}): JSX.Element {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const target: ReplyTarget = useMemo(() => ({
    host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: askGeneration(round.text),
    headline: rowAnswerHeadline(row),
  }), [host, row, projects, sessions, round.text]);
  const filing = target.generation ?? '';
  return (
    <ReplyScope key={filing} target={target}>
      <FilmRoomBody
        key={filing}
        form={round.form}
        items={round.items}
        body={answerBody(round.text)}
        target={target}
        sentReply={row.reply}
        onClose={onClose}
      />
    </ReplyScope>
  );
}

export default function FilmPresenter({ where, row, note, onClose, today }: KindProps): JSX.Element {
  const round = useMemo(() => (where === 'stage' && note?.kind === 'eval' ? filmRoundOf(row) : null), [where, note?.kind, row]);
  

  if (where === 'inline') return <HandedInline row={row} slug="film" today={today} />;
  if (round === null || row === null || note === null) return <>{today}</>;
  return <FilmRoom row={row} host={note.host} round={round} onClose={onClose} />;
}
