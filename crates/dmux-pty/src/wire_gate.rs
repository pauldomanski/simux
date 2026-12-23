use std::cell::Cell;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

/// How many short calls may be on one held connection at once. OpenSSH's default MaxSessions is 10; six leaves two
/// for long lived calls ([`WIRE_LONG_CEILING`]) and two more for sessions the far side has not closed yet.
pub const WIRE_BAR: usize = 6;

/// How many calls of every kind, long lived ones included, may be on one held connection at once.
pub const WIRE_LONG_CEILING: usize = 8;

/// A bar never drops below one: a connection always lets one call through.
const WIRE_FLOOR: usize = 1;

/// After a refusal the bar climbs back by one place every this long, so a server that refused a burst is asked
/// again gently, and a server whose limit really is lower is found again at the same place.
pub const RAISE_STEP: Duration = Duration::from_secs(20);

/// How long after the window comes back to the front background calls are spread out.
pub const WAKE_WINDOW: Duration = Duration::from_secs(6);

/// The gap between two background calls let through inside [`WAKE_WINDOW`].
pub const WAKE_STAGGER: Duration = Duration::from_millis(250);

pub const HIS_BUDGET: Duration = Duration::from_secs(25);

/// The whole time a background pure read may take.
pub const BACKGROUND_BUDGET: Duration = Duration::from_secs(55);

/// The longest a write waits for its place: under the 2.5 s the send record's caller waits, so a write whose caller
/// has gone never starts.
pub const WRITE_WAIT_MAX: Duration = Duration::from_secs(2);

#[cfg(not(test))]
pub const HIS_WAIT_MAX: Duration = Duration::from_secs(8);
#[cfg(test)]
pub const HIS_WAIT_MAX: Duration = Duration::from_secs(6);

/// The longest a background call waits for a place before it says so.
#[cfg(not(test))]
pub const BACKGROUND_WAIT_MAX: Duration = Duration::from_secs(15);
#[cfg(test)]
pub const BACKGROUND_WAIT_MAX: Duration = Duration::from_secs(8);

pub const BACKGROUND_AGE: Duration = Duration::from_secs(5);

/// The wait before a refused call is asked once more.
#[cfg(not(test))]
pub const REFUSAL_RETRY_WAIT: Duration = Duration::from_millis(1200);
#[cfg(test)]
pub const REFUSAL_RETRY_WAIT: Duration = Duration::from_millis(30);

/// The journal line is written when this many calls wait on one connection, or a refusal is seen.
pub const SAY_QUEUE_AT: usize = 8;

/// At most one journal line per connection this often.
pub const SAY_GAP: Duration = Duration::from_secs(60);

/// How a refusal that reaches the caller starts: the server answered and was full. The webview tests this word.
pub const SERVER_BUSY: &str = "server busy";

/// How a call that waited out its place starts: it never ran, so nothing on the server changed.
pub const NEVER_STARTED: &str = "never started";

/// Whose call this is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {

    His,

    Background,
}

thread_local! {
    static CLASS: Cell<Class> = const { Cell::new(Class::Background) };
    static LAST_WAIT: Cell<Duration> = const { Cell::new(Duration::ZERO) };
    static PURE_READ: Cell<bool> = const { Cell::new(false) };
    static DEADLINE: Cell<Option<Instant>> = const { Cell::new(None) };
    static AHEAD: Cell<bool> = const { Cell::new(false) };
}

/// The class a call made on this thread now takes.
pub fn current_class() -> Class {
    CLASS.with(Cell::get)
}

pub fn as_his_act<T>(f: impl FnOnce() -> T) -> T {
    struct Restore(Class);
    impl Drop for Restore {
        fn drop(&mut self) {
            CLASS.with(|c| c.set(self.0));
        }
    }
    let _restore = Restore(CLASS.with(|c| c.replace(Class::His)));
    f()
}

/// [`as_his_act`] when `his` is true, the call as it is otherwise.
pub fn his_act_if<T>(his: bool, f: impl FnOnce() -> T) -> T {
    if his {
        as_his_act(f)
    } else {
        f()
    }
}

pub fn pure_read<T>(f: impl FnOnce() -> T) -> T {
    struct Restore(bool);
    impl Drop for Restore {
        fn drop(&mut self) {
            PURE_READ.with(|c| c.set(self.0));
        }
    }
    let _restore = Restore(PURE_READ.with(|c| c.replace(true)));
    f()
}

/// Run `f` with its calls joining the FRONT of their connection's queue, ahead of every call already waiting there.
/// For the session listing alone (see the module head): it orders the queue and nothing else, so the bar, the long
/// share, the refusal step and the wake stay as they are, and the class it runs in still decides how long it waits.
pub fn ahead_in_queue<T>(f: impl FnOnce() -> T) -> T {
    struct Restore(bool);
    impl Drop for Restore {
        fn drop(&mut self) {
            AHEAD.with(|c| c.set(self.0));
        }
    }
    let _restore = Restore(AHEAD.with(|c| c.replace(true)));
    f()
}

/// Run `f` with every call it makes inside one budget of `budget` from now, both tries of a listing included. An
/// outer budget already running wins when it ends sooner.
pub fn within<T>(budget: Duration, f: impl FnOnce() -> T) -> T {
    struct Restore(Option<Instant>);
    impl Drop for Restore {
        fn drop(&mut self) {
            DEADLINE.with(|c| c.set(self.0));
        }
    }
    let mine = Instant::now() + budget;
    let before = DEADLINE.with(Cell::get);
    let _restore = Restore(before);
    DEADLINE.with(|c| c.set(Some(before.map_or(mine, |b| b.min(mine)))));
    f()
}

/// What is left of the budget this thread runs inside, if it runs inside one.
pub fn time_left() -> Option<Duration> {
    DEADLINE.with(Cell::get).map(|d| d.saturating_duration_since(Instant::now()))
}

/// When the call starting now must be over: the budget it runs inside, or its class's own.
pub fn call_deadline(class: Class) -> Instant {
    DEADLINE.with(Cell::get).unwrap_or_else(|| {
        Instant::now()
            + match class {
                Class::His => HIS_BUDGET,
                Class::Background => BACKGROUND_BUDGET,
            }
    })
}

/// The longest a call of this class and kind waits for its place.
pub fn wait_max(class: Class, pure: bool) -> Duration {
    match (pure, class) {
        (false, _) => WRITE_WAIT_MAX,
        (true, Class::His) => HIS_WAIT_MAX,
        (true, Class::Background) => BACKGROUND_WAIT_MAX,
    }
}

/// What a call whose budget ran out before it could start answers.
pub fn out_of_time() -> String {
    format!("{NEVER_STARTED}: its time ran out while it waited for a place on the connection to the server")
}

/// Are the calls made on this thread now pure reads?
pub fn is_pure_read() -> bool {
    PURE_READ.with(Cell::get)
}

/// How long this thread's most recent call waited for its places, every try counted: zero when it was not gated.
pub fn last_wait() -> Duration {
    LAST_WAIT.with(Cell::get)
}

/// A call starts with no wait told, so an ungated call never reports the wait of the call before it.
pub(crate) fn clear_last_wait() {
    LAST_WAIT.with(|c| c.set(Duration::ZERO));
}

/* ---------- the lane in front, and the wake ---------- */

fn front_lane_cell() -> &'static Mutex<Option<(String, String)>> {
    static FRONT: OnceLock<Mutex<Option<(String, String)>>> = OnceLock::new();
    FRONT.get_or_init(|| Mutex::new(None))
}

/// Whether the window can be seen, as the webview reports it. A hidden window has no lane in front.
static WINDOW_VISIBLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

pub fn set_front_lane(host: Option<&str>, lane: Option<&str>) {
    let host = host.map(str::trim).unwrap_or("").to_string();
    let front = lane.map(str::trim).filter(|l| !l.is_empty()).map(|l| (host, l.to_string()));
    *front_lane_cell().lock().unwrap_or_else(|e| e.into_inner()) = front;
}

/// Is this host's `lane` the lane in front of a window that can be seen?
pub fn is_front_lane(host: &str, lane: &str) -> bool {
    if !WINDOW_VISIBLE.load(Ordering::Relaxed) {
        return false;
    }
    let front = front_lane_cell().lock().unwrap_or_else(|e| e.into_inner());
    matches!(front.as_ref(), Some((h, l)) if h == host.trim() && l == lane)
}

pub fn for_lane<T>(host: &str, lane: &str, f: impl FnOnce() -> T) -> T {
    his_act_if(is_front_lane(host, lane), f)
}

/// The window was shown or hidden. Shown after hidden opens a wake ([`window_shown`]).
pub fn set_window_visible(visible: bool) {
    let was = WINDOW_VISIBLE.swap(visible, Ordering::Relaxed);
    if visible && !was {
        window_shown();
    }
}

fn woke_cell() -> &'static Mutex<Option<Instant>> {
    static WOKE: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    WOKE.get_or_init(|| Mutex::new(None))
}

/// The window came back to the front: spread the background calls of the next [`WAKE_WINDOW`] out.
pub fn window_shown() {
    *woke_cell().lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    gate().freed.notify_all();
}

fn woke_at() -> Option<Instant> {
    *woke_cell().lock().unwrap_or_else(|e| e.into_inner())
}

/* ---------- the key ---------- */

/// The held connection an argv rides, by its socket path, or `None` for a call that dials on its own.
pub fn held_key<S: AsRef<str>>(args: &[S]) -> Option<String> {
    let mut found = None;
    for word in args {
        let word = word.as_ref();
        let value = word.strip_prefix("-o").unwrap_or(word);
        if let Some(path) = value.strip_prefix("ControlPath=") {
            found = Some(path.to_string());
        }
    }
    found.filter(|p| !p.is_empty() && p != "none")
}

/// Which master a key names, in the journal's words. The socket's hash is never printed.
fn kind_of(key: &str) -> &'static str {
    if key.ends_with("-inbox.s") {
        "inbox"
    } else {
        "shared"
    }
}

/// Did this run end on a session the server refused? The server's words, the client's two spellings.
pub fn is_refusal(stderr: &str) -> bool {
    let text = stderr.to_ascii_lowercase();
    ["session request failed", "session open refused", "no more sessions"].iter().any(|w| text.contains(w))
}

/* ---------- one connection's state, pure ---------- */

/// One held connection's gate, with time passed in, so every rule here is tested without a clock.
#[derive(Debug, Default)]
pub struct Wire {
    short: usize,
    /// Of `short`, the background calls: they may hold every short place but one ([`Wire::may_enter`]).
    short_background: usize,
    long: usize,
    queue: VecDeque<(u64, Class, bool, Instant)>,
    lowered: Option<(usize, Instant)>,
    background_at: Option<Instant>,
    said_at: Option<Instant>,
    refusals: u32,
}

impl Wire {
    /// The bar for short calls now.
    pub fn bar(&self, now: Instant) -> usize {
        match self.lowered {
            None => WIRE_BAR,
            Some((bar, at)) => {
                let steps = now.saturating_duration_since(at).as_millis() / RAISE_STEP.as_millis().max(1);
                (bar + steps as usize).min(WIRE_BAR)
            }
        }
    }

    pub fn caps(&self, now: Instant) -> (usize, usize, usize) {
        let bar = self.bar(now);
        if bar >= WIRE_BAR {
            (WIRE_BAR, WIRE_LONG_CEILING - WIRE_BAR, WIRE_LONG_CEILING)
        } else if bar >= 2 {
            (bar - 1, 1, bar)
        } else {
            (1, 1, 1)
        }
    }

    /// Calls on the wire now.
    pub fn in_flight(&self) -> usize {
        self.short + self.long
    }

    /// Calls waiting for a place now.
    pub fn waiting(&self) -> usize {
        self.queue.len()
    }

    fn join(&mut self, id: u64, class: Class, long: bool) {
        self.join_at(id, class, long, Instant::now());
    }

    fn join_at(&mut self, id: u64, class: Class, long: bool, at: Instant) {
        self.queue.push_back((id, class, long, at));
    }

    /// Join at the front of the queue ([`ahead_in_queue`]): the first place that frees for this class and kind is
    /// this call's. The ticket keeps its own class and its own moment, so a background call still waits behind his.
    fn join_ahead_at(&mut self, id: u64, class: Class, long: bool, at: Instant) {
        self.queue.push_front((id, class, long, at));
    }

    fn leave(&mut self, id: u64) {
        self.queue.retain(|t| t.0 != id);
    }

    pub fn may_enter(&self, id: u64, now: Instant, woke: Option<Instant>) -> bool {
        let Some(&(_, class, long, _)) = self.queue.iter().find(|t| t.0 == id) else { return false };
        // The order is kept per kind, so a long lived call waiting for its share never holds up a
        // short one.
        let ranks_his = |t: &(u64, Class, bool, Instant)| {
            t.1 == Class::His || now.saturating_duration_since(t.3) >= BACKGROUND_AGE
        };
        let first_his = self.queue.iter().find(|t| t.2 == long && ranks_his(t)).map(|t| t.0);
        let first_background = self.queue.iter().find(|t| t.2 == long && !ranks_his(t)).map(|t| t.0);
        let me = self.queue.iter().find(|t| t.0 == id).expect("found above");
        let turn = if ranks_his(me) {
            first_his == Some(id)
        } else {
            first_his.is_none() && first_background == Some(id)
        };
        if !turn {
            return false;
        }
        let (short_cap, long_cap, room) = self.caps(now);
        let own_room = if long { self.long < long_cap } else { self.short < short_cap };
        if !own_room || self.in_flight() >= room {
            return false;
        }

        if !long && class == Class::Background && short_cap >= 2 && self.short_background + 1 >= short_cap {
            return false;
        }
        if class == Class::Background {
            if let (Some(w), Some(last)) = (woke, self.background_at) {
                if now < w + WAKE_WINDOW && last >= w && now < last + WAKE_STAGGER {
                    return false;
                }
            }
        }
        true
    }

    fn admit(&mut self, id: u64, now: Instant) {
        if let Some(at) = self.queue.iter().position(|t| t.0 == id) {
            let (_, class, long, _) = self.queue.remove(at).expect("the ticket is in the queue");
            if long {
                self.long += 1;
            } else {
                self.short += 1;
                if class == Class::Background {
                    self.short_background += 1;
                }
            }
            if class == Class::Background {
                self.background_at = Some(now);
            }
        }
    }

    #[cfg(test)]
    fn release(&mut self, long: bool) {
        self.release_as(long, false);
    }

    /// Give a place back; `background` says it was a background call's short place.
    fn release_as(&mut self, long: bool, background: bool) {
        if long {
            self.long = self.long.saturating_sub(1);
        } else {
            self.short = self.short.saturating_sub(1);
            if background {
                self.short_background = self.short_background.saturating_sub(1);
            }
            self.short_background = self.short_background.min(self.short);
        }
    }

    /// A session was refused with `seen` calls on the wire: the bar drops to one under what the server took.
    pub fn refused(&mut self, seen: usize, now: Instant) {
        let bar = self.bar(now).min(seen.max(1)).saturating_sub(1).max(WIRE_FLOOR);
        self.lowered = Some((bar, now));
        self.refusals += 1;
    }

    /// The journal line, when one is due: a refusal since the last line or a long queue, at most one per [`SAY_GAP`].
    fn line(&mut self, kind: &str, now: Instant) -> Option<String> {
        let due = self.refusals > 0 || self.queue.len() >= SAY_QUEUE_AT;
        if !due || self.said_at.is_some_and(|at| now < at + SAY_GAP) {
            return None;
        }
        self.said_at = Some(now);
        let line = format!(
            "SIMUX wire: {kind} connection, {} in flight, {} waiting, bar {}, {} refused since the last line",
            self.in_flight(),
            self.queue.len(),
            self.bar(now),
            self.refusals,
        );
        self.refusals = 0;
        Some(line)
    }
}

/* ---------- the process wide gate ---------- */

/// Every held connection's [`Wire`], under one lock.
pub struct Gate {
    wires: Mutex<HashMap<String, Wire>>,
    freed: Condvar,
    next: AtomicU64,
}

fn gate() -> &'static Gate {
    static GATE: OnceLock<Gate> = OnceLock::new();
    GATE.get_or_init(|| Gate { wires: Mutex::new(HashMap::new()), freed: Condvar::new(), next: AtomicU64::new(1) })
}

fn lock() -> MutexGuard<'static, HashMap<String, Wire>> {
    gate().wires.lock().unwrap_or_else(|e| e.into_inner())
}

fn say(line: Option<String>) {
    if let Some(line) = line {
        #[cfg(test)]
        said().lock().unwrap_or_else(|e| e.into_inner()).push(line.clone());
        /* Never eprintln: it panics on a closed stderr, and a journal line must never break a call. */
        use std::io::Write;
        let _ = writeln!(std::io::stderr(), "{line}");
    }
}

#[cfg(test)]
pub(crate) fn said() -> &'static Mutex<Vec<String>> {
    static SAID: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
    SAID.get_or_init(|| Mutex::new(Vec::new()))
}

/// One place on one held connection, given back when dropped, so a call that panics or returns early cannot keep it.
#[derive(Debug)]
pub struct Place {
    key: String,
    long: bool,
    background: bool,
}

impl Place {
    /// Calls on this connection's wire now, this one included.
    pub fn in_flight(&self) -> usize {
        lock().get(&self.key).map(Wire::in_flight).unwrap_or(1)
    }

    /// The connection this place is on.
    pub fn key(&self) -> &str {
        &self.key
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut wires = lock();
        if let Some(wire) = wires.get_mut(&self.key) {
            wire.release_as(self.long, self.background);
        }
        drop(wires);
        gate().freed.notify_all();
    }
}

/// Wait for a place on `key`'s connection, in this thread's class. `long` is for a call that may run for minutes.
pub fn enter(key: &str, long: bool) -> Result<Place, String> {
    enter_as(key, long, current_class())
}

/// [`enter`] with the class named.
pub fn enter_as(key: &str, long: bool, class: Class) -> Result<Place, String> {
    let max = match class {
        Class::His => HIS_WAIT_MAX,
        Class::Background => BACKGROUND_WAIT_MAX,
    };
    enter_within(key, long, class, max)
}

struct Ticket<'a> {
    key: &'a str,
    id: u64,
}

impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        let mut wires = lock();
        if let Some(wire) = wires.get_mut(self.key) {
            wire.leave(self.id);
        }
        drop(wires);
        gate().freed.notify_all();
    }
}

#[cfg(test)]
thread_local! {
    static PANIC_AFTER_JOIN: Cell<bool> = const { Cell::new(false) };
}

/// [`enter_as`] with the longest wait named.
pub fn enter_within(key: &str, long: bool, class: Class, max: Duration) -> Result<Place, String> {
    let g = gate();
    let id = g.next.fetch_add(1, Ordering::Relaxed);
    let start = Instant::now();
    let line = {
        let mut wires = lock();
        let wire = wires.entry(key.to_string()).or_default();
        if AHEAD.with(Cell::get) {
            wire.join_ahead_at(id, class, long, start);
        } else {
            wire.join(id, class, long);
        }
        wire.line(kind_of(key), start)
    };
    let _ticket = Ticket { key, id };
    say(line);
    #[cfg(test)]
    if PANIC_AFTER_JOIN.with(|p| p.replace(false)) {
        panic!("a test's panic between joining the queue and getting a place");
    }
    let mut wires = lock();
    loop {
        let now = Instant::now();
        let woke = woke_at();
        let wire = wires.entry(key.to_string()).or_default();
        if wire.may_enter(id, now, woke) {
            wire.admit(id, now);
            drop(wires);
            g.freed.notify_all();
            LAST_WAIT.with(|c| c.set(c.get() + now.saturating_duration_since(start)));
            return Ok(Place { key: key.to_string(), long, background: class == Class::Background && !long });
        }
        let waited = now.saturating_duration_since(start);
        if waited >= max {
            wire.leave(id);
            let (in_flight, waiting) = (wire.in_flight(), wire.waiting());
            drop(wires);
            g.freed.notify_all();
            LAST_WAIT.with(|c| c.set(c.get() + waited));
            return Err(format!(
                "{NEVER_STARTED}: it waited {} s for a place on the connection to the server, \
                 where {in_flight} calls were running and {waiting} more were waiting",
                waited.as_secs(),
            ));
        }
        wires = g.freed.wait_timeout(wires, Duration::from_millis(50)).unwrap_or_else(|e| e.into_inner()).0;
    }
}

/// A session on `key` was refused with `seen` calls on the wire: lower the bar and say so in the journal.
pub fn refused(key: &str, seen: usize) {
    let now = Instant::now();
    let line = {
        let mut wires = lock();
        let wire = wires.entry(key.to_string()).or_default();
        wire.refused(seen, now);
        wire.line(kind_of(key), now)
    };
    say(line);
}

/// The sentence a refusal that survived its retry reaches the caller as. The ssh line rides along, so a caller that
/// reads the client's own words (the inbox's fresh dial) still finds them.
pub fn busy_sentence(stderr: &str) -> String {
    let line = stderr.lines().map(str::trim).find(|l| is_refusal(l)).unwrap_or("session open refused");
    format!("{SERVER_BUSY}: the server answered but refused a new session on the held connection ({line})")
}

/// Run a blocking call so it never holds one of the async runtime's workers: on a tokio multi thread worker the
/// runtime is told (`block_in_place`) and moves its other tasks to a new worker; anywhere else `f` runs as it is.
pub fn off_the_worker<T>(f: impl FnOnce() -> T) -> T {
    match tokio::runtime::Handle::try_current() {
        Ok(handle) if handle.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread => {
            tokio::task::block_in_place(f)
        }
        _ => f(),
    }
}

#[cfg(test)]
pub(crate) fn test_serial() -> std::sync::MutexGuard<'static, ()> {
    static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
pub(crate) fn reset_for_test(key: &str) {
    lock().remove(key);
}

#[cfg(test)]
pub(crate) fn wire_snapshot(key: &str) -> (usize, usize, usize) {
    let now = Instant::now();
    lock().get(key).map(|w| (w.in_flight(), w.waiting(), w.bar(now))).unwrap_or((0, 0, WIRE_BAR))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    fn unique(name: &str) -> String {
        static N: AtomicUsize = AtomicUsize::new(0);
        format!("/tmp/wire-gate-test-{name}-{}.s", N.fetch_add(1, Ordering::Relaxed))
    }

    #[test]
    fn the_key_is_the_held_socket_and_a_fresh_dial_has_none() {
        let _serial = crate::wire_gate::test_serial();
        let held = ["-o", "BatchMode=yes", "-o", "ControlMaster=auto", "-o", "ControlPath=/x/abc.s", "host", "true"];
        assert_eq!(held_key(&held).as_deref(), Some("/x/abc.s"));
        assert_eq!(held_key(&["-oControlPath=/x/abc-inbox.s"]).as_deref(), Some("/x/abc-inbox.s"));
        assert_eq!(held_key(&["-o", "ControlPath=none", "host"]), None);
        assert_eq!(held_key(&["-o", "BatchMode=yes", "host", "true"]), None);
        assert_eq!(kind_of("/x/abc-inbox.s"), "inbox");
        assert_eq!(kind_of("/x/abc.s"), "shared");
    }

    #[test]
    fn a_refusal_is_read_in_the_server_and_both_client_spellings() {
        let _serial = crate::wire_gate::test_serial();
        assert!(is_refusal("mux_client_request_session: session request failed: Session open refused by peer"));
        assert!(is_refusal("error: no more sessions"));
        assert!(!is_refusal("ssh: connect to host x port 22: Connection refused"));
        assert!(!is_refusal("Permission denied (publickey)."));
        let said = busy_sentence("x\nmux_client_request_session: session request failed: Session open refused by peer\n");
        assert!(said.starts_with(SERVER_BUSY), "{said}");
        assert!(said.contains("mux_client"), "the client's own words ride along: {said}");
        assert!(!said.starts_with("timed out after"));
    }

    #[test]
    fn his_acts_overtake_queued_background_calls_and_each_class_keeps_its_order() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        for _ in 0..WIRE_BAR {
            let id = 1000 + w.short as u64;
            w.join(id, Class::Background, false);
            w.admit(id, now);
        }
        w.join(1, Class::Background, false);
        w.join(2, Class::Background, false);
        w.join(3, Class::His, false);
        w.join(4, Class::His, false);
        assert!(!w.may_enter(3, now, None), "no room yet");
        w.release(false);
        assert!(!w.may_enter(1, now, None), "a background call waits while his own act waits");
        assert!(!w.may_enter(4, now, None), "his acts go in their order");
        assert!(w.may_enter(3, now, None));
        w.admit(3, now);
        w.release(false);
        assert!(w.may_enter(4, now, None));
        w.admit(4, now);
        w.release(false);
        assert!(!w.may_enter(2, now, None), "background calls go in their order");

        assert!(!w.may_enter(1, now, None), "the last short place is kept for his own acts");
        w.release(false);
        assert!(w.may_enter(1, now, None));
    }

    #[test]
    fn one_short_place_is_kept_for_his_own_acts() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        for id in 0..(WIRE_BAR as u64 - 1) {
            w.join(id, Class::Background, false);
            assert!(w.may_enter(id, now, None), "background calls take every short place but one");
            w.admit(id, now);
        }
        w.join(90, Class::Background, false);
        assert!(!w.may_enter(90, now, None), "the last short place is never a background call's");
        w.join(91, Class::His, false);
        assert!(w.may_enter(91, now, None), "a page he opens finds the kept place at once");
        w.admit(91, now);
        assert_eq!(w.in_flight(), WIRE_BAR);
        w.release_as(false, true);
        assert!(w.may_enter(90, now, None), "a background call that ends frees a place for the next one");
    }

    #[test]
    fn long_lived_calls_use_the_room_above_the_bar_and_short_calls_never_do() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        for id in 0..WIRE_BAR as u64 {
            w.join(id, Class::Background, false);
            w.admit(id, now);
        }
        w.join(50, Class::His, false);
        assert!(!w.may_enter(50, now, None));
        w.leave(50);
        w.join(51, Class::His, true);
        assert!(w.may_enter(51, now, None));
        w.admit(51, now);
        w.join(52, Class::His, true);
        w.admit(52, now);
        w.join(53, Class::His, true);
        assert_eq!(w.in_flight(), WIRE_LONG_CEILING);
        assert!(!w.may_enter(53, now, None), "never past the ceiling");
    }

    #[test]
    fn the_lane_in_front_matches_host_and_lane_and_is_not_his_while_hidden() {
        let _serial = crate::wire_gate::test_serial();
        set_front_lane(Some("box.example"), Some("same-name"));
        assert!(is_front_lane("box.example", "same-name"));
        assert!(!is_front_lane("", "same-name"), "the same name on the estate server is another lane");
        assert!(!is_front_lane("other.example", "same-name"));
        set_window_visible(false);
        assert!(!is_front_lane("box.example", "same-name"), "a hidden window has no lane in front");
        set_window_visible(true);
        assert!(is_front_lane("box.example", "same-name"));
        set_front_lane(None, None);
    }

    #[test]
    fn a_panic_between_joining_the_queue_and_a_place_leaves_the_queue_empty() {
        let _serial = crate::wire_gate::test_serial();
        let key = "/tmp/wire-gate-test-panic.s";
        PANIC_AFTER_JOIN.with(|p| p.set(true));
        let caught = std::panic::catch_unwind(|| enter_as(key, false, Class::His));
        assert!(caught.is_err(), "the test's panic happened");
        assert_eq!(wire_snapshot(key).1, 0, "the ticket left the queue");
        let place = enter_as(key, false, Class::Background).expect("the next call is not held up");
        drop(place);
        reset_for_test(key);
    }

    #[test]
    fn a_background_call_that_waited_five_seconds_goes_in_his_order() {
        let _serial = crate::wire_gate::test_serial();
        let t0 = Instant::now();
        let mut w = Wire::default();
        for id in 0..WIRE_BAR as u64 {
            w.join_at(id, Class::His, false, t0);
            w.admit(id, t0);
        }
        w.join_at(50, Class::Background, false, t0);
        let later = t0 + BACKGROUND_AGE + Duration::from_millis(1);
        w.join_at(51, Class::His, false, later);
        w.release(false);
        assert!(w.may_enter(50, later, None), "the aged background read goes first, by its place in the queue");
        assert!(!w.may_enter(51, later, None));

        let mut fresh = Wire::default();
        for id in 0..WIRE_BAR as u64 {
            fresh.join_at(id, Class::His, false, t0);
            fresh.admit(id, t0);
        }
        fresh.join_at(60, Class::Background, false, t0);
        fresh.join_at(61, Class::His, false, t0 + Duration::from_secs(1));
        fresh.release(false);
        let soon = t0 + Duration::from_secs(1);
        assert!(fresh.may_enter(61, soon, None));
        assert!(!fresh.may_enter(60, soon, None));
    }

    #[test]
    fn the_listing_takes_the_next_free_place_ahead_of_calls_already_waiting() {
        let _serial = crate::wire_gate::test_serial();
        // The pure rule: ahead keeps no place of its own, it only takes the next one that frees.
        let t0 = Instant::now();
        let soon = t0 + Duration::from_secs(1);
        let mut w = Wire::default();
        for id in 0..WIRE_BAR as u64 {
            w.join_at(id, Class::His, false, t0);
            w.admit(id, t0);
        }
        w.join_at(40, Class::His, false, t0);
        w.join_ahead_at(41, Class::His, false, soon);
        assert!(!w.may_enter(41, soon, None), "a full wire stays full: ahead is an order, never a kept place");
        w.release(false);
        assert!(w.may_enter(41, soon, None), "the listing takes the place that freed");
        assert!(!w.may_enter(40, soon, None), "the document read that waited first waits one place more");

        let mut b = Wire::default();
        for id in 0..WIRE_BAR as u64 {
            b.join_at(id, Class::His, false, t0);
            b.admit(id, t0);
        }
        b.join_at(50, Class::His, false, t0);
        b.join_ahead_at(51, Class::Background, false, t0);
        b.release(false);
        assert!(b.may_enter(50, t0, None));
        assert!(!b.may_enter(51, t0, None));

        // Through the process gate: the flag is read at the join, and put back after.
        let key = unique("ahead");
        let mut held: Vec<_> = (0..WIRE_BAR).map(|_| enter_as(&key, false, Class::His).unwrap()).collect();
        let settle = |want: usize| {
            let until = Instant::now() + Duration::from_secs(3);
            while wire_snapshot(&key).1 != want && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(5));
            }
            assert_eq!(wire_snapshot(&key).1, want, "waiting calls");
        };
        let k1 = key.clone();
        let first = std::thread::spawn(move || enter_within(&k1, false, Class::His, Duration::from_secs(5)));
        settle(1);
        let k2 = key.clone();
        let second = std::thread::spawn(move || {
            let place = ahead_in_queue(|| enter_within(&k2, false, Class::His, Duration::from_secs(5)));
            let restored = !AHEAD.with(Cell::get);
            (place, restored)
        });
        settle(2);
        drop(held.pop());
        settle(1);
        let (place, restored) = second.join().expect("the ahead call ends");
        assert!(place.is_ok(), "the listing got the place that freed: {place:?}");
        assert!(restored, "the flag is put back when the call returns");
        std::thread::sleep(Duration::from_millis(100));
        assert!(!first.is_finished(), "the call that waited first is still waiting, the listing holds the place");
        drop(held.pop());
        assert!(first.join().expect("the first call ends").is_ok());
        drop(place);
        drop(held);
        assert!(!AHEAD.with(Cell::get), "this thread never ran ahead");
    }

    #[test]
    fn long_lived_calls_never_take_the_short_places() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        for id in 0..2u64 {
            w.join(id, Class::His, true);
            assert!(w.may_enter(id, now, None), "a long lived call has a share of its own");
            w.admit(id, now);
        }
        w.join(10, Class::His, true);
        assert!(!w.may_enter(10, now, None), "a third fetch waits for its share, never a short place");
        for id in 20..20 + WIRE_BAR as u64 {
            w.join(id, Class::His, false);
            assert!(w.may_enter(id, now, None), "short place {id} is free while two fetches run");
            w.admit(id, now);
        }
        w.join(30, Class::His, false);
        assert!(!w.may_enter(30, now, None));
        assert_eq!(w.in_flight(), WIRE_LONG_CEILING);
        // Lowered to four: three short places and one long.
        let mut low = Wire::default();
        low.refused(5, now);
        assert_eq!(low.caps(now), (3, 1, 4));
    }

    #[test]
    fn a_refusal_lowers_the_bar_and_it_climbs_back_one_place_a_step() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        w.refused(5, now);
        assert_eq!(w.bar(now), 4);
        assert_eq!(w.bar(now + RAISE_STEP), 5);
        assert_eq!(w.bar(now + RAISE_STEP * 2), WIRE_BAR);
        assert_eq!(w.bar(now + RAISE_STEP * 9), WIRE_BAR, "never above the bar");
        // A server that takes only two is found by itself, and the floor holds at one.
        let mut small = Wire::default();
        small.refused(3, now);
        small.refused(2, now);
        assert_eq!(small.bar(now), 1);
        small.refused(1, now);
        assert_eq!(small.bar(now), WIRE_FLOOR);
        assert_eq!(small.caps(now).2, WIRE_FLOOR, "a pushed back server gets no room above the bar");
    }

    #[test]
    fn a_wake_lets_his_reads_through_first_and_spreads_background_calls_out() {
        let _serial = crate::wire_gate::test_serial();
        let woke = Instant::now();
        let mut w = Wire::default();
        w.join(1, Class::Background, false);
        w.join(2, Class::Background, false);
        w.join(3, Class::Background, false);
        w.join(9, Class::His, false);
        assert!(w.may_enter(9, woke, Some(woke)));
        w.admit(9, woke);
        assert!(w.may_enter(1, woke, Some(woke)), "the first background call after a wake goes at once");
        w.admit(1, woke);
        assert!(!w.may_enter(2, woke + Duration::from_millis(100), Some(woke)), "the next waits its stagger");
        assert!(w.may_enter(2, woke + WAKE_STAGGER, Some(woke)));
        w.admit(2, woke + WAKE_STAGGER);
        // Outside the window there is no stagger.
        let late = woke + WAKE_WINDOW + Duration::from_millis(1);
        assert!(w.may_enter(3, late, Some(woke)));
    }

    #[test]
    fn the_journal_line_names_counts_only_and_is_rate_limited() {
        let _serial = crate::wire_gate::test_serial();
        let now = Instant::now();
        let mut w = Wire::default();
        assert_eq!(w.line("shared", now), None, "nothing to say");
        w.refused(10, now);
        let line = w.line("shared", now).expect("a refusal is said");
        assert_eq!(line, "SIMUX wire: shared connection, 0 in flight, 0 waiting, bar 5, 1 refused since the last line");
        w.refused(10, now);
        assert_eq!(w.line("shared", now + Duration::from_secs(1)), None, "one line a minute");
        assert!(w.line("shared", now + SAY_GAP).is_some());
        let mut q = Wire::default();
        for id in 0..SAY_QUEUE_AT as u64 {
            q.join(id, Class::Background, false);
        }
        assert!(q.line("inbox", now).unwrap().starts_with("SIMUX wire: inbox connection, 0 in flight, 8 waiting"));
    }

    #[test]
    fn the_gate_never_lets_more_than_the_bar_through_and_gives_places_back() {
        let _serial = crate::wire_gate::test_serial();
        let key = unique("bar");
        let most = Arc::new(AtomicUsize::new(0));
        let now = Arc::new(AtomicUsize::new(0));
        let threads: Vec<_> = (0..20)
            .map(|_| {
                let (key, most, now) = (key.clone(), Arc::clone(&most), Arc::clone(&now));
                std::thread::spawn(move || {
                    let _place = enter(&key, false).expect("a place");
                    let n = now.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(n, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(20));
                    now.fetch_sub(1, Ordering::SeqCst);
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        let most = most.load(Ordering::SeqCst);
        assert!((1..=WIRE_BAR).contains(&most), "at most the bar at once, saw {most}");
        assert_eq!(wire_snapshot(&key).0, 0, "every place was given back");
        reset_for_test(&key);
    }

    #[test]
    fn a_class_set_for_a_call_is_put_back_after_it() {
        let _serial = crate::wire_gate::test_serial();
        assert_eq!(current_class(), Class::Background);
        let inner = as_his_act(|| {
            let nested = his_act_if(false, current_class);
            (current_class(), nested)
        });
        assert_eq!(inner, (Class::His, Class::His));
        assert_eq!(current_class(), Class::Background);
        set_front_lane(Some("box.example"), Some("front-lane-test"));
        assert_eq!(for_lane("box.example", "front-lane-test", current_class), Class::His);
        assert_eq!(for_lane("box.example", "another-lane", current_class), Class::Background);
        set_front_lane(None, None);
        assert!(!is_front_lane("box.example", "front-lane-test"));
    }

    #[test]
    fn off_the_worker_runs_outside_a_runtime_and_on_a_current_thread_runtime() {
        let _serial = crate::wire_gate::test_serial();
        assert_eq!(off_the_worker(|| 7), 7);
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        assert_eq!(rt.block_on(async { off_the_worker(|| 8) }), 8);
        let multi = tokio::runtime::Builder::new_multi_thread().worker_threads(1).build().unwrap();
        // One worker, held by a blocking call: a second task still runs, because the call handed its worker back.
        let answer = multi.block_on(async {
            let held = tokio::spawn(async { off_the_worker(|| std::thread::sleep(Duration::from_millis(1500))) });
            tokio::task::yield_now().await;
            let quick = tokio::spawn(async { Instant::now() });
            let started = Instant::now();
            let at = quick.await.unwrap();
            held.await.unwrap();
            at.saturating_duration_since(started)
        });
        assert!(answer < Duration::from_millis(1000), "the quick task waited {answer:?}");
    }
}
