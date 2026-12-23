

import {
  useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  CODEX_INSTALL_STEPS, LAB_CARD_NAME, LAB_CARD_ORDER, NO_CODEX_LINE, cancelHeld, clearRefusal, closeLabCard,
  labChipWords, labModel, pickLab, setLabDraft, useLabStore, type LabAccount, type LabId, type LaneLab,
} from '../../lib/labSwitch';
import Glyph from './Glyph';
import HairMeter from './HairMeter';
import { cn } from './DockSheet';
import lab from './LabPick.module.css';
import { armEscapeLayer } from '../../lib/escapeLayer';

export interface LabPickProps {
  /** The lane's id, which lib/labSwitch keys on. */
  lane: string;
  /** The lane's name as the bar says it ("Research"). */
  laneName: string;
  /** Words sit in the lane's message box. */
  draft: boolean;
  /** The account chip the card rises from. */
  anchor?: RefObject<HTMLElement | null>;
  /** The model the lane's own row names, for the card's head; null names none. Left out only where no lane row exists
   *  (the prototype), which falls back to the way's listed model. */
  model?: string | null;
}

/** True when the switch is drawn for this lane. A lane the lab switch was never offered on draws nothing. */
export function useLabOffered(lane: string): boolean {
  return useLabStore((s) => s.lanes[lane] !== undefined);
}

/** The card's widest; a narrow window takes less. */
const CARD_PX = 700;
/** How long the card stands after a pick lands, so the outline's slide and the bar's change are seen. */
export const LAND_MS = 950;
/** The gap between the card and the message box under it. */
const ABOVE_BOX_PX = 8;

/** The way names the accounts list heads its groups with. */
const WAY_HEAD: Readonly<Record<LabId, string>> = {
  claude: 'Your Claude plan',
  'claude-api': 'Claude on API credits',
  codex: 'Codex',
};

/** A maker's mark in its plate: Claude's spark, the Codex brackets, and for API credits the spark with a small coin. */
function WayMark({ id }: { id: LabId }): JSX.Element {
  return (
    <span className={lab.plate} data-lab-mark={id} aria-hidden="true">
      <Glyph name={id === 'codex' ? 'codex' : 'claude'} size={16} />
      {id === 'claude-api' ? <span className={lab.coin}>$</span> : null}
    </span>
  );
}

/** The tile's second line: how the way is paid for. */
function wayWords(id: LabId, live: LaneLab): string {
  const route = live.routes[id];
  if (id === 'claude') return route.plan ? `Your ${route.plan} plan` : LAB_CARD_NAME.claude.way;
  if (id === 'codex') return route.plan || LAB_CARD_NAME.codex.way;
  return LAB_CARD_NAME['claude-api'].way;
}

/** The tone of what is left: the panel's own rule (green from 40, yellow from 15, red under). */
function leftTone(pct: number | null): 'green' | 'yellow' | 'red' | 'unknown' {
  if (pct === null) return 'unknown';
  return pct >= 40 ? 'green' : pct >= 15 ? 'yellow' : 'red';
}

/** The accounts a way can run on: its list, or the one it is on. */
const accountsOf = (live: LaneLab, id: LabId): readonly LabAccount[] => {
  const route = live.routes[id];
  return route.accounts && route.accounts.length > 0 ? route.accounts
    : [{ account: route.account, plan: route.plan, left: route.left, leftShort: route.leftShort, leftPct: route.leftPct }];
};

/** ONE TILE. A radio, not a button, because its model chips and its Other accounts link are buttons of their own. */
function Tile({ id, live, codexHere, tileRef, onPick, onSteps, onAccounts }: {
  id: LabId;
  live: LaneLab;
  codexHere: boolean;
  tileRef: (el: HTMLDivElement | null) => void;
  onPick: (id: LabId, model: string | null) => void;
  onSteps: () => void;
  onAccounts: (id: LabId) => void;
}): JSX.Element {
  const route = live.routes[id];
  const on = live.lab === id;
  const next = live.held?.to === id;
  const missing = id === 'codex' && !codexHere;
  const name = LAB_CARD_NAME[id];
  const others = accountsOf(live, id).length > 1;
  /* The model filled on a tile: the held model on the tile that is next, else the one that way runs when picked. */
  const litModel = next && live.held?.model ? live.held.model : live.model[id];
  const key = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(id, null); }
  };
  return (
    <div
      ref={tileRef}
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      className={cn(lab.tile, on && lab.tileOn, next && lab.tileNext, missing && lab.tileMissing)}
      data-lab-pick={id}
      aria-label={`${name.maker}, ${wayWords(id, live)}${route.account && id !== 'claude-api' ? `, account ${route.account}` : ''}`
        + `${route.left ? `, ${route.left} left` : ''}${on ? ', on now' : next ? ', next' : ''}`}
      onClick={() => onPick(id, null)}
      onKeyDown={key}
    >
      <div className={lab.tileHead}>
        <WayMark id={id} />
        {on ? (
          <span className={cn(lab.state, lab.stateOn)} data-lab-state="on"><span className={lab.dot} />On now</span>
        ) : next ? (
          <span className={cn(lab.state, lab.stateNext)} data-lab-state="next">Next</span>
        ) : (
          <span className={cn(lab.state, lab.stateGo)} aria-hidden="true">Switch</span>
        )}
      </div>
      <div className={lab.maker}>{name.maker}</div>
      <div className={lab.way}>{wayWords(id, live)}</div>
      <div className={lab.facts}>
        <div className={lab.account} data-lab-account-row="">
          <Glyph name="acct" size={11} />
          <span className={lab.accountWord} data-lab-account="">{route.account}</span>
          {others && !missing ? (
            <button
              type="button"
              className={lab.others}
              data-lab-others={id}
              onClick={(e) => { e.stopPropagation(); onAccounts(id); }}
            >Other accounts</button>
          ) : null}
        </div>
        {missing ? (
          <div className={lab.missing} data-lab-missing="">
            <span>Not on this Mac</span>
            <button
              type="button"
              className={lab.act}
              data-lab-install=""
              onClick={(e) => { e.stopPropagation(); onSteps(); }}
            >Install steps</button>
          </div>
        ) : route.left ? (
          <div className={lab.room} data-lab-left="">
            <HairMeter state="unread" left={route.leftPct} label={null} weight="line" tone={leftTone(route.leftPct)} />
            <span className={lab.roomWords}><b className={lab.roomFigure}>{route.left}</b> left</span>
          </div>
        ) : null}
      </div>
      <div className={lab.models} role="group" aria-label={`${name.maker} models`}>
        {route.models.map((m) => (
          <button
            key={m}
            type="button"
            className={cn(lab.model, m === litModel && lab.modelOn)}
            data-lab-model={m}
            aria-pressed={m === litModel}
            disabled={missing}
            onClick={(e) => { e.stopPropagation(); onPick(id, m); }}
          >{m}</button>
        ))}
      </div>
    </div>
  );
}

/** THE ACCOUNTS LIST, GROUPED BY WAY (polish fix 6, after direction B): every account each way can run on, a row each
 *  with its plan, what is left and where the lane is. A row picks that way on that account. */
function Accounts({ live, laneName, focus, codexHere, onPick, onBack }: {
  live: LaneLab;
  laneName: string;
  focus: LabId;
  codexHere: boolean;
  onPick: (id: LabId, account: string) => void;
  onBack: () => void;
}): JSX.Element {
  const groups = useRef<Partial<Record<LabId, HTMLDivElement | null>>>({});
  useLayoutEffect(() => {
    groups.current[focus]?.scrollIntoView?.({ block: 'nearest' });
  }, [focus]);
  return (
    <div className={lab.accounts} data-lab-accounts="">
      <div className={lab.accountsHead}>
        <button type="button" className={lab.back} data-lab-back="" onClick={onBack}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.3"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6.5 2 3.5 5l3 3" /></svg>
          All ways
        </button>
        <span className={lab.accountsTitle}>Pick the account {laneName} runs on</span>
      </div>
      <div className={lab.groups}>
        {LAB_CARD_ORDER.map((id) => {
          const rows = accountsOf(live, id);
          const missing = id === 'codex' && !codexHere;
          return (
            <div key={id} className={cn(lab.group, id === focus && lab.groupFocus)} data-lab-group={id}
              ref={(el) => { groups.current[id] = el; }}>
              <div className={lab.groupHead}>
                <WayMark id={id} />
                <span className={lab.groupName}>{WAY_HEAD[id]}</span>
                <span className={lab.groupCount}>
                  {missing ? 'Not on this Mac' : `${rows.length} ${rows.length === 1 ? 'account' : 'accounts'}`}
                </span>
              </div>
              {rows.map((a) => {
                const here = live.lab === id && live.routes[id].account === a.account;
                const next = live.held?.to === id && (live.held.account ?? live.routes[id].account) === a.account;
                return (
                  <button
                    key={a.account}
                    type="button"
                    className={cn(lab.row, here && lab.rowHere)}
                    data-lab-account-pick={`${id}:${a.account}`}
                    aria-pressed={here}
                    disabled={missing}
                    onClick={() => onPick(id, a.account)}
                  >
                    <span className={cn(lab.radio, here && lab.radioOn)} aria-hidden="true" />
                    <span className={lab.rowName}>
                      <span className={lab.rowWord}>{a.account}</span>
                      {a.plan && id !== 'claude-api' ? <span className={lab.rowPlan}>{a.plan}</span> : null}
                    </span>
                    <span className={lab.rowMeter}>
                      <HairMeter state="unread" left={a.leftPct} label={null} weight="line" tone={leftTone(a.leftPct)} />
                    </span>
                    <span className={lab.rowLeft}><b>{a.left || 'No reading'}</b>{a.left ? ' left' : ''}</span>
                    <span className={lab.rowWhere}>{here ? `${laneName} is here` : next ? 'Next' : ''}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function LabPick({ lane, laneName, draft, anchor, model }: LabPickProps): JSX.Element | null {
  const live = useLabStore((s) => s.lanes[lane] ?? null);
  const open = useLabStore((s) => s.card === lane);
  const codexHere = useLabStore((s) => s.codexOnMac);
  const [steps, setSteps] = useState(false);
  const [view, setView] = useState<LabId | null>(null);
  const [place, setPlace] = useState<{ left: number; bottom: number; width: number; origin: number } | null>(null);
  const [lit, setLit] = useState<{ left: number; top: number; width: number; height: number; slide: boolean } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const tilesRef = useRef<HTMLDivElement>(null);
  const tiles = useRef<Partial<Record<LabId, HTMLDivElement | null>>>({});
  const landing = useRef<number | null>(null);

  /* The box's words reach the held rule: a draft holds a pick, and an emptied box on a lane at rest applies it. */
  useEffect(() => { setLabDraft(lane, draft); }, [lane, draft]);

  /* A landing's close never outlives the card: a reopen, a close or an unmount clears it. */
  const clearLanding = (): void => {
    if (landing.current !== null) { window.clearTimeout(landing.current); landing.current = null; }
  };
  useEffect(() => clearLanding, []);
  useEffect(() => {
    if (!open) { clearLanding(); setView(null); setLit(null); }
  }, [open]);

  

  const measure = useCallback((): void => {
    const chip = anchor?.current ?? null;
    const box = chip?.getBoundingClientRect();
    const dock = chip?.closest('[data-dock-home], footer')?.getBoundingClientRect();
    const width = Math.min(CARD_PX, window.innerWidth - 32);
    const left = box ? Math.max(16, Math.min(box.left, window.innerWidth - width - 16)) : 16;
    const top = dock ? dock.top : box ? box.top : window.innerHeight - 72;
    const bottom = window.innerHeight - top + ABOVE_BOX_PX;
    const origin = box ? Math.max(12, Math.min(box.left + box.width / 2 - left, width - 12)) : 30;
    setPlace({ left, bottom, width, origin });
  }, [anchor]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, measure]);

  /* THE LIT OUTLINE stands on the way on now, measured from that tile inside the tiles' grid. Its first placing jumps;
   * every later one slides (polish fix 7). */
  const onWay = live?.lab ?? null;
  useLayoutEffect(() => {
    if (!open || view !== null || onWay === null || place === null) return;
    const el = tiles.current[onWay];
    if (!el) return;
    setLit((was) => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight, slide: was !== null }));
  }, [open, view, onWay, place]);

  /* OPENED FROM THE KEYBOARD, the keyboard lands on the way that is on now, so the arrows and Return work at once. A
   * pointer press moves no focus, so no ring is drawn over the lit tile. */
  useEffect(() => {
    if (open && place && live && anchor?.current?.matches(':focus-visible')) {
      tiles.current[live.lab]?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, place !== null]);

  /* Left and Right walk the tiles, as a radio group does; Home and End go to the ends. From outside the card (opened
   * with the pointer) the first arrow starts at the way on now. */
  const walkFrom = useCallback((key: string, from: number): boolean => {
    const n = LAB_CARD_ORDER.length;
    const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
    const to = key === 'Home' ? 0 : key === 'End' ? n - 1 : step !== 0 ? (from + step + n) % n : -1;
    if (to < 0) return false;
    tiles.current[LAB_CARD_ORDER[to]]?.focus();
    return true;
  }, []);

  /* Escape goes through the app's escape stack: the steps sheet first, then the accounts view, then the card. */
  useEffect(() => {
    if (!open && !steps) return undefined;
    return armEscapeLayer(() => {
      if (steps) setSteps(false);
      else if (view !== null) setView(null);
      else { closeLabCard(); anchor?.current?.focus(); }
    });
  }, [open, steps, view, anchor]);

  useEffect(() => {
    if (!open && !steps) return undefined;
    const key = (e: KeyboardEvent): void => {
      if (!open || steps || view !== null || onWay === null) return;
      const at = document.activeElement;
      if (at instanceof HTMLElement && cardRef.current?.contains(at)) return;
      if (at instanceof HTMLElement && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))
        && !at.classList.contains('xterm-helper-textarea')) return;
      if (walkFrom(e.key, LAB_CARD_ORDER.indexOf(onWay))) e.preventDefault();
    };
    const press = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (open && !steps && !cardRef.current?.contains(t) && !anchor?.current?.contains(t)) closeLabCard();
    };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', press);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', press); };
  }, [open, steps, view, anchor, onWay, walkFrom]);

  if (live === null) return null;

  const choose = (to: LabId, model: string | null, account: string | null = null): void => {
    

    const at = document.activeElement;
    const keys = at instanceof HTMLElement && cardRef.current?.contains(at) === true && at.matches(':focus-visible');
    const end = pickLab(lane, to, Date.now(), model, account);
    if (end === 'no-codex') return;
    setView(null);
    clearLanding();
    const done = (): void => { landing.current = null; closeLabCard(); if (keys) anchor?.current?.focus(); };
    /* A pick that changed nothing closes at once; one that moved the lane, or waits, stands a beat so it is seen. */
    if (end === 'same' && model === null) done();
    else landing.current = window.setTimeout(done, LAND_MS);
  };

  const walk = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const at = LAB_CARD_ORDER.findIndex((id) => tiles.current[id] === document.activeElement);
    if (at < 0) return;
    if (walkFrom(e.key, at)) e.preventDefault();
  };

  const waits = live.busy || live.draft;
  const chip = labChipWords({ ...live, held: null });

  return (
    <>
      {live.held ? (
        <span className={lab.cancelWrap} data-lab-held={live.held.to} role="status">
          <button type="button" className={lab.act} data-lab-cancel="" onClick={() => cancelHeld(lane)}
            aria-label={`Cancel the switch, stay on ${chip.word} · ${chip.plan}`}>Cancel</button>
        </span>
      ) : null}
      {live.refusal === 'no-codex' ? (
        <span className={lab.line} data-lab-no-codex="" role="status">
          <span className={lab.words}>{NO_CODEX_LINE}</span>
          <button type="button" className={lab.act} data-lab-steps-open="" onClick={() => setSteps(true)}>Install steps</button>
          <button type="button" className={lab.act} data-lab-dismiss="" aria-label="Close this line"
            onClick={() => clearRefusal(lane)}>Close</button>
        </span>
      ) : null}
      {live.notice ? (
        <span className={lab.line} data-lab-notice="" role="status">
          <span className={lab.words}>{live.notice}</span>
          <button type="button" className={lab.act} data-lab-dismiss="" aria-label="Close this line"
            onClick={() => clearRefusal(lane)}>Close</button>
        </span>
      ) : null}
      {open && place ? createPortal(
        <div
          ref={cardRef}
          className={lab.card}
          data-lab-card=""
          role="dialog"
          aria-label={`Switch what ${laneName} runs on`}
          style={{ left: place.left, bottom: place.bottom, width: place.width, transformOrigin: `${place.origin}px 100%` }}
        >
          {view === null ? (
            <>
              <div className={lab.cardHead} data-lab-title="">
                <span className={lab.cardTitle}>
                  {laneName} runs on <b>{chip.word}</b><span className={lab.titleDot}> · </span><b>{chip.plan}</b>
                  {(model === undefined ? labModel(live) : model) ? (
                    <><span className={lab.titleDot}> · </span><span className={lab.titleModel}>{model === undefined ? labModel(live) : model}</span></>
                  ) : null}
                </span>
              </div>
              <div ref={tilesRef} className={lab.tiles} role="radiogroup" aria-label={`What ${laneName} runs on`} onKeyDown={walk}>
                {lit ? (
                  <span
                    className={cn(lab.lit, lit.slide && lab.litSlide)}
                    data-lab-lit={onWay ?? ''}
                    aria-hidden="true"
                    style={{ transform: `translate(${lit.left}px, ${lit.top}px)`, width: lit.width, height: lit.height }}
                  />
                ) : null}
                {LAB_CARD_ORDER.map((id) => (
                  <Tile
                    key={id}
                    id={id}
                    live={live}
                    codexHere={codexHere}
                    tileRef={(el) => { tiles.current[id] = el; }}
                    onPick={choose}
                    onSteps={() => setSteps(true)}
                    onAccounts={(way) => setView(way)}
                  />
                ))}
              </div>
              <div className={lab.cardFoot} data-lab-foot="">
                {waits
                  ? `${laneName} is ${live.busy ? 'working' : 'holding your words'}. A pick waits for ${live.busy ? 'it to pause' : 'the box to empty'}, then switches.`
                  : 'One click switches. Pick a model to switch straight to it. The chat stays one thread.'}
              </div>
            </>
          ) : (
            <Accounts
              live={live}
              laneName={laneName}
              focus={view}
              codexHere={codexHere}
              onPick={(id, account) => choose(id, null, account)}
              onBack={() => setView(null)}
            />
          )}
        </div>,
        document.body,
      ) : null}
      {steps ? createPortal(
        <div className={lab.scrim} data-lab-steps="" role="dialog" aria-modal="true" aria-label="Install Codex"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setSteps(false); }}>
          <div className={lab.sheet}>
            <p className={lab.title}>Install Codex on this Mac</p>
            <ol className={lab.steps}>
              {CODEX_INSTALL_STEPS.map((s) => <li key={s}>{s}</li>)}
            </ol>
            <div className={lab.sheetFoot}>
              <button type="button" className={lab.act} data-lab-steps-close="" onClick={() => setSteps(false)}>Done</button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
