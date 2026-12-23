//! Save clipboard bytes on the machine that owns the lane.
use super::*;

fn local_host(host: &str) -> bool {
    matches!(host.trim(), "" | "localhost" | "127.0.0.1" | "::1")
}

fn upload_timeout(bytes: usize) -> Duration {
    Duration::from_secs((15 + bytes.div_ceil(32 * 1024) as u64).min(300))
}

/// How long the landing check may look, and how often it looks on the host.
const LANDING_PROBE_TIMEOUT: Duration = Duration::from_secs(12);
const LANDING_PROBE_POLLS: u32 = 6;

/// Only a failure of the pipe itself can hide a landed file: a blown deadline,
/// ssh's own exit 255, or a transport killed by a signal. A refusal the remote
/// script wrote (a size mismatch) removed its file on the way out.
fn transport_failed(out: &Result<Captured, String>) -> bool {
    match out {
        Err(reason) => reason.contains(TIMED_OUT),
        Ok(out) => !out.ok && matches!(out.code, None | Some(255)),
    }
}

pub fn save_host_pasted_image(
    host: &str, root: &Path, lane: &str, stamp: &str, mime: &str, data: &str,
    keep_local: bool,
) -> Result<String, String> {
    // A press copy asks the very gate its sends use (press_may_send_to), and refuses every other lane in today's words.
    if let Some(sentence) = crate::press_wall::pasted_picture_refusal(lane) {
        return Err(sentence.to_string());
    }
    save_host_pasted_image_with(&ssh_bin(), host, root, lane, stamp, mime, data, keep_local)
}

/// An explicit transport program lets tests run the remote command in a stub.
/// Blank and loopback hosts retain the local save contract. A remote transport
/// with a blank configured host must resolve its default before calling here.
pub fn save_host_pasted_image_with(
    program: &str, host: &str, root: &Path, lane: &str, stamp: &str, mime: &str,
    data: &str, keep_local: bool,
) -> Result<String, String> {
    if local_host(host) {
        let path = if keep_local {
            save_lane_pasted_image(root, lane, stamp, mime, data)?
        } else {
            save_pasted_image(root, stamp, mime, data)?
        };
        return Ok(path.to_string_lossy().into_owned());
    }
    save_remote(program, host, root, lane, stamp, mime, data, keep_local, None)
}

#[cfg(test)]
thread_local! {

    static FORCED_TAG: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Distinguish repeated copies of the same image, including concurrent uploads.
fn upload_tag() -> String {
    #[cfg(test)]
    if let Some(tag) = FORCED_TAG.with(|forced| forced.borrow_mut().take()) {
        return tag;
    }
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    let mixed = nanos ^ (u64::from(std::process::id()) << 32);
    format!("{:04X}{:08X}", sequence & 0xFFFF, (mixed ^ (mixed >> 32)) as u32)
}

fn landed_path_ok(path: &str, folder: &str, stamp: &str, tag: &str, ext: &str) -> bool {
    path.starts_with('/') && path.contains(&format!("/.dmux/pasted/{folder}/clipboard-{stamp}-{tag}"))
        && path.ends_with(&format!(".{ext}")) && !path.chars().any(char::is_control)
}

/// A file of another paste never carries this tag.
fn find_landed(
    program: &str, kind: &transport::HostKind, folder: &str, stamp: &str, tag: &str, ext: &str, size: usize,
) -> Option<String> {
    let polls = LANDING_PROBE_POLLS;
    let script = format!(r#"set -u
dir="$HOME/.dmux/pasted/{folder}"
i=0
while :; do
  found=0
  for f in "$dir"/clipboard-{stamp}-{tag}*.{ext}; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    [ "$(wc -c < "$f" | tr -d '[:space:]')" = "{size}" ] || continue
    printf '%s\n' "$f"
    found=1
  done
  [ "$found" = 1 ] && exit 0
  i=$((i + 1))
  [ "$i" -ge {polls} ] && exit 0
  sleep 1
done"#);
    let command = format!("sh -c {}", shell_single_quote(&script));
    let argv = transport::host_command_argv_with(program, kind, 5, &[], &command).argv();
    let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();

    let out = wire_gate::as_his_act(|| {
        wire_gate::pure_read(|| run_capture(&argv[0], &words, LANDING_PROBE_TIMEOUT))
    })
    .ok()?;
    if !out.ok {
        return None;
    }
    let mut lines = out.stdout.lines().filter(|line| !line.is_empty());
    let path = lines.next()?;
    if lines.next().is_some() || !landed_path_ok(path, folder, stamp, tag, ext) {
        return None;
    }
    Some(path.to_string())
}

pub(crate) fn run_paste_upload(
    program: &str, args: &[&str], timeout: Duration, payload: Vec<u8>,
) -> Result<Captured, String> {
    #[cfg(test)]
    if let Some(canned) = host_argv_tests::recorded(program, args, Some(payload.as_slice()), Some(timeout)) {
        return canned;
    }
    wire_gate::as_his_act(|| {
        wire_gate::off_the_worker(|| {
            wire_gate::clear_last_wait();
            let place = match wire_gate::held_key(args) {
                Some(key) => Some(wire_gate::enter_within(&key, true, wire_gate::Class::His, timeout)?),
                None => None,
            };
            let ran = run_capture_once(program, args, timeout, Some(payload));
            let Some(place) = place else { return ran };
            let refused = match &ran {
                Ok(out) => wire_gate::is_refusal(&out.stderr),
                Err(said) => said.contains(wire_gate::SERVER_BUSY),
            };
            if !refused {
                return ran;
            }
            wire_gate::refused(place.key(), place.in_flight());
            match ran {
                Ok(out) if !out.ok && out.code == Some(255) && out.stdout.trim().is_empty() => {
                    Err(wire_gate::busy_sentence(&out.stderr))
                }
                other => other,
            }
        })
    })
}

/// The one word a failed paste's journal line gives for why. Closed: the line never carries the host or a path.
pub fn paste_fault_word(reason: &str) -> &'static str {
    let lower = reason.to_ascii_lowercase();
    if reason.contains(wire_gate::NEVER_STARTED) {
        "never-started"
    } else if reason.contains(TIMED_OUT) {
        "timed-out"
    } else if reason.contains(wire_gate::SERVER_BUSY) {
        "server-busy"
    } else if lower.contains("size mismatch") {
        "size-mismatch"
    } else if lower.contains("invalid host path") {
        "bad-path"
    } else if lower.contains("permission denied") || lower.contains("host key verification") {
        "sign-in"
    } else if ["could not resolve", "connect to host", "connection refused", "no route to host",
        "network is unreachable", "connection closed", "connection reset", "broken pipe"]
        .iter()
        .any(|w| lower.contains(w))
    {
        "unreachable"
    } else if lower.contains("no space left") {
        "disk-full"
    } else {
        "failed"
    }
}

pub fn paste_fault_line(at: &str, bytes: usize, took: Duration, reason: &str) -> String {
    format!(
        "{at} paste-upload bytes={bytes} secs={:.1} result=failed reason={}\n",
        took.as_secs_f64(),
        paste_fault_word(reason),
    )
}

#[allow(clippy::too_many_arguments)]
fn save_remote(
    program: &str, host: &str, root: &Path, lane: &str, stamp: &str, mime: &str,
    data: &str, keep_local: bool, deadline: Option<Duration>,
) -> Result<String, String> {
    let result = (|| {
        let kind = transport::host_kind(host)?;
        let (ext, bytes) = decoded_pasted_image(stamp, mime, data)?;
        let size = bytes.len();
        let folder = pasted_lane_folder(lane);
        let tag = upload_tag();
        // All interpolated values are validated names or integer byte counts.
        // mktemp reserves a fresh name on the destination, including on macOS.
        let script = format!(r#"set -eu
umask 077
dir="$HOME/.dmux/pasted/{folder}"
mkdir -p "$dir"
chmod 700 "$dir"
tmp=$(mktemp "$dir/clipboard-{stamp}-{tag}XXXXXX")
path="$tmp.{ext}"
trap 'rm -f "$tmp"' 0 1 2 15
(set -C; : > "$path")
trap 'rm -f "$tmp" "$path"' 0 1 2 15
cat > "$tmp"
chmod 600 "$tmp"
[ "$(wc -c < "$tmp" | tr -d '[:space:]')" = "{size}" ] || {{ echo 'size mismatch before rename' >&2; exit 1; }}
mv "$tmp" "$path"
size=$(wc -c < "$path" | tr -d '[:space:]')
[ "$size" = "{size}" ] || {{ echo 'size mismatch after rename' >&2; exit 1; }}
printf '%s\n%s\n' "$size" "$path"
trap - 0 1 2 15"#);
        let command = format!("sh -c {}", shell_single_quote(&script));
        // Over ssh the bytes cross the link on stdin; on This Mac the same
        // script runs in bash with the seam's explicit environment, so the
        // picture lands in this Mac's own ~/.dmux/pasted, where a lane here
        // reads it.
        let argv = transport::host_command_argv_with(program, &kind, 8, &[], &command).argv();
        let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
        let timeout = deadline.unwrap_or_else(|| upload_timeout(size));
        let sent = crate::press_wall::pasted_picture_wall(&argv[0], &words, &command).and_then(|()| run_paste_upload(&argv[0], &words, timeout, bytes));
        let finish = |path: String| -> Result<String, String> {
            if keep_local {
                save_lane_pasted_image(root, lane, stamp, mime, data)?;
            }
            Ok(path)
        };
        if transport_failed(&sent) {
            if let Some(path) = find_landed(program, &kind, &folder, stamp, &tag, &ext, size) {
                return finish(path);
            }
        }
        let out = sent?;
        if !out.ok {
            let fallback = if transport::is_local_host(host) { "the upload failed" } else { "the SSH upload failed" };
            return Err(first_line_or(&out.stderr, fallback));
        }
        let mut receipt = out.stdout.lines();
        let received = receipt.next().and_then(|s| s.parse::<usize>().ok());
        if received != Some(size) {
            return Err("size mismatch in the upload receipt".to_string());
        }
        let path = receipt.next().unwrap_or("");
        if !landed_path_ok(path, &folder, stamp, &tag, &ext) || receipt.next().is_some() {
            return Err("the upload returned an invalid host path".to_string());
        }
        finish(path.to_string())
    })();
    result.map_err(|reason: String| {
        let reason = reason.split_whitespace().collect::<Vec<_>>().join(" ");
        let host = if transport::is_local_host(host) {
            transport::THIS_MAC.to_string()
        } else {
            host.split_whitespace().collect::<Vec<_>>().join(" ")
        };
        format!("The picture did not reach {host}: {}.", reason.trim_end_matches('.'))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stalled_stdin_and_descendant_pipes_cannot_extend_the_deadline() {
        let started = Instant::now();
        let err = run_capture_with_stdin_writer(
            "/bin/sh", &["-c", "sleep 2 & wait"], Duration::from_millis(50),
            vec![0; 1024 * 1024],
        ).err().unwrap();
        assert!(err.contains("timed out"));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn timeout_allows_a_slow_link_and_is_capped() {
        assert_eq!(upload_timeout(8), Duration::from_secs(16));
        assert_eq!(upload_timeout(1024 * 1024), Duration::from_secs(47));

        assert_eq!(upload_timeout(1_123_561), Duration::from_secs(50));
        assert!(upload_timeout(1_123_561) > Duration::from_secs(1_123_561 / 65_000 * 2));
        assert_eq!(upload_timeout(MAX_PASTED_IMAGE_BYTES), Duration::from_secs(300));
    }

    #[test]
    fn a_picture_that_lands_after_the_deadline_is_accepted() {
        let root = std::env::temp_dir().join(format!("dmux-paste-late-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let ssh = root.join("ssh");

        std::fs::write(&ssh, format!("#!/bin/sh\nexport HOME='{}'\nfor arg do last=$arg; done\n\
case \"$last\" in\n*'cat > \"$tmp\"'*) cat > /dev/null; sleep 20 ;;\n\
*) exec /bin/sh -c \"$last\" ;;\nesac\n", root.display())).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o700)).unwrap();
        let folder = root.join(".dmux/pasted/lane");
        std::fs::create_dir_all(&folder).unwrap();
        let tag = "00AB12CD34EF";
        FORCED_TAG.with(|forced| *forced.borrow_mut() = Some(tag.to_string()));
        let landed = folder.join(format!("clipboard-2026-09-24-235112-{tag}AbCd12.png"));
        let lander = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            std::fs::write(&landed, b"\x89PNG\r\n\x1a\n").unwrap();
        });
        let started = Instant::now();
        let path = save_remote(ssh.to_str().unwrap(), "clienta-box", &root, "lane", "2026-09-24-235112",
            "image/png", "iVBORw0KGgo=", false, Some(Duration::from_secs(1))).unwrap();
        // Under the stub's 20 s: the deadline, not the stub, ended the upload, and the probe found the file.
        assert!(started.elapsed() < Duration::from_secs(15), "{:?}", started.elapsed());
        assert!(path.contains(tag), "{path}");
        assert!(path.starts_with(&format!("{}/.dmux/pasted/lane/clipboard-2026-09-24-235112-", root.display())), "{path}");
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        lander.join().unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_non_image_paste_is_refused_and_writes_nothing() {
        let root = std::env::temp_dir().join(format!("dmux-paste-nonimage-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        for mime in ["text/plain", "application/pdf", "image/svg+xml;x", ""] {
            let err = save_host_pasted_image_with("/nonexistent/ssh", "local", &root, "goldcrest",
                "2026-11-16-080000", mime, "aGVsbG8=", true).unwrap_err();
            assert!(err.contains("is not an image DMUX writes"), "{mime}: {err}");
            let err = save_remote("/nonexistent/ssh", "clienta-box", &root, "goldcrest",
                "2026-11-16-080000", mime, "aGVsbG8=", false, None).unwrap_err();
            assert!(err.contains("is not an image DMUX writes"), "{mime}: {err}");
        }
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0, "a refusal left a trace");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The upload script the real app runs (and a copy runs unchanged) lands the file at mode 600 in a folder of mode
    /// 700, inside the lane's own folder only. A stub ssh runs the script under a temporary HOME.
    #[test]
    fn an_upload_to_the_scratch_lane_lands_private_in_its_own_folder() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("dmux-paste-mode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let ssh = root.join("ssh");
        std::fs::write(&ssh, format!("#!/bin/sh\nexport HOME='{}'\nfor arg do last=$arg; done\nexec /bin/sh -c \"$last\"\n",
            root.display())).unwrap();
        std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o700)).unwrap();
        let path = save_remote(ssh.to_str().unwrap(), "clienta-box", &root, "goldcrest",
            "2026-11-16-080000", "image/png", "iVBORw0KGgo=", false, Some(Duration::from_secs(20))).unwrap();
        let path = std::path::PathBuf::from(path);
        assert_eq!(path.parent().unwrap(), root.join(".dmux/pasted/goldcrest"), "{path:?}");
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::metadata(path.parent().unwrap()).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn every_upload_carries_a_tag_of_its_own() {
        let tags: Vec<String> = (0..64).map(|_| upload_tag()).collect();
        let mut distinct = tags.clone();
        distinct.sort();
        distinct.dedup();
        assert_eq!(distinct.len(), tags.len());
        assert!(tags.iter().all(|t| t.len() == 12 && t.chars().all(|c| c.is_ascii_hexdigit())), "{tags:?}");
    }

    #[test]
    fn a_failed_paste_journals_one_line_with_a_closed_reason_and_no_host() {
        let reason = "The picture did not reach dev@box.example: never started: it waited 2 s for a place on the \
            connection to the server, where 8 calls were running and 3 more were waiting.";
        let line = paste_fault_line("2026-11-12T14:07:02.120Z", 482_113, Duration::from_millis(2040), reason);
        assert_eq!(line, "2026-11-12T14:07:02.120Z paste-upload bytes=482113 secs=2.0 result=failed reason=never-started\n");
        assert!(!line.contains("dev@box.example"));
        assert_eq!(paste_fault_word("The picture did not reach x: server busy: the server answered"), "server-busy");
        assert_eq!(paste_fault_word(&format!("{TIMED_OUT} 50s (server busy: refused)")), "timed-out");
        assert_eq!(paste_fault_word("ssh: connect to host x port 22: Connection refused"), "unreachable");
        assert_eq!(paste_fault_word("Permission denied (publickey)."), "sign-in");
        assert_eq!(paste_fault_word("size mismatch in the upload receipt"), "size-mismatch");
        assert_eq!(paste_fault_word("something else"), "failed");
    }

    #[test]
    fn only_a_transport_failure_asks_whether_the_picture_landed() {
        let out = |ok, code| Ok(Captured { ok, code, stdout: String::new(), stderr: String::new() });
        assert!(transport_failed(&Err(format!("{TIMED_OUT} 50s"))));
        assert!(transport_failed(&out(false, Some(255))));
        assert!(transport_failed(&out(false, None)));
        assert!(!transport_failed(&out(false, Some(1))));
        assert!(!transport_failed(&out(true, Some(0))));
        assert!(!transport_failed(&Err("No such file or directory".to_string())));
    }
}
