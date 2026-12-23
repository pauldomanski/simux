

import { useStore } from '../store/useStore';
import { applyTheme } from './register';
import { selectedTheme } from './themes';

export function bindTheme(
  root: HTMLElement = document.documentElement,
  media: MediaQueryList = window.matchMedia('(prefers-color-scheme: dark)'),
): () => void {
  const syncMac = () => useStore.setState({ macDark: media.matches });
  syncMac();
  const paint = () => {
    const s = useStore.getState();
    applyTheme(selectedTheme(s), root, s.look);
  };
  paint();
  const unsubscribe = useStore.subscribe((s, prev) => {
    if (selectedTheme(s) !== selectedTheme(prev) || s.look !== prev.look) paint();
  });
  media.addEventListener('change', syncMac);
  return () => {
    unsubscribe();
    media.removeEventListener('change', syncMac);
  };
}
