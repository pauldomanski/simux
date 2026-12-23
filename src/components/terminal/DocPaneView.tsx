/* The document pane, as its own chunk (PERF, 2026-09-24).
 *
 * A document is not on screen at start unless a document tab was left open, so
 * the viewer, its HTML page and its readers load when the webview is idle
 * instead of before the first paint. Every place that draws a document pane
 * imports THIS, so the chunk stays split: one static import of ./DocPane
 * anywhere in the eager tree would pull it back into the app's first script.
 *
 * While the chunk is on its way the pane's own box stands empty, with the same
 * side pane classes the viewer wears, so a document beside a terminal never
 * lets the terminal widen and then narrow again. */

import type { ComponentProps } from 'react';
import type DocPaneComponent from './DocPane';
import { lazyView, type LazyViewComponent } from '../LazyView';
import { RegionBoundary } from '../ErrorBoundary';

type DocPaneProps = ComponentProps<typeof DocPaneComponent>;

function EmptyDocPane({ multi, focused, span }: DocPaneProps): JSX.Element {
  const cls = [
    'sidePane',
    multi && focused ? 'sidePaneFocused' : '',
    span ? 'sidePaneSpan' : '',
  ].join(' ');
  return <div className={cls} data-doc-pane-pending="" aria-busy="true" />;
}

const LazyDocPane = lazyView<DocPaneProps>(
  () => import('./DocPane').then((m) => m.default),
  (props) => <EmptyDocPane {...props} />,
);

/* THE DOCUMENT STANDS BEHIND ITS OWN BOUNDARY (components/ErrorBoundary), put
 * here because this is the one file every document pane is drawn through: the
 * stage's document pane, and the document views inside the lane inbox, the
 * inbox tray and the requests tray. A document that throws draws a quiet panel
 * in its own place, and the list it was opened from stays mounted underneath.
 * The wrapper carries the lazy view's preload and loaded, which the stage's
 * idle preload reads. */
function DocPaneInBoundary(props: DocPaneProps): JSX.Element {
  return (
    <RegionBoundary region="doc-pane" span={props.span === true}>
      <LazyDocPane {...props} />
    </RegionBoundary>
  );
}

const DocPane = DocPaneInBoundary as LazyViewComponent<DocPaneProps>;
DocPane.preload = LazyDocPane.preload;
DocPane.loaded = LazyDocPane.loaded;

export default DocPane;
