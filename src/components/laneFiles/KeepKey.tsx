

import type { MouseEvent } from 'react';
import { isKeptIn, keptId, KEPT_WORDS, toggleKept, type KeepSpec } from '../../lib/laneSaved';
import { isWebUrl } from '../../lib/openTarget';
import { useSilkLooks } from '../../lib/silkLooks';
import { useTip } from '../../lib/tips';
import { useStore } from '../../store/useStore';

/** THE FOLDER'S MARK ON A DOOR: the set's folder (ctl-folder) on its 24 grid, with a plus inside at rest and a tick once
 *  the thing is in, in the 1.5 line the door pair's arrows are drawn in (components/kinds/DocActions), so the three keys
 *  are one family. Inline, so it takes the key's colour. */
export function FolderMark({ kept, className }: { kept: boolean; className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-keep-mark={kept ? 'kept' : 'keep'}
    >
      <path d="M3.75 7.25a2 2 0 0 1 2-2h3.7l1.85 2h6.95a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5.75a2 2 0 0 1-2-2Z" />
      {kept ? <path d="M8.9 13.35 11.05 15.5 15.1 11.45" /> : <path d="M12 10.6v5.3M9.35 13.25h5.3" />}
    </svg>
  );
}

/** THE THING'S ID AS THE CONTROL READS IT: the brief's own, or, for a browser, the page it stands at now, read live, so
 *  the control follows him page to page. Null when there is nothing to keep (a browser on a new tab). */
function useKeptIdOf(keep: KeepSpec | null | undefined): string | null {
  const view = keep?.browser ?? null;
  const address = useStore((s) => (view === null ? '' : s.browserPages[view]?.address ?? ''));
  if (keep == null) return null;
  return keep.id ?? (view !== null && isWebUrl(address.trim()) ? keptId({ kind: 'web', address: address.trim() }) : null);
}

/** Does the control draw for this brief? With the folder's switch and a thing to keep, as {@link KeepKey} decides; for a
 *  place that must know before it draws (the file line's round key, components/kinds/DoorLooks). */
export function useKeepShown(keep: KeepSpec | null | undefined): boolean {
  const on = useSilkLooks().files;
  const id = useKeptIdOf(keep);
  return on && id !== null;
}

export function KeepKey({ keep, className, mark, menuItem = false }: {
  keep: KeepSpec | null | undefined;
  className: string;
  /** Draw the word in `word` and the folder's mark after it in `glyph`, as a door pair's keys draw their own. With no
   *  `word` the key is the mark alone, its words in its name and its tip (the file line's round key, components/kinds/
   *  DoorLooks); with `first` the mark stands before the word, as a menu's rows draw their icons. */
  mark?: { word?: string; glyph: string; first?: boolean };
  /** A row of a menu (the file line's small menu): checked rather than pressed, with no tip over the menu's own words. */
  menuItem?: boolean;
}): JSX.Element | null {
  const tip = useTip();
  const on = useSilkLooks().files;
  const id = useKeptIdOf(keep);
  const kept = useStore((s) => keep != null && id !== null && isKeptIn(s.laneKept, keep, id));
  if (!on || keep == null || id === null) return null;
  const said = kept ? KEPT_WORDS.keptSay : KEPT_WORDS.keepSay;
  const word = kept ? KEPT_WORDS.kept : KEPT_WORDS.keep;
  const press = (event: MouseEvent<HTMLButtonElement>): void => {
    /* A key inside a pressable card is its own press. */
    event.stopPropagation();
    const thing = keep.thing();
    if (thing !== null) toggleKept(keep, thing);
  };
  const glyph = mark === undefined ? null : <FolderMark kept={kept} className={mark.glyph} />;
  return (
    <button
      type="button"
      className={className}
      role={menuItem ? 'menuitemcheckbox' : undefined}
      aria-checked={menuItem ? kept : undefined}
      aria-pressed={menuItem ? undefined : kept}
      aria-label={said}
      data-tip={tip(menuItem ? null : said)}
      data-keep-key={kept ? 'kept' : 'keep'}
      onClick={press}
    >
      {mark === undefined ? word : mark.word === undefined ? glyph : mark.first === true ? (
        <>
          {glyph}
          <span className={mark.word}>{word}</span>
        </>
      ) : (
        <>
          <span className={mark.word}>{word}</span>
          {glyph}
        </>
      )}
    </button>
  );
}
