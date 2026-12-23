import { useCallback, useEffect, useState } from 'react';
import { rowId, type AnswerRowRead } from '../../../lib/answers';
import type { DocLoad } from '../../../lib/doc';
import { DOC_FETCH_WORDS, fetchWhy, fetchWhyLine } from '../../../lib/docFetch';
import { DocPlaceScope } from '../../../lib/framePlace';
import HtmlPage from '../../html/HtmlPage';
import { PageLoadingLine } from '../../html/PageLoadingLine';
import css from './Document.module.css';
import { pageDocNow, pressPageDoc, readPageDoc, useHandedPageRead, usePageDocVersion, type PageHanded } from '../page/pageDoc';

/** The existing HTML reader, at the stage's width, with a place belonging to this note. */
export default function HtmlDocument({ row, handed }: { row: AnswerRowRead; handed: PageHanded }): JSX.Element {
  const [load, setLoad] = useState<DocLoad | null>(() => pageDocNow(handed.target));
  /* A page a lane rewrote at the same path comes back through this number, so its new bytes are drawn. */
  const version = usePageDocVersion(handed.target);
  useEffect(() => {
    let here = true;
    void readPageDoc(handed.target).then((next) => { if (here) setLoad(next); });
    return () => { here = false; };
  }, [handed.target.kind, handed.target.path, version]);
  /* A PAGE THAT RUNS IS NEVER DRAWN STILL HERE (kinds/slug `handedPageReads`): once its read says so, the stage puts it
   * back on the page, and until then this says only that it is opening. */
  const word = useHandedPageRead(row);
  /* TRY AGAIN IS A PRESS (pageDoc's one freshness rule): it reads the page once more from his own click. */
  const again = useCallback((): void => {
    setLoad(null);
    void pressPageDoc(handed.target).then(setLoad);
  }, [handed.target]);
  /* ONE QUIET LINE WHILE IT LOADS, never a blank (the lead's L1): it keeps saying so, with its age past a few seconds. */
  if (word === 'page') return <PageLoadingLine words="Opening the page" />;
  if (load === null) return <PageLoadingLine words="Reading the document" />;
  if (load.kind !== 'html') {
    /* A BUSY OR STALLED READ SAYS SO, with Try again, never that the page is unreadable (it was asked again three times). */
    const why = load.kind === 'failed' ? fetchWhy(load.detail) : null;
    return (
      <div className={css.missLine} data-document-miss-line="">
        <p className={css.miss} data-document-miss="" role="status">{why !== null ? fetchWhyLine(why) : 'The document could not be read.'}</p>
        <button type="button" className={css.again} data-document-again="" onClick={again}>
          {DOC_FETCH_WORDS.tryAgain}
        </button>
      </div>
    );
  }
  return (
    <DocPlaceScope.Provider value={rowId(row)}>
      <HtmlPage name={handed.title} body={load.text} location={handed.target} stageDoors={null} reading />
    </DocPlaceScope.Provider>
  );
}
