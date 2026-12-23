


import type { ReactNode } from 'react';
import { DEPARTING_CLASS, departingProps } from '../../lib/departures';
import { useEscapeCloses } from './ModelMenu';
import css from './ComposerDock.module.css';

export function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** The TUI's own singular/plural, so a count of one never reads "1 shells". */
export function countText(n: number, noun: string): string {
  const plural = noun.endsWith('s') ? `${noun}es` : `${noun}s`;
  return `${n} ${n === 1 ? noun : plural}`;
}



export function CountLabel({ text }: { text: string | null }): JSX.Element | null {
  if (text === null) return null;
  const m = /^(\d+)\s+(.+)$/.exec(text);
  if (!m) return <span className={css.countBody} aria-hidden="true"><span className={css.countWord}>{text}</span></span>;
  return (
    <span className={css.countBody} aria-hidden="true">
      <span className={css.countNum}>{m[1]}</span>
      <span className={css.countWord}>{m[2]}</span>
    </span>
  );
}

/** The solid robot's body: the outline robot's own rounded rect (x 2.5, y 5, 13 by 9, radius 2.5)
 *  with its two eyes (r 1 at 6.5,9 and 11.5,9) as even-odd holes. */
const SOLID_BODY = 'M5 5H13A2.5 2.5 0 0 1 15.5 7.5V11.5A2.5 2.5 0 0 1 13 14H5A2.5 2.5 0 0 1 2.5 11.5V7.5A2.5 2.5 0 0 1 5 5Z'
  + 'M7.5 9A1 1 0 1 0 5.5 9A1 1 0 1 0 7.5 9ZM12.5 9A1 1 0 1 0 10.5 9A1 1 0 1 0 12.5 9Z';



export function AgentMark(
  { kind, size, solid = false }: { kind: 'agent' | 'codex'; size: number; solid?: boolean },
): JSX.Element {
  const body = solid && kind === 'agent';
  return (
    <svg
      className={css.agentMark}
      width={size}
      height={size}
      viewBox="0 0 18 18"
      data-agent-mark={kind}
      data-agent-mark-solid={body ? '' : undefined}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="9" cy="2" r="1" fill="currentColor" />
      <path d="M9 3v2M2.5 9H1M15.5 9H17M5 14v2M13 14v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      {body ? <path d={SOLID_BODY} fill="currentColor" fillRule="evenodd" /> : null}
      <rect x="2.5" y="5" width="13" height="9" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      {body ? null : kind === 'agent' ? (
        <>
          <circle cx="6.5" cy="9" r="1" fill="currentColor" />
          <circle cx="11.5" cy="9" r="1" fill="currentColor" />
        </>
      ) : (
        <path d="M7 7.5 5.5 9 7 10.5M11 7.5 12.5 9 11 10.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}



export type ListKind =
  | 'shell' | 'monitor' | 'agent' | 'codex' | 'job' | 'background' | 'shells' | 'jobs' | 'item'
  /* The list of the lane's long jobs, which the running pill opens (lib/laneJobsPill). */
  | 'running';





export function SheetHeadGlyph({ kind }: { kind: 'shell' | 'monitor' | 'codex' | 'worker' }): JSX.Element {
  /* THE WORKER HEAD (WORKERBAR, 2026-08-23): the design's own running mark,
   * Glyph's `run` ring and core, redrawn all-clay for the head exactly as
   * the three marks above it are. It leads the workers sheet when the list
   * holds no codex round, because two brackets and a slash over a python
   * build would be the wrong drawing; a list with a codex round keeps the
   * codex mark it always had. */
  if (kind === 'worker') {
    return (
      <svg width="16" height="16" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r="34" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 10 }} />
        <circle cx="50" cy="50" r="13" style={{ fill: 'var(--clay)' }} />
      </svg>
    );
  }
  if (kind === 'codex') {
    return (
      <svg width="16" height="16" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <path d="M38 26 L16 50 L38 74" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 10, strokeLinejoin: 'round', strokeLinecap: 'round' }} />
        <path d="M62 26 L84 50 L62 74" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 10, strokeLinejoin: 'round', strokeLinecap: 'round' }} />
        <path d="M57 22 L43 78" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 10, strokeLinecap: 'round' }} />
      </svg>
    );
  }
  if (kind === 'shell') {
    return (
      <svg width="16" height="16" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <rect x="16" y="24" width="50" height="40" rx="5" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 7 }} />
        <rect x="36" y="44" width="50" height="40" rx="5" style={{ fill: 'var(--t-surface)', stroke: 'var(--clay)', strokeWidth: 7 }} />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect x="14" y="20" width="72" height="48" rx="5" style={{ fill: 'var(--t-surface)', stroke: 'var(--clay)', strokeWidth: 7 }} />
      <rect x="44" y="68" width="12" height="10" style={{ fill: 'var(--clay)' }} />
      <rect x="32" y="78" width="36" height="7" rx="2" style={{ fill: 'var(--clay)' }} />
      <rect x="26" y="32" width="28" height="5" style={{ fill: 'var(--clay)' }} />
      <rect x="26" y="44" width="18" height="5" style={{ fill: 'var(--clay)', opacity: 0.45 }} />
    </svg>
  );
}

export function ListSheet(
  { kind, label, heading, glyph, foot, tip, onClose, children, closeWord }: {
    kind: ListKind;
    /** The word the close control speaks for this list, where the internal
     *  kind id is not the word the surface uses (WORKERBAR item 4: the
     *  codex sheet draws WORKERS now, and its close control says so). */
    closeWord?: string;
    /** The sheet's accessible name. */
    label: string;
    

    heading: string;
    glyph: JSX.Element;
    /** Where the sheet's readings came from, reachable from the footer. */
    foot: string | null;
    tip: (text: string | null | undefined) => string | undefined;
    onClose: () => void;
    children: ReactNode;
  },
): JSX.Element {
  useEscapeCloses(onClose);

  return (
    <div
      className={css.taskCard}
      role="dialog"
      aria-label={label}
      data-list-sheet={kind}
    >
      <div className={css.taskHead}>
        <span className={css.sheetGlyph} aria-hidden="true">{glyph}</span>
        {
}
        <span className={css.taskName}>
          {/^\d/.test(heading)
            ? (
              <>
                <span className={css.taskNum}>{heading.split(' ')[0]}</span>
                <span className={css.taskWord}>{heading.split(' ').slice(1).join(' ')}</span>
              </>
            )
            : <span className={css.taskWord}>{heading}</span>}
        </span>
        <button
          type="button"
          className={`${css.taskClose} hit-target`}
          aria-label={`Close the ${closeWord ?? kind} list`}
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className={css.sheetList}>{children}</div>
      {foot !== null && <div
        className={`mono ${css.taskRaw}`}
        data-tip={tip(foot)}
        aria-label={foot === null ? 'Escape closes' : `Escape closes. ${foot}`}
      >
        <span className={css.sheetMeta}>{foot}</span>
      </div>}
    </div>
  );
}



/**
 * THE DATA ATTRIBUTES A SHEET ROW MAY CARRY BEYOND ITS NUMBER, each by name.
 *
 * The Background sheet's rows are addressed by their row key and their state
 * (`[data-bg-row]`, `data-state`), and the real app walk presses one by that
 * selector. scripts/check-real-walk-selectors.mjs proves every selector a walk
 * step uses has a mounted renderer, and it reads a JSX spread's attributes off
 * the spread's TYPE; an open record of `data-` keys names no attribute,
 * so the checker could never see `data-bg-row` (the S8 walk step measured it).
 * Naming them here is what makes them visible to it.
 */
export interface SheetItemAttrs {
  /** The Background sheet row's key (backgroundTypes BG_ATTR.row). */
  'data-bg-row'?: string;
  /** The row's state word (backgroundTypes BG_ATTR.state). */
  'data-state'?: string;
}

export function SheetItem(
  {
    n, heading, owner, figA, figB, name, itemTip, itemMeta, figureControl, tip,
    live = false, figAAbsent = false, figBAbsent = false,
    departing = false, onExitEnd, proof = null, onClick, attrs, below,
  }: {
    n: number;
    

    /** What this item is, on the first line, whole and wrapped. `heading` and
     *  not `title` for the reason `ListSheet` gives above. */
    heading: string;
    /** The item's own name, so one line on a sheet can be addressed by it. */
    name?: string;
    owner: string;
    figA: string;
    figB: string;
    itemTip?: string;
    itemMeta?: ReactNode;
    figureControl?: ReactNode;
    tip: (text: string | null | undefined) => string | undefined;
    live?: boolean;
    figAAbsent?: boolean;
    figBAbsent?: boolean;
    

    departing?: boolean;
    onExitEnd?: () => void;
    /** THE PROOF MARKER (WORKERBAR, 2026-08-23): the words a row wears when
     *  the estate is drawing it on something other than a process it saw.
     *  `reported, not yet measured` for a registered process no probe reached
     *  or one on another machine with a fresh heartbeat
     *  on the lane host. It leads the detail line so a narrow sheet clips
     *  the owner word and never the marker, and it is a DOM element of its
     *  own (`data-sb-proof`) so the drawing is what a test asserts. Null
     *  draws the row as it always drew: an observed process. */
    proof?: { word: string; text: string } | null;
    

    onClick?: () => void;
    /** The row's own data attributes, for a sheet whose rows are addressed by more than a
     *  number: the Background sheet's `data-bg-row` and `data-state`. Spread before the
     *  departure's props, so a departing row's own marks always win. Typed by NAME
     *  ({@link SheetItemAttrs}), because the walk's selector check reads a spread's
     *  attributes off its type and an open `data-${string}` record names none. */
    attrs?: Readonly<SheetItemAttrs>;
    

    below?: ReactNode;
  },
): JSX.Element {
  return (
    <button
      type="button"
      className={cn(css.workItem, figureControl !== undefined && css.workItemWithControl,
        departing && DEPARTING_CLASS)}
      data-list-item={n}
      data-list-name={name}
      data-sb-live={live ? '' : undefined}
      data-sb-proof={proof?.word}
      data-tip={tip(itemTip)}
      aria-label={tip(itemTip)}
      onClick={onClick}
      {...attrs}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <span className={`mono ${css.listNum}`}>{n}</span>
      <span className={css.workItemName}>{heading}</span>
      {figureControl ?? (
        <span className={`mono ${css.itemFigA}`} data-sb-absent={figAAbsent ? '' : undefined}>
          {
}
          {figA}
        </span>
      )}
      <span className={`mono ${css.listOwner}`}>
        {proof !== null ? (
          <>
            <span className={css.proofMark} data-proof-mark={proof.word}>{proof.text}</span>
            {' · '}
          </>
        ) : null}
        {owner}
      </span>
      {figureControl === undefined ? (
        <span className={`mono ${css.itemFigB}`} data-sb-absent={figBAbsent ? '' : undefined}>
          {figB}
        </span>
      ) : null}
      {below !== undefined && below !== null ? <span className={css.itemBelow}>{below}</span> : null}
      {itemMeta !== undefined ? <span className={css.sheetMeta}>{itemMeta}</span> : null}
    </button>
  );
}
