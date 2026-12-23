


import { useEffect, useState } from 'react';
import { DEADLINE_TICK_MS, rowDeadline } from '../../lib/decisionDeadline';
import css from './RowDeadlineTag.module.css';

export function RowDeadlineTag(
  { id, defaultIndex, deadline, answered, className }: {
    id: string;
    /** The place's own dress, worn with the tag's (the inbox panel's row draws it as a line under its words). */
    className?: string;
    defaultIndex: number | null;
    deadline: number | null;
    answered: boolean;
  },
) {
  const [now, setNow] = useState(() => Date.now());
  const live = !answered && defaultIndex !== null && deadline !== null && Date.now() < deadline;
  useEffect(() => {
    if (!live) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), DEADLINE_TICK_MS);
    return () => clearInterval(timer);
  }, [live]);
  const tag = rowDeadline({ defaultIndex, deadline, answered, now });
  if (tag === null) return null;
  return (
    <span
      className={`${css.tag} ${tag.soon ? css.soon : ''}${className ? ` ${className}` : ''}`}
      data-answer-row-deadline={id}
      data-soon={tag.soon ? 'true' : undefined}
    >
      {tag.words}
    </span>
  );
}
