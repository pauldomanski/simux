/* Offer choices and a note become one answer when Send is pressed. */
import { useContext, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useOfferAnswer, type OfferWord } from '../../lib/offerAnswer';
import { ASK_SENTENCES } from '../../lib/askWords';
import { offerAnswerOf, noteWordsOf } from '../../lib/yesNote';
import { NoteFootContext } from '../kinds/NoteBox';
import boxCss from '../kinds/NoteBox.module.css';
import { sastClock, sentTimeOf } from '../terminal/card-foot-looks/cardFootLook';
import foot from '../terminal/card-foot-looks/CardFoot.module.css';
import {
  ReplyScope, ReplyAttachments, ReplyField, grow, useReplyDrop, useReplyScopeIfMounted, type ReplyScopeValue, type ReplyTarget,
} from './AskCard';
import askCss from './AskCard.module.css';
import css from './YesNoteOffer.module.css';
import { isSendKey } from '../../lib/sendKeys';

/** Every word the controls draw that is not the note's or his: the keys and the box, in the words they wear today. */
export const YES_NOTE_WORDS = {
  yes: 'Yes',
  notNow: 'Not now',
  sending: 'Sending',
  field: 'Add a note',
  send: 'Send',
  sendLabel: 'Send your note to the lane',
  sent: 'Sent',
} as const;

function Check(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2.2 5.3 4.1 7.1 7.9 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
        strokeLinejoin="round" />
    </svg>
  );
}

/** Where his answer stands, from this window's memory first and else the reply on file (lib/yesNote `offerAnswerOf`). */
function useAnswerHere(target: ReplyTarget, reply: string | undefined) {
  const answer = useOfferAnswer(target);
  const onFile = offerAnswerOf(reply);
  const fresh = answer.state === 'said' && answer.word !== null;
  const word: OfferWord | null = fresh ? answer.word : onFile?.word ?? null;
  const note = fresh ? answer.note ?? '' : onFile?.note ?? '';
  const key = `${target.host}\u0000${target.id}\u0000${target.generation ?? ''}`;
  const at = sentTimeOf(key, word !== null, fresh);
  return { answer, word, note, at };
}

/** HIS ANSWER, SETTLED: the card foot's own row (../terminal/card-foot-looks `CardFootSent`), his word and his time,
 *  and the words that went with it on a line of their own under the word. */
function Settled({ word, note, at }: { word: OfferWord; note: string; at: number | null }): JSX.Element {
  return (
    <div
      className={`${foot.sentRow}${note !== '' ? ` ${css.withNote}` : ''}`}
      data-cardfoot-sent="a"
      data-answer-offer-said=""
      role="status"
    >
      <span className={foot.check}><Check /></span>
      <span className={foot.sentWords}>{word}</span>
      <span className={foot.sentTime}>{at === null ? YES_NOTE_WORDS.sent : sastClock(at)}</span>
      {note !== '' && <span className={css.sentNote} data-yes-note-said-note="">{note}</span>}
    </div>
  );
}

/** Picks do not file anything. Send captures the selected word. */
function Keys({ id, offer, words, answer }: {
  id: string;
  offer: string;
  words: readonly OfferWord[];
  answer: ReturnType<typeof useOfferAnswer>;
}): JSX.Element {
  const scope = useReplyScopeIfMounted();
  const busy = scope?.sending || scope?.attemptState === 'submitting' || scope?.attemptState === 'delivering';
  return (
    <div className={css.keys} role="group" aria-label={offer} data-yes-note-keys="">
      {words.map((word) => {
        const on = answer.picked === word;
        return (
          <button key={word} type="button" className={css.pick} aria-pressed={on} disabled={busy}
            data-yes-note-pick={word}
            {...(word === 'Yes' ? { 'data-answer-offer-yes': id } : { 'data-note-not-now': id })}
            onClick={(event) => { event.stopPropagation(); answer.pick(on ? null : word); }}>
            <span className={css.mark} aria-hidden="true">{on && <Check />}</span>
            <span>{word === 'Yes' ? YES_NOTE_WORDS.yes : YES_NOTE_WORDS.notNow}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The shared reply field and its one Send, including Enter without modifiers. */
function Box({ target, scope, answer, word, onNotNowFiled }: {
  target: ReplyTarget;
  scope: ReplyScopeValue;
  answer: ReturnType<typeof useOfferAnswer>;
  /** His answer, once he has given it. */
  word: OfferWord | null;
  onNotNowFiled?: () => void;
}): JSX.Element {
  const { draft, setDraft, paste, attemptState, attemptReason, attachments, uploading, picking } = scope;
  const drop = useReplyDrop();
  const words = draft.trim() !== '' || attachments.some((item) => item.state === 'uploaded');
  const busy = scope.sending || attemptState === 'submitting' || attemptState === 'delivering';
  const pick = word === null ? answer.picked : null;
  const shown = words || pick !== null;
  const can = shown && !busy && !uploading && !picking;
  const said = attemptState === 'queued'
    ? attemptReason ?? null
    : attemptState === 'failed' ? ASK_SENTENCES.replyFailed : null;
  const send = (): void => {
    if (!can) return;
    const picked = pick;
    if (picked === null) { scope.send(''); return; }
    scope.send(picked, {
      onFiled: (filed, text, state) => {
        if (!filed) {
          // The queue owns this answer even when its first filing failed.
          if (state !== 'failed') answer.pick(null);
          return;
        }
        answer.settle(picked, offerAnswerOf(text)?.note ?? noteWordsOf(draft));
        if (picked === 'Not now') onNotNowFiled?.();
      },
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
     
    if (!isSendKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    send();
  };
  return (
    <div className={`${boxCss.box} ${css.box}`} data-note-box="open" data-yes-note-box="" {...drop}>
      <ReplyAttachments />
      <div className={boxCss.line}>
        <ReplyField>
          <textarea
            ref={(el) => { grow(el); }}
            className={`${askCss.frameField} ${askCss.fieldGrow} ${boxCss.field}`}
            data-reply-input={target.id}
            data-note-field=""
            rows={1}
            value={draft}
            placeholder={YES_NOTE_WORDS.field}
            aria-label={YES_NOTE_WORDS.field}
            disabled={busy}
            onPaste={paste}
            onChange={(event) => { setDraft(event.target.value); grow(event.currentTarget); }}
            onKeyDown={onKeyDown}
          />
        </ReplyField>
        {shown && (
          <button
            type="button"
            className={boxCss.send}
            data-note-send={target.id}
            data-yes-note-send="primary"
            aria-label={YES_NOTE_WORDS.sendLabel}
            disabled={!can}
            onClick={(event) => { event.stopPropagation(); send(); }}
          >
            {busy ? YES_NOTE_WORDS.sending : YES_NOTE_WORDS.send}
          </button>
        )}
      </div>
      {said !== null && <p className={boxCss.said} role="status" data-note-said={attemptState}>{said}</p>}
    </div>
  );
}

/** Where his answer is in the question's keys' place: the keys while he has not answered, his answer once he has. */
function Act({ target, offer, words, reply }: {
  target: ReplyTarget;
  offer: string;
  words: readonly OfferWord[];
  reply: string | undefined;
}): JSX.Element {
  const { answer, word, note, at } = useAnswerHere(target, reply);
  const state = word === 'Yes' ? 'yes' : word === 'Not now' ? 'not-now'
    : answer.picked !== null ? 'picked' : 'ask';
  return (
    <div className={css.offer} data-answer-offer={target.id} data-answer-offer-state={state} data-yes-note=""
      data-cardfoot="a">
      <p className={css.question} data-answer-offer-question="">{offer}</p>
      {word !== null
        ? <Settled word={word} note={note} at={at} />
        : <Keys id={target.id} offer={offer} words={words} answer={answer} />}
    </div>
  );
}

/** Draw the box inside the note's existing scope. */
function ScopedBox({ target, reply, onNotNowFiled }: {
  target: ReplyTarget; reply: string | undefined; onNotNowFiled?: () => void;
}): JSX.Element | null {
  const scope = useReplyScopeIfMounted();
  const { answer, word } = useAnswerHere(target, reply);
  if (scope === null) return null;
  return <Box target={target} scope={scope} answer={answer} word={word} onNotNowFiled={onNotNowFiled} />;
}

interface ActProps {
  target: ReplyTarget;
  offer: string;
  reply: string | undefined;
  onNotNowFiled?: (from: HTMLElement | null) => void;
}

function ScopedAct({ target, offer, reply, onNotNowFiled }: ActProps): JSX.Element {
  const claim = useContext(NoteFootContext)?.claim;
  useLayoutEffect(() => { claim?.(); }, [claim]);
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className={css.act} data-yes-note-act="" data-note-act="offer">
      <Act target={target} offer={offer} words={['Yes', 'Not now']} reply={reply} />
      <ScopedBox target={target} reply={reply} onNotNowFiled={() => onNotNowFiled?.(box.current)} />
    </div>
  );
}

/** Opened notes always have a scope so every choice uses the same Send. */
export function YesNoteAct(props: ActProps): JSX.Element {
  const scope = useReplyScopeIfMounted();
  return scope === null
    ? <ReplyScope target={props.target}><ScopedAct {...props} /></ReplyScope>
    : <ScopedAct {...props} />;
}

/** The stage off card offers Yes only, on its own line above the box. */
export function YesNoteCardOffer({ target, offer, reply }: Omit<ActProps, 'onNotNowFiled'>): JSX.Element {
  return (
    <div className={css.card} data-yes-note-card="offer">
      <Act target={target} offer={offer} words={['Yes']} reply={reply} />
    </div>
  );
}

export function YesNoteCardBox({ target, reply }: Pick<ActProps, 'target' | 'reply'>): JSX.Element {
  return (
    <div className={css.cardBox} data-yes-note-card="box">
      <ScopedBox target={target} reply={reply} />
    </div>
  );
}
