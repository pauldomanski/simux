import { paneScan, paneScanAt } from './veil';



export interface PasteWatch {
  /** Note the box as the pane shows it, right before the paste's bytes go. */
  beforePaste: () => void;
  /** lib/composer's `submitReady`. */
  ready: (pastedAt: number) => boolean;
  /** The pane showed this paste before its Enter went. */
  shown: () => boolean;
}

export function pasteWatch(pty: () => string): PasteWatch {
  let emptyBefore = false;
  let seen = false;
  return {
    beforePaste: () => {
      /* EMPTY, BY WHICHEVER SCAN READ IT LAST: the box held nothing a draft could be mistaken for. The draft that then
       * proves the paste must be a Claude box's (below), so a pane no Claude scanner reads never says shown. */
      const id = pty();
      const scan = paneScan(id);
      emptyBefore = paneScanAt(id) !== null && scan?.composer === 'empty' && scan.actionable !== true;
    },
    ready: (pastedAt) => {
      if (!emptyBefore) return false;
      const id = pty();
      const at = paneScanAt(id);
      if (at === null || at < pastedAt) return false;
      const scan = paneScan(id);
      if (scan?.family !== 'claude' || scan.composer !== 'draft') return false;
      seen = true;
      return true;
    },
    shown: () => seen,
  };
}
