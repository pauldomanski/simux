

import { thisWindowLabel, webLinkRoute } from './webLink';
import { isBrowserWindowLabel } from './browserWindowLabel';

/** True when this window is SIMUX's main window, the one that opens web pages in its own browser. */
function inMainWindow(): boolean {
  let label: string;
  try {
    label = thisWindowLabel();
  } catch {
    /* No app shell around this page, so nothing of SIMUX's own can take a web page. */
    return false;
  }
  return !label.startsWith('chat-') && !label.startsWith('page-') && !isBrowserWindowLabel(label);
}

/** True when a press on this address leaves SIMUX for the Mac's own browser or app. */
export function linkLeavesSimux(target: string): boolean {
  const route = webLinkRoute(target);
  if (route.kind === 'chrome' || route.kind === 'macos') return true;
  if (route.kind === 'tab' || route.kind === 'stage') return !inMainWindow();
  return false;
}
