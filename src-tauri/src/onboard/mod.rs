pub mod accounts;
pub mod machines;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use dmux_pty::transport::{self, RuntimeExec};
use dmux_pty::PtyManager;
use serde::Serialize;
use tauri::State;

use crate::pty::PtyState;

/// What an onboarding command answers. Mirrors `OnboardResult` in
/// `src/lib/onboarding/types.ts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome<T: Serialize> {
    Ok { value: T },
    Unavailable { detail: String },
    Refused { detail: String },
    Failed {
        detail: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        exit: Option<i32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        stderr: Option<String>,
    },
}

impl<T: Serialize> Outcome<T> {
    pub fn unavailable(detail: impl Into<String>) -> Self {
        Outcome::Unavailable { detail: detail.into() }
    }
    pub fn refused(detail: impl Into<String>) -> Self {
        Outcome::Refused { detail: detail.into() }
    }
    #[allow(dead_code)]
    pub fn failed(detail: impl Into<String>) -> Self {
        Outcome::Failed { detail: detail.into(), exit: None, stderr: None }
    }
}

/// The sentence a stub answers with until its stage lands.
pub const NOT_BUILT: &str = "This part of setup isn't built into this version of SIMUX yet.";

/// Which edition this binary was built as, so the webview can check that the
/// two halves agree.
#[tauri::command]
pub fn onboard_edition() -> Outcome<&'static str> {
    Outcome::Ok { value: "public" }
}

/// One runtime program's answer, as the webview reads it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RuntimeAnswer {
    pub json: serde_json::Value,
    pub exit: Option<i32>,
}

impl From<RuntimeExec> for Outcome<RuntimeAnswer> {
    fn from(exec: RuntimeExec) -> Self {
        match exec {
            RuntimeExec::Ok { json, exit } => Outcome::Ok { value: RuntimeAnswer { json, exit } },
            RuntimeExec::Unavailable { detail } => Outcome::Unavailable { detail },
            RuntimeExec::Refused { detail } => Outcome::Refused { detail },
            RuntimeExec::Failed { detail, exit, stderr } => {
                Outcome::Failed { detail, exit, stderr: Some(stderr) }
            }
        }
    }
}

/// Run an allowed host runtime command on the selected machine.
#[tauri::command(async)]
pub fn onboard_runtime_exec(
    host: String,
    program: String,
    args: Vec<String>,
    stdin: Option<String>,
) -> Outcome<RuntimeAnswer> {
    transport::host_runtime_exec(&host, &program, &args, stdin.as_deref()).into()
}

/// The PTY a visible terminal draws.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePty {
    pub pty_id: String,
}

/// The grid a visible terminal draws: `VisibleTerminal.tsx` opens its xterm
/// at 80 columns and `TERMINAL_ROWS` rows and never resizes, so the child is
/// born at the same size and a password prompt wraps where the person sees it.
pub const TERMINAL_COLS: u16 = 80;
pub const TERMINAL_ROWS: u16 = 10;

/// Start an interactive host runtime command in a PTY.
#[tauri::command(async)]
pub fn onboard_runtime_pty(
    state: State<'_, PtyState>,
    host: String,
    program: String,
    args: Vec<String>,
) -> Outcome<RuntimePty> {
    runtime_pty_in(&state.0, &host, &program, &args)
}

pub fn runtime_pty_in(manager: &PtyManager, host: &str, program: &str, args: &[String]) -> Outcome<RuntimePty> {
    let mut options = match transport::runtime_pty_options(host, program, args) {
        Ok(options) => options,
        Err(detail) => return Outcome::refused(detail),
    };
    options.cols = TERMINAL_COLS;
    options.rows = TERMINAL_ROWS;
    match manager.spawn(options) {
        Ok(spawned) => Outcome::Ok { value: RuntimePty { pty_id: spawned.id } },
        Err(err) => Outcome::failed(err.to_string()),
    }
}

pub const JOURNAL_FILE: &str = "onboarding.json";
const JOURNAL_TMP: &str = "onboarding.json.tmp";

pub fn data_dir() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok().filter(|h| !h.trim().is_empty())?;
    Some(Path::new(&home).join("Library").join("Application Support").join("DMUX"))
}

/// The record's bytes, before they mean anything. Mirrors `JournalFile` in
/// `src/lib/onboarding/journal.ts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum JournalFile {
    Absent,
    Text { text: String },
    Unreadable { detail: String },
}

pub fn journal_read_in(dir: &Path) -> JournalFile {
    let path = dir.join(JOURNAL_FILE);
    match fs::read_to_string(&path) {
        Ok(text) => JournalFile::Text { text },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => JournalFile::Absent,
        Err(err) => JournalFile::Unreadable { detail: format!("{}: {err}", path.display()) },
    }
}

/// Write the record: a sibling temp file created with mode 0600, synced, then
/// renamed over the record. A crash leaves the old record or the new one.
pub fn journal_write_in(dir: &Path, text: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let tmp = dir.join(JOURNAL_TMP);
    let _ = fs::remove_file(&tmp);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp).map_err(|e| format!("{}: {e}", tmp.display()))?;
    file.write_all(text.as_bytes()).map_err(|e| format!("{}: {e}", tmp.display()))?;
    file.sync_all().map_err(|e| format!("{}: {e}", tmp.display()))?;
    drop(file);
    let path = dir.join(JOURNAL_FILE);
    fs::rename(&tmp, &path).map_err(|e| format!("{}: {e}", path.display()))?;
    #[cfg(unix)]
    {
        // A record a hand copied in with a wider mode is narrowed on the next save.
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn onboard_journal_read() -> JournalFile {
    match data_dir() {
        Some(dir) => journal_read_in(&dir),
        None => JournalFile::Unreadable { detail: "HOME is not set".to_string() },
    }
}

#[tauri::command(async)]
pub fn onboard_journal_write(text: String) -> Result<(), String> {
    let dir = data_dir().ok_or_else(|| "HOME is not set".to_string())?;
    journal_write_in(&dir, &text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("starling-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn journal_round_trips_and_is_private() {
        let dir = scratch("journal");
        assert_eq!(journal_read_in(&dir), JournalFile::Absent);
        journal_write_in(&dir, "{\"schema\":\"dmux_setup@1\"}\n").unwrap();
        assert_eq!(
            journal_read_in(&dir),
            JournalFile::Text { text: "{\"schema\":\"dmux_setup@1\"}\n".to_string() }
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(JOURNAL_FILE)).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn journal_write_replaces_whole_and_leaves_no_temp() {
        let dir = scratch("replace");
        journal_write_in(&dir, "first, and longer than the second\n").unwrap();
        // A leftover temp from an interrupted save does not block the next one.
        fs::write(dir.join(JOURNAL_TMP), "half a save").unwrap();
        journal_write_in(&dir, "second\n").unwrap();
        assert_eq!(fs::read_to_string(dir.join(JOURNAL_FILE)).unwrap(), "second\n");
        assert!(!dir.join(JOURNAL_TMP).exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir.join(JOURNAL_FILE), fs::Permissions::from_mode(0o644)).unwrap();
            journal_write_in(&dir, "third\n").unwrap();
            let mode = fs::metadata(dir.join(JOURNAL_FILE)).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_runtime_answer_keeps_its_kind() {
        let ok: Outcome<RuntimeAnswer> =
            RuntimeExec::Ok { json: serde_json::json!({"a": 1}), exit: Some(0) }.into();
        assert_eq!(
            serde_json::to_value(&ok).unwrap(),
            serde_json::json!({"kind": "ok", "value": {"json": {"a": 1}, "exit": 0}})
        );
        let refused: Outcome<RuntimeAnswer> = RuntimeExec::Refused { detail: "no".into() }.into();
        assert_eq!(serde_json::to_value(&refused).unwrap(), serde_json::json!({"kind": "refused", "detail": "no"}));
    }

    #[test]
    fn an_unknown_program_is_refused_before_any_process() {
        let answer = onboard_runtime_exec("dev@server.example.com".into(), "bash".into(), vec![], None);
        assert!(matches!(answer, Outcome::Refused { .. }), "{answer:?}");
        let (manager, _events) = PtyManager::new();
        let pty = runtime_pty_in(&manager, "dev@server.example.com", "sh", &[]);
        assert!(matches!(pty, Outcome::Refused { .. }), "{pty:?}");
        assert!(manager.statuses().is_empty(), "a refusal opened a PTY");
    }

    #[test]
    fn a_visible_terminal_runs_the_runtime_argv_in_a_real_pty() {
        use dmux_pty::PtyEvent;
        use std::os::unix::fs::PermissionsExt;
        use std::time::{Duration, Instant};
        let root = scratch("terminal");
        let core = root.join("bundle").join("core");
        let home = root.join("home");
        fs::create_dir_all(&core).unwrap();
        fs::create_dir_all(&home).unwrap();
        let program = core.join("dmux-host");
        fs::write(&program, "#!/bin/sh\nprintf 'dmux-terminal %s|%s\\n' \"$*\" \"$HOME\"\n").unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        transport::set_bundled_runtime_for_test(Some(Some(root.join("bundle").display().to_string())));
        transport::set_local_home_for_test(Some(home.display().to_string()));

        let args: Vec<String> = ["admin", "linger"].iter().map(|a| (*a).to_string()).collect();
        let expected = transport::host_runtime_pty("local", "dmux-host", &args).unwrap();
        let options = transport::runtime_pty_options("local", "dmux-host", &args).unwrap();
        assert_eq!(options.argv_with_fallback().unwrap().0, expected, "the terminal spawns the runtime argv as it is");

        let (manager, events) = PtyManager::new();
        let id = match runtime_pty_in(&manager, "local", "dmux-host", &args) {
            Outcome::Ok { value } => value.pty_id,
            other => panic!("the terminal did not open: {other:?}"),
        };
        assert!(manager.statuses().contains_key(&id), "the answered id is the manager's own");
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut seen = String::new();
        while Instant::now() < deadline && !seen.contains("dmux-terminal") {
            match events.recv_timeout(Duration::from_millis(200)) {
                Ok(PtyEvent::Data { id: from, chunk }) if from == id => seen.push_str(&chunk),
                _ => {}
            }
        }
        assert!(seen.contains(&format!("dmux-terminal admin linger|{}", home.display())), "{seen:?}");
        let _ = manager.kill(&id);
        transport::set_bundled_runtime_for_test(None);
        transport::set_local_home_for_test(None);
        let _ = fs::remove_dir_all(&root);
    }
}
