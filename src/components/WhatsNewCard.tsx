


import { useCallback, useEffect, useId } from 'react';
import { useStore } from '../store/useStore';
import { cardForBuild, readEarlier, readNotes, type BuildIdentity } from '../lib/whatsNew/whatsNew';
import { thisBuild } from '../lib/whatsNew/buildHead';
import { BUNDLED_EARLIER, BUNDLED_NOTES } from '../lib/whatsNew/bundled';
import css from './WhatsNewCard.module.css';

const BUILD = thisBuild();

interface Props {
  /** Is the project list drawn? The card sits over it, so it waits for it. */
  railShown: boolean;
  /** The notes file's contents; tests hand in their own. */
  notes?: unknown;
  /** The earlier builds' file's contents; tests hand in their own. */
  earlier?: unknown;
  /** This build's commit and its parent; tests hand in their own. */
  build?: BuildIdentity;
}

export default function WhatsNewCard({
  railShown, notes = BUNDLED_NOTES, earlier = BUNDLED_EARLIER, build = BUILD,
}: Props): JSX.Element | null {
  const shown = useStore((s) => s.whatsNewShown);
  const setShown = useStore((s) => s.setWhatsNewShown);
  const titleId = useId();
  const showing = cardForBuild(readNotes(notes), readEarlier(earlier), build, shown);
  const visible = railShown && showing !== null;

  const close = useCallback(() => {
    if (build.head !== null) setShown(build.head);
  }, [build.head, setShown]);

  /* AN ESCAPE THAT BELONGS TO NO ONE. Listened for on the document and acted
   * on only when nothing has focus; an Escape typed in a terminal, a field or
   * anything else is left exactly as it was. The press that closes the card is
   * marked prevented, so it closes the card and nothing else: the way back to
   * the chat (lib/shortcuts, 12 Oct 2026) listens on the window after this and
   * leaves a prevented press alone. */
  useEffect(() => {
    if (!visible) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const active = document.activeElement;
      if (active === null || active === document.body) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [visible, close]);

  if (!visible || showing === null) return null;

  return (
    <section
      className={css.card}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-whats-new=""
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // The card has focus, so this Escape is the card's own.
        event.stopPropagation();
        close();
      }}
    >
      <h2 id={titleId} className={css.title} data-whats-new-title="">{showing.title}</h2>
      <div className={css.builds} data-whats-new-builds="">
        {showing.builds.map((lines, at) => (
          <ul key={at} className={at === 0 ? css.lines : `${css.lines} ${css.later}`} data-whats-new-build={String(at)}>
            {lines.map((line, index) => (
              <li key={index} className={css.line} data-whats-new-line="">{line}</li>
            ))}
          </ul>
        ))}
      </div>
      <div className={css.try} data-whats-new-try="">
        <span className={css.tryLabel}>Try this</span>
        <span className={css.tryText}>{showing.tryLine}</span>
      </div>
      <div className={css.foot}>
        <button type="button" className={css.close} data-whats-new-close="" onClick={close}>Close</button>
      </div>
    </section>
  );
}
