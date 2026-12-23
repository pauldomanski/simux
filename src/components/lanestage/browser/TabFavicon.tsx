

import { useReducer } from 'react';
import { browserFaviconUrl } from '../../../lib/browserFavicon';

/** The favicon addresses that failed in this window: drawn as the globe from then on, never asked again. */
const failed = new Set<string>();

/** Chrome's grey globe, at the tile's size. */
export function GreyGlobe({ className }: { className?: string }): JSX.Element {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-browser-tab-globe="">
      <path
        fill="#9aa0a6"
        d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"
      />
    </svg>
  );
}

export interface TabFaviconProps {
  /** The page whose site's favicon is drawn ('' for a tab with no page). */
  address: string;
  /** May this picture ask the site at all: the tab is open now (term 1). False for a tab closed lately. */
  ask: boolean;
  className?: string;
}

/** The favicon of `address`'s site when `ask` and the terms allow it, else the grey globe (see the header). */
export function TabFavicon({ address, ask, className }: TabFaviconProps): JSX.Element {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const src = ask ? browserFaviconUrl(address) : null;
  if (src === null || failed.has(src)) return <GreyGlobe className={className} />;
  /* THE ADDRESS IS SET LAST (term 3, as the walk's wire found on 17 Nov 2026): React writes an img's attributes in the
   * order its props are given, and WebKit begins an image's load the moment its src is set, so a referrerpolicy written
   * after it went unheard and WebKit sent the page's origin as the referrer. Written before it, no referrer goes. */
  return (
    <img
      key={src}
      referrerPolicy="no-referrer"
      decoding="async"
      alt=""
      width={16}
      height={16}
      draggable={false}
      className={className}
      data-browser-tab-favicon=""
      onError={() => {
        failed.add(src);
        redraw();
      }}
      src={src}
    />
  );
}

/** Forget every favicon that failed (tests only). */
export function resetTabFaviconsForTest(): void {
  failed.clear();
}
