

import type {
  CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent,
} from 'react';
import dock from '../ComposerDock.module.css';
import css from './EffortLook.module.css';
import type { ModelLabel } from './modelLabel';

function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** One stop on the slider, as ModelMenu's ladders carry it. */
export interface LookStop { id: string; word?: string; isDefault?: boolean; note?: string; hint?: string }

/** What ModelMenu has already worked out for its effort section, handed in whole. */
export interface EffortLookState {
  stops: readonly LookStop[];
  shown: number | null;
  here: number | null;
  dragStop: number | null;
  defaultStop: number;
  modeRow: LookStop | null;
  modeHere: boolean;
  hint: string | undefined;
  pickable: boolean;
  delivered: boolean;
  effortClosed: string | null;
  effortBlock: string | null;
  ladderAbsent: boolean;
  headTip: string;
  absence: string;
  valueText: string;
  currentEffort: string | null;
  onTrackDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTrackMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTrackUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTrackCancel: () => void;
  onTrackKey: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  pickStop: (index: number) => void;
  stopTip: (stop: LookStop) => string;
  tip: (text: string | null | undefined) => string | undefined;
  onPickEffort: (word: string) => void;
}

export default function EffortLook({ model, level, effort }: {
  model: ModelLabel | null;
  /** The level's drawn name ("Extra High"), or null when the row relays none. */
  level: string | null;
  effort: EffortLookState;
}): JSX.Element {
  const {
    stops, shown, here, dragStop, modeRow, modeHere, hint, pickable, delivered, effortClosed,
    effortBlock, ladderAbsent, headTip, absence, valueText, currentEffort, tip,
  } = effort;
  const n = Math.max(1, stops.length);
  /* A stop sits at the centre of its column, as today, so a stop and its word are one column and the pointer's column
   * is its stop. A segment fills its own column. */
  const centre = (i: number): string => `${((i + 0.5) / n) * 100}%`;
  const vars = { '--stops': String(n), '--reach': String((shown ?? 0) + 1) } as CSSProperties;

  return (
    <div className={css.section} style={vars} data-effort-section="">
      <div className={css.head} data-effort-head="" data-tip={tip(headTip)}>
        {model ? (
          <span className={css.model} data-effort-model={model.full}>
            <span className={css.modelName}>{model.name}</span>
            {model.version ? <span className={css.modelVersion}>{model.version}</span> : null}
          </span>
        ) : <span className={`mono ${dock.menuTitle}`}>Effort</span>}
        {currentEffort
          ? <span className={css.level} data-effort-current={currentEffort}>{level}</span>
          : <span className={`mono ${dock.effortValueAbsent}`}>{absence}</span>}
      </div>
      {effortBlock ? (
        <div className={dock.menuBlock} data-menu-block="effort">{effortBlock}</div>
      ) : null}
      {!effortBlock && effortClosed ? (
        <div className={dock.menuBlock} data-menu-block="effort-closed">{effortClosed}</div>
      ) : null}
      {ladderAbsent ? (
        <div className={`mono ${dock.effortValueAbsent} ${dock.effortLadderAbsent}`}>
          NO CODEX MODEL TO CARRY A LADDER
        </div>
      ) : (
        <div className={cn(css.scale, !pickable && css.scaleClosed)} data-stops={String(n)}>
          <div
            role="slider"
            tabIndex={0}
            aria-label="Effort"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={Math.max(0, stops.length - 1)}
            aria-valuenow={shown ?? undefined}
            aria-valuetext={valueText}
            aria-disabled={pickable ? undefined : true}
            className={css.track}
            data-effort-slider=""
            data-dragging={dragStop !== null ? '' : undefined}
            onPointerDown={effort.onTrackDown}
            onPointerMove={effort.onTrackMove}
            onPointerUp={effort.onTrackUp}
            onPointerCancel={effort.onTrackCancel}
            onKeyDown={effort.onTrackKey}
          >
            {stops.map((e, i) => (
              <span
                key={e.id}
                aria-hidden="true"
                className={cn(css.segment, shown !== null && i <= shown && css.segmentOn)}
                data-effort-thumb={shown === i ? e.id : undefined}
                style={{ '--i': String(i) } as CSSProperties}
              />
            ))}
            {
}
            {shown !== null ? (
              <span
                aria-hidden="true"
                className={css.pip}
                data-effort-pip={stops[shown].id}
                style={{ left: centre(shown) }}
              />
            ) : null}
          </div>
          <div className={css.stops}>
            {stops.map((e, i) => (
              <button
                key={e.id}
                type="button"
                tabIndex={-1}
                className={cn(
                  css.stop,
                  (dragStop ?? here) === i && css.stopHere,
                  effortClosed !== null && css.stopClosed,
                )}
                data-effort-row={e.id}
                aria-pressed={here === i}
                disabled={!delivered}
                aria-disabled={effortClosed !== null ? true : undefined}
                data-tip={tip(effort.stopTip(e))}
                onClick={() => effort.pickStop(i)}
              >
                {e.id}
                {e.isDefault ? <span className={dock.effortSrOnly}> (Default)</span> : null}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* THE FOOT, as today: the one short line for the level on show, and the Ultracode mode on a lane. */}
      <div className={dock.effortFoot}>
        {hint ? <span className={dock.effortHint} data-effort-hint="">{hint}</span> : null}
        {modeRow ? (
          <button
            type="button"
            className={cn(css.mode, modeHere && css.modeOn, effortClosed !== null && css.modeClosed)}
            data-effort-row={modeRow.id}
            aria-pressed={modeHere}
            disabled={!delivered}
            aria-disabled={effortClosed !== null ? true : undefined}
            data-tip={tip(effort.stopTip(modeRow))}
            onClick={() => { if (pickable && modeRow.word) effort.onPickEffort(modeRow.word); }}
          >
            {modeRow.id}
          </button>
        ) : null}
      </div>
    </div>
  );
}
