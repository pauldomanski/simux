


import { sastClock, sastDay, sastTime } from './requestsQueue';

/**
 * THE WORDS, said once here. Not in lib/askWords, which a source guard holds
 * byte for byte (tests/laneNamesInbox.guard.test.ts), so a decision's own words
 * live with the decision's own reading.
 */
export const DECISION_WORDS = {
  /** The option the lane takes if he does not answer by the deadline. */
  defaultTag: 'Default',
  

  ahead: (when: string, take: string): string => `If you do not answer by ${when}, I take ${take.replace(/[.!?]+$/, '')}.`,
  /** Once the deadline is behind him, the card is unanswered and the agent has not said it took the default. */
  passed: (when: string): string => `The deadline passed at ${when}.`,
  /** Only once the note records that the agent took the default (dmux-inbox due writes `defaulted:`). */
  took: (when: string, take: string): string => `No answer by ${when}, so the agent took ${take.replace(/[.!?]+$/, '')}.`,
  /** The tag on an unanswered decision's inbox row: "Default in 4 h". */
  defaultIn: (left: string): string => `Default in ${left.replace(/ left$/, '')}`,
} as const;

/** Under this much time left, the line takes the attention colour (never
 *  fault red: a deadline coming is news, not a failure). */
export const DEADLINE_SOON_MS = 15 * 60_000;

/** An option this short is named in its own words; a longer one is "option N". */
export const SHORT_OPTION_CHARS = 40;

/** How often the time left is read again. At most once a minute, by the brief. */
export const DEADLINE_TICK_MS = 60_000;

const DAY_MINUTES = 24 * 60;

/** "15:00 (SAST) Thu": the deadline's clock in his zone, then its weekday. */
export function deadlineWhen(at: number): string {
  return `${sastTime(at)} ${sastDay(at).split(' ')[0]}`;
}

/** "15:00" on the Mac's clock, or "Thu 3 Dec, 15:00" when the deadline fell on another day than `now`. */
export function deadlinePassedWhen(at: number, now: number): string {
  return sastDay(at) === sastDay(now) ? sastClock(at) : `${sastDay(at)}, ${sastClock(at)}`;
}

/** "1 day 6 h left", "5 h 20 min left", "12 min left", "under 1 min left".
 *  Under a day it is the Running column's own wording (lib/estateRunning
 *  elapsedWords, said again here because that module reads the whole estate
 *  and a card's words should not import it); past a day the day is spelled
 *  out, because a column's "1 d" is a short form a sentence does not need. */
export function timeLeftWords(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  if (mins < 1) return 'under 1 min left';
  if (mins < 60) return `${mins} min left`;
  if (mins < DAY_MINUTES) {
    const hours = Math.floor(mins / 60);
    return mins % 60 === 0 ? `${hours} h left` : `${hours} h ${mins % 60} min left`;
  }
  const days = Math.floor(mins / DAY_MINUTES);
  const hours = Math.floor((mins % DAY_MINUTES) / 60);
  return `${days} ${days === 1 ? 'day' : 'days'}${hours > 0 ? ` ${hours} h` : ''} left`;
}

/** The line under the options, or null when the card draws none. */
export interface DeadlineLine {
  /** The sentence: what happens if he does not answer, or that the hour passed. */
  text: string;
  /** The time left, or null once the deadline has passed. */
  left: string | null;
  /** Under fifteen minutes left: the attention colour. */
  soon: boolean;
  /** The deadline is behind him. */
  passed: boolean;
  /** The note records that the agent took the default. */
  taken: boolean;
}

/**
 * THE ONE QUIET LINE, or null.
 *
 * NOTHING ON AN ANSWERED CARD: once he has answered, what happens without an
 * answer is no longer true. NOTHING WITHOUT BOTH FIELDS: a deadline with no
 * default cannot say what is taken, and a card without the fields draws
 * exactly as it did before fix 10.
 */
export function deadlineLine(
  { options, defaultIndex, deadline, taken = null, answered, now }: {
    options: readonly string[];
    defaultIndex: number | null;
    deadline: number | null;
    /** When the note records the agent took the default (lib/answers answerDefaultTaken), or null. */
    taken?: number | null;
    answered: boolean;
    now: number;
  },
): DeadlineLine | null {
  if (answered || defaultIndex === null || deadline === null) return null;
  const option = options[defaultIndex];
  if (option === undefined) return null;
  const take = option.length <= SHORT_OPTION_CHARS ? option : `option ${defaultIndex + 1}`;
  /* THE CARD IS TRUE: "the agent took" only on the note's own record, never
   * because the clock passed; until the record lands it says the hour passed. */
  if (taken !== null) {
    return {
      text: DECISION_WORDS.took(deadlinePassedWhen(deadline, now), take),
      left: null, soon: false, passed: true, taken: true,
    };
  }
  if (now >= deadline) {
    return {
      text: DECISION_WORDS.passed(deadlinePassedWhen(deadline, now)), left: null, soon: false, passed: true, taken: false,
    };
  }
  return {
    text: DECISION_WORDS.ahead(deadlineWhen(deadline), take),
    left: timeLeftWords(deadline - now),
    soon: deadline - now < DEADLINE_SOON_MS,
    passed: false,
    taken: false,
  };
}

/** The quiet tag on a decision's inbox ROW, or null. */
export interface RowDeadline {
  /** "Default in 4 h", "Default in 25 min", "Default in 1 day 3 h". */
  words: string;
  /** Under fifteen minutes left: the attention colour, never fault red. */
  soon: boolean;
}



export function rowDeadline(
  { defaultIndex, deadline, answered, now }: {
    defaultIndex: number | null;
    deadline: number | null;
    answered: boolean;
    now: number;
  },
): RowDeadline | null {
  if (answered || defaultIndex === null || deadline === null || now >= deadline) return null;
  return {
    words: DECISION_WORDS.defaultIn(timeLeftWords(deadline - now)),
    soon: deadline - now < DEADLINE_SOON_MS,
  };
}
