mod common;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{PoisonError, RwLock};

/// NO SPAWN WHILE A STUB IS OPEN FOR WRITING. Linux refuses to exec a file
/// while any process holds it open for writing ("Text file busy", ETXTBSY).
/// The tests run on parallel threads, and a spawn on one thread copies this
/// process's whole fd table into its child, including a writer another thread
/// has open at that instant; the child keeps that copy until its own exec
/// closes it, because O_CLOEXEC only acts at exec. So a stub closed on this
/// thread can still have a writer in another test's half started child, and
/// its exec fails. A write under the exclusive side and every spawn under the
/// shared side means no child is ever created while a writer is open. Writing
/// to a temporary name and renaming does not help: the busy count belongs to
/// the file itself, and a rename keeps the same file. The same cure as
/// tests/model_switch.rs.
static SPAWN_GATE: RwLock<()> = RwLock::new(());

/// Run something that may spawn a child, never while a stub is being written.
fn spawning<T>(run: impl FnOnce() -> T) -> T {
    let _shared = SPAWN_GATE.read().unwrap_or_else(PoisonError::into_inner);
    run()
}

/// Write an executable stub. Exclusive: no other thread spawns while this
/// writer is open.
fn write_stub(path: &Path, content: &str) {
    let _exclusive = SPAWN_GATE.write().unwrap_or_else(PoisonError::into_inner);
    fs::write(path, content).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
}

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[test]
fn inbox_listing_kills_stuck_child_before_next_tick_and_avoids_shared_master() {
    let root = std::env::temp_dir().join(format!("inbox-timeout-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let record = root.join("child.json");
    let fake = root.join("ssh");
    write_stub(&fake, &format!(
        "#!/usr/bin/python3\nimport json, os, sys, time\nwith open({}, 'w') as f: json.dump(dict(pid=os.getpid(), argv=sys.argv[1:]), f)\ntime.sleep(90)\n",
        serde_json::to_string(record.to_str().unwrap()).unwrap(),
    ));
    let started = std::time::Instant::now();
    let result = spawning(|| dmux_pty::answers_index_receipt_on(fake.to_str().unwrap(), common::TEST_HOST, 120, "timeout", None));
    let elapsed = started.elapsed();
    let child: serde_json::Value = serde_json::from_str(&fs::read_to_string(record).unwrap()).unwrap();
    let pid = child["pid"].as_i64().unwrap() as i32;
    assert_eq!(unsafe { libc::kill(pid, 0) }, -1, "listing child survived timeout");
    fs::remove_dir_all(root).unwrap();

    assert!(elapsed < std::time::Duration::from_secs(45), "{elapsed:?}");
    assert!(matches!(result, dmux_pty::AnswersIndex::Unavailable { ref detail }
        if detail.contains("timed out after 40s")), "{result:?}");
    let argv = child["argv"].as_array().unwrap();
    // Compressed, a thirty second keepalive window for a slow link, and a short
    // connect timeout so a host that is down is still named within seconds.
    for flag in ["-C", "ConnectTimeout=5", "ServerAliveInterval=10", "ServerAliveCountMax=3",
                 "ControlPath=none", "ControlMaster=no", "ControlPersist=no"] {
        assert!(argv.iter().any(|arg| arg == flag), "missing {flag}: {argv:?}");
    }
    let flag_value = |name: &str| -> u64 {
        argv.iter().filter_map(|arg| arg.as_str())
            .find_map(|arg| arg.strip_prefix(&format!("{name}=")).map(|v| v.parse::<u64>().unwrap()))
            .unwrap()
    };
    let keepalive = flag_value("ServerAliveInterval") * flag_value("ServerAliveCountMax");
    assert!(keepalive >= 30 && keepalive < 40, "keepalive window {keepalive}s");
    // The flags all come before the target and the remote command.
    let target = argv.iter().position(|arg| arg.as_str().is_some_and(|a| a.contains("# INBOX LISTING")))
        .unwrap();
    let compress = argv.iter().position(|arg| arg == "-C").unwrap();
    assert!(compress + 2 <= target, "{argv:?}");
}

#[test]
fn inbox_listing_with_a_failing_exit_is_unavailable_even_with_rows_on_stdout() {
    let root = std::env::temp_dir().join(format!("inbox-cut-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join(".dmux/answers/test")).unwrap();
    for (name, question) in [("a.md", "First?"), ("b.md", "Second?")] {
        fs::write(root.join(".dmux/answers/test").join(name),
            format!("---\nasked: 2026-09-25T21:00Z\nquestion: {question}\n---\nBody\n")).unwrap();
    }
    let script = |name: &str, tail: &str| -> PathBuf {
        let fake = root.join(name);
        write_stub(&fake, &format!(
            "#!/bin/sh\nfor c; do :; done\nout=$(HOME={} /bin/sh -c \"$c\")\n{tail}\n",
            quote(root.to_str().unwrap())));
        fake
    };
    let whole = script("ssh-whole", "printf '%s\\n' \"$out\"; exit 0");
    let cut = script("ssh-cut", "printf '%s\\n' \"$out\" | head -n 1; \
        printf '%s\\n' \"$out\" | sed -n 2p | cut -c1-40; \
        echo 'Timeout, server not responding.' >&2; exit 255");

    let good = spawning(|| dmux_pty::answers_index_receipt_on(whole.to_str().unwrap(), common::TEST_HOST, 120, "whole", None));
    assert!(matches!(good, dmux_pty::AnswersIndex::Read { ref rows, ref refused, .. }
        if rows.len() == 2 && refused.is_empty()), "{good:?}");

    let result = spawning(|| dmux_pty::answers_index_receipt_on(cut.to_str().unwrap(), common::TEST_HOST, 120, "cut", None));
    fs::remove_dir_all(&root).unwrap();
    match result {
        dmux_pty::AnswersIndex::Unavailable { ref detail } => {
            assert!(detail.contains("Timeout, server not responding"), "{detail}");
        }
        other => panic!("a cut transfer must be Unavailable, got {other:?}"),
    }
}

#[test]
fn inbox_receipt_script_quotes_logs_bounds_and_preserves_listing() {
    let root = std::env::temp_dir().join(format!("inbox-receipts-{}", std::process::id()));
    fs::create_dir_all(root.join(".dmux/answers/test")).unwrap();
    fs::write(root.join(".dmux/answers/test/note.md"),
        "---\nasked: 2026-09-23T00:00Z\nquestion: Receipt?\n---\nBody\n").unwrap();
    let capture = root.join("remote.sh");
    let fake = root.join("ssh");
    write_stub(&fake, &format!("#!/bin/sh\nfor c; do :; done\nprintf '%s' \"$c\" > {}\nHOME={} /bin/sh -c \"$c\"\n",
        quote(capture.to_str().unwrap()), quote(root.to_str().unwrap())));
    let hostile = "quote'\"\\\n$(touch injected); end";
    let previous = serde_json::json!({"readId": hostile, "clientDurationMs": 61234,
        "timedOut": true, "failed": true, "shownCount": 0, "shownIds": []});
    let fields = serde_json::json!({"pollStartedAt": 1790232527000_u64, "trigger": "wake",
        "visibility": "hidden", "focused": false, "inFlight": 2});
    let context = serde_json::from_value::<dmux_pty::AnswersReadContext>(fields.clone()).unwrap();
    let result = spawning(|| dmux_pty::answers_index_receipt_context_on(fake.to_str().unwrap(), common::TEST_HOST, 120,
        hostile, Some(&previous), Some(&context)));
    assert!(matches!(result, dmux_pty::AnswersIndex::Read { ref rows, .. } if rows.len() == 1), "{result:?}");
    let log = root.join(".dmux/state/inbox-reads/reads.ndjson");
    let line = fs::read_to_string(&log).unwrap();
    let row: serde_json::Value = serde_json::from_str(line.trim()).unwrap();
    assert_eq!(row["readId"], hostile);
    assert_eq!(row["previous"], previous);
    assert_eq!(row["ids"], serde_json::json!(["test/note.md"]));
    assert_eq!(row["count"], 1);
    for (name, value) in fields.as_object().unwrap() {
        assert_eq!(&row[name], value, "{name}");
    }

    let expected_instance = "mac";
    assert_eq!(row["instance"], expected_instance);
    assert!(row["listingSeconds"].as_f64().unwrap() >= 0.0);
    assert!(!root.join("injected").exists());

    fs::write(&log, line.repeat(2005)).unwrap();
    let before = fs::read_to_string(&log).unwrap();
    let _ = spawning(|| dmux_pty::answers_index_receipt_on(fake.to_str().unwrap(), common::TEST_HOST, 120, "second", None));
    let after = fs::read_to_string(&log).unwrap();
    assert!(after.starts_with(&before), "a read under the bar rewrote the log");
    assert_eq!(after.lines().count(), 2006);
    let legacy: serde_json::Value = serde_json::from_str(
        fs::read_to_string(&log).unwrap().lines().last().unwrap()).unwrap();
    assert!(legacy.get("pollStartedAt").is_none());
    let remote = fs::read_to_string(&capture).unwrap();
    if let Some(dir) = std::env::var_os("INBOX_SCRIPT_EXPORT") {
        let dir = PathBuf::from(dir);
        fs::write(dir.join("after.sh"), &remote).unwrap();
        fs::write(dir.join("before.sh"), remote.split_once("# INBOX LISTING\n").unwrap().1).unwrap();
    }
    // Logging failure must leave the successful listing intact.
    fs::remove_dir_all(root.join(".dmux/state")).unwrap();
    fs::write(root.join(".dmux/state"), "not a directory").unwrap();
    let result = spawning(|| dmux_pty::answers_index_receipt_on(fake.to_str().unwrap(), common::TEST_HOST, 120, "third", None));
    assert!(matches!(result, dmux_pty::AnswersIndex::Read { ref rows, .. } if rows.len() == 1));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn inbox_context_rejects_free_text_and_non_integer_tokens() {
    let base = serde_json::json!({"pollStartedAt": 1790232527000_u64, "trigger": "tick",
        "visibility": "visible", "focused": true, "inFlight": 0});
    for (field, value) in [
        ("trigger", serde_json::json!("tick; touch injected")),
        ("visibility", serde_json::json!("$(touch injected)")),
        ("pollStartedAt", serde_json::json!("123; touch injected")),
        ("pollStartedAt", serde_json::json!(-1)),
        ("pollStartedAt", serde_json::json!(1.5)),
        ("inFlight", serde_json::json!(-1)),
        ("inFlight", serde_json::json!(4294967296_u64)),
        ("focused", serde_json::json!("true; touch injected")),
    ] {
        let mut input = base.clone();
        input[field] = value;
        assert!(serde_json::from_value::<dmux_pty::AnswersReadContext>(input).is_err(), "{field}");
    }
    for trigger in ["tick", "focus", "visible", "online", "pageshow", "wake", "first"] {
        let mut input = base.clone();
        input["trigger"] = serde_json::json!(trigger);
        assert!(serde_json::from_value::<dmux_pty::AnswersReadContext>(input).is_ok());
    }
}

fn marks_fixture(tag: &str) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("inbox-marks-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let fake = root.join("ssh");
    write_stub(&fake, &format!("#!/bin/sh\nfor c; do :; done\nHOME={} /bin/sh -c \"$c\"\n",
        quote(root.to_str().unwrap())));
    (root, fake)
}

#[test]
fn inbox_marks_append_one_row_per_mark_in_the_documented_shape() {
    let (root, fake) = marks_fixture("shape");
    let ssh = fake.to_str().unwrap();
    let hostile = "it's \"q\" $(touch injected) `id`.md";
    let marks = [
        (dmux_pty::InboxMark::Read, "20260926T1000Z-a.md", "0badc0de"),
        (dmux_pty::InboxMark::Cleared, hostile, "2026-09-26T10:00Z"),
        (dmux_pty::InboxMark::Uncleared, "20260926T1000Z-a.md", "0badc0de"),
        (dmux_pty::InboxMark::Unread, "20260926T1000Z-a.md", "-"),
    ];
    let log = root.join(".dmux/state/inbox-reads/inbox-marks.ndjson");
    let mut first = String::new();
    for (i, (mark, note, digest)) in marks.iter().enumerate() {
        let out = spawning(|| dmux_pty::inbox_mark_write_with(ssh, common::TEST_HOST, "dmux", note, *mark, digest));
        assert_eq!(out, dmux_pty::InboxMarkWrite::Done, "{mark:?}");
        let text = fs::read_to_string(&log).unwrap();
        assert_eq!(text.lines().count(), i + 1, "one row per mark");
        if i == 0 { first = text.clone(); } else { assert!(text.starts_with(&first), "append only"); }
    }
    let rows: Vec<serde_json::Value> = fs::read_to_string(&log).unwrap().lines()
        .map(|l| serde_json::from_str(l).unwrap()).collect();

    let expected_instance = "mac";
    for (row, (mark, note, digest)) in rows.iter().zip(marks.iter()) {
        let keys: Vec<&str> = row.as_object().unwrap().keys().map(|k| k.as_str()).collect();
        let mut sorted = keys.clone();
        sorted.sort();
        assert_eq!(sorted, ["at", "digest", "instance", "lane", "mark", "note", "schema"]);
        assert_eq!(row["schema"], dmux_pty::INBOX_MARK_SCHEMA);
        assert_eq!(row["instance"], expected_instance);
        assert_eq!(row["mark"], serde_json::to_value(mark).unwrap());
        assert_eq!(row["lane"], "dmux");
        assert_eq!(row["note"], *note);
        assert_eq!(row["digest"], *digest);
        let at = row["at"].as_str().unwrap();
        assert_eq!(at.len(), 20, "{at}");
        assert!(at.ends_with('Z') && &at[10..11] == "T", "{at}");
    }
    assert_eq!(rows.iter().map(|r| r["mark"].as_str().unwrap()).collect::<Vec<_>>(),
        ["read", "cleared", "uncleared", "unread"]);
    assert!(!root.join("injected").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn inbox_marks_refuse_bad_fields_and_survive_a_broken_log() {
    let (root, fake) = marks_fixture("refuse");
    let ssh = fake.to_str().unwrap();
    let read = dmux_pty::InboxMark::Read;
    for (lane, note, digest) in [
        ("bad lane", "a.md", "0badc0de"),
        ("dmux", "../a.md", "0badc0de"),
        ("dmux", "a.txt", "0badc0de"),
        ("dmux", ".hidden.md", "0badc0de"),
        ("dmux", "line\nbreak.md", "0badc0de"),
        ("dmux", "a.md", ""),
        ("dmux", "a.md", "caf\u{e9}"),
    ] {
        let out = spawning(|| dmux_pty::inbox_mark_write_with(ssh, "", lane, note, read, digest));
        assert!(matches!(out, dmux_pty::InboxMarkWrite::Refused { .. }), "{lane:?} {note:?} {digest:?}: {out:?}");
    }
    assert!(!root.join(".dmux").exists(), "a refused mark wrote something");
    // A log that cannot be written is a refusal, never a panic and never a Done.
    fs::create_dir_all(root.join(".dmux")).unwrap();
    fs::write(root.join(".dmux/state"), "not a directory").unwrap();
    let out = spawning(|| dmux_pty::inbox_mark_write_with(ssh, "", "dmux", "a.md", read, "0badc0de"));
    assert!(matches!(out, dmux_pty::InboxMarkWrite::Refused { .. }), "{out:?}");
    fs::remove_dir_all(root).unwrap();
    // No transport at all is its own answer.
    let out = spawning(|| dmux_pty::inbox_mark_write_with("/nonexistent/ssh-inbox-marks", "", "dmux", "a.md", read, "0badc0de"));
    assert_eq!(out, dmux_pty::InboxMarkWrite::TransportMissing);
}

#[test]
fn inbox_mark_kind_takes_only_the_four_words() {
    for word in ["read", "cleared", "uncleared", "unread"] {
        let mark: dmux_pty::InboxMark = serde_json::from_value(serde_json::json!(word)).unwrap();
        assert_eq!(serde_json::to_value(mark).unwrap(), serde_json::json!(word));
    }
    for bad in ["Read", "archived", "read; touch injected", ""] {
        assert!(serde_json::from_value::<dmux_pty::InboxMark>(serde_json::json!(bad)).is_err(), "{bad}");
    }
}
