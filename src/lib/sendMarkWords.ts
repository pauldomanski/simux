


/** Where the lane runs, for the words of its mark: a client box, the workspace server, or another machine. */
export type SendPlace = 'box' | 'server' | 'lane';



export type SendLook = 'unanswered' | 'in-box' | 'not-shown' | 'absent' | 'enter-lost';

export const SEND_MARK_WORDS = {
  

  waiting: 'Waiting',
  /** UNDO SEND's five seconds (lib/composerOutbox UNDO_SEND_MS): "Sending in 4", see {@link heldWords}. */
  sendingIn: 'Sending in',
  /** The key beside it that takes the message back. */
  undo: 'Undo',
  sending: 'Sending',
  

  sent: 'Sent',
  queued: 'Queued',
  read: 'Read',
  notConfirmed: 'Not confirmed',
  notDelivered: 'Not delivered',
  /** The lane took his message in and has drawn nothing for it after three minutes with the lane idle (lib/noAnswerYet). */
  noAnswerYet: 'No answer yet',
  /** The one press on a message proved absent. */
  sendAgain: 'Send again',
  delete: 'Delete',
  /** Why it is not confirmed, after "Not confirmed: ". */
  why: {
    slowBox: 'the link to the box is slow',
    slowServer: 'the link to the server is slow',
    slowLane: 'the lane is slow to answer',
    inBox: "your words are still in the lane's message box",
    notShown: 'the lane has not shown it yet',
    enterLost: 'the Enter key did not reach the lane',
    /** A reply from his inbox whose typing lost touch with the lane (lib/replyRetry, MAY_NOT_HAVE_SENT). */
    lostTouch: 'SIMUX lost touch with the lane while typing it',
  },
  

  absent: {
    box: 'typed, but the lane did not take it in',
    lane: 'the lane did not answer',
  },
  

  landing: {
    resending: 'Not landed yet: SIMUX is sending it again by itself',
    longWait: 'Not landed after 10 minutes: open the lane and check it is running; SIMUX keeps trying',
  },
  

  retyped: {
    box: 'Sent again: the connection to the box dropped',
    lane: 'Sent again: the connection to the lane dropped',
  },
  

  stuck: 'Sent again: it was stuck in the lane box',
  

  unreached: 'Not delivered: SIMUX could not reach this agent. Your message is kept, press Send again',
  /** A send never typed because his earlier message still sits unsent in the agent's own box (lib/laneTurn `stuck`). */
  stuckBehind: "Not delivered: your earlier message is still in this agent's message box. This one is kept, press Send again once that one has gone",
  /** A send held, never typed, because the lane's host said the lane has no live session (a restart between two
   *  sessions; lib/laneRestart, task 612). Said while it waits; it goes in by itself once the new session takes input.
   *  After ten minutes it stops waiting and says why, with Send again: the lane answered and was still without a
   *  session (`gaveUp`), or no read answered while it waited (`unreached`), which is the link, never the lane. */
  restart: {
    waiting: 'Waiting: this agent is restarting',
    gaveUp: 'Not delivered: this agent did not come back from its restart',
    unreached: 'Not delivered: SIMUX could not reach this agent while it restarted',
    /** Its new session is up but shows a question or a limit first, which typed words would answer. */
    asking: 'Waiting: this agent is back with a question or notice on its screen',
    askingEnded: 'Not delivered: this agent is back with a question or notice on its screen',
  },
  /** A wake requested by the app, or watched after an earlier build handed the words to the waker. */
  sleep: {
    handed: 'Waking this agent; your words go in when it is up',
    slow: 'Still waking this agent: it is slow to start, and your words go in when it is up',
    up: 'This agent is awake; your words go in as soon as it is ready',
    never: 'Not delivered: this agent did not wake up. Your words wait in its pane and go in when it wakes',
    woke: 'Not delivered: this agent woke up, but your words have not shown in it',
    asleep: 'Waiting: this agent is asleep',
    waking: 'Waiting: this agent is waking up',
    heldEnded: 'Not delivered: this agent is asleep and did not wake up',
    heldUnreached: 'Not delivered: SIMUX could not reach this agent while it was asleep',
  },
} as const;

/** The held mark's words while the five seconds count down: "Sending in 4". */
export function heldWords(secondsLeft: number): string {
  return `${SEND_MARK_WORDS.sendingIn} ${Math.max(1, Math.floor(secondsLeft))}`;
}

/** "Not confirmed: <why>", from the latest look at the lane and where it runs. */
export function notConfirmedWords(look: SendLook | undefined, place: SendPlace): string {
  const w = SEND_MARK_WORDS.why;
  let why: string;
  switch (look) {
    case 'in-box': why = w.inBox; break;
    case 'enter-lost': why = w.enterLost; break;
    /* One absent read is not yet a proof: two in a row are (lib/queuedMessages). */
    case 'absent':
    case 'not-shown': why = w.notShown; break;
    default: why = place === 'box' ? w.slowBox : place === 'server' ? w.slowServer : w.slowLane;
  }
  return `${SEND_MARK_WORDS.notConfirmed}: ${why}`;
}



export function notDeliveredWords(): string {
  return `${SEND_MARK_WORDS.notDelivered}: ${SEND_MARK_WORDS.absent.box}`;
}

/** The mark of a send held for a lane's restart that stopped waiting: `asking` when the newest look found its new
 *  session up with a question or limit on screen; else `heard` when a read of the lane answered while it waited (the
 *  lane was still without a session), false when none did (the link). */
export function restartEndedWords(heard: boolean, asking = false, asleep = false): string {
  if (asking) return SEND_MARK_WORDS.restart.askingEnded;
  if (asleep) return heard ? SEND_MARK_WORDS.sleep.heldEnded : SEND_MARK_WORDS.sleep.heldUnreached;
  return heard ? SEND_MARK_WORDS.restart.gaveUp : SEND_MARK_WORDS.restart.unreached;
}

/** The mark of a send never typed because its lane could not be reached (see SEND_MARK_WORDS.unreached). */
export function unreachedWords(why: 'lane' | 'earlier' = 'lane'): string {
  return why === 'earlier' ? SEND_MARK_WORDS.stuckBehind : SEND_MARK_WORDS.unreached;
}

/** The mark of a send typed again by itself: after its first connection dropped (`link`), or after its words sat stuck
 *  in the lane's box behind words the lane had already taken (`stuck`). */
export function retypedWords(place: SendPlace, why: 'link' | 'stuck' = 'link'): string {
  if (why === 'stuck') return SEND_MARK_WORDS.stuck;
  return place === 'box' ? SEND_MARK_WORDS.retyped.box : SEND_MARK_WORDS.retyped.lane;
}
