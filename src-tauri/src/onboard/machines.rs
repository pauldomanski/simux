//! Onboarding Track 1: This Mac and servers (DESIGN.md S0 to S9).
//!
//! Stage 0 registered every command with a stub body that answers
//! `unavailable`. Each stage fills in its own: T1.1 the app's location, the
//! move to Applications, the Mac's facts and the System Settings doors; T1.5
//! the SSH doors (a server's config hosts, reach, host key, known_hosts line
//! and keys).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use super::{data_dir, Outcome};

/// The oldest macOS DMUX supports: Claude Code's own floor (macOS 13.0, its
/// setup page, read 2026-09-26). Tauri 2 needs 10.15 and Codex states none, so
/// Claude Code decides. Recorded beside the pins in
/// `host-runtime/core/manifest.json`, and a test holds the two equal.
/// Welcome decides with the webview's own copy; outside tests nothing here
/// reads this one, so a release build would call it unused.
#[cfg_attr(not(test), allow(dead_code))]
pub const MACOS_MINIMUM_MAJOR: u32 = 13;

/// Where DMUX is running from (S0). Mirrors `AppLocation` in `types.ts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLocation {
    pub path: String,
    /// Whether DMUX is running from an app bundle at all. A development build
    /// is not, and is never offered the move.
    pub is_bundle: bool,
    pub in_applications: bool,
    pub translocated: bool,
    pub on_disk_image: bool,
}

/// The `.app` bundle an executable lives in:
/// `/Applications/SIMUX.app/Contents/MacOS/DMUX` is `/Applications/SIMUX.app`.
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let is_bundle = macos.file_name()? == "MacOS"
        && contents.file_name()? == "Contents"
        && bundle.extension().map(|e| e == "app").unwrap_or(false);
    is_bundle.then(|| bundle.to_path_buf())
}

/// Where a bundle is, read from its path alone.
pub fn classify_location(exe: &Path, home: Option<&Path>) -> AppLocation {
    let Some(bundle) = bundle_of(exe) else {
        return AppLocation {
            path: exe.display().to_string(),
            is_bundle: false,
            in_applications: false,
            translocated: false,
            on_disk_image: false,
        };
    };
    let parent = bundle.parent().map(Path::to_path_buf).unwrap_or_default();
    let user_apps = home.map(|h| h.join("Applications"));
    let in_applications = parent == Path::new("/Applications") || Some(&parent) == user_apps.as_ref();
    let text = bundle.display().to_string();
    AppLocation {
        path: text.clone(),
        is_bundle: true,
        in_applications,
        // macOS runs an app opened in place from Downloads or a disk image
        // from a random read only mirror under this folder.
        translocated: text.contains("/AppTranslocation/"),
        on_disk_image: text.starts_with("/Volumes/"),
    }
}

fn home_dir() -> Option<PathBuf> {
    std::env::var("HOME").ok().filter(|h| !h.trim().is_empty()).map(PathBuf::from)
}

/// Where the move puts DMUX: `/Applications` when this user can write there,
/// else `~/Applications`, which needs no administrator.
pub fn move_destination(bundle: &Path, applications_writable: bool, home: &Path) -> PathBuf {
    let name = bundle.file_name().map(|n| n.to_os_string()).unwrap_or_else(|| "SIMUX.app".into());
    if applications_writable {
        Path::new("/Applications").join(name)
    } else {
        home.join("Applications").join(name)
    }
}

fn writable_dir(dir: &Path) -> bool {
    let probe = dir.join(format!(".dmux-write-probe-{}", std::process::id()));
    match std::fs::write(&probe, b"") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// The sentence the move answers when a copy is already where it would go.
pub const ALREADY_IN_APPLICATIONS: &str =
    "A copy of SIMUX is already in Applications. Quit this one and open that one.";

/// What S1 and S2 check. Mirrors `MacFacts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacFacts {
    pub macos_version: String,
    pub macos_major: u32,
    pub arch: String,
    pub data_dir: String,
    pub data_dir_writable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_dir_detail: Option<String>,
    pub free_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Moved {
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigHost {
    pub alias: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReachResult {
    pub stage: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyScan {
    pub key_type: String,
    pub fingerprint: String,
    pub known: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_fingerprint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KnownHostsAdded {
    pub added: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKey {
    pub name: String,
    pub path: String,
    pub key_type: String,
    pub fingerprint: String,
    pub public_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyProbe {
    pub signed_in: bool,
    pub key_name: String,
    pub detail: String,
}

#[tauri::command(async)]
pub fn onboard_app_location() -> Outcome<AppLocation> {
    match std::env::current_exe() {
        Ok(exe) => Outcome::Ok { value: classify_location(&exe, home_dir().as_deref()) },
        Err(err) => Outcome::failed(format!("SIMUX couldn't tell where it is running from: {err}")),
    }
}

/// S0: copy DMUX into Applications with `ditto` (which keeps the bundle's
/// signature and attributes whole), put the old copy in the Trash when it can
/// be moved, relaunch the new copy, and quit this one.
#[tauri::command(async)]
pub fn onboard_move_to_applications(app: tauri::AppHandle) -> Outcome<Moved> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::MoveToApplications) { return Outcome::refused(sentence); }
    if !cfg!(target_os = "macos") {
        return Outcome::unavailable("Moving SIMUX is only needed on a Mac.");
    }
    let exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(err) => return Outcome::failed(format!("SIMUX couldn't tell where it is running from: {err}")),
    };
    let Some(home) = home_dir() else { return Outcome::failed("HOME is not set.") };
    let location = classify_location(&exe, Some(&home));
    let Some(bundle) = bundle_of(&exe) else {
        return Outcome::refused("This copy of SIMUX isn't an app bundle, so there is nothing to move.");
    };
    if location.in_applications {
        return Outcome::Ok { value: Moved { path: location.path } };
    }
    let writable = writable_dir(Path::new("/Applications"));
    let destination = move_destination(&bundle, writable, &home);
    if destination.exists() {
        return Outcome::refused(ALREADY_IN_APPLICATIONS);
    }
    if let Some(parent) = destination.parent() {
        if let Err(err) = std::fs::create_dir_all(parent) {
            return Outcome::failed(format!("SIMUX couldn't create {}: {err}", parent.display()));
        }
    }
    let copied = std::process::Command::new("/usr/bin/ditto").arg(&bundle).arg(&destination).output();
    match copied {
        Ok(out) if out.status.success() => {}
        Ok(out) => {
            let _ = std::fs::remove_dir_all(&destination);
            return Outcome::Failed {
                detail: "SIMUX couldn't copy itself into Applications.".to_string(),
                exit: out.status.code(),
                stderr: Some(String::from_utf8_lossy(&out.stderr).into_owned()),
            };
        }
        Err(err) => return Outcome::failed(format!("SIMUX couldn't run ditto: {err}")),
    }
    // The old copy goes to the Trash when it is an ordinary file this user
    // owns. A disk image and a translocated mirror are read only, so they stay.
    if !location.on_disk_image && !location.translocated {
        let trash = home.join(".Trash").join(bundle.file_name().unwrap_or_default());
        if !trash.exists() {
            let _ = std::fs::rename(&bundle, &trash);
        }
    }
    let path = destination.display().to_string();
    if let Err(err) = std::process::Command::new("/usr/bin/open").arg("-n").arg(&destination).spawn() {
        return Outcome::failed(format!("SIMUX was copied to {path} but couldn't open it: {err}"));
    }
    // Setup has written nothing that a quit could lose, so the old copy exits
    // once the new one has been asked to open.
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        handle.exit(0);
    });
    Outcome::Ok { value: Moved { path } }
}

/// `14.6.1` is major 14. Anything unreadable is 0, which is under the floor
/// and is said as the version string itself.
pub fn macos_major(version: &str) -> u32 {
    version.trim().split('.').next().and_then(|m| m.parse().ok()).unwrap_or(0)
}

/// The data folder DMUX saves into, made if missing, then written and read
/// back with a probe file.
pub fn data_dir_check(dir: &Path) -> (bool, Option<String>) {
    if let Err(err) = std::fs::create_dir_all(dir) {
        return (false, Some(format!("{}: {err}", dir.display())));
    }
    let probe = dir.join(".dmux-write-probe");
    match std::fs::write(&probe, b"dmux") {
        Ok(()) => {
            let back = std::fs::read(&probe).ok();
            let _ = std::fs::remove_file(&probe);
            if back.as_deref() == Some(b"dmux".as_slice()) {
                (true, None)
            } else {
                (false, Some(format!("{}: a test file did not read back", dir.display())))
            }
        }
        Err(err) => (false, Some(format!("{}: {err}", dir.display()))),
    }
}

#[cfg(unix)]
pub fn free_bytes(path: &Path) -> Option<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a valid NUL terminated path and `stat` is a writable
    // statvfs the call fills in.
    let rc = unsafe { libc::statvfs(c.as_ptr(), &mut stat) };
    (rc == 0).then(|| (stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
}

#[cfg(not(unix))]
pub fn free_bytes(_path: &Path) -> Option<u64> {
    None
}

fn command_line(program: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(program).args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// The Mac's hardware, not this binary's slice: an Intel slice running under
/// Rosetta is still on Apple silicon.
fn hardware_arch() -> String {
    match command_line("/usr/sbin/sysctl", &["-n", "hw.optional.arm64"]).as_deref() {
        Some("1") => "arm64".to_string(),
        _ if std::env::consts::ARCH == "aarch64" => "arm64".to_string(),
        _ => std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command(async)]
pub fn onboard_mac_facts() -> Outcome<MacFacts> {
    if !cfg!(target_os = "macos") {
        return Outcome::unavailable("This check only runs on a Mac.");
    }
    let Some(dir) = data_dir() else { return Outcome::failed("HOME is not set.") };
    let macos_version = command_line("/usr/bin/sw_vers", &["-productVersion"]).unwrap_or_default();
    let (data_dir_writable, data_dir_detail) = data_dir_check(&dir);
    Outcome::Ok {
        value: MacFacts {
            macos_major: macos_major(&macos_version),
            macos_version,
            arch: hardware_arch(),
            data_dir: dir.display().to_string(),
            data_dir_writable,
            data_dir_detail,
            free_bytes: home_dir().and_then(|h| free_bytes(&h)),
        },
    }
}

/// The System Settings panes setup may open, by name. Anything else is refused.
pub fn settings_url(pane: &str) -> Option<&'static str> {
    match pane {
        "software-update" => Some("x-apple.systempreferences:com.apple.Software-Update-Settings.extension"),
        "privacy" => Some("x-apple.systempreferences:com.apple.preference.security?Privacy"),
        "files-and-folders" => {
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")
        }
        _ => None,
    }
}

/// Open one System Settings pane (S1's OPEN SOFTWARE UPDATE; S13's OPEN
/// PRIVACY SETTINGS).
#[tauri::command(async)]
pub fn onboard_open_system_settings(pane: String) -> Outcome<bool> {
    let Some(url) = settings_url(&pane) else {
        return Outcome::refused(format!("{pane:?} is not a settings page setup opens"));
    };
    if !cfg!(target_os = "macos") {
        return Outcome::unavailable("System Settings is only on a Mac.");
    }
    match std::process::Command::new("/usr/bin/open").arg(url).status() {
        Ok(status) if status.success() => Outcome::Ok { value: true },
        Ok(status) => Outcome::failed(format!("System Settings didn't open (exit {:?}).", status.code())),
        Err(err) => Outcome::failed(format!("System Settings didn't open: {err}")),
    }
}

/* ---------- T1.5: a Linux server over SSH (DESIGN.md S5 to S7) ----------
 *
 * HOST KEY CHECKING IS NEVER DISABLED. Nothing here passes an option that
 * turns it off or points ssh at an empty known hosts file; a test reads this
 * file and fails if one appears. The only write to `known_hosts` is
 * [`known_hosts_add_in`], which the webview calls after the person pressed
 * TRUST THIS SERVER (or confirmed "I rebuilt this server" by typing the
 * server's name), and it refuses a changed key unless that confirmation came
 * with it. The fingerprint the person was shown is checked against a fresh
 * scan, so the line written is the key they trusted, never one the webview
 * handed over.
 *
 * Every function that touches `~/.ssh` has an `_in` twin that takes the folder
 * and the programs as arguments, which is the testable seam: the tests run in a
 * temporary folder and never read or write the real one.
 */

/// ssh's own tools, found on the app's PATH (`/usr/bin` on a Mac). An
/// environment override wins when it says something, as `DMUX_SSH_BIN` does.
fn ssh_tool(var: &str, default: &str) -> String {
    std::env::var(var).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| default.to_string())
}

fn keygen_bin() -> String {
    ssh_tool("DMUX_SSH_KEYGEN_BIN", "ssh-keygen")
}

fn keyscan_bin() -> String {
    ssh_tool("DMUX_SSH_KEYSCAN_BIN", "ssh-keyscan")
}

fn ssh_dir() -> Option<PathBuf> {
    home_dir().map(|home| home.join(".ssh"))
}

/// What one program said.
#[derive(Debug, Clone, PartialEq)]
pub struct Ran {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Run a program with an optional stdin and a deadline; a blown deadline kills
/// it and says so. stdin is closed when there is none, so nothing can prompt.
pub fn run_program(program: &str, args: &[String], stdin: Option<&str>, timeout: Duration) -> Result<Ran, String> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let mut child = Command::new(program)
        .args(args)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("{program} didn't start: {err}"))?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        let bytes = text.as_bytes().to_vec();
        std::thread::spawn(move || {
            use std::io::Write;
            let _ = pipe.write_all(&bytes);
        });
    }
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = out.as_mut() {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    let err_reader = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = err.as_mut() {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if std::time::Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{program} didn't finish within {} seconds", timeout.as_secs()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(err) => return Err(format!("{program}: {err}")),
        }
    };
    Ok(Ran {
        code: status.code(),
        stdout: out_reader.join().unwrap_or_default(),
        stderr: err_reader.join().unwrap_or_default(),
    })
}

/* ----- S5: the hosts ~/.ssh/config names ----- */

/// A config alias DMUX offers as a chip: a plain word ssh can take as a
/// target. Patterns (`*`, `?`, `!`) are rules, not hosts.
fn chip_alias(pattern: &str) -> bool {
    !pattern.is_empty()
        && !pattern.starts_with('-')
        && pattern.chars().all(|c| c.is_ascii_alphanumeric() || "._-@:[]".contains(c))
}

/// The hosts an ssh config names, each with the HostName, User and Port its
/// own `Host` block sets. The first value wins, as it does for ssh. `Match`
/// blocks and wildcard patterns name no host; `Include` is not followed.
pub fn parse_ssh_config(text: &str) -> Vec<SshConfigHost> {
    let mut hosts: Vec<SshConfigHost> = Vec::new();
    let mut current: Vec<usize> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let split = line.find(|c: char| c.is_whitespace() || c == '=').unwrap_or(line.len());
        let keyword = line[..split].to_ascii_lowercase();
        let value = line[split..].trim_start_matches(|c: char| c.is_whitespace() || c == '=').trim();
        let value = value.trim_matches('"');
        match keyword.as_str() {
            "host" => {
                current.clear();
                for pattern in value.split_whitespace() {
                    if !chip_alias(pattern) {
                        continue;
                    }
                    let index = match hosts.iter().position(|h| h.alias == pattern) {
                        Some(index) => index,
                        None => {
                            hosts.push(SshConfigHost { alias: pattern.to_string(), host_name: None, user: None, port: None });
                            hosts.len() - 1
                        }
                    };
                    current.push(index);
                }
            }
            "match" => current.clear(),
            "hostname" | "user" | "port" => {
                for &index in &current {
                    let host = &mut hosts[index];
                    match keyword.as_str() {
                        "hostname" if host.host_name.is_none() => host.host_name = Some(value.to_string()),
                        "user" if host.user.is_none() => host.user = Some(value.to_string()),
                        "port" if host.port.is_none() => host.port = value.parse().ok(),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    hosts
}

pub fn ssh_config_hosts_in(dir: &Path) -> Vec<SshConfigHost> {
    std::fs::read_to_string(dir.join("config")).map(|text| parse_ssh_config(&text)).unwrap_or_default()
}

#[tauri::command(async)]
pub fn onboard_ssh_config_hosts() -> Outcome<Vec<SshConfigHost>> {
    let Some(dir) = ssh_dir() else { return Outcome::failed("HOME is not set.") };
    Outcome::Ok { value: ssh_config_hosts_in(&dir) }
}

/* ----- S5: does the server answer ----- */

/// How long each reach check waits: the name, the port, SSH's first line.
pub const REACH_TIMEOUT: Duration = Duration::from_secs(5);

/// An address a person typed, safe to hand to the resolver and to ssh: no
/// spaces, no leading dash, nothing a shell or ssh reads as syntax.
pub fn address_is_plain(address: &str) -> bool {
    !address.is_empty()
        && address.len() <= 253
        && !address.starts_with('-')
        && address.chars().all(|c| c.is_ascii_alphanumeric() || ".-_:[]%".contains(c))
}

/// Whether this machine has a route out at all. A UDP connect sends nothing;
/// it only asks the kernel for a route.
fn has_route() -> bool {
    std::net::UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.50:53")).is_ok()
}

/// What the port said when DMUX connected to it.
#[derive(Debug, Clone, PartialEq)]
pub enum PortAnswer {
    /// It accepted, and its first line was this (empty when it said nothing).
    Banner(String),
    Refused,
    Silent,
    Unreachable,
}

/// The verdict, in the order DMUX checks and with the first failure named
/// (DESIGN.md S5).
pub fn reach_verdict(resolved: bool, route: bool, answers: &[PortAnswer]) -> ReachResult {
    let say = |stage: &str, detail: &str| ReachResult { stage: stage.to_string(), detail: detail.to_string() };
    if !resolved {
        return if route { say("resolve", "the name did not resolve") } else { say("offline", "no route out") };
    }
    if let Some(line) = answers.iter().find_map(|a| match a {
        PortAnswer::Banner(line) if line.starts_with("SSH-") => Some(line.clone()),
        _ => None,
    }) {
        return say("ok", &line);
    }
    if let Some(line) = answers.iter().find_map(|a| match a {
        PortAnswer::Banner(line) => Some(line.clone()),
        _ => None,
    }) {
        return say("ssh", &format!("the port answered without SSH: {line}"));
    }
    if answers.iter().any(|a| *a == PortAnswer::Refused) {
        return say("refused", "the connection was refused");
    }
    if !route && answers.iter().all(|a| *a == PortAnswer::Unreachable) {
        return say("offline", "no route out");
    }
    say("port", "the port did not answer")
}

/// Connect to one address and read the first line it sends.
pub fn port_answer(addr: &std::net::SocketAddr, timeout: Duration) -> PortAnswer {
    use std::io::{ErrorKind, Read};
    match std::net::TcpStream::connect_timeout(addr, timeout) {
        Ok(mut stream) => {
            let _ = stream.set_read_timeout(Some(timeout));
            let mut buf = [0u8; 256];
            let n = stream.read(&mut buf).unwrap_or(0);
            let text = String::from_utf8_lossy(&buf[..n]);
            PortAnswer::Banner(text.lines().next().unwrap_or("").trim().to_string())
        }
        Err(err) if err.kind() == ErrorKind::ConnectionRefused => PortAnswer::Refused,
        Err(err) if err.raw_os_error() == Some(libc::ENETUNREACH) || err.raw_os_error() == Some(libc::EHOSTUNREACH) => {
            PortAnswer::Unreachable
        }
        Err(_) => PortAnswer::Silent,
    }
}

pub fn server_reach(address: &str, port: u16, timeout: Duration) -> ReachResult {
    use std::net::ToSocketAddrs;
    let (tx, rx) = std::sync::mpsc::channel();
    let target = (address.trim_matches(|c| c == '[' || c == ']').to_string(), port);
    std::thread::spawn(move || {
        let _ = tx.send(target.to_socket_addrs().map(|addrs| addrs.collect::<Vec<_>>()));
    });
    let addrs = match rx.recv_timeout(timeout) {
        Ok(Ok(addrs)) if !addrs.is_empty() => addrs,
        _ => return reach_verdict(false, has_route(), &[]),
    };
    let answers: Vec<PortAnswer> = addrs.iter().take(4).map(|addr| port_answer(addr, timeout)).collect();
    let route = answers.iter().any(|a| *a != PortAnswer::Unreachable) || has_route();
    reach_verdict(true, route, &answers)
}

#[tauri::command(async)]
pub fn onboard_server_reach(address: String, port: u16) -> Outcome<ReachResult> {
    let address = address.trim().to_string();
    if !address_is_plain(&address) || port == 0 {
        return Outcome::refused("That isn't a server address SIMUX can use.");
    }
    Outcome::Ok { value: server_reach(&address, port, REACH_TIMEOUT) }
}

/* ----- S6: the server's host key ----- */

/// How `known_hosts` names a server: the bare address on port 22, else
/// `[address]:port`, exactly as ssh writes and looks it up.
pub fn known_hosts_name(address: &str, port: u16) -> String {
    let bare = address.trim_matches(|c| c == '[' || c == ']');
    if port == 22 {
        bare.to_string()
    } else {
        format!("[{bare}]:{port}")
    }
}

/// One key: its type word (`ssh-ed25519`) and its base64 blob.
#[derive(Debug, Clone, PartialEq)]
pub struct PublicKey {
    pub kind: String,
    pub blob: String,
}

impl PublicKey {
    pub fn line(&self) -> String {
        format!("{} {}", self.kind, self.blob)
    }
}

/// The key type words ssh-keyscan and known_hosts use, in the order DMUX
/// prefers to show one.
const KEY_ORDER: &[&str] = &["ssh-ed25519", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", "ssh-rsa"];

fn key_rank(kind: &str) -> usize {
    KEY_ORDER.iter().position(|k| *k == kind).unwrap_or(KEY_ORDER.len())
}

/// Read `host type blob` lines (ssh-keyscan's output, or `ssh-keygen -F`'s),
/// skipping comments and marked lines.
pub fn parse_key_lines(text: &str) -> Vec<PublicKey> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#') && !line.starts_with('@'))
        .filter_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            (words.len() >= 3).then(|| PublicKey { kind: words[1].to_string(), blob: words[2].to_string() })
        })
        .collect()
}

/// `ssh-keyscan`: the keys a server offers now. Never a connection that signs
/// in; the scan only reads what the server presents.
pub fn scan_keys_with(keyscan: &str, address: &str, port: u16) -> Result<Vec<PublicKey>, String> {
    let args: Vec<String> = ["-T", "5", "-p", &port.to_string(), "-t", "ed25519,ecdsa,rsa", address]
        .iter()
        .map(|w| w.to_string())
        .collect();
    let ran = run_program(keyscan, &args, None, Duration::from_secs(20))?;
    let mut keys = parse_key_lines(&ran.stdout);
    keys.sort_by_key(|k| key_rank(&k.kind));
    if keys.is_empty() {
        return Err(format!("the server offered no host key: {}", ran.stderr.trim()));
    }
    Ok(keys)
}

/// A key's fingerprint the way ssh prints it: (`SHA256:...`, `ED25519`).
pub fn fingerprint_with(keygen: &str, key: &PublicKey) -> Result<(String, String), String> {
    let args: Vec<String> = ["-l", "-E", "sha256", "-f", "-"].iter().map(|w| w.to_string()).collect();
    let ran = run_program(keygen, &args, Some(&format!("{}\n", key.line())), Duration::from_secs(10))?;
    let line = ran.stdout.lines().next().unwrap_or("").trim().to_string();
    let words: Vec<&str> = line.split_whitespace().collect();
    let fingerprint = words.get(1).filter(|w| w.starts_with("SHA256:")).map(|w| w.to_string());
    let kind = words.last().map(|w| w.trim_matches(|c| c == '(' || c == ')').to_string());
    match (fingerprint, kind) {
        (Some(fingerprint), Some(kind)) if ran.code == Some(0) => Ok((fingerprint, kind)),
        _ => Err(format!("ssh-keygen couldn't read the key: {}", ran.stderr.trim())),
    }
}

/// The keys `known_hosts` saved for a server, through `ssh-keygen -F`, which
/// also finds hashed lines.
pub fn saved_keys_with(keygen: &str, known_hosts: &Path, name: &str) -> Result<Vec<PublicKey>, String> {
    if !known_hosts.exists() {
        return Ok(Vec::new());
    }
    let args = vec!["-F".to_string(), name.to_string(), "-f".to_string(), known_hosts.display().to_string()];
    let ran = run_program(keygen, &args, None, Duration::from_secs(10))?;
    match ran.code {
        Some(0) => Ok(parse_key_lines(&ran.stdout)),
        Some(1) => Ok(Vec::new()),
        _ => Err(format!("ssh-keygen couldn't read known_hosts: {}", ran.stderr.trim())),
    }
}

/// A scanned key, fingerprinted, with what this Mac saved for the server.
#[derive(Debug, Clone, PartialEq)]
pub struct Judged {
    pub key: PublicKey,
    pub scan: HostKeyScan,
}

/// Judge the server's keys against the saved ones. A saved key of the same
/// type decides: equal is `match`, different is `changed`. With nothing saved
/// the server is `new`. Saved keys of only other types count as changed,
/// because ssh would refuse the key the server offers now.
pub fn judge_with(keygen: &str, scanned: &[PublicKey], saved: &[PublicKey]) -> Result<Judged, String> {
    let print = |key: &PublicKey| fingerprint_with(keygen, key);
    let first = scanned.first().ok_or("the server offered no host key")?;
    if saved.is_empty() {
        let (fingerprint, kind) = print(first)?;
        return Ok(Judged {
            key: first.clone(),
            scan: HostKeyScan { key_type: kind, fingerprint, known: "new".to_string(), saved_fingerprint: None },
        });
    }
    for key in scanned {
        if let Some(saved_key) = saved.iter().find(|s| s.kind == key.kind) {
            let (fingerprint, kind) = print(key)?;
            if saved_key.blob == key.blob {
                return Ok(Judged {
                    key: key.clone(),
                    scan: HostKeyScan { key_type: kind, fingerprint, known: "match".to_string(), saved_fingerprint: None },
                });
            }
            let (was, _) = print(saved_key)?;
            return Ok(Judged {
                key: key.clone(),
                scan: HostKeyScan { key_type: kind, fingerprint, known: "changed".to_string(), saved_fingerprint: Some(was) },
            });
        }
    }
    let (fingerprint, kind) = print(first)?;
    let (was, _) = print(&saved[0])?;
    Ok(Judged {
        key: first.clone(),
        scan: HostKeyScan { key_type: kind, fingerprint, known: "changed".to_string(), saved_fingerprint: Some(was) },
    })
}

pub fn host_key_scan_in(dir: &Path, keygen: &str, keyscan: &str, address: &str, port: u16) -> Result<Judged, String> {
    let scanned = scan_keys_with(keyscan, address, port)?;
    let saved = saved_keys_with(keygen, &dir.join("known_hosts"), &known_hosts_name(address, port))?;
    judge_with(keygen, &scanned, &saved)
}

#[tauri::command(async)]
pub fn onboard_host_key_scan(address: String, port: u16) -> Outcome<HostKeyScan> {
    let address = address.trim().to_string();
    if !address_is_plain(&address) || port == 0 {
        return Outcome::refused("That isn't a server address SIMUX can use.");
    }
    let Some(dir) = ssh_dir() else { return Outcome::failed("HOME is not set.") };
    match host_key_scan_in(&dir, &keygen_bin(), &keyscan_bin(), &address, port) {
        Ok(judged) => Outcome::Ok { value: judged.scan },
        Err(detail) => Outcome::failed(detail),
    }
}

/// The sentence a changed key is refused with (DESIGN.md S6).
pub const IDENTITY_CHANGED: &str = "This server's identity changed.";
/// The server offers a key other than the one the person was shown.
pub const NOT_THE_KEY_SHOWN: &str = "The server's key isn't the one you checked.";

/// Make `~/.ssh` when it is missing, private, as ssh expects.
fn ensure_ssh_dir(dir: &Path) -> Result<(), String> {
    if dir.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(dir).map_err(|err| format!("{}: {err}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|err| format!("{}: {err}", dir.display()))?;
    }
    Ok(())
}

/// Append exactly one line to `known_hosts`, making the file (mode 0600) when
/// it is missing and ending an unterminated last line first.
pub fn append_known_host(path: &Path, line: &str) -> Result<(), String> {
    use std::io::Write;
    let needs_newline = std::fs::read(path).map(|b| !b.is_empty() && !b.ends_with(b"\n")).unwrap_or(false);
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|err| format!("{}: {err}", path.display()))?;
    let text = format!("{}{}\n", if needs_newline { "\n" } else { "" }, line.trim_end());
    file.write_all(text.as_bytes()).map_err(|err| format!("{}: {err}", path.display()))
}

/// S6's one write. Scan again, find the key whose fingerprint the person was
/// shown, and then: nothing to do when it is already saved; one line when the
/// server is new; a refusal when the saved key differs, unless `replace` (the
/// typed "I rebuilt this server"), which removes only that server's lines and
/// adds the new one.
pub fn known_hosts_add_in(
    dir: &Path,
    keygen: &str,
    keyscan: &str,
    address: &str,
    port: u16,
    fingerprint: &str,
    replace: bool,
) -> Outcome<KnownHostsAdded> {
    let scanned = match scan_keys_with(keyscan, address, port) {
        Ok(keys) => keys,
        Err(detail) => return Outcome::failed(detail),
    };
    let mut shown = None;
    for key in &scanned {
        match fingerprint_with(keygen, key) {
            Ok((print, _)) if print == fingerprint.trim() => {
                shown = Some(key.clone());
                break;
            }
            Ok(_) => {}
            Err(detail) => return Outcome::failed(detail),
        }
    }
    let Some(key) = shown else { return Outcome::refused(NOT_THE_KEY_SHOWN) };
    let known_hosts = dir.join("known_hosts");
    let name = known_hosts_name(address, port);
    let saved = match saved_keys_with(keygen, &known_hosts, &name) {
        Ok(saved) => saved,
        Err(detail) => return Outcome::failed(detail),
    };
    if saved.iter().any(|s| *s == key) {
        return Outcome::Ok { value: KnownHostsAdded { added: false } };
    }
    if !saved.is_empty() {
        if !replace {
            return Outcome::refused(IDENTITY_CHANGED);
        }
        let args = vec!["-R".to_string(), name.clone(), "-f".to_string(), known_hosts.display().to_string()];
        match run_program(keygen, &args, None, Duration::from_secs(10)) {
            Ok(ran) if ran.code == Some(0) => {}
            Ok(ran) => return Outcome::failed(format!("ssh-keygen couldn't remove the old key: {}", ran.stderr.trim())),
            Err(detail) => return Outcome::failed(detail),
        }
    }
    if let Err(detail) = ensure_ssh_dir(dir).and_then(|()| append_known_host(&known_hosts, &format!("{name} {}", key.line()))) {
        return Outcome::failed(detail);
    }
    Outcome::Ok { value: KnownHostsAdded { added: true } }
}

#[tauri::command(async)]
pub fn onboard_known_hosts_add(
    address: String,
    port: u16,
    fingerprint: String,
    replace: bool,
) -> Outcome<KnownHostsAdded> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::SshFolder) { return Outcome::refused(sentence); }
    let address = address.trim().to_string();
    if !address_is_plain(&address) || port == 0 {
        return Outcome::refused("That isn't a server address SIMUX can use.");
    }
    let Some(dir) = ssh_dir() else { return Outcome::failed("HOME is not set.") };
    known_hosts_add_in(&dir, &keygen_bin(), &keyscan_bin(), &address, port, &fingerprint, replace)
}

/* ----- S7: keys ----- */

/// The key setup makes when the person has none it can use. The screen names
/// it when it asks for the key, so only the tests read this copy.
#[cfg(test)]
pub const DMUX_KEY: &str = "dmux_ed25519";

/// A key file name: letters, digits, dot, dash and underscore, not hidden.
pub fn key_name_is_plain(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// One key pair in the folder: the private key and its `.pub` beside it.
pub fn read_key(keygen: &str, private: &Path) -> Result<SshKey, String> {
    let public_path = PathBuf::from(format!("{}.pub", private.display()));
    let text = std::fs::read_to_string(&public_path).map_err(|err| format!("{}: {err}", public_path.display()))?;
    let public_key = text.lines().next().unwrap_or("").trim().to_string();
    let words: Vec<&str> = public_key.split_whitespace().collect();
    if words.len() < 2 {
        return Err(format!("{} holds no public key", public_path.display()));
    }
    let key = PublicKey { kind: words[0].to_string(), blob: words[1].to_string() };
    let (fingerprint, key_type) = fingerprint_with(keygen, &key)?;
    Ok(SshKey {
        name: private.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        path: private.display().to_string(),
        key_type,
        fingerprint,
        public_key,
    })
}

/// Every key pair in the folder, by name. A `.pub` with no private key beside
/// it is someone else's key and is not offered.
pub fn ssh_key_list_in(dir: &Path, keygen: &str) -> Vec<SshKey> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut keys: Vec<SshKey> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let stem = name.strip_suffix(".pub")?.to_string();
            let private = dir.join(&stem);
            (key_name_is_plain(&stem) && private.is_file()).then_some(private)
        })
        .filter_map(|private| read_key(keygen, &private).ok())
        .collect();
    keys.sort_by(|a, b| a.name.cmp(&b.name));
    keys
}

#[tauri::command(async)]
pub fn onboard_ssh_key_list() -> Outcome<Vec<SshKey>> {
    let Some(dir) = ssh_dir() else { return Outcome::failed("HOME is not set.") };
    Outcome::Ok { value: ssh_key_list_in(&dir, &keygen_bin()) }
}

/// The argv that makes a new ed25519 key, with no passphrase prompt.
pub fn key_create_argv(path: &Path) -> Vec<String> {
    ["-q", "-t", "ed25519", "-N", "", "-C", "dmux", "-f"]
        .iter()
        .map(|w| w.to_string())
        .chain(std::iter::once(path.display().to_string()))
        .collect()
}

/// Make `~/.ssh/<name>`, never over a file that is there.
pub fn ssh_key_create_in(dir: &Path, keygen: &str, name: &str) -> Outcome<SshKey> {
    if !key_name_is_plain(name) {
        return Outcome::refused("That isn't a key name SIMUX can use.");
    }
    let private = dir.join(name);
    let public = dir.join(format!("{name}.pub"));
    if private.symlink_metadata().is_ok() || public.symlink_metadata().is_ok() {
        return Outcome::refused(format!("A key called {name} already exists."));
    }
    if let Err(detail) = ensure_ssh_dir(dir) {
        return Outcome::failed(detail);
    }
    match run_program(keygen, &key_create_argv(&private), None, Duration::from_secs(30)) {
        Ok(ran) if ran.code == Some(0) => {}
        Ok(ran) => {
            return Outcome::Failed {
                detail: "ssh-keygen didn't make the key.".to_string(),
                exit: ran.code,
                stderr: Some(ran.stderr),
            }
        }
        Err(detail) => return Outcome::failed(detail),
    }
    match read_key(keygen, &private) {
        Ok(key) => Outcome::Ok { value: key },
        Err(detail) => Outcome::failed(detail),
    }
}

#[tauri::command(async)]
pub fn onboard_ssh_key_create(name: String) -> Outcome<SshKey> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::SshFolder) { return Outcome::refused(sentence); }
    let Some(dir) = ssh_dir() else { return Outcome::failed("HOME is not set.") };
    ssh_key_create_in(&dir, &keygen_bin(), name.trim())
}

/// What the probe asks the server to print, so a sign in is read, not assumed.
pub const PROBE_WORD: &str = "dmux-signed-in";

/// S7's proof: a FRESH connection (no shared connection), BatchMode so
/// nothing can prompt, no password or keyboard sign in, and, when a key is
/// named, exactly that one identity. Host key checking stays as the person's
/// ssh has it; S6 put the key in known_hosts.
pub fn key_probe_argv(spec: &dmux_pty::HostSpec, identity: Option<&str>) -> Vec<String> {
    let mut argv: Vec<String> = [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=8",
        "-o", "ControlMaster=no",
        "-o", "ControlPath=none",
        "-o", "PasswordAuthentication=no",
        "-o", "KbdInteractiveAuthentication=no",
    ]
    .iter()
    .map(|w| w.to_string())
    .collect();
    match identity.or(spec.identity.as_deref()) {
        Some(identity) => {
            argv.extend(["-o".to_string(), "IdentitiesOnly=yes".to_string(), "-i".to_string(), identity.to_string()]);
        }
        // The quiet first try: the agent and the default keys, with -v so the
        // key the server accepted can be named.
        None => argv.push("-v".to_string()),
    }
    if let Some(port) = spec.port {
        argv.extend(["-p".to_string(), port.to_string()]);
    }
    argv.push(spec.target.clone());
    argv.push(format!("echo {PROBE_WORD}"));
    argv
}

/// The key the server accepted, from ssh -v's "Server accepts key:" line.
pub fn accepted_key_name(stderr: &str) -> Option<String> {
    stderr.lines().find_map(|line| {
        let rest = line.split("Server accepts key:").nth(1)?.trim();
        let first = rest.split_whitespace().next()?;
        Some(Path::new(first).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| first.to_string()))
    })
}

/// The one stderr line that says why a sign in failed, debug lines left out.
pub fn failure_line(stderr: &str) -> String {
    let lines: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("debug")).collect();
    for needle in ["REMOTE HOST IDENTIFICATION HAS CHANGED", "Host key verification failed", "Permission denied"] {
        if let Some(line) = lines.iter().find(|l| l.contains(needle)) {
            return (*line).to_string();
        }
    }
    lines.last().map(|l| (*l).to_string()).unwrap_or_default()
}

pub fn read_probe(ran: &Ran, identity: Option<&str>) -> KeyProbe {
    let signed_in = ran.code == Some(0) && ran.stdout.lines().any(|l| l.trim() == PROBE_WORD);
    let key_name = identity
        .map(|i| Path::new(i).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| i.to_string()))
        .or_else(|| accepted_key_name(&ran.stderr))
        .unwrap_or_default();
    KeyProbe { signed_in, key_name, detail: if signed_in { String::new() } else { failure_line(&ran.stderr) } }
}

pub fn ssh_key_probe_with(ssh: &str, host: &str, identity: Option<&str>) -> Outcome<KeyProbe> {
    let spec = match dmux_pty::host_spec(host) {
        Ok(spec) => spec,
        Err(detail) => return Outcome::refused(detail),
    };
    if let Some(identity) = identity {
        if !Path::new(identity).is_absolute() {
            return Outcome::refused("The key must be named by its full path.");
        }
    }
    let identity = identity.map(str::to_string).or(spec.identity.clone());
    match run_program(ssh, &key_probe_argv(&spec, identity.as_deref()), None, Duration::from_secs(30)) {
        Ok(ran) => Outcome::Ok { value: read_probe(&ran, identity.as_deref()) },
        Err(detail) => Outcome::failed(detail),
    }
}

#[tauri::command(async)]
pub fn onboard_ssh_key_probe(host: String, identity: Option<String>) -> Outcome<KeyProbe> {
    let identity = identity.map(|i| i.trim().to_string()).filter(|i| !i.is_empty());
    ssh_key_probe_with(&dmux_pty::ssh_bin(), host.trim(), identity.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bundle_is_found_from_its_executable() {
        assert_eq!(
            bundle_of(Path::new("/Applications/DMUX.app/Contents/MacOS/dmux")),
            Some(PathBuf::from("/Applications/DMUX.app"))
        );
        assert_eq!(bundle_of(Path::new("/repo/target/debug/dmux")), None);
        assert_eq!(bundle_of(Path::new("/x/DMUX/Contents/MacOS/dmux")), None);
    }

    #[test]
    fn locations_are_read_from_the_path() {
        let home = Path::new("/Users/stranger");
        let at = |exe: &str| classify_location(Path::new(exe), Some(home));
        let apps = at("/Applications/DMUX.app/Contents/MacOS/dmux");
        assert!(apps.is_bundle && apps.in_applications && !apps.translocated && !apps.on_disk_image);
        assert!(at("/Users/stranger/Applications/DMUX.app/Contents/MacOS/dmux").in_applications);
        let dmg = at("/Volumes/DMUX/DMUX.app/Contents/MacOS/dmux");
        assert!(dmg.on_disk_image && !dmg.in_applications);
        let mirror = at("/private/var/folders/x/T/AppTranslocation/ABC/d/DMUX.app/Contents/MacOS/dmux");
        assert!(mirror.translocated && !mirror.in_applications);
        let downloads = at("/Users/stranger/Downloads/DMUX.app/Contents/MacOS/dmux");
        assert!(!downloads.in_applications && !downloads.translocated && !downloads.on_disk_image);
        let dev = at("/repo/target/debug/dmux");
        assert!(!dev.is_bundle);
    }

    #[test]
    fn the_move_goes_to_applications_or_the_users_own() {
        let home = Path::new("/Users/stranger");
        let bundle = Path::new("/Volumes/DMUX/DMUX.app");
        assert_eq!(move_destination(bundle, true, home), PathBuf::from("/Applications/DMUX.app"));
        assert_eq!(move_destination(bundle, false, home), PathBuf::from("/Users/stranger/Applications/DMUX.app"));
    }

    #[test]
    fn the_macos_major_is_read_or_zero() {
        assert_eq!(macos_major("14.6.1"), 14);
        assert_eq!(macos_major("13.0"), 13);
        assert_eq!(macos_major("26"), 26);
        assert_eq!(macos_major(""), 0);
        assert_eq!(macos_major("unknown"), 0);
        assert!(macos_major("12.7.6") < MACOS_MINIMUM_MAJOR);
    }

    #[test]
    fn the_data_folder_is_made_and_proven_writable() {
        let dir = std::env::temp_dir().join(format!("dmux-datadir-{}", std::process::id())).join("DMUX");
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
        assert_eq!(data_dir_check(&dir), (true, None));
        assert!(!dir.join(".dmux-write-probe").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();
            // root can write anywhere, so only assert the refusal as a user.
            if unsafe { libc::geteuid() } != 0 {
                let (ok, detail) = data_dir_check(&dir);
                assert!(!ok);
                assert!(detail.unwrap().contains("DMUX"));
            }
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn free_space_is_measured() {
        assert!(free_bytes(&std::env::temp_dir()).unwrap_or(0) > 0);
    }

    #[test]
    fn only_named_settings_panes_open() {
        assert!(settings_url("software-update").unwrap().contains("Software-Update"));
        assert!(settings_url("privacy").is_some());
        assert_eq!(settings_url("x-apple.systempreferences:anything"), None);
        assert!(matches!(onboard_open_system_settings("nonsense".into()), Outcome::Refused { .. }));
    }

    /* ---------- T1.5 ---------- */

    /// A temporary folder standing in for `~/.ssh`, never the real one.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dmux-t15-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A stub program. The path is removed first, so a stub never writes
    /// through a link to a real tool.
    fn stub(path: &Path, body: &str) -> String {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::remove_file(path);
        std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.display().to_string()
    }

    const KEYGEN: &str = "ssh-keygen";

    /// A host key made by the real ssh-keygen in the scratch folder.
    fn host_key(dir: &Path, name: &str) -> PublicKey {
        let path = dir.join(name);
        let ran = run_program(KEYGEN, &key_create_argv(&path), None, Duration::from_secs(30)).unwrap();
        assert_eq!(ran.code, Some(0), "{ran:?}");
        let text = std::fs::read_to_string(format!("{}.pub", path.display())).unwrap();
        let words: Vec<&str> = text.split_whitespace().collect();
        PublicKey { kind: words[0].to_string(), blob: words[1].to_string() }
    }

    /// An ssh-keyscan that offers `key` for whatever it is asked, and records
    /// its argv.
    fn keyscan_offering(dir: &Path, name: &str, key: &PublicKey) -> String {
        stub(
            &dir.join(name),
            &format!("echo \"$@\" >> '{}/keyscan-calls'\necho '# server SSH-2.0-test'\necho \"$7 {} {}\"", dir.display(), key.kind, key.blob),
        )
    }

    fn lines(path: &Path) -> Vec<String> {
        std::fs::read_to_string(path).unwrap_or_default().lines().map(str::to_string).collect()
    }

    #[test]
    fn config_hosts_are_read_with_their_own_block() {
        let text = "\
# a comment
Host box web.example
  HostName 203.0.113.9
  User dev
  Port 2222
  User second
Host *.internal !skip ?x
  User nobody
Host=plain
  hostname=plain.example.com
Match host box
  User matched
Host box
  Port 22
Host \"quoted\"
Include ~/.ssh/extra
";
        let hosts = parse_ssh_config(text);
        assert_eq!(hosts.iter().map(|h| h.alias.as_str()).collect::<Vec<_>>(), vec!["box", "web.example", "plain", "quoted"]);
        assert_eq!(
            hosts[0],
            SshConfigHost { alias: "box".into(), host_name: Some("203.0.113.9".into()), user: Some("dev".into()), port: Some(2222) }
        );
        assert_eq!(hosts[1].port, Some(2222));
        assert_eq!(hosts[2].host_name.as_deref(), Some("plain.example.com"));
        assert_eq!(hosts[2].user, None);
        let dir = scratch("config");
        assert!(ssh_config_hosts_in(&dir).is_empty());
        std::fs::write(dir.join("config"), text).unwrap();
        assert_eq!(ssh_config_hosts_in(&dir).len(), 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reach_names_the_first_check_that_failed() {
        let stage = |resolved, route, answers: &[PortAnswer]| reach_verdict(resolved, route, answers).stage;
        assert_eq!(stage(false, true, &[]), "resolve");
        assert_eq!(stage(false, false, &[]), "offline");
        assert_eq!(stage(true, true, &[PortAnswer::Silent]), "port");
        assert_eq!(stage(true, true, &[PortAnswer::Refused]), "refused");
        assert_eq!(stage(true, false, &[PortAnswer::Unreachable]), "offline");
        assert_eq!(stage(true, true, &[PortAnswer::Banner("HTTP/1.1 400".into())]), "ssh");
        assert_eq!(stage(true, true, &[PortAnswer::Silent, PortAnswer::Banner("SSH-2.0-OpenSSH_9.6".into())]), "ok");
        assert!(address_is_plain("server.example.com") && address_is_plain("203.0.113.9") && address_is_plain("[2001:db8::1]"));
        assert!(!address_is_plain("-oProxyCommand=x") && !address_is_plain("a b") && !address_is_plain("a;b") && !address_is_plain(""));
        assert!(matches!(onboard_server_reach("a;b".into(), 22), Outcome::Refused { .. }));
    }

    /// Against sockets on this machine only: an SSH banner, another service,
    /// and a closed port. Nothing here leaves the loopback.
    #[test]
    fn reach_reads_what_a_local_port_says() {
        use std::io::Write;
        let serve = |banner: &'static str| {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            std::thread::spawn(move || {
                if let Ok((mut stream, _)) = listener.accept() {
                    let _ = stream.write_all(banner.as_bytes());
                    std::thread::sleep(Duration::from_millis(200));
                }
            });
            port
        };
        let ssh = serve("SSH-2.0-OpenSSH_9.6\r\n");
        assert_eq!(server_reach("127.0.0.1", ssh, Duration::from_secs(3)).stage, "ok");
        let web = serve("HTTP/1.1 400 Bad Request\r\n");
        assert_eq!(server_reach("127.0.0.1", web, Duration::from_secs(3)).stage, "ssh");
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert_eq!(server_reach("127.0.0.1", closed, Duration::from_secs(3)).stage, "refused");
    }

    #[test]
    fn known_hosts_names_a_server_the_way_ssh_does() {
        assert_eq!(known_hosts_name("server.example.com", 22), "server.example.com");
        assert_eq!(known_hosts_name("server.example.com", 2222), "[server.example.com]:2222");
        assert_eq!(known_hosts_name("[2001:db8::1]", 2200), "[2001:db8::1]:2200");
    }

    /// PLAN.md T1.5: the known_hosts writer adds exactly one line, and only
    /// for the key the person was shown; a changed key is refused unless the
    /// person typed "I rebuilt this server", and then only that server's line
    /// is replaced.
    #[test]
    fn known_hosts_gains_exactly_one_line_and_refuses_a_changed_key() {
        let dir = scratch("known");
        let keys = scratch("known-keys");
        let first = host_key(&keys, "first");
        let second = host_key(&keys, "second");
        let (first_print, first_type) = fingerprint_with(KEYGEN, &first).unwrap();
        let (second_print, _) = fingerprint_with(KEYGEN, &second).unwrap();
        assert!(first_print.starts_with("SHA256:"));
        assert_eq!(first_type, "ED25519");
        let known = dir.join("known_hosts");
        // Two lines already there, the last with no newline.
        std::fs::write(&known, format!("other.example {}\n[other.example]:2222 {}", second.line(), second.line())).unwrap();

        let scan = keyscan_offering(&keys, "scan-first", &first);
        let judged = host_key_scan_in(&dir, KEYGEN, &scan, "server.example.com", 2222).unwrap();
        assert_eq!(judged.scan.known, "new");
        assert_eq!(judged.scan.fingerprint, first_print);
        assert_eq!(judged.scan.key_type, "ED25519");
        // Scanning writes nothing.
        assert_eq!(lines(&known).len(), 2);

        // A fingerprint the person was not shown adds nothing.
        let wrong = known_hosts_add_in(&dir, KEYGEN, &scan, "server.example.com", 2222, &second_print, false);
        assert_eq!(wrong, Outcome::refused(NOT_THE_KEY_SHOWN));
        assert_eq!(lines(&known).len(), 2);

        let before = lines(&known);
        let added = known_hosts_add_in(&dir, KEYGEN, &scan, "server.example.com", 2222, &first_print, false);
        assert_eq!(added, Outcome::Ok { value: KnownHostsAdded { added: true } });
        let after = lines(&known);
        assert_eq!(after.len(), before.len() + 1);
        assert_eq!(&after[..2], &before[..]);
        assert_eq!(after[2], format!("[server.example.com]:2222 {}", first.line()));
        // The same key again is already trusted: nothing written.
        let again = known_hosts_add_in(&dir, KEYGEN, &scan, "server.example.com", 2222, &first_print, false);
        assert_eq!(again, Outcome::Ok { value: KnownHostsAdded { added: false } });
        assert_eq!(lines(&known), after);
        assert_eq!(host_key_scan_in(&dir, KEYGEN, &scan, "server.example.com", 2222).unwrap().scan.known, "match");

        // The server now offers another key: the scan says changed, with both.
        let rebuilt = keyscan_offering(&keys, "scan-second", &second);
        let changed = host_key_scan_in(&dir, KEYGEN, &rebuilt, "server.example.com", 2222).unwrap().scan;
        assert_eq!(changed.known, "changed");
        assert_eq!(changed.fingerprint, second_print);
        assert_eq!(changed.saved_fingerprint.as_deref(), Some(first_print.as_str()));
        let refused = known_hosts_add_in(&dir, KEYGEN, &rebuilt, "server.example.com", 2222, &second_print, false);
        assert_eq!(refused, Outcome::refused(IDENTITY_CHANGED));
        assert_eq!(lines(&known), after);

        // "I rebuilt this server": only that server's line is replaced.
        let replaced = known_hosts_add_in(&dir, KEYGEN, &rebuilt, "server.example.com", 2222, &second_print, true);
        assert_eq!(replaced, Outcome::Ok { value: KnownHostsAdded { added: true } });
        let now = lines(&known);
        assert_eq!(now.len(), after.len());
        assert_eq!(&now[..2], &before[..]);
        assert_eq!(now[2], format!("[server.example.com]:2222 {}", second.line()));

        // A Mac with no known_hosts and no .ssh folder: both are made private.
        let fresh = scratch("fresh").join(".ssh");
        let made = known_hosts_add_in(&fresh, KEYGEN, &scan, "203.0.113.9", 22, &first_print, false);
        assert_eq!(made, Outcome::Ok { value: KnownHostsAdded { added: true } });
        assert_eq!(lines(&fresh.join("known_hosts")), vec![format!("203.0.113.9 {}", first.line())]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&fresh).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(std::fs::metadata(fresh.join("known_hosts")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // The scan asked for the port and the key types, and nothing else.
        let calls = lines(&keys.join("keyscan-calls"));
        assert!(calls.iter().all(|c| c.starts_with("-T 5 -p ") && c.contains("-t ed25519,ecdsa,rsa")), "{calls:?}");
        for folder in [dir, keys, fresh.parent().unwrap().to_path_buf()] {
            let _ = std::fs::remove_dir_all(folder);
        }
    }

    /// A hashed known_hosts line is found too, through ssh-keygen -F.
    #[test]
    fn a_hashed_saved_key_is_still_found() {
        let dir = scratch("hashed");
        let key = host_key(&dir, "server");
        let known = dir.join("known_hosts");
        std::fs::write(&known, format!("server.example.com {}\n", key.line())).unwrap();
        let ran = run_program(KEYGEN, &["-H".into(), "-f".into(), known.display().to_string()], None, Duration::from_secs(10)).unwrap();
        assert_eq!(ran.code, Some(0));
        assert!(lines(&known)[0].starts_with("|1|"));
        let scan = keyscan_offering(&dir, "scan", &key);
        assert_eq!(host_key_scan_in(&dir, KEYGEN, &scan, "server.example.com", 22).unwrap().scan.known, "match");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_key_is_created_listed_and_never_overwritten() {
        let dir = scratch("keys").join(".ssh");
        assert!(ssh_key_list_in(&dir, KEYGEN).is_empty());
        let made = match ssh_key_create_in(&dir, KEYGEN, DMUX_KEY) {
            Outcome::Ok { value } => value,
            other => panic!("{other:?}"),
        };
        assert_eq!(made.name, DMUX_KEY);
        assert_eq!(made.key_type, "ED25519");
        assert!(made.public_key.starts_with("ssh-ed25519 "));
        assert!(made.fingerprint.starts_with("SHA256:"));
        assert_eq!(made.path, dir.join(DMUX_KEY).display().to_string());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(std::fs::metadata(dir.join(DMUX_KEY)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let private = std::fs::read(dir.join(DMUX_KEY)).unwrap();
        assert_eq!(
            ssh_key_create_in(&dir, KEYGEN, DMUX_KEY),
            Outcome::refused(format!("A key called {DMUX_KEY} already exists."))
        );
        assert_eq!(std::fs::read(dir.join(DMUX_KEY)).unwrap(), private);
        // A .pub alone is someone else's key and is not offered; a public key
        // file with no private key beside it is left alone by create too.
        std::fs::write(dir.join("theirs.pub"), &made.public_key).unwrap();
        assert!(matches!(ssh_key_create_in(&dir, KEYGEN, "theirs"), Outcome::Refused { .. }));
        let listed = ssh_key_list_in(&dir, KEYGEN);
        assert_eq!(listed, vec![made]);
        for bad in ["../x", ".hidden", "-oops", "a b", ""] {
            assert!(matches!(ssh_key_create_in(&dir, KEYGEN, bad), Outcome::Refused { .. }), "{bad:?}");
        }
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }

    /// PLAN.md T1.5: the proof is a fresh connection in BatchMode with exactly
    /// one identity, and host key checking is left on.
    #[test]
    fn the_key_probe_uses_batch_mode_and_one_identity() {
        let spec = dmux_pty::HostSpec { target: "dev@server.example.com".into(), identity: None, port: Some(2222) };
        let argv = key_probe_argv(&spec, Some("/Users/sam/.ssh/dmux_ed25519"));
        let pairs: Vec<&str> = argv.iter().map(String::as_str).collect();
        assert!(pairs.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));
        assert!(pairs.windows(2).any(|w| w == ["-o", "IdentitiesOnly=yes"]));
        assert!(pairs.windows(2).any(|w| w == ["-o", "ControlPath=none"]));
        assert!(pairs.windows(2).any(|w| w == ["-o", "PasswordAuthentication=no"]));
        assert_eq!(pairs.iter().filter(|w| **w == "-i").count(), 1);
        assert!(pairs.windows(2).any(|w| w == ["-i", "/Users/sam/.ssh/dmux_ed25519"]));
        assert!(pairs.windows(2).any(|w| w == ["-p", "2222"]));
        assert_eq!(&pairs[pairs.len() - 2..], &["dev@server.example.com", "echo dmux-signed-in"]);
        assert!(!pairs.iter().any(|w| w.contains("StrictHostKeyChecking") || w.contains("UserKnownHostsFile")));
        // The host field's own key counts as the one identity.
        let own = dmux_pty::HostSpec { target: "box".into(), identity: Some("/k/own".into()), port: None };
        let argv = key_probe_argv(&own, None);
        assert_eq!(argv.iter().filter(|w| *w == "-i").count(), 1);
        // The quiet first try names no key and reads which one worked.
        let quiet = key_probe_argv(&dmux_pty::HostSpec { target: "box".into(), identity: None, port: None }, None);
        assert!(!quiet.contains(&"-i".to_string()) && quiet.contains(&"-v".to_string()));
        assert!(quiet.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));
    }

    #[test]
    fn the_probe_is_read_not_assumed() {
        let dir = scratch("probe");
        let ssh = stub(
            &dir.join("ssh"),
            &format!("echo \"$@\" > '{}/ssh-argv'\necho 'debug1: Server accepts key: /home/sam/.ssh/id_ed25519 ED25519 SHA256:x agent' >&2\necho dmux-signed-in", dir.display()),
        );
        let quiet = ssh_key_probe_with(&ssh, "ssh -p 2222 dev@server.example.com", None);
        assert_eq!(
            quiet,
            Outcome::Ok { value: KeyProbe { signed_in: true, key_name: "id_ed25519".into(), detail: String::new() } }
        );
        let named = ssh_key_probe_with(&ssh, "dev@server.example.com", Some("/tmp/keys/dmux_ed25519"));
        assert!(matches!(named, Outcome::Ok { value: KeyProbe { signed_in: true, ref key_name, .. } } if key_name == "dmux_ed25519"));
        let argv = std::fs::read_to_string(dir.join("ssh-argv")).unwrap();
        assert!(argv.contains("-o IdentitiesOnly=yes -i /tmp/keys/dmux_ed25519 dev@server.example.com"), "{argv}");
        // Exit 0 without the word is not a sign in.
        let silent = stub(&dir.join("ssh-silent"), "exit 0");
        assert!(matches!(ssh_key_probe_with(&silent, "box", None), Outcome::Ok { value: KeyProbe { signed_in: false, .. } }));
        let denied = stub(&dir.join("ssh-denied"), "echo 'debug1: Authentications that can continue: publickey' >&2\necho 'dev@server.example.com: Permission denied (publickey).' >&2\nexit 255");
        match ssh_key_probe_with(&denied, "box", Some("/k/key")) {
            Outcome::Ok { value } => {
                assert!(!value.signed_in);
                assert_eq!(value.detail, "dev@server.example.com: Permission denied (publickey).");
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(ssh_key_probe_with(&denied, "box", Some("relative/key")), Outcome::Refused { .. }));
        assert!(matches!(ssh_key_probe_with(&denied, "a;b", None), Outcome::Refused { .. }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Host key checking is never turned off by onboarding: no source file of
    /// the native side says so. The needles are built so this test does not
    /// match itself.
    #[test]
    fn nothing_turns_host_key_checking_off() {
        let off = format!("{}={}", "StrictHostKeyChecking", "no");
        let blind = format!("{}={}", "UserKnownHostsFile", "/dev/null");
        let accept = format!("{}={}", "StrictHostKeyChecking", "accept-new");
        for (name, text) in [
            ("machines.rs", include_str!("machines.rs")),
            ("mod.rs", include_str!("mod.rs")),
            ("transport.rs", include_str!("../../../crates/dmux-pty/src/transport.rs")),
            ("dmux-host", include_str!("../../../host-runtime/core/dmux-host")),
        ] {
            for needle in [&off, &blind, &accept] {
                assert!(!text.contains(needle.as_str()), "{name} carries {needle}");
            }
        }
    }
}
