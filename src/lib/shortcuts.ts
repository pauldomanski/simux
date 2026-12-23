


import { useEffect } from 'react';
import { dialogHeld, useStore, type DialogState } from '../store/useStore';
import { TERMINAL_SCALE_DEFAULT } from '../types/estate';
import { runCopy, runSelectAll } from './clipboard';
import { escapeLayerDepth, markEscapeSpent } from './escapeLayer';
import { focusedPtyId } from './focus';
import { hostKey } from './presence';
import type { LaneAddress } from './laneMap';
import { reportFailure } from './alert';
import { jumpToNextWaiting } from './waitingLanes';
import { backToChat, backToLane, chatInFront, laneTabOf, showTerminal, terminalShown, type LaneReturnTarget } from './chatView';
import { lastFolded, stageGrow, stagePiece, stageShrink } from './laneStage';
import { restoreExpandedPages } from './htmlPage';
import { plainEscape, returnToChat } from './chatHome';
import { fieldHadItsPress, stepHome, type HomeState } from './escapeHome';
import { findChord, findSaidChord, isComposingKey } from './keyMap';
import { chatFindLane, openChatFind } from './chatFind';
import { armFocusMemory } from './focusReturn';
import { isComposerArea } from './composer';
import { paneKind, type Pane } from '../types/estate';
import { laneNamer } from './laneNames';
import { assistantSide } from './assistantSide';
import { withThe } from './theWord';
import { runQuoteBack } from './quoteBack';
import { toggleSafeView } from './safeView';
import { columnOpenNow, inboxAwayNow, pressInboxFold } from './inboxFold';
import { openAllInbox } from './inboxDoor';
import { sameLaneAddress } from './laneMap';

/** What a keystroke means. Nothing here touches CMUX; these are all view acts. */
export type Action =
  | { type: 'togglePalette' }
  | { type: 'toggleInspector' }
  /** Cmd+E opens estate Search. */
  | { type: 'toggleFiles' }
  | { type: 'newTab' }
  | { type: 'split'; dir: 'right' | 'down' }
  /** The estate-wide walk (⌘[ / ⌘]): every seat in rail order, across project
   *  boundaries. Distinct from {@link Action cycleProjectAgent} by scope, and
   *  both exist because neither can do the other's job. */
  | { type: 'cycleAgent'; delta: 1 | -1 }
  /** The project-scoped walk (⌘↑ / ⌘↓): agents of the SELECTED project only,
   *  wrapping at its ends and never crossing into another project. */
  | { type: 'cycleProjectAgent'; delta: 1 | -1 }
  /** ⌘← / ⌘→: the selected seat's places (its chat, then each tab), wrapping at the ends. A key alone since
   *  10 Oct 2026: the menu names no tab, so this chord is no menu item's. */
  | { type: 'cycleTab'; delta: 1 | -1 }
  | { type: 'toggleRail' }
  | { type: 'scaleText'; delta: 1 | -1 }
  | { type: 'resetTextScale' }
  /** ⌘, - the Mac's own chord for preferences, and the third door into the
   *  Settings dialog beside the palette row and the DMUX menu item. */
  | { type: 'openSettings' }
  

  | { type: 'openLaneInbox' }
  

  | { type: 'jumpWaiting' }
  /** ⌘G - every lane at a glance: one on demand overlay listing each lane's
   *  task, state and latest confirmed update (components/glance). */
  | { type: 'toggleGlance' }
  /** ⌘. - straight back to the full chat from any state: every page that fills the window goes back in its pane, the
   *  lane's own place comes to the front, and the piece on the lane's stage folds (the stage, wave one, 10 Oct 2026;
   *  STAGE-SPEC.md section 6). The act View, Back to chat runs; see {@link BACK_TO_CHAT}. Not a caret chord, so a
   *  draft in the message box does not refuse it. */
  | { type: 'backToChat' }
  /** ⇧⌘↑ / ⇧⌘↓ - one step bigger or smaller for the piece on the lane's stage (the stage, the flip, 10 Oct 2026;
   *  STAGE-SPEC.md section 6, BIGGER AND SMALLER: "Cmd+Shift+Up grows one step (chip to SIDE to FLIP UP) and
   *  Cmd+Shift+Down shrinks one step ... Both are refused while a text box holds a draft, like the arrow chords, so the
   *  caret keeps its line"). In a text field the same keys select to the start and the end of the text, so this is a
   *  caret chord: see {@link gateAction}. */
  | { type: 'stageSize'; delta: 1 | -1 }
  /** ⇧⌘F - find what he said across every lane (pitch 81, ask 270243): the one chord lib/keyMap registers for it
   *  (`FIND_SAID_CHORD`). Not a caret chord, so a draft in the message box does not refuse it. */
  | { type: 'toggleFindSaid' }
  /** ⇧⌘. - quote the words selected in the chat into its message box (pitch 84, 21 Oct 2026; lib/quoteBack). Free:
   *  ⌘. is Back to chat, no other chord holds Shift with Period, and it moves no caret. It does nothing unless the
   *  selection is quotable (a reply or his own message, never terminal text). */
  | { type: 'quoteBack' }
  /** ⌘F - find in this chat (pitch 86, 21 Oct 2026; lib/chatFind, registered in lib/keyMap `CHORDS`). Answered only with
   *  the keyboard in a lane's chat or its message box and nothing over the chat ({@link runFindInChat}); anywhere else
   *  the press does nothing here. Not a caret chord, so a draft does not refuse it.
   *
   *  CHANGED ON PURPOSE (the basics batch, 15 Nov 2026): it was a keydown only, so that a browser tab kept its own
   *  Command F. WebKit's view has no find of its own to keep, and a page that holds the keyboard sends SIMUX no keydown,
   *  so find in page needed the chord as a native menu item, Edit ▸ Find (lib/menu `FIND_IN_PAGE`). With a page holding
   *  the keyboard the native half opens that browser's find row; anywhere else the item runs this act through the same
   *  gate, so the chord means what it meant. The keydown reading stays, for the browser preview, which has no menu. */
  | { type: 'findInChat' }
  

  | { type: 'toggleSafeView' }
  | { type: 'closeOverlays' };

/** The parts of a KeyboardEvent the decision depends on. A real KeyboardEvent
 *  satisfies this structurally, so tests can pass plain objects. */
export interface KeyChord {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** True mid-IME-composition; a shortcut must never steal those keystrokes. */
  isComposing?: boolean;
  /** The physical key, when the caller has it: Shift turns Period into ">" on a US layout, so the chord is read by it. */
  code?: string;
  /** The legacy key code: 229 is a press the input method is handling, the shape WebKit gives the Enter that ends a
   *  composition (lib/keyMap `isComposingKey`). */
  keyCode?: number;
}



export const SAFE_VIEW_CHORD = { chord: 'Cmd+Shift+S', feature: 'Safe view: client and project names, usage and accounts hidden' } as const;

/** Command with Shift and S, no Control (the shell's) and no Option, never the input method's. */
export function safeViewChord(e: Pick<KeyChord, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'isComposing'>): boolean {
  return e.metaKey === true && e.ctrlKey !== true && e.shiftKey === true && e.altKey !== true
    && e.key.toLowerCase() === 's' && e.isComposing !== true;
}

export interface KeyContext {
  /** Palette or any of the dialogs. The inspector is not an overlay - it is a
   *  column. Counted through {@link overlayIsOpen} rather than listed here,
   *  because "either dialog" stopped being true the moment Edit seat landed. */
  overlayOpen: boolean;
  /** A text-entry element holds the keyboard with a draft in it; bare focus
   *  on an empty field is not enough. Read through {@link isEditingText}, and
   *  it gates ONLY the arrow chords: ⌘K from the middle of a draft must keep
   *  opening the palette. */
  editingText: boolean;
}

/** The input types where typing lands and a caret moves. A type-less input is
 *  one of them by default, and the DOM already says so: its `type` PROPERTY
 *  reflects "text", so the set answers for it with no special case. */
const TEXT_ENTRY_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/**
 * Is this element a text the operator is editing?
 *
 * Three refusals, each deliberate:
 *
 *   - Not every <input> counts, only the {@link TEXT_ENTRY_TYPES}: a checkbox
 *     or a radio has no caret for an arrow chord to steal, so counting one
 *     would kill the navigation chords for nothing.
 *   - xterm's hidden helper textarea never counts. It is a textarea in the
 *     DOM but a terminal to the operator, macOS sends no Command chord to a
 *     tty, and counting it would turn every focused pane into a place the
 *     navigation chords go dead.
 *   - An EMPTY field never counts, and the dock depends on this. The dock
 *     textarea holds focus perpetually (every click, wheel and send in a pane
 *     hands the keyboard back to it), so bare focus is the app's steady
 *     state, not evidence of a draft, and caret motion in an empty box is
 *     meaningless. The field counts once it holds content, and content is
 *     also the only way it can hold a selection, which is why the value check
 *     alone decides both halves of the rule; a contenteditable with no text
 *     content is the same empty box. A field with content, selected or not,
 *     keeps its caret motion and the arrow chords stay refused.
 *
 * Dialog fields need no carve-out here: while an overlay is open the lockout
 * in {@link gateAction} already refuses every chord but Escape.
 *
 * Takes the element rather than reading `document.activeElement` itself so the
 * decision stays pure and testable; both callers pass the live one.
 */
export function isEditingText(el: Element | null): boolean {
  if (!el) return false;
  if (el.classList.contains('xterm-helper-textarea')) return false;
  if (el.tagName === 'TEXTAREA') return (el as HTMLTextAreaElement).value !== '';
  if (el.tagName === 'INPUT') {
    const input = el as HTMLInputElement;
    return TEXT_ENTRY_TYPES.has(input.type) && input.value !== '';
  }
  return (el as HTMLElement).isContentEditable === true && (el.textContent ?? '') !== '';
}

/**
 * Whether a browser page holds the keyboard.
 *
 * WHY THIS EXISTS. The four editing chords, select all, copy, cut and paste,
 * are the page's when the operator is looking at a page and has given it his
 * keyboard. Anywhere else they are DMUX's or macOS's, and this file is where
 * that is decided, because a window listener in the capture phase reaches the
 * chord before the viewport's own handler ever does: without this reading the
 * viewport could not receive a chord however much it wanted to.
 *
 * IT IS THE CANVAS THE VIEWPORT DRAWS, asked of the element that holds the
 * keyboard, by the attribute the viewport puts on it. The viewport's own first
 * law is that the DOCUMENT gates the wire, and this is the same reading from
 * the other side.
 */
export function isBrowserPageFocused(el: Element | null): boolean {
  return el !== null && el.hasAttribute('data-viewport-canvas');
}

/**
 * The four chords a page owns: select all, copy, cut and paste.
 *
 * ONLY THESE FOUR, and only with the accelerator alone. Every other Command
 * chord stays DMUX's own grammar over a focused page, which is the viewport's
 * second law and the reason the address chord, the palette and the rest keep
 * working over a page the operator is reading.
 */
export function isPageEditingChord(e: KeyChord): boolean {
  if (!isPlainCommand(e)) return false;
  const key = e.key.toLowerCase();
  return key === 'a' || key === 'c' || key === 'x' || key === 'v';
}

/** The actions whose chords are caret motion inside a text field. Only these
 *  are refused while the operator edits text; see {@link KeyContext}. The
 *  stage's two are among them: ⇧⌘↑ and ⇧⌘↓ select from the caret to the start
 *  and to the end of the text in every Mac text field. */
function ridesCaretChord(action: Action): boolean {
  return action.type === 'cycleTab' || action.type === 'cycleProjectAgent' || action.type === 'stageSize';
}

/** The overlays. Declared structurally so anything holding this shape - the
 *  store, a test fixture, can be asked the question.
 *
 *  IT EXTENDS THE STORE'S OWN SHAPE rather than listing the dialogs again. The
 *  header under `overlayIsOpen` warned that two hand-written lists of the same
 *  flags would drift, and Dialogs v2 was the round that proved it: Edit project
 *  and the glyph picker both joined `DialogState`, and a second copy here would
 *  have left the keyboard layer able to fire ⌘T behind either of them. The
 *  palette is what this adds, because the palette is not a dialog. */
export interface OverlayState extends DialogState {
  files?: boolean;
  glance?: boolean;
  /** The usage dashboard (ship I): full screen over the panes like glance, so ⌘T must not act behind it either. */
  usage?: boolean;
  /** Find what he said across every lane (⇧⌘F): an overlay like glance. */
  findSaid?: boolean;
  assistantChatAgent?: string | null;
  palette: boolean;
}

/** Is an overlay open? One reading, so the keyboard layer and the native menu
 *  can never disagree about what "open" means. The inspector is deliberately
 *  absent: it is a column, not an overlay.
 *
 *  WHICH FLAGS ARE DIALOGS is the store's answer, through `dialogHeld`, and it
 *  is asked rather than restated here. The store had to grow that reading for
 *  its own immovable-dialog rule (nothing may open over a dialog holding
 *  input), and two hand-written lists of the same four flags is precisely the
 *  drift this function's own header warns about: a fifth dialog would have been
 *  added to one of them and left out of the other. */
export function overlayIsOpen(s: OverlayState): boolean {
  return s.palette || s.files === true || s.glance === true || s.usage === true || s.findSaid === true || s.assistantChatAgent != null || dialogHeld(s);
}

/**
 * WHETHER AN OVERLAY SEALS THE WINDOW'S BANDS (App, the inert bands): every overlay does, but Assistant's chat on the right
 * side alone. There, where the console lends its place (lib/assistantSide), her chat stands in the middle band like any
 * lane's (ff2517e44) and the console makes the lane's view under it inert itself; sealing the bands sealed her own box
 * and the inbox's handle with them (the final sweep of 14 Nov 2026: his rule, the inbox fold key always on screen). The
 * keys stay held while she is open (`overlayIsOpen`), so no chord reaches the lane under her, and her own Escape closes
 * her. Her floating sheet seals as before.
 */
export function overlaySealsBands(s: OverlayState): boolean {
  if (!overlayIsOpen(s)) return false;
  const assistantOnTheSideAlone = s.assistantChatAgent != null && assistantSide() !== null && !overlayIsOpen({ ...s, assistantChatAgent: null });
  return !assistantOnTheSideAlone;
}

/**
 * THE lockout, and the only copy of it.
 *
 * While an overlay is open nothing fires but `closeOverlays`, so ⌘T never opens
 * a tab behind a dialog the operator is still filling in. Both routes into the
 * app run every action through here - the WebView keydown path via
 * {@link resolveKey}, and macOS's own NSMenu key equivalents via
 * `runMenuItem` - because macOS hands a menu accelerator straight to the menu
 * without the WebView ever seeing a keydown. That was R6-P1-1: the DOM layer
 * refused correctly and ⌘T/⌘D/⌘I fired underneath an open palette anyway. A
 * second implementation of this rule on the menu side would drift; there is one.
 */
export function gateAction(action: Action | null, ctx: KeyContext): Action | null {
  if (!action) return null;
  if (ctx.overlayOpen && action.type !== 'closeOverlays') return null;
  /* The composer trap, in the same single copy as the overlay lockout. The
   * arrow chords are caret motion in a text field that holds a draft, so
   * while one does they resolve to nothing here: the keydown route then
   * leaves the default alone and the caret moves, and the menu route refuses
   * the action for the same reason through the same line. An empty focused
   * field raises no `editingText` at all; {@link isEditingText} says why. */
  if (ctx.editingText && ridesCaretChord(action)) return null;
  return action;
}

/** The pure decision: what should this keystroke do? Null means "not ours" -
 *  do not preventDefault, let the focused element (usually xterm) have it. */
export function resolveKey(e: KeyChord, ctx: KeyContext): Action | null {
  return gateAction(readChord(e, ctx), ctx);
}

/** What the chord means before the lockout is applied. Never exported: a caller
 *  that skipped the gate would be the R6-P1-1 defect again. */
function readChord(e: KeyChord, ctx: KeyContext): Action | null {
  if (isComposingKey(e)) return null;

  /* Escape is the one chord that survives the gate, and the one that does
   * nothing without an overlay. The prototype also let ⌘K toggle the palette
   * shut again; the handoff's rule is that only Escape fires while an overlay is
   * open, and that is what the gate enforces. If the operator wants ⌘K to close
   * it too, the change is one branch here - return `closeOverlays` for ⌘K when
   * `ctx.overlayOpen` - not a rewrite. */
  if (e.key === 'Escape') {
    return ctx.overlayOpen ? { type: 'closeOverlays' } : null;
  }

  // Cmd alone. Ctrl and Alt belong to the shell; Shift only qualifies ⌘D, the plus key and the stage's two arrows.
  if (!e.metaKey || e.ctrlKey || e.altKey) return null;

  const key = e.key.toLowerCase();

  if (key === 'd') return { type: 'split', dir: e.shiftKey ? 'down' : 'right' };

  /* Larger text, before the shift gate, because on a US layout ⌘+ IS ⇧⌘= and
   * an operator reaching for the plus they can see printed on the key must get
   * the same action as one who does not bother with shift. Both spellings, one
   * meaning: `=` unshifted, `+` shifted. Smaller and Actual size need no such
   * pair and stay below the gate with everything else. */
  if (key === '=' || key === '+') return { type: 'scaleText', delta: 1 };
  /* BIGGER AND SMALLER, before the shift gate, because Shift is part of the chord (the stage, the flip, 10 Oct 2026;
   * STAGE-SPEC.md section 6). Command, Shift and the up or the down arrow, with no Control and no Option: the line
   * above has already refused those two. ⇧⌘← and ⇧⌘→ stay nobody's, and fall to the gate below. `gateAction` refuses
   * both of these while a text field holds a draft, on both routes, exactly as it refuses the arrow chords: in a
   * text field they select to the start and to the end of the text. */
  /* FIND WHAT YOU SAID, before the shift gate, because Shift is part of the chord (lib/keyMap `FIND_SAID_CHORD`). */
  if (findSaidChord(e)) return { type: 'toggleFindSaid' };
  /* QUOTE BACK: Shift, Command and Period, read by the physical key or the shifted character. */
  if (e.shiftKey && (e.code === 'Period' || key === '>')) return { type: 'quoteBack' };
  /* SAFE VIEW, before the shift gate, because Shift is part of the chord ({@link SAFE_VIEW_CHORD}). */
  if (safeViewChord(e)) return { type: 'toggleSafeView' };
  if (e.shiftKey && key === 'arrowup') return { type: 'stageSize', delta: 1 };
  if (e.shiftKey && key === 'arrowdown') return { type: 'stageSize', delta: -1 };
  if (e.shiftKey) return null;

  /* Find in this chat, by the key table's own reading of the chord (lib/keyMap `findChord`). */
  if (findChord(e)) return { type: 'findInChat' };

  switch (key) {
    case 'k': return { type: 'togglePalette' };
    case 'i': return { type: 'toggleInspector' };
    case 'e': return { type: 'toggleFiles' };
    case 'm': return { type: 'openLaneInbox' };
    /* J for jump. Free everywhere: no menu item, no Command handler in the
     * app, and the inbox's bare j (keyboard triage) refuses any modifier, so
     * the two never meet. Not a caret chord, so a draft does not refuse it. */
    case 'j': return { type: 'jumpWaiting' };
    /* G for glance. Free everywhere: no menu item, no Command handler in the
     * app, and not one of the chords a browser page keeps (select all, copy,
     * cut, paste). Not a caret chord, so a draft does not refuse it. */
    case 'g': return { type: 'toggleGlance' };
    /* Period, the Mac's own "put this away". Free everywhere: no other menu item, no Command handler in the app, and
     * not one of the chords a browser page keeps. It moves no caret, so a draft does not refuse it; the overlay
     * lockout applies as it does to every action. The menu item of the same chord is {@link BACK_TO_CHAT}. */
    case '.': return { type: 'backToChat' };
    case 't': return { type: 'newTab' };
    case 'b': return { type: 'toggleRail' };
    case '[': return { type: 'cycleAgent', delta: -1 };
    case ']': return { type: 'cycleAgent', delta: 1 };
    /* The arrow chords resolve unconditionally here and are refused by
     * `gateAction` while text is being edited, so the refusal cannot be
     * skipped by a caller that found this table some other way. Left/up mean
     * previous because up the rail and left along the tab strip are both
     * towards the start of the list the operator is looking at. */
    case 'arrowleft': return { type: 'cycleTab', delta: -1 };
    case 'arrowright': return { type: 'cycleTab', delta: 1 };
    case 'arrowup': return { type: 'cycleProjectAgent', delta: -1 };
    case 'arrowdown': return { type: 'cycleProjectAgent', delta: 1 };
    case '-': return { type: 'scaleText', delta: -1 };
    case '0': return { type: 'resetTextScale' };
    /* Preferences, where a Mac operator looks for them. A Command chord, so no
     * tty ever sees it and the terminal loses nothing. */
    case ',': return { type: 'openSettings' };
    default: return null;
  }
}

/** The slice of the store the keyboard layer drives. Declared structurally so
 *  `runAction` is testable against a spy without a live store. */
export interface ShortcutTarget {
  palette: boolean;
  /** Read, not assumed: the step is relative, so the size the operator is
   *  looking at is the only place the next one can come from. */
  terminalScale: number;
  /* The two scoped walks are computed HERE off the state the operator is
   * looking at, the same discipline as `terminalScale` above: a wrap is
   * relative, so the selection and the lists it walks are read, and the store
   * is only ever asked to select, which it already knows how to do. */
  proj: string;
  agent: string;
  projects: readonly {
    id: string;
    host?: string;
    agents: readonly { id: string; workspace: string; runtime?: string }[];
  }[];
  /** Chat on (the stored setting's first name): the places ring starts at the seat's chat. Absent reads as off. */
  simpleMode?: boolean;
  /* `backToChat` reads these same sessions as the lane's return needs them (lib/chatView `LaneReturnTarget`): each
   * tab's label and panes. The store's own sessions carry both. `stageSize` reads each pane's own id off them, to
   * know that the page it would bring back is still held. */
  sessions: Record<string, { active: number; tabs: readonly unknown[] } | undefined>;
  selectAgent: (id: string) => void;
  selectTab: (index: number) => void;
  setPalette: (open: boolean) => void;
  toggleInspector: () => void;
  /** The estate Search pop-up, open or shut. */
  toggleFiles: () => void;
  /** The store's own walk-and-pin: selects the lane's seat, scopes the
   *  answers pane to the lane, and opens it. The lane word is resolved in
   *  `runAction` off the ACTIVE agent, so the chord always means the seat
   *  the operator is looking at. */
  openLaneInbox: (address: LaneAddress) => { ok: true } | { ok: false; detail: string };
  newTab: () => void;
  split: (dir: 'right' | 'down') => void;
  cycleAgent: (delta: number) => void;
  toggleRail: () => void;
  setTerminalScale: (n: number) => void;
  setSettingsOpen: (open: boolean) => void;
  closeOverlays: () => void;
}

export function runAction(action: Action, target: ShortcutTarget): void {
  switch (action.type) {
    case 'togglePalette': target.setPalette(!target.palette); break;
    case 'toggleInspector': target.toggleInspector(); break;
    case 'toggleFiles': target.toggleFiles(); break;
    case 'quoteBack': runQuoteBack(); break;
    case 'newTab': target.newTab(); break;
    case 'split': target.split(action.dir); break;
    case 'cycleAgent': target.cycleAgent(action.delta); break;
    /* Wraps at the ends, per the order: the walk is within the selected
     * project's agents. One agent, or a selection the project list cannot
     * find, cycles to nothing rather than guessing. */
    case 'cycleProjectAgent': {
      const agents = target.projects.find((p) => p.id === target.proj)?.agents ?? [];
      const at = agents.findIndex((a) => a.id === target.agent);
      if (at < 0 || agents.length < 2) break;
      target.selectAgent(agents[(at + action.delta + agents.length) % agents.length].id);
      break;
    }
    

    case 'cycleTab': {
      const sess = target.sessions[target.agent];
      if (!sess) break;
      const runtime = target.projects.flatMap((p) => p.agents).find((a) => a.id === target.agent)?.runtime;
      const tabs = sess.tabs as readonly { panes: readonly Pane[] }[];
      /* A PAGE OF THE OLDER BROWSER IS NO PLACE (the browser audit's fix 1, 16 Nov 2026): that browser is no longer drawn,
       * and its page is a tab of its project's browser now, so the ring steps over a tab that holds only such pages. */
      const walk = tabs.flatMap((tab, index) => (
        Array.isArray(tab?.panes) && tab.panes.length > 0 && tab.panes.every((pane) => paneKind(pane) === 'web') ? [] : [index]));
      /* The lane's own tab is looked for only when the seat has a chat: a target that never says Chat on keeps the
       * plain walk, whatever shape its tabs take. */
      const lane = target.simpleMode === true && runtime === 'Claude Code' ? laneTabOf(tabs) : -1;
      const chat = lane !== -1;
      if (!chat) {
        const at = walk.indexOf(sess.active);
        if (walk.length < (at === -1 ? 1 : 2)) break;
        const step = at === -1 ? (action.delta > 0 ? 0 : walk.length - 1) : (at + action.delta + walk.length) % walk.length;
        target.selectTab(walk[step]);
        break;
      }
      const places = walk.length + 1;
      const held = walk.indexOf(sess.active);
      const here = (!terminalShown(target.agent) && sess.active === lane) || held === -1 ? 0 : held + 1;
      const next = (here + action.delta + places) % places;
      if (next === 0) {
        backToChat(target.agent);
        if (sess.active !== lane) target.selectTab(lane);
      } else {
        showTerminal(target.agent);
        if (sess.active !== walk[next - 1]) target.selectTab(walk[next - 1]);
      }
      break;
    }
    case 'toggleRail': target.toggleRail(); break;
    /* The ACTIVE seat's lane, read the way the scoped walks read their lists:
     * off the state the operator is looking at. An agent the projects list
     * cannot find opens nothing rather than guessing a lane. */
    case 'openLaneInbox': {
      const project = target.projects.find((p) => p.agents.some((a) => a.id === target.agent));
      const lane = project?.agents.find((a) => a.id === target.agent)?.workspace;
      if (project && lane) {
        

        if (columnOpenNow() && sameLaneAddress(useStore.getState().answersLane, { host: hostKey(project), lane })
          && inTheInbox(document.activeElement)) {
          pressInboxFold(true, 'rail');
          break;
        }
        

        if (inboxAwayNow() && sameLaneAddress(useStore.getState().answersLane, { host: hostKey(project), lane })) {
          openAllInbox();
          break;
        }
        const opened = target.openLaneInbox({ host: hostKey(project), lane });
        if (!opened.ok) reportFailure(`There was nowhere to open ${withThe(laneNamer().words(lane, lane, hostKey(project)))} inbox.`);
      }
      break;
    }
    /* The store owns the range. Stepping past either end is not an error and
     * is not a wrap - it is the operator holding the key down at the limit,
     * and the clamp answering with the size they already have. */
    case 'scaleText': target.setTerminalScale(target.terminalScale + action.delta); break;
    case 'resetTextScale': target.setTerminalScale(TERMINAL_SCALE_DEFAULT); break;
    /* Open, never toggle. `gateAction` refuses every chord but Escape while an
     * overlay is open, so a close branch here would be unreachable code, and
     * Escape is already the way out. */
    case 'openSettings': target.setSettingsOpen(true); break;
    /* Reads the attention index, the inbox and the store as they are at the
     * press, so the walk and the count beside the inbox pill never disagree.
     * A press with nobody waiting is a calm notice and moves nothing. */
    case 'jumpWaiting': jumpToNextWaiting(); break;
    /* Read off the store at the press, the way ⌘J reads it, so a spy target
     * in a test needs no new field. The gate above already refuses it behind
     * an open overlay, so this only ever opens. */
    case 'toggleGlance': useStore.getState().toggleGlance(); break;
    case 'toggleFindSaid': { const s = useStore.getState(); s.setFindSaid(!s.findSaid); break; }
    /* The view's own module holds it (lib/safeView): on or off, the page read at once, nothing stored or sent. */
    case 'toggleSafeView': toggleSafeView(); break;
    case 'backToChat': runBackToChat(target); break;
    case 'findInChat': runFindInChat(target); break;
    /* BIGGER AND SMALLER, for the seat in front (lib/laneStage `stageGrow` and `stageShrink`, which say what one step
     * is from each size). The stage's memory never imports the store, so the one question that needs the session is
     * asked HERE: with nothing up, bigger brings back the page last put away on this lane, and only while its pane is
     * still held by the seat and the lane's chat is in front. Otherwise the chord does nothing: a page whose tab he
     * closed has nothing to draw, and a page brought back behind the terminal would change a stage he cannot see. */
    case 'stageSize': {
      if (action.delta < 0) {
        stageShrink(target.agent);
        break;
      }
      if (stagePiece(target.agent) === null && !canBringBack(target)) break;
      stageGrow(target.agent);
      break;
    }
    case 'closeOverlays': target.closeOverlays(); break;
  }
}

/**
 * FIND IN THIS CHAT, OR NOTHING (lib/chatFind `chatFindLane`): opens the find bar in the lane's chat when the keyboard is
 * in that chat or its message box and nothing stands over it, and says whether it did. False leaves the press alone, so
 * the keydown route does not prevent it and the chord goes on to whatever holds the keyboard.
 */
export function runFindInChat(target: Pick<ShortcutTarget, 'agent' | 'projects'>): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  const selected = target.projects.flatMap((p) => p.agents).find((a) => a.id === target.agent)?.workspace ?? null;
  const lane = chatFindLane(active, document, selected, isComposerArea(active));
  if (lane === null) return false;
  openChatFind(lane);
  return true;
}

/**
 * MAY THE PAGE LAST PUT AWAY ON THIS LANE COME BACK TO ITS STAGE? Only while all of this holds, read off the state the
 * chord was pressed in: a page was put away on this seat in this window; its pane is still in the seat's session, by
 * the pane's own id; and the lane's chat is in front, by the reading the store's own document door uses (Chat on, a
 * lane that has a chat, the tab the chat lives in at the front, its terminal not shown).
 */
function canBringBack(target: Pick<ShortcutTarget, 'agent' | 'projects' | 'sessions' | 'simpleMode'>): boolean {
  const back = lastFolded(target.agent);
  const sess = target.sessions[target.agent];
  if (back === null || sess === undefined || target.simpleMode !== true) return false;
  const runtime = target.projects.flatMap((p) => p.agents).find((a) => a.id === target.agent)?.runtime;
  if (runtime !== 'Claude Code') return false;
  const tabs = sess.tabs as readonly { panes?: readonly Pane[] }[];
  const held = tabs.some((tab) => {
    const panes: readonly Pane[] = Array.isArray(tab?.panes) ? tab.panes : [];
    return panes.some((pane) => pane.id === back.paneId);
  });
  if (!held) return false;
  const laneTabs = tabs as readonly { panes: readonly Pane[] }[];
  return laneTabOf(laneTabs) !== -1 && chatInFront(target.agent, { active: sess.active, tabs: laneTabs });
}

/**
 * BACK TO CHAT, THE ONE ACT, for both routes that reach it: the chord as an ordinary keydown (`runAction` above) and
 * the native menu's View, Back to chat (`lib/menu.ts`, which calls this directly because that item stays outside the
 * lockout). Every page that fills the window goes back in its pane, then the lane's own place comes to the front and
 * the piece on its stage folds (`lib/chatView.backToLane`, the act the header's terminal key and a document's own way back
 * run too). One function, so the key, the menu and the header can never mean different things.
 */
export function runBackToChat(target: Pick<ShortcutTarget, 'agent' | 'sessions' | 'selectTab'>): void {
  restoreExpandedPages();
  backToLane(target.agent, target as LaneReturnTarget);
}

/**
 * ⌘C - the one chord this layer answers that is not an `Action`.
 *
 * It has to be answered HERE, in the DOM, and the reason is a piece of AppKit
 * the rest of this file is built to avoid. A key equivalent is offered to the
 * key window's view hierarchy before the main menu gets it, and WKWebView
 * claims the editing chords - ⌘C, ⌘V, ⌘X, ⌘A - in its own
 * `performKeyEquivalent:`. So the menu item never sees ⌘C, whether it is
 * macOS's predefined Copy or DMUX's own. Measured, not assumed: in the packaged
 * app clicking Edit ▸ Copy put the xterm selection on the pasteboard while the
 * ⌘C key equivalent left it untouched. The DOM keydown is the only layer the
 * chord actually reaches, and cancelling it is also what stops WebKit copying
 * its own (empty) idea of the selection over the top.
 *
 * Shift, Control and Option are excluded for the usual reason: ⌃C is the
 * shell's, and ⇧⌘C belongs to nothing here.
 */
export function isCopyChord(e: KeyChord): boolean {
  return isPlainCommand(e) && e.key.toLowerCase() === 'c';
}

/** ⌘A, for the same AppKit reason as {@link isCopyChord}: WKWebView takes it
 *  and applies it to whatever DOM node has focus, which over a terminal is
 *  xterm's hidden helper textarea and not the buffer the operator is reading.
 *  Only claimed when a terminal actually holds the keyboard; everywhere else
 *  macOS's own Select All is the right answer and is left alone. */
export function isSelectAllChord(e: KeyChord): boolean {
  return isPlainCommand(e) && e.key.toLowerCase() === 'a';
}

/** Command and nothing else. Shift, Control and Option are excluded for the
 *  usual reason: ⌃C is the shell's, and ⇧⌘C belongs to nothing here. */
function isPlainCommand(e: KeyChord): boolean {
  if (isComposingKey(e)) return false;
  return e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
}

/** Is the keyboard in a terminal? xterm's hidden helper textarea is the element that holds it there. */
export function isTerminalFocused(el: EventTarget | null): boolean {
  return el instanceof Element && el.classList.contains('xterm-helper-textarea');
}



export function keepsOwnEscape(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  if (isComposerArea(el)) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return true;
  if ((el as HTMLElement).isContentEditable === true) return true;
  return isBrowserPageFocused(el);
}

/** Is this element in the inbox beside the chat (its panel, its list, a row), and not in a field of its own? */
export function inTheInbox(el: EventTarget | null): boolean {
  return el instanceof Element && el.closest('[data-inbox-panel], [data-closed-card]') !== null && !keepsOwnEscape(el);
}

/** What lib/escapeHome reads: the store's state and whether an overlay is open. main.tsx hands it to the burst guard. */
export function escapeHomeState(s: ReturnType<typeof useStore.getState> = useStore.getState()): HomeState {
  return { ...s, overlayOpen: overlayIsOpen(s) };
}

/** Mount once, at the app root. */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    /* WHERE THE KEYBOARD WAS, remembered from boot (lib/focusReturn): an overlay that opens after the inert bands took
     * the keyboard still gives it back to the message box when it closes. */
    armFocusMemory();
    const onKeyDown = (e: KeyboardEvent) => {
      /* A registered layer owns Escape. The shared listener may have been
       * armed after this global listener, so registration order cannot decide
       * whether the store closes a dialog before the layer stack sees the same
       * press. Let the stack spend it and close exactly its top entry. */
      if (e.key === 'Escape' && escapeLayerDepth() > 0) return;
      const s = useStore.getState();
      /* A BROWSER PAGE OWNS ITS OWN EDITING CHORDS. Select all, copy, cut and
       * paste belong to whatever the operator is looking at, and when that is
       * a page he has given his keyboard to, they are the page's. This
       * listener runs in the capture phase, so declining here is the only way
       * the chord can reach the viewport at all; the viewport forwards it and
       * cancels the event itself. */
      if (isPageEditingChord(e) && isBrowserPageFocused(document.activeElement)) return;
      /* Copy is not gated by the overlay lockout: copying out of a dialog field
       * is exactly when an operator needs it, and it changes no view state. */
      if (isCopyChord(e)) {
        e.preventDefault();
        void runCopy(focusedPtyId(s));
        return;
      }
      /* ⌘A only when a terminal has the keyboard; `runSelectAll` says whether
       * it did, so a dialog field keeps macOS's own Select All. */
      if (isSelectAllChord(e) && runSelectAll(focusedPtyId(s))) {
        e.preventDefault();
        return;
      }
      const action = resolveKey(e, {
        overlayOpen: overlayIsOpen(s),
        editingText: isEditingText(document.activeElement),
      });
      if (!action) {
        

        if (plainEscape(e) && !e.defaultPrevented && isTerminalFocused(e.target) && returnToChat(s)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          markEscapeSpent();
        }
        return;
      }
      /* COMMAND F IS OURS ONLY IN A LANE'S CHAT: anywhere else the press is left alone, never prevented. */
      if (action.type === 'findInChat') {
        if (runFindInChat(s)) e.preventDefault();
        return;
      }
      e.preventDefault();
      runAction(action, s);
    };

    /* ESCAPE NOBODY ELSE TOOK GOES BACK TO THE CHAT (the same pick, 12 Oct 2026). The BUBBLE phase, on purpose: by
     * the time a press arrives here everything nearer to him has had it. A dialog, the palette and every armed layer
     * spent it in the capture phase; a menu, a field or a card that answers Escape itself stopped it or marked it
     * prevented on the way up; the message box sent its own answer through lib/boxKeys. What is left is a press with
     * the keyboard on a button, on the page itself or on nothing at all, which is where it rests after a press on
     * the header's key, and that press goes back to the chat when anything stands over it (lib/chatHome). A text
     * field other than the message box and a browser page keep the key ({@link keepsOwnEscape}); an open eval does
     * not, so a press on it goes back to the chat (16 Oct 2026). At the chat alone nothing is done and nothing is
     * prevented. */
    const onUnclaimedEscape = (e: KeyboardEvent) => {
      if (!plainEscape(e) || e.defaultPrevented || escapeLayerDepth() > 0) return;
      const s = useStore.getState();
      if (overlayIsOpen(s)) return;
      

      if (keepsOwnEscape(e.target) && (isBrowserPageFocused(e.target as Element) || !fieldHadItsPress(e.target))) return;
      

      if (stepHome(escapeHomeState(s))) {
        e.preventDefault();
        markEscapeSpent();
      }
    };

    /* Capture phase. xterm.js handles keydown on its own textarea and stops
     * what it consumes, so a bubble-phase listener would lose chords to a
     * focused terminal. Capturing costs nothing here because a null action
     * returns without preventDefault, leaving the event to finish its trip. */
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onUnclaimedEscape);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onUnclaimedEscape);
    };
  }, []);
}

/* ---------- Native menu ---------- */

export interface MenuShortcut {
  /** Menu item id. The wire contract with `src-tauri/src/menu.rs`, which owns
   *  the same strings; `tests/menu.test.ts` fails if the two lists drift. */
  id: string;
  /** Tauri/macOS accelerator string. */
  accelerator: string;
  label: string;
  action: Action;
}

/** The same chords, in the form the Tauri menu builder needs. Labels match the
 *  palette's command copy so the two surfaces read identically.
 *
 *  The three text-size items carry the accelerators macOS can actually
 *  register: `Cmd+=`, not `Cmd++`. ⌘+ is the shifted spelling of ⌘= and no menu
 *  key equivalent matches it, so it arrives as an ordinary keydown and
 *  {@link resolveKey} answers it - which is why that chord is listed in both
 *  places and neither is redundant. */
export const MENU_SHORTCUTS: readonly MenuShortcut[] = [
  { id: 'palette', accelerator: 'Cmd+K', label: 'Command palette', action: { type: 'togglePalette' } },
  { id: 'inspector', accelerator: 'Cmd+I', label: 'Toggle agent inspector', action: { type: 'toggleInspector' } },
  

  { id: 'lane-inbox', accelerator: 'Cmd+M', label: 'Agent inbox', action: { type: 'openLaneInbox' } },
  { id: 'search', accelerator: 'Cmd+E', label: 'Search', action: { type: 'toggleFiles' } },
  { id: 'new-terminal', accelerator: 'Cmd+T', label: 'New terminal', action: { type: 'newTab' } },
  { id: 'split-right', accelerator: 'Cmd+D', label: 'Split right', action: { type: 'split', dir: 'right' } },
  { id: 'split-down', accelerator: 'Cmd+Shift+D', label: 'Split down', action: { type: 'split', dir: 'down' } },
  { id: 'prev-agent', accelerator: 'Cmd+[', label: 'Previous agent', action: { type: 'cycleAgent', delta: -1 } },
  { id: 'next-agent', accelerator: 'Cmd+]', label: 'Next agent', action: { type: 'cycleAgent', delta: 1 } },
  

  { id: 'prev-project-agent', accelerator: 'Cmd+ArrowUp', label: 'Previous agent in project', action: { type: 'cycleProjectAgent', delta: -1 } },
  { id: 'next-project-agent', accelerator: 'Cmd+ArrowDown', label: 'Next agent in project', action: { type: 'cycleProjectAgent', delta: 1 } },
  { id: 'jump-waiting', accelerator: 'Cmd+J', label: 'Next agent waiting on you', action: { type: 'jumpWaiting' } },
  /* BIGGER AND SMALLER (the stage, the flip, 10 Oct 2026; STAGE-SPEC.md section 6). On the native menu, because a
   * keystroke inside a page's sealed frame never reaches the app's own listener: only a menu chord gets out of a page
   * that holds the keyboard, which is where he is after reading a page that fills the stage. Refused with a draft on
   * both routes by `gateAction`; `lib/menu.ts` then does the text's own select act on the menu route, because the Mac
   * may hand the chord to the menu before the text field sees it. A web page in a tab keeps both chords as its own
   * (`dmux_webtab::PAGE_CHORDS`). */
  { id: 'stage-bigger', accelerator: 'Cmd+Shift+ArrowUp', label: 'Bigger', action: { type: 'stageSize', delta: 1 } },
  { id: 'stage-smaller', accelerator: 'Cmd+Shift+ArrowDown', label: 'Smaller', action: { type: 'stageSize', delta: -1 } },
  { id: 'glance', accelerator: 'Cmd+G', label: 'Every agent at a glance', action: { type: 'toggleGlance' } },
  { id: 'rail', accelerator: 'Cmd+B', label: 'Toggle workspace rail', action: { type: 'toggleRail' } },
  { id: 'scale-up', accelerator: 'Cmd+=', label: 'Larger terminal text', action: { type: 'scaleText', delta: 1 } },
  { id: 'scale-down', accelerator: 'Cmd+-', label: 'Smaller terminal text', action: { type: 'scaleText', delta: -1 } },
  { id: 'scale-reset', accelerator: 'Cmd+0', label: 'Actual terminal text size', action: { type: 'resetTextScale' } },
  /* Preferences. macOS draws it as ⌘, under the app menu, which is where a Mac
   * operator looks; `readChord` answers the same chord in the browser preview,
   * so the harness and the app agree. */
  { id: 'settings', accelerator: 'Cmd+,', label: 'Settings...', action: { type: 'openSettings' } },
];

/**
 * Edit ▸ Copy. Not in {@link MENU_SHORTCUTS} because it resolves to no
 * `Action`: it is not a view act and it is not subject to the overlay lockout -
 * copying out of a dialog field is exactly when an operator needs it.
 *
 * It is a DMUX item rather than macOS's predefined one because xterm's
 * selection is not a WebView selection, so the predefined item asks the WebView
 * a question it cannot answer and copies nothing (R6-P0-1). `src/lib/menu.ts`
 * routes this id to `runCopy`, and `src-tauri/src/menu.rs` holds the same
 * strings.
 *
 * The accelerator is the menu's badge, not the delivery mechanism: WKWebView
 * takes ⌘C in `performKeyEquivalent:` before any menu sees it, which is why
 * {@link isCopyChord} exists. Both routes end in the same `runCopy`, and both
 * are safe to run twice - ⌘C only ever copies, and a copy is idempotent - so a
 * macOS that one day did route the chord here would not double-act on anything.
 */
export const COPY_SELECTION = {
  id: 'copy',
  label: 'Copy',
  accelerator: 'Cmd+C',
} as const;



export const CHAT_VIEW = {
  id: 'chat-view',
  label: 'Chat view',
  accelerator: null,
} as const;



export const BACK_TO_CHAT = {
  id: 'back-to-chat',
  label: 'Back to chat',
  accelerator: 'Cmd+.',
} as const;

/** What a menu item id means, or null for an id this build does not know -
 *  a menu event DMUX cannot explain is never guessed into an action. */
export function menuAction(id: string): Action | null {
  return MENU_SHORTCUTS.find((m) => m.id === id)?.action ?? null;
}

/** The escape hatch. No accelerator by design - it exists so a chord DMUX has
 *  claimed can still be delivered verbatim to the program in the focused pane.
 *  The handler writes `bytes` straight to that pane's PTY and must not go
 *  through `resolveKey`.
 *
 *  On the byte: macOS sends a Command chord to no terminal - Cmd is not a
 *  modifier a tty can carry - so "send ⌘K through" can only mean the control
 *  code the operator's program actually binds, and that is ^K (0x0B): readline
 *  kill-line, and the clear/kill binding in every TUI that claims the key. It
 *  is one constant on purpose; a runtime that wants ESC-k changes this line. */
export const SEND_TO_TERMINAL = {
  id: 'send-to-terminal',
  label: 'Send ⌘K to terminal',
  accelerator: null,
  bytes: '\x0b',
} as const;
