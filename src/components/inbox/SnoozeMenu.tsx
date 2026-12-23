


import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import {
  pickValue, readPickValue, returnWords, snoozeChoices, tomorrowMorning, type SnoozeChoiceId,
} from '../../lib/inboxSnooze';
import css from './SnoozeMenu.module.css';

/** The menu of times, in the flow under the note. */
export function SnoozeMenu({ onSnooze, onClose, now: given }: {
  onSnooze: (until: number) => void;
  /** Close without snoozing; focus goes back to the note's row. */
  onClose: () => void;
  now?: number;
}): JSX.Element {
  /* THE TIMES ARE TAKEN ONCE, when the menu opens, so a choice does not move
   * under his pointer while he reads it. */
  const [now] = useState(() => given ?? Date.now());
  const [picking, setPicking] = useState(false);
  const [value, setValue] = useState(() => pickValue(tomorrowMorning(now)));
  const [why, setWhy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const choices = snoozeChoices(now);

  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('[data-snooze-choice]')?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (picking) box.current?.querySelector<HTMLInputElement>('[data-snooze-pick]')?.focus({ preventScroll: true });
  }, [picking]);

  /* THE MENU'S OWN KEYS: up and down walk the choices, Escape closes it. Every
   * key stays in here, so the inbox's own letters never act behind the menu. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.target instanceof HTMLInputElement) return;
    const buttons = [...(box.current?.querySelectorAll<HTMLButtonElement>('[data-snooze-choice]') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(buttons.length - 1, at + 1) : Math.max(0, at - 1);
    event.preventDefault();
    buttons[next]?.focus();
  };

  /* A MENU LEFT OPEN PAST ITS OWN TIMES. The times are taken when the menu
   * opens, and the inbox pane keeps it open for as long as he leaves it. A
   * choice pressed after its time had passed used to snooze to the past, which
   * the store refuses in silence: the menu closed and the note stayed, with no
   * word. So a choice already due is worked out again from the moment of the
   * press, and it means what its label says then. */
  const freshUntil = (id: SnoozeChoiceId, until: number): number => {
    const pressed = Date.now();
    if (until > pressed) return until;
    return snoozeChoices(pressed).find((choice) => choice.id === id)?.until ?? until;
  };

  const pick = () => {
    const until = readPickValue(value);
    if (until === null) { setWhy('Enter a date and a time.'); return; }
    if (until <= Date.now()) { setWhy('Pick a time later than now.'); return; }
    onSnooze(until);
  };

  return (
    <div
      ref={box}
      className={css.menu}
      role="group"
      aria-label="Snooze until"
      data-snooze-menu=""
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
    >
      <p className={css.title}>Snooze until</p>
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          className={css.choice}
          data-snooze-choice={choice.id}
          data-snooze-until={String(choice.until)}
          onClick={() => onSnooze(freshUntil(choice.id, choice.until))}
        >
          <span className={css.label}>{choice.label}</span>
          <span className={css.when}>{returnWords(choice.until, now)}</span>
        </button>
      ))}
      <button
        type="button"
        className={css.choice}
        data-snooze-choice="pick"
        aria-expanded={picking}
        onClick={() => setPicking((was) => !was)}
      >
        <span className={css.label}>Pick a time</span>
      </button>
      {picking && (
        <form
          className={css.pick}
          noValidate
          onSubmit={(event) => { event.preventDefault(); pick(); }}
        >
          <input
            type="datetime-local"
            className={css.field}
            data-snooze-pick=""
            aria-label="Date and time to bring this note back"
            min={pickValue(now)}
            value={value}
            onChange={(event) => { setValue(event.target.value); setWhy(null); }}
          />
          <button type="submit" className={css.go} data-snooze-pick-go="">Snooze</button>
          {why !== null && <p className={css.why} role="alert" data-snooze-why="">{why}</p>}
        </form>
      )}
    </div>
  );
}

/** One snoozed note, as the Snoozed list draws it. */
export interface SnoozedRow {
  key: string;
  headline: string;
  until: number;
}

/** EVERY SNOOZED NOTE, with when it comes back and the one press that brings
 *  it back now, so nothing he snoozed is ever hidden for good. */
export function SnoozedList({ rows, now, onUnsnooze }: {
  rows: readonly SnoozedRow[];
  now: number;
  onUnsnooze: (key: string) => void;
}): JSX.Element {
  return (
    <ul className={css.list} data-snoozed-list={String(rows.length)} aria-label="Snoozed notes">
      {rows.map((row) => (
        <li key={row.key} className={css.item} data-snoozed-item="">
          <span className={css.words}>
            <span className={css.headline} data-snoozed-headline="">{row.headline}</span>
            <span className={css.back} data-snoozed-when="">{`Back ${returnWords(row.until, now)}.`}</span>
          </span>
          <button
            type="button"
            className={css.unsnooze}
            data-snoozed-unsnooze=""
            aria-label={`Unsnooze: ${row.headline}`}
            onClick={() => onUnsnooze(row.key)}
          >
            Unsnooze
          </button>
        </li>
      ))}
    </ul>
  );
}
