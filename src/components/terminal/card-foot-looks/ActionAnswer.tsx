

import type { KeptPicture } from './replyPictures';
import { sastClock } from './cardFootLook';
import { Thumb, Tick } from './ReplyChips';
import css from './ReplyLook.module.css';

export const ACTION_ANSWER_WORDS = {
  sent: 'Sent',
  sending: 'Sending',
  waiting: 'Waiting',
  yours: 'Your answer',
} as const;

function Mark({ label }: { label: string | null }): JSX.Element {
  return (
    <span className={css.answerMark} data-action-answer-mark={label === 'Could not' ? 'could-not' : 'done'}>
      {label === 'Could not'
        ? (
          <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 5h5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        )
        : <Tick />}
    </span>
  );
}

function Pictures({ pictures }: { pictures: readonly KeptPicture[] }): JSX.Element | null {
  if (pictures.length === 0) return null;
  return (
    <span className={css.answerPicturesA} data-action-answer-pictures={String(pictures.length)}>
      {pictures.map((picture, index) => (
        <Thumb key={`${picture.name}-${index}`} src={picture.src} name={picture.name} className={css.answerThumb} />
      ))}
    </span>
  );
}

export default function ActionAnswer({ label, words, pictures, at, pending, waiting = false }: {
   
  label: string | null;
  words: string;
  pictures: readonly KeptPicture[];
  /** When it was first seen sent here, or null for an answer given before this run. */
  at: number | null;
  /** Still on its way. */
  pending: boolean;
  /** Held for the lane, which SIMUX sends by itself as soon as the lane can take it (the line under it says so). */
  waiting?: boolean;
}): JSX.Element {
  const going = waiting ? ACTION_ANSWER_WORDS.waiting : ACTION_ANSWER_WORDS.sending;
  const time = pending ? going : at === null ? ACTION_ANSWER_WORDS.sent : sastClock(at);
  const spoken = [label, words].filter((part) => part !== null && part !== '').join('. ');
  return (
    <div className={css.answerA} data-action-answer="" data-action-answer-pending={pending ? '' : undefined}
      role="status" aria-label={`${ACTION_ANSWER_WORDS.yours}: ${spoken}`}>
      <div className={css.answerHead}>
        <Mark label={label} />
        <span className={css.answerLabel}>{label ?? ACTION_ANSWER_WORDS.yours}</span>
        <span className={css.answerTime} data-action-answer-time="">{time}</span>
      </div>
      {words !== '' && <p className={css.answerWords}>{words}</p>}
      <Pictures pictures={pictures} />
    </div>
  );
}
