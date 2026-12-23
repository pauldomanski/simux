


import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { useStore } from '../../store/useStore';

interface Props {
  /** The row this field belongs to: a project id or a seat id. Held in the
   *  store while the field is open, and only for the focus rule above. */
  id: string;
  /** The name as it stands. What the field opens on and what "unchanged"
   *  means. */
  value: string;
  /** The row's own name typography, so the field sits exactly where the label
   *  was rather than in a control the browser dressed. */
  className: string;
  /** What the field is renaming, in words, for the accessible label. */
  what: string;
  /** Called with the trimmed new name, and ONLY for a real change. */
  onCommit: (name: string) => void;
  /** Put the field away without renaming anything. */
  onCancel: () => void;
}

export default function RowRename({
  id, value, className, what, onCommit, onCancel,
}: Props) {
  const [draft, setDraft] = useState(value);
  const field = useRef<HTMLInputElement | null>(null);

  /* THE STORE'S COPY, written by this element and nobody else. Cleared on
   * unmount, and only when it is still ours: a second field that somehow
   * mounted before this one tore down would otherwise have its flag deleted by
   * the corpse of the first. */
  useEffect(() => {
    useStore.getState().setRenaming(id);
    return () => {
      if (useStore.getState().renaming === id) useStore.getState().setRenaming(null);
    };
  }, [id]);

  

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const commit = (): void => {
    const next = draft.trim();
    /* The two no ops, refused before anything is called. The store refuses them
     * a second time on its own account; this half is what makes "nothing was
     * attempted" true rather than "nothing was written". */
    if (next && next !== value) onCommit(next);
    onCancel();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    /* EVERY key stops here. The row underneath is a `role="button"` with its
     * own Enter and Space, and the rail's search box takes an Escape; a field
     * inside a row must not hand either of them a keystroke meant for it. */
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <input
      ref={field}
      className={className}
      data-row-rename={id}
      aria-label={`Rename ${what}`}
      value={draft}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={onCancel}
      /* THE ROW MUST NOT READ THIS GESTURE AS ITS OWN. A press inside the field
         is a caret placement, and the row it sits in selects on click and arms
         a drag on pointerdown. Both stop here. The row also refuses both while
         a field is open, which is the guarantee; this is the same refusal at
         the element the pointer actually landed on. */
      onPointerDown={(e: PointerEvent<HTMLInputElement>) => e.stopPropagation()}
      onMouseDown={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
      onClick={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
      /* A right click inside the field is a text menu, never a second row menu
         opening on top of the one that started this. */
      onContextMenu={(e: MouseEvent<HTMLInputElement>) => e.stopPropagation()}
    />
  );
}
