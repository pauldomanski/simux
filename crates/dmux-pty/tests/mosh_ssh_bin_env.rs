//! A MOSH ATTACH ON A PLAIN HOST HONOURS `DMUX_SSH_BIN`, read from the process
//! environment the way the app reads it.
//!
//! WHAT IT HOLDS. `DMUX_SSH_BIN` names the ssh every attach runs. The first mosh
//! fix passed it to mosh's inner ssh only for a host written as a full ssh line
//! with `-i` or `-p`; a plain `user@host` or a config alias got no `--ssh` at
//! all, so mosh ran whatever `ssh` its own `PATH` found, which is the
//! known_hosts leak the fix was meant to close (checker, bb-s7 at 5658ec70).
//! With the default program a plain host still gets no flag, so the argv parity
//! fixture does not move while the variable is unset.
//!
//! WHY AN INTEGRATION TEST, and why it re-execs itself, for the reason
//! `tests/agent_instance_env.rs` states: `std::env::set_var` in a test process
//! the harness has already threaded reaches every sibling test, and in
//! production the variable is in the environment before the app starts. So one
//! test reads the environment it was given, and a second runs THIS binary three
//! times (the variable set, set to the default name, and absent), so one
//! `cargo test` proves all three.
use dmux_pty::{lane_argv_via, mosh_bin, remote_shell_argv_via, SSH_BIN};

/// The reading test, named so the driver can run it alone.
/// The server floor mosh is handed on every attach, spelled out in full.
const FLOOR: &str = "--server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server";
const READER: &str = "the_mosh_argv_follows_the_ssh_this_process_was_launched_with";
/// Set on the driven runs so the driver never drives itself.
const DRIVEN: &str = "DMUX_MOSH_SSH_BIN_DRIVEN";
const LAUNCH: &str = "online --own-size ops";

/// `DMUX_SSH_BIN` as the crate reads it: a blank value is no instruction.
fn given_ssh() -> Option<String> {
    std::env::var("DMUX_SSH_BIN")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[test]
fn the_mosh_argv_follows_the_ssh_this_process_was_launched_with() {
    let flag = match given_ssh() {
        Some(ssh) if ssh != SSH_BIN => Some(format!("--ssh={ssh}")),
        _ => None,
    };
    for host in ["dev@box.example", "build-box"] {
        let attach = lane_argv_via(None, host, LAUNCH).expect("a plain host parses");
        let mut want = vec![mosh_bin()];
        want.extend(flag.clone());
        want.push(FLOOR.to_string());
        want.extend([host, "--", "bash", "-lc", LAUNCH].map(str::to_string));
        assert_eq!(attach, want, "the mosh attach on {host}");

        let shell = remote_shell_argv_via(None, host).expect("a plain host parses");
        let mut want = vec![mosh_bin()];
        want.extend(flag.clone());
        want.push(FLOOR.to_string());
        want.push(host.to_string());
        assert_eq!(shell, want, "the mosh shell on {host}");

        // Captured by the driver below, never retyped by it.
        println!("MOSH_ATTACH {}", attach.join(" "));
        println!("MOSH_SHELL {}", shell.join(" "));
    }
}

#[test]
fn one_cargo_test_proves_a_set_a_default_and_an_absent_ssh() {
    if std::env::var_os(DRIVEN).is_some() {
        return;
    }
    let exe = std::env::current_exe().expect("the harness names its own binary");
    let run = |ssh: Option<&str>| -> String {
        let mut command = std::process::Command::new(&exe);
        command
            .env(DRIVEN, "1")
            .env_remove("DMUX_MOSH_BIN")
            .args([READER, "--exact", "--test-threads", "1", "--nocapture"]);
        match ssh {
            Some(value) => command.env("DMUX_SSH_BIN", value),
            None => command.env_remove("DMUX_SSH_BIN"),
        };
        let out = command.output().expect("the driven run starts");
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(out.status.success(), "the run with DMUX_SSH_BIN {ssh:?} failed:\n{text}");
        text
    };

    /* Each run must SHOW its argv, so a filter that matched no test, or a run
     * whose variable never reached the crate, cannot pass by saying nothing. */
    let set = run(Some("/opt/x/ssh"));
    for line in [
        "MOSH_ATTACH mosh --ssh=/opt/x/ssh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server dev@box.example -- bash -lc online --own-size ops",
        "MOSH_SHELL mosh --ssh=/opt/x/ssh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server dev@box.example",
        "MOSH_ATTACH mosh --ssh=/opt/x/ssh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server build-box -- bash -lc online --own-size ops",
        "MOSH_SHELL mosh --ssh=/opt/x/ssh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server build-box",
    ] {
        assert!(set.contains(line), "the set run did not emit {line:?}:\n{set}");
    }

    for (label, ssh) in [("default", Some(SSH_BIN)), ("absent", None)] {
        let text = run(ssh);
        for line in [
            "MOSH_ATTACH mosh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server dev@box.example -- bash -lc online --own-size ops",
            "MOSH_SHELL mosh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server dev@box.example",
            "MOSH_ATTACH mosh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server build-box -- bash -lc online --own-size ops",
            "MOSH_SHELL mosh --server=env MOSH_SERVER_NETWORK_TMOUT=86400 mosh-server build-box",
        ] {
            assert!(text.contains(line), "the {label} run did not emit {line:?}:\n{text}");
        }
        assert!(!text.contains("--ssh="), "the {label} run passed mosh an ssh:\n{text}");
    }
}
