/* A PAGE THE OLDER BROWSER HELD, IN THE PLACE OF THAT BROWSER (the browser audit's fix 1, 16 Nov 2026; the lead's mail of
 * 13:45Z: "No surface reaches WebPane's capital letter bar").
 *
 * Every web link now opens in the project's browser (lib/webLink), and every page the older browser held became a tab of
 * its project's browser on the first run of this build (lib/browserTabsSaved). The older browser's panes stay in the
 * estate, untouched, for one build, so a rollback build still finds them; nothing in this build brings one to the front
 * (the palette lists none, the places ring steps over them, every lane opens on its chat). Should one stand in front all
 * the same, it is this: one plain line and one key that opens the page as a tab of its project's browser, never a blank
 * and never the older bar.
 *
 * ALL MACS: a line and a button; nothing read from the machine.
 */
import { failureText, reportFailure } from '../../lib/alert';
import { heldPageView } from '../../lib/browserTabsSaved';
import { useStore } from '../../store/useStore';
import { openWebLink } from '../../lib/webLink';
import type { Pane } from '../../types/estate';

export const HELD_WEB_WORDS = {
  line: "This page now opens in your project's browser.",
  open: 'Open it there',
} as const;

export default function HeldWebLine({ pane }: { pane: Pane }): JSX.Element {
  const address = pane.url ?? '';
  const open = () => {
    if (address === '') return;
    void openWebLink(address, undefined, heldPageView(pane.browserProject, useStore.getState().projects))
      .catch((err: unknown) => reportFailure('Could not open that page.', failureText(err)));
  };
  return (
    <div
      role="status"
      data-held-web-line=""
      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center' }}
    >
      <p style={{ margin: 0 }}>{HELD_WEB_WORDS.line}</p>
      {address !== '' && (
        <button type="button" data-held-web-open="" onClick={open}>{HELD_WEB_WORDS.open}</button>
      )}
    </div>
  );
}
