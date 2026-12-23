

import type { MouseEvent } from 'react';
import { revealFailed } from '../../lib/reveal';
import { isWebUrl } from '../../lib/openTarget';
import { openWebLink, openWebLinkHere } from '../../lib/webLink';
import type { KeepSpec } from '../../lib/laneSaved';
import { KeepKey } from '../laneFiles/KeepKey';
import { linkLeavesSimux } from '../../lib/linkLeaves';
import { useTip } from '../../lib/tips';
import HeadGlyph from '../avatar/HeadGlyph';
import keys from '../lanestage/HeadKey.module.css';
import css from './DocActions.module.css';

/** The pair's own words. Every type draws these; a caller may name others (`labels`), but none does today. */
export const DOC_ACTION_WORDS = {
  view: 'View',
  download: 'Download',
  /** While a press is at work, in place of its word. */
  opening: 'Opening',
  saving: 'Saving',
} as const;

/** One key's own data attributes, passed straight through to its button. */
export type DocActionAttrs = { [name: `data-${string}`]: string | undefined };

export interface DocActionsProps {
  /** Where View goes when it is an address: a web address opens in his browser, a mail or phone link on his Mac. */
  href?: string;
  /** What View does when it is not an address: the caller's own door. Wins over `href`. */
  onOpen?: () => void;
  /** The chat cards' name for `onOpen`; `onOpen` wins when both are given. */
  onView?: () => void;
  /** What Download does. None draws View alone. */
  onDownload?: () => void;
  /** The keys' words, only when a caller needs others than View and Download. */
  labels?: { view?: string; download?: string };
  /** The thing's own name, for each key's spoken name ("View, The Dovetail Co one pager"). */
  name?: string;
  /** Which key's door is at work. Its key says so in its word and to a screen reader, and neither key takes a second
   *  press until the door settles. */
  busy?: 'view' | 'download' | null;
  /** The one line under the pair after a press: where the copy landed, or what stopped it. */
  said?: { tone: 'done' | 'fault'; text: string } | null;
  /** Both keys stand down. */
  disabled?: boolean;
  /** `accent` fills View in the app's orange; `quiet` draws both as outlines. */
  tone?: 'accent' | 'quiet';
  /** `sm` in a card in the chat or the inbox; `md` on a sheet on the stage. */
  size?: 'sm' | 'md';
  /** Each key's own data attributes. */
  attrs?: { view?: DocActionAttrs; download?: DocActionAttrs };
  

  keep?: KeepSpec | null;
  

  head?: boolean;
  className?: string;
}



export async function openDocAddress(href: string): Promise<boolean> {
  try {
    if (isWebUrl(href)) await openWebLinkHere(href);
    else await openWebLink(href);
    return true;
  } catch (err) {
    revealFailed('link')(err);
    return false;
  }
}

/** The set's down key, 24 on a side, one 1.5 line with round ends; turned a quarter for View, and turned to point up
 *  and out for a web address that opens in his browser. Exported for the file lines (./DoorLooks), whose keys and menu
 *  rows draw the same arrows; `className` adds a place's own size. */
export function DocArrow({ way, className }: { way: 'right' | 'down' | 'out'; className?: string }): JSX.Element {
  const turn = way === 'right' ? css.arrowRight : way === 'out' ? css.arrowOut : '';
  return (
    <svg
      className={`${css.arrow} ${turn}${className === undefined ? '' : ` ${className}`}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-doc-arrow={way}
    >
      <path d="M12 4.75v14.5" />
      <path d="M6.75 14 12 19.25 17.25 14" />
    </svg>
  );
}

export default function DocActions({
  href, onOpen, onView, onDownload, labels, name, busy = null, said = null, disabled = false, tone = 'accent', size = 'sm',
  attrs, keep, head = false, className,
}: DocActionsProps): JSX.Element | null {
  const tip = useTip();
  const door = onOpen ?? onView;
  const address = href !== undefined && href.trim() !== '' ? href.trim() : undefined;
  const canView = door !== undefined || address !== undefined;
  if (!canView && onDownload === undefined) return null;
  /* AN ARROW POINTS OUT ONLY WHEN HE REALLY LEAVES SIMUX (ask f87f14, fix 6): a bare address whose press the one web
   * link rule hands to the Mac (lib/linkLeaves). A web page that opens in SIMUX's browser points right. */
  const out = door === undefined && address !== undefined && linkLeavesSimux(address);
  const viewWord = labels?.view ?? DOC_ACTION_WORDS.view;
  const downloadWord = labels?.download ?? DOC_ACTION_WORDS.download;
  const spoken = (word: string): string => (name === undefined || name.trim() === '' ? word : `${word}, ${name.trim()}`);
  const stood = disabled || busy !== null;
  /* A key inside a pressable row or card is its own press: it never also presses what it stands in. */
  const view = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    if (stood) return;
    if (door !== undefined) door();
    else if (address !== undefined) void openDocAddress(address);
  };
  const download = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    if (stood) return;
    onDownload?.();
  };
  if (head) {
    /* THE HEAD'S ICON KEYS: View with its arrow on, Download with its arrow down, and Save to folder with its folder,
     * each the head's own quiet key; a key at work says so in its name and its tip. */
    const viewSaid = busy === 'view' ? DOC_ACTION_WORDS.opening : viewWord;
    const downloadSaid = busy === 'download' ? DOC_ACTION_WORDS.saving : downloadWord;
    return (
      <div
        className={[keys.row, className ?? ''].join(' ').trim()}
        role="group"
        aria-label={name === undefined || name.trim() === '' ? 'View or download' : `View or download ${name.trim()}`}
        data-doc-actions="head"
      >
        {canView && (
          <button
            type="button"
            className={keys.key}
            aria-label={spoken(viewSaid)}
            data-tip={tip(viewSaid)}
            aria-busy={busy === 'view' || undefined}
            disabled={stood}
            data-doc-action="view"
            data-doc-action-busy={busy === 'view' ? '' : undefined}
            {...attrs?.view}
            onClick={view}
          >
            <HeadGlyph name="view" className={keys.glyph} />
          </button>
        )}
        {onDownload !== undefined && (
          <button
            type="button"
            className={keys.key}
            aria-label={spoken(downloadSaid)}
            data-tip={tip(downloadSaid)}
            aria-busy={busy === 'download' || undefined}
            disabled={stood}
            data-doc-action="download"
            data-doc-action-busy={busy === 'download' ? '' : undefined}
            {...attrs?.download}
            onClick={download}
          >
            <HeadGlyph name="download" className={keys.glyph} />
          </button>
        )}
        {keep != null && <KeepKey keep={keep} className={keys.key} mark={{ glyph: keys.glyph }} />}
        {said !== null && (
          <p className={css.said} role="status" data-doc-actions-said={said.tone}>{said.text}</p>
        )}
      </div>
    );
  }
  return (
    <div
      className={[css.pair, css[`size_${size}`], css[`tone_${tone}`], className ?? ''].join(' ').trim()}
      role="group"
      aria-label={name === undefined || name.trim() === '' ? 'View or download' : `View or download ${name.trim()}`}
      data-doc-actions={tone}
    >
      {canView && (
        <button
          type="button"
          className={`${css.key} ${css.view}`}
          aria-label={spoken(viewWord)}
          aria-busy={busy === 'view' || undefined}
          disabled={stood}
          data-doc-action="view"
          data-doc-action-busy={busy === 'view' ? '' : undefined}
          {...attrs?.view}
          onClick={view}
        >
          <span className={css.word}>{busy === 'view' ? DOC_ACTION_WORDS.opening : viewWord}</span>
          <DocArrow way={out ? 'out' : 'right'} />
        </button>
      )}
      {onDownload !== undefined && (
        <button
          type="button"
          className={`${css.key} ${css.download}`}
          aria-label={spoken(downloadWord)}
          aria-busy={busy === 'download' || undefined}
          disabled={stood}
          data-doc-action="download"
          data-doc-action-busy={busy === 'download' ? '' : undefined}
          {...attrs?.download}
          onClick={download}
        >
          <span className={css.word}>{busy === 'download' ? DOC_ACTION_WORDS.saving : downloadWord}</span>
          <DocArrow way="down" />
        </button>
      )}
      {keep != null && <KeepKey keep={keep} className={`${css.key} ${css.keep}`} mark={{ word: css.word, glyph: css.folder }} />}
      {said !== null && (
        <p className={css.said} role="status" data-doc-actions-said={said.tone}>{said.text}</p>
      )}
    </div>
  );
}
