/* SETTINGS ON THE WELCOME SCREEN (launch score, 5 Nov 2026): the settings dialog lives inside the app, which setup does
 * not mount, so Settings... (Command comma) did nothing before sign in. While setup draws, a wish for settings opens
 * Check setup instead, the one settings view that works before an account exists and the same view Help ▸ Check setup
 * opens. Once the app draws, settings opens as it always has. */

import { useEffect } from 'react';
import { useOnboardingStore } from '../store/onboardingStore';
import { useStore } from '../store/useStore';

export function useSettingsDuringSetup(setupDraws: boolean): void {
  const settingsWanted = useStore((s) => s.settingsOpen);
  useEffect(() => {
    if (!setupDraws || !settingsWanted) return;
    useStore.getState().setSettingsOpen(false);
    useOnboardingStore.getState().openSetupCheck(true);
  }, [setupDraws, settingsWanted]);
}
