


import { useCallback, useEffect, useRef, useState } from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import {
  batteryState, bindingLeft, percentText, resetText, spentWindow, windowShort,
} from '../../lib/headroom';
import {
  ESTATE_HOST, NO_MACHINE, fetchSeatUsage, modelGlyph, seatPlacement, seatWindowState,
  type SeatUsage,
} from '../../lib/seats';
import { isPublicEdition } from '../../lib/edition';
import { useTip } from '../../lib/tips';
import type { ProviderBinding, ProviderCapabilities } from '../../types/providers';
import { isEffortLevel, normalizeProviderBinding, seatRouteFamily } from '../../types/providers';
import Battery from '../composer/Battery';
import Glyph from '../composer/Glyph';
import ModelMenu from '../composer/ModelMenu';
import type { StripAccount, StripDoor, StripModel } from '../composer/StatusStrip';
import type { SeatBand } from './seatBand';
import css from './ProjectChat.module.css';

type Menu = 'account' | 'model' | 'context' | null;

export const CHAT_PROVIDER_DOOR_EVENT = 'dmux-chat-provider-door';

/** Open one chat provider door from a message action in the same webview. */
export function openChatProviderDoor(kind: Exclude<Menu, null>): void {
  window.dispatchEvent(new CustomEvent(CHAT_PROVIDER_DOOR_EVENT, { detail: kind }));
}

/** The chip's word for a catalog model name: the name alone, with a trailing
 *  `with ...` capability clause cut, because the clause is a fact about the
 *  model and not part of its name. The sheet keeps the full name. */
export function modelChipWord(name: string): string {
  return name.replace(/\s+with\s+.*$/i, '');
}

/** Where an opened sheet stands: fixed, measured off its door, clamped to
 *  the window the way the donor's menuLeft clamps its panels. */
interface SheetSpot { left: number; bottom: number }

function spotFor(button: HTMLElement | null, width: number): SheetSpot {
  if (!button || typeof window === 'undefined') return { left: 12, bottom: 120 };
  const box = button.getBoundingClientRect();
  const max = Math.max(12, window.innerWidth - width - 12);
  return {
    left: Math.round(Math.min(Math.max(12, box.left - 6), max)),
    bottom: Math.round(window.innerHeight - box.top + 18),
  };
}

const ACCOUNT_SHEET_W = 608;

/** The dock's own menuPanel width (ComposerDock.module.css), because the
 *  chat mounts the dock's own menu. */
const MODEL_SHEET_W = 280;
const CONTEXT_SHEET_W = 320;

export interface ContextDoorRead {
  reading: string;
  refreshTip: string | null;
  lastRefresh: string;
  onRefresh: (() => void) | null;
}

export interface ProviderDoorProps {
  /* The project's host is deliberately NOT here. It existed for the roster
   * read, and that read is the estate's now whatever host the thread runs on
   * (see ESTATE_HOST in lib/seats.ts). A prop kept "for identity" that nothing
   * reads is how the client box read survived unnoticed in the first place. */
  binding: ProviderBinding;
  capabilities: ProviderCapabilities;
  onBind: (next: ProviderBinding, kind: 'account' | 'model') => void;
  /** A 429 in the thread highlights the account door: switching account is
   *  the fix and the surface points at it (CHAT_SPEC section 8). */
  accountAlert: boolean;
  /** The band's own read (seatBand.ts): the
   *  named seat's meter row. One read feeds the chip and the batteries
   *  beside it, so the two can never disagree. */
  band: SeatBand;
  context: ContextDoorRead;
}

export interface ProviderDoors {
  account: StripAccount;
  model: StripModel;
  context: StripDoor;
  /** The open sheet's mount, or null. Rendered wherever the caller stands;
   *  the mount is position fixed either way. */
  sheets: JSX.Element | null;
}

export function useProviderDoors({
  binding, capabilities, onBind, accountAlert, band, context,
}: ProviderDoorProps): ProviderDoors {
  const tip = useTip();
  const [menu, setMenu] = useState<Menu>(null);
  const [spot, setSpot] = useState<SheetSpot>({ left: 12, bottom: 120 });
  const [roster, setRoster] = useState<SeatUsage | null>(null);
  /* The clock the resets are read against, stamped when the sheet is opened.
   * A rollover is `Wed 6:00` either way; what moves is which side of it now
   * falls on, and the sheet is a glance rather than a countdown. */
  const [now, setNow] = useState(() => Date.now());
  const sheetRef = useRef<HTMLDivElement>(null);
  const acctRef = useRef<HTMLButtonElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const contextRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (menu === null) return undefined;
    return armEscapeLayer(() => setMenu(null));
  }, [menu]);

  /* A press outside the open sheet and its doors puts the panel away. The
   * doors live on the strip now, so the check names them by their refs
   * rather than by a wrapper that no longer contains them. */
  useEffect(() => {
    if (menu === null) return undefined;
    const onDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Node)) return;
      const inside = [sheetRef.current, acctRef.current, modelRef.current, contextRef.current]
        .some((el) => el !== null && el.contains(e.target as Node));
      if (!inside) close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menu, close]);

  /* The roster is read when the account panel opens, and the answer lands
   * only while it is still the question. */
  useEffect(() => {
    if (menu !== 'account') return undefined;
    let liveRead = true;
    setRoster(null);
    setNow(Date.now());
    

    

    const rosterHost = isPublicEdition() ? band.seatHost ?? null : ESTATE_HOST;
    if (rosterHost === null) {
      setRoster({ kind: 'unavailable', detail: NO_MACHINE });
      return () => { liveRead = false; };
    }
    void fetchSeatUsage(rosterHost, 'dmux', seatRouteFamily(binding.model)).then(
      (usage) => { if (liveRead) setRoster(usage); },
      (err) => {
        if (liveRead) setRoster({ kind: 'unavailable', detail: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => { liveRead = false; };
  }, [menu, binding.model, band.seatHost]);

  const openSheet = useCallback((which: Exclude<Menu, null>) => {
    setMenu((held) => {
      if (held === which) return null;
      const button = which === 'account'
        ? acctRef.current
        : which === 'model' ? modelRef.current : contextRef.current;
      const width = which === 'account'
        ? ACCOUNT_SHEET_W
        : which === 'model' ? MODEL_SHEET_W : CONTEXT_SHEET_W;
      setSpot(spotFor(button, width));
      return which;
    });
  }, []);

  useEffect(() => {
    const receive = (event: Event): void => {
      const kind = (event as CustomEvent<Exclude<Menu, null>>).detail;
      if (kind === 'account' || kind === 'model' || kind === 'context') openSheet(kind);
    };
    window.addEventListener(CHAT_PROVIDER_DOOR_EVENT, receive);
    return () => window.removeEventListener(CHAT_PROVIDER_DOOR_EVENT, receive);
  }, [openSheet]);

  /* THE SPOT FOLLOWS THE DOOR (the switching de-jank pass, 2026-08-24, and
   * TabStrip's own precedent): the sheet is position fixed, so a resize or a
   * scroll under an open sheet left it hanging where the door used to
   * stand. While one is open, both re-measure it. */
  useEffect(() => {
    if (menu === null) return undefined;
    const measure = (): void => {
      const button = menu === 'account'
        ? acctRef.current
        : menu === 'model' ? modelRef.current : contextRef.current;
      const width = menu === 'account'
        ? ACCOUNT_SHEET_W
        : menu === 'model' ? MODEL_SHEET_W : CONTEXT_SHEET_W;
      setSpot(spotFor(button, width));
    };
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [menu]);

  /* WHAT THE ACCOUNT DOOR SAYS: the account he picked, else that none is picked. A seat NAME wears the donor's own
   * `claude-` dress on this chip; the sheet's rows stay the roster's bare names, exactly as the donor splits the two. */
  const accountSeat = binding.accountId;
  const accountWord = accountSeat !== null ? `claude-${accountSeat}` : 'no account picked';
  const accountTip = accountSeat !== null ? 'The account this thread runs on' : 'No account is picked for this thread';

  const model = capabilities.models.find((m) => m.id === binding.model) ?? null;
  const modelWord = model ? model.name : binding.model;

  /* The donor's divider law: a row's top rule is transparent for the first
   * row, the current row, and the row after the current, so the press reads
   * as one shape. */
  const seats = roster && roster.kind === 'seats' ? roster.seats : [];
  const hereAt = seats.findIndex((s) => s.name === binding.accountId);

  const account: StripAccount = {
    form: 'read',
    word: accountWord,
    alertClass: accountAlert ? css.doorAlert : null,
    open: menu === 'account',
    disabled: false,
    tip: accountAlert
      ? 'The seat is at its wall; switching account is the fix'
      : accountTip,
    onOpen: () => openSheet('account'),
    buttonRef: acctRef,
  };

  const modelDoor: StripModel = {
    glyph: modelGlyph('claude', modelWord),
    word: modelChipWord(modelWord),
    effort: binding.effort ?? null,
    speed: null,
    open: menu === 'model',
    disabled: false,
    tip: 'The model answering this thread, and the effort behind it',
    onOpen: () => openSheet('model'),
    buttonRef: modelRef,
  };

  const contextDoor: StripDoor = {
    open: menu === 'context',
    disabled: false,
    tip: 'Open the account, model, and context controls.',
    onOpen: () => openSheet('context'),
    buttonRef: contextRef,
  };

  const sheets = menu === null ? null : (
    <div
      ref={sheetRef}
      className={css.sheetMount}
      style={{ left: `${spot.left}px`, bottom: `${spot.bottom}px`, '--dock-menu-left': '0px' } as React.CSSProperties}
      data-chat-menu={menu}
    >
      {menu === 'account' ? (
        <div role="dialog" aria-label="Accounts" className={css.acctSheet}>
          <button
            type="button"
            className={`${css.sheetClose} hit-target`}
            aria-label="Close accounts"
            onClick={close}
          >
            ✕
          </button>
          {/* The donor's columns, named once at the head. */}
          <div className={`mono ${css.acctHead}`} data-account-columns="" aria-hidden="true">
            <span />
            <span>Account</span>
            <span className={css.acctHeadMid}>5H</span>
            <span className={css.acctHeadMid}>7D</span>
            <span className={css.acctHeadMid}>Fable</span>
            <span className={css.acctHeadMid}>Reset</span>
            <span />
          </div>
          <div className={css.acctRows}>
            {
}
            {roster === null && (
              <div className={css.panelAbsent}>
                Reading the roster
                <span className={css.wait} data-roster-wait="" aria-hidden="true">
                  <span className={css.waitFill} />
                </span>
              </div>
            )}
            {roster && roster.kind === 'transportMissing' && (
              <div className={css.panelAbsent}>ssh is not on this Mac</div>
            )}
            {roster && roster.kind === 'unavailable' && (
              <div className={css.panelAbsent}>{roster.detail}</div>
            )}
            {roster && roster.kind === 'seats' && seats.length === 0 && (
              <div className={css.panelAbsent}>The meter listed no accounts</div>
            )}
            {seats.map((seat, i) => {
              const here = binding.accountId === seat.name;
              const blind = bindingLeft([seat.fiveHour, seat.sevenDay, seat.fable]) === null;
              const spent = spentWindow(seat.fiveHour, seat.sevenDay) !== null;
              const plainRule = i > 0 && i !== hereAt && i - 1 !== hereAt;
              const unpaid = seat.status === 'unpaid';
              

              const placement = seatPlacement(seat);
              return (
                <button
                  key={seat.name}
                  type="button"
                  className={`${css.acctRow} ${here ? css.pressed : ''} ${plainRule ? css.acctRowRuled : ''}`}
                  data-account-row={seat.name}
                  data-account-unplaceable={placement.placeable ? undefined : seat.name}
                  data-account-refused={!seat.available ? seat.name : undefined}
                  data-account-unpaid={unpaid ? seat.name : undefined}
                  style={unpaid ? { cursor: 'default', opacity: 0.55 } : undefined}
                  aria-pressed={here}
                  disabled={unpaid || !placement.placeable || (!seat.available && !seat.reserved)}
                  onClick={() => {
                    

                    

                    const { reservedOverride: _reserved, ...ordinary } = binding;
                    onBind({ ...ordinary, accountId: seat.name }, 'account');
                    close();
                  }}
                >
                  <span aria-hidden="true" className={css.acctLead}>{here ? '●' : ''}</span>
                  <span className={css.acctName}>
                    <span className={`mono ${css.acctNameWord} ${here ? css.acctNameHere : ''}`}>{seat.name}</span>
                    {spent && (
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 100 100"
                        role="img"
                        aria-label="A window on this account is spent"
                        data-account-spent=""
                        className={css.acctLock}
                      >
                        <rect x="22" y="46" width="56" height="40" rx="6" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 9 }} />
                        <path d="M36 46 V32 a14 14 0 0 1 28 0 V46" style={{ fill: 'none', stroke: 'var(--clay)', strokeWidth: 9 }} />
                      </svg>
                    )}
                    {seat.stale && <span className={`mono ${css.acctStale}`}>stale</span>}
                    {unpaid && (
                      <span className={`mono ${css.acctStale}`} data-account-unpaid-state="">
                        Unpaid
                      </span>
                    )}
                    {/* Said on the row rather than in a tooltip: the reason a
                      * seat cannot be taken is the one thing he needs, and a
                      * disabled row with no sentence is the dead end this
                      * replaces. */}
                    {placement.heldBy !== null && (
                      <span className={`mono ${css.acctStale}`} data-account-held-by={placement.heldBy}>
                        {`${placement.heldBy} is signed in here`}
                      </span>
                    )}
                  </span>
                  {unpaid ? (
                    <span
                      className={`mono ${css.acctBlind}`}
                      style={{ gridColumn: '3 / 7' }}
                      data-account-unpaid-reason=""
                    >
                      This account cannot run a chat.
                    </span>
                  ) : blind ? (
                    <span className={`mono ${css.acctBlind}`} data-account-blind="">No reading yet</span>
                  ) : (
                    ([['5h', seat.fiveHour], ['7d', seat.sevenDay], ['scoped:fable', seat.fable]] as const)
                      .map(([key, left]) => (
                        <span key={key} className={css.acctCell}>
                          {/* SAME RULE AS THE ACCOUNTS PANEL, and it has to be the
                              same or the two surfaces disagree about one seat: a
                              window the plan does not meter draws no battery and
                              no percentage, because a battery is a picture of a
                              fraction of a limit and there is no limit here. */}
                          {seatWindowState(seat, key) === 'untracked' ? (
                            <span className={css.acctPct} data-window-untracked="">not tracked</span>
                          ) : (
                            <>
                              <Battery
                                state={batteryState(left)}
                                left={left}
                                width="26px"
                                label={`${windowShort(key)} ${percentText(left)}`}
                              />
                              <span className={css.acctPct}>{percentText(left)}</span>
                            </>
                          )}
                        </span>
                      ))
                  )}
                  {/* The weekly rollover, off the meter's own `resets`,
                      spelled by the same `resetText` the dock's account
                      menu spells it with. A row the meter reported no
                      rollover for wears this panel's word for a figure
                      nobody reported, never a time this app invented. */}
                  {!unpaid && (
                    <span className={css.acctResetCell} data-account-reset="">
                      <Glyph name="hourglass" size={11} />
                      <span>{seat.resets['7d'] ? resetText(seat.resets['7d'].at, now) : 'n/a'}</span>
                    </span>
                  )}
                  <span />
                </button>
              );
            })}
          </div>

        </div>
      ) : menu === 'model' ? (
        /* THE CONSOLE'S OWN MENU, mounted at the chat's measured spot. The
         * mount is position fixed and the menu's own wrap is absolute inside
         * it, so the dock's menu-left variable is zeroed here and the spot
         * carries the offset instead. currentModel is the chip's word, which
         * is the console's spelling and exactly what the menu's rows compare
         * against; a pick hands back the row's command word, which IS the
         * seat adapter's model alias, and the effort pick hands back the
         * vendor word the CLI takes. No lane gates a chat pick, so neither
         * block sentence is set. */
        <ModelMenu
          surface="chat"
          family="claude"
          currentModel={modelChipWord(modelWord)}
          currentEffort={binding.effort ?? null}
          modelBlock={null}
          effortBlock={null}
          

          onPick={(word) => {
            onBind(normalizeProviderBinding({
              ...binding, kind: 'seat', provider: 'seat', model: word,
            }), 'model');
            close();
          }}
          onPickEffort={(word) => {
            /* The menu hands back the CLI's own vendor word. Bind it only when
             * it is one of the canonical effort levels, through the same guard
             * the decoder uses, rather than casting a bare string to the
             * binding's type: a word the type does not know would settle onto
             * the thread and then be dropped on the next cold load, the exact
             * round trip loss this slice closes. */
            if (isEffortLevel(word)) onBind({ ...binding, effort: word }, 'model');
            close();
          }}
          onClose={close}
          tip={tip}
        />
      ) : (
        <div role="dialog" aria-label="Context" className={css.contextSheet} data-chat-context-menu="">
          <div className={css.contextHead}>
            <span className="mono">Context</span>
            <button
              type="button"
              className={`${css.sheetClose} hit-target`}
              aria-label="Close context"
              onClick={close}
            >
              ✕
            </button>
          </div>
          <div className={css.contextFamily} aria-label="Chat controls">
            <button type="button" onClick={() => openSheet('account')}>Account</button>
            <button type="button" onClick={() => openSheet('model')}>Model</button>
            <button type="button" aria-pressed="true">Context</button>
          </div>
          <p className={css.contextReading}>{context.reading}</p>
          <button
            type="button"
            className={css.contextRefresh}
            data-chat-context-refresh=""
            disabled={context.onRefresh === null}
            data-tip={tip(context.refreshTip)}
            onClick={() => {
              context.onRefresh?.();
              close();
            }}
          >
            Refresh context
          </button>
          <p className={css.contextLast}>{context.lastRefresh}</p>
        </div>
      )}
    </div>
  );

  return { account, model: modelDoor, context: contextDoor, sheets };
}
