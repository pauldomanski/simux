use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::transport::{host_command_argv_with, is_local_host, needs_ssh, HostKind};
use crate::docfetch;
use crate::{
    host_spec, remote_path, resolve_program, run_capture, ssh_bin, stderr_line, unquotable,
    doc_read_max, HostSpec, RemoteDoc,
};

/// The doc read's deadline, matched to the uncached reader's own.
const DOC_TIMEOUT: Duration = Duration::from_secs(25);

/// A stamp read is a stat and nothing else, so it gets a stat's patience: long
/// enough for a cold handshake on a slow link, far short of a document read.
const STAMP_TIMEOUT: Duration = Duration::from_secs(12);

/// The largest transcript range one beat may pull from a seat host.
///
/// A transcript grows without a document ceiling and can hold large tool
/// results. Chat follows its append only edge, so one bounded range is the
/// useful unit and pulling the whole file would be both slower and less safe.
pub const TRANSCRIPT_TAIL_MAX_BYTES: u32 = 256 * 1024;

/// A transcript range is a small text read over the held document socket.
const TRANSCRIPT_TAIL_TIMEOUT: Duration = Duration::from_secs(12);

/// One bounded range from a CLI session transcript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteTranscriptTail {
    TransportMissing,
    Unavailable { detail: String },
    Tail {
        /// The first byte returned from the file.
        offset: u64,
        /// The file size measured before the range was read.
        size: u64,
        /// At most [`TRANSCRIPT_TAIL_MAX_BYTES`] bytes, base64 encoded.
        base64: String,
    },
}

/// How much of the operator's disk the cache may hold before the oldest entries
/// are dropped. Four megabytes is the doc ceiling and thirty two an HTML page's,
/// so this is roughly sixty four whole documents at their largest, eight whole
/// pages, and many thousands of either at their real size.
pub const DOC_CACHE_MAX_BYTES: u64 = 256 * 1024 * 1024;

/// How long OpenSSH keeps a master alive with nothing riding it. Five minutes
/// covers a reading session without leaving a socket open all day.
pub const CONTROL_PERSIST_SECONDS: u32 = 300;

/// Seconds between keepalive probes on a held SSH connection.
pub const CONTROL_ALIVE_INTERVAL_SECONDS: u32 = 15;

/// Unanswered probes allowed before the held SSH connection closes.
pub const CONTROL_ALIVE_COUNT_MAX: u32 = 6;

/// The listing's own held master: how long it stays up with nothing riding it, in seconds.
pub const INBOX_PERSIST_SECONDS: u32 = 120;

/// Delay before reclaiming a control socket whose process has disappeared.
const ORPHAN_GRACE_SECONDS: u64 = 30;

/// The longest a control socket path may be before the flags are left off.
///
/// A unix domain socket path is capped at 108 bytes on Linux and 104 on macOS,
/// and OpenSSH appends a seventeen character random suffix while it is standing
/// the master up. MEASURED, not guessed: a path over the cap makes ssh exit 255
/// with "ControlPath too long" and a path whose directory is missing makes it
/// exit 255 with "cannot bind". Either one would turn a working document read
/// into a dead one, so the flags are omitted rather than risked.
const CONTROL_PATH_MAX: usize = 86;

/// The socket file name's own width: a sixteen character hash and `.s`.
const CONTROL_SOCKET_NAME_LEN: usize = 18;

/// Where the sockets go when the cache root's own path is too long to hold
/// them. One fixed name in the operator's home, dotted so it does not clutter a
/// listing, and short because shortness is the whole reason it exists.
const CONTROL_FALLBACK_DIR: &str = ".dmux-ssh";

/// Allow an explicit private directory for SSH control sockets when the app data path is too long.
const CONTROL_DIR_ENV: &str = "DMUX_SSH_CONTROL_DIR";

/// Would a socket in this directory fit under the ceiling?
///
/// Asked of the DIRECTORY rather than of a finished path, because the answer
/// has to be the same for every endpoint: the socket's name is a fixed width
/// hash, so the directory decides on its own and no endpoint can be the one
/// that overflows.
fn socket_fits(dir: &Path) -> bool {
    match dir.to_str() {
        // The separator plus the name.
        Some(path) => path.len() + 1 + CONTROL_SOCKET_NAME_LEN <= CONTROL_PATH_MAX,
        None => false,
    }
}

/// One file's identity as the far side reports it.
///
/// `mtime` is kept as the far side's own STRING rather than a number because
/// its precision is the far side's business: GNU prints `1775808712.507000000`
/// and BSD prints `1775808712`, and this side only ever asks whether the two
/// spellings are equal. `seconds` is where an ORDER is needed, and that is one
/// caller: local first, which has to know whether the Mac's copy is at or newer
/// than the host's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocStamp {
    pub mtime: String,
    pub size: u64,
}

impl DocStamp {
    /// The modification time as a number, for the one caller that needs an
    /// order rather than an equality. An unparseable stamp answers zero, which
    /// reads as the oldest possible file and therefore never wins a comparison
    /// it has not earned.
    pub fn seconds(&self) -> f64 {
        self.mtime.parse::<f64>().unwrap_or(0.0)
    }

    /// Is this stamp safe to put in a remote command, and does it look like a
    /// stat at all?
    ///
    /// The value came off a far side once and then sat in a JSON file on this
    /// disk, which is a file a hand, a test or a future writer can reach. It
    /// goes back out inside single quotes in a shell command, so it is
    /// WHITELISTED to digits and dots rather than escaped. A stamp that fails
    /// this reads as no stamp at all: the read is a full one and nothing is
    /// lost but a cache hit.
    fn sendable(&self) -> bool {
        !self.mtime.is_empty()
            && self.mtime.len() <= 32
            && self.mtime.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    }
}

/// What a stamp read answers, for the surface that asks which copy is newer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteStamp {
    TransportMissing,
    Unavailable { detail: String },
    Stamp { mtime: String, seconds: f64, size: u64 },
}

/* ---------- the cache on disk ---------- */

/// One cached document's record, beside the bytes it describes.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Entry {
    /// The host field the read was made against, stored so a hash collision is
    /// a MISS and never another machine's file.
    host: String,
    /// The path, stored for the same reason.
    path: String,
    mtime: String,
    /// The file's own size on the far side, in bytes.
    size: u64,
    /// How many bytes the payload file holds. Base64, so about four thirds of
    /// `size`; kept separately because it is what the ceiling is measured in
    /// and what a truncated payload is caught by.
    held: u64,
    /// When this entry was last served or written, epoch seconds. The sweep
    /// drops the oldest by this field, so a document read every morning
    /// outlives one read once.
    used: u64,
}

/// A bounded content cache under one directory.
///
/// EVERY OPERATION IS BEST EFFORT AND NONE OF THEM THROW. A cache that cannot
/// be read is a cache miss, a cache that cannot be written is a read that was
/// not saved, and both of those are slow rather than wrong. The one thing this
/// must never do is hand back a document that is not the file it was asked for,
/// which is why the host and path are verified out of the record itself.
#[derive(Debug, Clone)]
pub struct DocCache {
    root: PathBuf,
    ceiling: u64,
}

impl DocCache {
    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into(), ceiling: DOC_CACHE_MAX_BYTES }
    }

    /// The same cache with a stated ceiling. The bound is the whole of what a
    /// test needs to drive, and driving it with 256 MB of real files would be
    /// a test nobody runs.
    pub fn with_ceiling(root: impl Into<PathBuf>, ceiling: u64) -> Self {
        Self { root: root.into(), ceiling }
    }

    /// Make the directories and say whether they are there. A cache whose root
    /// cannot be created answers false and every caller degrades to the plain
    /// uncached read.
    pub fn ready(&self) -> bool {
        fs::create_dir_all(&self.root).is_ok() && fs::create_dir_all(self.control_dir()).is_ok()
    }

    pub fn control_dir(&self) -> PathBuf {
        self.control_dir_with(
            std::env::var_os("HOME").map(PathBuf::from),
            std::env::var_os(CONTROL_DIR_ENV).map(PathBuf::from),
        )
    }

    /// The same choice with the home as an argument, which is the whole
    /// testable seam: `control_dir` reads the process HOME and nothing else
    /// differs. The crate spells `host_spec_with_home` the same way and for the
    /// same reason, that a test which sets HOME sets it for every other test in
    /// the process.
    pub fn control_dir_with_home(&self, home: Option<PathBuf>) -> PathBuf {
        self.control_dir_with(home, None)
    }

    /// The same choice again with the operator's named directory as a second
    /// argument, so that the whole decision stays one pure function that a test
    /// can drive without touching the process environment.
    ///
    /// THE NAMED DIRECTORY WINS WHEN IT FITS, even over a root that would also
    /// have fitted. An operator who names one has said where the socket goes,
    /// and a seam that is silently overruled by the ordinary case is no seam.
    /// It loses the moment it does NOT fit, because the ceiling is the kernel's
    /// and nobody may opt out of it.
    pub fn control_dir_with(&self, home: Option<PathBuf>, named: Option<PathBuf>) -> PathBuf {
        let inside = self.root.join("ssh");
        if let Some(named) = named {
            if socket_fits(&named) {
                return named;
            }
        }
        if socket_fits(&inside) {
            return inside;
        }
        match home.map(|home| home.join(CONTROL_FALLBACK_DIR)) {
            // A home so long that even this overflows is no better than the
            // root, so the answer stays the root's and the flags come off.
            Some(fallback) if socket_fits(&fallback) => fallback,
            _ => inside,
        }
    }

    fn meta_path(&self, host: &str, path: &str) -> PathBuf {
        self.root.join(format!("{}.json", key(host, path)))
    }

    fn body_path(&self, host: &str, path: &str) -> PathBuf {
        self.root.join(format!("{}.b64", key(host, path)))
    }

    fn record(&self, host: &str, path: &str) -> Option<Entry> {
        let raw = fs::read_to_string(self.meta_path(host, path)).ok()?;
        let entry: Entry = serde_json::from_str(&raw).ok()?;
        // A matching hash can still refer to a different document. Verify the host and path before
        // using a cached entry.
        if entry.host != host || entry.path != path {
            return None;
        }
        Some(entry)
    }

    /// The stamp this cache holds for one file, or nothing.
    pub fn held(&self, host: &str, path: &str) -> Option<DocStamp> {
        let entry = self.record(host, path)?;
        let stamp = DocStamp { mtime: entry.mtime, size: entry.size };
        /* A HELD STAMP IS ONLY WORTH SENDING IF ITS BYTES ARE STILL THERE.
         * Answering FRESH over a payload the sweep has taken would cost a
         * second round trip to recover from, which is the cost this file
         * exists to remove. */
        if !self.body_path(host, path).is_file() || !stamp.sendable() {
            return None;
        }
        Some(stamp)
    }

    /// The cached payload, base64 exactly as the far side sent it.
    pub fn serve(&self, host: &str, path: &str) -> Option<String> {
        let entry = self.record(host, path)?;
        let body = fs::read_to_string(self.body_path(host, path)).ok()?;
        /* A HALF WRITTEN PAYLOAD IS NOT THE FILE. The write below renames a
         * finished temp file into place, so this should never fire; it is here
         * because a truncated document drawn as a whole one is exactly the lie
         * the doc pane exists not to tell. */
        if body.len() as u64 != entry.held {
            return None;
        }
        self.touch(host, path, entry);
        Some(body)
    }

    /// Mark an entry as used, so the sweep drops what nobody reads.
    ///
    /// Rewritten at most once a minute per entry. The record is a few hundred
    /// bytes and a serve is already a disk read, but a document opened in a
    /// loop should not become a write in a loop.
    fn touch(&self, host: &str, path: &str, mut entry: Entry) {
        let now = now_seconds();
        if now.saturating_sub(entry.used) < 60 {
            return;
        }
        entry.used = now;
        let _hold = hold_cache();
        let _ = write_atomic(&self.meta_path(host, path), serde_json::to_string(&entry).unwrap_or_default().as_bytes());
    }

    pub fn put(&self, host: &str, path: &str, stamp: &DocStamp, body: &str) {
        if !self.ready() {
            return;
        }
        let _hold = hold_cache();
        if write_atomic(&self.body_path(host, path), body.as_bytes()).is_err() {
            return;
        }
        let entry = Entry {
            host: host.to_string(),
            path: path.to_string(),
            mtime: stamp.mtime.clone(),
            size: stamp.size,
            held: body.len() as u64,
            used: now_seconds(),
        };
        let Ok(json) = serde_json::to_string(&entry) else { return };
        if write_atomic(&self.meta_path(host, path), json.as_bytes()).is_err() {
            /* The payload without its record is unreachable and would sit
             * there forever, so it goes now rather than waiting for a sweep. */
            let _ = fs::remove_file(self.body_path(host, path));
            return;
        }
        self.sweep_held();
    }

    /// Drop the oldest entries until the cache is under its ceiling, and clear
    /// any payload whose record is gone.
    pub fn sweep(&self) {
        let _hold = hold_cache();
        self.sweep_held();
    }

    /// The sweep itself, for a caller that is already holding the write lock.
    /// Never call it without one: it deletes files another writer may be in the
    /// middle of putting there.
    fn sweep_held(&self) {
        let Ok(dir) = fs::read_dir(&self.root) else { return };
        let mut held: Vec<(u64, u64, PathBuf, PathBuf)> = Vec::new();
        let mut bodies: HashMap<String, PathBuf> = HashMap::new();
        let mut records: HashSet<String> = HashSet::new();
        let mut metas: Vec<(String, PathBuf)> = Vec::new();
        let mut temps: Vec<PathBuf> = Vec::new();
        for item in dir.flatten() {
            let path = item.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
            if name.ends_with(".tmp") {
                temps.push(path);
            } else if let Some(stem) = name.strip_suffix(".b64") {
                bodies.insert(stem.to_string(), path);
            } else if let Some(stem) = name.strip_suffix(".json") {
                metas.push((stem.to_string(), path));
            }
        }
        let mut total: u64 = 0;
        for (stem, meta) in metas {
            let Ok(raw) = fs::read_to_string(&meta) else { continue };
            let Ok(entry) = serde_json::from_str::<Entry>(&raw) else {
                let _ = fs::remove_file(&meta);
                continue;
            };
            let Some(body) = bodies.get(&stem).cloned() else {
                // A record with no payload is dead weight and a miss anyway.
                let _ = fs::remove_file(&meta);
                continue;
            };
            records.insert(stem);
            total = total.saturating_add(entry.held);
            held.push((entry.used, entry.held, meta, body));
        }
        /* A PAYLOAD NOBODY RECORDS is unreachable and nothing can ever serve
         * it, so it goes. NOT WHILE IT IS STILL WARM, THOUGH: a payload written
         * moments ago with no record yet is far more likely to be another
         * writer between its two writes than a leftover, and deleting it is
         * exactly the defect this round repaired. Inside this process the hold
         * above already makes that impossible; the age is what covers a second
         * process, and a leftover really is old. */
        for (stem, body) in bodies {
            if !records.contains(&stem) && !written_recently(&body) {
                let _ = fs::remove_file(body);
            }
        }
        // The same for a temp file a crash left between its write and its
        // rename. A live one belongs to a writer and is younger than the grace.
        for temp in temps {
            if !written_recently(&temp) {
                let _ = fs::remove_file(temp);
            }
        }
        if total <= self.ceiling {
            return;
        }
        held.sort_by_key(|(used, _, _, _)| *used);
        for (_, bytes, meta, body) in held {
            if total <= self.ceiling {
                break;
            }
            let _ = fs::remove_file(&meta);
            let _ = fs::remove_file(&body);
            total = total.saturating_sub(bytes);
        }
    }

    /// How many payload bytes the cache holds. For the bound's own proof.
    pub fn bytes_held(&self) -> u64 {
        let Ok(dir) = fs::read_dir(&self.root) else { return 0 };
        dir.flatten()
            .filter(|item| {
                item.path().extension().and_then(|e| e.to_str()) == Some("b64")
            })
            .filter_map(|item| item.metadata().ok())
            .map(|m| m.len())
            .sum()
    }
}

fn open(root: Option<&Path>) -> Option<DocCache> {
    let cache = DocCache::at(root?);
    if cache.ready() {
        Some(cache)
    } else {
        None
    }
}

/// FNV-1a over the host and the path. Small, dependency free, and its
/// collisions are handled by the record rather than by the hash.
fn key(host: &str, path: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in host.as_bytes().iter().chain([0u8].iter()).chain(path.as_bytes().iter()) {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn now_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Serialize cache writes and eviction within this process. A write updates both the
/// payload and its record, and eviction examines the whole directory. Network reads
/// happen outside the lock.
fn cache_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Take the write hold. A poisoned lock is still a usable one here: the data it
/// guards is on disk and every operation over it is best effort, so a panicking
/// writer must not turn the cache off for the rest of the session.
fn hold_cache() -> MutexGuard<'static, ()> {
    match cache_lock().lock() {
        Ok(hold) => hold,
        Err(poisoned) => poisoned.into_inner(),
    }
}

/// Was this file written inside the orphan grace? A file that cannot be stated
/// is not recent, and a stamp in the future is a clock that moved rather than
/// an invitation to delete somebody's bytes.
fn written_recently(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else { return false };
    let Ok(at) = meta.modified() else { return true };
    match at.elapsed() {
        Ok(since) => since < Duration::from_secs(ORPHAN_GRACE_SECONDS),
        Err(_) => true,
    }
}

/// A number no other temp file in this process shares.
fn ticket() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// Rename a complete file into place. The full name, process ID and ticket keep
/// concurrent writers distinct. Eviction removes temporary files left by a crash.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("entry");
    let tmp = path.with_file_name(format!("{name}.{}.{}.tmp", std::process::id(), ticket()));
    fs::write(&tmp, bytes)?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/* ---------- one held connection per host ---------- */

/// Include the SSH target, port and identity in the connection key.
fn endpoint(spec: &HostSpec) -> String {
    let port = spec.port.map(|p| p.to_string()).unwrap_or_default();
    let identity = spec.identity.clone().unwrap_or_default();
    format!("{}\u{0}{port}\u{0}{identity}", spec.target)
}

/// The ssh options that make every read after the first ride one socket.
///
/// ONE SOCKET PER ENDPOINT, NOT PER HOST NAME. See [`endpoint`]. The name is a
/// fixed width hash of that string, so the path's length is the same whatever
/// the endpoint is and the ceiling below is decided by the cache root alone,
/// which is what makes the refusal by construction rather than by luck.
///
/// EMPTY IS A LAWFUL ANSWER and it is the honest one whenever the socket cannot
/// be placed: no cache root, a directory that would not make, or a path at the
/// unix socket ceiling. ssh exits 255 rather than degrading when a ControlPath
/// is unusable, so a read that could not be made faster is made plainly instead
/// of made broken.
pub fn control_flags(cache: Option<&DocCache>, spec: &HostSpec) -> Vec<String> {
    control_flags_with(
        cache,
        spec,
        std::env::var_os("HOME").map(PathBuf::from),
        std::env::var_os(CONTROL_DIR_ENV).map(PathBuf::from),
    )
}

/// The same flags with the home as an argument, which is the testable seam for
/// the one branch `control_flags` cannot reach on a machine whose home is
/// short: nowhere at all to put a socket.
pub fn control_flags_with_home(
    cache: Option<&DocCache>,
    spec: &HostSpec,
    home: Option<PathBuf>,
) -> Vec<String> {
    control_flags_with(cache, spec, home, None)
}

/// The same flags again with the operator's named socket directory, which is
/// what [`CONTROL_DIR_ENV`] carries. Production passes None for it through
/// `control_flags_with_home`; only a caller that has set the variable, which
/// today means the real app walk, ever reaches the named branch.
pub fn control_flags_with(
    cache: Option<&DocCache>,
    spec: &HostSpec,
    home: Option<PathBuf>,
    named: Option<PathBuf>,
) -> Vec<String> {
    control_flags_variant(cache, spec, home, named, None, CONTROL_PERSIST_SECONDS, CONTROL_ALIVE_INTERVAL_SECONDS, CONTROL_ALIVE_COUNT_MAX)
}

/// The inbox listing's own held master: a socket of its own (`<hash>-inbox.s`) so a listing never queues behind
/// the document or chat reads on the shared master (nor they behind it), kept for two minutes, with the
/// listing's own keepalive of ten seconds three times. Compression stays on, as the listing has always had it.
pub fn inbox_control_flags_with(
    cache: Option<&DocCache>,
    spec: &HostSpec,
    home: Option<PathBuf>,
    named: Option<PathBuf>,
) -> Vec<String> {
    control_flags_variant(cache, spec, home, named, Some("inbox"), INBOX_PERSIST_SECONDS, 10, 3)
}

/// [`inbox_control_flags_with`] on this process's held root, empty outside the app.
pub fn inbox_held_flags(spec: &HostSpec) -> Vec<String> {
    let Some(Some(root)) = HELD_ROOT.get() else { return Vec::new() };
    let Some(cache) = open(Some(root.as_path())) else { return Vec::new() };
    inbox_control_flags_with(
        Some(&cache),
        spec,
        std::env::var_os("HOME").map(PathBuf::from),
        std::env::var_os(CONTROL_DIR_ENV).map(PathBuf::from),
    )
}

#[allow(clippy::too_many_arguments)]
fn control_flags_variant(
    cache: Option<&DocCache>,
    spec: &HostSpec,
    home: Option<PathBuf>,
    named: Option<PathBuf>,
    variant: Option<&str>,
    persist: u32,
    alive_interval: u32,
    alive_count: u32,
) -> Vec<String> {
    let Some(cache) = cache else { return Vec::new() };
    let dir = cache.control_dir_with(home, named);
    if !dir.is_dir() {
        return Vec::new();
    }
    let suffix = variant.map(|v| format!("-{v}")).unwrap_or_default();
    let socket = dir.join(format!("{}{suffix}.s", key("control", &endpoint(spec))));
    let Some(socket) = socket.to_str() else { return Vec::new() };
    if socket.len() > CONTROL_PATH_MAX {
        return Vec::new();
    }
    vec![
        "-o".to_string(),
        "ControlMaster=auto".to_string(),
        "-o".to_string(),
        format!("ControlPath={socket}"),
        "-o".to_string(),
        format!("ControlPersist={persist}"),
        // Keepalive probes detect a dead SSH master before later reads wait on the same connection.
        "-o".to_string(),
        format!("ServerAliveInterval={alive_interval}"),
        "-o".to_string(),
        format!("ServerAliveCountMax={alive_count}"),
        // SSH compression applies to the whole connection, including subsequent reads on the control
        // socket.
        "-o".to_string(),
        "Compression=yes".to_string(),
    ]
}

/* ---------- the held connection, for every other seam ---------- */

/// Where this process holds its masters, set once when the app starts.
///
/// WHY A PROCESS WIDE REGISTER RATHER THAN AN ARGUMENT. The cache root is the
/// platform's app data directory and only the Tauri layer can ask for it, which
/// is why the four document readers take it as a parameter: they are Tauri
/// commands and the handle is right there. The thirty other host queries in this
/// crate are not. Threading an `Option<&Path>` through every one of them, and
/// through every test that calls them, would be thirty signature changes to say
/// one thing that is true of the whole process. The app sets this once at
/// startup; anything that never sets it, which is every test in this crate and
/// every caller of the library that is not the app, keeps the plain dial it had.
static HELD_ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Name the directory this process may hold its ssh masters under.
///
/// The first call wins and later calls are ignored, which is what makes this
/// safe to call from a startup path that may run more than once. `None` is a
/// lawful argument and means the platform gave no data directory, so nothing is
/// held and every query dials as it did before this round.
pub fn hold_connections_under(root: Option<PathBuf>) {
    let _ = HELD_ROOT.set(root);
}

/// The ssh options that put ONE host query on the connection this process
/// already holds for that endpoint.
///
/// EMPTY IS STILL THE LAWFUL ANSWER, for every reason [`control_flags`] gives
/// and one more: a process that never named a root has no held connection to
/// offer. The caller puts these on the argv and does not branch on them.
pub fn held_flags(spec: &HostSpec) -> Vec<String> {
    let Some(Some(root)) = HELD_ROOT.get() else { return Vec::new() };
    let Some(cache) = open(Some(root.as_path())) else { return Vec::new() };
    control_flags(Some(&cache), spec)
}

/* ---------- the remote command ---------- */

/// What the far side is asked to do.
enum Ask<'a> {
    /// The stamp alone: no bytes, whatever the answer.
    Stamp,
    /// The stamp and the bytes, unless the stamp matches what is held.
    Document(Option<&'a DocStamp>),
}

/// The one remote script this file sends, in both its shapes.
///
/// THE SIZE REFUSAL IS WORD FOR WORD THE UNCACHED READER'S. `lib/doc.ts`
/// parses that sentence to learn a file's size without transferring it, which
/// is how an upload proves it landed, so the wording is a contract and not a
/// message.
///
/// THE STAT IS TRIED TWICE ON PURPOSE. GNU prints nanoseconds for `%.9Y` and
/// refuses `-f`; BSD prints seconds for `%m` and refuses `-c`. Whichever the
/// far side is, the same command gets the best stamp that host can give.
fn remote_script(path: &str, ask: &Ask) -> String {
    let quoted = remote_path(path);
    /* The ceiling is the PATH's: an HTML page may carry its pictures inline up
     * to `HTML_READ_MAX`, every other file is held to `DOC_READ_MAX`. */
    let max = doc_read_max(path);
    let mut script = format!(
        "p={quoted}; \
         if [ ! -f \"$p\" ]; then echo 'DMUX-ERR no such file on this host'; exit 0; fi; \
         if [ ! -r \"$p\" ]; then echo 'DMUX-ERR that file is not readable'; exit 0; fi; \
         sz=$(wc -c < \"$p\" | tr -d ' '); \
         if [ \"$sz\" -gt {max} ]; then \
           echo \"DMUX-ERR that file is ${{sz}} bytes, over the {max} a doc pane will draw\"; exit 0; fi; \
         mt=$(stat -c %.9Y \"$p\" 2>/dev/null || stat -f %m \"$p\" 2>/dev/null || echo 0); "
    );
    if let Ask::Document(held) = ask {
        /* THE HELD STAMP DECIDES FRESHNESS WHERE THE FILE IS, inside the one
         * command that would otherwise have sent it. A dash is the standing
         * sentinel for nothing held: a stat prints digits, so a dash can never
         * be equal to one. */
        let (mtime, size) = match held.filter(|s| s.sendable()) {
            Some(stamp) => (stamp.mtime.clone(), stamp.size.to_string()),
            None => ("-".to_string(), "-".to_string()),
        };
        script.push_str(&format!(
            "if [ \"$mt\" = '{mtime}' ] && [ \"$sz\" = '{size}' ]; then echo 'DMUX-FRESH'; exit 0; fi; "
        ));
    }
    script.push_str("echo \"DMUX-STAMP $mt $sz\"; ");
    if matches!(ask, Ask::Document(_)) {
        script.push_str("base64 < \"$p\"");
    } else {
        script.push_str(":");
    }
    script
}

/// The whole argv for one doc read against one host.
fn doc_argv(cache: Option<&DocCache>, host: &str, script: String) -> Result<Vec<String>, String> {
    let spec = host_spec(host)?;
    let mut args: Vec<String> =
        vec!["-o".into(), "BatchMode=yes".into(), "-o".into(), "ConnectTimeout=8".into()];
    /* THE CONTROL OPTIONS GO BEFORE THE IDENTITY AND THE PORT, so the shape
     * every other reader in this crate asserts, `-i <key> -p <port> <target>`
     * followed by the remote command, is left exactly as it was. */
    args.extend(control_flags(cache, &spec));
    args.extend(spec.ssh_flags());
    args.push(spec.target);
    args.push(script);
    Ok(args)
}

/// Build a local read or an SSH read on the held connection for the selected host.
fn doc_command(
    program: &str,
    cache: Option<&DocCache>,
    host: &str,
    script: String,
) -> Result<Vec<String>, String> {
    if is_local_host(host) {
        return Ok(host_command_argv_with(program, &HostKind::Local, 8, &[], &script).argv());
    }
    let mut argv = vec![program.to_string()];
    argv.extend(doc_argv(cache, host, script)?);
    Ok(argv)
}

pub const KEPT_SUFFIX: &str = ".jsonl.gz";

/// Maximum uncompressed size accepted for a stored transcript.
pub const KEPT_OPEN_MOST: u64 = 512 << 20;

/// The session a transcript's file name names: `<session>.jsonl` or `<session>.jsonl.gz`, the session not yet proved.
pub(crate) fn transcript_session(name: &str) -> Option<&str> {
    name.strip_suffix(KEPT_SUFFIX).or_else(|| name.strip_suffix(".jsonl"))
}

fn guard_transcript_path(home: &str, path: &str) -> Result<(), String> {
    let seat_home = Path::new(home);
    let transcript = Path::new(path);
    if !seat_home.is_absolute() || !transcript.is_absolute() {
        return Err("a transcript path and its seat home must be absolute".into());
    }
    if seat_home.components().any(|part| matches!(part, Component::ParentDir))
        || transcript.components().any(|part| matches!(part, Component::ParentDir))
    {
        return Err("a transcript path may not step outside its seat home".into());
    }
    let relative = transcript
        .strip_prefix(seat_home)
        .map_err(|_| "a transcript path is outside its seat home".to_string())?;
    let parts: Vec<Component<'_>> = relative.components().collect();
    if parts.len() != 3 || parts[0].as_os_str() != "projects" {
        return Err("a transcript path must name one session under the seat home's projects directory".into());
    }
    let slug = parts[1].as_os_str().to_string_lossy();
    let file = parts[2].as_os_str().to_str().unwrap_or("");
    if slug.is_empty() || !crate::is_cli_session_id(transcript_session(file).unwrap_or("")) {
        return Err("a transcript path must name one CLI session under one project slug".into());
    }
    Ok(())
}

/// The remote half of a bounded transcript range read.
#[allow(dead_code)]
fn transcript_tail_script(home: &str, path: &str, from: Option<u64>, limit: u32) -> String {
    transcript_tail_script_padded(home, path, from, limit, false)
}

/// Extend a tail read to its byte bound while preserving the record offsets.
pub const TRANSCRIPT_PAD_PY: &str = r#"import base64, re, sys
p, start, take = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
CAP = 16 * 1024 * 1024
DATA = re.compile(rb'("data"\s*:\s*")([A-Za-z0-9+/=]{256,})(")')
with open(p, 'rb') as f:
    f.seek(start)
    want = f.read(take)
    end = start + len(want)
    if not want:
        sys.stdout.write('')
        sys.exit(0)
    lo = start
    found = False
    while lo > 0 and start - lo <= CAP:
        step = min(65536, lo)
        f.seek(lo - step)
        block = f.read(step)
        i = block.rfind(b'\n')
        if i != -1:
            lo = lo - step + i + 1
            found = True
            break
        lo -= step
    if not found and lo > 0:
        lo = start
    f.seek(end - 1)
    tail = b''
    scanned = 0
    while scanned < CAP:
        block = f.read(65536)
        if not block:
            break
        j = block.find(b'\n')
        if j != -1:
            tail += block[:j + 1]
            break
        tail += block
        scanned += len(block)
    f.seek(lo)
    region = f.read(end - 1 - lo) + tail
parts = region.split(b'\n')
last = parts.pop()
out = []
for line in parts:
    if line.startswith(b'{"type":"api-request'):
        out.append(b' ' * len(line))
    elif b'"tool_use_id"' in line:
        out.append(DATA.sub(lambda m: m.group(1) + b' ' * len(m.group(2)) + m.group(3), line))
    else:
        out.append(line)
out.append(last)
padded = b'\n'.join(out)
if len(padded) == len(region):
    region = padded
cut = region[start - lo:start - lo + len(want)]
if len(cut) != len(want):
    cut = want
sys.stdout.write(base64.b64encode(cut).decode('ascii'))
"#;

/// The range read's step for a transcript kept compressed ([`KEPT_SUFFIX`]), run once every guard has passed on the
/// `.gz` itself: it opens the transcript with `gzip -dc` into a private temporary file (removed when the script ends)
/// and points `$p` at it, so the size, the range and the pad step below read the opened bytes exactly as they read a
/// plain transcript, under the same caps. `gzip -t` proves the whole copy first, so a damaged or cut short one is named
/// in plain words and never read in part; GNU gzip's exit 2 (a warning, such as trailing bytes) counts as damaged too,
/// since only a clean copy keeps every offset true. Every form here is POSIX or carried alike by GNU and BSD tools:
/// `gzip -t`, `gzip -dc`, `mktemp` with a template ending in six X's, `head -c`, `wc -c`, `trap ... EXIT`.
fn kept_open_step() -> String {
    format!(
        "if ! command -v gzip >/dev/null 2>&1; then echo 'DMUX-ERR this host has no gzip to open an earlier session kept compressed'; exit 0; fi; \
         if ! gzip -t \"$p\" 2>/dev/null; then echo 'DMUX-ERR that earlier session was kept compressed and its copy is damaged or cut short, so it cannot be read'; exit 0; fi; \
         kept=$(mktemp \"${{TMPDIR:-/tmp}}/dmux-kept.XXXXXX\" 2>/dev/null) || {{ echo 'DMUX-ERR this host has no room to open an earlier session kept compressed'; exit 0; }}; \
         trap 'rm -f \"$kept\"' EXIT; \
         gzip -dc \"$p\" 2>/dev/null | head -c {over} > \"$kept\"; \
         if [ \"$(wc -c < \"$kept\" | tr -d ' ')\" -gt {most} ]; then echo 'DMUX-ERR that earlier session was kept compressed and is too large to open'; exit 0; fi; \
         p=$kept; ",
        over = KEPT_OPEN_MOST + 1,
        most = KEPT_OPEN_MOST,
    )
}

/// [`transcript_tail_script`] with the padding step switched on or off. Off is the script this file has always sent.
fn transcript_tail_script_padded(home: &str, path: &str, from: Option<u64>, limit: u32, pad: bool) -> String {
    let quoted_home = remote_path(home);
    let quoted_path = remote_path(path);
    let asked = from.map(|value| value.to_string()).unwrap_or_else(|| "-".into());
    format!(
        "home={quoted_home}; p={quoted_path}; asked={asked}; cap={limit}; \
         if [ ! -d \"$home/projects\" ]; then echo 'DMUX-ERR that seat home has no projects directory'; exit 0; fi; \
         if [ ! -f \"$p\" ]; then echo 'DMUX-ERR no such transcript on this host'; exit 0; fi; \
         if [ ! -r \"$p\" ]; then echo 'DMUX-ERR that transcript is not readable'; exit 0; fi; \
         root=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' \"$home/projects\" 2>/dev/null || true); \
         account=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' \"$home\" 2>/dev/null || true); \
         if [ -z \"$account\" ] || [ \"$root\" != \"$account/projects\" ]; then echo 'DMUX-ERR that projects directory redirects outside the account'; exit 0; fi; \
         real=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' \"$p\" 2>/dev/null || true); \
         if [ -z \"$root\" ] || [ -z \"$real\" ]; then echo 'DMUX-ERR that transcript path could not be resolved'; exit 0; fi; \
         case \"$real\" in \"$root\"/*) :;; *) echo 'DMUX-ERR that transcript resolves outside the seat home projects directory'; exit 0;; esac; \
         {kept}\
         sz=$(wc -c < \"$p\" | tr -d ' '); \
         if [ \"$asked\" = - ] || [ \"$asked\" -gt \"$sz\" ]; then \
           if [ \"$sz\" -gt \"$cap\" ]; then start=$((sz-cap)); else start=0; fi; \
         else start=$asked; fi; \
         left=$((sz-start)); if [ \"$left\" -gt \"$cap\" ]; then take=$cap; else take=$left; fi; \
         echo \"DMUX-TAIL $start $sz\"; {body}",
        kept = if path.ends_with(KEPT_SUFFIX) { kept_open_step() } else { String::new() },
        body = if pad {
            format!(
                "out=$(python3 -c {py} \"$p\" \"$start\" \"$take\" 2>/dev/null) && printf '%s\\n' \"$out\" \
                 || {{ tail -c +$((start+1)) \"$p\" | head -c \"$take\" | base64; }}",
                py = crate::single_quoted(TRANSCRIPT_PAD_PY),
            )
        } else {
            "tail -c +$((start+1)) \"$p\" | head -c \"$take\" | base64".to_string()
        },
    )
}

/// Read one bounded transcript range through the held document connection.
pub fn transcript_tail(
    root: Option<&Path>,
    host: &str,
    home: &str,
    path: &str,
    from: Option<u64>,
    limit: u32,
) -> RemoteTranscriptTail {
    crate::wire_gate::as_his_act(|| transcript_tail_with(&ssh_bin(), root, host, home, path, from, limit))
}

pub fn transcript_tail_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    path: &str,
    from: Option<u64>,
    limit: u32,
) -> RemoteTranscriptTail {
    transcript_tail_padded_with(program, root, host, home, path, from, limit, false)
}

/// The chat's own range read: the same range, with the request copies and tool result pictures overwritten with
/// spaces of the same length (see [`TRANSCRIPT_PAD_PY`]). Only the lane chat follower asks for it.
pub fn transcript_tail_padded(
    root: Option<&Path>,
    host: &str,
    home: &str,
    path: &str,
    from: Option<u64>,
    limit: u32,
) -> RemoteTranscriptTail {
    crate::wire_gate::as_his_act(|| transcript_tail_padded_with(&ssh_bin(), root, host, home, path, from, limit, true))
}

#[allow(clippy::too_many_arguments)]
pub fn transcript_tail_padded_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    path: &str,
    from: Option<u64>,
    limit: u32,
    pad: bool,
) -> RemoteTranscriptTail {
    if limit == 0 || limit > TRANSCRIPT_TAIL_MAX_BYTES {
        return RemoteTranscriptTail::Unavailable {
            detail: format!(
                "a transcript range must be between 1 and {TRANSCRIPT_TAIL_MAX_BYTES} bytes"
            ),
        };
    }
    if let Some(detail) = unquotable(home, "a seat home") {
        return RemoteTranscriptTail::Unavailable { detail };
    }
    if let Some(detail) = unquotable(path, "a transcript path") {
        return RemoteTranscriptTail::Unavailable { detail };
    }
    if let Err(detail) = guard_transcript_path(home, path) {
        return RemoteTranscriptTail::Unavailable { detail };
    }
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteTranscriptTail::TransportMissing;
    }
    let cache = open(root);
    let script = transcript_tail_script_padded(home, path, from, limit, pad);
    let args = match doc_command(program, cache.as_ref(), host, script) {
        Ok(args) => args,
        Err(detail) => return RemoteTranscriptTail::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|word| word.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, TRANSCRIPT_TAIL_TIMEOUT)) {
        Ok(out) => out,
        Err(detail) => return RemoteTranscriptTail::Unavailable { detail },
    };
    let body = out.stdout.trim();
    if let Some(detail) = body.strip_prefix("DMUX-ERR ") {
        return RemoteTranscriptTail::Unavailable { detail: detail.trim().into() };
    }
    if !out.ok {
        return RemoteTranscriptTail::Unavailable {
            detail: stderr_line(&out.stderr, "the host did not answer"),
        };
    }
    let mut lines = body.splitn(2, '\n');
    let mut words = lines.next().unwrap_or_default().split_whitespace();
    if words.next() != Some("DMUX-TAIL") {
        return RemoteTranscriptTail::Unavailable {
            detail: "the host answered without a transcript range".into(),
        };
    }
    let Some(offset) = words.next().and_then(|word| word.parse::<u64>().ok()) else {
        return RemoteTranscriptTail::Unavailable {
            detail: "the host answered with an unreadable transcript offset".into(),
        };
    };
    let Some(size) = words.next().and_then(|word| word.parse::<u64>().ok()) else {
        return RemoteTranscriptTail::Unavailable {
            detail: "the host answered with an unreadable transcript size".into(),
        };
    };
    let base64 = lines.next().unwrap_or_default().split_whitespace().collect();
    RemoteTranscriptTail::Tail { offset, size, base64 }
}

pub const TRANSCRIPT_HIS_TURNS_PY: &str = include_str!("transcript_his_turns.py");

pub const HIS_TURNS_MOST: u32 = 50;

/// Maximum number of transcript paths accepted in one history request.
pub const HIS_TURNS_PATHS_MOST: usize = 16;

/// Limit the bytes a single history scan can read.
pub const HIS_TURNS_BYTES_MOST: u64 = 256 << 20;

/// The far side gives up its own walk after six seconds and answers with what it found; this is the ssh's limit.
const HIS_TURNS_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HisTurnAt {
    /// Which of the paths asked about holds it: 0 is the live transcript, then the earlier sessions in the order given.
    pub file: u32,

    pub start: u64,

    pub row_end: u64,

    pub end: u64,
    /// Whether the lane's run had ended at `end`, as the chat's own scan would hold it there.
    pub ended: bool,
    /// The row's own time, as the transcript wrote it.
    pub at: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
}

pub const HIS_WORDS_MOST: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HisTurnsCursor {
    pub file: u32,
    pub before: u64,
    pub bound: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteHisTurns {
    TransportMissing,
    Unavailable { detail: String },
    Turns {
        /// Newest first, never more than were asked for.
        turns: Vec<HisTurnAt>,

        more: bool,
        /// How long the walk took on the far side, and how many bytes it walked there.
        ms: u64,
        walked: u64,

        files: Vec<String>,
        /// Where a walk that ran out of its budget stopped; none when it stopped at the turns asked for or at the start.
        cursor: Option<HisTurnsCursor>,
    },
}

/// The remote half of the walk: the seat home's guard, python3's presence, then the one program. Every path is handed
/// as its own quoted word; the program proves each one resolves inside the seat home's projects tree before it reads it.
fn transcript_his_turns_script(
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
    words: bool,
) -> String {
    let quoted_home = remote_path(home);
    let bound = match (before, bound) {
        (Some(_), Some(value)) => format!("--bound {value} "),
        _ => String::new(),
    };
    let before = before.map(|value| value.to_string()).unwrap_or_else(|| "-".into());
    let quoted: Vec<String> = paths.iter().map(|path| remote_path(path)).collect();
    format!(
        "home={quoted_home}; \
         if [ ! -d \"$home/projects\" ]; then echo 'DMUX-ERR that seat home has no projects directory'; exit 0; fi; \
         if ! command -v python3 >/dev/null 2>&1; then echo 'DMUX-ERR this host has no python3 to find his turns'; exit 0; fi; \
         python3 -c {py} \"$home\" {words}--bytes {bytes} {bound}{before} {from} {want} {paths} 2>/dev/null || echo 'DMUX-ERR the walk for his turns stopped'",
        py = crate::single_quoted(TRANSCRIPT_HIS_TURNS_PY),
        words = if words { "--words " } else { "" },
        bytes = HIS_TURNS_BYTES_MOST,
        paths = quoted.join(" "),
    )
}

/// Read the program's lines: its header, the sessions it listed itself, at most `want` turns, and its end line. Anything
/// else is unreadable, and a walk with no end line did not finish. A session it listed is named by its file name alone,
/// must be a CLI session, and is placed beside the live transcript, so the app is never handed a path the walk made up.
fn parse_his_turns(stdout: &str, want: u32, home: &str, paths: &[String]) -> RemoteHisTurns {
    let unreadable = |what: &str| RemoteHisTurns::Unavailable { detail: format!("the host answered {what}") };
    let body = stdout.trim();
    let mut lines = body.lines();
    let head = lines.next().unwrap_or_default();
    if let Some(detail) = head.strip_prefix("DMUX-ERR ") {
        return RemoteHisTurns::Unavailable { detail: detail.trim().into() };
    }
    if head != "DMUX-TURNS" && !head.starts_with("DMUX-TURNS ") {
        return unreadable("without his turns");
    }
    let folder = paths.first().and_then(|live| live.rsplit_once('/')).map(|(folder, _)| folder.to_string());
    let mut files: Vec<String> = paths.to_vec();
    let mut turns = Vec::new();

    let mut kept = false;
    for line in lines {
        if let Some(detail) = line.strip_prefix("DMUX-ERR ") {
            return RemoteHisTurns::Unavailable { detail: detail.trim().into() };
        }
        if let Some(rest) = line.strip_prefix("DMUX-TURNS-END ") {
            let words: Vec<&str> = rest.split_whitespace().collect();
            let number = |i: usize| words.get(i).and_then(|word| word.parse::<u64>().ok());
            let cursor = match words.len() {
                3 => None,
                6 => match (number(3), number(4), number(5)) {
                    (Some(file), Some(before), Some(bound)) if file < files.len() as u64 && before <= bound && words[0] == "1" => {
                        Some(HisTurnsCursor { file: file as u32, before, bound })
                    }
                    _ => return unreadable("with a place to go on from that cannot be"),
                },
                _ => return unreadable("with an unreadable end to the walk"),
            };
            return match (words.first(), number(1), number(2)) {
                (Some(&more), Some(ms), Some(walked)) if more == "0" || more == "1" => {
                    RemoteHisTurns::Turns { turns, more: more == "1", ms, walked, files, cursor }
                }
                _ => unreadable("with an unreadable end to the walk"),
            };
        }
        if let Some(said) = line.strip_prefix("W ") {
            let was = std::mem::replace(&mut kept, false);
            let Ok(said) = serde_json::from_str::<String>(said) else { return unreadable("with words it could not read") };
            if said.chars().count() > HIS_WORDS_MOST {
                return unreadable("with words longer than a walk sends");
            }
            /* Words name the turn of the T line just before them; any other W line names none and is passed over. */
            if was {
                if let Some(turn) = turns.last_mut() {
                    turn.words = Some(said);
                }
            }
            continue;
        }
        kept = false;
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.first() == Some(&"F") {
            let Some(folder) = folder.as_deref() else { return unreadable("with a session it could not place") };
            let index = words.get(1).and_then(|word| word.parse::<usize>().ok());
            let listed_name = words.get(2).copied().unwrap_or_default();
            /* A session in a sibling folder under the seat home's projects is named `<folder>/<file>`; the live folder's by file. */
            let absolute = Path::new(listed_name).is_absolute();
            let (sibling, name) = match listed_name.split_once('/') {
                Some(_) if absolute => (None, listed_name.rsplit('/').next().unwrap_or_default()),
                Some((slug, file)) => (Some(slug), file),
                None => (None, listed_name),
            };
            let session = transcript_session(name).unwrap_or_default();
            if words.len() != 3 || index != Some(files.len()) || files.len() >= paths.len() + want as usize + 1
                || !crate::is_cli_session_id(session)
            {
                return unreadable("with a session it listed that cannot be");
            }
            let path = match sibling {
                None if absolute => listed_name.to_string(),
                Some(slug) if !slug.is_empty() && !slug.contains('/') && slug != ".." && slug != "." => {
                    format!("{}/projects/{slug}/{name}", home.trim_end_matches('/'))
                }
                Some(_) => return unreadable("with a session it listed that cannot be"),
                None => format!("{folder}/{name}"),
            };
            if files.contains(&path) || unquotable(&path, "a transcript path").is_some() || guard_transcript_path(home, &path).is_err() {
                return unreadable("with a session it listed that cannot be");
            }
            files.push(path);
            continue;
        }
        if words.len() != 7 || words[0] != "T" {
            return unreadable("with an unreadable turn");
        }
        let number = |i: usize| words[i].parse::<u64>().ok();
        let (Some(file), Some(start), Some(row_end), Some(end)) = (number(1), number(2), number(3), number(4)) else {
            return unreadable("with an unreadable turn");
        };
        let at = words[6];
        let stamp_ok = at.len() <= 40 && at.bytes().all(|b| b.is_ascii_alphanumeric() || b":.+-".contains(&b));
        if file >= files.len() as u64 || start >= row_end || row_end > end || (words[5] != "0" && words[5] != "1") || !stamp_ok {
            return unreadable("with a turn that cannot be");
        }
        if turns.len() < want as usize {
            turns.push(HisTurnAt {
                file: file as u32,
                start,
                row_end,
                end,
                ended: words[5] == "1",
                at: if at == "-" { None } else { Some(at.to_string()) },
                words: None,
            });
            kept = true;
        }
    }
    unreadable("with a walk that did not finish")
}

#[allow(clippy::too_many_arguments)]
pub fn transcript_his_turns(
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
) -> RemoteHisTurns {
    crate::wire_gate::as_his_act(|| transcript_his_turns_with(&ssh_bin(), root, host, home, paths, from, before, bound, want))
}

#[allow(clippy::too_many_arguments)]
pub fn transcript_his_turns_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
) -> RemoteHisTurns {
    his_turns_walk(program, root, host, home, paths, from, before, bound, want, false)
}

#[allow(clippy::too_many_arguments)]
pub fn transcript_his_words(
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
) -> RemoteHisTurns {
    crate::wire_gate::as_his_act(|| transcript_his_words_with(&ssh_bin(), root, host, home, paths, from, before, bound, want))
}

#[allow(clippy::too_many_arguments)]
pub fn transcript_his_words_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
) -> RemoteHisTurns {
    his_turns_walk(program, root, host, home, paths, from, before, bound, want, true)
}

#[allow(clippy::too_many_arguments)]
fn his_turns_walk(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
    words: bool,
) -> RemoteHisTurns {
    if want == 0 || want > HIS_TURNS_MOST {
        return RemoteHisTurns::Unavailable {
            detail: format!("a walk names between 1 and {HIS_TURNS_MOST} of his turns"),
        };
    }
    if paths.is_empty() || paths.len() > HIS_TURNS_PATHS_MOST {
        return RemoteHisTurns::Unavailable {
            detail: format!("a walk reads between 1 and {HIS_TURNS_PATHS_MOST} session transcripts"),
        };
    }
    if from as usize >= paths.len() {
        return RemoteHisTurns::Unavailable { detail: "a walk must begin in one of the transcripts it names".into() };
    }
    if let (Some(bound), Some(before)) = (bound, before) {
        if bound < before {
            return RemoteHisTurns::Unavailable { detail: "a walk's bound must not lie before where it begins".into() };
        }
    } else if bound.is_some() {
        return RemoteHisTurns::Unavailable { detail: "a walk's bound needs the byte it begins below".into() };
    }
    if let Some(detail) = unquotable(home, "a seat home") {
        return RemoteHisTurns::Unavailable { detail };
    }
    for path in paths {
        if let Some(detail) = unquotable(path, "a transcript path") {
            return RemoteHisTurns::Unavailable { detail };
        }
        if let Err(detail) = guard_transcript_path(home, path) {
            return RemoteHisTurns::Unavailable { detail };
        }
    }
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteHisTurns::TransportMissing;
    }
    let cache = open(root);
    let script = transcript_his_turns_script(home, paths, from, before, bound, want, words);
    let args = match doc_command(program, cache.as_ref(), host, script) {
        Ok(args) => args,
        Err(detail) => return RemoteHisTurns::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|word| word.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, HIS_TURNS_TIMEOUT)) {
        Ok(out) => out,
        Err(detail) => return RemoteHisTurns::Unavailable { detail },
    };
    if !out.ok && !out.stdout.trim_start().starts_with("DMUX-") {
        return RemoteHisTurns::Unavailable { detail: stderr_line(&out.stderr, "the host did not answer") };
    }
    parse_his_turns(&out.stdout, want, home, paths)
}

mod transcript_open;
pub use transcript_open::{transcript_open, transcript_open_with, OpenRange, RemoteTranscriptOpen, OPEN_REPLY_MOST};
// A CODEX LANE'S CHAT: the reader beside the Claude one, its rollout lines mapped into the same rows (doccache/codex_rollout.rs).
mod codex_rollout;
pub use codex_rollout::{
    codex_rollout_read, codex_rollout_read_with, rows_of, session_rows, CodexAsk, RemoteCodexRead, SessionMarks, CODEX_ROLLOUT_PY,
};
mod chat_proofs;
pub use chat_proofs::{chat_proofs, chat_proofs_with, ChatHeardProof, ChatSendProof, RemoteChatProofs, CHAT_PROOFS_PY};

/// The far side's stamp line, parsed. `DMUX-STAMP <mtime> <size>`.
fn parse_stamp(line: &str) -> Option<DocStamp> {
    let rest = line.strip_prefix("DMUX-STAMP ")?;
    let mut words = rest.split_whitespace();
    let mtime = words.next()?.to_string();
    let size = words.next()?.parse::<u64>().ok()?;
    Some(DocStamp { mtime, size })
}

/* ---------- the reads ---------- */

/// Read one document, serving it from the cache when the far side says the file
/// has not changed.
pub fn read_doc_cached(root: Option<&Path>, host: &str, path: &str) -> RemoteDoc {
    crate::wire_gate::as_his_act(|| read_doc_cached_with(&ssh_bin(), root, host, path))
}

pub fn read_doc_cached_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    path: &str,
) -> RemoteDoc {
    /* This read's own wait for a place, from zero, so a journal line never carries an earlier read's (docfetch). */
    docfetch::note_gate_wait(Duration::ZERO);
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteDoc::TransportMissing;
    }
    if let Some(detail) = unquotable(path, "a file path") {
        return RemoteDoc::Unavailable { detail };
    }
    let cache = open(root);
    let held = cache.as_ref().and_then(|c| c.held(host, path));
    match steady_read(program, cache.as_ref(), host, path, held.as_ref()) {
        /* THE CACHE RACE, and it is a race rather than a failure: the far side
         * answered FRESH about a stamp we held, and the payload went out from
         * under us between the two. Asked again with nothing held, so the bytes
         * come over. Never more than once: a second miss means the cache cannot
         * hold this file and the read must still answer. */
        Read::Vanished => match steady_read(program, cache.as_ref(), host, path, None) {
            Read::Answer(doc) | Read::Transport(doc) => doc,
            Read::Vanished => RemoteDoc::Unavailable {
                detail: "the cached copy went away while it was being served".into(),
            },
        },
        Read::Answer(doc) | Read::Transport(doc) => doc,
    }
}

/// The plain read, cache and held connection both off. What RELOAD is for: the
/// operator asking for the bytes as they are right now, with no stamp in the
/// way.
pub fn read_doc_uncached(host: &str, path: &str) -> RemoteDoc {
    if needs_ssh(host) && resolve_program(&ssh_bin()).is_none() {
        return RemoteDoc::TransportMissing;
    }
    if let Some(detail) = unquotable(path, "a file path") {
        return RemoteDoc::Unavailable { detail };
    }
    match crate::wire_gate::as_his_act(|| steady_read(&ssh_bin(), None, host, path, None)) {
        Read::Answer(doc) | Read::Transport(doc) => doc,
        Read::Vanished => RemoteDoc::Unavailable {
            detail: "the cached copy went away while it was being served".into(),
        },
    }
}

enum Read {
    Answer(RemoteDoc),
    Vanished,
    /// The link failed rather than the far side answering: ssh could not run
    /// the command, timed out, or exited without a word of the script's own.
    /// A reset connection and a refused session both land here. The only
    /// answer a second attempt can change.
    Transport(RemoteDoc),
}

/// Limit concurrent document reads per host.
pub const HOST_READS_IN_FLIGHT: usize = 3;

/// The wait before the one retry a failed link gets. Long enough for a box
/// that refused a burst to have finished the reads it did take.
#[cfg(not(test))]
const TRANSPORT_RETRY_WAIT: Duration = Duration::from_millis(1200);
#[cfg(test)]
const TRANSPORT_RETRY_WAIT: Duration = Duration::from_millis(20);

struct HostGate {
    in_flight: Mutex<HashMap<String, usize>>,
    freed: Condvar,
}

fn host_gate() -> &'static HostGate {
    static GATE: OnceLock<HostGate> = OnceLock::new();
    GATE.get_or_init(|| HostGate { in_flight: Mutex::new(HashMap::new()), freed: Condvar::new() })
}

/// One of a host's [`HOST_READS_IN_FLIGHT`] places on the wire, given back
/// when dropped, so a read that panics or returns early cannot keep it.
struct HostPermit {
    host: String,
}

impl HostPermit {
    #[cfg(test)]
    fn take(host: &str) -> Self {
        loop {
            if let Some(permit) = Self::take_within(host, Duration::from_secs(3600)) {
                return permit;
            }
        }
    }

    /// Acquire a read slot within the supplied time limit.
    fn take_within(host: &str, most: Duration) -> Option<Self> {
        let gate = host_gate();
        let until = Instant::now() + most;
        let mut held = gate.in_flight.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            let now = held.get(host).copied().unwrap_or(0);
            if now < HOST_READS_IN_FLIGHT {
                held.insert(host.to_string(), now + 1);
                return Some(HostPermit { host: host.to_string() });
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            held = gate.freed.wait_timeout(held, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }
}

impl Drop for HostPermit {
    fn drop(&mut self) {
        let gate = host_gate();
        let mut held = gate.in_flight.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(now) = held.get_mut(&self.host) {
            *now = now.saturating_sub(1);
            if *now == 0 {
                held.remove(&self.host);
            }
        }
        gate.freed.notify_all();
    }
}

/// Release the host slot before retrying a failed read.
fn steady_read(
    program: &str,
    cache: Option<&DocCache>,
    host: &str,
    path: &str,
    held: Option<&DocStamp>,
) -> Read {
    crate::wire_gate::within(DOC_READ_BUDGET, || steady_read_now(program, cache, host, path, held))
}

/// Maximum time available to acquire a slot and read a document.
pub const DOC_READ_BUDGET: Duration = crate::wire_gate::HIS_BUDGET;

fn steady_read_now(
    program: &str,
    cache: Option<&DocCache>,
    host: &str,
    path: &str,
    held: Option<&DocStamp>,
) -> Read {
    let left = || crate::wire_gate::time_left().unwrap_or(DOC_READ_BUDGET);
    let mut waited = Duration::ZERO;
    let mut place = || {
        let asked = Instant::now();
        let permit = HostPermit::take_within(host, docfetch::GATE_WAIT_MOST.min(left()));
        waited += asked.elapsed();
        docfetch::note_gate_wait(waited);
        permit
    };
    let busy = || Read::Transport(RemoteDoc::Unavailable { detail: docfetch::BUSY_DETAIL.to_string() });
    let first = {
        let Some(_permit) = place() else { return busy() };
        one_read(program, cache, host, path, held)
    };
    match first {

        Read::Transport(RemoteDoc::Unavailable { detail })
            if detail.starts_with(crate::wire_gate::SERVER_BUSY) || detail.starts_with(crate::wire_gate::NEVER_STARTED) =>
        {
            Read::Transport(RemoteDoc::Unavailable { detail: format!("{}: {detail}", docfetch::BUSY_DETAIL) })
        }
        /* No room left in the budget for a second try: the first answer stands, in its own words. */
        Read::Transport(first) if left() < TRANSPORT_RETRY_WAIT + Duration::from_secs(1) => Read::Transport(first),
        Read::Transport(first) => {
            std::thread::sleep(TRANSPORT_RETRY_WAIT);
            let Some(_permit) = place() else { return busy() };
            match one_read(program, cache, host, path, held) {
                /* Both refused: the plain opening the viewer reads, then ssh's own words, kept whole. */
                Read::Transport(RemoteDoc::Unavailable { detail })
                    if docfetch::refused_session(&detail) && refused_doc(&first) =>
                {
                    Read::Transport(RemoteDoc::Unavailable { detail: format!("{}: {detail}", docfetch::BUSY_DETAIL) })
                }
                other => other,
            }
        }
        other => other,
    }
}

/// Was this failed read a session the server refused?
fn refused_doc(doc: &RemoteDoc) -> bool {
    matches!(doc, RemoteDoc::Unavailable { detail } if docfetch::refused_session(detail))
}

fn one_read(
    program: &str,
    cache: Option<&DocCache>,
    host: &str,
    path: &str,
    held: Option<&DocStamp>,
) -> Read {
    let script = remote_script(path, &Ask::Document(held));
    let args = match doc_command(program, cache, host, script) {
        Ok(args) => args,
        Err(detail) => return Read::Answer(RemoteDoc::Unavailable { detail }),
    };
    let argv: Vec<&str> = args[1..].iter().map(|s| s.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, DOC_TIMEOUT)) {
        Err(e) => return Read::Transport(RemoteDoc::Unavailable { detail: e }),
        Ok(out) => out,
    };
    let body = out.stdout.trim();
    if let Some(rest) = body.strip_prefix("DMUX-ERR ") {
        return Read::Answer(RemoteDoc::Unavailable { detail: rest.trim().to_string() });
    }
    if body == "DMUX-FRESH" {
        return match cache.and_then(|c| c.serve(host, path)) {
            Some(base64) => Read::Answer(RemoteDoc::File { base64 }),
            None => Read::Vanished,
        };
    }
    if !out.ok {
        return Read::Transport(RemoteDoc::Unavailable {
            detail: stderr_line(&out.stderr, "the host did not answer"),
        });
    }
    let mut lines = body.splitn(2, '\n');
    let first = lines.next().unwrap_or_default();
    let Some(stamp) = parse_stamp(first) else {
        /* NO SENTINEL AND NO STAMP is a far side that did not run the script
         * this app sent. Named rather than guessed at, and never cached. */
        return Read::Answer(RemoteDoc::Unavailable {
            detail: stderr_line(&out.stderr, "the host answered without a stamp"),
        });
    };
    let base64: String = lines.next().unwrap_or_default().split_whitespace().collect();
    if let Some(cache) = cache {
        cache.put(host, path, &stamp, &base64);
    }
    Read::Answer(RemoteDoc::File { base64 })
}

/// One file's stamp off a host, with no bytes at all.
///
/// The local first decision is the only caller: it has a copy of the file on
/// this Mac and needs to know whether the host's is newer. Riding the held
/// connection, this is a stat and a round trip, where the document it would
/// otherwise pull may be megabytes through two tunnels.
pub fn doc_stamp(root: Option<&Path>, host: &str, path: &str) -> RemoteStamp {
    crate::wire_gate::as_his_act(|| doc_stamp_with(&ssh_bin(), root, host, path))
}

pub fn doc_stamp_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    path: &str,
) -> RemoteStamp {
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteStamp::TransportMissing;
    }
    if let Some(detail) = unquotable(path, "a file path") {
        return RemoteStamp::Unavailable { detail };
    }
    let cache = open(root);
    let script = remote_script(path, &Ask::Stamp);
    let args = match doc_command(program, cache.as_ref(), host, script) {
        Ok(args) => args,
        Err(detail) => return RemoteStamp::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|s| s.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, STAMP_TIMEOUT)) {
        Err(e) => return RemoteStamp::Unavailable { detail: e },
        Ok(out) => out,
    };
    let body = out.stdout.trim();
    if let Some(rest) = body.strip_prefix("DMUX-ERR ") {
        return RemoteStamp::Unavailable { detail: rest.trim().to_string() };
    }
    if !out.ok {
        return RemoteStamp::Unavailable {
            detail: stderr_line(&out.stderr, "the host did not answer"),
        };
    }
    match parse_stamp(body.lines().next().unwrap_or_default()) {
        Some(stamp) => RemoteStamp::Stamp {
            seconds: stamp.seconds(),
            mtime: stamp.mtime,
            size: stamp.size,
        },
        None => RemoteStamp::Unavailable {
            detail: stderr_line(&out.stderr, "the host answered without a stamp"),
        },
    }
}

/* ---------- the warmer ---------- */

/// The most paths one delivery may warm. A turn hands over a report or two and
/// occasionally a handful; a turn that names fifty files is not a delivery, and
/// warming all of them would be this app deciding to spend the operator's link.
pub const WARM_MAX_PER_CALL: usize = 8;

/// Limit concurrent document prefetches.
pub const WARM_IN_FLIGHT: usize = 2;

/// Bound the pending document prefetch queue.
pub const WARM_QUEUE_MAX: usize = 32;

/// A local executable may be refused once while another fork releases a write
/// descriptor for it. A warm retries that transient transport refusal instead
/// of recording it as a completed miss.
const WARM_EXEC_ATTEMPTS: usize = 2;

/// What a warm request accepted and what it turned away.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocWarm {
    pub accepted: Vec<String>,
    pub skipped: usize,
}

/// Which of these paths are worth warming, in order, bounded, and never a path
/// the transport would refuse anyway.
///
/// A RELATIVE PATH IS NOT WARMED. The caller resolves a delivery against its
/// workspace before it gets here, so a path still lacking a root is a path this
/// side could only guess at, and a guess would warm the wrong file into a cache
/// that is keyed by exactly that name.
pub fn plan_warm(paths: &[String], busy: &HashSet<String>, host: &str) -> DocWarm {
    let mut accepted: Vec<String> = Vec::new();
    let mut skipped = 0usize;
    let mut seen: HashSet<String> = HashSet::new();
    for raw in paths {
        let path = raw.trim().to_string();
        let usable = !path.is_empty()
            && (path.starts_with('/') || path.starts_with("~/"))
            && unquotable(&path, "a file path").is_none()
            && seen.insert(path.clone())
            && !busy.contains(&busy_key(host, &path));
        if !usable {
            skipped += 1;
            continue;
        }
        if accepted.len() >= WARM_MAX_PER_CALL {
            skipped += 1;
            continue;
        }
        accepted.push(path);
    }
    DocWarm { accepted, skipped }
}

fn busy_key(host: &str, path: &str) -> String {
    format!("{host}\u{0}{path}")
}

struct Job {
    program: String,
    root: Option<PathBuf>,
    host: String,
    path: String,
}

#[derive(Default)]
struct Warmer {
    queue: VecDeque<Job>,
    busy: HashSet<String>,
    workers: usize,
    #[cfg(test)]
    outcomes: HashMap<String, RemoteDoc>,
}

fn warmer() -> &'static Mutex<Warmer> {
    static WARMER: OnceLock<Mutex<Warmer>> = OnceLock::new();
    WARMER.get_or_init(|| Mutex::new(Warmer::default()))
}

/// Fill the cache for the files a delivery names, in the background.
///
/// RETURNS AT ONCE, ALWAYS. Nothing about a warm may make the surface that
/// asked for it wait: the operator is reading the answer these files came with.
pub fn warm_docs(root: Option<&Path>, host: &str, paths: &[String]) -> DocWarm {
    warm_docs_with(&ssh_bin(), root, host, paths)
}

pub fn warm_docs_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    paths: &[String],
) -> DocWarm {
    if needs_ssh(host) && resolve_program(program).is_none() {
        return DocWarm { accepted: Vec::new(), skipped: paths.len() };
    }
    let mut hold = match warmer().lock() {
        Ok(hold) => hold,
        Err(poisoned) => poisoned.into_inner(),
    };
    let mut plan = plan_warm(paths, &hold.busy, host);
    let mut kept: Vec<String> = Vec::new();
    for path in plan.accepted.drain(..) {
        if hold.queue.len() >= WARM_QUEUE_MAX {
            plan.skipped += 1;
            continue;
        }
        let key = busy_key(host, &path);
        hold.busy.insert(key.clone());
        #[cfg(test)]
        hold.outcomes.remove(&key);
        hold.queue.push_back(Job {
            program: program.to_string(),
            root: root.map(Path::to_path_buf),
            host: host.to_string(),
            path: path.clone(),
        });
        kept.push(path);
    }
    while hold.workers < WARM_IN_FLIGHT && hold.workers < hold.queue.len() {
        hold.workers += 1;
        std::thread::spawn(work);
    }
    DocWarm { accepted: kept, skipped: plan.skipped }
}

/// How many warm reads are running. The bound's own instrument.
pub fn warm_workers() -> usize {
    match warmer().lock() {
        Ok(hold) => hold.workers,
        Err(poisoned) => poisoned.into_inner().workers,
    }
}

/// Is anything queued or running? A test's way to wait without a fixed sleep.
pub fn warm_idle() -> bool {
    match warmer().lock() {
        Ok(hold) => hold.workers == 0 && hold.queue.is_empty(),
        Err(poisoned) => {
            let hold = poisoned.into_inner();
            hold.workers == 0 && hold.queue.is_empty()
        }
    }
}

fn work() {
    loop {
        let job = {
            let mut hold = match warmer().lock() {
                Ok(hold) => hold,
                Err(poisoned) => poisoned.into_inner(),
            };
            match hold.queue.pop_front() {
                Some(job) => job,
                None => {
                    hold.workers -= 1;
                    return;
                }
            }
        };
        /* THE RESULT IS DELIBERATELY NOT DRAWN. A warm that fails is a read that
         * will be made when the file is opened, with its own refusal drawn on
         * its own plaque. A warm that shouted would be this app reporting a failure
         * nobody asked for about a file nobody has opened. */
        let outcome = warm_read(&job);
        let mut hold = match warmer().lock() {
            Ok(hold) => hold,
            Err(poisoned) => poisoned.into_inner(),
        };
        let key = busy_key(&job.host, &job.path);
        #[cfg(test)]
        hold.outcomes.insert(key.clone(), outcome);
        #[cfg(not(test))]
        let _ = outcome;
        hold.busy.remove(&key);
    }
}

fn warm_read(job: &Job) -> RemoteDoc {
    for attempt in 0..WARM_EXEC_ATTEMPTS {
        let outcome = read_doc_cached_with(
            &job.program,
            job.root.as_deref(),
            &job.host,
            &job.path,
        );
        let refused = matches!(
            &outcome,
            RemoteDoc::Unavailable { detail } if detail.contains("Text file busy")
        );
        if !refused || attempt + 1 == WARM_EXEC_ATTEMPTS {
            return outcome;
        }
        std::thread::yield_now();
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{doc_read_script, from_base64, DOC_READ_MAX, HTML_READ_MAX};

    /// A temp directory that clears itself.
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "dmux-doccache-{}-{}-{}",
                std::process::id(),
                name,
                now_nanos()
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Dir(path)
        }

        fn short(name: &str) -> Self {
            let path = PathBuf::from("/tmp").join(format!(
                "dmux-dc-{}-{}-{}",
                std::process::id(),
                name,
                now_nanos()
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Dir(path)
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn now_nanos() -> u128 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    }

    /// A stand-in for ssh that answers whatever the body says.
    struct Fake(PathBuf);

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    fn fake(name: &str, body: &str) -> Fake {
        let path = std::env::temp_dir()
            .join(format!("dmux-doccache-ssh-{}-{}-{}", std::process::id(), name, now_nanos()));
        crate::write_executable_fixture(&path, format!("#!/bin/sh\n{body}\n"));
        Fake(path)
    }

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join(name)
    }

    fn warm_outcome(host: &str, path: &str) -> Option<RemoteDoc> {
        let hold = match warmer().lock() {
            Ok(hold) => hold,
            Err(poisoned) => poisoned.into_inner(),
        };
        hold.outcomes.get(&busy_key(host, path)).cloned()
    }

    /// A freshly written executable can answer ETXTBSY on a loaded box, which
    /// is the same retry every faked transport in this crate carries.
    fn retry<T>(read: impl Fn() -> T, busy: impl Fn(&T) -> bool) -> T {
        for _ in 0..40 {
            let out = read();
            if !busy(&out) {
                return out;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        read()
    }

    fn busy_doc(doc: &RemoteDoc) -> bool {
        matches!(doc, RemoteDoc::Unavailable { detail } if detail.contains("Text file busy"))
    }

    fn busy_tail(tail: &RemoteTranscriptTail) -> bool {
        matches!(tail, RemoteTranscriptTail::Unavailable { detail } if detail.contains("Text file busy"))
    }

    const SEAT_HOME: &str = "/srv/ai-accounts/homes/claude-gamma";
    const TRANSCRIPT: &str = "/srv/ai-accounts/homes/claude-gamma/projects/-srv-work/12345678-1234-1234-1234-123456789abc.jsonl";

    /* ---------- the transcript tail ---------- */

    #[test]
    fn a_transcript_range_is_bounded_and_carries_its_offset() {
        let dir = Dir::new("transcript-range");
        let ssh = fake("transcript-range", "echo 'DMUX-TAIL 4194304 4476004'; echo 'aGkK'");
        let out = retry(
            || transcript_tail_with(
                ssh.0.to_str().unwrap(),
                Some(&dir.0),
                crate::TEST_HOST,
                SEAT_HOME,
                TRANSCRIPT,
                Some(4_194_304),
                TRANSCRIPT_TAIL_MAX_BYTES,
            ),
            busy_tail,
        );
        assert_eq!(
            out,
            RemoteTranscriptTail::Tail {
                offset: 4_194_304,
                size: 4_476_004,
                base64: "aGkK".into(),
            },
        );
    }

    #[test]
    fn a_transcript_range_never_reads_the_whole_file() {
        let script = transcript_tail_script(
            SEAT_HOME,
            TRANSCRIPT,
            Some(4_194_304),
            TRANSCRIPT_TAIL_MAX_BYTES,
        );
        assert!(script.contains("tail -c +$((start+1))"), "{script}");
        assert!(script.contains("head -c \"$take\""), "{script}");
        assert!(!script.contains("base64 < \"$p\""), "{script}");
        assert!(script.contains("os.path.realpath"), "{script}");
        assert!(script.contains("[ -z \"$root\" ]"), "{script}");
    }

    #[test]
    fn the_padded_script_is_the_plain_one_with_one_python_step_and_a_raw_fallback() {
        let plain = transcript_tail_script_padded(SEAT_HOME, TRANSCRIPT, Some(0), 1024, false);
        assert_eq!(plain, transcript_tail_script(SEAT_HOME, TRANSCRIPT, Some(0), 1024));
        let padded = transcript_tail_script_padded(SEAT_HOME, TRANSCRIPT, Some(0), 1024, true);
        assert!(padded.contains("python3 -c '"), "{padded}");
        assert!(padded.contains("tail -c +$((start+1))"), "the raw read stays as the fallback: {padded}");
        assert!(padded.contains("os.path.realpath"), "the seat home guard is untouched: {padded}");
    }

    /// Run the padding program on a real file, range by range, the way three chat reads would.
    fn padded_ranges(file: &Path, size: usize, step: usize) -> Vec<Vec<u8>> {
        use base64::Engine as _;
        let mut out = Vec::new();
        let mut start = 0;
        while start < size {
            let take = step.min(size - start);
            let run = std::process::Command::new("python3")
                .arg("-c").arg(TRANSCRIPT_PAD_PY)
                .arg(file).arg(start.to_string()).arg(take.to_string())
                .output().expect("python3 runs");
            assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
            let text = String::from_utf8(run.stdout).unwrap();
            let bytes = base64::engine::general_purpose::STANDARD.decode(text.trim()).unwrap();
            assert_eq!(bytes.len(), take, "a padded range keeps its byte length");
            out.push(bytes);
            start += take;
        }
        out
    }

    #[test]
    fn a_picture_line_spanning_three_ranges_keeps_every_byte_offset() {
        let dir = Dir::new("padtail");
        let file = dir.0.join("session.jsonl");
        let blob = "QUJD".repeat(200_000); // 800,000 characters of base64, over three 256 KB ranges
        let lines = [
            r#"{"type":"user","message":{"role":"user","content":"first words"}}"#.to_string(),
            format!(r#"{{"type":"api-request","body":"{}"}}"#, "r".repeat(3000)),
            format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"toolu_1","content":[{{"type":"image","source":{{"type":"base64","media_type":"image/png","data":"{blob}"}}}}]}}]}}}}"#),

            format!(r#"{{"type":"user","message":{{"content":[{{"type":"image","source":{{"type":"base64","media_type":"image/png","data":"{}"}}}}]}}}}"#, "QUJD".repeat(100)),
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}"#.to_string(),
        ];
        let mut text = lines.join("\n") + "\n";
        text.push_str(r#"{"type":"assistant","message":{"con"#); // an unfinished last line
        std::fs::write(&file, &text).unwrap();
        let ranges = padded_ranges(&file, text.len(), TRANSCRIPT_TAIL_MAX_BYTES as usize);
        assert!(ranges.len() >= 4, "the fixture must span at least three full ranges, got {}", ranges.len());
        let joined: Vec<u8> = ranges.concat();
        assert_eq!(joined.len(), text.len(), "the padded output has the same byte length as the file");
        let padded = String::from_utf8(joined).unwrap();
        assert!(!padded.contains("QUJDQUJDQUJDQUJD".repeat(40).as_str()), "the tool result picture is still there");
        assert!(!padded.contains("rrrrrrrrrr"), "the request copy is still there");
        let rows: Vec<&str> = padded.split('\n').collect();
        assert_eq!(rows[0], lines[0], "an ordinary line is untouched");
        assert!(rows[1].trim().is_empty(), "the request copy is spaces");
        assert!(rows[2].contains("\"tool_use_id\":\"toolu_1\"") && rows[2].contains("\"data\":\" "), "the data is spaces, the row stays whole JSON");
        assert!(serde_json::from_str::<serde_json::Value>(rows[2]).is_ok(), "the padded tool result row still parses");
        assert_eq!(rows[3], lines[3], "his pasted picture has no tool_use_id and is untouched");
        assert_eq!(rows[4], lines[4]);
        assert_eq!(rows[5], r#"{"type":"assistant","message":{"con"#, "an unfinished last line is untouched");
    }

    #[test]
    fn a_range_that_starts_inside_a_picture_line_is_padded_by_its_whole_line() {
        let dir = Dir::new("padmid");
        let file = dir.0.join("session.jsonl");
        let blob = "QUJD".repeat(5000);
        let line = format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"t","content":[{{"type":"image","source":{{"data":"{blob}"}}}}]}}]}}}}"#);
        let text = format!("{line}\n{line}\n");
        std::fs::write(&file, &text).unwrap();
        // Three odd sized ranges that cut both lines in the middle.
        let ranges = padded_ranges(&file, text.len(), 9_001);
        let padded = String::from_utf8(ranges.concat()).unwrap();
        assert_eq!(padded.len(), text.len());
        for row in padded.trim_end().split('\n') {
            assert!(serde_json::from_str::<serde_json::Value>(row).is_ok(), "row not whole JSON");
            assert!(!row.contains("QUJDQUJD"), "a picture survived");
        }
    }

    #[test]
    fn a_transcript_outside_the_estates_seat_homes_is_refused() {
        let out = transcript_tail_with(
            "/bin/true",
            None,
            "",
            SEAT_HOME,
            "/another-estate/ai-accounts/homes/claude-other/projects/-srv-work/12345678-1234-1234-1234-123456789abc.jsonl",
            None,
            TRANSCRIPT_TAIL_MAX_BYTES,
        );
        assert!(
            matches!(out, RemoteTranscriptTail::Unavailable { ref detail } if detail.contains("outside its seat home")),
            "{out:?}",
        );
    }

    #[test]
    fn a_transcript_range_over_the_ceiling_is_refused_before_transport() {
        let out = transcript_tail_with(
            "/bin/true",
            None,
            "",
            SEAT_HOME,
            TRANSCRIPT,
            None,
            TRANSCRIPT_TAIL_MAX_BYTES + 1,
        );
        assert!(
            matches!(out, RemoteTranscriptTail::Unavailable { ref detail } if detail.contains("between 1 and")),
            "{out:?}",
        );
    }

    const LIVE_SID: &str = "6f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f";
    const PREV_SID: &str = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
    const OLDEST_SID: &str = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

    /// One session file under a seat home: its head names `lane`, then the rows given. Its path.
    fn session(seat: &Path, sid: &str, lane: &str, rows: &[String]) -> String {
        let dir = seat.join("projects").join("-srv-orchard");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{sid}.jsonl"));
        let mut text = format!("{{\"type\":\"agent-name\",\"agentName\":\"{lane}\"}}\n");
        for row in rows {
            text.push_str(row);
            text.push('\n');
        }
        fs::write(&path, text).unwrap();
        path.display().to_string()
    }

    fn typed_row(words: &str) -> String {
        format!(r#"{{"type":"user","timestamp":"2026-10-18T08:00:00.000Z","promptSource":"typed","origin":{{"kind":"human"}},"message":{{"role":"user","content":"{words}"}}}}"#)
    }

    fn successor_row() -> String {
        r#"{"type":"user","promptSource":"typed","origin":{"kind":"human"},"message":{"role":"user","content":"You are the successor session after a 30%-context baton handoff."}}"#.to_string()
    }

    /// A monitor event: the lane starts a run of its own once its last one ended.
    fn event_row() -> String {
        r#"{"type":"user","origin":{"kind":"system"},"message":{"role":"user","content":"<task-notification><summary>A watch fired</summary></task-notification>"}}"#.to_string()
    }

    /// The end of a run: the answer and the CLI's own end of run row.
    fn answer_rows(words: &str) -> Vec<String> {
        vec![
            format!(r#"{{"type":"assistant","message":{{"model":"claude-opus-5-5","role":"assistant","stop_reason":"end_turn","content":[{{"type":"text","text":"{words}"}}]}}}}"#),
            r#"{"type":"system","subtype":"turn_duration","durationMs":1000}"#.to_string(),
        ]
    }

    /// A step and a result of `pad` characters.
    fn step_rows(pad: usize) -> Vec<String> {
        vec![
            r#"{"type":"assistant","message":{"model":"claude-opus-5-5","role":"assistant","stop_reason":"tool_use","content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"ls"}}]}}"#.to_string(),
            format!(r#"{{"type":"user","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"toolu_1","content":"{}"}}]}}}}"#, "r".repeat(pad)),
        ]
    }

    fn rows(parts: Vec<Vec<String>>) -> Vec<String> {
        parts.into_iter().flatten().collect()
    }

    #[test]
    fn his_turns_are_found_across_the_lanes_sessions_through_this_mac() {
        let dir = Dir::new("his-turns");
        let seat = dir.0.join("seat");
        let stranger = session(&seat, OLDEST_SID, "cellar", &rows(vec![vec![typed_row("The cellar lane's words.")], answer_rows("Cellar.")]));
        let prev = session(&seat, PREV_SID, "orchard", &rows(vec![
            vec![typed_row("His earlier words.")], step_rows(500), answer_rows("Earlier answer."),
            vec![event_row()], answer_rows("A run of the lane's own."),
        ]));
        let live = session(&seat, LIVE_SID, "orchard", &rows(vec![
            vec![successor_row()], answer_rows("Read the baton."),
            vec![typed_row("His newest words.")], step_rows(500), answer_rows("Newest answer."),
            vec![event_row()], step_rows(5000), answer_rows("Another run of its own."),
        ]));
        let paths = vec![live.clone(), stranger, prev.clone()];
        let out = transcript_his_turns_with("/nonexistent/ssh", None, "local", &seat.display().to_string(), &paths, 0, None, None, 5);
        let RemoteHisTurns::Turns { turns, more, .. } = out else { panic!("the walk on This Mac: {out:?}") };
        assert!(!more, "every session was walked to its start");
        assert_eq!(turns.iter().map(|t| t.file).collect::<Vec<_>>(), vec![0, 2], "newest first, never the other lane's");
        let text = |path: &str, from: u64, to: u64| String::from_utf8(fs::read(path).unwrap()[from as usize..to as usize].to_vec()).unwrap();
        assert!(text(&live, turns[0].start, turns[0].row_end).contains("His newest words."));
        assert!(text(&prev, turns[1].start, turns[1].row_end).contains("His earlier words."));

        let reply = text(&live, turns[0].row_end, turns[0].end);
        assert!(reply.contains("Newest answer.") && !reply.contains("task-notification"), "{reply}");
        assert!(text(&live, turns[0].end, turns[0].end + 60).contains("\"origin\":{\"kind\":\"system\"}"));
        assert!(turns[0].ended, "his run had ended where the lane's own began");
        assert_eq!(turns[0].at.as_deref(), Some("2026-10-18T08:00:00.000Z"));
        // Below a byte, at most as many as asked for, and more may lie beyond.
        let out = transcript_his_turns_with(
            "/nonexistent/ssh", None, "local", &seat.display().to_string(), &paths, 0, Some(turns[0].start), None, 1,
        );
        let RemoteHisTurns::Turns { turns: below, more, .. } = out else { panic!("{out:?}") };
        assert_eq!(below, vec![turns[1].clone()]);
        assert!(more);
    }

    #[test]
    fn the_walk_reads_a_sibling_folder_and_refuses_paths_outside_the_projects() {
        let dir = Dir::new("his-turns-sibling");
        let seat = dir.0.join("seat");
        let sibling_dir = seat.join("projects").join("-srv-elsewhere");
        fs::create_dir_all(&sibling_dir).unwrap();
        let write = |name: &str, lane: &str, words: &str| {
            let path = sibling_dir.join(format!("{name}.jsonl"));
            let text = format!("{{\"type\":\"agent-name\",\"agentName\":\"{lane}\"}}\n{}\n", typed_row(words));
            fs::write(&path, text).unwrap();
            path.display().to_string()
        };
        let mine = write(PREV_SID, "orchard", "His words in the other folder.");
        let _stranger = write(OLDEST_SID, "cellar", "The cellar lane's words.");
        let live = session(&seat, LIVE_SID, "orchard", &rows(vec![vec![successor_row()], answer_rows("Read the baton.")]));
        let home = seat.display().to_string();
        let out = transcript_his_turns_with("/nonexistent/ssh", None, "local", &home, &[live.clone()], 0, None, None, 5);
        let RemoteHisTurns::Turns { turns, files, .. } = out else { panic!("the walk on This Mac: {out:?}") };
        assert_eq!(turns.len(), 1, "{turns:?}");
        assert_eq!(files[turns[0].file as usize], mine, "the sibling folder's session of this lane");
        assert!(!files.iter().any(|f| f.contains(OLDEST_SID)), "never another lane's: {files:?}");
        // A path handed from outside the projects tree is never read.
        let outside = dir.0.join("stray.jsonl");
        fs::write(&outside, format!("{}\n{}\n", "{\"type\":\"agent-name\",\"agentName\":\"orchard\"}", typed_row("Outside."))).unwrap();
        let out = transcript_his_turns_with(
            "/nonexistent/ssh", None, "local", &home, &[live.clone(), outside.display().to_string()], 0, None, None, 5,
        );
        assert!(matches!(out, RemoteHisTurns::Unavailable { .. }), "a path outside the seat home is refused: {out:?}");
        // A listed session whose folder steps outside the projects tree is refused at parse.
        let forged = format!("DMUX-TURNS orchard\nF 1 ../x/{PREV_SID}.jsonl\nDMUX-TURNS-END 0 1 1\n");
        assert!(matches!(parse_his_turns(&forged, 5, &home, &[live.clone()]), RemoteHisTurns::Unavailable { .. }));
        let forged = format!("DMUX-TURNS orchard\nF 1 a/b/{PREV_SID}.jsonl\nDMUX-TURNS-END 0 1 1\n");
        assert!(matches!(parse_his_turns(&forged, 5, &home, &[live]), RemoteHisTurns::Unavailable { .. }));
    }

    #[test]
    fn transcript_history_stays_inside_the_selected_account() {
        let dir = Dir::new("account-history");
        let account = dir.0.join("ai-accounts/homes/selected");
        let sibling = dir.0.join("ai-accounts/homes/other");
        let home = account.to_str().unwrap();
        let live = session(&account, LIVE_SID, "studio", &[successor_row()]);
        let older = session(&account, OLDEST_SID, "studio", &[typed_row("Selected account history")]);
        let outside = session(&sibling, PREV_SID, "studio", &[typed_row("Other account history")]);
        let walk = transcript_his_words_with("/nonexistent/ssh", None, "local", home, &[live], 0, None, None, 10);
        let RemoteHisTurns::Turns { turns, files, .. } = walk else { panic!("history failed: {walk:?}") };
        assert!(files.contains(&older));
        assert!(!files.contains(&outside));
        assert!(turns.iter().any(|turn| turn.words.as_deref() == Some("Selected account history")));
        assert!(turns.iter().all(|turn| turn.words.as_deref() != Some("Other account history")));
        let tail = transcript_tail_with("/nonexistent/ssh", None, "local", home, &outside, None, 1024);
        assert!(matches!(tail, RemoteTranscriptTail::Unavailable { ref detail } if detail.contains("outside")));
        #[cfg(unix)]
        {
            let alias = std::path::Path::new(&older).with_file_name(format!("{PREV_SID}.jsonl"));
            std::os::unix::fs::symlink(&outside, &alias).unwrap();
            let tail = transcript_tail_with("/nonexistent/ssh", None, "local", home, alias.to_str().unwrap(), None, 1024);
            assert!(matches!(tail, RemoteTranscriptTail::Unavailable { .. }));
        }
    }

    /// Folders beside the session files (their sub-agents) and names that are not CLI sessions are
    /// never read.
    #[test]
    fn the_walk_lists_the_lanes_own_folder_past_every_handoff() {
        let dir = Dir::new("his-turns-folder");
        let seat = dir.0.join("seat");
        let sid = |lane: u8, i: u32| format!("{lane:02x}000000-0000-4000-8000-{i:012}");
        let stamp = |path: &str, minutes: u64| {
            let at = std::time::UNIX_EPOCH + Duration::from_secs(1_790_000_000 + minutes * 60);
            fs::File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
        };
        let mut minute = 0;
        let oldest = session(&seat, &sid(0xaa, 30), "orchard", &rows(vec![vec![typed_row("His oldest words.")], answer_rows("Oldest answer.")]));
        stamp(&oldest, minute);
        for i in (1..30).rev() {
            minute += 10;
            let mine = session(&seat, &sid(0xaa, i), "orchard", &rows(vec![vec![successor_row()], answer_rows("Read the baton.")]));
            stamp(&mine, minute);
            let other = session(&seat, &sid(0xcc, i), "cellar", &rows(vec![vec![typed_row("His words to the cellar.")], answer_rows("Cellar.")]));
            stamp(&other, minute + 1);
            let side = seat.join("projects").join("-srv-orchard").join(sid(0xaa, i)).join("subagents");
            fs::create_dir_all(&side).unwrap();
            fs::write(side.join("agent-a1.jsonl"), format!("{}\n", typed_row("A sub-agent's prompt."))).unwrap();
        }
        fs::write(seat.join("projects").join("-srv-orchard").join("notes.jsonl"), format!("{}\n", typed_row("Not a session."))).unwrap();
        let live = session(&seat, &sid(0xaa, 0), "orchard", &rows(vec![vec![successor_row()], answer_rows("Read the baton.")]));
        stamp(&live, minute + 20);
        let home = seat.display().to_string();
        let out = transcript_his_turns_with("/nonexistent/ssh", None, "local", &home, &[live.clone()], 0, None, None, 5);
        let RemoteHisTurns::Turns { turns, more, files, cursor, .. } = out else { panic!("the walk on This Mac: {out:?}") };
        assert_eq!(turns.len(), 1, "his one turn in the orchard, thirty sessions back: {turns:?}");
        assert!(!more, "every session of the lane was walked to its start");
        assert_eq!(cursor, None);
        assert_eq!(files, vec![live.clone(), oldest.clone()], "only the session that holds his turn is named");
        let text = String::from_utf8(fs::read(&oldest).unwrap()).unwrap();
        assert!(text[turns[0].start as usize..turns[0].row_end as usize].contains("His oldest words."));
        // Going on from a session the walk listed, below a byte there: only the folder after it is listed.
        let out = transcript_his_turns_with(
            "/nonexistent/ssh", None, "local", &home, &[live.clone(), files[1].clone()], 1, Some(turns[0].start), None, 5,
        );
        let RemoteHisTurns::Turns { turns: below, more, files: none, .. } = out else { panic!("{out:?}") };
        assert!(below.is_empty() && !more, "nothing of his before his oldest turn: {below:?}");
        assert_eq!(none.len(), 2);
    }

    #[test]
    fn a_walk_for_his_words_names_the_same_turns_with_his_words() {

        let dir = Dir::new("his-words");
        let seat = dir.0.join("seat");
        let live = session(&seat, LIVE_SID, "orchard", &rows(vec![
            vec![successor_row()], answer_rows("Read the baton."),
            vec![typed_row("Plant the pear trees.")], step_rows(50), answer_rows("Planted."),
            vec![typed_row("Water them at dusk.")], answer_rows("Watered."),
        ]));
        let home = seat.display().to_string();
        let paths = vec![live.clone()];
        let plain = transcript_his_turns_with("/nonexistent/ssh", None, "local", &home, &paths, 0, None, None, 5);
        let said = transcript_his_words_with("/nonexistent/ssh", None, "local", &home, &paths, 0, None, None, 5);
        let RemoteHisTurns::Turns { turns: plain, .. } = plain else { panic!("{plain:?}") };
        let RemoteHisTurns::Turns { turns: said, .. } = said else { panic!("{said:?}") };
        assert_eq!(plain.len(), 2);
        assert!(plain.iter().all(|t| t.words.is_none()), "the plain walk sends no words");
        let places = |t: &[HisTurnAt]| t.iter().map(|t| (t.file, t.start, t.row_end, t.end)).collect::<Vec<_>>();
        assert_eq!(places(&said), places(&plain), "the same turns, in the same places");
        assert_eq!(said[0].words.as_deref(), Some("Water them at dusk."));
        assert_eq!(said[1].words.as_deref(), Some("Plant the pear trees."));
        let row = serde_json::to_value(&plain[0]).unwrap();
        assert!(row.get("words").is_none(), "an IPC row of the plain walk keeps its old shape: {row}");
        let script = transcript_his_turns_script(SEAT_HOME, &paths, 0, None, None, 5, true);
        assert!(script.contains("\"$home\" --words --bytes "), "{script}");
        // The program's own text names the flag, so the plain walk is read by where its arguments begin.
        assert!(transcript_his_turns_script(SEAT_HOME, &paths, 0, None, None, 5, false).contains("\"$home\" --bytes "));
    }

    #[test]
    fn a_walk_answer_gives_words_only_to_the_turn_before_them() {
        let one = [TRANSCRIPT.to_string()];
        let answer = "DMUX-TURNS orchard\nT 0 10 90 500 1 -\nW \"Hello \\u00e9 there\"\nT 0 5 9 10 1 -\nW \"Kept out\"\nDMUX-TURNS-END 1 4 100\n";
        let RemoteHisTurns::Turns { turns, .. } = parse_his_turns(answer, 1, SEAT_HOME, &one) else { panic!() };
        assert_eq!(turns.len(), 1, "only as many as asked for");
        assert_eq!(turns[0].words.as_deref(), Some("Hello \u{e9} there"));
        let unread = |text: &str| matches!(parse_his_turns(text, 5, SEAT_HOME, &one), RemoteHisTurns::Unavailable { .. });
        assert!(unread("DMUX-TURNS -\nT 0 10 90 500 1 -\nW not json\nDMUX-TURNS-END 0 1 1\n"), "words it cannot read");
        assert!(unread("DMUX-TURNS -\nT 0 10 90 500 1 -\nW \"a\"\nW \"b\"\nDMUX-TURNS-END 0 1 1\n") == false,
            "a second W line after the first names no turn and is passed over");
        let long = format!("DMUX-TURNS -\nT 0 10 90 500 1 -\nW \"{}\"\nDMUX-TURNS-END 0 1 1\n", "a".repeat(HIS_WORDS_MOST + 1));
        assert!(unread(&long), "words longer than a walk sends");
        let RemoteHisTurns::Turns { turns, .. } = parse_his_turns("DMUX-TURNS -\nW \"stray\"\nT 0 10 90 500 1 -\nDMUX-TURNS-END 0 1 1\n", 5, SEAT_HOME, &one) else { panic!() };
        assert_eq!(turns[0].words, None, "words before any turn belong to none");
    }

    #[test]
    fn a_walk_answer_names_its_listed_sessions_and_its_cursor_strictly() {
        let live = TRANSCRIPT.to_string();
        let folder = live.rsplit_once('/').unwrap().0.to_string();
        let one = [live.clone()];
        let listed = "DMUX-TURNS orchard\nF 1 87654321-1234-1234-1234-123456789abc.jsonl\nT 1 10 90 500 1 -\nDMUX-TURNS-END 1 40 268435456 1 9 90\n";
        let RemoteHisTurns::Turns { turns, files, cursor, more, .. } = parse_his_turns(listed, 5, SEAT_HOME, &one) else { panic!() };
        assert_eq!(files, vec![live.clone(), format!("{folder}/87654321-1234-1234-1234-123456789abc.jsonl")]);
        assert_eq!(turns[0].file, 1);
        assert!(more);
        assert_eq!(cursor, Some(HisTurnsCursor { file: 1, before: 9, bound: 90 }));
        let unread = |text: &str| matches!(parse_his_turns(text, 5, SEAT_HOME, &one), RemoteHisTurns::Unavailable { .. });
        assert!(unread("DMUX-TURNS -\nF 2 87654321-1234-1234-1234-123456789abc.jsonl\nDMUX-TURNS-END 0 1 1\n"), "out of order");
        assert!(unread("DMUX-TURNS -\nF 1 ../../etc/passwd\nDMUX-TURNS-END 0 1 1\n"), "not a session file");
        assert!(unread("DMUX-TURNS -\nF 1 notes.jsonl\nDMUX-TURNS-END 0 1 1\n"), "not a CLI session");
        assert!(unread(&format!("DMUX-TURNS -\nF 1 {}\nDMUX-TURNS-END 0 1 1\n", live.rsplit_once('/').unwrap().1)), "the live one again");
        assert!(unread("DMUX-TURNS -\nT 1 10 90 500 1 -\nDMUX-TURNS-END 0 1 1\n"), "a file never named");
        assert!(unread("DMUX-TURNS -\nDMUX-TURNS-END 1 1 1 3 9 90\n"), "a cursor in a file never named");
        assert!(unread("DMUX-TURNS -\nDMUX-TURNS-END 1 1 1 0 90 9\n"), "a cursor whose bound lies before it");
        assert!(unread("DMUX-TURNS -\nDMUX-TURNS-END 0 1 1 0 9 90\n"), "a cursor on a walk that says it is done");
        assert!(unread("DMUX-TURNS -\nDMUX-TURNS-END 1 1 1 0 9\n"), "half a cursor");
    }

    #[test]
    fn a_walk_refuses_a_bad_ask_before_any_transport() {
        let seat = "/srv/ai-accounts/homes/claude-gamma";
        let one = vec![TRANSCRIPT.to_string()];
        let refused = |out: RemoteHisTurns, words: &str| {
            assert!(matches!(out, RemoteHisTurns::Unavailable { ref detail } if detail.contains(words)), "{out:?}");
        };
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &one, 0, None, None, 0), "between 1 and 50");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &one, 0, None, None, HIS_TURNS_MOST + 1), "between 1 and 50");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &[], 0, None, None, 5), "between 1 and 16");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &vec![TRANSCRIPT.to_string(); 17], 0, None, None, 5), "between 1 and 16");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &one, 1, None, None, 5), "begin in one of the transcripts");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &one, 0, Some(900), Some(800), 5), "must not lie before");
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &one, 0, None, Some(800), 5), "needs the byte");
        let outside = vec![
            TRANSCRIPT.to_string(),
            "/another-estate/ai-accounts/homes/claude-other/projects/-srv-work/12345678-1234-1234-1234-123456789abc.jsonl".to_string(),
        ];
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &outside, 0, None, None, 5), "outside its seat home");
        let quoted = vec![format!("{seat}/projects/-srv-work/it's.jsonl")];
        refused(transcript_his_turns_with("/bin/true", None, "", seat, &quoted, 0, None, None, 5), "quote");
    }

    #[test]
    fn the_walk_script_is_the_one_program_with_every_path_quoted() {
        let paths = vec![TRANSCRIPT.to_string(), TRANSCRIPT.replace("12345678", "87654321")];
        let script = transcript_his_turns_script(SEAT_HOME, &paths, 1, Some(4096), Some(8192), 5, false);
        assert!(script.contains(&crate::single_quoted(TRANSCRIPT_HIS_TURNS_PY)), "the program rides whole");
        assert!(script.contains(&format!("\"$home\" --bytes 268435456 --bound 8192 4096 1 5 '{}' '{}'", paths[0], paths[1])), "{script}");
        assert!(script.contains("command -v python3"), "{script}");
        assert!(!script.contains("base64"), "the walk sends no transcript bytes: {script}");
        let end = transcript_his_turns_script(SEAT_HOME, &paths[..1], 0, None, None, 50, false);
        assert!(end.contains("\"$home\" --bytes 268435456 - 0 50 '"), "{end}");
    }

    #[test]
    fn a_walk_answer_is_read_strictly_and_capped_at_the_ask() {
        let three = "DMUX-TURNS orchard\nT 0 900 1000 4000 1 2026-10-18T08:00:00.000Z\nT 0 500 600 900 0 -\nT 1 10 90 500 1 -\nDMUX-TURNS-END 1 12 4096\n";
        let two = [TRANSCRIPT.to_string(), TRANSCRIPT.replace("12345678", "87654321")];
        let RemoteHisTurns::Turns { turns, more, ms, walked, files, cursor } = parse_his_turns(three, 2, SEAT_HOME, &two) else { panic!() };
        assert_eq!((files.as_slice(), cursor), (two.as_slice(), None));
        assert_eq!(turns.len(), 2, "never more than asked for");
        assert_eq!((more, ms, walked), (true, 12, 4096));
        assert_eq!(turns[0], HisTurnAt { file: 0, start: 900, row_end: 1000, end: 4000, ended: true, at: Some("2026-10-18T08:00:00.000Z".into()), words: None });
        assert_eq!(turns[1].at, None);
        let unread = |text: &str| matches!(parse_his_turns(text, 5, SEAT_HOME, &two), RemoteHisTurns::Unavailable { .. });
        assert!(unread("DMUX-TURNS -\nT 0 1 2 3 0 -\n"), "a walk with no end line did not finish");
        assert!(unread("DMUX-TURNS -\nT 2 1 2 3 0 -\nDMUX-TURNS-END 0 1 1\n"), "a file it was not given");
        assert!(unread("DMUX-TURNS -\nT 0 5 2 3 0 -\nDMUX-TURNS-END 0 1 1\n"), "a row that ends before it starts");
        assert!(unread("DMUX-TURNS -\nT 0 1 2 3 0 a'b\nDMUX-TURNS-END 0 1 1\n"), "a time that is not one");
        assert!(unread("hello\n"));
        assert_eq!(
            parse_his_turns("DMUX-ERR no such transcript on this host\n", 5, SEAT_HOME, &two[..1]),
            RemoteHisTurns::Unavailable { detail: "no such transcript on this host".into() },
        );
        assert!(matches!(
            parse_his_turns("DMUX-TURNS -\nDMUX-TURNS-END 0 3 0\n", 5, SEAT_HOME, &two[..1]),
            RemoteHisTurns::Turns { ref turns, more: false, .. } if turns.is_empty()
        ));
    }

    #[test]
    #[ignore]
    fn his_turns_walk_is_fast_on_100_mb_of_transcripts() {
        let dir = Dir::new("his-turns-time");
        let seat = dir.0.join("seat");
        let mut block = String::new();
        for line in rows(vec![vec![event_row()], step_rows(4000), step_rows(100_000), answer_rows("A run of the lane's own.")]) {
            block.push_str(&line);
            block.push('\n');
        }
        for _ in 0..20 {
            block.push_str(r#"{"type":"progress","data":{"type":"hook_progress","hookName":"PostToolUse"}}"#);
            block.push('\n');
        }
        let write = |sid: &str, his: bool, mb: usize| -> String {
            let path = session(&seat, sid, "orchard", &[]);
            let mut text = fs::read_to_string(&path).unwrap();
            if his {
                for i in 0..12 {
                    for line in rows(vec![vec![typed_row(&format!("His words number {i}."))], answer_rows("His answer.")]) {
                        text.push_str(&line);
                        text.push('\n');
                    }
                }
            }
            while text.len() < mb * 1024 * 1024 {
                text.push_str(&block);
            }
            fs::write(&path, &text).unwrap();
            path
        };
        let paths = vec![write(LIVE_SID, false, 34), write(PREV_SID, false, 33), write(OLDEST_SID, true, 33)];
        let total: u64 = paths.iter().map(|p| fs::metadata(p).unwrap().len()).sum();
        assert!(total >= 100 * 1024 * 1024, "{total}");
        let started = std::time::Instant::now();
        let out = transcript_his_turns_with("/nonexistent/ssh", None, "local", &seat.display().to_string(), &paths, 0, None, None, 10);
        let took = started.elapsed();
        let RemoteHisTurns::Turns { turns, ms, walked, .. } = out else { panic!("{out:?}") };
        println!("HIS_TURNS_WALK total_bytes={total} walked={walked} far_side_ms={ms} whole_ms={} turns={}", took.as_millis(), turns.len());
        assert_eq!(turns.len(), 10);
        assert!(turns.iter().all(|t| t.file == 2));
        assert!(took < Duration::from_secs(2), "the walk took {took:?}");
    }

    /* ---------- the cache ---------- */

    #[test]
    fn an_unchanged_file_is_served_without_its_bytes_crossing_the_link() {
        let dir = Dir::new("fresh");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        cache.put(crate::TEST_HOST, "/srv/report.md", &DocStamp { mtime: "111.5".into(), size: 4 }, "aGkK");

        // The far side is asked ONCE and answers FRESH, so the reader has to
        // find the bytes here rather than on the wire.
        let ssh = fake("fresh", "echo 'DMUX-FRESH'");
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/report.md"),
            busy_doc,
        );
        assert_eq!(out, RemoteDoc::File { base64: "aGkK".into() });
    }

    #[test]
    fn the_held_stamp_travels_out_with_the_command_so_one_trip_decides_freshness() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("stampout");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        cache.put(crate::TEST_HOST, "/srv/report.md", &DocStamp { mtime: "111.5".into(), size: 4 }, "aGkK");

        // The fake reports the script it was handed, on the far side's own
        // refusal channel, so the comparison is readable in the answer.
        let ssh = fake("stampout", "echo \"DMUX-ERR $*\"");
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/report.md"),
            busy_doc,
        );
        match out {
            RemoteDoc::Unavailable { detail } => {
                assert!(detail.contains("\"$mt\" = '111.5'"), "{detail}");
                assert!(detail.contains("\"$sz\" = '4'"), "{detail}");
                assert!(detail.contains("DMUX-FRESH"), "{detail}");
            }
            other => panic!("expected the echoed script, got {other:?}"),
        }
    }

    #[test]
    fn nothing_held_sends_a_sentinel_no_stat_can_equal() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("nostamp");
        assert!(DocCache::at(&dir.0).ready());
        let ssh = fake("nostamp", "echo \"DMUX-ERR $*\"");
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/new.md"),
            busy_doc,
        );
        match out {
            RemoteDoc::Unavailable { detail } => {
                assert!(detail.contains("\"$mt\" = '-'"), "{detail}");
                assert!(detail.contains("\"$sz\" = '-'"), "{detail}");
            }
            other => panic!("expected the echoed script, got {other:?}"),
        }
    }

    #[test]
    fn a_changed_file_fetches_and_replaces_what_was_held() {
        let dir = Dir::new("stale");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        cache.put(crate::TEST_HOST, "/srv/report.md", &DocStamp { mtime: "111".into(), size: 4 }, "b2xk");

        let ssh = fake("stale", "echo 'DMUX-STAMP 222.25 6'; echo 'bmV3ZXI='");
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/report.md"),
            busy_doc,
        );
        assert_eq!(out, RemoteDoc::File { base64: "bmV3ZXI=".into() });
        assert_eq!(
            cache.held(crate::TEST_HOST, "/srv/report.md"),
            Some(DocStamp { mtime: "222.25".into(), size: 6 })
        );
        assert_eq!(cache.serve(crate::TEST_HOST, "/srv/report.md").as_deref(), Some("bmV3ZXI="));
    }

    #[test]
    fn the_cache_survives_the_process_that_wrote_it() {
        let dir = Dir::new("restart");
        {
            let first = DocCache::at(&dir.0);
            assert!(first.ready());
            first.put("", "/srv/x.md", &DocStamp { mtime: "9".into(), size: 2 }, "aGk=");
        }
        // A SECOND CACHE, built from nothing but the directory, the way the
        // next launch of the app builds one.
        let second = DocCache::at(&dir.0);
        assert_eq!(second.held("", "/srv/x.md"), Some(DocStamp { mtime: "9".into(), size: 2 }));
        assert_eq!(second.serve("", "/srv/x.md").as_deref(), Some("aGk="));
    }

    #[test]
    fn the_cache_stays_under_its_ceiling_and_drops_the_oldest_first() {
        let dir = Dir::new("bound");
        let cache = DocCache::with_ceiling(&dir.0, 300);
        assert!(cache.ready());
        let body = "a".repeat(100);
        for (n, path) in ["/a", "/b", "/c"].iter().enumerate() {
            cache.put("", path, &DocStamp { mtime: format!("{n}"), size: 75 }, &body);
            // The used stamp is whole seconds, so the order is stated rather
            // than raced: this is what a sweep must sort by.
            age(&dir.0, "", path, 100 - n as u64);
        }
        assert_eq!(cache.bytes_held(), 300);
        cache.put("", "/d", &DocStamp { mtime: "3".into(), size: 75 }, &body);
        assert!(cache.bytes_held() <= 300, "held {}", cache.bytes_held());
        // /a was the oldest by `used`, so /a is the one that went.
        assert!(cache.serve("", "/a").is_none());
        assert!(cache.serve("", "/d").is_some());
        assert!(cache.serve("", "/c").is_some());
    }

    /* ---------- two writers at once ---------- */

    #[test]
    fn two_writers_never_delete_each_others_payloads() {
        let dir = Dir::new("writers");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let writers = 4usize;
        let each = 40usize;
        let mut hands = Vec::new();
        for w in 0..writers {
            let mine = cache.clone();
            hands.push(std::thread::spawn(move || {
                for n in 0..each {
                    let path = format!("/srv/w{w}-{n}.md");
                    mine.put("", &path, &DocStamp { mtime: "5".into(), size: 2 }, "aGk=");
                }
            }));
        }
        for hand in hands {
            hand.join().unwrap();
        }
        for w in 0..writers {
            for n in 0..each {
                let path = format!("/srv/w{w}-{n}.md");
                assert_eq!(cache.serve("", &path).as_deref(), Some("aGk="), "{path} was lost");
            }
        }
    }

    /// A payload whose record has not landed yet is a write in progress, not a
    /// leftover. This is the same gap from the outside: a second process holds
    /// none of this one's locks, so the age is what protects it.
    #[test]
    fn a_sweep_leaves_a_payload_that_is_still_being_recorded() {
        let dir = Dir::new("inflight");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let body = dir.0.join(format!("{}.b64", key("", "/srv/landing.md")));
        fs::write(&body, "aGk=").unwrap();
        cache.sweep();
        assert!(body.is_file(), "a payload written a moment ago was swept away");
    }

    /// And a payload that really is a leftover still goes, or a crash would
    /// leave bytes in the cache forever.
    #[test]
    fn a_sweep_still_clears_an_old_payload_nothing_records() {
        let dir = Dir::new("leftover");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let body = dir.0.join(format!("{}.b64", key("", "/srv/orphan.md")));
        fs::write(&body, "aGk=").unwrap();
        let stale = dir.0.join("abcd.b64.999.0.tmp");
        fs::write(&stale, "half").unwrap();
        // Older than the grace by a decade, stated rather than waited for.
        for old in [&body, &stale] {
            let out = std::process::Command::new("touch")
                .args(["-t", "201501010000", old.to_str().unwrap()])
                .output()
                .unwrap();
            assert!(out.status.success(), "{out:?}");
        }
        cache.sweep();
        assert!(!body.is_file(), "an old payload nothing records should go");
        assert!(!stale.is_file(), "an old temp file a crash left should go");
    }

    /// Push one entry's last-used stamp back by `by` seconds.
    fn age(root: &Path, host: &str, path: &str, by: u64) {
        let meta = root.join(format!("{}.json", key(host, path)));
        let raw = fs::read_to_string(&meta).unwrap();
        let mut entry: Entry = serde_json::from_str(&raw).unwrap();
        entry.used = entry.used.saturating_sub(by);
        fs::write(&meta, serde_json::to_string(&entry).unwrap()).unwrap();
    }

    #[test]
    fn a_record_for_another_file_is_a_miss_and_never_that_other_file() {
        let dir = Dir::new("collision");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        cache.put("", "/srv/one.md", &DocStamp { mtime: "1".into(), size: 2 }, "b25l");
        // Forge the collision: the record for /srv/one.md moved under the name
        // /srv/two.md would hash to, which is what a real collision looks like.
        let from = dir.0.join(format!("{}.json", key("", "/srv/one.md")));
        let to = dir.0.join(format!("{}.json", key("", "/srv/two.md")));
        fs::copy(&from, &to).unwrap();
        fs::copy(
            dir.0.join(format!("{}.b64", key("", "/srv/one.md"))),
            dir.0.join(format!("{}.b64", key("", "/srv/two.md"))),
        )
        .unwrap();
        assert!(cache.serve("", "/srv/two.md").is_none());
        assert!(cache.held("", "/srv/two.md").is_none());
    }

    #[test]
    fn a_stamp_that_is_not_a_stat_is_never_put_in_a_remote_command() {
        // The record is a file on this disk, so this is the guard that keeps a
        // hand edited one out of a shell.
        let hostile = DocStamp { mtime: "1'; rm -rf /; echo '".into(), size: 4 };
        assert!(!hostile.sendable());
        let script = remote_script("/srv/x.md", &Ask::Document(Some(&hostile)));
        assert!(!script.contains("rm -rf"), "{script}");
        assert!(script.contains("\"$mt\" = '-'"), "{script}");
    }

    #[test]
    fn a_path_with_a_space_survives_the_remote_shell() {
        let dir = Dir::new("space");
        let folder = dir.0.join("globex");
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("A3-STORE-AUDIT-DELIVERY-DRAFT.md");
        fs::write(&file, b"the delivery draft").unwrap();
        let script = remote_script(file.to_str().unwrap(), &Ask::Stamp);
        let out = std::process::Command::new("/bin/sh").arg("-c").arg(&script).output().unwrap();
        let said = String::from_utf8_lossy(&out.stdout);
        assert!(said.starts_with("DMUX-STAMP "), "{said} from {script}");
        assert!(said.contains(" 18"), "the size of the draft is missing from {said}");
    }

    #[test]
    fn the_far_side_still_refuses_an_over_sized_file_by_naming_its_size() {
        // The wording is a contract: lib/doc.ts reads a landed upload's size
        // out of this sentence rather than transferring the file.
        let script = remote_script("/srv/big.bin", &Ask::Document(None));
        assert!(script.contains("that file is ${sz} bytes, over the"), "{script}");
        assert!(script.contains(&DOC_READ_MAX.to_string()), "{script}");
    }

    /// A file of exactly `len` bytes with none of them written: the far side
    /// measures it with `wc -c` and refuses it before a byte is read.
    fn sparse(path: &Path, len: u64) {
        fs::File::create(path).unwrap().set_len(len).unwrap();
    }

    /// What the far side prints for one script, run by the shell a host runs.
    fn far_side(script: &str) -> String {
        let out = std::process::Command::new("/bin/sh").arg("-c").arg(script).output().unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// Generate a large HTML document with inline images to exercise the cached read.
    fn pitch_shaped_page() -> Vec<u8> {
        let picture = "/9j/4AAQSkZJRgABAQAAAQABAAD".repeat(4400);
        let words = "Every room is paired with one honest material and one light. ".repeat(640);
        let mut page = String::from("<!doctype html><html><head><title>A pitch</title></head><body>");
        for section in 0..30 {
            page.push_str(&format!("<section><h2>Section {section}</h2><p>{words}</p>"));
            for picture_no in (0..64).filter(|n| n % 30 == section) {
                page.push_str(&format!(
                    "<img alt=\"picture {picture_no}\" src=\"data:image/jpeg;base64,{picture}\">"
                ));
            }
            page.push_str("</section>");
        }
        page.push_str("</body></html>");
        page.into_bytes()
    }

    #[test]
    fn the_ceiling_follows_the_html_extension_the_frontend_reads() {
        for path in ["/srv/pitch.html", "/srv/PITCH.HTM", "~/out/a.b.Html", "report.htm"] {
            assert_eq!(doc_read_max(path), HTML_READ_MAX, "{path}");
        }
        for path in [
            "/srv/notes.md",
            "/srv/picture.png",
            "/srv/asks.json",
            "/srv/site.html/readme.md",
            "/srv/.html",
            "/srv/html",
            "/srv/a.html.bak",
            "/srv/a.xhtml",
        ] {
            assert_eq!(doc_read_max(path), DOC_READ_MAX, "{path}");
        }
    }

    #[test]
    fn an_html_page_heavy_with_inline_pictures_crosses_both_readers() {
        let dir = Dir::new("pitch");
        let file = dir.0.join("pitch.html");
        let page = pitch_shaped_page();
        assert!(page.len() as u64 > 2 * DOC_READ_MAX, "the fixture is {} bytes", page.len());
        fs::write(&file, &page).unwrap();
        let path = file.to_str().unwrap();

        let started = std::time::Instant::now();
        let cached = far_side(&remote_script(path, &Ask::Document(None)));
        eprintln!(
            "far side read of a {} byte page: {} ms, {} bytes of answer",
            page.len(),
            started.elapsed().as_millis(),
            cached.len()
        );
        let (stamp, body) = cached.split_once('\n').unwrap_or((cached.as_str(), ""));
        assert!(!cached.starts_with("DMUX-ERR"), "{stamp}");
        assert!(stamp.starts_with("DMUX-STAMP ") && stamp.ends_with(&format!(" {}", page.len())), "{stamp}");
        let b64: String = body.split_whitespace().collect();
        assert_eq!(from_base64(&b64).unwrap(), page, "the cached reader's bytes");

        let uncached = far_side(&doc_read_script(path));
        assert!(!uncached.starts_with("DMUX-ERR"), "{}", &uncached[..uncached.len().min(120)]);
        let b64: String = uncached.split_whitespace().collect();
        assert_eq!(from_base64(&b64).unwrap(), page, "the uncached reader's bytes");
    }

    #[test]
    fn an_html_page_over_its_own_ceiling_is_still_refused_by_its_size() {
        let dir = Dir::new("huge");
        let page = dir.0.join("huge.html");
        sparse(&page, HTML_READ_MAX + 1);
        let path = page.to_str().unwrap();
        let expect = format!(
            "DMUX-ERR that file is {} bytes, over the {} a doc pane will draw",
            HTML_READ_MAX + 1,
            HTML_READ_MAX
        );
        assert_eq!(far_side(&remote_script(path, &Ask::Document(None))).trim(), expect);
        assert_eq!(far_side(&doc_read_script(path)).trim(), expect);
    }

    #[test]
    fn every_other_file_keeps_the_four_mebibyte_ceiling() {
        let dir = Dir::new("notes");
        let notes = dir.0.join("notes.md");
        sparse(&notes, DOC_READ_MAX + 1);
        let path = notes.to_str().unwrap();
        let expect = format!(
            "DMUX-ERR that file is {} bytes, over the {} a doc pane will draw",
            DOC_READ_MAX + 1,
            DOC_READ_MAX
        );
        assert_eq!(far_side(&remote_script(path, &Ask::Document(None))).trim(), expect);
        assert_eq!(far_side(&doc_read_script(path)).trim(), expect);
    }

    /* ---------- one held connection ---------- */

    /// One host field, read the way every transport in this crate reads it.
    fn spec(host: &str) -> HostSpec {
        host_spec(host).unwrap()
    }

    /// The ControlPath one set of flags names.
    fn socket_of(flags: &[String]) -> String {
        flags
            .iter()
            .find_map(|f| f.strip_prefix("ControlPath="))
            .unwrap_or_default()
            .to_string()
    }

    #[test]
    fn every_read_to_one_host_names_one_socket_and_a_different_host_another() {
        let dir = Dir::short("control");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let one = control_flags(Some(&cache), &spec("user@estate"));
        let two = control_flags(Some(&cache), &spec("user@estate"));
        let other = control_flags(Some(&cache), &spec("ubuntu@client"));
        assert_eq!(one, two);
        assert_ne!(one, other);
        assert!(one.contains(&"ControlMaster=auto".to_string()));
        assert!(one.iter().any(|f| f == &format!("ControlPersist={CONTROL_PERSIST_SECONDS}")));
        assert!(one.iter().any(|f| f.starts_with("ControlPath=")));
    }

    #[test]
    fn the_inbox_listing_holds_a_socket_of_its_own_beside_the_shared_one() {
        let dir = Dir::short("inboxctl");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let shared = control_flags(Some(&cache), &spec("user@estate"));
        let inbox = inbox_control_flags_with(
            Some(&cache),
            &spec("user@estate"),
            std::env::var_os("HOME").map(PathBuf::from),
            None,
        );
        let socket = |flags: &[String]| flags.iter().find_map(|f| f.strip_prefix("ControlPath=")).unwrap().to_string();
        assert_ne!(socket(&shared), socket(&inbox));
        assert!(socket(&inbox).ends_with("-inbox.s"), "{}", socket(&inbox));
        assert!(inbox.contains(&"ControlMaster=auto".to_string()));
        assert!(inbox.contains(&"ControlPersist=120".to_string()));
        assert!(inbox.contains(&"ServerAliveInterval=10".to_string()));
        assert!(inbox.contains(&"ServerAliveCountMax=3".to_string()));
        assert!(inbox.contains(&"Compression=yes".to_string()));
        assert!(shared.contains(&"Compression=yes".to_string()), "the shared master is compressed too");
        assert!(shared.contains(&"ServerAliveCountMax=6".to_string()));
        // Outside the app no root is named and the listing keeps its fresh dial.
        assert!(inbox_held_flags(&spec("user@estate")).is_empty() || HELD_ROOT.get().is_some());
        assert!(inbox_control_flags_with(None, &spec("user@estate"), None, None).is_empty());
    }

    #[test]
    fn one_host_with_two_endpoints_holds_two_sockets() {
        let dir = Dir::short("endpoint");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let shapes = [
            "a@b",
            "ssh -p 2222 a@b",
            "ssh -p 22 a@b",
            "ssh -i /tmp/one a@b",
            "ssh -i /tmp/two a@b",
        ];
        let sockets: Vec<String> = shapes
            .iter()
            .map(|shape| socket_of(&control_flags(Some(&cache), &spec(shape))))
            .collect();
        for (n, socket) in sockets.iter().enumerate() {
            assert!(!socket.is_empty(), "{} named no socket", shapes[n]);
            for (m, other) in sockets.iter().enumerate() {
                if n != m {
                    assert_ne!(socket, other, "{} and {} share a socket", shapes[n], shapes[m]);
                }
            }
        }
        // And the same endpoint, spelled the same way, is still one socket.
        assert_eq!(sockets[1], socket_of(&control_flags(Some(&cache), &spec("ssh -p 2222 a@b"))));
    }

    /// THE CEILING HOLDS FOR EVERY ENDPOINT, BY CONSTRUCTION. The socket's name
    /// is a fixed width hash, so a hundred character identity path cannot push
    /// the path over the ceiling that a short one fits under.
    #[test]
    fn the_socket_path_is_one_length_whatever_the_endpoint_is() {
        let dir = Dir::short("width");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let short = socket_of(&control_flags(Some(&cache), &spec("a@b")));
        let long = socket_of(&control_flags(
            Some(&cache),
            &spec(&format!("ssh -i /Users/tester/{} -p 65535 averylongaccountname@some.very.long.host.name.example", "k".repeat(120))),
        ));
        assert!(!short.is_empty());
        assert_eq!(short.len(), long.len(), "{short} and {long}");
        assert_ne!(short, long);
    }

    #[test]
    fn no_cache_root_means_no_control_options_rather_than_a_broken_read() {
        assert!(control_flags(None, &spec("user@estate")).is_empty());

        let dir = Dir::new("unmade");
        let cache = DocCache::at(dir.0.join("never"));
        assert!(control_flags_with_home(Some(&cache), &spec("user@estate"), None).is_empty());
    }

    fn deep_root(dir: &Dir) -> PathBuf {
        dir.0.join("a".repeat(90))
    }

    #[test]
    fn a_socket_path_at_the_unix_ceiling_moves_to_the_short_directory_in_the_home() {
        let dir = Dir::new(&"deep/".repeat(20).replace('/', "-"));
        let cache = DocCache::at(deep_root(&dir));
        let home = PathBuf::from("/Users/tester");
        let chosen = cache.control_dir_with_home(Some(home.clone()));
        assert_eq!(chosen, home.join(CONTROL_FALLBACK_DIR), "{chosen:?}");
        assert!(socket_fits(&chosen), "the fallback has to fit or it is not one");
    }

    #[test]
    fn a_home_that_is_also_too_long_is_left_off_rather_than_risked() {
        let dir = Dir::new(&"deep/".repeat(20).replace('/', "-"));
        let deep = deep_root(&dir);
        let cache = DocCache::at(&deep);
        assert!(cache.ready());
        // Nowhere short enough to put a socket, so the flags come off and the
        // read is made plainly, which is where this file started.
        let long_home = PathBuf::from("/".to_string() + &"h".repeat(90));
        assert_eq!(cache.control_dir_with_home(Some(long_home)), deep.join("ssh"));
        assert_eq!(cache.control_dir_with_home(None), deep.join("ssh"));
        // And with nowhere to fall back to, the flags come off, which is the
        // answer this file gave for every over-long root before this round.
        assert!(
            control_flags_with_home(Some(&cache), &spec("user@estate"), None).is_empty(),
            "a socket path over {CONTROL_PATH_MAX} bytes must be refused"
        );
    }

    #[test]
    fn a_deep_root_on_a_short_home_holds_its_masters_after_all() {
        let dir = Dir::new(&"deep/".repeat(20).replace('/', "-"));
        let cache = DocCache::at(deep_root(&dir));
        assert!(cache.ready());
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let short_home = home
            .map(|home| socket_fits(&home.join(CONTROL_FALLBACK_DIR)))
            .unwrap_or(false);
        assert_eq!(
            !control_flags(Some(&cache), &spec("user@estate")).is_empty(),
            short_home,
            "a root past the ceiling holds its masters exactly when the home is short enough",
        );
    }

    /// THE WALK'S ARITHMETIC, WRITTEN AS A TEST SO NOBODY HAS TO REDO IT.
    ///
    /// `scripts/real-app-mac-walk` requires REMOTE_ROOT under
    /// `/Users/tester/Documents/dmux/.scratch-er/real-app-walk`, 52 characters,
    /// and runs the packaged app with a private HOME at `<root>/<run id>/home`.
    /// A socket directory may be at most 67 characters, and the walk's home is
    /// 52 + 1 + len(run id) + 5, so its `.dmux-ssh` is 68 + len(run id). Even a
    /// ONE CHARACTER run id is over, and the real ones are stamps about twenty
    /// long. So the home fallback can never fit there, the walk's app held no
    /// ssh master at all, and that is why its media door forward could not open
    /// and no film could load in a tile.
    ///
    /// THE BOUNDARY IS WORTH STATING EXACTLY, because I first wrote this sum as
    /// "impossible even with a zero length run id" and this test failed: with no
    /// run id at all the path is 67 and fits precisely, at the ceiling. It is
    /// the separator plus any REAL run id that puts it over. A directory with no
    /// name is not a case that can occur, but the claim has to be true as
    /// written, not nearly true.
    #[test]
    fn the_walks_own_home_cannot_hold_a_socket_for_any_real_run_id() {
        let suffix = format!("/home/{CONTROL_FALLBACK_DIR}/");
        let root = format!("/{}", "x".repeat(CONTROL_PATH_MAX - CONTROL_SOCKET_NAME_LEN - suffix.len() - 1));
        // The shortest run id anyone could give it.
        let shortest = PathBuf::from(format!("{root}/x/home"));
        assert!(
            !socket_fits(&shortest.join(CONTROL_FALLBACK_DIR)),
            "if this ever fits, the named directory below is no longer needed",
        );
        // And the boundary itself, so the comment above cannot rot.
        let no_run_id = PathBuf::from(format!("{root}/home"));
        assert!(
            socket_fits(&no_run_id.join(CONTROL_FALLBACK_DIR)),
            "the zero run id path is exactly at the ceiling and does fit",
        );
    }

    #[test]
    fn a_named_directory_that_fits_is_taken_even_over_a_root_that_would_have() {
        let dir = Dir::short("named");
        let cache = DocCache::at(dir.0.join("root"));
        let named = PathBuf::from("/tmp/dw-ssh");
        assert!(socket_fits(&named));
        // It wins over the cache root's own ssh dir, which also fits here.
        assert!(socket_fits(&cache.root.join("ssh")));
        assert_eq!(cache.control_dir_with(None, Some(named.clone())), named);
    }

    #[test]
    fn a_named_directory_that_does_not_fit_is_refused_and_the_old_search_stands() {
        let dir = Dir::short("namedlong");
        let cache = DocCache::at(dir.0.join("root"));
        let too_long = PathBuf::from("/".to_string() + &"n".repeat(90));
        assert!(!socket_fits(&too_long));
        // The ceiling is the kernel's; naming a directory does not opt out of
        // it, so this falls through to exactly the answer it gave before.
        assert_eq!(
            cache.control_dir_with(None, Some(too_long)),
            cache.control_dir_with_home(None),
        );
    }

    /// A REGRESSION GUARD AND LABELLED AS ONE: it passes on both shapes,
    /// because `control_dir_with_home` is now a wrapper that supplies None.
    /// It is here so that a later edit which starts reading the environment
    /// inside the pure form goes red.
    #[test]
    fn the_home_seam_still_answers_with_no_named_directory_in_play() {
        let dir = Dir::new(&"deep/".repeat(20).replace('/', "-"));
        let cache = DocCache::at(deep_root(&dir));
        let home = PathBuf::from("/Users/tester");
        assert_eq!(
            cache.control_dir_with_home(Some(home.clone())),
            cache.control_dir_with(Some(home), None),
        );
    }

    /// AND THE FLAGS REALLY COME OUT OF THE NAMED DIRECTORY, which the unit
    /// above does not show: `control_flags_with` also demands the directory
    /// EXIST, so a named path nobody created answers empty by design.
    #[test]
    fn the_named_directory_carries_the_flags_only_once_it_exists() {
        let deep = Dir::new(&"deep/".repeat(20).replace('/', "-"));
        let cache = DocCache::at(deep_root(&deep));
        assert!(cache.ready());
        let named = Dir::short("namedflags");
        let absent = named.0.join("not-made-yet");
        assert!(
            control_flags_with(Some(&cache), &spec("user@estate"), None, Some(absent)).is_empty(),
            "a named directory that does not exist must answer empty, not a broken dial",
        );
        let flags = control_flags_with(
            Some(&cache),
            &spec("user@estate"),
            None,
            Some(named.0.clone()),
        );
        assert!(
            flags.iter().any(|f| f.starts_with("ControlPath=")
                && f.contains(named.0.to_str().unwrap())),
            "the ControlPath must sit in the named directory, got {flags:?}",
        );
    }

    #[test]
    fn the_ceiling_is_asked_of_the_directory_so_no_endpoint_can_be_the_one_that_overflows() {

        let mac = PathBuf::from(
            "/Users/tester/Library/Application Support/si.domanski.dmux/doccache/ssh",
        );
        assert!(!socket_fits(&mac), "the Mac's own socket directory does not fit");
        assert!(socket_fits(&PathBuf::from("/Users/tester/.dmux-ssh")));
    }

    #[test]
    fn the_control_options_sit_before_the_identity_and_the_port() {
        let dir = Dir::short("argv");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        let args = doc_argv(Some(&cache), "ssh -i /tmp/k -p 2222 a@b", "true".into()).unwrap();
        let joined = args.join(" ");
        assert!(joined.contains("-i /tmp/k -p 2222 a@b true"), "{joined}");
        let control = joined.find("ControlMaster=auto").unwrap();
        let identity = joined.find("-i /tmp/k").unwrap();
        assert!(control < identity, "{joined}");
    }

    /* ---------- the stamp read ---------- */

    #[test]
    fn a_stamp_read_asks_for_no_bytes_at_all() {
        let script = remote_script("/srv/x.md", &Ask::Stamp);
        assert!(!script.contains("base64"), "{script}");
        assert!(script.contains("DMUX-STAMP"), "{script}");
        assert!(!script.contains("DMUX-FRESH"), "{script}");
    }

    #[test]
    fn a_stamp_comes_back_as_a_time_and_a_size() {
        let dir = Dir::new("stampread");
        assert!(DocCache::at(&dir.0).ready());
        let ssh = fake("stampread", "echo 'DMUX-STAMP 1775808712.507000000 4402'");
        let out = retry(
            || doc_stamp_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/x.md"),
            |o| matches!(o, RemoteStamp::Unavailable { detail } if detail.contains("Text file busy")),
        );
        match out {
            RemoteStamp::Stamp { mtime, seconds, size } => {
                assert_eq!(mtime, "1775808712.507000000");
                assert_eq!(size, 4402);
                assert!((seconds - 1_775_808_712.507).abs() < 0.01, "{seconds}");
            }
            other => panic!("expected a stamp, got {other:?}"),
        }
    }

    #[test]
    fn a_missing_file_answers_the_far_sides_own_words_from_a_stamp_read() {
        let dir = Dir::new("stampmiss");
        assert!(DocCache::at(&dir.0).ready());
        let ssh = fake("stampmiss", "echo 'DMUX-ERR no such file on this host'");
        let out = retry(
            || doc_stamp_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/x.md"),
            |o| matches!(o, RemoteStamp::Unavailable { detail } if detail.contains("Text file busy")),
        );
        assert_eq!(
            out,
            RemoteStamp::Unavailable { detail: "no such file on this host".into() }
        );
    }

    /* ---------- the warmer ---------- */

    #[test]
    fn a_warm_takes_absolute_paths_only_and_never_more_than_its_bound() {
        let none: HashSet<String> = HashSet::new();
        let many: Vec<String> = (0..12).map(|n| format!("/srv/r{n}.md")).collect();
        let plan = plan_warm(&many, &none, "");
        assert_eq!(plan.accepted.len(), WARM_MAX_PER_CALL);
        assert_eq!(plan.skipped, 12 - WARM_MAX_PER_CALL);

        // A relative path is a guess about a root, so it is skipped rather than
        // resolved here; the caller resolves before it asks.
        let mixed = vec![
            "/srv/one.md".to_string(),
            "reports/two.md".to_string(),
            "~/three.md".to_string(),
            "  ".to_string(),
            "/srv/one.md".to_string(),
            "/srv/it's.md".to_string(),
        ];
        let plan = plan_warm(&mixed, &none, "");
        assert_eq!(plan.accepted, vec!["/srv/one.md".to_string(), "~/three.md".to_string()]);
        assert_eq!(plan.skipped, 4);
    }

    #[test]
    fn a_path_already_being_warmed_is_not_warmed_again() {
        let mut busy: HashSet<String> = HashSet::new();
        busy.insert(busy_key("", "/srv/one.md"));
        let plan = plan_warm(
            &["/srv/one.md".to_string(), "/srv/two.md".to_string()],
            &busy,
            "",
        );
        assert_eq!(plan.accepted, vec!["/srv/two.md".to_string()]);
        assert_eq!(plan.skipped, 1);
        // The same path on ANOTHER host is another file and is warmed.
        let plan = plan_warm(&["/srv/one.md".to_string()], &busy, "user@client");
        assert_eq!(plan.accepted, vec!["/srv/one.md".to_string()]);
    }

    #[test]
    fn a_warm_fills_the_cache_in_the_background_and_never_runs_more_than_two_at_once() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("warm");
        let cache = DocCache::at(&dir.0);
        assert!(cache.ready());
        // Slow on purpose, so the in flight bound is observable while the work
        // is really happening.
        let ssh = fixture("doccache-warm");
        let paths: Vec<String> = (0..6).map(|n| format!("/srv/w{n}.md")).collect();
        let plan = warm_docs_with(ssh.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, &paths);
        assert_eq!(plan.accepted.len(), 6);
        assert_eq!(plan.skipped, 0);

        let mut peak = 0usize;
        for _ in 0..1200 {
            peak = peak.max(warm_workers());
            if warm_idle() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(peak <= WARM_IN_FLIGHT, "{peak} warm reads were running at once");
        assert!(warm_idle(), "the warmer never drained");
        for path in &paths {
            assert_eq!(
                warm_outcome(crate::TEST_HOST, path),
                Some(RemoteDoc::File {
                    base64: "aGk=".to_string(),
                }),
                "{path} warm outcome",
            );
            assert_eq!(cache.serve(crate::TEST_HOST, path).as_deref(), Some("aGk="), "{path}");
        }
    }

    #[test]
    fn a_warm_spawn_refused_once_is_retried_instead_of_recorded_as_empty() {
        let dir = Dir::new("warm-retry");
        let marker_root = std::env::var_os("TMPDIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        let marker =
            marker_root.join(format!("dmux-doccache-warm-retry-{}", std::process::id()));
        let _ = fs::remove_file(&marker);
        let job = Job {
            program: fixture("doccache-warm-retry")
                .to_string_lossy()
                .into_owned(),
            root: Some(dir.0.clone()),
            host: crate::TEST_HOST.into(),
            path: "/srv/retry.md".to_string(),
        };

        let outcome = warm_read(&job);

        assert!(
            marker.is_file(),
            "the fixture did not refuse its first execution"
        );
        assert_eq!(
            outcome,
            RemoteDoc::File {
                base64: "aGk=".to_string(),
            }
        );
        assert_eq!(
            DocCache::at(&dir.0).serve(crate::TEST_HOST, &job.path).as_deref(),
            Some("aGk=")
        );
        let _ = fs::remove_file(marker);
    }

    /* ---------- the measurement ---------- */

    #[test]
    #[ignore = "needs a real ssh target; run with --ignored"]
    fn measure_the_cold_and_warm_cost_of_one_read() {
        let host = std::env::var("DMUX_DOC_MEASURE_HOST").unwrap_or_else(|_| "localhost".into());
        let dir = Dir::new("measure");
        /* A SHORT CACHE ROOT, AND THE REASON IS THE INSTRUMENT ITSELF. The
         * first run of this measurement put its cache under a temp directory
         * named with a process id and a nanosecond stamp, which pushed the
         * control socket past its ceiling; `control_flags` correctly answered
         * nothing, every cell ran without multiplexing, and the four numbers
         * came out identical. The assertion below is there so that can never
         * again be read as a result. The app's real root on the Mac,
         * `~/Library/Application Support/DMUX/doccache/ssh/`, is 76 bytes with
         * the socket name on it and fits with room to spare. */
        let root = std::path::PathBuf::from(format!("/tmp/dmux-m{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let rounds = 7;

        for (name, bytes) in [("small", 2 * 1024usize), ("report", 256 * 1024), ("large", 3 * 1024 * 1024)] {
            let file = dir.0.join(format!("{name}.md"));
            fs::write(&file, "x".repeat(bytes)).unwrap();
            let path = file.to_str().unwrap().to_string();

            let cache = DocCache::at(root.join(name));
            assert!(cache.ready());
            assert!(
                !control_flags(Some(&cache), &host_spec(&host).unwrap()).is_empty(),
                "the held connection cells would measure nothing: no control options"
            );
            // One read to fill the cache and to stand the master up, so the
            // cells below measure a steady state rather than a first launch.
            let first = read_doc_cached_with("ssh", Some(&cache.root), &host, &path);
            assert!(matches!(first, RemoteDoc::File { .. }), "{first:?}");
            let held = cache.held(&host, &path).expect("the first read should have been held");

            let cold_plain = median(rounds, || {
                one_cell(None, &host, &path, &Ask::Document(None));
            });
            let cold_held = median(rounds, || {
                one_cell(Some(&cache), &host, &path, &Ask::Document(None));
            });
            let warm_plain = median(rounds, || {
                one_cell(None, &host, &path, &Ask::Document(Some(&held)));
            });
            let warm_held = median(rounds, || {
                one_cell(Some(&cache), &host, &path, &Ask::Document(Some(&held)));
            });
            let end_to_end = median(rounds, || {
                let out = read_doc_cached_with("ssh", Some(&cache.root), &host, &path);
                assert!(matches!(out, RemoteDoc::File { .. }), "{out:?}");
            });

            let cold_bytes = crossed(Some(&cache), &host, &path, &Ask::Document(None));
            let warm_bytes = crossed(Some(&cache), &host, &path, &Ask::Document(Some(&held)));
            // Measure a direct disk read as the baseline.
            let local = median(rounds, || {
                assert_eq!(fs::read(&file).unwrap().len(), bytes);
            });
            /* AND THE THIRD LEG OF THE WALK: the same file after it has really
             * changed on the far side. The stamp no longer matches, the far
             * side sends the bytes, and the cache is replaced. Timed on the
             * held connection, because that is the state the app is in by the
             * time a file changes under it. */

            let mut changed_taken: Vec<f64> = Vec::new();
            let mut replaced = String::new();
            for n in 0..rounds {
                fs::write(&file, format!("{}{n}", "y".repeat(bytes))).unwrap();
                let at = std::time::Instant::now();
                let out = read_doc_cached_with("ssh", Some(&cache.root), &host, &path);
                changed_taken.push(at.elapsed().as_secs_f64() * 1000.0);
                let RemoteDoc::File { base64 } = out else { panic!("{out:?}") };
                replaced = base64;
            }
            let changed_ms = middle(changed_taken);
            // The bytes really are the new ones, not the held copy.
            assert_eq!(cache.serve(&host, &path).as_deref(), Some(replaced.as_str()));
            assert_ne!(cache.held(&host, &path).unwrap().size, bytes as u64);
            println!(
                "MEASURE {name} {bytes}B host={host} timing rounds={rounds}\n  \
                 cold no held connection : {cold_plain:>7.1} ms\n  \
                 cold held connection    : {cold_held:>7.1} ms\n  \
                 warm no held connection : {warm_plain:>7.1} ms\n  \
                 warm held connection    : {warm_held:>7.1} ms\n  \
                 warm through read_doc_cached : {end_to_end:>7.1} ms\n  \
                 bytes back cold, one call, exact : {cold_bytes}\n  \
                 bytes back warm, one call, exact : {warm_bytes}\n  \
                 after a remote change   : {changed_ms:>7.1} ms\n  \
                 local disk read : {local:>7.1} ms"
            );
        }
        /* THE MASTERS GO WHEN THE MEASUREMENT DOES. ControlPersist keeps a
         * socket alive for five minutes with nothing riding it, which is right
         * for a reading session and wrong for a test run that has finished. */
        for name in ["small", "report", "large"] {
            let socket = root
                .join(name)
                .join("ssh")
                .join(format!("{}.s", key("control", &endpoint(&host_spec(&host).unwrap()))));
            let _ = std::process::Command::new("ssh")
                .args(["-O", "exit", "-o", &format!("ControlPath={}", socket.display()), &host])
                .output();
        }
        let _ = fs::remove_dir_all(&root);
    }

    /// One measured read, straight through the shipped script and argv.
    fn one_cell(cache: Option<&DocCache>, host: &str, path: &str, ask: &Ask) {
        let script = remote_script(path, ask);
        let args = doc_argv(cache, host, script).unwrap();
        let argv: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        let out = run_capture("ssh", &argv, DOC_TIMEOUT).unwrap();
        assert!(out.ok, "{}", out.stderr);
    }

    /// How many bytes the far side sent back for one read.
    fn crossed(cache: Option<&DocCache>, host: &str, path: &str, ask: &Ask) -> usize {
        let script = remote_script(path, ask);
        let args = doc_argv(cache, host, script).unwrap();
        let argv: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        run_capture("ssh", &argv, DOC_TIMEOUT).unwrap().stdout.len()
    }

    /// The middle of `rounds` timings, in milliseconds. A median rather than a
    /// mean because one scheduling hiccup on a shared box should not become the
    /// number a report quotes.
    fn median(rounds: usize, mut run: impl FnMut()) -> f64 {
        let mut taken: Vec<f64> = Vec::new();
        for _ in 0..rounds {
            let at = std::time::Instant::now();
            run();
            taken.push(at.elapsed().as_secs_f64() * 1000.0);
        }
        middle(taken)
    }

    /// The middle of timings already taken, for a cell whose rounds cannot be a
    /// closure because each one has to change the file first.
    fn middle(mut taken: Vec<f64>) -> f64 {
        taken.sort_by(|a, b| a.partial_cmp(b).unwrap());
        taken[taken.len() / 2]
    }

    /// A fake ssh that counts its own calls beside itself, then runs `body`.
    fn counting(name: &str, body: &str) -> (Fake, PathBuf) {
        let ssh = fake(name, &format!(
            "c=\"$0.count\"; n=$(cat \"$c\" 2>/dev/null || echo 0); n=$((n+1)); echo \"$n\" > \"$c\"\n{body}"
        ));
        let count = PathBuf::from(format!("{}.count", ssh.0.display()));
        (ssh, count)
    }

    fn calls(count: &Path) -> u32 {
        fs::read_to_string(count).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
    }

    #[test]
    fn a_link_that_resets_is_asked_once_more_and_the_picture_arrives() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("reset-once");
        let (ssh, count) = counting(
            "reset-once",
            "if [ \"$n\" -eq 1 ]; then echo 'Connection reset by 203.0.113.20 port 22' >&2; exit 255; fi\n\
             echo 'DMUX-STAMP 111.5 4'; echo 'aGkK'",
        );
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/y06.jpg"),
            busy_doc,
        );
        assert_eq!(out, RemoteDoc::File { base64: "aGkK".into() });
        assert_eq!(calls(&count), 2, "one failed link, one retry, no more");
        let _ = fs::remove_file(&count);
    }

    #[test]
    fn a_missing_file_is_an_answer_and_is_never_asked_twice() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("missing-once");
        let (ssh, count) = counting("missing-once", "echo 'DMUX-ERR no such file on this host'");
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/gone.jpg"),
            busy_doc,
        );
        assert!(
            matches!(out, RemoteDoc::Unavailable { ref detail } if detail.contains("no such file")),
            "{out:?}",
        );
        assert_eq!(calls(&count), 1, "the far side answered, so its answer stands");
        let _ = fs::remove_file(&count);
    }

    #[test]
    fn a_link_that_fails_twice_still_answers_with_its_own_words() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("reset-twice");
        let (ssh, count) = counting(
            "reset-twice",
            "echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2; exit 255",
        );
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/y07.jpg"),
            busy_doc,
        );
        assert!(
            matches!(out, RemoteDoc::Unavailable { ref detail } if detail.contains("Session open refused")),
            "{out:?}",
        );
        assert_eq!(calls(&count), 2, "one retry and then the failure is told");
        let _ = fs::remove_file(&count);
    }

    #[test]
    fn no_more_than_three_reads_reach_one_host_at_once_and_another_host_is_not_held() {
        use std::sync::atomic::AtomicUsize;
        use std::sync::Arc;
        let host = format!("gate-{}-{}", std::process::id(), now_nanos());
        let now = Arc::new(AtomicUsize::new(0));
        let most = Arc::new(AtomicUsize::new(0));
        let tiles: Vec<_> = (0..14)
            .map(|_| {
                let (host, now, most) = (host.clone(), now.clone(), most.clone());
                std::thread::spawn(move || {
                    let _permit = HostPermit::take(&host);
                    let here = now.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(here, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(30));
                    now.fetch_sub(1, Ordering::SeqCst);
                })
            })
            .collect();
        // While the fourteen queue on one host, a read to another host passes.
        let other = format!("{host}-other");
        let passed = std::thread::spawn(move || drop(HostPermit::take(&other)));
        for tile in tiles {
            tile.join().unwrap();
        }
        passed.join().unwrap();
        assert_eq!(most.load(Ordering::SeqCst), HOST_READS_IN_FLIGHT);
        assert_eq!(now.load(Ordering::SeqCst), 0);
        assert!(host_gate().in_flight.lock().unwrap().get(&host).is_none(), "every place given back");
    }

    #[test]
    fn a_full_gate_is_waited_on_only_so_long_and_then_says_the_server_was_busy() {
        let host = format!("gate-most-{}-{}", std::process::id(), now_nanos());
        let held: Vec<_> = (0..HOST_READS_IN_FLIGHT).map(|_| HostPermit::take(&host)).collect();
        {
            /* THE TWO GATES, ONE STORY: the document gate's wait is cut to what is left of the read's whole budget. */
            let asked = Instant::now();
            let out = crate::wire_gate::within(Duration::from_millis(40), || steady_read("ssh", None, &host, "/srv/a.pdf", None));
            assert!(matches!(out, Read::Transport(RemoteDoc::Unavailable { ref detail }) if detail == docfetch::BUSY_DETAIL));
            assert!(asked.elapsed() < docfetch::GATE_WAIT_MOST - Duration::from_millis(100), "{:?}", asked.elapsed());
        }
        let asked = Instant::now();
        assert!(HostPermit::take_within(&host, docfetch::GATE_WAIT_MOST).is_none());
        let waited = asked.elapsed();
        assert!(waited >= docfetch::GATE_WAIT_MOST, "{waited:?}");
        assert!(waited < docfetch::GATE_WAIT_MOST * 10, "{waited:?}");
        // A read behind the full gate answers in words the viewer reads, and never reaches the wire.
        let (ssh, count) = counting("gate-most", "echo 'DMUX-STAMP 1.0 2'; echo 'aGkK'");
        let out = steady_read(ssh.0.to_str().unwrap(), None, &host, "/srv/full.pdf", None);
        match out {
            Read::Transport(RemoteDoc::Unavailable { detail }) => assert_eq!(detail, docfetch::BUSY_DETAIL),
            _ => panic!("a full gate must end as busy"),
        }
        assert_eq!(calls(&count), 0);
        assert!(docfetch::last_gate_wait() >= docfetch::GATE_WAIT_MOST);
        drop(held);
        // A place given back is taken at once.
        assert!(HostPermit::take_within(&host, docfetch::GATE_WAIT_MOST).is_some());
        let _ = fs::remove_file(&count);
    }

    #[test]
    fn two_refused_sessions_open_with_the_busy_words_and_keep_ssh_s_own() {
        let _serial = crate::wire_gate::test_serial();
        let dir = Dir::new("refused-twice-busy");
        let (ssh, count) = counting(
            "refused-twice-busy",
            "echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2; exit 255",
        );
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/operator.pdf"),
            busy_doc,
        );
        match out {
            RemoteDoc::Unavailable { ref detail } => {
                assert!(detail.starts_with(docfetch::BUSY_DETAIL), "{detail}");
                assert!(detail.contains("Session open refused"), "{detail}");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(calls(&count), 2);
        let _ = fs::remove_file(&count);
    }

    #[test]
    fn a_link_reset_is_retried_by_the_transport_and_the_refusal_reads_busy() {
        let dir = Dir::new("reset-then-refused");
        let (ssh, count) = counting(
            "reset-then-refused",
            "if [ \"$n\" -eq 1 ]; then echo 'Connection reset by peer' >&2; exit 255; fi\n\
             echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2; exit 255",
        );
        let out = retry(
            || read_doc_cached_with(ssh.0.to_str().unwrap(), Some(&dir.0), crate::TEST_HOST, "/srv/operator2.pdf"),
            busy_doc,
        );

        match out {
            RemoteDoc::Unavailable { ref detail } => {
                assert!(detail.starts_with(docfetch::BUSY_DETAIL), "{detail}");
                assert!(detail.contains("Session open refused"), "{detail}");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(calls(&count), 3);
        let _ = fs::remove_file(&count);
    }

    const KEPT_SID: &str = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";

    /// Compress `plain` with the host's own gzip into `<dir>/<sid>.jsonl.gz` (a made up session; no real transcript).
    fn kept_copy(plain: &str, sid: &str) -> String {
        let path = Path::new(plain).with_file_name(format!("{sid}{KEPT_SUFFIX}"));
        let out = std::process::Command::new("gzip").arg("-c").arg(plain).output().expect("gzip runs");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        fs::write(&path, out.stdout).unwrap();
        path.display().to_string()
    }

    fn tail_bytes(tail: &RemoteTranscriptTail) -> (u64, u64, Vec<u8>) {
        match tail {
            RemoteTranscriptTail::Tail { offset, size, base64 } => (*offset, *size, from_base64(base64).unwrap()),
            other => panic!("expected a range, got {other:?}"),
        }
    }

    /// The guard takes a session kept compressed by the same name rule as a plain one, and nothing else ending `.gz`.
    #[test]
    fn the_guard_takes_a_kept_compressed_session_by_the_same_name_rule() {
        let home = SEAT_HOME;
        let at = |name: &str| format!("{home}/projects/-srv-work/{name}");
        assert_eq!(guard_transcript_path(home, &at("12345678-1234-1234-1234-123456789abc.jsonl.gz")), Ok(()));
        assert_eq!(guard_transcript_path(home, &at("12345678-1234-1234-1234-123456789abc.jsonl")), Ok(()));
        for name in [
            "agent-a1b2c3.jsonl.gz",
            "12345678-1234-1234-1234-123456789abc.gz",
            "12345678-1234-1234-1234-123456789abc.json.gz",
            "12345678-1234-1234-1234-123456789abc.jsonl.gz.gz",
            "12345678-1234-1234-1234-123456789abc.jsonl.zst",
            ".jsonl.gz",
        ] {
            assert!(guard_transcript_path(home, &at(name)).is_err(), "{name} is not a session's transcript");
        }
        assert_eq!(transcript_session("x.jsonl.gz"), Some("x"));
        assert_eq!(transcript_session("x.jsonl"), Some("x"));
        assert_eq!(transcript_session("x.gz"), None);
        // The walk's own ceiling is this file's.
        assert!(TRANSCRIPT_HIS_TURNS_PY.contains(&format!("KEPT_MOST = {KEPT_OPEN_MOST}\n")));
    }

    /// A kept compressed session reads the very bytes its plain twin reads, range by range, plain and padded, with the
    /// same offsets and the same size (the opened size), under the same cap.
    #[test]
    fn a_kept_compressed_session_reads_the_same_ranges_as_its_plain_twin() {
        let dir = Dir::new("kept-twin");
        let seat = dir.0.join("seat");
        let home = seat.display().to_string();
        let plain = session(&seat, PREV_SID, "orchard", &rows(vec![
            vec![typed_row("His words, kept compressed later.")], step_rows(70_000), answer_rows("The answer."),
            vec![format!(r#"{{"type":"api-request","body":"{}"}}"#, "q".repeat(5000))], step_rows(9_000),
        ]));
        let kept = kept_copy(&plain, KEPT_SID);
        let size = fs::metadata(&plain).unwrap().len();
        assert!(size > 65_536 + 4_096 && fs::metadata(&kept).unwrap().len() < size / 4, "a real compressed copy: {size}");
        for pad in [false, true] {
            for (from, limit) in [(None, 65_536u32), (Some(0), 65_536), (Some(65_536), 65_536), (Some(size - 10), 4_096), (Some(size + 5), 1_024)] {
                let a = transcript_tail_padded_with("/nonexistent/ssh", None, "local", &home, &plain, from, limit, pad);
                let b = transcript_tail_padded_with("/nonexistent/ssh", None, "local", &home, &kept, from, limit, pad);
                assert_eq!(tail_bytes(&a), tail_bytes(&b), "pad {pad}, from {from:?}, limit {limit}");
            }
        }
        let (offset, total, bytes) = tail_bytes(&transcript_tail_with("/nonexistent/ssh", None, "local", &home, &kept, None, 4_096));
        assert_eq!((offset, total, bytes.len()), (size - 4_096, size, 4_096));
    }

    /// A kept copy that is damaged, cut short or not compressed at all is named as an absence in plain words, never a
    /// crash, a blank or a range of its compressed bytes.
    #[test]
    fn a_damaged_kept_session_is_named_as_an_absence() {
        let dir = Dir::new("kept-damaged");
        let seat = dir.0.join("seat");
        let home = seat.display().to_string();
        let plain = session(&seat, PREV_SID, "orchard", &rows(vec![vec![typed_row("Words.")], step_rows(20_000)]));
        let kept = kept_copy(&plain, KEPT_SID);
        let whole = fs::read(&kept).unwrap();
        let cut = Path::new(&kept).with_file_name(format!("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f{KEPT_SUFFIX}"));
        fs::write(&cut, &whole[..whole.len() / 2]).unwrap();
        let flipped = Path::new(&kept).with_file_name(format!("4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a{KEPT_SUFFIX}"));
        let mut bad = whole.clone();
        let mid = bad.len() / 2;
        bad[mid] ^= 0xff;
        fs::write(&flipped, &bad).unwrap();
        let raw = Path::new(&kept).with_file_name(format!("5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b{KEPT_SUFFIX}"));
        fs::write(&raw, fs::read(&plain).unwrap()).unwrap();
        for path in [&cut, &flipped, &raw] {
            for pad in [false, true] {
                let out = transcript_tail_padded_with("/nonexistent/ssh", None, "local", &home, &path.display().to_string(), None, 4_096, pad);
                assert_eq!(
                    out,
                    RemoteTranscriptTail::Unavailable {
                        detail: "that earlier session was kept compressed and its copy is damaged or cut short, so it cannot be read".into(),
                    },
                    "{}",
                    path.display(),
                );
            }
        }
        // The step only rides a kept transcript's read: a plain one's script is the one this file has always sent.
        assert!(!transcript_tail_script_padded(&home, &plain, None, 4_096, true).contains("gzip"));
        assert!(transcript_tail_script_padded(&home, &kept, None, 4_096, true).contains("gzip -dc \"$p\""));
    }

    #[test]
    fn the_walk_finds_his_turns_in_a_session_kept_compressed() {
        let dir = Dir::new("kept-walk");
        let seat = dir.0.join("seat");
        let home = seat.display().to_string();
        let older = session(&seat, OLDEST_SID, "orchard", &rows(vec![vec![typed_row("His oldest words.")], answer_rows("Oldest.")]));
        let older_kept = kept_copy(&older, OLDEST_SID);
        let prev = session(&seat, PREV_SID, "orchard", &rows(vec![
            vec![typed_row("His words in the compressed one.")], step_rows(3_000), answer_rows("Compressed answer."),
        ]));
        let kept = kept_copy(&prev, PREV_SID);
        let opened = fs::read(&prev).unwrap();
        fs::remove_file(&prev).unwrap();
        let damaged = Path::new(&kept).with_file_name(format!("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f{KEPT_SUFFIX}"));
        fs::write(&damaged, b"\x1f\x8b\x08\x00 not a whole copy").unwrap();
        let live = session(&seat, LIVE_SID, "orchard", &rows(vec![vec![successor_row()], answer_rows("Read the baton.")]));
        let set = |path: &str, secs: u64| {
            fs::File::options().write(true).open(path).unwrap()
                .set_modified(UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
        };
        set(&older, 1_790_000_000);
        set(&older_kept, 1_790_000_060);
        set(&damaged.display().to_string(), 1_790_000_100);
        set(&kept, 1_790_000_120);
        set(&live, 1_790_000_600);
        let out = transcript_his_turns_with("/nonexistent/ssh", None, "local", &home, &[live.clone()], 0, None, None, 5);
        let RemoteHisTurns::Turns { turns, more, files, .. } = out else { panic!("the walk: {out:?}") };
        assert!(!more, "every session walked: {turns:?}");
        assert_eq!(files, vec![live.clone(), kept.clone(), older.clone()], "the kept one listed, the plain twin wins");
        assert_eq!(turns.iter().map(|t| t.file).collect::<Vec<_>>(), vec![1, 2]);
        let words = |t: &HisTurnAt| String::from_utf8(opened[t.start as usize..t.row_end as usize].to_vec()).unwrap();
        assert!(words(&turns[0]).contains("His words in the compressed one."), "offsets into the opened transcript");
        assert_eq!(turns[0].end, opened.len() as u64);
        let range = transcript_tail_with("/nonexistent/ssh", None, "local", &home, &kept, Some(turns[0].start), 1_024);
        let (offset, _, bytes) = tail_bytes(&range);
        assert_eq!(offset, turns[0].start);
        assert!(String::from_utf8_lossy(&bytes).contains("His words in the compressed one."));
    }
}
