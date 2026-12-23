//! Append host receipts separately from runtime evidence and estate.json.

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const ROTATE_BYTES: u64 = 1_048_576;

/// The stored envelope, including its newline, and the file that supplied it.
#[derive(Debug, serde::Serialize)]
pub struct LifecycleReceipt {
    pub line: String,
    pub path: PathBuf,
}

pub fn read_lifecycle_receipt(lane: &str, event: &str) -> Result<LifecycleReceipt, String> {
    let dir = default_dir().ok_or("home_unavailable")?;
    read(&dir, lane, event).map_err(|err| err.to_string())
}

fn validate(lane: &str, event: &str) -> io::Result<()> {
    if !crate::is_shell_safe(lane) {
        return Err(invalid("invalid_lane"));
    }
    if !matches!(event, "create" | "destroy") {
        return Err(invalid("invalid_event"));
    }
    Ok(())
}

// A separate inode keeps readers and writers serialized across log renames.
// Closing the file releases the lock, including on every error return.
fn lock(dir: &Path, lane: &str, exclusive: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(dir.join(format!("{lane}.lock")))?;
    if !file.metadata()?.is_file() {
        return Err(invalid("invalid_log"));
    }
    let operation = if exclusive {
        libc::LOCK_EX
    } else {
        libc::LOCK_SH
    };
    // The descriptor belongs to file and stays open until this guard is dropped.
    if unsafe { libc::flock(file.as_raw_fd(), operation) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(file)
}

fn read(dir: &Path, lane: &str, event: &str) -> io::Result<LifecycleReceipt> {
    validate(lane, event)?;
    let _guard = lock(dir, lane, false).map_err(|err| {
        if err.kind() == io::ErrorKind::NotFound {
            invalid("no_receipt")
        } else {
            err
        }
    })?;
    let mut last = None;
    for suffix in [".ndjson.1", ".ndjson"] {
        let path = dir.join(format!("{lane}{suffix}"));
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)
        {
            Ok(file) => file,
            Err(err) if err.kind() == io::ErrorKind::NotFound => continue,
            Err(err) => return Err(err),
        };
        if !file.metadata()?.is_file() {
            return Err(invalid("invalid_log"));
        }
        let mut source = BufReader::new(file);
        loop {
            let mut line = String::new();
            if source.read_line(&mut line)? == 0 {
                break;
            }
            let row: serde_json::Value =
                serde_json::from_str(&line).map_err(|_| invalid("invalid_log"))?;
            if !line.ends_with('\n')
                || row["lane"] != lane
                || !matches!(row["event"].as_str(), Some("create" | "destroy"))
                || !row["receipt"].is_object()
            {
                return Err(invalid("invalid_log"));
            }
            if row["event"] == event {
                last = Some(LifecycleReceipt {
                    line,
                    path: path.clone(),
                });
            }
        }
    }
    last.ok_or_else(|| invalid("no_receipt"))
}

pub(crate) fn default_dir() -> Option<PathBuf> {
    // persist.ts::baseDir is a private TypeScript helper, unavailable to this
    // Tauri-free crate. Match its pinned path, including on non-Mac hosts.
    std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(|home| PathBuf::from(home).join("Library/Application Support/DMUX/lifecycle"))
}

fn invalid(reason: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, reason)
}

fn timestamp(now: SystemTime) -> io::Result<String> {
    let seconds: libc::time_t = now
        .duration_since(UNIX_EPOCH)
        .map_err(|_| invalid("invalid_time"))?
        .as_secs()
        .try_into()
        .map_err(|_| invalid("invalid_time"))?;
    let mut utc = std::mem::MaybeUninit::<libc::tm>::uninit();
    // Both pointers are valid, and gmtime_r initializes utc on success.
    let utc = unsafe {
        if libc::gmtime_r(&seconds, utc.as_mut_ptr()).is_null() {
            return Err(invalid("invalid_time"));
        }
        utc.assume_init()
    };
    Ok(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        utc.tm_year + 1900,
        utc.tm_mon + 1,
        utc.tm_mday,
        utc.tm_hour,
        utc.tm_min,
        utc.tm_sec
    ))
}

pub(crate) fn append(dir: &Path, event: &str, lane: &str, receipt: &str) -> io::Result<()> {
    // Refuse unsafe names instead of mapping distinct lanes to the same file.
    validate(lane, event)?;
    // The host contract is one JSON object on one line. Validate it without
    // reserializing: whitespace, key order and number spelling stay verbatim.
    let object: serde_json::Value =
        serde_json::from_str(receipt).map_err(|_| invalid("invalid_receipt"))?;
    if !object.is_object() || receipt.contains(['\n', '\r']) {
        return Err(invalid("invalid_receipt"));
    }
    let line = format!(
        "{{\"ts\":\"{}\",\"event\":\"{event}\",\"lane\":\"{lane}\",\"receipt\":{receipt}}}\n",
        timestamp(SystemTime::now())?
    );
    fs::create_dir_all(dir)?;
    let _guard = lock(dir, lane, true)?;
    let path = dir.join(format!("{lane}.ndjson"));
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if !metadata.is_file() {
            return Err(invalid("invalid_log"));
        }
        if metadata.len() > 0 && metadata.len().saturating_add(line.len() as u64) > ROTATE_BYTES {
            fs::rename(&path, dir.join(format!("{lane}.ndjson.1")))?;
        }
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    // One append write keeps concurrent receipts together. Never repair a
    // short write by rewriting the file or by appending a second fragment.
    if file.write(line.as_bytes())? != line.len() {
        return Err(io::Error::new(
            io::ErrorKind::WriteZero,
            "short_receipt_write",
        ));
    }
    file.sync_data()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "dmux-lifecycle-{}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn call(&self, event: &str, stdout: &str, exit: u8, dir: &Path) -> crate::LaneLifecycle {
            let program = self.0.join("transport");
            assert!(!stdout.contains('\''));
            fs::write(
                &program,
                format!("#!/bin/sh\nprintf '%s\\n' '{stdout}'\nexit {exit}\n"),
            )
            .unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
            // This executable is a local stdout fixture. It never calls ssh or tmux.
            for _ in 0..40 {
                let result = crate::lifecycle_with_log(
                    program.to_str().unwrap(),
                    "fixture",
                    event,
                    "alpha",
                    "",
                    &[],
                    Some(dir),
                );
                if matches!(&result, crate::LaneLifecycle::Refused { detail } if detail.contains("Text file busy"))
                {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                    continue;
                }
                return result;
            }
            panic!("fixture remained busy");
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn create_and_destroy_append_verbatim_without_changing_the_first_line() {
        let temp = Temp::new();
        let dir = temp.0.join("log");
        let receipt =
            r#"{ "ok": true, "session": "host-session", "number": 1.00, "text": "a\nb" }"#;
        assert_eq!(
            temp.call("create", receipt, 0, &dir),
            crate::LaneLifecycle::Done {
                json: receipt.into()
            }
        );
        let first = fs::read(dir.join("alpha.ndjson")).unwrap();
        let row: serde_json::Value = serde_json::from_slice(&first).unwrap();
        assert_eq!(row["event"], "create");
        assert_eq!(row["lane"], "alpha");
        assert!(row.get("session").is_none());
        assert_eq!(row["ts"].as_str().unwrap().len(), 20);
        assert!(row["ts"].as_str().unwrap().ends_with('Z'));
        assert!(String::from_utf8(first.clone())
            .unwrap()
            .ends_with(&format!("\"receipt\":{receipt}}}\n")));
        let destroy = r#"{"ok":true,"destroyed":true}"#;
        assert_eq!(
            temp.call("destroy", destroy, 0, &dir),
            crate::LaneLifecycle::Done {
                json: destroy.into()
            }
        );
        let after = fs::read(dir.join("alpha.ndjson")).unwrap();
        assert_eq!(&after[..first.len()], first.as_slice());
        let second: serde_json::Value = serde_json::from_slice(&after[first.len()..]).unwrap();
        assert_eq!(second["event"], "destroy");
        assert_eq!(second["receipt"]["destroyed"], true);
        assert_eq!(after.iter().filter(|&&b| b == b'\n').count(), 2);
    }

    #[test]
    fn refusals_and_write_failure_preserve_the_lifecycle_result() {
        let temp = Temp::new();
        let dir = temp.0.join("log");
        let refusal = r#"{"ok":false,"detail":"lane exists"}"#;
        assert_eq!(
            temp.call("create", refusal, 1, &dir),
            crate::LaneLifecycle::Done {
                json: refusal.into()
            }
        );
        let before = fs::read(dir.join("alpha.ndjson")).unwrap();
        assert_eq!(
            temp.call("create", "transport failed", 255, &dir),
            crate::LaneLifecycle::Refused {
                detail: "transport failed".into()
            }
        );
        assert_eq!(fs::read(dir.join("alpha.ndjson")).unwrap(), before);
        let blocked = temp.0.join("file");
        fs::write(&blocked, "unchanged").unwrap();
        assert_eq!(
            temp.call("destroy", refusal, 1, &blocked),
            crate::LaneLifecycle::Done {
                json: refusal.into()
            }
        );
        assert_eq!(fs::read_to_string(blocked).unwrap(), "unchanged");
    }

    #[test]
    fn status_and_invalid_json_do_not_create_logs() {
        let temp = Temp::new();
        let dir = temp.0.join("log");
        for (event, body) in [
            ("status", "{}"),
            ("resolve", "{}"),
            ("revoke", "{}"),
            ("create", "{broken"),
        ] {
            assert_eq!(
                temp.call(event, body, 0, &dir),
                crate::LaneLifecycle::Done { json: body.into() }
            );
        }
        assert!(!dir.exists());
    }

    #[test]
    fn unsafe_lanes_and_symlinks_cannot_escape_the_log_directory() {
        let temp = Temp::new();
        for lane in ["../outside", "a/b", "a\\b", "..", "a..b", "", "/tmp/x"] {
            assert_eq!(
                append(&temp.0, "create", lane, "{}")
                    .unwrap_err()
                    .to_string(),
                "invalid_lane"
            );
        }
        let outside = temp.0.join("outside");
        fs::write(&outside, "unchanged").unwrap();
        symlink(&outside, temp.0.join("alpha.ndjson")).unwrap();
        assert!(append(&temp.0, "create", "alpha", "{}").is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "unchanged");
    }

    #[test]
    fn invalid_events_and_multiline_bodies_are_not_written() {
        let temp = Temp::new();
        assert!(append(&temp.0, "status", "alpha", "{}").is_err());
        for body in ["[]", "{", "{\n}", "{\r}"] {
            assert!(append(&temp.0, "create", "alpha", body).is_err());
        }
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 0);
    }

    #[test]
    fn reader_returns_the_latest_matching_receipt_and_names_absence() {
        let temp = Temp::new();
        let reader =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/lifecycle-receipt.py");
        let read = |event: &str| {
            std::process::Command::new("python3")
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .arg(&reader)
                .args(["alpha", "--event", event, "--log-dir"])
                .arg(&temp.0)
                .output()
                .unwrap()
        };
        let absent = read("create");
        assert!(!absent.status.success());
        assert!(absent.stdout.is_empty());
        let error: serde_json::Value = serde_json::from_slice(&absent.stderr).unwrap();
        assert_eq!(error["reason"], "no_receipt");
        append(&temp.0, "create", "alpha", r#"{"ok":true,"sequence":1}"#).unwrap();
        append(&temp.0, "create", "alpha", r#"{"ok":false,"sequence":2}"#).unwrap();
        append(&temp.0, "destroy", "alpha", r#"{"ok":true,"sequence":3}"#).unwrap();
        for (event, sequence) in [("create", 2), ("destroy", 3)] {
            let found = read(event);
            assert!(found.status.success());
            assert!(found.stderr.is_empty());
            let receipt: serde_json::Value = serde_json::from_slice(&found.stdout).unwrap();
            assert_eq!(receipt["receipt"]["sequence"], sequence);
        }
    }

    #[test]
    fn app_reader_preserves_the_line_and_reports_its_path() {
        let temp = Temp::new();
        let path = temp.0.join("alpha.ndjson");
        let line = "{ \"receipt\" : {\"z\":1.00, \"a\":\"caf\u{e9}\"}, \"lane\":\"alpha\", \"event\" : \"create\" }\r\n";
        fs::write(&path, line).unwrap();
        append(&temp.0, "destroy", "alpha", "{}").unwrap();
        let found = read(&temp.0, "alpha", "create").unwrap();
        assert_eq!(found.line.as_bytes(), line.as_bytes());
        assert_eq!(found.path, path);
        let wire = serde_json::to_value(found).unwrap();
        assert_eq!(wire["line"].as_str().unwrap().as_bytes(), line.as_bytes());
    }

    #[test]
    fn app_reader_refuses_absence_invalid_names_events_and_corrupt_rows() {
        let temp = Temp::new();
        for (lane, event, error) in [
            ("../x", "create", "invalid_lane"),
            ("alpha", "status", "invalid_event"),
            ("alpha", "create", "no_receipt"),
        ] {
            assert_eq!(read(&temp.0, lane, event).unwrap_err().to_string(), error);
        }
        for line in [
            "{}\n",
            "[]\n",
            "{broken\n",
            "{\"lane\":\"alpha\",\"event\":\"create\",\"receipt\":{}}",
        ] {
            fs::write(temp.0.join("alpha.ndjson"), line).unwrap();
            assert_eq!(
                read(&temp.0, "alpha", "create").unwrap_err().to_string(),
                "invalid_log"
            );
        }
    }

    fn full_log(event: &str) -> String {
        let line = format!("{{\"lane\":\"alpha\",\"event\":\"{event}\",\"receipt\":{{}}}}\n");
        format!("{}{}", " ".repeat(ROTATE_BYTES as usize - line.len()), line)
    }

    #[test]
    fn rotation_keeps_one_previous_file_and_the_current_receipt() {
        let temp = Temp::new();
        let path = temp.0.join("alpha.ndjson");
        let previous = temp.0.join("alpha.ndjson.1");
        let first = full_log("create");
        fs::write(&path, &first).unwrap();
        append(&temp.0, "destroy", "alpha", "{\"number\":1}").unwrap();
        assert_eq!(fs::read_to_string(&previous).unwrap(), first);
        assert_eq!(read(&temp.0, "alpha", "create").unwrap().path, previous);
        assert_eq!(read(&temp.0, "alpha", "destroy").unwrap().path, path);
        let second = full_log("destroy");
        fs::write(&path, &second).unwrap();
        append(&temp.0, "create", "alpha", "{\"number\":2}").unwrap();
        assert_eq!(fs::read_to_string(&previous).unwrap(), second);
        let current = read(&temp.0, "alpha", "create").unwrap();
        assert_eq!(current.line, fs::read_to_string(&path).unwrap());
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&current.line).unwrap()["receipt"]["number"],
            2
        );
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 3); // Active, previous, lock.
        fs::remove_file(path).unwrap();
        assert_eq!(read(&temp.0, "alpha", "destroy").unwrap().line, second);
    }

    #[test]
    fn a_receipt_larger_than_the_limit_is_never_split_or_discarded() {
        let temp = Temp::new();
        let body = format!("{{\"text\":\"{}\"}}", "x".repeat(ROTATE_BYTES as usize));
        append(&temp.0, "create", "alpha", &body).unwrap();
        assert!(read(&temp.0, "alpha", "create")
            .unwrap()
            .line
            .contains(&body));
        append(&temp.0, "destroy", "alpha", "{}").unwrap();
        assert!(read(&temp.0, "alpha", "create")
            .unwrap()
            .line
            .contains(&body));
        assert!(temp.0.join("alpha.ndjson.1").is_file());
    }

    #[test]
    fn rotation_failure_does_not_change_the_lifecycle_result_or_existing_log() {
        let temp = Temp::new();
        let path = temp.0.join("alpha.ndjson");
        let before = full_log("create");
        fs::write(&path, &before).unwrap();
        fs::create_dir(temp.0.join("alpha.ndjson.1")).unwrap();
        assert_eq!(
            temp.call("destroy", "{ \"ok\": false }", 1, &temp.0),
            crate::LaneLifecycle::Done {
                json: "{ \"ok\": false }".into()
            }
        );
        assert_eq!(fs::read_to_string(path).unwrap(), before);
    }

    #[test]
    fn concurrent_appends_cross_rotation_without_losing_a_receipt() {
        let temp = Temp::new();
        fs::write(temp.0.join("alpha.ndjson"), full_log("create")).unwrap();
        std::thread::scope(|scope| {
            for number in 0..12 {
                let dir = &temp.0;
                scope.spawn(move || {
                    append(dir, "destroy", "alpha", &format!("{{\"number\":{number}}}")).unwrap();
                });
            }
        });
        let text = fs::read_to_string(temp.0.join("alpha.ndjson")).unwrap();
        let mut numbers: Vec<_> = text
            .lines()
            .map(|line| {
                serde_json::from_str::<serde_json::Value>(line).unwrap()["receipt"]["number"]
                    .as_u64()
                    .unwrap()
            })
            .collect();
        numbers.sort();
        assert_eq!(numbers, (0..12).collect::<Vec<_>>());
    }

    #[test]
    fn utc_timestamp_handles_epoch_and_leap_day() {
        assert_eq!(timestamp(UNIX_EPOCH).unwrap(), "1970-01-01T00:00:00Z");
        assert_eq!(
            timestamp(UNIX_EPOCH + std::time::Duration::from_secs(951_827_696)).unwrap(),
            "2000-02-29T12:34:56Z"
        );
    }
}
