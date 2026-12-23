

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { registerAddressField } from './browserAddressField';
import { BROWSER_ADDRESS_PLACEHOLDER, pageWords, suggestionRows } from '../../../lib/browserWords';
import { visitedFor } from '../../../lib/browserVisited';
import { chromeHistory } from '../../../lib/chromeMirror';
import { useTip } from '../../../lib/tips';
import { outsideKeyWords, useOutsideBrowser } from '../../../lib/outsideBrowser';
import type { TabState } from '../../../lib/webTab';
import { SuggestionBand } from './SuggestionBand';
import { FindRow } from './FindRow';
import { givePageKeyboard, registerPageFind } from '../../../lib/pageFind';
import { DownloadsKey, SaveStarKey, SendKey } from './InertKeys';
import css from './PageBar.module.css';

/** The height of the page bar, in points: Chrome's toolbar (the lead's call 5). */
export const BROWSER_BAR_ROW = 46;
/** The height of the progress row, in points. */
export const BROWSER_PROGRESS_ROW = 3;



export const BROWSER_CHROME_TIP = "Open in your Mac's browser";

/** The room the Chrome key takes from the address, in points: its 34 point key and the bar's 2 point gap
 *  (PageBar.module.css `.key` and `.bar`). */
export const BROWSER_CHROME_SLOT = 36;

/** A page's name too long for its line fades over its last 24 points, as the demo's address does (see ONE LINE). */
const TITLE_FADE = 'linear-gradient(to right, #000 calc(100% - 24px), transparent)';

/** The keys' words, which are their tips and their aria labels. */
export const BROWSER_KEY_TIPS = {
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload this page',
  stop: 'Stop loading',
} as const;

function Glyph({ children, size = 16, width = 1.4 }: { children: JSX.Element | JSX.Element[]; size?: number; width?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={width}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/* The bar's keys draw their marks at 18 points, as Chrome's toolbar and the demo do. */
const BACK = <Glyph size={18}><path d="M13 8H3.5" /><path d="M7.5 4 3.5 8l4 4" /></Glyph>;
const FORWARD = <Glyph size={18}><path d="M3 8h9.5" /><path d="M8.5 4l4 4-4 4" /></Glyph>;
const RELOAD = <Glyph size={18}><path d="M12.9 8.6A5 5 0 1 1 11.5 4.4" /><path d="M12.2 2.4v2.6H9.6" /></Glyph>;
const STOP = <Glyph size={18}><path d="M4.5 4.5l7 7" /><path d="M11.5 4.5l-7 7" /></Glyph>;
const LOCK = (
  <Glyph size={14} width={1.3}>
    <rect x="3.6" y="7.2" width="8.8" height="6.3" rx="1.6" />
    <path d="M5.6 7.2V5.6a2.4 2.4 0 0 1 4.8 0v1.6" />
  </Glyph>
);
const SEARCH = <Glyph size={14}><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2 13.4 13.4" /></Glyph>;
/* A round browser mark in three parts, for the key that hands the page to Chrome; never the head's box and arrow, which
 * is the page's own window (components/browserWindow/OpenWindowKey). */
const OUT = (
  <Glyph size={18} width={1.3}>
    <circle cx="8" cy="8" r="5.7" />
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 5.8h5.2" />
    <path d="M6.1 9.1 3.5 4.6" />
    <path d="M9.9 9.1 7.3 13.6" />
  </Glyph>
);

export interface PageBarProps {
  /** The browser's address ('' for none) and the page's title ('' for none), from its record. The title is named
   *  pageTitle, not title: a bare title attribute anywhere in the tree is the tooltip sweep's ban (tests/tips.test.tsx). */
  address: string;
  pageTitle: string;
  /** What the tab can do now. */
  state: TabState;
  /** One of the four acts, asked of the browser's view. */
  onAct: (act: 'back' | 'forward' | 'reload' | 'stop') => void;
  /** What he typed, when he pressed Enter, or the address of the suggestion he took. */
  onGo: (typed: string) => void;
  /** The browser's view name, whose session pages the suggestions list (lib/browserVisited), and its project's name for the
   *  tag of those rows. Absent: no pages are listed, and the first row alone stands. */
  view?: string;
  projectName?: string;
  /** THE LANE THIS STAGE BELONGS TO (step B2): its id, for its face, and the name its header draws. The send to the lane key
   *  is drawn only when both are given. */
  laneId?: string;
  laneName?: string;
  /** THE FIND ROW (the basics batch): this window shows the browser's page now, so Command F in it opens the row here.
   *  Absent or false: no row opens, and one that is open closes. */
  findable?: boolean;
  /** OPEN IN CHROME: what a press of the Chrome key does with the page he is on (StageWeb). Absent: no key is drawn. */
  onChrome?: () => void;
  /** THE ROW'S PLUS (the Chrome quality row's New Tab, the lead's call 4): a count the body raises each time he presses
   *  it, and each raise opens the field and gives it the keyboard, a New Tab already shown included. Absent or 0: never. */
  askAddress?: number;
}

export function PageBar({ address, pageTitle, state, onAct, onGo, view, projectName = '', laneId, laneName, findable = false, onChrome, askAddress = 0 }: PageBarProps): JSX.Element {
  const tip = useTip();
  

  const wordsRef = useRef<HTMLSpanElement | null>(null);
  const pathRef = useRef<HTMLSpanElement | null>(null);
  const [pathFits, setPathFits] = useState(true);
  const titleRef = useRef<HTMLSpanElement | null>(null);
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [hostFits, setHostFits] = useState(true);
  const [titleFade, setTitleFade] = useState(false);
  

  const [chromeRoom, setChromeRoom] = useState(true);
  /* The key's words: the browser it really opens on this Mac (lib/outsideBrowser), read once per window. */
  const outside = useOutsideBrowser();
  const chromeWords = outside === null ? BROWSER_CHROME_TIP : outsideKeyWords(outside);
  const chromeShown = useRef(true);
  useEffect(() => {
    const box = wordsRef.current;
    if (box === null) return undefined;
    const read = () => {
      const site = box.firstElementChild as HTMLElement | null;
      const fits = (site?.offsetWidth ?? 0) <= box.clientWidth - (chromeShown.current ? 0 : BROWSER_CHROME_SLOT) + 0.5;
      chromeShown.current = fits;
      setChromeRoom(fits);
      const gap = parseFloat(getComputedStyle(box).columnGap || '0') || 0;
      const path = pathRef.current;
      if (path === null) setPathFits(true);
      else {
        const host = path.previousElementSibling as HTMLElement | null;
        const need = (host?.offsetWidth ?? 0) + gap + path.scrollWidth;
        setPathFits(need <= box.clientWidth + 0.5);
      }
      const title = titleRef.current;
      const named = hostRef.current;
      if (title === null || named === null) {
        setHostFits(true);
        setTitleFade(false);
        return;
      }
      /* The site's mark and its slash before the name, each with its gap; the name whole; the site after it, with its gap
       * and its own 4 point margin. */
      const lead = [...box.children]
        .filter((el) => el !== title && el !== named)
        .reduce((sum, el) => sum + (el as HTMLElement).offsetWidth + gap, 0);
      const alone = lead + title.scrollWidth;
      const both = alone + gap + 4 + named.offsetWidth <= box.clientWidth + 0.5;
      setHostFits(both);
      setTitleFade(!both && alone > box.clientWidth + 0.5);
    };
    read();
    if (typeof ResizeObserver === 'function') {
      const watch = new ResizeObserver(read);
      watch.observe(box);
      return () => watch.disconnect();
    }
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [address, pageTitle]);
  const hasPage = address !== '';
  const words = pageWords(address, pageTitle);
  const [editing, setEditing] = useState(!hasPage);
  const [typed, setTyped] = useState(address);
  /* Has the text been changed since the field opened? The band is for what he types, not for the address it opened with. */
  const [touched, setTouched] = useState(false);
  const [lit, setLit] = useState(0);
  /* Bumped each time something asks the field to take the keyboard and select, so a field already open selects again. */
  const [asked, setAsked] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const now = useRef(address);
  now.current = address;

  const begin = useCallback(() => {
    setTyped(now.current);
    setTouched(false);
    setLit(0);
    setEditing(true);
    setAsked((n) => n + 1);
  }, []);
  useEffect(() => registerAddressField(begin), [begin]);
  /* The row's plus: the field opens and takes the keyboard each time it is pressed. */
  useEffect(() => {
    if (askAddress > 0) begin();
  }, [askAddress, begin]);

  /* THE FIND ROW: 0 while closed, bumped by each Command F, so a row already open selects its text again. */
  const [findAsked, setFindAsked] = useState(0);
  const findOn = findable && view !== undefined;
  useEffect(() => {
    if (!findOn || view === undefined) {
      setFindAsked(0);
      return undefined;
    }
    return registerPageFind(view, () => setFindAsked((n) => n + 1));
  }, [findOn, view]);
  const closeFind = useCallback(() => {
    setFindAsked(0);
    if (view !== undefined) void givePageKeyboard(view).catch(() => undefined);
  }, [view]);

  useEffect(() => {
    if (asked === 0 || !editing) return;
    field.current?.focus();
    field.current?.select();
  }, [asked, editing]);

  /* AN EMPTY BROWSER'S FIELD TAKES THE KEYBOARD A FRAME LATER: the sheet focuses itself in its own effect, after this
   * body's effects have run, so a focus asked for here and now would be taken back at once.
   *
   * A PAGE THAT GOES WHILE THE BAR STANDS opens the field the same way (the Chrome quality row's New Tab, the lead's call
   * 4: the browser's empty face with the address field holding the keyboard): the field is opened, empty, and takes the
   * keyboard a frame after it is drawn (the effect after this one, so the field exists by then, as the walk in WebKit and
   * Chromium found it must). A bar that mounts with no page is already open and empty. */
  useEffect(() => {
    if (hasPage) return;
    setTyped('');
    setTouched(false);
    setLit(0);
    setEditing(true);
  }, [hasPage]);
  useEffect(() => {
    if (hasPage || !editing) return undefined;
    const take = (): void => { field.current?.focus(); };
    if (typeof window.requestAnimationFrame === 'function') {
      const frame = window.requestAnimationFrame(take);
      return () => window.cancelAnimationFrame(frame);
    }
    const timer = window.setTimeout(take, 16);
    return () => window.clearTimeout(timer);
  }, [hasPage, editing]);

  /* Leaving the field hands the keyboard back to the sheet, so its Escape still folds it. */
  const leave = (): void => {
    const el = field.current;
    setEditing(false);
    const sheet = el?.closest<HTMLElement>('[role="dialog"]') ?? null;
    if (sheet !== null) sheet.focus({ preventScroll: true });
    else el?.blur();
  };

  /* A PAGE THAT COMES while the empty face's field stands open and untouched (a tab pressed or a link that fills the New
   * Tab, with the keyboard elsewhere) closes the field, so the bar names the page; words he has typed stay his. */
  const opened = useRef(editing && !touched);
  opened.current = editing && !touched;
  useEffect(() => {
    if (hasPage && opened.current) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPage]);

  /* The rows, read while the field is being typed in. The pages are read at that moment from the session's list, and his
   * Chrome history follows them, the one read every browser shares (lib/chromeMirror). */
  const rows = useMemo(
    () => (editing && touched
      ? suggestionRows(typed, view === undefined ? [] : visitedFor(view), projectName, view === undefined ? [] : chromeHistory())
      : []),
    [editing, touched, typed, view, projectName],
  );
  const bandUp = rows.length > 0;
  const take = (index: number): void => {
    const row = rows[index];
    const text = typed.trim();
    leave();
    if (row === undefined || row.kind === 'go') {
      if (text !== '') onGo(text);
      return;
    }
    onGo(row.address);
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (typed.trim() === '') return;
    take(bandUp ? Math.min(lit, rows.length - 1) : 0);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!bandUp) return;
      event.preventDefault();
      setLit((i) => Math.max(0, Math.min(rows.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1))));
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setTyped(address);
    leave();
  };

  const key = (act: 'back' | 'forward' | 'reload' | 'stop', label: string, off: boolean, glyph: JSX.Element): JSX.Element => (
    <button
      type="button"
      className={css.key}
      aria-label={label}
      data-tip={tip(label)}
      data-browser-key={act}
      disabled={off}
      onClick={() => onAct(act)}
    >
      {glyph}
    </button>
  );

  return (
    <Fragment>
    <div className={css.bar} style={{ height: BROWSER_BAR_ROW }} data-browser-bar="">
      {key('back', BROWSER_KEY_TIPS.back, !state.canGoBack, BACK)}
      {key('forward', BROWSER_KEY_TIPS.forward, !state.canGoForward, FORWARD)}
      {state.loading
        ? key('stop', BROWSER_KEY_TIPS.stop, false, STOP)
        : key('reload', BROWSER_KEY_TIPS.reload, !hasPage, RELOAD)}
      {editing ? (
        <form className={`${css.address} ${css.typing}`} data-browser-address="typing" onSubmit={submit}>
          <span className={css.lead} aria-hidden="true">{SEARCH}</span>
          <input
            ref={field}
            className={css.input}
            aria-label="Address"
            data-browser-address-field=""
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder={BROWSER_ADDRESS_PLACEHOLDER}
            value={typed}
            onChange={(event) => { setTyped(event.target.value); setTouched(true); setLit(0); }}
            onKeyDown={keys}
            onBlur={() => setEditing(false)}
          />
        </form>
      ) : (
        <div className={`${css.address} ${css.rest}`} data-browser-address-box="">
        <button type="button" className={css.press} aria-label="Address" data-browser-address="rest" onClick={begin} data-tip={tip(address)}>
          {words.kind === 'empty' ? (
            <>
              <span className={css.lead} aria-hidden="true">{SEARCH}</span>
              <span className={css.placeholder}>{BROWSER_ADDRESS_PLACEHOLDER}</span>
            </>
          ) : (
            <>
              {words.secure && <span className={css.lead} data-browser-lock="" aria-hidden="true">{LOCK}</span>}
              <span
                className={css.words}
                ref={wordsRef}
                data-browser-path={pathFits ? undefined : 'hidden'}
                data-browser-host={hostFits ? undefined : 'hidden'}
              >
                {words.kind === 'host' ? (
                  <>
                    <b className={css.strong}>{words.host}</b>
                    {words.path !== '' && <span className={css.path} ref={pathRef}>{words.path}</span>}
                  </>
                ) : (
                  <>
                    {words.site !== null && (
                      <>
                        <b className={css.strong}>{words.site}</b>
                        <span className={css.slash}>/</span>
                      </>
                    )}
                    <span
                      className={css.title}
                      ref={titleRef}
                      style={titleFade ? { WebkitMaskImage: TITLE_FADE, maskImage: TITLE_FADE } : undefined}
                      data-browser-title-faded={titleFade ? '' : undefined}
                    >
                      {words.title}
                    </span>
                    <span className={css.host} ref={hostRef}>{words.host}</span>
                  </>
                )}
              </span>
            </>
          )}
        </button>
        {hasPage && view !== undefined && <SaveStarKey view={view} address={address} pageTitle={pageTitle} />}
        </div>
      )}
      {onChrome !== undefined && chromeRoom && (
        <button
          type="button"
          className={css.key}
          aria-label={chromeWords}
          data-tip={tip(chromeWords)}
          data-browser-key="chrome"
          disabled={!hasPage}
          onClick={onChrome}
        >
          {OUT}
        </button>
      )}
      <DownloadsKey />
      {laneId !== undefined && laneName !== undefined && <SendKey laneId={laneId} laneName={laneName} />}
    </div>
    {bandUp && <SuggestionBand rows={rows} lit={Math.min(lit, rows.length - 1)} onTake={take} onLight={setLit} />}
    {findOn && findAsked > 0 && view !== undefined && <FindRow view={view} asked={findAsked} onClose={closeFind} />}
    </Fragment>
  );
}

/** The progress row: 3 points, always kept so the page never jumps when a load starts, and empty at rest. While the page
 *  loads a 2 point mark in the clay starts at its left. The engine reports only loading or not, so the mark grows from a
 *  tenth to four fifths of the row over eight seconds and holds, and it is gone the moment loading ends; under Reduce
 *  Motion it stands at two fifths. */
export function ProgressRow({ loading }: { loading: boolean }): JSX.Element {
  return (
    <div className={css.progress} style={{ height: BROWSER_PROGRESS_ROW }} data-browser-progress="">
      {loading && <ProgressMark />}
    </div>
  );
}

/** The mark of one load. It mounts at a tenth of the row and is told to grow a frame later, so the tenth is painted first
 *  and the grow is a transition from it (a class set in the same frame as the mount would be drawn grown at once). A new
 *  load mounts a new mark, so each load starts again from the tenth. */
function ProgressMark(): JSX.Element {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const grow = (): void => { setGrown(true); };
    if (typeof window.requestAnimationFrame === 'function') {
      const frame = window.requestAnimationFrame(grow);
      return () => window.cancelAnimationFrame(frame);
    }
    const timer = window.setTimeout(grow, 16);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <i
      className={grown ? `${css.mark} ${css.markGrown}` : css.mark}
      data-browser-progress-mark={grown ? 'grown' : 'start'}
    />
  );
}
