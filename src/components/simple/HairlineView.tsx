

import { Fragment, useEffect, useRef, useState, type RefObject } from 'react';
import { DAY_WORDS, type DayGroup, type DayItem, type DayStep } from '../../lib/laneTimeline';
import type { RoadmapDoor } from '../../lib/roadmapSide';
import css from './HairlineView.module.css';

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

function Tick({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** The run's ring: a quiet track and a quarter arc in clay, the band's own. */
function Ring(): JSX.Element {
  return (
    <svg className={css.ring} viewBox="0 0 10 10" aria-hidden="true">
      <circle className={css.ringTrack} cx="5" cy="5" r="4.1" fill="none" strokeWidth="1.3" />
      <circle className={css.ringArc} cx="5" cy="5" r="4.1" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="6.44 19.32" />
    </svg>
  );
}

function Mark({ mark }: { mark: DayItem['mark'] }): JSX.Element {
  switch (mark) {
    case 'gold': return <i className={css.gold} aria-hidden="true" data-day-mark="gold" />;
    case 'tick': return <span className={css.tick} data-day-mark="tick"><Tick size={12} /></span>;
    case 'ring': return <Ring />;
    default: return <i className={css.hollow} aria-hidden="true" data-day-mark="hollow" />;
  }
}

function Step({ step }: { step: DayStep }): JSX.Element {
  const live = step.mark === 'now' || step.mark === 'wait';
  return (
    <div className={cx(css.step, live && css.stepNow)} data-day-step={step.mark}>
      <span className={css.stepMark} aria-hidden="true">
        {step.mark === 'done' ? <Tick size={10} /> : live ? <i className={css.nowDot} /> : <i className={css.dash} />}
      </span>
      <span className={css.stepWords}>
        <span className={css.stepName}>{step.words}</span>
        {step.at !== null && <span className={css.stepAt}>{step.at}</span>}
        {live && step.action !== null && <span className={css.stepAction}>{step.action}</span>}
      </span>
    </div>
  );
}

export interface HairlineViewProps {
  /** The lane's day, decided by lib/laneTimeline `laneDay`. */
  items: readonly DayItem[];
  /** The band that opened it: a press on the band is the band's own (it closes the list), never a press outside. */
  bandRef: RefObject<HTMLElement>;
  /** Opens what an item names: the lane's question in the chat, a note of his inbox or a file in the one sheet. */
  onOpen: (door: RoadmapDoor) => void;
  /** Closes the list. */
  onClose: () => void;
}

export default function HairlineView({ items, bandRef, onOpen, onClose }: HairlineViewProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);

  /* ESC AND A PRESS OUTSIDE CLOSE IT. Esc is read before anything under it, so it closes the list and nothing else;
   * while the one sheet stands over the list, Esc is the sheet's. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (ref.current?.parentElement?.querySelector('[data-lane-sheet]')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target === null || ref.current?.contains(target) || bandRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [onClose, bandRef]);

  const press = (item: DayItem) => {
    if (item.door !== null && item.door.kind !== 'question') {
      onOpen(item.door);
      onClose();
      return;
    }
    setNote((open) => (open === item.key ? null : item.key));
  };

  /* The groups, in order, each its run of items. */
  const groups: Array<{ group: DayGroup; items: DayItem[] }> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.group === item.group) last.items.push(item);
    else groups.push({ group: item.group, items: [item] });
  }

  return (
    <div ref={ref} className={css.view} role="region" aria-label={DAY_WORDS.name} data-hairline-view="">
      <div className={css.list} data-hairline-list="">
        {groups.map(({ group, items: run }) => (
          <div key={group} className={css.group} data-day-group={group}>
            {run.map((item) => {
              const pressable = item.note !== null || item.door !== null;
              const body = (
                <>
                  <span className={css.when}>{item.when}</span>
                  <span className={css.mark}><Mark mark={item.mark} /></span>
                  <span className={css.title}>
                    <span className={css.words}>{item.title}</span>
                    {item.minutes !== null && <span className={css.minutes}>{item.minutes}</span>}
                  </span>
                </>
              );
              const open = note === item.key;
              return (
                <Fragment key={item.key}>
                  {pressable ? (
                    <button
                      type="button"
                      className={cx(css.row, css.press, css[item.group], open && css.rowOpen)}
                      aria-expanded={item.door !== null && item.door.kind !== 'question' ? undefined : open}
                      data-day-item={item.group}
                      data-day-key={item.key}
                      onClick={() => press(item)}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={cx(css.row, css[item.group])} data-day-item={item.group} data-day-key={item.key}>{body}</div>
                  )}
                  {open && (
                    <div className={css.note} data-day-note={item.key}>
                      <span>{item.note}</span>
                      {item.door?.kind === 'question' && (
                        <button
                          type="button"
                          className={css.noteKey}
                          data-day-to-question=""
                          onClick={() => { onOpen({ kind: 'question' }); onClose(); }}
                        >
                          {DAY_WORDS.toQuestion}
                        </button>
                      )}
                    </div>
                  )}
                  {item.steps.length > 0 && (
                    <div className={css.steps} data-day-steps="">
                      {item.steps.map((step) => <Step key={step.key} step={step} />)}
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
