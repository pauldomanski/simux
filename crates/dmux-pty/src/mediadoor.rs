use std::net::TcpListener;
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::doccache::held_flags;
use crate::transport::is_local_host;
use crate::{host_spec, resolve_program, ssh_bin};

fn configured_port(value: Option<&str>) -> Option<u16> {
    value?.parse().ok().filter(|port| *port > 0)
}

fn media_port() -> Option<u16> {
    configured_port(std::env::var("SIMUX_MEDIA_DOOR_PORT").ok().as_deref())
}

/// How many ports to try before giving up.
///
/// The only reason a chosen port fails is that something took it between the
/// release and the forward, which is a race with a small window and no reason
/// to recur. Three is enough to make an unlucky moment invisible and small
/// enough that a machine with no free ports at all is reported rather than
/// hidden behind a long loop.
const PORT_ATTEMPTS: usize = 3;

/// What asking for the forward produced.
///
/// Tagged and camel cased like every other outcome this app hands the webview,
/// so the renderer switches on `kind` and never on a string it had to parse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MediaForward {
    /// The forward is up and this is the origin the renderer should publish.
    Opened { origin: String, port: u16 },
    /// There is no ssh to run, so nothing was attempted.
    TransportMissing,

    Refused { detail: String },
}

/// Ask the OS for a free loopback port, then let it go.
///
/// RELEASED ON PURPOSE, and the window this opens is the one `PORT_ATTEMPTS`
/// answers. Holding the listener would guarantee the port stays ours and would
/// equally guarantee ssh cannot bind it, which is the whole point of asking.
fn free_port() -> Option<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    let port = listener.local_addr().ok()?.port();
    drop(listener);
    Some(port)
}

fn local_door(port: u16) -> MediaForward {
    MediaForward::Opened { origin: format!("http://127.0.0.1:{port}"), port }
}

/// The longest the warm up waits for its place, and then the longest it runs.
#[cfg(not(test))]
const WARM_LIMIT: std::time::Duration = std::time::Duration::from_secs(10);

#[cfg(test)]
const WARM_LIMIT: std::time::Duration = std::time::Duration::from_secs(8);

/// Open the media door forward for `host`, on the connection already held.
pub fn open_media_forward(host: &str) -> MediaForward {
    let Some(far_port) = media_port() else {
        return MediaForward::Refused { detail: "No media service is configured.".into() };
    };
    if is_local_host(host) {
        return local_door(far_port);
    }
    let flags = match host_spec(host) {
        Ok(spec) => held_flags(&spec),
        Err(_) => Vec::new(),
    };
    open_media_forward_with(&ssh_bin(), host, flags, far_port, free_port)
}

pub(crate) fn open_media_forward_with(
    program: &str,
    host: &str,
    flags: Vec<String>,
    far_port: u16,
    mut port_source: impl FnMut() -> Option<u16>,
) -> MediaForward {
    if is_local_host(host) {
        return local_door(far_port);
    }
    let spec = match host_spec(host) {
        Ok(spec) => spec,
        Err(detail) => return MediaForward::Refused { detail },
    };
    if resolve_program(program).is_none() {
        return MediaForward::TransportMissing;
    }
    /* THE HELD FLAGS ARE THE WHOLE POINT AND AN EMPTY SET IS FATAL HERE, which
     * is the one place this crate does NOT treat empty control flags as a
     * lawful degradation. Everywhere else an unheld connection just means a
     * slower query that still answers. Here there is no master to add a forward
     * to, and `-O forward` against no master exits 255 with ssh's own words. So
     * it is refused in this app's voice instead. */
    if flags.is_empty() {
        return MediaForward::Refused {
            detail: "this process holds no connection for that host, so there is no master to add a forward to".to_string(),
        };
    }

    /* THE MASTER HAS TO EXIST BEFORE A FORWARD CAN BE ADDED TO IT, and
     * `-O forward` will not create one.
     *
     * `ControlMaster=auto` in the held flags means "use a master or become one",
     * which is true of an ORDINARY query and not of a control command: `-O`
     * talks to a socket that is already there and exits 255 with "Control socket
     * connect: No such file or directory" when it is not. On a fresh app start
     * nothing has queried this host yet, so the socket does not exist and the
     * first forward of every session would fail for a reason that has nothing to
     * do with forwarding.
     *
     * So a trivial query is run first, with the same flags, purely so that
     * `ControlMaster=auto` dials and leaves a master behind. Its OUTCOME IS
     * DELIBERATELY IGNORED: a host that cannot be reached at all will fail the
     * forward below on its own and report that in its own words, and treating a
     * failure here as fatal would turn one transient into two error paths
     * saying the same thing. */
    let mut warm: Vec<String> = flags.clone();
    warm.push("-o".to_string());
    warm.push("BatchMode=yes".to_string());
    warm.push(spec.target.clone());
    warm.push("true".to_string());
    let warm_argv: Vec<&str> = warm.iter().map(|s| s.as_str()).collect();
    let mut warm_command = Command::new(program);
    warm_command.args(&warm_argv).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());

    #[cfg(test)]
    let recorded = crate::host_argv_tests::recorded_command(&warm_command, None).is_some();
    #[cfg(not(test))]
    let recorded = false;
    if !recorded {

        crate::wire_gate::off_the_worker(|| {
            let place = match crate::wire_gate::held_key(&warm_argv) {
                Some(key) => match crate::wire_gate::enter_within(&key, false, crate::wire_gate::current_class(), WARM_LIMIT) {
                    Ok(place) => Some(place),
                    Err(_) => return,
                },
                None => None,
            };
            if let Ok(mut child) = warm_command.spawn() {
                let deadline = std::time::Instant::now() + WARM_LIMIT;
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) | Err(_) => break,
                        Ok(None) if std::time::Instant::now() >= deadline => {
                            let _ = child.kill();
                            let _ = child.wait();
                            break;
                        }
                        Ok(None) => std::thread::sleep(std::time::Duration::from_millis(15)),
                    }
                }
            }
            drop(place);
        });
    }

    let mut last = String::new();
    for _ in 0..PORT_ATTEMPTS {
        let Some(port) = port_source() else {
            return MediaForward::Refused {
                detail: "no free loopback port could be bound on this machine".to_string(),
            };
        };
        let mut args: Vec<String> = flags.clone();
        args.push("-O".to_string());
        args.push("forward".to_string());
        args.push("-L".to_string());
        args.push(format!("{port}:127.0.0.1:{far_port}"));
        args.push(spec.target.clone());
        let argv: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        let mut command = Command::new(program);
        command.args(&argv).stdin(Stdio::null());
        #[cfg(test)]
        if let Some(canned) = crate::host_argv_tests::recorded_command(&command, None) {
            last = canned.map(|out| out.stderr).unwrap_or_else(|detail| detail);
            continue;
        }

        match command.output() {
            Err(e) => return MediaForward::Refused { detail: e.to_string() },
            Ok(out) if out.status.success() => {
                return MediaForward::Opened {
                    origin: format!("http://127.0.0.1:{port}"),
                    port,
                };
            }
            Ok(out) => {
                last = String::from_utf8_lossy(&out.stderr).trim().to_string();
                if last.is_empty() {
                    last = String::from_utf8_lossy(&out.stdout).trim().to_string();
                }
            }
        }
    }
    MediaForward::Refused {
        detail: if last.is_empty() {
            format!("the forward was refused on {PORT_ATTEMPTS} ports and said nothing")
        } else {
            last
        },
    }
}

/// Take the forward back down.
///
/// Used when the app is done with it and, more importantly, when the master is
/// being rebuilt: the renderer must be told `null` at that moment, because
/// `mediaDoorOrigins` keeps trying a recorded origin first and a dead one costs
/// every tile the full health timeout before it falls back.
pub fn cancel_media_forward(host: &str, port: u16) -> bool {
    if is_local_host(host) {
        return true;
    }
    let Some(far_port) = media_port() else { return false };
    let flags = match host_spec(host) {
        Ok(spec) => held_flags(&spec),
        Err(_) => return false,
    };
    cancel_media_forward_with(&ssh_bin(), host, flags, far_port, port)
}

/// The testable seam for the cancel.
pub(crate) fn cancel_media_forward_with(
    program: &str,
    host: &str,
    flags: Vec<String>,
    far_port: u16,
    port: u16,
) -> bool {
    // This Mac opened no forward, so there is nothing to take down and
    // nothing is spawned; the answer is that nothing is left open.
    if is_local_host(host) {
        return true;
    }
    let Ok(spec) = host_spec(host) else { return false };
    if resolve_program(program).is_none() {
        return false;
    }
    if flags.is_empty() {
        return false;
    }
    let mut args: Vec<String> = flags;
    args.push("-O".to_string());
    args.push("cancel".to_string());
    args.push("-L".to_string());
    args.push(format!("{port}:127.0.0.1:{far_port}"));
    args.push(spec.target.clone());
    let argv: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut command = Command::new(program);
    command.args(&argv).stdin(Stdio::null());
    #[cfg(test)]
    if let Some(canned) = crate::host_argv_tests::recorded_command(&command, None) {
        return canned.is_ok_and(|out| out.ok);
    }
    command.output().map(|out| out.status.success()).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Flags that stand in for a real held master, so the cases behind the
    /// held connection check are reachable at all. Their content does not
    /// matter to these tests; their PRESENCE is what the check reads.
    fn held() -> Vec<String> {
        vec!["-o".to_string(), "ControlPath=/tmp/dmux-test.s".to_string()]
    }

    struct Stub {
        dir: std::path::PathBuf,
        path: std::path::PathBuf,
    }

    impl std::ops::Deref for Stub {
        type Target = std::path::Path;
        fn deref(&self) -> &std::path::Path {
            &self.path
        }
    }

    impl Drop for Stub {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn stub(name: &str, code: i32) -> Stub {
        let dir = std::env::temp_dir()
            .join(format!("dmux-mediadoor-{}-{}", std::process::id(), name));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ssh");
        std::fs::write(&path, format!("#!/bin/sh\nexit {code}\n")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        Stub { dir, path }
    }

    /// A free port is a real one, and letting it go leaves it bindable.
    ///
    /// The second half is the property the retry design rests on: if dropping
    /// the listener did not release the port, the forward could never take it.
    #[test]
    fn a_chosen_port_is_released_so_the_forward_can_take_it() {
        let _serial = crate::wire_gate::test_serial();
        let port = free_port().expect("a loopback port");
        assert!(port > 0);
        let again = TcpListener::bind(("127.0.0.1", port));
        assert!(again.is_ok(), "port {port} was not released when the listener dropped");
    }

    #[test]
    fn a_missing_transport_is_not_a_refusal() {
        let _serial = crate::wire_gate::test_serial();
        assert_eq!(
            open_media_forward_with("dmux-no-such-transport", crate::TEST_HOST, held(), 8791, || Some(49871)),
            MediaForward::TransportMissing
        );
    }

    /// With no held connection there is no master, and that is refused in this
    /// app's voice rather than by letting ssh exit 255 into the operator's face.
    #[test]
    fn no_held_connection_is_refused_before_ssh_is_run() {
        let _serial = crate::wire_gate::test_serial();
        match open_media_forward_with("/bin/sh", crate::TEST_HOST, Vec::new(), 8791, || Some(49871)) {
            MediaForward::Refused { detail } => {
                assert!(detail.contains("holds no connection"), "{detail}");
            }
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    /// A machine that cannot bind a port says so, and does not spin.
    #[test]
    fn no_bindable_port_is_refused_in_words() {
        let _serial = crate::wire_gate::test_serial();
        match open_media_forward_with("/bin/sh", crate::TEST_HOST, held(), 8791, || None) {
            MediaForward::Refused { detail } => {
                assert!(detail.contains("no free loopback port"), "{detail}");
            }
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    /// A REFUSED FORWARD IS RETRIED ON A FRESH PORT, and exactly as many times
    /// as the constant says.
    ///
    /// This is the whole answer to the race the design accepts: the port is
    /// released before ssh is asked for it, so something can take it in between.
    /// A stub that exits 1 stands in for an ssh that refuses every time, and the count
    /// proves the loop both runs and terminates. A retry that reused the SAME
    /// port would be a loop that cannot make progress, so the ports handed out
    /// are recorded and asserted to differ.
    #[test]
    fn a_refused_forward_tries_a_fresh_port_and_then_gives_up() {
        let _serial = crate::wire_gate::test_serial();
        let mut handed: Vec<u16> = Vec::new();
        let mut next = 49871u16;
        let refuses = stub("retry-refuses", 1);
        let outcome = open_media_forward_with(refuses.to_str().unwrap(), crate::TEST_HOST, held(), 8791, || {
            next += 1;
            handed.push(next);
            Some(next)
        });
        assert_eq!(handed.len(), PORT_ATTEMPTS, "every attempt must ask for a new port");
        let mut unique = handed.clone();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), handed.len(), "a retry must not reuse a port: {handed:?}");
        match outcome {
            MediaForward::Refused { .. } => {}
            other => panic!("expected a refusal after {PORT_ATTEMPTS} tries, got {other:?}"),
        }
    }

    /// A stand-in ssh whose warm up (`... true`) leaves a mark and then sleeps `warm_sleep` seconds, and whose
    /// forward exits 0.
    fn warm_stub(name: &str, warm_sleep: u32) -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("dmux-warm-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mark = dir.join("warmed");
        let ssh = dir.join("ssh");
        std::fs::write(
            &ssh,
            format!(
                "#!/bin/sh\nfor last in \"$@\"; do :; done\nif [ \"$last\" = true ]; then : > '{}'; exec sleep {warm_sleep}; fi\nexit 0\n",
                mark.display()
            ),
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o755)).unwrap();
        (ssh, mark)
    }

    #[test]
    fn the_warm_up_has_a_deadline_and_never_runs_without_its_place() {
        let _serial = crate::wire_gate::test_serial();
        let (ssh, mark) = warm_stub("deadline", 30);
        let flags = vec!["-o".to_string(), "ControlPath=/tmp/dmux-warm-deadline.s".to_string()];
        let started = std::time::Instant::now();
        let _ = open_media_forward_with(ssh.to_str().unwrap(), "box.example", flags, 8791, || Some(49873));
        assert!(mark.exists(), "the warm up ran");
        assert!(started.elapsed() < std::time::Duration::from_secs(20), "it was cut: {:?}", started.elapsed());

        let (ssh, mark) = warm_stub("no-place", 0);
        let key = "/tmp/dmux-warm-no-place.s";
        let held: Vec<_> = (0..crate::wire_gate::WIRE_BAR)
            .map(|_| crate::wire_gate::enter_as(key, false, crate::wire_gate::Class::His).unwrap())
            .collect();
        let flags = vec!["-o".to_string(), format!("ControlPath={key}")];
        let _ = open_media_forward_with(ssh.to_str().unwrap(), "box.example", flags, 8791, || Some(49874));
        assert!(!mark.exists(), "no place came, so the warm up never ran");
        drop(held);
    }

    #[test]
    fn an_opened_forward_carries_its_port_beside_the_origin() {
        let _serial = crate::wire_gate::test_serial();
        let accepts = stub("origin-accepts", 0);
        match open_media_forward_with(accepts.to_str().unwrap(), crate::TEST_HOST, held(), 8791, || Some(49871)) {
            MediaForward::Opened { origin, port } => {
                assert_eq!(port, 49871);
                assert_eq!(origin, "http://127.0.0.1:49871");
                // The contract `mediaAddress` builds against: scheme and
                // authority, no path, no trailing slash.
                assert!(!origin.ends_with('/'));
                assert_eq!(origin.matches('/').count(), 2, "only the scheme's own slashes");
            }
            other => panic!("expected an opened forward, got {other:?}"),
        }
    }

    /// WHAT ACTUALLY GOES OUT ON THE WIRE, which nothing else here can see.
    ///
    /// `/bin/true` and `/bin/false` prove the outcomes but throw the argv away,
    /// so the one thing that matters most, the forward specification itself, was
    /// unasserted. A recorder stands in for ssh and every call is read back.
    ///
    /// TWO CALLS ARE EXPECTED AND THE ORDER IS THE POINT: the warm-up query
    /// first, so `ControlMaster=auto` leaves a master behind, then the forward.
    /// `-O forward` talks to a socket that is already there and exits 255 when
    /// it is not, so a forward sent first would fail on every fresh app start.
    #[test]
    fn the_master_is_dialled_first_and_then_the_forward_is_added_to_it() {
        let _serial = crate::wire_gate::test_serial();
        let dir = std::env::temp_dir().join(format!("dmux-mediadoor-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let log = dir.join("argv.txt");
        let _ = std::fs::remove_file(&log);
        let recorder = dir.join("ssh-recorder");
        std::fs::write(
            &recorder,
            format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> {}\nexit 0\n", log.display()),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&recorder, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        let outcome = open_media_forward_with(
            recorder.to_str().unwrap(),
            crate::TEST_HOST,
            held(), 8791, || Some(49871),
        );
        assert!(matches!(outcome, MediaForward::Opened { .. }), "{outcome:?}");

        let seen = std::fs::read_to_string(&log).unwrap();
        let calls: Vec<&str> = seen.lines().collect();
        assert_eq!(calls.len(), 2, "the warm-up and the forward, in that order: {calls:?}");

        // 1. The warm-up: the held flags and a trivial command, no forwarding.
        assert!(calls[0].contains("ControlPath="), "the warm-up must carry the held flags: {}", calls[0]);
        assert!(calls[0].ends_with(" true"), "the warm-up is a trivial query: {}", calls[0]);
        assert!(!calls[0].contains("-O"), "the warm-up must not be a control command: {}", calls[0]);

        // 2. The forward itself, on the master the warm-up left behind.
        assert!(calls[1].contains("-O forward"), "{}", calls[1]);
        assert!(
            calls[1].contains("-L 49871:127.0.0.1:8791"),
            "the Mac side port is dynamic and the far side is the door's own: {}",
            calls[1]
        );
        assert!(calls[1].contains("ControlPath="), "the forward must ride the held master: {}", calls[1]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn media_service_requires_an_explicit_valid_port() {
        for value in [None, Some(""), Some("0"), Some("65536"), Some("localhost")] {
            assert_eq!(configured_port(value), None);
        }
        assert_eq!(configured_port(Some("4321")), Some(4321));
    }

    /// Cancel refuses the same two ways open does, so a caller cannot be told a
    /// forward came down when nothing was asked.
    #[test]
    fn cancel_refuses_without_a_transport_or_a_master() {
        let _serial = crate::wire_gate::test_serial();
        let accepts = stub("cancel-accepts", 0);
        let refuses = stub("cancel-refuses", 1);
        let accepts = accepts.to_str().unwrap();
        let refuses = refuses.to_str().unwrap();
        assert!(!cancel_media_forward_with("dmux-no-such-transport", crate::TEST_HOST, held(), 8791, 49871));
        assert!(!cancel_media_forward_with(accepts, crate::TEST_HOST, Vec::new(), 8791, 49871));
        // And it reports the far side's answer rather than assuming success.
        assert!(cancel_media_forward_with(accepts, crate::TEST_HOST, held(), 8791, 49871));
        assert!(!cancel_media_forward_with(refuses, crate::TEST_HOST, held(), 8791, 49871));
    }
}
