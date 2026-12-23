//! PTY commands and the event fan-out.
//!
//! Thin by design: every function here either forwards an argument to
//! `dmux_pty` or forwards an event to the webview.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::Instant;

use dmux_pty::{
    flush_delay, DataFanout, PtyError, PtyEvent, PtyManager, Runtime, SpawnOptions,
    Spawned, Status, Transport, ViewOwner,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// Channel names the frontend listens on. `src/lib/pty.ts` holds the same two
/// strings; change them together or the terminal goes silent.
pub const EVENT_DATA: &str = "dmux://pty-data";
pub const EVENT_EXIT: &str = "dmux://pty-exit";

pub struct PtyState(pub Arc<PtyManager>);

/// ONE MESSAGE, EVERY PANE THAT SPOKE IN IT. `src/lib/pty.ts` walks `chunks`
/// and hands each entry to that PTY's own subscribers, so the shape of this
/// struct is the wire between the two languages; change it in one and the
/// terminal goes silent with no error anywhere. `dmux_pty::DataChunk` carries
/// the entries and owns the rule that a pane's bytes keep their read order.
#[derive(Clone, Serialize)]
struct DataPayload {
    chunks: Vec<dmux_pty::DataChunk>,
}

#[derive(Clone, Serialize)]
struct ExitPayload {
    id: String,
    code: Option<i32>,
}

/// The failure modes the UI has to tell apart. `commandMissing` is the one the
/// README pins copy for: an ink-on-sand notice naming the missing binary and
/// how to supply it, never an empty terminal.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SpawnFailure {
    CommandMissing { program: String, message: String },
    CwdMissing { path: String, message: String },
    Failed { message: String },
}

impl From<PtyError> for SpawnFailure {
    fn from(e: PtyError) -> Self {
        let message = e.to_string();
        match e {
            PtyError::CommandMissing { program, .. } => {
                SpawnFailure::CommandMissing { program, message }
            }
            PtyError::CwdMissing(path) => SpawnFailure::CwdMissing {
                path: path.to_string_lossy().into_owned(),
                message,
            },
            _ => SpawnFailure::Failed { message },
        }
    }
}

/// WHETHER THE WEBVIEW CAN BE SEEN, as the webview itself reports it.
///
/// A process global rather than managed state, and deliberately: there is one
/// webview, one fan-out thread, and no second copy of this answer for the two
/// to disagree about. macOS never tells the Tauri side that a window went
/// behind a locked screen or another app, so there is no window event to read
/// it off; WebKit tells the PAGE, which reports it through `pty_visibility`.
/// Starting at `true` is the safe end of the bet: an app whose page never
/// reports simply keeps the frame cadence it always had.
static WEBVIEW_VISIBLE: AtomicBool = AtomicBool::new(true);

/// Pass the page's visibility state to its PTY event fanout.
#[tauri::command]
pub fn pty_visibility(visible: bool) {
    WEBVIEW_VISIBLE.store(visible, Ordering::Relaxed);
    dmux_pty::wire_gate::set_window_visible(visible);
}

#[tauri::command]
pub fn wire_front_lane(host: Option<String>, lane: Option<String>) {
    dmux_pty::wire_gate::set_front_lane(host.as_deref(), lane.as_deref());
}

/// Sends whatever has gathered and answers whether the window is still there.
/// An empty batch sends nothing at all: the whole point is that a quiet app
/// makes no calls, and an empty message is still a call.
fn flush(app: &AppHandle, batch: &mut DataFanout) -> bool {
    if batch.is_empty() {
        return true;
    }
    app.emit(EVENT_DATA, DataPayload { chunks: batch.take() }).is_ok()
}

/// Batch PTY output before delivering it to the webview.
pub fn forward_events(app: AppHandle, events: Receiver<PtyEvent>) {
    std::thread::Builder::new()
        .name("dmux-pty-fanout".to_string())
        .spawn(move || {
            let mut batch = DataFanout::new();
            // Some exactly while the batch has something in it. The two are one
            // fact and the loop keeps them that way: every push that finds no
            // deadline arms one, and every flush clears it.
            let mut due: Option<Instant> = None;
            loop {
                let event = match due {
                    None => match events.recv() {
                        Ok(event) => Some(event),
                        // Every PTY is gone and so is the point of this thread.
                        Err(_) => break,
                    },
                    Some(at) => {
                        let wait = at.saturating_duration_since(Instant::now());
                        match events.recv_timeout(wait) {
                            Ok(event) => Some(event),
                            Err(RecvTimeoutError::Timeout) => None,
                            Err(RecvTimeoutError::Disconnected) => {
                                // The last bytes read still belong to a pane.
                                flush(&app, &mut batch);
                                break;
                            }
                        }
                    }
                };
                match event {
                    Some(PtyEvent::Data { id, chunk }) => {
                        batch.push(id, chunk);
                        if due.is_none() {
                            let wait = flush_delay(WEBVIEW_VISIBLE.load(Ordering::Relaxed));
                            due = Some(Instant::now() + wait);
                        }
                        if batch.full() {
                            if !flush(&app, &mut batch) {
                                break;
                            }
                            due = None;
                        }
                    }
                    Some(PtyEvent::Exit { id, code }) => {
                        if !flush(&app, &mut batch) {
                            break;
                        }
                        due = None;
                        if app.emit(EVENT_EXIT, ExitPayload { id, code }).is_err() {
                            // The window is gone; so is the point of this thread.
                            break;
                        }
                    }
                    None => {
                        if !flush(&app, &mut batch) {
                            break;
                        }
                        due = None;
                    }
                }
            }
        })
        .expect("failed to start the pty fan-out thread");
}

// Spawn and ordered write enqueue stay synchronous. Waiting for a PTY writer is
// moved to Tauri's blocking pool below, so neither Wry nor a Tokio core worker
// sits inside recv_timeout.

#[tauri::command]
pub fn pty_spawn(
    state: State<'_, PtyState>,
    workspace: String,
    cwd: String,
    runtime: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
    // An empty launch line attaches to the selected tmux session.
    launch: Option<String>,

    host: String,

    transport: Option<String>,
    // A terminal without a lane names its process target explicitly.
    terminal_target: Option<String>,
    // A short lived lane viewer starts without a size vote.
    ignore_size: Option<bool>,

    // WHO ASKED, for a lane view: the pane id and this page load's own id. With
    // the window's label they let the core end the child a re-attach or a page
    // reload leaves behind, so a view never owns two mosh clients.
    pane_id: Option<String>,
    page_id: Option<String>,
    window: tauri::Window,
) -> Result<Spawned, SpawnFailure> {
    let transport = transport.as_deref().and_then(Transport::parse);
    if let Some(sentence) = dmux_pty::press_wall::pty_target_refusal(terminal_target.as_deref()) { return Err(SpawnFailure::Failed { message: sentence.to_string() }); }
    if terminal_target.as_deref() == Some("desk") {
        return Err(SpawnFailure::Failed { message: "This desk session is unavailable in SIMUX.".into() });
    }
    let mut opts = match terminal_target.as_deref() {
        Some("mac") => SpawnOptions::local_shell(cwd),
        Some("estate") => SpawnOptions::remote_shell(cwd, host, transport),
        _ => SpawnOptions::seat_via(workspace, cwd, host, transport, launch),
    };
    if ignore_size.unwrap_or(false) {
        opts = opts.ignoring_size();
    }
    // Only a lane view is owned this way; a shell on the Mac or the server is not.
    if !matches!(terminal_target.as_deref(), Some("mac") | Some("estate")) {
        opts = opts.owned_by(view_owner(window.label(), pane_id, page_id));
    }
    opts.runtime = runtime.as_deref().map(Runtime::parse).unwrap_or_default();
    if let Some(c) = cols {
        opts.cols = c;
    }
    if let Some(r) = rows {
        opts.rows = r;
    }
    state.0.spawn(opts).map_err(SpawnFailure::from)
}

/// The owner a lane view spawn declares, or `None` when the page did not say
/// who it is (an older page, a harness): then nothing is superseded.
fn view_owner(window: &str, pane: Option<String>, page: Option<String>) -> Option<ViewOwner> {
    let pane = pane.filter(|v| !v.trim().is_empty())?;
    let page = page.filter(|v| !v.trim().is_empty())?;
    Some(ViewOwner { pane, window: window.to_string(), page })
}

#[tauri::command]
pub fn pty_write(state: State<'_, PtyState>, id: String, data: String) -> Result<String, String> {
    state
        .0
        .enqueue_write(&id, &data)
        .map(|ticket| ticket.to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_write_bytes(
    state: State<'_, PtyState>,
    id: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    state
        .0
        .enqueue_write_bytes(&id, &bytes)
        .map(|ticket| ticket.to_string())
        .map_err(|e| e.to_string())
}

/** Waits only after the synchronous command above has fixed byte order. */
#[tauri::command]
pub async fn pty_write_answer(
    state: State<'_, PtyState>,
    ticket: String,
) -> Result<(), String> {
    let ticket = ticket
        .parse::<u64>()
        .map_err(|_| format!("invalid pty write ticket {ticket}"))?;
    let manager = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || manager.wait_write(ticket))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, PtyState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.0.resize(&id, cols, rows).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(state: State<'_, PtyState>, id: String) -> Result<(), String> {
    state.0.kill(&id).map_err(|e| e.to_string())
}

/// `offline` for an id we do not have, which is what no session means.
#[tauri::command]
pub fn pty_status(state: State<'_, PtyState>, id: String) -> Status {
    state.0.status(&id)
}

#[derive(Serialize)]
pub struct ProcessIdentity {
    app: u32,
    pane: Option<u32>,
}

#[tauri::command]
pub fn pty_process_identity(state: State<'_, PtyState>, id: String) -> ProcessIdentity {
    ProcessIdentity {
        app: std::process::id(),
        pane: state.0.pid(&id),
    }
}

/// Every live PTY's status in one round trip, for the status watcher.
#[tauri::command]
pub fn pty_statuses(state: State<'_, PtyState>) -> BTreeMap<String, Status> {
    state.0.statuses()
}
