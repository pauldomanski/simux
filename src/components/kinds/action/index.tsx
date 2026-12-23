

import {
  useCallback, useEffect, useId, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode,
} from 'react';
import type { KindProps } from '../types';
import { useStore } from '../../../store/useStore';
import { answerAsk, composeAskReply, type AskForm, type AskPicks, type AskQuestion } from '../../../lib/ask';
import { isActionForm } from '../../../lib/noteKind';
import { noteSteps } from '../../../lib/noteSteps';
import { noteDetails, type NoteDetail } from '../../../lib/noteDetails';
import { copyText } from '../../../lib/copyText';
/* The chat's details block's own copy mark, tick and time (components/details), so a fact copies the same everywhere. A
 * leaf: it imports nothing of components/terminal. */
import { COPIED_MS, CopyGlyph, TickGlyph } from '../../details/DetailsBlock';
import { isCleared, rowAnswerHeadline, rowHost, rowId, type AnswerRowRead } from '../../../lib/answers';
import { keepNotePlace, notePlace } from '../../../lib/notePlace';
import SetGlyph from '../../avatar/SetGlyph';
import { askGeneration } from '../../../lib/askMemory';
import UnreadPart from '../../inbox/UnreadPart';
import { lanePane } from '../../../lib/reply';
import { releaseComposerStandIn, trackComposerStandIn } from '../../../lib/composer';
import { ASK_SENTENCES, queuedHeadline } from '../../../lib/askWords';
import { isPublicEdition } from '../../../lib/edition';
import { useLaneNames } from '../../../lib/laneNames';
import { useTip } from '../../../lib/tips';
import {
  ReplyAttachments, ReplyField, ReplyScope, grow, useReplyDrop, useReplyScopeIfMounted,
  type ReplyScopeValue, type ReplyTarget,
} from '../../inbox/AskCard';
import askCss from '../../inbox/AskCard.module.css';
import { NoteFiles as Doors, doorSaid } from '../NoteFiles';
import { AttachmentCard } from './Attachment';
import { firstRecipient, stepEmailOf, type ActionEmail } from './email';
import css from './Action.module.css';
/* THE CARD'S FOOT, CALM ROWS (../../terminal/card-foot-looks): leaf files of their own, which import nothing of
 * components/terminal, so the registry's cycle the note above guards against cannot form. */
import { useActionFoot } from '../../terminal/card-foot-looks/actionFoot';
import ActionAnswer from '../../terminal/card-foot-looks/ActionAnswer';
import { isSendKey } from '../../../lib/sendKeys';


import { CardMoreHost, Fold, useFolding } from '../CardMore';

/** The two answers an action carries on the wire, word for word as the convention spells them (lib/noteKind). */
const DONE = 'Done';
const COULD_NOT = 'Could not';

/** How long a card on the stage stays after the note has left the inbox, so its last line is seen. StageNote's own
 *  figure, kept here rather than imported, because StageNote imports the registry that imports this file. */
export const ACTION_STAGE_SENT_MS = 1_500;

/** Every word this type puts on screen, in one place. */
export const ACTION_WORDS = {
  note: 'Add a note',
  sending: 'Sending',
  send: 'Send',
  sendIt: 'Send it',
  notNow: 'Not now',
  from: 'From',
  to: 'To',
  cc: 'Cc',
  bcc: 'Bcc',
  subject: 'Subject',
  stepsLeft: (left: number) => (left === 1 ? 'One step not marked yet.' : `${left} steps not marked yet.`),
  /** The one Done and Could not under a list of steps, as a screen reader names the pair. */
  allSteps: 'Every step',
  /** A step that opens in place, as a screen reader hears its press. */
  stepMore: (step: string) => `More about: ${step}`,
  emailGoing: (lane: string, who: string) => `${lane} is sending it to ${who}.`,
  emailHeld: 'Nothing is sent.',
  /** The quiet cap on Send it while it holds the keyboard on the stage: the key that sends it. */
  returnKey: 'Return',
  /** Send it as a screen reader hears it while it holds the keyboard. */
  sendItKeyed: 'Send it, Return sends',
  answeredBefore: (words: string) => `You answered ${words} already.`,
  /** What each wire answer reads as on an email. */
  emailWord: (label: string) => (label === DONE ? 'Send it' : 'Not now'),
  /** A detail row's key, before, after and when no route took the words. */
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Could not copy',
  /** A secret's row: the words before the name of the 1Password item that holds it. */
  inVault: 'In 1Password:',
  /** A detail row's key as a screen reader names it: what it copies. */
  copyValue: (label: string) => `Copy ${label}`,
  copyItem: (label: string) => `Copy the 1Password item name for ${label}`,
  /** The tip on a secret's key, so its Copy is never taken for the secret itself. */
  vaultTip: 'Copies the item name, to find it in 1Password',
  /** The rows, as a screen reader names them. */
  details: (n: number) => (n === 1 ? 'One detail to copy' : `${n} details to copy`),
} as const;

/** The action form a row carries, or null when it is not one this presenter can draw. */
export function actionFormOf(row: AnswerRowRead | null): AskForm | null {
  if (row === null || typeof row.body !== 'string') return null;
  const form = answerAsk(row.body);
  return form !== null && isActionForm(form) ? form : null;
}

/** The email an action row carries, or null: only a one step action can send one, so a step list never hides behind
 *  an email it did not mean. */
export function actionEmailOf(row: AnswerRowRead | null, form: AskForm | null): ActionEmail | null {
  if (row === null || typeof row.body !== 'string') return null;
  return stepEmailOf(row.body, form);
}

/** The answer a reply file already gave each step, `id: Done` or `id: Could not`, so a card answered elsewhere says so. */
export function answeredPicks(form: AskForm, reply: string | undefined): AskPicks {
  if (reply === undefined || reply === '') return {};
  const picks: Record<string, string[]> = {};
  for (const question of form.questions) {
    for (const line of reply.split('\n')) {
      const at = line.indexOf(':');
      if (at < 0 || line.slice(0, at) !== question.id) continue;
      const said = line.slice(at + 1).trim();
      if (said === DONE || said === COULD_NOT) picks[question.id] = [said];
    }
  }
  return picks;
}

/** Is this key press his typing, so the card's own letters leave it alone? */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

/** The lane's name as he knows it: its locked name, else the name its seat carries here, else plain words. Never the
 *  lane's address. */
function useLaneWord(row: AnswerRowRead): string {
  const namer = useLaneNames();
  const projects = useStore((s) => s.projects);
  const host = rowHost(row);
  const locked = namer.name(row.lane, '', host);
  if (locked !== '') return locked;
  const seat = projects.flatMap((p) => p.agents).find((a) => a.workspace === row.lane || a.id === row.lane);
  return seat?.name?.trim() || 'The lane';
}

/* ---- the answer: one press, what it sends, and what is true after ---------------------------------------------- */

interface Answer {
  /** The wire label that went, Done or Could not, or Send for a step list. Null until a press. */
  sentWith: string | null;
  busy: boolean;
  /** His answer is with the lane. */
  landed: boolean;
  answer: (picks: AskPicks, label: string) => void;
  /** What happened to his answer, only when it did not simply go: waiting for a busy lane, or refused. */
  trouble: string | null;
}

function useAnswer(form: AskForm, scope: ReplyScopeValue, kept?: (label: string) => void): Answer {
  const { send, attemptState, attemptReason, sending, uploading, picking } = scope;
  const [sentWith, setSentWith] = useState<string | null>(null);
  const busy = sending || attemptState === 'submitting' || attemptState === 'delivering';
  /* A send that failed hands the keys back, with the reason said under them. */
  useEffect(() => { if (attemptState === 'failed') setSentWith(null); }, [attemptState]);
  const answer = useCallback((picks: AskPicks, label: string) => {
    if (uploading || picking || busy || sentWith !== null) return;
    kept?.(label);
    setSentWith(label);
    send(composeAskReply(form, picks));
  }, [form, send, uploading, picking, busy, sentWith, kept]);
  const trouble = attemptState === 'queued'
    ? attemptReason ?? queuedHeadline(isPublicEdition())
    : attemptState === 'failed' ? ASK_SENTENCES.replyFailed : null;
  return { sentWith, busy, landed: sentWith !== null && attemptState === 'delivered', answer, trouble };
}

/** The line under the keys: what is true now, said once, or nothing at all. */
function Said({ text, tone }: { text: string | null; tone: 'done' | 'plain' }): JSX.Element | null {
  if (text === null) return null;
  return (
    <p className={css.said} role="status" data-action-said={tone}>
      {tone === 'done' && <span className={css.tick} aria-hidden="true">✓</span>}
      <span>{text}</span>
    </p>
  );
}

/* The step's documents are drawn by the shared file lines (../NoteFiles), the same lines the decision and question
 * cards draw. */
export { doorSaid };




function Note(
  { row, scope, locked, onEnter }: { row: AnswerRowRead; scope: ReplyScopeValue; locked: boolean; onEnter: () => void },
): JSX.Element {
  const { draft, setDraft, paste, attachments } = scope;
  const drop = useReplyDrop();
  return (
    <div className={css.note} data-action-note="" {...drop}>
      <ReplyAttachments />
      <ReplyField>
        <textarea
          ref={(el) => { grow(el); }}
          className={`${askCss.frameField} ${askCss.fieldGrow} ${css.field}`}
          data-reply-input={rowId(row)}
          data-action-field="note"
          rows={1}
          value={draft}
          placeholder={ACTION_WORDS.note}
          aria-label={ACTION_WORDS.note}
          disabled={locked}
          onPaste={paste}
          onChange={(event) => { setDraft(event.target.value); grow(event.currentTarget); }}
          onKeyDown={(event) => {
            

             
            if (!isSendKey(event)) return;
            event.preventDefault();
            event.stopPropagation();
            const hasFile = attachments.some((item) => item.state === 'uploaded');
            if (draft.trim() === '' && !hasFile) return;
            if (locked || scope.sending || scope.uploading || scope.picking) return;
            onEnter();
          }}
        />
      </ReplyField>
    </div>
  );
}

/* ---- the step --------------------------------------------------------------------------------------------------- */



function StepList({ steps }: { steps: readonly string[] }): JSX.Element {
  return (
    <ol className={`${css.stepList} ${css.plainSteps}`} data-action-steps={steps.length}>
      {steps.map((step, index) => (
        <li key={`${index}-${step}`} className={`${css.stepRow} ${css.plainStep}`} data-action-step-row={index + 1}>
          <div className={css.plainHead}>
            <span className={css.plainNumber} aria-hidden="true">{index + 1}</span>
            <span className={css.stepWords} data-action-step-words="">{step}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}



export function NoteStepsOverForm({ body }: { body: string | undefined }): JSX.Element | null {
  const steps = useMemo(() => noteSteps(body), [body]);
  const details = useMemo(() => noteDetails(body), [body]);
  if (steps.length === 0 && details.length === 0) return null;
  return (
    <div className={css.overForm} data-action-steps-over-form={steps.length}>
      {steps.length > 0 && <StepList steps={steps} />}
      {details.length > 0 && <DetailList details={details} />}
    </div>
  );
}

/** What a copy came to: nothing yet, Copied, or no route took the words. */
type CopyState = 'idle' | 'copied' | 'failed';

/** A copy's outcome as it stands: Copied for COPIED_MS (a second copy starts the time again), a failure until the next
 *  press, else nothing. */
function useCopyState(): [CopyState, (state: CopyState) => void] {
  const [shown, setShown] = useState<{ state: CopyState; n: number }>({ state: 'idle', n: 0 });
  useEffect(() => {
    if (shown.state !== 'copied') return undefined;
    const timer = window.setTimeout(() => setShown((was) => (was.n === shown.n ? { state: 'idle', n: was.n } : was)), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  const show = useCallback((state: CopyState) => setShown((was) => ({ state, n: was.n + 1 })), []);
  return [shown.state, show];
}

/** A value as he reads it, free to wrap after each @, / and . first, so a long address breaks at a seam rather than mid
 *  word. What the key copies is the value itself, never these break points. */
function Breakable({ text }: { text: string }): JSX.Element {
  const parts: ReactNode[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '@' && text[i] !== '/' && text[i] !== '.') continue;
    parts.push(text.slice(from, i + 1), <wbr key={i} />);
    from = i + 1;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/** ONE ROW'S COPY KEY: Copy; Copied with its tick for a moment after a copy; or "Could not copy" in words when no route
 *  took the words, until the next press. Its press is its own: it never presses the row or the card it stands in, and it
 *  is never an answer. Copy and Copied share one box (a hidden Copied with its tick sizes it, and the face stands centred
 *  over it), so the row never moves when the word changes. */
function CopyKey({ detail, onSaid }: { detail: NoteDetail; onSaid: (state: CopyState) => void }): JSX.Element {
  const tip = useTip();
  const [state, show] = useCopyState();
  const press = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    const settle = (now: CopyState) => (): void => { show(now); onSaid(now); };
    copyText(detail.text, event.currentTarget.parentElement).then(settle('copied'), settle('failed'));
  };
  const word = state === 'copied' ? ACTION_WORDS.copied : state === 'failed' ? ACTION_WORDS.copyFailed : ACTION_WORDS.copy;
  const name = state !== 'idle' ? word
    : detail.kind === 'vault' ? ACTION_WORDS.copyItem(detail.label) : ACTION_WORDS.copyValue(detail.label);
  return (
    <button
      type="button"
      className={css.copy}
      data-action-copy={state}
      aria-label={name}
      data-tip={tip(detail.kind === 'vault' && state === 'idle' ? ACTION_WORDS.vaultTip : null)}
      onClick={press}
    >
      <span className={css.copySizer} aria-hidden="true">
        <span className={css.copyMark}><TickGlyph /></span>{ACTION_WORDS.copied}
      </span>
      <span className={css.copyFace}>
        <span className={css.copyMark} aria-hidden="true">{state === 'copied' ? <TickGlyph /> : <CopyGlyph />}</span>
        <span data-action-copy-word="">{word}</span>
      </span>
    </button>
  );
}

/** THE NOTE'S OWN DETAILS (lib/noteDetails), one row each in the order filed: its label, the value he types (or, for a
 *  secret, the 1Password item that holds it), and its one Copy key. Words exactly as the lane wrote them. */
function DetailList({ details }: { details: readonly NoteDetail[] }): JSX.Element {
  const [said, say] = useCopyState();
  return (
    <div className={css.details} role="group" aria-label={ACTION_WORDS.details(details.length)} data-action-details={details.length}>
      <dl className={css.detailList}>
        {details.map((detail, index) => (
          <div
            key={`${index}-${detail.label}`}
            className={css.detailRow}
            data-action-detail-row={index + 1}
            data-action-detail-kind={detail.kind}
          >
            <dt className={css.detailLabel} data-action-detail-label="">{detail.label}</dt>
            <dd className={css.detailValue} data-action-detail-value="">
              {detail.kind === 'vault' && <><span className={css.vaultWord}>{ACTION_WORDS.inVault}</span>{' '}</>}
              <span data-action-detail-text=""><Breakable text={detail.text} /></span>
            </dd>
            <dd className={css.detailKey}><CopyKey detail={detail} onSaid={say} /></dd>
          </div>
        ))}
      </dl>
      <span className={css.spoken} role="status">
        {said === 'copied' ? ACTION_WORDS.copied : said === 'failed' ? ACTION_WORDS.copyFailed : ''}
      </span>
    </div>
  );
}

/** The step in words: the lane's sentence, and its how in the same breath, quieter. Under its row in the inbox the how
 *  folds under the card's More row in the ask card's own help type, led by its sentence when the card has several
 *  (`named`), and the sentence stands alone. */
function Sentence({ question, id, named = false }: { question: AskQuestion; id: string; named?: boolean }): JSX.Element {
  const how = question.help !== null && question.help !== '' ? question.help : null;
  const folding = useFolding();
  if (folding && how !== null) {
    return (
      <>
        <p className={css.say} id={id} data-action-say="">{question.text}</p>
        <Fold slot="asks">
          <p className={askCss.help} data-action-how="" data-action-how-lines={how.includes('\n') ? '' : undefined}>
            {named && <><span className={askCss.helpFor}>{question.text}</span>{' '}</>}
            {how}
          </p>
        </Fold>
      </>
    );
  }
  

  const lines = how !== null && how.includes('\n');
  return (
    <p className={css.say} id={id} data-action-say="">
      {question.text}
      {how !== null && <>{lines ? null : ' '}<span className={lines ? `${css.how} ${css.howLines}` : css.how} data-action-how="" data-action-how-lines={lines ? '' : undefined}>{how}</span></>}
    </p>
  );
}

interface KeyProps {
  question: AskQuestion;
  label: string;
  /** This key is his answer: pressed now, or marked on a step list. */
  on: boolean;
  /** Another key is his answer, so this one steps back. */
  off: boolean;
  busy: boolean;
  disabled: boolean;
  letter: string | null;
  onPress: () => void;
}

function Key({ question, label, on, off, busy, disabled, letter, onPress }: KeyProps): JSX.Element {
  const tip = useTip();
  const option = question.options.find((o) => o.label.trim() === label);
  /* The lane's gloss is still his to read, on the key's tip, never as a line under it. */
  const gloss = option?.gloss ?? null;
  const tipText = [gloss, letter === null ? null : `Press ${letter}`].filter((part) => part !== null && part !== '').join('. ');
  return (
    <button
      type="button"
      className={css.key}
      data-action-key={label}
      data-action-step={question.id}
      data-on={on ? '' : undefined}
      data-off={off ? '' : undefined}
      aria-pressed={on}
      aria-description={gloss ?? undefined}
      data-tip={tip(tipText === '' ? null : tipText)}
      disabled={disabled}
      onClick={(event) => { event.stopPropagation(); onPress(); }}
    >
      {on && <span className={css.keyTick} aria-hidden="true">✓</span>}
      <span className={css.keyWord}>{on && busy ? ACTION_WORDS.sending : label}</span>
    </button>
  );
}

function StepCard({ row, form, where, scope }: {
  row: AnswerRowRead; form: AskForm; where: string; scope: ReplyScopeValue;
}): JSX.Element {
  const id = useId();
  const many = form.questions.length > 1;
  /* The note's own `steps:` list (law 7), drawn as rows above the question; empty for a card that states none. */
  const steps = useMemo(() => noteSteps(row.body), [row.body]);
  /* Its own `details:` list, the facts those steps need, drawn as rows under them; empty for a card that states none. */
  const details = useMemo(() => noteDetails(row.body), [row.body]);
  const earlier = useMemo(() => answeredPicks(form, row.reply), [form, row.reply]);
  /* His answer, once given, takes the keys' place (../../terminal/card-foot-looks/actionFoot). */
  const foot = useActionFoot(`${rowHost(row)}\u0000${rowId(row)}`, scope, row.reply);
  const { sentWith, busy, landed, answer, trouble } = useAnswer(form, scope, foot.keep);
  const given = foot.read(sentWith, landed, form.questions.map((q) => q.id));
  const locked = busy || sentWith !== null;

  /* ONE PRESS ANSWERS EVERY STEP with its word, one step or many: the wire is each step's id with that word. */
  const pressAll = useCallback((label: string) => {
    if (form.questions.length === 0) return;
    const picks: AskPicks = {};
    for (const question of form.questions) picks[question.id] = [label];
    answer(picks, label);
  }, [form, answer]);
  

  const sendWords = (): void => { answer({}, ACTION_WORDS.send); };

  /* THE STEPS HE OPENED IN PLACE, kept by the note (lib/notePlace): a step with more to say stands as he left it. */
  const placeOf = useMemo(() => ({ host: rowHost(row), lane: row.lane, file: row.file }), [row]);
  const [opened, setOpened] = useState<readonly number[]>(() => notePlace(placeOf).steps ?? []);
  useEffect(() => { keepNotePlace(placeOf, { steps: opened }, true); }, [placeOf, opened]);
  const toggleStep = (index: number): void => {
    setOpened((was) => (was.includes(index) ? was.filter((i) => i !== index) : [...was, index].sort((a, b) => a - b)));
  };
  /* The word he answered every step with before, when he answered them all alike. */
  const firstEarlier = form.questions[0] === undefined ? null : earlier[form.questions[0].id]?.[0] ?? null;
  const allEarlier = firstEarlier !== null && form.questions.every((q) => earlier[q.id]?.[0] === firstEarlier) ? firstEarlier : null;

  /* D IS DONE AND C IS COULD NOT, for every step at once. True when the letter was his answer. */
  const letter = (key: string, _from: EventTarget | null): boolean => {
    const word = key.toLowerCase();
    if (word !== 'd' && word !== 'c') return false;
    pressAll(word === 'd' ? DONE : COULD_NOT);
    return true;
  };
  const letterNow = useRef(letter);
  letterNow.current = letter;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (typing(event.target)) return;
    if (letter(event.key, event.target)) { event.preventDefault(); event.stopPropagation(); }
  };

  /* UNDER ITS ROW THE LETTERS WORK FROM THE ROW'S OWN PRESS TOO: he opens the step with a click or Return on the row,
   * the keyboard stays on that press, and D or C answers at once. Only this row's press, only while this card stands
   * open under it; the inbox's own keys never reach here. */
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (where === 'stage') return undefined;
    const rowEl = root.current?.closest<HTMLElement>('[data-answer-row]') ?? null;
    if (rowEl === null) return undefined;
    const listen = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      const press = event.target instanceof Element ? event.target.closest('[data-answer-arrow]') : null;
      if (press === null || !rowEl.contains(press) || root.current?.contains(press) === true) return;
      if (letterNow.current(event.key, null)) { event.preventDefault(); event.stopPropagation(); }
    };
    rowEl.addEventListener('keydown', listen);
    return () => rowEl.removeEventListener('keydown', listen);
  }, [where]);

  /* ON THE STAGE THE LETTERS WORK FROM ANYWHERE that is not a field, as an eval's Pass and Fail do. */
  useEffect(() => {
    if (where !== 'stage') return undefined;
    const listen = (event: KeyboardEvent): void => {
      const node = root.current;
      if (node === null || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Node && node.contains(event.target)) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      if (letterNow.current(event.key, null)) event.preventDefault();
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, [where]);

  /* The keys give way to his answer; the keyboard stays on the card rather than falling to the page. */
  const answeredNow = given !== null;
  useEffect(() => {
    if (answeredNow && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
  }, [answeredNow]);

  return (
    <div
      ref={root}
      className={`${css.card} ${where === 'stage' ? css.onStage : where === 'inline' || where === 'chat' ? css.underRow : css.inFlow}`}
      tabIndex={-1}
      data-action-card={where}
      data-action-look="step"
      data-action-step-count={steps.length > 0 ? steps.length : undefined}
      data-action-detail-count={details.length > 0 ? details.length : undefined}
      data-action-sent={sentWith === null ? undefined : scope.attemptState}
      data-cardfoot=""
      onKeyDown={onKeyDown}
    >
      {where === 'stage' && form.intro !== null && form.intro !== '' && <p className={css.lead}>{form.intro}</p>}
      {!many && form.questions[0] !== undefined && (() => {
        const question = form.questions[0];
        const chosen = sentWith ?? earlier[question.id]?.[0] ?? null;
        return (
          <div className={css.step} data-action-step-block={question.id}>
            {steps.length > 0 && <StepList steps={steps} />}
            {details.length > 0 && <DetailList details={details} />}
            <Sentence question={question} id={`${id}-say`} />
            <UnreadPart lines={form.unread} className={css.unreadHere} />
            <Doors row={row} />
            {given !== null && <ActionAnswer {...given} />}
            {given === null && (
              <div className={css.keyRow} data-cardfoot-row="">
                {sentWith === null && <Note row={row} scope={scope} locked={locked} onEnter={sendWords} />}
                <div className={css.keys} role="group" aria-labelledby={`${id}-say`}>
                  {[DONE, COULD_NOT].map((label) => (
                    <Key
                      key={label}
                      question={question}
                      label={label}
                      on={chosen === label}
                      off={chosen !== null && chosen !== label}
                      busy={busy}
                      disabled={locked}
                      letter={label === DONE ? 'D' : 'C'}
                      onPress={() => pressAll(label)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}
      {many && (
        <>
          {steps.length > 0 && <StepList steps={steps} />}
          {details.length > 0 && <DetailList details={details} />}
          <ol className={css.plainSteps} data-action-plain-steps={form.questions.length}>
            {form.questions.map((question, index) => {
              const more = question.help !== null && question.help.trim() !== '' ? question.help : null;
              const open = more !== null && opened.includes(index);
              const words = (
                <>
                  <span className={css.plainNumber} aria-hidden="true">{index + 1}</span>
                  <span className={css.stepWords} data-action-step-words="" id={`${id}-say-${index}`}>{question.text}</span>
                </>
              );
              return (
                <li
                  key={question.id}
                  className={css.plainStep}
                  data-action-step-block={question.id}
                  data-action-step-open={open ? '' : undefined}
                >
                  {more === null ? (
                    <div className={css.plainHead}>{words}</div>
                  ) : (
                    <button
                      type="button"
                      className={`${css.plainHead} ${css.plainPress}`}
                      aria-expanded={open}
                      aria-label={ACTION_WORDS.stepMore(question.text)}
                      data-action-step-press={question.id}
                      onClick={(event) => { event.stopPropagation(); toggleStep(index); }}
                    >
                      {words}
                      <SetGlyph name="compose-chevron" size={14} className={open ? `${css.plainChevron} ${css.plainChevronOpen}` : css.plainChevron} />
                    </button>
                  )}
                  {open && <p className={css.plainMore} data-action-step-more="">{more}</p>}
                </li>
              );
            })}
          </ol>
          <UnreadPart lines={form.unread} className={css.unreadHere} />
          <Doors row={row} />
          {given !== null && <ActionAnswer {...given} />}
          {given === null && (
            <div className={css.keyRow} data-cardfoot-row="">
              {sentWith === null && <Note row={row} scope={scope} locked={locked} onEnter={sendWords} />}
              <div className={css.keys} role="group" aria-label={ACTION_WORDS.allSteps}>
                {[DONE, COULD_NOT].map((label) => {
                  const chosen = sentWith ?? allEarlier;
                  return (
                    <Key
                      key={label}
                      question={form.questions[0]!}
                      label={label}
                      on={chosen === label}
                      off={chosen !== null && chosen !== label}
                      busy={busy}
                      disabled={locked}
                      letter={label === DONE ? 'D' : 'C'}
                      onPress={() => pressAll(label)}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
      {/* Only what did not simply go: waiting for a busy lane, or refused. A sent answer is its own row above. */}
      <Said text={trouble} tone="plain" />
      <CardMoreHost />
    </div>
  );
}

/* ---- the email ---------------------------------------------------------------------------------------------------- */

function Field({ name, value, strong = false }: { name: string; value: string; strong?: boolean }): JSX.Element {
  return (
    <>
      <dt className={css.mailName}>{name}</dt>
      <dd className={`${css.mailValue} ${strong ? css.mailSubject : ''}`} data-email-field={name.toLowerCase()}>{value}</dd>
    </>
  );
}

function EmailSheet({ row, form, email, where, scope }: {
  row: AnswerRowRead; form: AskForm; email: ActionEmail; where: string; scope: ReplyScopeValue;
}): JSX.Element {
  const id = useId();
  const lane = useLaneWord(row);
  const host = rowHost(row);
  const question = form.questions[0]!;
  const earlier = useMemo(() => answeredPicks(form, row.reply), [form, row.reply]);
  const { sentWith, busy, landed, answer, trouble } = useAnswer(form, scope);
  const locked = busy || sentWith !== null;
  const press = (label: string): void => answer({ [question.id]: [label] }, label);
  const before = earlier[question.id]?.[0] ?? null;
  const after = trouble ?? (landed
    ? (sentWith === DONE ? ACTION_WORDS.emailGoing(lane, firstRecipient(email.to)) : ACTION_WORDS.emailHeld)
    : null);
  const quietDone = landed && trouble === null;
  

  const keyed = where === 'stage';
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const holdRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const send = sendRef.current;
    if (!keyed || send === null) return undefined;
    trackComposerStandIn(send);
    if (!send.disabled) send.focus({ preventScroll: true });
    return () => { releaseComposerStandIn(send); };
  }, [keyed]);
  const onSendKey = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (!keyed || event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    /* The press is this handler's alone: the engine's own click from Return is cancelled, and a held key sends nothing
     * more (the answer is locked after its first press, lib/reply's one attempt). */
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || locked) return;
    press(DONE);
  };
  const onKeysKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!keyed || event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
    const send = sendRef.current;
    const hold = holdRef.current;
    if (send === null || hold === null || send.disabled || hold.disabled) return;
    if (event.target !== send && event.target !== hold) return;
    event.preventDefault();
    event.stopPropagation();
    (event.target === send ? hold : send).focus({ preventScroll: true });
  };
  return (
    <div
      className={`${css.card} ${where === 'stage' ? css.onStageMail : where === 'inline' || where === 'chat' ? css.underRow : css.inFlow}`}
      tabIndex={-1}
      data-action-card={where}
      data-action-look="email"
      data-action-sent={sentWith === null ? undefined : scope.attemptState}
    >
      <article className={css.mail} aria-labelledby={`${id}-subject`} data-email="">
        <dl className={css.mailHead}>
          {email.from !== null && <Field name={ACTION_WORDS.from} value={email.from} />}
          <Field name={ACTION_WORDS.to} value={email.to} />
          {email.cc !== null && <Field name={ACTION_WORDS.cc} value={email.cc} />}
          {email.bcc !== null && <Field name={ACTION_WORDS.bcc} value={email.bcc} />}
          <dt className={css.mailName}>{ACTION_WORDS.subject}</dt>
          <dd className={`${css.mailValue} ${css.mailSubject}`} id={`${id}-subject`} data-email-field="subject">{email.subject}</dd>
        </dl>
        {email.body !== '' && <div className={css.mailBody} data-email-body="">{email.body}</div>}
        {email.attachments.length > 0 && (
          <div className={css.mailFiles} data-email-files="">
            {email.attachments.map((item, index) => <AttachmentCard key={`${item.name}-${index}`} attachment={item} host={host} />)}
          </div>
        )}
      </article>
      <Doors row={row} skip={email.carried} />
      <div className={css.mailKeys} role="group" aria-labelledby={`${id}-subject`} data-email-keys={keyed ? 'keyed' : ''} onKeyDown={onKeysKey}>
        {quietDone
          ? <Said text={after} tone="done" />
          : (
            <>
              <button
                ref={sendRef}
                type="button"
                className={css.sendIt}
                data-action-key={DONE}
                data-email-key="send"
                data-on={sentWith === DONE ? '' : undefined}
                aria-pressed={sentWith === DONE}
                aria-label={keyed && !locked ? ACTION_WORDS.sendItKeyed : undefined}
                disabled={locked}
                onClick={(event) => { event.stopPropagation(); press(DONE); }}
                onKeyDown={onSendKey}
              >
                <span data-email-send-word="">{sentWith === DONE && busy ? ACTION_WORDS.sending : ACTION_WORDS.sendIt}</span>
                {keyed && !locked && (
                  <kbd className={css.sendKey} aria-hidden="true" data-email-send-key="">{ACTION_WORDS.returnKey}</kbd>
                )}
              </button>
              <button
                ref={holdRef}
                type="button"
                className={css.notNow}
                data-action-key={COULD_NOT}
                data-email-key="hold"
                data-on={sentWith === COULD_NOT ? '' : undefined}
                aria-pressed={sentWith === COULD_NOT}
                disabled={locked}
                onClick={(event) => { event.stopPropagation(); press(COULD_NOT); }}
              >
                {ACTION_WORDS.notNow}
              </button>
            </>
          )}
      </div>
      {!quietDone && <Said text={after} tone="plain" />}
      {before !== null && sentWith === null && <Said text={ACTION_WORDS.answeredBefore(ACTION_WORDS.emailWord(before))} tone="done" />}
    </div>
  );
}

/* ---- where it stands -------------------------------------------------------------------------------------------- */

function Card({ row, form, email, where, scope }: {
  row: AnswerRowRead; form: AskForm; email: ActionEmail | null; where: string; scope: ReplyScopeValue;
}): JSX.Element {
  return email !== null
    ? <EmailSheet row={row} form={form} email={email} where={where} scope={scope} />
    : <StepCard row={row} form={form} where={where} scope={scope} />;
}

/** Its own reply scope, aimed exactly where the inbox card aims its reply, for a place with none above it. */
function OwnScope({ row, children }: { row: AnswerRowRead; children: ReactNode }): JSX.Element {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const host = rowHost(row);
  const target = useMemo<ReplyTarget>(() => ({
    host,
    lane: row.lane,
    note: row.file,
    ptyId: lanePane(projects, sessions, { host, lane: row.lane }),
    id: rowId(row),
    generation: typeof row.body === 'string' ? askGeneration(row.body) : (row.asked ?? ''),
    headline: rowAnswerHeadline(row),
  }), [host, row, projects, sessions]);
  return <ReplyScope key={target.generation ?? ''} target={target}>{children}</ReplyScope>;
}

function Scoped({ row, form, email, where }: {
  row: AnswerRowRead; form: AskForm; email: ActionEmail | null; where: string;
}): JSX.Element | null {
  const scope = useReplyScopeIfMounted();
  return scope === null ? null : <Card row={row} form={form} email={email} where={where} scope={scope} />;
}

/** In the flow of a column (the inbox's dropdown, a lane's chat): the scope above it when there is one, else its own. */
function InFlow({ row, form, email, where }: {
  row: AnswerRowRead; form: AskForm; email: ActionEmail | null; where: string;
}): JSX.Element {
  const scope = useReplyScopeIfMounted();
  if (scope !== null) return <Card row={row} form={form} email={email} where={where} scope={scope} />;
  return <OwnScope row={row}><Scoped row={row} form={form} email={email} where={where} /></OwnScope>;
}

/** On the stage: the card in its own reply scope, and back to the chat once the note has left the inbox. */
function OnStage({ row, form, email, onClose }: {
  row: AnswerRowRead; form: AskForm; email: ActionEmail | null; onClose: () => void;
}): JSX.Element {
  const cleared = useStore((s) => isCleared(s.answerDispositions, row));
  useEffect(() => {
    if (!cleared) return undefined;
    const timer = window.setTimeout(onClose, ACTION_STAGE_SENT_MS);
    return () => window.clearTimeout(timer);
  }, [cleared, onClose]);
  return (
    <div className={css.stage} data-stage-note="action">
      <OwnScope row={row}><Scoped row={row} form={form} email={email} where="stage" /></OwnScope>
    </div>
  );
}

export default function ActionPresenter({ where, row, today, onClose }: KindProps): JSX.Element {
  const form = useMemo(() => actionFormOf(row), [row]);
  const email = useMemo(() => actionEmailOf(row, form), [row, form]);
  if (row === null || form === null) return <>{today}</>;
  /* Off the stage, under its row or in the lane's chat (the chat note's reply scope stands above it there), it draws in flow. */
  if (where === 'stage') return <OnStage row={row} form={form} email={email} onClose={onClose} />;
  return <InFlow row={row} form={form} email={email} where={where} />;
}
