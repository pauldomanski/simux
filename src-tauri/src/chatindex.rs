//! The chat index lease: one writer at a time, and a token that fences it.
//!
//! WHY THIS IS IN THE CORE AND NOT IN THE WEBVIEW. Two DMUX windows are two
//! WebViews over one `chat/index.json`, and the write is three acts: read the
//! file, merge it with what this window holds, publish the union. All three
//! have to be one critical section or the second window's thread is buried by
//! the first window's older read. The webview's answer to that was a lock FILE
//! beside the index, taken with the fs plugin's exclusive create and given up
//! by rename. The fourth review measured what that cannot do:
//!
//!  * A LIVE holder that pauses longer than the staleness threshold loses the
//!    lock to a contender and never learns. It resumes, renames its own older
//!    merge over the index, and the contender's thread is gone. The reviewer's
//!    probe held a writer past the threshold without terminating it and the
//!    file ended with two of three threads.
//!  * Releasing compared no owner, so a straggler's `finally` could rename the
//!    lock a NEWER holder was holding.
//!  * Checking ownership in JavaScript and then renaming leaves the same gap
//!    one line lower down: nothing in the plugin's surface can compare and
//!    rename as one act.
//!
//! So the lease lives here, where a `Mutex` really is one critical section,
//! and the publish is fenced: [`ChatIndexLeases::publish`] compares the
//! caller's token against the current holder AND writes the sibling temporary
//! file AND renames it over the index without ever letting the map go. A
//! writer that lost its lease publishes nothing and is told `lost`; the
//! webview reruns its read, its merge and its publish under a fresh lease,
//! which is why losing a lease costs a retry and never a thread.
//!
//! THE TWO GUARANTEES, and everything here exists for one of them:
//!
//!  1. A LIVE HOLDER CAN NEVER PUBLISH AFTER LOSING THE LEASE. The fence, and
//!     the fact that it is inside the same lock as the rename.
//!  2. A DEAD HOLDER NEVER BLOCKS FOREVER. A window's leases are released the
//!     moment the runtime says that window was destroyed
//!     ([`release_window`], wired to `WindowEvent::Destroyed` in `main.rs`),
//!     and, for a holder that is neither alive nor destroyed (a webview
//!     reloaded out from under its own `finally`), a contender may reclaim a
//!     lease older than [`LEASE_RECLAIM`]. Sixty seconds rather than the old
//!     five, because guarantee 1 means a reclaim can no longer cost anybody a
//!     write: the reclaimed holder's publish answers `lost` and it merges
//!     again.
//!
//! WHAT IS NOT HERE. The merge rule is not here. `src/lib/persistence/
//! chatIndexMerge.ts` is the one merge rule in DMUX and stays the one merge
//! rule; this module never looks inside the bytes it publishes.

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{Manager, Runtime, State, Window};

/// How long a lease may go unreleased before a contender may take it.
///
/// Long on purpose. The old file lock had to be stealable at five seconds
/// because a dead window's lock file is indistinguishable from a live one's,
/// so the threshold doubled as the death test and had to be short enough that
/// a person did not sit and wait for it. Here death has its own answer, the
/// destroyed-window release, so this threshold answers only the case nothing
/// else covers: a webview that reloaded or wedged with a lease in hand. A
/// minute is far longer than any honest publish and short enough that a wedged
/// window costs one stall rather than the rest of the session.
pub const LEASE_RECLAIM: Duration = Duration::from_secs(60);

/// Who holds one index's lease.
#[derive(Debug, Clone)]
struct Holder {
    /// The fence. Only this exact string may publish.
    token: String,
    /// The webview module instance that asked, as it named itself. Reported
    /// back to a contender so a busy answer can say who is writing.
    writer: String,
    /// The native window label the request arrived from, which is what a
    /// destroy releases by. The webview cannot get this wrong because it never
    /// supplies it.
    window: String,
    taken: Instant,
}

/// Every chat index lease this process is holding, by index path.
#[derive(Default)]
pub struct ChatIndexLeases {
    held: Mutex<HashMap<PathBuf, Holder>>,
    minted: AtomicU64,
}

/// The Tauri state wrapper, the same shape `PtyState` and `SeatTurnState` use.
pub struct ChatIndexState(pub Arc<ChatIndexLeases>);

/// What an acquire came to. `busy` carries the holder's age so the webview can
/// say something true while it waits.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum LeaseAnswer {
    Granted {
        token: String,
    },
    Busy {
        owner: String,
        #[serde(rename = "heldMs")]
        held_ms: u64,
    },
}

/// What a publish came to. `lost` is not an error: it is the fence doing its
/// work, and the webview's answer to it is to merge again.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum PublishAnswer {
    Ok,
    Lost,
}

impl ChatIndexLeases {
    pub fn new() -> Self {
        Self::default()
    }

    /// A token no other lease of this process has carried. Uniqueness is all
    /// that is asked of it: both windows are the same application, so this
    /// fence keeps two honest writers apart rather than an attacker out.
    fn mint(&self) -> String {
        let n = self.minted.fetch_add(1, Ordering::Relaxed);
        let epoch = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        format!("{epoch:x}-{n:x}")
    }

    fn acquire_at(&self, path: &Path, writer: &str, window: &str, now: Instant) -> LeaseAnswer {
        let mut held = self.held.lock().unwrap();
        if let Some(current) = held.get(path) {
            let age = now.saturating_duration_since(current.taken);
            /* A LEASE OF ITS OWN IS A WRITER'S TO TAKE BACK, AT ONCE. One
             * writer runs its index writes on one chain, so a lease of its own
             * still standing is one whose release did not land, never a write
             * of its own still running; making it wait would make a window
             * wait on itself for the whole reclaim threshold. Handing it a
             * FRESH token is safe for the same reason every reclaim is: the
             * old token is fenced out of the publish. */
            if age < LEASE_RECLAIM && current.writer != writer {
                return LeaseAnswer::Busy {
                    owner: current.writer.clone(),
                    held_ms: age.as_millis() as u64,
                };
            }
            /* PAST THE THRESHOLD THE CONTENDER WINS, and the old holder keeps
             * its now-worthless token. It is safe because it is fenced: its
             * publish will find this new token in the map and answer `lost`. */
        }
        let token = self.mint();
        held.insert(
            path.to_path_buf(),
            Holder {
                token: token.clone(),
                writer: writer.to_string(),
                window: window.to_string(),
                taken: now,
            },
        );
        LeaseAnswer::Granted { token }
    }

    /// Take the lease on one index, or say who has it and for how long.
    pub fn acquire(&self, path: &Path, writer: &str, window: &str) -> LeaseAnswer {
        self.acquire_at(path, writer, window, Instant::now())
    }

    /// Let go, and only if this token is the one holding. A straggler's
    /// release is a no-op rather than a newer holder's lease thrown away,
    /// which is the ownership hole the renamed lock file had.
    pub fn release(&self, path: &Path, token: &str) -> bool {
        let mut held = self.held.lock().unwrap();
        match held.get(path) {
            Some(current) if current.token == token => {
                held.remove(path);
                true
            }
            _ => false,
        }
    }

    /// PUBLISH, FENCED. The token check, the temporary file and the rename are
    /// one critical section: nothing can move the lease between the check and
    /// the rename, because the check and the rename hold the same lock.
    pub fn publish(&self, path: &Path, token: &str, bytes: &str) -> Result<PublishAnswer, String> {
        let held = self.held.lock().unwrap();
        match held.get(path) {
            Some(current) if current.token == token => {
                write_atomic(path, bytes, token)?;
                Ok(PublishAnswer::Ok)
            }
            _ => Ok(PublishAnswer::Lost),
        }
    }

    /// Release everything one native window was holding. Called when the
    /// runtime says that window was destroyed, which is the only moment DMUX
    /// can be certain its JavaScript will never resume. Answers how many
    /// leases went, for the audit line.
    pub fn release_window(&self, window: &str) -> usize {
        let mut held = self.held.lock().unwrap();
        let before = held.len();
        held.retain(|_, holder| holder.window != window);
        before - held.len()
    }

    /// Who holds this index's lease, for a test or a probe. Never a decision:
    /// a caller that acted on this answer would be racing the very lock it
    /// just let go of.
    #[cfg(test)]
    fn holder_of(&self, path: &Path) -> Option<(String, String)> {
        let held = self.held.lock().unwrap();
        held.get(path)
            .map(|h| (h.token.clone(), h.window.clone()))
    }
}

/// Build the index beside itself and move it over, the same discipline
/// `persist.ts` keeps for `estate.json`: an interrupted publish costs the
/// change and never the file. The temporary file is named after the token, so
/// two writers can never build in one sibling.
fn write_atomic(path: &Path, bytes: &str, token: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("The chat index has no directory: {}", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("DMUX could not make the chat directory {}: {e}", parent.display()))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("The chat index has no name: {}", path.display()))?;
    let tmp = parent.join(format!("{name}.{token}.tmp"));
    fs::write(&tmp, bytes)
        .map_err(|e| format!("DMUX could not write {}: {e}", tmp.display()))?;
    if let Err(e) = fs::rename(&tmp, path) {
        // The sibling is this writer's alone, so removing it is safe and
        // leaves no stray behind for a failed publish.
        let _ = fs::remove_file(&tmp);
        return Err(format!("DMUX could not publish {}: {e}", path.display()));
    }
    Ok(())
}

/// The one path shape this module will touch.
///
/// The commands take a path because `src/lib/persistence/projectFiles.ts` is
/// the one place that knows the tree's shape and this module is not going to
/// become a second one. What it will not do is take that path on trust: an
/// index path is under DMUX's own support folder, is a project's `chat`
/// directory, is named `index.json`, and contains no parent step. Anything
/// else is refused with a sentence rather than written.
fn guarded_index_path<R: Runtime>(window: &Window<R>, path: &str) -> Result<PathBuf, String> {
    let home = window
        .app_handle()
        .path()
        .home_dir()
        .map_err(|e| format!("DMUX could not find the home directory: {e}"))?;
    // The same spelling projectFiles.ts builds and the capability file grants.
    // It is the app's documented location, not this module's guess.
    let root = home
        .join("Library")
        .join("Application Support")
        .join("DMUX")
        .join("projects");
    let file = PathBuf::from(path);
    if file.components().any(|c| c == Component::ParentDir) {
        return Err(format!("Not a chat index path: {path}"));
    }
    if !file.starts_with(&root) || !file.ends_with(Path::new("chat").join("index.json")) {
        return Err(format!("Not a chat index path: {path}"));
    }
    Ok(file)
}

/// Take the lease on one project's chat index.
#[tauri::command(async)]
pub fn chat_index_lease_acquire(
    window: Window,
    state: State<'_, ChatIndexState>,
    path: String,
    owner: String,
) -> Result<LeaseAnswer, String> {
    let file = guarded_index_path(&window, &path)?;
    Ok(state.0.acquire(&file, &owner, window.label()))
}

/// Let go of a lease, by the token that holds it.
#[tauri::command(async)]
pub fn chat_index_lease_release(
    window: Window,
    state: State<'_, ChatIndexState>,
    path: String,
    token: String,
) -> Result<bool, String> {
    let file = guarded_index_path(&window, &path)?;
    Ok(state.0.release(&file, &token))
}

/// Publish an index, if and only if this token still holds the lease.
#[tauri::command(async)]
pub fn chat_index_publish(
    window: Window,
    state: State<'_, ChatIndexState>,
    path: String,
    token: String,
    bytes: String,
) -> Result<PublishAnswer, String> {
    let file = guarded_index_path(&window, &path)?;
    state.0.publish(&file, &token, &bytes)
}

/// A destroyed window holds nothing. Wired to `WindowEvent::Destroyed` in
/// `main.rs`, and the reason a contender never waits out a lease belonging to
/// a window that is gone.
pub fn release_window<R: Runtime>(window: &Window<R>) {
    if let Some(state) = window.app_handle().try_state::<ChatIndexState>() {
        state.0.release_window(window.label());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A GUARD, NOT A PATH. Steward, 2026-09-06: 2,068 of these sat in /tmp on
    /// the server from green runs. It derefs to the index file the test wants
    /// and removes the whole directory when dropped, on pass or on panic.
    struct Scratch {
        root: PathBuf,
        at: PathBuf,
    }
    impl std::ops::Deref for Scratch {
        type Target = Path;
        fn deref(&self) -> &Path { &self.at }
    }
    impl AsRef<Path> for Scratch {
        fn as_ref(&self) -> &Path { &self.at }
    }
    impl Drop for Scratch {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.root); }
    }

    fn scratch(name: &str) -> Scratch {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("dmux-chatindex-{name}-{n}"));
        fs::create_dir_all(&root).unwrap();
        let at = root.join("index.json");
        Scratch { root, at }
    }

    fn token_of(answer: &LeaseAnswer) -> String {
        match answer {
            LeaseAnswer::Granted { token } => token.clone(),
            other => panic!("expected a granted lease, got {other:?}"),
        }
    }

    #[test]
    fn one_writer_at_a_time_and_the_contender_is_told_who() {
        let leases = ChatIndexLeases::new();
        let path = scratch("busy");
        let first = leases.acquire(&path, "writer-a", "main");
        assert!(matches!(first, LeaseAnswer::Granted { .. }));
        match leases.acquire(&path, "writer-b", "chat-p1") {
            LeaseAnswer::Busy { owner, .. } => assert_eq!(owner, "writer-a"),
            other => panic!("a held lease was granted twice: {other:?}"),
        }
    }

    #[test]
    fn a_stale_token_cannot_publish() {
        let leases = ChatIndexLeases::new();
        let path = scratch("fence");
        let stale = token_of(&leases.acquire(&path, "writer-a", "main"));

        // The contender takes the lease over, exactly as it may once the old
        // holder has been silent past the threshold.
        let fresh = token_of(&leases.acquire_at(
            &path,
            "writer-b",
            "chat-p1",
            Instant::now() + LEASE_RECLAIM + Duration::from_millis(1),
        ));
        assert_ne!(stale, fresh);

        assert_eq!(
            leases.publish(&path, &fresh, "{\"threads\":[\"b\"]}").unwrap(),
            PublishAnswer::Ok,
        );
        // AND THE OLD HOLDER, WHICH IS STILL ALIVE, PUBLISHES NOTHING.
        assert_eq!(
            leases.publish(&path, &stale, "{\"threads\":[\"a\"]}").unwrap(),
            PublishAnswer::Lost,
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"threads\":[\"b\"]}");
        // And the losing publish left no sibling behind.
        let dir = path.parent().unwrap();
        let strays: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert_eq!(strays, Vec::<String>::new());
    }

    #[test]
    fn a_writer_takes_back_a_lease_of_its_own_at_once() {
        let leases = ChatIndexLeases::new();
        let path = scratch("self");
        let stranded = token_of(&leases.acquire(&path, "writer-a", "main"));
        // Its release never reached the core. Its next write must not wait out
        // the reclaim threshold on a lease it is holding itself.
        let again = token_of(&leases.acquire(&path, "writer-a", "main"));
        assert_ne!(stranded, again);
        // And the stranded token is still fenced out.
        assert_eq!(
            leases.publish(&path, &stranded, "{}").unwrap(),
            PublishAnswer::Lost,
        );
        assert_eq!(leases.publish(&path, &again, "{}").unwrap(), PublishAnswer::Ok);
    }

    #[test]
    fn a_lease_is_not_reclaimed_before_the_threshold() {
        let leases = ChatIndexLeases::new();
        let path = scratch("threshold");
        let held = token_of(&leases.acquire(&path, "writer-a", "main"));
        let answer = leases.acquire_at(
            &path,
            "writer-b",
            "chat-p1",
            Instant::now() + LEASE_RECLAIM - Duration::from_millis(500),
        );
        assert!(matches!(answer, LeaseAnswer::Busy { .. }), "{answer:?}");
        assert_eq!(
            leases.publish(&path, &held, "{}").unwrap(),
            PublishAnswer::Ok,
        );
    }

    #[test]
    fn a_straggler_release_cannot_take_a_newer_lease() {
        let leases = ChatIndexLeases::new();
        let path = scratch("release");
        let stale = token_of(&leases.acquire(&path, "writer-a", "main"));
        let fresh = token_of(&leases.acquire_at(
            &path,
            "writer-b",
            "chat-p1",
            Instant::now() + LEASE_RECLAIM + Duration::from_millis(1),
        ));

        assert!(!leases.release(&path, &stale), "the straggler released a lease it did not hold");
        assert_eq!(leases.holder_of(&path).map(|h| h.0), Some(fresh.clone()));
        assert!(leases.release(&path, &fresh));
        assert_eq!(leases.holder_of(&path), None);
    }

    #[test]
    fn a_destroyed_window_holds_nothing() {
        let leases = ChatIndexLeases::new();
        let one = scratch("gone-one");
        let two = scratch("gone-two");
        let kept = scratch("kept");
        leases.acquire(&one, "writer-a", "chat-p1");
        leases.acquire(&two, "writer-a", "chat-p1");
        leases.acquire(&kept, "writer-b", "main");

        assert_eq!(leases.release_window("chat-p1"), 2);
        assert_eq!(leases.holder_of(&one), None);
        assert_eq!(leases.holder_of(&two), None);
        assert_eq!(leases.holder_of(&kept).map(|h| h.1), Some("main".to_string()));

        // And the next contender takes them at once, with no threshold to wait out.
        assert!(matches!(
            leases.acquire(&one, "writer-b", "main"),
            LeaseAnswer::Granted { .. },
        ));
    }

    #[test]
    fn a_publish_replaces_the_index_and_leaves_no_sibling() {
        let leases = ChatIndexLeases::new();
        let path = scratch("atomic");
        fs::write(&path, "{\"threads\":[\"old\"]}").unwrap();
        let token = token_of(&leases.acquire(&path, "writer-a", "main"));
        assert_eq!(
            leases.publish(&path, &token, "{\"threads\":[\"new\"]}").unwrap(),
            PublishAnswer::Ok,
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"threads\":[\"new\"]}");
        let dir = path.parent().unwrap();
        let names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(names, vec!["index.json".to_string()]);
    }

    #[test]
    fn the_answers_carry_the_words_the_webview_reads() {
        // src/lib/persistence/chatFiles.ts reads these exact strings; change
        // them together or the webview stops believing the fence.
        let granted = serde_json::to_string(&LeaseAnswer::Granted {
            token: "t1".to_string(),
        })
        .unwrap();
        assert_eq!(granted, r#"{"status":"granted","token":"t1"}"#);
        let busy = serde_json::to_string(&LeaseAnswer::Busy {
            owner: "writer-a".to_string(),
            held_ms: 42,
        })
        .unwrap();
        assert_eq!(busy, r#"{"status":"busy","owner":"writer-a","heldMs":42}"#);
        assert_eq!(
            serde_json::to_string(&PublishAnswer::Ok).unwrap(),
            r#"{"status":"ok"}"#,
        );
        assert_eq!(
            serde_json::to_string(&PublishAnswer::Lost).unwrap(),
            r#"{"status":"lost"}"#,
        );
    }
}
