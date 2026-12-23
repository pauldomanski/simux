

import type { KeyboardEvent } from 'react';
import SetGlyph from '../avatar/SetGlyph';
import { dayTime } from '../simple/chatTime';
import { useTip } from '../../lib/tips';
import type { StripNewest } from '../../lib/laneStageStrip';
import css from './LaneStageStrip.module.css';

/** The lane as the strip's dot says it: at work, waiting on him, or anything else. */
export type StripTone = 'working' | 'asking' | 'account' | 'quiet';

export interface LaneStageStripProps {
  /** The lane header's own state word, handed in so the strip and the header can never say two things. */
  word: string;
  tone: StripTone;
  newest: StripNewest | null;
  /** One press: back to the chat. */
  onPress: () => void;
}

export const LANE_STAGE_STRIP_WORDS = {
  /** The strip's name for a screen reader and its tip: what one press does. */
  back: 'Back to the chat',
} as const;

const DOT: Record<StripTone, string> = {
  working: css.dotWorking, asking: css.dotAsking, account: css.dotAccount, quiet: css.dotQuiet,
};
const WORD: Record<StripTone, string> = {
  working: css.wordWorking, asking: css.wordAsking, account: css.wordAccount, quiet: css.wordQuiet,
};

export default function LaneStageStrip({ word, tone, newest, onPress }: LaneStageStripProps): JSX.Element {
  const tip = useTip();
  /* RETURN AND SPACE PRESS ONCE, HERE. An engine turns Return on a button into a click as the key goes down and Space
   * into one as it comes up; taking both as the key goes down, and saying so, leaves exactly one press whichever
   * engine draws the strip. A chord, a held key and a composing press are not this key. */
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    onPress();
  };
  return (
    <button
      type="button"
      className={css.strip}
      data-lane-strip=""
      aria-label={LANE_STAGE_STRIP_WORDS.back}
      data-tip={tip(LANE_STAGE_STRIP_WORDS.back)}
      onClick={onPress}
      onKeyDown={onKeyDown}
    >
      <SetGlyph name="ctl-chat" size={14} className={css.mark} />
      <span className={`${css.dot} ${DOT[tone]}`} data-lane-strip-dot={tone} aria-hidden="true" />
      <span className={`${css.word} ${WORD[tone]}`} data-lane-strip-word="">{word}</span>
      {newest !== null && (
        <span
          className={newest.mine ? `${css.line} ${css.mine}` : css.line}
          data-lane-strip-line=""
          data-lane-strip-mine={newest.mine ? '' : undefined}
        >
          {newest.text}
        </span>
      )}
      {newest !== null && newest.at !== null && (
        <span className={css.time} data-lane-strip-time="">{dayTime(newest.at)}</span>
      )}
    </button>
  );
}
