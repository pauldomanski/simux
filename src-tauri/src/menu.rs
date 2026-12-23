//! The application menu.
//!
//! It exists for one reason: on macOS an NSMenu key equivalent is handled
//! before the keystroke reaches the WKWebView, so a chord on the menu is a
//! chord xterm and DMUX cannot both claim. Without it ⌘K is a race between the
//! window listener and whatever has focus.
//!
//! The menu decides nothing. Every DMUX item emits its id on [`EVENT_MENU`] and
//! `src/lib/menu.ts` runs the same store action the browser keyboard layer
//! runs; the ids below are the contract between the two files, and
//! `tests/menu.test.ts` fails if they drift.
//!
//! One question is answered here first, on the Mac only: while a browser tab
//! that is showing has the keyboard, Copy, Cmd+[, Cmd+] and the arrow walks are
//! the page's (the walks become the page's own editing commands), and DMUX's
//! page never hears them. See `page_chord_on_mac`.
//!
//! The last item is the escape hatch the handoff requires. Once ⌘K is a key
//! equivalent there is no way to give a literal one to the program in the pane,
//! so `Send ⌘K to terminal` writes the bytes straight to the focused PTY. It
//! carries no accelerator, by design: it is the way *out* of a claimed chord,
//! and claiming a second chord to escape the first is how a multiplexer starts
//! eating the terminal's keyboard.

use tauri::menu::{AboutMetadata, CheckMenuItemBuilder, Menu, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview};

/// The channel the webview listens on. `src/lib/menu.ts` holds the same string.
pub const EVENT_MENU: &str = "dmux://menu";

/// One DMUX menu item: the id the frontend maps to an action, its label, and
/// the macOS key equivalent, which is `None` for the escape hatch.
pub struct Item {
    pub id: &'static str,
    pub label: &'static str,
    pub accelerator: Option<&'static str>,
}

const fn item(id: &'static str, label: &'static str, accelerator: Option<&'static str>) -> Item {
    Item { id, label, accelerator }
}

/// View. Labels match the palette's command copy so the two surfaces read
/// identically.
pub const VIEW_ITEMS: &[Item] = &[
    // Chat or Code, as a switch: see [`CHAT_VIEW`]. Built as a check item.
    CHAT_VIEW,

    item("back-to-chat", "Back to chat", Some("Cmd+.")),

    item("go-to-address", "Go to the Address", Some("Cmd+L")),

    item("stage-bigger", "Bigger", Some("Cmd+Shift+ArrowUp")),
    item("stage-smaller", "Smaller", Some("Cmd+Shift+ArrowDown")),
    item("palette", "Command palette", Some("Cmd+K")),
    item("inspector", "Toggle agent inspector", Some("Cmd+I")),

    item("lane-inbox", "Lane inbox", Some("Cmd+M")),
    item("search", "Search", Some("Cmd+E")),
    // Every lane's task, state and latest update in one overlay (src/lib/glance.ts).
    item("glance", "Every lane at a glance", Some("Cmd+G")),
    item("rail", "Toggle estate rail", Some("Cmd+B")),
];

pub const CHAT_VIEW: Item = item("chat-view", "Chat view", None);

pub const AGENT_ITEMS: &[Item] = &[
    item("prev-agent", "Previous agent", Some("Cmd+[")),
    item("next-agent", "Next agent", Some("Cmd+]")),
    item("prev-project-agent", "Previous agent in project", Some("Cmd+ArrowUp")),
    item("next-project-agent", "Next agent in project", Some("Cmd+ArrowDown")),

    item("jump-waiting", "Next lane waiting on you", Some("Cmd+J")),
];

/// Terminal, ending in the escape hatch.
pub const TERMINAL_ITEMS: &[Item] = &[
    item("new-terminal", "New terminal", Some("Cmd+T")),
    item("split-right", "Split right", Some("Cmd+D")),
    item("split-down", "Split down", Some("Cmd+Shift+D")),
];

/// Menu identifiers for terminal text size controls.
pub const TEXT_ITEMS: &[Item] = &[
    item("scale-up", "Larger terminal text", Some("Cmd+=")),
    item("scale-down", "Smaller terminal text", Some("Cmd+-")),
    item("scale-reset", "Actual terminal text size", Some("Cmd+0")),
];

pub const CLOSE: Item = item("close", "Close", Some("Cmd+W"));

/// Menu identifiers for browser tab navigation.
pub const TAB_ITEMS: &[Item] = &[
    item("reopen-tab", "Reopen Closed Tab", Some("Cmd+Shift+T")),
    item("reload-page", "Reload Page", Some("Cmd+R")),
    item("next-tab", "Show Next Tab", Some("Ctrl+Tab")),
    item("prev-tab", "Show Previous Tab", Some("Ctrl+Shift+Tab")),
    item("tab-1", "Tab 1", Some("Cmd+1")),
    item("tab-2", "Tab 2", Some("Cmd+2")),
    item("tab-3", "Tab 3", Some("Cmd+3")),
    item("tab-4", "Tab 4", Some("Cmd+4")),
    item("tab-5", "Tab 5", Some("Cmd+5")),
    item("tab-6", "Tab 6", Some("Cmd+6")),
    item("tab-7", "Tab 7", Some("Cmd+7")),
    item("tab-8", "Tab 8", Some("Cmd+8")),
    item("tab-9", "Last Tab", Some("Cmd+9")),
];

/// The Tab menu's title. See [`TAB_ITEMS`].
const TAB_TITLE: &str = "Tab";

/// True for the ids that mean something only to a browser page that holds the keyboard: SIMUX's own page has no
/// reopen, reload or tab pick, so with SIMUX holding the keyboard they do NOTHING and are never emitted (the front end
/// has no action for them). `new-terminal` is not here, it keeps its route; `close` is not here, it closes a window.
fn silent_in_simux(id: &str) -> bool {
    TAB_ITEMS.iter().any(|it| it.id == id)
}

pub const SEND_TO_TERMINAL: Item = item("send-to-terminal", "Send ⌘K to terminal", None);

pub const SETTINGS: Item = item("settings", "Settings...", Some("Cmd+,"));

pub const COPY: Item = item("copy", "Copy", Some("Cmd+C"));

pub const FIND: Item = item("find", "Find", Some("Cmd+F"));

pub const PRINT: Item = item("print", "Print...", Some("Cmd+P"));

pub const CHECK_SETUP: Item = item("check-setup", "Check setup", None);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EventTarget {
    Focused,
    Main,
}

/// WHO HEARS AN ID ON THE DMUX ROUTE. The new tab ids need no case of their own: a `page-tab:` payload is always sent
/// to the focused window's SIMUX page (`page_tab`), never through this, and on the DMUX route they do nothing
/// (`silent_in_simux`) or close a window (`close_focused`), so their target here is never used. They are Main
/// like every id that is not Copy or Find.
fn event_target(id: &str) -> EventTarget {
    if id == COPY.id || id == FIND.id { EventTarget::Focused } else { EventTarget::Main }
}

fn webview_target(label: &str) -> tauri::EventTarget {
    tauri::EventTarget::webview_window(label)
}

/// macOS's predefined Quit sends `terminate:` to NSApplication, and the window runtime does not
/// implement `applicationShouldTerminate:`.
pub const QUIT_ID: &str = "quit";
const QUIT_LABEL: &str = "Quit SIMUX";

/// The name the app menu, About and Hide say. See the app menu in [`build`].
const APP_NAME: &str = "SIMUX";
const ABOUT_LABEL: &str = "About SIMUX";
const HIDE_LABEL: &str = "Hide SIMUX";

pub const HELP_ID: &str = "simux-help";
const HELP_LABEL: &str = "SIMUX Help";

pub const HELP_PAGE: &str = "https://simux.si/";
/// What the person reads if the page cannot be opened.
const HELP_FAILED: &str = "SIMUX couldn't open its help page. Go to simux.si in your browser.";

pub const PRIVACY_ID: &str = "simux-privacy";
const PRIVACY_LABEL: &str = "Privacy";
/// What the person reads under Help ▸ Privacy.
const PRIVACY_TEXT: &str = "SIMUX keeps your projects, chats and files on your Mac and on the machines you add. Your agents work through your own Claude or Codex subscription. SIMUX sends none of your work to us.";

pub const REMOVE_ID: &str = "simux-remove";
const REMOVE_LABEL: &str = "Remove SIMUX";
/// What the person reads under Help ▸ Remove SIMUX.
const REMOVE_TEXT: &str = "To remove SIMUX, open each machine in SIMUX's list of machines and choose Remove from SIMUX, with its tools ticked. Then quit SIMUX and move it from your Applications folder to the Bin. Your projects and notes stay.";
/// True only in the public build. See [`HELP_ID`].
const SHOWS_HELP: bool = true;

/// Every DMUX item, in menu order. The frontend's map must cover exactly these.
///
/// Test-only: [`build`] walks the three lists directly, in the order the
/// submenus need them, so a release build would carry this as dead code.
#[cfg(test)]
pub fn all_items() -> Vec<&'static Item> {
    VIEW_ITEMS
        .iter()
        .chain(AGENT_ITEMS)
        .chain(TERMINAL_ITEMS)
        .chain(TEXT_ITEMS)
        .chain(TAB_ITEMS)
        .chain(std::iter::once(&CLOSE))
        .chain(std::iter::once(&SEND_TO_TERMINAL))
        .chain(std::iter::once(&COPY))
        .chain(std::iter::once(&FIND))
        .chain(std::iter::once(&PRINT))
        .chain(std::iter::once(&SETTINGS))
        .chain(std::iter::once(&CHECK_SETUP))
        .collect()
}

/// Build the menu. `Edit` keeps the predefined Cut, Paste and Select All (⌘V
/// belongs to the focused terminal and the predefined item routes it there),
/// but Copy is DMUX's own; see [`COPY`] for why it cannot be predefined.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let mut view = SubmenuBuilder::new(app, "View");
    for it in VIEW_ITEMS {
        if it.id == CHAT_VIEW.id {
            // Unticked until the webview says which view the setting holds; Code is the default.
            view = view
                .item(&CheckMenuItemBuilder::with_id(CHAT_VIEW.id, CHAT_VIEW.label).checked(false).build(app)?)
                .separator();
            continue;
        }
        view = view.item(&menu_item(app, it)?);
    }
    view = view.separator();
    for it in AGENT_ITEMS {
        view = view.item(&menu_item(app, it)?);
    }

    let mut tabs = SubmenuBuilder::new(app, TAB_TITLE);
    for it in TAB_ITEMS {
        tabs = tabs.item(&menu_item(app, it)?);
    }

    let mut terminal = SubmenuBuilder::new(app, "Terminal");
    for it in TERMINAL_ITEMS {
        terminal = terminal.item(&menu_item(app, it)?);
    }
    terminal = terminal.separator();
    for it in TEXT_ITEMS {
        terminal = terminal.item(&menu_item(app, it)?);
    }
    terminal = terminal.separator().item(&menu_item(app, &SEND_TO_TERMINAL)?);

    let app_menu = SubmenuBuilder::new(app, APP_NAME)
        .about_with_text(
            ABOUT_LABEL,
            Some(AboutMetadata {
                name: Some(APP_NAME.into()),
                ..AboutMetadata::default()
            }),
        )
        .separator()
        // Preferences sit here on macOS: after About, before Services.
        .item(&menu_item(app, &SETTINGS)?)
        .separator()
        .services()
        .separator()
        .hide_with_text(HIDE_LABEL)
        .hide_others()
        .show_all()
        .separator()
        // DMUX's own item, never the predefined one; see [`QUIT_ID`]. The
        // predefined item terminates the process behind the webview's back.
        .item(
            &MenuItemBuilder::with_id(QUIT_ID, QUIT_LABEL)
                .accelerator("Cmd+Q")
                .build(app)?,
        )
        .build()?;

    let file = SubmenuBuilder::new(app, "File").item(&menu_item(app, &PRINT)?).build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .item(&menu_item(app, &COPY)?)
        .paste()
        .select_all()
        .separator()
        .item(&menu_item(app, &FIND)?)
        .build()?;

    let window = SubmenuBuilder::new(app, "Window")
        .fullscreen()
        .separator()
        // SIMUX's own Close, never the predefined one; see [`CLOSE`].
        .item(&menu_item(app, &CLOSE)?)
        .build()?;

    let mut bar = tauri::menu::MenuBuilder::new(app)
        .item(&app_menu)
        .item(&file)
        .item(&edit)
        .item(&view.build()?)
        .item(&terminal.build()?)
        .item(&tabs.build()?)
        .item(&window);

    if SHOWS_HELP {
        let mut help = SubmenuBuilder::new(app, HELP_TITLE).item(&menu_item(app, &CHECK_SETUP)?);
        if SHOWS_HELP {
            help = help.item(&MenuItemBuilder::with_id(HELP_ID, HELP_LABEL).build(app)?);
            help = help.item(&MenuItemBuilder::with_id(PRIVACY_ID, PRIVACY_LABEL).build(app)?);
            help = help.item(&MenuItemBuilder::with_id(REMOVE_ID, REMOVE_LABEL).build(app)?);
        }
        bar = bar.item(&help.build()?);
    }
    bar.build()
}

/// Open [`HELP_PAGE`] in the person's default browser. If the Mac cannot, say so in one line rather than nothing.
fn open_help<R: Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_opener::OpenerExt;
    if let Err(err) = app.opener().open_url(HELP_PAGE, None::<&str>) {
        eprintln!("menu: the help page did not open: {err}");
        app.dialog().message(HELP_FAILED).title(HELP_LABEL).show(|_| {});
    }
}

/// Show one of the Help notes (Privacy, Remove SIMUX) as a native message dialog. See [`PRIVACY_ID`].
fn show_note<R: Runtime>(app: &AppHandle<R>, title: &str, text: &str) {
    use tauri_plugin_dialog::DialogExt;
    app.dialog().message(text).title(title).show(|_| {});
}

/// The Help menu's title. See [`CHECK_SETUP`].
const HELP_TITLE: &str = "Help";

fn menu_item<R: Runtime>(app: &AppHandle<R>, it: &Item) -> tauri::Result<tauri::menu::MenuItem<R>> {
    let mut builder = MenuItemBuilder::with_id(it.id, it.label);
    if let Some(accelerator) = it.accelerator {
        builder = builder.accelerator(accelerator);
    }
    builder.build(app)
}

/// The webview's half of [`CHAT_VIEW`]: tick the item while Chat is on, untick it in Code. Called by
/// `src/lib/menu.ts` at start and whenever the setting changes. A menu without the item is left alone.
#[tauri::command]
pub fn menu_chat_view<R: Runtime>(app: AppHandle<R>, on: bool) {
    let Some(menu) = app.menu() else { return };
    for kind in menu.items().unwrap_or_default() {
        let Some(found) = kind.as_submenu().and_then(|sub| sub.get(CHAT_VIEW.id)) else { continue };
        if let Some(check) = found.as_check_menuitem() {
            let _ = check.set_checked(on);
        }
    }
}

pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    app.set_menu(build(app)?)?;
    app.on_menu_event(|app, event| {
        // Quit is answered here rather than forwarded: it is the one item whose
        // job is to take the webview away, so it cannot be delegated to it.
        if event.id().0 == QUIT_ID {
            crate::shutdown::begin(app, crate::shutdown::Reason::Quit);
            return;
        }
        // Help opens a page outside SIMUX, so it is answered here too; see [`HELP_ID`].
        if event.id().0 == HELP_ID {
            open_help(app);
            return;
        }
        if event.id().0 == PRIVACY_ID {
            show_note(app, PRIVACY_LABEL, PRIVACY_TEXT);
            return;
        }
        if event.id().0 == REMOVE_ID {
            show_note(app, REMOVE_LABEL, REMOVE_TEXT);
            return;
        }
        let id = event.id().0.as_str();
        let page = match event_target(id) {
            EventTarget::Focused => focused_page(app),
            EventTarget::Main => own_page(app, "main"),
        };
        // A chord a browser page owns while it has the keyboard is decided on
        // the Mac's main thread, where the first responder can be read; see
        // `page_chord_on_mac`. Every other id, and every other platform, takes
        // the path below exactly as before browser tabs.
        // Command W in a focused pop up closes the pop up, before its page chord is asked.
        if id == CLOSE.id && close_focused_popup(app) {
            return;
        }
        #[cfg(target_os = "macos")]
        if dmux_webtab::page_chord(id).is_some() && popup_chord_on_mac(app, id) {
            return;
        }
        #[cfg(target_os = "macos")]
        if dmux_webtab::page_chord(id).is_some() && page_chord_on_mac(app, id, page.clone()) {
            return;
        }
        dmux_act(app, id, page.as_ref());
    });
    Ok(())
}

/* A browser tab is a child webview inside the main window, and from the first
 * one on tauri no longer counts main as a webview window: `get_webview_window`
 * and `webview_windows` leave it out. So the menu finds DMUX's own pages by
 * webview, and never a web page's: a browser tab's or a pop up's (`is_page_label`). */
fn own_page<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Webview<R>> {
    app.get_webview(label).filter(|page| !dmux_webtab::is_page_label(page.label()))
}

fn focused_page<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    app.webviews()
        .into_iter()
        .filter(|(label, _)| !dmux_webtab::is_page_label(label))
        .map(|(_, page)| page)
        .find(|page| page.window().is_focused().unwrap_or(false))
}

fn emit_menu<R: Runtime>(page: &Webview<R>, id: &str) {

    let _ = page.emit_to(webview_target(page.label()), EVENT_MENU, id);
}

/// Dispatch the selected application menu action.
fn dmux_act<R: Runtime>(app: &AppHandle<R>, id: &str, target: Option<&Webview<R>>) {
    if id == CLOSE.id {
        close_focused(app);
    } else if silent_in_simux(id) {
        // Nothing: the chord is a browser page's, and no browser page has the keyboard.
    } else if let Some(page) = target {
        emit_menu(page, id);
    }
}

/// Route the close command to the focused window or browser tab.
fn close_focused<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.windows().into_values().find(|w| w.is_focused().unwrap_or(false)) else { return };
    let pane = app.try_state::<crate::webtab::WebTabs>().and_then(|tabs| tabs.pane_in(window.label()));
    if let Some(payload) = dmux_webtab::window_close_payload(window.label(), pane.as_deref()) {
        if let Some(page) = own_page(app, window.label()) {
            emit_menu(&page, &payload);
            return;
        }
    }
    let _ = window.close();
}

/// Command W while a sign in pop up's window is focused: close that pop up window, whatever has the keyboard in it. A
/// pop up has no tabs, so Command W is its Close Window as it always was. True when a pop up was focused and closed.
/// Done in the handler with no closure running; the other tab chords in a focused pop up do nothing (`popup_key_action`).
fn close_focused_popup<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(popup) = app
        .webviews()
        .into_iter()
        .filter(|(label, _)| dmux_webtab::is_popup_label(label))
        .map(|(_, view)| view)
        .find(|view| view.window().is_focused().unwrap_or(false))
    else {
        return false;
    };
    let _ = popup.window().close();
    true
}

/// Dispatch a menu shortcut to the focused browser page on macOS.
#[cfg(target_os = "macos")]
fn page_chord_on_mac<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    target: Option<Webview<R>>,
) -> bool {
    use dmux_webtab::{ChordHandoff, KeyAction};
    use std::sync::Arc;

    let Some(focused) = focused_page(app) else { return false };
    let handoff = Arc::new(ChordHandoff::default());
    let decided = Arc::clone(&handoff);
    let (queued_app, queued_target, chord) = (app.clone(), target.clone(), id.to_string());
    let asked = focused.with_webview(move |platform| {
        let own = platform.inner();
        // SAFETY: tauri hands this closure the focused window's own live
        // WKWebView, on the main thread, which is what the mac module asks.
        let page_has_keyboard = unsafe { dmux_webtab::mac::responder_in_visible_tab(own) };
        let action = dmux_webtab::key_action(&chord, page_has_keyboard);
        match action {
            // SAFETY: as above; the first responder is read from that view's
            // own window.
            KeyAction::PageCopy => unsafe { dmux_webtab::mac::copy_from_responder(own) },
            // The send's own answer is not looked at: `tryToPerform:with:` says
            // a responder answered the selector, not that anything moved, so
            // nothing may be chained on it. Outside a text field WebKit does
            // nothing with these commands (Cmd+Up does not scroll a page); that
            // is expected, not a bug.
            // SAFETY: as above.
            KeyAction::PageCommand(selector) => unsafe {
                dmux_webtab::mac::send_to_first_responder(own, selector)
            },
            KeyAction::Dmux
            | KeyAction::PageBack
            | KeyAction::PageForward
            | KeyAction::PageFind
            | KeyAction::PageZoom(_)
            | KeyAction::PagePrint
            | KeyAction::PageTab(_)
            | KeyAction::Nothing => {}
        }
        // Run at once, the caller acts after this returns; queued, the caller
        // has gone and this closure holds no dispatcher lock, so it acts here.
        if decided.decide(action) {
            act_after_closure(&queued_app, &chord, queued_target.as_ref(), action);
        }
        // SAFETY: last statement, once, on every path through this closure:
        // gives back the retains tauri took for this call.
        unsafe {
            dmux_webtab::mac::release_platform(own, platform.controller(), platform.ns_window());
        }
    });
    if asked.is_err() {
        return false;
    }
    if let Some(action) = handoff.collect() {
        act_after_closure(app, id, target.as_ref(), action);
    }
    true
}

/// The acts that go through a tauri dispatcher, done once the focused page's
/// `with_webview` closure has returned: DMUX's own item to DMUX's page, or one
/// page back or forward in the tab that has the keyboard. Copy and the editing
/// commands were done in the closure (`KeyAction::acts_in_closure`).
#[cfg(target_os = "macos")]
fn act_after_closure<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    target: Option<&Webview<R>>,
    action: dmux_webtab::KeyAction,
) {
    use dmux_webtab::KeyAction;
    match action {
        KeyAction::Dmux => dmux_act(app, id, target),
        KeyAction::PageBack => page_history(app, true),
        KeyAction::PageForward => page_history(app, false),
        KeyAction::PageFind => page_find(app, target),
        KeyAction::PageZoom(step) => page_zoom(app, step),
        KeyAction::PagePrint => page_print(app),
        KeyAction::PageTab(key) => page_tab(app, key),
        KeyAction::PageCopy | KeyAction::PageCommand(_) | KeyAction::Nothing => {}
    }
}

/// Dispatch a menu shortcut to a browser popup on macOS.
#[cfg(target_os = "macos")]
fn popup_chord_on_mac<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    use dmux_webtab::KeyAction;
    let Some(popup) = app
        .webviews()
        .into_iter()
        .filter(|(label, _)| dmux_webtab::is_popup_label(label))
        .map(|(_, view)| view)
        .find(|view| view.window().is_focused().unwrap_or(false))
    else {
        return false;
    };
    let chord = id.to_string();
    popup
        .with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: the focused pop up's own live WKWebView, on the main
            // thread, which is what the mac module asks; the first responder is
            // read from its own window.
            unsafe {
                let has_keyboard = dmux_webtab::mac::tab_has_keyboard(view);
                match dmux_webtab::popup_key_action(&chord, has_keyboard) {
                    KeyAction::PageCopy => dmux_webtab::mac::copy_from_responder(view),
                    KeyAction::PageCommand(selector) => dmux_webtab::mac::send_to_first_responder(view, selector),
                    KeyAction::PageBack => {
                        dmux_webtab::mac::go_back(view);
                    }
                    KeyAction::PageForward => {
                        dmux_webtab::mac::go_forward(view);
                    }
                    KeyAction::PageZoom(step) => {
                        let _zoomed = dmux_webtab::mac::zoom(view, step);
                    }
                    KeyAction::PagePrint => {
                        let _sheet_asked = dmux_webtab::mac::print(view);
                    }
                    KeyAction::PageFind | KeyAction::PageTab(_) | KeyAction::Nothing | KeyAction::Dmux => {}
                }
            }
            // SAFETY: last statement, once, on every path through this closure:
            // gives back the retains tauri took for this call.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        })
        .is_ok()
}

#[cfg(target_os = "macos")]
fn page_print<R: Runtime>(app: &AppHandle<R>) {
    for (label, tab) in app.webviews() {
        if !dmux_webtab::is_tab_label(&label) {
            continue;
        }
        let _ = tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: this tab's own live WKWebView, on the main thread.
            unsafe {
                if dmux_webtab::mac::tab_has_keyboard(view) {
                    let _sheet_asked = dmux_webtab::mac::print(view);
                }
            }
            // SAFETY: last statement, once, on every path through this closure:
            // gives back the retains tauri took for this call.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        });
    }
}

/// Apply a browser zoom command to the selected page.
#[cfg(target_os = "macos")]
fn page_zoom<R: Runtime>(app: &AppHandle<R>, step: dmux_webtab::ZoomStep) {
    for (label, tab) in app.webviews() {
        if !dmux_webtab::is_tab_label(&label) {
            continue;
        }
        let _ = tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: this tab's own live WKWebView, on the main thread.
            unsafe {
                if dmux_webtab::mac::tab_has_keyboard(view) {
                    let _zoomed = dmux_webtab::mac::zoom(view, step);
                }
            }
            // SAFETY: last statement, once, on every path through this closure:
            // gives back the retains tauri took for this call.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        });
    }
}

/// Open the find control for the selected page.
#[cfg(target_os = "macos")]
fn page_find<R: Runtime>(app: &AppHandle<R>, target: Option<&Webview<R>>) {
    let Some(page) = target else { return };
    let Some(pane) = keyboard_tab(app) else { return };
    if let Some(payload) = dmux_webtab::page_find_payload(&pane) {
        emit_menu(page, &payload);
    }
}

/// Route a tab navigation command to the browser.
#[cfg(target_os = "macos")]
fn page_tab<R: Runtime>(app: &AppHandle<R>, key: dmux_webtab::TabKey) {
    let Some(pane) = keyboard_tab(app) else { return };
    let Some(page) = focused_page(app) else { return };
    if let Some(payload) = dmux_webtab::page_tab_payload(&pane, key) {
        emit_menu(&page, &payload);
    }
}

/// Resolve the pane and tab that currently receive keyboard input.
#[cfg(target_os = "macos")]
fn keyboard_tab<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    use std::sync::{Arc, Mutex};
    let found: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    for (label, tab) in app.webviews() {
        let Some((pane, _tab)) = dmux_webtab::pane_and_tab_of(&label) else { continue };
        let answer = Arc::clone(&found);
        let _ = tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: this tab's own live WKWebView, on the main thread.
            if unsafe { dmux_webtab::mac::tab_has_keyboard(view) } {
                *answer.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(pane);
            }
            // SAFETY: last statement, once, on every path through this closure:
            // gives back the retains tauri took for this call.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        });
    }
    let answer = found.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
    answer
}

/// Back (`back` true) or forward one page in the browser tab that has the
/// keyboard. Each tab is asked in its own `with_webview` closure, on the main
/// thread, whether the first responder is inside it and it is showing; only
/// that one moves. Called once the focused page's closure has returned (see
/// `page_chord_on_mac`), so no dispatcher lock is held here; each tab's closure
/// touches its own view and nothing else.
#[cfg(target_os = "macos")]
fn page_history<R: Runtime>(app: &AppHandle<R>, back: bool) {
    for (label, tab) in app.webviews() {
        if !dmux_webtab::is_tab_label(&label) {
            continue;
        }
        let _ = tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: this tab's own live WKWebView, on the main thread.
            unsafe {
                if dmux_webtab::mac::tab_has_keyboard(view) {
                    if back {
                        dmux_webtab::mac::go_back(view);
                    } else {
                        dmux_webtab::mac::go_forward(view);
                    }
                }
            }
            // SAFETY: last statement, once, on every path through this closure:
            // gives back the retains tauri took for this call.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn every_id_is_unique() {
        let mut ids: Vec<&str> = all_items().iter().map(|i| i.id).collect();
        let count = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), count, "duplicate menu id");
    }

    #[test]
    fn check_setup_is_on_the_public_help_menu_only() {
        assert_eq!((CHECK_SETUP.id, CHECK_SETUP.label, CHECK_SETUP.accelerator), ("check-setup", "Check setup", None));
        assert_eq!(event_target(CHECK_SETUP.id), EventTarget::Main);
        assert_eq!(HELP_TITLE, "Help");
        let source = include_str!("menu.rs");
        let build = &source[source.find("pub fn build<").unwrap()..source.find("fn menu_item<").unwrap()];
        let gate = build.find("if SHOWS_HELP {").expect("the Help menu is the public edition's");
        assert!(build[gate..].contains("SubmenuBuilder::new(app, HELP_TITLE).item(&menu_item(app, &CHECK_SETUP)?)"));
        assert!(build.find(".item(&window)").unwrap() < gate, "Help comes after Window");
    }

    #[test]
    fn only_copy_and_find_follow_the_focused_webview() {
        assert_eq!(event_target(COPY.id), EventTarget::Focused);

        assert_eq!(event_target(FIND.id), EventTarget::Focused);
        assert_eq!((FIND.id, FIND.label, FIND.accelerator), ("find", "Find", Some("Cmd+F")));
        assert_eq!(event_target("palette"), EventTarget::Main);
        assert_eq!(event_target(SEND_TO_TERMINAL.id), EventTarget::Main);
        assert!(matches!(
            webview_target("chat-project"),
            tauri::EventTarget::WebviewWindow { label } if label == "chat-project"
        ));
    }

    /// A malformed accelerator is not a cosmetic bug: `MenuItem::build` returns
    /// an error, `install` fails, and the app dies on launch with "DMUX failed
    /// to start". Parse every one of them the way the menu will.
    #[test]
    fn every_accelerator_parses() {
        for it in all_items() {
            let Some(accelerator) = it.accelerator else { continue };
            muda::accelerator::Accelerator::from_str(accelerator)
                .unwrap_or_else(|e| panic!("{} has an unusable accelerator {accelerator:?}: {e}", it.id));
        }
    }

    #[test]
    fn the_operator_can_reach_the_terminal_text_size() {
        let ids: Vec<&str> = TEXT_ITEMS.iter().map(|i| i.id).collect();
        assert_eq!(ids, ["scale-up", "scale-down", "scale-reset"]);
        for it in TEXT_ITEMS {
            assert!(it.accelerator.is_some(), "{} carries no chord", it.id);
            assert!(
                all_items().iter().any(|i| i.id == it.id),
                "{} is not on the menu",
                it.id
            );
        }
        // `Cmd++` does not parse: the string is split on `+`, so the plus key is
        // spelled by the key that carries it. ⌘+ is answered in the WebView.
        assert_eq!(TEXT_ITEMS[0].accelerator, Some("Cmd+="));
    }

    #[test]
    fn go_to_the_address_is_command_l_on_the_view_menu() {
        let it = VIEW_ITEMS.iter().find(|i| i.id == "go-to-address").expect("View has Go to the Address");
        assert_eq!(it.label, "Go to the Address");
        assert_eq!(it.accelerator, Some("Cmd+L"));
        let holders = all_items().iter().filter(|i| i.accelerator == Some("Cmd+L")).count();
        assert_eq!(holders, 1, "Command L has one holder");
    }

    /// The escape hatch must stay accelerator-free; see the module header.
    #[test]
    fn the_escape_hatch_claims_no_chord() {
        assert!(SEND_TO_TERMINAL.accelerator.is_none());
        assert_eq!(SEND_TO_TERMINAL.id, "send-to-terminal");
    }

    #[test]
    fn no_menu_item_claims_escape() {
        for it in all_items() {
            let Some(chord) = it.accelerator else { continue };
            let accelerator = muda::accelerator::Accelerator::from_str(chord)
                .unwrap_or_else(|e| panic!("{} has an unusable accelerator {chord:?}: {e}", it.id));
            assert_ne!(
                accelerator.key(),
                muda::accelerator::Code::Escape,
                "{} claims Escape with {chord:?}",
                it.id
            );
        }
    }

    #[test]
    fn edit_copy_is_dmux_s_own_item() {
        // Assembled so this assertion does not match its own source text.
        let predefined = format!(".{}()", "copy");
        let source = include_str!("menu.rs");
        assert!(
            !source.contains(&predefined),
            "Edit went back to the predefined Copy item; see COPY"
        );
        assert_eq!(COPY.accelerator, Some("Cmd+C"));
        assert_eq!(COPY.id, "copy");
        assert!(all_items().iter().any(|i| i.id == COPY.id));
    }

    #[test]
    fn quit_is_dmux_s_own_item() {
        // Assembled so this assertion does not match its own source text.
        let predefined = format!(".{}()", "quit");
        let source = include_str!("menu.rs");
        assert!(
            !source.contains(&predefined),
            "DMUX ▸ Quit went back to the predefined item; see QUIT_ID"
        );
        assert!(source.contains("with_id(QUIT_ID, QUIT_LABEL)"));
        assert!(source.contains(r#".accelerator("Cmd+Q")"#));
        assert_eq!(QUIT_ID, "quit");
        // It is answered in Rust, so it must NOT be part of the frontend
        // contract that `tests/menu.test.ts` holds the two halves to.
        assert!(!all_items().iter().any(|i| i.id == QUIT_ID));
    }

    #[test]
    fn help_is_the_public_edition_s_own_item() {
        assert_eq!(SHOWS_HELP, true);

        assert!(SHOWS_HELP);
        assert_eq!(HELP_TITLE, "Help");
        assert_eq!(HELP_LABEL, "SIMUX Help");
        assert_eq!(HELP_PAGE, "https://simux.si/");
        assert!(!HELP_FAILED.contains("DMUX") && HELP_FAILED.contains("simux.si"));
        assert!(!all_items().iter().any(|i| i.id == HELP_ID));
        assert_ne!(HELP_ID, QUIT_ID);
        let source = include_str!("menu.rs");

        assert!(source.contains("if SHOWS_HELP {\n            help = help.item(&MenuItemBuilder::with_id(HELP_ID, HELP_LABEL).build(app)?);"));
        assert!(source.contains("with_id(HELP_ID, HELP_LABEL)"));
        assert!(source.contains("if event.id().0 == HELP_ID {\n            open_help(app);\n            return;"));
    }

    #[test]
    fn privacy_and_remove_are_public_only_plain_notes() {
        let ids = [HELP_ID, PRIVACY_ID, REMOVE_ID];
        for (i, a) in ids.iter().enumerate() {
            for b in &ids[i + 1..] {
                assert_ne!(a, b);
            }
            assert!(!all_items().iter().any(|it| it.id == *a));
        }
        assert_eq!(PRIVACY_ID, "simux-privacy");
        assert_eq!(REMOVE_ID, "simux-remove");
        assert_eq!(PRIVACY_LABEL, "Privacy");
        assert_eq!(REMOVE_LABEL, "Remove SIMUX");
        for text in [PRIVACY_TEXT, REMOVE_TEXT] {
            assert!(!text.contains('\u{2014}') && !text.contains('\u{2013}'));
            assert!(text.chars().count() < 260);
        }
        let source = include_str!("menu.rs");
        assert!(source.contains("if SHOWS_HELP {\n            help = help.item(&MenuItemBuilder::with_id(HELP_ID, HELP_LABEL).build(app)?);\n            help = help.item(&MenuItemBuilder::with_id(PRIVACY_ID, PRIVACY_LABEL).build(app)?);\n            help = help.item(&MenuItemBuilder::with_id(REMOVE_ID, REMOVE_LABEL).build(app)?);"));
    }

    #[test]
    fn the_app_menu_says_simux() {
        assert_eq!(APP_NAME, "SIMUX");
        assert_eq!(ABOUT_LABEL, "About SIMUX");
        assert_eq!(HIDE_LABEL, "Hide SIMUX");
        assert_eq!(QUIT_LABEL, "Quit SIMUX");
        let source = include_str!("menu.rs");
        // Assembled so these assertions do not match their own source text.
        for bare in ["about", "hide"] {
            let predefined = format!(".{bare}(");
            assert!(!source.contains(&predefined), "the app menu's {bare} item lost its text again");
        }
        assert!(source.contains(".about_with_text("));
        assert!(source.contains(".hide_with_text(HIDE_LABEL)"));
    }

    #[test]
    fn every_page_chord_names_an_item_with_its_chord() {
        use dmux_webtab::{page_chord, PageChord, PAGE_CHORDS};
        let items = all_items();
        for (id, chord) in PAGE_CHORDS {
            let item = items
                .iter()
                .find(|it| it.id == id)
                .unwrap_or_else(|| panic!("dmux_webtab::PAGE_CHORDS names {id:?}, which is not a menu item"));
            assert_eq!(page_chord(id), Some(chord), "{id}");
            let accelerator = item.accelerator.unwrap_or_else(|| panic!("{id} carries no chord"));
            let expected = match chord {
                PageChord::Copy => "Cmd+C",
                PageChord::Find => "Cmd+F",
                PageChord::Zoom(dmux_webtab::ZoomStep::In) => "Cmd+=",
                PageChord::Zoom(dmux_webtab::ZoomStep::Out) => "Cmd+-",
                PageChord::Zoom(dmux_webtab::ZoomStep::Reset) => "Cmd+0",
                PageChord::Print => "Cmd+P",
                PageChord::Back => "Cmd+[",
                PageChord::Forward => "Cmd+]",
                PageChord::Command("moveToLeftEndOfLine:") => "Cmd+ArrowLeft",
                PageChord::Command("moveToRightEndOfLine:") => "Cmd+ArrowRight",
                PageChord::Command("moveToBeginningOfDocument:") => "Cmd+ArrowUp",
                PageChord::Command("moveToEndOfDocument:") => "Cmd+ArrowDown",
                PageChord::Command("moveToBeginningOfDocumentAndModifySelection:") => "Cmd+Shift+ArrowUp",
                PageChord::Command("moveToEndOfDocumentAndModifySelection:") => "Cmd+Shift+ArrowDown",
                PageChord::Command(other) => panic!("{id} sends {other:?}, which no chord here means"),
                PageChord::Tab(dmux_webtab::TabKey::New) => "Cmd+T",
                PageChord::Tab(dmux_webtab::TabKey::Close) => "Cmd+W",
                PageChord::Tab(dmux_webtab::TabKey::Reopen) => "Cmd+Shift+T",
                PageChord::Tab(dmux_webtab::TabKey::Reload) => "Cmd+R",
                PageChord::Tab(dmux_webtab::TabKey::Next) => "Ctrl+Tab",
                PageChord::Tab(dmux_webtab::TabKey::Prev) => "Ctrl+Shift+Tab",
                PageChord::Tab(dmux_webtab::TabKey::Pick(1)) => "Cmd+1",
                PageChord::Tab(dmux_webtab::TabKey::Pick(2)) => "Cmd+2",
                PageChord::Tab(dmux_webtab::TabKey::Pick(3)) => "Cmd+3",
                PageChord::Tab(dmux_webtab::TabKey::Pick(4)) => "Cmd+4",
                PageChord::Tab(dmux_webtab::TabKey::Pick(5)) => "Cmd+5",
                PageChord::Tab(dmux_webtab::TabKey::Pick(6)) => "Cmd+6",
                PageChord::Tab(dmux_webtab::TabKey::Pick(7)) => "Cmd+7",
                PageChord::Tab(dmux_webtab::TabKey::Pick(8)) => "Cmd+8",
                PageChord::Tab(dmux_webtab::TabKey::Pick(9)) => "Cmd+9",
                PageChord::Tab(dmux_webtab::TabKey::Pick(n)) => panic!("{id} picks tab {n}, which no chord here means"),
            };
            assert_eq!(accelerator, expected, "{id}");
        }
        // The pairs by name, so a swap of two ids in the table fails here too.
        for (id, accelerator, selector) in [
            ("prev-project-agent", "Cmd+ArrowUp", "moveToBeginningOfDocument:"),
            ("next-project-agent", "Cmd+ArrowDown", "moveToEndOfDocument:"),

            ("stage-bigger", "Cmd+Shift+ArrowUp", "moveToBeginningOfDocumentAndModifySelection:"),
            ("stage-smaller", "Cmd+Shift+ArrowDown", "moveToEndOfDocumentAndModifySelection:"),
        ] {
            let item = items.iter().find(|it| it.id == id).unwrap_or_else(|| panic!("{id} is not a menu item"));
            assert_eq!(item.accelerator, Some(accelerator), "{id}");
            assert_eq!(page_chord(id), Some(PageChord::Command(selector)), "{id}");
        }
        // Every arrow walk on the menu is the page's while it has the keyboard.
        for it in &items {
            if it.accelerator.is_some_and(|a| a.starts_with("Cmd+Arrow")) {
                assert!(matches!(page_chord(it.id), Some(PageChord::Command(_))), "{}", it.id);
            }
        }
        // Quit is answered in Rust and is never a page's.
        assert_eq!(page_chord(QUIT_ID), None);
    }

    #[test]
    fn chat_view_is_a_switch_on_the_view_menu() {
        assert_eq!(CHAT_VIEW.id, "chat-view");
        assert_eq!(CHAT_VIEW.label, "Chat view");
        assert!(CHAT_VIEW.accelerator.is_none(), "Chat view claims a chord");
        assert!(VIEW_ITEMS.iter().any(|i| i.id == CHAT_VIEW.id), "Chat view is not on the View menu");
        assert_eq!(event_target(CHAT_VIEW.id), EventTarget::Main);
        let source = include_str!("menu.rs");
        assert!(source.contains("CheckMenuItemBuilder::with_id(CHAT_VIEW.id, CHAT_VIEW.label).checked(false)"));
        assert!(source.contains("check.set_checked(on)"));
        let app = include_str!("app.rs");
        assert!(app.contains("menu::menu_chat_view"), "the webview cannot tick Chat view");
    }

    #[test]
    fn no_item_claims_a_control_chord() {
        for it in all_items() {
            if let Some(a) = it.accelerator {
                if it.id == "next-tab" || it.id == "prev-tab" {
                    assert!(a == "Ctrl+Tab" || a == "Ctrl+Shift+Tab", "{} claims {a}", it.id);
                    continue;
                }
                assert!(a.starts_with("Cmd+"), "{} claims {a}", it.id);
                assert!(!a.to_lowercase().contains("ctrl"), "{} claims {a}", it.id);
            }
        }
    }

    #[test]
    fn close_is_simux_s_own_command_w() {
        assert_eq!((CLOSE.id, CLOSE.label, CLOSE.accelerator), ("close", "Close", Some("Cmd+W")));
        assert!(all_items().iter().any(|i| i.id == CLOSE.id));
        // Assembled so this assertion does not match its own source text.
        let predefined = format!(".{}_{}()", "close", "window");
        assert!(!include_str!("menu.rs").contains(&predefined), "Window went back to the predefined Close Window");
        assert!(include_str!("menu.rs").contains(".item(&menu_item(app, &CLOSE)?)"));
        // Never emitted to a page: the DMUX route closes the focused window itself.
        assert_eq!(event_target(CLOSE.id), EventTarget::Main);
        assert!(!silent_in_simux(CLOSE.id));
        assert!(!silent_in_simux("new-terminal"));
    }

    /// The Tab menu: ids, labels and chords, after Terminal and before Window, and silent on the DMUX route.
    #[test]
    fn the_tab_menu_carries_the_browser_chords() {
        let want: [(&str, &str, &str); 13] = [
            ("reopen-tab", "Reopen Closed Tab", "Cmd+Shift+T"),
            ("reload-page", "Reload Page", "Cmd+R"),
            ("next-tab", "Show Next Tab", "Ctrl+Tab"),
            ("prev-tab", "Show Previous Tab", "Ctrl+Shift+Tab"),
            ("tab-1", "Tab 1", "Cmd+1"),
            ("tab-2", "Tab 2", "Cmd+2"),
            ("tab-3", "Tab 3", "Cmd+3"),
            ("tab-4", "Tab 4", "Cmd+4"),
            ("tab-5", "Tab 5", "Cmd+5"),
            ("tab-6", "Tab 6", "Cmd+6"),
            ("tab-7", "Tab 7", "Cmd+7"),
            ("tab-8", "Tab 8", "Cmd+8"),
            ("tab-9", "Last Tab", "Cmd+9"),
        ];
        assert_eq!(TAB_ITEMS.len(), want.len());
        for (it, (id, label, accelerator)) in TAB_ITEMS.iter().zip(want) {
            assert_eq!((it.id, it.label, it.accelerator), (id, label, Some(accelerator)));
            assert!(all_items().iter().any(|i| i.id == id), "{id} is not listed in all_items");
            assert!(silent_in_simux(id), "{id} must do nothing on the DMUX route");
            assert_eq!(event_target(id), EventTarget::Main);
        }
        assert_eq!(TAB_TITLE, "Tab");
        let source = include_str!("menu.rs");
        let build = &source[source.find("pub fn build<").unwrap()..source.find("fn menu_item<").unwrap()];
        assert!(build.find(".item(&terminal.build()?)").unwrap() < build.find(".item(&tabs.build()?)").unwrap());
        assert!(build.find(".item(&tabs.build()?)").unwrap() < build.find(".item(&window)").unwrap());
    }

    /// No chord is claimed twice, across every item on the menu and the predefined Cmd+Q.
    #[test]
    fn no_accelerator_is_claimed_twice() {
        let mut seen: Vec<(String, &str)> = vec![("Cmd+Q".to_string(), "quit")];
        for it in all_items() {
            let Some(a) = it.accelerator else { continue };
            muda::accelerator::Accelerator::from_str(a).unwrap();
            let norm = a.to_lowercase();
            if let Some((_, holder)) = seen.iter().find(|(c, _)| *c == norm) {
                panic!("{} and {holder} both claim {a}", it.id);
            }
            seen.push((norm, it.id));
        }
    }

    #[test]
    fn the_keyboard_tab_is_found_from_either_label_shape() {
        let source = include_str!("menu.rs");
        let walk = &source[source.find("fn keyboard_tab<").unwrap()..];
        let walk = &walk[..walk.find("\n}\n").unwrap()];
        assert!(walk.contains("dmux_webtab::pane_and_tab_of(&label)"));
        assert!(!walk.contains(&["strip_", "prefix("].concat()), "the pane is read one way, never by its prefix");
        for (label, pane) in [("webtab-browser-2:tab-3", "browser-2"), ("webtab-browser-2", "browser-2")] {
            assert_eq!(dmux_webtab::pane_and_tab_of(label).map(|(p, _)| p).as_deref(), Some(pane));
            assert!(dmux_webtab::is_tab_label(label));
            assert_eq!(dmux_webtab::page_find_payload(pane).as_deref(), Some(&*format!("page-find:{pane}")));
        }
        assert_eq!(dmux_webtab::pane_and_tab_of("webpop-browser-2-1"), None, "a pop up is no browser tab");
    }
}
