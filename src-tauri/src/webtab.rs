use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use std::sync::mpsc;
use std::time::Duration;

use dmux_webtab::{self as policy, Navigation, NewWindow};
use serde::{Deserialize, Serialize};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Runtime, State, Webview, WebviewUrl,
    WebviewWindowBuilder, Window, WindowEvent,
};

use crate::weblink::{EVENT_OPEN_LINK, MAIN};

fn test_user_agent() -> Option<String> {
    std::env::var("DMUX_WEBTAB_USER_AGENT")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty() && v.len() <= 400 && !v.contains(['\n', '\r']))
}

/// Native to page: a tab started or finished loading, and where it is now.
pub const EVENT_PAGE: &str = "webtab://page";
/// Native to page: a tab's page changed its title.
pub const EVENT_TITLE: &str = "webtab://title";
/// Native to page: a download started or ended.
pub const EVENT_DOWNLOAD: &str = "webtab://download";
/// Native to page: a tab could not do what was asked, in one sentence.
pub const EVENT_FAILED: &str = "webtab://failed";

pub const EVENT_HOME: &str = "webtab://home";

pub const EVENT_SLEPT: &str = "webtab://slept";

/// Browser state shared by the app-owned webviews.
pub struct WebTabs {

    pub private: bool,

    pub holds: Mutex<policy::MediaHolds>,
    /// THE AWAY RECORD: pane id to the label of the window its page is in now,
    /// for every page that is not in main. Read by every command and by every
    /// page event, so it is held only for a read or a write and never across a
    /// call that waits on the main thread (a page event runs ON it).
    away: Mutex<HashMap<String, String>>,
    /// Acquire this lock off the main thread.
    turn: Mutex<TabViews>,
}

impl WebTabs {
    /// The browser tabs of this DMUX: nothing held, nothing away, nothing shown.
    pub fn new(private: bool) -> Self {
        Self {
            private,
            holds: Mutex::new(policy::MediaHolds::new()),
            away: Mutex::new(HashMap::new()),
            turn: Mutex::new(TabViews::default()),
        }
    }

    /// The holds, even after a thread that held the lock panicked: they are a
    /// set of names, and a stale name costs one extra WebKit call at most.
    fn holds(&self) -> MutexGuard<'_, policy::MediaHolds> {
        self.holds.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn record(&self) -> MutexGuard<'_, HashMap<String, String>> {
        self.away.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The turn, and with it the shown record, even after a thread that held
    /// it panicked: the record is a map of names and ticks, and a stale entry
    /// costs at most one view shown or slept in the wrong order.
    fn turn(&self) -> MutexGuard<'_, TabViews> {
        self.turn.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The label of the window pane `pane`'s page is away in, or `None` while it is in main.
    pub fn away_in(&self, pane: &str) -> Option<String> {
        self.record().get(pane).cloned()
    }

    /// The pane whose page is away in window `window`, if any. The menu asks it
    /// too, for Command W in a browser's own window (menu.rs `close_focused`).
    pub(crate) fn pane_in(&self, window: &str) -> Option<String> {
        self.record().iter().find(|(_, holder)| holder.as_str() == window).map(|(pane, _)| pane.clone())
    }

    fn set_away(&self, pane: &str, window: &str) {
        self.record().insert(pane.to_string(), window.to_string());
    }

    fn clear_away(&self, pane: &str) {
        self.record().remove(pane);
    }
}

/// Track the visible page and recent activity for each browser pane.
#[derive(Debug, Default)]
pub(crate) struct TabViews {
    /// The last visible view label for each pane.
    shown: HashMap<String, String>,
    /// View label to the tick it was last shown at.
    ticks: HashMap<String, u64>,
    /// The last tick handed out; it only rises, so a later show is always newer.
    clock: u64,
}

impl TabViews {
    /// View `label` is shown now: it becomes its pane's shown view and takes
    /// the newest tick. Answers the label its pane showed before (`None` the
    /// first time), so a show that did not change the tab need not hide the
    /// others again. A label that is not a browser tab's records nothing.
    pub(crate) fn mark_shown(&mut self, label: &str) -> Option<String> {
        let (pane, _) = policy::pane_and_tab_of(label)?;
        self.clock += 1;
        self.ticks.insert(label.to_string(), self.clock);
        self.shown.insert(pane, label.to_string())
    }

    /// The label of the view pane `pane` showed last, live or not.
    pub(crate) fn shown_in(&self, pane: &str) -> Option<&str> {
        self.shown.get(pane).map(String::as_str)
    }

    /// The tick view `label` was last shown at, 0 for one never shown (a view
    /// made and slept before its first show is the oldest there is).
    pub(crate) fn tick_of(&self, label: &str) -> u64 {
        self.ticks.get(label).copied().unwrap_or(0)
    }

    /// View `label` is gone for good (closed or slept): nothing of it is kept,
    /// and a pane that showed it shows nothing on record.
    pub(crate) fn forget(&mut self, label: &str) {
        self.ticks.remove(label);
        if let Some((pane, _)) = policy::pane_and_tab_of(label) {
            if self.shown.get(&pane).is_some_and(|shown| shown == label) {
                self.shown.remove(&pane);
            }
        }
    }

    /// Every view of pane `pane` is gone (the browser closed, or its window
    /// was destroyed with the views inside): nothing of any of them is kept.
    pub(crate) fn forget_pane(&mut self, pane: &str) {
        self.shown.remove(pane);
        self.ticks.retain(|label, _| !belongs_to(label, pane));
    }

    /// THE CAP'S INPUT: for every live view of pane `pane` (`live`, its labels
    /// as tauri lists them now) that carries a tab id, the tab id and its last
    /// shown tick, which is what [`dmux_webtab::views_to_sleep`] takes. A view
    /// of another pane is left out, and so is a pane's one legacy view (no tab
    /// id): it is what an older caller shows, it has no tab for the page to
    /// mark sleeping, and the cap is about the tabs of one browser.
    pub(crate) fn sleep_inputs(&self, pane: &str, live: &[String]) -> Vec<(String, u64)> {
        live.iter()
            .filter_map(|label| match policy::pane_and_tab_of(label) {
                Some((owner, Some(tab))) if owner == pane => Some((tab, self.tick_of(label))),
                _ => None,
            })
            .collect()
    }

    /// WHICH VIEW A PANE'S COMMANDS ACT ON (navigate, the toolbar, its state,
    /// its picture, find and the keyboard): among `live`, the pane's live view
    /// labels, the one it showed last; else its legacy one view label, for an
    /// older caller that names no tab; else the most recently shown of the
    /// rest (the shown tab was closed and the page has not shown another
    /// yet), ties going to the later label so the answer never depends on the
    /// order tauri lists them in. `None` when the pane has no live view.
    pub(crate) fn pick_shown(&self, pane: &str, live: &[String]) -> Option<String> {
        if let Some(shown) = self.shown_in(pane).filter(|shown| live.iter().any(|label| label == shown)) {
            return Some(shown.to_string());
        }
        if let Some(legacy) = policy::label_for(pane).filter(|legacy| live.contains(legacy)) {
            return Some(legacy);
        }
        live.iter()
            .filter(|label| belongs_to(label, pane))
            .max_by(|a, b| self.tick_of(a).cmp(&self.tick_of(b)).then_with(|| a.cmp(b)))
            .cloned()
    }
}

/// Is view `label` one of pane `pane`'s, in either label shape? Read through
/// [`dmux_webtab::pane_and_tab_of`] alone, so the two shapes are never read
/// two ways and `pane-1` never claims `pane-10`'s views.
fn belongs_to(label: &str, pane: &str) -> bool {
    policy::pane_and_tab_of(label).is_some_and(|(owner, _)| owner == pane)
}

/// The tab id view `label` carries, `None` for a legacy one view label or a
/// label that is not a browser tab's. Every page event reads its tab here.
fn tab_of(label: &str) -> Option<String> {
    policy::pane_and_tab_of(label).and_then(|(_, tab)| tab)
}

/// May the page labelled `caller` MAKE a new view for pane `pane`, whose
/// browser is away in `away` (or home, `None`)? Only the window that holds the
/// browser: main while it is home, and the browser's own window while it is
/// away there, which [`policy::may_drive`] already pins to exactly
/// [`policy::window_label_for`] the pane. Main never makes a view for a browser
/// that is away, and no other page ever makes one.
fn may_make(caller: &str, pane: &str, away: Option<&str>) -> bool {
    if !policy::may_drive(caller, pane, away) {
        return false;
    }
    match away {
        None => caller == MAIN,
        Some(holder) => caller == holder && caller != MAIN,
    }
}

/// A pane's rectangle in the asking window's page (main's, or the window an
/// away page is in), in CSS pixels, which are the window's logical points.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct PaneRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What opening a tab answers, so the page can say it in a line when it must.
#[derive(Debug, Clone, Copy, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShowAnswer {
    /// True when the tab's project asked for a store of its own and this Mac
    /// (below macOS 14) gave it General's, so its sign ins are shared. Never
    /// silent: the page draws one plain line for it.
    pub shared_store: bool,
    /// Why it was shared: "switch" while the switch is off
    /// (`PROJECT_STORES_PROVED` is false), "oldMac" below macOS 14, else absent.
    pub shared_reason: Option<&'static str>,

    pub made: bool,
}

/// Can this Mac keep a store for each project? Only a Mac can say.
fn per_project_stores() -> bool {
    #[cfg(target_os = "macos")]
    {
        dmux_webtab::mac::per_project_stores()
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// Tab and pane identifiers attached to browser events.
#[derive(Clone, Serialize)]
struct PagePayload {
    pane: String,
    tab: Option<String>,
    url: String,
    loading: bool,
}

#[derive(Clone, Serialize)]
struct TitlePayload {
    pane: String,
    tab: Option<String>,
    title: String,
}

#[derive(Clone, Serialize)]
struct DownloadPayload {
    pane: String,
    tab: Option<String>,
    url: String,
    /// `started`, `finished` or `failed`.
    state: &'static str,
    /// Where it is being written, when DMUX chose the place.
    path: Option<String>,
}

#[derive(Clone, Serialize)]
struct FailedPayload {
    pane: String,
    tab: Option<String>,
    reason: String,
}

#[derive(Clone, Serialize)]
struct HomePayload {
    pane: String,
}

/// [`EVENT_SLEPT`]: the tabs of pane `pane` whose views were put to sleep, by
/// tab id, oldest first.
#[derive(Clone, Serialize)]
struct SleptPayload {
    pane: String,
    tabs: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenLink {
    url: String,
    /// The pane whose page asked, so the new tab can stand beside it.
    from: String,
    /// Older view labels may omit the tab identifier.
    from_tab: Option<String>,
}

/// What a tab can do right now, for its toolbar.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TabState {
    pub url: Option<String>,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
}

/// What a caller the rule refuses is told.
const REFUSED: &str = "only SIMUX's main window, or the window that holds this page, can drive a browser tab";

/// May `caller` drive pane `pane`'s page? [`policy::may_drive`] with the away
/// record: main always, the page's own window only while the page is away in
/// it, and no one else. The caller is the asking WEBVIEW's label, never its
/// window's: a browser tab's own page sits in main's window (or in the page's
/// own window), and must never pass for either. Answers where the page is now.
fn may_drive<R: Runtime>(caller: &Webview<R>, tabs: &WebTabs, pane: &str) -> Result<Option<String>, String> {
    let away = tabs.away_in(pane);
    if policy::may_drive(caller.label(), pane, away.as_deref()) {
        Ok(away)
    } else {
        Err(REFUSED.to_string())
    }
}

/// Is the caller main's own page? Only main makes a view or moves one out.
fn is_main<R: Runtime>(caller: &Webview<R>) -> bool {
    caller.label() == MAIN
}

fn label_of(pane: &str) -> Result<String, String> {
    policy::label_for(pane).ok_or_else(|| format!("{pane} is not a pane DMUX made"))
}

/// Map a pane and tab to their native page label.
fn view_label(pane: &str, tab: Option<&str>) -> Result<String, String> {
    match tab {
        Some(tab) => policy::tab_label_for(pane, tab).ok_or_else(|| format!("{tab} is not a tab of a pane DMUX made")),
        None => label_of(pane),
    }
}

/// Every live view of pane `pane`, in either label shape, sorted by label so
/// every walk over them goes in the same order. Read from tauri each time,
/// never from a record (see [`TabViews`]).
fn views_of<R: Runtime>(app: &AppHandle<R>, pane: &str) -> Vec<Webview<R>> {
    let mut views: Vec<Webview<R>> =
        app.webviews().into_iter().filter(|(label, _)| belongs_to(label, pane)).map(|(_, view)| view).collect();
    views.sort_by(|a, b| a.label().cmp(b.label()));
    views
}

/// The labels of `views`, for the shown record's pure rules.
fn labels_of<R: Runtime>(views: &[Webview<R>]) -> Vec<String> {
    views.iter().map(|view| view.label().to_string()).collect()
}

/// The view pane `pane`'s commands act on now ([`TabViews::pick_shown`]), or
/// `None` when the browser has no live view. The caller holds the turn and
/// hands in its record, so a command that holds the turn already never takes
/// it twice (a std mutex is not reentrant).
fn shown_view<R: Runtime>(app: &AppHandle<R>, record: &TabViews, pane: &str) -> Option<Webview<R>> {
    let views = views_of(app, pane);
    let label = record.pick_shown(pane, &labels_of(&views))?;
    views.into_iter().find(|view| view.label() == label)
}

/// The view pane `pane`'s commands act on, for a command that does not hold
/// the turn: taken just long enough to read the record, and let go before the
/// caller asks WebKit anything.
fn shown_view_now<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, pane: &str) -> Option<Webview<R>> {
    let record = tabs.turn();
    shown_view(app, &record, pane)
}

#[cfg(target_os = "macos")]
static SITE_PERMISSIONS: std::sync::OnceLock<Result<(), &'static str>> = std::sync::OnceLock::new();

pub(crate) fn require_site_permissions() -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    return policy::permissions::may_open_site(SITE_PERMISSIONS.get());
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

#[cfg(target_os = "macos")]
fn development_origin(config: &tauri::Config) -> Option<policy::permissions::Origin<String>> {
    if !cfg!(debug_assertions) || !tauri::is_dev() {
        return None;
    }
    let url = config.build.dev_url.as_ref()?;
    Some((
        url.scheme().into(),
        url.host_str()?.into(),
        url.port().unwrap_or(0) as isize,
    ))
}

#[cfg(target_os = "macos")]
pub(crate) fn may_load_site<R: Runtime>(view: &Webview<R>, url: &tauri::Url) -> bool {
    // Frames can load in the main window and in detached SIMUX windows
    // without going through the tab builder.
    let Err(reason) = require_site_permissions() else {
        return true;
    };
    if policy::permissions::is_app_origin(
        (
            url.scheme(),
            url.host_str().unwrap_or(""),
            url.port().unwrap_or(0) as isize,
        ),
        development_origin(view.config()).as_ref(),
    ) {
        return true;
    }
    // Main hears tab refusals even when the frame lives on a second screen.
    failed(view.app_handle(), view.label(), None, reason);
    false
}

#[cfg(target_os = "macos")]
pub(crate) fn install_site_permissions<R: Runtime>(app: &AppHandle<R>) {
    fn record(result: Result<(), &'static str>) {
        if let Err(why) = result {
            eprintln!("dmux: webtab site permissions: {why}");
        }
        let _ = SITE_PERMISSIONS.set(result);
    }

    let Some(main) = app.get_webview(MAIN) else {
        record(Err("the main web view is missing"));
        return;
    };
    let development = development_origin(app.config());
    if let Err(why) = main.with_webview(move |platform| unsafe {
        // Tauri runs this on the main thread. Publish success only after the
        // live class answers with our method and the three retains are returned.
        let result = dmux_webtab::mac::ask_per_site(platform.inner(), development);
        dmux_webtab::mac::release_platform(
            platform.inner(),
            platform.controller(),
            platform.ns_window(),
        );
        record(result);
    }) {
        eprintln!("dmux: webtab could not reach the main web view: {why}");
        record(Err("the main web view could not be reached"));
    }
}

/// DMUX's own page origins, which no tab may load.
fn app_origins<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    let own = crate::assetguard::app_origin(app);
    if own == "tauri://localhost" {
        vec![own]
    } else {
        vec![own, "tauri://localhost".to_string()]
    }
}

fn emit<R: Runtime, S: Serialize + Clone>(app: &AppHandle<R>, pane: &str, event: &str, payload: S) {
    let holder = app.try_state::<WebTabs>().and_then(|tabs| tabs.away_in(pane));
    for target in event_targets(holder.as_deref()) {
        if target == MAIN {
            let _ = app.emit_to(MAIN, event, payload.clone());
        } else if let Err(e) = app.emit_to(target, event, payload.clone()) {
            eprintln!("dmux: webtab {event} for {pane} did not reach {target}: {e}");
        }
    }
}

/// The windows a page event goes to, each named once: the window the page is
/// away in, when it is away, and main always.
fn event_targets(holder: Option<&str>) -> Vec<&str> {
    match holder {
        Some(holder) if holder != MAIN => vec![holder, MAIN],
        _ => vec![MAIN],
    }
}

/// What a download did, for whoever tells the page. Shared by the browser tabs
/// and the main window (`weblink::build_main_window`), so both save a download
/// the same way: into the Downloads folder read at run time, under WebKit's
/// suggested name, never over a file already there.
pub enum DownloadReport {
    /// There is no Downloads folder on this Mac; the download is refused.
    NoFolder,
    /// The download began; `path` is where it is being written.
    Started { url: String, path: String },
    /// The download ended; `path` is where it was written, when known.
    Finished { url: String, path: Option<String>, success: bool },
}

/// Decide a WebKit download event (public WKWebView download route, which
/// Tauri wires) and report it. Returns whether the download may go on.
pub fn handle_download<R: Runtime>(
    app: &AppHandle<R>,
    event: DownloadEvent<'_>,
    report: impl Fn(DownloadReport),
) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            let dir = match app.path().download_dir() {
                Ok(dir) => dir,
                Err(_) => {
                    report(DownloadReport::NoFolder);
                    return false;
                }
            };
            let suggested = destination
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| policy::name_from_url(url.as_str()));
            let target = policy::download_target(&dir, &suggested, |p| p.symlink_metadata().is_ok());
            *destination = target.clone();
            crate::quarantine::started(url.as_str(), &target);
            report(DownloadReport::Started { url: url.to_string(), path: target.display().to_string() });
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            crate::quarantine::ended(url.as_str(), path.as_deref());
            report(DownloadReport::Finished {
                url: url.to_string(),
                path: path.map(|p| p.display().to_string()),
                success,
            });
            true
        }
        _ => true,
    }
}

/// Tell the page, in one sentence, that something asked of pane `pane`'s
/// browser could not be done: of its tab `tab`, or of the browser as a whole
/// when `tab` is `None` (its window, its move home).
fn failed<R: Runtime>(app: &AppHandle<R>, pane: &str, tab: Option<&str>, reason: impl Into<String>) {
    emit(
        app,
        pane,
        EVENT_FAILED,
        FailedPayload { pane: pane.to_string(), tab: tab.map(str::to_string), reason: reason.into() },
    );
}

fn rect(bounds: policy::Bounds) -> Rect {
    Rect {
        position: LogicalPosition::new(bounds.x, bounds.y).into(),
        size: LogicalSize::new(bounds.width, bounds.height).into(),
    }
}

/// The pane id inside a tab label, in either shape, read the one way
/// ([`dmux_webtab::pane_and_tab_of`]).
#[cfg(test)]
fn pane_of(label: &str) -> String {
    policy::pane_and_tab_of(label).map(|(pane, _)| pane).unwrap_or_else(|| label.to_string())
}

/// What WebKit says about the view. Called from the async commands only, off
/// the main thread: the read itself runs on the main thread and this waits for
/// it, bounded, which is exactly what must never happen ON the main thread.
fn read_state<R: Runtime>(tab: &Webview<R>) -> TabState {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = mpsc::channel();
        let asked = tab.with_webview(move |platform| {
            // SAFETY: tauri hands the live WKWebView to this closure on the
            // main thread, which is what the mac module asks for.
            let (back, forward, loading, url) = unsafe { dmux_webtab::mac::state(platform.inner()) };
            let _ = tx.send(TabState { url, loading, can_go_back: back, can_go_forward: forward });
            // SAFETY: last statement, once: gives back the retains tauri took
            // for this call, or the tab is never freed (see release_platform).
            unsafe {
                dmux_webtab::mac::release_platform(platform.inner(), platform.controller(), platform.ns_window());
            }
        });
        if asked.is_err() {
            return TabState::default();
        }
        rx.recv_timeout(Duration::from_secs(2)).unwrap_or_default()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tab, mpsc::channel::<()>, Duration::ZERO);
        TabState::default()
    }
}

/// The navigation rule, carried out for a page of pane `pane`'s tab `tab` (its
/// own view, or a pop up it opened): a web page loads; mail, phone and app links go to
/// DMUX's web link rule, which hands them to the Mac or says why it will not;
/// DMUX's own schemes and pages never load. Runs on the main thread.
fn may_go<R: Runtime>(app: &AppHandle<R>, pane: &str, tab: Option<&str>, origins: &[String], to: &str) -> bool {
    let own: Vec<&str> = origins.iter().map(String::as_str).collect();
    match policy::navigation(to, &own) {
        Navigation::Load => true,
        Navigation::HandOn => {
            hand_on(app, pane, tab, to.to_string());
            false
        }
        Navigation::Refuse => false,
    }
}

/// Hand `url` to DMUX's web link rule as a link pane `pane`'s tab `tab` asked
/// for, so a new tab can open beside the tab that asked.
fn hand_on<R: Runtime>(app: &AppHandle<R>, pane: &str, tab: Option<&str>, url: String) {
    emit(app, pane, EVENT_OPEN_LINK, OpenLink { url, from: pane.to_string(), from_tab: tab.map(str::to_string) });
}

/// A download of a page of pane `pane`'s tab `tab` (its own view, or a pop up
/// it opened), told to the pane's toolbar.
fn tell_download<R: Runtime>(app: &AppHandle<R>, pane: &str, tab: Option<&str>, report: DownloadReport) {
    let tab_id = tab.map(str::to_string);
    match report {
        DownloadReport::NoFolder => failed(app, pane, tab, "There is no Downloads folder to save that file in."),
        DownloadReport::Started { url, path } => emit(
            app,
            pane,
            EVENT_DOWNLOAD,
            DownloadPayload { pane: pane.to_string(), tab: tab_id, url, state: "started", path: Some(path) },
        ),
        DownloadReport::Finished { url, path, success } => emit(
            app,
            pane,
            EVENT_DOWNLOAD,
            DownloadPayload {
                pane: pane.to_string(),
                tab: tab_id,
                url,
                state: if success { "finished" } else { "failed" },
                path,
            },
        ),
    }
}

/// Each pop up's number in its label, new for every pop up of this run.
static POPUP_SEQ: AtomicU64 = AtomicU64::new(1);

/// A popup and the browser page that opened it.
struct Popup {
    label: String,
    pane: String,
    opener: String,
    ns_window: usize,
}

/// The pop ups that are open. Held only for a read or a write, never across
/// a build or a close.
static POPUPS: Mutex<Vec<Popup>> = Mutex::new(Vec::new());

fn popups() -> MutexGuard<'static, Vec<Popup>> {
    POPUPS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The window that holds tab `tab_label` now (main, or the window it is away
/// in) and the visible part of the screen that window is on, both in logical
/// points, read at run time. `None` when any of it cannot be read.
fn holder_frame<R: Runtime>(app: &AppHandle<R>, tab_label: &str) -> Option<(policy::Bounds, policy::Bounds)> {
    let window = app.get_webview(tab_label)?.window();
    let scale = window.scale_factor().ok()?;
    let at = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.outer_size().ok()?.to_logical::<f64>(scale);
    let monitor = window.current_monitor().ok()??;
    let screen_scale = monitor.scale_factor();
    let area = monitor.work_area();
    let corner = area.position.to_logical::<f64>(screen_scale);
    let room = area.size.to_logical::<f64>(screen_scale);
    Some((
        policy::Bounds { x: at.x, y: at.y, width: size.width, height: size.height },
        policy::Bounds { x: corner.x, y: corner.y, width: room.width, height: room.height },
    ))
}

fn popup_title(url: &str, fallback: &str) -> String {
    policy::web_origin(url)
        .and_then(|origin| origin.split_once("://").map(|(_, host)| host.to_string()))
        .unwrap_or_else(|| fallback.to_string())
}

/// Open the pop up the page of view `opener`, a tab of pane `pane`, asked for,
/// at `size`, centred on `holder` inside `screen`. Called on the main thread inside WebKit's own
/// request; the window it answers is handed back to WebKit, which loads the
/// request into it. Built at `about:blank`: WebKit loads the page itself, and
/// building at the page's address would fetch a one time sign in address
/// twice. No data store is named: the opener's configuration carries its
/// store, and wry keeps it. Off the Mac it refuses, and the request is a tab.
#[allow(clippy::too_many_arguments)]
fn open_popup<R: Runtime>(
    app: &AppHandle<R>,
    pane: &str,
    opener: &str,
    url: &str,
    size: policy::Size,
    holder: policy::Bounds,
    screen: policy::Bounds,
    features: &tauri::webview::NewWindowFeatures,
) -> Result<tauri::WebviewWindow<R>, String> {
    if !cfg!(target_os = "macos") {
        return Err("pop up windows are built for the Mac".to_string());
    }
    require_site_permissions()?;
    let n = POPUP_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = policy::popup_label_for(pane, n).ok_or_else(|| format!("{pane} is not a pane DMUX made"))?;
    let (x, y) = policy::popup_place(size, holder, screen);
    let blank: tauri::Url = "about:blank".parse().map_err(|e| format!("the blank page does not read: {e}"))?;
    let origins = app_origins(app);

    let tab = tab_of(opener);
    let nav_app = app.clone();
    let nav_pane = pane.to_string();
    let nav_tab = tab.clone();
    let dl_app = app.clone();
    let dl_pane = pane.to_string();
    let dl_tab = tab;
    let first_title = popup_title(url, "Sign in");

    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .title(&first_title)
        .inner_size(size.width, size.height)
        .position(x, y)
        .resizable(true)
        .always_on_top(false)
        .focused(true)
        .devtools(false)
        // As a tab: WebKit's own drag and drop, and a stray file drop is refused by the navigation rule.
        .disable_drag_drop_handler()
        .on_navigation(move |to| may_go(&nav_app, &nav_pane, nav_tab.as_deref(), &origins, to.as_str()))
        // No pop up from a pop up.
        .on_new_window(|_to, _features| NewWindowResponse::Deny)
        .on_page_load(|view, payload| {
            // As a tab: the page opens at the zoom its site was left at this run (the basics batch).
            site_zoom(view.as_ref(), payload.url().as_str());
            if policy::web_origin(payload.url().as_str()).is_some() {
                let title = popup_title(payload.url().as_str(), "Sign in");
                if let Err(e) = view.set_title(&title) {
                    eprintln!("dmux: webtab pop up {} kept its title: {e}", view.label());
                }
            }
        })
        .on_download(move |_view, event| {
            handle_download(&dl_app, event, |report| tell_download(&dl_app, &dl_pane, dl_tab.as_deref(), report))
        });
    let builder = match test_user_agent() {
        Some(agent) => builder.user_agent(&agent),
        None => builder,
    };

    #[cfg(target_os = "macos")]
    let builder = {
        let config = features.opener().target_configuration.clone();
        dmux_webtab::mac::give_popup_own_controller(&config)?;
        builder.with_webview_configuration(config)
    };

    let window = builder.build().map_err(|e| format!("WebKit could not open the pop up: {e}"))?;

    #[cfg(target_os = "macos")]
    let ns_window = match window.ns_window() {
        Ok(ns) => ns as usize,
        Err(e) => {
            let _ = window.destroy();
            return Err(format!("the pop up window was not made: {e}"));
        }
    };
    #[cfg(not(target_os = "macos"))]
    let ns_window = 0;
    popups().push(Popup { label: label.clone(), pane: pane.to_string(), opener: opener.to_string(), ns_window });
    hear_page_close(app, features, &label);
    let gone = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            popups().retain(|popup| popup.label != gone);
        }
    });
    Ok(window)
}

/// Teach WebKit's close of a page to reach SIMUX (`dmux_webtab::mac::hear_page_close`),
/// through the opener's own view. On the main thread, inside WebKit's request.
fn hear_page_close<R: Runtime>(app: &AppHandle<R>, features: &tauri::webview::NewWindowFeatures, label: &str) {
    #[cfg(target_os = "macos")]
    {
        let opener = &*features.opener().webview as *const _ as *mut std::ffi::c_void;
        let heard = app.clone();
        // SAFETY: the opener's live WKWebView, which WebKit is asking for a new window on the main thread.
        let taught =
            unsafe { dmux_webtab::mac::hear_page_close(opener, move |ns_window| page_closed(&heard, ns_window)) };
        if !taught {
            eprintln!("dmux: webtab pop up {label}: its page cannot close it; his close key still does");
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, features, label, page_closed::<R>);
    }
}

/// A page called `window.close()` and WebKit let it close: when its window is
/// one of the pop ups, that pop up closes. Any other window (a tab's, SIMUX's
/// own) is left exactly as it was. Called on the main thread inside WebKit's
/// own call, so the close itself is asked from another thread.
fn page_closed<R: Runtime>(app: &AppHandle<R>, ns_window: usize) {
    if ns_window == 0 {
        return;
    }
    let Some(label) = popups().iter().find(|popup| popup.ns_window == ns_window).map(|popup| popup.label.clone()) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || close_popup(&app, &label));
}

fn site_zoom<R: Runtime>(view: &Webview<R>, url: &str) {
    #[cfg(target_os = "macos")]
    {
        let url = url.to_string();
        let _ = view.with_webview(move |platform| {
            let page = platform.inner();
            // SAFETY: this view's own live WKWebView, on the main thread.
            unsafe { dmux_webtab::mac::apply_site_zoom(page, &url) };
            // SAFETY: last statement, once; see `release_platform`.
            unsafe {
                dmux_webtab::mac::release_platform(page, platform.controller(), platform.ns_window());
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (view, url);
    }
}

/// Close pop up `label`, if it is still open. Found as a window.
fn close_popup<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(window) = app.get_window(label) {
        if let Err(e) = window.close() {
            eprintln!("dmux: webtab pop up {label} did not close: {e}");
        }
    }
}

/// Close every pop up a page of pane `pane`'s browser opened, from any of its
/// tabs: the whole browser is closing, or its window went with its views.
/// Never on the main thread (the close commands run off it).
fn close_popups_of<R: Runtime>(app: &AppHandle<R>, pane: &str) {
    close_popups_where(app, |popup| popup.pane == pane);
}

/// Close every pop up the page of view `opener` opened: that one tab is
/// closing or going to sleep, and its pop ups go with it (a sign in left open
/// would post its answer to a page that is no longer there). The pane's other
/// tabs keep theirs. Never on the main thread.
fn close_popups_of_view<R: Runtime>(app: &AppHandle<R>, opener: &str) {
    close_popups_where(app, |popup| popup.opener == opener);
}

/// Close every open pop up `which` names. The list is read and let go before
/// any close, which waits on the main thread.
fn close_popups_where<R: Runtime>(app: &AppHandle<R>, which: impl Fn(&Popup) -> bool) {
    let labels: Vec<String> = popups().iter().filter(|&popup| which(popup)).map(|popup| popup.label.clone()).collect();
    for label in labels {
        close_popup(app, &label);
    }
}

/// Build view `label` for pane `pane` at `url`, in `bounds`, as a child of
/// `parent` (the window that holds the browser: see `may_make`), in the WebKit
/// data store `store`. Every callback reads its tab from `label` (or from the
/// view it is handed, which carries the same label), so each tab's events are
/// its own.
#[allow(clippy::too_many_arguments)]
fn create<R: Runtime>(
    app: &AppHandle<R>,
    parent: &Window<R>,
    private: bool,
    pane: &str,
    label: &str,
    url: &str,
    bounds: policy::Bounds,
    store: [u8; 16],
) -> Result<(), String> {
    require_site_permissions()?;
    let origins = app_origins(app);
    let own: Vec<&str> = origins.iter().map(String::as_str).collect();
    if policy::web_origin(url).is_none() || policy::navigation(url, &own) != Navigation::Load {
        return Err("a browser tab opens web pages, and this address is not one".to_string());
    }
    let address: tauri::Url = url.parse().map_err(|e| format!("that address does not read: {e}"))?;

    let tab = tab_of(label);
    let nav_app = app.clone();
    let nav_pane = pane.to_string();
    let nav_tab = tab.clone();
    let nav_origins = origins.clone();
    let win_app = app.clone();
    let win_pane = pane.to_string();
    let win_label = label.to_string();
    let win_tab = tab;
    let win_origins = origins.clone();
    let page_app = app.clone();
    let page_pane = pane.to_string();
    let title_app = app.clone();
    let title_pane = pane.to_string();
    let dl_app = app.clone();
    let dl_pane = pane.to_string();

    let builder = WebviewBuilder::new(label, WebviewUrl::External(address))
        .data_store_identifier(store)
        .incognito(private)
        .devtools(false)

        .disable_drag_drop_handler()
        .on_navigation(move |to| may_go(&nav_app, &nav_pane, nav_tab.as_deref(), &nav_origins, to.as_str()))

        .on_new_window(move |to, features| {
            let own: Vec<&str> = win_origins.iter().map(String::as_str).collect();
            let asked = features.size();
            // The screen is read only for a sized request: the window that holds this tab now, and its screen.
            let frame = asked.and_then(|_| holder_frame(&win_app, &win_label));
            let answer = policy::new_window_sized(
                to.as_str(),
                &own,
                asked.map(|size| size.width),
                asked.map(|size| size.height),
                frame.map(|(_, screen)| policy::Size { width: screen.width, height: screen.height }),

                policy::POPUPS_PROVED,
            );
            match answer {
                NewWindow::Popup { url, width, height } => {
                    let size = policy::Size { width, height };
                    let opened =
                        frame.ok_or_else(|| "the screen could not be read".to_string()).and_then(|(holder, screen)| {
                            open_popup(&win_app, &win_pane, &win_label, &url, size, holder, screen, &features)
                        });
                    match opened {
                        Ok(window) => return NewWindowResponse::Create { window },
                        Err(why) => {
                            eprintln!("dmux: webtab pop up for {win_pane} opens as a tab instead: {why}");
                            hand_on(&win_app, &win_pane, win_tab.as_deref(), url);
                        }
                    }
                }
                NewWindow::HandOn(url) => hand_on(&win_app, &win_pane, win_tab.as_deref(), url),
                NewWindow::Refuse => {}
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |view, payload| {

            site_zoom(&view, payload.url().as_str());
            emit(
                &page_app,
                &page_pane,
                EVENT_PAGE,
                PagePayload {
                    pane: page_pane.clone(),
                    tab: tab_of(view.label()),
                    url: payload.url().to_string(),
                    loading: matches!(payload.event(), PageLoadEvent::Started),
                },
            );
        })
        .on_document_title_changed(move |view, title| {
            emit(
                &title_app,
                &title_pane,
                EVENT_TITLE,
                TitlePayload { pane: title_pane.clone(), tab: tab_of(view.label()), title },
            );
        })
        .on_download(move |view, event| {
            let tab = tab_of(view.label());
            handle_download(&dl_app, event, |report| tell_download(&dl_app, &dl_pane, tab.as_deref(), report))
        });
    let builder = match test_user_agent() {
        Some(agent) => builder.user_agent(&agent),
        None => builder,
    };

    parent
        .add_child(builder, LogicalPosition::new(bounds.x, bounds.y), LogicalSize::new(bounds.width, bounds.height))
        .map_err(|e| format!("WebKit could not open the tab: {e}"))?;
    Ok(())
}

/// Show the selected tab and report whether it needed a new native view.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn webtab_show<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    tab: Option<String>,
    url: String,
    rect: PaneRect,
    project: Option<String>,
) -> Result<ShowAnswer, String> {
    let mut turn = tabs.turn();
    let away = may_drive(&webview, &tabs, &pane)?;
    let label = view_label(&pane, tab.as_deref())?;
    let choice = policy::store_choice(project.as_deref(), policy::PROJECT_STORES_PROVED, per_project_stores())
        .map_err(|_| "that project's name cannot make a browser store, so its tab was not opened".to_string())?;
    let answer = ShowAnswer {
        shared_store: choice.shared.is_some(),
        shared_reason: choice.shared.map(policy::SharedReason::as_str),
        made: false,
    };
    if away.is_some() && is_main(&webview) {
        return Ok(answer);
    }
    let existing = app.get_webview(&label);
    let Some(bounds) = policy::bounds(rect.x, rect.y, rect.width, rect.height) else {
        for view in views_of(&app, &pane) {
            view.hide().map_err(|e| e.to_string())?;
        }
        return Ok(answer);
    };
    let made = match existing {
        Some(view) => {
            view.set_bounds(self::rect(bounds)).map_err(|e| e.to_string())?;
            view.show().map_err(|e| e.to_string())?;

            if tabs.holds().release(&label) {
                media(&view, false);
            }
            false
        }
        None if may_make(webview.label(), &pane, away.as_deref()) => {
            // The window that holds the browser: main at home, its own window while it is away.
            let holder = away.as_deref().unwrap_or(MAIN);
            let parent = app
                .get_window(holder)
                .ok_or_else(|| "the window that holds this browser is gone, so its tab was not opened".to_string())?;
            // A new view under a name a closed one had starts with nothing held.
            tabs.holds().forget(&label);
            create(&app, &parent, tabs.private, &pane, &label, &url, bounds, choice.store)?;
            true
        }
        None => return Err("that page is not open, and a page is made only in the window that holds it".to_string()),
    };
    let before = turn.mark_shown(&label);
    if made || before.as_deref() != Some(label.as_str()) {
        put_others_away(&app, &tabs, &pane, &label);
    }
    if made {
        if let Some(keep) = tab.as_deref() {
            sleep_beyond_cap(&app, &tabs, &mut turn, &pane, keep);
        }
    }
    Ok(ShowAnswer { made, ..answer })
}

/// Hide the other native views before presenting the selected tab.
fn put_others_away<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, pane: &str, shown: &str) {
    for view in views_of(app, pane) {
        if view.label() == shown {
            continue;
        }
        if let Err(e) = view.hide() {
            eprintln!("dmux: webtab {} stayed on screen behind {shown}: {e}", view.label());
        }
        if tabs.holds().hold(view.label()) {
            media(&view, true);
        }
    }
}

/// Release inactive native views after the live view limit is reached.
fn sleep_beyond_cap<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, record: &mut TabViews, pane: &str, keep: &str) {
    let views = views_of(app, pane);
    let live = record.sleep_inputs(pane, &labels_of(&views));
    let sleepers = policy::views_to_sleep(&live, policy::LIVE_VIEW_CAP, keep);
    let mut slept = Vec::new();
    for tab in sleepers {
        let Some(view) = views.iter().find(|view| tab_of(view.label()).as_deref() == Some(tab.as_str())) else {
            continue;
        };
        if let Err(e) = destroy(app, tabs, record, view) {
            eprintln!("dmux: webtab {pane}: tab {tab} was ended but its view did not close: {e}");
        }
        slept.push(tab);
    }
    if !slept.is_empty() {
        emit(app, pane, EVENT_SLEPT, SleptPayload { pane: pane.to_string(), tabs: slept });
    }
}

fn destroy<R: Runtime>(
    app: &AppHandle<R>,
    tabs: &WebTabs,
    record: &mut TabViews,
    view: &Webview<R>,
) -> Result<(), String> {
    let label = view.label().to_string();
    tabs.holds().forget(&label);
    record.forget(&label);
    media(view, true);
    if let Ok(blank) = "about:blank".parse::<tauri::Url>() {
        let _ = view.navigate(blank);
    }
    let closed = view.close().map_err(|e| e.to_string());
    close_popups_of_view(app, &label);
    closed
}

/// Hide the native view while retaining the tab.
#[tauri::command]
pub async fn webtab_hide<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    quiet: Option<bool>,
) -> Result<(), String> {
    let _turn = tabs.turn();
    let away = may_drive(&webview, &tabs, &pane)?;
    if away.is_some() && is_main(&webview) {
        return Ok(());
    }
    label_of(&pane)?;
    let mut hidden = Ok(());
    for view in views_of(&app, &pane) {
        if let Err(e) = view.hide() {
            if hidden.is_ok() {
                hidden = Err(e.to_string());
            }
        }
        if quiet == Some(true) && tabs.holds().hold(view.label()) {
            media(&view, true);
        }
    }
    hidden
}

/// Close tab `tab` of pane `pane`'s browser for good, wherever it is: its view
/// is put down (`destroy`) and the pop ups it opened close. The browser stays,
/// away or home, with its other tabs. With no `tab` the whole browser closes:
/// every view of it, in either label shape, every pop up any of them opened,
/// and its away record, so a page that was away is away no more.
#[tauri::command]
pub async fn webtab_close<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    tab: Option<String>,
) -> Result<(), String> {
    let mut turn = tabs.turn();
    may_drive(&webview, &tabs, &pane)?;
    if let Some(tab) = tab.as_deref() {
        let label = view_label(&pane, Some(tab))?;
        tabs.holds().forget(&label);
        turn.forget(&label);
        return match app.get_webview(&label) {
            Some(view) => destroy(&app, &tabs, &mut turn, &view),
            None => {
                close_popups_of_view(&app, &label);
                Ok(())
            }
        };
    }
    label_of(&pane)?;
    let mut closed = Ok(());
    for view in views_of(&app, &pane) {
        if let Err(e) = destroy(&app, &tabs, &mut turn, &view) {
            if closed.is_ok() {
                closed = Err(e);
            }
        }
    }
    turn.forget_pane(&pane);
    tabs.clear_away(&pane);
    close_popups_of(&app, &pane);
    closed
}

/// Transfer the browser to a separate window.
#[tauri::command]
pub async fn webtab_move_out<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
) -> Result<(), String> {
    // Main only: the rule with no away record says yes to main and to no one else.
    if !policy::may_drive(webview.label(), &pane, None) {
        return Err("only SIMUX's main window can move a page into its own window".to_string());
    }
    label_of(&pane)?;
    let holder = policy::window_label_for(&pane).ok_or_else(|| format!("{pane} is not a pane DMUX made"))?;
    let _turn = tabs.turn();
    if tabs.away_in(&pane).is_some() {
        return Err("that page is already open in its own window".to_string());
    }
    let views = views_of(&app, &pane);
    if views.is_empty() {
        return Err("that browser tab is not open".to_string());
    }
    let window = app
        .get_window(&holder)
        .ok_or_else(|| "the window for this page is not open, so the page stays where it is".to_string())?;
    for (at, tab) in views.iter().enumerate() {
        let moved =
            tab.hide().map_err(|e| format!("the page could not be put away before it moved: {e}")).and_then(|()| {
                tab.reparent(&window).map_err(|e| format!("the page could not move into its own window: {e}"))
            });
        if let Err(why) = moved {
            undo_move_out(&app, &views[..=at]);
            return Err(why);
        }
    }
    tabs.set_away(&pane, &holder);
    let mut hidden = Ok(());
    for tab in &views {
        if let Err(e) = tab.hide() {
            if hidden.is_ok() {
                hidden = Err(format!("the page moved, but could not be hidden in its window: {e}"));
            }
        }
    }
    hidden
}

/// A move out that could not take every view puts back the ones it touched:
/// each into main, hidden. Moving a view into the window it is already in is
/// harmless (wry adds it to the same content view again). What still fails is
/// written to the log; the answer to the page is the first failure of the move.
fn undo_move_out<R: Runtime>(app: &AppHandle<R>, touched: &[Webview<R>]) {
    let Some(main) = app.get_window(MAIN) else {
        eprintln!("dmux: webtab move out undone with no main window to come back to");
        return;
    };
    for tab in touched {
        if let Err(e) = tab.reparent(&main) {
            eprintln!("dmux: webtab {} could not come back after a failed move: {e}", tab.label());
        }
        if let Err(e) = tab.hide() {
            eprintln!("dmux: webtab {} came back after a failed move, but shows: {e}", tab.label());
        }
    }
}

/// MOVE PANE `pane`'s BROWSER BACK into main, every view of it, hidden, and
/// clear the record: main's stage then shows its tab at its rectangle through
/// its usual show. Asked by main or by the window that holds the page. A page
/// that is not away is already home: Ok, and nothing is done (from main; that
/// window, holding nothing, is refused by the rule like any other).
#[tauri::command]
pub async fn webtab_move_back<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
) -> Result<(), String> {
    let _turn = tabs.turn();
    let away = may_drive(&webview, &tabs, &pane)?;
    if away.is_none() {
        return Ok(());
    }
    bring_back(&app, &tabs, &pane)
}

/// Return a detached browser to its main window.
fn bring_back<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, pane: &str) -> Result<(), String> {
    label_of(pane)?;
    let views = views_of(app, pane);
    if views.is_empty() {
        came_home(app, tabs, pane);
        return Ok(());
    }
    let main = app.get_window(MAIN).ok_or_else(|| "SIMUX's main window is gone".to_string())?;
    let mut stuck = None;
    for tab in &views {
        let moved =
            tab.hide().map_err(|e| format!("the page could not be put away before it came back: {e}")).and_then(|()| {
                tab.reparent(&main).map_err(|e| format!("the page could not come back to SIMUX's main window: {e}"))
            });
        if let Err(why) = moved {
            if stuck.is_none() {
                stuck = Some(why);
            }
        }
    }
    if let Some(why) = stuck {
        return Err(why);
    }
    came_home(app, tabs, pane);
    let mut hidden = Ok(());
    for tab in &views {
        if let Err(e) = tab.hide() {
            if hidden.is_ok() {
                hidden = Err(format!("the page came back, but could not be hidden: {e}"));
            }
        }
    }
    hidden
}

fn came_home<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, pane: &str) {
    tabs.clear_away(pane);
    emit(app, pane, EVENT_HOME, HomePayload { pane: pane.to_string() });
}

/// A PAGE'S OWN WINDOW CLOSING (app.rs's window event hook calls this for every
/// window). A close asked of a window that holds a browser is held, every view
/// of it is moved back into main, hidden, and only then is the window closed
/// again, which now holds nothing and closes. A browser that cannot come back
/// whole keeps its window open (closing it would take main's pages with it)
/// and main is told why in a sentence; the next close tries again. A window
/// destroyed without a close asked took its views with it: the record forgets
/// them and main is told.
pub fn window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {

    if window.label() == MAIN && matches!(event, WindowEvent::Destroyed) {
        let labels: Vec<String> = popups().iter().map(|popup| popup.label.clone()).collect();
        if !labels.is_empty() {
            let app = window.app_handle().clone();
            std::thread::spawn(move || {
                for label in labels {
                    close_popup(&app, &label);
                }
            });
        }
    }
    if !policy::is_window_label(window.label()) {
        return;
    }
    let app = window.app_handle();
    let Some(pane) = app.try_state::<WebTabs>().and_then(|tabs| tabs.pane_in(window.label())) else {
        return;
    };
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let app = app.clone();
            let holder = window.label().to_string();
            // Off the main thread, which this hook runs on: the move waits on it.
            std::thread::spawn(move || {
                let tabs = app.state::<WebTabs>();
                let back = {
                    let _turn = tabs.turn();
                    bring_back(&app, &tabs, &pane)
                };
                match back {
                    Ok(()) => {
                        // Closed again: it holds nothing now, so this hook lets it go.
                        if let Some(window) = app.get_window(&holder) {
                            if let Err(e) = window.close() {
                                let why = format!("The page came back, but its window did not close: {e}");
                                failed(&app, &pane, None, why);
                            }
                        }
                    }
                    Err(why) => failed(&app, &pane, None, format!("The page stays in its own window: {why}")),
                }
            });
        }
        WindowEvent::Destroyed => {
            if let Some(tabs) = app.try_state::<WebTabs>() {
                came_home(app, &tabs, &pane);
            }
            failed(app, &pane, None, "The window that held this page closed before the page could come back.");
            // The views went with their window, so their pop ups go too, and the shown record forgets them;
            // both off this main thread hook, since the turn is never taken on the main thread.
            let (gone_app, gone_pane) = (app.clone(), pane.clone());
            std::thread::spawn(move || {
                close_popups_of(&gone_app, &gone_pane);
                if let Some(tabs) = gone_app.try_state::<WebTabs>() {
                    tabs.turn().forget_pane(&gone_pane);
                }
            });
        }
        _ => {}
    }
}

/// Check the navigation policy before loading the requested URL.
#[tauri::command]
pub async fn webtab_navigate<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    url: String,
) -> Result<(), String> {
    let turn = tabs.turn();
    may_drive(&webview, &tabs, &pane)?;
    label_of(&pane)?;
    let tab = shown_view(&app, &turn, &pane).ok_or_else(|| "that browser tab is not open".to_string())?;
    let origins = app_origins(&app);
    let own: Vec<&str> = origins.iter().map(String::as_str).collect();
    if policy::web_origin(&url).is_none() || policy::navigation(&url, &own) != Navigation::Load {
        return Err("a browser tab opens web pages, and this address is not one".to_string());
    }
    let address: tauri::Url = url.parse().map_err(|e| format!("that address does not read: {e}"))?;
    tab.navigate(address).map_err(|e| e.to_string())
}

/// The toolbar's acts on pane `pane`'s shown tab: `back`, `forward`, `reload`
/// or `stop`.
#[tauri::command]
pub async fn webtab_act<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    act: String,
) -> Result<TabState, String> {
    let tab = {
        let turn = tabs.turn();
        may_drive(&webview, &tabs, &pane)?;
        label_of(&pane)?;
        let tab = shown_view(&app, &turn, &pane).ok_or_else(|| "that browser tab is not open".to_string())?;
        match act.as_str() {
            "reload" => tab.reload().map_err(|e| e.to_string())?,
            "back" | "forward" | "stop" => history(&tab, &act)?,
            other => return Err(format!("a browser tab has no act called {other}")),
        }
        tab
    };
    // The read waits on the main thread for up to two seconds, so the turn is not held across it.
    Ok(read_state(&tab))
}

/// What pane `pane`'s shown tab can do now, for its toolbar.
#[tauri::command]
pub async fn webtab_state<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
) -> Result<TabState, String> {
    may_drive(&webview, &tabs, &pane)?;
    label_of(&pane)?;
    match shown_view_now(&app, &tabs, &pane) {
        Some(tab) => Ok(read_state(&tab)),
        None => Ok(TabState::default()),
    }
}

/// What the reach probe found for an address, in the words the page reads:
/// `kind` is one of `name`, `slow`, `refused`, `unreachable`, `timeout`, `connected` or
/// `bad`, and `host` and `port` are what was asked about (an empty host and
/// port 0 for `bad`).
#[derive(Serialize)]
pub struct Reach {
    kind: &'static str,
    host: String,
    port: u16,
}

/// Probe the URL from an app-owned view and report the host, port and reachability.
#[tauri::command]
pub async fn webtab_reach<R: Runtime>(webview: Webview<R>, url: String) -> Result<Reach, String> {
    if !policy::may_drive(webview.label(), "", None) {
        return Err(REFUSED.to_string());
    }
    let found = tauri::async_runtime::spawn_blocking(move || policy::reach::probe(&url))
        .await
        .map_err(|e| format!("the reach probe stopped: {e}"))?;
    Ok(Reach { kind: found.kind.as_str(), host: found.host, port: found.port })
}

/// How long the still picture may take before the flip goes on without it.
const STILL_DEADLINE: Duration = Duration::from_millis(250);

/// A still picture of pane `pane`'s shown page, as JPEG bytes in a binary answer, for
/// the card flip only: while the card turns, the page's place shows this
/// picture and the live view returns when the card lands. A tab that is
/// hidden, missing or still loading answers an error, never a blank picture,
/// and so does a picture that takes longer than 250 ms. The bytes are never
/// written to disk or logged (a log line may carry the time taken and the byte
/// count, nothing else) and go to no one but the page that asked: main's, or,
/// while the page is away, the window that holds it.
#[tauri::command]
pub async fn webtab_still<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
) -> Result<tauri::ipc::Response, String> {
    may_drive(&webview, &tabs, &pane)?;
    label_of(&pane)?;
    let tab = shown_view_now(&app, &tabs, &pane).ok_or_else(|| "that browser tab is not open".to_string())?;
    still(&tab).map(tauri::ipc::Response::new)
}

/// How long a find may take before the row says nothing was found.
const FIND_DEADLINE: Duration = Duration::from_secs(2);

/// Search the active page through the native webview.
#[tauri::command]
pub async fn webtab_find<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
    text: String,
    backwards: bool,
) -> Result<bool, String> {
    may_drive(&webview, &tabs, &pane)?;
    label_of(&pane)?;
    let tab = shown_view_now(&app, &tabs, &pane).ok_or_else(|| "that browser tab is not open".to_string())?;
    if policy::find_text(&text).is_none() {
        return Ok(false);
    }
    find(&tab, text, backwards)
}

/// Ask WebKit to find and wait for its answer, bounded. Like `still`, the
/// asking runs on the main thread and the waiting happens here, off it.
fn find<R: Runtime>(tab: &Webview<R>, text: String, backwards: bool) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = mpsc::channel::<Result<bool, String>>();
        tab.with_webview(move |platform| {
            let failed_tx = tx.clone();
            // SAFETY: tauri hands the live WKWebView to this closure on the
            // main thread, which is what the mac module asks for. The callback
            // owns only the sender, so it holds nothing of the view.
            let asked = unsafe {
                dmux_webtab::mac::find(platform.inner(), &text, backwards, move |found| {
                    let _ = tx.send(Ok(found));
                })
            };
            if let Err(reason) = asked {
                let _ = failed_tx.send(Err(reason));
            }
            // SAFETY: last statement, once; see `release_platform`.
            unsafe {
                dmux_webtab::mac::release_platform(platform.inner(), platform.controller(), platform.ns_window());
            }
        })
        .map_err(|e| e.to_string())?;
        rx.recv_timeout(FIND_DEADLINE).map_err(|_| "the find did not answer in time".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tab, text, backwards, FIND_DEADLINE);
        Err("find in page is built for the Mac".to_string())
    }
}

#[tauri::command]
pub async fn webtab_focus<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tabs: State<'_, WebTabs>,
    pane: String,
) -> Result<(), String> {
    may_drive(&webview, &tabs, &pane)?;
    label_of(&pane)?;
    let tab = shown_view_now(&app, &tabs, &pane).ok_or_else(|| "that browser tab is not open".to_string())?;
    tab.set_focus().map_err(|e| e.to_string())
}

/// Ask WebKit for the picture and wait for it, bounded. Like `read_state`, the
/// asking runs on the main thread and the waiting happens here, off it.
fn still<R: Runtime>(tab: &Webview<R>) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "macos")]
    {
        let started = std::time::Instant::now();
        let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
        tab.with_webview(move |platform| {
            let failed_tx = tx.clone();
            // SAFETY: tauri hands the live WKWebView to this closure on the
            // main thread, which is what the mac module asks for. The callback
            // owns only the sender, so it holds nothing of the view.
            let asked = unsafe {
                dmux_webtab::mac::snapshot_jpeg(platform.inner(), move |answer| {
                    let _ = tx.send(answer);
                })
            };
            if let Err(reason) = asked {
                let _ = failed_tx.send(Err(reason));
            }
            // SAFETY: last statement, once; see `release_platform`.
            unsafe {
                dmux_webtab::mac::release_platform(platform.inner(), platform.controller(), platform.ns_window());
            }
        })
        .map_err(|e| e.to_string())?;
        let bytes = rx
            .recv_timeout(STILL_DEADLINE)
            .map_err(|_| "the picture was not ready in time".to_string())??;
        eprintln!("dmux: webtab still: {} bytes in {} ms", bytes.len(), started.elapsed().as_millis());
        Ok(bytes)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tab, STILL_DEADLINE);
        Err("not on this machine".to_string())
    }
}

fn media<R: Runtime>(tab: &Webview<R>, hold: bool) {
    #[cfg(target_os = "macos")]
    {
        let _ = tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: the live WKWebView, on the main thread; see `read_state`.
            unsafe {
                if hold {
                    dmux_webtab::mac::quiet(view);
                } else {
                    dmux_webtab::mac::wake(view);
                }
            }
            // SAFETY: last statement, once; see `read_state`.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tab, hold);
    }
}

fn history<R: Runtime>(tab: &Webview<R>, act: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let act = act.to_string();
        tab.with_webview(move |platform| {
            let view = platform.inner();
            // SAFETY: the live WKWebView, on the main thread; see `read_state`.
            unsafe {
                match act.as_str() {
                    "back" => {
                        dmux_webtab::mac::go_back(view);
                    }
                    "forward" => {
                        dmux_webtab::mac::go_forward(view);
                    }
                    _ => dmux_webtab::mac::stop(view),
                }
            }
            // SAFETY: last statement, once; see `read_state`.
            unsafe {
                dmux_webtab::mac::release_platform(view, platform.controller(), platform.ns_window());
            }
        })
        .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tab, act);
        Err("back, forward and stop are built for the Mac".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The events are strings held in two languages; the page must name the
    /// same ones, the guard `shutdown` and `weblink` keep for theirs.
    #[test]
    fn the_page_names_the_same_events() {
        let page = include_str!("../../src/lib/webTab.ts");
        for (name, value) in [
            ("EVENT_PAGE", EVENT_PAGE),
            ("EVENT_TITLE", EVENT_TITLE),
            ("EVENT_DOWNLOAD", EVENT_DOWNLOAD),
            ("EVENT_FAILED", EVENT_FAILED),
            ("EVENT_HOME", EVENT_HOME),
            ("EVENT_SLEPT", EVENT_SLEPT),
        ] {
            assert!(
                page.contains(&format!("{name} = '{value}'")),
                "src/lib/webTab.ts no longer exports {name} = '{value}'"
            );
        }
    }

    /// ONE EMISSION PER WINDOW: a page at home goes to main alone, a page away
    /// goes to its window and to main, and no window is ever named twice.
    #[test]
    fn a_page_event_names_each_window_once() {
        assert_eq!(event_targets(None), vec![MAIN]);
        assert_eq!(event_targets(Some("webwin-browser-1")), vec!["webwin-browser-1", MAIN]);
        assert_eq!(event_targets(Some(MAIN)), vec![MAIN]);
        for holder in [None, Some("webwin-browser-1"), Some(MAIN)] {
            let targets = event_targets(holder);
            let mut unique = targets.clone();
            unique.sort_unstable();
            unique.dedup();
            assert_eq!(unique.len(), targets.len(), "{holder:?} names a window twice: {targets:?}");
        }
        let me = include_str!("webtab.rs");
        let body = &me[me.find("fn emit<").expect("emit")..me.find("fn event_targets(").expect("event_targets")];
        assert_eq!(body.matches(".emit_to(").count(), 2, "emit sends only inside its one loop over event_targets");
        assert!(body.contains("for target in event_targets(holder.as_deref())"));
        assert!(!body.contains(".emit("), "an emit to every window would reach every listener");
    }

    /// AND EACH WINDOW LISTENS FOR ITS OWN: an untargeted listen is `Any`, which
    /// hears every window's copy, so every listen for a page event names this
    /// window's label.
    #[test]
    fn the_pages_listeners_name_their_own_window() {
        let page = include_str!("../../src/lib/webTab.ts");
        let arm = &page[page.find("export async function armWebTabs").expect("armWebTabs")..];
        let arm = &arm[..arm.find("A PICTURE OF THE WINDOW NEVER CARRIES A PAGE").expect("the end of the listens")];
        assert!(arm.contains("const here = { target: thisWindowLabel() };"));
        let listens = arm.matches("await listen<").count();

        assert_eq!(listens, 7, "armWebTabs listens for seven page events");
        assert_eq!(arm.matches("}, here));").count(), listens, "every listen in armWebTabs names this window");
        let links = include_str!("../../src/lib/webLink.ts");
        assert!(links.contains("}, { target: thisWindowLabel() });"), "armFrameLinks names this window");
        assert!(links.contains("__TAURI_INTERNALS__?.metadata?.currentWindow?.label"), "the label is read from the window at run time");
    }

    #[test]
    fn a_page_that_comes_home_tells_main() {
        assert_eq!(EVENT_HOME, "webtab://home");
        assert_eq!(event_targets(None), vec![MAIN]);
        let me = include_str!("webtab.rs");
        let home = &me[me.find("fn came_home<").expect("came_home")..];
        let home = &home[..home.find("\n}\n").expect("the end of came_home")];
        let cleared = home.find("tabs.clear_away(pane);").expect("came_home clears the record");
        let told = home
            .find("emit(app, pane, EVENT_HOME, HomePayload { pane: pane.to_string() });")
            .expect("came_home tells main through emit");
        assert!(cleared < told, "the record is cleared before main is told, so main alone is named");
        assert!(!home.contains(".emit_to("), "came_home sends only through emit");
        let back = &me[me.find("fn bring_back<").expect("bring_back")..me.find("fn came_home<").expect("came_home")];
        assert_eq!(back.matches("came_home(app, tabs, pane);").count(), 2, "both ways out of bring_back tell main");
        assert!(!back.contains("tabs.clear_away("), "bring_back clears the record only through came_home");
        let moved = back.find(".reparent(&main)").expect("the move back");
        let landed = back[moved..].find("came_home(app, tabs, pane);").expect("main is told once the move lands");
        let hidden = back[moved..].find("tab.hide()").expect("the hide in main");
        assert!(landed < hidden, "main hears the page is home even when the hide after the move fails");
        let hook = &me[me.find("pub fn window_event<").expect("window_event")..];
        let hook = &hook[..hook.find("\n}\n").expect("the end of window_event")];
        assert!(hook.contains("came_home(app, &tabs, &pane);"), "a window destroyed with its page tells main too");
        assert!(!hook.contains("clear_away("), "the hook clears the record only through came_home");
    }

    #[test]
    fn a_label_gives_back_its_pane() {
        assert_eq!(pane_of("webtab-pane-4"), "pane-4");
        assert_eq!(label_of("pane-4").unwrap(), "webtab-pane-4");
        assert!(label_of("../main").is_err());

        assert_eq!(pane_of("webtab-pane-4:tab-3"), "pane-4");
        assert_eq!(tab_of("webtab-pane-4:tab-3").as_deref(), Some("tab-3"));
        assert_eq!(tab_of("webtab-pane-4"), None);
        assert_eq!(tab_of("webpop-pane-4-1"), None);
    }

    #[test]
    fn a_command_names_its_view_one_way() {
        assert_eq!(view_label("pane-4", Some("tab-3")).unwrap(), "webtab-pane-4:tab-3");
        assert_eq!(view_label("pane-4", None).unwrap(), "webtab-pane-4");
        assert!(view_label("pane-4", Some("tab:3")).is_err());
        assert!(view_label("pane-4", Some("")).is_err());
        assert!(view_label("pane-4", Some(&"t".repeat(33))).is_err());
        assert!(view_label("../main", Some("tab-3")).is_err());
        assert!(view_label("../main", None).is_err());
    }

    #[test]
    fn a_show_says_whether_it_made_the_view() {
        let made = serde_json::to_value(ShowAnswer { made: true, ..ShowAnswer::default() }).unwrap();
        assert_eq!(made, serde_json::json!({ "sharedStore": false, "sharedReason": null, "made": true }));
        assert!(!ShowAnswer::default().made);
        let all = commands();
        let show = &all.iter().find(|(name, _)| name == "webtab_show").unwrap().1;
        assert!(show.contains("made: false,"), "every early answer made nothing");
        assert!(show.contains("Ok(ShowAnswer { made, ..answer })"), "the last answer is the show's own made");
    }

    #[test]
    fn a_browser_with_no_view_left_comes_home_at_once() {
        let me = include_str!("webtab.rs");
        let back = &me[me.find("fn bring_back<").expect("bring_back")..me.find("fn came_home<").expect("came_home")];
        let empty = &back[back.find("if views.is_empty() {").expect("the empty case")..];
        let empty = &empty[..empty.find("\n    }\n").expect("the end of the empty case")];
        assert!(empty.contains("came_home(app, tabs, pane);"), "main is told");
        assert!(empty.contains("return Ok(());"), "the answer is Ok");
        assert!(!empty.contains("Err("), "no error, so the window closes on the first press");
    }

    /// A PANE'S VIEWS ARE ITS OWN: both label shapes belong to their pane, and
    /// `pane-1` never claims `pane-10`'s views, a pop up's or a window's.
    #[test]
    fn a_view_belongs_to_its_own_pane_only() {
        assert!(belongs_to("webtab-pane-1", "pane-1"));
        assert!(belongs_to("webtab-pane-1:tab-2", "pane-1"));
        assert!(!belongs_to("webtab-pane-10:tab-2", "pane-1"));
        assert!(!belongs_to("webtab-pane-10", "pane-1"));
        assert!(!belongs_to("webpop-pane-1-3", "pane-1"));
        assert!(!belongs_to("webwin-pane-1", "pane-1"));
        assert!(!belongs_to("main", "pane-1"));
    }

    #[test]
    fn a_view_is_made_by_the_window_that_holds_the_browser() {
        assert!(may_make(MAIN, "pane-1", None));
        assert!(may_make("webwin-pane-1", "pane-1", Some("webwin-pane-1")));
        assert!(!may_make(MAIN, "pane-1", Some("webwin-pane-1")));
        assert!(!may_make("webwin-pane-1", "pane-1", None));
        assert!(!may_make("webwin-pane-2", "pane-1", Some("webwin-pane-1")));
        assert!(!may_make("webwin-pane-2", "pane-1", Some("webwin-pane-2")));
        assert!(!may_make("webtab-pane-1:tab-1", "pane-1", None));
        assert!(!may_make("chat-1", "pane-1", None));
    }

    fn labels(all: &[&str]) -> Vec<String> {
        all.iter().map(|label| label.to_string()).collect()
    }

    /// THE SHOWN RECORD: a show takes the newest tick and answers what the
    /// pane showed before, so a repeat show of the same tab hides nothing
    /// again; panes are apart; a label that is not a tab's records nothing.
    #[test]
    fn the_shown_record_keeps_each_panes_tab_and_its_ticks() {
        let mut record = TabViews::default();
        assert_eq!(record.mark_shown("webtab-pane-1:tab-1"), None);
        assert_eq!(record.mark_shown("webtab-pane-1:tab-1").as_deref(), Some("webtab-pane-1:tab-1"));
        assert_eq!(record.mark_shown("webtab-pane-1:tab-2").as_deref(), Some("webtab-pane-1:tab-1"));
        assert_eq!(record.mark_shown("webtab-pane-2:tab-1"), None);
        assert_eq!(record.shown_in("pane-1"), Some("webtab-pane-1:tab-2"));
        assert_eq!(record.shown_in("pane-2"), Some("webtab-pane-2:tab-1"));
        assert!(record.tick_of("webtab-pane-1:tab-2") > record.tick_of("webtab-pane-1:tab-1"));
        assert_eq!(record.tick_of("webtab-pane-1:tab-9"), 0);
        assert_eq!(record.mark_shown("main"), None);
        assert_eq!(record.shown_in("main"), None);
        // A closed tab is forgotten, and its pane shows nothing on record.
        record.forget("webtab-pane-1:tab-2");
        assert_eq!(record.shown_in("pane-1"), None);
        assert_eq!(record.tick_of("webtab-pane-1:tab-2"), 0);
        // Forgetting a tab the pane does not show leaves the shown one alone.
        record.mark_shown("webtab-pane-1:tab-3");
        record.forget("webtab-pane-1:tab-1");
        assert_eq!(record.shown_in("pane-1"), Some("webtab-pane-1:tab-3"));
        // A whole browser forgotten takes nothing of another pane's.
        record.forget_pane("pane-1");
        assert_eq!(record.shown_in("pane-1"), None);
        assert_eq!(record.tick_of("webtab-pane-1:tab-3"), 0);
        assert_eq!(record.shown_in("pane-2"), Some("webtab-pane-2:tab-1"));
        assert!(record.tick_of("webtab-pane-2:tab-1") > 0);
    }

    /// THE VIEW A COMMAND ACTS ON: the shown one while it lives; else the
    /// legacy one view; else the most recently shown live view; else none.
    /// Never another pane's view.
    #[test]
    fn a_command_acts_on_the_shown_view() {
        let mut record = TabViews::default();
        assert_eq!(record.pick_shown("pane-1", &[]), None);
        record.mark_shown("webtab-pane-1:tab-1");
        record.mark_shown("webtab-pane-1:tab-2");
        record.mark_shown("webtab-pane-1:tab-1");
        let live = labels(&["webtab-pane-1:tab-1", "webtab-pane-1:tab-2", "webtab-pane-10:tab-1"]);
        assert_eq!(record.pick_shown("pane-1", &live).as_deref(), Some("webtab-pane-1:tab-1"));
        // The shown tab closed: the most recently shown of the rest.
        let live = labels(&["webtab-pane-1:tab-2", "webtab-pane-1:tab-3", "webtab-pane-10:tab-1"]);
        assert_eq!(record.pick_shown("pane-1", &live).as_deref(), Some("webtab-pane-1:tab-2"));
        // An older caller's one view wins over a tab it never showed.
        let live = labels(&["webtab-pane-1", "webtab-pane-1:tab-3"]);
        assert_eq!(record.pick_shown("pane-1", &live).as_deref(), Some("webtab-pane-1"));
        // Only another pane's views: nothing to act on.
        assert_eq!(record.pick_shown("pane-1", &labels(&["webtab-pane-10:tab-1"])), None);
        // Ties (never shown) go to the later label, whatever the order given.
        let fresh = TabViews::default();
        let a = labels(&["webtab-pane-1:tab-a", "webtab-pane-1:tab-b"]);
        let b = labels(&["webtab-pane-1:tab-b", "webtab-pane-1:tab-a"]);
        assert_eq!(fresh.pick_shown("pane-1", &a), fresh.pick_shown("pane-1", &b));
    }

    /// THE CAP'S INPUT AND ITS ANSWER: only this pane's tab views count, each
    /// with its last shown tick; the legacy one view and other panes' views
    /// are left out; with nine live tabs the one least recently shown sleeps,
    /// never the tab just shown, and under the cap nothing does.
    #[test]
    fn the_cap_sleeps_the_least_recently_shown_tab() {
        let mut record = TabViews::default();
        let mut live = vec!["webtab-pane-1".to_string(), "webtab-pane-2:tab-1".to_string()];
        for n in 1..=9 {
            let label = format!("webtab-pane-1:tab-{n}");
            record.mark_shown(&label);
            live.push(label);
        }
        // Tab 1 shown again, so tab 2 is now the least recently shown.
        record.mark_shown("webtab-pane-1:tab-1");
        let inputs = record.sleep_inputs("pane-1", &live);
        assert_eq!(inputs.len(), 9, "only pane-1's tab views count: {inputs:?}");
        assert!(inputs.iter().all(|(tab, tick)| tab.starts_with("tab-") && *tick > 0));
        let asleep = policy::views_to_sleep(&inputs, policy::LIVE_VIEW_CAP, "tab-9");
        assert_eq!(asleep, vec!["tab-2".to_string()]);
        // The tab just made is kept even when it is the oldest on record.
        let mut fresh = TabViews::default();
        let mut views = Vec::new();
        for n in 1..=9 {
            let label = format!("webtab-pane-1:tab-{n}");
            if n != 5 {
                fresh.mark_shown(&label);
            }
            views.push(label);
        }
        let inputs = fresh.sleep_inputs("pane-1", &views);
        assert_eq!(policy::views_to_sleep(&inputs, policy::LIVE_VIEW_CAP, "tab-5"), vec!["tab-1".to_string()]);
        // Under the cap nothing sleeps.
        let few = record.sleep_inputs("pane-1", &live[..5]);
        assert!(policy::views_to_sleep(&few, policy::LIVE_VIEW_CAP, "tab-1").is_empty());
    }

    /// THE CAP RUNS ONLY AFTER A VIEW IS MADE, FOR THE TAB JUST SHOWN, WITH THE
    /// ONE CONSTANT, AND THE PAGE HEARS IT THROUGH `emit`: so a failed make
    /// sleeps nothing, the browser's own window hears it while it is away, and
    /// the cap moves in one place.
    #[test]
    fn the_cap_runs_after_a_make_and_is_heard_through_emit() {
        assert_eq!(EVENT_SLEPT, "webtab://slept");
        let all = commands();
        let show = &all.iter().find(|(name, _)| name == "webtab_show").unwrap().1;
        let made = show.find("create(&app, &parent,").expect("webtab_show makes a view");
        let capped = show.find("sleep_beyond_cap(").expect("webtab_show runs the cap");
        assert!(made < capped, "the cap runs only once the view exists");
        assert!(show.contains("if made {"), "the cap runs only for a show that made a view");
        let me = include_str!("webtab.rs");
        let cap = &me[me.find("fn sleep_beyond_cap<").expect("sleep_beyond_cap")..];
        let cap = &cap[..cap.find("\n}\n").expect("the end of sleep_beyond_cap")];
        assert!(cap.contains("policy::views_to_sleep(&live, policy::LIVE_VIEW_CAP, keep)"));
        assert!(cap.contains("destroy(app, tabs, record, view)"), "a slept view is put down as a closed one is");
        assert!(cap.contains("emit(app, pane, EVENT_SLEPT,"), "the slept event goes through emit");
        assert!(!cap.contains(".emit_to("));
    }

    #[test]
    fn every_page_event_names_its_tab_and_keeps_its_fields() {
        let tab = Some("tab-3".to_string());
        let page = serde_json::to_value(PagePayload {
            pane: "pane-1".into(),
            tab: tab.clone(),
            url: "https://simux.si/".into(),
            loading: true,
        })
        .unwrap();
        assert_eq!(
            page,
            serde_json::json!({ "pane": "pane-1", "tab": "tab-3", "url": "https://simux.si/", "loading": true })
        );
        let title =
            serde_json::to_value(TitlePayload { pane: "pane-1".into(), tab: None, title: "SIMUX".into() }).unwrap();
        assert_eq!(title, serde_json::json!({ "pane": "pane-1", "tab": null, "title": "SIMUX" }));
        let download = serde_json::to_value(DownloadPayload {
            pane: "pane-1".into(),
            tab: tab.clone(),
            url: "https://simux.si/a.pdf".into(),
            state: "started",
            path: None,
        })
        .unwrap();
        assert_eq!(
            download,
            serde_json::json!({ "pane": "pane-1", "tab": "tab-3", "url": "https://simux.si/a.pdf", "state": "started", "path": null })
        );
        let failed =
            serde_json::to_value(FailedPayload { pane: "pane-1".into(), tab: tab.clone(), reason: "No.".into() })
                .unwrap();
        assert_eq!(failed, serde_json::json!({ "pane": "pane-1", "tab": "tab-3", "reason": "No." }));
        let slept = serde_json::to_value(SleptPayload { pane: "pane-1".into(), tabs: vec!["tab-1".into()] }).unwrap();
        assert_eq!(slept, serde_json::json!({ "pane": "pane-1", "tabs": ["tab-1"] }));
        let link = serde_json::to_value(OpenLink { url: "mailto:a@b.c".into(), from: "pane-1".into(), from_tab: tab })
            .unwrap();
        assert_eq!(link, serde_json::json!({ "url": "mailto:a@b.c", "from": "pane-1", "fromTab": "tab-3" }));
        // Each callback reads its tab from the view's own label.
        let me = include_str!("webtab.rs");
        let make = &me[me.find("fn create<").expect("create")..];
        let make = &make[..make.find("\n}\n").expect("the end of create")];
        assert!(make.contains("tab: tab_of(view.label()),"), "the page event reads its tab from its view");
        assert!(make.contains("tab: tab_of(view.label()), title"), "the title event reads its tab from its view");
        assert!(make.contains("let tab = tab_of(view.label());"), "the download reads its tab from its view");
    }

    #[test]
    fn a_browser_moves_and_closes_whole() {
        let all = commands();
        let out = &all.iter().find(|(name, _)| name == "webtab_move_out").unwrap().1;
        assert!(out.contains("let views = views_of(&app, &pane);"));
        let failed_move = out.find("undo_move_out(&app, &views[..=at]);").expect("a failed move is undone");
        let away = out.find("tabs.set_away(&pane, &holder);").expect("the record is set");
        assert!(failed_move < away, "the record is set only after every view has moved");
        let me = include_str!("webtab.rs");
        let back = &me[me.find("fn bring_back<").expect("bring_back")..me.find("fn came_home<").expect("came_home")];
        assert!(back.contains("let views = views_of(app, pane);"));
        let stuck = back.find("if let Some(why) = stuck {").expect("a stuck view keeps the browser away");
        let home = back.rfind("came_home(app, tabs, pane);").expect("main is told");
        assert!(stuck < home, "main is told only when every view is home");
        let close = &all.iter().find(|(name, _)| name == "webtab_close").unwrap().1;
        assert!(close.contains("turn.forget_pane(&pane);"));
        assert!(close.contains("destroy(&app, &tabs, &mut turn, &view)"));
        let hook = &me[me.find("pub fn window_event<").expect("window_event")..];
        let hook = &hook[..hook.find("\n}\n").expect("the end of window_event")];
        assert!(hook.contains("tabs.turn().forget_pane(&gone_pane);"), "a destroyed window's views are forgotten");
    }

    /// THE PANE'S OTHER TABS ARE PUT AWAY WITH THEIR SOUND HELD, and a show
    /// releases only the view it shows.
    #[test]
    fn a_tab_left_is_hidden_and_quiet() {
        let me = include_str!("webtab.rs");
        let away = &me[me.find("fn put_others_away<").expect("put_others_away")..];
        let away = &away[..away.find("\n}\n").expect("the end of put_others_away")];
        assert!(away.contains("if view.label() == shown {"));
        assert!(away.contains("view.hide()"));
        assert!(away.contains("tabs.holds().hold(view.label())"));
        let all = commands();
        let show = &all.iter().find(|(name, _)| name == "webtab_show").unwrap().1;
        assert_eq!(show.matches("tabs.holds().release(").count(), 1);
        assert!(show.contains("tabs.holds().release(&label)"));
        let hide = &all.iter().find(|(name, _)| name == "webtab_hide").unwrap().1;
        assert!(hide.contains("for view in views_of(&app, &pane) {"), "a put away reaches every view of the browser");
    }

    /// The commands of this file, each cut at the end of its own function.
    /// The marker is assembled so this test's own text is never one of them.
    fn commands() -> Vec<(String, String)> {
        let me = include_str!("webtab.rs");
        let marker = ["#[tauri::", "command]"].concat();
        me.split(marker.as_str())
            .skip(1)
            .map(|chunk| {
                let body = chunk.split("\n}\n").next().unwrap_or(chunk);
                let name = body
                    .split("pub async fn ")
                    .nth(1)
                    .and_then(|rest| rest.split('<').next())
                    .unwrap_or("?")
                    .to_string();
                (name, body.to_string())
            })
            .collect()
    }

    #[test]
    fn every_command_asks_the_one_rule() {
        let all = commands();
        let names: Vec<&str> = all.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            names,
            [
                "webtab_show", "webtab_hide", "webtab_close", "webtab_move_out", "webtab_move_back",
                "webtab_navigate", "webtab_act", "webtab_state", "webtab_reach", "webtab_still",

                "webtab_find", "webtab_focus",
            ]
        );
        for (name, body) in &all {
            assert!(body.contains("may_drive("), "{name} does not ask the rule");
        }
        let me = include_str!("webtab.rs");
        assert!(!me.contains(&["fn from_", "main"].concat()), "the old main only guard is back");
        let show = &all.iter().find(|(name, _)| name == "webtab_show").unwrap().1;

        assert!(
            show.contains("None if may_make(webview.label(), &pane, away.as_deref()) =>"),
            "a view is made only by the window that holds the browser"
        );
        let out = &all.iter().find(|(name, _)| name == "webtab_move_out").unwrap().1;
        assert!(out.contains("policy::may_drive(webview.label(), &pane, None)"), "only main moves a page out");
    }

    /// EVERY SIZING ERROR IS RECORDED: no move, placing, show or hide of a view
    /// is ever discarded with `let _ =`.
    #[test]
    fn no_move_or_sizing_error_is_discarded() {
        let me = include_str!("webtab.rs");
        let discard = ["let _ ", "="].concat();
        for (i, line) in me.lines().enumerate() {
            if !line.contains(discard.as_str()) {
                continue;
            }
            for act in [".set_bounds(", ".reparent(", ".show(", ".hide(", ".close("] {
                assert!(!line.contains(act), "webtab.rs:{} discards {act}: {}", i + 1, line.trim());
            }
        }
    }

    /// A page's window is found as a window, never as a webview window.
    #[test]
    fn a_pages_window_is_found_with_get_window() {
        let me = include_str!("webtab.rs");
        assert!(me.contains(".get_window(&holder)"));
        assert!(me.contains(".get_window(MAIN)"));
    }
}
