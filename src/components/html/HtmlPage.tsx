


import {
  useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { explainLivePageDownloads } from '../../lib/webLink';
import { reportFailure } from '../../lib/alert';
import { copyVisibleSelectionOrText } from '../../lib/clipboard';
import {
  framedPage, frameSandbox, holdExpandedPage, liveDoorFrameSrc, liveFrameSandbox, mediaDoorWord, pageAssetResolver,
  pageMediaItems, preparePage, readingPage, SCRIPTS_SEALED,
} from '../../lib/htmlPage';
import MediaLightbox from '../media/MediaLightbox';
import { useTip } from '../../lib/tips';
import { documentKey, type ReadableLocation } from '../../types/estate';
import css from './HtmlPage.module.css';
import { DOOR, DOOR_MARK } from '../pane/door';
import {
  DocMenu, copyItem, useCopyState, type DocMenuItem,
} from '../pane/DocMenu';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { findLivePage } from '../../lib/livePage';
import { healedAddress, mediaAddress, mediaDoorEpoch, mediaDoorReading, type DoorFetch } from '../../lib/mediaDoor';
import { weighPage } from '../../lib/pageWeight';
import { HeavyPageLine } from '../media/HeavyPage';
import { docPlaceKey, docPlaceSaver, readDocPlace } from '../../lib/docPlace';
import PageExtrasRow from './PageExtrasRow';
import { hasPageExtras, readPageExtras, type PageExtras } from '../../lib/pageExtras';
import { pageRunsNoScript } from '../../lib/frameKeys';
import { useDocPlaceScope, useFramePlace } from '../../lib/framePlace';
import { KeptFrame, quietPage, textHash } from '../../lib/keptFrame';
import { PageLoadingLine } from './PageLoadingLine';

export interface HtmlPageProps {
  /** What the bar calls this document: its own `<title>` when it has one, its
   *  file name otherwise. Decided by the surface, which knows both.
   *
   *  `name` AND NOT `title`, and tests/tips.test.tsx is why: the HTML tooltip
   *  attribute is banned outright in this tree, the engine's own box reads it
   *  and places itself where the tip layer cannot, and the ban is a text sweep
   *  over every .tsx file rather than a rendered check. A prop spelled `title`
   *  reads as that attribute to the sweep wherever it is passed. */
  name: string;
  /** The file's bytes, decoded. What COPY hands over, and the document the
   *  frame navigates to whenever nothing beside the file needed resolving.
   *  Absent for a live page, which has an address instead. */
  body?: string;
  /** The file and its filesystem. Absent for a page a seat delivered inline,
   *  which has no file and therefore no opener and no reload. */
  location?: ReadableLocation;
  /** The kind word beside the title. */
  kindWord?: string;
  /** Read the file again. No door where there is nothing to re-read. */
  onReload?: () => void | Promise<void>;
  /** Hand the file to the app the Mac uses for it. */
  onOpenOutside?: () => void | Promise<void | { application?: string }>;
  /** Put this document away. Passed only where this bar is the surface's ONLY
   *  row, which is the whole condition: a surface that keeps a strip or a pane
   *  bar of its own already draws a close, and two closes over one document
   *  is the thing Cowork's single row does not do. */
  onClose?: () => void;
  /** The document's other face, when the surface has one. The doc pane's
   *  reader view is the only one; the chat has no second reading of a page and
   *  so draws no face door at all. */
  reader?: ReactNode;
  /** The surface's own bar doors, drawn last: the chat viewer's DOWNLOAD, or
   *  the doc pane's close mark. */
  tail?: ReactNode;
  /** THE MENU BAR, when set: the doc pane's. See `HtmlPageMenu`. */
  menu?: HtmlPageMenu;
  /** THE PAGE ON THE LANE'S STAGE (the side card beside the chat). Left out, the page is the page it has always been.
   *  Given, it is on the stage: no bar of its own, no way to fill the window, no close of its own, the frame filling
   *  the whole box it is handed, and its doors (Copy and one menu) portalled into this element, which is the card's
   *  head. Null while the card's head is still mounting: the page draws no doors until the element arrives. */
  stageDoors?: HTMLElement | null;
  /** A handed document: keep even a sealed file's place without running its scripts. */
  reading?: boolean;
}



export interface HtmlPageMenu {
  /** Drawn at the left end instead of the code mark: the doc pane's back arrow. */
  lead?: ReactNode;
  /** Rows before the page's own: OPEN IN TAB, or PIN and UNPIN in a document tab. */
  first?: DocMenuItem[];
  /** Rows after the page's own: DOWNLOAD, and the pane's own MENU. */
  last?: DocMenuItem[];
}

/** The code mark Cowork's bar leads with, drawn rather than typed: a glyph
 *  character is text to the contrast audit and carries no reading. */
function CodeMark(): JSX.Element {
  return (
    <span className={css.mark} aria-hidden="true">
      <span />
      <span />
    </span>
  );
}

/** THE COPY WRITE: what he selected on the page when he selected something,
 *  and the file's own characters when he did not. */
const copyPage = (text: string): Promise<void> => copyVisibleSelectionOrText(text, document);

/**
 * COPY: the whole document, as its author wrote it.
 *
 * The same control, the same word and the same 1.6 seconds as the doc pane's
 * bar and the chat viewer's strip, because those are the two bars this one
 * replaces. What lands on the pasteboard is the SOURCE and never the rewritten
 * document the frame is showing: the resolving in `preparePage` is this
 * window's reading of the file, never an edit to it. The state is
 * `pane/DocMenu.useCopyState`, which the menu bar's COPY row reads too.
 */
function CopyPage({ state }: { state: ReturnType<typeof useCopyState> }): JSX.Element {
  const tip = useTip();
  return (
    <button
      type="button"
      className={DOOR}
      data-html-copy=""
      data-doc-copy=""
      data-viewer-copy=""
      data-tip={tip('Copy this whole document, as it is written in the file')}
      disabled={state.word === 'COPYING'}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        /* Every control on this bar keeps its click to itself. The bar sits
         * inside surfaces that act on presses of their own, and a copy control
         * has to be pressable without also being something else. */
        event.stopPropagation();
        state.copy();
      }}
    >
      {state.word}
    </button>
  );
}

/** The stage's Copy key says the pane's three words in sentence case, in the card head's own type. */
const STAGE_COPY_WORDS: Record<ReturnType<typeof useCopyState>['word'], string> = {
  COPY: 'Copy', COPYING: 'Copying', COPIED: 'Copied',
};



function StageCopy({ state }: { state: ReturnType<typeof useCopyState> }): JSX.Element {
  const tip = useTip();
  return (
    <button
      type="button"
      className={css.stageCopy}
      data-html-copy=""
      data-doc-copy=""
      data-viewer-copy=""
      data-lane-stage-door="copy"
      data-tip={tip('Copy this whole document, as it is written in the file')}
      disabled={state.word === 'COPYING'}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        state.copy();
      }}
    >
      {STAGE_COPY_WORDS[state.word]}
    </button>
  );
}



type ServedPage = { address: string; extras?: PageExtras; scriptless?: true } | { heavy: number; told?: 'operations' };

/** What the read of a served page found: its row's text, and whether its own policy runs no script (lib/frameKeys). */
type ServedRead = { extras: PageExtras | null; scriptless: boolean };



const servedAt = new Map<string, ServedPage>();

/** The longest a page's frame waits for its row's text: a slow read costs that open its row, never a slow page. */
const PAGE_TEXT_WAIT_MS = 1_500;

/** The row's text for a served page, read from its `/m` address with the door fetch pattern (lib/pageWeight): one GET,
 *  bounded by PAGE_TEXT_WAIT_MS both by an abort and by a hard race, so a fetch that ignores its signal still lets
 *  the frame mount. `done` settles to null for no row: a failure, a timeout, an abort or a page with nothing to offer. */
function readServedExtras(address: string): { done: Promise<ServedRead | null>; abort: () => void } {
  const fetcher = (() => {
    const found = (globalThis as { fetch?: DoorFetch }).fetch;
    return typeof found === 'function' ? found.bind(globalThis) : null;
  })();
  if (fetcher === null) return { done: Promise.resolve(null), abort: () => undefined };
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settle: (value: null) => void = () => undefined;
  const bound = new Promise<null>((resolve) => {
    settle = resolve;
    timer = setTimeout(() => { control?.abort(); resolve(null); }, PAGE_TEXT_WAIT_MS);
  });
  const read = (async (): Promise<ServedRead | null> => {
    try {
      const answer = await fetcher(address, { cache: 'no-store', ...(control === null ? {} : { signal: control.signal }) });
      if (!answer.ok) return null;
      const text = await answer.text();
      const extras = readPageExtras(text, new URL(address).origin);
      return { extras: hasPageExtras(extras) ? extras : null, scriptless: pageRunsNoScript(text) };
    } catch {
      return null;
    }
  })();
  const done = Promise.race([read, bound]).finally(() => { if (timer !== null) clearTimeout(timer); });
  return { done, abort: () => { control?.abort(); settle(null); } };
}

function useServedPage(location: ReadableLocation | undefined, body: string | undefined): ServedPage | null {
  const path = location?.kind === 'remote' && location.host === '' && /\.html?$/i.test(location.path) ? location.path : null;
  const [served, setServed] = useState<{ path: string; page: ServedPage } | null>(() => {
    const held = path === null ? undefined : servedAt.get(path);
    return path === null || held === undefined ? null : { path, page: held };
  });
  useEffect(() => {
    if (path === null) {
      setServed(null);
      return undefined;
    }
    let live = true;
    void mediaDoorReading()
      .then((origin) => (origin === null ? null : findLivePage(path, origin).then(async (found): Promise<ServedPage | null> => {
        if (found === null) return null;
        /* A PAGE ALREADY READ IS NOT READ AGAIN (the lead's L1: one 129 KB page fetched five times in twenty seconds): the
         * door's answer is one small ask, and when it names the address this window already weighed and read, that
         * answer stands; the page's bytes and its weight are not fetched a second time. */
        const address = healedAddress(mediaAddress(origin, 'm', found.sha), mediaDoorEpoch());
        const held = servedAt.get(path);
        if (held !== undefined && 'address' in held && address !== null && held.address === address) return held;
        /* THE ROW'S TEXT is read beside the weight, in the same chain, so the frame and its row mount together (ask 0860c3).
         * A heavy page aborts the read. The read is bounded and settles to null on any failure, so it never holds the frame. */
        const reading = address === null ? null : readServedExtras(address);
        const weight = await weighPage(origin, found.sha);
        if (weight.state === 'heavy') {
          reading?.abort();
          return weight.told === undefined ? { heavy: weight.bytes } : { heavy: weight.bytes, told: weight.told };
        }
        if (address === null) return null;
        const read = reading === null ? null : await reading.done;
        const extras = read?.extras ?? null;
        /* A PAGE WHOSE OWN POLICY RUNS NO SCRIPT hands the keyboard back like a sealed one (lib/frameKeys
         * `pageRunsNoScript`), so his Escape after a click in it still comes home. */
        return { address, ...(extras === null ? {} : { extras }), ...(read?.scriptless === true ? { scriptless: true as const } : {}) };
      })))
      .then((page) => {
        if (page === null) servedAt.delete(path);
        else servedAt.set(path, page);
        if (live) setServed(page === null ? null : { path, page });
      }, () => {
        if (live) setServed(null);
      });
    return () => { live = false; };
  }, [path, body]);
  return served !== null && served.path === path ? served.page : null;
}

/** THE PAGE'S FRAME: from the door's address with its scripts running when the door serves it, one line in its place
 *  when the door serves it and it is too heavy to open, else sealed. */
/**
 * THE ROW'S TEXT. A served page's arrives on the served value itself (`useServedPage` reads it beside the page's weight,
 * so the frame and its row mount together and a reopen has it in its first frame); a sealed page's is the `body` it
 * already has, read in the same render.
 */
function usePageExtras(served: ServedPage | null, body: string | undefined): { extras: PageExtras | null; canSave: boolean } {
  const sealed = useMemo(() => {
    if (served !== null || body === undefined) return null;
    const extras = readPageExtras(body);
    return hasPageExtras(extras) ? extras : null;
  }, [served, body]);
  if (served !== null && 'address' in served) return { extras: served.extras ?? null, canSave: true };
  return { extras: sealed, canSave: false };
}

function PageFrame({ name, page, doc, served, placeKey, reading, keep }: {
  name: string;
  /** Which page this is (its path): what settles on screen is this page, so another page here opens with its own line. */
  page: string;
  doc: string;
  served: ServedPage | null;
  /** The key his place in the page is kept by (lib/docPlace), or null when this surface keeps none. */
  placeKey: string | null;
  reading?: boolean;
  /** ON THE STAGE: the frame is kept loaded (lib/keptFrame) while its note is open or kept, whatever covers it: the
   *  terminal, another lane, HQ, another project. The same frame, not read again (the audit's F2 and F19). */
  keep?: boolean;
}): JSX.Element {
  

  const address = served !== null && 'address' in served ? served.address : null;
  const placed = useFramePlace(placeKey, address);
  const [arrived, setArrived] = useState<string | null>(null);
  /* ONCE A PAGE HAS SETTLED ON SCREEN, NOTHING PUTS A LOADING LINE BACK WITHOUT A PRESS (the polish check of 18 Nov 2026:
   * a door that said yes after 1.5 s swapped the settled read only page for the door's frame about 3 s in, and "Opening
   * <its name>" stood again until that frame loaded, with no press). The line is for a page not yet on screen: a sealed
   * page drawn, or a door frame arrived, settles it for the life of this frame, and a later swap (a late door answer, new
   * bytes from a read) draws in place with no line. A press that puts the note up again mounts a new frame, which says
   * Opening as it should, and so does another page drawn here: what settles is this page, by its path. */
  const [settledPage, setSettledPage] = useState<string | null>(null);
  const settled = settledPage === page;
  const sealedShown = served === null && doc !== '';
  useEffect(() => {
    if (!settled && (sealedShown || (address !== null && arrived === address))) setSettledPage(page);
  }, [settled, sealedShown, address, arrived, page]);
  const sealedCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => { sealedCleanup.current?.(); }, [placeKey, address]);
  /* A frame loaded fresh stands at his saved place; a frame taken back kept is already at it, so only its listener is hung. */
  const sealedLoaded = (frame: HTMLIFrameElement, restore: boolean): void => {
    sealedCleanup.current?.();
    sealedCleanup.current = null;
    if (!reading || placeKey === null || frame.contentWindow === null) return;
    const win = frame.contentWindow;
    if (restore) {
      const saved = readDocPlace(placeKey);
      if (saved !== null) win.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
    }
    const saver = docPlaceSaver(placeKey);
    const keepPlace = (): void => { saver.push({ x: win.scrollX, y: win.scrollY }); };
    win.addEventListener('scroll', keepPlace, { passive: true });
    sealedCleanup.current = () => { win.removeEventListener('scroll', keepPlace); saver.flush(); };
  };
  if (served !== null && 'heavy' in served) return <HeavyPageLine bytes={served.heavy} told={served.told} place="flow" />;
  if (served !== null) {
    const door = served.address;
    const wait = placeKey !== null && arrived !== door && readDocPlace(placeKey) !== null;
    return (
      <>
        {keep === true && !settled && arrived !== door && <PageLoadingLine words={`Opening ${name}`} overlay />}
        <KeptFrame
          key={door}
          keepKey={keep === true ? `door\n${door}\n${placeKey ?? ''}` : null}
          quiet={quietPage(doc)}
          frameRef={placed.ref(door)}
          style={wait ? { visibility: 'hidden' } : undefined}
          onLoad={(frame) => {
            explainLivePageDownloads(frame);
            placed.arrive(door, () => { setArrived(door); });
          }}
          onKept={(frame) => {
            explainLivePageDownloads(frame);
            placed.settle(door);
            setArrived(door);
          }}
          className={css.frame}
          attrs={{
            'data-html-frame': '',
            'data-html-sandbox': 'scripts',
            'data-html-served': 'door',
            'data-frame-scriptless': 'address' in served && served.scriptless === true ? '' : undefined,
          }}
          label={name}
          sandbox={liveFrameSandbox(false)}
          referrerPolicy="no-referrer"
          src={liveDoorFrameSrc(door)}
        />
      </>
    );
  }
  return (
    /* THE SEALED READER NEVER GRANTS SCRIPTS. Reading permits same origin only
     * so the parent can keep its scroll place. Otherwise the sandbox is empty, which
     * withholds every capability the attribute governs, except in a window
     * that routes links out (the main window, browser tabs stage 0), where
     * it allows downloads and popups. A press on an ordinary link then
     * leaves as a new window request that DMUX refuses as a window and
     * opens by its one web link rule. See `lib/htmlPage.framedPage`. The
     * value is decided once, at boot, so it never changes under a frame
     * that has already loaded. The round that measured the old script
     * grant found the app's own content policy sealed scripts a second
     * time regardless. */
    <KeptFrame
      keepKey={keep === true && doc !== '' ? `sealed\n${textHash(doc)}\n${doc.length}\n${placeKey ?? ''}\n${reading === true ? 'reading' : 'plain'}` : null}
      quiet={quietPage(doc)}
      className={css.frame}
      /* `aria-label` AND NOT `title`. An iframe's accessible name is
       * usually `title`, and that attribute is banned outright in this
       * tree (tests/tips.test.tsx): the engine's own tooltip box reads it
       * and places itself where the tip layer cannot. */
      label={name}
      attrs={{
        'data-html-frame': '',
        'data-html-sandbox': 'sealed',
        'data-html-links': frameSandbox() ? 'routed' : 'sealed',
      }}
      sandbox={reading ? `${frameSandbox()} allow-same-origin`.trim() : frameSandbox()}
      /* ONLY A READING FRAME LISTENS: a sealed page that keeps no place has nothing to do on load, and a listener there
       * moved when the reader's pictures settled (tests/viewerHosts, "fetches a Mac image off the Mac"). */
      onLoad={reading ? (frame) => { sealedLoaded(frame, true); } : undefined}
      onKept={reading ? (frame) => { sealedLoaded(frame, false); } : undefined}
      referrerPolicy="no-referrer"
      srcDoc={reading ? readingPage(framedPage(doc)) : framedPage(doc)}
    />
  );
}



export default function HtmlPage({
  name, body, location, kindWord = 'HTML',
  onReload, onOpenOutside, onClose, reader, tail, menu, stageDoors, reading = false,
}: HtmlPageProps): JSX.Element {
  const tip = useTip();
  

  const onStage = stageDoors !== undefined;
  const [expandedHeld, setExpanded] = useState(false);
  const expanded = !onStage && expandedHeld;
  const [face, setFace] = useState<'page' | 'reader'>('page');
  const [reloading, setReloading] = useState(false);
  const [outside, setOutside] = useState<
    { kind: 'idle' | 'opening' } | { kind: 'opened'; application?: string }
  >({ kind: 'idle' });
  const locationKey = location ? documentKey(location) : '';

  useEffect(() => { setOutside({ kind: 'idle' }); }, [locationKey]);

  /* ESCAPE PUTS THE DOCUMENT BACK IN ITS PANE. An expanded reader covers the
   * whole window including the mark that undoes it on a narrow screen, so the
   * key that leaves every other full surface leaves this one. */
  useEffect(() => {
    if (!expanded) return undefined;
    /* On the escape layer stack, so the press closes the reader and nothing
     * else: the empty message box would otherwise hand the same Escape to the
     * lane behind it (lib/boxKeys). */
    const disarm = armEscapeLayer(() => setExpanded(false));
    

    const release = holdExpandedPage(() => setExpanded(false));
    return () => { disarm(); release(); };
  }, [expanded]);

  /* THE PAGE, AND WHAT IT COULD NOT REACH. Both come out of one parse, and the
   * parse is redone only when the bytes or the file change. A live page is not
   * parsed at all: this window never sees its markup. */
  const prepared = useMemo(
    () => (body === undefined ? null : preparePage(body, pageAssetResolver(location))),
    [body, locationKey],
  );

  const showReader = reader !== undefined && face === 'reader';
  /* THE DOOR'S ADDRESS for this page when the door serves it: its scripts run there (`useServedPage`). */
  const served = useServedPage(location, body);
  /* HIS PLACE IN IT, on the stage only (lib/docPlace): per lane and per file path. */
  const placeScope = useDocPlaceScope();
  const placeKey = onStage && location !== undefined && (reading || location.kind === 'remote') && location.path !== '' ? docPlaceKey(placeScope, 'page', location.path) : null;
  const sealedNote = (prepared?.scripts ?? 0) > 0 && served === null;
  /* THE PAGE'S FILMS PLAY HERE, because they cannot play in the frame: see
   * `lib/htmlPage.PageMedia`. One door for all of them; the lightbox's arrows
   * walk the set. */
  const [playing, setPlaying] = useState(false);
  useEffect(() => { setPlaying(false); }, [locationKey]);
  const playWord = mediaDoorWord(prepared?.media ?? []);
  const mediaItems = useMemo(() => pageMediaItems(prepared?.media ?? []), [prepared]);
  /* WHAT COPY HANDS OVER: a file's own characters, or a page's address. Both
   * are the thing the reader is looking at, which is the rule the doc pane's
   * COPY writes down. */
  const pageExtras = usePageExtras(served, body);
  const extrasRow = !showReader && pageExtras.extras !== null
    ? <PageExtrasRow extras={pageExtras.extras} canSave={pageExtras.canSave} />
    : null;
  const source = body ?? '';
  const copy = useCopyState(source, copyPage);

  /* THE ACTS, once each, so a door on the chat viewer's row and a row of the
   * doc pane's menu are the same press. */
  const flipFace = (): void => { setFace((held) => (held === 'page' ? 'reader' : 'page')); };
  const flipExpanded = (): void => { setExpanded((held) => !held); };
  const reload = (): void => {
    if (!onReload) return;
    setReloading(true);
    try {
      const result = onReload();
      if (result && typeof result.then === 'function') {
        void result.then(
          () => setReloading(false),
          (error) => {
            setReloading(false);
            reportFailure(
              'Could not reload that document.',
              error instanceof Error ? error.message : String(error),
            );
          },
        );
      } else {
        window.setTimeout(() => setReloading(false), 1600);
      }
    } catch (error) {
      setReloading(false);
      reportFailure(
        'Could not reload that document.',
        error instanceof Error ? error.message : String(error),
      );
    }
  };
  const openOutside = (): void => {
    if (!onOpenOutside) return;
    setOutside({ kind: 'opening' });
    try {
      void Promise.resolve(onOpenOutside()).then(
        (receipt) => setOutside({
          kind: 'opened',
          ...(receipt?.application ? { application: receipt.application } : {}),
        }),
        (error) => {
          setOutside({ kind: 'idle' });
          reportFailure(
            'Could not open the document.',
            error instanceof Error ? error.message : String(error),
          );
        },
      );
    } catch (error) {
      setOutside({ kind: 'idle' });
      reportFailure(
        'Could not open the document.',
        error instanceof Error ? error.message : String(error),
      );
    }
  };
  const outsideWord = outside.kind === 'opening'
    ? 'OPENING'
    : outside.kind === 'opened'
      ? `OPENED${outside.application ? ` IN ${outside.application.toUpperCase()}` : ''}`
      : 'OPEN OUTSIDE';

  /* THE MENU BAR'S ROWS, in the order the doors stood: the surface's first,
   * then READER, COPY, RELOAD, EXPAND and OPEN OUTSIDE, then the surface's
   * last. Each row is offered on exactly the condition its door was drawn. */
  const rows: DocMenuItem[] = menu ? [
    ...(menu.first ?? []),
    ...(reader !== undefined
      ? [{ id: 'reader', label: showReader ? 'Page' : 'Reader', run: flipFace }]
      : []),
    copyItem(copy),
    ...(onReload ? [{
      id: 'reload',
      label: 'Reload',
      run: reload,
      ...(reloading ? { disabled: true, receipt: 'RELOADING' } : {}),
    }] : []),
    { id: 'expand', label: expanded ? 'Restore' : 'Expand', run: flipExpanded },
    ...(onOpenOutside ? [{
      id: 'open-outside',
      label: 'Open outside',
      run: openOutside,
      ...(outside.kind === 'opening' ? { disabled: true } : {}),
      ...(outside.kind === 'idle' ? {} : { receipt: outsideWord }),
    }] : []),
    ...(menu.last ?? []),
  ] : [];

  /* THE STAGE'S ROWS, in the order the spec gives them: the face, Reload, Open outside and Play, then the surface's own
   * last rows. No Expand, no Open in tab, no Pin. Copy is a door of its own beside the menu's mark, so it is no row. */
  const stageRows: DocMenuItem[] = onStage ? [
    ...(reader !== undefined
      ? [{ id: 'reader', label: showReader ? 'Page' : 'Reader', run: flipFace }]
      : []),
    ...(onReload ? [{
      id: 'reload',
      label: 'Reload',
      run: reload,
      ...(reloading ? { disabled: true, receipt: 'RELOADING' } : {}),
    }] : []),
    ...(onOpenOutside ? [{
      id: 'open-outside',
      label: 'Open outside',
      run: openOutside,
      ...(outside.kind === 'opening' ? { disabled: true } : {}),
      ...(outside.kind === 'idle' ? {} : { receipt: outsideWord }),
    }] : []),
    ...(playWord !== null ? [{
      id: 'play',
      label: playWord.charAt(0) + playWord.slice(1).toLowerCase(),
      run: () => setPlaying(true),
    }] : []),
    ...(menu?.last ?? []),
    /* THE TWO QUIET NOTES, as plain lines at the foot: rows that do nothing, in the bar's own words. */
    ...(prepared?.note ? [{
      id: 'note-assets', label: prepared.note, run: () => undefined, disabled: true,
    }] : []),
    ...(sealedNote ? [{
      id: 'note-sealed', label: SCRIPTS_SEALED, run: () => undefined, disabled: true,
    }] : []),
  ] : [];

  if (onStage) {
    return (
      <div
        className={`${css.page} ${css.onStage}`}
        data-html-page=""
        data-viewer-html=""
        data-html-stage=""
        data-html-face={showReader ? 'reader' : 'page'}
        data-page-kind="file"
      >
        {/* THE TWO DOORS, as state 2 of the passed set draws a document's head: Copy as a word key, then the menu's
          * mark, bare. The same two at both sizes of the card: nothing here reads the card's state. */}
        {stageDoors && createPortal(
          <>
            <StageCopy state={copy} />
            <DocMenu items={stageRows} bare />
          </>,
          stageDoors,
        )}
        {showReader ? (
          <div className={css.reader} data-html-reader="">{reader}</div>
        ) : (
          <>
          {extrasRow}
          <PageFrame name={name} page={location?.path ?? name} doc={prepared?.doc ?? body ?? ''} served={served} placeKey={placeKey} reading={reading} keep={onStage} />
          </>
        )}
        {playing && mediaItems.length > 0 && (
          <MediaLightbox
            items={mediaItems}
            index={0}
            surface="html-page"
            onClose={() => setPlaying(false)}
          />
        )}
      </div>
    );
  }

  const page = (
    <div
      className={`${css.page} ${expanded ? css.expanded : ''}`}
      data-html-page=""
      /* THE VIEWER'S OWN HOOK, kept: this element is still the html reading
       * the chat's split names, and a surface test that found it there before
       * is a surface test that should still find it. */
      data-viewer-html=""
      data-html-face={showReader ? 'reader' : 'page'}
      data-page-kind="file"
      data-html-expanded={expanded ? '' : undefined}
    >
      <div
        className={`mono ${css.bar}`}
        data-html-bar=""
        data-html-bar-menu={menu ? '' : undefined}
      >
        {menu ? menu.lead : <CodeMark />}
        <span className={css.title} data-html-name="" data-tip={tip(location?.path ?? name)}>{name}</span>
        <span className={css.kind} data-html-kind="">{kindWord}</span>
        {
}
        {/* WHAT DID NOT COME, said on the surface rather than discovered. */}
        {prepared?.note && (
          <span className={css.note} data-html-assets="">{prepared.note}</span>
        )}
        {/* AND WHAT WILL NOT RUN, on the pages that brought code. A page with
          * no scripts in it, which is nearly every report this estate writes,
          * says nothing here and the row is Cowork's exactly. A live site is
          * not counted: it runs its own code and this line would be a lie. */}
        {sealedNote && (
          <span className={css.note} data-html-sealed="">{SCRIPTS_SEALED}</span>
        )}
        <span className={css.spacer} />
        {playWord !== null && (
          <button
            type="button"
            className={DOOR}
            data-html-play=""
            data-tip={tip(mediaItems.length === 1
              ? 'Play it in SIMUX\'s own viewer, because the page\'s own controls cannot run here'
              : 'Play them in SIMUX\'s own viewer, because the page\'s own controls cannot run here')}
            onClick={(event) => {
              event.stopPropagation();
              setPlaying(true);
            }}
          >
            {playWord}
          </button>
        )}
        {menu ? (
          <>
            {
}
            {expanded && (
              <button
                type="button"
                className={DOOR}
                data-html-restore=""
                data-expanded=""
                data-tip={tip('Put this document back in its pane')}
                onClick={(event) => {
                  event.stopPropagation();
                  setExpanded(false);
                }}
              >
                RESTORE
              </button>
            )}
            <DocMenu items={rows} />
          </>
        ) : (
          <>
            <CopyPage state={copy} />
            {reader !== undefined && (
              <button
                type="button"
                className={DOOR}
                data-html-face-door=""
                data-face-on={showReader ? '' : undefined}
                data-tip={tip(showReader
                  ? 'Show the page as its author designed it'
                  : 'Read the words in SIMUX\'s own register')}
                onClick={(event) => {
                  event.stopPropagation();
                  flipFace();
                }}
              >
                {showReader ? 'PAGE' : 'READER'}
              </button>
            )}
            {onReload && (
              <button
                type="button"
                className={DOOR}
                data-html-reload=""
                data-tip={tip('Read this file again')}
                disabled={reloading}
                onClick={(event) => {
                  event.stopPropagation();
                  reload();
                }}
              >
                {reloading ? 'RELOADING' : 'RELOAD'}
              </button>
            )}
            {onOpenOutside && (
              <button
                type="button"
                className={DOOR}
                data-html-outside=""
                data-outside-application={outside.kind === 'opened' ? outside.application : undefined}
                disabled={outside.kind === 'opening'}
                data-tip={tip('Open this file in the Mac default browser')}
                onClick={(event) => {
                  event.stopPropagation();
                  openOutside();
                }}
              >
                {outsideWord}
              </button>
            )}
            <button
              type="button"
              className={DOOR}
              data-html-expand=""
              data-expanded={expanded ? '' : undefined}
              aria-pressed={expanded}
              data-tip={tip(expanded ? 'Put this document back in its pane' : 'Fill the window with this document')}
              onClick={(event) => {
                event.stopPropagation();
                flipExpanded();
              }}
            >
              {expanded ? 'RESTORE' : 'EXPAND'}
            </button>
          </>
        )}
        {/* THE CLOSE MARK ENDS COWORK'S ROW, and it is here only when this bar
          * is the surface's only row. */}
        {onClose && (
          <button
            type="button"
            className={`${css.close} ${DOOR_MARK}`}
            data-html-close=""
            aria-label={`Close ${name}`}
            data-tip={tip('Put this document away')}
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
          >
            x
          </button>
        )}
        {tail}
      </div>
      {showReader ? (
        <div className={css.reader} data-html-reader="">{reader}</div>
      ) : (
        <>
        {extrasRow}
        <PageFrame name={name} page={location?.path ?? name} doc={prepared?.doc ?? body ?? ''} served={served} placeKey={placeKey} reading={reading} keep={onStage} />
        </>
      )}
      {playing && mediaItems.length > 0 && (
        <MediaLightbox
          items={mediaItems}
          index={0}
          surface="html-page"
          onClose={() => setPlaying(false)}
        />
      )}
    </div>
  );
  return expanded ? createPortal(page, document.body) : page;
}
