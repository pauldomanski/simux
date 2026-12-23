


import { useState } from 'react';
import { hasNativeShell, revealFailed } from '../../lib/reveal';
import { macTwinPath, NO_TWIN_HINT } from '../../lib/macTwin';
import { downloadMediaToDownloads, revealOnMac } from '../../lib/mediaReveal';
import css from './RevealInFinder.module.css';
import { FINDER_WORDS } from '../../lib/actWords';
import { sayFileSaved } from '../../lib/savedLine';

export interface RevealInFinderProps {
  /** The tile's own `media`: the absolute path on the workspace server. */
  serverPath: string;
  /** The door address for this file's bytes, or null when the door is shut. */
  url: string | null;
  /** The caption, so the label says WHICH file a screen reader is on. */
  caption: string;
  /** The strip's cell is 56 pixels wide, so its word is short. The label, the
   *  behaviour and the outcome are the same one either way. */
  compact?: boolean;
  /** The surface that drew it, for that surface's own hooks and walks. */
  surface?: string;
}

/** The words on the control, and the word while it is working. */
export const REVEAL_WORD = FINDER_WORDS.door;
export const REVEAL_SHORT = 'Finder';
export const REVEAL_WORKING = 'Fetching…';
/** The download door's three words. */
export const DOWNLOAD_WORD = 'Download';
export const DOWNLOAD_WORKING = 'Saving…';
export const DOWNLOAD_DONE = 'Downloaded';


export const DOWNLOAD_SHORT = 'Save';
export const DOWNLOAD_DONE_SHORT = 'Saved';

/* WORKING, DRAWN AS DOTS, for a cell too narrow for a word. See the module
 * sheet: it fits any width, it holds still under prefers-reduced-motion, and
 * the button carries aria-busy so the state is not carried by pixels alone. */
function Dots(): JSX.Element {
  return (
    <span className={css.dots} aria-hidden="true">
      <i /><i /><i />
    </span>
  );
}

export default function RevealInFinder({
  serverPath, url, caption, compact = false, surface,
}: RevealInFinderProps): JSX.Element | null {
  const [working, setWorking] = useState(false);
  const [saving, setSaving] = useState<'idle' | 'working' | 'done'>('idle');
  if (!hasNativeShell()) return null;
  const twin = macTwinPath(serverPath);
  /* THE DOWNLOAD DOOR, beside the reveal (task 49's second half, built
     2026-09-07). It needs only a door address, so it is offered where the
     reveal has to refuse for want of a twin, which is exactly the frame he
     cannot otherwise get onto his Mac. Absent when the door has no address:
     a download with nowhere to fetch from is not a door. */
  const download = url === null ? null : (
    <button
      type="button"
      className={`${css.reveal} ${css.download} ${compact ? css.compact : ''}`}
      data-media-download={serverPath}
      {...(surface ? { 'data-media-download-surface': surface } : {})}
      data-media-download-state={saving}
      aria-label={`${DOWNLOAD_WORD}: ${caption}`}
      aria-busy={saving === 'working'}
      disabled={saving === 'working'}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (saving === 'working') return;
        setSaving('working');
        void downloadMediaToDownloads(serverPath, url)
          .then((path) => { setSaving('done'); sayFileSaved(path); })
          .catch((err: unknown) => { setSaving('idle'); revealFailed('media')(err); });
      }}
    >
      {saving === 'working' ? (compact ? <Dots /> : DOWNLOAD_WORKING)
        : saving === 'done' ? (compact ? DOWNLOAD_DONE_SHORT : DOWNLOAD_DONE)
          : compact ? DOWNLOAD_SHORT : DOWNLOAD_WORD}
    </button>
  );
  if (twin === null) {
    

    return (
      <span className={css.doors} data-media-doors={serverPath}>
        {!compact && (
          <span className={css.words} data-media-reveal-refusal={serverPath}>
            {NO_TWIN_HINT}
          </span>
        )}
        {download}
      </span>
    );
  }
  return (
    <span className={css.doors} data-media-doors={serverPath}>
    <button
      type="button"
      className={`${css.reveal} ${compact ? css.compact : ''}`}
      data-media-reveal={serverPath}
      data-media-reveal-twin={twin}
      {...(surface ? { 'data-media-reveal-surface': surface } : {})}
      data-media-reveal-state={working ? 'working' : 'ready'}
      aria-label={`${REVEAL_WORD}: ${caption}`}
      aria-busy={working}
      disabled={working}
      /* THE PRESS STOPS HERE. The gallery block above listens for the verdict
         keys and the tile beside it opens the lightbox; neither is what he
         asked for when he pressed this. */
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (working) return;
        setWorking(true);
        void revealOnMac(serverPath, url)
          .catch(revealFailed('media'))
          .finally(() => { setWorking(false); });
      }}
    >
      {working ? (compact ? <Dots /> : REVEAL_WORKING) : compact ? REVEAL_SHORT : REVEAL_WORD}
    </button>
    {download}
    </span>
  );
}
