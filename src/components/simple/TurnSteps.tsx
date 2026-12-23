

import { lazy, memo, Suspense, useEffect, useState } from 'react';
import type { AnswerRowRead } from '../../lib/answers';
import { stepClock, type StepBlock } from '../../lib/turnSteps';
import { useTip } from '../../lib/tips';
import css from './LaneChat.module.css';
import { useHoldTwo } from './holdTwoLines';

/** The words this block says of its own. */
export const TURN_STEP_WORDS = {
  steps: (n: number): string => `${n} ${n === 1 ? 'step' : 'steps'}`,
  /** The summary line said whole, as its tip and its name read it: "Compare the photos, 7 steps, 1:42". */
  said: (words: string, n: number, ms: number | null): string => (
    [words, TURN_STEP_WORDS.steps(n), ...(ms === null ? [] : [stepClock(ms)])].join(', ')
  ),
  show: (said: string): string => `${said}. Show them`,
  hide: (said: string): string => `${said}. Hide them`,
};

/** A done row's tick, as the live steps drew it. */
function StepTick(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5 10 17.5 19 7" />
    </svg>
  );
}

/** The summary line's chevron, the run line's own: it points along the line while folded and down once open. */
function FoldChevron(): JSX.Element {
  return (
    <span className={css.stepChev} aria-hidden="true">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6.25 9.5 12 15.25l5.75-5.75" />
      </svg>
    </span>
  );
}

/** The wall clock, read once a second while the row under way stands. */
function useSecondClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** The row under way's own clock: the only part of the block that moves every second. */
function StepClock({ since }: { since: number }): JSX.Element {
  const now = useSecondClock();
  return <span className={css.stepTime} data-lane-chat-step-time="">{stepClock(Math.max(0, now - since))}</span>;
}

/** How long the working line's words take to roll to the next ones: short and calm (the chat's own `LIVE_ROLL_MS`). */
export const STEP_ROLL_MS = 240;

/** The working line's words, rolled in place when they change: the old words leave up and out over the new, in the
 *  row's own clipped box (`.stepRoll`), by transform and opacity only, so a change of words never lays the chat out. */
function RollWords({ words }: { words: string }): JSX.Element {
  const [roll, setRoll] = useState<{ words: string; was: string | null; n: number }>(() => ({ words, was: null, n: 0 }));
  if (roll.words !== words) setRoll({ words, was: roll.words, n: roll.n + 1 });
  const turn = roll.n;
  useEffect(() => {
    if (turn === 0) return undefined;
    const timer = window.setTimeout(() => setRoll((r) => (r.n === turn ? { ...r, was: null } : r)), STEP_ROLL_MS);
    return () => window.clearTimeout(timer);
  }, [turn]);
  return (
    <>
      {roll.was !== null && (
        <span key={`was${turn}`} className={`${css.liveWord} ${css.liveWordOut}`} aria-hidden="true">{roll.was}</span>
      )}
      <span key={`now${turn}`} className={turn > 0 ? `${css.liveWord} ${css.liveWordIn}` : css.liveWord} data-lane-chat-step-words="">
        {roll.words}
      </span>
    </>
  );
}

interface StepLineProps {
  words: string;
  /** How long a finished step took, or null (a remark, the row under way, or no stamp). */
  took: number | null;
  live: boolean;
  /** When the turn under way began, for the working line's clock. */
  since: number | null;
  kind: 'step' | 'remark' | 'thinking';
  /** A remark's whole words, as its tip; a step names none. */
  tipWords: string | undefined;
}

/** One row, drawn from plain values only, so a row whose words and time stand still is never drawn again. */
function StepRowLine({ words, took, live, since, kind, tipWords }: StepLineProps): JSX.Element {
  const tip = useTip();
  /* The working line may take two lines (./holdTwoLines) and keeps two for the rest of the turn once it has. */
  const { ref, held } = useHoldTwo(words);
  return (
    <li className={css.stepRow} data-step={live ? 'live' : 'done'} data-step-kind={kind} data-lane-chat-step="" data-tip={tip(tipWords)}>
      <span className={css.stepMark} aria-hidden="true">{live ? <span className={css.liveRing} /> : <StepTick />}</span>
      {live
        ? <span className={`${css.stepWords} ${css.stepRoll}`} ref={ref} data-wrap-held={held ? '' : undefined}><RollWords words={words} /></span>
        : <span className={css.stepWords} data-lane-chat-step-words="">{words}</span>}
      {live
        ? since !== null && <StepClock since={since} />
        : took !== null && <span className={css.stepTime} data-lane-chat-step-time="">{stepClock(took)}</span>}
    </li>
  );
}
const StepLine = memo(StepRowLine);

/**
 * THE BLOCK: while the turn works, its one working line; once it ends, its summary line alone, whose press opens every
 * row in place.
 */
function TurnSteps({ block, aside = false }: { block: StepBlock; aside?: boolean }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const tip = useTip();
  const { summary, folded, live } = block;
  if (summary === null && live === null) return null;
  /* THE LINE STEPS ASIDE, ITS ROOM STAYS (task 315; Evals' calm arrival press, 2 Nov 2026 00:41Z: the chat dropped 88 pt
   * when the seat went to working and this block was taken away). While the header draws the lane's one live line
   * (LaneChat `lineAside`, ./LiveLineLook; Look A: no steps block in the thread while it does) the row under way keeps
   * only its room: an empty, hidden row of the same box, with no ring, no words, no clock and none of the block's marks,
   * so the chat's height never changes with the seat's state. */
  if (aside && live !== null && summary === null) {
    return (
      <div className={css.steps} data-lane-chat-room="" aria-hidden="true" style={{ visibility: 'hidden' }}>
        <div className={css.stepClip}>
          <ol className={css.stepList}><li className={css.stepRow} /></ol>
        </div>
      </div>
    );
  }
  const said = summary === null ? '' : TURN_STEP_WORDS.said(summary.words, summary.count, summary.ms);
  const lines = (open ? folded : []).map((row) => (
    <StepLine
      key={row.key}
      words={row.words}
      took={row.took}
      live={false}
      since={null}
      kind={row.kind}
      tipWords={row.kind === 'remark' ? row.words : undefined}
    />
  ));
  /* THE WORKING LINE IS ONE NODE FOR THE WHOLE TURN: keyed by its place, never by its step, so a new step rolls its
   * words in place and never draws a new row. */
  if (live !== null) {
    lines.push(<StepLine key="live" words={live.words} took={null} live since={live.since} kind={live.kind} tipWords={undefined} />);
  }
  const state = live !== null ? 'live' : 'done';
  

  if (summary !== null && summary.count === 0 && lines.length === 0) {
    return (
      <div className={css.steps} data-lane-chat-steps="done">
        <p className={css.stepNone} data-lane-chat-steps-none="">
          <span className={css.stepMark} aria-hidden="true" />
          <span className={css.stepWords} data-lane-chat-steps-words="">{summary.words}</span>
        </p>
      </div>
    );
  }
  return (
    <div className={css.steps} data-lane-chat-steps={state}>
      {summary !== null && (
        <button
          type="button"
          className={css.stepFold}
          aria-expanded={open}
          aria-label={open ? TURN_STEP_WORDS.hide(said) : TURN_STEP_WORDS.show(said)}
          data-tip={tip(said)}
          data-lane-chat-steps-fold={summary.count}
          onClick={() => setOpen((was) => !was)}
        >
          <span className={css.stepMark} aria-hidden="true"><FoldChevron /></span>
          <span className={css.stepWords} data-lane-chat-steps-words="">{summary.words}</span>
          <span className={css.stepFoldCount} aria-hidden="true">{`· ${TURN_STEP_WORDS.steps(summary.count)}${summary.ms === null ? '' : ' ·'}`}</span>
          {summary.ms !== null && <span className={css.stepTime} aria-hidden="true" data-lane-chat-steps-time="">{stepClock(summary.ms)}</span>}
        </button>
      )}
      {lines.length > 0 && (
        <div className={css.stepClip}>
          <ol className={css.stepList} data-lane-chat-step-list="">{lines}</ol>
        </div>
      )}
    </div>
  );
}

export default memo(TurnSteps);

/* ---- THE INBOX NOTE THE TURN FILED, under its answer (components/simple/TurnNote). Its drawing is fetched with the
 * inbox's own parts the first time a finished turn holds one, as the chat's opened note is (./ChatNoteSlot), so the
 * chat's first paint and its tests carry none of them. ---- */
/* ASKED AGAIN UNTIL IT HAS RUN. The one file prototype (tests/prototype/build.mjs) inlines every lazily imported file
 * after its own boot, which awaits as it pours the estate in, so a turn that finished before the boot has run to its end
 * asks for this file before it has run, and the ask fails (seen 17 Oct 2026: "Cannot access before initialization", the
 * whole chat blank). The app's own build fetches it as a file of its own, and its first ask lands. */
function loadTurnNote(tries = 0): Promise<typeof import('./TurnNote')> {
  return import('./TurnNote').catch((error: unknown) => {
    if (tries >= 100) throw error;
    return new Promise<void>((resolve) => { window.setTimeout(resolve, 100); }).then(() => loadTurnNote(tries + 1));
  });
}
const TurnNoteBody = lazy(() => loadTurnNote());

/** The note at the foot of its turn. Nothing stands there while its drawing is first fetched. */
export function TurnNoteSlot({ row }: { row: AnswerRowRead }): JSX.Element {
  return (
    <Suspense fallback={null}>
      <TurnNoteBody row={row} />
    </Suspense>
  );
}
