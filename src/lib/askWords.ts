


import { FINDER_WORDS } from './actWords';

/** The sentences: each opens with a capital and closes with punctuation. */
export const ASK_SENTENCES = {
  /** The door was pressed with nothing in it. */
  nothingToSend: 'There is nothing to send yet.',
  /** No pane of that lane is mounted here, so there is nothing to type into. */
  notOnScreen: 'That lane is not on screen here, so nothing was typed.',
  /** The lane has its own question up. Text typed under it answers that. */
  askingItsOwn: 'That lane has a question of its own on screen.',
  /** A draft is parked in the lane. The submit would send the draft with it. */
  holdsDraft: 'That lane still holds a draft.',
  /** The pane is in tmux history, where keys act on history rather than input. */
  showingHistory: 'That lane is showing its history, so nothing was typed.',
  /** Anything else: mid turn, or a screen that cannot be read. */
  busy: 'That lane is busy, so nothing was typed.',
  /** The write itself did not land. */
  didNotTake: 'That lane did not take the reply.',
   
  filed: 'Your reply is filed beside the message.',
  /** Filing needs the estate link the transport needs. */
  notFiledNoReach: 'Your reply could not be filed either, because nothing here can reach that lane.',
  /** Filing was refused for a reason he cannot act on. */
  notFiled: 'Your reply could not be filed either.',
  /** Both halves landed. */
  wentThrough: 'Your reply went through.',
  

  queuedForLane: 'Queued. It goes in when the lane is free.',
  /** The public edition's word for the same headline: a stranger's agents are not called lanes. */
  queuedForAgent: 'Queued. It goes in when the agent is free.',
  /** The line under it, joined with where the words already are. */
  typesWhenFree: 'It types itself the moment the lane can take it.',
  /** The queued reply landing, later. */
  queuedWentThrough: 'Your queued reply went through.',
  /** The note has no live attempt yet. */
  replyIdle: 'Your reply is ready to send.',
  /** The file is being prepared before delivery starts. */
  replySubmitting: 'Your reply is being prepared.',
  /** The exact attempt is on its way into the lane. */
  replyDelivering: 'Your reply is being delivered.',
  /** The exact attempt reached the lane. */
  replyDelivered: 'Sent.',
  /** The exact attempt ended and another press may begin. */
  replyFailed: 'That lane no longer exists. Your reply stays saved here.',
  /** A newer press made an older waiting press unnecessary. */
  deliveryReplaced: 'That reply was replaced by a newer attempt.',
  /** A delivery ended before it could reach the lane. */
  deliveryFailed: 'Your reply could not be delivered, so you can try again.',
  /** Someone used the lane while this reply waited. */
  wroteToLane: 'Not sent, because you wrote to that lane yourself. Your reply is filed beside the message.',
  /** The headline over a refusal. */
  didNotReach: 'Your reply did not reach that lane.',
  /** The headline over an empty press. */
  notSent: 'That reply was not sent.',
  /** What the send door does, when the note did not say. */
  onSend: 'Send types your answers into the lane that asked.',
  /** What the second door does, when the note did not say. */
  onDecide: 'Decide the rest sends what you picked and leaves the rest to that lane.',
  /** The send door, shut. THE DESIGN USES THIS SENTENCE UNCHANGED: "D Evals"
   *  gives the same six words for a round with nothing picked, so the rail and
   *  the foot say what the door already said. */
  nothingPicked: 'Nothing is picked yet.',
  /** A decision picked by its number key, held so Undo can take it back. */
  decisionHeld: 'Sending your pick in 5 seconds.',
  /** A ROUND THE OPERATOR STEPPED OUT OF. The design's own line, verbatim: a
   *  skip on a round of live pictures changes nothing about them, and saying so
   *  is what stops a skip reading as a decision. */
  roundSkipped: 'Skipped. They stay exactly as they are.',
  /** One question the note asked that the card would not draw. */
  droppedOne: 'One question did not follow the form\'s own rules, so it is not drawn here.',
  /** The full size image could not take a document pane. */
  imageOpenFailed: 'There was nowhere to open that image.',
  /** THE ROUND'S PICTURES CANNOT BE REACHED FROM HERE. It is said on the tile
   *  itself, once per tile, because that is where he is looking for the
   *  picture and because a card that said it once at the top would leave five
   *  empty boxes under the sentence. Never a broken picture, ever. */
  doorShut: 'The picture door is not open here yet.',
  /** A tile the reply could not name, so a verdict on it would go nowhere. */
  tileUnnamed: 'This picture has no name of its own, so it cannot be judged.',
  /** A tile missing what the door needs, or a box the grid could not hold. */
  tileUnservable: 'This picture is missing something it needs, so it is not drawn.',
  /* A PIECE OF WRITING SAYS "WRITING", never "picture" (2026-10-12): the same
     four failures, in words that are true of a tile that holds words. */
  textDoorShut: 'The door for this writing is not open here yet.',
  textUnnamed: 'This piece of writing has no name of its own, so it cannot be judged.',
  textUnservable: 'This piece of writing is missing something it needs, so it is not drawn.',
  /** THE BYTES CAME BACK WRONG: the door refused, the answer was not text, or
   *  it was longer than the limit. One sentence, the sound tile's voice. */
  textUnread: 'This piece of writing did not load; its words could not be read, so give it a moment and try again.',
} as const;

/** The labels: a door, a mark, a placeholder, and the named image failure. */
export const ASK_LABELS = {
  /** The asker's default, said in words beside the option. */
  recommend: "I'd pick this",
  /** The row that takes the answer no option carries. */
  other: 'Something else',
  /** The empty box under it. */
  ownWords: 'Say it here',
  /** The always visible maker note under an image verdict. */
  evalNotes: 'Notes for the maker',
  /** The picture's document-pane door. */
  openImage: 'Open image full size',
  /** THE PICTURE'S DOWNLOAD (2026-10-08), its word and what it does, the
   *  same words the eval screen's save uses. */
  imageDownload: 'Download',
  imageSave: FINDER_WORDS.saveThenShow,
  imageSaveFailed: 'This could not be saved to your Mac.',
  /** The closed sentence above alt text when the picture is absent. */
  imageFailed: 'The picture did not load.',
  /** A PICTURE OR FILM THE DOOR ANSWERED 404 FOR. The door is open and the
   *  file is not on the server yet, so it says that and never that the door
   *  is shut; the tile asks again by itself every 30 seconds (2026-09-25). */
  pictureMissing: 'This picture is not on the server yet. It is asked for again every 30 seconds.',
  filmMissing: 'This film is not on the server yet. It is asked for again every 30 seconds.',
  soundMissing: 'This sound is not on the server yet. It is asked for again every 30 seconds.',
  /** The way out of a question, and what it says once taken. */
  skip: 'Skip',
  skipped: 'Skipped',
  /** The send door. */
  send: 'Send my answers',
  sending: 'Sending',
  

  decide: 'Decide the rest for me',
  /** Takes back a decision picked by its number key before it sends. */
  undo: 'Undo',
  /** The plain box on every message. */
  replyPlaceholder: 'Reply to this message',
  replySend: 'Send this reply',
  

  tileNotePlaceholder: "What's wrong with it?",
  /** What the verdict row is, for a screen reader over one tile. */
  tileVerdict: 'Your verdict on this picture',
  /** The source a frame is compared against, in words, for the frame that
   *  carries one. Nothing draws it this round; it is the alt the compare
   *  picture travels with. */
  tileCompare: 'The source beside this picture',
  

  stage: 'The film you are judging',
  stageStrip: 'Every version in this round',
  stagePick: 'Judge this one',
  stagePrev: 'Previous film',
  stageNext: 'Next film',
  /** The stage's door to the full size viewer (2026-09-25; it was "Big"). */
  stageFullSize: 'Full size',
  /** The one key the stage's doors fold behind when the column beside the film
   *  would run past the pane (2026-09-25). */
  stageMore: 'More',
  /** The rail's door to the review in its own tab (2026-09-25). */
  openInTab: 'Open in a tab',
  /** What the strip's poster says when its film has no verdict yet. */
  stageUnjudged: 'Not judged',
} as const;

/** Internal document-origin words. These match the persisted location contract. */
export const ASK_PATH_WORDS = {
  imageBase: 'answer note convention',
} as const;

/** The one attachment fold's controls, kept beside the card words. */
export const ATTACHMENT_LABELS = {
  show: 'Show attached items',
  hide: 'Hide attached items',
} as const;

/** More than one question the note asked that the card would not draw. */
export function droppedSentence(n: number): string {
  return n === 1
    ? ASK_SENTENCES.droppedOne
    : `${n} questions did not follow the form's own rules, so they are not drawn here.`;
}

/** More than one tile the round declared past the cap. A round is capped at the
 *  card's own number of questions, and the tail is cut and counted rather than
 *  cut in silence. */
export function tilesDroppedSentence(n: number): string {
  return n === 1
    ? 'One picture is not drawn here, because a round shows at most twenty four.'
    : `${n} pictures are not drawn here, because a round shows at most twenty four.`;
}

/** SMALL COUNTS IN WORDS, because the tally is a sentence he reads rather than
 *  a readout. "two passed, four failed" is his own phrasing. Past twelve the
 *  digits are clearer than the words, which is where every style guide draws
 *  the same line. */
const COUNT_WORDS = [
  'none', 'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
] as const;

export function countWord(n: number): string {
  if (!Number.isInteger(n) || n < 0) return String(n);
  return n < COUNT_WORDS.length ? COUNT_WORDS[n] : String(n);
}



export function tallySentence(passed: number, failed: number): string {
  return `${countWord(passed)} passed, ${countWord(failed)} failed`;
}

/** How many answers the send door would carry, in a sentence a screen reader
 *  reads out. Kept here so it is held to the same register as the rest. */
export function sendLabel(answered: number, note = false): string {
  if (answered === 0 && note) return 'Send the note';
  if (note) return answered === 1 ? 'Send one answer and the note' : `Send ${answered} answers and the note`;
  return answered === 1 ? 'Send one answer' : `Send ${answered} answers`;
}

/** The short count shown at a card's foot. */
export function attachmentCount(count: number): string {
  return `${count} attached`;
}




/** How far through the round he is, for the rail. Digits rather than words,
 *  because it stands beside the cells and is read as a gauge. */
export function roundProgress(picked: number, total: number): string {
  return `${picked} of ${total} picked`;
}

/** A word that opens a sentence. `countWord` is lowercase because it is usually
 *  mid sentence; these lines lead with it. */
function opens(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** "Both" for a round of two, "All" for any other. The one place the two only
 *  word is decided, so six sentences cannot disagree about it. */
function every(total: number): string {
  return total === 2 ? 'Both' : 'All';
}

/** WHERE THE ROUND STANDS, IN ONE SENTENCE, and it is the design's six.
 *
 *  `total` counts only the shots that can be judged, so a round carrying a tile
 *  the door refused does not ask him for a verdict he cannot give. */
export function roundStatus(
  { picked, total, passed, skipped }:
  { picked: number; total: number; passed: number; skipped: boolean },
): string {
  if (skipped) return ASK_SENTENCES.roundSkipped;
  if (total === 0 || picked === 0) return ASK_SENTENCES.nothingPicked;
  if (picked < total) {
    return `${opens(countWord(picked))} picked, ${countWord(total - picked)} to go.`;
  }
  if (passed === total) return `${every(total)} pass. Nothing changes.`;
  const failed = total - passed;
  if (passed === 0) {
    return total === 2 ? 'Both fail. I redo both.' : 'All fail. I redo them all.';
  }
  const which = failed === 1 ? 'the one' : `the ${countWord(failed)}`;
  return `${every(total)} picked. I redo ${which} you failed.`;
}

/** WHAT THE ROUND DID, once the reply has landed. The design's three lines.
 *
 *  It leads with Sent and no clock reading: see the note at the head of this
 *  block. The tick beside it is the card's, not this sentence's. */
export function roundSentLine(total: number, failed: number): string {
  if (failed === 0) return `Sent. ${every(total)} pass, so the pages stay as they are.`;
  if (failed === total) {
    return total === 2
      ? 'Sent. I redo both shots and come back with new ones.'
      : `Sent. I redo all ${countWord(total)} shots and come back with new ones.`;
  }
  return total === 2 && failed === 1
    ? 'Sent. I redo the shot you failed and leave the other alone.'
    : `Sent. I redo the ${countWord(failed)} shots you failed and leave the rest alone.`;
}

/** THE SHOT'S OWN SIZE, on a chip over the thumbnail. The design's own shape,
 *  `780 × 962`, and nothing is drawn for a note that filed no numbers. */
export function shotDims(w: number, h: number): string | null {
  return w > 0 && h > 0 ? `${w} × ${h}` : null;
}

/** WHERE THE FILE IS, in words, for the line under the caption. A round's files
 *  live on the workspace server under the picture door's own root, which is what
 *  the design's second meta word says. Null where the note named no path, so
 *  the line says nothing rather than guessing at a machine. */
export function shotWhere(media: string): string | null {
  return media.startsWith('/') ? 'on the server' : null;
}



export function usageLimitSentence(
  lane: string,
  limit: { period: string; reset: string | null },
  reply = true,
): string {
  const until = limit.reset ? ` until ${limit.reset}` : '';
  const held = reply ? 'Your reply waits until the limit resets.' : 'Your message stays in the box until the limit resets.';
  return `${lane} is stopped at its ${limit.period} limit${until}. ${held}`;
}

/** Calm delivery state on the note, with the failed step kept for diagnosis. */
export function queuedReplySentence(lane: string, why?: string, publicEdition = false): string {
  const head = publicEdition ? `Queued for ${lane}; it goes in when ${lane} is free.`
    : `Queued for ${lane}; it goes in when the lane is free.`;
  return `${head}${why ? ` ${why}` : ''}`;
}

/** The queued headline in the edition's own word. THE CALLER READS THE EDITION (this file imports
 *  nothing). */
export function queuedHeadline(publicEdition: boolean): string {
  return publicEdition ? ASK_SENTENCES.queuedForAgent : ASK_SENTENCES.queuedForLane;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** THE LINE ON A CARD HE HAS ALREADY ANSWERED (2026-09-25): when, from the
 *  reply file's own stamp, and how to send again on purpose. A stamp this side
 *  cannot read keeps the sentence and drops the time rather than inventing one. */
export function answeredLine(replied: string): string {
  const at = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(replied.trim());
  const month = at === null ? undefined : MONTHS[Number(at[2]) - 1];
  const when = at === null || month === undefined
    ? ''
    : ` on ${Number(at[3])} ${month} at ${at[4]}:${at[5]} UTC`;
  return `Answered${when}. Change an answer to send it again.`;
}
