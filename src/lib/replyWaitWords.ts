

import { ASK_SENTENCES, queuedHeadline, queuedReplySentence } from './askWords';

/** THE TWO REASONS A REPLY IS REFUSED WITHOUT TYPING WHEN THE LANE CANNOT BE TRUSTED WITH IT (lib/laneTurn `unreached` and
 *  `stuck`, polish audit F5 b). They live here and not in lib/askWords, whose bytes the lane names guards pin. */
export const UNREACHED_REASON = 'SIMUX could not reach that lane just now, so nothing was typed.';
export const EARLIER_STUCK_REASON = "Your earlier message is still in that lane's message box, so nothing was typed over it.";

function screenHold(why: string | undefined, publicEdition: boolean): { headline: string; sentence: (lane: string) => string } | null {
  const who = publicEdition ? 'agent' : 'lane';
  if (why === ASK_SENTENCES.askingItsOwn) {
    return {
      headline: `Held. That ${who} has a question of its own on screen.`,
      sentence: (lane) => `Held for ${lane}, not queued. ${why} Words typed now would answer it, so your reply goes in by itself once that question is gone.`,
    };
  }
  if (why === ASK_SENTENCES.showingHistory) {
    return {
      headline: `Held. That ${who} is showing its history.`,
      sentence: (lane) => `Held for ${lane}, not queued. ${why} Your reply goes in by itself once the ${who} is back from its history.`,
    };
  }
  if (why === UNREACHED_REASON) {
    return {
      headline: `Not sent yet. SIMUX could not reach that ${who}.`,
      sentence: (lane) => `Not sent to ${lane}, and not queued. ${why} Your reply is kept and SIMUX tries again by itself.`,
    };
  }
  if (why === EARLIER_STUCK_REASON) {
    return {
      headline: `Not sent yet. Your earlier message is still in that ${who}'s box.`,
      sentence: (lane) => `Not sent to ${lane}, and not queued. ${why} Your reply is kept and goes in by itself once that message has gone.`,
    };
  }
  return null;
}

/** The headline over a reply that waits: what holds it when the lane's own screen does, else the queued headline. */
export function waitHeadline(publicEdition: boolean, why?: string): string {
  return screenHold(why, publicEdition)?.headline ?? queuedHeadline(publicEdition);
}

/** The sentence on a reply that waits: what holds it when the lane's own screen does, else the queued sentence. */
export function waitSentence(lane: string, why?: string, publicEdition = false): string {
  return screenHold(why, publicEdition)?.sentence(lane) ?? queuedReplySentence(lane, why, publicEdition);
}
