


use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;

use crate::{RemoteDoc, RemoteFetch};

/* ---------- 1. the limits ---------- */

/// A stream that has sent no new byte for this long is stopped. Measured: the whole 4.2 MB PDF came in 8.8 s, sign in
/// included, so 30 s of silence is more than three times a whole fetch that evening and is not a slow stream.
#[cfg(not(test))]
pub const STALL_MOST: Duration = Duration::from_secs(30);
#[cfg(test)]
pub const STALL_MOST: Duration = Duration::from_secs(2);

/// The ceiling's floor: room for the sign in (about 3 s measured) and a probe on a busy server.
pub const CEILING_FLOOR: Duration = Duration::from_secs(60);

/// The slowest rate the ceiling allows for, in bytes a second. Measured 4,236,349 bytes in 5.8 s after sign in, about
/// 730 KB a second; 64 KiB a second is about eleven times slower than that.
pub const CEILING_RATE: u64 = 64 * 1024;

/// The ceiling's top, and the ceiling of a folder or a file whose size the probe could not read: the thirty minutes
/// the save has always had, which a 131 MB zip over the reverse tunnel needs.
pub const CEILING_MOST: Duration = Duration::from_secs(30 * 60);

/// HOW LONG A WHOLE STREAM MAY RUN, from the file's size when the probe read it: the floor plus the size at the slowest
/// rate, never past [`CEILING_MOST`]. 4.2 MB: 60 + 65 = 125 s. 1.3 MB: 80 s. 131 MB: 30 minutes.
pub fn stream_ceiling(size: Option<u64>) -> Duration {
    match size {
        None => CEILING_MOST,
        Some(bytes) => {
            let secs = CEILING_FLOOR.as_secs().saturating_add(bytes / CEILING_RATE);
            Duration::from_secs(secs).min(CEILING_MOST)
        }
    }
}

/// What one tick of a stream's watch decides.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamWatch {
    /// Keep waiting.
    Going,
    /// No byte has arrived for [`STALL_MOST`].
    Stalled,
    /// The whole run passed its ceiling.
    PassedCeiling,
}

/// One tick of the watch: `since_start` the whole run, `since_byte` the time since the last new byte (or the start).
pub fn watch_stream(since_start: Duration, since_byte: Duration, ceiling: Duration) -> StreamWatch {
    if since_start > ceiling {
        StreamWatch::PassedCeiling
    } else if since_byte > STALL_MOST {
        StreamWatch::Stalled
    } else {
        StreamWatch::Going
    }
}

/// The detail a stopped stream answers with. Its opening words are a contract the webview reads (lib/docFetch.ts
/// `STALLED_OPENING`), so a row can say which way it stopped without guessing.
pub const STALLED_OPENING: &str = "no new bytes arrived for";
/// The same for a stream that passed its ceiling (lib/docFetch.ts `CEILING_OPENING`).
pub const CEILING_OPENING: &str = "the download ran past its limit of";

pub fn stalled_detail() -> String {
    format!("{STALLED_OPENING} {} s, so it was stopped", STALL_MOST.as_secs().max(1))
}

pub fn ceiling_detail(ceiling: Duration) -> String {
    format!("{CEILING_OPENING} {} s and was stopped", ceiling.as_secs())
}

/* ---------- 2. the wait for a place ---------- */

/// The longest a read waits for one of a host's places on the wire (doccache `HOST_READS_IN_FLIGHT`, unchanged). Each
/// read that holds a place is itself held to 25 s, so a minute is two full turns of three slow reads.
#[cfg(not(test))]
pub const GATE_WAIT_MOST: Duration = Duration::from_secs(60);
#[cfg(test)]
pub const GATE_WAIT_MOST: Duration = Duration::from_millis(300);

/// The wait before the one more try a refused session gets (doccache's `TRANSPORT_RETRY_WAIT`, the same 1.2 s).
#[cfg(not(test))]
pub const REFUSED_RETRY_WAIT: Duration = Duration::from_millis(1200);
#[cfg(test)]
pub const REFUSED_RETRY_WAIT: Duration = Duration::from_millis(20);

/// What a read that never got a place, or whose two tries were both refused a session, answers with. A contract the
/// webview reads (lib/docFetch.ts `BUSY_DETAIL`).
pub const BUSY_DETAIL: &str = "the server was too busy to send it";

/// IS THIS SSH'S OWN REFUSAL OF A SESSION on a held connection? The words are OpenSSH's, the client's
/// ("session request failed", "Session open refused by peer") and the server's ("no more sessions"); a platform's
/// refusal is the one thing read by its words here, as lib/deliveryDownload `refusal` does.
pub fn refused_session(detail: &str) -> bool {
    let d = detail.to_ascii_lowercase();
    d.contains("session open refused") || d.contains("session request failed") || d.contains("no more sessions")
}

/* ---------- 3. the bytes so far ---------- */

/// A save in flight, as the viewer asks after it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct FetchProgress {
    /// Bytes on this Mac so far.
    pub bytes: u64,
    /// The file's size as the probe read it, when it could.
    pub total: Option<u64>,
}

fn progress_map() -> &'static Mutex<HashMap<String, FetchProgress>> {
    static MAP: OnceLock<Mutex<HashMap<String, FetchProgress>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn progress_key(host: &str, path: &str) -> String {
    format!("{host}\n{path}")
}

/// Record a save's bytes so far.
pub fn progress_set(host: &str, path: &str, bytes: u64, total: Option<u64>) {
    let mut map = progress_map().lock().unwrap_or_else(|e| e.into_inner());
    map.insert(progress_key(host, path), FetchProgress { bytes, total });
}

/// The save is over, whichever way.
pub fn progress_end(host: &str, path: &str) {
    let mut map = progress_map().lock().unwrap_or_else(|e| e.into_inner());
    map.remove(&progress_key(host, path));
}

/// The bytes a save of this file has put on this Mac so far, or None when no save of it is running.
pub fn fetch_progress(host: &str, path: &str) -> Option<FetchProgress> {
    let map = progress_map().lock().unwrap_or_else(|e| e.into_inner());
    map.get(&progress_key(host, path)).copied()
}

/* ---------- 4. the journal line ---------- */

thread_local! {
    static LAST_GATE_WAIT: std::cell::Cell<Duration> = const { std::cell::Cell::new(Duration::ZERO) };
}

/// The time the last read on THIS thread waited for a place (doccache `steady_read` records it; the command that ran
/// the read on the same thread reads it for its journal line).
pub fn last_gate_wait() -> Duration {
    LAST_GATE_WAIT.with(|c| c.get())
}

pub(crate) fn note_gate_wait(waited: Duration) {
    LAST_GATE_WAIT.with(|c| c.set(waited));
}

/// Which door fetched it: a read for the viewer (`read_doc`) or a save to Downloads (`fetch_remote_file`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchRoute {
    Read,
    Save,
}

/// How a fetch ended, in closed words.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchResult {
    Opened,
    PassedLimit,
    Failed(FailReason),
}

/// Why a fetch failed, in closed words: never the host's own sentence, which can carry a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailReason {
    /// Never got a place, or both tries were refused a session.
    Busy,
    /// No new bytes for [`STALL_MOST`].
    Stalled,
    /// Over the size a viewer read carries (`DOC_READ_MAX`).
    TooLarge,
    Missing,
    Fenced,
    Disk,
    NoSsh,
    /// The link failed some other way, or the host said something else.
    Transport,
}

impl FailReason {
    pub fn word(self) -> &'static str {
        match self {
            FailReason::Busy => "busy",
            FailReason::Stalled => "stalled",
            FailReason::TooLarge => "too-large",
            FailReason::Missing => "missing",
            FailReason::Fenced => "fenced",
            FailReason::Disk => "disk",
            FailReason::NoSsh => "no-ssh",
            FailReason::Transport => "transport",
        }
    }
}

/// What one fetch came to, for its line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FetchOutcome {
    /// Bytes that reached this Mac.
    pub bytes: u64,
    /// The file's size, when the far side said it.
    pub size: Option<u64>,
    pub result: FetchResult,
}

fn detail_reason(detail: &str) -> FetchResult {
    let d = detail.trim();
    if d.starts_with(CEILING_OPENING) || d.starts_with(crate::TIMED_OUT) {
        FetchResult::PassedLimit
    } else if d.starts_with(STALLED_OPENING) {
        FetchResult::Failed(FailReason::Stalled)
    } else if d.starts_with(BUSY_DETAIL)
        || refused_session(d)
        || d.starts_with(crate::wire_gate::SERVER_BUSY)
        || d.starts_with(crate::wire_gate::NEVER_STARTED)
    {
        /* The wire gate's own two openings (fix 606) are the same answer: the server is there and was too busy. */
        FetchResult::Failed(FailReason::Busy)
    } else if d.starts_with("no such file") {
        FetchResult::Failed(FailReason::Missing)
    } else {
        FetchResult::Failed(FailReason::Transport)
    }
}

/// The size a viewer read's far side refused by, from its own contract sentence ("that file is N bytes, over ...").
fn refused_size(detail: &str) -> Option<u64> {
    let rest = detail.trim().strip_prefix("that file is ")?;
    let (n, tail) = rest.split_once(' ')?;
    if !tail.starts_with("bytes, over the") {
        return None;
    }
    n.parse().ok()
}

/// A viewer read's outcome.
pub fn read_outcome(doc: &RemoteDoc) -> FetchOutcome {
    match doc {
        RemoteDoc::File { base64 } => {
            let pad = base64.bytes().rev().take_while(|b| *b == b'=').count() as u64;
            let bytes = (base64.len() as u64 / 4 * 3).saturating_sub(pad);
            FetchOutcome { bytes, size: Some(bytes), result: FetchResult::Opened }
        }
        RemoteDoc::TransportMissing => {
            FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::NoSsh) }
        }
        RemoteDoc::Unavailable { detail } => match refused_size(detail) {
            Some(size) => FetchOutcome { bytes: 0, size: Some(size), result: FetchResult::Failed(FailReason::TooLarge) },
            None => FetchOutcome { bytes: 0, size: None, result: detail_reason(detail) },
        },
    }
}

/// A save's outcome. `bytes_seen` is what the progress watch last saw, for a save that failed part way.
pub fn save_outcome(fetch: &RemoteFetch, bytes_seen: Option<FetchProgress>) -> FetchOutcome {
    let seen = bytes_seen.map(|p| p.bytes).unwrap_or(0);
    let total = bytes_seen.and_then(|p| p.total);
    match fetch {
        RemoteFetch::Saved { bytes, source_bytes, .. } => {
            FetchOutcome { bytes: *bytes, size: source_bytes.or(Some(*bytes)), result: FetchResult::Opened }
        }
        RemoteFetch::TransportMissing => {
            FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::NoSsh) }
        }
        RemoteFetch::Missing { .. } => FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::Missing) },
        RemoteFetch::Fenced { .. } => FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::Fenced) },
        RemoteFetch::Disk { .. } => FetchOutcome { bytes: seen, size: total, result: FetchResult::Failed(FailReason::Disk) },
        RemoteFetch::Unavailable { detail } => FetchOutcome { bytes: seen, size: total, result: detail_reason(detail) },
    }
}

/// The file's extension for the line: lower case, letters and digits only, at most eight, else `none`. Never the name.
pub fn journal_ext(path: &str) -> String {
    let name = path.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    match name.rfind('.') {
        Some(dot) if dot > 0 => {
            let ext = name[dot + 1..].to_ascii_lowercase();
            if !ext.is_empty() && ext.len() <= 8 && ext.chars().all(|c| c.is_ascii_alphanumeric()) {
                ext
            } else {
                "none".to_string()
            }
        }
        _ => "none".to_string(),
    }
}

/// Extensions whose viewer read is always journalled: the files a person opens. Any other read (the app's own state
/// files, read every few seconds) is journalled only when it failed or took [`SLOW_READ`] or more, so the journal is
/// not a log of polls.
pub const JOURNALLED_EXTS: &[&str] =
    &["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "key", "pages", "numbers", "html", "htm", "rtf", "epub"];

/// A read slower than this is journalled whatever it was.
pub const SLOW_READ: Duration = Duration::from_secs(2);

/// Does this fetch earn a line? A save always; a read by the rule above.
pub fn journals(route: FetchRoute, path: &str, outcome: &FetchOutcome, took: Duration) -> bool {
    match route {
        FetchRoute::Save => true,
        FetchRoute::Read => {
            JOURNALLED_EXTS.contains(&journal_ext(path).as_str())
                || !matches!(outcome.result, FetchResult::Opened)
                || took >= SLOW_READ
        }
    }
}

/// THE ONE LINE, newline ended, in the shape the app's other journal lines take (an ISO stamp, a word, then fields):
///
/// `2026-11-10T19:38:02.120Z doc-fetch route=save ext=pdf size=4236349 bytes=4236349 secs=8.8 wait=0.0 result=opened`
///
/// `result` is `opened`, `passed-limit`, or `failed` followed by ` reason=<word>` ([`FailReason::word`]). `size` is `-`
/// when the far side did not say it. No name, path, host or lane.
pub fn doc_fetch_line(at: &str, route: FetchRoute, path: &str, outcome: &FetchOutcome, took: Duration, waited: Duration) -> String {
    let route = match route {
        FetchRoute::Read => "read",
        FetchRoute::Save => "save",
    };
    let size = outcome.size.map(|s| s.to_string()).unwrap_or_else(|| "-".to_string());
    let result = match outcome.result {
        FetchResult::Opened => "opened".to_string(),
        FetchResult::PassedLimit => "passed-limit".to_string(),
        FetchResult::Failed(reason) => format!("failed reason={}", reason.word()),
    };
    format!(
        "{at} doc-fetch route={route} ext={} size={size} bytes={} secs={:.1} wait={:.1} result={result}\n",
        journal_ext(path),
        outcome.bytes,
        took.as_secs_f64(),
        waited.as_secs_f64(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ceiling_grows_with_the_size_between_its_floor_and_its_top() {
        assert_eq!(stream_ceiling(Some(0)), Duration::from_secs(60));
         
        assert_eq!(stream_ceiling(Some(4_236_349)), Duration::from_secs(60 + 4_236_349 / 65_536));
        assert_eq!(stream_ceiling(Some(4_236_349)).as_secs(), 124);
        assert_eq!(stream_ceiling(Some(1_283_543)).as_secs(), 79);
        // The 131 MB zip of 7 Sep keeps the thirty minutes it had.
        assert_eq!(stream_ceiling(Some(131 * 1024 * 1024)), CEILING_MOST);
        assert_eq!(stream_ceiling(None), CEILING_MOST);
        assert_eq!(stream_ceiling(Some(u64::MAX)), CEILING_MOST);
    }

    #[test]
    fn a_slow_stream_that_is_still_receiving_is_never_stopped_by_the_stall_rule() {
        let ceiling = Duration::from_secs(124);
        // Ninety seconds in, the last byte 100 ms ago: going.
        assert_eq!(watch_stream(Duration::from_secs(90), Duration::from_millis(100), ceiling), StreamWatch::Going);
        // Past the stall with no byte: stalled.
        assert_eq!(watch_stream(Duration::from_secs(5), STALL_MOST + Duration::from_millis(1), ceiling), StreamWatch::Stalled);
        // Past the ceiling, even while bytes still come.
        assert_eq!(watch_stream(Duration::from_secs(125), Duration::ZERO, ceiling), StreamWatch::PassedCeiling);
    }

    #[test]
    fn the_journal_line_names_no_file_and_has_one_shape() {
        let outcome = FetchOutcome { bytes: 4_236_349, size: Some(4_236_349), result: FetchResult::Opened };
        let line = doc_fetch_line(
            "2026-11-10T19:38:02.120Z", FetchRoute::Save, "/home/someone/clients/secret-plan.PDF", &outcome,
            Duration::from_millis(8_800), Duration::ZERO,
        );
        assert_eq!(
            line,
            "2026-11-10T19:38:02.120Z doc-fetch route=save ext=pdf size=4236349 bytes=4236349 secs=8.8 wait=0.0 result=opened\n"
        );
        assert!(!line.contains("secret") && !line.contains("someone") && !line.contains("clients"));
        let failed = FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::Busy) };
        let line = doc_fetch_line("T", FetchRoute::Read, "/a/b", &failed, Duration::from_millis(61_250), Duration::from_secs(60));
        assert_eq!(line, "T doc-fetch route=read ext=none size=- bytes=0 secs=61.2 wait=60.0 result=failed reason=busy\n");
        let late = FetchOutcome { bytes: 900, size: Some(4_000), result: FetchResult::PassedLimit };
        assert!(doc_fetch_line("T", FetchRoute::Save, "x.tar.gz", &late, Duration::ZERO, Duration::ZERO)
            .ends_with("ext=gz size=4000 bytes=900 secs=0.0 wait=0.0 result=passed-limit\n"));
    }

    #[test]
    fn an_odd_extension_never_carries_a_name_into_the_line() {
        assert_eq!(journal_ext("/x/report.final version"), "none");
        assert_eq!(journal_ext("/x/.hidden"), "none");
        assert_eq!(journal_ext("/x/a.verylongextension"), "none");
        assert_eq!(journal_ext("/x/Slides.PPTX"), "pptx");
        assert_eq!(journal_ext("/x/folder/"), "none");
    }

    #[test]
    fn each_outcome_reads_as_its_closed_word() {
        let read = |detail: &str| read_outcome(&RemoteDoc::Unavailable { detail: detail.to_string() }).result;
        assert_eq!(read(BUSY_DETAIL), FetchResult::Failed(FailReason::Busy));
        assert_eq!(read("mux_client_request_session: session request failed: Session open refused by peer"),
            FetchResult::Failed(FailReason::Busy));
        assert_eq!(read("timed out after 25s"), FetchResult::PassedLimit);
        assert_eq!(read("no such file on this host"), FetchResult::Failed(FailReason::Missing));
        let big = read_outcome(&RemoteDoc::Unavailable {
            detail: "that file is 4236349 bytes, over the 4194304 a doc pane will draw".into(),
        });
        assert_eq!(big, FetchOutcome { bytes: 0, size: Some(4_236_349), result: FetchResult::Failed(FailReason::TooLarge) });
        let file = read_outcome(&RemoteDoc::File { base64: "aGVsbG8=".into() });
        assert_eq!(file.bytes, 5);
        let stalled = save_outcome(
            &RemoteFetch::Unavailable { detail: stalled_detail() },
            Some(FetchProgress { bytes: 1_000, total: Some(4_236_349) }),
        );
        assert_eq!(stalled, FetchOutcome { bytes: 1_000, size: Some(4_236_349), result: FetchResult::Failed(FailReason::Stalled) });
        let ceiling = save_outcome(&RemoteFetch::Unavailable { detail: ceiling_detail(Duration::from_secs(124)) }, None);
        assert_eq!(ceiling.result, FetchResult::PassedLimit);
    }

    #[test]
    fn a_poll_of_a_state_file_is_journalled_only_when_it_failed_or_was_slow() {
        let ok = FetchOutcome { bytes: 10, size: Some(10), result: FetchResult::Opened };
        let fast = Duration::from_millis(300);
        assert!(!journals(FetchRoute::Read, "~/.dmux/state/x.json", &ok, fast));
        assert!(journals(FetchRoute::Read, "~/.dmux/state/x.json", &ok, SLOW_READ));
        assert!(journals(FetchRoute::Read, "/srv/a.pdf", &ok, fast));
        let bad = FetchOutcome { bytes: 0, size: None, result: FetchResult::Failed(FailReason::Busy) };
        assert!(journals(FetchRoute::Read, "~/.dmux/state/x.json", &bad, fast));
        assert!(journals(FetchRoute::Save, "~/.dmux/state/x.json", &ok, fast));
    }

    #[test]
    fn progress_is_kept_by_host_and_path_until_the_save_ends() {
        assert_eq!(fetch_progress("h-progress", "/p"), None);
        progress_set("h-progress", "/p", 10, Some(100));
        assert_eq!(fetch_progress("h-progress", "/p"), Some(FetchProgress { bytes: 10, total: Some(100) }));
        assert_eq!(fetch_progress("h-progress", "/q"), None);
        progress_end("h-progress", "/p");
        assert_eq!(fetch_progress("h-progress", "/p"), None);
    }
}
