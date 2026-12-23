import { themeOf, type ThemeId } from './themes';






export function applyTheme(
  id: ThemeId,
  root: HTMLElement = document.documentElement,
  look: 'standard' | 'studio' = 'standard',
): void {
  const flip = `${performance.now()}:${Math.random()}`;
  root.setAttribute('data-register-flip', flip);
  root.dataset.theme = id;
  root.dataset.register = themeOf(id).dark ? 'ink' : 'paper';
  if (look === 'studio') root.dataset.look = 'studio';
  else root.removeAttribute('data-look');
  void root.offsetHeight;
  setTimeout(() => {
    if (root.getAttribute('data-register-flip') !== flip) return;
    void root.offsetHeight;
    root.removeAttribute('data-register-flip');
  }, 0);
}
