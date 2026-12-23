


import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import { useStore } from '../../store/useStore';
import { isPublicEdition } from '../../lib/edition';
import { hostLabel } from '../../lib/lanes';
import { mergeEstateAccounts } from '../../lib/estateAccounts';
import { noReadingLine, unreadHomesLine } from '../../lib/seatStanding';
import { publicSeatsEmpty } from '../../lib/seatsEmpty';
import { type SeatUsage } from '../../lib/seats';
import { seatReadLine, type SeatReadLine } from '../../lib/seatReadLine';
import { BatteryAccounts, type BatteryReading } from '../TopBarBattery';
import { switcherOrder } from '../composer/AccountSwitcher';
import { SeatsEmpty } from './SeatsEmpty';
import SetGlyph from '../avatar/SetGlyph';
import css from './SeatsTray.module.css';

const FAMILIES = ['claude', 'codex'] as const;

/** The tray's sentence while no family has a reading, from the answers alone (no timing): a wait while any meter is still
 *  out, the slow words for a read the core cut late, and the refusal words once the meter answered without seats. Null
 *  once a family is read. "Did not answer" is never said from answers alone: it needs a measured stretch of silence
 *  (lib/seatReadLine `seatReadLine`, which the tray draws from its readings). */
export function seatsWaitLine(usages: readonly (SeatUsage | null)[]): string | null {
  return seatReadLine(usages.map((usage) => ({ usage })), Date.now())?.text ?? null;
}

/** How often the tray redraws while its line counts the seconds of a read still out. */
const READ_LINE_TICK_MS = 1_000;

/* THE PUBLIC EDITION'S EMPTY TRAY: its words, and the rule for which readings
 * are empty, live in lib/seatsEmpty since onboarding T2.6f, because the lane's
 * account switcher and the command palette draw the same state from the same
 * rule. They are exported here as well, for the callers that knew them here.
 *
 * THIS MAC WITHOUT THE USAGE READER HAS NO SEATS EITHER (onboarding T2.6c): a
 * reading that proves the reader missing on This Mac counts as empty, so a Mac
 * without DMUX's tools reads what a seat is rather than "The seat meter did
 * not answer". A server without the reader, or This Mac failing any other way,
 * is still unread. */
export { ADD_SEAT_LABEL, NO_SEATS_LINE, publicSeatsEmpty } from '../../lib/seatsEmpty';

export function SeatsTray({ onClose, readings, now: nowGiven }: {
  onClose: () => void; readings: BatteryReading[]; now?: number;
  /** Kept for callers that pass it: the tray has no sheet of its own that takes Escape first. */
  escapeRef?: MutableRefObject<(() => boolean) | null>;
}): JSX.Element {
  /* THE LINE COUNTS THE SECONDS OF A READ STILL OUT (ask 226e4d), so the tray redraws each second while it says one. A
   * caller that hands its own clock (a test, a picture) gets exactly that clock. */
  const [, setTick] = useState(0);
  const now = nowGiven ?? Date.now();
  const projects = useStore((s) => s.projects);
  const label = useCallback((host: string) => hostLabel(host, projects), [projects]);
  const merged = FAMILIES.map((family) => ({ family, ...mergeEstateAccounts(readings, family, label) }));
  const read = merged.filter((each) => each.usage?.kind === 'seats');
  const headline = read.length === 0 ? null : noReadingLine(
    read.map((each) => ({ family: each.family, seats: switcherOrder(each.seats, each.family, true) })), now,
  );
  const unread = unreadHomesLine(merged.flatMap((each) => each.unread));
  /* THE READ LINE (lib/seatReadLine): the family's usage as the tray draws it, and the timing the reader keeps for the
   * estate's own reading (a box's reading is folded into its rows and never decides the line). */
  const readStates = merged.map((each) => {
    const own = readings.find((reading) => reading.family === each.family
      && (isPublicEdition() ? reading.host.trim() !== '' : !reading.host));
    return {
      usage: each.usage, askedAt: own?.askedAt, waitingSince: own?.waitingSince, answered: own?.answered, readAt: own?.readAt,
    };
  });
  const readLine = seatReadLine(readStates, now);
  /* It ticks while any family is still being read (not one the meter refused), so a family that turns slow under
   * another family's figures gets its line at the second it turns slow. */
  const ticking = nowGiven === undefined
    && readStates.some((state) => state.waitingSince !== undefined && state.answered !== 'refused');
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), READ_LINE_TICK_MS);
    return () => clearInterval(timer);
  }, [ticking]);
  const retryReads = useCallback(() => {
    for (const reading of readings) if (reading.usage?.kind !== 'seats' || reading.waitingSince !== undefined) reading.retry?.();
  }, [readings]);
  /* Empty only when a machine's own reading proves it: a reading of the workspace server alone (a blank host) never
   * makes the tray empty. The public edition's rule is unchanged. */
  if ((isPublicEdition() || readings.some((reading) => reading.host.trim() !== '')) && publicSeatsEmpty(readings)) {
    return (
      <div data-estate-tray="seats" data-seats-empty="">
        <SeatsEmpty onClose={onClose} />
      </div>
    );
  }
  

  /* Every edition draws the account switcher's rows: each account, its own figures, and nothing pooled. */
  return (
    <div className={css.panel} data-estate-tray="seats">
      {readLine !== null && (read.length === 0 || readLine.kind === 'slow' || readLine.kind === 'dead') && (
        <ReadLineHead line={readLine} onRetry={retryReads} />
      )}
      {headline !== null && (
        <header className={css.head} data-seats-headline="">
          <p className={css.line} data-seats-answer="">{headline}</p>
        </header>
      )}
      <div>
        {FAMILIES.map((family) => (
          <section key={family} data-estate-family={family} aria-label={`${family} accounts`}>
            <BatteryAccounts readings={readings} family={family} onClose={onClose} />
          </section>
        ))}
      </div>
      {unread && (
        <div className={css.notes}>
          <p data-seats-unread="">{unread}</p>
        </div>
      )}
      <UsageDoor onClose={onClose} />
    </div>
  );
}

/* THE READ LINE'S HEAD (ask 226e4d): the tray's one sentence about reading the meter, and Try again where the line says
 * the meter did not answer or could not read. The reader keeps asking by itself either way; the press only asks now.
 * While another family draws its figures, a refusal is said by that family's own quiet line in the chips and the head
 * stays away; slow and did not answer still lead, because they are about the figures he is reading. */
function ReadLineHead({ line, onRetry }: { line: SeatReadLine; onRetry: () => void }): JSX.Element {
  return (
    <header className={css.head} data-seats-waiting="" data-seats-read={line.kind}>
      <p className={css.line}>{line.text}</p>
      {line.retry && (
        <button type="button" className={`${css.usageDoor} ${css.retry}`} data-seats-retry="" onClick={onRetry}>Try again</button>
      )}
    </header>
  );
}



function UsageDoor({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    /* A div, not a footer: the drawer carries no footer element since its old caption row went (tests/estateCluster). The
     * figure chips hand their own row class, so the door and the no reading line share one row; the public edition passes none. */
    <div className={css.usageFoot} data-seats-usage-foot="">
      <button type="button" className={css.usageDoor} data-seats-usage-open=""
        onClick={() => {
          useStore.getState().setUsage(true);
          onClose();
        }}>
        {/* THE SET'S METER MARK in the door's own quiet tone, no clay (tile 7 of the nine screens, passed 8 Oct
            2026 at 03:53Z: no ochre behind Open usage). */}
        <SetGlyph name="top-meter" size={13} className={css.usageIcon} />
        <span>Open usage</span>
      </button>
      <span className={css.usageHint}>By agent, model and hour</span>
    </div>
  );
}

export default SeatsTray;
