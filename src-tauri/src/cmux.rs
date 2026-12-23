//! CMUX interrogation commands, control mode, read only.
//!
//! Both of these shell out and can therefore wait on a deadline, so both are
//! marked `async` to keep them off the main thread. Neither invents an answer:
//! a version DMUX could not read is `null`, and a workspace list it could not
//! parse says so in its own variant.

use dmux_pty::WorkspaceListing;
use tauri::{AppHandle, Emitter, Manager};

#[tauri::command(async)]
pub fn cmux_version() -> Option<String> {
    dmux_pty::cmux_version()
}

/// List sessions in the selected host's tmux server.
#[tauri::command]
pub async fn cmux_sessions_on(host: String) -> WorkspaceListing {
    off_the_workers(
        move || dmux_pty::list_workspaces_on(&host),
        || WorkspaceListing::Unparseable {
            probed: vec![],
            detail: "the session listing stopped before it answered".into(),
        },
    )
    .await
}

async fn off_the_workers<T: Send + 'static>(
    read: impl FnOnce() -> T + Send + 'static,
    lost: impl FnOnce() -> T,
) -> T {
    match tauri::async_runtime::spawn_blocking(read).await {
        Ok(answer) => answer,
        Err(_) => lost(),
    }
}

/// Does ONE named session exist on ONE host? The point probe, read only.
///
/// The prover of record for a reachable host whose tmux server is down, which
/// `cmux_sessions_on` can only report as unparseable; see
/// `dmux_pty::lane_status`. It runs the same `lane-lifecycle.py` the create and
/// destroy commands run, on its `status` verb, which declares nothing and kills
/// nothing.
#[tauri::command(async)]
pub fn lane_status(host: String, name: String) -> dmux_pty::LaneLifecycle {
    dmux_pty::lane_status(&host, &name)
}

#[tauri::command(async)]
pub fn resolve_lane(host: String, name: String) -> dmux_pty::LaneLifecycle {
    dmux_pty::resolve_lane(&host, &name)
}

/// Read usage for accounts recognized by the selected host runtime.
#[tauri::command]
pub async fn seat_usage(
    host: String,
    lane: String,
    family: Option<String>,
    homes_only: Option<bool>,
) -> dmux_pty::SeatUsage {
    off_the_workers(
        move || {
        if homes_only.unwrap_or(false) {
            return dmux_pty::seat_homes(&host);
        }
        dmux_pty::seat_usage(
            &host,
            &lane,
            family.as_deref().unwrap_or("claude"),
        )
    },
        || dmux_pty::SeatUsage::Unavailable { detail: "the usage read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub fn design_binding_get() -> Result<(), &'static str> {
    Err("The shared design registry is unavailable in SIMUX.")
}

#[tauri::command]
pub fn design_binding_set() -> Result<(), &'static str> {
    Err("The shared design registry is unavailable in SIMUX.")
}

#[tauri::command]
pub async fn lane_intel(host: String, lane: String, detail: Option<String>) -> dmux_pty::LaneIntel {
    off_the_workers(
        move || dmux_pty::lane_intel_detail(&host, &lane, detail.as_deref()),
        || dmux_pty::LaneIntel::Unavailable { detail: "the lane read stopped before it answered".into() },
    )
    .await
}

/// What size the lane's shared tmux window really stands at, and who is
/// attached to it. Read only, one ssh, the size acknowledgement FW1's trust
/// gate reads: the renderer resizes optimistically and this answers whether
/// tmux adopted it. A session that is gone is a named absence, never an error.
/// See `dmux_pty::lane_geometry`.
#[tauri::command(async)]
pub fn lane_geometry(host: String, lane: String) -> dmux_pty::LaneGeometry {
    dmux_pty::lane_geometry(&host, &lane)
}

/// WHERE THE LANE'S PANE IS STANDING RIGHT NOW, so a relative path clicked in
/// its terminal resolves against the folder it was printed in. Read only, one
/// ssh, asked at the press. A session that is gone is a named absence, never an
/// error, and the caller falls back to the folder the seat declares.
/// See `dmux_pty::lane_folder`.
#[tauri::command(async)]
pub fn lane_folder(host: String, lane: String) -> dmux_pty::LaneFolder {
    dmux_pty::lane_folder(&host, &lane)
}

/// Request size ownership of the current lane's window.
#[tauri::command(async)]
pub fn lane_reclaim_size(host: String, lane: String, cols: u16, rows: u16) -> dmux_pty::LaneReclaim {
    dmux_pty::lane_reclaim_size(&host, &lane, cols, rows)
}

/// Release a size claim that this app previously placed on a window.
#[tauri::command(async)]
pub fn lane_release_window(
    host: String,
    lane: String,
    window: String,
    pin: String,
) -> dmux_pty::LaneRelease {
    dmux_pty::lane_release_window(&host, &lane, &window, &pin)
}

/// Read the processes running in one tmux pane.
#[tauri::command(async)]
pub fn lane_pane_processes(host: String, lane: String, patience_ms: Option<u64>) -> dmux_pty::PaneProcesses {
    dmux_pty::lane_pane_processes_patient(&host, &lane, patience_ms.map(std::time::Duration::from_millis))
}


#[tauri::command]
pub fn rename_lane_front() -> Result<(), &'static str> {
    Err("Shared lane renaming is unavailable in SIMUX.")
}

#[tauri::command(async)]
pub fn open_media_door_forward(host: String) -> dmux_pty::mediadoor::MediaForward {
    dmux_pty::mediadoor::open_media_forward(&host)
}

/// Take the media door forward down again.
///
/// Answering `false` is not an error worth surfacing: the forward may already be
/// gone with its master, which is the ordinary case when the tunnel drops. What
/// matters is that the renderer publishes `null` either way.
#[tauri::command(async)]
pub fn cancel_media_door_forward(host: String, port: u16) -> bool {
    dmux_pty::mediadoor::cancel_media_forward(&host, port)
}


/// What a project's host has written lately, for the chooser's recents tile.
///
/// `dir` is the project's path ON THAT HOST. The listing is the lane host's
/// because that is where agents deliver; see `dmux_pty::recent_files`.
#[tauri::command(async)]
pub fn recent_files(host: String, dir: String, limit: Option<u32>) -> dmux_pty::RecentFiles {
    dmux_pty::recent_files(&host, &dir, limit.unwrap_or(24))
}

/// Fetch usage for a supported time window from the selected host.
#[tauri::command(async)]
pub fn usage_dashboard(host: String, window: String) -> dmux_pty::UsageDashboard {
    dmux_pty::usage_dashboard(&host, &window)
}

/// Read the questions ledger on the chosen host.
#[tauri::command(async)]
pub fn questions_ledger(host: String) -> dmux_pty::QuestionsLedger {
    dmux_pty::questions_ledger(&host)
}

/// Locate the app's local document cache.
pub fn doc_cache_root(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("doccache"))
}

#[tauri::command]
pub async fn read_doc(app: AppHandle, host: String, path: String) -> dmux_pty::RemoteDoc {
    off_the_workers(
        move || {

        let asked = std::time::Instant::now();
        let doc = dmux_pty::read_doc_cached(doc_cache_root(&app).as_deref(), &host, &path);
        let took = asked.elapsed();
        let outcome = dmux_pty::docfetch::read_outcome(&doc);
        if dmux_pty::docfetch::journals(dmux_pty::docfetch::FetchRoute::Read, &path, &outcome, took) {
            let line = dmux_pty::docfetch::doc_fetch_line(
                &crate::launchmeter::journal_now(),
                dmux_pty::docfetch::FetchRoute::Read,
                &path,
                &outcome,
                took,
                dmux_pty::docfetch::last_gate_wait(),
            );
            crate::launchmeter::journal_append(&app, &line);
        }
        doc
    },
        || dmux_pty::RemoteDoc::Unavailable { detail: "the read stopped before it answered".into() },
    )
    .await
}

/// One bounded range from the append only edge of a CLI session transcript.
///
/// The core proves the path is the named seat home's own session file and
/// enforces the byte ceiling. The webview supplies an offset so following a
/// live session never turns into pulling its whole history on every beat.
#[tauri::command]
pub async fn transcript_tail(
    app: AppHandle,
    host: String,
    home: String,
    path: String,
    from: Option<u64>,
    limit: u32,
    pad: Option<bool>,
) -> dmux_pty::RemoteTranscriptTail {
    off_the_workers(
        move || {
        /* `pad` is asked for by the lane chat follower alone: the request copies and the tool result pictures come back
         * as spaces of the same length, so the range is the same size and compresses to a quarter. */
        if pad == Some(true) {
            return dmux_pty::transcript_tail_padded(
                doc_cache_root(&app).as_deref(),
                &host,
                &home,
                &path,
                from,
                limit,
            );
        }
        dmux_pty::transcript_tail(
            doc_cache_root(&app).as_deref(),
            &host,
            &home,
            &path,
            from,
            limit,
        )
    },
        || dmux_pty::RemoteTranscriptTail::Unavailable { detail: "the transcript read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub async fn chat_proofs(app: AppHandle, host: String, lane: String, days: u32, most: u32) -> dmux_pty::RemoteChatProofs {
    off_the_workers(
        move || dmux_pty::chat_proofs(doc_cache_root(&app).as_deref(), &host, &lane, days, most),
        || dmux_pty::RemoteChatProofs::Unavailable { detail: "the records read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub fn queen_thread_read() -> Result<(), &'static str> {
    Err("The personal assistant thread is unavailable in SIMUX.")
}

#[tauri::command]
pub fn queen_thread_send() -> Result<(), &'static str> {
    Err("The personal assistant thread is unavailable in SIMUX.")
}

#[tauri::command]
pub fn queen_media_fetch() -> Result<(), &'static str> {
    Err("The personal assistant thread is unavailable in SIMUX.")
}

#[tauri::command]
pub fn lane_effort_set() -> Result<(), &'static str> {
    Err("The shared effort setting is unavailable in SIMUX.")
}

#[tauri::command]
pub async fn transcript_his_turns(
    app: AppHandle,
    host: String,
    home: String,
    paths: Vec<String>,
    from: u32,
    before: Option<u64>,
    bound: Option<u64>,
    want: u32,
    words: Option<bool>,
) -> dmux_pty::RemoteHisTurns {
    off_the_workers(
        move || {

        let root = doc_cache_root(&app);
        if words == Some(true) {
            dmux_pty::transcript_his_words(root.as_deref(), &host, &home, &paths, from, before, bound, want)
        } else {
            dmux_pty::transcript_his_turns(root.as_deref(), &host, &home, &paths, from, before, bound, want)
        }
    },
        || dmux_pty::RemoteHisTurns::Unavailable { detail: "the walk for his turns stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub async fn transcript_open(
    app: AppHandle,
    host: String,
    home: String,
    paths: Vec<String>,
    show: u32,
) -> dmux_pty::doccache::RemoteTranscriptOpen {
    off_the_workers(
        move || dmux_pty::doccache::transcript_open(doc_cache_root(&app).as_deref(), &host, &home, &paths, show),
        || dmux_pty::doccache::RemoteTranscriptOpen::Unavailable { detail: "the chat open stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub async fn codex_rollout_read(
    app: AppHandle,
    host: String,
    lane: String,
    path: Option<String>,
    find: bool,
    from: Option<u64>,
    before: Option<u64>,
    opened: bool,
) -> dmux_pty::doccache::RemoteCodexRead {
    off_the_workers(
        move || {
            let ask = dmux_pty::doccache::CodexAsk { lane, path, find, from, before, opened };
            dmux_pty::doccache::codex_rollout_read(doc_cache_root(&app).as_deref(), &host, &ask)
        },
        || dmux_pty::doccache::RemoteCodexRead::Unavailable { detail: "the chat read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub fn agy_record_read() -> Result<(), &'static str> {
    Err("The shared agent transcript bridge is unavailable in SIMUX.")
}

#[tauri::command]
pub async fn doc_stamp(app: AppHandle, host: String, path: String) -> dmux_pty::RemoteStamp {
    off_the_workers(
        move || {
        dmux_pty::doc_stamp(doc_cache_root(&app).as_deref(), &host, &path)
    },
        || dmux_pty::RemoteStamp::Unavailable { detail: "the stamp read stopped before it answered".into() },
    )
    .await
}

/// Prefetch document contents through the bounded read queue.
#[tauri::command]
pub async fn warm_docs(app: AppHandle, host: String, paths: Vec<String>) -> dmux_pty::DocWarm {
    off_the_workers(
        move || {
        dmux_pty::warm_docs(doc_cache_root(&app).as_deref(), &host, &paths)
    },
        || dmux_pty::DocWarm { accepted: vec![], skipped: 0 },
    )
    .await
}

#[tauri::command]
pub async fn answers_index(
    limit: Option<u32>, host: Option<String>, read_id: Option<String>,
    previous: Option<serde_json::Value>, read_context: Option<dmux_pty::AnswersReadContext>,
) -> dmux_pty::AnswersIndex {
    off_the_workers(
        move || {
        dmux_pty::answers_index_receipt_host(
            host.as_deref().unwrap_or(""),
            limit.unwrap_or(dmux_pty::ANSWERS_MAX),
            read_id.as_deref().unwrap_or(""), previous.as_ref(),
            read_context.as_ref(),
        )
    },
        || dmux_pty::AnswersIndex::Unavailable { detail: "the inbox listing stopped before it answered".into() },
    )
    .await
}

/// List one lane's inbox notes in modification order.
#[tauri::command]
pub async fn answers_lane_index(host: Option<String>, lane: String, limit: Option<u32>) -> dmux_pty::AnswersIndex {
    off_the_workers(
        move || {
        dmux_pty::answers_lane_index_host(
            host.as_deref().unwrap_or(""), &lane, limit.unwrap_or(dmux_pty::ANSWERS_LANE_MAX),
        )
    },
        || dmux_pty::AnswersIndex::Unavailable { detail: "the lane's read stopped before it answered".into() },
    )
    .await
}

/// Search one host's complete inbox and archive in one read-only call.
#[tauri::command]
pub async fn answers_search(host: String, query: String, limit: u32, media_only: bool) -> dmux_pty::AnswersSearch {
    off_the_workers(
        move || {
        dmux_pty::answers_search(&host, &query, limit, media_only)
    },
        || dmux_pty::AnswersSearch::Unavailable { detail: "the inbox search stopped before it answered".into() },
    )
    .await
}

/// The search index of one host's inbox and archive: every note changed
/// after `since` with its words, and how many notes the host holds.
#[tauri::command]
pub async fn answers_search_index(host: String, since: f64) -> dmux_pty::AnswersSearchIndex {
    off_the_workers(
        move || dmux_pty::answers_search_index(&host, since),
        || dmux_pty::AnswersSearchIndex::Unavailable { detail: "the search index read stopped before it answered".into() },
    )
    .await
}

/// Read the subagent ledger on the selected host.
#[tauri::command]
pub async fn subagents_index(host: String) -> dmux_pty::SubagentsIndex {
    off_the_workers(
        move || {
        dmux_pty::subagents_index_host(&host)
    },
        || dmux_pty::SubagentsIndex::Unavailable { detail: "the subagent read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub async fn attention_index(host: String) -> dmux_pty::AttentionIndex {
    off_the_workers(
        move || {
        dmux_pty::attention_index_host(&host)
    },
        || dmux_pty::AttentionIndex::Unavailable { detail: "the attention read stopped before it answered".into() },
    )
    .await
}

#[tauri::command]
pub fn lane_map() -> Result<(), &'static str> {
    Err("The shared lane map is unavailable in SIMUX.")
}

#[tauri::command]
pub fn operator_asks() -> Result<(), &'static str> {
    Err("The shared request list is unavailable in SIMUX.")
}

#[tauri::command]
pub fn dmux_agent_instance() -> bool {
    dmux_pty::agent_instance()
}

#[tauri::command]
pub fn dmux_press_copy() -> Option<Vec<String>> {
    dmux_pty::press_send_lanes()
}

#[tauri::command]
pub fn dmux_press_lane_names() -> Option<String> {
    dmux_pty::press_lane_names_path()
}

/// Add or remove a lane's archive marker.
#[tauri::command(async)]
pub fn lane_archive_mark(host: String, lane: String, archived: bool) -> dmux_pty::LaneArchiveMark {
    dmux_pty::lane_archive_mark(&host, &lane, archived)
}

#[tauri::command]
pub fn lane_start() -> Result<(), &'static str> {
    Err("The shared lane launcher is unavailable in SIMUX.")
}

#[tauri::command(async)]
pub fn answers_reply_write(
    host: String,
    lane: String,
    name: String,
    text: String,
) -> dmux_pty::AnswerReplyWrite {
    dmux_pty::answers_reply_write(&host, &lane, &name, &text)
}

/// Record the delivery status for a send.
#[tauri::command(async)]
pub fn send_record_write(
    host: String,
    lane: String,
    send_id: String,
    text: String,
    at_ms: u64,
) -> dmux_pty::AnswerReplyWrite {
    dmux_pty::send_record_write(&host, &lane, &send_id, &text, at_ms)
}

/// Mark a filed send record as typed, once the paste has shown in the lane's box. Rewrites the same file with
/// `"typed":true` added. See `dmux_pty::send_record_mark_typed`.
#[tauri::command(async)]
pub fn send_record_mark_typed(host: String, lane: String, send_id: String) -> dmux_pty::AnswerReplyWrite {
    dmux_pty::send_record_mark_typed(&host, &lane, &send_id)
}

#[tauri::command]
pub fn app_presence_write() -> Result<(), &'static str> {
    Err("The shared presence log is unavailable in SIMUX.")
}

#[tauri::command]
pub fn operator_ask_action() -> Result<(), &'static str> {
    Err("Updating shared requests is unavailable in SIMUX.")
}

/// Write the selected note's status after checking the instance and lane.
#[tauri::command(async)]
pub fn inbox_mark_write(
    host: String,
    lane: String,
    note: String,
    mark: dmux_pty::InboxMark,
    digest: String,
) -> dmux_pty::InboxMarkWrite {
    dmux_pty::inbox_mark_write(&host, &lane, &note, mark, &digest)
}

#[tauri::command]
pub fn failure_report_write() -> Result<(), &'static str> {
    Err("Publishing shared failure reports is unavailable in SIMUX.")
}

#[tauri::command]
pub fn anvil_belt_mark() -> Result<(), &'static str> {
    Err("The shared review script is unavailable in SIMUX.")
}

#[tauri::command]
pub fn anvil_belt_check() -> Result<(), &'static str> {
    Err("The shared review script is unavailable in SIMUX.")
}

#[tauri::command]
pub fn anvil_belt_file() -> Result<(), &'static str> {
    Err("The shared review script is unavailable in SIMUX.")
}

#[tauri::command]
pub fn lane_map_write() -> Result<(), &'static str> {
    Err("Publishing the shared lane map is unavailable in SIMUX.")
}

#[tauri::command]
pub fn project_requests_list() -> Result<(), &'static str> {
    Err("Project requests are unavailable in SIMUX.")
}

#[tauri::command]
pub fn project_request_read() -> Result<(), &'static str> {
    Err("Project requests are unavailable in SIMUX.")
}

#[tauri::command]
pub fn project_request_picture() -> Result<(), &'static str> {
    Err("Project request pictures are unavailable in SIMUX.")
}

#[tauri::command]
pub fn project_applied_write() -> Result<(), &'static str> {
    Err("Project request updates are unavailable in SIMUX.")
}

#[tauri::command]
pub fn lane_faces_write() -> Result<(), &'static str> {
    Err("Publishing shared lane faces is unavailable in SIMUX.")
}

#[tauri::command]
pub fn attach_set_write() -> Result<(), &'static str> {
    Err("Publishing shared session lists is unavailable in SIMUX.")
}

/// The event an upload's progress rides to the webview, and its payload:
/// the id the webview made for this one upload, the bytes taken so far and
/// the file's size. `src/lib/upload.ts` listens for it by that id.
pub const EVENT_UPLOAD_PROGRESS: &str = "dmux-upload-progress";

#[derive(Clone, serde::Serialize)]
struct UploadProgress {
    id: String,
    sent: u64,
    total: u64,
}

/// What an upload tells the webview as it moves: nothing without an id, which
/// is every caller from before progress existed, and otherwise at most five
/// events a second plus the last one at 100 percent (`UploadThrottle`).
fn upload_reporter(app: AppHandle, upload_id: Option<String>) -> impl Fn(u64, u64) {
    let throttle = dmux_pty::UploadThrottle::default();
    move |sent, total| {
        let Some(id) = upload_id.as_ref() else { return };
        if throttle.due(sent, total) {
            let _ = app.emit(EVENT_UPLOAD_PROGRESS, UploadProgress { id: id.clone(), sent, total });
        }
    }
}

/// Stream one local file to the lane host for the composer's attachments, and
/// answer with the REMOTE path a message may reference. See
/// `dmux_pty::upload_file` for every rail. With an `upload_id`, its progress
/// rides `EVENT_UPLOAD_PROGRESS` under that id.
#[tauri::command(async)]
pub fn upload_file(
    app: AppHandle,
    host: String,
    lane: String,
    path: String,
    upload_id: Option<String>,
) -> dmux_pty::Upload {
    let report = upload_reporter(app, upload_id);
    dmux_pty::upload_file_reporting(
        &host,
        &lane,
        std::path::Path::new(&path),
        &report,
    )
}

/// Stream one local file INTO a project's control workspace for the chat's
/// attach door, and answer with the workspace-relative path a chat reference
/// may name. See `dmux_pty::upload_workspace_file` for why the destination
/// makes this a second command. Progress rides the same event as a lane drop.
#[tauri::command(async)]
pub fn upload_workspace_file(
    app: AppHandle,
    host: String,
    workspace: String,
    path: String,
    upload_id: Option<String>,
) -> dmux_pty::Upload {
    let report = upload_reporter(app, upload_id);
    dmux_pty::upload_workspace_file_reporting(
        &host,
        &workspace,
        std::path::Path::new(&path),
        &report,
    )
}

#[tauri::command]
pub fn set_lane_model() -> Result<(), &'static str> {
    Err("Shared model switching is unavailable in SIMUX.")
}

#[tauri::command]
pub fn switch_lane_lab() -> Result<(), &'static str> {
    Err("Shared provider switching is unavailable in SIMUX.")
}

/// Check whether the Codex executable is available locally.
#[tauri::command]
pub fn codex_on_this_mac() -> bool {
    dmux_pty::codex_on_this_machine()
}

#[tauri::command]
pub fn codex_models() -> Result<(), &'static str> {
    Err("The shared model registry is unavailable in SIMUX.")
}

/// Check the configured host for a lane-specific Claude configuration directory.
#[tauri::command(async)]
pub fn probe_lane_config_dir(host: String, agent_id: String) -> dmux_pty::LaneConfigDir {
    dmux_pty::probe_lane_config_dir(&host, &agent_id)
}

#[tauri::command(async)]
pub fn preserve_lane_composer(host: String, agent_id: String) -> dmux_pty::ComposerPreserve {
    dmux_pty::preserve_lane_composer(&host, &agent_id)
}

/// Request creation through the selected host's installed runtime.
#[tauri::command(async)]
pub fn create_lane(
    host: String,
    name: String,
    token: String,
    seat: Option<String>,
    cwd: Option<String>,
    boot: Option<String>,
    model_pin: Option<String>,
    make_cwd: Option<bool>,
    display: Option<String>,
    glyph: Option<String>,
    project: Option<String>,
) -> dmux_pty::LaneLifecycle {
    // The face the far side writes for the lane, so DMUX's adopt sweep shows it
    // as it was asked for (`dmux_pty::LaneFaceAsk`). Absent is no flag at all.
    let face = dmux_pty::LaneFaceAsk {
        display: display.unwrap_or_default(),
        glyph: glyph.unwrap_or_default(),
        project: project.unwrap_or_default(),
    };
    dmux_pty::create_lane_with_face(
        &host,
        &name,
        &token,
        seat.as_deref().unwrap_or_default(),
        cwd.as_deref().unwrap_or_default(),
        boot.as_deref().unwrap_or_default(),
        model_pin.as_deref(),
        make_cwd.unwrap_or(false),
        &face,
    )
}

#[tauri::command]
pub fn create_lane_now() -> Result<(), &'static str> {
    Err("Creating a shared worker is unavailable in SIMUX.")
}

/// Ask a project's host, read only, whether a folder can be a lane's working
/// folder and which running lanes already work in it. See
/// `dmux_pty::lane_folder_check`.
#[tauri::command(async)]
pub fn lane_folder_check(host: String, path: String, matches: Option<Vec<String>>) -> dmux_pty::LaneLifecycle {
    dmux_pty::lane_folder_check(&host, &path, &matches.unwrap_or_default())
}

/// Make a new project's folder on its host ahead of its first agent. See
/// `dmux_pty::lane_make_folder`.
#[tauri::command(async)]
pub fn lane_make_folder(host: String, path: String) -> dmux_pty::LaneLifecycle {
    dmux_pty::lane_make_folder(&host, &path)
}

/// Read the last stored lifecycle envelope and its path on this app's host.
#[tauri::command(async)]
pub fn read_lifecycle_receipt(name: String, event: String) -> Result<dmux_pty::LifecycleReceipt, String> {
    dmux_pty::read_lifecycle_receipt(&name, &event)
}

/// Revoke only the lane stamped by one canceled create.
#[tauri::command(async)]
pub fn revoke_lane(host: String, name: String, token: String) -> dmux_pty::LaneLifecycle {
    dmux_pty::revoke_lane(&host, &name, &token)
}

/// Destroy an owned lane only after checking its recorded identity.
#[tauri::command(async)]
pub fn destroy_lane(
    host: String,
    name: String,
    identity: dmux_pty::OwnedLaneIdentity,
) -> dmux_pty::LaneLifecycle {
    dmux_pty::destroy_lane(&host, &name, &identity)
}

#[tauri::command]
pub fn headroom_pick() -> Result<(), &'static str> {
    Err("Automatic account selection is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_gate() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_list() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_claim() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_release() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_note_digest() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[tauri::command]
pub fn phone_delivery_finish() -> Result<(), &'static str> {
    Err("Phone delivery is unavailable in SIMUX.")
}

#[cfg(test)]
mod tests {
    #[test]
    fn blocking_reads_leave_every_async_worker_free() {
        use std::time::{Duration, Instant};
        let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        let reads: Vec<_> = (0..workers * 2 + 2)
            .map(|_| {
                tauri::async_runtime::spawn(super::off_the_workers(
                    || std::thread::sleep(Duration::from_millis(600)),
                    || (),
                ))
            })
            .collect();
        let asked = Instant::now();
        let waited = tauri::async_runtime::block_on(tauri::async_runtime::spawn(async move { asked.elapsed() }))
            .expect("the async task answered");
        assert!(waited < Duration::from_millis(300), "an async task waited {waited:?} behind blocking reads");
        for read in reads {
            tauri::async_runtime::block_on(read).expect("each read answered");
        }
    }

    #[test]
    fn the_lane_read_and_the_listing_run_off_the_async_workers() {
        let src = include_str!("cmux.rs");
        for name in [
            "lane_intel", "cmux_sessions_on", "read_doc", "transcript_tail", "transcript_his_turns", "transcript_open", "codex_rollout_read",
            "chat_proofs",
            "doc_stamp", "warm_docs",
            "answers_index", "answers_lane_index",
            "answers_search", "answers_search_index", "subagents_index", "attention_index", "seat_usage",
        ] {
            let head = format!("pub async fn {name}(");
            let at = src.find(&head).unwrap_or_else(|| panic!("{name} is not an async command"));
            assert!(src[..at].trim_end().ends_with("#[tauri::command]"), "{name} must be a plain async command");
            let body = &src[at..(at + 800).min(src.len())];
            assert!(body.contains("off_the_workers("), "{name} does not hand its read to the blocking pool");
        }
    }
}
