

import { BROWSER_WINDOW_WORDS, readWindowQuery } from '../../lib/browserWindow';
import NoticeArea from '../NoticeArea';
import TipLayer from '../TipLayer';
import BrowserWindow from './BrowserWindow';
import css from './BrowserWindow.module.css';

export default function BrowserWindowApp(): JSX.Element {
  const query = typeof window === 'undefined' ? null : readWindowQuery(window.location.search);
  return (
    <div className={css.app} data-browser-window-app="">
      {query === null
        ? <p className={css.noPage} data-browser-window-no-page="">{BROWSER_WINDOW_WORDS.noPage}</p>
        : <BrowserWindow view={query.view} />}
      <NoticeArea />
      <TipLayer />
    </div>
  );
}
