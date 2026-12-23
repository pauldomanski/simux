

import { noteEvalSend } from '../../../lib/hisSends';
import {
  useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent, type RefObject,
} from 'react';
import { useStore } from '../../../store/useStore';
import { answerAsk, composeAskReply, initialPicks, type AskForm } from '../../../lib/ask';
import { askGeneration, recallAsk, rememberAsk } from '../../../lib/askMemory';
import { useKeptTile } from '../../../lib/notePlace';
import { ASK_SENTENCES } from '../../../lib/askWords';
import { answerBody, rowAnswerHeadline, rowId, type AnswerRowRead } from '../../../lib/answers';
import {
  answeredOn, EVAL_WORDS, evalKey, nextUnjudged, noteOf, readSentAnswers, sendLabel, sendSummary, sentLines,
  unshownCount, unshownLine, verdictOf, withNote, withVerdict, type ReviewAnswers, type ReviewVerdict,
  reviewTally,
} from '../../../lib/evalReview';
import { useEvalKeyOwner } from '../../../lib/evalKeyOwner';
import { useLaneWords } from '../../../lib/laneWords';
import { writeClipboard } from '../../../lib/pasteboard';
import { lanePane } from '../../../lib/reply';
import { landedReplyFile, replyAttemptSnapshot, subscribeReplyAttempt } from '../../../lib/replyRetry';
import type { StageNote } from '../../../lib/stageNote';
import { readPiece, type PieceRead } from '../../../lib/textPiece';
import { LruMap } from '../../../lib/lruMap';
import { registerPageMemory } from '../../../lib/pageMemory';
import { useTip } from '../../../lib/tips';
import { EVAL_AUTO_CLOSE_MS } from '../../eval/EvalScreen';
import {
  grow, ReplyAttachments, ReplyField, ReplyScope, useReplyDrop, useReplyScopeIfMounted, type ReplyTarget,
} from '../../inbox/AskCard';
import askCss from '../../inbox/AskCard.module.css';
import { tileFor, useMediaDoor, type DoorReading } from '../../inbox/GalleryQuestion';
import type { KindProps } from '../types';
import { pieceFacts, sharedQuestion, writingPieces, type Piece } from './pieces';
import css from './Writing.module.css';

/* ---------------- THE WORDS OF ONE PIECE ---------------- */

/** WORDS ONCE READ, by the sha256 the door serves them under. The door serves by content, so the same sha is the same
 *  words for ever: the same note opened again draws them in its first paint. Only a read that succeeded is kept. */
const READ = new LruMap<string, string>();
/* PAGE MEMORY CAP (task 1028): at most PAGE_CACHE_ENTRIES pieces' words are kept, the least recently used dropped; a
 * dropped piece is read again by its address the next time it is opened. */

/** What the piece words cache holds, for the page memory line (lib/pageMemory). */
export function pieceWordsSize(): { entries: number; chars: number } {
  let chars = 0;
  for (const words of READ.values()) chars += words.length;
  return { entries: READ.size, chars };
}
registerPageMemory('writing', () => pieceWordsSize());
/** Keep the words of a piece the door served under `sha` (a read that succeeded). */
export function rememberPieceWords(sha: string, words: string): void { READ.set(sha, words); }
/** The kept words of a piece, or undefined (read again when it is next opened). */
export function pieceWordsNow(sha: string): string | undefined { return READ.get(sha); }

/** Forget every piece read, for a test. */
export function forgetWritingForTest(): void {
  READ.clear();
}

type Words = { state: 'loading' } | { state: 'ready'; words: string } | { state: 'failed'; why: string };

function usePieceWords(piece: Piece, door: DoorReading, tries: number): Words {
  const sha = piece.source.kind === 'door' ? piece.source.tile.sha256 : null;
  const known = sha === null ? undefined : pieceWordsNow(sha);
  const tile = piece.source.kind === 'door' ? tileFor(piece.source.tile, door) : null;
  const address = known === undefined ? tile?.src : undefined;
  const [read, setRead] = useState<{ address: string; result: PieceRead } | null>(null);
  useEffect(() => {
    if (address === undefined) return undefined;
    let live = true;
    void readPiece(address).then((result) => {
      if (result.state === 'ready' && sha !== null) rememberPieceWords(sha, result.text);
      if (live) setRead({ address, result });
    });
    return () => { live = false; };
  }, [address, sha, tries]);
  if (piece.source.kind === 'copy') return { state: 'ready', words: piece.source.words };
  if (known !== undefined) return { state: 'ready', words: known };
  if (tile?.error !== undefined) return { state: 'failed', why: tile.error };
  if (read === null || read.address !== address) return { state: 'loading' };
  return read.result.state === 'ready'
    ? { state: 'ready', words: read.result.text }
    : { state: 'failed', why: ASK_SENTENCES.textUnread };
}

/* ---------------- COPY ---------------- */

type Copied = 'copied' | 'refused';

/** His pasteboard through the app's own door, and in a plain browser the browser's. */
async function copyWords(words: string): Promise<void> {
  try {
    await writeClipboard(words);
    return;
  } catch { /* outside the Mac app there is no native pasteboard; the browser's own is next */ }
  const board = (globalThis.navigator as Navigator | undefined)?.clipboard;
  if (board?.writeText === undefined) throw new Error('no pasteboard');
  await board.writeText(words);
}

/** Copy's word for a moment after he pressed it. */
const COPY_SAID_MS = 1_600;

export const WRITING_WORDS = {
  copy: 'Copy',
  copyTip: 'Copy these words (C)',
  copied: 'Copied',
  refused: 'Not copied',
  tryAgain: 'Try again',
  loading: 'Reading this piece',
  close: 'Close',
} as const;

/* ---------------- ONE SHEET ---------------- */

function Cap({ children }: { children: string }) {
  return <span className={css.cap} aria-hidden="true">{children}</span>;
}

function VerdictMark({ verdict }: { verdict: 'Pass' | 'Fail' }) {
  return verdict === 'Pass' ? (
    <svg className={css.mark} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 6.4 4.9 8.8 9.6 3.6" />
    </svg>
  ) : (
    <svg className={css.mark} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8" />
    </svg>
  );
}

interface SheetProps {
  piece: Piece;
  index: number;
  total: number;
  words: Words;
  verdict: ReviewVerdict | null;
  note: string;
  /** The sheet the keys act on: its keys wear their caps. */
  current: boolean;
  readOnly: boolean;
  copied: Copied | null;
  sheetRef: (el: HTMLElement | null) => void;
  noteRef: (el: HTMLTextAreaElement | null) => void;
  onCurrent: () => void;
  onJudge: (verdict: 'Pass' | 'Fail') => void;
  onNote: (note: string) => void;
  onCopy: () => void;
  onRetry: () => void;
}

function Sheet({
  piece, index, total, words, verdict, note, current, readOnly, copied, sheetRef, noteRef,
  onCurrent, onJudge, onNote, onCopy, onRetry,
}: SheetProps) {
  const tip = useTip();
  const judged = verdict === 'Pass' ? 'pass' : verdict === 'Fail' ? 'fail' : 'none';
  const headId = `writing-head-${piece.item.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  return (
    <article
      ref={sheetRef}
      className={css.sheet}
      data-writing-piece={piece.item.key}
      data-verdict={judged}
      data-current={current ? '' : undefined}
      aria-labelledby={headId}
      onPointerDown={onCurrent}
      onFocus={onCurrent}
    >
      <header className={css.head}>
        {total > 1 && <span className={css.number} aria-hidden="true">{index + 1}</span>}
        <h2 className={css.caption} id={headId}>{piece.caption}</h2>
        {words.state === 'ready' && <span className={css.facts} data-writing-facts="">{pieceFacts(words.words)}</span>}
        <button
          type="button"
          className={css.copy}
          data-writing-copy={copied ?? ''}
          disabled={words.state !== 'ready'}
          data-tip={tip(WRITING_WORDS.copyTip)}
          aria-keyshortcuts="C"
          onClick={onCopy}
        >
          {copied === 'copied' ? WRITING_WORDS.copied : copied === 'refused' ? WRITING_WORDS.refused : WRITING_WORDS.copy}
          {current && copied === null && <Cap>C</Cap>}
        </button>
      </header>

      {words.state === 'ready' && (
        /* THE PIECE IS THE STRING THE DOOR SENT, character for character, as lib/textPiece reads it: one text node,
         * its own line breaks and blank lines kept, nothing built out of it. It can be selected and copied. */
        <div className={css.words} data-writing-words="">{words.words}</div>
      )}
      {words.state === 'loading' && (
        <div className={css.waiting} data-writing-loading="" role="status" aria-label={WRITING_WORDS.loading}>
          <span /><span /><span /><span />
        </div>
      )}
      {words.state === 'failed' && (
        <div className={css.missed} data-writing-failed="">
          <p>{words.why}</p>
          <button type="button" className={css.quiet} onClick={onRetry}>{WRITING_WORDS.tryAgain}</button>
        </div>
      )}

      <footer className={css.judge} data-writing-judge="">
        <div className={css.keys} role="group" aria-label={`${EVAL_WORDS.verdicts}: ${piece.caption}`}>
          {(['Pass', 'Fail'] as const).map((word) => {
            const on = verdict === word;
            return (
              <button
                key={word}
                type="button"
                className={`${css.key} ${word === 'Pass' ? css.keyPass : css.keyFail} ${on ? css.keyOn : ''}`}
                data-writing-key={word.toLowerCase()}
                aria-pressed={on}
                aria-keyshortcuts={word === 'Pass' ? 'P' : 'F'}
                disabled={readOnly}
                onClick={() => onJudge(word)}
              >
                {on ? <VerdictMark verdict={word} /> : <span className={css.ring} aria-hidden="true" />}
                <span>{word}</span>
                {current && !readOnly && <Cap>{word === 'Pass' ? 'P' : 'F'}</Cap>}
              </button>
            );
          })}
        </div>
        {readOnly ? (
          note.trim() !== '' && <p className={css.noteRead} data-writing-note-read="">{note}</p>
        ) : (
          <textarea
            ref={(el) => { noteRef(el); grow(el); }}
            className={css.note}
            data-writing-note={piece.item.key}
            rows={1}
            value={note}
            placeholder={EVAL_WORDS.whyOptional}
            aria-label={`${EVAL_WORDS.whyOptional}: ${piece.caption}`}
            onChange={(event) => { onNote(event.target.value); grow(event.currentTarget); }}
          />
        )}
      </footer>
    </article>
  );
}

/* ---------------- THE DESK ---------------- */

type Mode = 'open' | 'answered' | 'sent';

/* HIS SEND IS KEPT BESIDE THE NOTE, as the eval screen keeps it (components/eval/EvalScreen `presses`): a desk drawn
 * again while the reply his press began is on its way still reads as sent and closes, and the same note opened again
 * after that close reads as answered. */
interface Press { attemptId: string; summary: string; at: number }
const presses = new Map<string, Press>();
const PRESS_HOLD_MS = 30_000;
const pressKey = (t: Pick<ReplyTarget, 'host' | 'lane' | 'note'>): string => `${t.host}\u0000${t.lane}\u0000${t.note}`;

/** THE SHEET AT HIS READING LINE, two fifths down the column; at the column's end, the last sheet whose head shows. */
function readingSheet(scroller: HTMLElement, sheets: readonly (HTMLElement | null)[]): number | null {
  const box = scroller.getBoundingClientRect();
  if (box.height <= 0) return null;
  const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4 && scroller.scrollTop > 0;
  let at: number | null = null;
  sheets.forEach((sheet, index) => {
    if (sheet === null) return;
    const top = sheet.getBoundingClientRect().top;
    if (atEnd ? top < box.bottom - 96 : top <= box.top + box.height * 0.4) at = index;
  });
  return at;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface DeskProps {
  form: AskForm;
  pieces: Piece[];
  /** The note's own words under its front matter. */
  body: string;
  target: ReplyTarget;
  sentReply?: string;
  onClose: () => void;
  rootRef: RefObject<HTMLDivElement>;
}

export function WritingDesk({ form, pieces, body, target, sentReply, onClose, rootRef }: DeskProps): JSX.Element {
  const scope = useReplyScopeIfMounted();
  if (scope === null) throw new Error('The writing desk needs its reply scope');
  const tip = useTip();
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
  const [at, setAt] = useKeptTile(target, () => 0, pieces.length);
  const [unlocked, setUnlocked] = useState(false);
  const [sentNow, setSentNow] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [copied, setCopied] = useState<{ key: string; how: Copied } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheets = useRef<(HTMLElement | null)[]>([]);
  const notes = useRef<(HTMLTextAreaElement | null)[]>([]);
  const wordsAt = useRef<Words[]>([]);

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
  const readOnly = mode !== 'open' || scope.sending;
  const unchanged = sentText !== null && text === sentText && scope.draft.trim() === '' && !uploaded;
  const empty = text === '' && scope.draft.trim() === '' && !uploaded;
  const canSend = mode === 'open' && !empty && !unchanged && !scope.sending && !scope.uploading && !scope.picking;
  const summary = sendSummary(form, answers);
  const sentSummary = sentNow ?? pressed?.summary ?? null;

  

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

  

  useEvalKeyOwner(rootRef);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, [rootRef]);

  const send = useCallback(() => {
    if (!canSend) return;
    setSentNow(summary);
    const before = replyAttemptSnapshot(target).attemptId;
    noteEvalSend(target.host, target.lane, text, reviewTally(form, answers), 'writing');
    scope.send(text);
    const begun = replyAttemptSnapshot(target).attemptId;
    if (begun !== null && begun !== before) presses.set(pressKey(target), { attemptId: begun, summary, at: Date.now() });
  }, [canSend, scope, summary, text, target]);

  /* ---- which sheet the keys act on ---- */
  const bringIn = (index: number): void => {
    const sheet = sheets.current[index];
    sheet?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  const goTo = (index: number): void => {
    const to = Math.max(0, Math.min(pieces.length - 1, index));
    setAt(to);
    bringIn(to);
  };
  const frame = useRef<number | null>(null);
  const onScroll = (): void => {
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const scroller = scrollRef.current;
      if (scroller === null) return;
      const reading = readingSheet(scroller, sheets.current);
      if (reading !== null) setAt(reading);
    });
  };
  useEffect(() => () => { if (frame.current !== null) window.cancelAnimationFrame(frame.current); }, []);

  const judge = (index: number, word: ReviewVerdict, how: { fromNote?: boolean } = {}): void => {
    const piece = pieces[index];
    if (readOnly || piece === undefined) return;
    const held = verdictOf(piece.item, answers);
    /* A chord from the note sets the mark and never takes back one the piece holds; a second press takes it back. */
    const next = held === word && how.fromNote !== true ? null : word;
    const after = withVerdict(piece.item, answers, next);
    setAnswers(after);
    setAt(index);
    if (next === null) return;
    /* A MARK MOVES ON to the next piece not yet judged, and brings it in; the last mark stays where he is. */
    const items = pieces.map((one) => one.item);
    const onward = nextUnjudged(items, index, after);
    if (onward !== null && onward !== index) {
      goTo(onward);
      if (how.fromNote === true) window.setTimeout(() => notes.current[onward]?.focus({ preventScroll: true }), 0);
    }
  };

  const copy = (index: number): void => {
    const piece = pieces[index];
    const words = wordsAt.current[index];
    if (piece === undefined || words === undefined || words.state !== 'ready') return;
    const key = piece.item.key;
    copyWords(words.words).then(
      () => setCopied({ key, how: 'copied' }),
      () => setCopied({ key, how: 'refused' }),
    );
  };
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = window.setTimeout(() => setCopied(null), COPY_SAID_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const node = event.target as HTMLElement | null;
    const tag = node?.tagName ?? '';
    const inField = tag === 'TEXTAREA' || tag === 'INPUT' || node?.isContentEditable === true;
    const noteAt = inField ? notes.current.findIndex((field) => field !== null && field === node) : -1;
    const inNote = noteAt >= 0;
    const piece = pieces[inNote ? noteAt : at];
    const action = evalKey(event, inField, false,
      inNote && piece !== undefined ? (noteOf(piece.item, answers) === '' ? 'empty' : 'words') : null);
    /* C COPIES the sheet he is reading: the one key this desk adds, read where the eval keys read nothing. */
    if (action === null && !inField && !event.metaKey && !event.ctrlKey && !event.altKey && (event.key === 'c' || event.key === 'C')) {
      event.preventDefault();
      copy(at);
      return;
    }
    if (action === null) return;
    if (action.kind === 'leaveField') {
      event.preventDefault();
      event.stopPropagation();
      node?.blur();
      rootRef.current?.focus({ preventScroll: true });
      return;
    }
    if (action.kind === 'send') {
      event.preventDefault();
      event.stopPropagation();
      send();
      return;
    }
    /* READING ON: Up and Down a few lines, Space a screen, as any page reads. A button keeps its own Space. */
    if (action.kind === 'scroll' || action.kind === 'play') {
      if (action.kind === 'play' && (tag === 'BUTTON' || tag === 'A')) return;
      const scroller = scrollRef.current;
      if (scroller === null) return;
      event.preventDefault();
      const by = action.kind === 'scroll' ? action.by * 96 : scroller.clientHeight * 0.85 * (event.shiftKey ? -1 : 1);
      scroller.scrollBy?.({ top: by, behavior: reducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    if (action.kind === 'zoom' || piece === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const index = inNote ? noteAt : at;
    if (action.kind === 'step') {
      goTo(index + action.step);
      if (inNote) window.setTimeout(() => notes.current[Math.max(0, Math.min(pieces.length - 1, index + action.step))]
        ?.focus({ preventScroll: true }), 0);
    } else if (action.kind === 'verdict' && (action.verdict === 'Pass' || action.verdict === 'Fail')) {
      judge(index, action.verdict, { fromNote: inNote });
    } else if (action.kind === 'note' && !readOnly) {
      const field = notes.current[index];
      if (field !== null && field !== undefined) {
        field.focus({ preventScroll: false });
        const end = field.value.length;
        try { field.setSelectionRange(end, end); } catch { /* a field that cannot hold a caret keeps focus only */ }
      }
    }
  };

  const shared = sharedQuestion(pieces);
  const lede = form.intro?.trim() || body.trim().split(/\n{2,}/)[0]?.trim() || '';
  const unshown = unshownLine(unshownCount(form));
  const consequence = [form.onSend, form.onDecide].filter((line): line is string => line !== null && line.trim() !== '');

  return (
    <div
      ref={rootRef}
      className={css.desk}
      data-stage-note="writing"
      data-writing-desk={mode}
      tabIndex={-1}
      aria-label={form.title}
      onKeyDown={onKeyDown}
    >
      <div ref={scrollRef} className={css.scroll} data-writing-scroll="" onScroll={onScroll}>
        <div className={css.column}>
          {(lede !== '' || shared !== null) && (
            <header className={css.brief} data-writing-brief="">
              {lede !== '' && <p className={css.lede}>{lede}</p>}
              {shared !== null && (
                <p className={css.ask}>
                  <span className={css.askText}>{shared.text}</span>
                  {shared.help !== null && shared.help.trim() !== '' && <span className={css.help}>{shared.help}</span>}
                </p>
              )}
            </header>
          )}
          {pieces.map((piece, index) => (
            <PieceSheet
              key={piece.item.key}
              piece={piece}
              index={index}
              total={pieces.length}
              door={door}
              tries={tries}
              verdict={verdictOf(piece.item, answers)}
              note={noteOf(piece.item, answers)}
              current={index === at && mode === 'open'}
              readOnly={readOnly}
              copied={copied !== null && copied.key === piece.item.key ? copied.how : null}
              sheetRef={(el) => { sheets.current[index] = el; }}
              noteRef={(el) => { notes.current[index] = el; }}
              wordsRef={(words) => { wordsAt.current[index] = words; }}
              onCurrent={() => setAt(index)}
              onJudge={(word) => judge(index, word)}
              onNote={(note) => setAnswers((was) => withNote(piece.item, was, note))}
              onCopy={() => copy(index)}
              onRetry={() => { door.recheck(); setTries((n) => n + 1); }}
            />
          ))}
          {unshown !== null && <p className={css.unshown}>{unshown}</p>}
        </div>
      </div>

      <footer className={css.foot} data-writing-foot={mode}>
        {mode === 'answered' && sent !== null && (
          <div className={css.footRow}>
            <p className={css.done} data-writing-answered={sent.replied || 'yes'}>{answeredOn(sent.replied)}</p>
            <button type="button" className={css.quiet} data-writing-change="" onClick={() => setUnlocked(true)}>
              {EVAL_WORDS.change}
            </button>
          </div>
        )}
        {mode === 'sent' && (
          <div className={css.footRow}>
            <p className={css.done} data-writing-sent={attempt} role="status">
              {attempt === 'queued'
                ? scope.attemptReason ?? `Queued for ${laneWords}.`
                : attempt === 'delivering' ? `${EVAL_WORDS.sending}.` : EVAL_WORDS.sent}
              {sentSummary !== null && <span className={css.doneSummary}>{sentSummary}</span>}
            </p>
            <button
              type="button"
              className={css.quiet}
              data-writing-close=""
              onClick={() => { presses.delete(pressKey(target)); onClose(); }}
            >
              {WRITING_WORDS.close}
            </button>
          </div>
        )}
        {mode === 'open' && (
          <>
            <div className={css.footRow}>
              <p className={css.summary} data-writing-summary="" role="status">{empty ? EVAL_WORDS.nothing : summary}</p>
              <div className={css.extra} data-reply-box={target.id} {...drop}>
                <ReplyAttachments />
                <ReplyField>
                  <textarea
                    className={`${askCss.frameField} ${askCss.fieldGrow}`}
                    data-reply-input={target.id}
                    data-writing-extra=""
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
                data-writing-send={target.id}
                data-ready={canSend ? '' : undefined}
                disabled={!canSend}
                aria-keyshortcuts="Meta+Enter Control+Enter"
                data-tip={tip(`${EVAL_WORDS.send} (Cmd Enter)`)}
                onClick={send}
              >
                <span>{scope.sending ? EVAL_WORDS.sending : sendLabel(form, answers)}</span>
                <span className={css.chord} aria-hidden="true">⌘↵</span>
              </button>
            </div>
            {attempt === 'failed' && <p className={css.fault} data-writing-not-sent="">{EVAL_WORDS.notSent}</p>}
            {consequence.length > 0 && <p className={css.consequence} data-writing-consequence="">{consequence.join(' ')}</p>}
          </>
        )}
      </footer>
    </div>
  );
}

/** One sheet with its words read: the hook lives here so each sheet reads its own piece. */
function PieceSheet(props: Omit<SheetProps, 'words'> & {
  door: DoorReading;
  tries: number;
  wordsRef: (words: Words) => void;
}) {
  const { door, tries, wordsRef, ...rest } = props;
  const words = usePieceWords(rest.piece, door, tries);
  wordsRef(words);
  return <Sheet {...rest} words={words} />;
}

/* ---------------- ON THE STAGE ---------------- */

function WritingStage({ row, note, text, form, pieces, onClose }: {
  row: AnswerRowRead;
  note: StageNote;
  text: string;
  form: AskForm;
  pieces: Piece[];
  onClose: () => void;
}) {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const rootRef = useRef<HTMLDivElement>(null);
  /* WHERE HIS REPLY GOES, built exactly as the eval's own tab builds it (components/inbox/EvalPane). */
  const target: ReplyTarget = {
    host: note.host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host: note.host, lane: row.lane }),
    id: rowId(row),
    generation: askGeneration(text),
    headline: rowAnswerHeadline(row),
  };
  const filing = target.generation ?? '';
  /* NO onDelivered: a send from here files the whole answer through the scope's own default (the store's
   * tickAnswerGroup), so the note leaves his inbox whole, as an eval sent from its own screen does. */
  return (
    <ReplyScope key={filing} target={target}>
      <WritingDesk
        key={filing}
        form={form}
        pieces={pieces}
        body={answerBody(text)}
        target={target}
        onClose={onClose}
        rootRef={rootRef}
        {...(row.reply === undefined ? {} : { sentReply: row.reply })}
      />
    </ReplyScope>
  );
}

export default function WritingPresenter({ where, row, note, onClose, today }: KindProps): JSX.Element {
  const text = row !== null && typeof row.body === 'string' ? row.body : null;
  const form = useMemo(() => (text === null ? null : answerAsk(text)), [text]);
  const pieces = useMemo(() => (form === null ? null : writingPieces(form)), [form]);
  if (where !== 'stage' || row === null || note === null || text === null || form === null || pieces === null) {
    return <>{today}</>;
  }
  return <WritingStage row={row} note={note} text={text} form={form} pieces={pieces} onClose={onClose} />;
}
