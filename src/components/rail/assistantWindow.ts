

import { useEffect, useState } from 'react';
import { onViewShown, viewIsHidden } from '../../lib/viewVisibility';



export function useWindowAway(): { offScreen: boolean; away: boolean } {
  const [offScreen, setOffScreen] = useState(() => viewIsHidden());
  const [away, setAway] = useState(() => viewIsHidden() || !document.hasFocus());
  useEffect(() => {
    const sync = () => { setOffScreen(viewIsHidden()); setAway(viewIsHidden() || !document.hasFocus()); };
    const blur = () => setAway(true);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', sync);
    const off = onViewShown(sync);
    return () => { window.removeEventListener('blur', blur); document.removeEventListener('visibilitychange', sync); off(); };
  }, []);
  return { offScreen, away };
}
