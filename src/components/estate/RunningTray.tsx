


import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { RunningAgent } from '../../lib/estateRunning';
import { useTip } from '../../lib/tips';
import { useLaneNames } from '../../lib/laneNames';
import Plate from '../avatar/Plate';
import css from './RunningTray.module.css';

export function RunningTray({ rows, gap, onOpen }: {
  rows: readonly RunningAgent[];
  /** One plain sentence when some tasks could not be read, or null. */
  gap: string | null;
  onOpen: (agentId: string) => void;
}): JSX.Element {
  const tip = useTip();
  const namer = useLaneNames();
  const list = useRef<HTMLDivElement>(null);

  /* THE KEYBOARD LANDS ON THE FIRST ROW when the tray opens, the inbox tray's own habit, so Enter
   * opens the first lane and the arrows move from there. Focus never scrolls the page. */
  useEffect(() => {
    list.current?.querySelector<HTMLButtonElement>('[data-estate-running-agent]')?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-estate-running-agent]') ?? [])];
    const at = buttons.findIndex((button) => button === document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? Math.min(buttons.length - 1, at + 1) : Math.max(0, at - 1);
    buttons[next].focus();
  };

  /* AN EMPTY LIST STILL SAYS WHAT COULD NOT BE READ (polish item 6, 2026-09-25): with no row to
   * hang it under, the gap line used to be dropped, so a machine whose tasks could not be read
   * looked exactly like a quiet estate. */
  if (rows.length === 0) {
    return (
      <div data-estate-tray="running">
        <p className={css.empty} data-estate-running-empty="">No agent is working right now.</p>
        {gap !== null && <p className={css.gap} data-estate-running-gap="">{gap}</p>}
      </div>
    );
  }

  return (
    <div ref={list} className={css.list} data-estate-tray="running" onKeyDown={onKeyDown}>
      {rows.map((row) => {
        const name = namer.name(row.lane, row.name, row.host);
        const place = row.where === null ? row.project : `${row.project} · ${row.where}`;
        const said = [
          `Open ${name}.`,
          row.task === null ? null : `${row.task}.`,
          row.machine === null ? null : `On ${row.machine}.`,
          row.elapsed === null ? null : `Running for ${row.elapsed}.`,
        ].filter((part): part is string => part !== null).join(' ');
        return (
          <button
            key={row.id}
            type="button"
            className={css.row}
            data-estate-running-agent={row.id}
            aria-label={said}
            onClick={() => onOpen(row.id)}
          >
            <span className={css.plate} data-estate-running-plate="" aria-hidden="true">
              <Plate kind="agent" id={row.id} size={26} />
            </span>
            <span className={css.who}>
              <span className={css.name}>{name}</span>
              <span className={css.place} data-estate-running-place="">{place}</span>
            </span>
            {row.task === null
              ? <span aria-hidden="true" />
              : <span className={css.task} data-estate-running-task="" data-tip={tip(row.task)}>{row.task}</span>}
            {row.elapsed === null
              ? <span aria-hidden="true" />
              : <span className={`mono ${css.elapsed}`} data-estate-running-elapsed="">{row.elapsed}</span>}
          </button>
        );
      })}
      {gap !== null && <p className={css.gap} data-estate-running-gap="">{gap}</p>}
    </div>
  );
}
