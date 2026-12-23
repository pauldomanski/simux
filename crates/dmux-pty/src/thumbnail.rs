//! Bounded preview generation, independent of terminal sessions and paint.
use crate::transport::{host_command_argv_with, host_kind, HostKind};
use crate::{host_spec, ssh_bin, HostSpec};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};

const HELPER: &str = include_str!("../../../scripts/file-thumbnail.py");
const MAX_BYTES: usize = 512 * 1024;
const MAX_WIRE: u64 = 710_000;
// Includes the 360-second cold compile, render and SSH handshake budgets.
const TRANSPORT_TIMEOUT: Duration = Duration::from_secs(390);
const CACHE_BYTES: u64 = 128 * 1024 * 1024;
static TICKET: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Location {
    Local { path: String },
    Remote { host: String, path: String },
}
impl Location {
    fn path(&self) -> &str {
        match self {
            Self::Local { path } | Self::Remote { path, .. } => path,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Thumbnail {
    Preparing,
    Ready {
        path: String,
        mime: String,
        width: u32,
        height: u32,
        revision: String,
        hash: String,
    },
    Unsupported {
        reason: String,
    },
    Failed {
        reason: String,
        retryable: bool,
    },
}
fn failed(reason: &str, retryable: bool) -> Thumbnail {
    Thumbnail::Failed {
        reason: reason.into(),
        retryable,
    }
}

/// Routing never infers a host from the source path.
pub fn route(location: &Location) -> Result<Option<HostSpec>, String> {
    let path = location.path();
    if !path.starts_with('/') || path.len() > 4096 || path.contains('\0') {
        return Err("Invalid file path".into());
    }
    match location {
        Location::Local { .. } => Ok(None),
        Location::Remote { host, .. } => host_spec(host).map(Some),
    }
}
/// The same routing with This Mac read as This Mac: a remote location on the
/// host `local` runs the helper here, with no ssh (T1.2b).
fn route_kind(location: &Location) -> Result<Option<HostKind>, String> {
    route(location)?;
    match location {
        Location::Local { .. } => Ok(None),
        Location::Remote { host, .. } => host_kind(host).map(Some),
    }
}
fn busy() -> &'static Mutex<HashMap<String, usize>> {
    static BUSY: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
    BUSY.get_or_init(|| Mutex::new(HashMap::new()))
}
struct Slot(String);
impl Slot {
    fn acquire(host: String) -> Option<Self> {
        let mut counts = busy().lock().unwrap_or_else(|e| e.into_inner());
        if counts.values().sum::<usize>() >= 16
            || counts.get(&host).copied().unwrap_or(0) >= if host == "local" { 1 } else { 2 }
        {
            return None;
        }
        *counts.entry(host.clone()).or_default() += 1;
        Some(Self(host))
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        let mut counts = busy().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = counts.get_mut(&self.0) {
            *count -= 1;
            if *count == 0 {
                counts.remove(&self.0);
            }
        }
    }
}

pub fn file_thumbnail(
    root: &Path,
    location: &Location,
    size: u32,
    force: bool,
    known_revision: Option<&str>,
) -> Thumbnail {
    if size == 0 || size > 480 {
        return failed("Invalid preview size", false);
    }
    if known_revision.is_some_and(|value| value.len() > 256) {
        return failed("Invalid source revision", false);
    }
    let size = size.max(64);
    let kind = match route_kind(location) {
        Ok(kind) => kind,
        Err(_) => return failed("Invalid file location", false),
    };
    if kind.is_none() {
        match fs::metadata(location.path()) {
            Ok(info) if info.is_dir() => {
                return Thumbnail::Unsupported {
                    reason: "directory".into(),
                }
            }
            Ok(info) if !info.is_file() => {
                return Thumbnail::Unsupported {
                    reason: "not a regular file".into(),
                }
            }
            Err(_) => return failed("File unavailable", true),
            _ => (),
        }
    }
    // This Mac is "local" whichever way the file was named, so its previews
    // share one render slot and the helper's own local render lock.
    let identity = match &kind {
        Some(HostKind::Ssh(spec)) => format!("{}:{}", spec.target, spec.port.unwrap_or(22)),
        Some(HostKind::Local) | None => "local".into(),
    };
    let Some(_slot) = Slot::acquire(identity.clone()) else {
        return Thumbnail::Preparing;
    };
    let mut request = serde_json::json!({"path": location.path(), "host": identity, "size": size, "force": force, "knownRevision": known_revision, "session": app_session()});
    let mut command;
    if let Some(kind) = kind {
        command = remote_command(&kind, &ssh_bin());
    } else {
        if fs::create_dir_all(root).is_err() {
            return failed("Preview cache unavailable", true);
        }
        request["cache"] = serde_json::json!(root);
        command = Command::new("python3");
        command.args(["-c", HELPER]);
    }
    let input = match serde_json::to_vec(&request) {
        Ok(mut bytes) => {
            bytes.push(b'\n');
            bytes
        }
        Err(_) => return failed("Invalid request", false),
    };
    let wire = match bounded_output(command, input) {
        Ok(bytes) => bytes,
        Err(reason) => return failed(reason, true),
    };
    publish(root, &wire, size)
}

fn app_session() -> &'static str {
    static SESSION: OnceLock<String> = OnceLock::new();
    SESSION.get_or_init(|| {
        format!(
            "{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        )
    })
}

fn remote_command(kind: &HostKind, program: &str) -> Command {
    helper_command(kind, program, HELPER)
}

#[cfg(test)]
fn remote_command_with_helper(spec: &HostSpec, program: &str, helper: &str) -> Command {
    helper_command(&HostKind::Ssh(spec.clone()), program, helper)
}

/// The helper's transport, through the seam: over ssh one query on the held
/// connection, on This Mac the same line in bash with the seam's explicit
/// environment. The request, paths included, always travels on stdin.
fn helper_command(kind: &HostKind, program: &str, helper: &str) -> Command {
    // This shell program contains only compiled helper bytes. Paths use stdin.
    let line = format!(
        "python3 -c 'import base64;exec(base64.b64decode(\"{}\"))'",
        STANDARD.encode(helper)
    );
    let argv = host_command_argv_with(program, kind, 8, &[], &line).argv();
    let mut command = Command::new(&argv[0]);
    command.args(&argv[1..]);
    command
}

fn stop(child: &mut std::process::Child) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}
fn bounded_output(mut command: Command, input: Vec<u8>) -> Result<Vec<u8>, &'static str> {
    // The argv parity tests (T1.2b) record the transport and its stdin
    // instead of running it, and answer as a host that did not. Tests only.
    #[cfg(test)]
    if crate::host_argv_tests::recorded_command(&command, Some(&input)).is_some() {
        return Err("Preview host unavailable");
    }
    /* ONE PLACE ON THE HELD CONNECTION for the preview's whole run (fix 606, `crate::wire_gate`). */
    let held: Vec<String> = command.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    let _place = match crate::wire_gate::held_key(&held) {
        Some(key) => {
            Some(crate::wire_gate::off_the_worker(|| crate::wire_gate::enter(&key, false)).map_err(|_| "Preview host unavailable")?)
        }
        None => None,
    };
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Preview transport unavailable")?;
    let mut stdin = child.stdin.take().ok_or("Preview transport unavailable")?;
    let stdout = child.stdout.take().ok_or("Preview transport unavailable")?;
    let writer = thread::spawn(move || stdin.write_all(&input));
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take(MAX_WIRE + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let start = Instant::now();
    let result = loop {
        if start.elapsed() >= TRANSPORT_TIMEOUT {
            stop(&mut child);
            break Err("Preview timed out");
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                // Descendants cannot retain a pipe after the direct child exits.
                #[cfg(unix)]
                unsafe {
                    libc::kill(-(child.id() as i32), libc::SIGKILL);
                }
                break if status.success() {
                    Ok(())
                } else {
                    Err("Preview host unavailable")
                };
            }
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                stop(&mut child);
                break Err("Preview transport unavailable");
            }
        }
    };
    let _ = writer.join();
    let bytes = reader
        .join()
        .map_err(|_| "Invalid preview reply")?
        .map_err(|_| "Invalid preview reply")?;
    result?;
    if bytes.len() as u64 > MAX_WIRE {
        return Err("Preview output too large");
    }
    Ok(bytes)
}
fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn pixels(bytes: &[u8], size: u32, width: u32, height: u32) -> Result<(), ()> {
    if bytes.len() > MAX_BYTES || width == 0 || height == 0 || width > size || height > size {
        return Err(());
    }
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_limits(png::Limits {
        bytes: 4 * 1024 * 1024,
    });
    let mut reader = decoder.read_info().map_err(|_| ())?;
    if reader.info().width != width
        || reader.info().height != height
        || reader.info().animation_control.is_some()
    {
        return Err(());
    }
    let length = reader.output_buffer_size();
    if length > 480 * 480 * 8 {
        return Err(());
    }
    reader.next_frame(&mut vec![0; length]).map_err(|_| ())?;
    reader.finish().map_err(|_| ())
}
fn publish(root: &Path, wire: &[u8], size: u32) -> Thumbnail {
    let reply: serde_json::Value = match serde_json::from_slice(wire) {
        Ok(reply) => reply,
        Err(_) => return failed("Invalid preview reply", false),
    };
    let text = |key: &str| reply[key].as_str().unwrap_or("");
    if text("kind") == "preparing" {
        return Thumbnail::Preparing;
    }
    if text("kind") == "unsupported" {
        let reason = match text("reason") {
            "directory" => "directory",
            "not a regular file" => "not a regular file",
            _ => "format",
        };
        return Thumbnail::Unsupported {
            reason: reason.into(),
        };
    }
    if text("kind") != "ready" {
        let reason = match text("reason") {
            "Renderer unavailable" => "Renderer unavailable",
            "File unavailable" => "File unavailable",
            "Preview timed out" => "Preview timed out",
            "File outside readable roots" => "File outside readable roots",
            _ => "Preview could not be generated",
        };
        return failed(reason, reply["retryable"].as_bool().unwrap_or(false));
    }
    let width = reply["width"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0);
    let height = reply["height"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0);
    let bytes = match STANDARD.decode(text("base64")) {
        Ok(bytes) => bytes,
        Err(_) => return failed("Invalid preview bytes", false),
    };
    if text("mime") != "image/png"
        || !hex(text("hash"))
        || !hex(text("revision"))
        || sha(&bytes) != text("hash")
        || pixels(&bytes, size, width, height).is_err()
    {
        return failed("Invalid preview bytes", false);
    }
    let name = sha(format!("{}:{}", text("revision"), text("hash")).as_bytes());
    let path = root.join(format!("{name}.png"));
    if write_cache(root, &path, &bytes).is_err() {
        return failed("Preview cache unavailable", true);
    }
    Thumbnail::Ready {
        path: path.to_string_lossy().into_owned(),
        mime: "image/png".into(),
        width,
        height,
        revision: text("revision").into(),
        hash: text("hash").into(),
    }
}
fn write_cache(root: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    fs::create_dir_all(root)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(root, fs::Permissions::from_mode(0o700))?;
    }
    let temp = root.join(format!(
        ".tmp-{}-{}",
        std::process::id(),
        TICKET.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    let _ = fs::remove_file(&temp);
    result?;
    let mut entries: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
    for entry in fs::read_dir(root)?.flatten() {
        let path = entry.path();
        if !entry.file_type()?.is_file() {
            continue;
        }
        let info = entry.metadata()?;
        if path.extension().is_some_and(|ext| ext == "png")
            && path.file_stem().and_then(|s| s.to_str()).is_some_and(hex)
        {
            entries.push((info.modified()?, info.len(), path));
        } else if entry.file_name().to_string_lossy().starts_with(".tmp-")
            && info.modified()?.elapsed().unwrap_or_default() > Duration::from_secs(120)
        {
            let _ = fs::remove_file(path);
        }
    }
    entries.sort_by_key(|entry| entry.0);
    let mut total: u64 = entries.iter().map(|entry| entry.1).sum();
    for (_, length, old) in entries {
        if total <= CACHE_BYTES {
            break;
        }
        if old != path && fs::remove_file(old).is_ok() {
            total -= length;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_transport_keeps_paths_in_json_and_returns_real_pixels() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("dmux-thumb-ssh-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let stub = root.join("ssh");
        // Exercise transport and PNG publication without a host toolchain.
        // This does not dial a server, inspect credentials or invoke tmux.
        fs::write(
            &stub,
            "#!/bin/sh\nfor arg do last=\"$arg\"; done\nexec /bin/sh -c \"$last\"\n",
        )
        .unwrap();
        fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
        let source = root.join("quote ' $(touch never).png");
        let mut encoder = png::Encoder::new(fs::File::create(&source).unwrap(), 1, 1);
        encoder.set_color(png::ColorType::Rgb);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&[255, 0, 0])
            .unwrap();
        let spec = host_spec("hub").unwrap();
        // Inject a copy renderer and a neutral platform into the embedded
        // helper's private namespace. No production request can select these.
        let fixture_helper = format!(
            r#"import base64
fixture = {{'__name__': 'thumbnail_fixture'}}
exec(base64.b64decode('{}'), fixture)
fixture['platform'].system = lambda: 'Fixture'
def render(path, kind, size, work, deadline, mac_binary=None):
    output = work / 'preview.png'
    output.write_bytes(path.read_bytes())
    return output
fixture['render'] = render
fixture['main']()
"#,
            STANDARD.encode(HELPER)
        );
        let command = remote_command_with_helper(&spec, stub.to_str().unwrap(), &fixture_helper);
        let args: Vec<_> = command
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert_eq!(args[args.len() - 2], "hub");
        assert!(!args.last().unwrap().contains(source.to_str().unwrap()));
        let mut request = serde_json::to_vec(&serde_json::json!({"path": source, "host": "hub", "size": 64, "cache": root.join("source-cache")})).unwrap();
        request.push(b'\n');
        let wire = bounded_output(command, request).unwrap();
        assert!(matches!(
            publish(&root.join("thumbnails/v1"), &wire, 64),
            Thumbnail::Ready {
                width: 1,
                height: 1,
                ..
            }
        ));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_renderer_produces_real_png_pixels() {
        let root = std::env::temp_dir().join(format!("dmux-thumb-macos-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        // Keep the compiled helper across Mac gate runs, just as the app does.
        let cache = PathBuf::from(std::env::var_os("HOME").expect("Mac home directory"))
            .join(".cache/dmux/thumbnail-tests/v1");
        let source = root.join("pixel.png");
        let mut encoder = png::Encoder::new(fs::File::create(&source).unwrap(), 1, 1);
        encoder.set_color(png::ColorType::Rgb);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&[255, 0, 0])
            .unwrap();
        let mut command = Command::new("/usr/bin/python3");
        command.args(["-c", HELPER]);
        let mut request = serde_json::to_vec(&serde_json::json!({
            "path": source, "host": "local", "size": 64, "force": true,
            "session": app_session(), "cache": cache
        }))
        .unwrap();
        request.push(b'\n');
        let wire = bounded_output(command, request).unwrap();
        let result = publish(&root.join("thumbnails/v1"), &wire, 64);
        let Thumbnail::Ready {
            path,
            width,
            height,
            ..
        } = &result
        else {
            panic!(
                "macOS helper did not render: {result:?}; wire={}",
                String::from_utf8_lossy(&wire)
            );
        };
        assert!(*width > 0 && *width <= 64 && *height > 0 && *height <= 64);
        let mut decoder = png::Decoder::new(fs::File::open(path).unwrap())
            .read_info()
            .unwrap();
        let mut pixels = vec![0; decoder.output_buffer_size()];
        decoder.next_frame(&mut pixels).unwrap();
        assert_eq!(&pixels[..3], &[255, 0, 0]);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn native_slots_are_bounded_per_host_and_released() {
        let a = Slot::acquire("test-slot-host".into()).unwrap();
        let b = Slot::acquire("test-slot-host".into()).unwrap();
        assert!(Slot::acquire("test-slot-host".into()).is_none());
        assert!(Slot::acquire("test-other-host".into()).is_some());
        drop(a);
        drop(b);
        assert!(Slot::acquire("test-slot-host".into()).is_some());
    }
    #[test]
    fn local_jobs_are_serial_and_preparing_is_preserved() {
        let local = Slot::acquire("local".into()).unwrap();
        assert!(Slot::acquire("local".into()).is_none());
        assert!(Slot::acquire("remote-test:22".into()).is_some());
        drop(local);
        assert!(Slot::acquire("local".into()).is_some());
        assert!(matches!(
            publish(Path::new("/unused"), br#"{"kind":"preparing"}"#, 480),
            Thumbnail::Preparing
        ));
        assert_eq!(
            serde_json::to_value(Thumbnail::Preparing).unwrap()["kind"],
            "preparing"
        );
        assert_eq!(app_session(), app_session());
    }
    #[test]
    fn malformed_oversized_and_forged_output_are_refused() {
        let root = Path::new("/unused");
        for wire in [
            b"not json".as_slice(),
            br#"{"kind":"ready","base64":"bad"}"#,
        ] {
            assert!(matches!(publish(root, wire, 480), Thumbnail::Failed { .. }));
        }
        assert!(pixels(&vec![0; MAX_BYTES + 1], 480, 2, 2).is_err());
    }
}
