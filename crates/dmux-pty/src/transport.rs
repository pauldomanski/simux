//! The public edition adds a machine that is not reached over ssh at all, "This Mac", spelled as the
//! reserved host `local`, so the argv is now built in one place that knows both kinds.

use std::cell::RefCell;
use std::time::Duration;

use serde::Serialize;

use crate::{host_spec, run_capture_input, ssh_bin, HostSpec};

/// The reserved host value for This Mac. A project whose host is exactly this
/// word runs its lanes on the machine DMUX itself runs on, with no ssh.
pub const LOCAL_HOST: &str = "local";

pub const THIS_MAC: &str = "This Mac";

/// Is this host field This Mac?
pub fn is_local_host(host: &str) -> bool {
    host.trim() == LOCAL_HOST
}

/// A host field, read into how it is reached.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKind {
    /// This Mac: commands run directly, with DMUX's own environment.
    Local,
    /// Any other machine, over ssh, exactly as today.
    Ssh(HostSpec),
}

pub fn host_kind(host: &str) -> Result<HostKind, String> {
    if is_local_host(host) {
        return Ok(HostKind::Local);
    }
    host_spec(host).map(HostKind::Ssh)
}

/// One command to run against a host: the program, its arguments, and the
/// environment it needs beyond the process's own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostArgv {
    pub program: String,
    pub args: Vec<String>,
    /// Environment to set for the child. Empty for ssh, where the remote side
    /// owns its own environment; This Mac's [`local_env`] otherwise.
    pub env: Vec<(String, String)>,
    /// Environment the child must NOT inherit. Empty for ssh.
    pub unset: Vec<String>,
}

impl HostArgv {
    pub fn arg_refs(&self) -> Vec<&str> {
        self.args.iter().map(String::as_str).collect()
    }

    /// Resolve the launch request into the program and arguments the PTY will run.
    pub fn argv(&self) -> Vec<String> {
        let mut argv = Vec::new();
        if !self.env.is_empty() || !self.unset.is_empty() {
            argv.push(ENV_BIN.to_string());
            for name in &self.unset {
                argv.push("-u".to_string());
                argv.push(name.clone());
            }
            for (name, value) in &self.env {
                argv.push(format!("{name}={value}"));
            }
        }
        argv.push(self.program.clone());
        argv.extend(self.args.iter().cloned());
        argv
    }
}

/// The program that applies This Mac's environment. At this path on macOS and
/// on every Linux the host runtime supports.
pub const ENV_BIN: &str = "/usr/bin/env";

/// The shell This Mac's commands run in, directly and never as a login shell.
pub const LOCAL_SHELL: &str = "/bin/bash";

/// Variables This Mac's commands never inherit from the app. TMUX and
/// TMUX_PANE would point a lane's tmux at the tmux the app itself was started
/// from; BASH_ENV and ENV are the files a non login bash or sh reads at start,
/// which is a profile by another name.
pub const LOCAL_UNSET: &[&str] = &["TMUX", "TMUX_PANE", "BASH_ENV", "ENV"];

/// The system folders of This Mac's PATH, after the two home folders.
pub const LOCAL_SYSTEM_PATH: &[&str] =
    &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/// This Mac's explicit environment: what to set and what never to inherit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalEnv {
    pub set: Vec<(String, String)>,
    pub unset: Vec<String>,
}

thread_local! {
    /// A test's home folder for This Mac. Per thread, like the forced edition,
    /// so a test's temporary home never leaks into another test.
    static HOME_FOR_TEST: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// Tests only: run This Mac's commands on this thread with another HOME.
/// `None` returns to the process's own.
#[doc(hidden)]
pub fn set_local_home_for_test(home: Option<String>) {
    HOME_FOR_TEST.with(|slot| *slot.borrow_mut() = home);
}

/// This Mac's home folder: the process's HOME, when it is an absolute path.
pub fn local_home() -> Option<String> {
    HOME_FOR_TEST
        .with(|slot| slot.borrow().clone())
        .or_else(|| std::env::var("HOME").ok())
        .map(|home| home.trim().trim_end_matches('/').to_string())
        .filter(|home| home.starts_with('/'))
}

/// This Mac's PATH, in the one order an agent sees: DMUX's runtime folder,
/// then DMUX's own bin folder (the bundled tmux, and a found Claude Code or
/// Codex the person chose with USE THIS ONE), then `~/.local/bin`, then
/// Homebrew on either chip, then the system.
pub fn local_path(home: Option<&str>) -> String {
    let mut dirs: Vec<String> = Vec::new();
    if let Some(home) = home {
        dirs.push(format!("{home}/{RUNTIME_BIN_DIR}"));
        dirs.push(format!("{home}/{ROOT_BIN_DIR}"));
        dirs.push(format!("{home}/.local/bin"));
    }
    dirs.extend(LOCAL_SYSTEM_PATH.iter().map(|dir| (*dir).to_string()));
    dirs.join(":")
}

pub fn local_env() -> LocalEnv {
    local_env_for(local_home().as_deref())
}

/// The same with the home folder as an argument, which is the testable seam.
pub fn local_env_for(home: Option<&str>) -> LocalEnv {
    let mut set = Vec::new();
    if let Some(home) = home {
        set.push(("HOME".to_string(), home.to_string()));
    }
    set.push(("PATH".to_string(), local_path(home)));
    // A press build only (cargo feature `press`): DMUX_PRESS_HIDE hides This
    // Mac's tools from here, the one place its environment is decided. A
    // shipped build has no such code and never reads the variable.
    #[cfg(feature = "press")]
    crate::press::hide_from_env(&mut set, home);
    LocalEnv { set, unset: LOCAL_UNSET.iter().map(|name| (*name).to_string()).collect() }
}

/// `/bin/bash -c <line>` on This Mac, with [`local_env`].
pub fn local_command_argv(line: &str) -> HostArgv {
    let env = local_env();
    HostArgv {
        program: LOCAL_SHELL.to_string(),
        args: vec!["-c".to_string(), line.to_string()],
        env: env.set,
        unset: env.unset,
    }
}

/// The argv that runs `remote` (one shell command line) on a host.
///
/// Over ssh this is the shape every query in `lib.rs` already uses:
/// `ssh <query flags> [-i key] [-p port] <target> <remote>`, with the held
/// connection flags when the app has one. On This Mac it is `/bin/bash -c
/// <remote>` with [`local_env`].
pub fn host_command_argv(kind: &HostKind, connect_timeout: u32, remote: &str) -> HostArgv {
    host_command_argv_with(&ssh_bin(), kind, connect_timeout, &[], remote)
}

/// The same with the ssh program and the caller's own extra options named,
/// which is how every `_with` seam in `lib.rs` calls it: tests hand those seams
/// another program, and a few queries add `-o LogLevel=ERROR`. Both are ssh
/// facts, so This Mac ignores them.
pub fn host_command_argv_with(
    program: &str,
    kind: &HostKind,
    connect_timeout: u32,
    extra: &[&str],
    remote: &str,
) -> HostArgv {
    match kind {
        HostKind::Ssh(spec) => {
            let mut args = spec.query_flags_with(connect_timeout, extra);
            args.push(spec.target.clone());
            args.push(remote.to_string());
            HostArgv { program: program.to_string(), args, env: Vec::new(), unset: Vec::new() }
        }
        HostKind::Local => local_command_argv(remote),
    }
}

/// Does this host need the ssh program at all? A family checks its transport
/// before anything else, and This Mac has none to check.
pub fn needs_ssh(host: &str) -> bool {
    !is_local_host(host)
}

/// A lane attach on This Mac: the launch line in `/bin/bash -c` with
/// [`local_env`], in the PTY directly. No ssh, no mosh, no login shell.
pub fn local_attach_argv(launch: &str) -> Vec<String> {
    local_command_argv(launch).argv()
}

pub fn local_standing_launch(session: &str) -> Result<String, String> {
    let safe = !session.is_empty()
        && session.len() <= 64
        && session.chars().all(|ch| ch.is_ascii_alphanumeric() || "._-".contains(ch));
    if !safe {
        return Err("the lane name is not safe for an attach".to_string());
    }
    Ok(crate::default_launch(session))
}

pub const RUNTIME_PROGRAMS: &[&str] = &[
    "dmux-host",
    "dmux-lane",
    "dmux-account",
    "dmux-agent",
    "dmux-inbox",
    "dmux-usage",
];

pub const RUNTIME_BIN_DIR: &str = ".dmux/runtime/current/bin";

pub const ROOT_BIN_DIR: &str = ".dmux/bin";

/// The environment variable that names the app's own copy of `host-runtime/`
/// (the folder holding `core/` and `agents/`). It wins over every other
/// source, so a press or a test can point the app at any copy; a packaged
/// public app finds its own copy in its resources ([`packaged_runtime_dir`]),
/// and a development build falls back to the repository's own folder.
pub const BUNDLED_RUNTIME_ENV: &str = "DMUX_BUNDLED_RUNTIME";

pub const PACKAGED_RUNTIME_REL: &str = "../Resources/host-runtime";

/// The packaged copy of `host-runtime/` for an executable at `exe`, when that
/// folder holds `core/dmux-host`.
pub fn packaged_runtime_dir(exe: &std::path::Path) -> Option<String> {
    let dir = exe.parent()?.join(PACKAGED_RUNTIME_REL);
    if !dir.join("core").join("dmux-host").is_file() {
        return None;
    }
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    Some(dir.display().to_string())
}

thread_local! {
    /// Tests only: the bundled runtime folder, or `Some(None)` for none.
    static BUNDLED_FOR_TEST: RefCell<Option<Option<String>>> = const { RefCell::new(None) };
}

/// Tests only: force the bundled runtime folder on this thread. `None` goes
/// back to the real answer; `Some(None)` means the app has no bundle.
#[doc(hidden)]
pub fn set_bundled_runtime_for_test(dir: Option<Option<String>>) {
    BUNDLED_FOR_TEST.with(|slot| *slot.borrow_mut() = dir);
}

pub fn bundled_runtime_dir() -> Option<String> {
    if let Some(forced) = BUNDLED_FOR_TEST.with(|slot| slot.borrow().clone()) {
        return forced;
    }
    bundled_runtime_dir_for(std::env::current_exe().ok().as_deref())
}

/// [`bundled_runtime_dir`] for an executable at `exe`, so a test can stand an
/// app's layout up in a temporary folder.
fn bundled_runtime_dir_for(exe: Option<&std::path::Path>) -> Option<String> {
    let has_host = |dir: &str| std::path::Path::new(dir).join("core").join("dmux-host").is_file();
    if let Ok(dir) = std::env::var(BUNDLED_RUNTIME_ENV) {
        let dir = dir.trim().trim_end_matches('/').to_string();
        if dir.starts_with('/') && has_host(&dir) {
            return Some(dir);
        }
    }
    if let Some(dir) = exe.and_then(packaged_runtime_dir) {
        return Some(dir);
    }
    if cfg!(debug_assertions) {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../host-runtime");
        if has_host(dir) {
            return std::fs::canonicalize(dir).ok().map(|p| p.display().to_string());
        }
    }
    None
}

/// The command line that runs one runtime program on This Mac: the bundled
/// `dmux-host` when the app has one, else the installed entry point.
pub fn local_runtime_command(program: &str, args: &[String]) -> String {
    match (program, bundled_runtime_dir()) {
        ("dmux-host", Some(dir)) => {
            let mut line = quoted(&format!("{dir}/core/dmux-host"));
            for arg in args {
                line.push(' ');
                line.push_str(&quoted(arg));
            }
            line
        }
        _ => runtime_remote_command(program, args),
    }
}

/// How long one runtime call may take before DMUX stops waiting.
pub const RUNTIME_EXEC_TIMEOUT: Duration = Duration::from_secs(60);

/// What one runtime program said, as the webview reads it.
///
/// The program prints ONE JSON value on stdout. An exit code without that JSON
/// is a failure, never a success (DESIGN.md principle 4: a green mark is a
/// measurement).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RuntimeExec {
    /// The program ran and printed JSON. `exit` is its status, because a
    /// verify that fails a check still answers with structured results.
    Ok { json: serde_json::Value, exit: Option<i32> },

    Unavailable { detail: String },
    /// DMUX refused before running anything: an unknown program, a bad host.
    Refused { detail: String },
    /// It ran and did not answer with JSON.
    Failed { detail: String, exit: Option<i32>, stderr: String },
}

/// Refuse a program the runtime does not ship, before any process starts.
pub fn runtime_program_refusal(program: &str) -> Option<String> {
    if RUNTIME_PROGRAMS.contains(&program) {
        None
    } else {
        Some(format!("{program:?} is not one of SIMUX's host tools"))
    }
}

/// One shell word, whatever it holds.
fn quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// The remote command line that runs one runtime program with its arguments.
/// `$HOME` stays unquoted so the far side expands its own home.
pub fn runtime_remote_command(program: &str, args: &[String]) -> String {
    let mut line = format!("\"$HOME\"/{RUNTIME_BIN_DIR}/{program}");
    for arg in args {
        line.push(' ');
        line.push_str(&quoted(arg));
    }
    line
}

/// Where a server keeps this app's copy of the host runtime, relative to its
/// home. Private root name, scrubbed like the rest.
pub const SERVER_BUNDLE_DIR: &str = ".dmux/state/host/bundle";

/// What the staged route exits with when the server has no copy of this
/// bundle yet. Chosen outside the shell's own codes and `dmux-host`'s.
pub const BUNDLE_ABSENT: i32 = 199;

/// How long one upload of the bundle may take.
pub const BUNDLE_UPLOAD_TIMEOUT: Duration = Duration::from_secs(180);

/// One file of the bundle, by its path under the bundle folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BundleFile {
    pub rel: String,
    pub bytes: Vec<u8>,
    pub executable: bool,
}

fn walk_files(root: &std::path::Path, dir: &std::path::Path, prefix: &str, out: &mut Vec<BundleFile>) -> Result<(), String> {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|err| format!("{}: {err}", dir.display()))?
        .filter_map(Result::ok)
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        let meta = std::fs::metadata(&path).map_err(|err| format!("{}: {err}", path.display()))?;
        if meta.is_dir() {
            walk_files(root, &path, prefix, out)?;
        } else if meta.is_file() {
            use std::os::unix::fs::PermissionsExt;
            let rel = path.strip_prefix(root).map_err(|err| err.to_string())?.display().to_string();
            let bytes = std::fs::read(&path).map_err(|err| format!("{}: {err}", path.display()))?;
            out.push(BundleFile { rel: format!("{prefix}/{rel}"), bytes, executable: meta.permissions().mode() & 0o111 != 0 });
        }
    }
    Ok(())
}

/// The app's bundle as a server receives it: `host-runtime/` (core and
/// agents), the lane scripts beside it, and the Linux tmux builds.
pub fn server_bundle_files(runtime_dir: &str) -> Result<Vec<BundleFile>, String> {
    let runtime = std::path::Path::new(runtime_dir);
    let mut files = Vec::new();
    for part in ["core", "agents"] {
        let dir = runtime.join(part);
        if dir.is_dir() {
            walk_files(&dir, &dir, &format!("host-runtime/{part}"), &mut files)?;
        }
    }
    if let Some(parent) = runtime.parent() {
        for name in ["lane-lifecycle.py", "recent-files.py"] {
            let path = parent.join("scripts").join(name);
            if let Ok(bytes) = std::fs::read(&path) {
                files.push(BundleFile { rel: format!("scripts/{name}"), bytes, executable: true });
            }
        }
        let tmux = parent.join("tmux");
        if let Ok(entries) = std::fs::read_dir(&tmux) {
            let mut builds: Vec<_> = entries
                .filter_map(Result::ok)
                .filter(|e| e.file_name().to_string_lossy().starts_with("linux-") && e.path().is_dir())
                .collect();
            builds.sort_by_key(|e| e.file_name());
            for build in builds {
                let name = build.file_name().to_string_lossy().into_owned();
                walk_files(&build.path(), &build.path(), &format!("tmux/{name}"), &mut files)?;
            }
        }
    }
    if !files.iter().any(|f| f.rel == "host-runtime/core/dmux-host") {
        return Err("This copy of SIMUX has no host tools to send.".to_string());
    }
    Ok(files)
}

/// The bundle's name on a server: the first 16 hex digits of a sha256 over
/// every path, mode and content, so a changed app is a new folder.
pub fn server_bundle_digest(files: &[BundleFile]) -> String {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    for file in files {
        hash.update(file.rel.as_bytes());
        hash.update([0, u8::from(file.executable)]);
        hash.update((file.bytes.len() as u64).to_be_bytes());
        hash.update(&file.bytes);
    }
    hash.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The remote line that runs the server's copy of `dmux-host`, or exits
/// [`BUNDLE_ABSENT`] when the copy is not there.
pub fn server_bundle_run_line(digest: &str, args: &[String]) -> String {
    let mut line = format!(
        "d=\"$HOME\"/{SERVER_BUNDLE_DIR}/{digest}; [ -f \"$d/.complete\" ] || exit {BUNDLE_ABSENT}; exec /bin/sh \"$d/host-runtime/core/dmux-host\""
    );
    for arg in args {
        line.push(' ');
        line.push_str(&quoted(arg));
    }
    line
}

/// The script `sh -s` runs on the server to write the bundle: every file from
/// base64 (whose alphabet never spells the heredoc's end word), into a
/// temporary folder that becomes the bundle folder only once it is whole.
/// Older copies are removed; nothing outside the bundle folder is touched.
pub fn server_bundle_script(digest: &str, files: &[BundleFile]) -> String {
    use base64::Engine;
    let mut script = String::from("set -e\numask 022\n");
    script.push_str(&format!("b=\"$HOME\"/{SERVER_BUNDLE_DIR}\nd=\"$b/{digest}\"\nt=\"$b/.{digest}.part.$$\"\n"));
    script.push_str("mkdir -p \"$b\"\nrm -rf \"$t\"\nmkdir -p \"$t\"\n");
    let mut made = std::collections::BTreeSet::new();
    for file in files {
        if let Some((dir, _)) = file.rel.rsplit_once('/') {
            if made.insert(dir.to_string()) {
                script.push_str(&format!("mkdir -p \"$t\"/{}\n", quoted(dir)));
            }
        }
        let encoded = base64::engine::general_purpose::STANDARD.encode(&file.bytes);
        script.push_str(&format!("base64 -d > \"$t\"/{} <<'DMUX_BUNDLE_END'\n", quoted(&file.rel)));
        for chunk in encoded.as_bytes().chunks(76) {
            script.push_str(std::str::from_utf8(chunk).unwrap_or(""));
            script.push('\n');
        }
        script.push_str("DMUX_BUNDLE_END\n");
        if file.executable {
            script.push_str(&format!("chmod 755 \"$t\"/{}\n", quoted(&file.rel)));
        }
    }
    script.push_str(": > \"$t/.complete\"\nrm -rf \"$d\"\nmv \"$t\" \"$d\"\n");
    script.push_str("for o in \"$b\"/*; do [ \"$o\" = \"$d\" ] || rm -rf \"$o\"; done\n");
    script
}

fn server_bundle() -> Option<Result<(String, Vec<BundleFile>), String>> {
    let dir = bundled_runtime_dir()?;
    Some(server_bundle_files(&dir).map(|files| (server_bundle_digest(&files), files)))
}

/// Run `dmux-host` on a server from its copy of this app's bundle, sending
/// the copy first when the server has none.
fn server_host_exec(spec: &HostSpec, digest: &str, files: &[BundleFile], args: &[String]) -> RuntimeExec {
    let kind = HostKind::Ssh(spec.clone());
    let run = || {
        let argv = host_command_argv(&kind, 8, &server_bundle_run_line(digest, args)).argv();
        let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
        // THE PRESS WALL: no allow entry, so a press copy never runs the host tools (its entry refusal stands first).
        crate::press_wall::wall_gate("runtime.server_host", &argv[0], &words)?;
        run_capture_input(&argv[0], &words, RUNTIME_EXEC_TIMEOUT, "")
    };
    let first = match run() {
        Ok(out) => out,
        Err(detail) => return RuntimeExec::Failed { detail, exit: None, stderr: String::new() },
    };
    if first.code != Some(BUNDLE_ABSENT) {
        return runtime_answer(first.ok, first.code, &first.stdout, &first.stderr);
    }
    let argv = host_command_argv(&kind, 8, "/bin/sh -s").argv();
    let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
    if let Err(detail) = crate::press_wall::wall_gate("runtime.server_bundle", &argv[0], &words) {
        return RuntimeExec::Refused { detail };
    }
    match run_capture_input(&argv[0], &words, BUNDLE_UPLOAD_TIMEOUT, &server_bundle_script(digest, files)) {
        Ok(out) if out.ok => {}
        Ok(out) => {
            return RuntimeExec::Failed {
                detail: "SIMUX couldn't copy its host tools to this server.".to_string(),
                exit: out.code,
                stderr: out.stderr.chars().take(4000).collect(),
            }
        }
        Err(detail) => return RuntimeExec::Failed { detail, exit: None, stderr: String::new() },
    }
    match run() {
        Ok(out) => runtime_answer(out.ok, out.code, &out.stdout, &out.stderr),
        Err(detail) => RuntimeExec::Failed { detail, exit: None, stderr: String::new() },
    }
}

/// Read one runtime program's answer.
fn runtime_answer(ok: bool, code: Option<i32>, stdout: &str, stderr: &str) -> RuntimeExec {
    // 127 is the shell's own "no such program": the runtime is not installed.
    if code == Some(127) {
        return RuntimeExec::Unavailable {
            detail: "SIMUX's host tools aren't installed on this machine yet.".to_string(),
        };
    }
    match serde_json::from_str::<serde_json::Value>(stdout.trim()) {
        Ok(json) => RuntimeExec::Ok { json, exit: code },
        Err(_) => RuntimeExec::Failed {
            detail: if ok {
                "The host tool finished without a readable answer.".to_string()
            } else {
                "The host tool failed without a readable answer.".to_string()
            },
            exit: code,
            stderr: stderr.chars().take(4000).collect(),
        },
    }
}

/// Run one allowlisted runtime program on a host and read its JSON answer.
///
/// Over ssh it runs the installed entry point under [`RUNTIME_BIN_DIR`]; on
/// This Mac it runs the same entry point directly, with [`local_env`].
pub fn host_runtime_exec(
    host: &str,
    program: &str,
    args: &[String],
    stdin: Option<&str>,
) -> RuntimeExec {
    if let Some(sentence) = crate::press_wall::copy_refusal(crate::press_wall::MacSide::OnboardRuntime) {
        return RuntimeExec::Refused { detail: sentence.to_string() };
    }
    if let Some(detail) = runtime_program_refusal(program) {
        return RuntimeExec::Refused { detail };
    }
    let kind = match host_kind(host) {
        Ok(kind) => kind,
        Err(detail) => return RuntimeExec::Refused { detail },
    };
    if let (HostKind::Ssh(spec), "dmux-host", None) = (&kind, program, stdin) {
        match server_bundle() {
            Some(Ok((digest, files))) => return server_host_exec(spec, &digest, &files, args),
            Some(Err(detail)) => return RuntimeExec::Unavailable { detail },
            None => {}
        }
    }
    let line = match kind {
        HostKind::Local => local_runtime_command(program, args),
        HostKind::Ssh(_) => runtime_remote_command(program, args),
    };
    let argv = host_command_argv(&kind, 8, &line).argv();
    let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
    // THE PRESS WALL: no allow entry, so a press copy never runs a runtime program (its entry refusal stands first).
    if let Err(detail) = crate::press_wall::wall_gate("runtime.exec", &argv[0], &words) {
        return RuntimeExec::Refused { detail };
    }
    match run_capture_input(&argv[0], &words, RUNTIME_EXEC_TIMEOUT, stdin.unwrap_or("")) {
        Ok(out) => runtime_answer(out.ok, out.code, &out.stdout, &out.stderr),
        Err(detail) => RuntimeExec::Failed { detail, exit: None, stderr: String::new() },
    }
}

/// The argv that opens one allowlisted runtime program in a visible terminal
/// on a host (a sign in, a sudo line the person types into).
///
/// Over ssh, `ssh -t <target> <program line>`; on This Mac the same line in
/// `/bin/bash -c` with [`local_env`], in the PTY directly.
pub fn host_runtime_pty(host: &str, program: &str, args: &[String]) -> Result<Vec<String>, String> {
    if let Some(sentence) = crate::press_wall::copy_refusal(crate::press_wall::MacSide::OnboardRuntime) {
        return Err(sentence.to_string());
    }
    if let Some(detail) = runtime_program_refusal(program) {
        return Err(detail);
    }
    match host_kind(host)? {
        HostKind::Local => Ok(local_command_argv(&local_runtime_command(program, args)).argv()),
        HostKind::Ssh(spec) => {
            let mut argv = vec![ssh_bin()];
            argv.extend(spec.ssh_flags());
            argv.push("-t".to_string());
            argv.push(spec.target);
            // A server's `dmux-host` runs from its copy of this app's bundle,
            // which the probe before any visible terminal has put there.
            let line = match (program, server_bundle()) {
                ("dmux-host", Some(Ok((digest, _)))) => server_bundle_run_line(&digest, args),
                _ => runtime_remote_command(program, args),
            };
            argv.push(line);
            Ok(argv)
        }
    }
}

pub fn runtime_pty_options(host: &str, program: &str, args: &[String]) -> Result<crate::SpawnOptions, String> {
    let argv = host_runtime_pty(host, program, args)?;
    if argv.is_empty() {
        return Err("SIMUX had no command to open in the terminal.".to_string());
    }
    let cwd = local_home().unwrap_or_else(|| "/".to_string());
    Ok(crate::SpawnOptions::attach("", cwd).with_argv(argv))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_is_reserved_and_exact() {
        assert!(is_local_host("local"));
        assert!(is_local_host("  local "));
        assert!(!is_local_host("localhost"));
        assert!(!is_local_host("Local"));
        assert_eq!(host_kind("local").unwrap(), HostKind::Local);
    }

    #[test]
    fn ssh_argv_is_todays_shape() {
        let kind = host_kind("user@192.0.2.4").unwrap();
        let argv = host_command_argv(&kind, 8, "tmux ls");
        assert_eq!(argv.program, ssh_bin());
        assert_eq!(&argv.args[..4], &["-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]);
        assert_eq!(argv.args[argv.args.len() - 2], "user@192.0.2.4");
        assert_eq!(argv.args[argv.args.len() - 1], "tmux ls");
        assert!(argv.env.is_empty());
    }

    #[test]
    fn local_argv_runs_bash_directly() {
        set_local_home_for_test(Some("/Users/sam".to_string()));
        let argv = host_command_argv(&HostKind::Local, 8, "tmux ls");
        assert_eq!(argv.program, "/bin/bash");
        assert_eq!(argv.args, vec!["-c", "tmux ls"]);
        assert_eq!(
            argv.argv(),
            vec![
                "/usr/bin/env",
                "-u", "TMUX", "-u", "TMUX_PANE", "-u", "BASH_ENV", "-u", "ENV",
                "HOME=/Users/sam",
                "PATH=/Users/sam/.dmux/runtime/current/bin:/Users/sam/.dmux/bin:/Users/sam/.local/bin:\
                 /opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                "/bin/bash", "-c", "tmux ls",
            ]
        );
        // The ssh program and extra options are ssh facts; This Mac ignores them.
        assert_eq!(host_command_argv_with("/fake/ssh", &HostKind::Local, 5, &["-o", "LogLevel=ERROR"], "tmux ls"), argv);
        set_local_home_for_test(None);
    }

    #[test]
    fn local_env_is_explicit() {
        let env = local_env_for(Some("/Users/sam"));
        assert_eq!(env.set[0], ("HOME".to_string(), "/Users/sam".to_string()));
        assert_eq!(env.set[1].0, "PATH");
        let path: Vec<&str> = env.set[1].1.split(':').collect();
        assert_eq!(
            path,
            vec![
                "/Users/sam/.dmux/runtime/current/bin",
                "/Users/sam/.dmux/bin",
                "/Users/sam/.local/bin",
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
            ]
        );
        assert_eq!(env.unset, vec!["TMUX", "TMUX_PANE", "BASH_ENV", "ENV"]);
        // No home: no home folders on the PATH, and HOME is not invented.
        let bare = local_env_for(None);
        assert_eq!(bare.set, vec![("PATH".to_string(), LOCAL_SYSTEM_PATH.join(":"))]);
        // A relative HOME is not a home.
        set_local_home_for_test(Some("relative/home".to_string()));
        assert_eq!(local_home(), None);
        set_local_home_for_test(None);
    }

    #[cfg(not(feature = "press"))]
    #[test]
    fn press_hide_does_nothing_without_the_press_feature() {
        set_local_home_for_test(Some("/Users/sam".to_string()));
        let env_before = local_env_for(Some("/Users/sam"));
        let argv_before = local_command_argv("tmux ls").argv();
        std::env::set_var("DMUX_PRESS_HIDE", "clt,tmux,claude,codex");
        let env_after = local_env_for(Some("/Users/sam"));
        let argv_after = local_command_argv("tmux ls").argv();
        let probe_after = host_runtime_pty("local", "dmux-host", &["probe".into()]);
        std::env::remove_var("DMUX_PRESS_HIDE");
        let probe_before = host_runtime_pty("local", "dmux-host", &["probe".into()]);
        set_local_home_for_test(None);
        assert_eq!(env_after, env_before);
        assert_eq!(argv_after, argv_before);
        assert_eq!(probe_after, probe_before);
        assert_eq!(env_after.set.len(), 2);
        assert!(!argv_after.iter().any(|w| w.starts_with("DMUX_HOST_ELSEWHERE") || w.contains("dmux-press-hide")));
        assert_eq!(
            env_after.set[1].1,
            "/Users/sam/.dmux/runtime/current/bin:/Users/sam/.dmux/bin:/Users/sam/.local/bin:\
             /opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        );
    }

    /// The environment really is what the child sees: run on this machine
    /// with TMUX and BASH_ENV planted in the parent's view of the child.
    #[test]
    fn a_local_command_sees_only_the_explicit_environment() {
        let home = std::env::temp_dir().join(format!("dmux-local-env-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        set_local_home_for_test(Some(home.display().to_string()));
        let argv = local_command_argv("printf '%s|%s|%s|%s' \"$HOME\" \"$PATH\" \"${TMUX-unset}\" \"${TMUX_PANE-unset}\"").argv();
        let out = std::process::Command::new(&argv[0])
            .args(&argv[1..])
            .env("TMUX", "/tmp/tmux-0/default,1,0")
            .env("TMUX_PANE", "%9")
            .env("BASH_ENV", "/nonexistent/profile")
            .output()
            .unwrap();
        set_local_home_for_test(None);
        let said = String::from_utf8_lossy(&out.stdout).into_owned();
        let parts: Vec<&str> = said.split('|').collect();
        assert_eq!(parts[0], home.display().to_string());
        assert!(parts[1].starts_with(&format!("{}/.dmux/runtime/current/bin:", home.display())), "{said}");
        assert_eq!(parts[2], "unset");
        assert_eq!(parts[3], "unset");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn ssh_argv_spelling_is_unchanged() {
        let kind = host_kind("ssh -i /keys/box -p 2222 dev@box.example").unwrap();
        let argv = host_command_argv_with("/fake/ssh", &kind, 8, &["-o", "LogLevel=ERROR"], "tmux ls");
        assert!(argv.env.is_empty() && argv.unset.is_empty());
        assert_eq!(
            argv.argv(),
            vec![
                "/fake/ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "LogLevel=ERROR",
                "-i", "/keys/box", "-p", "2222", "dev@box.example", "tmux ls",
            ]
        );
    }

    #[test]
    fn local_standing_launch_is_tmux_itself() {
        assert_eq!(local_standing_launch("ops").unwrap(), "exec tmux attach-session -t =ops");
        assert!(local_standing_launch("ops; rm -rf ~").is_err());
        assert!(local_standing_launch("").is_err());
        let argv = local_attach_argv("exec tmux attach-session -t =ops");
        assert_eq!(argv[0], "/usr/bin/env");
        assert_eq!(&argv[argv.len() - 3..], &["/bin/bash", "-c", "exec tmux attach-session -t =ops"]);
        assert!(!argv.iter().any(|w| w.contains("ssh") || w.contains("mosh")));
    }

    #[test]
    fn this_mac_runs_its_runtime_locally() {
        set_bundled_runtime_for_test(Some(None));
        set_local_home_for_test(Some("/Users/sam".to_string()));
        let argv = host_runtime_pty("local", "dmux-host", &["probe".into()]).unwrap();
        set_local_home_for_test(None);
        assert_eq!(argv[0], "/usr/bin/env");
        assert_eq!(
            &argv[argv.len() - 3..],
            &["/bin/bash", "-c", "\"$HOME\"/.dmux/runtime/current/bin/dmux-host 'probe'"]
        );
        // With no runtime installed in a temporary home, exec answers that the
        // tools are not there, by running bash here, never ssh.
        let home = std::env::temp_dir().join(format!("dmux-local-runtime-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        set_local_home_for_test(Some(home.display().to_string()));
        let answer = host_runtime_exec("local", "dmux-host", &["probe".into()], None);
        set_local_home_for_test(None);
        set_bundled_runtime_for_test(None);
        let _ = std::fs::remove_dir_all(&home);
        assert!(matches!(answer, RuntimeExec::Unavailable { .. }), "{answer:?}");
    }

    #[test]
    fn a_packaged_public_app_finds_its_runtime_in_its_resources() {
        let root = std::env::temp_dir().join(format!("dmux-packaged-runtime-{}", std::process::id()));
        let contents = root.join("DMUX.app").join("Contents");
        let exe = contents.join("MacOS").join("DMUX");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, "").unwrap();
        let bare = packaged_runtime_dir(&exe);
        let core = contents.join("Resources").join("host-runtime").join("core");
        std::fs::create_dir_all(&core).unwrap();
        std::fs::write(core.join("dmux-host"), "#!/bin/sh\n").unwrap();
        let expected = std::fs::canonicalize(contents.join("Resources").join("host-runtime"))
            .unwrap()
            .display()
            .to_string();
        let found = packaged_runtime_dir(&exe);
        let public = bundled_runtime_dir_for(Some(&exe));
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(bare, None, "no host-runtime in the resources is no packaged copy");
        assert_eq!(found.as_deref(), Some(expected.as_str()));
        if std::env::var(BUNDLED_RUNTIME_ENV).is_err() {
            assert_eq!(public.as_deref(), Some(expected.as_str()));
        }
    }

    /// THE FIRST PROBE: with no host tools installed, This Mac's `dmux-host`
    /// runs from the app's own copy and answers; every other program, and
    /// every server, still runs the installed entry point.
    #[test]
    fn the_first_probe_runs_the_apps_own_copy() {
        let root = std::env::temp_dir().join(format!("dmux-bundled-runtime-{}", std::process::id()));
        let core = root.join("host-runtime").join("core");
        std::fs::create_dir_all(&core).unwrap();
        let program = core.join("dmux-host");
        std::fs::write(&program, "#!/bin/sh\nprintf '{\"verb\":\"%s\",\"from\":\"bundle\"}' \"$1\"\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let bundle = root.join("host-runtime").display().to_string();
        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        set_bundled_runtime_for_test(Some(Some(bundle.clone())));
        set_local_home_for_test(Some(home.display().to_string()));
        let answer = host_runtime_exec("local", "dmux-host", &["probe".into()], None);
        let pty = host_runtime_pty("local", "dmux-host", &["probe".into()]).unwrap();
        let other = local_runtime_command("dmux-lane", &["heal".into()]);
        let (digest, _) = server_bundle().unwrap().unwrap();
        let server = host_runtime_pty("dev@box.example", "dmux-host", &["probe".into()]).unwrap();
        set_local_home_for_test(None);
        set_bundled_runtime_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(
            answer,
            RuntimeExec::Ok { json: serde_json::json!({"verb": "probe", "from": "bundle"}), exit: Some(0) }
        );
        assert_eq!(pty.last().unwrap(), &format!("'{bundle}/core/dmux-host' 'probe'"));
        assert_eq!(other, "\"$HOME\"/.dmux/runtime/current/bin/dmux-lane 'heal'");
        assert_eq!(server.last().unwrap(), &server_bundle_run_line(&digest, &["probe".into()]));
    }

    #[test]
    fn a_visible_terminal_spawns_the_runtime_pty_argv_as_it_is() {
        set_local_home_for_test(Some("/Users/sam".to_string()));
        set_bundled_runtime_for_test(Some(None));
        let copy = vec!["copy-key".to_string(), "--key".to_string(), "/Users/sam/.ssh/dmux_ed25519.pub".to_string(),
            "--port".to_string(), "22".to_string(), "dev@server.example.com".to_string()];
        let admin = vec!["admin".to_string(), "python".to_string()];
        for (host, args) in [("local", &copy), ("dev@server.example.com", &admin), ("ssh -p 2222 dev@box.example", &admin)] {
            let options = runtime_pty_options(host, "dmux-host", args).unwrap();
            let (argv, fallback) = options.argv_with_fallback().unwrap();
            assert_eq!(argv, host_runtime_pty(host, "dmux-host", args).unwrap(), "{host}");
            assert!(fallback.is_none(), "{host}: a visible terminal never substitutes a transport");
            assert_eq!(options.cwd, std::path::PathBuf::from("/Users/sam"));
            let words = argv.join(" ");
            // Spelled in pieces, so the source scan in onboard/machines.rs
            // finds no such option anywhere in this file.
            for off in [
                format!("{}={}", "StrictHostKeyChecking", "no"),
                format!("{}={}", "UserKnownHostsFile", "/dev/null"),
                format!("{} {}", "UserKnownHostsFile", "/dev/null"),
            ] {
                assert!(!words.contains(&off), "{host}: {off} in {words}");
            }
            if host == "local" {
                assert_eq!(argv[0], ENV_BIN);
                assert!(argv.contains(&"HOME=/Users/sam".to_string()));
            } else {
                assert!(argv.contains(&"-t".to_string()), "{host}: {words}");
                assert!(argv.last().unwrap().ends_with("dmux-host 'admin' 'python'"), "{host}: {words}");
            }
        }
        assert!(runtime_pty_options("local", "dmux-host", &copy).is_ok(), "the copy line installs no tools");
        assert!(runtime_pty_options("dev@server.example.com", "sh", &[]).is_err());
        set_bundled_runtime_for_test(None);
        set_local_home_for_test(None);
    }

    #[test]
    fn a_server_gets_the_apps_bundle_and_runs_dmux_host_from_it() {
        let root = std::env::temp_dir().join(format!("dmux-server-bundle-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let core = root.join("app").join("host-runtime").join("core");
        std::fs::create_dir_all(&core).unwrap();
        std::fs::create_dir_all(root.join("app").join("scripts")).unwrap();
        std::fs::create_dir_all(root.join("app").join("tmux").join("linux-x64")).unwrap();
        std::fs::create_dir_all(root.join("app").join("tmux").join("darwin-universal")).unwrap();
        use std::os::unix::fs::PermissionsExt;
        let program = core.join("dmux-host");
        std::fs::write(&program, "#!/bin/sh\nprintf '{\"verb\":\"%s\",\"here\":\"%s\"}' \"$1\" \"$0\"\n").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(core.join("VERSION"), "0.3.0\n").unwrap();
        std::fs::write(root.join("app").join("scripts").join("lane-lifecycle.py"), "print('x')\n").unwrap();
        std::fs::write(root.join("app").join("tmux").join("linux-x64").join("tmux"), [0u8, 159, 146, 150, 255]).unwrap();
        std::fs::write(root.join("app").join("tmux").join("darwin-universal").join("tmux"), b"mac").unwrap();
        let files = server_bundle_files(&root.join("app").join("host-runtime").display().to_string()).unwrap();
        let names: Vec<&str> = files.iter().map(|f| f.rel.as_str()).collect();
        assert_eq!(
            names,
            vec!["host-runtime/core/VERSION", "host-runtime/core/dmux-host", "scripts/lane-lifecycle.py", "tmux/linux-x64/tmux"]
        );
        assert!(files[1].executable && !files[0].executable);
        let digest = server_bundle_digest(&files);
        assert_eq!(digest.len(), 16);
        let mut changed = files.clone();
        changed[0].bytes.push(b'\n');
        assert_ne!(server_bundle_digest(&changed), digest);

        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let sh = |line: &str, stdin: &str| {
            use std::io::Write;
            let mut child = std::process::Command::new("/bin/sh")
                .args(["-c", line])
                .env("HOME", &home)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
            child.wait_with_output().unwrap()
        };
        let run = server_bundle_run_line(&digest, &["probe".into()]);
        assert_eq!(sh(&run, "").status.code(), Some(BUNDLE_ABSENT));
        // A stale copy from an older app is replaced, not kept beside.
        let stale = home.join(SERVER_BUNDLE_DIR).join("0000000000000000");
        std::fs::create_dir_all(&stale).unwrap();
        let upload = sh("/bin/sh -s", &server_bundle_script(&digest, &files));
        assert!(upload.status.success());
        let copy = home.join(SERVER_BUNDLE_DIR).join(&digest);
        assert!(copy.join(".complete").is_file());
        assert!(!stale.exists());
        for file in &files {
            assert_eq!(std::fs::read(copy.join(&file.rel)).unwrap(), file.bytes, "{}", file.rel);
        }
        let mode = std::fs::metadata(copy.join("host-runtime/core/dmux-host")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
        let out = sh(&run, "");
        assert!(out.status.success());
        let said: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(said["verb"], "probe");
        assert_eq!(said["here"], copy.join("host-runtime/core/dmux-host").display().to_string());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_the_public_edition_sends_a_bundle() {
        let root = std::env::temp_dir().join(format!("dmux-server-bundle-edition-{}", std::process::id()));
        let core = root.join("host-runtime").join("core");
        std::fs::create_dir_all(&core).unwrap();
        std::fs::write(core.join("dmux-host"), "#!/bin/sh\n").unwrap();
        set_bundled_runtime_for_test(Some(Some(root.join("host-runtime").display().to_string())));
        let (digest, _) = server_bundle().unwrap().unwrap();
        let public = host_runtime_pty("dev@box.example", "dmux-host", &["admin".into(), "python".into()]).unwrap();
        assert_eq!(public.last().unwrap(), &server_bundle_run_line(&digest, &["admin".into(), "python".into()]));
        assert!(public.contains(&"-t".to_string()));
        let lane = host_runtime_pty("dev@box.example", "dmux-lane", &["list".into()]).unwrap();
        assert_eq!(lane.last().unwrap(), "\"$HOME\"/.dmux/runtime/current/bin/dmux-lane 'list'");
        set_bundled_runtime_for_test(None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_runtime_programs_run() {
        for program in RUNTIME_PROGRAMS {
            assert_eq!(runtime_program_refusal(program), None);
        }
        assert!(runtime_program_refusal("bash").is_some());
        assert!(runtime_program_refusal("dmux-host; rm -rf ~").is_some());
        match host_runtime_exec("user@192.0.2.4", "rm", &[], None) {
            RuntimeExec::Refused { .. } => {}
            other => panic!("expected a refusal, got {other:?}"),
        }
        assert!(host_runtime_pty("user@192.0.2.4", "sh", &[]).is_err());
    }

    #[test]
    fn remote_command_quotes_every_argument() {
        let line = runtime_remote_command("dmux-host", &["probe".into(), "it's".into()]);
        assert_eq!(line, "\"$HOME\"/.dmux/runtime/current/bin/dmux-host 'probe' 'it'\\''s'");
    }

    #[test]
    fn an_answer_is_json_or_a_failure() {
        assert_eq!(
            runtime_answer(true, Some(0), "{\"ok\":true}\n", ""),
            RuntimeExec::Ok { json: serde_json::json!({"ok": true}), exit: Some(0) }
        );
        assert!(matches!(runtime_answer(true, Some(0), "done", ""), RuntimeExec::Failed { .. }));
        assert!(matches!(runtime_answer(false, Some(127), "", "not found"), RuntimeExec::Unavailable { .. }));
        // A verify that failed a check still answers with its results.
        assert_eq!(
            runtime_answer(false, Some(1), "{\"checks\":[]}", ""),
            RuntimeExec::Ok { json: serde_json::json!({"checks": []}), exit: Some(1) }
        );
    }

    #[test]
    fn blank_host_refused_before_any_process_in_public() {
        match host_runtime_exec("", "dmux-host", &[], None) {
            RuntimeExec::Refused { detail } => {
                assert_eq!(detail, crate::edition::CHOOSE_A_MACHINE)
            }
            other => panic!("expected a refusal, got {other:?}"),
        }
        assert_eq!(host_runtime_pty("  ", "dmux-host", &[]), Err(crate::edition::CHOOSE_A_MACHINE.to_string()));
    }
}
