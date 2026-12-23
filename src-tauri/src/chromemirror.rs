


use std::collections::HashSet;
use std::fs;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, Webview};

use crate::weblink::MAIN;

/// The sqlite3 every macOS since 11 carries. Absolute: a Dock launch has no
/// shell `PATH` (clipboard.rs).
pub const SQLITE3: &str = "/usr/bin/sqlite3";

/// Chrome's folder under the home, one part at a time.
const CHROME_FOLDER: [&str; 4] = ["Library", "Application Support", "Google", "Chrome"];
const LOCAL_STATE: &str = "Local State";
const DEFAULT_PROFILE: &str = "Default";
const BOOKMARKS: &str = "Bookmarks";
const ACCOUNT_BOOKMARKS: &str = "AccountBookmarks";
/// The plain bookmark files, in the order their rows win.
const BOOKMARK_FILES: [&str; 2] = [BOOKMARKS, ACCOUNT_BOOKMARKS];
/// The names of Chrome's encrypted bookmarks files, as Chromium's
/// components/bookmarks/common/bookmark_constants.cc spells them. Chrome's code
/// already writes them beside the plain files, and a later stage removes the
/// plain ones; they are asked by existence only and never opened.
const ENCRYPTED_BOOKMARKS: [&str; 2] = ["EncryptedBookmarks2", "EncryptedAccountBookmarks2"];
const HISTORY: &str = "History";
/// Every sibling of History that is copied with it when it exists. No journal
/// mode is assumed.
const HISTORY_SIBLINGS: [&str; 3] = ["History-journal", "History-wal", "History-shm"];

/// The roots of a bookmarks file that hold his bookmarks, with the name Chrome
/// shows for each when the file carries none.
const ROOTS: [(&str, &str); 3] =
    [("bookmark_bar", "Bookmarks bar"), ("other", "Other bookmarks"), ("synced", "Mobile bookmarks")];
/// Folder names are joined with this, root first, as Chrome shows the path.
const FOLDER_JOIN: &str = " / ";

/// The most bookmarks one read returns.
pub const BOOKMARKS_MAX: usize = 2000;
/// The deepest folder walked; a deeper one is left out rather than risk the stack.
const FOLDER_DEPTH_MAX: usize = 64;
/// The most history pages one read returns.
pub const HISTORY_MAX: usize = 1000;
/// How far back the history goes.
const HISTORY_DAYS: i64 = 90;
const DAY_MS: i64 = 86_400_000;
/// Milliseconds from 1 Jan 1601 UTC, Chrome's epoch, to 1 Jan 1970 UTC.
const EPOCH_GAP_MS: i64 = 11_644_473_600_000;

/// How long sqlite3 may run before it is killed.
const SQLITE_LIMIT: Duration = Duration::from_secs(5);
const SQLITE_POLL: Duration = Duration::from_millis(20);
/// The most output read from sqlite3; past it the read fails rather than grows.
const SQLITE_OUTPUT_MAX: u64 = 64 * 1024 * 1024;
/// ASCII mode's field and row separators.
const UNIT: char = '\u{1f}';
const RECORD: char = '\u{1e}';

pub const STATE_READ: &str = "read";
pub const STATE_NO_CHROME: &str = "no_chrome";
pub const STATE_NO_PROFILE: &str = "no_profile";
pub const STATE_LOCKED_BOOKMARKS: &str = "locked_bookmarks";
pub const STATE_NO_HISTORY_TOOL: &str = "no_history_tool";
pub const STATE_HISTORY_FAILED: &str = "history_failed";
pub const STATE_REFUSED: &str = "refused";

/// One bookmark: the address, its title, and the folders above it, root first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Bookmark {
    pub address: String,
    pub title: String,
    pub folder: String,
}

/// One history page: `at` is milliseconds since the Unix epoch, `visits`
/// Chrome's own count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HistoryPage {
    pub address: String,
    pub title: String,
    pub at: i64,
    pub visits: i64,
}

/// What one read found. `state` is one of the `STATE_` words; `why` carries an
/// OS error's kind when there is one, never a path; `profile` is the folder
/// name read (`Default`, `Profile 2`), absent when none was.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChromeMirror {
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    pub bookmarks: Vec<Bookmark>,
    pub history: Vec<HistoryPage>,
}

/// A failure, as the state it reads as and the OS error's kind.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Fault {
    state: &'static str,
    why: Option<String>,
}

impl Fault {
    fn bare(state: &'static str) -> Fault {
        Fault { state, why: None }
    }

    fn with(state: &'static str, why: String) -> Fault {
        Fault { state, why: Some(why) }
    }
}

impl ChromeMirror {
    fn nothing(fault: Fault) -> ChromeMirror {
        ChromeMirror { state: fault.state, why: fault.why, profile: None, bookmarks: Vec::new(), history: Vec::new() }
    }
}

/// The OS error's kind in words (`PermissionDenied`), never its message,
/// which may carry a path.
fn kind_of(error: &io::Error) -> String {
    format!("{:?}", error.kind())
}

/// What a caller the rule refuses is told.
const REFUSED: &str = "only SIMUX's main window, or a browser page's own window, can read Chrome's bookmarks and history";

/// May the webview labelled `label` read the mirror? Main's own page, and a
/// browser page's own window (`webwin-<pane>`, dmux_webtab
/// `is_window_label`), since both draw the saved places list; no chat window
/// and no browser tab's own page. The label is the asking WEBVIEW's, never its
/// window's, as webtab.rs asks it. Which browsers show the rows is the page's
/// choice, not this rule's.
fn may_read(label: &str) -> bool {
    label == MAIN || dmux_webtab::is_window_label(label)
}

/// Read his Chrome's bookmarks and recent history (see the module note). It
/// takes no path: Chrome's folder is built from the home, read at run time
/// from `HOME` and else from the OS's own lookup. The read runs on a blocking
/// thread, never the main one.
#[tauri::command]
pub async fn chrome_mirror_read<R: Runtime>(app: AppHandle<R>, webview: Webview<R>) -> Result<ChromeMirror, String> {
    if !may_read(webview.label()) {
        return Err(REFUSED.to_string());
    }
    let Some(home) = home_of(&app) else {
        return Ok(ChromeMirror::nothing(Fault::with(STATE_NO_CHROME, "NoHome".to_string())));
    };
    let chrome = chrome_folder(&home);
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || read_from(&chrome, Path::new(SQLITE3), now))
        .await
        .map_err(|e| format!("the Chrome read stopped: {e}"))
}

/// The user's home: `HOME` when it is an absolute path, else the OS's lookup.
fn home_of<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute())
        .or_else(|| app.path().home_dir().ok())
}

/// Chrome's folder under `home`.
fn chrome_folder(home: &Path) -> PathBuf {
    let mut folder = home.to_path_buf();
    for part in CHROME_FOLDER {
        folder.push(part);
    }
    folder
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// The whole read, from Chrome's folder `chrome`, with `sqlite` as the tool,
/// at `now_ms`. The History copy goes under the OS's temporary folder.
fn read_from(chrome: &Path, sqlite: &Path, now_ms: i64) -> ChromeMirror {
    read_from_in(chrome, sqlite, now_ms, &std::env::temp_dir())
}

/// [`read_from`], with the folder the History copy is made under given, so a
/// test can see that the copy is gone.
fn read_from_in(chrome: &Path, sqlite: &Path, now_ms: i64, copies: &Path) -> ChromeMirror {
    match fs::metadata(chrome) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => return ChromeMirror::nothing(Fault::bare(STATE_NO_CHROME)),
        Err(e) if e.kind() == ErrorKind::NotFound => return ChromeMirror::nothing(Fault::bare(STATE_NO_CHROME)),
        Err(e) => return ChromeMirror::nothing(Fault::with(STATE_REFUSED, kind_of(&e))),
    }
    let profile = match choose_profile(chrome) {
        Ok(Some(profile)) => profile,
        Ok(None) => return ChromeMirror::nothing(Fault::bare(STATE_NO_PROFILE)),
        Err(fault) => return ChromeMirror::nothing(fault),
    };
    let folder = chrome.join(&profile);
    let (bookmarks, bookmarks_fault) = read_bookmarks(&folder);
    let (history, history_fault) = match read_history(&folder, sqlite, now_ms, copies) {
        Ok(history) => (history, None),
        Err(fault) => (Vec::new(), Some(fault)),
    };
    // One state: a bookmarks fault first, since it is the one the list says
    // in words; a history fault only when the bookmarks read cleanly.
    let fault = bookmarks_fault.or(history_fault);
    let (state, why) = match fault {
        Some(fault) => (fault.state, fault.why),
        None => (STATE_READ, None),
    };
    ChromeMirror { state, why, profile: Some(profile), bookmarks, history }
}

/// The profile folder to read: `profile.last_used` from `Local State` when it
/// is a profile name and its folder exists, else `Default` when that exists,
/// else none. A refused read of `Local State` is a fault; a missing or
/// unreadable one only means `Default`.
fn choose_profile(chrome: &Path) -> Result<Option<String>, Fault> {
    let last_used = match fs::read(chrome.join(LOCAL_STATE)) {
        Ok(bytes) => last_used_of(&bytes),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) if e.kind() == ErrorKind::PermissionDenied => return Err(Fault::with(STATE_REFUSED, kind_of(&e))),
        Err(_) => None,
    };
    Ok(pick_profile(last_used.as_deref(), |name| chrome.join(name).is_dir()))
}

/// `profile.last_used` from `Local State`'s JSON, when it is a string.
fn last_used_of(bytes: &[u8]) -> Option<String> {
    let state: Value = serde_json::from_slice(bytes).ok()?;
    state.get("profile")?.get("last_used")?.as_str().map(str::to_string)
}

/// THE PROFILE RULE: `last_used` when it is a profile name and `exists` says
/// its folder is there, else `Default` when that is there, else none.
fn pick_profile(last_used: Option<&str>, exists: impl Fn(&str) -> bool) -> Option<String> {
    if let Some(name) = last_used {
        if is_profile_name(name) && exists(name) {
            return Some(name.to_string());
        }
    }
    if exists(DEFAULT_PROFILE) {
        Some(DEFAULT_PROFILE.to_string())
    } else {
        None
    }
}

/// The only folder names taken: `Default`, or `Profile ` and one to six digits.
/// No separator, dot or space beyond Chrome's own can pass, so the join never
/// leaves Chrome's folder.
fn is_profile_name(name: &str) -> bool {
    if name == DEFAULT_PROFILE {
        return true;
    }
    match name.strip_prefix("Profile ") {
        Some(number) => !number.is_empty() && number.len() <= 6 && number.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

/// An http or https address, by its scheme, in any case.
fn is_web(address: &str) -> bool {
    let head: String = address.chars().take(8).collect::<String>().to_ascii_lowercase();
    head.starts_with("http://") || head.starts_with("https://")
}

/// Both bookmark files of `profile`, merged: Bookmarks first, then
/// AccountBookmarks, one row for each address, the first one winning, at most
/// [`BOOKMARKS_MAX`]. A file that is absent adds nothing; `Bookmarks` absent
/// with an encrypted file beside it is `locked_bookmarks`; a refused or
/// unreadable file is `refused` with its kind. The first fault is kept, and
/// whatever the other file holds is still returned.
fn read_bookmarks(profile: &Path) -> (Vec<Bookmark>, Option<Fault>) {
    let mut out: Vec<Bookmark> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut fault: Option<Fault> = None;
    for name in BOOKMARK_FILES {
        let found = match fs::read(profile.join(name)) {
            Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(json) => {
                    walk_file(&json, &mut out, &mut seen);
                    None
                }
                Err(_) => Some(Fault::with(STATE_REFUSED, kind_of(&io::Error::from(ErrorKind::InvalidData)))),
            },
            Err(e) if e.kind() == ErrorKind::NotFound => {
                if name == BOOKMARKS && is_locked(profile) {
                    Some(Fault::bare(STATE_LOCKED_BOOKMARKS))
                } else {
                    None
                }
            }
            Err(e) => Some(Fault::with(STATE_REFUSED, kind_of(&e))),
        };
        if fault.is_none() {
            fault = found;
        }
    }
    (out, fault)
}

/// Is an encrypted bookmarks file beside the missing plain one? Asked by
/// existence only; the file is never opened.
fn is_locked(profile: &Path) -> bool {
    ENCRYPTED_BOOKMARKS.iter().any(|name| profile.join(name).exists())
}

/// THE FOLDER WALK of one bookmarks file: its three roots in order, each named
/// as Chrome names it.
fn walk_file(json: &Value, out: &mut Vec<Bookmark>, seen: &mut HashSet<String>) {
    let Some(roots) = json.get("roots") else { return };
    for (key, fallback) in ROOTS {
        let Some(root) = roots.get(key) else { continue };
        let name = root.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or(fallback);
        walk_folder(root, name, 0, out, seen);
    }
}

/// Every child of `folder`, depth first in Chrome's order: a `url` entry with
/// an http or https address not seen before is kept with `path`; a `folder`
/// is walked with its name added to the path.
fn walk_folder(folder: &Value, path: &str, depth: usize, out: &mut Vec<Bookmark>, seen: &mut HashSet<String>) {
    if depth > FOLDER_DEPTH_MAX {
        return;
    }
    let Some(children) = folder.get("children").and_then(Value::as_array) else { return };
    for child in children {
        if out.len() >= BOOKMARKS_MAX {
            return;
        }
        match child.get("type").and_then(Value::as_str) {
            Some("url") => {
                let Some(address) = child.get("url").and_then(Value::as_str) else { continue };
                if !is_web(address) || seen.contains(address) {
                    continue;
                }
                seen.insert(address.to_string());
                let title = child.get("name").and_then(Value::as_str).unwrap_or("");
                out.push(Bookmark { address: address.to_string(), title: title.to_string(), folder: path.to_string() });
            }
            Some("folder") => {
                let name = child.get("name").and_then(Value::as_str).unwrap_or("");
                let below = format!("{}{}{}", path, FOLDER_JOIN, name);
                walk_folder(child, &below, depth + 1, out, seen);
            }
            _ => {}
        }
    }
}

/// THE HISTORY READ: the tool is there, History is copied under `copies`,
/// sqlite3 is asked on the copy, and the copy is removed when this returns,
/// whichever way it returns.
fn read_history(profile: &Path, sqlite: &Path, now_ms: i64, copies: &Path) -> Result<Vec<HistoryPage>, Fault> {
    match fs::metadata(sqlite) {
        Ok(_) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(Fault::bare(STATE_NO_HISTORY_TOOL)),
        Err(e) => return Err(Fault::with(STATE_HISTORY_FAILED, kind_of(&e))),
    }
    let copy = HistoryCopy::make_in(copies, profile).map_err(|e| Fault::with(STATE_HISTORY_FAILED, kind_of(&e)))?;
    let sql = history_sql(now_ms);
    let mut command = Command::new(sqlite);
    command
        .args(["-init", "/dev/null", "-batch", "-noheader", "-ascii"])
        .arg(copy.database())
        .arg(&sql);
    let output = run_bounded(command, SQLITE_LIMIT)?;
    Ok(parse_rows(&output))
}

/// THE HISTORY QUERY, in SQL that sqlite 3.32 (macOS 11's) knows: Chrome's
/// `urls` table, shown pages only, http or https, the last 90 days, newest
/// first, at most [`HISTORY_MAX`]. The bound is an integer this module
/// computes; nothing a caller sends reaches the SQL.
fn history_sql(now_ms: i64) -> String {
    let since_ms = now_ms.saturating_sub(HISTORY_DAYS * DAY_MS);
    let since = since_ms.saturating_add(EPOCH_GAP_MS).saturating_mul(1000);
    format!(
        "SELECT url, ifnull(title, ''), last_visit_time, visit_count FROM urls \
         WHERE hidden = 0 AND (url LIKE 'http://%' OR url LIKE 'https://%') AND last_visit_time >= {} \
         ORDER BY last_visit_time DESC LIMIT {};",
        since, HISTORY_MAX
    )
}

/// Chrome's time, MICROSECONDS SINCE 1 JAN 1601 UTC, as milliseconds since
/// the Unix epoch.
fn chrome_to_unix_ms(chrome: i64) -> i64 {
    chrome / 1000 - EPOCH_GAP_MS
}

/// THE ASCII PARSE: rows end in 0x1E and fields are split by 0x1F, so a tab,
/// a comma or a quote in a title is only a character. A row without exactly
/// four fields, an address that is not http or https, or a time that is not a
/// number is left out.
fn parse_rows(bytes: &[u8]) -> Vec<HistoryPage> {
    let text = String::from_utf8_lossy(bytes);
    let mut out = Vec::new();
    for record in text.split(RECORD) {
        if out.len() >= HISTORY_MAX {
            break;
        }
        if record.is_empty() {
            continue;
        }
        let fields: Vec<&str> = record.split(UNIT).collect();
        if fields.len() != 4 {
            continue;
        }
        let address = fields[0];
        if !is_web(address) {
            continue;
        }
        let Ok(time) = fields[2].trim().parse::<i64>() else { continue };
        let visits = fields[3].trim().parse::<i64>().unwrap_or(0);
        out.push(HistoryPage {
            address: address.to_string(),
            title: fields[1].to_string(),
            at: chrome_to_unix_ms(time),
            visits,
        });
    }
    out
}

/// Run `command` with its output read on a thread of its own, so a full pipe
/// never stalls the child, and kill it at `limit`. Any failure is
/// `history_failed`, but a tool that cannot be found is `no_history_tool`.
fn run_bounded(mut command: Command, limit: Duration) -> Result<Vec<u8>, Fault> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                Fault::bare(STATE_NO_HISTORY_TOOL)
            } else {
                Fault::with(STATE_HISTORY_FAILED, kind_of(&e))
            }
        })?;
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(Fault::with(STATE_HISTORY_FAILED, "NoOutput".to_string()));
    };
    let reader = thread::spawn(move || -> io::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        stdout.take(SQLITE_OUTPUT_MAX).read_to_end(&mut bytes)?;
        Ok(bytes)
    });
    let started = Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() < limit => thread::sleep(SQLITE_POLL),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    // The child has ended or been killed, so its end of the pipe is closed
    // and the reader returns.
    let read = reader.join();
    let Some(status) = ended else {
        return Err(Fault::with(STATE_HISTORY_FAILED, kind_of(&io::Error::from(ErrorKind::TimedOut))));
    };
    if !status.success() {
        let code = status.code().map_or_else(|| "a signal".to_string(), |code| code.to_string());
        return Err(Fault::with(STATE_HISTORY_FAILED, format!("sqlite3 ended with {code}")));
    }
    match read {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(e)) => Err(Fault::with(STATE_HISTORY_FAILED, kind_of(&e))),
        Err(_) => Err(Fault::with(STATE_HISTORY_FAILED, "ReaderStopped".to_string())),
    }
}

/// Tells each History copy folder from the last within this process.
static COPY_COUNTER: AtomicU64 = AtomicU64::new(0);

/// A copy of History and its siblings in a fresh private folder, REMOVED WHEN
/// IT IS DROPPED, so every path out of the read, a failure or a panic
/// included, takes the copy with it.
struct HistoryCopy {
    folder: PathBuf,
}

impl HistoryCopy {
    /// Make a fresh folder under `base` and copy `profile`'s History into it,
    /// with every sibling that exists. The folder is owned by the guard from
    /// the moment it exists, so a failed copy removes it too.
    fn make_in(base: &Path, profile: &Path) -> io::Result<HistoryCopy> {
        let copy = HistoryCopy { folder: fresh_folder(base)? };
        fs::copy(profile.join(HISTORY), copy.folder.join(HISTORY))?;
        for sibling in HISTORY_SIBLINGS {
            match fs::copy(profile.join(sibling), copy.folder.join(sibling)) {
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
        Ok(copy)
    }

    /// The copied database.
    fn database(&self) -> PathBuf {
        self.folder.join(HISTORY)
    }
}

impl Drop for HistoryCopy {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.folder);
    }
}

/// A new folder under `base` that did not exist before, readable by this user
/// alone.
fn fresh_folder(base: &Path) -> io::Result<PathBuf> {
    for _ in 0..16 {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
        let count = COPY_COUNTER.fetch_add(1, Ordering::Relaxed);
        let folder = base.join(format!("simux-chrome-mirror-{}-{}-{}", std::process::id(), count, nanos));
        match make_private_folder(&folder) {
            Ok(()) => return Ok(folder),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::from(ErrorKind::AlreadyExists))
}

fn make_private_folder(folder: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        return fs::DirBuilder::new().mode(0o700).create(folder);
    }
    #[cfg(not(unix))]
    {
        fs::create_dir(folder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of a test's own under the OS's temporary folder, removed when
    /// the test ends. Every fixture is synthetic and Chrome shaped.
    struct Scratch {
        root: PathBuf,
    }

    static SCRATCH_COUNTER: AtomicU64 = AtomicU64::new(0);

    impl Scratch {
        fn new(name: &str) -> Scratch {
            let count = SCRATCH_COUNTER.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!("simux-chrome-mirror-test-{}-{}-{}", name, std::process::id(), count));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Scratch { root }
        }

        fn path(&self, part: &str) -> PathBuf {
            self.root.join(part)
        }

        fn folder(&self, part: &str) -> PathBuf {
            let folder = self.root.join(part);
            fs::create_dir_all(&folder).unwrap();
            folder
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    /// A tool path no Mac or server has, for the reads that must not reach
    /// history.
    const NO_TOOL: &str = "/nonexistent/simux-test/sqlite3";

    /// A Chrome shaped Bookmarks file: nested folders, a javascript: entry and
    /// a chrome:// entry, and a duplicate address in another root.
    fn bookmarks_json() -> String {
        serde_json::json!({
            "checksum": "00000000000000000000000000000000",
            "roots": {
                "bookmark_bar": {
                    "name": "Bookmarks bar", "type": "folder",
                    "children": [
                        { "type": "url", "name": "Example", "url": "https://example.com/" },
                        { "type": "url", "name": "Bookmarklet", "url": "javascript:alert(1)" },
                        { "type": "folder", "name": "Work", "children": [
                            { "type": "url", "name": "Docs", "url": "http://docs.example.org/a" },
                            { "type": "folder", "name": "Ads", "children": [
                                { "type": "url", "name": "Manager", "url": "https://ads.example.net/m" }
                            ]},
                            { "type": "url", "name": "Settings", "url": "chrome://settings" }
                        ]}
                    ]
                },
                "other": {
                    "name": "Other bookmarks", "type": "folder",
                    "children": [
                        { "type": "url", "name": "Example again", "url": "https://example.com/" },
                        { "type": "url", "name": "Shout", "url": "HTTPS://LOUD.example.com/" }
                    ]
                },
                "synced": { "name": "Mobile bookmarks", "type": "folder", "children": [] }
            },
            "version": 1
        })
        .to_string()
    }

    fn row(address: &str, title: &str, folder: &str) -> Bookmark {
        Bookmark { address: address.to_string(), title: title.to_string(), folder: folder.to_string() }
    }

    #[test]
    fn the_folder_walk_keeps_web_pages_with_their_folders() {
        let scratch = Scratch::new("walk");
        let profile = scratch.folder("Default");
        fs::write(profile.join(BOOKMARKS), bookmarks_json()).unwrap();
        let (rows, fault) = read_bookmarks(&profile);
        assert_eq!(fault, None);
        assert_eq!(
            rows,
            vec![
                row("https://example.com/", "Example", "Bookmarks bar"),
                row("http://docs.example.org/a", "Docs", "Bookmarks bar / Work"),
                row("https://ads.example.net/m", "Manager", "Bookmarks bar / Work / Ads"),
                row("HTTPS://LOUD.example.com/", "Shout", "Other bookmarks"),
            ]
        );
    }

    #[test]
    fn a_root_without_a_name_takes_chromes_own() {
        let json = serde_json::json!({ "roots": { "other": { "children": [
            { "type": "url", "name": "A", "url": "https://a.example/" }
        ]}}});
        let mut rows = Vec::new();
        walk_file(&json, &mut rows, &mut HashSet::new());
        assert_eq!(rows, vec![row("https://a.example/", "A", "Other bookmarks")]);
    }

    #[test]
    fn account_bookmarks_are_merged_and_the_first_address_wins() {
        let scratch = Scratch::new("merge");
        let profile = scratch.folder("Default");
        fs::write(profile.join(BOOKMARKS), bookmarks_json()).unwrap();
        let account = serde_json::json!({ "roots": {
            "bookmark_bar": { "name": "Bookmarks bar", "type": "folder", "children": [
                { "type": "url", "name": "Account copy", "url": "https://example.com/" },
                { "type": "url", "name": "Account only", "url": "https://account.example.com/" }
            ]},
            "other": { "name": "Other bookmarks", "type": "folder", "children": [] },
            "synced": { "name": "Mobile bookmarks", "type": "folder", "children": [
                { "type": "folder", "name": "Phone", "children": [
                    { "type": "url", "name": "From phone", "url": "https://phone.example.com/" }
                ]}
            ]}
        }});
        fs::write(profile.join(ACCOUNT_BOOKMARKS), account.to_string()).unwrap();
        let (rows, fault) = read_bookmarks(&profile);
        assert_eq!(fault, None);
        let addresses: Vec<&str> = rows.iter().map(|r| r.address.as_str()).collect();
        assert_eq!(
            addresses,
            [
                "https://example.com/",
                "http://docs.example.org/a",
                "https://ads.example.net/m",
                "HTTPS://LOUD.example.com/",
                "https://account.example.com/",
                "https://phone.example.com/",
            ]
        );
        assert_eq!(rows[0].title, "Example", "the plain file's row wins");
        assert_eq!(rows[5].folder, "Mobile bookmarks / Phone");
    }

    #[test]
    fn account_bookmarks_alone_still_read() {
        let scratch = Scratch::new("account-alone");
        let profile = scratch.folder("Default");
        fs::write(profile.join(ACCOUNT_BOOKMARKS), bookmarks_json()).unwrap();
        let (rows, fault) = read_bookmarks(&profile);
        assert_eq!(fault, None, "no encrypted file beside it, so nothing is locked");
        assert_eq!(rows.len(), 4);
    }

    #[test]
    fn at_most_two_thousand_bookmarks() {
        let children: Vec<Value> = (0..2100)
            .map(|i| serde_json::json!({ "type": "url", "name": "n", "url": format!("https://e.example/{i}") }))
            .collect();
        let json = serde_json::json!({ "roots": { "bookmark_bar": { "name": "Bookmarks bar", "children": children } } });
        let mut rows = Vec::new();
        walk_file(&json, &mut rows, &mut HashSet::new());
        assert_eq!(rows.len(), BOOKMARKS_MAX);
    }

    #[test]
    fn the_profile_rule() {
        let both = |name: &str| name == "Default" || name == "Profile 2";
        assert_eq!(pick_profile(Some("Profile 2"), both).as_deref(), Some("Profile 2"));
        // last_used names a folder that is not there: Default.
        assert_eq!(pick_profile(Some("Profile 7"), both).as_deref(), Some("Default"));
        // No Local State, or none named: Default.
        assert_eq!(pick_profile(None, both).as_deref(), Some("Default"));
        // A name of another shape is refused even when "there".
        let anything = |_: &str| true;
        for refused in ["../x", "Profile 2/../../x", "Guest Profile", "System Profile", "Profile ", "Profile -1", "/etc", ""] {
            assert_eq!(pick_profile(Some(refused), anything).as_deref(), Some("Default"), "{refused}");
        }
        // Nothing there at all.
        assert_eq!(pick_profile(Some("Profile 2"), |_: &str| false), None);
    }

    #[test]
    fn the_profile_rule_reads_local_state() {
        let scratch = Scratch::new("profile");
        let chrome = scratch.folder("Chrome");
        scratch.folder("Chrome/Default");
        let profile2 = scratch.folder("Chrome/Profile 2");
        fs::write(profile2.join(BOOKMARKS), bookmarks_json()).unwrap();
        let state = serde_json::json!({ "profile": { "last_used": "Profile 2" } });
        fs::write(chrome.join(LOCAL_STATE), state.to_string()).unwrap();
        let read = read_from(&chrome, Path::new(NO_TOOL), 1_800_000_000_000);
        assert_eq!(read.profile.as_deref(), Some("Profile 2"));
        assert_eq!(read.bookmarks.len(), 4);

        // last_used names a folder that is missing: Default.
        let state = serde_json::json!({ "profile": { "last_used": "Profile 9" } });
        fs::write(chrome.join(LOCAL_STATE), state.to_string()).unwrap();
        assert_eq!(read_from(&chrome, Path::new(NO_TOOL), 0).profile.as_deref(), Some("Default"));

        // A name that would leave Chrome's folder: refused, Default read, the
        // folder beside Chrome's never touched.
        let outside = scratch.folder("x");
        fs::write(outside.join(BOOKMARKS), bookmarks_json()).unwrap();
        let state = serde_json::json!({ "profile": { "last_used": "../x" } });
        fs::write(chrome.join(LOCAL_STATE), state.to_string()).unwrap();
        let read = read_from(&chrome, Path::new(NO_TOOL), 0);
        assert_eq!(read.profile.as_deref(), Some("Default"));
        assert!(read.bookmarks.is_empty());
    }

    #[test]
    fn no_chrome_and_no_profile_are_states() {
        let scratch = Scratch::new("states");
        let read = read_from(&scratch.path("Chrome"), Path::new(NO_TOOL), 0);
        assert_eq!(read.state, STATE_NO_CHROME);
        assert_eq!(read.profile, None);
        let chrome = scratch.folder("Chrome");
        let read = read_from(&chrome, Path::new(NO_TOOL), 0);
        assert_eq!(read.state, STATE_NO_PROFILE);
    }

    #[test]
    fn locked_bookmarks_is_a_state_and_history_still_runs() {
        let scratch = Scratch::new("locked");
        let chrome = scratch.folder("Chrome");
        let profile = scratch.folder("Chrome/Default");
        fs::write(profile.join("EncryptedBookmarks2"), b"not json, and never opened").unwrap();
        let read = read_from(&chrome, Path::new(NO_TOOL), 0);
        assert_eq!(read.state, STATE_LOCKED_BOOKMARKS);
        assert!(read.bookmarks.is_empty());

        // The encrypted file beside a plain one is not locked.
        fs::write(profile.join(BOOKMARKS), bookmarks_json()).unwrap();
        let read = read_from(&chrome, Path::new(NO_TOOL), 0);
        assert_eq!(read.state, STATE_NO_HISTORY_TOOL);
        assert_eq!(read.bookmarks.len(), 4);
    }

    #[test]
    fn no_history_tool_still_returns_the_bookmarks() {
        let scratch = Scratch::new("notool");
        let chrome = scratch.folder("Chrome");
        let profile = scratch.folder("Chrome/Default");
        fs::write(profile.join(BOOKMARKS), bookmarks_json()).unwrap();
        fs::write(profile.join(HISTORY), b"synthetic").unwrap();
        let copies = scratch.folder("copies");
        let read = read_from_in(&chrome, Path::new(NO_TOOL), 0, &copies);
        assert_eq!(read.state, STATE_NO_HISTORY_TOOL);
        assert_eq!(read.bookmarks.len(), 4);
        assert!(read.history.is_empty());
        assert_eq!(fs::read_dir(&copies).unwrap().count(), 0, "no copy is made without the tool");
    }

    #[test]
    fn a_bad_bookmarks_file_is_a_state_and_the_other_still_reads() {
        let scratch = Scratch::new("bad");
        let profile = scratch.folder("Default");
        fs::write(profile.join(BOOKMARKS), b"{ half a file").unwrap();
        fs::write(profile.join(ACCOUNT_BOOKMARKS), bookmarks_json()).unwrap();
        let (rows, fault) = read_bookmarks(&profile);
        assert_eq!(fault, Some(Fault::with(STATE_REFUSED, "InvalidData".to_string())));
        assert_eq!(rows.len(), 4);
    }

    #[test]
    fn the_time_conversion_on_pairs_worked_out_by_hand() {
        // 11_644_473_600 s from 1601-01-01 to 1970-01-01, in microseconds.
        assert_eq!(chrome_to_unix_ms(11_644_473_600_000_000), 0);
        // One day later: 86_400 s more.
        assert_eq!(chrome_to_unix_ms(11_644_560_000_000_000), 86_400_000);
    }

    #[test]
    fn the_ascii_parse_keeps_tabs_commas_and_quotes_in_a_title() {
        let mut bytes = Vec::new();
        for (address, title, time, visits) in [
            ("https://example.com/a", "Tab\there, a comma, \"quotes\" and 'single'", "11644560000000000", "3"),
            ("http://example.org/b", "", "11644473600000000", "1"),
            ("javascript:void(0)", "Script", "11644473600000000", "1"),
            ("https://example.com/c", "No time", "soon", "1"),
        ] {
            bytes.extend_from_slice(address.as_bytes());
            bytes.push(0x1f);
            bytes.extend_from_slice(title.as_bytes());
            bytes.push(0x1f);
            bytes.extend_from_slice(time.as_bytes());
            bytes.push(0x1f);
            bytes.extend_from_slice(visits.as_bytes());
            bytes.push(0x1e);
        }
        // A short row is left out.
        bytes.extend_from_slice(b"https://short.example/\x1fonly two\x1e");
        let rows = parse_rows(&bytes);
        assert_eq!(
            rows,
            vec![
                HistoryPage {
                    address: "https://example.com/a".to_string(),
                    title: "Tab\there, a comma, \"quotes\" and 'single'".to_string(),
                    at: 86_400_000,
                    visits: 3,
                },
                HistoryPage { address: "http://example.org/b".to_string(), title: String::new(), at: 0, visits: 1 },
            ]
        );
    }

    #[test]
    fn the_query_is_sqlite_3_32_sql_and_bounded() {
        let sql = history_sql(1_800_000_000_000);
        for newer in ["->>", "RETURNING", "json"] {
            assert!(!sql.contains(newer), "{newer} is not in sqlite 3.32: {sql}");
        }
        assert!(sql.contains("FROM urls"));
        assert!(sql.contains("hidden = 0"));
        assert!(sql.contains("ORDER BY last_visit_time DESC LIMIT 1000"));
        // 90 days before 1_800_000_000_000 ms is 1_792_224_000_000 ms, which is
        // (1_792_224_000_000 + 11_644_473_600_000) * 1000 in Chrome's time.
        assert!(sql.contains("last_visit_time >= 13436697600000000"), "{sql}");
    }

    #[test]
    fn only_main_and_a_browser_window_may_read() {
        assert!(may_read("main"));
        assert!(may_read("webwin-browser"));
        assert!(may_read("webwin-browser-p1"));
        for refused in ["chat-1", "webtab-browser", "webwin-", "webwin-../x", "", "Main"] {
            assert!(!may_read(refused), "{refused}");
        }
    }

    #[test]
    fn the_history_copy_takes_every_sibling_and_is_removed() {
        let scratch = Scratch::new("copy");
        let profile = scratch.folder("Default");
        let copies = scratch.folder("copies");
        fs::write(profile.join(HISTORY), b"db").unwrap();
        fs::write(profile.join("History-wal"), b"wal").unwrap();
        fs::write(profile.join("History-shm"), b"shm").unwrap();
        let copy = HistoryCopy::make_in(&copies, &profile).unwrap();
        let folder = copy.folder.clone();
        assert_eq!(fs::read(folder.join(HISTORY)).unwrap(), b"db");
        assert_eq!(fs::read(folder.join("History-wal")).unwrap(), b"wal");
        assert_eq!(fs::read(folder.join("History-shm")).unwrap(), b"shm");
        assert!(!folder.join("History-journal").exists());
        drop(copy);
        assert!(!folder.exists());
        assert_eq!(fs::read_dir(&copies).unwrap().count(), 0);
    }

    #[test]
    fn a_failed_history_copy_leaves_no_folder() {
        let scratch = Scratch::new("copy-fail");
        let profile = scratch.folder("Default");
        let copies = scratch.folder("copies");
        assert!(HistoryCopy::make_in(&copies, &profile).is_err(), "there is no History to copy");
        assert_eq!(fs::read_dir(&copies).unwrap().count(), 0);
    }

    #[test]
    fn a_child_past_its_limit_is_killed() {
        let mut command = Command::new("/bin/sleep");
        command.arg("5");
        let started = Instant::now();
        match run_bounded(command, Duration::from_millis(200)) {
            Err(Fault { state: STATE_HISTORY_FAILED, why: Some(why) }) if why == "TimedOut" => {
                assert!(started.elapsed() < Duration::from_secs(3));
            }
            Err(other) if other.why.as_deref() != Some("TimedOut") => {
                eprintln!("SKIPPED: /bin/sleep could not run here ({other:?})");
            }
            other => panic!("a sleeping child was not stopped: {other:?}"),
        }
    }

    /// Run the machine's sqlite3 on `db` with `sql`, or say why not.
    fn build_with_sqlite(db: &Path, sql: &str) -> Result<(), String> {
        let output = Command::new(SQLITE3)
            .arg(db)
            .arg(sql)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("{SQLITE3} could not start: {:?}", e.kind()))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(format!(
                "{SQLITE3} ended with {}: {}",
                output.status,
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }

    /// ONE END TO END READ: a synthetic History built with the machine's
    /// sqlite3, read through the copy, with the copy gone after, and a broken
    /// History that fails and still leaves no copy. SKIPS, saying why, when
    /// sqlite3 cannot be started (absent, or refused by a test wall).
    #[test]
    fn history_end_to_end_with_the_machines_sqlite3() {
        let scratch = Scratch::new("e2e");
        let chrome = scratch.folder("Chrome");
        let profile = scratch.folder("Chrome/Default");
        let copies = scratch.folder("copies");
        fs::write(profile.join(BOOKMARKS), bookmarks_json()).unwrap();
        // now is 1_800_000_000_000 ms. Its Chrome times, by hand:
        // 1_799_999_000_000 ms is 13_444_472_600_000_000; 1_799_998_000_000 ms
        // is 13_444_471_600_000_000; 100 days before now, 1_791_360_000_000 ms,
        // is 13_435_833_600_000_000.
        let sql = "CREATE TABLE urls(id INTEGER PRIMARY KEY AUTOINCREMENT, url LONGVARCHAR, title LONGVARCHAR, \
                   visit_count INTEGER DEFAULT 0 NOT NULL, typed_count INTEGER DEFAULT 0 NOT NULL, \
                   last_visit_time INTEGER NOT NULL, hidden INTEGER DEFAULT 0 NOT NULL);\
                   INSERT INTO urls(url, title, visit_count, last_visit_time, hidden) VALUES \
                   ('http://example.org/older', NULL, 1, 13444471600000000, 0),\
                   ('https://example.com/a', 'Tab\there, a comma, \"quotes\" and ''single''', 3, 13444472600000000, 0),\
                   ('https://example.com/hidden', 'Hidden', 1, 13444472600000000, 1),\
                   ('javascript:alert(1)', 'Script', 1, 13444472600000000, 0),\
                   ('https://example.com/old', 'Old', 9, 13435833600000000, 0);";
        if let Err(why) = build_with_sqlite(&profile.join(HISTORY), sql) {
            eprintln!("SKIPPED: the end to end history test needs sqlite3 to run here: {why}");
            return;
        }
        let read = read_from_in(&chrome, Path::new(SQLITE3), 1_800_000_000_000, &copies);
        assert_eq!(read.state, STATE_READ, "{read:?}");
        assert_eq!(read.bookmarks.len(), 4);
        assert_eq!(
            read.history,
            vec![
                HistoryPage {
                    address: "https://example.com/a".to_string(),
                    title: "Tab\there, a comma, \"quotes\" and 'single'".to_string(),
                    at: 1_799_999_000_000,
                    visits: 3,
                },
                HistoryPage {
                    address: "http://example.org/older".to_string(),
                    title: String::new(),
                    at: 1_799_998_000_000,
                    visits: 1,
                },
            ]
        );
        assert_eq!(fs::read_dir(&copies).unwrap().count(), 0, "the copy is removed after a read");

        // A History that is not a database: history fails, the bookmarks stay,
        // and the copy is removed all the same.
        fs::write(profile.join(HISTORY), b"this is not a database, synthetic").unwrap();
        let read = read_from_in(&chrome, Path::new(SQLITE3), 1_800_000_000_000, &copies);
        assert_eq!(read.state, STATE_HISTORY_FAILED, "{read:?}");
        assert_eq!(read.bookmarks.len(), 4);
        assert!(read.history.is_empty());
        assert_eq!(fs::read_dir(&copies).unwrap().count(), 0, "the copy is removed after a failure");
    }
}
