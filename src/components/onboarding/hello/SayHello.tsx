/* S16. Say hello: the first message, sent by the person (DESIGN.md S16).
 *
 * The coach card is pinned above the composer. Its chip puts the suggested
 * message in the composer and never sends it; the Send control carries a clay
 * ring until the person's first send. After the send the card says the agent
 * is working and how long the question has been awaited. The two recoveries
 * are read, never guessed: the agent waiting for an approval in its terminal
 * (the pane scan), and three minutes with no note. REMIND IT, like the chip,
 * only fills the composer. */

import { useEffect, useState } from 'react';
import { stepEyebrow } from '../../../lib/onboarding/types';
import overlay from '../../dialogs/overlay.module.css';
import sheet from '../SetupSheet.module.css';
import * as copy from './copy';
import { formatElapsed, helloActions, type HelloPhase } from './flow';
import css from './Hello.module.css';
import { findDock, findSend, placeAbove, useElement } from './place';

/** The clock the elapsed line reads, ticking once a second while it shows. */
function useNow(tick: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!tick) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [tick]);
  return now;
}

/** The clay ring over the Send control, until the first send. */
export function SendRing(): JSX.Element | null {
  const send = useElement(findSend, 'send');
  if (!send) return null;
  const r = send.getBoundingClientRect();
  return (
    <div
      className={css.ring}
      style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
      data-hello-ring=""
      aria-hidden="true"
    />
  );
}

export default function SayHello({ phase, sentAt }: { phase: HelloPhase; sentAt: number | null }): JSX.Element {
  const dock = useElement(findDock, 'dock');
  const now = useNow(sentAt !== null && phase === 'waiting');
  return (
    <>
      {sentAt === null && <SendRing />}
      <div
        className={sheet.coach}
        style={placeAbove(dock)}
        role="status"
        aria-live="polite"
        data-coach="say-hello"
        data-hello={phase}
      >
        <span className={sheet.coachEyebrow}>{stepEyebrow('say-hello')}</span>
        {phase === 'compose' && (
          <>
            <p className={sheet.coachText}>{copy.SAY_HELLO}</p>
            <button type="button" className={css.chip} data-hello-chip="" onClick={helloActions.useSuggestion}>
              {copy.SUGGESTION}
            </button>
          </>
        )}
        {phase === 'waiting' && (
          <>
            <p className={sheet.coachText}>{copy.WORKING}</p>
            <p className={css.working} data-hello-waiting="">
              {copy.waitingFor(formatElapsed(now - (sentAt ?? now)))}
            </p>
          </>
        )}
        {phase === 'approval' && <p className={sheet.coachText}>{copy.APPROVAL}</p>}
        {phase === 'slow' && <p className={sheet.coachText}>{copy.SLOW}</p>}
        <div className={sheet.coachActions}>
          {phase === 'approval' && (
            <button type="button" className={overlay.primary} data-hello-action="show-me" onClick={helloActions.showMe}>
              {copy.SHOW_ME}
            </button>
          )}
          {phase === 'slow' && (
            <>
              <button type="button" className={overlay.primary} data-hello-action="remind" onClick={helloActions.remind}>
                {copy.REMIND_IT}
              </button>
              <button type="button" className={overlay.cancel} data-hello-action="keep-waiting" onClick={helloActions.keepWaiting}>
                {copy.KEEP_WAITING}
              </button>
            </>
          )}
          <button type="button" className={sheet.link} data-hello-action="skip" onClick={helloActions.skip}>
            {copy.SKIP}
          </button>
        </div>
      </div>
    </>
  );
}
