/* Pane stage — the drafting field the terminals sit on.
 *
 * The ruled grid is painted here and the panes above it are translucent, so
 * the rules read faintly through them. That is the depth device; a pane that
 * goes opaque kills it.
 *
 * Layout names follow the store, which reads `<rows> / <columns>`:
 *   single  1fr        / 1fr        one pane
 *   h       1fr        / 1fr 1fr    split right — two columns
 *   v       1fr 1fr    / 1fr        split down  — two rows
 *   tri     1fr 1fr    / 1fr 1fr    third pane spans the bottom row
 */

import { memo, useLayoutEffect, useRef, type RefObject } from 'react';
import { useStore } from '../../store/useStore';
import { paneKind, type Agent, type PaneKind, type Project } from '../../types/estate';
import {
  keptChatCount, notePressFadeStarted, notePressFrameGone, notePressFrameUp, showKeptChat, takePressFade, type KeptChat,
} from '../../lib/keptChat';
import TerminalPane from './TerminalPane';
import DocPane from './DocPaneView';
import { useIdlePreload } from '../LazyView';
import PaneChooser from './PaneChooser';
import AnswersPane from './AnswersPane';
import EvalPane from '../inbox/EvalPane';
import { RegionBoundary, type BoundaryRegion } from '../ErrorBoundary';
import HeldWebLine from './HeldWebLine';
import { LaneChatLoading } from '../simple/LaneChat';
import css from './PaneStage.module.css';
import paneCss from './TerminalPane.module.css';
import chatCss from '../simple/LaneChat.module.css';

interface Props {
  agent: Agent;
  project: Project;
}

/* EVERY PANE STANDS BEHIND ITS OWN BOUNDARY (components/ErrorBoundary), named
 * in the journal by what it draws, so a throw in the inbox leaves the terminal
 * beside it drawing and says which pane it was. */
const PANE_REGION: Record<PaneKind, BoundaryRegion> = {
  chooser: 'chooser-pane',
  terminal: 'terminal-pane',
  doc: 'doc-pane',
  web: 'chooser-pane',
  answers: 'inbox-pane',
  eval: 'eval-pane',
};

const LAYOUT: Record<string, string> = {
  single: css.single,
  v: css.v,
  h: css.h,
  tri: css.tri,
};

/**
 * THE PRESS FRAME'S ONE FADE (silk build S2, lib/keptChat). A pane that mounts on the stage fades in from nothing
 * (PaneStage.module.css, `.stage > *`), and the frame a press paints is such a mount, so the lane fades in from the press
 * as it always did. The pane that takes this frame's place takes the fade on (components/terminal/TerminalPane), and a
 * press frame that replaces another one in the same commit takes its fade on too, so two quick presses never fade twice.
 */
function usePressFrameFade(section: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const card = section.current;
    const handed = takePressFade();
    if (handed !== null && card !== null) card.style.animationDelay = `-${Math.round(handed)}ms`;
    notePressFrameUp(handed);
    /* The fade starts with the frame that first paints this card: that frame's own start, and the task right after its
     * paint, mark it (lib/keptChat `notePressFadeStarted`), never this commit's clock, which runs ahead of the paint. */
    let painted: MessageChannel | null = null;
    const frame = requestAnimationFrame((at) => {
      notePressFadeStarted(at, 'frame');
      painted = new MessageChannel();
      painted.port1.onmessage = () => {
        painted?.port1.close();
        notePressFadeStarted(performance.now(), 'painted');
      };
      painted.port2.postMessage(0);
    });
    return () => {
      cancelAnimationFrame(frame);
      painted?.port1.close();
      notePressFrameGone();
    };
  }, [section]);
}



export function PaneStageAtPress({ lane, grid }: { lane: string; grid: boolean }): JSX.Element {
  const sectionRef = useRef<HTMLElement | null>(null);
  usePressFrameFade(sectionRef);
  return (
    <div className={`${css.stage} ${css.single}`} data-stage-at-press="">
      <section ref={sectionRef} className={paneCss.pane} data-closed-card={grid ? 'grid' : true}>
        <div className={paneCss.body} data-chat-cover="true">
          <div className={paneCss.term} />
          <div className={chatCss.cover} data-pane-chat="chat">
            <LaneChatLoading lane={lane} />
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * THE STAGE A PRESS PAINTS FOR A LANE WHOSE CHAT IS HELD (silk build S2, 19 Oct 2026; brief section 6, S2 change a). The
 * same stage as {@link PaneStageAtPress}, the pane's card and body and the chat's cover over the grid's place, and in the
 * cover the lane's own last drawn chat, kept when it was last taken down (lib/keptChat): the very nodes he last saw, at
 * the place he left them. So a press on a lane he has been to shows that lane's own rows in its own frame (his ask 808bab:
 * never the loading line over a chat that is held), and the lane's live stage is drawn behind it by React's deferred
 * render (components/terminal/TerminalColumn holds the rule), taking its place in the frame after.
 */
export function PaneStageKept({ lane, host, grid, kept }: { lane: string; host: string; grid: boolean; kept: KeptChat }): JSX.Element {
  const coverRef = useRef<HTMLDivElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  usePressFrameFade(sectionRef);
  useLayoutEffect(() => {
    const cover = coverRef.current;
    return cover === null ? undefined : showKeptChat(cover, kept, host, lane);
  }, [kept, host, lane]);
  return (
    /* `data-stage-kept` says how many lanes' chats are kept as it is drawn (never above three, lib/keptChat), for a reader. */
    <div className={`${css.stage} ${css.single}`} data-stage-at-press="" data-stage-kept={keptChatCount()}>
      <section ref={sectionRef} className={paneCss.pane} data-closed-card={grid ? 'grid' : true}>
        <div className={paneCss.body} data-chat-cover="true">
          <div className={paneCss.term} />
          <div ref={coverRef} className={chatCss.cover} data-pane-chat="chat" />
        </div>
      </section>
    </div>
  );
}

function PaneStage({ agent, project }: Props) {
  /* The document viewer is its own chunk; fetch it once the webview is idle so
   * the first OPEN of a document does not wait on it. */
  useIdlePreload(DocPane);
  const session = useStore((s) => s.sessions[s.agent]);
  const tab = session ? session.tabs[session.active] : undefined;

  if (!session || !tab) return <div className={css.stage} />;

  const multi = tab.panes.length > 1;
  /* THE INBOX BESIDE ONE PANE TAKES THE NARROWER SHARE (tile 4 of the nine screens, passed 8 Oct 2026 at 03:53Z: the chat
   * about 898 wide, the lane's inbox about 518). An even split squeezed the chat's top zone into one column. Said on the
   * stage, on the side the inbox stands, only for two panes side by side with exactly one inbox between them; every
   * other split keeps its even shares. */
  const kinds = tab.panes.map((pane) => paneKind(pane));
  const inboxSide = tab.layout === 'h' && kinds.length === 2 && kinds.filter((kind) => kind === 'answers').length === 1
    ? (kinds[1] === 'answers' ? 'right' : 'left')
    : undefined;

  return (
    <div className={`${css.stage} ${LAYOUT[tab.layout] ?? css.single}`} data-stage-inbox={inboxSide}>
      {tab.panes.map((pane, i) => {
        /* The pane's own id is the key, never its index.
         *
         * An index key says "the pane in slot 1". Close slot 0 and every
         * survivor moves down a slot, so React hands the closed pane's
         * component, and the closed pane's mounted terminal, to the pane
         * that survived, which was left parked offscreen behind an empty
         * frame. A pane id says "this pane", which is true before and after
         * any close, unsplit or reorder.
         *
         * It is also what makes the kind switch safe. Turning a chooser into a
         * doc swaps which COMPONENT stands here; with an index key that swap
         * would land on whichever pane happened to be in the slot. */
        // `key` stays OUT of this object and is passed directly on the pane's
        // boundary below: React warns about a spread key, and the warning is
        // worth heeding here because the key is the one prop that must survive
        // the component swapping when a chooser becomes a doc.
        const common = {
          paneIndex: i,
          multi,
          focused: i === tab.focus,
          span: tab.layout === 'tri' && i === 2,
        };
        const kind = paneKind(pane);
        const view = ((): JSX.Element => {
          switch (kind) {
            case 'chooser':
              return <PaneChooser {...common} project={project} />;
            case 'doc':
              /* A DOCUMENT TAB tells its pane so, and the pane's bar then draws
               * PIN or UNPIN where OPEN IN TAB would stand. */
              return (
                <DocPane
                  {...common}
                  pane={pane}
                  {...(tab.docTab
                    ? { docTab: { index: session.active, pinned: tab.docTab.pinned } }
                    : {})}
                />
              );
            /* The answers inbox. It takes no `pane` prop: it is a viewport onto
             * an estate-wide store slice rather than a pane pointed at a source.
             * Pinning it in a second tab shows the same inbox. */
            case 'answers':
              return <AnswersPane {...common} />;
            /* ONE REVIEW IN ITS OWN TAB (2026-09-25): the note's review card,
             * drawn at the size of the tab. */
            case 'eval':
              return <EvalPane {...common} pane={pane} />;
            /* A PAGE OF THE OLDER BROWSER (2026-09-26), RETIRED FROM WHAT IS DRAWN (the browser audit's fix 1, 16 Nov
             * 2026): its page is a tab of its project's browser now, so this is one line and a key that opens it there
             * (./HeldWebLine), never the older bar. Never a terminal: a pane pointed at an address must not quietly
             * attach a lane. */
            case 'web':
              return <HeldWebLine pane={pane} />;
            default:
              return (
                <TerminalPane {...common} agent={agent} project={project} pane={pane} />
              );
          }
        })();
        /* THE KEY RIDES ON THE BOUNDARY NOW, and it is still the pane's own id,
         * so everything said above about index keys holds unchanged: the
         * boundary is "this pane", and a kind switch swaps the component inside
         * it exactly as it swapped the component standing here before. */
        return (
          <RegionBoundary key={pane.id} region={PANE_REGION[kind] ?? 'terminal-pane'} span={common.span}>
            {view}
          </RegionBoundary>
        );
      })}
    </div>
  );
}

/* MEMOIZED (silk build S2; RECEIPT-F's known cost): components/terminal/TerminalColumn defers the seat id on every press
 * (`useDeferredValue`), so the column renders once more when the deferred id lands, a held lane's press included, and the
 * stage under it rendered again with the same seat for nothing. The stage reads everything else from the store through its
 * own hooks, so a render with the same agent and project objects has nothing new to draw. */
export default memo(PaneStage);
