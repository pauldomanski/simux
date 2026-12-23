

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../../store/useStore';
import { rowAnswerHeadline, rowAnswerSubheadline, rowHost, type AnswerRowRead } from '../../../lib/answers';
import { pressDeliveryDoor, type DeliveryPressStep } from '../../../lib/deliveryPress';
import type { DocLoad } from '../../../lib/doc';
import type { HtmlNode } from '../../../lib/html';
import { useTip } from '../../../lib/tips';
import SetGlyph from '../../avatar/SetGlyph';
import {
  noteWordsOf, pageDocNow, pagePreview, readPageDoc, shapePageDoc, titleSaid, usePageDocVersion, type PageDoc, type PageHanded,
} from './pageDoc';
import DocActions from '../DocActions';
import HeadGlyph from '../../avatar/HeadGlyph';
import keys from '../../lanestage/HeadKey.module.css';
import css from './Reading.module.css';

/** Every word the card and the reading view put on screen. */
export const READING_WORDS = {
  view: 'View',
  viewTip: 'Read the page here, in SIMUX',
  download: 'Download',
  downloadTip: 'Save the page to your Downloads',
  doors: (title: string): string => `Ways to open ${title}`,
  reading: 'Reading the page',
  missed: 'This page could not be read here. Download keeps a copy on your Mac.',
} as const;

/* ---- THE ONE READ, AS A HOOK ------------------------------------------------------------------------------------------ */

type Read = { state: 'reading' } | { state: 'read'; doc: PageDoc } | { state: 'missed' };

/** THE PAGE, READ: what was read before draws in the first frame; a fresh read follows once per page, and takes its
 *  place only when the page changed. */
function usePageRead(handed: PageHanded): Read {
  const key = `${handed.target.kind}\u0000${handed.target.kind === 'remote' ? handed.target.host : ''}\u0000${handed.target.path}`;
  const [load, setLoad] = useState<DocLoad | null>(() => pageDocNow(handed.target));
  const target = useRef(handed.target);
  target.current = handed.target;
  const version = usePageDocVersion(handed.target);
  useEffect(() => {
    let live = true;
    void readPageDoc(target.current).then((got) => {
      if (!live) return;
      setLoad((was) => (was !== null && was.kind === 'html' && got.kind === 'html' && was.text === got.text ? was : got));
    });
    return () => { live = false; };
  }, [key, version]);
  return useMemo<Read>(() => {
    if (load === null) return { state: 'reading' };
    if (load.kind !== 'html') return { state: 'missed' };
    return { state: 'read', doc: shapePageDoc(load.nodes, load.title) };
  }, [load]);
}

/* ---- DOWNLOAD, AS EVERY FILE'S DOWNLOAD -------------------------------------------------------------------------------- */

interface Said {
  tone: 'working' | 'done' | 'fault';
  text: string;
}

/** The Download door: busy while it saves, then one sentence saying where the copy landed, or what stopped it. */
export function usePageDownload(row: AnswerRowRead, handed: PageHanded): { busy: boolean; said: Said | null; press: () => void } {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const press = (): void => {
    setSaid(null);
    void pressDeliveryDoor('download', handed.delivery, rowHost(row), {
      inTab: false,
      note: { lane: row.lane, file: row.file },
      report: (step: DeliveryPressStep) => {
        if (!here.current) return;
        if (step.kind === 'working') {
          setBusy(true);
          if (step.said !== null) setSaid({ tone: 'working', text: step.said.text });
          return;
        }
        setBusy(false);
        setSaid({ tone: step.said.tone === 'fault' ? 'fault' : 'done', text: step.said.text });
      },
    });
  };
  return { busy, said, press };
}

/* ---- IN THE CHAT: THE PAGE CARD ------------------------------------------------------------------------------------- */

/** VIEW: the page on its lane's stage, read in SIMUX's own type, the note kept in the chat under the sheet so Close
 *  finds it where he left it. Where the stage cannot take it, the page opens in SIMUX's reader the inbox's way. */
export function viewPage(row: AnswerRowRead, handed: PageHanded): void {
  const host = rowHost(row);
  const opened = useStore.getState().openNoteFull({ host, lane: row.lane, file: row.file });
  if (opened) return;
  void pressDeliveryDoor('dmux', handed.delivery, host, { inTab: false, note: { lane: row.lane, file: row.file } })
    .catch(() => undefined);
}

export function PageCard({ row, handed }: { row: AnswerRowRead; handed: PageHanded }): JSX.Element {
  const tip = useTip();
  const read = usePageRead(handed);
  const download = usePageDownload(row, handed);
  /* WHAT THE CHAT ALREADY SAYS above the card (the note's line and the line under it), so the card never says it again. */
  const said = useMemo(() => [rowAnswerHeadline(row), rowAnswerSubheadline(row)], [row]);
  const lines = read.state === 'read'
    ? pagePreview(read.doc, said)
    : read.state === 'missed' ? noteWordsOf(row, said) : null;
  /* A PAGE NAMED AS ITS NOTE IS: the note's head above already says the name, so the card says it once, there, and
   * stands as the page's words and its doors. */
  const named = !titleSaid(handed.title, said);
  return (
    <article className={css.card} data-page-card={read.state} aria-label={handed.title}>
      {named && (
        <div className={css.cardHead}>
          <span className={css.cardMark} aria-hidden="true"><SetGlyph name="ctl-document" size={16} /></span>
          <p className={css.cardTitle} data-page-card-title="">{handed.title}</p>
        </div>
      )}
      {lines === null ? (
        <div className={css.cardWait} role="status" aria-label={READING_WORDS.reading} data-page-card-wait="">
          <span className={css.bar} />
          <span className={css.bar} />
          <span className={`${css.bar} ${css.barShort}`} />
        </div>
      ) : lines !== '' && <p className={css.cardLines} data-page-card-lines="">{lines}</p>}
      {/* THE ONE PAIR (components/kinds/DocActions, round two's join): the same View and Download every document, file
          and chat card draws, in the accent tone a card whose act is opening wears, as the file card in the chat does. */}
      <div className={css.cardDoors} role="group" aria-label={READING_WORDS.doors(handed.title)}>
        <DocActions
          tone="accent"
          size="sm"
          name={handed.title}
          onOpen={() => { viewPage(row, handed); }}
          onDownload={download.press}
          busy={download.busy ? 'download' : null}
          attrs={{
            view: { 'data-page-view': '', 'data-tip': tip(READING_WORDS.viewTip) },
            download: { 'data-page-download': '', 'data-tip': tip(READING_WORDS.downloadTip) },
          }}
        />
        {download.said !== null && (
          <span
            className={`${css.said} ${download.said.tone === 'fault' ? css.saidFault : ''}`}
            role="status"
            data-page-said={download.said.tone}
          >
            {download.said.text}
          </span>
        )}
      </div>
    </article>
  );
}

/* ---- IN THE SHEET'S HEAD, ON THE STAGE: DOWNLOAD ---------------------------------------------------------------------- */

/** How long the head's door says Saved before it reads Download again, in ms. */
export const READING_SAVED_MS = 2_400;



export function ReadingDownload({ row, handed }: { row: AnswerRowRead; handed: PageHanded }): JSX.Element {
  const tip = useTip();
  const download = usePageDownload(row, handed);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (download.said?.tone !== 'done') return undefined;
    setSaved(true);
    const timer = window.setTimeout(() => setSaved(false), READING_SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [download.said]);
  return (
    <button
      type="button"
      className={keys.key}
      data-page-download="head"
      data-page-said={download.said?.tone ?? ''}
      aria-label={saved && download.said !== null ? download.said.text : READING_WORDS.download}
      data-tip={tip(download.said?.text ?? READING_WORDS.downloadTip)}
      aria-busy={download.busy}
      disabled={download.busy}
      onClick={download.press}
    >
      <HeadGlyph name="download" className={keys.glyph} />
      <span className={css.hidden} role="status">{download.said?.text ?? ''}</span>
    </button>
  );
}

/* ---- ON THE STAGE: THE READING VIEW ------------------------------------------------------------------------------------ */

/** A picture the page carries inside itself; anything it would fetch is named, never fetched. */
const DATA_PICTURE = /^data:image\/(png|jpe?g|gif|webp|avif);/i;

/** A run of the page's words. Two links side by side (a page's row of tabs or doors, which its own sheet set apart) are
 *  kept apart by a space, so their words never run into one. */
function Run({ nodes }: { nodes: readonly HtmlNode[] }): JSX.Element {
  return (
    <>
      {nodes.map((n, i) => (
        <Fragment key={i}>
          {i > 0 && n.t === 'link' && nodes[i - 1]?.t === 'link' ? ' ' : null}
          <Block node={n} />
        </Fragment>
      ))}
    </>
  );
}

function Block({ node }: { node: HtmlNode }): JSX.Element | null {
  switch (node.t) {
    case 'text': return <>{node.v}</>;
    case 'break': return <br />;
    case 'heading':
      return node.level <= 3
        ? <h2 className={css.h2}><Run nodes={node.children} /></h2>
        : <h3 className={css.h3}><Run nodes={node.children} /></h3>;
    case 'para': return <p className={css.p}><Run nodes={node.children} /></p>;
    case 'block': return <div><Run nodes={node.children} /></div>;
    case 'quote': return <blockquote className={css.quote}><Run nodes={node.children} /></blockquote>;
    case 'pre': return <pre className={css.pre}>{node.text}</pre>;
    case 'code': return <code className={css.code}><Run nodes={node.children} /></code>;
    case 'mark':
      if (node.kind === 'strong') return <strong className={css.strong}><Run nodes={node.children} /></strong>;
      if (node.kind === 'strike') return <s><Run nodes={node.children} /></s>;
      if (node.kind === 'kbd') return <kbd className={css.code}><Run nodes={node.children} /></kbd>;
      if (node.kind === 'sub') return <sub><Run nodes={node.children} /></sub>;
      if (node.kind === 'sup') return <sup><Run nodes={node.children} /></sup>;
      /* No italics in SIMUX: emphasis is the register's accent. */
      return <span className={css.em}><Run nodes={node.children} /></span>;
    case 'link': return <span className={css.link}><Run nodes={node.children} /></span>;
    case 'image':
      return DATA_PICTURE.test(node.src)
        ? <img className={css.picture} src={node.src} alt={node.alt} />
        : node.alt.trim() === '' ? null : <span className={css.quiet}>{node.alt}</span>;
    case 'list': {
      const items = node.items.map((item, i) => <li key={i} className={css.li}><Run nodes={item} /></li>);
      return node.ordered
        ? <ol className={css.ol} start={node.start ?? undefined}>{items}</ol>
        : <ul className={css.ul}>{items}</ul>;
    }
    case 'table':
      return (
        <div className={css.table}>
          <table>
            <tbody>
              {node.rows.map((r, i) => (
                <tr key={i}>
                  {r.cells.map((c, j) => (c.header
                    ? <th key={j} style={c.align ? { textAlign: c.align } : undefined}><Run nodes={c.children} /></th>
                    : <td key={j} style={c.align ? { textAlign: c.align } : undefined}><Run nodes={c.children} /></td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'details':
      return (
        <details className={css.details}>
          <summary><Run nodes={node.summary} /></summary>
          <Run nodes={node.children} />
        </details>
      );
    case 'figure':
      return (
        <figure className={css.figure}>
          <Run nodes={node.children} />
          {node.caption !== null && <figcaption className={css.quiet}><Run nodes={node.caption} /></figcaption>}
        </figure>
      );
    case 'rule': return <hr className={css.rule} />;
    default: return null;
  }
}

/** THE READING VIEW: the page as SIMUX's own document, on the sheet's ground, at a reading measure, scrolling as one.
 *  While it is read, its shape stands still where it will stand; a page that cannot be read here says so, and says
 *  what the note says of it. */
export function PageReading({ row, handed }: { row: AnswerRowRead; handed: PageHanded }): JSX.Element {
  const read = usePageRead(handed);
  const said = useMemo(() => [rowAnswerHeadline(row)], [row]);
  /* THE KEYBOARD READS THE PAGE: the arrows, Space and Page Down scroll it from the moment it stands, and Escape still
   * reaches the sheet, which closes it (components/lanestage/LaneSheet keeps a key its body has already taken). */
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el === null || el.contains(document.activeElement)) return;
    const sheet = el.closest('[data-lane-sheet]');
    if (sheet !== null && sheet.contains(document.activeElement) && document.activeElement !== sheet) return;
    el.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} className={css.reading} data-page-reading={read.state} tabIndex={0} role="region" aria-label={handed.title}>
      <article className={css.page} aria-busy={read.state === 'reading'}>
        {read.state === 'reading' ? (
          <div className={css.wait} aria-label={READING_WORDS.reading}>
            <span className={`${css.bar} ${css.barTitle}`} />
            <span className={css.bar} />
            <span className={css.bar} />
            <span className={`${css.bar} ${css.barShort}`} />
          </div>
        ) : read.state === 'missed' ? (
          <>
            <h1 className={css.title}>{handed.title}</h1>
            <p className={css.lede}>{rowAnswerHeadline(row)}</p>
            {noteWordsOf(row, said) !== '' && <p className={css.p}>{noteWordsOf(row, said)}</p>}
            <p className={css.quiet} data-page-reading-missed="">{READING_WORDS.missed}</p>
          </>
        ) : (
          <>
            <h1 className={css.title}>{read.doc.title ?? handed.title}</h1>
            {read.doc.lede !== null && <p className={css.lede}><Run nodes={read.doc.lede} /></p>}
            <div className={css.flow}>
              {read.doc.body.map((n, i) => <Block key={i} node={n} />)}
            </div>
          </>
        )}
      </article>
    </div>
  );
}
