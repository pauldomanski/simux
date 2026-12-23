

import { noteEvalSend } from '../../../lib/hisSends';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  composeAskReply, initialPicks, OTHER, OTHER_LABEL, otherOn, recommendedLabel, togglePick,
  type AskForm, type AskQuestion,
} from '../../../lib/ask';
import { recallAsk, rememberAsk } from '../../../lib/askMemory';
import { useKeptTile } from '../../../lib/notePlace';
import { loadDoc } from '../../../lib/doc';
import { FILM_ELSEWHERE_WORDS, findFilmSource, isDoorPlayedKind } from '../../../lib/livePage';
import { preloadInOrder } from '../../../lib/roundPreload';
import { downloadMediaToDownloads, downloadSingleToDownloads } from '../../../lib/mediaReveal';
import { hasNativeShell } from '../../../lib/reveal';
import { failureText, reportFailure } from '../../../lib/alert';
import { useTip } from '../../../lib/tips';
import { healedAddress, mediaAddress } from '../../../lib/mediaDoor';
import {
  answeredOn, decisionQuestions, EVAL_WORDS, evalKey, nextUnjudged, noteOf, readSentAnswers, reviewItems, sendLabel,
  sendSummary, sentLines, verdictOf, withNote, withVerdict, type ReviewAnswers, type ReviewItem, type ReviewVerdict,
  type Size,
  reviewTally,
} from '../../../lib/evalReview';
import { pictureSizeLine } from '../../../lib/stageMedia';
import { useEvalKeyOwner } from '../../../lib/evalKeyOwner';
import { landedReplyFile, replyAttemptSnapshot, subscribeReplyAttempt } from '../../../lib/replyRetry';
import {
  askFileLocation, askImageLocation, grow, RECOMMEND_WORDS, ReplyAttachments, useReplyScopeIfMounted,
  type ReplyTarget,
} from '../../inbox/AskCard';
import { doorFile, posterFor, useMediaDoor, type DoorReading } from '../../inbox/GalleryQuestion';
import { EVAL_AUTO_CLOSE_MS } from '../../eval/EvalScreen';
import {
  captionParts, isChoiceQuestion, optionPicture, panelPickOf, picturePickOf, placeInQuestion, sentenceStart, stripGroups,
} from './lightTableParts.ts';
import { usePickPlace } from './pickPlace';
import PanelPick from './PanelPick';
import HeadGlyph from '../../avatar/HeadGlyph';
import keys from '../../lanestage/HeadKey.module.css';
import css from './Gallery.module.css';

/** Every word the light table draws that the eval screen does not already say. */
export const LIGHT_TABLE_WORDS = {
  pick: 'Your pick',
  pickCell: 'Go to your pick',
  trueSize: 'Show it at true size (1)',
  fitSize: 'Fit it to the stage (0)',
  passed: 'Passed',
  failed: 'Failed',
  noPick: 'Not picked yet',
  next: 'What happens next',
  pictures: 'The pictures',
} as const;

type Mode = 'open' | 'answered' | 'sent';

/* HIS PRESS OUTLIVES THE DRAWING: the stage may draw this note again while his answer is still being filed, and the
 * press it began is what says "Sent." there, as on the eval screen. */
interface Press { attemptId: string; summary: string; at: number }
const presses = new Map<string, Press>();
const PRESS_HOLD_MS = 30_000;
const pressKey = (t: Pick<ReplyTarget, 'host' | 'lane' | 'note'>): string => `${t.host}\u0000${t.lane}\u0000${t.note}`;

/* ---------------- A SINGLE VERDICT'S PICTURE, READ OFF ITS OWN HOST ---------------- */

type Load = { state: 'loading' } | { state: 'ready'; src: string } | { state: 'failed'; words?: string };

/** A single picture verdict's picture, read once per item through the same ownership rule as every file door. */
function useSinglePictures(items: readonly ReviewItem[], host: string, door: DoorReading): (key: string) => Load {
  const [loads, setLoads] = useState<Record<string, Load>>({});
  const wanted = items.filter((item) => item.item === null && (item.question.image ?? '').trim() !== '');
  const wantKey = wanted.map((item) => `${item.key}\u0000${item.question.image}`).join('\n');
  useEffect(() => {
    let live = true;
    for (const item of wanted) {
      const image = (item.question.image ?? '').trim();
      if (/^https:\/\//iu.test(image)) {
        setLoads((was) => ({ ...was, [item.key]: { state: 'ready', src: image } }));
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
      void loadDoc(location, 'image').then((read) => {
        if (live) setLoads((was) => ({ ...was, [item.key]: read.kind === 'image' ? { state: 'ready', src: read.src } : { state: 'failed' } }));
      }, () => { if (live) setLoads((was) => ({ ...was, [item.key]: { state: 'failed' } })); });
    }
    return () => { live = false; };
    // wantKey names every input that matters: the items and their pictures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey, host, door.state, door.origin]);
  return (key) => loads[key] ?? { state: 'loading' };
}

/* ---------------- THE MARKS ---------------- */

function VerdictDot({ verdict }: { verdict: ReviewVerdict | null }): JSX.Element {
  return (
    <span
      className={`${css.dot} ${verdict === 'Pass' ? css.dotPass : verdict === 'Fail' ? css.dotFail : ''}`}
      data-gallery-dot={verdict ?? 'none'}
      aria-hidden="true"
    />
  );
}

function LetterTile({ letter, size = 'large' }: { letter: string; size?: 'large' | 'small' }): JSX.Element {
  return <span className={size === 'large' ? css.letter : css.letterSmall} aria-hidden="true">{letter}</span>;
}

function Tick(): JSX.Element {
  return (
    <svg className={css.tick} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2.5 7.5 3 3 6-7" />
    </svg>
  );
}

/** The press on a control never takes the keys from the table, so P and F keep working after a click. */
function keepKeys(event: ReactMouseEvent): void {
  event.preventDefault();
}

/* ---------------- THE PICTURE ---------------- */

interface HeroProps {
  item: ReviewItem;
  full: string | null;
  thumb: string | null;
  zoom: 'fit' | 'actual';
  onZoom: () => void;
  onSize: (own: Size) => void;
  /** How wide the fitted picture stands, in the stage's pixels, for its facts line; null while it is not fitted. */
  onShown: (width: number | null) => void;
}

/** THE PICTURE, WHOLE: its frame is set from the note's own numbers before a byte lands, so nothing moves when it does;
 *  the thumb he has already seen stands in it at once, and the picture itself comes up over it when every byte is in. */
function Hero({ item, full, thumb, zoom, onZoom, onSize, onShown }: HeroProps): JSX.Element {
  const [landed, setLanded] = useState<string | null>(null);
  /* A SINGLE VERDICT'S PICTURE COMES WITH NO NUMBERS (its question names a file, never a size), so its frame takes the
   * picture's own shape the moment it lands, and stands at a calm 16 by 10 until then. */
  const [natural, setNatural] = useState<Size | null>(null);
  /* THE FRAME'S OWN WIDTH, watched, so the facts line says the size he is really shown, at any stage size. */
  const shownRef = useRef(onShown);
  shownRef.current = onShown;
  const watch = useRef<ResizeObserver | null>(null);
  const frameRef = useCallback((node: HTMLDivElement | null) => {
    watch.current?.disconnect();
    watch.current = null;
    if (node === null) { shownRef.current(null); return; }
    shownRef.current(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(() => { shownRef.current(node.clientWidth); });
    seen.observe(node);
    watch.current = seen;
  }, []);
  const ratio = itemRatio(item, natural);
  const frameStyle = { '--ratio': ratio.toFixed(5) } as CSSProperties;
  const picture = full === null ? null : (
    <img
      key={full}
      className={css.picture}
      src={full}
      alt={item.caption}
      draggable={false}
      data-gallery-picture={item.key}
      data-landed={landed === full ? 'yes' : 'no'}
      onLoad={(event) => {
        setLanded(full);
        const img = event.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          const size = { width: img.naturalWidth, height: img.naturalHeight };
          setNatural((was) => (was?.width === size.width && was.height === size.height ? was : size));
          onSize(size);
        }
      }}
    />
  );
  /* TRUE SIZE takes the very box the fitted picture stood in, and scrolls inside it, so nothing around it moves. */
  if (zoom === 'actual') {
    return (
      <div className={css.scroller} style={frameStyle} onClick={onZoom} onMouseDown={keepKeys} data-gallery-zoomed="" data-zoom="actual">
        {picture}
      </div>
    );
  }
  return (
    <div
      ref={frameRef}
      className={css.frame}
      style={frameStyle}
      onClick={onZoom}
      onMouseDown={keepKeys}
      data-gallery-frame={item.key}
      data-zoom="fit"
    >
      {thumb !== null && <img className={css.under} src={thumb} alt="" aria-hidden="true" draggable={false} />}
      {thumb === null && landed !== full && <span className={css.waiting} aria-hidden="true" />}
      {picture}
    </div>
  );
}

/** A picture's own shape: the note's numbers, else its file's once it has landed, else a calm 16 by 10. */
function itemRatio(item: Pick<ReviewItem, 'w' | 'h'>, own: Size | null | undefined): number {
  if (item.w > 0 && item.h > 0) return item.w / item.h;
  if (own !== null && own !== undefined && own.width > 0 && own.height > 0) return own.width / own.height;
  return 16 / 10;
}

/* ---------------- THE TABLE ---------------- */

export interface LightTableProps {
  form: AskForm;
  /** The note's own words under its front matter, or blank. */
  body: string;
  target: ReplyTarget;
  /** The reply he already sent, when there is one. */
  sentReply?: string;
  onClose: () => void;
  /** The sheet head's doors slot, where Download stands. */
  doorsSlot: HTMLElement | null;
}

export default function LightTable({ form, target, sentReply, onClose, doorsSlot }: LightTableProps): JSX.Element {
  const scope = useReplyScopeIfMounted();
  if (scope === null) throw new Error('The light table needs its reply scope');
  const tip = useTip();
  const door = useMediaDoor();
  const items = useMemo(() => reviewItems(form), [form]);
  const decisions = useMemo(() => decisionQuestions(form), [form]);
  const pickQuestion = useMemo(() => picturePickOf(form), [form]);
  const groups = useMemo(() => stripGroups(items), [items]);
  /* YOUR PICK IN THE INBOX (ask 1168cc): the place the panel lends under this note's own row, when the note's pick can
   * stand there. With it the stage walks the pictures alone; without it the pick is the stage's last stop. */
  const panelPick = useMemo(() => panelPickOf(form), [form]);
  const pickSlot = usePickPlace(panelPick === null ? null : target.id);
  const inPanel = pickSlot !== null && panelPick !== null;
  /* ONCE HIS PICK WAS PRESSED IN THE INBOX the stage keeps the inbox's layout while his answer goes, even when the
   * answered row leaves the inbox under it; a send that fails lets it go (below). */
  const [pressedInPanel, setPressedInPanel] = useState(false);
  const pickAside = inPanel || pressedInPanel;
  const stops = items.length + (decisions.length > 0 && !pickAside ? 1 : 0);
  const singles = useSinglePictures(items, target.host, door);

  /* THE REPLY ON FILE: the listing's, else the one his own landed answer left, so a note opened again before the
   * listing's sweep reads as answered. */
  const subscribeLanded = useCallback(
    (listener: () => void) => subscribeReplyAttempt(target, listener),
    [target.host, target.lane, target.note],
  );
  const readLanded = useCallback(() => landedReplyFile(target), [target.host, target.lane, target.note]);
  const landedFile = useSyncExternalStore(subscribeLanded, readLanded, readLanded);
  const onFile = sentReply ?? landedFile ?? undefined;
  const sent = useMemo(() => (onFile === undefined ? null : readSentAnswers(form, onFile)), [form, onFile]);

  /* HIS HALF FINISHED ANSWERS LIVE IN THE NOTE'S MEMORY, shared with the eval screen, so a note closed mid round opens
   * where he left it, whichever screen drew it. A note he answered opens on what he sent. */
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

  /* IT OPENS WHERE HE LEFT IT (lib/notePlace, kept by the note; the folding inbox, 13 Nov 2026), else ON THE FIRST
   * PICTURE NOT YET JUDGED, or on the pick once every picture is. */
  const [at, setAt] = useKeptTile(target, () => {
    if (items.length === 0) return 0;
    const first = verdictOf(items[0]!, answers) === null ? 0 : nextUnjudged(items, 0, answers);
    return first ?? (decisions.length > 0 ? items.length : 0);
  }, items.length + (decisions.length > 0 ? 1 : 0));
  /* With the pick in the inbox there is no pick stop on the stage: a table that opened on it shows the first picture. */
  const onPick = !pickAside && at >= items.length;
  const current = onPick ? undefined : items[at >= items.length ? 0 : at];
  useLayoutEffect(() => {
    if (pickAside && at >= items.length) setAt(0);
  }, [pickAside, at, items.length]);
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [own, setOwn] = useState<Record<string, Size>>({});
  useEffect(() => { setZoom('fit'); }, [at]);

  const [unlocked, setUnlocked] = useState(false);
  const [sentNow, setSentNow] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);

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
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  const send = useCallback(() => {
    if (!canSend) return;
    setSentNow(summary);
    const before = replyAttemptSnapshot(target).attemptId;
    noteEvalSend(target.host, target.lane, text, reviewTally(form, answers), 'table');
    scope.send(text);
    const begun = replyAttemptSnapshot(target).attemptId;
    if (begun !== null && begun !== before) presses.set(pressKey(target), { attemptId: begun, summary, at: Date.now() });
  }, [canSend, scope, summary, text, target]);

  /* THE PICTURES' ADDRESSES: the door's own for a round's picture and its thumb; a single verdict's, read off its host. */
  const fullOf = (item: ReviewItem): string | null => {
    if (item.item !== null) {
      return door.origin === null ? null : healedAddress(mediaAddress(door.origin, 'm', item.item.sha256), door.epoch, door.reload);
    }
    const load = singles(item.key);
    return load.state === 'ready' ? load.src : null;
  };
  const thumbOf = (item: ReviewItem): string | null => {
    if (item.item !== null) return posterFor(item.item, door);
    const load = singles(item.key);
    return load.state === 'ready' ? load.src : null;
  };

  /* EVERY PICTURE IS FETCHED AHEAD, from the one he is on outward, so the next is there before he moves. */
  const preloadKey = items.map((item) => fullOf(item) ?? '').join('\n');
  useEffect(() => {
    const order = [...items.slice(at), ...items.slice(0, at)]
      .map((item) => fullOf(item))
      .filter((address): address is string => address !== null && !address.startsWith('data:'));
    if (order.length === 0) return undefined;
    return preloadInOrder(order.map((address) => ({ kind: 'picture' as const, address })));
    // Asked again only when the addresses change, never on every step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadKey]);

  /* ---- JUDGING ---- */
  const judge = (item: ReviewItem, word: ReviewVerdict, fromNote = false): void => {
    if (readOnly) return;
    const held = verdictOf(item, answers);
    const next = held === word && !fromNote ? null : word;
    const after = withVerdict(item, answers, next);
    setAnswers(after);
    

    if (next === null) return;
    const index = items.indexOf(item);
    const onward = nextUnjudged(items, index, after);
    if (onward !== null) setAt(onward);
    else if (decisions.length > 0 && !pickAside) setAt(items.length);
    if (fromNote) rootRef.current?.focus({ preventScroll: true });
  };

  /* ---- ONE PRESS ON THE PICK IN THE INBOX SENDS (ask 1168cc): the pick goes into his answers and the whole answer,
   * every verdict and note with it, goes in the same press, composed exactly as Send composes it. The same answer he
   * already sent is not sent twice. ---- */
  const pickAndSend = (label: string): void => {
    if (panelPick === null || readOnly || scope.uploading || scope.picking) return;
    const picks = { ...answers.picks, [panelPick.id]: [label] };
    const next: ReviewAnswers = { ...answers, picks };
    const reply = composeAskReply(form, picks, answers.words, false, answers.marks);
    setAnswers(next);
    if (sentText !== null && reply === sentText && scope.draft.trim() === '' && !uploaded) {
      setUnlocked(false);
      return;
    }
    const said = sendSummary(form, next);
    setSentNow(said);
    setPressedInPanel(true);
    const before = replyAttemptSnapshot(target).attemptId;
    noteEvalSend(target.host, target.lane, reply, reviewTally(form, next), 'table');
    scope.send(reply);
    const begun = replyAttemptSnapshot(target).attemptId;
    if (begun !== null && begun !== before) presses.set(pressKey(target), { attemptId: begun, summary: said, at: Date.now() });
  };

  const step = (by: -1 | 1): void => {
    setAt((was) => Math.min(stops - 1, Math.max(0, was + by)));
  };

  const pickOption = (question: AskQuestion, label: string): void => {
    if (readOnly) return;
    setAnswers((was) => ({ ...was, picks: togglePick(question, was.picks, label) }));
  };

  const setWords = (questionId: string, value: string): void => {
    setAnswers((was) => ({ ...was, words: { ...was.words, [questionId]: value } }));
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const el = event.target as HTMLElement | null;
    const tag = el?.tagName ?? '';
    const inField = tag === 'TEXTAREA' || tag === 'INPUT' || el?.isContentEditable === true;
    const inNote = inField && current !== undefined && el === noteRef.current;
    /* ON THE PICK, A NUMBER PICKS THAT OPTION of the picture pick, as a decision card's numbers do. */
    if (onPick && !inField && !event.metaKey && !event.ctrlKey && !event.altKey && /^[1-9]$/.test(event.key)) {
      const question = pickQuestion ?? decisions.find((q) => isChoiceQuestion(q)) ?? null;
      const option = question?.options[Number(event.key) - 1];
      if (question !== null && option !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        pickOption(question, option.label);
      }
      return;
    }
    const action = evalKey(event, inField, false, inNote && current !== undefined ? (noteOf(current, answers) === '' ? 'empty' : 'words') : null);
    if (action === null) return;
    if (action.kind === 'leaveField') {
      event.preventDefault();
      event.stopPropagation();
      el?.blur();
      rootRef.current?.focus({ preventScroll: true });
      return;
    }
    if (action.kind === 'send') {
      event.preventDefault();
      event.stopPropagation();
      /* With the pick in the inbox, his press on the pick is the send. */
      if (!inPanel) send();
      return;
    }
    if (action.kind === 'play' && (tag === 'BUTTON' || tag === 'A')) return;
    if (action.kind === 'scroll') return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'step') { step(action.step); return; }
    if (action.kind === 'verdict') { if (current !== undefined) judge(current, action.verdict, inNote); return; }
    if (action.kind === 'note') { if (current !== undefined && !readOnly) noteRef.current?.focus(); return; }
    if (action.kind === 'play') { if (current !== undefined) setZoom((was) => (was === 'fit' ? 'actual' : 'fit')); return; }
    if (action.kind === 'zoom' && current !== undefined) setZoom(action.zoom === 'actual' || action.zoom === 'in' ? 'actual' : 'fit');
  };

  /* ---- DOWNLOAD, IN THE SHEET'S HEAD, for the picture he is on ---- */
  const [saving, setSaving] = useState(false);
  const save = (item: ReviewItem): void => {
    if (saving) return;
    const file = item.question.image ?? '';
    setSaving(true);
    const load = singles(item.key);
    const pressed = item.item !== null
      ? downloadMediaToDownloads(item.item.media, doorFile(item.item, door.origin))
      : downloadSingleToDownloads(file, askFileLocation(file, target.host), load.state === 'ready' ? load.src : null);
    void pressed
      .catch((error) => { reportFailure(EVAL_WORDS.saveFailed, failureText(error)); })
      .finally(() => { setSaving(false); });
  };
  const saveable = current !== undefined && (current.item !== null || (current.question.image ?? '').trim() !== '') && hasNativeShell();
  

  const headDoors = doorsSlot === null || current === undefined || !saveable ? null : createPortal(
    <button
      type="button"
      className={keys.key}
      data-gallery-download={current.key}
      aria-label={saving ? EVAL_WORDS.saving : EVAL_WORDS.save}
      data-tip={tip(saving ? EVAL_WORDS.saving : EVAL_WORDS.save)}
      aria-busy={saving || undefined}
      disabled={saving}
      onMouseDown={keepKeys}
      onClick={() => save(current)}
    >
      <HeadGlyph name="download" className={keys.glyph} />
    </button>,
    doorsSlot,
  );

  /* ---- THE PICTURE HE IS ON, AND UNDER IT, IN ITS COLUMN, ITS WORDS AND HIS VERDICT ---- */
  const verdict = current === undefined ? null : verdictOf(current, answers);
  const note = current === undefined ? '' : noteOf(current, answers);
  const parts = current === undefined ? null : captionParts(current.caption);
  const place = current === undefined ? null : placeInQuestion(items, at);
  const ownSize = current === undefined ? null : own[current.key] ?? (current.w > 0 && current.h > 0 ? { width: current.w, height: current.h } : null);
  const [shown, setShown] = useState<number | null>(null);
  /* THE NOTE FIELD IS MEASURED WHEN ITS WORDS CHANGE, NEVER ON EVERY DRAW (task 63, 24 Oct 2026: the hub press timed an
   * eval opening on the stage at 303 to 651 ms against 150). Its ref was a new function on every draw, so React detached
   * and attached it each time and `grow` forced the page's layout twice inside every commit (the hero's first width,
   * `setShown`, read in its own ref, draws this table again in that same commit). Measured in Chromium on the journeys'
   * window: one open wrote the field's height 16 times, and grow was 31 of the press's 84 ms of script at a quarter
   * speed (tests/evalStageNoteGrowChromium). The ref is now one function for the field's life, and the field is grown
   * when it mounts, when he types (its onChange) and when the picture he is on, or its words, change. */
  const noteField = useCallback((node: HTMLTextAreaElement | null) => { noteRef.current = node; }, []);
  useLayoutEffect(() => { grow(noteRef.current); }, [note, current?.key]);
  const facts = ownSize === null ? null
    : zoom === 'actual' ? pictureSizeLine(ownSize, 1)
      : shown === null || shown <= 0 ? `${ownSize.width} × ${ownSize.height}` : pictureSizeLine(ownSize, shown / ownSize.width);
  /* THE TASK OVER THE PICTURE, as the pair's stands over its two letters: what this group of pictures asks, and its
   * help, or the note's own intro, in one quiet line. */
  const taskOf = (question: AskQuestion): { title: string; help: string } => ({
    title: sentenceStart(question.text.trim()),
    help: sentenceStart(((question.help ?? '').trim() || (form.intro ?? '').trim())),
  });
  const task = current === undefined ? null : taskOf(current.question);
  /* The help line's room is kept for every picture once any of them has one, so the column never moves between them. */
  const helped = items.some((item) => taskOf(item.question).help !== '');
  

  const otherTasks = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ title: string; help: string }> = [];
    for (const item of items) {
      const said = taskOf(item.question);
      const key = `${said.title}\u0000${said.help}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(said);
    }
    return out;
    // taskOf reads the question and the note's intro only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, form.intro]);
  const taskRoomRef = useRef<HTMLDivElement | null>(null);
  /* The room stands while a picture is in front; on the pick it is gone, and it is read again when it is back. */
  const roomUp = !onPick && current !== undefined;
  useLayoutEffect(() => {
    const room = taskRoomRef.current;
    const table = rootRef.current;
    if (!roomUp || room === null || table === null) return undefined;
    const read = (): void => {
      const height = Math.ceil(room.getBoundingClientRect().height);
      /* A real layout only: a box with no layout (a test's document) keeps the sheet's own first guess. */
      if (height > 0) table.style.setProperty('--task-h', `${height}px`);
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(room);
    return () => { watch.disconnect(); };
  }, [roomUp]);

  /* ---- THE PICK: the options are the pictures themselves ---- */
  const pickView = !onPick ? null : (
    <div className={css.pick} data-gallery-pickview="">
      {decisions.map((question) => {
        const picked = answers.picks[question.id] ?? [];
        const isPicturePick = question === pickQuestion;
        const recommended = recommendedLabel(question);
        return (
          <section key={question.id} className={css.ask} data-gallery-question={question.id}>
            {question.section !== null && question.section.trim() !== '' && (
              <p className={css.eyebrow}>{question.section}</p>
            )}
            <h2 className={isPicturePick ? css.askTitle : css.askTitleSmall}>{sentenceStart(question.text.trim())}</h2>
            {question.help !== null && question.help.trim() !== '' && <p className={css.askHelp}>{sentenceStart(question.help.trim())}</p>}
            {question.kind === 'text' ? (
              <textarea
                className={css.words}
                rows={question.lines === 'many' ? 3 : 1}
                value={answers.words[question.id] ?? ''}
                readOnly={readOnly}
                placeholder={question.placeholder ?? EVAL_WORDS.ownWords}
                aria-label={question.text}
                data-gallery-words={question.id}
                onChange={(event) => setWords(question.id, event.target.value)}
              />
            ) : isPicturePick ? (
              <div className={css.options} role={question.kind === 'multi' ? 'group' : 'radiogroup'} aria-label={question.text}>
                {question.options.map((option, index) => {
                  const pictured = optionPicture(option, items);
                  const on = picked.includes(option.label);
                  const said = pictured === null ? null : verdictOf(pictured, answers);
                  const label = captionParts(option.label);
                  const src = pictured === null ? null : thumbOf(pictured);
                  return (
                    <button
                      key={option.label}
                      type="button"
                      className={`${css.option} ${on ? css.optionOn : ''}`}
                      role={question.kind === 'multi' ? 'checkbox' : 'radio'}
                      aria-checked={on}
                      data-gallery-option={option.label}
                      disabled={readOnly}
                      onMouseDown={keepKeys}
                      onClick={() => pickOption(question, option.label)}
                    >
                      <span
                        className={css.optionPicture}
                        style={{ '--ratio': pictured !== null && pictured.w > 0 && pictured.h > 0 ? (pictured.w / pictured.h).toFixed(5) : '1.6' } as CSSProperties}
                      >
                        {src !== null && <img src={src} alt="" draggable={false} />}
                        {src === null && label.letter !== null && <span className={css.optionLetterOnly}>{label.letter}</span>}
                        <span className={css.optionKey} aria-hidden="true">{index + 1}</span>
                        {on && <span className={css.optionCheck} aria-hidden="true"><Tick /></span>}
                      </span>
                      <span className={css.optionHead}>
                        {label.letter !== null && <LetterTile letter={label.letter} size="small" />}
                        <span className={css.optionName}>{label.name}</span>
                      </span>
                      {option.gloss !== null && <span className={css.optionGloss}>{sentenceStart(option.gloss)}</span>}
                      <span className={css.optionFoot}>
                        {said !== null && (
                          <span className={`${css.said} ${said === 'Pass' ? css.saidPass : css.saidFail}`}>
                            <VerdictDot verdict={said} />
                            {said === 'Pass' ? LIGHT_TABLE_WORDS.passed : LIGHT_TABLE_WORDS.failed}
                          </span>
                        )}
                        {recommended === option.label && <span className={css.recommend}>{RECOMMEND_WORDS}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className={css.chips} role={question.kind === 'multi' ? 'group' : 'radiogroup'} aria-label={question.text}>
                {[...question.options.map((o) => ({ label: o.label, gloss: o.gloss, value: o.label })),
                  ...(question.other ? [{ label: OTHER_LABEL, gloss: null, value: OTHER }] : [])].map((option) => {
                  const on = picked.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={`${css.chip} ${on ? css.chipOn : ''}`}
                      role={question.kind === 'multi' ? 'checkbox' : 'radio'}
                      aria-checked={on}
                      data-gallery-choice={option.label}
                      disabled={readOnly}
                      onMouseDown={keepKeys}
                      onClick={() => pickOption(question, option.value)}
                    >
                      <span className={css.chipLabel}>{option.label}</span>
                      {option.gloss !== null && <span className={css.chipGloss}>{sentenceStart(option.gloss)}</span>}
                      {recommended === option.value && <span className={css.recommend}>{RECOMMEND_WORDS}</span>}
                    </button>
                  );
                })}
                {otherOn(question, answers.picks) && (
                  <textarea
                    className={css.words}
                    rows={1}
                    value={answers.words[question.id] ?? ''}
                    readOnly={readOnly}
                    placeholder={EVAL_WORDS.ownWords}
                    aria-label={`${question.text}: ${OTHER_LABEL}`}
                    onChange={(event) => setWords(question.id, event.target.value)}
                  />
                )}
              </div>
            )}
          </section>
        );
      })}
      {!decisions.some((q) => q.kind === 'text') && (mode === 'open' || scope.draft !== '') && (
        <section className={css.ask}>
          <h2 className={css.askTitleSmall}>{EVAL_WORDS.anythingElse}</h2>
          <textarea
            className={css.words}
            rows={2}
            value={scope.draft}
            readOnly={readOnly}
            aria-label={EVAL_WORDS.anythingElse}
            data-gallery-draft=""
            onChange={(event) => scope.setDraft(event.target.value)}
            onPaste={scope.paste}
          />
        </section>
      )}
      {(form.onDecide !== null || form.onSend !== null) && (
        <section className={css.next}>
          <p className={css.eyebrow}>{LIGHT_TABLE_WORDS.next}</p>
          {form.onSend !== null && <p className={css.nextLine}>{form.onSend}</p>}
          {form.onDecide !== null && <p className={css.nextLine}>{form.onDecide}</p>}
        </section>
      )}
    </div>
  );

  /* ---- THE STRIP: every picture, grouped by the note's sections, then the pick ---- */
  /* The cell he is on is always in view in a long strip, moved by the strip's own scroll and never the page's. */
  const stripRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const cell = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (strip === null || strip === undefined || cell === null || cell === undefined) return;
    const edge = strip.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    if (box.left < edge.left) strip.scrollLeft -= edge.left - box.left + 8;
    else if (box.right > edge.right) strip.scrollLeft += box.right - edge.right + 8;
  }, [at]);
  const pickedOption = pickQuestion === null ? null : pickQuestion.options.find((o) => (answers.picks[pickQuestion.id] ?? []).includes(o.label)) ?? null;
  const pickedPicture = pickedOption === null ? null : optionPicture(pickedOption, items);
  /* A GROUP'S WORD STANDS OVER ITS PICTURES ONLY WHERE THERE IS MORE THAN ONE GROUP, or the pick's own cell beside
   * them: one row of pictures needs no "The pictures" over it. */
  const labelled = groups.length > 1 || (decisions.length > 0 && !pickAside);
  const strip = stops <= 1 ? null : (
    <nav ref={stripRef} className={css.strip} aria-label={EVAL_WORDS.strip} data-gallery-strip="">
      {groups.map((group, g) => (
        <div key={g} className={css.group}>
          {labelled && <p className={css.groupLabel}>{group.label ?? LIGHT_TABLE_WORDS.pictures}</p>}
          <div className={css.cells}>
            {group.at.map((index) => {
              const item = items[index]!;
              const cellVerdict = verdictOf(item, answers);
              const thumb = thumbOf(item);
              const letter = captionParts(item.caption).letter;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={css.cell}
                  aria-current={index === at ? 'true' : undefined}
                  aria-label={`${item.caption}${cellVerdict === null ? '' : `, ${cellVerdict === 'Pass' ? LIGHT_TABLE_WORDS.passed : LIGHT_TABLE_WORDS.failed}`}`}
                  data-gallery-stop={index}
                  style={{ '--ratio': item.w > 0 && item.h > 0 ? (item.w / item.h).toFixed(5) : '1.6' } as CSSProperties}
                  onMouseDown={keepKeys}
                  onClick={() => setAt(index)}
                >
                  {thumb !== null ? <img src={thumb} alt="" draggable={false} /> : <span className={css.waiting} aria-hidden="true" />}
                  {letter !== null && <span className={css.cellLetter} aria-hidden="true">{letter}</span>}
                  <VerdictDot verdict={cellVerdict} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {decisions.length > 0 && !pickAside && (
        <div className={css.group}>
          <p className={css.groupLabel}>{LIGHT_TABLE_WORDS.pick}</p>
          <div className={css.cells}>
            <button
              type="button"
              className={`${css.cell} ${css.pickCell}`}
              aria-current={onPick ? 'true' : undefined}
              aria-label={pickedOption === null ? LIGHT_TABLE_WORDS.pickCell : `${LIGHT_TABLE_WORDS.pick}: ${pickedOption.label}`}
              data-gallery-stop="pick"
              onMouseDown={keepKeys}
              onClick={() => setAt(items.length)}
            >
              {pickedPicture !== null && thumbOf(pickedPicture) !== null
                ? <img src={thumbOf(pickedPicture)!} alt="" draggable={false} />
                : <span className={css.pickMark} aria-hidden="true">{pickedOption === null ? '?' : (captionParts(pickedOption.label).letter ?? '')}</span>}
              {pickedOption !== null && <span className={css.pickTick} aria-hidden="true"><Tick /></span>}
            </button>
          </div>
        </div>
      )}
    </nav>
  );

  /* ---- THE ONE SEND, at the strip's end: the rail under the table is the strip and Send, side by side ---- */
  const replied = sent?.replied ?? '';
  const sendSide = (
    <div className={css.sendSide} data-gallery-send-bar={mode}>
      <div className={css.sendWords} aria-live="polite">
        {mode === 'sent' ? (
          <p className={css.sentLine}><Tick />{EVAL_WORDS.sent}</p>
        ) : mode === 'answered' ? (
          <p className={css.summary}>{answeredOn(replied)}</p>
        ) : attempt === 'failed' ? (
          <p className={css.failedLine}>{EVAL_WORDS.notSent}</p>
        ) : null}
        {/* WHILE HE JUDGES, THE STRIP IS THE COUNT (a dot per picture, the pick's own cell) and Send says how many it
          * sends, so the sentence is said to a screen reader only; once it is sent, or answered, it is said aloud. */}
        <p className={mode === 'open' && attempt !== 'failed' ? css.unseen : css.summary} data-gallery-summary="">
          {mode === 'sent' ? (sentNow ?? pressed?.summary ?? summary) : summary === '' ? EVAL_WORDS.nothing : summary}
        </p>
        <ReplyAttachments />
      </div>
      {mode === 'answered' ? (
        <button type="button" className={css.quiet} data-gallery-change="" onClick={() => setUnlocked(true)}>
          {EVAL_WORDS.change}
        </button>
      ) : mode === 'open' && (
        <button
          type="button"
          className={css.send}
          data-gallery-send=""
          disabled={!canSend}
          aria-busy={scope.sending || undefined}
          onMouseDown={keepKeys}
          onClick={send}
        >
          {scope.sending ? EVAL_WORDS.sending : sendLabel(form, answers)}
          <kbd className={css.sendCap}>{'\u2318'} Enter</kbd>
        </button>
      )}
    </div>
  );

  const stage = current === undefined || task === null ? null : (
    <>
      <div ref={taskRoomRef} className={css.taskRoom} data-gallery-task-room="">
        <header className={css.task} data-gallery-task="">
          <p className={css.taskTitle} data-tip={tip(task.title)}>{task.title}</p>
          {helped && <p className={css.taskHelp} data-tip={tip(task.help)}>{task.help}</p>}
        </header>
        {/* The note's other tasks, unseen, each in the same place: the room is the tallest of them (above). */}
        {otherTasks.filter((other) => other.title !== task.title || other.help !== task.help).map((other) => (
          <div key={`${other.title}\u0000${other.help}`} className={`${css.task} ${css.taskUnseen}`} aria-hidden="true">
            <p className={css.taskTitle}>{other.title}</p>
            {helped && <p className={css.taskHelp}>{other.help}</p>}
          </div>
        ))}
      </div>
      <Hero
        key={current.key}
        item={current}
        full={fullOf(current)}
        thumb={thumbOf(current)}
        zoom={zoom}
        onZoom={() => setZoom((was) => (was === 'fit' ? 'actual' : 'fit'))}
        onSize={(size) => setOwn((was) => (was[current.key]?.width === size.width ? was : { ...was, [current.key]: size }))}
        onShown={setShown}
      />
      <div className={css.itemBar} data-gallery-item={current.key} data-has-line={parts?.line != null ? '' : undefined}>
        <div className={css.itemLeft}>
          <div className={css.itemWords}>
            <h2 className={css.itemName} data-tip={tip(parts?.name)}>
              {parts?.letter != null && <LetterTile letter={parts.letter} />}
              <span className={css.itemNameText}>{sentenceStart(parts?.name ?? '')}</span>
            </h2>
            {parts?.line != null && <p className={css.itemLine} data-gallery-line="" data-tip={tip(parts.line)}>{sentenceStart(parts.line)}</p>}
            {facts !== null && (
              <button
                type="button"
                className={css.facts}
                data-gallery-facts=""
                data-tip={tip(zoom === 'fit' ? LIGHT_TABLE_WORDS.trueSize : LIGHT_TABLE_WORDS.fitSize)}
                aria-label={zoom === 'fit' ? LIGHT_TABLE_WORDS.trueSize : LIGHT_TABLE_WORDS.fitSize}
                onMouseDown={keepKeys}
                onClick={() => setZoom((was) => (was === 'fit' ? 'actual' : 'fit'))}
              >
                {facts}
              </button>
            )}
          </div>
          {strip !== null && (
            <div className={css.stripRow}>
              {place !== null && <span className={css.count} data-gallery-count="">{place}</span>}
              {strip}
            </div>
          )}
        </div>
        <div className={css.judge}>
          <div className={css.keys} role="group" aria-label={EVAL_WORDS.verdicts}>
            {(['Pass', 'Fail'] as const).map((word) => (
              <button
                key={word}
                type="button"
                className={`${css.key} ${word === 'Pass' ? css.keyPass : css.keyFail} ${verdict === word ? css.keyOn : ''}`}
                aria-pressed={verdict === word}
                data-gallery-verdict={word}
                disabled={readOnly}
                onMouseDown={keepKeys}
                onClick={() => judge(current, word)}
              >
                <span className={css.keyDot} aria-hidden="true" />
                {word}
                <kbd className={css.cap}>{word === 'Pass' ? 'P' : 'F'}</kbd>
              </button>
            ))}
          </div>
          {(!readOnly || note !== '') && (
            <label className={css.noteFrame}>
              <textarea
                ref={noteField}
                className={css.note}
                rows={1}
                value={note}
                readOnly={readOnly}
                placeholder={EVAL_WORDS.whyOptional}
                aria-label={`${EVAL_WORDS.whyOptional}: ${current.caption}`}
                data-gallery-note={current.key}
                onChange={(event) => { setAnswers(withNote(current, answers, event.target.value)); grow(event.target); }}
              />
              {note === '' && !readOnly && <kbd className={css.capQuiet}>N</kbd>}
            </label>
          )}
          {!inPanel && sendSide}
        </div>
      </div>
    </>
  );

  /* THE COLUMN'S MEASURE (Gallery.module.css, THE COLUMN'S RESERVE): the widest picture's shape sets its width, so it
   * never moves from picture to picture; the help line's room and the rail's are kept by the two marks below. */
  const wide = Math.max(...items.map((item) => itemRatio(item, own[item.key])));
  const railKind = stops <= 1 ? 'none' : labelled ? 'labels' : 'plain';
  useEffect(() => {
    if (attempt === 'failed') setPressedInPanel(false);
  }, [attempt]);
  return (
    <div
      ref={rootRef}
      className={css.table}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-stage-note="eval"
      data-kind-gallery={onPick ? 'pick' : 'picture'}
      data-gallery-mode={mode}
      data-gallery-pick-in={inPanel ? 'inbox' : pickAside ? 'sent' : 'stage'}
      data-help={helped ? '' : undefined}
      data-rail={railKind}
      data-send={inPanel ? undefined : ''}
      style={{ '--ratio-wide': wide.toFixed(5) } as CSSProperties}
    >
      <div className={css.body}>
        <div className={css.column} data-gallery-column="" data-on-pick={onPick ? '' : undefined}>
          {onPick ? pickView : stage}
          {onPick && (
            <footer className={css.rail}>
              {strip ?? <span className={css.railRoom} />}
              {sendSide}
            </footer>
          )}
        </div>
      </div>
      {headDoors}
      {pickSlot !== null && panelPick !== null && createPortal(
        <PanelPick
          form={form}
          question={panelPick}
          words={decisions.find((question) => question.kind === 'text') ?? null}
          items={items}
          answers={answers}
          thumbOf={thumbOf}
          mode={mode}
          failed={attempt === 'failed'}
          readOnly={readOnly}
          replied={replied}
          sentSummary={sentNow ?? pressed?.summary ?? summary}
          onPick={pickAndSend}
          onWords={setWords}
          onChange={() => setUnlocked(true)}
        />,
        pickSlot,
      )}
    </div>
  );
}
