mod common;

use dmux_pty::{
    agent_instance, lane_reclaim_size_with, lane_release_window_with, press_copy, press_send_lanes, LaneReclaim,
    LaneRelease, PtyError, PtyManager, SpawnOptions, AGENT_INSTANCE_ENV, AGENT_NO_SIZE_CLAIM, PRESS_ANSWERS_ROOT_ENV,
    PRESS_COPY_NOT_SENT, PRESS_SEND_LANES_ENV,
};

/// A lane name no host carries, so the attach below can never reach a session.
const ABSENT_LANE: &str = "press-copy-env-absent-lane";

/// A transport no machine carries, so a drive that is NOT refused stops at the
/// missing program and no run of this file spends an ssh.
const NO_TRANSPORT: &str = "/nonexistent/dmux-press-copy-no-such-transport";

const COPY_ROOT: &str = "scratch/dmux/ship-l-20261003/press/copy-fixture/answers";

const FIXTURE_LANE: &str = "hubpress-fixture";

fn copy_by_environment() -> bool {
    std::env::var(PRESS_ANSWERS_ROOT_ENV).is_ok_and(|v| !v.trim().is_empty())
}

#[test]
fn the_attach_follows_the_press_copy_this_process_was_launched_with() {
    let copy = copy_by_environment();
    assert_eq!(press_copy(), copy, "the crate must read the copy this process was launched with");
    let last = |lane: &str| -> String {
        SpawnOptions::seat(lane, std::env::temp_dir(), common::TEST_HOST, None)
            .argv_with_fallback()
            .expect("a plain host parses")
            .0
            .last()
            .expect("an argv ends in its launch line")
            .clone()
    };
    let real = last("dmux");
    let scratch = last(FIXTURE_LANE);
    println!("EMITTED_LINE real {real}");
    println!("EMITTED_LINE scratch {scratch}");
    if copy {
        assert!(press_send_lanes().is_some());
        assert!(real.ends_with("tmux attach -r -f ignore-size -t =dmux"), "{real}");
        assert!(!real.contains("online"), "{real}");
        if std::env::var("DMUX_PRESS_SEND_LANES").map_or(true, |v| v.trim().is_empty()) {
            assert_eq!(press_send_lanes(), Some(Vec::new()));
            assert!(scratch.contains(" -r "), "an unlisted lane must stay read only: {scratch}");
        }
    } else {
        assert_eq!(press_send_lanes(), None);
        assert!(!real.contains(" -r "), "{real}");
        assert!(!scratch.contains(" -r "), "{scratch}");
    }
}

#[test]
fn the_write_wall_follows_the_press_copy_this_process_was_launched_with() {
    let copy = copy_by_environment();
    let (manager, events) = PtyManager::new();
    std::thread::spawn(move || while events.recv().is_ok() {});
    let spawned = manager
        .spawn(SpawnOptions::attach(ABSENT_LANE, std::env::temp_dir()).on_host("local"))
        .expect("a local attach spawns, whether or not its lane exists");
    let wrote = manager.write(&spawned.id, "words\r");
    let _ = manager.kill(&spawned.id);
    match wrote {
        Err(PtyError::PressCopyClosed { lane }) => {
            assert!(copy, "a DMUX that is not a press copy refused a write");
            assert_eq!(lane, ABSENT_LANE);
            println!("WRITE_WALL refused {lane}");
        }
        other => {
            assert!(!copy, "a press copy wrote to a lane it may not write to: {other:?}");
            if let Err(err) = other {
                assert_ne!(err.to_string(), PRESS_COPY_NOT_SENT);
            }
        }
    }
}

#[test]
fn the_drive_follows_the_press_copy_this_process_was_launched_with() {
    let closed = copy_by_environment() || agent_instance();
    let refused = LaneReclaim::AgentInstance { detail: AGENT_NO_SIZE_CLAIM.to_string() };
    let release_refused = LaneRelease::AgentInstance { detail: AGENT_NO_SIZE_CLAIM.to_string() };
    for lane in ["dmux", FIXTURE_LANE] {
        let drove = lane_reclaim_size_with(NO_TRANSPORT, "", lane, 182, 28);
        let released = lane_release_window_with(NO_TRANSPORT, "", lane, "@9", "dmuxa-1");
        if closed {
            assert_eq!(drove, refused, "a press copy or an agent sent the drive line to {lane}");
            assert_eq!(released, release_refused, "a press copy or an agent sent the release to {lane}");
        } else {

            assert_eq!(drove, LaneReclaim::TransportMissing, "Operator's DMUX lost its drive on {lane}");
            assert_eq!(released, LaneRelease::TransportMissing, "Operator's DMUX lost its release on {lane}");
        }
        println!("DRIVE {lane} {}", if drove == refused { "refused" } else { "open" });
    }
}

fn run_as_copy(marker: bool) -> String {
    let exe = std::env::current_exe().expect("the harness names its own binary");
    let mut cmd = std::process::Command::new(exe);
    cmd.env(PRESS_ANSWERS_ROOT_ENV, COPY_ROOT).env_remove(PRESS_SEND_LANES_ENV);
    if marker {
        cmd.env(AGENT_INSTANCE_ENV, "agent");
    } else {
        cmd.env_remove(AGENT_INSTANCE_ENV);
    }
    let out = cmd.args(["--test-threads", "1", "--nocapture"]).output().expect("the copy's run starts");
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "the copy's run (marker {marker}) failed:\n{text}");
    text
}

#[test]
fn one_cargo_test_proves_the_copy_and_operators_dmux() {
    if std::env::var(PRESS_ANSWERS_ROOT_ENV).is_ok() {
        return;
    }
    let text = run_as_copy(true);

    assert!(
        text.contains("EMITTED_LINE real ESTATE_DMUX_INSTANCE=agent tmux attach -r -f ignore-size -t =dmux"),
        "the copy's run did not attach the real lane read only:\n{text}"
    );
    assert!(
        text.contains(&format!("WRITE_WALL refused {ABSENT_LANE}")),
        "the copy's run did not refuse the write to a real lane:\n{text}"
    );
    assert!(text.contains("DRIVE dmux refused"), "the copy's run sent the drive line to a real lane:\n{text}");

    /* THE COPY WITHOUT THE MARKER: only the press root says it is a copy, so
     * this is the run that fails if the drive reads the marker alone. */
    let bare = run_as_copy(false);
    assert!(
        bare.contains("EMITTED_LINE real tmux attach -r -f ignore-size -t =dmux"),
        "the unmarked copy's run did not attach the real lane read only:\n{bare}"
    );
    assert!(
        bare.contains(&format!("WRITE_WALL refused {ABSENT_LANE}")),
        "the unmarked copy's run did not refuse the write to a real lane:\n{bare}"
    );
    assert!(bare.contains("DRIVE dmux refused"), "the unmarked copy sent the drive line to a real lane:\n{bare}");
    assert!(
        bare.contains(&format!("DRIVE {FIXTURE_LANE} refused")),
        "the unmarked copy sent the drive line to its scratch lane:\n{bare}"
    );
}
