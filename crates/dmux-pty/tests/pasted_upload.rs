use dmux_pty::save_host_pasted_image_with;
use std::{fs, path::PathBuf, sync::atomic::{AtomicUsize, Ordering}};
use std::os::unix::fs::PermissionsExt;

static SERIAL: AtomicUsize = AtomicUsize::new(0);
struct Fixture { root: PathBuf, ssh: PathBuf }
impl Fixture {
    fn new(body: &str) -> Self {
        let root = std::env::temp_dir().join(format!("dmux-paste-upload-{}-{}", std::process::id(), SERIAL.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&root).unwrap();
        let ssh = root.join("ssh");
        let script = format!("#!/bin/sh\nexport HOME='{}'\nexport PATH=/usr/bin:/bin\nunset TMUX TMUX_PANE\nprintf '%s\\n' \"$@\" > \"$HOME/argv\"\nfor arg do last=$arg; done\n{body}\n", root.display());
        /* THE STUB IS WRITTEN BY ANOTHER PROCESS, never through a descriptor of
         * this one. The tests run in parallel threads, and a child another test
         * forks while this file is open for writing inherits that descriptor
         * until it execs, so running the stub in that window failed with "Text
         * file busy" (os error 26), a different test each time. A copy made by
         * cp leaves no writer here to inherit. */
        let source = root.join("ssh.src");
        fs::write(&source, script.as_bytes()).unwrap();
        let copied = std::process::Command::new("cp").arg(&source).arg(&ssh).status().unwrap();
        assert!(copied.success());
        fs::set_permissions(&ssh, fs::Permissions::from_mode(0o700)).unwrap();
        Self { root, ssh }
    }
    fn save(&self, host: &str, keep: bool) -> Result<String, String> {
        save_host_pasted_image_with(self.ssh.to_str().unwrap(), host, &self.root, "../../Acme", "2026-09-15-170000", "image/png", "iVBORw0KGgo=", keep)
    }
}
impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.root); } }

#[test]
fn remote_paste_upload_streams_bytes_and_checks_the_renamed_file() {
    let f = Fixture::new("exec /bin/sh -c \"$last\"");
    let path = f.save("ssh -i /keys/client -p 2222 ubuntu@clienta-box", false).unwrap();
    assert!(path.starts_with(&format!("{}/.dmux/pasted/", f.root.display())));
    assert_eq!(fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    let parent = PathBuf::from(&path).parent().unwrap().to_owned();
    assert_eq!(fs::metadata(&parent).unwrap().permissions().mode() & 0o777, 0o700);
    assert_eq!(fs::read_dir(parent).unwrap().count(), 1);
    let argv = fs::read_to_string(f.root.join("argv")).unwrap();
    assert!(argv.contains("-i\n/keys/client\n-p\n2222\nubuntu@clienta-box\n"));
    assert!(argv.contains("cat > \"$tmp\"") && argv.contains("mv \"$tmp\" \"$path\"") && argv.contains("wc -c < \"$path\""));
    assert!(!argv.contains("iVBOR"));
    assert!(!f.root.join("pasted").exists());
}

#[test]
fn remote_paste_upload_refuses_failure_and_wrong_receipts_without_a_path() {
    for (body, reason) in [("echo 'connection refused' >&2; exit 255", "connection refused"), ("cat >/dev/null; printf '1\\n/home/tester/.dmux/pasted/x.png\\n'", "size mismatch")] {
        let f = Fixture::new(body);
        let err = f.save("clienta-box", false).unwrap_err();
        assert!(err.contains("The picture did not reach clienta-box:"), "{err}");
        assert!(err.contains(reason), "{err}");
        assert!(!f.root.join("pasted").exists());
    }
}

#[test]
fn local_paste_keeps_todays_temp_and_lane_paths_without_ssh() {
    let f = Fixture::new("exit 99");
    for host in ["", "localhost", "127.0.0.1", "::1"] {
        let path = f.save(host, false).unwrap();
        assert_eq!(PathBuf::from(path).parent(), Some(f.root.as_path()));
        let path = f.save(host, true).unwrap();
        assert!(path.starts_with(f.root.join("pasted").to_str().unwrap()));
    }
    assert!(!f.root.join("argv").exists());
}

#[test]
fn remote_paste_keeps_a_local_pill_copy_but_returns_the_host_path() {
    let f = Fixture::new("exec /bin/sh -c \"$last\"");
    let path = f.save("estate-alias", true).unwrap();
    assert!(path.contains("/.dmux/pasted/"));
    assert!(f.root.join("pasted").is_dir());
}

#[test]
fn remote_paste_rejects_invalid_images_before_starting_ssh() {
    let f = Fixture::new("exit 99");
    for (stamp, mime, data) in [
        ("2026-09-15-170000", "text/plain", "YWJj"),
        ("../../unsafe", "image/png", "YWJj"),
        ("2026-09-15-170000", "image/png", "QQ"),
        ("2026-09-15-170000", "image/png", ""),
    ] {
        assert!(save_host_pasted_image_with(f.ssh.to_str().unwrap(), "clienta-box", &f.root, "lane", stamp, mime, data, false).is_err());
    }
    let oversized = "A".repeat(dmux_pty::MAX_PASTED_IMAGE_BASE64 + 4);
    assert!(save_host_pasted_image_with(f.ssh.to_str().unwrap(), "clienta-box", &f.root, "lane", "2026-09-15-170000", "image/png", &oversized, false).is_err());
    assert!(!f.root.join("argv").exists());
}

/// The upload branch of a stub transport runs `upload`; the landing probe runs
/// for real on the stub's HOME.
fn two_way(upload: &str) -> String {
    format!("case \"$last\" in\n*'cat > \"$tmp\"'*) {upload} ;;\n*) exec /bin/sh -c \"$last\" ;;\nesac")
}

#[test]
fn a_picture_that_landed_before_the_transport_died_is_accepted() {
    let f = Fixture::new(&two_way("cat > \"$HOME/in\"; /bin/sh -c \"$last\" < \"$HOME/in\" >/dev/null; echo 'client_loop: send disconnect: Broken pipe' >&2; exit 255"));
    let path = f.save("clienta-box", true).unwrap();
    assert!(path.starts_with(&format!("{}/.dmux/pasted/", f.root.display())), "{path}");
    assert!(path.contains("/clipboard-2026-09-15-170000-") && path.ends_with(".png"), "{path}");
    assert_eq!(fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
    assert!(f.root.join("pasted").is_dir(), "the local pill copy is kept on a probed landing too");
}

#[test]
fn a_picture_that_never_landed_is_still_refused_with_the_transport_reason() {
    let f = Fixture::new(&two_way("cat >/dev/null; echo 'Connection closed by 203.0.113.10 port 22' >&2; exit 255"));
    let err = f.save("clienta-box", true).unwrap_err();
    assert!(err.contains("The picture did not reach clienta-box: Connection closed"), "{err}");
    assert!(!f.root.join("pasted").exists());
}

#[test]
fn two_landed_candidates_are_refused_rather_than_guessed() {
    let f = Fixture::new(&two_way("cat > \"$HOME/in\"; for n in 1 2; do /bin/sh -c \"$last\" < \"$HOME/in\" >/dev/null; done; echo 'Broken pipe' >&2; exit 255"));
    let err = f.save("clienta-box", false).unwrap_err();
    assert!(err.contains("Broken pipe"), "{err}");
}

/// The first upload lands whole; every later one runs `later`. Two pastes in
/// the same second carry the same stamp, so this is the second paste of that
/// second meeting the first one's file on the host.
fn first_lands_then(later: &str) -> String {
    format!("case \"$last\" in\n*'cat > \"$tmp\"'*) if [ -e \"$HOME/once\" ]; then {later}; fi; : > \"$HOME/once\"; exec /bin/sh -c \"$last\" ;;\n*) exec /bin/sh -c \"$last\" ;;\nesac")
}

#[test]
fn the_landing_probe_never_accepts_another_pastes_file() {

    let f = Fixture::new(&first_lands_then("cat >/dev/null; echo 'client_loop: send disconnect: Broken pipe' >&2; exit 255"));
    let first = f.save("clienta-box", false).unwrap();
    let err = f.save("clienta-box", false).expect_err("the second paste never landed, so it must be refused");
    assert!(err.contains("Broken pipe"), "{err}; the first paste's file is {first}");
}

#[test]
fn a_paste_that_landed_beside_one_from_the_same_second_is_still_accepted() {

    let f = Fixture::new(&first_lands_then("cat > \"$HOME/in\"; /bin/sh -c \"$last\" < \"$HOME/in\" >/dev/null; echo 'Broken pipe' >&2; exit 255"));
    let first = f.save("clienta-box", false).unwrap();
    let second = f.save("clienta-box", false).expect("the second paste landed, so it is accepted");
    assert_ne!(first, second);
    assert_eq!(fs::read(&second).unwrap(), b"\x89PNG\r\n\x1a\n");
}
