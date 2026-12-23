

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import css from './ManyLanes.module.css';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useTip } from '../../lib/tips';
import {
  searchLanes, toLine, toLineSpoken, type ManyFailure, type ManyLane, type PickerList,
} from '../../lib/manyLanes';

/** The door's one sentence, its spoken name and its tip. */
export const MANY_DOOR_WORDS = 'Also send to other agents';



function PlusMark(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.3" strokeLinecap="round">
      <path d="M6 2.75v6.5M2.75 6h6.5" />
    </svg>
  );
}

/** THE DOOR beside Send. `open` while the picker stands; `count` is the lanes picked (1 for this lane). */
export function ManyDoor({ open, count, onPress, doorRef }: {
  open: boolean;
  count: number;
  onPress: () => void;
  doorRef?: React.Ref<HTMLButtonElement>;
}): JSX.Element {
  const tip = useTip();
  return (
    <button
      ref={doorRef}
      type="button"
      className={css.doorSend}
      data-many-door=""
      aria-label={MANY_DOOR_WORDS}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-picked={count > 1 ? String(count) : undefined}
      data-tip={tip(MANY_DOOR_WORDS)}
      /* The press keeps the caret where it was until the picker takes the keyboard. */
      onMouseDown={(event) => { event.preventDefault(); }}
      onClick={onPress}
    >
      <PlusMark />
    </button>
  );
}

/** One row of the picker. */
function LaneRow({ lane, checked, locked, onToggle, note }: {
  lane: ManyLane;
  checked: boolean;
  locked?: boolean;
  onToggle?: () => void;
  note?: string;
}): JSX.Element {
  return (
    <label className={locked ? `${css.row} ${css.rowLocked}` : css.row} data-many-lane={lane.lane}>
      <input
        type="checkbox"
        className={css.check}
        checked={checked}
        disabled={locked}
        onChange={onToggle}
        data-many-check=""
      />
      <span className={css.name}>{lane.name}</span>
      {note ? <span className={css.note}>{note}</span> : null}
    </label>
  );
}

/**
 * THE PICKER. It edits a copy of the pick: Enter, or Done, hands the copy to `onConfirm`; Escape, a press outside it, or
 * a second press of the door hands nothing back, so the pick is exactly as it was.
 */
export function LanePicker({ list, picked, onConfirm, onClose, doorRef }: {
  list: PickerList;
  /** The lanes picked now, the lane he is in first. */
  picked: readonly ManyLane[];
  onConfirm: (lanes: ManyLane[]) => void;
  onClose: () => void;
  /** The door, so a press on it is the door's toggle and not a press outside. */
  doorRef?: React.RefObject<HTMLButtonElement>;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(picked.map((lane) => lane.key)));
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => searchLanes(list.groups, query), [list.groups, query]);
  const first = list.first;

  /* Escape closes it from wherever the keyboard is, and closes only it (lib/escapeLayer): nothing changed. */
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => armEscapeLayer(() => closeRef.current()), []);
  /* A press outside it closes it with nothing changed; the door's own press toggles it. */
  useEffect(() => {
    const down = (event: MouseEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (target === null || panelRef.current?.contains(target) || doorRef?.current?.contains(target)) return;
      closeRef.current();
    };
    document.addEventListener('mousedown', down, true);
    return () => document.removeEventListener('mousedown', down, true);
  }, [doorRef]);
  useLayoutEffect(() => { searchRef.current?.focus({ preventScroll: true }); }, []);

  const toggle = (key: string): void => {
    setChosen((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  /** Every lane the copy holds, the lane he is in first, then in the picker's own order. */
  const confirm = (): void => {
    const all = [...(first ? [first] : []), ...list.groups.flatMap((group) => group.lanes)];
    onConfirm(all.filter((lane) => lane === first || chosen.has(lane.key)));
  };
  const count = (first ? 1 : 0) + list.groups.reduce((n, group) => n + group.lanes.filter((l) => chosen.has(l.key)).length, 0);

  /* THE KEYS: Enter confirms from anywhere in it; the arrows walk the search field and the boxes. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      confirm();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const stops = [searchRef.current, ...Array.from(panelRef.current?.querySelectorAll<HTMLInputElement>('input[data-many-check]:not(:disabled)') ?? [])]
      .filter((el): el is HTMLInputElement => el !== null);
    const at = stops.findIndex((el) => el === document.activeElement);
    if (at < 0) return;
    const next = stops[Math.min(stops.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))];
    event.preventDefault();
    next?.focus({ preventScroll: false });
  };

  return (
    <div className={`${css.wrap} ${css.wrapRight}`} data-many-picker="">
      <div ref={panelRef} role="dialog" aria-label="Send to more agents" className={css.panel} onKeyDown={onKeyDown}>
        <div className={css.head}>
          <input
            ref={searchRef}
            type="text"
            className={css.search}
            value={query}
            placeholder="Search agents"
            aria-label="Search agents"
            spellCheck={false}
            autoComplete="off"
            data-many-search=""
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className={css.list} data-many-list="">
          {first ? (
            <div className={css.group} role="group" aria-label="This agent">
              <LaneRow lane={first} checked locked note={`${first.project}, this lane`} />
            </div>
          ) : null}
          {shown.map((group) => (
            <div key={group.projectId} className={css.group} role="group" aria-label={group.project}>
              <div className={css.groupHead} aria-hidden="true">{group.project}</div>
              {group.lanes.map((lane) => (
                <LaneRow key={lane.key} lane={lane} checked={chosen.has(lane.key)} onToggle={() => toggle(lane.key)} />
              ))}
            </div>
          ))}
          {shown.length === 0 ? <p className={css.none} data-many-none="">No other agent is called that.</p> : null}
        </div>
        <div className={css.foot}>
          <span className={css.count} data-many-count="">{count > 1 ? `${count} agents` : 'This agent only'}</span>
          <button type="button" className={css.done} data-many-done="" onClick={confirm}>Done</button>
        </div>
      </div>
    </div>
  );
}

 
export function ManyToLine({ lanes, onOpen, onAlone }: {
  lanes: readonly ManyLane[];
  onOpen: () => void;
  onAlone: () => void;
}): JSX.Element {
  const tip = useTip();
  const words = toLine(lanes);
  return (
    <div className={css.toLine} data-many-to="">
      <button
        type="button"
        className={css.toWords}
        data-many-to-open=""
        aria-label={toLineSpoken(lanes)}
        data-tip={tip('Change the agents')}
        onMouseDown={(event) => { event.preventDefault(); }}
        onClick={onOpen}
      >
        {words}
      </button>
      <button
        type="button"
        className={css.alone}
        data-many-alone=""
        onMouseDown={(event) => { event.preventDefault(); }}
        onClick={onAlone}
      >
        This agent only
      </button>
    </div>
  );
}

/** THE LINES UNDER THE BOX: one per lane whose send failed, each with its one Try again, and one way to take them away. */
export function ManyFailLines({ failures, onRetry, onDismiss }: {
  failures: readonly ManyFailure[];
  onRetry: (failure: ManyFailure) => void;
  onDismiss: (recordIds: readonly string[]) => void;
}): JSX.Element | null {
  if (failures.length === 0) return null;
  const records = [...new Set(failures.map((failure) => failure.recordId))];
  return (
    <div className={css.fails} role="status" data-many-fails="">
      {failures.map((failure) => (
        <div key={`${failure.recordId}/${failure.key}`} className={css.fail} data-many-fail={failure.name}>
          <span className={css.failWords}>
            <span className={css.failLead}>{`Not sent to ${failure.name}:`}</span>
            {` ${failure.why}`}
          </span>
          <button
            type="button"
            className={css.retry}
            data-many-retry=""
            aria-label={`Try sending to ${failure.name} again`}
            onClick={() => onRetry(failure)}
          >
            Try again
          </button>
        </div>
      ))}
      <button
        type="button"
        className={css.dismiss}
        data-many-dismiss=""
        aria-label="Take these lines away"
        onClick={() => onDismiss(records)}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor"
          strokeWidth="1.2" strokeLinecap="round">
          <path d="M2 2l6 6M8 2L2 8" />
        </svg>
      </button>
    </div>
  );
}
