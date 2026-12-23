import { webTabLabel } from '../../../lib/webAddress';
import { useStore } from '../../../store/useStore';

/**
 * THE SHEET'S NAME FOR THE BROWSER (browser build 1, step A4, 14 Oct 2026): the page's title, else its host, else "New
 * tab", read live from the browser's record, which the page's own events keep. The sheet's head carries the name, so the
 * browser draws no tab row. Read as one string, so the pane that draws the sheet repaints only when the name changes.
 * '' for a view with no record (the piece folds then).
 */
export function useBrowserName(view: string | null): string {
  return useStore((s) => {
    const record = view === null ? undefined : s.browserPages[view];
    return record === undefined ? '' : webTabLabel(record.address, record.title);
  });
}
