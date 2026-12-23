


/** What the one mark says. A question and a note to read are both gold; only the spoken words tell them apart. Account
 *  trouble is red. */
export type OneDotTone = 'fault' | 'account' | 'question' | 'read' | 'working';

export interface OneDotReadings {
  /** Something is wrong with the lane, or with the project's host. */
  fault: boolean;
  /** The lane's account holds it up (lib/accountTrouble). Absent reads as false. */
  account?: boolean;
  /** A question waits for his answer. */
  question: boolean;
  /** A note waits to be read. */
  read: boolean;
  /** The lane is working. */
  working: boolean;
}

/** The one rule: the first true reading from the top, else nothing. */
export function oneDot(r: OneDotReadings): OneDotTone | null {
  if (r.fault) return 'fault';
  if (r.account === true) return 'account';
  if (r.question) return 'question';
  if (r.read) return 'read';
  if (r.working) return 'working';
  return null;
}

/** A head's one mark, read from the lanes inside it; the head's own fault outranks them. */
export function headDot(
  fault: boolean,
  lanes: Iterable<Pick<OneDotReadings, 'account' | 'question' | 'read' | 'working'>>,
): OneDotTone | null {
  let account = false;
  let question = false;
  let read = false;
  let working = false;
  for (const lane of lanes) {
    account = account || lane.account === true;
    question = question || lane.question;
    read = read || lane.read;
    working = working || lane.working;
  }
  return oneDot({ fault, account, question, read, working });
}

/** THE HEAD'S COUNT, SPOKEN (variant Number, 12 Nov 2026): how many of the project's inbox rows count for him. */
export function headCountSaid(n: number): string {
  return n === 1 ? 'One note in this project waits for you' : `${n} notes in this project wait for you`;
}



export function accountWaiting(
  tone: OneDotTone | null,
  lanes: Iterable<Pick<OneDotReadings, 'question' | 'read'>>,
): boolean {
  if (tone !== 'account') return false;
  for (const lane of lanes) if (lane.question || lane.read) return true;
  return false;
}



export function bothMark(tone: OneDotTone | null, working: boolean): boolean {
  return working && (tone === 'question' || tone === 'read');
}

/** The words a row or Assistant's plate speaks after its name for its mark. */
export const ONE_DOT_SAID: Readonly<Record<OneDotTone, string>> = Object.freeze({
  fault: 'has a fault',
  account: 'has account trouble',
  question: 'needs you',
  read: 'has a note for you',
  working: 'working',
});

/** What a gold row speaks after its gold words while its lane also works (the both mark): the demo he passed says it. */
const ROW_BOTH_SAID = 'and is still working';

/** The words a row speaks after its name for its mark: the tone's own words, and for the both mark the gold words with
 *  the work after them, so the gold words stay the sentence's start for every reader that finds them there. */
export function oneDotSaid(tone: OneDotTone, both: boolean): string {
  return both && (tone === 'question' || tone === 'read') ? `${ONE_DOT_SAID[tone]} ${ROW_BOTH_SAID}` : ONE_DOT_SAID[tone];
}

/** The sentence a project's head speaks for its gold mark. Its fault speaks the fault's own sentence. */
export const HEAD_FOR_HIM_SAID = 'Something in this project is for you';

/** The sentence a project's head speaks for its red mark: a lane inside has account trouble. */
export const HEAD_ACCOUNT_SAID = 'Account trouble: a lane in this project is held up by its account';

/** The sentence a project's head spoke for its red mark with the gold ring, until 12 Nov 2026: the ring is gone from the
 *  head (its count says a note waits); the hidden line still reads it. */
export const HEAD_ACCOUNT_WAITING_SAID = 'Account trouble in this project, and something waiting for you';

/** The sentence the line over the hidden lanes speaks for its red mark. */
export function hiddenAccountSaid(lanes: number): string {
  return lanes === 1 ? 'One hidden lane has account trouble' : `${lanes} hidden lanes have account trouble`;
}

/** The sentence a head speaks for its clay mark. The count the folded head drew until 13 Oct 2026 is still spoken;
 *  only the drawn figure went. */
export function headWorkingSaid(lanes: number): string {
  return lanes === 1 ? 'One agent is working in this project' : `${lanes} agents are working in this project`;
}



export function headBothSaid(lanes: number): string {
  return `${HEAD_FOR_HIM_SAID}, and ${lanes === 1 ? 'one agent is' : `${lanes} agents are`} working in it`;
}

/** The sentence the line over the hidden lanes speaks for its gold mark. */
export function hiddenForHimSaid(lanes: number): string {
  return lanes === 1 ? 'One hidden lane has something for you' : `${lanes} hidden lanes have something for you`;
}

/** The sentence the line over the hidden lanes speaks for its clay mark. */
export function hiddenWorkingSaid(lanes: number): string {
  return lanes === 1 ? 'One hidden lane is working' : `${lanes} hidden lanes are working`;
}
