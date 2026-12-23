


import { useRef, type ReactNode } from 'react';
import type { PaneArrival, WorkspacePane, WorkspaceSheet } from '../../lib/detachedWorkspace';
import { paneArrival, paneSeam, paneTitle } from '../../lib/detachedWorkspace';
import dp from '../terminal/DocPane.module.css';
import ps from '../terminal/PaneStage.module.css';
import css from './DetachedWorkspace.module.css';

interface Props {
  sheet: WorkspaceSheet;
  /** The two subjects a pane title is allowed to name. */
  subjects: { thread: string; project: string };
  onFocus: (at: number) => void;
  onClose: (at: number) => void;
  /** Whether a pane may be closed at all. The stage draws no control it cannot
   *  honour, and the model refuses the same act again if one is reached any
   *  other way: `closablePane` is the one answer both of them ask for. */
  canClose: (at: number) => boolean;
  /** The control a pane's bar carries before its title, when it has one: the
   *  chat pane's THREADS toggle, and nothing anywhere else. */
  barLead?: (pane: WorkspacePane) => ReactNode;
  renderSurface: (pane: WorkspacePane) => ReactNode;
}

export default function WorkspaceStage({
  sheet, subjects, onFocus, onClose, canClose, barLead, renderSurface,
}: Props): JSX.Element {
  const seams: Record<string, string> = {
    left: css.seamLeft, top: css.seamTop, corner: css.seamCorner, '': '',
  };

  /* WHICH WAY EACH PANE CAME IN, ANSWERED ONCE PER PANE.
   *
   * The answer is kept against the pane's own id, so a pane already on screen
   * keeps the one it arrived with and its animation never restarts. Keying it
   * by INDEX is the defect this avoids: a tab going from a stack of two to a
   * 2x2 moves the second pane from under the first to beside it, and an
   * answer read off the index would change under a pane that never moved, so
   * the browser would run the whole arrival again on a pane that was already
   * there.
   *
   * A pane that has left is dropped, because the same tab drawn again after a
   * close is a fresh arrival, and because nothing should grow forever. */
  const arrivals = useRef(new Map<string, PaneArrival>());
  const held = arrivals.current;
  const now = new Map<string, PaneArrival>();
  sheet.panes.forEach((pane, at) => {
    now.set(pane.sid, held.get(pane.sid) ?? paneArrival(sheet.layout, at));
  });
  arrivals.current = now;

  return (
    <div
      className={`${ps.stage} ${ps[sheet.layout]} ${css.stageSheet}`}
      data-workspace-stage={sheet.layout}
    >
      {sheet.panes.map((pane, at) => {
        const focused = sheet.focus === at;
        const lead = barLead?.(pane) ?? null;
        const seam = paneSeam(sheet.layout, at);
        const arrival = now.get(pane.sid) ?? 'right';
        const label = paneTitle(pane, subjects);
        return (
          <div
            key={pane.sid}
            /* NO CARD EDGE ON A FOCUSED PANE. A ring around one half of a
             * divided sheet is what made a split read as two objects on a
             * desk. The BAR carries focus instead, which is the element that
             * already says which pane you are in. */
            className={`${dp.pane} ${css.paneShell} ${seams[seam]} ${arrival === 'down' ? css.arriveDown : css.arriveRight}`}
            data-workspace-pane={pane.kind}
            data-pane-arrival={arrival}
            /* THE SHAPE IS A READING, not a class name, and after the fold
             * there is one shape: every pane is part of the same sheet, and
             * the fold it carries is the second reading beside it. */
            data-pane-shape="sheet"
            data-pane-seam={seam}
            data-pane-sid={pane.sid}
            data-pane-focused={focused ? '' : undefined}
            onClick={() => onFocus(at)}
          >
            <div className={`${dp.bar} ${focused ? dp.barFocused : ''} ${css.paneBar}`}>
              {lead}
              <span className={dp.title} data-pane-name="">
                {label}
              </span>
              {canClose(at) && (
                <button
                  type="button"
                  className={`${dp.close} hit-target`}
                  aria-label={`Close ${label}`}
                  data-pane-close={pane.sid}
                  onClick={(event) => {
                    /* The card itself takes the focus press, so the close has
                     * to stop the click reaching it: closing a pane and
                     * focusing the pane you just closed are not one act. */
                    event.stopPropagation();
                    onClose(at);
                  }}
                >
                  ✕
                </button>
              )}
            </div>
            {renderSurface(pane)}
          </div>
        );
      })}
    </div>
  );
}
