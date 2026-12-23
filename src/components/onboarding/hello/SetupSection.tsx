


import { isPublicEdition } from '../../../lib/edition';
import { useOnboardingStore } from '../../../store/onboardingStore';
import { useStore } from '../../../store/useStore';
import overlay from '../../dialogs/overlay.module.css';
import * as copy from './copy';
import { replayTour } from './flow';
import css from './Hello.module.css';

export default function SetupSection(): JSX.Element | null {
  if (!isPublicEdition()) return null;
  const replay = (): void => {
    if (replayTour()) useStore.getState().setSettingsOpen(false);
  };
  return (
    <section className={css.setup} data-settings-setup="" aria-label={copy.SETUP_HEADING}>
      <span className={overlay.fieldLabel}>{copy.SETUP_HEADING}</span>
      <div className={css.doors}>
        <button type="button" className={overlay.cancel} data-setup-door="replay" onClick={replay}>
          {copy.REPLAY_TOUR}
        </button>
        <button type="button" className={overlay.cancel} data-setup-door="machine"
          onClick={() => useOnboardingStore.getState().openAddMachine(true)}>
          {copy.ADD_MACHINE}
        </button>
        <button type="button" className={overlay.cancel} data-setup-door="seat"
          onClick={() => useOnboardingStore.getState().openAddSeat(true)}>
          {copy.ADD_SEAT}
        </button>
        <button type="button" className={overlay.cancel} data-setup-door="check"
          onClick={() => {
            useStore.getState().setSettingsOpen(false);
            useOnboardingStore.getState().openSetupCheck(true);
          }}>
          {copy.CHECK_SETUP}
        </button>
      </div>
    </section>
  );
}
