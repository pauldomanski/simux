/* THE ARCHIVE CONFIRM (the full look, 9 Oct 2026; tile 9 of the nine screens, passed 8 Oct 2026 at 03:53Z).
 *
 * The tile draws one quiet card over the window: the set's archive mark on a hairline key, "Archive Scout?", one plain
 * paragraph saying what happens, and two buttons, Keep Scout and Archive Scout, the second the one filled button. It
 * asks before a lane is put away, because archiving stops the lane on the estate and a stray press on a menu row
 * should cost nothing. The words say only what the app does: an archived lane is stopped, it waits under Archived at
 * the foot of the rail, its chat is untouched, and Restore from there brings it back.
 *
 * KEEP IS THE SAFE ANSWER and it has the keyboard: Enter on the open card keeps the lane, Escape keeps it, and a press
 * on the dim area keeps it. Only the Archive button archives, through the store's own `archiveAgent`, unchanged.
 */
import { useEffect, type JSX } from 'react';
import { useStore } from '../../store/useStore';
import { useLaneNames } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';
import { useModalFocus } from '../../lib/modalFocus';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { clearArchiveAsk, noteArchived, useArchiveAsk } from '../../lib/archiveAsk';
import { useBackdropDismiss } from './useBackdropDismiss';
import SetGlyph from '../avatar/SetGlyph';
import ov from './overlay.module.css';
import css from './ArchiveConfirm.module.css';

/** The words of the card, for one lane's name. */
export function archiveWords(name: string): { title: string; body: string; keep: string; archive: string } {
  return {
    title: `Archive ${name}?`,
    body: `${name} stops working and moves to Archived at the foot of the rail. Its chat stays, and you can restore it from there at any time.`,
    keep: `Keep ${name}`,
    archive: `Archive ${name}`,
  };
}

export default function ArchiveConfirm(): JSX.Element | null {
  const asked = useArchiveAsk();
  const agent = useStore((s) => {
    if (asked === null) return null;
    for (const project of s.projects) {
      const found = project.agents.find((a) => a.id === asked);
      if (found) return found;
    }
    return null;
  });
  const host = useStore((s) => {
    if (asked === null) return '';
    const owner = s.projects.find((p) => p.agents.some((a) => a.id === asked));
    return owner ? projectHost(owner) : '';
  });
  const namer = useLaneNames();
  const open = asked !== null && agent !== null && !agent.archived;
  const panelRef = useModalFocus(open);
  const backdrop = useBackdropDismiss(clearArchiveAsk);
  useEffect(() => {
    if (!open) return undefined;
    return armEscapeLayer(() => clearArchiveAsk());
  }, [open]);
  /* A question about a lane that is gone, or already put away, is no question: it is dropped rather than drawn. */
  useEffect(() => {
    if (asked !== null && !open) clearArchiveAsk();
  }, [asked, open]);
  if (!open || agent === null) return null;
  const words = archiveWords(namer.name(agent.workspace, agent.name, host));
  return (
    <div className={`${ov.overlay} ${css.overlay}`} role="presentation" {...backdrop}>
      <div
        ref={panelRef}
        className={css.card}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dmux-archive-confirm-title"
        aria-describedby="dmux-archive-confirm-body"
        data-archive-confirm={agent.id}
        onClick={(e) => e.stopPropagation()}
      >
        <span className={css.mark} aria-hidden="true"><SetGlyph name="ctl-archive" size={15} /></span>
        <h3 className={css.title} id="dmux-archive-confirm-title">{words.title}</h3>
        <p className={css.body} id="dmux-archive-confirm-body">{words.body}</p>
        <div className={css.acts}>
          <button type="button" className={css.keep} autoFocus data-archive-keep="" onClick={clearArchiveAsk}>
            {words.keep}
          </button>
          <button
            type="button"
            className={css.archive}
            data-archive-go=""
            onClick={() => {
              const id = agent.id;
              clearArchiveAsk();
              useStore.getState().archiveAgent(id);
              noteArchived(id);
            }}
          >
            {words.archive}
          </button>
        </div>
      </div>
    </div>
  );
}
