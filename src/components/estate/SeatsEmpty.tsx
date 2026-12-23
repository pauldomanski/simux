/* THE EMPTY SEATS STATE, DRAWN ONCE (onboarding T2.6c, shared by T2.6f).
 *
 * What a stranger reads where a list of seats would stand and their machine
 * has none: what a seat is, and the door to add one, the same Add seat screens
 * setup draws. The seats tray drew it first; the lane's account switcher draws
 * the same element, so the two surfaces cannot drift apart in words or in
 * what the press does. Which readings are empty is lib/seatsEmpty's one rule,
 * never this component's. Public edition only: every caller mounts it behind
 * `isPublicEdition()`.
 */

import { useOnboardingStore } from '../../store/onboardingStore';
import { ADD_SEAT_LABEL, NO_SEATS_LINE } from '../../lib/seatsEmpty';
import overlay from '../dialogs/overlay.module.css';
import css from './SeatsTray.module.css';

/** The sentence and ADD SEAT. The press closes the surface it sits on, then
 *  opens Add seat as a dialog. */
export function SeatsEmpty({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <>
      <header className={css.head}>
        <p className={css.line}>{NO_SEATS_LINE}</p>
      </header>
      <button
        type="button"
        className={overlay.primary}
        onClick={() => {
          onClose();
          useOnboardingStore.getState().openAddSeat(true);
        }}
        data-seats-add=""
      >
        {ADD_SEAT_LABEL}
      </button>
    </>
  );
}

export default SeatsEmpty;
