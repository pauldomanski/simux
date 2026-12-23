/* A BROWSER EMPTIED WHEN HE CLOSES ITS LAST TAB (the browser audit's fix 2, 16 Nov 2026: "everything he opens can be seen
 * and closed"; accepted: open five links, close five tabs, no hidden page remains for that project and the globe has no
 * mark).
 *
 * The tab row is the list of the browser's open pages; each tab closes by its own key, and the LAST one empties the
 * browser here, in one act:
 *   - its page is put away on every seat that has it up, and it is no seat's last page any more (lib/laneStage
 *     `stageForgetView`), so the header's browser key loses its mark (components/terminal/AgentHeader `BrowserKey`);
 *   - its tab list goes (lib/browserTabs `forgetBrowserTabs`);
 *   - its record goes from the store (`dropBrowserPage`), so no page is kept for a restart either, and the view is
 *     released by the existing close route: lib/webTab's watcher closes the native view of every record that goes
 *     (`webPaneIds`, `closeTab`), and the native half holds its media and blanks it before it lets it go.
 * The next press of the browser key opens the project's browser empty.
 *
 * ALL MACS: the same native close every Mac runs; nothing read from the machine.
 */
import { useStore } from '../store/useStore';
import { forgetBrowserTabs } from './browserTabs';
import { stageForgetView } from './laneStage';

/** Empty the browser named `view`: no page up, no mark, no tabs, no record, the view released. */
export function emptyProjectBrowser(view: string): void {
  stageForgetView(view);
  forgetBrowserTabs(view);
  useStore.getState().dropBrowserPage(view);
}
