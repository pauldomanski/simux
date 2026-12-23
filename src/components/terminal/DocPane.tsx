/* A doc pane: what "open it in DMUX" actually looks like.
 *
 * The operator's rule: "everything should default to opening in DMUX. If an MD
 * is sent to me, it should open in DMUX." The screenshot behind that was a
 * toast apologising for having opened AGENTS.md in whatever app macOS thought
 * owned it. This pane is the place those files go instead. It now draws two
 * grammars - Markdown and the HTML reader view - through ONE register, because
 * two documents that read as two applications in the same window would be the
 * surface failing.
 *
 * Three rules, all inherited:
 *
 *   1. NOTHING RENDERS AS MARKUP. `lib/markdown` and `lib/html` produce DATA
 *      and this file maps it to React elements, which escape by construction.
 *      There is no `dangerouslySetInnerHTML` here and there must never be one:
 *      these files are written by agents, on a server, unattended.
 *
 *   2. FAIL LOUDLY, NEVER FAKE - the terminal pane's first law, applied to a
 *      viewer. A file that could not be read shows the reason on the same
 *      ink-on-sand plaque a failed attach uses. An empty pane would read as an
 *      empty document, which is a claim about the FILE rather than the read.
 *
 *   3. A LINK LEAVES BY THE SAME DOOR EVERYTHING ELSE DOES. Clicking a link in
 *      a document goes back through `routeOpen`, so a URL reaches Chrome and a
 *      document reaches another doc pane. The viewer does not get its own
 *      private idea of where things open. The same rule covers images inside
 *      documents: a web image stays a named chip that clicks out to the
 *      browser, which kills tracking beacons from documents authored elsewhere.
 *
 *      THREE HREFS USED TO BE HANDED TO THAT DOOR AND LIED ABOUT, and each is
 *      now answered before it can be. ONE of them never reaches `routeOpen` at
 *      all: `#fragment`, which is not a file (below). The other two still route,
 *      but not as they arrive. `routeOpen` refuses any target without a root,
 *      because it has no idea what a relative path would be relative TO - but
 *      this pane does, so a relative href is RESOLVED against the document's own
 *      directory first and only then routed, exactly as `DocImage` already
 *      resolves a relative src. An href carrying a SCHEME - `https:`, and
 *      `mailto:` exactly as much - is not a relative path and is never touched
 *      by that step. And `#fragment` is not a file at all: it names a place in
 *      THIS document, and it is answered here, by scrolling, or refused by
 *      name.
 */

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { useStore } from '../../store/useStore';
import { documentKey, type Pane, type ReadableLocation } from '../../types/estate';
import { pageDocNow, readPageDoc, usePageDocVersion } from '../kinds/page/pageDoc';
import { docLabel, downloadToMac, loadDoc, loadLocalPdf, splitAnchor, type DocLoad } from '../../lib/doc';
import { localPdfFacts } from '../../lib/pdfLocalFacts';
import type { PdfFacts } from '../../lib/stageMedia';
import PdfView from '../stage/PdfView';
import { docPlaceKey, readDocPlace } from '../../lib/docPlace';
import { useDocPlaceScope } from '../../lib/framePlace';
import { useScrollPlace } from '../../lib/scrollPlace';
import { canBringToMac, docKind, hasScheme, isPdfPath, isWebUrl, routeOpen } from '../../lib/openTarget';
import { inlineText, type Block, type Inline, type ListItem } from '../../lib/markdown';
import { removedSummary, type HtmlCell, type HtmlNode } from '../../lib/html';
import { writeClipboard } from '../../lib/clipboard';
import { displayImageSrc } from '../../lib/images';
import {
  expandHome, openDocumentOutside, openExternal, revealFailed,
} from '../../lib/reveal';
import { actOnHint, locationForPath, resolveAgainst } from '../../lib/termLinks';
import { reportFailure } from '../../lib/alert';
import { savedSentence } from '../../lib/actWords';
import { sayFileSaved } from '../../lib/savedLine';
import css from './DocPane.module.css';
import { DOOR, DOOR_MARK } from '../pane/door';
import {
  BackMark, DocMenu, ICON_DOOR, copyItem, useCopyState, type DocMenuItem,
} from '../pane/DocMenu';
import HtmlPage from '../html/HtmlPage';
import { useTip } from '../../lib/tips';
import { LaneDoor } from '../pane/LaneDoor';

/* Which filesystem this document came off, for everything rendered inside it.
 *
 * A context rather than a prop, because the alternative is threading a location
 * through every node of a recursive renderer that otherwise knows nothing about
 * machines. It defaults to a local empty path, so a renderer mounted outside a
 * doc pane cannot silently inherit somebody else's filesystem. */
const DocLocation = createContext<ReadableLocation>({ kind: 'local', path: '' });

/* The document's own directory, for resolving the relative image srcs its
 * author wrote. A lane-host document shows its lane-host screenshots. Empty
 * means "no base", and a relative src then draws as a named chip rather than a
 * guessed path. */
const DocDir = createContext<string>('');

/* THE PANE'S OWN BODY, for the links that do not leave it.
 *
 * A `#fragment` names a place in the document being read, so answering it needs
 * the rendered DOM of THIS pane and nothing else. A context rather than a
 * prop for the same reason `DocLocation` is one, and a callback rather than a ref
 * so the renderer never gets its hands on the pane's element: it can ask to
 * land somewhere and be told whether that somewhere exists, and that is all.
 *
 * The null default is UNREACHABLE today - `Link` is private to this file and
 * every tree that mounts it sits under the provider below - and it is null
 * rather than a no-op function for the day that stops being true: a no-op would
 * make a fragment click do nothing silently, while null routes through the same
 * refusal a missing heading gets and the operator reads a sentence either
 * way. */
const DocJump = createContext<((fragment: string) => boolean) | null>(null);

/* AM I INSIDE A LINK? One boolean, and it exists because of a defect that fired
 * on the most ordinary line in a README: `[![CI](badge.svg)](https://ci/job)`.
 * The chip a live image draws is a `<button>`, `Link` is a `<button>`, and one
 * press fired both handlers - two browser tabs from one click, out of a button
 * nested inside a button. The chip stops being live in here; the link it sits
 * in is the control, and it already opens the one thing the operator aimed at.
 * See `CodeBlock`'s COPY for the other half of this hazard, which guards it by
 * stopping propagation because a copy control has to stay pressable. */
const InLink = createContext(false);

/**
 * A heading's anchor form: lower case, and every run of anything that is not a
 * letter or a digit becomes one hyphen.
 *
 * Both spellings of the same name have to land on the same key, because the two
 * sides are written by different hands. The renderer's `data-anchor` is the
 * heading's own text ("Findings and repairs"), while the href in a
 * table of contents is whatever the generator slugged it to ("#findings-and-
 * repairs"). Comparing the slugs compares the words, which is the only part
 * both sides agree on.
 *
 * It is deliberately NOT the estate's anchor rule: `splitAnchor` hands
 * `seatDefinition`'s anchor through as the heading text, compared lower-cased
 * and trimmed, and that path is untouched here. This one is only ever used to
 * match a document's own `#fragment` against a heading it rendered.
 */
export function anchorSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

interface Props {
  pane: Pane;
  paneIndex: number;
  multi: boolean;
  focused: boolean;
  span: boolean;
  

  back?: { onBack: () => void };
  /** Set when this pane stands in a DOCUMENT TAB (see `Tab.docTab`): the tab's
   *  index in the seat's session and whether it is pinned. The bar's menu then
   *  offers PIN or UNPIN where OPEN IN TAB would stand, and no pane MENU,
   *  because turning the document tab's only pane back into a menu would leave
   *  a tab named for a document that is no longer in it. */
  docTab?: DocTabHold;
  /** Called after OPEN IN TAB has opened or found the document's tab, for a
   *  surface that has to get out of the way so the tab can be seen: the top
   *  bar's inbox tray closes itself. */
  onOpenedInTab?: () => void;
  /** THE PANE ON THE LANE'S STAGE (the side card beside the chat). Left out, the pane is the pane it has always been.
   *  Given, the pane is no pane of the tab in front: it draws no bar and takes no focus, an html page is handed the
   *  card head's doors slot (null while the head mounts) and offers no way back, no Open in tab and no Pin, and every
   *  other state draws its notice alone in the box. */
  stage?: { doorsSlot: HTMLElement | null };
}

/** What a doc pane in a document tab knows about that tab. */
export interface DocTabHold {
  index: number;
  pinned: boolean;
}

/** The words on the menu row that opens a document in its own tab. */
export const OPEN_IN_TAB = 'Open in tab';

/**
 * IS THIS FAILURE A FILE THAT IS NOT THERE? Read off the words the readers
 * already write: the lane host says "no such file on this host", this Mac's
 * own read says "No such file or directory (os error 2)". Anything else is a
 * read that failed for another reason and keeps its own plaque.
 */
export function fileIsGone(detail: string): boolean {
  return /no such file|\(os error 2\)|does not exist/i.test(detail);
}



export function docTabGoneSentence(location: ReadableLocation): string {
  const where = location.kind === 'remote' ? (location.host || 'the workspace server') : 'this Mac';
  return `This document is no longer at ${location.path} on ${where}.`;
}



function useTabRow({
  docTab, location, name, onOpened,
}: {
  docTab: DocTabHold | undefined;
  location: ReadableLocation;
  name: string;
  onOpened?: () => void;
}): DocMenuItem | null {
  const openDocTab = useStore((s) => s.openDocTab);
  const setTabPinned = useStore((s) => s.setTabPinned);
  if (docTab) return pinRow(docTab, setTabPinned);
  if (!location.path) return null;
  return {
    id: 'open-in-tab',
    label: OPEN_IN_TAB,
    run: () => {
      const opened = openDocTab(location, name);
      if (!opened.ok) {
        reportFailure('Could not open that document in a tab.', opened.detail);
        return;
      }
      onOpened?.();
    },
  };
}

/** PIN and UNPIN, on the menu of a document standing in its own tab. The same
 *  act as the tab's own right click menu, where his hand already is. */
function pinRow(
  hold: DocTabHold,
  setTabPinned: (index: number, pinned: boolean) => void,
): DocMenuItem {
  return {
    id: hold.pinned ? 'unpin' : 'pin',
    label: hold.pinned ? 'Unpin' : 'Pin',
    run: () => { setTabPinned(hold.index, !hold.pinned); },
  };
}

/** The way back's accessible name and its tip. */
export const BACK_TO_INBOX = 'Back to inbox';



function BackDoor({ onBack }: { onBack: () => void }) {
  const tip = useTip();
  const ref = useRef<HTMLButtonElement>(null);
  /* THE KEYBOARD LANDS ON THE WAY BACK, because the door he pressed has just
     left the screen with the list it stood in, and focus left on nothing is
     the one place Escape and Return cannot reach. */
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <button
      ref={ref}
      type="button"
      className={ICON_DOOR}
      data-doc-back=""
      aria-label={BACK_TO_INBOX}
      data-tip={tip(BACK_TO_INBOX)}
      onClick={(e) => { e.stopPropagation(); onBack(); }}
    >
      <BackMark />
    </button>
  );
}

/* A DOCUMENT THAT FILLS THE LANE DRAWS ITS OWN WAY BACK TO THE LANE: the arrow a document tab's bar leads with. It is
 * `LaneDoor`, drawn by ../pane/LaneDoor, where the browser page's bar takes the very same one, so the two cannot
 * drift. Its words are still handed on from here, where they have always been read. */
export { BACK_TO_TERMINAL } from '../pane/LaneDoor';

/** The `data:` image types this pane will draw inline - the same closed set
 *  `lib/doc` trusts for remote images. Everything else in a data: URL is NOT
 *  an image DMUX knows to be safe to hand the WebView, so it stays a chip. */
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|bmp|avif);/i;



const IMAGE_REFUSED = 'this window would not load that picture. SIMUX draws Mac pictures '
  + 'out of two places, your home folder and the temporary folder this Mac gives SIMUX, '
  + 'which is where a pasted screenshot lands. A picture kept anywhere else, or one '
  + 'that is no longer on disk, cannot be drawn here.';

/**
 * One document image, drawn only when every question about it has an answer.
 *
 *   data: URL of a trusted type -> drawn directly, bytes already in hand.
 *   http(s) src               -> NEVER fetched. A named chip; click goes to
 *                                the browser through the same door as links.
 *   local/remote path         -> resolved against the document's own directory
 *                                and host, loaded through the same byte path
 *                                every other document uses.
 *   anything else             -> a chip that says what it is not drawing.
 */
function DocImage({ src, alt }: { src: string; alt: string }) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const origin = useContext(DocLocation);
  const dir = useContext(DocDir);
  /* Read with the other contexts and not down beside the chip it decides,
   * because every hook in this component runs on every render or none do. */
  const linked = useContext(InLink);
  const [state, setState] = useState<
    | { kind: 'reading' }
    | { kind: 'drawn'; src: string }
    | { kind: 'chip'; note: string; open: (() => void) | null }
  >({ kind: 'reading' });

  useEffect(() => {
    let live = true;
    const done = (s: typeof state) => { if (live) setState(s); };

    const t = src.trim();
    if (!t) {
      done({ kind: 'chip', note: 'image with no source', open: null });
    } else if (DATA_IMAGE.test(t)) {
      done({ kind: 'drawn', src: t });
    } else if (t.startsWith('data:')) {
      done({ kind: 'chip', note: 'inline data of a type this pane does not draw', open: null });
    } else if (/^https?:\/\//i.test(t)) {
      /* A web image is not fetched, on purpose: no network leaves this pane.
       * The chip names the URL and clicking it opens the browser. */
      done({
        kind: 'chip',
        note: `web image - not fetched. ${t}`,
        open: () => { void openExternal(t).catch(revealFailed('link')); },
      });
    } else {
      const relative = !t.startsWith('/') && !t.startsWith('~');
      const path = t.startsWith('/') || t.startsWith('~')
        ? t
        : (dir ? `${dir}/${t.replace(/^\.\//, '')}` : '');
      /* The same rule the links below use, for the same reason: a lane host
       * document that points at `/Users/...` or at a pasted `/var/folders/...`
       * screenshot names a picture on THIS Mac, and asking a Linux lane for it
       * drew a chip reading "no such file on this host" about a file that is
       * right here. Absent is the Mac; an empty string is the default lane
       * host and must survive as one. See `locationForPath`. */
      const base = relative && dir
        ? { path: dir, from: 'document directory' as const }
        : undefined;
      /* ACTED ON HERE, once. `locationForPath` may answer that it does not
       * know which machine holds an image, and this surface has to draw one,
       * so the hint is turned into a machine in the app's one place for that
       * and the reading is exactly what it has always been. */
      const target = actOnHint(locationForPath(path, origin, base));
      if (!path) {
        done({ kind: 'chip', note: `relative image with no base: ${t}`, open: null });
      } else if (docKind(path) !== 'image') {
        // svg above all: served as text everywhere else in this app, so a doc
        // may not smuggle one in through an image node.
        done({ kind: 'chip', note: `${docLabel(path)} is not a type this pane draws as an image`, open: null });
      } else if (target.kind === 'local') {
        void expandHome(path)
          .then((full) => done({ kind: 'drawn', src: displayImageSrc(full) }))
          .catch((err) => done({
            kind: 'chip',
            note: err instanceof Error ? err.message : String(err),
            open: null,
          }));
      } else {
        void loadDoc(target, 'image').then((result) => {
          if (result.kind === 'image') done({ kind: 'drawn', src: result.src });
          else if (result.kind === 'failed') done({ kind: 'chip', note: result.detail, open: null });
          else done({ kind: 'chip', note: 'the read did not come back as an image', open: null });
        });
      }
    }
    return () => { live = false; };
  }, [src, dir, origin]);

  if (state.kind === 'drawn') {
    /* A SRC THE WINDOW REFUSES BECOMES THE NAMED CHIP, never the platform's own
       broken-picture box. See `IMAGE_REFUSED` for the measurement. */
    return (
      <img
        className={css.docImage}
        src={state.src}
        alt={alt}
        onError={() => setState({ kind: 'chip', note: IMAGE_REFUSED, open: null })}
      />
    );
  }
  if (state.kind === 'reading') {
    return <span className={css.imageChip}>{`reading image · ${docLabel(src) || alt || 'image'}`}</span>;
  }
  /* The named absent state. Blind is not empty: a picture this pane declines
   * to draw says so, with the reason, where the picture would have been.
   *
   * INSIDE A LINK IT IS NEVER LIVE. `[![CI](https://img.shields.io/b.svg)](https://ci/job)`
   * is the linked badge at the top of half the READMEs on the estate: a live
   * chip here would be a `<button>` inside `Link`'s `<button>`, so one press
   * fired both handlers and opened two browser tabs - and nested a button
   * inside a button, which is neither valid nor reachable by keyboard the way
   * either author meant. The link is the control; this is its label. */
  const label = alt ? `${alt} - ${state.note}` : state.note;
  return state.open && !linked ? (
    <button type="button" className={`${css.imageChip} ${css.imageChipLive}`} onClick={state.open} data-tip={tip(src)}>
      {label}
    </button>
  ) : (
    <span className={css.imageChip} data-tip={tip(src)}>{label}</span>
  );
}

/** One inline run. Recursive, and every leaf is a text node. */
function Span({ node }: { node: Inline }) {
  switch (node.t) {
    case 'text':
      return <>{node.v}</>;
    case 'code':
      return <code className={css.codeInline}>{node.v}</code>;
    case 'strong':
      return <strong>{node.v.map((n, i) => <Span key={i} node={n} />)}</strong>;
    case 'em':
      return <em>{node.v.map((n, i) => <Span key={i} node={n} />)}</em>;
    case 'strike':
      return <s>{node.v.map((n, i) => <Span key={i} node={n} />)}</s>;
    case 'link':
      return <Link href={node.href} label={inlineText(node.v) || node.href}><Run body={node.v} /></Link>;
    case 'image':
      return <DocImage src={node.src} alt={node.alt} />;
  }
}

function Link({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const openDoc = useStore((s) => s.openDoc);
  const origin = useContext(DocLocation);
  const dir = useContext(DocDir);
  const jump = useContext(DocJump);
  return (
    <button
      type="button"
      className={css.link}
      data-tip={tip(href)}
      onClick={() => {
        

        if (href.startsWith('#')) {
          const fragment = href.slice(1).trim();
          if (fragment && jump?.(fragment)) return;
          /* NAMED, because a link that does nothing is the control that lies.
           * The reader draws `data-anchor` on headings and on nothing else, so
           * a fragment pointing at an id somewhere else in the document is a
           * real miss and says which name it looked for. */
          reportFailure(
            'That link points inside this document.',
            fragment
              ? `Nothing in this document is headed "${fragment}".`
              : 'It names no place, so there is nowhere to go.',
          );
          return;
        }

        /* RESOLVED HERE, because here is the only place that knows the base.
         * `routeOpen` refuses a rootless target by design and says so; this
         * pane knows the document's own directory, and `DocImage` above already
         * resolves a relative src against it. A doc whose links are relative -
         * every generated report with a sibling page - reached the system
         * handler as a bare filename before this. */
        const raw = href.trim();
        /* A SCHEME IS NOT A RELATIVE PATH, and `isWebUrl` was the wrong test to
         * exempt by: it answers http/https only, by design, so every other
         * scheme was treated as a filename and `resolveAgainst` - which roots
         * anything not starting with `/` or `~` - turned `mailto:user@x` in a
         * README into `/srv/reports/mailto:user@x`. `hasScheme` asks the
         * question this line actually has. */
        const scheme = hasScheme(raw);
        /* `notes.md#findings` IS A DOCUMENT PLUS AN ANCHOR - a link to a heading
         * in a sibling file, which is ordinary in a set of agent-written notes -
         * so the anchor comes off before routing and goes back on after.
         * `docKind` reads the extension off the whole string, so the unsplit
         * form printed "DMUX has no reader for .md#findings" about a file DMUX
         * reads perfectly well. `splitAnchor` is the same split this pane runs
         * on its own source, so the two ends agree by construction. A scheme
         * keeps its `#`: the fragment of a URL belongs to the URL. */
        const { path: rel, anchor: fragment } = scheme
          ? { path: raw, anchor: null }
          : splitAnchor(raw);
        const relative = !scheme && !rel.startsWith('/') && !rel.startsWith('~');
        const rooted = dir && !scheme ? (resolveAgainst(rel, dir) ?? rel) : rel;
        const route = routeOpen(rooted);
        if (route.kind === 'browser') {
          void openExternal(route.url).catch(revealFailed('link'));
          return;
        }
        /* WHOSE DISK THE TARGET IS ON, which is the document's host for
         * everything except the two absolute roots only the Mac has. A lane
         * host baton that quotes `/Users/operator/...` or a pasted
         * `/var/folders/...` clipboard file names a MAC file, and asking a Linux
         * lane for it produced "no such file on this host" about a file sitting
         * on this machine. The rule and its reasons live in `lib/termLinks`,
         * written once and asked by the terminal's link provider too.
         *
         * `undefined` is the Mac and an empty string is the default lane host,
         * so this is never allowed to collapse to `''`. See the note on `host`
         * in the pane below. */
        const base = relative && dir
          ? { path: dir, from: 'document directory' as const }
          : undefined;
        /* Acted on here for the same reason the image reader acts on it: a
         * link has to open something. See `termLinks.actOnHint`. */
        const target = actOnHint(locationForPath(route.path, origin, base));
        if (route.kind === 'dmux') {
          /* The link travels with the host the path was decided to be on: a
           * path inside a baton on the lane host names a file on the lane host.
           * The anchor is joined back on and travels with it, which is the shape
           * `openDoc` is already given for "open the definition" - the pane at
           * the far end splits it off its source the way this one does. A
           * relative link also carries this document's directory so a failed
           * read can name the base it used. */
          openDoc(fragment ? { ...target, path: `${route.path}#${fragment}` } : target);
          return;
        }
        /* A type DMUX has no reader for, or a target it could not root. A
         * REMOTE one is refused outright rather than handed to macOS, which
         * would open the Mac's copy of that path or nothing at all.
         *
         * THREE FAULTS, THREE SENTENCES, AND NONE MAY BORROW ANOTHER'S. This
         * line once wrote one sentence for all of them - "and DMUX has no
         * reader for it" over a rootless target as well - and then pasted
         * `routeOpen`'s reason over them instead, which is worse: its no-reader
         * reason is written in the tense of a Mac that has ALREADY opened the
         * file, so a remote card said the file opened in a macOS app and, in
         * the same breath, that macOS cannot be asked.
         *
         * The third shape arrived with the scheme fix and briefly wore the
         * rootless sentence, which is false about it: `mailto:` is not a path
         * that failed to be rooted, it is a target for an app this machine has
         * and the workspace server does not. Each fault now says its own thing,
         * and the branch is written so a fourth shape cannot silently inherit a
         * sentence written for a different one.
         *
         * WHICH FAULT is read the way `routeOpen` itself decides: a scheme is
         * looked at first, then the root, and only then the type. */
        if (target.kind === 'remote') {
          const where = target.host || 'the workspace server';
          const why = hasScheme(route.path)
            ? `${route.path.split(':')[0]}: links are handled by an app on this Mac, and this document is on ${where}, so there is nothing here to hand it to.`
            : route.path.startsWith('/') || route.path.startsWith('~')
              ? `SIMUX has no reader for ${docLabel(route.path)}, and it is on ${where}, so macOS cannot be asked to open it either.`
              : `${route.reason}, so there is nothing on ${where} to open and nothing to hand macOS either.`;
          reportFailure('SIMUX cannot open that link.', why);
          return;
        }
        void openExternal(route.path).catch(revealFailed('link'));
      }}
    >
      <InLink.Provider value>{children ?? label}</InLink.Provider>
    </button>
  );
}

function Run({ body }: { body: Inline[] }) {
  return <>{body.map((n, i) => <Span key={i} node={n} />)}</>;
}

/**
 * The code card both grammars share: the language chip the data already pays
 * for, and a COPY control, because half of what agents deliver in fences is
 * meant to be RUN and drag-selecting inside a 12px card loses to pane-focus
 * mousedown every time.
 */
function CodeBlock({ lang, text }: { lang: string; text: string }) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <div className={css.codeCard}>
      <div className={css.codeTools}>
        {lang && <span className={css.codeLang}>{lang}</span>}
        <button
          type="button"
          className={`mono ${css.codeCopy}`}
          data-tip={tip('Copy this block')}
          onClick={(e) => {
            e.stopPropagation();
            writeClipboard(text).then(
              () => setCopied(true),
              (err) => reportFailure('Could not copy that block.', err instanceof Error ? err.message : String(err)),
            );
          }}
        >
          {copied ? 'COPIED' : 'COPY'}
        </button>
      </div>
      <pre className={css.codeBlock} data-lang={lang || undefined}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

function ListItems({ items, anchor }: { items: ListItem[]; anchor?: string | null }) {
  return (
    <>
      {items.map((item, j) => (
        <li key={j}>
          {/* The task state is drawn as a GLYPH, never as an <input>: a form
              control in a viewer is a control that lies, and these boxes are a
              document's claim, not the operator's to toggle. */}
          {item.task && (
            <span className={css.taskBox} data-task={item.task} aria-hidden>
              {item.task === 'done' ? '☑' : '☐'}
            </span>
          )}
          {item.task === 'done'
            ? <span className={css.taskDone}><Run body={item.body} /></span>
            : <Run body={item.body} />}
          {item.children.length > 0 && <Blocks blocks={item.children} anchor={anchor} />}
        </li>
      ))}
    </>
  );
}

function Blocks({ blocks, anchor }: { blocks: Block[]; anchor?: string | null }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'heading': {
            // The level is data, so the tag is chosen from a fixed map rather
            // than built into a string: `h${n}` would let a malformed document
            // name an element.
            const Tag = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[
              Math.min(Math.max(b.level, 1), 6) - 1
            ];
            /* `data-anchor` is how the pane finds the heading it was asked to
             * land on. Compared lower-cased and trimmed, which is exactly how
             * `seatDefinition` builds the anchor from a seat's name. */
            const text = inlineText(b.body).trim().toLowerCase();
            return (
              <Tag
                key={i}
                className={css.heading}
                data-anchor={text || undefined}
                data-anchor-hit={anchor && text === anchor.toLowerCase() ? '' : undefined}
              >
                <Run body={b.body} />
              </Tag>
            );
          }
          case 'para':
            return <p key={i} className={css.para}><Run body={b.body} /></p>;
          case 'code':
            return <CodeBlock key={i} lang={b.lang} text={b.text} />;
          case 'list':
            return b.ordered ? (
              <ol key={i} className={css.list}><ListItems items={b.items} anchor={anchor} /></ol>
            ) : (
              <ul key={i} className={css.list}><ListItems items={b.items} anchor={anchor} /></ul>
            );
          case 'quote':
            return (
              <blockquote key={i} className={css.quote}>
                <Blocks blocks={b.body} anchor={anchor} />
              </blockquote>
            );
          case 'table':
            return (
              <div key={i} className={css.tableWrap}>
                <table className={css.table}>
                  <thead>
                    <tr>
                      {b.head.map((cell, j) => (
                        <th key={j} style={b.aligns[j] ? { textAlign: b.aligns[j] } : undefined}>
                          <Run body={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j}>
                        {row.map((cell, k) => (
                          <td key={k} style={b.aligns[k] ? { textAlign: b.aligns[k] } : undefined}>
                            <Run body={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'rule':
            return <hr key={i} className={css.rule} />;
        }
      })}
    </>
  );
}

/* ---------- the HTML reader ---------- */

/** An HTML run as plain text, for link labels and tooltips. */
function htmlText(nodes: readonly HtmlNode[]): string {
  return nodes.map((n) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'pre': return n.text;
      case 'image': return n.alt;
      case 'rule': case 'break': return '';
      case 'list': return n.items.map(htmlText).join(' ');
      case 'table': return '';
      default: return htmlText(n.children);
    }
  }).join('');
}

function HtmlRun({ nodes }: { nodes: HtmlNode[] }) {
  return <>{nodes.map((n, i) => <HtmlView key={i} node={n} />)}</>;
}

function HtmlCellView({ cell }: { cell: HtmlCell }) {
  const style = cell.align ? { textAlign: cell.align } : undefined;
  return cell.header
    ? <th style={style}><HtmlRun nodes={cell.children} /></th>
    : <td style={style}><HtmlRun nodes={cell.children} /></td>;
}

/** One reader node to elements - the same classes the markdown renderer uses,
 *  so both grammars come out as one application. Every case here is a member
 *  of the closed union `lib/html` can emit; there is no generic-element case,
 *  which is what rule 1 looks like in a switch statement. */
function HtmlView({ node }: { node: HtmlNode }) {
  switch (node.t) {
    case 'text':
      return <>{node.v}</>;
    case 'heading': {
      const Tag = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[
        Math.min(Math.max(node.level, 1), 6) - 1
      ];
      /* `data-anchor`, the same attribute the markdown renderer writes, and the
       * only thing a `#fragment` in this document has to land on. The reader
       * carries no ids - the closed union has nowhere to put one - so the
       * heading's own text is the whole of the key, and `anchorSlug` is what
       * makes "Findings and repairs" and `#findings-and-repairs` the same
       * name. */
      const text = htmlText(node.children).trim().toLowerCase();
      return (
        <Tag className={css.heading} data-anchor={text || undefined}>
          <HtmlRun nodes={node.children} />
        </Tag>
      );
    }
    case 'para':
      return <p className={css.para}><HtmlRun nodes={node.children} /></p>;
    case 'block':
      // No margins of its own: only semantic blocks carry rhythm, which is
      // what makes arbitrary generated HTML come out even instead of gappy.
      return <div><HtmlRun nodes={node.children} /></div>;
    case 'quote':
      return <blockquote className={css.quote}><HtmlRun nodes={node.children} /></blockquote>;
    case 'pre':
      return <CodeBlock lang={node.lang} text={node.text} />;
    case 'code':
      return <code className={css.codeInline}><HtmlRun nodes={node.children} /></code>;
    case 'mark':
      switch (node.kind) {
        case 'em': return <em><HtmlRun nodes={node.children} /></em>;
        case 'strong': return <strong><HtmlRun nodes={node.children} /></strong>;
        case 'strike': return <s><HtmlRun nodes={node.children} /></s>;
        case 'underline': return <u><HtmlRun nodes={node.children} /></u>;
        case 'mark': return <mark className={css.marked}><HtmlRun nodes={node.children} /></mark>;
        case 'sub': return <sub><HtmlRun nodes={node.children} /></sub>;
        case 'sup': return <sup><HtmlRun nodes={node.children} /></sup>;
        case 'small': return <small><HtmlRun nodes={node.children} /></small>;
        case 'kbd': return <kbd className={css.codeInline}><HtmlRun nodes={node.children} /></kbd>;
      }
      return null;
    case 'link':
      return (
        <Link href={node.href} label={htmlText(node.children) || node.href}>
          <HtmlRun nodes={node.children} />
        </Link>
      );
    case 'image':
      return <DocImage src={node.src} alt={node.alt} />;
    case 'list':
      return node.ordered ? (
        <ol className={css.list} start={node.start ?? undefined}>
          {node.items.map((item, j) => <li key={j}><HtmlRun nodes={item} /></li>)}
        </ol>
      ) : (
        <ul className={css.list}>
          {node.items.map((item, j) => <li key={j}><HtmlRun nodes={item} /></li>)}
        </ul>
      );
    case 'table':
      return (
        <div className={css.tableWrap}>
          <table className={css.table}>
            {node.caption && <caption className={css.figcaption}><HtmlRun nodes={node.caption} /></caption>}
            <tbody>
              {node.rows.map((row, j) => (
                <tr key={j}>{row.cells.map((cell, k) => <HtmlCellView key={k} cell={cell} />)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'details':
      return (
        <details className={css.details}>
          <summary><HtmlRun nodes={node.summary} /></summary>
          <HtmlRun nodes={node.children} />
        </details>
      );
    case 'figure':
      return (
        <figure className={css.figure}>
          <HtmlRun nodes={node.children} />
          {node.caption && <figcaption className={css.figcaption}><HtmlRun nodes={node.caption} /></figcaption>}
        </figure>
      );
    case 'rule':
      return <hr className={css.rule} />;
    case 'break':
      return <br />;
  }
}

/* ---------- bring to Mac ---------- */

/**
 * The surface for a remote file DMUX will not draw - a PDF above all.
 *
 * OPEN OUTSIDE is rightly disabled for a file on another machine, and DMUX
 * does not embed a PDF renderer (Preview is better and the measured cost was
 * 1.7MB against a 712KB app). So the pane says what it can actually do, and a
 * press pulls the bytes over the same transport every document read uses and
 * hands the LOCAL copy to macOS, naming where it landed.
 */
function useDownloadRow(
  location: Extract<ReadableLocation, { kind: 'remote' }> | null,
): DocMenuItem | null {
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'working' }
    | { kind: 'done' }
  >({ kind: 'idle' });

  /* WHICH document this surface is pointed at, as one key. A doc pane is
   * reused: this same BringSurface instance is handed a second file, on a
   * second host, while the first BRING is still pulling bytes over the network.
   * The key is what tells the two apart, so a pull that finishes late is
   * matched against the document showing now and dropped if the pane has moved
   * on. A bring surface is only ever offered for a remote file; a pane showing
   * anything else offers no row and keys nothing. See `documentKey` in
   * types/estate. */
  const key = location ? documentKey(location) : '';

  /* The live key, readable from inside a settled promise. The promise below
   * closes over the key it was ISSUED under; this ref carries the key showing
   * NOW, and the two are compared when the bytes land. A ref rather than the
   * key value directly, because the closure that reads it runs after the render
   * that changed it, and a stale capture is exactly the bug being closed. */
  const liveKey = useRef(key);
  liveKey.current = key;

  /* A reused pane starts clean. Without this the second document would wear the
   * first's "copied to ..." line until its own press, a control reporting a
   * result about a file it is no longer showing. Keyed on the document so it
   * fires when the pane is pointed somewhere new and not on every render. */
  useEffect(() => { setState({ kind: 'idle' }); }, [key]);

  if (!location) return null;
  

  return {
    id: 'download',
    label: 'Download',
    ...(state.kind === 'working' ? { disabled: true, receipt: 'DOWNLOADING' } : {}),
    ...(state.kind === 'done' ? { receipt: 'SAVED' } : {}),
    run: () => {
      const issued = key;
      setState({ kind: 'working' });
      void downloadToMac(location).then((result) => {
        if (issued !== liveKey.current) return;
        if (result.ok) {
          setState({ kind: 'done' });
          sayFileSaved(result.dest);
          return;
        }
        setState({ kind: 'idle' });
        reportFailure('Could not download that file.', result.detail);
      });
    },
  };
}

/* ---------- the pane ---------- */

/** The pane's own load state: everything `loadDoc` can answer, plus the one
 *  state that is not a read at all - a remote file DMUX fetches rather than
 *  draws. */
type PaneLoad = DocLoad | { kind: 'bring' } | { kind: 'pdf'; src: string; facts: PdfFacts | null };

/**
 * THE DOCUMENT'S OWN SOURCE, when the pane is holding it, and null when there
 * is no such thing.
 *
 * Three of the load kinds carry a file's text. Markdown and the HTML reader
 * keep it beside their parsed blocks for exactly this (see `DocLoad`), and a
 * plain text load IS the text - which is every other text mime the pane draws,
 * a config, a log, a source file. The other three carry nothing a window can
 * paste: an image is a src, a failure is a sentence about a read that did not
 * happen, and a bring surface is a control for a file DMUX never decoded.
 *
 * Read as a string rather than off the kind alone. A pane can be handed a load
 * built before the source was kept beside the blocks - a stub in a test suite
 * is the live case - and a COPY drawn over that would put the word `undefined`
 * on the pasteboard, which is the failure this whole control exists to avoid.
 */
function sourceText(load: PaneLoad | null): string | null {
  if (!load) return null;
  if (load.kind !== 'markdown' && load.kind !== 'html' && load.kind !== 'text') return null;
  return typeof load.text === 'string' ? load.text : null;
}



const copySource = (text: string): Promise<void> => writeClipboard(text);

export default function DocPane({
  pane, paneIndex, multi, focused, span, back, docTab, onOpenedInTab, stage,
}: Props) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  /* The anchor is navigation within a file, not part of its request identity.
   * Split it before building the location used by readers and settlement keys. */
  const { location, anchor } = useMemo(() => {
    const stored = pane.location ?? { kind: 'local' as const, path: '' };
    const split = splitAnchor(stored.path);
    return { location: { ...stored, path: split.path }, anchor: split.anchor };
  }, [pane.location]);
  const source = location.path;
  const remote = location.kind === 'remote';
  const webImage = isWebUrl(source);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusPane = useStore((s) => s.focusPane);
  const closePane = useStore((s) => s.closePane);
  const setPaneKind = useStore((s) => s.setPaneKind);
  const onStage = stage !== undefined;
  /* A LANE'S PAGE KEPT ON THE STAGE (the polish check of 18 Nov 2026, F2 and F19): the stage's pane draws a page already read in
   * this window in its first frame and reads nothing again for a return to it; its Reload is a press (kinds/page/pageDoc, the
   * one freshness rule). */
  const stagePage = onStage && docKind(source) === 'html' ? location : null;
  const [load, setLoad] = useState<PaneLoad | null>(() => (stagePage === null ? null : pageDocNow(stagePage)));
  const pageVersion = usePageDocVersion(stagePage ?? { kind: 'local', path: '' });
  const [reloading, setReloading] = useState(false);
  const [outside, setOutside] = useState<
    { kind: 'idle' | 'opening' } | { kind: 'opened'; application?: string }
  >({ kind: 'idle' });
  const loadedKey = useRef('');
  /* Agents rewrite documents while the operator reads them. RELOAD re-runs the
   * same read; showing the open-time version forever would be a quiet lie by
   * staleness. */
  const [readSeq, setReadSeq] = useState(0);
  const readSeen = useRef(0);

  const locationKey = documentKey(location);

  

  const placeScope = useDocPlaceScope();
  const placeFile = onStage && source !== '' ? docPlaceKey(placeScope, 'file', locationKey) : null;
  const bodyPlace = useScrollPlace(
    load === null || load.kind === 'pdf' || load.kind === 'failed' ? null : placeFile,
    load !== null && load.kind !== 'failed',
  );
  const bodyBox = useCallback((node: HTMLDivElement | null): void => {
    bodyRef.current = node;
    bodyPlace(node);
  }, [bodyPlace]);

  const dir = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';

  useEffect(() => {
    const replacing = loadedKey.current !== locationKey;
    loadedKey.current = locationKey;
    if (replacing) {
      setLoad(stagePage === null ? null : pageDocNow(stagePage));
      setOutside({ kind: 'idle' });
    }
    if (!source) {
      setLoad({ kind: 'failed', detail: 'this pane has not been pointed at a file' });
      setReloading(false);
      return undefined;
    }
    const kind = webImage ? 'image' : docKind(source);
    if (!kind) {
      

      if (!remote && isPdfPath(source)) {
        let live = true;
        void loadLocalPdf(source).then(async (result) => {
          if (!live) return;
          if (result.kind !== 'pdf') {
            setLoad(result);
            setReloading(false);
            return;
          }
          /* ITS FACTS FIRST (its pages and their size), so the PDF view stands its one frame as tall as every page
           * (components/stage/PdfView, ask 083851). A file that cannot be read for them still draws. */
          const read = await localPdfFacts(source);
          if (!live) return;
          setLoad({ kind: 'pdf', src: result.src, facts: read?.facts ?? null });
          setReloading(false);
        });
        return () => { live = false; };
      }
      /* A type DMUX will not draw. When it is remote and fetchable, the pane
       * offers the one honest action there is; otherwise it says why nothing
       * is showing. Never silence: a control or a reason, always. */
      if (remote && canBringToMac(source)) {
        setLoad({ kind: 'bring' });
        setReloading(false);
        return undefined;
      }
      setLoad({ kind: 'failed', detail: `SIMUX has no reader for ${docLabel(source)}` });
      setReloading(false);
      return undefined;
    }
    let live = true;
    /* RELOAD reads the file now, whatever is held; nothing else here does. */
    const reloadAsked = readSeq !== readSeen.current;
    readSeen.current = readSeq;
    const reading = stagePage !== null && kind === 'html'
      ? readPageDoc(stagePage, reloadAsked ? { fresh: true } : undefined)
      : loadDoc(location, kind);
    void reading.then((result) => {
      if (live) {
        setLoad((was) => (was !== null && was.kind === 'html' && result.kind === 'html' && was.text === result.text ? was : result));
        setReloading(false);
      }
    });
    return () => { live = false; };
  }, [source, remote, webImage, readSeq, location, locationKey, pageVersion]);

  /* Land on the heading that was asked for, once the document is on screen.
   *
   * Deferred to the frame after the render because the element does not exist
   * until the blocks are mounted, and NOT treated as a failure when it is
   * missing: a heading that has been renamed since the estate recorded it
   * leaves the operator at the top of the right file, which is what the editor
   * path did too. Saying "could not scroll" would be noise about a document
   * that opened perfectly well. */
  useEffect(() => {
    if (!anchor || load?.kind !== 'markdown') return undefined;
    /* A document he has been back to opens where he left it, not at its heading (lib/docPlace). */
    if (placeFile !== null && readDocPlace(placeFile) !== null) return undefined;
    const id = requestAnimationFrame(() => {
      bodyRef.current
        ?.querySelector<HTMLElement>('[data-anchor-hit]')
        ?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(id);
  }, [anchor, load]);

  /* Land on a heading THIS document links to, and say whether it was there.
   *
   * The estate's anchor above lands once, on open, from a name the store
   * recorded. This one runs on a click, from a name the document wrote, and it
   * has to answer honestly either way: `false` is what lets `Link` name a
   * missing heading instead of doing nothing and looking broken.
   *
   * Both grammars are covered because both renderers write `data-anchor` -
   * that attribute is now the one place a heading declares its name, and the
   * HTML reader had none until this. Matched on `anchorSlug` so the generator's
   * `#findings-and-repairs` finds the heading called "Findings and repairs";
   * the raw text is tried first so a document whose fragment IS the heading
   * text still lands without going through the slug at all. */
  const jump = useCallback((fragment: string): boolean => {
    const body = bodyRef.current;
    if (!body) return false;
    const want = fragment.trim().toLowerCase();
    const slug = anchorSlug(fragment);
    const heads = Array.from(body.querySelectorAll<HTMLElement>('[data-anchor]'));
    const hit = heads.find((h) => (h.dataset.anchor ?? '') === want)
      ?? (slug ? heads.find((h) => anchorSlug(h.dataset.anchor ?? '') === slug) : undefined);
    if (!hit) return false;
    hit.scrollIntoView({ block: 'start' });
    return true;
  }, []);

  const cls = [
    css.pane,
    multi && focused ? css.focused : '',
    span ? css.span : '',
  ].join(' ');

  const title = (load?.kind === 'markdown' || load?.kind === 'html') && load.title
    ? load.title
    : docLabel(source);

  const removedFoot = load?.kind === 'html' ? removedSummary(load.removed) : null;

  /* What COPY would hand over, decided from the load the pane is already
   * holding and from nothing else. Null draws no control, which is the answer
   * for a picture, a PDF offered as a bring, and a read that failed. */
  const copyText = sourceText(load);

  

  const tabRow = useTabRow({ docTab, location, name: title, onOpened: onOpenedInTab });
  const copy = useCopyState(copyText ?? '', copySource);
  const downloadRow = useDownloadRow(
    location.kind === 'remote' && !webImage ? location : null,
  );
  const paneMenuRow: DocMenuItem[] = !back && !docTab ? [{
    id: 'pane-menu',
    label: 'Show pane menu',
    /* Back to the menu rather than closing: the split he made is still a
       split he wants, it just is not this document any more. */
    run: () => { setPaneKind(paneIndex, 'chooser'); },
  }] : [];
  const gone = docTab !== undefined && load?.kind === 'failed' && fileIsGone(load.detail);

  

  if (load?.kind === 'html' && onStage) {
    /* ON THE STAGE: the page alone, its doors in the card's head. Its rows are the pane's download row and nothing of
     * the tab's: no way back, no Open in tab, no Pin. A press here focuses no pane, because this is no pane of the
     * tab in front. */
    return (
      <section className={css.stageBox} data-closed-card data-doc-on-stage="">
        <HtmlPage
          name={title}
          body={load.text}
          location={location}
          stageDoors={stage.doorsSlot}
          onReload={() => setReadSeq((n) => n + 1)}
          {...(location.kind === 'local'
            ? { onOpenOutside: () => openDocumentOutside(source) }
            : {})}
          reader={(
            <div className={css.body} ref={bodyBox} data-doc-scroll="">
              <article className={css.doc}>
                <DocJump.Provider value={jump}>
                  <DocLocation.Provider value={location}>
                    <DocDir.Provider value={dir}>
                      <HtmlRun nodes={load.nodes} />
                    </DocDir.Provider>
                  </DocLocation.Provider>
                </DocJump.Provider>
                {removedFoot && <p className={`mono ${css.removedFoot}`}>{removedFoot}</p>}
              </article>
            </div>
          )}
          menu={{ last: downloadRow ? [downloadRow] : [] }}
        />
      </section>
    );
  }

  if (load?.kind === 'html') {
    return (
      <section className={cls} data-closed-card onMouseDown={() => { if (paneIndex >= 0) focusPane(paneIndex); }}
      {...(back ? { 'data-doc-in-place': '', 'data-doc-location': JSON.stringify(pane.location ?? null) } : {})}>
        <HtmlPage
          name={title}
          body={load.text}
          location={location}
          onReload={() => setReadSeq((n) => n + 1)}
          {...(location.kind === 'local'
            ? { onOpenOutside: () => openDocumentOutside(source) }
            : {})}
          reader={(
            /* THE PANE'S BODY IS THE READER'S BODY, and the ref rides with it:
               a `#fragment` in the document names a heading in THIS reading,
               and `jump` answers it by looking inside this element. Handing
               the reader over without it would leave every table of contents
               in an html report reporting a heading that is plainly there. */
            <div className={css.body} ref={bodyBox} data-doc-scroll="">
              <article className={css.doc}>
                <DocJump.Provider value={jump}>
                  <DocLocation.Provider value={location}>
                    <DocDir.Provider value={dir}>
                      <HtmlRun nodes={load.nodes} />
                    </DocDir.Provider>
                  </DocLocation.Provider>
                </DocJump.Provider>
                {/* Blind is not empty: a document shown with parts removed says
                    so, quietly, at the foot of the page. */}
                {removedFoot && <p className={`mono ${css.removedFoot}`}>{removedFoot}</p>}
              </article>
            </div>
          )}
          menu={{
            ...(back ? { lead: <BackDoor onBack={back.onBack} /> } : docTab ? { lead: <LaneDoor /> } : {}),
            first: tabRow ? [tabRow] : [],
            last: [...(downloadRow ? [downloadRow] : []), ...paneMenuRow],
          }}
          tail={!back && multi ? (
            <button
              type="button"
              className={`${css.close} ${DOOR_MARK} hit-target`}
              aria-label={`Close ${title}`}
              onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
              onClick={(e) => { e.stopPropagation(); closePane(paneIndex); }}
            >
              ✕
            </button>
          ) : undefined}
        />
      </section>
    );
  }

  return (
    

    <section className={onStage ? css.stageBox : cls} data-closed-card
      onMouseDown={() => { if (!onStage && paneIndex >= 0) focusPane(paneIndex); }}
      {...(onStage ? { 'data-doc-on-stage': '' } : {})}
      {...(back ? { 'data-doc-in-place': '', 'data-doc-location': JSON.stringify(pane.location ?? null) } : {})}>
      {!onStage && (
      <div className={`${css.bar} ${focused ? css.barFocused : ''}`}>
        {back && <BackDoor onBack={back.onBack} />}
        {!back && docTab && <LaneDoor />}
        <span className={css.title} data-tip={tip(source)}>{title}</span>
        <DocMenu
          items={[
            ...(tabRow ? [tabRow] : []),
            /* An image, a PDF and a document that did not open have no source
               to copy, so they offer no COPY row. */
            ...(copyText !== null ? [copyItem(copy)] : []),
            {
              id: 'reload',
              label: 'Reload',
              run: () => {
                setReloading(true);
                setReadSeq((n) => n + 1);
              },
              ...(reloading ? { disabled: true, receipt: 'RELOADING' } : {}),
            },
            ...(location.kind === 'local' ? [{
              id: 'open-outside',
              label: 'Open outside',
              ...(outside.kind === 'opening' ? { disabled: true, receipt: 'OPENING' } : {}),
              ...(outside.kind === 'opened'
                ? { receipt: `OPENED${outside.application ? ` IN ${outside.application.toUpperCase()}` : ''}` }
                : {}),
              run: () => {
                setOutside({ kind: 'opening' });
                void openDocumentOutside(source).then(
                  (receipt) => setOutside({
                    kind: 'opened',
                    ...(receipt.application ? { application: receipt.application } : {}),
                  }),
                  (error) => {
                    setOutside({ kind: 'idle' });
                    revealFailed('document')(error);
                  },
                );
              },
            }] : []),
            ...(downloadRow ? [downloadRow] : []),
            ...paneMenuRow,
          ]}
        />
        {!back && multi && (
          <button
            type="button"
            className={`${css.close} ${DOOR_MARK} hit-target`}
            aria-label={`Close ${title}`}
            onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
            onClick={(e) => { e.stopPropagation(); closePane(paneIndex); }}
          >
            ✕
          </button>
        )}
      </div>
      )}

      <div className={css.body} ref={bodyBox} data-doc-scroll="">
        {load === null && <p className={css.state}>reading · {docLabel(source)}</p>}

        {gone && (
          <div className={css.notice} role="status" data-doc-gone="">
            <span className={css.noticeBody}>{docTabGoneSentence(location)}</span>
          </div>
        )}

        {load?.kind === 'failed' && !gone && (
          <div className={css.notice} role="status">
            <span className={css.noticeHead}>this document did not open</span>
            <span className={css.noticeBody}>{load.detail}</span>
          </div>
        )}

        {/* A FILE DMUX WILL NOT DRAW STILL GETS A CONTROL OR A REASON, never
            silence. Its DOWNLOAD used to be the one door on the bar, and in
            the menu it would leave the page blank, so the page says what
            it can do and offers the same act the menu row does. */}
        {load?.kind === 'bring' && downloadRow && (
          <div className={css.notice} role="status" data-doc-bring="">
            <span className={css.noticeHead}>SIMUX does not draw this file</span>
            <span className={css.noticeBody}>Download it to your Mac's Downloads folder and open it there.</span>
            <button
              type="button"
              className={`${DOOR} ${css.noticeDoor}`}
              data-doc-bring-download=""
              data-tip={tip(downloadRow.receipt === 'DOWNLOADING'
                ? 'Downloading this file to your Mac\'s Downloads folder'
                : downloadRow.receipt === 'SAVED'
                  ? savedSentence(docLabel(location.path))
                  : 'Download this file to your Mac\'s Downloads folder')}
              disabled={downloadRow.disabled}
              onClick={(e) => { e.stopPropagation(); downloadRow.run(); }}
            >
              {downloadRow.receipt ?? 'DOWNLOAD'}
            </button>
          </div>
        )}

        {load?.kind === 'markdown' && (
          <article className={css.doc}>
            <DocJump.Provider value={jump}>
            <DocLocation.Provider value={location}>
              <DocDir.Provider value={dir}>
                <Blocks blocks={load.blocks} anchor={anchor} />
              </DocDir.Provider>
            </DocLocation.Provider>
            </DocJump.Provider>
          </article>
        )}

        {load?.kind === 'text' && (
          <pre className={css.plain}>{load.text}</pre>
        )}

        {load?.kind === 'image' && (
          <div className={css.imageWrap}>
            <img
              className={css.image}
              src={load.src}
              alt={docLabel(source)}
              

              onError={() => setLoad({ kind: 'failed', detail: `${source}: ${IMAGE_REFUSED}` })}
            />
          </div>
        )}

        {load?.kind === 'pdf' && (
          /* A PDF ON HIS MAC, drawn by the Mac WebView's own PDF view through
             the asset protocol, only after the core read its bytes as a PDF:
             every page in order, filling the pane, scrolled by the pane and
             zoomed by Command or Control with the wheel, or a pinch
             (components/stage/PdfView, ask 083851). Keyed on the read, so
             RELOAD redraws a file an agent rewrote. */
          <div key={`${load.src}#${readSeq}`} className={css.pdf} data-doc-pdf={load.src}>
            <PdfView src={load.src} miss={null} facts={load.facts} label={docLabel(source)} placeKey={onStage && source !== '' ? docPlaceKey(placeScope, 'pdf', locationKey) : null} />
          </div>
        )}
      </div>
    </section>
  );
}
