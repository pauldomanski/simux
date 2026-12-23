/* The native menu bridge.
 *
 * `src-tauri/src/menu.rs` builds the macOS menu and emits an item id on
 * `dmux://menu`; this file is the other half. It exists because NSMenu key
 * equivalents are handled before the keystroke reaches the WKWebView, which is
 * the only way DMUX and xterm stop fighting over ⌘K. But the menu itself must
 * decide nothing. Every item resolves to the same `Action` the browser keyboard
 * layer runs, through the same `runAction`.
 *
 * Two items resolve to no `Action`. `Copy` is one: macOS's predefined Copy item
 * asks the WebView for a selection xterm never gives it, so ⌘C had to become
 * DMUX's own item and is answered by `./clipboard`. The other is the escape
 * hatch below.
 *
 * The escape hatch is the other: `Send ⌘K to terminal` writes bytes to the
 * focused pane's PTY. It never resolves through `resolveKey`, and it never
 * guesses which pane: the store's focus is the only answer, and when that pane
 * has no PTY the operator is told so.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useStore } from '../store/useStore';
import { useOnboardingStore } from '../store/onboardingStore';
import { focusedPtyId } from './focus';
import { isTauri, writePtyInput } from './pty';
import { failureText, reportFailure } from './alert';
import {
  BACK_TO_CHAT,
  CHAT_VIEW,
  COPY_SELECTION,
  gateAction,
  isEditingText,
  menuAction,
  overlayIsOpen,
  runAction,
  runBackToChat,
  SEND_TO_TERMINAL,
} from './shortcuts';
import { runCopy } from './clipboard';
import { goToAddress } from '../components/lanestage/browser/browserAddressField';
import { openPageFind, pageFindView } from './pageFind';
import { pageTabKey, runPageTabKey } from './pageTabKeys';
import { paneOfBrowserWindow } from './browserWindowLabel';
import { thisWindowLabel } from './webLink';

/** Must match `EVENT_MENU` in src-tauri/src/menu.rs. */
export const EVENT_MENU = 'dmux://menu';

/**
 * View ▸ Go to the Address (browser build 1, step A4, 14 Oct 2026): Command L takes the keyboard into the browser's
 * address field and selects the address. A native page holds the keyboard once he has clicked in it and no key of the
 * app arrives from there, so the chord is a menu item (a key equivalent is answered before any web view sees the key).
 * It is a Command chord, so the rule that no menu item claims Escape is untouched. It lives here, beside the one place
 * that hears it ({@link runMenuItem}), and not in `./shortcuts`, because it resolves to no `Action` and the keyboard
 * layer never sees it: the item asks the page bar on screen (components/lanestage/browser/browserAddressField), and
 * with no browser up it does nothing. `src-tauri/src/menu.rs` holds the same strings; `tests/menu.test.ts` holds the
 * two halves together.
 */
export const GO_TO_ADDRESS = {
  id: 'go-to-address',
  label: 'Go to the Address',
  accelerator: 'Cmd+L',
} as const;



export const CHECK_SETUP = {
  id: 'check-setup',
  label: 'Check setup',
  accelerator: null,
} as const;

/**
 * Edit ▸ Find (the basics batch, 15 Nov 2026, ask ef3981): Command F. A browser's page that holds the keyboard sends
 * SIMUX no keydown, so for find in page the chord had to become a menu item. While a page has the keyboard the native
 * half answers it and tells this window `page-find:` and that browser's view (lib/pageFind), which opens the page bar's
 * find row. Anywhere else the item emits its own id and this runs find in this chat, the act the keydown ran before, by
 * the same gate, so the chord means one thing on both routes. It resolves through no `MENU_SHORTCUTS` row on purpose:
 * its keydown reading stays lib/keyMap's (`findChord`), which the browser preview still uses. `src-tauri/src/menu.rs`
 * holds the same strings (FIND); `tests/menu.test.ts` holds the two halves together.
 */
export const FIND_IN_PAGE = {
  id: 'find',
  label: 'Find',
  accelerator: 'Cmd+F',
} as const;

/**
 * File ▸ Print... (the basics batch, 15 Nov 2026, ask ef3981): Command P. While a browser's page holds the keyboard the
 * native half prints that page with the Mac's own print sheet, and this window never hears the press. Anywhere else the
 * item emits its id here and nothing happens: SIMUX's own page has nothing to print, and a chord that did something to
 * the app behind a page he meant to print would surprise him. `src-tauri/src/menu.rs` holds the same strings (PRINT);
 * `tests/menu.test.ts` holds the two halves together.
 */
export const PRINT_PAGE = {
  id: 'print',
  label: 'Print...',
  accelerator: 'Cmd+P',
} as const;

/** Which terminal the operator is looking at. It moved to `./focus` when the
 *  keyboard layer needed the same answer for ⌘C; re-exported here because this
 *  is the surface that has always asked it. */
export { focusedPtyId };

/** Deliver the chord DMUX claimed to the program in the focused pane. */
export async function sendChordToTerminal(): Promise<void> {
  const id = focusedPtyId(useStore.getState());
  if (!id) throw new Error('the focused pane has no terminal attached');
  await writePtyInput(id, SEND_TO_TERMINAL.bytes);
}



export const CLOSE_ITEM = {
  id: 'close',
  label: 'Close',
  accelerator: 'Cmd+W',
} as const;

/**
 * THE TAB MENU (the browser asks, 21 Nov 2026): the Safari and Chrome tab chords for SIMUX's browser. Each acts only
 * while a browser's page holds the keyboard, where the native half sends this window `page-tab:` and the act (lib/
 * pageTabKeys); anywhere else each does nothing, so no SIMUX chord is lost. Control Tab and Control Shift Tab are menu
 * keys here (the lead's yes of 21 Nov 09:01Z), so in a terminal they no longer reach the shell as a Tab. Command 9 is the
 * last tab, as in Safari and Chrome. `src-tauri/src/menu.rs` holds the same strings (TAB_ITEMS).
 */
export const TAB_MENU_ITEMS = [
  { id: 'reopen-tab', label: 'Reopen Closed Tab', accelerator: 'Cmd+Shift+T' },
  { id: 'reload-page', label: 'Reload Page', accelerator: 'Cmd+R' },
  { id: 'next-tab', label: 'Show Next Tab', accelerator: 'Ctrl+Tab' },
  { id: 'prev-tab', label: 'Show Previous Tab', accelerator: 'Ctrl+Shift+Tab' },
  { id: 'tab-1', label: 'Tab 1', accelerator: 'Cmd+1' },
  { id: 'tab-2', label: 'Tab 2', accelerator: 'Cmd+2' },
  { id: 'tab-3', label: 'Tab 3', accelerator: 'Cmd+3' },
  { id: 'tab-4', label: 'Tab 4', accelerator: 'Cmd+4' },
  { id: 'tab-5', label: 'Tab 5', accelerator: 'Cmd+5' },
  { id: 'tab-6', label: 'Tab 6', accelerator: 'Cmd+6' },
  { id: 'tab-7', label: 'Tab 7', accelerator: 'Cmd+7' },
  { id: 'tab-8', label: 'Tab 8', accelerator: 'Cmd+8' },
  { id: 'tab-9', label: 'Last Tab', accelerator: 'Cmd+9' },
] as const;

/** The ids a browser tab chord could carry if it ever arrived bare. They do nothing here (see runMenuItem). */
const BARE_TAB_IDS: ReadonlySet<string> = new Set([CLOSE_ITEM.id, ...TAB_MENU_ITEMS.map((t) => t.id)]);

/** Is this window browser `view`'s own window? False in main, a chat window, and outside the native shell. */
function isOwnWindowOf(view: string): boolean {
  try {
    return paneOfBrowserWindow(thisWindowLabel()) === view;
  } catch {
    return false;
  }
}

/**
 * COMMAND W IN A BROWSER'S OWN WINDOW THAT NO BODY TOOK (see CLOSE_ITEM): the native half tells the window
 * `page-tab:close:` for its browser wherever its keyboard is, and the window's browser body closes the shown tab. While no
 * body has the keys (the window has no row up yet, or holds no page), the press is not lost: the page goes back on the
 * stage and the window goes, exactly as the window's close did before (lib/browserWindow `putBackOnStage`). Every other
 * window, main included, hears the same payload (each listens with no target) and does nothing with it.
 */
async function closeInOwnWindow(view: string): Promise<void> {
  if (!isOwnWindowOf(view)) return;
  const { BROWSER_WINDOW_WORDS, putBackOnStage } = await import('./browserWindow');
  try {
    await putBackOnStage(view);
  } catch (err) {
    reportFailure(BROWSER_WINDOW_WORDS.backFailed, failureText(err));
  }
}

/**
 * Run one menu item. Unknown ids are ignored rather than guessed at; a failed
 * send is announced, because the operator asked for it and did not get it.
 *
 * Every view action goes through `gateAction`, the same lockout the WebView
 * keyboard layer applies, and it has to be applied HERE, not left to that
 * layer, because macOS hands an NSMenu key equivalent to the menu without the
 * WebView ever seeing a keydown. R6-P1-1 was exactly that gap: the DOM handler
 * refused ⌘T while the palette was open and the menu ran it anyway, three tabs
 * deep, underneath the overlay. It is one shared function rather than a second
 * copy of the rule, because a second copy is a rule that will drift.
 *
 * The two non-action items are deliberately outside the gate. Copy is not a
 * view act (copying out of a dialog field is precisely when it is needed), and
 * the escape hatch is an explicit click on an accelerator-free item, never a
 * chord that can fire by accident.
 */
export async function runMenuItem(id: string): Promise<void> {
  /* View ▸ Chat view: flips the one setting, outside the gate like the other two, because it is an explicit click on an
   * item that carries no chord. The tick follows from the store, below. */
  if (id === CHAT_VIEW.id) {
    const state = useStore.getState();
    state.setSimpleMode(!state.simpleMode);
    return;
  }
  /* View ▸ Back to chat: every page that fills the window goes back in its pane, the lane's own place comes to the
   * front and the piece on its stage folds. Outside the gate like the item above it, and it has to be: it is the way
   * out of a page that holds the keyboard, so nothing on screen may lock it out. It carries Command Period since the
   * stage (10 Oct 2026), and the act is the keyboard layer's own, so the chord means one thing on both routes. */
  if (id === BACK_TO_CHAT.id) {
    runBackToChat(useStore.getState());
    return;
  }
  /* View ▸ Go to the Address (Command L, browser build 1, step A4): the browser's address field takes the keyboard and
   * selects the address, only while a browser is up on the lane on screen (its page bar registers the field while it is
   * drawn); with none up it does nothing. An open palette or dialog keeps it, as it keeps every other view chord. */
  if (id === GO_TO_ADDRESS.id) {
    if (!overlayIsOpen(useStore.getState())) goToAddress();
    return;
  }
  /* Edit ▸ Find with a browser's page holding the keyboard: that browser's find row opens, when its page bar is on screen
   * in this window; else nothing. Outside the gate, as a key on the page itself is: no overlay of SIMUX's is up while a
   * page holds the keyboard. */
  const findView = pageFindView(id);
  if (findView !== null) {
    openPageFind(findView);
    return;
  }
  /* A browser tab chord with a browser's page holding the keyboard (`page-tab:<word>:<view>`, lib/pageTabKeys): the body
   * that registered for that view runs it, when it is on screen in this window; else nothing. Outside the gate, as a key on
   * the page itself is. The native half sends it only when a page holds the keyboard, so SIMUX's own chords never get here. */
  const tabKey = pageTabKey(id);
  if (tabKey !== null) {
    if (!runPageTabKey(tabKey.view, tabKey.key) && tabKey.key.kind === 'close') await closeInOwnWindow(tabKey.view);
    return;
  }
  /* The bare ids of those chords are never sent (the native half sends the `page-tab:` payload or the chord's old id), but
   * should one ever arrive it is no error and no act of SIMUX's. */
  if (BARE_TAB_IDS.has(id)) return;
  /* Edit ▸ Find anywhere else: find in this chat, through the gate, exactly as the keydown ran it. Only in the window that
   * has the keyboard: the native half sends Find to the focused window, but every window's bridge listens with no target
   * and so hears it too (tauri's Any listener), and a keydown only ever reached the window it was pressed in. */
  if (id === FIND_IN_PAGE.id) {
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return;
    const state = useStore.getState();
    const action = gateAction({ type: 'findInChat' }, { overlayOpen: overlayIsOpen(state), editingText: isEditingText(document.activeElement) });
    if (action) runAction(action, state);
    return;
  }
  /* File ▸ Print... with no page holding the keyboard: nothing of SIMUX's prints. */
  if (id === PRINT_PAGE.id) return;
  if (id === CHECK_SETUP.id) {
    useStore.getState().setSettingsOpen(false);
    useOnboardingStore.getState().openSetupCheck(true);
    return;
  }
  if (id === SEND_TO_TERMINAL.id) {
    try {
      await sendChordToTerminal();
    } catch (err) {
      reportFailure('Could not send ⌘K to the terminal.', failureText(err));
    }
    return;
  }
  if (id === COPY_SELECTION.id) {
    await runCopy(focusedPtyId(useStore.getState()));
    return;
  }
  /* The full context, not just the overlay half. The arrow accelerators are
   * caret motion in a text field that holds a draft, and this route has to
   * refuse them through the same `gateAction` line the keydown route runs, or
   * the two would drift exactly the way R6-P1-1 drifted. */
  const state = useStore.getState();
  const focused = document.activeElement;
  const editingText = isEditingText(focused);
  const asked = menuAction(id);
  const action = gateAction(asked, { overlayOpen: overlayIsOpen(state), editingText });
  if (action) {
    runAction(action, state);
    return;
  }
  /* A DRAFT KEEPS THE TEXT'S OWN ACT (the stage, the flip, 10 Oct 2026; STAGE-SPEC.md section 6: Bigger and Smaller
   * "are refused while a text box holds a draft, like the arrow chords, so the caret keeps its line"). On the keydown
   * route a refused chord is simply left alone and the text field does what the keys mean there. On THIS route the Mac
   * may have handed the chord to the menu before the text field ever saw it, and then a refusal alone would make
   * Command Shift Up and Down do nothing at all in a draft. So when one of the stage's two items is refused while the
   * focused element is a text field that holds a draft, a field of an open dialog included, the app does the text's own
   * act itself: it selects from the caret to the start, or to the end, of that text. Nothing else changes. */
  if (asked?.type === 'stageSize' && editingText) selectToTextEdge(focused, asked.delta === 1 ? 'start' : 'end');
}

/**
 * Select from the caret to the start, or to the end, of the text in this element, as Command Shift Up and Command
 * Shift Down do in any Mac text field.
 *
 * A textarea and an input keep their selection's fixed end: the end the selection was started from stays where it is
 * and the other end goes to the edge, so a second press of the same chord changes nothing more and the opposite chord
 * swings the selection round the same point. An editable element is extended through the document's own selection,
 * which keeps its anchor the same way. An input of a type that has no selection (a number, an email) is left alone.
 */
export function selectToTextEdge(el: Element | null, edge: 'start' | 'end'): void {
  if (el === null) return;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const field = el as HTMLTextAreaElement | HTMLInputElement;
    try {
      const from = field.selectionStart;
      const to = field.selectionEnd;
      if (from === null || to === null) return;
      const fixed = field.selectionDirection === 'backward' ? to : from;
      if (edge === 'start') field.setSelectionRange(0, fixed, 'backward');
      else field.setSelectionRange(fixed, field.value.length, 'forward');
    } catch {
      /* This field has no selection to extend. */
    }
    return;
  }
  const selection = el.ownerDocument.getSelection();
  if (selection === null || selection.anchorNode === null || !el.contains(selection.anchorNode)) return;
  try {
    selection.extend(el, edge === 'start' ? 0 : el.childNodes.length);
  } catch {
    /* A selection that cannot be extended is left as it is. */
  }
}

/**
 * Mount once, at the app root. Returns a synchronous unsubscribe, so it can be
 * an effect cleanup even though `listen` resolves later.
 *
 * There is no menu outside the native shell, so in the browser preview this is
 * a no-op and the window keyboard listener stays the only path.
 */
export function startMenuBridge(): () => void {
  if (!isTauri()) return () => undefined;
  let stop: (() => void) | null = null;
  let cancelled = false;

  void listen<string>(EVENT_MENU, ({ payload }) => {
    void runMenuItem(payload);
  })
    .then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    })
    .catch((err) => {
      // A menu that emits into nothing would look like dead menu items with no
      // explanation anywhere. Say it once.
      reportFailure('The application menu is not wired to the window.', failureText(err));
    });

  /* View ▸ Chat view shows the setting it flips: ticked while Chat is on. Told once now and on every change, from
   * whichever surface made it (this menu, or Settings, VIEW), so the tick never drifts from the setting. */
  const tick = (on: boolean): void => {
    void Promise.resolve().then(() => invoke('menu_chat_view', { on })).catch(() => undefined);
  };
  tick(useStore.getState().simpleMode);
  const unsubscribe = useStore.subscribe((next, prev) => {
    if (next.simpleMode !== prev.simpleMode) tick(next.simpleMode);
  });

  return () => {
    cancelled = true;
    stop?.();
    unsubscribe();
  };
}
