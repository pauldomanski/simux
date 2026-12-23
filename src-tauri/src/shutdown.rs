//! Bound the wait so a missing page cannot stall shutdown indefinitely.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use dmux_pty::PtyManager;
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime};

/// Ask the main app window to flush its pending changes.
pub const EVENT_FLUSH: &str = "dmux://flush-persistence";

/// Signal that the app window finished flushing.
pub const EVENT_FLUSHED: &str = "dmux://persistence-flushed";

/// The main window owns app state and acknowledges a flush before shutdown.
pub const OWNER_WINDOW: &str = "main";

/// Maximum time spent waiting for a flush acknowledgement.
pub const FLUSH_TIMEOUT: Duration = Duration::from_millis(3_000);

/// The promise that DMUX quits, kept regardless of what else is stuck.
///
/// Armed the moment a termination is accepted, before anything that could
/// block. Five seconds covers the whole path, the flush wait, the PTY hangup
/// and the event loop's own teardown, with room, so reaching
/// it means something below is wedged and the operator gets their process
/// back anyway.
pub const HARD_DEADLINE: Duration = Duration::from_millis(5_000);

/// Time given to the PTY children to notice their SIGHUP before the process
/// goes. They are hung up rather than waited on: this is a courtesy, not a
/// synchronisation point.
const PTY_GRACE: Duration = Duration::from_millis(150);

/// How often the signal watcher looks at the flag its handler sets. A signal
/// handler may not lock, allocate or emit, so the work happens on a thread that
/// can; 20 ms is imperceptible next to the flush that follows it.
const SIGNAL_POLL: Duration = Duration::from_millis(20);

/// What asked DMUX to stop. Carried for the log line, and for one choice at
/// the very end (Update starts the new version where the others only end);
/// every reason takes exactly the same flush, because a save half-written by a
/// signal and a save half-written by ⌘Q are the same lost file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// `SIGTERM`, `SIGINT` or `SIGHUP`.
    Signal(i32),
    /// The macOS application menu's Quit item (⌘Q).
    Quit,
    /// The runtime asked to exit: the red button, ⌘W on the last window.
    ExitRequested,
    /// The person pressed Restart to update (appupdate.rs, the public edition's
    /// in app updater): the new version is already installed on disk, so the
    /// same flush runs and the run loop then starts the new SIMUX instead of
    /// only ending.
    Update,
}

impl std::fmt::Display for Reason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Reason::Signal(sig) => write!(f, "signal {sig}"),
            Reason::Quit => f.write_str("menu quit"),
            Reason::ExitRequested => f.write_str("window closed"),
            Reason::Update => f.write_str("restart to update"),
        }
    }
}

/// The rendezvous between a termination request and the webview's answer.
///
/// Held in Tauri's managed state so the event listener, the menu, the signal
/// watcher and the run-loop handler are all talking about the same quit.
pub struct Shutdown {
    /// Claimed exactly once. Two termination requests must not run two
    /// shutdowns: the second would emit a second flush request and could
    /// release the first one's wait early.
    claimed: AtomicBool,
    ptys: Arc<PtyManager>,
    ack: Mutex<Ack>,
    woke: Condvar,
}

#[derive(Default)]
struct Ack {
    /// The token of the outstanding request, if one has been sent.
    asked: Option<String>,
    /// When the main window exists, only its acknowledgement completes the flush.
    owner_open: bool,
    /// Replies from other windows, read while the wait went on for the owner.
    others: u32,
    /// Set when the webview answered it.
    done: bool,
}

impl Shutdown {
    pub fn new(ptys: Arc<PtyManager>) -> Shutdown {
        Shutdown {
            claimed: AtomicBool::new(false),
            ptys,
            ack: Mutex::new(Ack::default()),
            woke: Condvar::new(),
        }
    }

    /// True for the first caller only. The one that gets `true` owns the exit.
    pub fn claim(&self) -> bool {
        !self.claimed.swap(true, Ordering::SeqCst)
    }

    fn lock(&self) -> MutexGuard<'_, Ack> {
        // A poisoned lock here would mean a panic while holding two booleans.
        // Recovering is right anyway: refusing to quit is the one outcome this
        // module may never produce.
        self.ack.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn ask(&self, token: &str, owner_open: bool) {
        let mut ack = self.lock();
        ack.asked = Some(token.to_string());
        ack.owner_open = owner_open;
        ack.others = 0;
        ack.done = false;
    }

    /// Acknowledge a flush on behalf of the sending webview.
    pub fn report(&self, token: Option<&str>, window: Option<&str>) {
        let mut ack = self.lock();
        let Some(asked) = ack.asked.as_deref() else { return };
        if let Some(got) = token {
            if got != asked {
                return;
            }
        }
        if ack.owner_open && window.is_some_and(|w| w != OWNER_WINDOW) {
            ack.others += 1;
            return;
        }
        ack.done = true;
        drop(ack);
        self.woke.notify_all();
    }

    /// One raw [`EVENT_FLUSHED`] payload, as the listener receives it.
    pub fn on_reply(&self, payload: &str) {
        self.report(token_of(payload).as_deref(), window_of(payload).as_deref());
    }

    /// Block until the webview reports its flush landed, or `timeout` passes.
    /// Returns whether the report arrived. Never blocks longer than `timeout`.
    pub fn wait_for_flush(&self, timeout: Duration) -> bool {
        let ack = self.lock();
        let (ack, _) = self
            .woke
            .wait_timeout_while(ack, timeout, |a| !a.done)
            .unwrap_or_else(|e| e.into_inner());
        ack.done
    }

    /// Hang up each live PTY during shutdown.
    fn stop_ptys(&self) {
        for id in self.ptys.ids() {
            self.ptys.remove(&id);
        }
        std::thread::sleep(PTY_GRACE);
    }

    /// The half of the quit that needs no webview: the PTYs hung up. ONE
    /// FUNCTION, so anything a later round adds to the quit's native half is
    /// added to the one path every quit takes.
    pub fn finish(&self) {
        self.stop_ptys();
    }
}

/// Pull the token out of whatever the webview sent back.
///
/// The payload arrives as raw JSON. `{"token":"…"}` is the shape
/// `src/lib/persist.ts` sends; a bare `"…"` is accepted because it is the other
/// obvious way to write the same thing, and anything else yields `None`, which
/// [`Shutdown::report`] treats as an unlabelled, and therefore acceptable,
/// answer. This is deliberately generous: the token exists to stop a stale
/// reply releasing a later quit, and being strict about its spelling could only
/// ever turn a successful flush into a three-second wait.
fn token_of(payload: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    match value {
        serde_json::Value::String(s) => Some(s),
        serde_json::Value::Object(map) => match map.get("token") {
            Some(serde_json::Value::String(s)) => Some(s.clone()),
            _ => None,
        },
        _ => None,
    }
}

/// The label of the page that sent the reply, from `{"window":"…"}`. Anything
/// else yields `None`, which [`Shutdown::report`] takes as a reply that names
/// no window.
fn window_of(payload: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    match value.get("window") {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        _ => None,
    }
}

/// A token for one request. Unique per quit, which is all it has to be.
fn mint_token() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("shutdown-{nanos}")
}

/// Wire the app up: listen for the webview's answer, and start watching for a
/// signal. Called once, from `setup`.
pub fn install<R: Runtime>(app: &AppHandle<R>) {
    let handle = state(app);
    app.listen(EVENT_FLUSHED, move |event| {
        handle.on_reply(event.payload());
    });
    let app = app.clone();
    register_signal_route(Box::new(move |sig| {
        begin(&app, Reason::Signal(sig));
    }));
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Arc<Shutdown> {
    app.state::<Arc<Shutdown>>().inner().clone()
}

/// Begin a coordinated exit. Returns false if one is already under way, which
/// is the caller's signal to stop preventing the exit and let it happen.
///
/// Returns immediately: everything that waits happens on its own thread,
/// because this is called from the main thread, the thread the webview's
/// JavaScript runs on. Blocking here would stop the very flush being waited
/// for, and a quit that deadlocks on itself is how an app becomes unquittable.
pub fn begin<R: Runtime>(app: &AppHandle<R>, reason: Reason) -> bool {
    let shutdown = state(app);
    if !shutdown.claim() {
        return false;
    }

    // Armed FIRST, before a line of work that could block. Nothing below is
    // trusted with the operator's ability to quit.
    arm_hard_deadline();

    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("dmux-shutdown".to_string())
        .spawn(move || run(app, shutdown, reason));
    if spawned.is_err() {
        // A process that cannot start a thread is a process that is going
        // anyway. Leave now rather than pretend a flush is coming.
        leave();
    }
    true
}

fn run<R: Runtime>(app: AppHandle<R>, shutdown: Arc<Shutdown>, reason: Reason) {

    let pages = app.webviews();
    let listening = pages
        .keys()
        .any(|label| !dmux_webtab::is_page_label(label));
    // Every page is asked; the wait ends on the owner's reply when the owner is
    // there to give one ([`OWNER_WINDOW`]).
    let owner_open = pages.contains_key(OWNER_WINDOW);
    drop(pages);
    let reported = if listening {
        let token = mint_token();
        shutdown.ask(&token, owner_open);
        match app.emit(EVENT_FLUSH, Request { token }) {
            Ok(()) => shutdown.wait_for_flush(FLUSH_TIMEOUT),
            Err(_) => false,
        }
    } else {
        false
    };

    shutdown.finish();

    eprintln!(
        "dmux: shutdown on {}, main window flush {}",
        reason,
        match (listening, reported, owner_open) {
            (false, _, _) => "not needed (no window)",
            (true, true, true) => "reported by the main window",
            (true, true, false) => "reported (the main window was closed)",
            (true, false, _) => "NOT reported before the deadline",
        },
    );

    // The ordinary way out: let Tauri take the windows and the run loop down.
    // If it cannot, [`HARD_DEADLINE`] still has this process. Restart to update
    // asks tauri to start the installed version as this one ends; its exit
    // carries a code, so the run loop lets it straight through (app.rs).
    if matches!(reason, Reason::Update) {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

#[derive(Clone, serde::Serialize)]
struct Request {
    token: String,
}

/// Exit now, without running atexit handlers: the last resort, used where the
/// only remaining failure mode would be *not* exiting.
fn leave() -> ! {
    #[cfg(unix)]
    unsafe {
        libc::_exit(0)
    }
    #[cfg(not(unix))]
    std::process::exit(0)
}

fn arm_hard_deadline() {
    let _ = std::thread::Builder::new()
        .name("dmux-shutdown-deadline".to_string())
        .spawn(|| {
            std::thread::sleep(HARD_DEADLINE);
            eprintln!("dmux: shutdown deadline reached, exiting anyway");
            leave();
        });
}

/* ---------- signals ---------- */

/// Set by the handler, read by the watcher thread. `0` means nothing has
/// arrived.
static SIGNALLED: AtomicI32 = AtomicI32::new(0);

/// What a raised signal should do, once there is an app to do it to. Set by
/// [`install`]; before that there is no webview, and therefore nothing to flush.
static ON_SIGNAL: std::sync::OnceLock<Box<dyn Fn(i32) + Send + Sync>> = std::sync::OnceLock::new();

fn register_signal_route(route: Box<dyn Fn(i32) + Send + Sync>) -> bool {
    ON_SIGNAL.set(route).is_ok()
}

/// Hand the signal to the coordinated path. False when nothing is listening
/// yet, which is the caller's cue to end the process the blunt way.
fn trigger(sig: i32) -> bool {
    match ON_SIGNAL.get() {
        Some(route) => {
            route(sig);
            true
        }
        None => false,
    }
}

#[cfg(unix)]
pub fn arm_signals() {
    unsafe {
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = on_signal as *const () as usize;
        libc::sigemptyset(&mut action.sa_mask);
        // Without SA_RESTART a signal turns every blocking PTY read into an
        // EINTR error, which would make catching it worse than not catching it.
        action.sa_flags = libc::SA_RESTART;
        for sig in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
            libc::sigaction(sig, &action, std::ptr::null_mut());
        }
    }
    watch_signals();
}

#[cfg(not(unix))]
pub fn arm_signals() {
    watch_signals();
}

/// Start shutdown on the first signal. A second signal forces exit.
#[cfg(unix)]
extern "C" fn on_signal(sig: libc::c_int) {
    if SIGNALLED.swap(sig, Ordering::SeqCst) != 0 {
        unsafe { libc::_exit(128 + sig) }
    }
}

/// Turn a raised flag into a coordinated exit. One thread, one poll, no work in
/// signal context.
fn watch_signals() {
    let _ = std::thread::Builder::new()
        .name("dmux-signals".to_string())
        .spawn(move || loop {
            let sig = SIGNALLED.load(Ordering::SeqCst);
            if sig != 0 {
                if !trigger(sig) {
                    leave();
                }
                return;
            }
            std::thread::sleep(SIGNAL_POLL);
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn shutdown() -> Shutdown {
        let (ptys, _events) = PtyManager::new();
        Shutdown::new(Arc::new(ptys))
    }

    /// The whole point of the module: the exit waits for the webview.
    #[test]
    fn a_reported_flush_releases_the_wait() {
        let sd = Arc::new(shutdown());
        sd.ask("t1", true);
        let other = Arc::clone(&sd);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            other.report(Some("t1"), Some(OWNER_WINDOW));
        });
        let started = Instant::now();
        assert!(sd.wait_for_flush(Duration::from_secs(5)));
        assert!(started.elapsed() < Duration::from_secs(2), "waited too long");
    }

    /// And the other half of the point: it waits for a bounded time. A webview
    /// that never answers must not make DMUX unquittable.
    #[test]
    fn an_unanswered_flush_gives_up() {
        let sd = shutdown();
        sd.ask("t1", true);
        let started = Instant::now();
        assert!(!sd.wait_for_flush(Duration::from_millis(80)));
        assert!(started.elapsed() >= Duration::from_millis(70));
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn a_reply_naming_another_request_does_not_release_this_one() {
        let sd = shutdown();
        sd.ask("current", true);
        sd.report(Some("stale"), Some(OWNER_WINDOW));
        assert!(!sd.wait_for_flush(Duration::from_millis(40)));
    }

    /// Generosity where it cannot hurt: an answer that does not spell out which
    /// request it belongs to is still an answer, and there is only ever one
    /// request per process.
    #[test]
    fn an_unlabelled_reply_still_releases_the_wait() {
        let sd = shutdown();
        sd.ask("t1", true);
        sd.report(None, None);
        assert!(sd.wait_for_flush(Duration::from_millis(40)));
    }

    /// A reply nobody asked for must not arm the next wait.
    #[test]
    fn a_reply_before_the_request_is_ignored() {
        let sd = shutdown();
        sd.report(Some("t1"), Some(OWNER_WINDOW));
        sd.ask("t1", true);
        assert!(!sd.wait_for_flush(Duration::from_millis(40)));
    }

    #[test]
    fn the_quit_waits_for_the_estate_owner_not_the_first_reply() {
        let sd = Arc::new(shutdown());
        sd.ask("t1", true);
        let saved = Arc::new(AtomicBool::new(false));
        let main = Arc::clone(&sd);
        let main_saved = Arc::clone(&saved);
        let main_thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            main_saved.store(true, Ordering::SeqCst);
            main.on_reply(r#"{"token":"t1","window":"main"}"#);
        });
        sd.on_reply(r#"{"token":"t1","window":"chat-p1"}"#);
        let started = Instant::now();
        assert!(sd.wait_for_flush(FLUSH_TIMEOUT));
        let early = !saved.load(Ordering::SeqCst);
        let waited = started.elapsed();
        main_thread.join().unwrap();
        assert!(!early, "the quit finished {waited:?} after asking, before main's save");
        assert!(waited < Duration::from_secs(2), "waited too long: {waited:?}");
        assert_eq!(sd.lock().others, 1, "the chat window's reply is still read");
    }

    #[test]
    fn a_browser_window_reply_does_not_end_the_wait_before_main() {
        let sd = Arc::new(shutdown());
        sd.ask("t1", true);
        let saved = Arc::new(AtomicBool::new(false));
        let main = Arc::clone(&sd);
        let main_saved = Arc::clone(&saved);
        let main_thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            main_saved.store(true, Ordering::SeqCst);
            main.on_reply(r#"{"token":"t1","window":"main"}"#);
        });
        sd.on_reply(r#"{"token":"t1","window":"webwin-browser"}"#);
        let started = Instant::now();
        assert!(sd.wait_for_flush(FLUSH_TIMEOUT));
        let early = !saved.load(Ordering::SeqCst);
        let waited = started.elapsed();
        main_thread.join().unwrap();
        assert!(!early, "the quit finished {waited:?} after asking, before main's save");
        assert!(waited < Duration::from_secs(2), "waited too long: {waited:?}");
        assert_eq!(sd.lock().others, 1, "the browser window's reply is still read");
    }

    /// Only other windows answer while main is open: the wait gives up at its
    /// timeout, and the quit says so in its log line.
    #[test]
    fn replies_from_other_windows_alone_do_not_release_the_wait() {
        let sd = shutdown();
        sd.ask("t1", true);
        sd.on_reply(r#"{"token":"t1","window":"chat-p1"}"#);
        sd.on_reply(r#"{"token":"t1","window":"chat-p2"}"#);
        let started = Instant::now();
        assert!(!sd.wait_for_flush(Duration::from_millis(80)));
        assert!(started.elapsed() >= Duration::from_millis(70));
        assert_eq!(sd.lock().others, 2);
    }

    #[test]
    fn with_main_closed_the_first_reply_releases_the_wait() {
        let sd = shutdown();
        sd.ask("t1", false);
        sd.on_reply(r#"{"token":"t1","window":"chat-p1"}"#);
        assert!(sd.wait_for_flush(Duration::from_millis(40)));
    }

    /// A reply that names no window is taken as before, also while main is open.
    #[test]
    fn a_reply_naming_no_window_still_releases_the_wait() {
        let sd = shutdown();
        sd.ask("t1", true);
        sd.on_reply(r#"{"token":"t1"}"#);
        assert!(sd.wait_for_flush(Duration::from_millis(40)));
    }

    #[test]
    fn the_window_is_read_from_the_reply() {
        assert_eq!(window_of(r#"{"token":"a","window":"main"}"#).as_deref(), Some("main"));
        assert_eq!(window_of(r#"{"token":"a","window":7}"#), None);
        assert_eq!(window_of(r#"{"token":"a"}"#), None);
        assert_eq!(window_of(r#""a""#), None);
        assert_eq!(window_of("not json"), None);
    }

    /// The owner's label is a promise held in three files: the app's own window
    /// list, the frontend's role rule, and the reply that names the window.
    #[test]
    fn the_owner_window_is_the_one_the_frontend_lets_write() {
        let conf = include_str!("../tauri.conf.json");
        assert!(
            conf.contains(&format!("\"label\": \"{OWNER_WINDOW}\"")),
            "tauri.conf.json no longer declares the {OWNER_WINDOW} window"
        );
        let app = include_str!("../../src/App.tsx");
        for line in [
            "if (label.startsWith('chat-')) return 'detached-chat';",
            "if (label.startsWith('page-')) return 'page-window';",
            "if (isBrowserWindowLabel(label)) return 'browser-window';",
            "return 'main';",
        ] {
            assert!(
                app.contains(line),
                "src/App.tsx changed which window takes the main role ({line}); check OWNER_WINDOW"
            );
        }
        let main_tsx = include_str!("../../src/main.tsx");
        assert!(
            main_tsx.contains("startPersistence({ ownsInbox: role === 'main' })"),
            "src/main.tsx lets a window other than main own the estate; check OWNER_WINDOW"
        );
        let persist = include_str!("../../src/lib/persist.ts");
        assert!(
            persist.contains("emit(EVENT_FLUSHED, flushedReply(token))"),
            "src/lib/persist.ts no longer names its window in the reply"
        );
    }

    /// Two termination requests, one exit.
    #[test]
    fn only_the_first_caller_claims_the_shutdown() {
        let sd = shutdown();
        assert!(sd.claim());
        assert!(!sd.claim());
        assert!(!sd.claim());
    }

    #[test]
    fn the_token_is_read_from_either_shape() {
        assert_eq!(token_of(r#"{"token":"abc"}"#).as_deref(), Some("abc"));
        assert_eq!(token_of(r#""abc""#).as_deref(), Some("abc"));
        assert_eq!(token_of(r#"{"token":7}"#), None);
        assert_eq!(token_of("null"), None);
        assert_eq!(token_of("not json"), None);
    }

    #[test]
    fn every_token_is_new() {
        assert_ne!(mint_token(), mint_token());
    }

    /// The contract is two strings held in two languages, and nothing in either
    /// compiler checks the other. `tests/menu.test.ts` does this for the menu;
    /// this is the same guard for the quit, in the direction Rust can see.
    #[test]
    fn the_frontend_names_the_same_two_events() {
        let persist = include_str!("../../src/lib/persist.ts");
        assert!(
            persist.contains(&format!("EVENT_FLUSH = '{EVENT_FLUSH}'")),
            "src/lib/persist.ts no longer exports EVENT_FLUSH = '{EVENT_FLUSH}'"
        );
        assert!(
            persist.contains(&format!("EVENT_FLUSHED = '{EVENT_FLUSHED}'")),
            "src/lib/persist.ts no longer exports EVENT_FLUSHED = '{EVENT_FLUSHED}'"
        );
    }

    /// A signal that arrives before the app is up must still end the process.
    ///
    /// Installing a handler suppresses the default action, so from `main`'s
    /// first instruction a `TERM` is DMUX's to answer, including in the window
    /// before there is any app to coordinate with. One test rather than two:
    /// the route is a process-wide `OnceLock`, and two tests racing over it
    /// would be a flake, not a check.
    #[test]
    fn a_signal_is_answered_before_and_after_the_app_exists() {
        assert!(!trigger(15), "nothing is registered yet, so nobody coordinates");

        let seen = Arc::new(AtomicI32::new(0));
        let recorder = Arc::clone(&seen);
        assert!(register_signal_route(Box::new(move |sig| {
            recorder.store(sig, Ordering::SeqCst);
        })));

        assert!(trigger(15), "the app is up, so the signal is coordinated");
        assert_eq!(seen.load(Ordering::SeqCst), 15);
    }

    /// Bounds are the safety property here, so they are asserted, not assumed.
    #[test]
    fn every_wait_is_bounded_and_the_deadline_covers_them() {
        assert!(FLUSH_TIMEOUT > Duration::ZERO);
        assert!(
            HARD_DEADLINE > FLUSH_TIMEOUT + PTY_GRACE,
            "the deadline must not fire before the path it guards can finish"
        );
        assert!(HARD_DEADLINE <= Duration::from_secs(10), "a quit is not a wait");
    }
}
