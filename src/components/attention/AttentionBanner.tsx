


import { useCallback } from 'react';
import { showAgent, useStore } from '../../store/useStore';
import { askingSeats, type AskingSeat } from '../../lib/attention';
import {
  askAge, askSentence, paneChoices, sendLaneAnswer, type DialogChoice,
} from '../../lib/laneAnswer';
import { failureText, reportFailure } from '../../lib/alert';
import Plate from '../avatar/Plate';
import { useLaneNames } from '../../lib/laneNames';
// THE BANNER OFFERS ONLY THE PRESSES THE REQUEST CARD OFFERS (14 Oct 2026): it used to filter rows by choicePressable
// alone, so a usage limit chooser drew "Upgrade your plan" as a one press button. requestButtons leaves every paying
// row out, keeps a safe row only beside plain declines, and draws none where the reading cannot tell.
import { requestButtons } from '../simple/RequestCard';
import css from './AttentionBanner.module.css';

/** Past this many asking lanes the banner collapses to one line. Two, so the
 *  ordinary case (one lane stalled, or two) keeps its doors and its sentences,
 *  and a morning where the whole estate is waiting keeps the stage. */
export const BANNER_ROWS_MAX = 2;

/**
 * GO THERE follows the shared seat navigation: Assistant opens her corner chat;
 * every other seat opens its agent surface, even when it was already selected.
 */
function goThere(seat: AskingSeat): void {
  showAgent(seat.agentId);
}

/** How this seat's ask reads, in one sentence and one age. */
function askLine(seat: AskingSeat, now: number): { what: string; age: string | null } {
  return {
    what: askSentence(seat.marker),
    age: askAge(seat.marker?.since ?? null, now),
  };
}

/**
 * THE INLINE DOORS, and they are the same press the dock's chip offers.
 *
 * ONE KEY SENDER FOR THE WHOLE APP (`lib/laneAnswer.sendLaneAnswer`). This
 * component chooses nothing about what goes down the wire: it hands the seam
 * the row the scanner read and the pane it was read from, and the seam sends
 * that row's own digit. See the seam's header for why no Enter is ever
 * appended.
 *
 * THEY ARE ABSENT, NOT DISABLED, WHEN THERE IS NO SCREEN TO PRESS. A lane
 * whose marker says it is asking but whose pane this app has never painted has
 * no proven options, and a greyed row of guesses would be furniture. That row
 * offers GO THERE, which is the honest door.
 */
function LaneChoices(
  { ptyId, choices, lane, words }: { ptyId: string; choices: readonly DialogChoice[]; lane: string; words: string },
) {
  const press = useCallback((choice: DialogChoice) => {
    void sendLaneAnswer(ptyId, choice).then((failed) => {
      if (!failed) return;
      reportFailure(`Your answer did not reach ${words}.`, failureText(failed.error));
    });
  }, [ptyId, words]);
  return (
    <span className={css.choices} data-ask-choices={lane}>
      {choices.map((choice) => (
        <button
          key={choice.n}
          type="button"
          className={`mono ${css.choice} ${choice.selected ? css.choiceOn : ''}`}
          data-ask-choice={String(choice.n)}
          data-ask-choice-lane={lane}
          aria-label={`Answer ${words}: ${choice.n}, ${choice.label}`}
          onClick={() => press(choice)}
        >
          <span className={css.choiceKey}>{choice.n}</span>
          <span className={css.choiceLabel}>{choice.label}</span>
        </button>
      ))}
    </span>
  );
}

/** One asking lane, with its face, its sentence, its age and its doors. */
function AskRow({ seat, now }: { seat: AskingSeat; now: number }) {
  const { what, age } = askLine(seat, now);
  const namer = useLaneNames();
  const name = namer.name(seat.lane, seat.name, seat.host);
  const choices = paneChoices(seat.ptyId);
  return (
    <div className={css.row} data-ask-row={seat.lane} data-ask-kind={seat.marker?.askKind ?? 'scan'}>
      <span className={css.face} aria-hidden="true">
        <Plate kind="agent" id={seat.agentId} size={20} />
      </span>
      <span className={css.said}>
        <span className={`mono ${css.name}`} data-ask-name="">{name}</span>
        <span className={css.what} data-ask-what="">{what}</span>
        {age !== null && (
          <span className={`mono ${css.age}`} data-ask-age="">{age}</span>
        )}
      </span>
      {seat.ptyId !== null && requestButtons(seat.ptyId, choices).length > 0 && (
        <LaneChoices
          ptyId={seat.ptyId}
          choices={requestButtons(seat.ptyId, choices)}
          lane={seat.lane}
          words={namer.words(seat.lane, seat.lane, seat.host)}
        />
      )}
      <button
        type="button"
        className={`mono ${css.there}`}
        data-ask-goto={seat.lane}
        aria-label={`Go to ${name}`}
        onClick={() => goThere(seat)}
      >
        GO THERE
        <span className={css.chevron} aria-hidden="true">›</span>
      </button>
    </div>
  );
}

/** Three or more lanes, in the one line that replaces their rows. */
function AskLine({ seats }: { seats: readonly AskingSeat[] }) {
  const namer = useLaneNames();
  return (
    <div className={css.row} data-ask-collapsed={String(seats.length)}>
      <span className={css.said}>
        <span className={css.what} data-ask-what="">
          {`${seats.length} agents are waiting on your answer`}
        </span>
      </span>
      <span className={css.lanes}>
        {seats.map((seat) => (
          <button
            key={seat.agentId}
            type="button"
            className={`mono ${css.laneDoor}`}
            data-ask-goto={seat.lane}
            aria-label={`Go to ${namer.name(seat.lane, seat.name, seat.host)}`}
            onClick={() => goThere(seat)}
          >
            {namer.name(seat.lane, seat.name, seat.host)}
          </button>
        ))}
      </span>
    </div>
  );
}



export default function AttentionBanner() {
  useStore((s) => s.attentionVersion);
  useLaneNames(); // A learned Assistant alias can change eligibility without a new marker.
  const seats = askingSeats();
  if (seats.length === 0) return null;
  const now = Date.now();
  return (
    <div
      className={css.banner}
      data-attention-banner={String(seats.length)}
      role="status"
      aria-label={`${seats.length} lane${seats.length === 1 ? '' : 's'} waiting on your answer`}
    >
      {seats.length > BANNER_ROWS_MAX
        ? <AskLine seats={seats} />
        : seats.map((seat) => <AskRow key={seat.agentId} seat={seat} now={now} />)}
    </div>
  );
}
