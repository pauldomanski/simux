mod common;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{PoisonError, RwLock};

use dmux_pty::{agent_instance, AGENT_INSTANCE_ENV, PRESS_ANSWERS_ROOT_ENV};

/// No spawn while a stub is open for writing (ETXTBSY), the cure
/// `tests/inbox_receipts.rs` documents.
static SPAWN_GATE: RwLock<()> = RwLock::new(());

fn spawning<T>(run: impl FnOnce() -> T) -> T {
    let _shared = SPAWN_GATE.read().unwrap_or_else(PoisonError::into_inner);
    run()
}

fn write_stub(path: &Path, content: &str) {
    let _exclusive = SPAWN_GATE.write().unwrap_or_else(PoisonError::into_inner);
    fs::write(path, content).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
}

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

const NOTE: &str = "20261001T0800Z-agent-noread.md";

/// A scratch HOME with one filed note under `dmux`, and a transport that runs
/// whatever it is handed there.
fn fixture(tag: &str) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("agent-inbox-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join(".dmux/answers/dmux")).unwrap();
    fs::write(
        root.join(".dmux/answers/dmux").join(NOTE),
        "---\nlane: dmux\nasked: 2026-10-01T08:00Z\nquestion: Has Operator read this?\ntype: bullets\n---\nBody.\n",
    )
    .unwrap();
    let fake = root.join("ssh");
    write_stub(
        &fake,
        &format!("#!/bin/sh\nfor c; do :; done\nHOME={} /bin/sh -c \"$c\"\n", quote(root.to_str().unwrap())),
    );
    (root, fake)
}

fn rows_of(path: &Path) -> Vec<serde_json::Value> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[test]
fn opening_a_lane_inbox_and_a_card_follows_the_marker_this_process_was_launched_with() {
    let marked = std::env::var(AGENT_INSTANCE_ENV).ok().as_deref() == Some("agent");
    assert_eq!(agent_instance(), marked, "the crate must read the marker this process was launched with");
    assert!(
        std::env::var(PRESS_ANSWERS_ROOT_ENV).is_err(),
        "a press answers root would skip the writes for its own reason and prove nothing here"
    );
    println!("AGENT_INBOX_RUN marked={marked}");

    let (root, fake) = fixture(if marked { "agent" } else { "mac" });
    let ssh = fake.to_str().unwrap();
    let reads = root.join(".dmux/state/inbox-reads/reads.ndjson");
    let marks = root.join(".dmux/state/inbox-reads/inbox-marks.ndjson");

    /* OPENING A LANE INBOX: one listing, carrying the read id and the outcome
     * of the read before it, which is what the inbox's own sweep sends. */
    let previous = serde_json::json!({"readId": "lane-inbox-0", "clientDurationMs": 812,
        "timedOut": false, "failed": false, "shownCount": 1, "shownIds": [format!("dmux/{NOTE}")]});
    let listed = spawning(|| dmux_pty::answers_index_receipt_on(ssh, common::TEST_HOST, 120, "lane-inbox-1", Some(&previous)));

    match &listed {
        dmux_pty::AnswersIndex::Read { rows, refused, .. } => {
            assert!(refused.is_empty(), "{refused:?}");
            assert_eq!(rows.len(), 1, "{rows:?}");
            assert_eq!((rows[0].lane.as_str(), rows[0].file.as_str()), ("dmux", NOTE));
            assert_eq!(rows[0].question, "Has Operator read this?");
        }
        other => panic!("the listing must read the fixture on either instance, got {other:?}"),
    }

    /* OPENING A CARD: the read mark an open that landed asks for. */
    let mark = spawning(|| {
        dmux_pty::inbox_mark_write_with(ssh, common::TEST_HOST, "dmux", NOTE, dmux_pty::InboxMark::Read, "0badc0de")
    });

    /* THE EVIDENCE, printed before any assertion so a failing run names
     * everything it wrote rather than only the first thing it checked. */
    let instances = |rows: &[serde_json::Value]| -> Vec<String> {
        rows.iter().map(|r| r["instance"].as_str().unwrap_or("?").to_string()).collect()
    };
    println!(
        "AGENT_INBOX_EVIDENCE marked={marked} receipts={:?} marks={:?} mark_answer={mark:?}",
        instances(&rows_of(&reads)),
        instances(&rows_of(&marks)),
    );

    if marked {
        assert!(!reads.exists(), "the agent instance wrote a read receipt: {:?}", rows_of(&reads));
        assert!(!marks.exists(), "the agent instance wrote an inbox mark: {:?}", rows_of(&marks));
        assert!(
            matches!(mark, dmux_pty::InboxMarkWrite::Skipped { ref detail } if detail.contains("agent instance")),
            "an agent instance must skip the mark and say why, got {mark:?}"
        );
        assert!(
            !root.join(".dmux/state").exists(),
            "the agent instance wrote something under ~/.dmux/state"
        );
    } else {

        let receipts = rows_of(&reads);
        assert_eq!(receipts.len(), 1, "{receipts:?}");
        assert_eq!(receipts[0]["instance"], "mac");
        assert_eq!(receipts[0]["readId"], "lane-inbox-1");
        assert_eq!(receipts[0]["ids"], serde_json::json!([format!("dmux/{NOTE}")]));
        assert_eq!(receipts[0]["previous"], previous);
        assert_eq!(mark, dmux_pty::InboxMarkWrite::Done);
        let written = rows_of(&marks);
        assert_eq!(written.len(), 1, "{written:?}");
        assert_eq!(written[0]["instance"], "mac");
        assert_eq!(written[0]["mark"], "read");
        assert_eq!(written[0]["lane"], "dmux");
        assert_eq!(written[0]["note"], NOTE);
        assert_eq!(written[0]["digest"], "0badc0de");
    }
    fs::remove_dir_all(root).unwrap();
}

/// THE MARKED RUN IS DRIVEN FROM HERE, so one `cargo test` proves both
/// instances (`tests/agent_instance_env.rs`, the same test and the same
/// reason). The inner run returns from this test at once, so there is no
/// recursion.
#[test]
fn one_cargo_test_proves_both_instances() {
    if std::env::var(AGENT_INSTANCE_ENV).is_ok() {
        return;
    }
    let exe = std::env::current_exe().expect("the harness names its own binary");
    let out = std::process::Command::new(exe)
        .env(AGENT_INSTANCE_ENV, "agent")
        .env_remove(PRESS_ANSWERS_ROOT_ENV)
        .args(["--test-threads", "1", "--nocapture"])
        .output()
        .expect("the marked run starts");
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "the marked run failed:\n{text}");
    /* AND IT REALLY WAS MARKED, or a run whose marker never reached the crate
     * would pass by taking the unmarked branch. */
    assert!(text.contains("AGENT_INBOX_RUN marked=true"), "the marked run never ran marked:\n{text}");
}
