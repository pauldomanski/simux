mod common;

use dmux_pty::{agent_instance, default_launch, SpawnOptions, AGENT_INSTANCE_ENV};

#[test]
fn the_argv_follows_the_marker_this_process_was_launched_with() {
    // The test process accepts a lane name so it can emit the actual launch command.
    let lane = std::env::var("DMUX_AGENT_TEST_LANE").unwrap_or_else(|_| "sales".to_string());
    let seat = SpawnOptions::seat(&lane, std::env::temp_dir(), common::TEST_HOST, None);
    let line = seat
        .argv_with_fallback()
        .expect("a plain host parses")
        .0
        .last()
        .expect("an argv ends in its launch line")
        .clone();
    let marked = std::env::var(AGENT_INSTANCE_ENV).ok().as_deref() == Some("agent");

    // Capture the command produced by this process.
    println!("EMITTED_LINE {line}");
    assert_eq!(
        agent_instance(),
        marked,
        "the crate must read the marker this process was launched with"
    );
    if marked {
        assert_eq!(
            line,
            format!("ESTATE_DMUX_INSTANCE=agent tmux attach -f ignore-size -t ={lane}")
        );
        assert!(!line.contains("--own-size"));
    } else {
        assert_eq!(line, default_launch(&lane));
    }
}

#[test]
fn the_size_claim_follows_the_marker_this_process_was_launched_with() {
    const NO_TRANSPORT: &str = "/nonexistent/dmux-row236-no-such-transport";
    let drove = dmux_pty::lane_reclaim_size_with(NO_TRANSPORT, "", "dmux", 182, 28);
    let released = dmux_pty::lane_release_window_with(NO_TRANSPORT, "", "dmux", "@9", "dmuxa-1");
    if agent_instance() {
        assert_eq!(
            drove,
            dmux_pty::LaneReclaim::AgentInstance {
                detail: dmux_pty::AGENT_NO_SIZE_CLAIM.to_string()
            },
            "a marked process must refuse the drive before it resolves a transport"
        );
        assert_eq!(
            released,
            dmux_pty::LaneRelease::AgentInstance {
                detail: dmux_pty::AGENT_NO_SIZE_CLAIM.to_string()
            }
        );
    } else {
        assert_eq!(drove, dmux_pty::LaneReclaim::TransportMissing);
        assert_eq!(released, dmux_pty::LaneRelease::TransportMissing);
    }
}

#[test]
fn one_cargo_test_proves_both_instances() {
    if std::env::var(AGENT_INSTANCE_ENV).is_ok() {
        return;
    }
    let exe = std::env::current_exe().expect("the harness names its own binary");
    let out = std::process::Command::new(exe)
        .env(AGENT_INSTANCE_ENV, "agent")
        .args(["--test-threads", "1", "--nocapture"])
        .output()
        .expect("the marked run starts");
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(out.status.success(), "the marked run failed:\n{text}");
    /* AND IT REALLY WAS MARKED. Without this, a marked run whose marker never
     * reached the crate would pass by taking every unmarked branch, which is
     * the exact failure this test was written to catch. */
    assert!(
        text.contains("EMITTED_LINE ESTATE_DMUX_INSTANCE=agent tmux attach -f ignore-size"),
        "the marked run did not emit an agent's attach line:\n{text}"
    );
}
