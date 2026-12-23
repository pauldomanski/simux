/* Account rows share one fixed grid across both runtime groups.
 * Usage stays in its window column. Holds suppress figures; reset labels and
 * times stay in RESET. Row actions retain their existing controller rails.
 */

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { SEAT_TICK_MS } from '../../lib/estateInstruments';
import {
  ageLabel, ageShort, batteryState, bindingLeft, meteredWindows, percentText,
  resetClockText, resetParts, resetText, spentFor, untilShort, untilText, windowLabel, windowShort,
  type WindowKey,
} from '../../lib/headroom';
import Battery from './Battery';
import {
  planLabel,
  fetchSeatUsage, isCurrentSeat,
  NO_MACHINE, seatHostFor, useLaneSeatIdentity, useBoxSeatChoices,
  meterLine, orderSeats, seatPolledAge, seatWindow, seatWindowAge, seatWindowFreshness,
  seatWindowState,
  seatWindowNote, windowAgeText,
  type Seat, type SeatUsage, type WindowFreshness,
  type WindowReset,
} from '../../lib/seats';
import css from './AccountSwitcher.module.css';
import { useTip } from '../../lib/tips';
import { seatStanding, standingWord } from '../../lib/seatStanding';
import { windowTone } from '../../lib/usagePanel';
import { plainHold, plainState } from '../../lib/accountWords';
import type { BatteryReading } from '../TopBarBattery';
import hostStyles from '../terminal/AnswersPane.module.css';
import { isPublicEdition } from '../../lib/edition';

/** What a press on another account says: a running agent stays on the account it was added with. */
const MOVE_REFUSED = 'Each agent keeps the account it was added with. To use another account, add an agent with it.';
import { machineHasNoSeats } from '../../lib/seatsEmpty';
import { SeatsEmpty } from '../estate/SeatsEmpty';
import { useLaneNames } from '../../lib/laneNames';



interface SeatConfirmation {
  name: string;
}






const ESTATE_HOST = '';

type AccountFailureContext = 'meter';

const GENERIC_ACCOUNT_FAILURE = 'SIMUX could not finish the account action. Try again.';

const ACCOUNT_FAILURE_COPY = {
  meter: 'SIMUX could not read the account meter. Try again.',
} satisfies Record<AccountFailureContext, string>;

const ACCOUNT_TRANSPORT_COPY = {
  meter: 'SSH is not installed on this Mac, so the account meter could not be read.',
} satisfies Record<AccountFailureContext, string>;

function accountFailureContext(value: unknown): value is AccountFailureContext {
  return typeof value === 'string' && Object.hasOwn(ACCOUNT_FAILURE_COPY, value);
}

function outcomeKind(outcome: unknown): unknown {
  return outcome && typeof outcome === 'object' && 'kind' in outcome
    ? (outcome as { kind?: unknown }).kind
    : null;
}

/** AccountSwitcher owns every sentence shown for a failed account read. */
export function accountFailureSentence(context: unknown, outcome: unknown): string {
  if (!accountFailureContext(context)) return GENERIC_ACCOUNT_FAILURE;
  if (outcomeKind(outcome) === 'transportMissing') return ACCOUNT_TRANSPORT_COPY[context];
  return ACCOUNT_FAILURE_COPY[context];
}

interface Props {
  /** The project host, blank for the workspace server. It decides what a pick
   *  DOES (see `ESTATE_HOST`); the list is read from the estate either way. */
  host: string;
  /** The lane's own terminal pane, for the sign in a named host gets instead
   *  of a rotation: `/login` is typed into it and the link is read back off
   *  its screen. Absent in the embedded battery and wherever no pane is
   *  attached, where a named host pick says so instead of sending. */
  ptyId?: string;
  /** The lane being moved. Empty disables the whole surface: no read goes out,
   *  no list stands, and the panel says NO LANE instead of pretending to a
   *  round trip nobody started. */
  lane: string;
  /**
   * Which family of accounts to list, from the lane's declared runtime through
   * `seatFamily`. A Codex lane lists Codex seats.
   *
   * IT IS A PROP AND NOT READ OFF THE LANE'S STATUSLINE, deliberately. The dock
   * also reads a family off the row the pane is showing
   * (`StatuslineRead.family`), and that one answers a different question: what
   * SHAPE is the row I am typesetting. It has no null - a read of nothing
   * DEFAULTS to `claude`, which is the safe answer for drawing windows and the
   * wrong one for choosing an account list, because it would offer a Codex lane
   * five Claude seats every time the pane had not painted yet. This panel opens
   * on exactly those states: the ACCOUNTS button is enabled on a dead lane on
   * purpose, because the meter is reachable when the lane is not.
   */
  family: string;
  /** The seat the LANE says it is on, off its own statusline. Null when it has
   *  not said, and shown as such: see `statuslineSeat`. */
  currentSeat: string | null;
  onClose: () => void;
  

  embed?: boolean;
  /** Host-scoped battery feed, shared with the top bar dial. */
  batteryReading?: BatteryReading;
  /** The rows EVERY column's width is measured from, when a HOST composes more than one of these
   *  panels and has to keep them on one column grid. `TopBarBattery` mounts one embedded panel per
   *  family and an embedded panel never reads the other family, so only the host can see both
   *  lists. It was the name column alone at 11:1xZ on 2026-09-17; the reset column joined it at
   *  12:5xZ, when a section with a spent session went wide and its sibling did not and the two
   *  tables ended 443 points apart. One list, so there is one answer for every track.
   *  Omitted, the panel measures its own two lists. */
  widthGroups?: readonly { seats: readonly Seat[]; family: string; host?: string | null }[];
  

  rowFoot?: (seat: Seat, family: string) => ReactNode;
  

  rowTag?: RowTag;
}

/** A host's tag inside a row: what it draws after the name, and the widest it can draw, in px. */
export interface RowTag {
  draw: (seat: Seat, family: string) => ReactNode;
  px: (seat: Seat, family: string) => number;
}

/**
 * One window's slot: the short name, the drawn battery, the number.
 *
 * The battery and the number are the SAME reading rendered twice, deliberately:
 * the number is the figure he scans for and the battery carries the one thing a
 * percentage cannot say by itself, which is whether the window was read at all.
 * They take their colour from the same `tone`/`batteryState` pair over the same
 * value, so they cannot disagree.
 */
function BatSlot({ window: key, left, freshness, minutesAgo, note, slim = false, back = null }: {
  window: WindowKey;
  left: number | null;
  /** The back at clock after the figure (`trayBackAt`), or null. The seats tray's five hour cell only. */
  back?: string | null;
  /** THE SLIM METER, the seats tray's (tile 7 of the nine screens, passed 8 Oct 2026 at 03:53Z): one 2px line, its
   *  filled part the reading in the reading's tone, in place of the battery, at the battery's own width so every
   *  column stays where it was. Only the tray asks for it; the bottom band keeps ship AL's battery. */
  slim?: boolean;
  

  minutesAgo: number | null;
  note: string | null;
  

  freshness: WindowFreshness;
}) {
  const stale = freshness === 'stale';
  const ink = stale ? 'unknown' : windowTone(left);
  const batteryStyle = {
    '--switcher-cell': ink === 'unknown' ? 'var(--t-tone-unknown)' : `var(--c-cell-${ink})`,
    '--switcher-outline': ink === 'unknown' || ink === 'red' ? `var(--t-tone-${ink})` : 'var(--t-text)',
  } as React.CSSProperties;
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const long = windowLabel(key);
  const value = percentText(left);
  const showAge = key === 'scoped:fable' && minutesAgo !== null && minutesAgo > SEAT_TICK_MS / 60_000;
  /* Colour alone is never the whole mark - the row also carries the age chip
   * beside the seat name - but this is what stops the FIGURE reading as live.
   *
   * AND THE AGE IS SAID ON EVERY SLOT, in words, on the tip and the accessible
   * name: a live figure says when it was observed, a held one says why it is
   * held in the meter's own sentence (which carries the age and the bar). */
  /* AN UNREAD WINDOW SAYS WHY (task 655, 14 Nov 2026): with no figure, the reader's closed note (not read for N hours,
   * a lapsed sign in, the Acme box's own word) stands where the age would, so a blank never reads as a fault. */
  const said = stale
    ? `${long} ${value}, last good reading${note ? `, ${note}` : minutesAgo !== null ? `, ${windowAgeText(minutesAgo)}` : ''}`
    : left === null && note
      ? `${long} ${value}, ${note}`
      : `${long} ${value}${minutesAgo !== null ? `, ${windowAgeText(minutesAgo)}` : ''}`;
  const label = back === null ? said : `${said}, back at ${back}`;
  return (
    <span
      className={`${css.slot} ${css.slotPair} ${showAge ? css.slotWithAge : ''} ${back === null ? '' : css.slotBacked}`}
      data-tip={tip(label)}
      style={batteryStyle}
      data-stale={stale || undefined}
      data-observed-minutes={minutesAgo ?? undefined}
    >
      {/* NO LABEL IN THE CELL since the page's grid of 2026-08-21: the column
          header names the window once for every row. The LONG name still rides
          the battery's accessible name and this slot's tip. */}
      {slim ? (
        <span className={css.slimMeter} role="img" aria-label={label} data-slim-meter={ink}>
          <span className={css.slimFill} style={{ width: `${Math.max(0, Math.min(100, left ?? 0))}%` }} />
        </span>
      ) : <Battery state={batteryState(left)} left={left} width="var(--panel-meter)" label={label} />}
      <span
        className={`mono ${css.slotValue} ${stale ? css.slotStale : ''}`}
        style={{ color: `var(--t-tone-${ink})` }}
      >
        {value}
      </span>
      {/* THE BACK AT TIME, after the figure, in the quiet mono the tile sets its times in. */}
      {back !== null && <span className={`mono ${css.slotBack}`} data-back-at={back}>{back}</span>}
      {
}
    </span>
  );
}

/** The header's word for a window column. `5H` and `7D` are the estate's own
 *  spellings; a scoped pool takes its family's word with a capital, which is
 *  the page's own `Fable` column head. */




function columnHead(key: WindowKey): JSX.Element | string {
  if (key === 'scoped:fable') return <span className={css.headFable}>{'\u0192'}</span>;
  return columnLabel(key);
}



function trayColumnHead(key: WindowKey, backAt = false): string {
  if (key === '5h') return backAt ? '5 hours, back at' : '5 hours';
  if (key === '7d') return '7 days';
  if (key === 'scoped:fable') return 'Fable week';
  return columnLabel(key);
}



export function columnHint(key: WindowKey, family: string): string | null {
  if (key === '5h') return 'Percent left in the five hour session.';
  if (key === '7d') {
    return family === 'codex'
      ? 'Percent left this week. Codex meters only the week.'
      : 'Percent left this week.';
  }
  if (key === 'scoped:fable') return 'Percent left in the weekly Fable pool.';
  if (key.startsWith('scoped:')) return `Percent left in the weekly ${columnLabel(key)} pool.`;
  return null;
}



export function trayBackAt(seat: Seat, family: string, now: number): string | null {
  const session = seat.resets?.['5h'];
  if (!session || !(session.at * 1000 > now)) return null;
  if (seatWindowState(seat, '5h') === 'untracked' || seatWindow(seat, '5h') === null) return null;
  if (spentFor(family, seat.fiveHour, seat.sevenDay) === 'session') return null;
  return resetClockText(session.at);
}

/** The five hour track of the seats tray while a row draws a back at time: the meter pair, the slot's own gutter, then
 *  the widest clock drawn at the clock's own type (11.5px mono, 6.9px a character, taken as 7), and never narrower
 *  than the head's own words. */
const BACK_AT_GUT = 6;
const BACK_AT_HEAD_PX = 110;
const BACK_AT_ADVANCE = 7;

function columnSpeaks(rows: readonly Seat[], fam: string, key: WindowKey, pickless = false): boolean {
  if (meteredWindows(fam).includes(key)) return true;
  /* A pickless row draws nothing for `untracked` (the Codex 7D header's tip says it once), so there the
   * words no longer earn the column a header. */
  return rows.some((s) => (!pickless && seatWindowState(s, key) === 'untracked') || seatWindow(s, key) !== null);
}

function columnLabel(key: WindowKey): string {
  if (key === '5h') return '5H';
  if (key === '7d') return '7D';
  if (key.startsWith('scoped:')) {
    const word = key.slice(7);
    return word.charAt(0).toUpperCase() + word.slice(1);
  }
  return key.toUpperCase();
}

/** The runtime's name as the cross-runtime group's Account heading.
 *
 * It is capitalised the way `columnLabel` capitalises a scoped pool's word, for
 * the same reason: these two sit in the same header row and a `Codex` beside a
 * `Fable` should not be the one word in the strip shouting. The family arrives
 * from the meter's own answer, so this titles whatever it is handed rather than
 * matching a list of two, which would silently draw a blank heading the day a
 * third runtime is metered. */
function titleCaseFamily(family: string): string {
  const word = family.trim();
  if (!word) return 'Account';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}



function ResetSlot({ reset, now, window: key = '7d', exhausted = false, state = null, tone = null }: {
  reset: WindowReset | undefined;
  now: number;
  window?: WindowKey;
  exhausted?: boolean;
  /** The hold word for this row, or null. Never drawn over a time. */
  state?: string | null;
  /** `critical`, `warn` or null, for the cell's ink. Colour is the mark. */
  tone?: 'critical' | 'warn' | null;
}) {
  const tip = useTip();
  /* The countdown only where it is the reader's question: a rollover that is
   * still AHEAD and inside a day. The future test is not decoration. A fixture
   * clock and a real stale meter both produce instants already past, and
   * without it the cell drew `Thu 4:39 AM now`, which reads as a claim that a
   * Thursday morning is this minute. A rollover behind us has already happened
   * and the instant alone says so. */
  const near = reset !== undefined
    && reset.at * 1000 > now
    && reset.at * 1000 - now < 24 * 3600 * 1000;
  const stateClause = state ? `, ${state.toLowerCase()}` : '';
  

  const rollover = reset
    ? key === '5h' ? resetClockText(reset.at) : resetText(reset.at, now)
    : '';
  const label = reset
    ? `${windowLabel(key)} rolls over ${rollover}, ${untilText(reset.at, now)}${stateClause}`
    : `The meter reported no ${key === '7d' ? 'weekly rollover' : 'reset time'} for this account${stateClause}`;
  return (
    <span
      className={`${css.slotReset} ${key === '5h' ? css.slotResetClock : ''}`}
      data-reset
      data-reset-window={key}
      data-account-state={state ?? undefined}
      data-reset-tone={tone ?? undefined}
      data-tip={tip(label)}
    >
      {
}
      <span className={`mono ${css.resetLabel}`}>{columnLabel(key)}</span>
      {reset ? (<>
        {/* THE SPACE LIVES INSIDE THE DAY BOX. The box is a fixed 34px and left
            aligned, so a trailing space costs nothing on screen, and it keeps
            the cell's TEXT reading as a human reads it: a screen reader and
            every text assertion see `7D Sun 18:00` rather than `7DSun18:00`.
            Splitting a phrase into boxes should not cost it its spaces. */}
        {
}
        {key !== '5h' && (
          <span className={`mono ${css.resetDay}`}>{`${resetParts(reset.at, now).day} `}</span>
        )}
        <span className={`mono ${css.resetTime}`}>
          {key === '5h' ? resetClockText(reset.at) : resetParts(reset.at, now).time}
        </span>
      </>) : (
        /* A refusal is one phrase and spans the day and time tracks rather than
           being cut in half by a space that means nothing in it. */
        <span className={`mono ${css.resetTime} ${css.resetAbsent}`}>
          {state ?? (exhausted ? 'NO RESET TIME' : 'n/a')}
        </span>
      )}
      {/* THE COUNTDOWN'S TRACK IS RESERVED WHEN ANY ROW DRAWS ONE, and not otherwise. It used to be
          reserved on every panel, empty on the rows with no countdown, because drawing it only
          sometimes made the slot wider on those rows while `.resetCell` CENTRED the slot, so one
          row's countdown moved every other part of that row's cell. `.resetCell` has been left
          aligned since earlier on 2026-09-17, so that reason is spent, and what the empty box does
          now is push anything AFTER it 58 points to the right on every panel that has no countdown
          at all. On a row whose session is spent, the thing after it is the second rollover, which
          is how `5H 15:20` ended up in a far column with 60 points of nothing before it.
          The box is still rendered; the SHEET drops it when it is empty, so a row reserves the
          countdown only when that row draws one, which is the same rule every other track in this
          panel now follows. */}
      {key !== '5h' && (
        <span className={`mono ${css.resetUntil}`}>
          {reset && near ? untilShort(reset.at, now) : ''}
        </span>
      )}
    </span>
  );
}

/** The tone a hold reason earns in the reset cell, and nothing more.
 *
 * `critical` and `0% left` are the router's own words for a window that is
 * finished (`headroom/route.py` builds both), so they are the two that take the
 * alarm ink. Everything else the meter holds a seat for is a state of the READ
 * rather than of the window, and it takes the muted mark: a stale reading and a
 * seat that needs a re-login are not the same claim as a spent week, and
 * painting them the same red is how a surface cries wolf. */
function resetTone(reason: string | null, stale = false): 'critical' | 'warn' | null {
  if (!reason) return null;
  /* AN OLD READING CANNOT SAY NOW, which is this panel's own rule everywhere a
   * stale figure is drawn and is why a stale row keeps its cells but loses the
   * live tone. The alarm ink is this app saying the window is finished AT THIS
   * MOMENT, and that is the one claim a reading the meter has marked expired
   * cannot support. So staleness caps the tone at the muted mark however
   * alarming the words that came with the stale read were. */
  if (stale) return 'warn';
  const body = reason.trim().toLowerCase();
  if (/\bcritical\b/.test(body) || /\b0%\s*left\b/.test(body)) return 'critical';
  return 'warn';
}

/** The state word a row may draw: a closed word from lib/accountWords, or null. No line from the estate's file reaches a row. */
function accountLabel(seat: Seat, family: string): string | null {
  return plainHold(seat, family);
}

function accountHeld(seat: Seat, family: string, pickless = false): boolean {
  return trayLabel(seat, family, pickless) !== null;
}



function trayLabel(seat: Seat, family: string, pickless: boolean): string | null {
  const label = accountLabel(seat, family);
  return pickless && label === 'Read only' ? null : label;
}




function polledWindowStale(seat: Seat): boolean {
  return seatWindowFreshness(seat, '5h') === 'stale'
    || seatWindowFreshness(seat, '7d') === 'stale';
}

/** The table's row order, which the seats tray's cells follow too. */
export function switcherOrder(seats: readonly Seat[], family: string, pickless = false): Seat[] {
  return orderSeats(seats).sort((a, b) =>
    Number(accountHeld(a, family, pickless)) - Number(accountHeld(b, family, pickless)));
}

function SeatRow({
  seat, laneWord, family, cols, grid, current, localConfirmation, now, status,
  unlocking, pickless, onPick,
  register, tag,
}: {
  seat: Seat;
  lane: string;
  /** The lane as the row's labels and tips name it: its locked name, else the address. `lane` still goes to every act. */
  laneWord: string;
  /** The LANE'S OWN runtime, which is not always this row's family since the
   *  panel began drawing both. It is here for one question only: whether
   *  picking this row crosses runtimes, and so whether the press swaps a login
   *  or restarts the lane. The row draws different words for the two. */
  laneFamily: string;
  /** The window COLUMNS of this panel, the family's whole metered set, so
   *  every row draws into the same tracks the header names. */
  cols: readonly WindowKey[];
  /** The page's own grid, computed once at the panel and shared with the
   *  header so the two can never disagree about where a column is. */
  grid: string;
  /** The meter family this row came from. It decides which windows the row HAS
   *  - a Codex seat has no five-hour window and no Fable pool - as against which
   *  of them are on show, which is still the spent rule's. See `windowsFor`. */
  family: string;
  /** True only when the lane's own statusline names this seat. */
  current: boolean;
  /** A completed answer keeps this row's status visible until residency lands. */
  localConfirmation: boolean;
  now: number;
  /** What this row last had to say for itself: queued, cancelled, refused. */
  status: string | null;
  unlocking: boolean;
  /** The embed's rule (2026-08-24): the row informs, the locks act, the
   *  rotate press does not exist. See the panel's `embed` prop. */
  pickless?: boolean;
  /** A host's tag after the name (`RowTag`), handed down on an embedded panel only. */
  tag?: ReactNode;
  onPick: () => void;
  register: (el: HTMLButtonElement | null) => void;
}) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  const spent = spentFor(family, seat.fiveHour, seat.sevenDay);
  const standing = seatStanding(seat, family, now);
  const rowStale = polledWindowStale(seat);
  

  const capped = spent === 'weekly' && seatWindowFreshness(seat, '7d') === 'live';
  

  // Keep the age chip on held readings, but date only the polled windows.
  const polledAge = seatPolledAge(seat);
  const showAge = rowStale || seatWindowFreshness(seat, 'scoped:fable') === 'stale';
  const age = rowStale ? ageLabel(true, polledAge) : showAge ? windowAgeText(polledAge) : null;
  const ageChip = ageShort(showAge, polledAge);
  /* The row's accessible name reads the WHOLE seat, not just the windows on
   * show: a spent weekly hides the session number but must not let the row
   * summarise as healthy off a window nobody is looking at.
   *
   * OVER THE WINDOWS THE FAMILY HAS, which is a different narrowing and the one
   * this line was missing. `seatGroup`, `seatRank`, `seatHint` and `meterLine`
   * were all corrected to ask `meteredWindows` and this was the fifth reading of
   * one seat, still spelling the three claude windows out by hand. What it cost
   * is measurable on the real codex payload, which carries `fiveHour: 100` on a
   * family that has no five hour window: a codex seat whose WEEKLY was
   * rate-limited summarised as "lowest window 100% left" off a figure its own
   * row deliberately does not draw, while `meterLine` on the same row said the
   * meter had no reading for this seat. Two channels of one row, contradicting
   * each other, over a window that does not exist. */
  const binding = bindingLeft(meteredWindows(family).map((key) => seatWindow(seat, key)));
  const liveBinding = bindingLeft(meteredWindows(family).map((key) =>
    seatWindowFreshness(seat, key) === 'live' ? seatWindow(seat, key) : null));
  const gist = rowStale
    ? `${seat.name}, Stale. Current capacity is n/a; figures are last observed readings`
    : liveBinding === null
    ? `${seat.name}, the meter has no reading for this seat`
    : `${seat.name}, lowest window ${percentText(liveBinding)} left`;
  

  const blind = binding === null;
  /* THE HOLD RIDES ON THE ACCESSIBLE NAME, because it reached assistive tech
   * nowhere else: the row's word says it on screen, and the row's `title` never
   * enters a rotor. Accessible name only - it puts no new words on screen.
   * IN WORDS, like every other channel since 2026-08-17: a screen reader
   * saying "held colon codex underscore cli underscore missing" is the same
   * defect as the token on the strip, with a worse delivery. */
  const word = plainState(seat, family);
  const summary = word && word !== 'Stale' ? `${gist}, ${word.toLowerCase()}` : gist;
  /* The meter's own sentence about this seat used to live on the confirmation
   * dialog, which is gone. It is not dropped with it: it degrades per window
   * where the batteries cannot ("The meter has no reading for this seat"), and
   * it is the sentence he read before spending a rotation. It supplements the
   * row rather than replacing it - every figure in it is already drawn on the
   * line. */
  

  const title = [seat.name, seat.email, seat.plan, status, meterLine(seat, family)]
    .filter(Boolean).join(' · ');
  const heldLabel = trayLabel(seat, family, pickless === true);
  

  const held = heldLabel !== null;
  /* The two rollovers this row's RESET cell may draw, decided separately so
   * neither can take the other's place. `weekReset` is drawn on every row that
   * has one, always last in the cell; `sessionReset` is the extra a spent five
   * hour window earns in front of it. */
  const weekReset = seat.resets['7d'];
  const sessionSpent = spent === 'session';
  const sessionReset = sessionSpent ? seat.resets['5h'] : undefined;
  

  /* PROVENANCE ON THE CHIP. A seat read on another box arrives with `source`
   * ("Acme box kit"), and the age beside it is the age of THAT read. The chip
   * says both in one breath, `<source> · N min`, and draws on a live row too,
   * because where a reading came from is a fact the row owes whatever its
   * tone. Without a source the chip is exactly what it was. */
  const sourceAge = polledAge;
  const chipText = seat.source
    ? (sourceAge === null ? seat.source : `${seat.source} · ${sourceAge} min`)
    : ageChip;

  

  


  /* ONE BODY FOR EVERY ROW. Embed rows and unsupported rotation targets draw
   * a static span; the current account can answer without rotating. Sharing
   * this markup keeps the grid and the tooltip facts from drifting. */
  const body = (
    <>
      {
}
      <span className={css.lead} data-lead={seat.name}>
        {current
          ? (
            <span
              className={css.here}
              role="img"
              aria-label={`${laneWord} is on this account`}
            />
          )
          : pickless
                  

                  ? <span className={css.standing} data-standing={standing.standing} role="img"
                    aria-label={standingWord(standing.standing)} data-tip={tip(standingWord(standing.standing))} />
                  : null}
      </span>
      {
}
      {
}
      <span className={css.ident}>
        <span className={css.name} data-tip={tip(title)}>{seat.name}</span>
        {planLabel(seat.plan) ? <span className={css.planChip} data-account-plan="">{planLabel(seat.plan)}</span> : null}
        {/* THE HOST'S TAG, right after the name (the seats tray's lane count, 3 Oct 2026). Only on a row that
            is never a press, so the tag's own control is never inside the row's. */}
        {pickless && tag}
        {
}
        {!isPublicEdition() && seat.boxEmail && (
          <span className={`mono ${css.boxEmail}`} data-box-email={seat.name}>{seat.boxEmail}</span>
        )}
        { }
        {
}
        {isPublicEdition() && seat.machine && (
          <span className={`mono ${hostStyles.host}`} data-seat-machine={seat.machine}
            data-tip={tip(`This account is signed in on ${seat.machine}`)}>{seat.machine}</span>
        )}
        {
}
        {/* A SECONDARY FACT, never the row's subject. It rides after the name,
            takes the unknown ink the stale figures take, and carries the exact
            age in its own title - `LAST GOOD 22H 7M AGO` is still one hover and
            one screen reader away, it is just not what the row shouts. */}
        {chipText && (
          <span
            className={`mono ${css.age}`}
            data-tip={tip(age ?? undefined)}
            {...(seat.source ? { 'data-seat-source': seat.source } : {})}
          >
            {chipText}
          </span>
        )}
      </span>
      {cols.map((key) => (
        <span key={key} className={css.cell} data-window={windowShort(key)}>
          {
}
          {
}
          {seatWindowState(seat, key) === 'untracked' ? (pickless || key === '5h' ? null : (
            <span
              className={`mono ${css.slotValue}`}
              data-window-untracked=""
              data-tip={tip(`${windowLabel(key)} is not metered on this plan, so there is no limit to draw`)}
            >
              not tracked
            </span>
          /* THE TRAY SAYS IT ONCE. On a pickless row (the seats tray) the same two words stood on
             every Codex row; the Codex 7D header's tip says Codex meters only the week, so the cell is
             left empty rather than repeating it. */
          )) : (seatWindow(seat, key) !== null || (
            (!held || heldLabel === 'Stale') && meteredWindows(family).includes(key)
          )) && (
            <BatSlot
              window={key}
              left={seatWindow(seat, key)}
              freshness={seatWindowFreshness(seat, key)}
              minutesAgo={seatWindowAge(seat, key)}
              note={seatWindowNote(seat, key)}
              slim={pickless === true}
              back={pickless === true && key === '5h' ? trayBackAt(seat, family, now) : null}
            />
          )}
        </span>
      ))}
      {
}
      <span className={css.resetCell}>
        {
}
        {
}
        {seat.status === 'unpaid' && held ? (
          <span className={css.heldLabel} data-account-state={heldLabel}>{heldLabel}</span>
        ) : !weekReset && !sessionSpent && held ? (
          <span className={css.heldLabel} data-account-state={heldLabel}>
            {heldLabel}{heldLabel === 'Stale' && <span data-current-capacity="unknown"
              data-tip={tip('Current capacity is n/a. The figures are last observed readings.')}> · n/a</span>}
          </span>
        ) : (!blind || weekReset || sessionSpent) && (<>
          {
}
          {/* A SPENT SESSION ALWAYS SAYS SOMETHING, a reported instant or
              `NO RESET TIME`. Keyed off the window being spent rather than off
              a reset existing: a walled window whose rollover the meter never
              sent is exactly the row a reader is asking about, and dropping the
              slot would answer by saying nothing. */}
          {
}
          <ResetSlot
            reset={weekReset}
            now={now}
            window="7d"
            exhausted={spent !== null}
            /* The state is a MARK on a time, so it only travels with one. A row
             * with no weekly instant took the word-only branch above. */
            state={weekReset ? heldLabel : null}
            /* In the tray the router's display only reason is no mark (see `trayLabel`): a
               seat with room takes no dot for it, and a walled one takes the walled ink. */
            tone={!weekReset ? null
              : pickless === true && seat.reason !== null && /display.only|not routable/i.test(seat.reason)
                ? (spent !== null && heldLabel !== 'Stale' ? 'critical' : null)
                : resetTone(seat.reason, heldLabel === 'Stale')}
          />
          {sessionSpent && (
            <ResetSlot reset={sessionReset} now={now} window="5h" exhausted />
          )}
        </>)}
      </span>
      {/* THE LOCK TRACK, 22px, and it is EMPTY here on purpose. The mark that
          fills it is a real button and a button may not be nested inside the
          row's own button, so it is drawn in `.rowLine` and positioned over
          this track. The track still has to exist: it is what stops the reset
          cell from running under the mark, and it is what makes every row's
          lock land at the same x, which is the page's own reason for giving the
          lock a column ("in its own column so the marks line up"). */}
      <span aria-hidden="true" />
    </>
  );

  return (
    <div
      className={`${css.row} ${current ? css.rowCurrent : ''}`}
      role="group"
      aria-label={summary}
      data-tip={tip(title)}
      data-seat={seat.name}
      data-capped={capped ? '' : undefined}
      data-held={held ? heldLabel : undefined}
    >
      <div className={css.rowLine}>
        {pickless || !current
          ? <span className={css.pickStatic} style={{ gridTemplateColumns: grid }}>{body}</span>
          : (
            <button
              type="button"
              ref={register}
              className={css.pick}
              style={{ gridTemplateColumns: grid }}
              disabled={unlocking}
              aria-label={`${seat.name}, already ${laneWord}'s account`}
              onClick={onPick}
            >{body}</button>
          )}
      </div>
      {
}
      {
}
      {/* A completed rotation keeps its sentence on the target row. Once the
          lane's own statusline catches up, the prop effect clears that local
          receipt and the dot remains the sole residency confirmation. */}
      {status && (!current || localConfirmation) && (
        

        <div className={css.statusLine} role="status">{status}</div>
      )}
      {
}
    </div>
  );
}



const NAME_ADVANCE = 7.2;
const CHIP_ADVANCE = 6.1;
/* THE RESET CELL'S TWO ADVANCES, one per size it draws in, and they are MEASURED rather than
 * estimated. The cell is mono at --type-label-lg (10.5) for the day and the time and at
 * --type-caption (9) for the countdown, and a mono face draws every glyph at one advance, so a string
 * of n characters draws n times these. They are the WIDEST face that can draw the cell, as measured
 * and not as designed: the fallback mono draws 6.3008 at 10.5 and 5.4016 at 9, which is 0.6001 em and
 * not the 0.6 on paper, while headless Chromium on the server hints the shipped JetBrains Mono to 6.0
 * and 5.0 (2026-09-17 13:5xZ). The difference is real: `in 23h 59m` drew 54.016 against a box of 54
 * sized at the paper figure. Carried to three places, rounding up.
 *
 * THERE IS NO MARGIN ON THEM, and a margin is refused by name (steward, 13:38Z): a margin on an
 * estimate is the 306 floor again, smaller. `tests/accountSwitcherStates` holds both figures against
 * the shipped face and the fallback in Chromium: no string wider than its box, and each figure equal
 * to the widest face's measured advance, so neither can drift into a clip or into padding. */
export const RESET_ADVANCE = { label: 6.301, caption: 5.402 } as const;
const IDENT_GAP = 7;
/* 15 of slack, and the grid's own 10 point gutter carries the rest, which puts the gap at 25 inside
 * the steward's 21.5 to 32. */
const NAME_SLACK = 15;
/* A floor of 60, so an empty or one row panel still reads as a table rather than a list with a
 * column missing. It is never the deciding number on a panel with accounts on it. */
const NAME_FLOOR = 60;

function identChipText(s: Seat): string {
  const polled = seatPolledAge(s);
  if (s.source) return polled === null ? s.source : `${s.source} \u00b7 ${polled} min`;
  return ageShort(polledWindowStale(s) || seatWindowFreshness(s, 'scoped:fable') === 'stale', polled) ?? '';
}



export function identTrackPx(
  groups: readonly { seats: readonly Seat[]; host?: string | null; family?: string }[],
  tagPx?: (seat: Seat, family: string) => number,
): number {
  

  const machines = isPublicEdition();
  const tagged: number[] = [];
  const widths = groups.flatMap((g) => g.seats.map((s) => {
    const chip = identChipText(s);
    const width = Math.ceil(s.name.length * NAME_ADVANCE)
      + (!machines && s.boxEmail ? IDENT_GAP + Math.ceil(s.boxEmail.length * CHIP_ADVANCE) : 0)
      + (chip ? IDENT_GAP + Math.ceil(chip.length * CHIP_ADVANCE) : 0)
      + (machines && s.machine ? IDENT_GAP + Math.ceil(s.machine.length * CHIP_ADVANCE) : 0);
    const tag = tagPx ? tagPx(s, g.family ?? '') : 0;
    if (tag > 0) tagged.push(width + IDENT_GAP + Math.ceil(tag));
    return width;
  }));
  return Math.max(Math.max(NAME_FLOOR, ...widths) + NAME_SLACK, ...tagged);
}

export default function AccountSwitcher(
  {
    host, lane, family, currentSeat: printedSeat, onClose, embed, batteryReading, widthGroups, rowFoot, rowTag,
  }: Props,
) {
  /* Native tooltips, through the one preference switch. `title` only:
   * every aria attribute in this file is untouched. See lib/tips.ts. */
  const tip = useTip();
  /* THE LOCKED NAME OF THE LANE this panel is for, for every label, button word, result line and notice that names it;
   * with no row it is the address, as these read before. `lane` itself still goes to every act, key and comparison. A
   * sentence built after an act was fired resolves the address that act captured, through `wordFor`, at the moment it
   * is built. */
  const namer = useLaneNames();
  const laneWord = namer.name(lane, lane, host);
  /* `null` while in flight so the surface can say "reading the meter" instead
   * of rendering an empty account list, which would be a different and much
   * more alarming claim. */
  const [localSeats, setLocalSeats] = useState<SeatUsage | null>(null);
  const setSeats = (update: SeatUsage | null | ((prior: SeatUsage | null) => SeatUsage | null)): void => {
    if (batteryReading?.onChange) {
      batteryReading.onChange(typeof update === 'function' ? update : () => update);
    } else setLocalSeats(update);
  };
  const switchUnavailable = !embed;
  const choiceHost = '';
  const seats = useBoxSeatChoices(choiceHost, lane, family,
    batteryReading === undefined ? localSeats : batteryReading.usage);
  const { name: currentSeat, pending: identityPending } = useLaneSeatIdentity(
    host, lane, family, printedSeat, seats?.kind === 'seats' ? seats.seats : [],
  );
  /* THE PUBLIC EDITION HOLDS AND RELEASES WHERE IT READ (onboarding T2.6b):
   * on the agent's own machine, the lane host, never the blank host. */
  const accountHost = batteryReading === undefined ? (isPublicEdition() ? host : ESTATE_HOST) : host;
  const feedFailure = batteryReading?.failure;
  

  const seatsEmpty = isPublicEdition() && batteryReading === undefined
    && seats?.kind === 'unavailable' && machineHasNoSeats(host, seats);
  

  const [rawOtherSeats, setOtherSeats] = useState<SeatUsage | null>(null);
  const otherSeats = useBoxSeatChoices(choiceHost, lane, family === 'claude' ? 'codex' : 'claude', rawOtherSeats);
  /* THE OTHER RUNTIME'S NAME, decided from the panel's own family and nowhere
   * else. Two families exist on this estate, so this is a flip rather than a
   * lookup; an unrecognised family is treated as claude's opposite number the
   * same way `seatFamily` treats an unrecognised runtime as claude, which keeps
   * one answer to "what is not this" instead of two. */
  const otherFamily = family.trim().toLowerCase() === 'codex' ? 'claude' : 'codex';
  /* THE FAMILY THE METER ANSWERED WITH for the lane's own list, which is what a
   * row drawn in it belongs to. It falls back to the prop only while there is no
   * answer yet, and nothing arms in that state. `gridFamily` below is this same
   * value; it is computed once here because the countdown path needs it long
   * before the render does. */
  /* A successful answer keeps its row message until the lane's next status
   * read. It is not residency proof and cannot move the current mark. */
  const [confirmation, setConfirmation] = useState<SeatConfirmation | null>(null);
  /* What each row last had to say. Cancels are LOUD, including the ones he did
   * not perform: a silent cancel is a control that silently did nothing. */
  const [rowStatus, setRowStatus] = useState<Record<string, string>>({});
  /* The panel's one spoken channel, polite. At most four utterances per
   * rotation - see the digit's `aria-hidden`. */
  const [said, setSaid] = useState('');
  const priorCurrentSeat = useRef(currentSeat);
  useEffect(() => {
    if (priorCurrentSeat.current === currentSeat) return;
    priorCurrentSeat.current = currentSeat;
    setConfirmation(null);
    setRowStatus({});
  }, [currentSeat]);
  /* One clock for the whole surface, ticked every 30s while it is open.
   *
   * A countdown that never advances is a screenshot of a countdown. Thirty
   * seconds because the shortest thing on it is measured in minutes, and a
   * per-second tick would re-render the list sixty times for a digit that
   * changes twice. Held in state rather than read at render time so every row
   * on screen agrees about what "now" is. The reset labels are formatted
   * against it, and two rows formatting one instant across midnight could
   * disagree over whether its day is `today`. (The confirmation dialog that
   * used to read this too is gone; the countdown on the row replaced it.) */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  /* The rows draw the figures exactly as the provider last reported them; nothing is guessed past a reset. */
  const shownSeats = seats;

  useEffect(() => {
    /* THE LIST IS DROPPED FIRST, INCLUDING ON THE WAY TO NO LANE AT ALL.
     *
     * Every row on screen is the old lane's, so a lane change has to clear them
     * whether or not a new read follows - and without a lane no read follows.
     * The clear used to sit AFTER the guard below, which left the previous
     * lane's rows standing under a panel that had stopped being about that lane,
     * and those rows still arm: `fire` guards a countdown by comparing the arm's
     * lane against the prop, and an empty string equals an empty string, so five
     * seconds later a swap reached the estate naming no lane at all. The lane
     * effect further down throws away the arm, the statuses and the in-flight
     * flag for the same reason; the list is the piece it could not reach. */
    if (batteryReading !== undefined) return undefined;
    setSeats(null);
    setOtherSeats(null);
    if (!lane) return undefined;
    let live = true;
    

    const meterHost = isPublicEdition() ? seatHostFor(host) : ESTATE_HOST;
    if (meterHost === null) {
      setSeats({ kind: 'unavailable', detail: NO_MACHINE });
      return () => { live = false; };
    }
    void fetchSeatUsage(meterHost, lane, family).then(
      (result) => { if (live) setSeats(result); },
      () => {
        if (live) setSeats({ kind: 'unavailable', detail: ACCOUNT_FAILURE_COPY.meter });
      },
    );
    /* THE OTHER RUNTIME, READ IN THE SAME EFFECT so the two lists can never
     * belong to different lanes. Splitting this into its own effect would give
     * the second list its own lifetime, and the whole of this file's history
     * with the `family` rails says what happens then: a row survives a change
     * that cleared the list it was drawn under, and arms.
     *
     * ITS FAILURE IS SWALLOWED TO `null` RATHER THAN SURFACED. `seats` turning
     * `unavailable` is the panel telling the operator it cannot do its job; this
     * one going quiet means only that a cross-runtime group is not on offer, and
     * saying "the meter is unavailable" over a perfectly good list of the lane's
     * own accounts would be a false alarm about the thing they came for. */
    /* NOT IN THE EMBED, and this is the one place the second read is wrong
     * rather than merely unnecessary. `TopBarBattery` mounts ONE EMBEDDED PANEL
     * PER FAMILY and puts its own CLAUDE and CODEX headings over them, so that
     * surface already composes both runtimes at the host level. A panel that
     * fetched the other family there would draw claude rows inside the section
     * headed CODEX and codex rows inside the one headed CLAUDE, and would ask
     * the meter twice per section for the privilege.
     *
     * It is also pointless there on its own terms: the embed is `pickless` by
     * rule ("the row informs, the locks act, the rotate press does not exist"),
     * so a cross-runtime group would be rows nobody can press. */
    if (!embed) {
      void fetchSeatUsage(meterHost, lane, otherFamily).then(
        (result) => { if (live) setOtherSeats(result.kind === 'seats' ? result : null); },
        () => { if (live) setOtherSeats(null); },
      );
    }
    return () => { live = false; };
  }, [host, lane, family, otherFamily, embed, batteryReading !== undefined]);


  /* The pick buttons, by seat name, so focus can be handed back deliberately
   * when a ✕ unmounts. Without this, focus falls to `<body>` and the next Tab
   * restarts at the top of the document - the quiet defect in this design. */
  const picks = useRef(new Map<string, HTMLButtonElement>());
  /* Which row wants focus after the next paint. It cannot be done in the
   * handler: the ✕ is still mounted there, and React removes it afterwards. */
  const wantsFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const want = wantsFocus.current;
    if (!want) return;
    wantsFocus.current = null;
    picks.current.get(want)?.focus();
  });




  

  const panelRef = useRef<HTMLDivElement | null>(null);
  const escapeNow = useRef<() => void>(() => undefined);
  escapeNow.current = () => onClose();
  useEffect(() => armEscapeLayer(() => escapeNow.current()), []);

  /* The list on screen RIGHT NOW, readable from a closure that was made under a
   * different one. A fired rotation waits on a real network round trip, and the
   * `lane` its closure captured is the lane it was fired for rather than the one
   * the operator is looking at when the answer lands. A ref is the only reading
   * of `lane` an in-flight rotation can trust.
   *
   * THE FAMILY IS HELD THE SAME WAY, for the same reason and against the same
   * round trip: the operator can change family inside one, and an answer that
   * wrote `AUTH SWAPPED · DMUX TAKES THIS SEAT` under a codex list would be the
   * identical false claim with the identical cause. The two together are what
   * this panel means by "whose panel is this now". */
  const laneRef = useRef(lane);
  laneRef.current = lane;
  const hostRef = useRef(host);
  hostRef.current = host;
  const familyRef = useRef(family);
  familyRef.current = family;
  /* THE ROWS AS THEY STAND, for a decision that cannot wait for a render.
   * `setSeats` takes an updater and React runs it during the next render, not
   * at the call, so anything read out of that updater is not available to the
   * line after it. The release below has to know whether the reservation was
   * the only thing holding the seat BEFORE it decides whether to carry on into
   * a rotation, and that answer is here. */
  const seatsRef = useRef(seats);
  seatsRef.current = seats;


  


  /* ONE ANSWER FOR BOTH ENTRANCES. Choosing the current account also cancels
   * a pending move, and the local receipt makes this row's sentence visible. */
  const answerCurrentAccount = (seat: Seat) => {
    setRowStatus((live) => ({ ...live, [seat.name]: 'This lane already uses this account, so nothing changed.' }));
    setConfirmation({ name: seat.name });
    setSaid(`${laneWord} already uses ${seat.name}, so nothing changed.`);
  };

  /* His two gestures are the same gesture: "if I click it again, it cancels
   * it". So the row toggles, and arming a different seat cancels this one. */
  const pick = (seat: Seat, seatFamily: string) => {
    if (identityPending) return;
    if (isCurrentSeat(seat.name, currentSeat, seatFamily)) answerCurrentAccount(seat);
  };






  /* The list's IDENTITY changing under the panel is a cancel, and the most
   * important one in the file.
   *
   * THAT IDENTITY IS (HOST, LANE, FAMILY), which is exactly what the fetch
   * effect treats as one: it drops the whole list and re-reads when any field moves,
   * because a claude row cannot stand under a codex list any more than a `dmux`
   * row can stand under `auditor`. This effect used to watch the lane alone, and
   * that gap was measured rather than imagined - a claude row armed on `lane-a`,
   * the same instance re-rendered as codex on `lane-a`, and ten seconds later
   * `rotate_seat_auth {host: '', lane: 'lane-a', seat: 'ops'}` reached the
   * default server with no row, no digit and no ✕ left on screen to stop it.
   *
   * The dock keys this panel to the host and lane, so either change rebuilds it
   * and no state can cross at all. This effect makes the component safe on its
   * own terms: all three are PROPS, and any caller can change them
   * under a mounted panel, and every piece of state here is then suddenly about
   * a list that is no longer on screen. It is five values now rather than the
   * eight this list used to enumerate, and the shrinking is the two unions
   * rather than anything being let through:
   *
   *   - the INTERACTION, which is one clear where it used to be four. It
   *     carries the armed countdown, which would otherwise fire against the NEW
   *     list; the open lock-reason field and its draft, which name an account
   *     the new list may not even contain and whose save would write a hold
   *     onto it; and the open reservation, which is an explanation of one named
   *     account and would otherwise stand under a list that may not hold it.
   *     One field cannot be half cleared, which is what the four could be;
   *   - the MUTATION, likewise one clear for two requests. The rotation is the
   *     one whose absence here was silent: it gates `pick` for the WHOLE panel,
   *     so a request left out over a lane change would leave every row on the
   *     new lane dead, clicking them doing nothing at all, until an answer
   *     nobody is waiting for came back. The registry write can still report
   *     globally but must not keep the new panel's controls disabled;
   *   - every refused rotation on show, which reports the OLD list's refusal
   *     under rows that are not the ones it happened to;
   *   - every row's status line and the spoken sentence, which report the old
   *     list's swaps under a header naming the new one;
   *   - the local success confirmation, which names the old lane's outcome.
   *
   * The seat LIST is thrown away too, and by the fetch effect above rather than
   * here: it drops the rows before it decides whether a read can go out at all,
   * so a lane change that leads to no lane leaves none of the old lane's rows
   * standing to be armed.
   *
   * WHAT IT CANNOT THROW AWAY is a request already on the wire: the estate will
   * run it whatever this panel does, and killing the link would not stop it. The
   * answer-time check in `fire` is what keeps that one from writing into a panel
   * that has moved on.
   *
   * The interaction comes off a ref rather than out of the closure: this effect
   * watches the IDENTITY and nothing else, and a ref is the honest way to read a
   * piece of state an effect deliberately does not depend on. `priorHost`,
   * `priorLane` and `priorFamily` make this a CHANGE rather than a state: the
   * effect runs on the first render too, where there is nothing old to throw
   * away. */
  const priorHost = useRef(host);
  const priorLane = useRef(lane);
  const priorFamily = useRef(family);
  useEffect(() => {
    if (
      priorHost.current === host
      && priorLane.current === lane
      && priorFamily.current === family
    ) return;
    priorHost.current = host;
    priorLane.current = lane;
    priorFamily.current = family;
    setConfirmation(null);
    setRowStatus({});
    setSaid('');
  }, [host, lane, family]);


  // Both groups reserve the same tracks, including windows a family does not have.
  const cols = meteredWindows('claude');
  

  

  

  const drawsSecondEntry = (seat: Seat, fam: string): boolean =>
    

    spentFor(fam, seat.fiveHour, seat.sevenDay) === 'session' && seat.resets?.['5h'] != null;

  

  const RESET_TAG = 15;
  const RESET_GUT = 6;
  /* The measured advances, above. The instrument proves them against real ink. */
  const MONO_ADVANCE = RESET_ADVANCE.label;
  const rowsOf = (u: SeatUsage | null | undefined): readonly Seat[] => (u?.kind === 'seats' ? u.seats : []);
  const famOf = (u: SeatUsage | null | undefined): string => (u?.kind === 'seats' ? u.family : '');
  /* THE WEEKLY TIMES ONLY. This list used to carry the spent session's clock as well, because the
   * clock's time box borrowed this width; since 13:4xZ on 2026-09-17 the clock has its own box and
   * its own measurement (`drawnClockStrings`, below), and a clock counted here only put air after
   * every weekly time on a panel with a spent session. One box, one list. */
  const drawnTimes = (rows: readonly Seat[]): string[] => rows.flatMap((s) => {
    const week = s.resets?.['7d'];
    return week ? [resetParts(week.at, now).time] : [];
  });
  /* THE COUNTDOWNS THE ROWS DRAW, by the cell's own `near` test. The box was a fixed 52px, and
   * `in 23h 59m` is ten characters at 5.4, which is 54: a rollover a minute short of a day drew two
   * pixels past its track. Same fault as the clock below, one box further right. */
  const drawnCountdowns = (rows: readonly Seat[]): string[] => rows.flatMap((s) => {
    const week = s.resets?.['7d'];
    return week !== undefined && week.at * 1000 > now && week.at * 1000 - now < 24 * 3600 * 1000
      ? [untilShort(week.at, now)] : [];
  });
  const drawnDays = (rows: readonly Seat[]): string[] => rows.flatMap((s) => {
    const week = s.resets?.['7d'];
    return week ? [resetParts(week.at, now).day] : [];
  });
  /* THE ROWS THE WIDTH IS MEASURED FROM ARE THE HOST'S WHEN THERE IS A HOST. Same reason as the
   * name track: `TopBarBattery` mounts one embedded panel per family, an embedded panel never reads
   * the other family, and the two tables a reader sees as one must end on the same x. In the
   * pressed picture of 12:51Z the CLAUDE rules ran to 1565 and the CODEX rules stopped at 1122,
   * because one section had a spent session and the other did not and each sized its own reset
   * column. One list, measured once, wherever it comes from. */
  const widthRows = widthGroups ?? [
    { seats: rowsOf(shownSeats), family, host: accountHost },
    { seats: rowsOf(otherSeats), family: famOf(otherSeats), host: accountHost },
  ];
  const drawnDayStrings = widthRows.flatMap((g) => drawnDays(g.seats));
  const drawnTimeStrings = widthRows.flatMap((g) => drawnTimes(g.seats));
  const timeCh = Math.max(5, ...drawnTimeStrings.map((s) => s.length));
  /* THE DAY BOX IS THE DATA'S TOO. It was a fixed 38px, which is `today ` at this size, while a
   * row drawing `Thu ` used 25 of it: THIRTEEN of the twenty five pixels the steward measured
   * between a day and its time were the DAY's slack, not the time's. Same fault, one box to the
   * left, and it would have survived sizing the time alone. */
  /* `+ 1` FOR THE TRAILING SPACE THE DAY SPAN RENDERS, and it stays rendered. Taking it out
   * tightened the picture by 6px and broke twenty two cases, because that space is the TEXT
   * separator: `textContent` went from `7D Thu 5:00` to `7DThu5:00`, and a visual gap serves
   * neither a string assertion nor a reader hearing the cell. So the space is part of the day,
   * and the TRACK is sized to hold it. The fault was never the space; it was a 38px track cut
   * for `today ` around a span drawing `Thu `. */
  const dayCh = Math.max(4, ...drawnDayStrings.map((s) => s.length + 1));
  const timePx = Math.ceil(timeCh * MONO_ADVANCE);
  const dayPx = Math.ceil(dayCh * MONO_ADVANCE);
  const drawnCountdownStrings = widthRows.flatMap((g) => drawnCountdowns(g.seats));
  const countdownPx = Math.ceil(Math.max(0, ...drawnCountdownStrings.map((t) => t.length)) * RESET_ADVANCE.caption);
  const weekPartsPx = RESET_TAG + RESET_GUT + dayPx + RESET_GUT + timePx;
  

  

  const drawnClockStrings = widthRows.flatMap((g) => g.seats.flatMap((s) => {
    const session = s.resets?.['5h'];
    return session && spentFor(g.family, s.fiveHour, s.sevenDay) === 'session'
      ? [resetClockText(session.at)] : [];
  }));
  const clockCh = Math.max(5, ...drawnClockStrings.map((t) => t.length));
  const clockPx = Math.ceil(clockCh * MONO_ADVANCE);
  const secondEntryPx = RESET_TAG + RESET_GUT + clockPx;
  /* 10 AND NOT 6 BETWEEN THE TWO ENTRIES: the gutter between them is the ROW GRID's, because it is
   * the space the second entry's tone dot hangs in, and the sheet gives it the same number. */
  const SECOND_ENTRY_GUT = 10;
  /* THE TRACK IS THE WIDEST ROW'S OWN CELL, not the sum of every part any row draws. Pressed live on the hub
   * 2026-09-17 15:46Z: gmail drew a countdown and acme drew a spent session's second entry, the track
   * reserved BOTH because each was asked of the whole list, and no single row draws both, so the panel carried
   * the countdown's 6 + 55 points of air after its widest row: a 106 point right band against a 43 point
   * lead. Each row now adds only its own countdown and its own second entry; the boxes inside the parts stay
   * shared, so every row's week still starts and ends on one x. One list, as before, across both sections. */
  const rowResetPx = (seat: Seat, fam: string): number => {
    const week = seat.resets?.['7d'];
    const counts = week !== undefined && week.at * 1000 > now && week.at * 1000 - now < 24 * 3600 * 1000;
    return weekPartsPx
      + (counts ? RESET_GUT + countdownPx : 0)
      + (drawsSecondEntry(seat, fam) ? SECOND_ENTRY_GUT + secondEntryPx : 0);
  };
  const resetTrack = Math.max(weekPartsPx, ...widthRows.flatMap((g) => g.seats.map((seat) => rowResetPx(seat, g.family))));
  /* THE NAME TRACK IS THE DATA'S, and when the HOST composes more than one of these panels the
   * host decides it: an embedded panel sees only its own family, so two of them side by side would
   * size two different name columns for one table. `identTrackPx` is the one sum, above. */
  const nameTrack = identTrackPx(widthRows, embed === true ? rowTag?.px : undefined);
  /* THE FIVE HOUR TRACK GROWS ONLY IN THE SEATS TRAY, AND ONLY WHILE A ROW DRAWS A BACK AT TIME (`trayBackAt`). Measured
   * over every list the host draws, as the name and reset tracks are, so the Claude and Codex tables keep one grid. */
  const backClocks = embed === true
    ? widthRows.flatMap((g) => g.seats.map((s) => trayBackAt(s, g.family, now))).filter((t): t is string => t !== null)
    : [];
  const fiveTrack = backClocks.length === 0 ? 66 : Math.max(
    BACK_AT_HEAD_PX, 66 + BACK_AT_GUT + Math.ceil(Math.max(...backClocks.map((t) => t.length)) * BACK_AT_ADVANCE),
  );
  const grid = `18px ${nameTrack}px ${fiveTrack}px 66px 66px ${resetTrack}px 32px`;
  /* THE CROSS-RUNTIME GROUP, and it is drawn only when the meter actually
   * answered for the other family with rows in it. An empty group would be a
   * heading over nothing, which reads as a list that failed rather than as a
   * runtime with no accounts on this estate. */
  /* A NAME THAT IS ALREADY IN THE LANE'S OWN LIST IS DROPPED FROM THIS ONE, and
   * it is a correctness rail rather than a tidy-up.
   *
   * EVERYTHING THIS PANEL KEYS ON A ROW IS KEYED ON ITS NAME ALONE: the armed
   * seat (`arm.seat`), the per-row status and refusal maps, the open
   * interaction, and the `picks` ref the focus is restored through. Those were
   * written when one list was on screen and a name was therefore unique. Draw a
   * second list containing the same name and one press arms BOTH rows, the
   * countdown digit appears twice, and the ref map keeps whichever registered
   * last. Nothing downstream can tell the two apart, because nothing downstream
   * is told the family.
   *
   * IT CANNOT HAPPEN ON TODAY'S PAYLOADS, which is exactly why it is guarded
   * rather than left: claude emits bare names (`dovetail-ai`) and codex emits
   * qualified ones (`codex-epsilon`), so the collision waits on a change to
   * a python script in another repo. Dropping the row is the honest answer to a
   * name this panel cannot act on unambiguously; the lane's own list keeps it,
   * which is the copy that can be acted on. */
  const ownNames = new Set(seats?.kind === 'seats' ? seats.seats.map((s) => s.name) : []);
  const crossRows = otherSeats?.kind === 'seats'
    ? otherSeats.seats.filter((s) => !ownNames.has(s.name))
    : [];
  const crossSeats = !embed && otherSeats?.kind === 'seats' && crossRows.length > 0
    ? { ...otherSeats, seats: crossRows }
    : null;
  

  

  /* KEEP THIS EQUAL TO THE TRACKS ABOVE. 18 + 200 + 66 + 66 + 130 + reset + 32, plus the head's
   * six 10px gaps and its 8px of padding on each side. Written as the sum rather than a literal
   * so the next person to move a track cannot leave the panel behind, which is exactly how 944
   * came to sit 210px wider than anything that could fill it. */
  const panelWidth = 18 + nameTrack + fiveTrack + 66 + 66 + resetTrack + 32 + (6 * 10) + 16;
  /* ONE ROW BUILDER FOR BOTH LISTS, because there are two now and a second copy
   * of ninety props is a promise that they will disagree. Everything that
   * differs between the groups arrives as an argument: the family the rows were
   * drawn under, and the column set and grid that family is metered on.
   *
   * `laneFamily` is the PROP rather than `rowFamily`, on purpose. It is the
   * lane's own runtime, and it is how a row tells whether picking it crosses
   * runtimes; passing the row's own family there would make every row look
   * same-runtime and silently restore the old copy on the rows that need the
   * new one most. */
  const seatRow = (
    s: Seat,
    rowFamily: string,
    rowCols: readonly WindowKey[],
    rowGrid: string,
  ) => (
          <Fragment key={JSON.stringify(isPublicEdition() ? [accountHost, s.name, s.machine ?? ''] : [accountHost, s.name])}>
          <SeatRow
            seat={s}
            lane={lane}
            laneWord={laneWord}
          laneFamily={family}
            cols={rowCols}
            grid={rowGrid}
            /* The family the meter ANSWERED with, not the one it was asked for.
               They are the same today; taking the answer means a far side that
               ever redirects the request cannot leave the rows drawn under the
               wrong set of windows. */
            family={rowFamily}
            /* Only the lane's own statusline earns the clay residency mark.
               Transport success remains a row message until that proof arrives. */
            current={isCurrentSeat(s.name, currentSeat, rowFamily)}
            localConfirmation={confirmation?.name === s.name}
            now={now}
            status={feedFailure ?? rowStatus[s.name] ?? null}
            unlocking={!!feedFailure}
            pickless={embed === true || identityPending || switchUnavailable}
            tag={embed === true ? rowTag?.draw(s, rowFamily) : undefined}
            onPick={() => pick(s, rowFamily)}
            register={(el) => {
              if (el) picks.current.set(s.name, el);
              else picks.current.delete(s.name);
            }}
          />
          {rowFoot?.(s, rowFamily) ?? null}
          </Fragment>
  );

  return (
    <div
      className={embed ? css.popoverEmbed : css.popover}
      

      style={{ width: `${panelWidth}px`, /* PIXELS, NOT `ch`. `ch` is FONT RELATIVE, and the track and the span it holds do not share a
         font: `.slotReset` sets the grid column while `.resetDay` and `.resetTime` set their own
         `--type-label-lg`. So `4ch` resolved WIDER on the track than on the span inside it, and the
         two boxes sat 14px apart where the slot's gutter is 6. Measured 10:0xZ. The component
         already knows the exact figure, so it sends that and nothing has to agree about a font. */
        ['--reset-time-ch' as string]: `${timePx}px`, ['--reset-day-ch' as string]: `${dayPx}px`,
        

        ['--reset-clock-ch' as string]: `${clockPx}px`, ['--reset-until-ch' as string]: `${countdownPx}px` }}
      role={embed ? 'group' : 'dialog'}
      /* The lane is named HERE now that the heading is gone. It is the one fact
       * the cut heading carried that nothing else on the panel does, and an
       * accessible name is where a fact belongs when the surface may not spend
       * a line on it. */
      aria-label={lane ? `Accounts for ${laneWord}` : 'Accounts'}
      

      /* No Escape branch here any more: the shared layer (armed above, see
         escapeNow) intercepts the press in the window's capture phase, from
         wherever focus is, so a panel-scoped listener could never fire. Its
         priorities moved there whole. */
      ref={panelRef}
    >
      {
}
      {
}
      {
}
      {!embed && <button
        type="button"
        className={`${css.close} hit-target`}
        aria-label="Close accounts"
        onClick={onClose}
      >
        ✕
      </button>}
      {
}
      {/* NO COLUMN HEADS OVER NO SEATS: the empty state below is a sentence and a
          door, as it is in the seats tray, never an empty table. */}
      {!seatsEmpty && <div className={`mono ${css.gridHead}`} data-grid-head data-grid-head-family={family} style={{ gridTemplateColumns: grid }}>
        <span />
        <span>{titleCaseFamily(family)}</span>
        {cols.map((key) => {
          const speaks = columnSpeaks(shownSeats?.kind === 'seats' ? shownSeats.seats : [], family, key, embed === true);
          return (
            <span key={key} className={css.gridHeadCol} data-head-window={windowShort(key)}
              data-tip={tip(speaks ? columnHint(key, family) : null)}>
              {speaks ? (embed
                ? trayColumnHead(key, shownSeats?.kind === 'seats' && shownSeats.seats.some((s) => trayBackAt(s, shownSeats.family, now) !== null))
                : columnHead(key)) : ''}
            </span>
          );
        })}
        <span className={css.gridHeadCol} data-head-reset>Reset</span>
      </div>}

      {/* Polite, and the only spoken channel. A refusal is NOT repeated here:
          `reportFailure` already renders assertive and live, and two channels
          announcing one failure is one interruption too many. */}
      <div className={css.spoken} role="status">{said}</div>

      {
}
      {/* AND ONLY WHILE A READ IS ACTUALLY OUT. `seats === null` alone is not
          that fact: the effect above refuses to fetch without a lane, so a
          lane-less panel sat at READING THE METER with a rail sweeping under it
          for as long as it stayed open, claiming a round trip nobody had
          started. The panel's own prop contract says an empty lane disables the
          whole surface; a permanent loading state is not a disabled surface, it
          is a false one. */}
      {seats === null && lane && (
        <div className={`mono ${css.note}`}>
          READING THE METER…
          <span className={css.wait} aria-hidden="true">
            <span className={css.waitFill} />
          </span>
        </div>
      )}
      {/* THE NAMED ABSENCE FOR THAT STATE, in the same register as NO SSH and
          NO METER rather than a blank box: an empty account list with nothing
          saying why is the more alarming claim, and it is the reason the loading
          note exists at all. The dock keeps its ACCOUNTS button disabled without
          a seat, so this is the panel outliving its lane rather than opening
          without one - it is reachable, and it is the state in which every row
          on screen belongs to a lane that is gone. */}
      {seats === null && !lane && (
        <div
          className={`mono ${css.note}`}
          data-tip={tip('No seat is selected, so there is no lane to read accounts for')}
        >
          NO AGENT
        </div>
      )}
      {seats?.kind === 'transportMissing' && (
        /* The named absence and nothing more: the sentence that stood here on
         * screen rides the note's title now, under the same rule every purged
         * block above follows - a title is acceptable, a wall of text is not. */
        <div
          className={`mono ${css.note}`}
          data-tip={tip('The project server is reached over ssh and it is not installed here')}
        >
          {feedFailure ?? 'NO SSH'}
        </div>
      )}
      {seats?.kind === 'unavailable' && !seatsEmpty && (
        <div className={`mono ${css.note}`}>
          {feedFailure ?? `NO METER · ${accountFailureSentence('meter', seats)}`}
        </div>
      )}
      {/* THE EMPTY SEATS STATE, the seats tray's own element (onboarding
          T2.6f): what a seat is and ADD SEAT, which closes this panel and
          opens Add seat. See `seatsEmpty`; public edition only. */}
      {seatsEmpty && (
        <div data-seats-empty="">
          <SeatsEmpty onClose={onClose} />
        </div>
      )}
      {/* Every other row stays LIVE while one is armed, and that is deliberate
          rather than an omission. Disabling them means his second click hits a
          dead control, he reads the panel as stuck, and the FIRST rotation
          fires anyway five seconds later - the exact surprise the countdown
          exists to prevent. A rotation request disables only its row. A
          registry unlock briefly disables all rows because both files must
          finish changing before another action can read them. */}
      {/* THE HOST'S OWN NOTE, once for the list rather than once per row: the
          accounts and meters below are the estate's and are the same list
          every lane sees; what differs on this lane is what a press does. */}
      {seats?.kind === 'seats' && switchUnavailable && (
        <div className={`mono ${css.note}`} data-switch-unavailable={host}>
          {MOVE_REFUSED}
        </div>
      )}
      {shownSeats?.kind === 'seats' && switcherOrder(shownSeats.seats, shownSeats.family, embed === true).map((s) => seatRow(s, shownSeats.family, cols, grid))}
      {
}
      {crossSeats && (
        <>
          <div
            className={`mono ${css.gridHead}`}
            data-grid-head
            data-grid-head-family={crossSeats.family}
            style={{ gridTemplateColumns: grid }}
          >
            <span />
            <span>{titleCaseFamily(crossSeats.family)}</span>
            {cols.map((key) => {
              const speaks = columnSpeaks(crossSeats.seats, crossSeats.family, key);
              return (
                <span key={key} className={css.gridHeadCol} data-head-window={windowShort(key)}
                  data-tip={tip(speaks ? columnHint(key, crossSeats.family) : null)}>
                  {speaks ? columnHead(key) : ''}
                </span>
              );
            })}
            <span className={css.gridHeadCol} data-head-reset>Reset</span>
          </div>
          {switcherOrder(crossSeats.seats, crossSeats.family).map((s) => seatRow(s, crossSeats.family, cols, grid))}
        </>
      )}

    </div>
  );
}
