/* S17. The first question in the inbox (DESIGN.md S17).
 *
 * The agent's note is the app's own: filed by dmux-inbox, read by the app's
 * inbox reader, drawn by the inbox as its existing decision card, and
 * answered through the app's existing reply path, which writes the answer into
 * the filing agent's own replies folder and types it into its terminal. This
 * card only coaches beside it:
 *
 *   the inbox badge lights: the card sits above the agent's badge until the
 *   inbox shows the question's card, then under that card;
 *   the answer went back: "Sent to {agent}", read from the app's reply attempt;
 *   queued: the app's own retry holds the answer;
 *   unreadable: the reader refused the agent's file, and SHOW DETAILS opens the
 *   inbox, where the app's refusal list names the file and the reason. */

import { stepEyebrow } from '../../../lib/onboarding/types';
import overlay from '../../dialogs/overlay.module.css';
import sheet from '../SetupSheet.module.css';
import * as copy from './copy';
import { helloActions, type HelloNote, type HelloPhase, type HelloTarget } from './flow';
import { findDecisionCard, findInbox, placeAbove, placeUnder, useElement } from './place';

export default function FirstCard({ phase, target, note, queued }: {
  phase: HelloPhase;
  target: HelloTarget;
  note: HelloNote | null;
  queued: boolean;
}): JSX.Element {
  const card = useElement(() => (note ? findDecisionCard(note.id) : null), note?.id ?? '');
  const badge = useElement(() => findInbox(target.lane), target.lane);
  const name = target.name;
  let sentence: string;
  let action: { label: string; id: string; run: () => void } | null = null;
  if (phase === 'unreadable') {
    sentence = copy.unreadable(name);
    action = { label: copy.SHOW_DETAILS, id: 'show-details', run: helloActions.showDetails };
  } else if (phase === 'sent') {
    sentence = copy.sentTo(name);
    action = { label: copy.CONTINUE, id: 'continue', run: helloActions.proceed };
  } else if (queued) {
    sentence = copy.QUEUED;
  } else if (card) {
    sentence = copy.chooseAnswer(name);
  } else {
    sentence = copy.ARRIVED;
  }
  return (
    <div
      className={sheet.coach}
      style={card ? placeUnder(card) : placeAbove(badge)}
      role="status"
      aria-live="polite"
      data-coach="first-card"
      data-hello={phase}
      data-hello-anchor={card ? 'card' : 'inbox'}
    >
      <span className={sheet.coachEyebrow}>{stepEyebrow('first-card')}</span>
      <p className={sheet.coachText}>{sentence}</p>
      {action && (
        <div className={sheet.coachActions}>
          <button type="button" className={overlay.primary} data-hello-action={action.id} onClick={action.run}>
            {action.label}
          </button>
        </div>
      )}
    </div>
  );
}
