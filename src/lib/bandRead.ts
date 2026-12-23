


import { useLayoutEffect, useRef } from 'react';
import type { StripModel, StripRead, StripWindowRow } from '../components/composer/StatusStrip';
import { toneVar } from './headroom';
import { statuslineRead, type StatuslineRead } from './chrome';
import { modelWordCut } from './modelName';
import { CUT_MARK } from './cutMark';

/** Does this reading carry a figure the strip can typeset? The formula the
 *  dock has always used for its typeset gate, in one place. */
export function readTypeset(read: StatuslineRead): boolean {
  return read.ctx !== null
    || read.fiveHour.left !== null || read.sevenDay.left !== null
    || read.fable.left !== null
    || (read.monthly?.left ?? null) !== null;
}

/** Is this model word whole, and so drawable on a door? A word carrying the
 *  cut, or ending on the dot a cut leaves, is the pane running out, not a
 *  model the lane named. */
export function modelWhole(model: string | null): boolean {
  return model !== null && model.trim() !== '' && !modelWordCut(model);
}

/** Does this reading name an instrument the band can draw without a figure:
 *  a seat, or a whole model word? */
export function readNames(read: StatuslineRead): boolean {
  return read.seat !== null || modelWhole(read.model);
}

/** The band's reading state, from the three facts the dock has. */
export type BandReadState =
  /** No statusline row on screen: the band's absence arms. */
  | 'absent'
  /** The live mirror carries a figure: typeset from it. */
  | 'typeset'
  /** The live mirror is unreadable and an earlier parsed frame stands in. */
  | 'held'
  /** The live mirror has settled with no figure but names a seat or a model:
   *  draw those, and no meters. */
  | 'named'
  /** A fresh or nameless mirror: the loader, never raw bytes. */
  | 'warming';

export interface BandReadInput {
  /** The published mirror for the pane, or null when no row is on screen. */
  live: string | null;
  /** The last frame a figure parsed out of, for this pane, or null. */
  held: string | null;
  /** Whether the published mirror has stood past the hold's settle window. */
  settled: boolean;
}

export function bandReadState(input: BandReadInput): BandReadState {
  if (input.live === null) return 'absent';
  const read = statuslineRead(input.live);
  if (readTypeset(read)) return 'typeset';
  if (input.held !== null) return 'held';
  if (input.settled && readNames(read)) return 'named';
  return 'warming';
}

/** THE WORDS A METER THAT CANNOT READ SAYS (pitch 2, 1 Nov 2026). Drawn in the strip's existing absent slot, one line
 *  per bar, so a bar with nothing to show is told from a bar that is only short of room. */
export const USAGE_UNREAD = 'Usage unread';

/** Does the usage slot owe the operator these words? True for a settled row that names a seat or a model and carries no
 *  figure (`named`), and for a typeset row whose every usage window has no figure, no cut mark and no tombstone.
 *  False for `absent`, `warming` and `held`, which keep their own drawing, and for a bar only short of room: the width
 *  ladder drops windows after this is decided, so room is never a reading. */
export function usageUnread(input: {
  state: BandReadState;
  windows: readonly { left: number | null; tomb: boolean; pct: string }[];
}): boolean {
  if (input.state === 'named') return true;
  if (input.state !== 'typeset') return false;
  return input.windows.length > 0
    && input.windows.every((w) => w.left === null && !w.tomb && w.pct !== CUT_MARK);
}

type Figures = { model: StripModel | null; read: StripRead | null };

function hasFigure(row: StripWindowRow): boolean {
  return row.left !== null || (row.key === 'api' && row.pct !== 'n/a');
}

interface BandRecovery {
  subject: string;
  rowAccount: string | null;
  meterAccount: string | null;
  gap: number | null;
  heldMirror: boolean;
  unavailable: boolean;
  units: { model: boolean; fiveHour: boolean; sevenDay: boolean };
  omitWindow: (key: string) => boolean;
}

interface DrawnFigures extends Figures {
  subject: string;
  rowAccount: string | null;
  meterAccount: string | null;
  since: number | null;
}

/** Keep the figures the bar actually showed, including readings supplied by an account meter. */
export function useRecoveringFigures(o: BandRecovery, current: Figures): Figures & { since: number | null; heldContext: boolean } {
  const last = useRef<DrawnFigures | null>(null);
  const old = last.current;
  const same = old?.subject === o.subject && !(o.rowAccount && old.rowAccount && o.rowAccount !== old.rowAccount)
    && !(o.meterAccount && old.meterAccount && o.meterAccount !== old.meterAccount);
  const gap = same && !o.unavailable ? o.gap ?? old.since : null;
  let shown = current;
  let heldContext = false;
  let since: number | null = null;
  if (old && gap !== null) {
    // The old handle can still have a scan. Only the replacement can refresh a figure.
    const live = o.gap !== null || o.heldMirror ? { model: null, read: null } : current;
    const ctx = live.read?.ctx ? null : old.read?.ctx;
    const model = live.model ? null : old.model;
    const missing = old.read?.windows.filter((row) => hasFigure(row) && !o.omitWindow(row.key)
      && !live.read?.windows.some((w) => w.key === row.key && (hasFigure(w) || w.tomb))) ?? [];
    if (model || ctx || missing.length) {
      since = gap;
      heldContext = !!ctx;
      const base = live.read ?? old.read;
      const windows = (live.read?.windows ?? []).filter((w) => !missing.some((m) => m.key === w.key));
      const order = [...new Set([...(old.read?.windows ?? []), ...windows].map((w) => w.key))];
      const merged = [...windows, ...missing.map((w) => ({ ...w, pctColor: toneVar('unknown') }))];
      merged.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      shown = {
        model: live.model ?? (model && { ...model, open: false, disabled: true }),
        read: base && {
          ...base, ctx: live.read?.ctx ?? (ctx ? { ...ctx, color: toneVar('unknown') } : null),
          windows: merged, absent: merged.some(hasFigure) ? null : base.absent,
        },
      };
    }
  }
  useLayoutEffect(() => {
    const model = o.units.model ? shown.model : null;
    last.current = o.unavailable ? null : {
      subject: o.subject, rowAccount: o.rowAccount ?? (same ? old.rowAccount : null),
      meterAccount: o.meterAccount ?? (same ? old.meterAccount : null), since, model,
      read: shown.read && { ...shown.read, windows: shown.read.windows.filter((w) =>
        (w.key !== '5h' || o.units.fiveHour) && (w.key !== '7d' || o.units.sevenDay)
        && (w.key !== 'scoped:fable' || model?.glyph === 'fable')) },
    };
  });
  return { ...shown, since, heldContext };
}
