import { queuedHeadline } from '../../lib/askWords';
import { waitSentence } from '../../lib/replyWaitWords';
import { isPublicEdition } from '../../lib/edition';



import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  useSyncExternalStore, useId, type ClipboardEvent, type ReactNode,
} from 'react';
import {
  answeredCount, clearMarks, clearQuestion, composeAskReply, initialPicks, introLine, isPill,
  markFor, marksWithPageWords, OTHER, OTHER_LABEL, otherOn, readSentReply, recommendedLabel, setMark, togglePick,
  type AskForm, type AskMark, type AskMarks, type AskPicks, type AskQuestion, type AskWords,
} from '../../lib/ask';
import { takePageWords, usePageWords } from '../../lib/pageAnswerWords';
import GalleryQuestion, { useMediaDoor } from './GalleryQuestion';
import { repeatsHead } from '../../lib/cardFold';
import { Fold, useFolding } from '../kinds/CardMore';
import { formHasSounds } from '../kinds/sound/soundSet';
import {
  forgetAsk, recallAsk, rememberAsk, subscribeAskMemory, type ReplyAttachment,
  keepDraft, keptDraft,
} from '../../lib/askMemory';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { uploadFile, type UploadProgress } from '../../lib/upload';
import { throttleProgress } from '../../lib/uploadProgress';
import { planPaste, savePastedImageForLane, pastedImageFailure } from '../../lib/pastedImage';
import { registerDropSurface } from '../../lib/nativeDrop';
import { failureText, reportFailure } from '../../lib/alert';
import { sendReply, type ReplyOutcome } from '../../lib/reply';
import { replyBoxText } from '../../lib/replyGrammar';
import {
  beginReplyAttempt,
  replyAttemptSnapshot,
  subscribeReplyAttempt,
  type ReplyAttemptSnapshot,
} from '../../lib/replyRetry';
import {
  answeredLine, ASK_LABELS, ASK_PATH_WORDS, ASK_SENTENCES, droppedSentence, roundSentLine, roundStatus,
  sendLabel,
} from '../../lib/askWords';
import { loadDoc } from '../../lib/doc';
import { FILM_ELSEWHERE_WORDS, findFilmSource } from '../../lib/livePage';
import { singleFileKind } from '../../lib/evalReview';
import { DECISION_WORDS, DEADLINE_TICK_MS, deadlineLine } from '../../lib/decisionDeadline';
import { downloadSingleToDownloads } from '../../lib/mediaReveal';
import { hasNativeShell } from '../../lib/reveal';
import { docKind } from '../../lib/openTarget';
import { linkTarget } from '../../lib/termLinks';
import { useTip } from '../../lib/tips';
import { useStore } from '../../store/useStore';
import type { ReadableLocation } from '../../types/estate';
import { forgetReplyPicture, keepReplyPicture, replyUploadOf } from '../terminal/card-foot-looks/replyPictures';
import ReplyChips from '../terminal/card-foot-looks/ReplyChips';
import { useReplyFade } from '../terminal/card-foot-looks/replyFade';
import { useLaneNames } from '../../lib/laneNames';
import { laneWordsFor } from '../../lib/laneWords';
import css from './AskCard.module.css';
import { isSendKey } from '../../lib/sendKeys';
import UnreadPart from './UnreadPart';

/** Everything a reply needs to know about where it is going. One object because
 *  the three fields travel together everywhere and a component that took them
 *  apart would be four arguments from getting one of them wrong. */
export interface ReplyTarget {
  /** The box the note was filed on. Blank is the workspace server. */
  host: string;
  /** The lane that filed it, which is the lane the reply is typed into. */
  lane: string;
  /** The note's own file name, which the reply file names and sorts beside. */
  note: string;
  /** The one line this note leads with on the row he is reading, which is the
   *  line the lane is told it is being answered about. Blank is allowed and is
   *  a note with no line of its own: `lib/reply.replyFrame` then frames on the
   *  path alone rather than typing a named absence at a lane. */
  headline: string;
  /** The lane's pane, or blank when the lane is not on screen here. Blank is a
   *  refusal with a sentence, never a silent no-op: see `lib/reply.typeReply`. */
  ptyId: string;
  /** The row's id, so every hook on this card belongs to one message. */
  id: string;
  /** Which filing of this file name, from the row's body; see lib/askMemory.
   *  Absent when the caller has no body, and then the name stands alone. */
  generation?: string;
}

export interface ReplyScopeValue {
  draft: string;
  setDraft: (draft: string) => void;
  answers: string;
  setAnswers: (answers: string) => void;
  sending: boolean;
  attachmentLocked: boolean;
  attachments: readonly ReplyAttachment[];
  uploading: boolean;
  picking: boolean;
  addFiles: (paths: string[]) => void;
  pickFiles: () => void;
  paste: (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  removeAttachment: (id: number) => void;
  /** A refused upload, tried again exactly as the first try (the card foot's Try again, ../terminal/card-foot-looks). */
  retryAttachment?: (id: number) => void;
  attemptState: ReplyDisplayState;
  attemptReason?: string;
  send: (answers: string, options?: ReplySendOptions) => void;
}

/** Observe the exact combined reply after its filing completes. */
export interface ReplySendOptions {
  onFiled?: (filed: boolean, text: string, state: ReplyOutcome['state']) => void;
}

let attachmentSerial = 0;
const NO_ATTACHMENTS: readonly ReplyAttachment[] = [];
const UPLOAD_TIP = 'Upload files from this Mac to this lane, and put their paths in the reply';

const ReplyContext = createContext<ReplyScopeValue | null>(null);

type ReplyDisplayState =
  | 'idle'
  | 'submitting'
  | 'queued'
  | 'delivering'
  | 'delivered'
  | 'failed';

function replyDisplayState(attempt: ReplyAttemptSnapshot): ReplyDisplayState {
  if (attempt.state !== 'settled') return attempt.state;
  return attempt.outcome;
}

function attachmentIntakeLocked(attempt: ReplyAttemptSnapshot): boolean {
  return attempt.state !== 'idle'
    && !(attempt.state === 'settled' && attempt.outcome === 'failed');
}

/** One note owns one complete reply, even though it offers more than one door. */
export function ReplyScope(
  {
    target, children, onDelivered, onHold,
  }: {
    target: ReplyTarget; children: ReactNode; onDelivered?: () => boolean;
    

    onHold?: (holding: boolean) => void;
  },
) {
  /* THE DRAFT SURVIVES A FOLD. It is read back from the note's memory on mount
   * and written there on every change, so a row folded mid sentence unfolds
   * with the sentence. See lib/askMemory for why the memory lives beside the
   * note and not in this component. */
  const [draft, setDraftState] = useState(() => recallAsk(target)?.draft ?? keptDraft(target));
  const setDraft = useCallback((next: string) => {
    rememberAsk(target, { draft: next });
    keepDraft(target, next);
    setDraftState(next);
  }, [target.host, target.lane, target.note, target.generation]);
  const [answers, setAnswers] = useState('');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  

  const subscribe = useCallback(
    (listener: () => void) => subscribeReplyAttempt(target, listener),
    [target.host, target.lane, target.note],
  );
  const snapshot = useCallback(
    () => replyAttemptSnapshot(target, { asides: false }),
    [target.host, target.lane, target.note],
  );
  const attempt = useSyncExternalStore(subscribe, snapshot, snapshot);
  const attemptState = replyDisplayState(attempt);
  const sending = attempt.state === 'submitting';
  const attachmentLocked = attachmentIntakeLocked(attempt);
  const readMemory = useCallback(() => recallAsk(target),
    [target.host, target.lane, target.note, target.generation]);
  const memory = useSyncExternalStore(subscribeAskMemory, readMemory, readMemory);
  const attachments = memory?.attachments ?? NO_ATTACHMENTS;
  const uploading = attachments.some((item) => item.state === 'uploading');
  const [picking, setPicking] = useState(false);
  const pickerOpen = useRef(false);
  const changeAttachments = useCallback((change: (items: readonly ReplyAttachment[]) => readonly ReplyAttachment[]) => {
    rememberAsk(target, { attachments: change(recallAsk(target)?.attachments ?? NO_ATTACHMENTS) });
  }, [target.host, target.lane, target.note, target.generation]);
  const removeAttachment = useCallback((id: number) => {
    changeAttachments((items) => items.filter((item) => item.id !== id));
    forgetReplyPicture(id);
  }, [changeAttachments]);
  /* ONE UPLOAD RUNNER, for a new chip and for Try again (../terminal/card-foot-looks). */
  const run = useCallback((id: number, upload: (progress: UploadProgress) => Promise<string>) => {
    const finish = (result: Partial<ReplyAttachment>) => {
      // A removed chip, forgotten note, or older filing cannot reappear.
      if (!recallAsk(target)?.attachments?.some((item) => item.id === id)) return;
      changeAttachments((items) => items.map((item) => item.id === id ? { ...item, ...result } : item));
    };
    // The chip's bar, a few times a second at most, and only while it uploads.
    const progress = throttleProgress((sent, total) => {
      if (!recallAsk(target)?.attachments?.some((item) => item.id === id && item.state === 'uploading')) return;
      changeAttachments((items) => items.map((item) => item.id === id && item.state === 'uploading'
        ? { ...item, sent, total } : item));
    });
    void upload(progress).then(
      (path) => finish({ state: 'uploaded', path }),
      (error) => finish({ state: 'refused', failure: pastedImageFailure(error) }),
    );
  }, [changeAttachments, target.host, target.lane, target.note, target.generation]);
  /** A new chip, uploading; its id. */
  const attach = useCallback((name: string, upload: (progress: UploadProgress) => Promise<string>): number | null => {
    if (attachmentIntakeLocked(replyAttemptSnapshot(target, { asides: false }))) return null;
    const id = ++attachmentSerial;
    changeAttachments((items) => [...items, { id, name, state: 'uploading' }]);
    run(id, upload);
    return id;
  }, [changeAttachments, run, target.host, target.lane, target.note, target.generation]);
  /* TRY AGAIN: the same upload, kept beside the chip at the paste or the pick (../terminal/card-foot-looks/replyPictures),
   * for the same chip, from the start. */
  const retryAttachment = useCallback((id: number) => {
    const upload = replyUploadOf(id);
    if (upload === undefined || attachmentIntakeLocked(replyAttemptSnapshot(target, { asides: false }))) return;
    if (!recallAsk(target)?.attachments?.some((item) => item.id === id && item.state === 'refused')) return;
    changeAttachments((items) => items.map((item) => item.id === id
      ? { id: item.id, name: item.name, state: 'uploading' } : item));
    run(id, upload);
  }, [changeAttachments, run, target.host, target.lane, target.note, target.generation]);
  const addFiles = useCallback((paths: string[]) => {
    if (attachmentLocked) return;
    for (const path of paths.filter(Boolean)) {
      const upload = async (progress: UploadProgress): Promise<string> => {
        const result = await uploadFile(target.host, target.lane, path, progress);
        if (result.kind === 'uploaded') return result.remotePath;
        /* THE CORE'S OWN SENTENCE, which says why ("This file is 1.3 GB, too
         * large to upload."); the app's sentence stands in only for a refusal
         * that came back empty. */
        throw new Error(result.kind === 'transportMissing'
          ? 'SSH is not installed on this Mac, so the file could not be uploaded.'
          : result.detail.trim() || 'SIMUX could not upload this file. Try again.');
      };
      const id = attach(path.split('/').pop() || path, upload);
      if (id !== null) keepReplyPicture(id, path, upload);
    }
  }, [attach, attachmentLocked, target.host, target.lane]);
  const paste = useCallback((event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const plan = planPaste(event.clipboardData);
    if (plan.kind !== 'image') return;
    event.preventDefault();
    event.stopPropagation();
    if (attachmentLocked) return;
    // Inbox notes live on an estate host. A blank host is the default server.
    const upload = (): Promise<string> => savePastedImageForLane(
      target.lane, plan.blob, plan.mime, new Date(), { host: target.host, remote: true },
    );
    const id = attach('pasted image', upload);
    if (id !== null) keepReplyPicture(id, plan.blob, upload);
  }, [attach, attachmentLocked, target.host, target.lane]);
  const pickFiles = useCallback(() => {
    if (pickerOpen.current || attachmentLocked) return;
    pickerOpen.current = true;
    setPicking(true);
    void openFileDialog({ multiple: true, title: 'Upload to this agent' }).then((picked) => {
      addFiles((Array.isArray(picked) ? picked : picked ? [picked] : [])
        .filter((path): path is string => typeof path === 'string'));
    }).catch((error) => {
      reportFailure('The file picker did not open.', failureText(error));
    }).finally(() => {
      pickerOpen.current = false;
      if (live.current) setPicking(false);
    });
  }, [addFiles, attachmentLocked]);
  const archivedAttempt = useRef<string | null>(null);
  

  const archiveDelivered = useCallback((attemptId: string, landed: boolean) => {
    /* THE DRAFT CLEARS ONCE; THE GROUP IS TICKED EVERY TIME. A reply that
     * queued has already ticked its group, but a filing that arrives WHILE it
     * waits joins the same group and must leave with it when the delivery is
     * accepted, which is the contract `groupsNow` in the pane keeps. So the
     * ref guards only the draft, and the tick runs again on delivery; ticking
     * a cleared group again writes nothing new. */
    if (archivedAttempt.current !== attemptId) {
      archivedAttempt.current = attemptId;
      if (live.current) setDraftState('');
      /* AND IN THE NOTE'S MEMORY, where the draft lives while the card is
       * folded or gone. Clearing only this component's copy left the sent
       * words in the memory, so a card that mounted again while the reply
       * waited in the queue came back holding a message he had already sent.
       * The words and the attachment paths are safe in the outbox and the reply
       * file by now, so the chips go with them. */
      rememberAsk(target, { draft: '', attachments: [] });
      keepDraft(target, '');
    }
    /* Keep local picks until delivery lands. The outbox never reopens the note. */
    if (landed) { forgetAsk(target); keepDraft(target, ''); }
    

    if (!onDelivered?.()) {
      useStore.getState().tickAnswerGroup(target.lane, target.note, target.host);
    }
  }, [onDelivered, target.host, target.lane, target.note, target.generation]);

  const send = useCallback((picked: string, options?: ReplySendOptions) => {
    const items = recallAsk(target)?.attachments ?? NO_ATTACHMENTS;
    if (items.some((item) => item.state === 'uploading') || pickerOpen.current) return;
    /* The option, his note and his attachments become one body in the shared
     * reply grammar (lib/replyGrammar), the same bytes the phone API sends. */
    const text = replyBoxText(
      picked,
      draft,
      items.flatMap((item) => item.state === 'uploaded' && item.path ? [item.path] : []),
    );
    if (text === '' || sending) return;
    /* THE ANSWER LINE HOLD (walk A ta209341, 27 Oct 2026): the row is told before anything redraws, so it can keep the
     * height it has now while the note swaps its keys for his settled answer, and let it go if the send fails. */
    onHold?.(true);
    let released = false;
    const release = (): void => { if (!released) { released = true; onHold?.(false); } };
    const started = beginReplyAttempt(target);
    let stop: () => void = () => undefined;
    let ownsAttempt = false;
    const observe = () => {
      const current = replyAttemptSnapshot(target, { asides: false });
      if (current.attemptId !== started.attemptId) {
        if (ownsAttempt) stop();
        return;
      }
      if (current.state === 'queued') {
        archiveDelivered(started.attemptId, false);
        return;
      }
      if (current.state !== 'settled') return;
      stop();
      if (current.outcome === 'delivered') archiveDelivered(started.attemptId, true);
      else release();
    };
    stop = subscribeReplyAttempt(target, observe);
    void started.ready.then(async (ready) => {
      if (!ready) {
        stop();
        release();
        return;
      }
      ownsAttempt = true;
      const out = await sendReply({ ...target, text, attemptId: started.attemptId });
      options?.onFiled?.(out.filed.kind === 'done', text, out.state);
      observe();
    }, () => { stop(); release(); });
  }, [archiveDelivered, draft, onHold, sending, target]);

  /* The lane is named as the rail names it, never by its address (lib/laneWords, over the one table in lib/laneNames). */
  const namer = useLaneNames();
  const projects = useStore((s) => s.projects);
  return (
    <ReplyContext.Provider value={{
      draft, setDraft, answers, setAnswers, sending, attemptState, send,
      attachments, uploading, picking, addFiles, pickFiles, paste, removeAttachment, attachmentLocked, retryAttachment,
      attemptReason: attempt.state === 'queued' ? waitSentence(laneWordsFor(namer, projects, target.lane, target.host), attempt.why, isPublicEdition()) : undefined,
    }}>
      {children}
    </ReplyContext.Provider>
  );
}

function useReplyScope(): ReplyScopeValue {
  const scope = useContext(ReplyContext);
  if (scope === null) throw new Error('Reply controls need one reply scope');
  return scope;
}

/** The scope when one stands above this drawing, or null. The decision list
 *  presses through the row's own scope; the same drawing anywhere scopeless
 *  stays a reading, asking rather than throwing. */
export function useReplyScopeIfMounted(): ReplyScopeValue | null {
  return useContext(ReplyContext);
}



export const DECISION_KEY_EVENT = 'dmux-decision-key';

/** Only the four keys the inbox listens for carry a number. */
export const DECISION_KEYS = 4;

/** How long a keyed pick waits for Undo before it sends. The words say five
 *  seconds; the suite shortens the wait, never the words. */
let decisionKeyHold = 5000;

export function setDecisionKeyHoldForTest(ms: number): void {
  decisionKeyHold = ms;
}



export interface DecisionTerms {
  /** The default option's index counted from 0, or null. */
  defaultIndex: number | null;
  /** The deadline as epoch ms, or null. */
  deadline: number | null;
  /** When the note records that the agent took the default, as epoch ms, or null. */
  taken?: number | null;
  answered: boolean;
}

const NO_TERMS: DecisionTerms = { defaultIndex: null, deadline: null, taken: null, answered: false };

/** The explicit choices and send door on one decision note. Body bullets never
 *  enter here. A choice stays local until the door is pressed, or until a
 *  number key's hold runs out. */
export function DecisionOptions(
  { options, target, terms = NO_TERMS }: {
    options: readonly string[];
    target: ReplyTarget;
    terms?: DecisionTerms;
  },
) {
  const scope = useReplyScope();
  const tip = useTip();
  const [picked, setPicked] = useState<string | null>(null);
  /* ANSWERED THE MOMENT HE SENDS, not only once the row's record says so: a
   * send in flight or delivered already is his answer, and a failed one is
   * not, so the default and the deadline come back with the card. */
  const answered = terms.answered
    || (scope.attemptState !== 'idle' && scope.attemptState !== 'failed');
  const timed = terms.deadline !== null && terms.defaultIndex !== null && !answered;
  /* THE TIME LEFT IS READ AGAIN AT MOST ONCE A MINUTE, and only while a line
   * that counts down stands on the card. */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!timed) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), DEADLINE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [timed]);
  const line = deadlineLine({
    options, defaultIndex: terms.defaultIndex, deadline: terms.deadline, taken: terms.taken ?? null, answered, now,
  });
  const defaultShown = answered ? null : terms.defaultIndex;
  /* A PICK MADE BY ITS NUMBER KEY, WAITING TO SEND. A sent reply cannot be
   * taken back (the lane has typed it by then), so the undo is a HOLD: the
   * send runs when the hold lapses, and Undo puts the card back as it was. */
  const [held, setHeld] = useState<{ option: string; prior: string | null } | null>(null);
  const heldNow = useRef(held);
  heldNow.current = held;
  const holdTimer = useRef<number | null>(null);
  const sendNow = useRef(scope.send);
  sendNow.current = scope.send;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const stopHold = useCallback(() => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  const release = useCallback(() => {
    stopHold();
    const waiting = heldNow.current;
    heldNow.current = null;
    setHeld(null);
    if (waiting) sendNow.current(waiting.option);
  }, [stopHold]);
  const undo = useCallback(() => {
    stopHold();
    const waiting = heldNow.current;
    heldNow.current = null;
    setHeld(null);
    if (waiting) setPicked(waiting.prior);
  }, [stopHold]);
  /* A card that leaves while a pick waits sends it: the key was his word to
   * send, and folding the note is not an Undo. */
  useEffect(() => () => {
    stopHold();
    const waiting = heldNow.current;
    heldNow.current = null;
    if (waiting) sendNow.current(waiting.option);
  }, [stopHold]);
  const busy = scope.sending || scope.uploading || scope.picking;
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const pickedNow = useRef(picked);
  pickedNow.current = picked;
  /* A LAYOUT EFFECT, so the listener stands before the inbox's own layout
   * effect replays a key pressed on a folded note that has just opened. */
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;
    const onKey = (event: Event) => {
      const option = options[((event as CustomEvent<number>).detail ?? 0) - 1];
      if (option === undefined || busyNow.current) return;
      stopHold();
      const prior = heldNow.current ? heldNow.current.prior : pickedNow.current;
      const next = { option, prior };
      heldNow.current = next;
      setHeld(next);
      setPicked(option);
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null;
        release();
      }, decisionKeyHold);
    };
    card.addEventListener(DECISION_KEY_EVENT, onKey);
    return () => card.removeEventListener(DECISION_KEY_EVENT, onKey);
  }, [options, release, stopHold]);
  const note = scope.draft.trim() !== '';
  const hasAttachment = scope.attachments.some((item) => item.state === 'uploaded');
  const shut = (picked === null && !note && !hasAttachment) || busy;
  /* UNDER ITS ROW IN THE INBOX "Nothing is picked yet." is not drawn (lib/cardFold): the shut Send says it. */
  const folding = useFolding();
  /* ENTER IN HIS NOTE presses Send, and does nothing while that door is shut. */
  const sendByEnter = (): void => { if (!shut) { if (heldNow.current) release(); else scope.send(picked ?? ''); } };
  return (
    <div data-decision-card={target.id} ref={cardRef}>
      <div className={css.rows} data-decision-options={String(options.length)} role="radiogroup">
        {options.map((option, index) => {
          const on = picked === option;
          return (
            <button
              key={option}
              type="button"
              className={`${css.option} ${on ? css.optionOn : ''}`}
              role="radio"
              aria-checked={on}
              disabled={scope.sending}
              data-decision-option=""
              data-decision-key={index < DECISION_KEYS ? String(index + 1) : undefined}
              aria-keyshortcuts={index < DECISION_KEYS ? String(index + 1) : undefined}
              data-decision-option-pressed={on ? '' : undefined}
              onClick={() => {
                if (heldNow.current) undo();
                setPicked(on ? null : option);
              }}
            >
              <OptionMark round on={on} />
              <span className={css.optionText}>{option}</span>
              {defaultShown === index && (
                <span className={css.recommend} data-decision-default="">{DECISION_WORDS.defaultTag}</span>
              )}
            </button>
          );
        })}
      </div>
      {line && (
        <p
          className={`${css.deadline} ${line.soon ? css.deadlineSoon : ''}`}
          data-decision-deadline={line.taken ? 'taken' : line.passed ? 'passed' : line.soon ? 'soon' : 'ahead'}
        >
          {line.text}
          {line.left !== null && (
            <>
              {' '}
              <span className={css.deadlineLeft} data-decision-left="">{line.left}</span>
            </>
          )}
        </p>
      )}
      <AskNote target={target} onEnter={sendByEnter} />
      <div className={css.foot}>
        <div className={css.doors}>
          {held && (
            <>
              <button
                type="button"
                className={css.undo}
                data-decision-undo={target.id}
                onClick={undo}
              >
                {ASK_LABELS.undo}
              </button>
              <span className={css.nothing} data-decision-held="" role="status">
                {ASK_SENTENCES.decisionHeld}
              </span>
            </>
          )}
          <button
            type="button"
            className={css.door}
            data-decision-send={target.id}
            disabled={shut}
            aria-label={sendLabel(picked === null ? 0 : 1, note)}
            data-tip={tip(ASK_LABELS.send)}
            onClick={() => { if (heldNow.current) release(); else scope.send(picked ?? ''); }}
          >
            {scope.sending ? ASK_LABELS.sending : ASK_LABELS.send}
          </button>
          {picked === null && !note && !hasAttachment && !folding && (
            <span className={css.nothing} data-decision-nothing="">
              {ASK_SENTENCES.nothingPicked}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** The words beside the asker's default. Said once, in lib/askWords. */
export const RECOMMEND_WORDS = ASK_LABELS.recommend;

/** The words in a "Something else" box before he types. */
const OWN_WORDS_PLACEHOLDER = ASK_LABELS.ownWords;

/** The mark at the left of a full width option row.
 *
 *  DRAWN AND NEVER TYPED, the rule every mark in this app keeps: a glyph
 *  character is text to the contrast audit, would be measured as text, and
 *  would fail the gate for a shape that carries no reading. A square for a
 *  multi select and a circle for a single one, which is the difference the
 *  screenshots draw and the only thing that tells the two rows apart. */
function OptionMark({ round, on }: { round: boolean; on: boolean }) {
  return (
    <span className={`${css.mark} ${round ? css.round : css.square} ${on ? css.markOn : ''}`} aria-hidden="true">
      {on && <span className={css.markFill} />}
    </span>
  );
}

/** One full width row: the mark, the label, the gloss, and the asker's word
 *  when this is the option he'd pick. */
function OptionRow(
  { question, label, gloss, recommended, on, onPick }:
  {
    question: AskQuestion; label: string; gloss: string | null; recommended: boolean;
    on: boolean; onPick: () => void;
  },
) {
  const round = question.kind !== 'multi';
  return (
    <button
      type="button"
      className={`${css.option} ${on ? css.optionOn : ''}`}
      data-ask-option={label}
      data-ask-for={question.id}
      role={round ? 'radio' : 'checkbox'}
      aria-checked={on}
      onClick={onPick}
    >
      <OptionMark round={round} on={on} />
      <span className={css.optionText}>
        {label}
        {gloss !== null && (
          <span className={css.gloss} data-ask-gloss="">{gloss}</span>
        )}
      </span>
      {recommended && (
        <span className={css.recommend} data-ask-recommend={label}>{RECOMMEND_WORDS}</span>
      )}
    </button>
  );
}



function OwnWords(
  { question, value, many, placeholder, onChange, mark, onEnter }:
  {
    question: AskQuestion; value: string; many: boolean; placeholder: string;
    onChange: (text: string) => void; mark: 'text' | 'other' | 'notes';
    /** The card's own send, run on Enter; the card decides whether it may go. */
    onEnter?: () => void;
  },
) {
  

  const onKeyDown = onEnter === undefined ? undefined : (event: React.KeyboardEvent): void => {
    if (!isSendKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    onEnter();
  };
  const shared = {
    className: many ? css.area : css.field,
    value,
    placeholder,
    'aria-label': mark === 'notes' ? `${ASK_LABELS.evalNotes}: ${question.text}` : question.text,
    'data-ask-for': question.id,
  };
  if (many) {
    

    return (
      <textarea
        {...shared}
        className={`${css.area} ${css.areaGrow}`}
        rows={1}
        ref={grow}
        data-ask-input={mark}
        onChange={(e) => { onChange(e.target.value); grow(e.currentTarget); }}
        {...(onKeyDown === undefined ? {} : { onKeyDown })}
      />
    );
  }
  return (
    <input
      {...shared}
      type="text"
      data-ask-input={mark}
      onChange={(e) => onChange(e.target.value)}
      {...(onKeyDown === undefined ? {} : { onKeyDown })}
    />
  );
}

/** Resolve an eval picture through the same ownership rule as every file door. */
export function askImageLocation(image: string, host: string): ReadableLocation | null {
  const source = image.trim();
  if (/^https:\/\//iu.test(source)) return { kind: 'remote', host: '', path: source };
  const target = linkTarget(
    source,
    { kind: 'remote', host, path: '~' },
    ASK_PATH_WORDS.imageBase,
  );
  return target !== null && docKind(target.path) === 'image' ? target : null;
}

/** THE SAME OWNERSHIP RULE FOR ANY FILE, a film or a sound as well as a
 *  picture: where the eval's download reads a single verdict's file, on the
 *  note's own host (the server, or the client box the note was filed on). An
 *  https address is fetched as it stands, so it has no location here. */
export function askFileLocation(image: string, host: string): { host: string; path: string } | null {
  const source = image.trim();
  if (source === '' || /^https:\/\//iu.test(source)) return null;
  const target = linkTarget(source, { kind: 'remote', host, path: '~' }, ASK_PATH_WORDS.imageBase);
  return target !== null && target.kind === 'remote' ? { host: target.host, path: target.path } : null;
}

/** One question picture, with one failed state and one existing document door. */
function QuestionImage(
  { question, host, openDocument }:
  {
    question: AskQuestion;
    host: string;
    openDocument?: (location: ReadableLocation) => void;
  },
) {
  const image = question.image ?? '';
  const filmKind = singleFileKind(image);
  if ((filmKind === 'video' || filmKind === 'audio') && !/^https:\/\//iu.test(image.trim())) {
    return <QuestionFilm question={question} host={host} kind={filmKind} />;
  }
  return <QuestionPicture question={question} host={host} {...(openDocument === undefined ? {} : { openDocument })} />;
}



function QuestionFilm(
  { question, host, kind }: { question: AskQuestion; host: string; kind: 'video' | 'audio' },
) {
  const image = (question.image ?? '').trim();
  const alt = question.alt ?? '';
  const door = useMediaDoor();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const elsewhere = host !== '';
  useEffect(() => {
    let live = true;
    setSrc(null);
    setFailed(false);
    if (elsewhere) return () => { live = false; };
    if (door.state === 'shut') { setFailed(true); return () => { live = false; }; }
    if (door.state !== 'open' || door.origin === null) return () => { live = false; };
    void findFilmSource(image, door.origin, kind).then((found) => {
      if (!live) return;
      if (found === null) setFailed(true);
      else setSrc(found);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [image, kind, elsewhere, door.state, door.origin]);
  if (elsewhere || failed) {
    return (
      <p className={css.imageFallback} data-ask-image-fallback={question.id}>
        {elsewhere ? FILM_ELSEWHERE_WORDS : ASK_LABELS.imageFailed}<br />{alt}
      </p>
    );
  }
  if (src === null) return <div className={css.imageBlock} data-ask-film-waiting={question.id} />;
  return (
    <div className={css.imageBlock}>
      {kind === 'video'
        ? <video className={css.image} data-ask-film={question.id} src={src} controls preload="metadata" onError={() => setFailed(true)} />
        : <audio data-ask-film={question.id} src={src} controls preload="metadata" onError={() => setFailed(true)} />}
    </div>
  );
}

function QuestionPicture(
  { question, host, openDocument }:
  {
    question: AskQuestion;
    host: string;
    openDocument?: (location: ReadableLocation) => void;
  },
) {
  const image = question.image ?? '';
  const alt = question.alt ?? '';
  const location = askImageLocation(image, host);
  const direct = /^https:\/\//iu.test(image.trim()) ? image.trim() : null;
  const [src, setSrc] = useState<string | null>(direct);
  const [failed, setFailed] = useState(location === null);
  const [saving, setSaving] = useState(false);
  const tip = useTip();

  useEffect(() => {
    let live = true;
    setFailed(location === null);
    setSrc(direct);
    if (location === null || direct !== null) return () => { live = false; };
    void loadDoc(location, 'image').then((read) => {
      if (!live) return;
      if (read.kind === 'image') setSrc(read.src);
      else setFailed(true);
    });
    return () => { live = false; };
  }, [direct, location?.kind, location?.path, location?.kind === 'remote' ? location.host : '']);

  if (failed || src === null) {
    return (
      <p className={css.imageFallback} data-ask-image-fallback={question.id}>
        {ASK_LABELS.imageFailed}<br />{alt}
      </p>
    );
  }
  const picture = (
    <img
      className={css.image}
      data-ask-image={question.id}
      decoding="async"
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
    />
  );
  return (
    <div className={css.imageBlock}>
      {openDocument && location ? (
        <button
          type="button"
          className={css.imageDoor}
          data-ask-image-open={question.id}
          aria-label={`${ASK_LABELS.openImage}: ${alt}`}
          onClick={() => openDocument(location)}
        >
          {picture}
        </button>
      ) : picture}
      {
}
      {hasNativeShell() && (
        <button
          type="button"
          className={css.imageSave}
          data-ask-image-save={question.id}
          aria-label={`${ASK_LABELS.imageSave}: ${alt}`}
          data-tip={tip(ASK_LABELS.imageSave)}
          aria-busy={saving || undefined}
          disabled={saving}
          onClick={() => {
            if (saving) return;
            setSaving(true);
            void downloadSingleToDownloads(image, askFileLocation(image, host), src)
              .catch((error) => { reportFailure(ASK_LABELS.imageSaveFailed, failureText(error)); })
              .finally(() => { setSaving(false); });
          }}
        >
          {ASK_LABELS.imageDownload}
        </button>
      )}
      <p className={css.imageAlt}>{alt}</p>
    </div>
  );
}



function OwnWordsRow(
  { question, picks, value, onPick, onWords, onEnter }:
  {
    question: AskQuestion; picks: AskPicks; value: string;
    onPick: (label: string) => void; onWords: (text: string) => void; onEnter?: () => void;
  },
) {
  const on = otherOn(question, picks);
  return (
    <div className={css.rows}>
      <OptionRow
        question={question}
        label={OTHER_LABEL}
        gloss={null}
        recommended={false}
        on={on}
        onPick={() => onPick(OTHER)}
      />
      {on && (
        <div className={css.ownWords}>
          <OwnWords
            question={question}
            value={value}
            many={false}
            placeholder={question.placeholder ?? OWN_WORDS_PLACEHOLDER}
            onChange={onWords}
            mark="other"
            {...(onEnter === undefined ? {} : { onEnter })}
          />
        </div>
      )}
    </div>
  );
}

/** One question and its options, in whichever of the shapes it declared. */
function Question(
  {
    question, picks, words, marks, skipped, host, openDocument, onPick, onWords, onMark, onSkip,
    layout = 'card', onOpenTab, target, onEnter, among = 1,
  }:
  {
    question: AskQuestion; picks: AskPicks; words: AskWords; marks: AskMarks; skipped: boolean;
    host: string; openDocument?: (location: ReadableLocation) => void;
    layout?: 'card' | 'tab'; onOpenTab?: () => void;
    /** How many questions the form asks: a help line that folds away from its question names it when there are
     *  several, so each still reads as that question's. */
    among?: number;
     
    target?: ReplyTarget;
    onPick: (label: string) => void; onWords: (text: string) => void;
    onMark: (itemId: string, change: Partial<AskMark>) => void; onSkip: () => void;
    onEnter?: () => void;
  },
) {
  const chosen = new Set(picks[question.id] ?? []);
  const pill = isPill(question);
  const text = question.kind === 'text';
  const recommended = recommendedLabel(question);
  const own = words[question.id] ?? '';
  /* ITS HELP LINE FOLDS UNDER THE CARD'S MORE ROW in the inbox (lib/cardFold), led there by the question's own words
     when the form asks more than one, so it still reads as this question's. Where it stands it reads as it always did. */
  const folding = useFolding();
  const help = question.help === null ? null : (
    <Fold slot="asks">
      <p className={css.help} data-ask-help="">
        {folding && among > 1 && <span className={css.helpFor} data-ask-help-for="">{question.text}</span>}
        {folding && among > 1 ? ' ' : null}
        {question.help}
      </p>
    </Fold>
  );
  return (
    <div
      className={`${css.question} ${skipped ? css.skippedQuestion : ''}`}
      data-ask-question={question.id}
      data-ask-kind={question.kind}
      data-ask-skipped={skipped ? '' : undefined}
    >
      {question.image !== null && (
        <QuestionImage question={question} host={host} openDocument={openDocument} />
      )}
      <div className={css.head}>
        <p className={css.ask} data-ask-text="">{question.text}</p>
        {
}
        {question.kind !== 'gallery' && (
          <button
            type="button"
            className={css.skip}
            data-ask-skip={question.id}
            aria-pressed={skipped}
            onClick={onSkip}
          >
            {skipped ? ASK_LABELS.skipped : ASK_LABELS.skip}
          </button>
        )}
      </div>
      {question.kind !== 'eval' && help}
      {
}
      {question.copy !== null && (
        <div className={css.copyBox} data-ask-copy="">
          {question.copy.split(/\n{2,}/).map((paragraph, index) => (
            /* Paragraph order is the note's own and never reordered, so the
               index is a stable key for this render. */
            /* eslint-disable-next-line react/no-array-index-key */
            <p key={index} className={css.copyPara}>{paragraph}</p>
          ))}
        </div>
      )}
      {question.kind === 'gallery' ? (
        /* A ROUND OF MEDIA, drawn by the one tile and opened in the one
           lightbox. It offers no options and takes no picks: its answers are a
           verdict and a note per tile, which the card holds as marks and the
           grammar turns into one line each. */
        <GalleryQuestion
          question={question}
          marks={marks}
          onMark={onMark}
          skipped={skipped}
          onSkip={onSkip}
          layout={layout}
          {...(onOpenTab === undefined ? {} : { onOpenTab })}
          {...(target === undefined ? {} : { target })}
        />
      ) : text ? (
        <div className={css.rows}>
          <OwnWords
            question={question}
            value={own}
            many={question.lines === 'many'}
            placeholder={question.placeholder ?? (question.lines === 'many' ? 'As much as you like' : 'One line')}
            onChange={onWords}
            mark="text"
            {...(onEnter === undefined ? {} : { onEnter })}
          />
        </div>
      ) : pill ? (
        /* THE PILL: two to four short choices in one rounded row, equal cells,
           no marks. It is the shape for a question whose answers are a scale
           rather than a list, and the cells carry no role beyond the button
           they already are: a segmented control is a row of buttons, and
           inventing a radiogroup around it would tell a screen reader a
           different story from the one the eye is told. A scale is the same
           pill with its rungs and a word under each end. */
        <>
          <div className={css.segment} role="group" aria-label={question.text}>
            {question.options.map((option) => {
              const on = chosen.has(option.label);
              return (
                <button
                  key={option.label}
                  type="button"
                  className={`${css.cell} ${on ? css.cellOn : ''}`}
                  data-ask-option={option.label}
                  data-ask-for={question.id}
                  aria-pressed={on}
                  onClick={() => onPick(option.label)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {question.kind === 'scale' && (question.low !== null || question.high !== null) && (
            <div className={css.ends} data-ask-ends="">
              <span>{question.low ?? ''}</span>
              <span>{question.high ?? ''}</span>
            </div>
          )}
          {recommended !== null && (
            <p className={css.recommendLine} data-ask-recommend={recommended}>
              {`I'd pick ${recommended}.`}
            </p>
          )}
        </>
      ) : (
        <div className={css.rows} role={question.kind === 'single' ? 'radiogroup' : 'group'} aria-label={question.text}>
          {question.options.map((option) => (
            <OptionRow
              key={option.label}
              question={question}
              label={option.label}
              gloss={option.gloss}
              recommended={option.recommended === true}
              on={chosen.has(option.label)}
              onPick={() => onPick(option.label)}
            />
          ))}
        </div>
      )}
      {!text && question.other && (
        <OwnWordsRow
          question={question}
          picks={picks}
          value={own}
          onPick={onPick}
          onWords={onWords}
          {...(onEnter === undefined ? {} : { onEnter })}
        />
      )}
      {question.kind === 'eval' && (
        <div className={css.evalNotes}>
          <OwnWords
            question={question}
            value={own}
            many
            placeholder={question.placeholder ?? ASK_LABELS.evalNotes}
            onChange={onWords}
            mark="notes"
            {...(onEnter === undefined ? {} : { onEnter })}
          />
        </div>
      )}
      {question.kind === 'eval' && help}
    </div>
  );
}



function roundReading(
  form: AskForm, marks: AskMarks, skipped: Record<string, boolean>,
): { total: number; picked: number; passed: number; skipped: boolean } | null {
  const round = form.questions.find((question) => question.kind === 'gallery');
  if (round === undefined) return null;
  const judgeable = round.items.filter((item) => item.refusal === null);
  let picked = 0;
  let passed = 0;
  for (const item of judgeable) {
    const verdict = markFor(marks, round.id, item.id).verdict;
    if (verdict === null) continue;
    picked += 1;
    if (verdict === 'Pass') passed += 1;
  }
  return {
    total: judgeable.length, picked, passed, skipped: skipped[round.id] === true,
  };
}



interface AskCardProps {
  form: AskForm;
  target: ReplyTarget;
  /** The existing document pane door, when this card carries a picture. */
  openDocument?: (location: ReadableLocation) => void;
    

  headline?: string;
  /** WHERE THIS CARD IS DRAWN: the inbox (`card`, the default) or a review tab
   *  of its own (`tab`), where a round is laid out large, the media beside its
   *  verdict (2026-09-25). */
  layout?: 'card' | 'tab';
  

  sentReply?: string;
  

  head?: { lines: readonly string[]; filed: number | null };
}

/**
 * IT GROWS WITH WHAT HE TYPES, TO A CAP, AND THEN IT SCROLLS.
 *
 * A textarea does not size itself, so the height is set from its own
 * scrollHeight. Cleared to `auto` first: without that the box can only ever get
 * taller, because scrollHeight of an already tall element is its current
 * height, and deleting a paragraph would leave the hole it was typed into.
 *
 * THE CAP IS IN THE STYLESHEET rather than here, so the number that decides how
 * far the card's foot can travel sits with the rest of the card's layout.
 *
 * THE BORDER IS ADDED BACK (2026-09-25). scrollHeight stops at the padding, and
 * the card's own free text areas wear a border in a border-box sheet, so a
 * height of scrollHeight alone would leave them two pixels short and scrolling.
 * The frameless reply field has no border, so the sum is unchanged there.
 */
export function grow(el: HTMLTextAreaElement | null): void {
  if (el === null) return;
  /* A REAL MEASURE NEVER MOVES THE LIST OR THE DRAFT. The 'auto' step drops the box to its minimum for a moment, so the
   * scrolling list above it is shorter during that layout and cuts its scrollTop to fit; the box's own text scrolls
   * the same way. Both are put back once the height stands again. */
  const parent = scrollingAncestor(el);
  const parentTop = parent === null ? 0 : parent.scrollTop;
  const ownTop = el.scrollTop;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  if (parent !== null && parent.scrollTop !== parentTop) parent.scrollTop = parentTop;
  if (el.scrollTop !== ownTop) el.scrollTop = ownTop;
}

function scrollingAncestor(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at !== null; at = at.parentElement) {
    // Only a scrolled ancestor can lose its position when the field shrinks.
    if (at.scrollTop === 0) continue;
    const flow = window.getComputedStyle(at).overflowY;
    if (flow === 'auto' || flow === 'scroll' || flow === 'overlay') return at;
  }
  return null;
}

export function ReplyAttachments() {
  const { attachments, removeAttachment, attachmentLocked, retryAttachment } = useReplyScope();
  if (attachments.length === 0) return null;
  /* CALM ROWS (../terminal/card-foot-looks/ReplyChips): each picture drawn as itself, its name and its state in plain
   * words, a quiet Remove, and Try again on one the lane's machine refused. */
  return <ReplyChips items={attachments} locked={attachmentLocked} onRemove={removeAttachment} onRetry={retryAttachment} />;
}



export function ReplyField({ children }: { children: ReactNode }) {
  /* A long reply scrolled inside the box fades at its top edge (../terminal/card-foot-looks/replyFade). */
  const fade = useReplyFade();
  return (
    <div className={css.fieldFrame} data-reply-field="" data-cardfoot="" {...fade}>
      {children}
      <ReplyUpload />
    </div>
  );
}

function ReplyUpload() {
  const tip = useTip();
  const { pickFiles, picking, attachmentLocked } = useReplyScope();
  return (
    <button type="button" className={css.uploadDoor} data-reply-upload=""
      aria-label={UPLOAD_TIP} data-tip={tip(UPLOAD_TIP)} aria-busy={picking || undefined}
      disabled={picking || attachmentLocked} onClick={pickFiles}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
        fill="none" stroke="currentColor" strokeWidth="1"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8V1.5M3.5 4 6 1.5 8.5 4" />
        <path d="M1.5 8v2.5h9V8" />
      </svg>
    </button>
  );
}

export function useReplyDrop() {
  const key = useId();
  const { addFiles } = useReplyScope();
  const [over, setOver] = useState(false);
  useEffect(() => registerDropSurface({
    key, kind: 'paths', onOver: setOver, onPaths: addFiles,
  }), [key, addFiles]);
  return { 'data-drop-key': key, 'data-reply-drop-over': over || undefined };
}

/** The note shared by a choice card and its send door.
 *
 *  IN THE FOOT, BESIDE THE SEND DOOR, on an ask card (2026-09-25). The hub
 *  measured the Initech review 804 tall from its row's head to its send door in a
 *  list 699 tall, and this box on its own line under the card was 65 of that.
 *  It is the words that go WITH the send, so it stands on the send's own row,
 *  as the plain reply box's field stands beside its SEND; a decision card keeps
 *  it on its own line above the foot. */
function AskNote(
  { target, foot = false, onEnter }: { target: ReplyTarget; foot?: boolean; onEnter?: () => void },
) {
  const { draft, setDraft, attemptState, attemptReason, paste } = useReplyScope();
  const drop = useReplyDrop();
  return (
    <div className={foot ? css.footNote : css.question} data-ask-note={target.id}>
      <div className={css.box} data-reply-box={target.id} {...drop}>
        <ReplyAttachments />
        <div className={css.boxControls}>
          {
}
          { }
          <ReplyField>
            <textarea
              className={`${css.frameField} ${css.fieldGrow}`}
              data-reply-input={target.id}
              rows={1}
              ref={grow}
              value={draft}
              placeholder={ASK_LABELS.replyPlaceholder}
              aria-label={ASK_LABELS.replyPlaceholder}
              onPaste={paste}
              onChange={(e) => { setDraft(e.target.value); grow(e.currentTarget); }}
              onKeyDown={(event) => {
                if (onEnter === undefined) return;
                if (!isSendKey(event)) return;
                event.preventDefault();
                event.stopPropagation();
                onEnter();
              }}
            />
          </ReplyField>
        </div>
        {attemptState !== 'idle' && (
          <p className={css.replyState} data-reply-state={attemptState}>
            {attemptReason ?? replyStateSentence(attemptState)}
          </p>
        )}
      </div>
    </div>
  );
}

function AskCardBody({ form, target, headline, openDocument, layout = 'card', sentReply, head }: AskCardProps) {
  const openEvalTab = useStore((s) => s.openEvalTab);
  

  

  const openTab = layout === 'tab' || formHasSounds(form) ? undefined : (): void => {
    openEvalTab({ host: target.host, lane: target.lane, file: target.note }, form.title || headline || 'Review');
  };
  const tip = useTip();
  /* WHAT HE HAD PRESSED SURVIVES A FOLD. A folded row unmounts this body, and
   * for a gallery that meant every verdict and the tally counted off them were
   * gone on the unfold (walk step 41-gallery-verdicts, condition 6). The state
   * is read from the note's memory on mount and written back on every change;
   * a delivery forgets it through the reply scope. */
  const held = recallAsk(target);
  /* WHAT HE ALREADY SENT, off the estate's reply file (2026-09-25). It seeds
   * only what this DMUX holds nothing of: a card another DMUX answered opened
   * here as "Not judged" with its send door open, inviting a second send. */
  const sent = useMemo(() => (sentReply === undefined ? null : readSentReply(form, sentReply)), [form, sentReply]);
  const touched = (value: object | undefined): boolean => value !== undefined && Object.keys(value).length > 0;
  const [picks, setPicks] = useState<AskPicks>(() => held?.picks ?? initialPicks(form));
  const [words, setWords] = useState<AskWords>(() => (touched(held?.words) ? held!.words! : sent?.words ?? {}));
  const [marks, setMarks] = useState<AskMarks>(() => (touched(held?.marks) ? held!.marks! : sent?.marks ?? {}));
  /* The reply as it was sent, composed the way this card composes, so "still
   * what he sent" is one comparison with the text the door would send now. */
  const sentText = useMemo(
    () => (sent === null ? null : composeAskReply(form, initialPicks(form), sent.words, false, sent.marks)),
    [form, sent],
  );
  const [skipped, setSkipped] = useState<Record<string, boolean>>(() => held?.skipped ?? {});
  useEffect(() => {
    rememberAsk(target, { picks, words, marks, skipped });
  }, [target.host, target.lane, target.note, target.generation, picks, words, marks, skipped]);
  const {
    draft, sending, send: sendComplete, setAnswers, attemptState, attachments, uploading, picking,
  } = useReplyScope();

   
  const pageWords = usePageWords(target);
  const replyMarks = useMemo(() => marksWithPageWords(form, marks, pageWords), [form, marks, pageWords]);
  const text = composeAskReply(form, picks, words, false, replyMarks);
  const answered = answeredCount(form, picks, words, replyMarks);
  /* ANSWERED AND UNCHANGED: the doors stay shut, so it cannot go twice by accident. */
  const answeredAlready = sentText !== null && text === sentText && draft.trim() === ''
    && !attachments.some((item) => item.state === 'uploaded');
  const shut = (text === '' && draft.trim() === '' && !attachments.some((item) => item.state === 'uploaded'))
    || sending || uploading || picking || answeredAlready;
  useLayoutEffect(() => { setAnswers(text); }, [setAnswers, text]);
  useEffect(() => () => { setAnswers(''); }, [setAnswers]);

  

  const send = useCallback(() => {
    /* The page words this reply carries become the tiles' own notes now, so they go once and stay his on screen. */
    const carried = takePageWords(target);
    const sending = marksWithPageWords(form, marks, carried);
    if (sending !== marks) setMarks(sending);
    sendComplete(composeAskReply(form, picks, words, false, sending));
  }, [form, picks, words, marks, sendComplete, target]);

  

  const sendByEnter = (): void => { if (!shut) send(); };

  const pick = (question: AskQuestion, label: string): void => {
    setSkipped((was) => (was[question.id] ? { ...was, [question.id]: false } : was));
    setPicks((was) => togglePick(question, was, label));
  };
  const say = (question: AskQuestion, value: string): void => {
    setSkipped((was) => (was[question.id] ? { ...was, [question.id]: false } : was));
    setWords((was) => ({ ...was, [question.id]: value }));
  };
  /* ONE TILE'S MARK, and the question stops being skipped the moment he judges
     a frame in it, exactly as a pick does. */
  const mark = (question: AskQuestion, itemId: string, change: Partial<AskMark>): void => {
    setSkipped((was) => (was[question.id] ? { ...was, [question.id]: false } : was));
    setMarks((was) => setMark(was, question.id, itemId, change));
  };
  const skip = (question: AskQuestion): void => {
    const now = !skipped[question.id];
    setSkipped((was) => ({ ...was, [question.id]: now }));
    if (!now) return;
    const cleared = clearQuestion(question, picks, words);
    setPicks(cleared.picks);
    setWords(cleared.words);
    /* THE WAY OUT OF A ROUND IS THE WAY OUT OF ANY QUESTION: every verdict and
       every note on it goes, so a skipped grid sends nothing at all. */
    setMarks((was) => clearMarks(was, question.id));
  };

  /* THE NOTE'S OWN WORDS about what happens, for the caption under the send
     row, and only the note's: a note that wrote neither line draws no caption.
     Neither spells the lane: the row he is reading already names it. */
  const onSend = form.onSend;
  const onDecide = form.onDecide;
  /* WHERE THE ROUND STANDS, for the send door's tip and the line that
     closes it. Null on a card with no round, and every other card is untouched. */
  const round = roundReading(form, marks, skipped);
  

  const landed = round !== null && attemptState === 'delivered';
  let lastSection: string | null = null;
  

  const folding = useFolding();
  const shown = [...(head?.lines ?? []), headline ?? ''];
  const filed = head?.filed === null || head?.filed === undefined ? null : new Date(head.filed);
  const titled = form.title.trim() !== (headline ?? '').trim()
    && !(folding && repeatsHead(form.title, shown, filed));
  const intro = introLine(form);
  const introShown = !(folding && repeatsHead(intro, shown, filed));

  return (
    <section
      className={`${css.card} ${layout === 'tab' ? css.cardTab : ''} ${folding ? css.cardFolded : ''}`}
      data-ask-card={target.id}
      data-ask-layout={layout}
      data-ask-folded={folding ? '' : undefined}
    >
      {titled && (
        <Fold slot="words"><h3 className={css.title} data-ask-heading="">{form.title}</h3></Fold>
      )}
      {introShown && <Fold slot="words"><p className={css.intro} data-ask-intro="">{intro}</p></Fold>}
      {!folding && <span className={css.rule} aria-hidden="true" />}
      {form.questions.map((question) => {
        const heading = question.section !== null && question.section !== lastSection
          ? question.section
          : null;
        lastSection = question.section;
        return (
          <div key={question.id}>
            {heading !== null && (
              <p className={`mono ${css.section}`} data-ask-section={heading}>{heading}</p>
            )}
            <Question
              question={question}
              picks={picks}
              words={words}
              marks={marks}
              skipped={skipped[question.id] === true}
              host={target.host}
              openDocument={openDocument}
              onPick={(label) => pick(question, label)}
              onWords={(value) => say(question, value)}
              onMark={(itemId, change) => mark(question, itemId, change)}
              onSkip={() => skip(question)}
              onEnter={sendByEnter}
              layout={layout}
              {...(openTab === undefined ? {} : { onOpenTab: openTab })}
              target={target}
              among={form.questions.length}
            />
          </div>
        );
      })}
      {
}
      {form.dropped > 0 && (
        <p className={css.dropped} data-ask-dropped={String(form.dropped)}>
          {droppedSentence(form.dropped)}
        </p>
      )}
      {
}
      <UnreadPart lines={form.unread} />
      {landed && round !== null && (
        <div className={css.sent} data-ask-sent={target.id}>
          <span className={css.sentTick} aria-hidden="true">✓</span>
          <span>{roundSentLine(round.total, round.total - round.passed)}</span>
        </div>
      )}
      {
}
      <div className={css.foot} data-ask-foot="">
        <div className={`${css.doors} ${css.doorsWithNote}`} data-ask-send-row="">
          <AskNote target={target} foot onEnter={sendByEnter} />
          {/* NOT UNDER ITS ROW (lib/cardFold): there the shut Send says it, and the line is not drawn. */}
          {round === null && text === '' && !folding && (
            <span className={css.nothing} data-ask-nothing="">{ASK_SENTENCES.nothingPicked}</span>
          )}
          <button
            type="button"
            

            className={`${css.door} ${round === null ? '' : css.doorRound}`}
            data-ask-send={target.id}
            disabled={shut}
            aria-label={sendLabel(answered, draft.trim() !== '')}
            /* WHERE THE ROUND STANDS rides the door it is about: its tip says
               the sentence ("All pass. Nothing changes."), and the data keeps
               the reading and whether every frame carries a verdict. */
            data-tip={tip(round === null ? ASK_LABELS.send : roundStatus(round))}
            {...(round === null ? {} : {
              'data-ask-status': roundStatus(round),
              'data-ask-ready': round.picked === round.total && round.total > 0 ? 'true' : 'false',
              ...(text === '' ? { 'data-ask-nothing': '' } : {}),
            })}
            onClick={send}
          >
            {sending ? ASK_LABELS.sending : ASK_LABELS.send}
            {round !== null && <span className={css.doorArrow} aria-hidden="true">→</span>}
          </button>
        </div>
        {
}
        {(onSend || onDecide) && (
          <Fold slot="asks">
            <p className={css.caption} data-ask-doors-note="">
              {[onSend, onDecide].filter((line) => line !== null && line !== '').join(' ')}
            </p>
          </Fold>
        )}
        {/* ANSWERED, SAID UNDER THE SHUT DOORS it explains (2026-09-25). It was
            a box of its own above the reply box, 52 of the height the send door
            needed; the same tick and the same sentence now close the foot. */}
        {answeredAlready && !landed && sent !== null && (
          <p className={css.answered} data-ask-answered={sent.replied || 'yes'}>
            <span className={css.sentTick} aria-hidden="true">✓</span>
            <span>{answeredLine(sent.replied)}</span>
          </p>
        )}
      </div>
    </section>
  );
}

export default function AskCard(props: AskCardProps) {
  const scope = useContext(ReplyContext);
  /* KEYED BY THE FILING, so a refiled note under the same name mounts a fresh
   * body with fresh state rather than carrying the old filing's picks. */
  const filing = props.target.generation ?? '';
  if (scope !== null) return <AskCardBody key={filing} {...props} />;
  return (
    <ReplyScope key={filing} target={props.target}>
      <AskCardBody {...props} />
    </ReplyScope>
  );
}



function replyStateSentence(state: ReplyDisplayState): string {
  switch (state) {
    case 'idle': return ASK_SENTENCES.replyIdle;
    case 'submitting': return ASK_SENTENCES.replySubmitting;
    case 'queued': return queuedHeadline(isPublicEdition());
    case 'delivering': return ASK_SENTENCES.replyDelivering;
    case 'delivered': return ASK_SENTENCES.replyDelivered;
    case 'failed': return ASK_SENTENCES.replyFailed;
  }
}

function ReplyBoxBody({ target }: { target: ReplyTarget }) {
  const tip = useTip();
  const { draft, setDraft, answers, sending, attemptState, attemptReason, send,
    attachments, uploading, picking, paste } = useReplyScope();
  const drop = useReplyDrop();
  const text = draft.trim();
  const nothing = text === '' && answers === '' && !attachments.some((item) => item.state === 'uploaded');

  return (
    <div className={css.box} data-reply-box={target.id} {...drop}>
      <ReplyAttachments />
      <div className={css.boxControls}>
        <ReplyField>
          <input
            className={css.frameField}
            data-reply-input={target.id}
            type="text"
            value={draft}
            placeholder={ASK_LABELS.replyPlaceholder}
            aria-label={ASK_LABELS.replyPlaceholder}
            onPaste={paste}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              send(answers);
            }}
          />
        </ReplyField>
        <button
          type="button"
          className={`mono ${css.boxDoor}`}
          data-reply-send={target.id}
          disabled={nothing || sending || uploading || picking}
          aria-label={ASK_LABELS.replySend}
          data-tip={tip(ASK_LABELS.replySend)}
          onClick={() => send(answers)}
        >
          {sending ? 'SENDING' : 'SEND'}
        </button>
      </div>
      {
}
      {attemptState !== 'idle' && (
        <p className={css.replyState} data-reply-state={attemptState}>
          {attemptReason ?? replyStateSentence(attemptState)}
        </p>
      )}
    </div>
  );
}

export function ReplyBox(props: { target: ReplyTarget }) {
  const scope = useContext(ReplyContext);
  if (scope !== null) return <ReplyBoxBody {...props} />;
  return (
    <ReplyScope target={props.target}>
      <ReplyBoxBody {...props} />
    </ReplyScope>
  );
}
