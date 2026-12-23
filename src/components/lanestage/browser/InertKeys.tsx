

import type { KeyboardEvent, Ref } from 'react';
import { createPortal } from 'react-dom';
import { isSaved } from '../../../lib/savedPlaces';
import { useStore } from '../../../store/useStore';
import Plate from '../../avatar/Plate';
import { useTip } from '../../../lib/tips';
import { SAVED_PLACES_WORDS } from './SavedPlacesList';
import css from './InertKeys.module.css';
import barCss from './PageBar.module.css';
import listCss from './SavedPlacesList.module.css';

/** The inert keys' lines, each the tip and the aria description of its key. */
export const INERT_KEY_TIPS = {
  save: 'Saving a page comes in a later build.',
  downloads: 'The list of downloads comes in a later build. A download still lands in your Downloads folder.',
  send: (lane: string): string => `Sending a page to ${lane} comes in a later build.`,
} as const;

/** The words of the keys that carry words (the saved places key's are SAVED_PLACES_WORDS.key). */
export const INERT_KEY_WORDS = { save: 'Save this page', downloads: 'Downloads' } as const;

/** The size of the lane's face in the send key, in points, as the sheet draws it (its `z15` face). */
export const SEND_FACE_SIZE = 15;

function Glyph({ children, size = 16, width = 1.4, fill = 'none' }: { children: JSX.Element | JSX.Element[]; size?: number; width?: number; fill?: string }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={fill} stroke="currentColor" strokeWidth={width}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const CHEVRON = <Glyph size={12} width={1.5}><path d="M4 6l4 4 4-4" /></Glyph>;
const STAR = <Glyph width={1.25}><path d="M8 2.7l1.55 3.25 3.55.42-2.62 2.43.7 3.5L8 10.6l-3.18 1.7.7-3.5L2.9 6.37l3.55-.42z" /></Glyph>;
const STAR_FILLED = <Glyph width={1.25} fill="currentColor"><path d="M8 2.7l1.55 3.25 3.55.42-2.62 2.43.7 3.5L8 10.6l-3.18 1.7.7-3.5L2.9 6.37l3.55-.42z" /></Glyph>;
const DOWN = <Glyph><path d="M8 2.6v7.6" /><path d="M4.7 7 8 10.3 11.3 7" /><path d="M3.2 13.2h9.6" /></Glyph>;

/** The one inert button. It has no onClick on purpose: nothing may be called by a press. */
function Inert({ kind, className, label, line, children }: {
  kind: 'downloads' | 'send';
  className: string;
  label?: string;
  line: string;
  children: React.ReactNode;
}): JSX.Element {
  const tip = useTip();
  const description = { 'aria-description': line } as Record<string, string>;
  return (
    <button
      type="button"
      className={className}
      aria-disabled="true"
      aria-label={label}
      {...description}
      data-tip={tip(line)}
      data-browser-inert={kind}
    >
      {children}
    </button>
  );
}



export function SavedPlacesKey({ slot, open, onToggle, onClose, keyRef }: {
  slot: HTMLElement | null;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  keyRef?: Ref<HTMLButtonElement>;
}): JSX.Element | null {
  const tip = useTip();
  if (slot === null) return null;
  const keys = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' && !open) {
      event.preventDefault();
      onToggle();
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };
  return createPortal(
    <button
      ref={keyRef}
      type="button"
      className={`${css.key} ${css.places} ${listCss.placesKey}`}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={SAVED_PLACES_WORDS.key}
      data-tip={tip(SAVED_PLACES_WORDS.key)}
      data-browser-saved-key="places"
      onClick={onToggle}
      onKeyDown={keys}
    >
      {/* Its words step back in a head under 430 points (InertKeys.module.css), so its name is said by aria-label too. */}
      <span className={css.placesWords}>{SAVED_PLACES_WORDS.key}</span>
      {CHEVRON}
    </button>,
    slot,
  );
}

/** The star's words: not saved, and saved. */
export const STAR_WORDS = { save: 'Save this page', remove: 'Remove from saved places' } as const;

/** The title a saved page is kept under: the browser's record, else the host of the address (never an empty title). */
function titleFor(title: string, address: string): string {
  if (title.trim() !== '') return title;
  try { return new URL(address).host || address; } catch { return address; }
}



export function SaveStarKey({ view, address, pageTitle }: { view: string; address: string; pageTitle: string }): JSX.Element {
  const tip = useTip();
  const saved = useStore((s) => isSaved(s.savedPlaces, view, address));
  const line = saved ? STAR_WORDS.remove : STAR_WORDS.save;
  const press = (): void => {
    const st = useStore.getState();
    if (saved) st.removePlace(view, address);
    else st.savePlace(view, { address, title: titleFor(pageTitle, address) });
  };
  return (
    <button
      type="button"
      className={`${css.key} ${css.star} ${barCss.starKey}`}
      aria-label={line}
      aria-pressed={saved}
      data-tip={tip(line)}
      data-browser-saved-key="star"
      onClick={press}
    >
      {saved ? STAR_FILLED : STAR}
    </button>
  );
}

/** DOWNLOADS, after the address, behind the sheet's thin rule. Narrow, it goes after the words of the send key. */
export function DownloadsKey(): JSX.Element {
  return (
    <>
      <span className={`${css.rule} ${css.downloadsRule}`} aria-hidden="true" />
      <Inert kind="downloads" className={`${css.key} ${css.downloads}`} label={INERT_KEY_WORDS.downloads} line={INERT_KEY_TIPS.downloads}>
        {DOWN}
      </Inert>
    </>
  );
}

/** SEND TO THE LANE: the lane's own face (the plate the header draws) and the words "Send to <the lane's name>". Narrow,
 *  the words go first and the face stays; at the narrowest bar (a page beside the chat at its least) the key and its rule
 *  step back too (InertKeys.module.css). */
export function SendKey({ laneId, laneName }: { laneId: string; laneName: string }): JSX.Element {
  return (
    <>
      <span className={`${css.rule} ${css.sendRule}`} aria-hidden="true" />
      <Inert kind="send" className={`${css.key} ${css.send}`} label={`Send to ${laneName}`} line={INERT_KEY_TIPS.send(laneName)}>
        <span className={css.face} data-browser-send-face=""><Plate kind="agent" id={laneId} size={SEND_FACE_SIZE} /></span>
        <span className={css.words} data-browser-send-words="">Send to {laneName}</span>
      </Inert>
    </>
  );
}
