

import { useCallback, useState } from 'react';
import { failureText, reportFailure } from '../../lib/alert';
import { useBrowserTabs } from '../../lib/browserTabs';
import { BROWSER_WINDOW_WORDS, putBackOnStage, useWindowHolds } from '../../lib/browserWindow';
import { useTip } from '../../lib/tips';
import type { PaneRect } from '../../lib/webTab';
import { useStore } from '../../store/useStore';
import StageWeb from '../lanestage/StageWeb';
import ProjectMarker, { useProjectName } from '../lanestage/browser/ProjectMarker';
import { tabRowName } from '../lanestage/browser/TabRow';
import { useBrowserName } from '../lanestage/browser/useBrowserName';
import css from './BrowserWindow.module.css';

export interface BrowserWindowProps {
  /** The browser's view name (lib/browserPage `browserViewName`), the key of its record in the store. */
  view: string;
  /** The page's place as measured in this window, each time it changes. Absent: nobody is told. */
  onPagePlace?: (rect: PaneRect) => void;
}

export default function BrowserWindow({ view, onPagePlace }: BrowserWindowProps): JSX.Element {
  const tip = useTip();
  const [doorsSlot, setDoorsSlot] = useState<HTMLElement | null>(null);
  const project = useStore((s) => s.browserPages[view]?.project ?? null);
  const name = useBrowserName(view);
  /* THE BAR'S TITLE: the shown tab's name as the tab row names it, a middle dot, then the browser's project (General for
   * none); the page's name stands for the tab's while the browser has no tab record, and the project alone while there is
   * neither. Both follow the shown tab and a page's new title. */
  const projectName = useProjectName(project);
  const tabs = useBrowserTabs(view);
  const address = useStore((s) => s.browserPages[view]?.address ?? '');
  const shownTab = tabs?.tabs.find((t) => t.id === tabs.shown);
  const tabName = shownTab === undefined ? name : tabRowName(shownTab, true, address);
  const barTitle = tabName === '' ? projectName : `${tabName} \u00B7 ${projectName}`;
  const holds = useWindowHolds(view);
  /* PUT BACK ON THE STAGE: the page comes home, hidden, and the stage shows it again; then this window goes. */
  const putBack = useCallback(() => {
    void putBackOnStage(view).catch((err: unknown) => reportFailure(BROWSER_WINDOW_WORDS.backFailed, failureText(err)));
  }, [view]);
  return (
    <section className={css.window} aria-label={name} data-browser-window={view}>
      {/* THE BAR: it keeps the room of the Mac's own lights and draws nothing under them, as main's bar; it carries no key. */}
      <div className={css.bar} data-tauri-drag-region="" data-browser-window-bar="">
        <span className={css.title} data-tauri-drag-region="" data-browser-window-title="">{barTitle}</span>
      </div>
      <header className={css.head} data-browser-window-head="">
        <span className={css.mark} aria-hidden="true">
          <ProjectMarker project={project} />
        </span>
        <span className={css.name} data-browser-window-name="">{name}</span>
        <span className={css.doors} ref={setDoorsSlot} data-browser-window-doors="" />
        <button
          type="button"
          className={css.putBack}
          data-tip={tip(BROWSER_WINDOW_WORDS.putBack)}
          data-browser-window-put-back=""
          onClick={putBack}
        >
          {BROWSER_WINDOW_WORDS.putBack}
        </button>
      </header>
      <div className={css.body} data-browser-window-body="">
        <StageWeb view={view} project={project} mode="window" held={holds} doorsSlot={doorsSlot} onPlace={onPagePlace} />
      </div>
    </section>
  );
}
