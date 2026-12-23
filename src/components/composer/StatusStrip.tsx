


import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { TIP_ON_STRIP, useTip } from '../../lib/tips';
import { onViewShown, viewIsHidden } from '../../lib/viewVisibility';
import { bandSentence, bandWindowWord, contextReading, CONTEXT_WORD } from '../../lib/bandWords';
import type { AgentStatus } from '../../types/estate';
import type { BatteryState } from './Battery';
import Glyph, { type GlyphName } from './Glyph';
import HairMeter from './HairMeter';
import Plate from '../avatar/Plate';
import SetGlyph from '../avatar/SetGlyph';
import { DrawnMark, modelFamilyOf } from './picker-looks/ModelMark';
import { EffortGauge, effortStep } from './picker-looks/EffortReading';
import BarProjectBadge from './bar-project-badge/BarProjectBadge';
import { ESTATE_BUILD } from '../../lib/edition';
import css from './ComposerDock.module.css';
import hair from './HairlineBand.module.css';
import soul from './BottomBarSoul.module.css';
import glyphCss from './Glyph.module.css';

function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** A divider between two items on the strip. A rule, not a glyph: a `|` typed
 *  as text fails the contrast floor at every size (see ComposerDock's own
 *  note), and a drawn 1px border carries no text node for the audit to read. */
function Rule(): JSX.Element {
  return <span className={css.rule} aria-hidden="true" />;
}

/** Which surface is rendering, which decides the data-* vocabulary the tests
 *  and the capture harness anchor on. A test hook, never a drawing change. */
export type StripSurface = 'dock' | 'chat';

export interface StripIdentity {
  

  dot: AgentStatus | null;
  /** His question is on the subject's screen: the mark's state reads asking, as the rail row's dot does (Look C). */
  asking?: boolean;
  plate: { kind: 'agent' | 'project'; id: string };
  word: string;
  tip: string | null;
  

  herChat?: boolean;
}

export interface StripDoor {
  open: boolean;
  disabled: boolean;
  /** A selection is executing and its durable answer has not landed yet. */
  pending?: boolean;
  tip: string | null;
  onOpen: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  /** THE READING WITHOUT ITS DOOR (Assistant's bar, rail/AssistantStrip: the dock's menus behind these doors act on the lane in
   *  front, never on her): drawn in the door's own dress and words, with no press, no menu and no chevron. Absent on
   *  every dock and chat door, which are exactly as before. */
  plain?: boolean;
}

export interface StripAccount extends StripDoor {
  /** `read` wears the ident dress with the family's mark; `absent` is the mono
   *  named-absence dress with no glyph (the console's NO ACCOUNT ON THIS
   *  ROW). */
  form: 'read' | 'absent';
  word: string;
  /** The account's plan word, drawn quietly after its name ("Ultra"), or null for none (ask d12754). */
  plan?: string | null;
  

  family?: 'claude' | 'codex' | 'gemini' | null;
  /** The address is not known, so the word is the home name: drawn in a dashed
   *  outline, never a blank pill. */
  dashed?: boolean;
  /** The plain sentence a screen reader reads for the door. */
  label?: string;
  /** The address this account holds, when read: safe view numbers the word and the address as one account. */
  address?: string;
  /** THE DOOR'S MARK ALONE ON A NARROW BAR (ask 7dd1ea): false once the dock's ladder has taken the account's word off
   *  the row (lib/bandDrops `accountWord`). The door stays where it stood and opens what it opened, drawing its
   *  family's mark (the account ring where no family is read); the word stays in its name and its tip. Absent or
   *  true, the word is drawn, as on every bar before. */
  wordShown?: boolean;
  /** A small caret after the words: the chip opens a card over the bar (the switcher card, ask 81cb53). */
  caret?: boolean;
  /** A pick waits on this chip (the switcher's held rule): it wears the clay line until the pick applies. */
  held?: boolean;
  /** THE PLAN AT THE BAR'S OWN SIZE (switcher polish 1): "orchard · Claude Ultra", a quiet dot and plain words in place
   *  of the small boxed capsule. */
  planPlain?: boolean;
  /** THE HELD PICK IN THE CHIP (switcher polish 2): "orchard → Codex next, when Research pauses", in place of the plan,
   *  with the picked way's mark. Cancel stands beside the chip, never inside it. */
  heldLine?: string | null;
  heldMark?: 'claude' | 'codex' | null;
  

  /** The 429 state points at this door: switching account is the fix. The
   *  caller names the class because the alarm dress is the surface's own. */
  alertClass: string | null;
}

export interface StripModel extends StripDoor {
  glyph: GlyphName;
  word: string;
  /** THE WORD CHANGES IN PLACE (switcher polish 7): a new word rises in on the app's layout timing, so a switch made
   *  on the card is seen landing on the bar. Off, a word simply changes. */
  swap?: boolean;
  /** The canonical effort token shared by the chip, tip and picker. */
  effort: string | null;
  /** Narrow strips drop the bracket before the model, retaining the reading. */
  effortVisible?: boolean;
  /** The service tier caption (the codex row's `fast`), or null. */
  speed: string | null;
  /** The CLI version printed by this pane's own row, or null. */
  version?: string | null;
  

  note?: 'unconfirmed' | null;
}

export interface StripCtx {
  pct: string;
  color: string;
  /** The lane's own compaction count, above zero, or null: an absent badge
   *  draws NOTHING instead of x0. */
  compactions: number | null;
  tip: string | null;
}

export interface StripWindowRow {
  key: string;
  /** The caller's short spelling of the window (`5H`, `7D`, `f`). The band draws the window's word from
   *  lib/bandWords instead, and swaps this word for that one at the head of the meter's sentence. */
  short: string;
  

  tomb: boolean;
  state: BatteryState;
  left: number | null;
  pct: string;
  pctColor: string;
  batteryLabel: string;
  tip: string | null;
  aged: 'row' | null;
  /** The inline reset beside the 5H window, when the row carries one. */
  reset: string | null;
  

  job?: string | null;
  /** The job's own sentence, the one tip the strip speaks (TipLayer `TIP_ON_STRIP`), or null. It outlives the phrase:
   *  the last job's figure stays here after the phrase has gone. */
  jobTip?: string | null;
}

export interface StripRead {
  /** The whole relayed statusline on the block's tip - the console's honesty
   *  anchor. Null carries no tip. */
  tip: string | null;
  ctx: StripCtx | null;
  /** The spent banner, between CTX and the windows: when the window is back,
   *  as a day and a time (`backText`), never a countdown. */
  banner: string | null;
  windows: StripWindowRow[];
  /** The donor's own `no reading yet`, drawn in place of the windows when the
   *  meter answered nothing about the seat. Null when windows carry the read. */
  absent: string | null;
  /** The trailing reset: the hourglass and a time, or a named absence. */
  reset:
    | { form: 'time'; text: string; tip: string | null }
    | { form: 'absent'; text: string; tip: string | null }
    | null;
  /** A LATE READING KEEPS ITS LAST VALUE (fix 599): the figures are the lane's last reading, kept while its link comes
   *  back, and this is how old they are ("6s old"), drawn once after them in the back time's quiet ink. Absent or null
   *  draws nothing. */
  kept?: string | null;
}



export interface StripCodex {
  /** The model's display name, "GPT 6.1 Sol", from codex-model.conf as the lane host read it. */
  name: string;
  /** Percent of the Codex week left; null draws no battery, and `pct` says the week is unknown. */
  left: number | null;
  state: BatteryState;
  pct: string;
  pctColor: string;
  /** The gauge's accessible name. */
  label: string;
  tip: string | null;
  open: boolean;
  onOpen: () => void;
}

export interface StatusStripProps {
  surface: StripSurface;
  identity: StripIdentity | null;
  /** The row itself, so a caller that has to fit this band into a narrow pane
   *  can measure what it could not draw. Nothing here reads it. */
  rowRef?: Ref<HTMLDivElement>;
  /** The console's relay arms, drawn INSTEAD of the doors and the read. */
  fallback?: ReactNode;
  account: StripAccount | null;
  model: StripModel | null;
  read: StripRead | null;
  

  context?: StripDoor | null;
  /** A dynamic session loop, chat only. */
  loop?: {
    word: string;
    time: string;
    tip: string | null;
    

    running: boolean;
    onStop?: () => void;
    disabled?: boolean;
  } | null;
  /** The console's permission door. The chat carries none. */
  trailing?: ReactNode;
  /** The Codex gauge, after the seat's windows, while the lane runs a Codex round. */
  codex?: StripCodex | null;
  /** THE LAB PICK (LabPick, ask 37518c): Claude, Codex or Claude on API credits, drawn ahead of the account and model
   *  doors on a lane it is offered on. Absent everywhere else, and the row is exactly as before. */
  lab?: ReactNode;
}

/** One pending mark for both binding doors. The pending fact belongs to the
 * caller, but its dress belongs here so an account pick and a model pick can
 * never grow different loading furniture on different surfaces. */
function DoorPending(): JSX.Element {
  return <span className={css.doorSpinner} data-door-pending="" aria-hidden="true" />;
}



function LoopMark({ running }: { running: boolean }): JSX.Element {
  return (
    <span
      className={cn(css.loopMark, running && css.loopMarkRun)}
      data-chat-loop-mark={running ? 'running' : 'stopped'}
      aria-hidden="true"
    >
      <Glyph name="rotate" size={13} ink="mark" />
    </span>
  );
}

/** THE SIZE EVERY MARK ON THE BAND IS DRAWN AT: the model ident's glyph, the Codex
 *  mark beside an account and Claude's spark are each a 12 px square, so the
 *  account pill's mark sits at the height and weight of the model's beside it. */
export const BAND_MARK_PX = 12;

/** THE OUTLINE CROWN'S SIZE ON THE BAND, the Hairline sheet's own (bar-a-hairline-ink.html: `g-ctl-model z13`, beside
 *  the seat's mark at 12). Only the crown takes it; the Fable and Codex marks keep {@link BAND_MARK_PX}. */
export const BAND_CROWN_PX = 13;



export function ClaudeSpark(): JSX.Element {
  return (
    <span className={css.familyIcon} data-account-family="claude" aria-hidden="true">
      <Glyph name="claude" size={BAND_MARK_PX} />
    </span>
  );
}



export function GeminiMark(): JSX.Element {
  const id = `gemini-tint-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  return (
    <span className={css.familyIcon} data-account-family="gemini" aria-hidden="true">
      <span className={glyphCss.wrap} aria-hidden="true">
        <svg className={glyphCss.svg} width={BAND_MARK_PX} height={BAND_MARK_PX} viewBox="0 0 100 100" aria-hidden="true"
          focusable="false">
          <defs>
            <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#3478F6" />
              <stop offset="0.5" stopColor="#6A78EE" />
              <stop offset="1" stopColor="#A062D8" />
            </linearGradient>
          </defs>
          <path d="M50 0C50 20 80 50 100 50C80 50 50 80 50 100C50 80 20 50 0 50C20 50 50 20 50 0Z"
            style={{ fill: `url(#${id})` }} />
        </svg>
      </span>
    </span>
  );
}

/** THE MARK BESIDE AN ACCOUNT NAME THAT WEARS NO PILL (the estate's receipt for a
 *  seat, drawn while the lane's own row cannot be read). Claude's spark when the
 *  seat's family is read as claude; the plain account ring it always drew for a
 *  Codex seat and for a family that is not read, so a Codex account never shows
 *  the spark and no family is ever guessed. */
export function AccountMark({ family }: { family: 'claude' | 'codex' | null | undefined }): JSX.Element {
  return family === 'claude' ? <ClaudeSpark /> : <Glyph name="acct" size={BAND_MARK_PX} />;
}

/** The account chip - the accounts door in every spelling the slot has. Also
 *  the one drawing of that chip, exported so no surface grows a second one. */
export function AccountDoor({ surface, account }: { surface: StripSurface; account: StripAccount }): JSX.Element {
  const tip = useTip();
  const doorAttr = surface === 'dock' ? { 'data-dock-door': 'account' } : { 'data-chat-door': 'account' };
  

  const dress = {
    'data-account-dress': account.form === 'absent' ? 'absent' : 'bar',
    ...(surface === 'dock' ? { 'data-tray-door': 'seats' } : {}),
  };
  if (account.form === 'absent') {
    return (
      <button
        type="button"
        className={cn('mono', css.doorAbsent, account.open && css.doorOpen,
          account.pending && css.doorPending)}
        {...doorAttr}
        {...dress}
        disabled={account.disabled}
        aria-busy={account.pending || undefined}
        aria-haspopup="dialog"
        aria-expanded={account.open}
        data-tip={tip(account.tip)}
        onClick={account.onOpen}
        ref={account.buttonRef}
      >
        {account.pending && <DoorPending />}
        {account.word}
      </button>
    );
  }
  /* ONE ROW AT EVERY WIDTH (ask 7dd1ea): past its rung the door keeps its mark and gives its word to its name. */
  const wordShown = account.wordShown !== false;
  const geminiDrawn = ESTATE_BUILD && account.family === 'gemini';
  const familyDrawn = account.family === 'claude' || account.family === 'codex' || geminiDrawn;
  /* THE READING WITHOUT ITS DOOR (StripDoor `plain`): the door's own dress at rest (`.door:disabled` keeps it and takes
   * only the hover and the pointer), and nothing that says a menu stands behind it. */
  const plain = account.plain === true;
  return (
    <button
      type="button"
      className={cn(css.ident, css.door, account.open && css.doorOpen,
        account.pending && css.doorPending, account.alertClass)}
      {...doorAttr}
      {...dress}
      aria-label={account.label ?? (wordShown ? undefined : account.word)}
      data-account-word={wordShown ? undefined : 'off'}
      data-account-unread={account.dashed ? 'true' : undefined}
      data-account-held={account.held ? '' : undefined}
      data-door-plain={plain ? '' : undefined}
      disabled={account.disabled || plain}
      aria-busy={account.pending || undefined}
      aria-haspopup={plain ? undefined : 'dialog'}
      aria-expanded={plain ? undefined : account.open}
      data-tip={tip(account.tip)}
      onClick={plain ? undefined : account.onOpen}
      ref={account.buttonRef}
    >
      {account.pending && <DoorPending />}
      {account.family === 'claude' && <ClaudeSpark />}
      {account.family === 'codex' && (
        <span className={css.familyIcon} data-account-family="codex" aria-hidden="true">
          <Glyph name="codex" size={BAND_MARK_PX} />
        </span>
      )}
      {ESTATE_BUILD && account.family === 'gemini' && <GeminiMark />}
      {!wordShown && !familyDrawn && <AccountMark family={null} />}
      {/* SAFE VIEW (lib/safeView): the account's word reads "Account 1" and on while the view is on. */}
      {wordShown && <span className={css.accountWord} data-safe-account={account.address ?? ''}>{account.word}</span>}
      {wordShown && account.heldLine ? (
        <>
          <span className={css.accountArrow} aria-hidden="true">→</span>
          {account.heldMark === 'codex' ? (
            <span className={css.familyIcon} aria-hidden="true"><Glyph name="codex" size={BAND_MARK_PX} /></span>
          ) : account.heldMark === 'claude' ? <ClaudeSpark /> : null}
          <span className={css.accountHeld} data-account-held-line="">{account.heldLine}</span>
        </>
      ) : wordShown && account.plan && account.planPlain ? (
        <>
          <span className={css.accountSep} aria-hidden="true">·</span>
          <span className={css.accountPlanPlain} data-account-plan="">{account.plan}</span>
        </>
      ) : wordShown && account.plan ? <span className={css.accountPlan} data-account-plan="">{account.plan}</span> : null}
      {wordShown && account.caret && !account.heldLine && !plain ? (
        <span className={css.accountCaret} data-account-caret="" aria-hidden="true">
          <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.2"
            strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 5.25 4 2.75l2.5 2.5" /></svg>
        </span>
      ) : null}
    </button>
  );
}



export function modelEffortWord(effort: string): string {
  const words: Record<string, string> = {
    low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High',
    /* `ultra` is the Codex CLI's own top level and `ultracode` is Claude's
     * mode (lib/chrome's EFFORT_TOKENS keeps them apart), so each keeps its
     * own word, the one its picker row draws. */
    max: 'Max', ultra: 'Ultra', ultracode: 'Ultracode',
  };
  return Object.hasOwn(words, effort) ? words[effort]
    : effort.charAt(0).toUpperCase() + effort.slice(1).toLowerCase();
}



export function ModelDoor({ surface, model }: { surface: StripSurface; model: StripModel }): JSX.Element {
  const tip = useTip();
  const doorAttr = surface === 'dock' ? { 'data-dock-door': 'model' } : { 'data-chat-door': 'model' };
  const speedAttr = surface === 'dock' ? 'data-dock-speed' : 'data-chat-speed';
  const effortAttr = surface === 'dock' ? 'data-dock-effort' : 'data-chat-effort';
  const baseTip = model.tip?.trim();
  

  const modelTip = model.effort
    ? `${baseTip ? baseTip.replace(/[.!?]$/, '') + '. ' : ''}Effort: ${modelEffortWord(model.effort)}.`
    : model.tip;
  /* THE OUTLINE CROWN (the Hairline sheet, 11 Oct 2026). Where the band drew the filled clay crown for an Opus model,
   * it draws the glyph set's own outline crown (src/assets/glyphs/ctl-model.svg, the sheet's g-ctl-model path byte for
   * byte) at 13 points in the quiet tone, 8 from the words. Since the picker was built in (20 Oct 2026) it stands only
   * for a word that names no Claude family: every Claude model draws its cut stone below, and other surfaces keep the
   * filled crown. */
  const crown = model.glyph === 'opus';
  

  const markFamily = model.glyph !== 'codex' ? modelFamilyOf(model.word) : null;
  const gauge = model.effort !== null && effortStep(model.effort) !== null;
  /* ONE SPOKEN NAME WHERE THE GAUGE STANDS (task 84, 25 Oct 2026). The gauge keeps the level's words in a hidden span,
   * and that span is positioned out of the line inside an inline flex box, so a browser's name reading treats it as its
   * own block and puts a space before the comma ("Opus 5.5 , Extra High"). Where the gauge is drawn the door states its
   * name outright, in the same words and with the captions after it, so every WebKit and every reader says it one way. */
  const gaugeShown = gauge && model.effort !== null && model.effortVisible !== false;
  const doorName = gaugeShown
    ? [`${model.word}, ${modelEffortWord(model.effort as string)}`, model.note, model.speed]
      .filter(Boolean).join(', ')
    : undefined;
  /* The first word this door drew stands still; every later one rises in, where the caller asked for it. */
  const firstWord = useRef(model.word);
  const swapped = model.swap === true && model.word !== firstWord.current;
  /* THE READING WITHOUT ITS DOOR (StripDoor `plain`), as the account's above. */
  const plain = model.plain === true;
  return (
    <button
      type="button"
      className={cn(css.ident, css.door, (crown || markFamily !== null) && hair.crownDoor, model.open && css.doorOpen,
        model.pending && css.doorPending)}
      {...doorAttr}
      data-door-plain={plain ? '' : undefined}
      disabled={model.disabled || plain}
      aria-busy={model.pending || undefined}
      aria-haspopup={plain ? undefined : 'dialog'}
      aria-expanded={plain ? undefined : model.open}
      aria-label={doorName}
      data-tip={tip(modelTip)}
      onClick={plain ? undefined : model.onOpen}
      ref={model.buttonRef}
    >
      {
}
      {model.pending && <DoorPending />}
      {
}
      {markFamily !== null ? (
        <DrawnMark family={markFamily} size={BAND_CROWN_PX} lit />
      ) : crown ? (
        <span className={hair.crown} data-model-mark="crown"><SetGlyph name="ctl-model" size={BAND_CROWN_PX} /></span>
      ) : (
        <span className={model.glyph === 'fable' ? css.modelSpark : undefined}><Glyph name={model.glyph} size={BAND_MARK_PX} ink={model.glyph === 'fable' ? 'mark' : undefined} /></span>
      )}
      <span key={swapped ? model.word : undefined} className={swapped ? css.wordSwap : undefined}
        data-model-word="">{model.word}{model.effort && model.effortVisible !== false ? (
        gauge ? (
          <span {...{ [effortAttr]: model.effort }}>
            <EffortGauge effort={model.effort} word={modelEffortWord(model.effort)} />
          </span>
        ) : (
          <span {...{ [effortAttr]: model.effort }}>{` (${modelEffortWord(model.effort)})`}</span>
        )
      ) : null}</span>
      {/* THE SERVICE TIER IN ITS OWN CAPTION, never folded into the effort
          word: a speed lane is not a spend. Only a row that prints one draws
          one. */}
      {model.note ? (
        <span className={`mono ${css.doorSpeed}`} data-door-note={model.note}>
          {model.note.toUpperCase()}
        </span>
      ) : null}
      {model.speed ? (
        <span className={`mono ${css.doorSpeed}`} {...{ [speedAttr]: model.speed }}>
          {model.speed.toUpperCase()}
        </span>
      ) : null}
      {
}
    </button>
  );
}

/** THE CONTEXT READING'S PARTS, one spelling for its two holders (the door, and the plain reading a surface with no
 *  door draws): the word, its hairline, the figure in the colour the caller handed over, and the compaction badge. A
 *  surface with no reading yet draws the word alone, as CTX did. */
function ContextReading({ ctx }: { ctx: StripCtx | null }): JSX.Element {
  const tip = useTip();
  const meter = ctx !== null ? contextReading(ctx.pct, ctx.color) : null;
  return (
    <>
      <span className={hair.label} data-hair-label="">{CONTEXT_WORD}</span>
      {ctx !== null ? (
        <>
          {meter !== null ? <HairMeter state={meter.state} left={meter.left} label={null} /> : null}
          <span className={hair.figure} data-hair-figure="" style={{ color: ctx.color }}>
            {ctx.pct}
          </span>
          {/* THE COMPACTION BADGE, a relay like everything else here: the count
              is the lane's own digits, and null means the lane said nothing,
              so an absent badge draws NOTHING instead of x0. */}
          {ctx.compactions !== null ? (
            <span className={css.compact} data-tip={tip(ctx.tip)}>
              {`x${ctx.compactions}`}
            </span>
          ) : null}
        </>
      ) : null}
    </>
  );
}




/** True while the window is not in front: the app's own visibility signal, read as Assistant's plate reads it. */
function useViewHidden(): boolean {
  const [hidden, setHidden] = useState(viewIsHidden);
  useEffect(() => {
    const sync = (): void => setHidden(viewIsHidden());
    document.addEventListener('visibilitychange', sync);
    const off = onViewShown(sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      off();
    };
  }, []);
  return hidden;
}

/** The lane's state as one word for the sheet: his question first, then the dot's own five states. */
function markState(identity: StripIdentity): string {
  return identity.asking === true ? 'asking' : identity.dot ?? 'none';
}



function PresenceMark({ identity }: { identity: StripIdentity }): JSX.Element {
  return (
    <span className={soul.presence} data-bar-mark="presence" data-bar-state={markState(identity)}>
      <span className={soul.presencePulse} aria-hidden="true" />
      <Plate kind={identity.plate.kind} id={identity.plate.id} size={24} active inHerChat={identity.herChat === true} />
    </span>
  );
}

export default function StatusStrip({
  surface, identity, fallback, account, model, read, trailing, rowRef, context = null,
  loop = null, codex = null, lab = null,
}: StatusStripProps): JSX.Element {
  const tip = useTip();
  /* THE WINDOW SLOT'S OWN NAME, in each surface's vocabulary. It was the
   * chat's alone until the console grew a measured ladder of its own
   * (terminal status bar brief, 2026-08-25) and its tests needed to ask which
   * window is still on the row. A test hook on both surfaces now, never a
   * drawing change on either. */
  const winAttr = (key: string): Record<string, string> => ({
    [surface === 'chat' ? 'data-chat-win' : 'data-dock-win']:
      key === 'scoped:fable' ? 'fable' : key,
  });
  /* The trailing reset, same idiom: the console's ladder gives this slot up
   * first, so a test has to be able to see it leave. */
  const resetAttr = (): Record<string, string> => (
    { [surface === 'chat' ? 'data-chat-reset' : 'data-dock-reset']: '' }
  );
  /* THE BAR SAYS IT IS PRESENCE on its row, for its sheet, with the hold while the window is not in front. */
  const viewHidden = useViewHidden();
  const wayAttr = { 'data-bottom-bar-way': 'presence', ...(viewHidden ? { 'data-bar-held': '' } : {}) };
  return (
    <div className={cn(css.stripLine, css.stripUpper)} data-status-strip={surface} {...wayAttr} ref={rowRef}>
      {identity ? (
        <>
          {
}
          <BarProjectBadge identity={identity}><PresenceMark identity={identity} /></BarProjectBadge>
          {identity.word !== '' && (
            <span className={cn(css.workspace, soul.presenceName)} data-tip={tip(identity.tip)}>
              {identity.word}
            </span>
          )}
        </>
      ) : null}

      {fallback !== undefined ? fallback : (
        <>
          {account && <AccountDoor surface={surface} account={account} />}
          {/* THE SWITCHER BESIDE THE CHIP (LabPick, ask 81cb53): a held pick's line and Cancel, and the card's portal. */}
          {lab}
          {/* The LOCKED divider - "divider between account and model" - drawn
              only when there are two things to divide. */}
          {account && model ? <Rule /> : null}
          {model && <ModelDoor surface={surface} model={model} />}
          {account || model ? <Rule /> : null}

          {read && (() => {
            

            const onFable = model?.glyph === 'fable';
            const windows = read.windows.filter((w) => w.key !== 'scoped:fable' || onFable);
            const contextDrawn = context !== null || read.ctx !== null;
            return (
            /* THE READ. On the console the tip is the lane's own statusline,
               verbatim - the honesty anchor: a parse defect shows up as the
               title disagreeing with the digits beside it. */
            <div className={cn(css.readBlock, hair.read, soul.readFixed)} data-tip={tip(read.tip)} {...(surface === 'chat' ? { 'data-chat-read': '' } : {})}>
              {loop !== null && surface === 'chat' ? (
                loop.onStop ? (
                  <button
                    type="button"
                    className={cn(css.win, css.contextDoor)}
                    data-chat-loop=""
                    data-chat-door="loop-stop"
                    data-tip={tip(loop.tip)}
                    disabled={loop.disabled}
                    onClick={loop.onStop}
                  >
                    <span className={css.winLabel}>
                      <LoopMark running={loop.running} />
                      {loop.word}
                    </span>
                    <span className={css.pct}>{loop.time}</span>
                  </button>
                ) : (
                  <span className={css.win} data-chat-loop="" data-tip={tip(loop.tip)}>
                    <span className={css.winLabel}>
                      <LoopMark running={loop.running} />
                      {loop.word}
                    </span>
                    <span className={css.pct}>{loop.time}</span>
                  </span>
                )
              ) : null}
              {/* CONTEXT, the first reading (the Hairline sheet): the word, its
                  hairline and its figure, no glyph before it. It is still the
                  door it was (CTX's popup carries the action and its sentence)
                  and the compaction badge still rides it. The callers hand the
                  reading over as a figure and a colour, so the meter's percent
                  and tone are read back out of those; a figure that does not
                  read draws no meter. The meter says nothing to a screen reader:
                  the figure beside it already says the percent. */}
              <>
              {context !== null ? (
                <button
                  type="button"
                  className={cn(hair.reading, css.contextDoor, context.open && css.doorOpen)}
                  {...(surface === 'chat'
                    ? { 'data-chat-ctx': '', 'data-chat-door': 'context' }
                    : { 'data-dock-door': 'context' })}
                  disabled={context.disabled}
                  aria-haspopup="dialog"
                  aria-expanded={context.open}
                  data-tip={tip(context.tip)}
                  onClick={context.onOpen}
                  ref={context.buttonRef}
                >
                  <ContextReading ctx={read.ctx} />
                </button>
              ) : read.ctx !== null ? (
                <span className={hair.reading} {...(surface === 'chat' ? { 'data-chat-ctx': '' } : {})}>
                  <ContextReading ctx={read.ctx} />
                </span>
              ) : null}

              {read.banner ? (
                <span className={css.banner} {...(surface === 'chat' ? { 'data-chat-banner': '' } : {})}>
                  <span className={css.bannerBack}>{read.banner}</span>
                </span>
              ) : null}

              {read.absent !== null ? (
                <span className={css.slotAbsent} {...(surface === 'chat' ? { 'data-chat-noread': '' } : { 'data-dock-noread': '' })}>
                  {read.absent}
                </span>
              ) : windows.map((w, i) => {
                /* THE WINDOW'S WORD, from lib/bandWords by the row's own key
                   (5 hours, 7 days, Fable week, Monthly); the caller's short
                   word is no longer drawn. */
                const word = bandWindowWord(w.key, w.short);
                

                const rule = i > 0 || contextDrawn ? <Rule /> : null;
                if (w.tomb) {
                  

                  return (
                    <Fragment key={w.key}>
                    {rule}
                    <span
                      className={hair.reading}
                      data-fable-tomb=""
                      data-safe-usage=""
                      data-tip={tip(w.tip)}
                      {...winAttr(w.key)}
                    >
                      <span className={hair.label} data-hair-label="">{word}</span>
                      <span className={hair.figure} style={{ color: w.pctColor }}>
                        {w.pct}
                      </span>
                    </span>
                    </Fragment>
                  );
                }
                /* THE JOB'S SENTENCE IS THIS READING'S TIP while one exists, and the one tip the strip lets speak. */
                const jobTip = w.jobTip ?? null;
                

                return (
                  <Fragment key={w.key}>
                  {rule}
                  <span
                    className={hair.reading}
                    data-aged={w.aged ?? undefined}
                    data-safe-usage=""
                    data-tip={tip(jobTip ?? w.tip)}
                    {...(jobTip !== null ? { [TIP_ON_STRIP]: '' } : {})}
                    {...winAttr(w.key)}
                    {...(w.key === '7d' && !windows.some((o) => o.key === '5h') ? { 'data-sole-window': '' } : {})}
                  >
                    <span className={hair.label} data-hair-label="">{word}</span>
                    {/* THE METER CARRIES THE CALLER'S OWN SENTENCE, with its
                        short word swapped for the word the band draws, so a
                        screen reader hears what the band says. */}
                    <HairMeter
                      state={w.state}
                      left={w.left}
                      label={bandSentence(w.batteryLabel, w.short, word)}
                    />
                    {/* THE DIGITS SAY WHERE THEY CAME FROM: the caller tones a
                        relayed or aged figure in the unknown tone, a fresh one
                        in its window's own, and this component never re-judges
                        the colour it was handed. */}
                    <span className={hair.figure} data-hair-figure="" style={{ color: w.pctColor }}>
                      {w.pct}
                    </span>
                    {/* THE BACK AT TIME, the time alone, in the quietest word
                        colour and never the figure's tone (the Hairline sheet). */}
                    {w.reset ? <span className={hair.back} data-hair-back="">{w.reset}</span> : null}
                    {/* WHAT THE JOB COST, after the back time and in its quiet ink: no new colour, no mark that moves. */}
                    {w.job ? (
                      <span className={hair.job} {...{ [surface === 'chat' ? 'data-chat-job' : 'data-dock-job']: '' }}>
                        {w.job}
                      </span>
                    ) : null}
                  </span>
                  </Fragment>
                );
              })}
              </>

              {read.kept ? (
                <span className={hair.back} data-bar-kept="">{read.kept}</span>
              ) : null}

              {read.reset ? (
                

                <>
                  <Rule />
                  {read.reset.form === 'time' ? (
                    <span
                      className={css.ident}
                      data-safe-usage=""
                      data-tip={tip(read.reset.tip)}
                      {...resetAttr()}
                    >
                      <Glyph name="hourglass" size={12} />
                      <span className={css.reset}>{read.reset.text}</span>
                    </span>
                  ) : (
                    <span className={css.slotAbsent} data-tip={tip(read.reset.tip)}>
                      {read.reset.text}
                    </span>
                  )}
                </>
              ) : null}
            </div>
            );
          })()}
        </>
      )}

      {/* THE CODEX GAUGE, after the seat's own windows and in their idiom: the Codex glyph, the
          model's name, the week's meter and its digits in the row's own tone. It is a door like
          Context, so a press opens the lane's Codex rounds. A week nobody read draws no meter and
          says so in words, never a number. Since the Hairline bar its meter is the hairline too,
          so the band draws no cells anywhere. */}
      {codex !== null ? (
        <>
          <Rule />
          <button
            type="button"
            className={cn(css.win, css.contextDoor, codex.open && css.doorOpen)}
            {...(surface === 'chat' ? { 'data-chat-door': 'codex' } : { 'data-dock-door': 'codex' })}
            data-codex-gauge=""
            data-safe-usage=""
            data-codex-week={codex.left === null ? 'unknown' : String(Math.round(codex.left))}
            aria-haspopup="dialog"
            aria-expanded={codex.open}
            aria-label={codex.label}
            data-tip={tip(codex.tip)}
            onClick={codex.onOpen}
          >
            <span className={css.winLabel} data-safe-usage-keep="">
              <Glyph name="codex" size={BAND_MARK_PX} />
              <span data-codex-name="">{codex.name}</span>
            </span>
            {codex.left !== null ? (
              <HairMeter
                state={codex.state}
                left={codex.left}
                label={`Codex week ${codex.pct} left`}
              />
            ) : null}
            <span className={css.pct} style={{ color: codex.pctColor }} data-codex-pct="">
              {codex.pct}
            </span>
          </button>
        </>
      ) : null}

      <span className={css.spacer} />
      {trailing}
    </div>
  );
}
