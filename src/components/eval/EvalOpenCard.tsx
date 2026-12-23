


import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import type { AskForm } from '../../lib/ask';
import { answeredOn, EVAL_WORDS, evalCountLine, readSentAnswers } from '../../lib/evalReview';
import { reportFailure } from '../../lib/alert';
import { useTip } from '../../lib/tips';
import type { ReplyTarget } from '../inbox/AskCard';
import css from './EvalOpenCard.module.css';

/** Which note an Open Eval opens: the box, the lane and the file. */
export type EvalDoor = Pick<ReplyTarget, 'host' | 'lane' | 'note'>;

/** THE ONE OPEN EVAL ACT. The tab is keyed by the note and named by the eval's
 *  own title, else the row's line; a tab that cannot open says so in the app's
 *  one failure report. Opening marks nothing read and nothing answered. */
export function useOpenEval(form: AskForm, door: EvalDoor, headline?: string): () => void {
  const openEvalTab = useStore((s) => s.openEvalTab);
  const title = form.title.trim();
  return () => {
    const opened = openEvalTab({ host: door.host, lane: door.lane, file: door.note }, title || headline || 'Eval');
    if (!opened.ok) reportFailure('SIMUX could not open this eval.', opened.detail ?? '');
  };
}

/** When he answered this eval, in his zone, or null while it is unanswered. */
export function useAnsweredLine(form: AskForm, sentReply: string | undefined): string | null {
  return useMemo(() => {
    if (sentReply === undefined) return null;
    const sent = readSentAnswers(form, sentReply);
    return sent === null ? null : answeredOn(sent.replied);
  }, [form, sentReply]);
}

export interface EvalOpenCardProps {
  form: AskForm;
  target: ReplyTarget;
  /** The line the row above already draws, so the title is not said twice. */
  headline?: string;
  /** Every other line the row above already draws, such as its question line,
   *  so neither the title nor the intro is said a second time. */
  shown?: readonly string[];
  /** The reply he already sent, when the listing carried one. */
  sentReply?: string;
}

/** Two lines say the same thing when they match with their spacing evened out. */
function sameWords(a: string, b: string): boolean {
  const even = (s: string) => s.replace(/\s+/g, ' ').trim();
  return even(a) !== '' && even(a) === even(b);
}



export default function EvalOpenCard({ form, target, headline, shown = [], sentReply }: EvalOpenCardProps): JSX.Element {
  const open = useOpenEval(form, target, headline);
  const answered = useAnsweredLine(form, sentReply);
  const title = form.title.trim();
  const onRow = [headline ?? '', ...shown];
  const said = (words: string) => onRow.some((line) => sameWords(words, line));
  const intro = form.intro !== null && form.intro.trim() !== '' && !said(form.intro) ? form.intro : null;
  const line = answered ?? intro ?? evalCountLine(form);
  return (
    <div className={css.card} data-eval-open-card={target.id} data-eval-open-answered={answered === null ? undefined : ''}>
      <div className={css.words}>
        {title !== '' && !said(title) && (
          <p className={css.title} data-eval-open-title="">{title}</p>
        )}
        <p className={css.line} data-eval-open-line="">{line}</p>
      </div>
      {/* THE CARD FACE'S ONE PRESS for an eval, so the keyboard's Open on an
          unfolded eval goes into the eval rather than to a delivery. */}
      <button type="button" className={css.open} data-eval-open={target.id} data-answer-primary="eval" onClick={open}>
        {EVAL_WORDS.openEval}
      </button>
    </div>
  );
}

export interface EvalRowButtonProps {
  form: AskForm;
  /** The note it opens, and the row's id for the button's own mark. */
  target: EvalDoor & Pick<ReplyTarget, 'id'>;
  /** The row's own line, the tab's name when the eval carries no title. */
  headline?: string;
  /** The reply he already sent, when the listing carried one. */
  sentReply?: string;
  /** The row's own button dress: the surface drawing it owns its look. */
  className?: string;
  /** The button is the row's face press, so the keyboard's Open goes straight
   *  into the eval from the folded row instead of unfolding it. */
  primary?: boolean;
  /** A mark after the words, drawn by the surface that owns the button's dress (the inbox tray's door arrow). */
  after?: ReactNode;
}

/**
 * OPEN EVAL ON THE FOLDED ROW (2026-09-30). The card's act from the row's own
 * line: the press opens the tab and does nothing else, so it never folds or
 * unfolds the row, never marks it read or answered, and never reaches the row's
 * own press behind it. An answered eval keeps the button, because he may look
 * again, and says when he answered in its name and its tip, the card's
 * sentence.
 *
 * AND THE KEYBOARD'S OPEN IS THIS BUTTON on a surface that says so with
 * `primary` (2026-10-01). Without it, Enter on a folded eval found no face
 * press, unfolded the row and pressed the first delivery, so the keyboard way
 * in was the expanding he had asked never to need.
 */
export function EvalRowButton({ form, target, headline, sentReply, className, primary, after }: EvalRowButtonProps): JSX.Element {
  const tip = useTip();
  const open = useOpenEval(form, target, headline);
  const answered = useAnsweredLine(form, sentReply);
  const what = form.title.trim() || (headline ?? '').trim();
  const name = what === '' ? EVAL_WORDS.openEval : `${EVAL_WORDS.openEval}: ${what}`;
  return (
    <button
      type="button"
      className={className}
      data-answer-eval-open={target.id}
      data-answer-primary={primary ? 'eval' : undefined}
      data-answer-eval-answered={answered === null ? undefined : ''}
      aria-label={answered === null ? name : `${/[.!?]$/.test(name) ? name : `${name}.`} ${answered}`}
      data-tip={tip(answered)}
      onClick={(event: MouseEvent<HTMLButtonElement>) => { event.stopPropagation(); open(); }}
    >
      {EVAL_WORDS.openEval}
      {after}
    </button>
  );
}
