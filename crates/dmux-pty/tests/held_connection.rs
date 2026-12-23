//! Queries reuse held connections except the inbox, which owns its deadline.
//!
//! WHY THIS FILE IS AN INTEGRATION TEST AND NOT A UNIT ONE. The directory this
//! process may hold its masters under is a `OnceLock`, set once by the app at
//! startup, which is the whole reason the thirty seams did not each have to
//! grow a parameter. A `OnceLock` is per PROCESS, and every unit test in
//! `lib.rs` shares one process with every other: a test that set the root there
//! would put control options on the argv of every argv-shape assertion in the
//! crate. An integration test is its own binary, so it can set the root and
//! nothing else can see it.
//!
//! WHAT IT GUARDS, in two parts.
//!
//!   1. THE SEAMS THAT EXIST. Six of them are driven against a fake ssh that
//!      records its own argv, and every recorded argv has to carry the reuse
//!      options, name the SAME socket for the same endpoint, and keep the
//!      identity, the port and the target in the places the rest of the crate
//!      asserts they are.
//!   2. THE SEAM SOMEBODY WRITES NEXT. A reader over `lib.rs` itself, because
//!      no fixture can drive a function that does not exist yet. Every
//!      `BatchMode=yes` outside the one helper is a fresh dial by construction,
//!      so the test names the two that are allowed to be there and fails on a
//!      third. That is the accident this round exists to stop repeating: on
//!      2026-09-03 the server was taking about thirty five handshakes a minute
//!      from this app because twenty nine seams had each written those four
//!      words for themselves.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

/// A host with an identity and a port, so the argv's ORDER can be asserted and
/// not just its contents.
const HOST: &str = "ssh -i /tmp/dmux-w81-key -p 2222 walker@127.0.0.1";

/// A short root, because the socket path ceiling is the reason this whole
/// mechanism can answer nothing, and a test that quietly took that branch would
/// pass while proving the opposite of its name.
fn root() -> PathBuf {
    std::env::temp_dir().join(format!("h{}", std::process::id()))
}

/// A stand-in for ssh that appends its own argv to a log and answers nothing
/// any seam can parse. Every seam under test refuses on that, which is what
/// this file wants: the argv is the evidence, not the answer.
///
/// NOT NAMED `ssh`, AND THAT COST A RUN. The cache root's own socket directory
/// is `<root>/ssh`, so a fake called that is a FILE where the directory has to
/// be, `control_flags` finds no directory and answers empty exactly as it is
/// written to, and the test fails saying the seams dial fresh when the seams
/// are fine and the fixture is not.
fn fake_ssh(log: &Path) -> PathBuf {
    let path = root().join("fake-ssh");
    fs::write(
        &path,
        format!(
            "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> {}; done\nprintf 'ARGV\\n' >> {}\nexit 0\n",
            log.display(),
            log.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    path
}

/// Every argv the fake was handed, one vector each.
fn calls(log: &Path) -> Vec<Vec<String>> {
    let raw = fs::read_to_string(log).unwrap_or_default();
    let mut out = Vec::new();
    let mut one = Vec::new();
    for line in raw.lines() {
        if line == "ARGV" {
            out.push(std::mem::take(&mut one));
        } else {
            one.push(line.to_string());
        }
    }
    out
}

#[test]
fn host_queries_share_a_master_except_the_independent_inbox() {
    let root = root();
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let log = root.join("argv.log");
    let ssh = fake_ssh(&log);
    let ssh = ssh.to_str().unwrap();

    dmux_pty::doccache::hold_connections_under(Some(root.clone()));

    // Six seams, chosen because they are the ones the dock polls: the lane
    // sidecar, the attention index, the subagent index, the answers listing,
    // the workspace map and one lane's geometry.
    let _ = dmux_pty::lane_intel_with(ssh, HOST, "dmux");
    let _ = dmux_pty::attention_index_on(ssh, HOST);
    let _ = dmux_pty::subagents_index_on(ssh, HOST);
    let _ = dmux_pty::answers_index_on(ssh, HOST, 20);
    let _ = dmux_pty::list_workspaces_on_with(ssh, HOST);
    let _ = dmux_pty::lane_geometry_with(ssh, HOST, "dmux");

    let calls = calls(&log);
    assert_eq!(calls.len(), 6, "six seams should have dialled once each: {calls:?}");

    let mut sockets = Vec::new();
    let mut inbox_socket: Option<String> = None;
    for (index, argv) in calls.iter().enumerate() {
        assert!(
            argv.iter().any(|word| word == "ControlMaster=auto"),
            "a host query was built without the held connection: {argv:?}",
        );
        assert!(
            argv.iter().any(|word| word == "ControlPersist=300"),
            "a held query must outlive a twenty second poll: {argv:?}",
        );
        assert!(
            argv.iter().any(|word| word == "ServerAliveInterval=15"),
            "a held master must be able to notice a dead link: {argv:?}",
        );
        let socket = argv
            .iter()
            .find_map(|word| word.strip_prefix("ControlPath="))
            .expect("a held query names its socket")
            .to_string();

        /* THE SHAPE THE REST OF THE CRATE COUNTS ON. Its argv assertions read
         * backwards from the target, so the identity and the port stay where
         * they were and the control options go in front of them. */
        let target = argv.iter().position(|word| word == "walker@127.0.0.1").unwrap();
        assert_eq!(argv[target - 4], "-i", "{argv:?}");
        assert_eq!(argv[target - 3], "/tmp/dmux-w81-key", "{argv:?}");
        assert_eq!(argv[target - 2], "-p", "{argv:?}");
        assert_eq!(argv[target - 1], "2222", "{argv:?}");
        let control = argv.iter().position(|word| word == "ControlMaster=auto").unwrap();
        assert!(control < target - 4, "the control options come first: {argv:?}");

        if index == 3 {
            /* THE INBOX LISTING RIDES A HELD MASTER OF ITS OWN (speed build, rank 3.1, 17 Oct 2026): its own socket,
             * `<hash>-inbox.s`, kept 120 s, with the listing's keepalive of ten seconds three times, so it never queues
             * behind the shared master and the shared master never queues behind it. OpenSSH takes the first option. */
            for (key, value) in [("ControlMaster=", "auto"), ("ControlPersist=", "120"),
                                 ("ServerAliveInterval=", "10"), ("ServerAliveCountMax=", "3"),
                                 ("ConnectTimeout=", "5")] {
                assert_eq!(argv.iter().find_map(|word| word.strip_prefix(key)), Some(value), "{argv:?}");
            }
            assert!(socket.ends_with("-inbox.s"), "the inbox names its own socket: {socket}");
            assert!(
                socket.starts_with(root.join("ssh").to_str().unwrap()),
                "the inbox socket lives under the root the app named: {socket}",
            );
            inbox_socket = Some(socket);
        } else {
            sockets.push(socket);
        }
    }

    // The other five queries continue sharing one socket for this endpoint.
    sockets.dedup();
    assert_eq!(sockets.len(), 1, "one endpoint must name one socket: {sockets:?}");
    let inbox_socket = inbox_socket.expect("the inbox listing dialled");
    assert_ne!(inbox_socket, sockets[0], "the inbox never shares the other queries' master");
    assert!(
        sockets[0].starts_with(root.join("ssh").to_str().unwrap()),
        "the socket lives under the root the app named: {sockets:?}",
    );

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn a_new_seam_cannot_spell_its_own_ssh_options() {
    /* THE TWO THAT MAY. `HostSpec::query_flags_with` is the helper every query
     * goes through, and it is where the four words now live. `seat_turn_argv`
     * is the one seam that stays on a connection of its own, on purpose and
     * with its reason written beside it: a turn is a stream that lives for as
     * long as the model is answering and has to own its own liveness. */
    const ALLOWED: [&str; 2] = ["query_flags_with", "seat_turn_argv"];

    let source = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("lib.rs"),
    )
    .unwrap();

    let mut owner = String::new();
    let mut stray: Vec<(usize, String)> = Vec::new();
    for (number, line) in source.lines().enumerate() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("pub fn ").or_else(|| trimmed.strip_prefix("fn ")) {
            if line.len() - trimmed.len() <= 4 {
                owner = rest.split(['(', '<', ' ']).next().unwrap_or_default().to_string();
            }
        }
        // A doc comment quoting the old shape is prose, not an argv.
        if trimmed.starts_with("//") || trimmed.starts_with("*") {
            continue;
        }
        if line.contains("BatchMode=yes") && !ALLOWED.contains(&owner.as_str()) {
            stray.push((number + 1, owner.clone()));
        }
    }

    /* THE TEST SUITE ITSELF IS ALLOWED TO SPELL AN ARGV, because asserting the
     * shape of one is what several of its tests are for. Only the production
     * half of the file is read. */
    let tests_start = source
        .find("\nmod tests {")
        .or_else(|| source.find("\npub mod tests {"))
        .map(|at| source[..at].lines().count())
        .unwrap_or(usize::MAX);
    stray.retain(|(number, _)| *number < tests_start);

    assert!(
        stray.is_empty(),
        "these seams build an ssh argv of their own instead of asking \
         HostSpec::query_flags for one, so every call is a fresh handshake: {stray:?}",
    );
}
