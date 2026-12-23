import { useEffect, useMemo, useState } from 'react';
import { reportFailure } from '../../lib/alert';
import { savedSentence } from '../../lib/actWords';
import { savedNameOf, sayFileSaved } from '../../lib/savedLine';
import { copyVisibleSelectionOrText } from '../../lib/clipboard';
import { downloadToMac } from '../../lib/doc';
import { openDocumentOutside, openExternal } from '../../lib/reveal';
import type { DocumentViewerTab, LinkModifiers, ViewerTab } from '../../lib/chatWorkspace';
import { parseUnifiedDiff, type DiffLineKind } from '../../lib/chatDiff';
import { useTip } from '../../lib/tips';
import HtmlPage from '../html/HtmlPage';
import { DOOR } from '../pane/door';
import { pageTitle } from '../../lib/htmlPage';
import MarkdownBody from './Markdown';
import MediaLightbox from '../media/MediaLightbox';
import MediaTile from '../media/MediaTile';
import type { MediaItem } from '../../lib/media';
import { fileCardTag } from '../../lib/fileCard';
import type { Project, ReadableLocation } from '../../types/estate';
import css from './ChatViewer.module.css';

interface Props {
  project?: Project;
  tabs: ViewerTab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onOpenFile: (path: string) => void | Promise<void>;
  onOpenLink: (href: string, modifiers?: LinkModifiers) => void;
  onBrowserNavigated?: (id: string) => void;
}



function DownloadDoor({
  location,
  bar = false,
}: { location: Extract<ReadableLocation, { kind: 'remote' }>; bar?: boolean }): JSX.Element {
  const tip = useTip();
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [savedAs, setSavedAs] = useState('');
  useEffect(() => setState('idle'), [location.host, location.path]);
  return (
    <button
      type="button"
      {...(bar ? { className: DOOR } : {})}
      data-viewer-download=""
      data-tip={tip(state === 'working'
        ? 'Downloading this file to your Mac\'s Downloads folder'
        : state === 'done'
          ? savedSentence(savedNameOf(savedAs))
          : 'Download this file to your Mac\'s Downloads folder')}
      disabled={state === 'working'}
      onClick={(event) => {
        event.stopPropagation();
        setState('working');
        void downloadToMac(location).then((result) => {
          if (result.ok) {
            setSavedAs(result.dest);
            setState('done');
            sayFileSaved(result.dest);
            return;
          }
          setState('idle');
          reportFailure('Could not download that file.', result.detail);
        });
      }}
    >
      {state === 'working' ? 'DOWNLOADING' : state === 'done' ? 'SAVED' : 'DOWNLOAD'}
    </button>
  );
}

/** One viewer tab as one media item. The tab's title is the caption because
 *  it is the file's own name, which is the only words this surface has; a
 *  round of creative arrives with a sentence and passes it here instead. No
 *  width or height: a chat attachment carries no sidecar, so the tile holds
 *  its reserve rather than pretending to know (rule seven). */
function imageItem(tab: Extract<ViewerTab, { kind: 'image' }>): MediaItem {
  return { id: tab.id, alt: tab.title, src: tab.src, error: tab.error };
}

/**
 * THE CHAT VIEWER'S PICTURE, DRAWN BY THE ONE TILE AND OPENED BY THE ONE
 * LIGHTBOX (studio brief, rule two).
 *
 * This tab used to hold a two state toggle of its own, fit and actual size, on
 * one click. That toggle is the seed the lightbox's space key grew from, and
 * it is gone from here rather than kept beside it: two zoom implementations
 * over one picture is exactly the drift rule two exists to stop.
 *
 * THE SET THE ARROWS MOVE THROUGH is the pictures open in THIS viewer, which
 * is the context this tab was opened in (rule three). A pane of the detached
 * workspace holds one reading and passes none, so its set is this picture
 * alone and the lightbox draws no counter. Neither can reach a picture the
 * operator did not already have open.
 *
 * NO VERDICT HANDLER, and that is a statement rather than an omission. Nothing
 * in a chat thread is being judged, so P, F, N and R do nothing at all here,
 * and F keeps its other job: it fills the window.
 */
function ImageTab({ tab, siblings }: {
  tab: Extract<ViewerTab, { kind: 'image' }>;
  siblings?: Extract<ViewerTab, { kind: 'image' }>[];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const set = useMemo(
    () => (siblings && siblings.length > 0 ? siblings : [tab]).map(imageItem),
    [siblings, tab],
  );
  /* A tab that is somehow not in its own set opens at the front rather than
   * nowhere: findIndex answers -1 and an index of -1 draws nothing. */
  const at = Math.max(0, set.findIndex((item) => item.id === tab.id));
  if (tab.error) return <MissingArtifact label={tab.title} detail={tab.error} />;
  if (!tab.src) return <div className={css.plainState}>Loading image</div>;
  return (
    <div className={css.imageFrame} data-viewer-image="">
      <MediaTile
        item={imageItem(tab)}
        frame="fill"
        surface="chat-viewer"
        onOpen={() => setOpen(true)}
      />
      {open && (
        <MediaLightbox
          items={set}
          index={at}
          surface="chat-viewer"
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** The one drawing for a file DMUX hands to the Mac: the kind word, the
 *  file's name, the sentence that says why, and the opener door. PDF and the
 *  unknown kinds share it so the two cannot drift; each keeps its own words
 *  and its own data hook. */
function SystemOpenState({ tab, hook, kindWord, sentence, doorWord, openingWord, openedWord }: {
  tab: Extract<ViewerTab, { kind: 'opener' | 'pdf' }>;
  hook: 'data-viewer-pdf' | 'data-viewer-opener';
  kindWord: string;
  sentence: string;
  doorWord: string;
  openingWord: string;
  openedWord: string;
}): JSX.Element {
  const [status, setStatus] = useState<string | null>(tab.status ?? null);
  if (tab.error) return <MissingArtifact label={tab.title} detail={tab.error} />;
  const remote = tab.host !== undefined;
  const open = (): void => {
    setStatus(openingWord);
    void openExternal(tab.path)
      .then(() => setStatus(openedWord))
      .catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
  };
  return (
    <div className={css.pdfState} {...{ [hook]: '' }}>
      <span className={css.kind}>{kindWord}</span>
      <h2>{tab.title}</h2>
      <p>{remote ? 'Download this file to the Mac.' : sentence}</p>
      {remote && tab.host !== undefined
        ? <DownloadDoor location={{ kind: 'remote', path: tab.path, host: tab.host }} />
        : <button type="button" onClick={open}>{doorWord}</button>}
      {!remote && status && <span className={css.pdfStatus}>{status}</span>}
    </div>
  );
}



function HtmlTab({ tab, onOpenFile, onClose }: {
  tab: Extract<ViewerTab, { kind: 'html' }>;
  onOpenFile: (path: string) => void | Promise<void>;
  

  onClose?: () => void;
}): JSX.Element {
  /* MEASURED ON A LARGE TAB: the prepared page parsed once, while this title
   * parsed again on every viewer render. The body is the title's whole input,
   * so it is the exact memo key and no prepared-page ownership crosses the two
   * surfaces. */
  const title = useMemo(
    () => (tab.body === undefined ? null : pageTitle(tab.body)),
    [tab.body],
  );
  /* THE REFUSAL IS THE VIEWER'S OWN, and it names the PATH rather than the
   * file: an html tab is titled by its file name, and "no such file" over
   * `day31.html` does not say which outputs folder was asked. */
  if (tab.error) return <MissingArtifact label={tab.path ?? tab.title} detail={tab.error} />;
  if (tab.body === undefined) return <div className={css.plainState}>Loading page</div>;
  return (
    <HtmlPage
      /* THE DOCUMENT NAMES ITSELF, exactly as it does in the doc pane's bar:
       * the page's own `<title>`, then the file's name, and never the raw path
       * a card happened to be labelled with. */
      name={title ?? pathName(tab.path ?? tab.title)}
      body={tab.body}
      {...(tab.path !== undefined ? {
        location: tab.host === undefined
          ? { kind: 'local' as const, path: tab.path }
          : { kind: 'remote' as const, host: tab.host, path: tab.path },
      } : {})}
      {...(tab.path ? { onReload: () => onOpenFile(tab.path!) } : {})}
      /* THE OPENER IS THE ONE THE APP ALREADY HAS: macOS hands the file to
       * whatever owns .html, which on his Mac is Chrome. It is drawn for a
       * file and refused with its reason for a document on a lane host,
       * exactly as the doc pane's own OPEN OUTSIDE is. */
      {...(tab.path && tab.host === undefined
        ? {
          onOpenOutside: () => openDocumentOutside(tab.path!),
        }
        : {})}
      {...(tab.path && tab.host !== undefined
        ? { tail: <DownloadDoor bar location={{ kind: 'remote', path: tab.path, host: tab.host }} /> }
        : {})}
      {...(onClose ? { onClose } : {})}
    />
  );
}

function PdfTab({ tab }: { tab: Extract<ViewerTab, { kind: 'pdf' }> }): JSX.Element {
  return (
    <SystemOpenState
      tab={tab}
      hook="data-viewer-pdf"
      kindWord="PDF"
      sentence="SIMUX does not embed a PDF renderer. This file opens in Preview."
      doorWord="OPEN IN PREVIEW"
      openingWord="Opening in Preview"
      openedWord="Opened in Preview"
    />
  );
}

/** A file DMUX has no reader for. The sentence is the tab's own `reason`,
 *  written where the route was decided, so the viewer never invents a second
 *  explanation for the same refusal. */
function OpenerTab({ tab }: { tab: Extract<ViewerTab, { kind: 'opener' }> }): JSX.Element {
  return (
    <SystemOpenState
      tab={tab}
      hook="data-viewer-opener"
      kindWord={fileCardTag(tab.path)}
      sentence={tab.reason}
      doorWord="OPEN ON THE MAC"
      openingWord="Opening on the Mac"
      openedWord="Opened on the Mac"
    />
  );
}



function MarkdownTab({ tab, onOpenFile, onOpenLink }: {
  tab: DocumentViewerTab;
  onOpenFile: (path: string) => void | Promise<void>;
  onOpenLink: (href: string, modifiers?: LinkModifiers) => void;
}): JSX.Element {
  const [raw, setRaw] = useState(false);
  /* A different document starts on its rendered face. The viewer reuses this
   * component across tab switches, so a RAW left standing would carry one
   * file's choice onto the next file's reading. */
  useEffect(() => { setRaw(false); }, [tab.id]);
  if (tab.error) return <MissingArtifact label={tab.title} detail={tab.error} />;
  if (tab.body === undefined) return <div className={css.plainState}>Loading document</div>;
  return (
    <article className={css.markdown} data-viewer-markdown="" data-markdown-face={raw ? 'raw' : 'rendered'}>
      <button
        type="button"
        className={css.rawDoor}
        data-viewer-raw=""
        aria-pressed={raw}
        onClick={() => setRaw((held) => !held)}
      >
        {raw ? 'RENDERED' : 'RAW'}
      </button>
      {raw
        ? <pre className={css.rawBody} data-viewer-raw-body="">{tab.body}</pre>
        : (
          <MarkdownBody
            text={tab.body}
            mode="final"
            onOpenFile={onOpenFile}
            onOpenLink={onOpenLink}
          />
        )}
    </article>
  );
}

/** A file's own name, for a bar that must not read as a path. */
function pathName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function missingArtifactDetail(detail: string): string {
  const words = detail.toLowerCase();
  if (/permission|denied|not allowed|eacces/.test(words)) {
    return 'This workspace cannot read the file.';
  }
  if (/not found|no such file|enoent/.test(words)) {
    return 'The file is no longer available.';
  }
  if (/timeout|host|connect|network/.test(words)) {
    return 'The file host could not be reached.';
  }
  return 'The file could not be read from this workspace.';
}

function MissingArtifact({ label, detail }: { label: string; detail: string }): JSX.Element {
  return (
    <div className={css.plainState} data-viewer-missing="" role="status">
      <span className={css.kind}>This artifact is unavailable.</span>
      <strong>{label}</strong>
      <span data-viewer-missing-detail="">{missingArtifactDetail(detail)}</span>
    </div>
  );
}

const DIFF_LINE_LABEL: Record<DiffLineKind, string> = {
  header: 'File header',
  hunk: 'Changed range',
  added: 'Added line',
  removed: 'Removed line',
  context: 'Unchanged line',
};

function DiffTab({ tab }: { tab: Extract<ViewerTab, { kind: 'diff' }> }): JSX.Element {
  if (tab.error) return <MissingArtifact label={tab.title} detail={tab.error} />;
  if (tab.body === undefined) return <div className={css.plainState}>Loading diff</div>;
  const lines = parseUnifiedDiff(tab.body);
  if (lines.length === 0) {
    return <div className={css.plainState} data-viewer-diff="">No changes in this diff</div>;
  }
  return (
    <div className={css.diff} data-viewer-diff="" role="table" aria-label={tab.title}>
      {lines.map((line, index) => (
        <div
          className={`${css.diffLine} ${css[`diff_${line.kind}`]}`}
          data-diff-line={line.kind}
          role="row"
          aria-label={`${DIFF_LINE_LABEL[line.kind]}: ${line.text}`}
          key={`${index}:${line.text}`}
        >
          <span className={css.diffNumber} role="cell">{line.oldLine ?? ''}</span>
          <span className={css.diffNumber} role="cell">{line.newLine ?? ''}</span>
          <code role="cell">{line.text || ' '}</code>
        </div>
      ))}
    </div>
  );
}

/**
 * THE SOURCE A VIEWER TAB IS HOLDING, and null when it is holding none.
 *
 * A document opened out of a chat thread is the same document a doc pane
 * shows, so it hands over the same thing: the file's own text. The tab already
 * has it - `body` is what the markdown, file and diff readers below draw from -
 * so COPY reads what is on screen and never asks the disk a second question,
 * which is the rule `DocLoad` writes down for the other surface.
 *
 * The three that answer null answer it for their own reason. A browser tab is
 * a live page and not a file at all. An image and a PDF are bytes DMUX either
 * draws or hands to Preview, and neither is text anybody can paste into a
 * window. A tab still loading, or one whose read failed, has no source to give
 * yet, and drawing COPY over that would offer the operator an empty pasteboard
 * or the word `undefined`.
 */
function tabSource(tab: ViewerTab | undefined): string | null {
  if (!tab || tab.kind === 'image' || tab.kind === 'pdf' || tab.kind === 'opener') return null;
  /* AN HTML DOCUMENT CARRIES ITS OWN COPY, on the slim bar it shares with the
   * doc pane (`components/html/HtmlPage`). Answering here as well would draw
   * two copy controls over one document, one of them on a strip that belongs
   * to four other tabs. The bytes are the same bytes either way: the file's
   * own markup, never the rendered page. */
  if (tab.kind === 'html') return null;
  if (tab.error) return null;
  return typeof tab.body === 'string' ? tab.body : null;
}



function CopyTab({ text }: { text: string }): JSX.Element {
  const tip = useTip();
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied'>('idle');
  useEffect(() => {
    if (copy !== 'copied') return undefined;
    const id = window.setTimeout(() => setCopy('idle'), 1600);
    return () => window.clearTimeout(id);
  }, [copy]);
  /* A second document starts clean. The viewer keeps one strip for every tab,
   * so switching tabs and reloading a tab both land here, and COPIED left
   * standing would be a receipt for whatever was on screen before. */
  useEffect(() => { setCopy('idle'); }, [text]);
  return (
    <button
      type="button"
      className={css.copy}
      data-viewer-copy=""
      data-tip={tip('Copy this whole document, as it is written in the file')}
      disabled={copy === 'copying'}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        /* The click stops here for the reason the doc pane's COPY stops it:
         * this strip sits inside a chat workspace that acts on presses of its
         * own, and a copy control has to be pressable without also being
         * something else. */
        event.stopPropagation();
        setCopy('copying');
        copyVisibleSelectionOrText(text, document).then(
          () => setCopy('copied'),
          (error) => {
            setCopy('idle');
            reportFailure(
              'Could not copy that document.',
              error instanceof Error ? error.message : String(error),
            );
          },
        );
      }}
    >
      {copy === 'copying' ? 'COPYING' : copy === 'copied' ? 'COPIED' : 'COPY'}
    </button>
  );
}



function ViewerNote({ text }: { text: string }): JSX.Element {
  return (
    <span className={`mono ${css.note}`} data-viewer-note="" role="status">{text}</span>
  );
}

/** The same sentence for a pane of the detached workspace, drawn in the pane's
 *  own bar beside COPY. Null on the ordinary reading. */
export function ViewerPaneNote({ tab }: { tab: ViewerTab }): JSX.Element | null {
  return tab.note ? <ViewerNote text={tab.note} /> : null;
}

function ActiveTab({
  tab, images, onOpenFile, onOpenLink, onClosePage,
}: {
  tab: ViewerTab;
  /** THE PICTURES OPEN BESIDE THIS ONE, which is the set the lightbox's arrow
   *  keys move through and the whole of what it can reach (rule three). A
   *  surface that holds one reading passes none, and the set is the picture
   *  itself. */
  images?: Extract<ViewerTab, { kind: 'image' }>[];
  onOpenFile: (path: string) => void | Promise<void>;
  onOpenLink: (href: string, modifiers?: LinkModifiers) => void;
  /** Put a lone page away from its own bar. See `HtmlTab.onClose`. */
  onClosePage?: () => void;
}): JSX.Element {
  switch (tab.kind) {
    case 'diff':
      return <DiffTab tab={tab} />;
    case 'html':
      /* KEYED ON THE TAB. The document holds a state of its own (EXPAND), and
       * a key is what makes changing the tab a new component rather than the
       * same one holding the last page's decisions. */
      return (
        <HtmlTab
          key={tab.id}
          tab={tab}
          onOpenFile={onOpenFile}
          {...(onClosePage ? { onClose: onClosePage } : {})}
        />
      );
    case 'image':
      /* KEYED ON THE TAB, for the reason the html tab is: this reading holds
       * an open lightbox of its own, and a key is what makes changing the tab
       * a new component rather than the same one holding the last picture's
       * decisions. */
      return <ImageTab key={tab.id} tab={tab} {...(images ? { siblings: images } : {})} />;
    case 'pdf':
      return <PdfTab tab={tab} />;
    case 'opener':
      return <OpenerTab tab={tab} />;
    case 'markdown':
      return <MarkdownTab tab={tab} onOpenFile={onOpenFile} onOpenLink={onOpenLink} />;
    case 'file':
      if (tab.error) return <MissingArtifact label={tab.title} detail={tab.error} />;
      return (
        <pre className={css.file} data-viewer-file="" data-viewer-language={tab.language}>
          {tab.body ?? 'Loading document'}
        </pre>
      );
  }
}



export function ViewerPaneBody({
  tab, onOpenFile, onOpenLink,
}: {
  project?: Project;
  tab: ViewerTab;
  onOpenFile: (path: string) => void | Promise<void>;
  onOpenLink: (href: string, modifiers?: LinkModifiers) => void;
  onBrowserNavigated?: (id: string) => void;
}): JSX.Element {
  return (
    <div className={css.body} data-viewer-body={tab.kind} data-viewer-pane={tab.id}>
      <ActiveTab
        tab={tab}
        onOpenFile={onOpenFile}
        onOpenLink={onOpenLink}
      />
    </div>
  );
}

/** COPY for a pane, drawn in the pane's own bar. Null where the tab is
 *  holding no text anybody could paste, which is the same judgment the strip
 *  makes: a live page, an image, a PDF, and a read that has not landed. */
export function ViewerPaneCopy({ tab }: { tab: ViewerTab }): JSX.Element | null {
  const source = tabSource(tab);
  return source === null ? null : <CopyTab text={source} />;
}

export default function ChatViewer({
  tabs, activeId, onActivate, onClose, onOpenFile, onOpenLink,
}: Props): JSX.Element {
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0];
  /* What COPY would hand over for the tab being read now. */
  const source = tabSource(active);
  /* THE CONTEXT A PICTURE IS OPENED IN: the pictures open in this viewer, and
   * nothing wider. It is what the lightbox's arrow keys move through, and it
   * is computed here rather than inside the reading because the strip is the
   * only thing that knows what else is open. */
  const images = useMemo(
    () => tabs.filter(
      (tab): tab is Extract<ViewerTab, { kind: 'image' }> => tab.kind === 'image',
    ),
    [tabs],
  );
  

  /* A LIVE PAGE IS A LONE PAGE TOO. It carries the same one row with the same
   * close mark on it, so a strip over it would be the second row Cowork's
   * frame does not have. It has no refusal field and no note of its own: what
   * a site did with the request is the frame's to say, not the strip's. */
  const solePage = tabs.length === 1
    && active?.kind === 'html' && !active.error && !active.note;
  return (
    <section className={css.viewer} data-chat-viewer="" data-chat-split="" aria-label="Chat viewer">
      {/* COPY sits BESIDE the tablist and not inside it. A tablist's children
          are tabs, and a control that is not one would be counted as a tab by
          anything walking that role, the operator's screen reader first. It is
          pinned while the tabs scroll, so it does not slide out of reach the
          moment a fourth thing is open. */}
      {!solePage && (
        <div className={css.strip}>
          <div className={css.tabs} role="tablist" aria-label="Open things">
            {tabs.map((tab) => (
              <div key={tab.id} className={`${css.tab} ${tab.id === active?.id ? css.tabActive : ''}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab.id === active?.id}
                  data-viewer-tab={tab.kind}
                  onClick={() => onActivate(tab.id)}
                >
                  <span className={css.tabKind}>{tab.kind}</span>
                  <span className={css.tabTitle}>{tab.title}</span>
                </button>
                <button
                  type="button"
                  className={css.tabClose}
                  aria-label={`Close ${tab.title}`}
                  data-viewer-close={tab.id}
                  onClick={() => onClose(tab.id)}
                >
                  x
                </button>
              </div>
            ))}
          </div>
          {active?.note && <ViewerNote text={active.note} />}
          {source !== null && <CopyTab text={source} />}
        </div>
      )}
      <div className={css.body} data-viewer-body={active?.kind}>
        {active ? (
          <ActiveTab
            tab={active}
            images={images}
            onOpenFile={onOpenFile}
            onOpenLink={onOpenLink}
            {...(solePage ? { onClosePage: () => onClose(active.id) } : {})}
          />
        ) : null}
      </div>
    </section>
  );
}
