/* The project chat surface, as its own chunk (PERF, 2026-09-24).
 *
 * The console is what stands at start, so the main window paints without the
 * chat surface and fetches it when the webview is idle; a project left on its
 * chat surface still opens there, drawn the moment its chunk lands. Nothing
 * stands in the cell meanwhile: the surface is alone in its row of the host's
 * grid, so there is no layout to shift. Every place that draws the surface
 * imports THIS, because one static import of ./ProjectChat in the eager tree
 * would pull the whole chat stack back into the app's first script. */

import type { ComponentProps } from 'react';
import type ProjectChat from './ProjectChat';
import { lazyView } from '../LazyView';

export const ProjectChatView = lazyView<ComponentProps<typeof ProjectChat>>(
  () => import('./ProjectChat').then((m) => m.default),
);
