

import { useLayoutEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import type { AskForm, AskQuestion } from '../../../lib/ask';
import {
  answeredOn, EVAL_WORDS, taskCount, taskSentence, verdictOf, type ReviewAnswers, type ReviewItem,
} from '../../../lib/evalReview';
import { grow, RECOMMEND_WORDS, ReplyAttachments, useReplyScopeIfMounted } from '../../inbox/AskCard';
import { captionParts, optionPicture, sentenceStart } from './lightTableParts.ts';
import css from './Gallery.module.css';

/** The words the pick in the inbox says that the table does not already say. */
export const PANEL_PICK_WORDS = {
  head: 'Your pick',
  sends: 'Picking one sends your answer.',
  passed: 'Passed',
  failed: 'Failed',
} as const;

export interface PanelPickProps {
  form: AskForm;
  /** The one choice the note asks beside its pictures (./lightTable `panelPickOf`). */
  question: AskQuestion;
  /** The note's words question, if it asks one: its field rides with the pick. */
  words: AskQuestion | null;
  items: readonly ReviewItem[];
  answers: ReviewAnswers;
  thumbOf: (item: ReviewItem) => string | null;
  mode: 'open' | 'answered' | 'sent';
  /** The send failed: his answers are kept and the pick can be pressed again. */
  failed: boolean;
  /** Nothing can be pressed: answered, sent, or on its way. */
  readOnly: boolean;
  /** When he answered, from the reply file, for an answered note. */
  replied: string;
  /** The summary he saw when he pressed, for "Sent." */
  sentSummary: string;
  /** One press: pick this option and send. */
  onPick: (label: string) => void;
  onWords: (questionId: string, value: string) => void;
  /** Unlock an answered note, to answer it again. */
  onChange: () => void;
}

/** The press on a control never takes the keys from the table, so P and F keep working after a click here. */
function keepKeys(event: ReactMouseEvent): void {
  event.preventDefault();
}

function Tick(): JSX.Element {
  return (
    <svg className={css.tick} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2.5 7.5 3 3 6-7" />
    </svg>
  );
}

export default function PanelPick({
  form, question, words, items, answers, thumbOf, mode, failed, readOnly, replied, sentSummary, onPick, onWords, onChange,
}: PanelPickProps): JSX.Element {
  const scope = useReplyScopeIfMounted();
  const blockRef = useRef<HTMLDivElement>(null);
  /* ALWAYS IN SIGHT: when the pick arrives under its row, the row is brought into the inbox's view with it. */
  useLayoutEffect(() => {
    const row = blockRef.current?.closest<HTMLElement>('[data-answer-row]') ?? blockRef.current;
    row?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const picked = answers.picks[question.id] ?? [];
  const pictured = question.options.map((option) => optionPicture(option, items));
  const firstPicture = pictured.find((item) => item !== null) ?? null;
  const thumbRatio = firstPicture !== null && firstPicture.w > 0 && firstPicture.h > 0 ? firstPicture.w / firstPicture.h : 1.6;
  const judged = items.every((item) => verdictOf(item, answers) !== null);
  const ready = mode === 'open' && judged && picked.length === 0;
  const help = (question.help ?? '').trim();
  const sending = scope?.sending === true;
  const state = mode === 'sent' ? 'sent' : mode === 'answered' ? 'answered' : failed ? 'failed' : sending ? 'sending' : 'open';
  const verdicts = taskSentence(taskCount(form, answers));

  return (
    <div
      ref={blockRef}
      className={css.panelPick}
      data-gallery-panel-pick={state}
      data-ready={ready ? '' : undefined}
      style={{ '--thumb-ratio': Math.min(1.8, Math.max(0.75, thumbRatio)).toFixed(4) } as CSSProperties}
    >
      <p className={css.panelHead}>{PANEL_PICK_WORDS.head}</p>
      <p className={css.panelAsk} data-gallery-panel-ask="">{sentenceStart(question.text.trim())}</p>
      {help !== '' && <p className={css.panelHelp}>{sentenceStart(help)}</p>}
      <div className={css.panelOptions} role="radiogroup" aria-label={question.text}>
        {question.options.map((option, index) => {
          const item = pictured[index] ?? null;
          const on = picked.includes(option.label);
          const said = item === null ? null : verdictOf(item, answers);
          const label = captionParts(option.label);
          const src = item === null ? null : thumbOf(item);
          const gloss = (option.gloss ?? '').trim();
          return (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={on}
              className={`${css.panelOption} ${on ? css.panelOptionOn : ''}`}
              data-gallery-option={option.label}
              disabled={readOnly}
              onMouseDown={keepKeys}
              onClick={() => onPick(option.label)}
            >
              {firstPicture !== null && (
                <span className={item === null ? `${css.panelThumb} ${css.panelThumbNone}` : css.panelThumb} aria-hidden="true">
                  {src !== null && <img src={src} alt="" draggable={false} />}
                </span>
              )}
              <span className={css.panelWords}>
                <span className={css.panelName}>
                  {label.letter !== null && <span className={css.letterSmall} aria-hidden="true">{label.letter}</span>}
                  <span>{sentenceStart(label.name)}</span>
                </span>
                {gloss !== '' && <span className={css.panelGloss}>{sentenceStart(gloss)}</span>}
                {(said !== null || option.recommended === true) && (
                  <span className={css.panelFoot}>
                    {said !== null && (
                      <span className={`${css.said} ${said === 'Pass' ? css.saidPass : css.saidFail}`} data-gallery-said={said}>
                        <span className={`${css.dot} ${said === 'Pass' ? css.dotPass : css.dotFail}`} aria-hidden="true" />
                        {said === 'Pass' ? PANEL_PICK_WORDS.passed : PANEL_PICK_WORDS.failed}
                      </span>
                    )}
                    {option.recommended === true && <span className={css.recommend}>{RECOMMEND_WORDS}</span>}
                  </span>
                )}
              </span>
              {on && <span className={css.panelCheck} aria-hidden="true"><Tick /></span>}
            </button>
          );
        })}
      </div>
      {words !== null ? (
        (!readOnly || (answers.words[words.id] ?? '') !== '') && (
          <textarea
            ref={grow}
            className={css.panelField}
            rows={1}
            value={answers.words[words.id] ?? ''}
            readOnly={readOnly}
            placeholder={sentenceStart((words.placeholder ?? words.text).trim())}
            aria-label={words.text}
            data-gallery-words={words.id}
            onChange={(event) => { onWords(words.id, event.target.value); grow(event.target); }}
          />
        )
      ) : scope !== null && (!readOnly || scope.draft !== '') && (
        <textarea
          ref={grow}
          className={css.panelField}
          rows={1}
          value={scope.draft}
          readOnly={readOnly}
          placeholder={EVAL_WORDS.anythingElse}
          aria-label={EVAL_WORDS.anythingElse}
          data-gallery-draft=""
          onChange={(event) => { scope.setDraft(event.target.value); grow(event.target); }}
          onPaste={scope.paste}
        />
      )}
      {scope !== null && <ReplyAttachments />}
      <div className={css.panelLine} aria-live="polite" data-gallery-panel-line="">
        {state === 'sent' ? (
          <p className={css.sentLine}><Tick />{EVAL_WORDS.sent}<span className={css.panelQuiet}>{sentSummary}</span></p>
        ) : state === 'answered' ? (
          <>
            <p className={css.panelQuiet}>{answeredOn(replied)}</p>
            <button type="button" className={css.panelChange} data-gallery-change="" onClick={onChange}>{EVAL_WORDS.change}</button>
          </>
        ) : state === 'failed' ? (
          <p className={css.failedLine}>{EVAL_WORDS.notSent}</p>
        ) : state === 'sending' ? (
          <p className={css.panelQuiet}>{EVAL_WORDS.sending}</p>
        ) : (
          <p className={css.panelQuiet}>{verdicts === '' ? PANEL_PICK_WORDS.sends : `${verdicts} ${PANEL_PICK_WORDS.sends}`}</p>
        )}
      </div>
    </div>
  );
}
