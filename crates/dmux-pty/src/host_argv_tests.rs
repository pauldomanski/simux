use std::cell::RefCell;
use std::path::{Path, PathBuf};

use super::*;

/// One process a family asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Recorded {
    pub program: String,
    pub args: Vec<String>,
    pub stdin: Option<String>,
    /// The time limit the family handed [`crate::run_capture_inner`], which is
    /// the one place every such limit arrives. `None` for a process that has
    /// no single limit (an upload, a command a family spawns itself) and for
    /// an argv that was only built. NEVER RENDERED: the parity fixture holds
    /// what ssh is asked to run, and a limit is not part of that.
    pub timeout: Option<Duration>,
}

thread_local! {
    static RECORDING: RefCell<Option<Vec<Recorded>>> = const { RefCell::new(None) };
}

/// The hook [`crate::run_capture_inner`] calls first. `None` when nothing is
/// recording on this thread, which is every test but the ones in this file.
pub(crate) fn recorded(
    program: &str,
    args: &[&str],
    payload: Option<&[u8]>,
    timeout: Option<Duration>,
) -> Option<Result<Captured, String>> {
    RECORDING.with(|slot| {
        let mut slot = slot.borrow_mut();
        let runs = slot.as_mut()?;
        runs.push(Recorded {
            program: program.to_string(),
            args: args.iter().map(|a| a.to_string()).collect(),
            stdin: payload.map(|p| String::from_utf8_lossy(p).into_owned()),
            timeout,
        });
        Some(Ok(Captured {
            ok: false,
            code: Some(255),
            stdout: String::new(),
            stderr: "recorded by the argv parity test, not run".to_string(),
        }))
    })
}

/// Capture a host command and its input for tests without starting a transport.
pub(crate) fn recorded_command(command: &Command, payload: Option<&[u8]>) -> Option<Result<Captured, String>> {
    let program = command.get_program().to_string_lossy().into_owned();
    let args: Vec<String> = command.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    recorded(&program, &words, payload, None)
}

/// Run `call` with the recorder armed and answer what it asked to run.
pub(crate) fn record(call: impl FnOnce()) -> Vec<Recorded> {
    RECORDING.with(|slot| *slot.borrow_mut() = Some(Vec::new()));
    call();
    RECORDING.with(|slot| slot.borrow_mut().take()).unwrap_or_default()
}

/// The stand in for the ssh program the `_with` seams take. A bare name that
/// resolves on every machine these tests run on, so the transport guard
/// passes; it is only ever written down, never run.
pub(crate) const PROGRAM: &str = "ssh";

/// The two ssh host shapes every family is recorded against.
pub(crate) const SSH_HOSTS: &[&str] = &["dev@box.example", "ssh -i /keys/box_ed25519 -p 2222 dev@box.example"];

/// A family, named, and how to call it on a host.
pub(crate) type Family = (&'static str, Box<dyn Fn(&str, &Path)>);

/// Every host call family in `lib.rs` that runs a process on a named host.
/// `dir` is a scratch folder for the families that read or write a local file.
pub(crate) fn host_families() -> Vec<Family> {
    let p = PROGRAM;
    vec![
        ("seat_usage_script_with", Box::new(move |h, _| {
            let _ = seat_usage_script_with(p, h, "ops", "claude", "printf usage");
        })),
        ("lane_intel_with", Box::new(move |h, _| {
            let _ = lane_intel_with(p, h, "ops");
        })),
        ("subagents_index_on", Box::new(move |h, _| {
            let _ = subagents_index_on(p, h);
        })),
        ("attention_index_on", Box::new(move |h, _| {
            let _ = attention_index_on(p, h);
        })),
        ("lane_geometry_with", Box::new(move |h, _| {
            let _ = lane_geometry_with(p, h, "ops");
        })),
        ("lane_folder_with", Box::new(move |h, _| {
            let _ = lane_folder_with(p, h, "ops");
        })),
        ("lane_reclaim_size_as", Box::new(move |h, _| {
            let _ = lane_reclaim_size_as(p, h, "ops", 120, 40, false);
        })),
        ("lane_release_window_as", Box::new(move |h, _| {
            let _ = lane_release_window_as(p, h, "ops", "@1", "pin-1", false);
        })),
        ("lane_pane_processes_with", Box::new(move |h, _| {
            let _ = lane_pane_processes_with(p, h, "ops");
        })),
        ("lifecycle_create", Box::new(move |h, _| {
            let _ = lifecycle_with_log(p, h, "create", "ops", "--seat-home '/tmp/seat'", &["/tmp/seat"], None);
        })),
        ("lifecycle_status", Box::new(move |h, _| {
            let _ = lifecycle_with_log(p, h, "status", "ops", "", &[], None);
        })),
        ("lifecycle_destroy", Box::new(move |h, _| {
            let _ = lifecycle_with_log(p, h, "destroy", "ops", "", &[], None);
        })),
        ("questions_ledger_with", Box::new(move |h, _| {
            let _ = questions_ledger_with(p, h);
        })),
        ("recent_files_with", Box::new(move |h, _| {
            let _ = recent_files_with(p, h, "~/deliveries", 24);
        })),
        ("fetch_file_with", Box::new(move |h, dir| {
            let _ = fetch_file_with(p, h, "/srv/notes/report.md", &dir.join("fetched"));
        })),
        ("read_doc_with", Box::new(move |h, _| {
            let _ = read_doc_with(p, h, "/srv/notes/report.md");
        })),
        ("answers_index_receipt_context_on", Box::new(move |h, _| {
            let _ = answers_index_receipt_context_on(p, h, 40, "", None, None);
        })),
        ("answers_lane_index_on", Box::new(move |h, _| {
            let _ = answers_lane_index_on(p, h, "ops", 40);
        })),
        ("upload_file_over", Box::new(move |h, dir| {
            let _ = upload_file_over(run_upload_stream, p, h, "ops", &dir.join("notes.txt"), &no_progress);
        })),
        ("upload_workspace_file_over", Box::new(move |h, dir| {
            let _ = upload_workspace_file_over(run_upload_stream, p, h, "~/work/site", &dir.join("notes.txt"), &no_progress);
        })),
        ("probe_lane_config_dir_with", Box::new(move |h, _| {
            let _ = probe_lane_config_dir_with(p, h, "ops");
        })),
        ("preserve_lane_composer_with", Box::new(move |h, _| {
            let _ = preserve_lane_composer_with(p, h, "ops");
        })),
        ("list_workspaces_on_with", Box::new(move |h, _| {
            let _ = list_workspaces_on_with(p, h);
        })),
        ("lane_archive_mark_with", Box::new(move |h, _| {
            let _ = lane_archive_mark_with(p, h, "ops", true);
        })),
        ("answers_reply_write_with", Box::new(move |h, _| {
            let _ = answers_reply_write_with(p, h, "ops", "ops-note.md", "a reply, with words");
        })),
        ("send_record_write_with", Box::new(move |h, _| {
            let _ = send_record_write_with(p, h, "ops", "send-1", "a message, with words", 1_791_100_000_000);
        })),
        ("send_record_mark_typed_with", Box::new(move |h, _| {
            let _ = send_record_mark_typed_with(p, h, "ops", "send-1");
        })),
        ("inbox_mark_write_in", Box::new(move |h, _| {
            let _ = inbox_mark_write_in(p, h, "ops", "ops-note.md", InboxMark::Cleared, "0badc0de", None);
        })),
        ("seat_homes", Box::new(move |h, _| {
            let _ = seat_homes(h);
        })),
    ]
}

/// A short cache root for the document reader's held connection, under
/// `/tmp` on every machine, because the socket path has a ceiling that a
/// Mac's own temporary folder would overrun (and the reader would then fall
/// back to a folder in the real home). One per thread, so two tests never
/// share one.
pub(crate) fn held_root() -> PathBuf {
    let thread: String = format!("{:?}", std::thread::current().id()).chars().filter(char::is_ascii_digit).collect();
    PathBuf::from(format!("/tmp/dmux-hp-{}-{thread}", std::process::id()))
}

/// The seat turn every seat turn family starts.
pub(crate) fn seat_turn_spec(host: &str) -> SeatTurnSpec {
    SeatTurnSpec {
        run: "run-1".to_string(),
        host: host.to_string(),
        seat: "seat-a".to_string(),
        cwd: "~/work".to_string(),
        project: "work".to_string(),
        lane: "ops".to_string(),
        model: "opus".to_string(),
        effort: String::new(),
        resume: String::new(),
        require_resume: false,
        task_tool: None,
        system: "You are a test.".to_string(),
        prompt: "hello".to_string(),
    }
}

/// The transcript every transcript family reads: one CLI session under one
/// project slug of a seat home.
pub(crate) const SEAT_HOME: &str = "/home/dev/.claude";
pub(crate) const TRANSCRIPT: &str = "/home/dev/.claude/projects/-srv-work/0b6f3c2e-8a1d-4c5e-9f7a-2d4b6c8e0f1a.jsonl";

/// Record host command arguments without connecting to a machine.
pub(crate) fn site_families() -> Vec<Family> {
    let p = PROGRAM;
    let held = || vec!["-o".to_string(), "ControlPath=/tmp/dmux-parity.s".to_string()];
    vec![
        ("answers_search_on", Box::new(move |h, _| {
            let _ = answers_search_on(p, h, "a needle", 20, false);
        })),
        ("answers_search_index_on", Box::new(move |h, _| {
            let _ = answers_search_index_on(p, h, 1760000000.5);
        })),
        ("save_host_pasted_image_with", Box::new(move |h, dir| {
            let _ = save_host_pasted_image_with(
                p, h, dir, "ops", "2026-09-26-120000", "image/png", "iVBORw0KGgo=", false,
            );
        })),
        ("thumbnail::file_thumbnail", Box::new(move |h, dir| {
            let location = thumbnail::Location::Remote { host: h.to_string(), path: "/srv/notes/picture.png".to_string() };
            let _ = thumbnail::file_thumbnail(&dir.join("thumbnails"), &location, 64, false, None);
        })),
        ("mediadoor::open_media_forward_with", Box::new(move |h, _| {
            let _ = mediadoor::open_media_forward_with(p, h, held(), 8791, || Some(40123));
        })),
        ("mediadoor::cancel_media_forward_with", Box::new(move |h, _| {
            let _ = mediadoor::cancel_media_forward_with(p, h, held(), 8791, 40123);
        })),
        ("doccache::read_doc_cached_with", Box::new(move |h, _| {
            let _ = doccache::read_doc_cached_with(p, None, h, "/srv/notes/report.md");
        })),
        ("doccache::read_doc_cached_with held", Box::new(move |h, _| {
            let _ = doccache::read_doc_cached_with(p, Some(&held_root()), h, "/srv/notes/report.md");
        })),
        ("doccache::read_doc_uncached", Box::new(move |h, _| {
            let _ = doccache::read_doc_uncached(h, "/srv/notes/report.md");
        })),
        ("doccache::doc_stamp_with", Box::new(move |h, _| {
            let _ = doccache::doc_stamp_with(p, None, h, "/srv/notes/report.md");
        })),
        ("doccache::transcript_tail_with", Box::new(move |h, _| {
            let _ = doccache::transcript_tail_with(p, None, h, SEAT_HOME, TRANSCRIPT, None, 4096);
        })),
        ("doccache::transcript_his_turns_with", Box::new(move |h, _| {
            let _ = doccache::transcript_his_turns_with(p, None, h, SEAT_HOME, &[TRANSCRIPT.to_string()], 0, None, None, 5);
        })),

        ("doccache::transcript_his_words_with", Box::new(move |h, _| {
            let _ = doccache::transcript_his_words_with(p, None, h, SEAT_HOME, &[TRANSCRIPT.to_string()], 0, None, None, 5);
        })),

        ("doccache::transcript_open_with", Box::new(move |h, _| {
            let _ = doccache::transcript_open_with(p, None, h, SEAT_HOME, &[TRANSCRIPT.to_string()], 5);
        })),
        // A Codex lane's chat: finds its session and reads its rows in one ssh.
        ("doccache::codex_rollout_read_with", Box::new(move |h, _| {
            let ask = doccache::CodexAsk { lane: "ops".to_string(), find: true, ..Default::default() };
            let _ = doccache::codex_rollout_read_with(p, None, h, &ask);
        })),
        // An Antigravity lane's chat: finds its record through the threads rows and reads its rows in one ssh.
        ("SeatTurnManager::start", Box::new(move |h, _| {
            let (manager, _events) = SeatTurnManager::with_program(p);
            let _ = manager.start(seat_turn_spec(h));
        })),
    ]
}

/// The families that build an argv for a PTY rather than run one: attach,
/// a remote shell and a seat turn. Recorded as the argv they return.
pub(crate) fn pty_families() -> Vec<(&'static str, Box<dyn Fn(&str) -> Result<Vec<String>, String>>)> {
    vec![
        ("lane_argv_via mosh", Box::new(|h| lane_argv_via(None, h, "exec tmux attach-session -t =ops"))),
        ("lane_argv_via ssh", Box::new(|h| lane_argv_via(Some(Transport::Ssh), h, "exec tmux attach-session -t =ops"))),
        ("lane_argv_via viewer", Box::new(|h| lane_argv_via(None, h, &transient_launch("ops").unwrap()))),
        ("remote_shell_argv_via mosh", Box::new(|h| remote_shell_argv_via(None, h))),
        ("remote_shell_argv_via ssh", Box::new(|h| remote_shell_argv_via(Some(Transport::Ssh), h))),
        ("seat_turn_argv", Box::new(|h| seat_turn_argv(h))),
        ("seat_turn_kill_argv", Box::new(|h| seat_turn_kill_argv(PROGRAM, h, seat_turn_kill_remote("run-1")?))),

        ("press seat Operator's DMUX", Box::new(|h| press_seat(h, None, false, None))),
        ("press seat hub DMUX", Box::new(|h| press_seat(h, None, true, None))),
        ("press seat copy real lane mosh", Box::new(|h| press_seat(h, None, true, Some(&press_scratch())))),
        ("press seat copy real lane ssh", Box::new(|h| press_seat(h, Some(Transport::Ssh), true, Some(&press_scratch())))),
        ("press seat copy real lane typed line", Box::new(|h| {
            SpawnOptions::seat_via("ops", "/tmp", h, None, Some("online ops".to_string()))
                .launch_argv(None, true, Some(&press_scratch()))
        })),
        ("press seat copy real lane viewer", Box::new(|h| {
            SpawnOptions::attach("ops", "/tmp").on_host(h).ignoring_size().launch_argv(None, true, Some(&press_scratch()))
        })),
        ("press seat copy scratch lane", Box::new(|h| {
            SpawnOptions::seat_via(PRESS_SCRATCH_LANE, "/tmp", h, None, None).launch_argv(None, true, Some(&press_scratch()))
        })),
    ]
}

/// The send list a press copy carries when it names none.
pub(crate) fn press_scratch() -> Vec<String> {
    vec![PRESS_SCRATCH_LANE.to_string()]
}

/// The lane `ops` seated on `host` with no line of its own, as one instance builds it.
pub(crate) fn press_seat(
    host: &str,
    transport: Option<Transport>,
    agent: bool,
    press: Option<&[String]>,
) -> Result<Vec<String>, String> {
    SpawnOptions::seat_via("ops", "/tmp", host, transport, None).launch_argv(transport, agent, press)
}

/// A scratch folder with the one local file the upload families read.
pub(crate) fn scratch_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "dmux-argv-{tag}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("notes.txt"), "four words of notes\n").unwrap();
    dir
}

/// Words that differ between two runs of the same code, replaced with a name.
fn normalized(word: &str, dir: &Path) -> String {
    let mut out = word.replace(&dir.display().to_string(), "<scratch>");
    let estate = lane_host();
    if !estate.is_empty() {
        out = out.replace(&estate, "<estate>");
    }
    // The document reader's held connection lives under a per thread root.
    out = out.replace(&held_root().display().to_string(), "<held-root>");
    // An upload stamps its file name with the second it ran.
    let stamp = Regex::new(r"\b1[0-9]{9}-notes\.txt").unwrap();
    out = stamp.replace_all(&out, "<stamp>-notes.txt").into_owned();
    // A pasted picture's file name carries a tag of its own, fresh per upload.
    let tag = Regex::new(r"(clipboard-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}-)[0-9A-F]{12}").unwrap();
    out = tag.replace_all(&out, "${1}<tag>").into_owned();

    let session = Regex::new(r#""session":"[0-9]+-[0-9]+""#).unwrap();
    out = session.replace_all(&out, r#""session":"<session>""#).into_owned();
    let helper = Regex::new(r#"b64decode\("[A-Za-z0-9+/=]{64,}"\)"#).unwrap();
    helper.replace_all(&out, r#"b64decode("<thumbnail-helper>")"#).into_owned()
}

fn render(label: &str, runs: &[Recorded], dir: &Path, out: &mut String) {
    out.push_str(&format!("== {label}\n"));
    if runs.is_empty() {
        out.push_str("(no process)\n");
    }
    for run in runs {
        out.push_str(&format!("program {:?}\n", normalized(&run.program, dir)));
        for arg in &run.args {
            out.push_str(&format!("arg {:?}\n", normalized(arg, dir)));
        }
        if let Some(stdin) = &run.stdin {
            out.push_str(&format!("stdin {:?}\n", normalized(stdin, dir)));
        }
    }
}

/// Every ssh family's argv, rendered one argument per line.
fn render_ssh_parity() -> String {
    let dir = scratch_dir("parity");
    let mut out = String::new();
    for host in SSH_HOSTS {
        for (name, call) in host_families() {
            let runs = record(|| call(host, &dir));
            render(&format!("{name} on {host}"), &runs, &dir, &mut out);
        }
        for (name, call) in site_families() {
            let runs = record(|| call(host, &dir));
            render(&format!("{name} on {host}"), &runs, &dir, &mut out);
        }
        for (name, build) in pty_families() {
            let runs = match build(host) {
                Ok(argv) => vec![Recorded { program: "(argv)".to_string(), args: argv, stdin: None, timeout: None }],
                Err(detail) => vec![Recorded { program: format!("refused: {detail}"), args: vec![], stdin: None, timeout: None }],
            };
            render(&format!("{name} on {host}"), &runs, &dir, &mut out);
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(held_root());
    out
}

pub(crate) fn fixture_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/host-argv-parity.txt")
}

/// Compare the arguments sent by each host command with the checked-in fixture.
#[test]
fn every_host_family_keeps_todays_ssh_argv() {
    let now = render_ssh_parity();
    let path = fixture_path();
    if std::env::var("DMUX_BLESS_ARGV_PARITY").is_ok_and(|v| v == "1") {
        std::fs::write(&path, &now).unwrap();
        return;
    }
    let pinned = std::fs::read_to_string(&path).expect("the argv parity fixture is missing");
    let split = |text: &str| -> Vec<String> {
        text.split("\n== ").map(|block| block.trim_start_matches("== ").to_string()).collect()
    };
    let (now_blocks, pinned_blocks) = (split(&now), split(&pinned));
    for (now_block, pinned_block) in now_blocks.iter().zip(pinned_blocks.iter()) {
        assert_eq!(now_block, pinned_block, "a host family's ssh argv changed");
    }
    assert_eq!(now_blocks.len(), pinned_blocks.len(), "the set of recorded families changed");
    // Every family ran exactly one process or returned one argv, so a family
    // that quietly stopped reaching its host would show here too.
    for block in &now_blocks {
        let header = block.lines().next().unwrap_or_default();
        // These entry points have no host command in a compiled public edition.
        let disabled = false;
        assert_eq!(block.lines().any(|line| line == "(no process)"), disabled, "{header}");
    }
}

/// The recorder is armed only inside [`record`] and only on its own thread.
#[test]
fn the_recorder_is_scoped_to_its_thread() {
    let runs = record(|| {
        let _ = run_capture("/bin/echo", &["hi"], Duration::from_secs(1));
        let other = std::thread::spawn(|| run_capture("/bin/echo", &["there"], Duration::from_secs(5)))
            .join()
            .unwrap();
        assert_eq!(other.unwrap().stdout, "there\n");
    });
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].args, vec!["hi"]);
    assert_eq!(run_capture("/bin/echo", &["after"], Duration::from_secs(5)).unwrap().stdout, "after\n");
}

/// A home folder for This Mac's tests, so no local command sees the real one.
pub(crate) fn with_local_home<T>(tag: &str, body: impl FnOnce(&Path) -> T) -> T {
    let home = scratch_dir(&format!("home-{tag}"));
    crate::transport::set_local_home_for_test(Some(home.display().to_string()));
    let result = body(&home);
    crate::transport::set_local_home_for_test(None);
    let _ = std::fs::remove_dir_all(&home);
    result
}

/// EVERY FAMILY ON `local` RUNS BASH HERE, WITH THE EXPLICIT ENVIRONMENT, AND
/// NO SSH. The command line it runs is the very line the ssh argv carries as
/// its last word, and its stdin is the same bytes, so This Mac does what the
/// server would do and nothing else differs.
#[test]
fn every_host_family_runs_on_this_mac_without_ssh() {
    with_local_home("families", |home| {
        let dir = scratch_dir("local-families");
        let env_words: Vec<String> = {
            let env = crate::transport::local_env();
            let mut words = Vec::new();
            for name in &env.unset {
                words.push("-u".to_string());
                words.push(name.clone());
            }
            words.extend(env.set.iter().map(|(k, v)| format!("{k}={v}")));
            words
        };
        assert!(env_words.contains(&format!("HOME={}", home.display())));
        for (name, call) in host_families() {
            let over_ssh = record(|| call("dev@box.example", &dir));
            let here = record(|| call("local", &dir));
            assert_eq!(here.len(), 1, "{name} on This Mac ran {} processes", here.len());
            let run = &here[0];
            assert_eq!(run.program, "/usr/bin/env", "{name}");
            let n = env_words.len();
            assert_eq!(&run.args[..n], &env_words[..], "{name} environment");
            assert_eq!(run.args.len(), n + 3, "{name}: {:?}", run.args);
            assert_eq!(run.args[n], "/bin/bash", "{name}");
            assert_eq!(run.args[n + 1], "-c", "{name}");
            // The command line is the ssh argv's last word, unchanged.
            assert_eq!(Some(&run.args[n + 2]), over_ssh[0].args.last(), "{name} command line");
            assert_eq!(run.stdin, over_ssh[0].stdin, "{name} stdin");
            assert!(
                !run.args.iter().any(|w| w == "ssh" || w == "BatchMode=yes" || w == "dev@box.example"),
                "{name} carried an ssh word: {:?}",
                run.args
            );
        }
        // A family can spawn several commands. The fixture records their order and standard input.
        for (name, call) in site_families() {
            if name.starts_with("mediadoor::") {
                continue;
            }
            let over_ssh = record(|| call("dev@box.example", &dir));
            let here = record(|| call("local", &dir));
            assert!(!over_ssh.is_empty(), "{name} ran nothing over ssh");
            assert_eq!(here.len(), over_ssh.len(), "{name} on This Mac ran {} processes: {here:?}", here.len());
            for (run, remote) in here.iter().zip(&over_ssh) {
                assert_eq!(run.program, "/usr/bin/env", "{name}");
                let n = env_words.len();
                assert_eq!(&run.args[..n], &env_words[..], "{name} environment");
                assert_eq!(run.args.len(), n + 3, "{name}: {:?}", run.args);
                assert_eq!(&run.args[n..n + 2], &["/bin/bash", "-c"], "{name}");

                let same = |word: &String| normalized(word, &dir);
                assert_eq!(Some(same(&run.args[n + 2])), remote.args.last().map(same), "{name} command line");
                // A thumbnail request names the machine it asks; This Mac is
                // "local", the name its render slot and render lock go by.
                let stdin = remote.stdin.as_ref().map(|s| same(s).replace(r#""host":"dev@box.example:22""#, r#""host":"local""#));
                assert_eq!(run.stdin.as_ref().map(same), stdin, "{name} stdin");
                assert!(
                    !run.args.iter().any(|w| w == "ssh" || w == "-T" || w == "BatchMode=yes" || w == "dev@box.example"),
                    "{name} carried an ssh word: {:?}",
                    run.args
                );
            }
        }
        // The cancel's kill hop is an argv, not a run: the same shape.
        let hop = seat_turn_kill_argv(PROGRAM, "local", seat_turn_kill_remote("run-1").unwrap()).unwrap();
        assert_eq!(hop[0], "/usr/bin/env");
        assert_eq!(&hop[1..=env_words.len()], &env_words[..]);
        assert_eq!(hop[hop.len() - 1], seat_turn_kill_remote("run-1").unwrap());
        assert_eq!(&hop[hop.len() - 3..hop.len() - 1], &["/bin/bash", "-c"]);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(held_root());
    });
}

#[test]
fn an_inbox_mark_round_trips_on_this_mac() {
    with_local_home("marks", |home| {
        let no_ssh = "/nonexistent/ssh";
        let out = inbox_mark_write_in(no_ssh, "local", "ops", "ops-note.md", InboxMark::Read, "0badc0de", None);
        assert_eq!(out, InboxMarkWrite::Done);
        let log = std::fs::read_to_string(home.join(".dmux/state/inbox-reads/inbox-marks.ndjson")).unwrap();
        let rows: Vec<serde_json::Value> = log.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(rows.len(), 1, "{log}");
        for (key, want) in [
            ("schema", INBOX_MARK_SCHEMA), ("instance", "mac"), ("mark", "read"),
            ("lane", "ops"), ("note", "ops-note.md"), ("digest", "0badc0de"),
        ] {
            assert_eq!(rows[0][key], want, "{key} in {log}");
        }
        let here = record(|| {
            let _ = inbox_mark_write_in(PROGRAM, "local", "ops", "ops-note.md", InboxMark::Cleared, "0badc0de", None);
        });
        assert_eq!(here.len(), 1);
        assert_eq!(here[0].program, "/usr/bin/env");
        assert!(!here[0].args.iter().any(|w| w == "ssh" || w == "BatchMode=yes"), "{:?}", here[0].args);
    });

    let mut answer = None;
    let runs = record(|| {
        answer = Some(inbox_mark_write_in(PROGRAM, "", "ops", "ops-note.md", InboxMark::Read, "0badc0de", None));
    });
    assert_eq!(answer, Some(InboxMarkWrite::Refused { detail: crate::edition::CHOOSE_A_MACHINE.to_string() }));
    assert_eq!(runs, Vec::new(), "a blank host in the public edition ran a process");

}

/// A configured local service uses loopback directly.
#[test]
fn this_mac_needs_no_media_door_forward() {
    let door = mediadoor::MediaForward::Opened { origin: "http://127.0.0.1:8791".to_string(), port: 8791 };
    let runs = record(|| {
        assert_eq!(mediadoor::open_media_forward_with(PROGRAM, "local", Vec::new(), 8791, || None), door);

        assert!(mediadoor::cancel_media_forward_with(PROGRAM, "local", Vec::new(), 8791, 8791));
        assert!(mediadoor::cancel_media_forward("local", 8791));
    });
    assert_eq!(runs, Vec::new(), "This Mac spawned a process for its media door");
}

/// THE SITES ROUND TRIP ON THIS MACHINE, in a temporary HOME, with no ssh and
/// no tmux: a pasted picture lands in This Mac's own `~/.dmux/pasted`, an
/// answers search reads a planted archive, the thumbnail helper answers from
/// here, and the document reader reads, caches, stamps, warms and tails.
#[test]
fn the_last_sites_round_trip_on_this_mac() {
    with_local_home("sites", |home| {
        let no_ssh = "/nonexistent/ssh";

        // A pasted picture, through the upload script, into This Mac's home.
        let path = save_host_pasted_image_with(
            no_ssh, "local", &home.join("app-data"), "ops", "2026-09-26-120000", "image/png", "iVBORw0KGgo=", false,
        )
        .unwrap();
        assert!(path.starts_with(&format!("{}/.dmux/pasted/ops/clipboard-2026-09-26-120000-", home.display())), "{path}");
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");

        // An answers search over a planted archive.
        let lane = home.join(".dmux/answers/ops");
        std::fs::create_dir_all(&lane).unwrap();
        std::fs::write(
            lane.join("ops-note.md"),
            "---\nlane: ops\nasked: 2026-09-26T10:00:00Z\nquestion: Where is the needle?\n---\nThe needle is here.\n",
        )
        .unwrap();
        match answers_search_on(no_ssh, "local", "needle", 20, false) {
            AnswersSearch::Read { rows } => {
                assert_eq!(rows.len(), 1, "{rows:?}");
                assert_eq!((rows[0].lane.as_str(), rows[0].file.as_str()), ("ops", "ops-note.md"));
                assert_eq!(rows[0].question, "Where is the needle?");
            }
            other => panic!("answers search on This Mac: {other:?}"),
        }

        // The search index over the same archive: the note with its words and
        // the host's total, then nothing when asked only for later changes.
        std::fs::write(
            lane.join("ops-looks.md"),
            "---\nlane: ops\nasked: 2026-09-27T10:00:00Z\nquestion: Three looks\ndelivers:\n  - kind: html\n    path: /tmp/looks.html\nask:\n  questions:\n    - id: round\n      kind: gallery\n---\nPick one.\n",
        )
        .unwrap();
        match answers_search_index_on(no_ssh, "local", 0.0) {
            AnswersSearchIndex::Read { mut rows, total } => {
                rows.sort_by(|a, b| a.row.file.cmp(&b.row.file));
                assert_eq!((rows.len(), total), (2, 2), "{rows:?}");
                assert_eq!((rows[0].row.file.as_str(), rows[0].kinds.clone()), ("ops-looks.md", vec!["eval".to_string(), "page".to_string()]));
                assert_eq!(rows[1].row.question, "Where is the needle?");
                assert!(rows[1].words.split(' ').any(|word| word == "needle"), "{:?}", rows[1].words);
                assert!(rows[1].kinds.is_empty(), "{:?}", rows[1].kinds);
                assert!(rows[1].changed > 0.0);
            }
            other => panic!("answers search index on This Mac: {other:?}"),
        }
        match answers_search_index_on(no_ssh, "local", 4_000_000_000.0) {
            AnswersSearchIndex::Read { rows, total } => assert_eq!((rows.len(), total), (0, 2), "{rows:?}"),
            other => panic!("answers search index since later on This Mac: {other:?}"),
        }

        // The thumbnail helper, run here: it names a folder and a text file
        // for what they are, which needs no renderer on any machine.
        let thumbs = home.join("thumbs");
        let folder = thumbnail::Location::Remote { host: "local".to_string(), path: lane.display().to_string() };
        assert!(
            matches!(thumbnail::file_thumbnail(&thumbs, &folder, 64, false, None), thumbnail::Thumbnail::Unsupported { ref reason } if reason == "directory"),
        );
        let note = thumbnail::Location::Remote { host: "local".to_string(), path: lane.join("ops-note.md").display().to_string() };
        assert!(
            matches!(thumbnail::file_thumbnail(&thumbs, &note, 64, false, None), thumbnail::Thumbnail::Unsupported { ref reason } if reason == "format"),
        );

        // The document reader: read, then read again from the cache on the
        // far side's fresh answer, then the stamp. The cache root is the short
        // one, so nothing falls back into the real home.
        let doc = home.join("report.md");
        std::fs::write(&doc, "hello from this mac\n").unwrap();
        let doc_path = doc.display().to_string();
        let root = held_root();
        let expect = to_base64(b"hello from this mac\n");
        for _ in 0..2 {
            match doccache::read_doc_cached_with(no_ssh, Some(&root), "local", &doc_path) {
                RemoteDoc::File { base64 } => assert_eq!(base64, expect),
                other => panic!("document read on This Mac: {other:?}"),
            }
        }
        assert!(DocCache::at(&root).held("local", &doc_path).is_some(), "the read was not cached");
        match doccache::doc_stamp_with(no_ssh, None, "local", &doc_path) {
            RemoteStamp::Stamp { size, .. } => assert_eq!(size, 20),
            other => panic!("stamp on This Mac: {other:?}"),
        }

        // The warmer fetches into the cache on its own threads.
        let warm = home.join("warm.md");
        std::fs::write(&warm, "warm words\n").unwrap();
        let warm_path = warm.display().to_string();
        assert_eq!(doccache::warm_docs_with(no_ssh, Some(&root), "local", &[warm_path.clone()]).accepted, vec![warm_path.clone()]);
        let mut warmed = false;
        for _ in 0..100 {
            if DocCache::at(&root).held("local", &warm_path).is_some() {
                warmed = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(warmed, "the warmer never cached the file on This Mac");

        // A transcript tail under a seat home.
        let seat = home.join("seat");
        let transcript = seat.join("projects/-work/0b6f3c2e-8a1d-4c5e-9f7a-2d4b6c8e0f1a.jsonl");
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        std::fs::write(&transcript, "{\"a\":1}\n{\"b\":2}\n").unwrap();
        match doccache::transcript_tail_with(
            no_ssh, None, "local", &seat.display().to_string(), &transcript.display().to_string(), None, 4096,
        ) {
            RemoteTranscriptTail::Tail { offset, size, base64 } => {
                assert_eq!((offset, size), (0, 16));
                assert_eq!(base64, to_base64(b"{\"a\":1}\n{\"b\":2}\n"));
            }
            other => panic!("transcript tail on This Mac: {other:?}"),
        }
        let _ = std::fs::remove_dir_all(&root);
    });
}

#[test]
fn this_mac_attaches_with_tmux_in_the_pty() {
    with_local_home("attach", |_| {
        let tail = |argv: &[String]| argv[argv.len() - 3..].to_vec();
        for transport in [None, Some(Transport::Mosh), Some(Transport::Ssh)] {
            let argv = lane_argv_via(transport, "local", "exec tmux attach-session -t =ops").unwrap();
            assert_eq!(argv[0], "/usr/bin/env");
            assert_eq!(tail(&argv), vec!["/bin/bash", "-c", "exec tmux attach-session -t =ops"]);
            assert!(!argv.iter().any(|w| w.contains("mosh") || w == "ssh" || w == "-lc"), "{argv:?}");
            assert_eq!(remote_shell_argv_via(transport, "local").unwrap(), vec![local_shell_bin()]);
        }

        let seat = SpawnOptions::attach("ops", "/tmp").on_host("local");
        let (argv, fallback) = seat.argv_with_fallback_as(false).unwrap();
        assert_eq!(tail(&argv), vec!["/bin/bash", "-c", "exec tmux attach-session -t =ops"]);
        assert_eq!(fallback, None, "This Mac never probes or substitutes a transport");
        // An agent instance keeps its non voting viewer, marker and all.
        let (agent_argv, _) = seat.argv_with_fallback_as(true).unwrap();
        assert_eq!(
            agent_argv.last().unwrap(),
            &format!("{AGENT_INSTANCE_ENV}={AGENT_INSTANCE_VALUE} tmux attach -f ignore-size -t =ops")
        );
        // A typed line runs as typed.
        let typed = SpawnOptions::attach("ops", "/tmp")
            .on_host("local")
            .with_launch(Some("tmux attach -t =ops".to_string()));
        assert_eq!(tail(&typed.argv().unwrap()), vec!["/bin/bash", "-c", "tmux attach -t =ops"]);
        // `localhost` is a machine name, not This Mac: it keeps the ssh road.
        assert_eq!(lane_argv_via(None, "localhost", "online ops").unwrap()[0], mosh_bin());
    });
}

/// Removes the private tmux server whatever happens to the test.
pub(crate) struct PrivateTmux {
    pub(crate) tmux: PathBuf,
    pub(crate) socket: String,
    pub(crate) tmpdir: PathBuf,
}

impl PrivateTmux {
    pub(crate) fn run(&self, args: &[&str]) -> std::process::Output {
        Command::new(&self.tmux)
            .env_remove("TMUX")
            .env_remove("TMUX_PANE")
            .env("TMUX_TMPDIR", &self.tmpdir)
            .arg("-L")
            .arg(&self.socket)
            .args(args)
            .output()
            .unwrap()
    }
}

impl Drop for PrivateTmux {
    fn drop(&mut self) {
        let _ = self.run(&["kill-server"]);
        // The socket folder sits under /tmp, outside the temporary home, so it
        // goes here too.
        let _ = std::fs::remove_dir_all(&self.tmpdir);
    }
}

/// THE ROUND TRIP ON THIS MACHINE: create a lane, list it, attach to it in a
/// real PTY, type into it, capture it and kill it, all through This Mac's
/// transport and the crate's own families, with no ssh anywhere.
///
/// It never touches a real tmux. The temporary home's runtime folder, which is
/// FIRST on This Mac's PATH, holds a `tmux` that is the real tmux on a private
/// `-L` socket in a private TMUX_TMPDIR, and the test proves that is the tmux
/// the transport finds before it runs any tmux command. The test process runs
/// inside tmux itself, so the attach succeeding also proves TMUX was stripped.
#[test]
fn a_lane_round_trips_on_this_mac() {
    let Some(real_tmux) = resolve_program("tmux") else {
        eprintln!("no tmux on this machine; the round trip needs one");
        return;
    };
    with_local_home("roundtrip", |home| {
        let socket = format!(
            "dmux-t12-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        );
        // A Unix socket path has a 104 byte ceiling on macOS (108 on Linux), and
        // a Mac's temporary folder is long (/private/var/folders/../T/), so the
        // socket folder is a short one under /tmp rather than inside the home.
        let tmpdir = PathBuf::from(format!("/tmp/{socket}"));
        std::fs::create_dir_all(&tmpdir).unwrap();
        let private = PrivateTmux { tmux: real_tmux.clone(), socket: socket.clone(), tmpdir: tmpdir.clone() };
        let bin = home.join(crate::transport::RUNTIME_BIN_DIR);
        std::fs::create_dir_all(&bin).unwrap();
        let wrapper = bin.join("tmux");
        std::fs::write(
            &wrapper,
            format!(
                "#!/bin/sh\nTMUX_TMPDIR='{}' exec '{}' -L '{}' \"$@\"\n",
                tmpdir.display(),
                real_tmux.display(),
                socket
            ),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let local = |line: &str| {
            let argv = crate::transport::local_command_argv(line).argv();
            let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
            run_capture(&argv[0], &words, Duration::from_secs(10)).unwrap()
        };

        // The guard: the tmux This Mac's PATH finds is the private one.
        let found = local("command -v tmux");
        assert_eq!(found.stdout.trim(), wrapper.display().to_string(), "refusing to run a tmux that is not private");
        assert!(local("printf %s \"${TMUX-unset}\"").stdout == "unset");

        // Create. A second session keeps the private server up after the kill,
        // so the list that follows it is a list and not "no server running".
        let keeper = local("tmux new-session -d -s t12keep 'exec cat'");
        assert!(keeper.ok, "keeper: {}", keeper.stderr);
        let lane = "t12lane";
        let made = local(&format!("tmux new-session -d -s {lane} -x 80 -y 24 'printf \"hello from this mac\\n\"; exec cat'"));
        assert!(made.ok, "create: {}", made.stderr);

        // List, through the crate's own family.
        match list_workspaces_on_with("/nonexistent/ssh", "local") {
            WorkspaceListing::Workspaces { names, .. } => assert_eq!(names, vec!["t12keep".to_string(), lane.to_string()]),
            other => panic!("list on This Mac: {other:?}"),
        }

        // Type into it.
        let typed = local(&format!("tmux send-keys -t ={lane}: 'typed on this mac' Enter"));
        assert!(typed.ok, "type: {}", typed.stderr);

        // Capture, through the crate's own family. The screen shows the lane's
        // own line and the typed one.
        let mut screen = Vec::new();
        for _ in 0..40 {
            if let PaneProcesses::Read { screen: lines, .. } = lane_pane_processes_with("/nonexistent/ssh", "local", lane) {
                screen = lines;
                if screen.iter().filter(|l| l.contains("typed on this mac")).count() >= 2 {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let text = screen.join("\n");
        assert!(text.contains("hello from this mac"), "capture:\n{text}");
        assert!(text.contains("typed on this mac"), "capture:\n{text}");

        // Attach, with the argv the seat would spawn, in a real PTY.
        let (argv, fallback) = SpawnOptions::attach(lane, "/tmp").on_host("local").argv_with_fallback_as(false).unwrap();
        assert_eq!(fallback, None);
        assert!(!argv.iter().any(|w| w == "ssh" || w.contains("mosh")));
        let pty = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(&argv[0]);
        cmd.args(&argv[1..]);
        cmd.env("TERM", "xterm-256color");
        let mut child = pty.slave.spawn_command(cmd).unwrap();
        drop(pty.slave);
        let mut reader = pty.master.try_clone_reader().unwrap();
        let (seen_tx, seen_rx) = channel();

        std::thread::spawn(move || {
            let mut seen = Vec::new();
            let mut drew = false;
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if !drew {
                    seen.extend_from_slice(&buf[..n]);
                    if String::from_utf8_lossy(&seen).contains("typed on this mac") {
                        drew = true;
                        let _ = seen_tx.send(true);
                    }
                }
            }
            if !drew {
                let _ = seen_tx.send(false);
            }
        });
        let attached = seen_rx.recv_timeout(Duration::from_secs(10)).unwrap_or(false);
        let clients = private.run(&["list-clients", "-t", lane]);
        let _ = child.kill();
        // A bounded wait, so a client that cannot exit fails here with a
        // sentence instead of holding the suite.
        let deadline = Instant::now() + Duration::from_secs(10);
        while child.try_wait().ok().flatten().is_none() {
            assert!(Instant::now() < deadline, "the attach client did not exit within 10 s of its kill");
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(attached, "the attach never drew the lane");
        assert!(!String::from_utf8_lossy(&clients.stdout).trim().is_empty(), "no client attached");

        // Kill.
        let killed = local(&format!("tmux kill-session -t ={lane}"));
        assert!(killed.ok, "kill: {}", killed.stderr);
        match list_workspaces_on_with("/nonexistent/ssh", "local") {
            WorkspaceListing::Workspaces { names, .. } => assert_eq!(names, vec!["t12keep".to_string()]),
            other => panic!("list after kill: {other:?}"),
        }
        drop(private);
    });
}

/// Every event of one seat turn until its end, or what arrived by the deadline.
fn seat_events_until_end(rx: &Receiver<SeatTurnEvent>, within: Duration) -> Vec<SeatTurnEvent> {
    let deadline = Instant::now() + within;
    let mut events = Vec::new();
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(event) => {
                let end = matches!(event, SeatTurnEvent::End { .. });
                events.push(event);
                if end {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    events
}

/// A SEAT TURN ON THIS MAC IS A LOCAL CHILD WITH THE SAME CONTRACT. The real
/// turn script runs here in bash, in a temporary HOME whose own login and a
/// stand in `claude` answer it: the header and the first user record go in on
/// stdin, the reply streams back line by line, and the turn ends on the CLI's
/// status. A stop then ends a turn whose CLI would otherwise run for half a
/// minute, which only happens if the CLI goes down with the shell. No ssh, and
/// the workspace exists, so the script never asks tmux for a pane.
#[test]
fn a_seat_turn_round_trips_on_this_mac() {
    with_local_home("seat", |home| {
        std::fs::write(home.join(".claude.json"), "{\"emailAddress\": \"sam@example.com\"}\n").unwrap();
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        let work = home.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let cli = bin.join("claude");
        let write_cli = |body: &str| {
            std::fs::write(&cli, format!("#!/bin/sh\n{body}")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        };
        let spec = |run: &str| SeatTurnSpec {
            run: run.to_string(),
            host: "local".to_string(),
            seat: String::new(),
            cwd: work.display().to_string(),
            project: "work".to_string(),
            lane: String::new(),
            model: String::new(),
            ..seat_turn_spec("local")
        };

        // One turn, answered and ended by the CLI.
        write_cli(
            "IFS= read -r record\n\
             printf '%s\\n' '{\"type\":\"system\",\"subtype\":\"init\"}'\n\
             case \"$record\" in *hello*) printf '%s\\n' '{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"heard on this mac\"}' ;; esac\n",
        );
        let (manager, rx) = SeatTurnManager::with_program("/nonexistent/ssh");
        manager.start(spec("t12b-turn")).expect("a turn on This Mac starts with no ssh installed");
        let events = seat_events_until_end(&rx, Duration::from_secs(20));
        assert!(
            events.iter().any(|e| matches!(e, SeatTurnEvent::Seat { seat, origin, .. } if seat == "sam@example.com" && origin == "hostlogin")),
            "{events:?}"
        );
        assert!(
            events.iter().any(|e| matches!(e, SeatTurnEvent::Line { line, .. } if line.contains("heard on this mac"))),
            "the reply never streamed back: {events:?}"
        );
        assert!(
            matches!(events.last(), Some(SeatTurnEvent::End { outcome: SeatTurnEnd::Exited { code: 0 }, .. })),
            "{events:?}"
        );

        // A stop ends a turn whose CLI would run for thirty seconds.
        write_cli("printf '%s\\n' '{\"type\":\"system\",\"subtype\":\"init\"}'\nexec sleep 30\n");
        let (manager, rx) = SeatTurnManager::with_program("/nonexistent/ssh");
        manager.start(spec("t12b-stop")).unwrap();
        // The stop is asked only once the CLI itself has spoken, so it is
        // running, backgrounded by the script, when the stop lands.
        loop {
            match rx.recv_timeout(Duration::from_secs(20)).expect("the CLI never spoke") {
                SeatTurnEvent::Line { line, .. } if line.contains("\"init\"") => break,
                SeatTurnEvent::End { .. } => panic!("the turn ended before the CLI spoke"),
                _ => {}
            }
        }
        let asked = Instant::now();
        manager.cancel("t12b-stop").unwrap();
        let events = seat_events_until_end(&rx, Duration::from_secs(10));
        assert!(
            matches!(events.last(), Some(SeatTurnEvent::End { outcome: SeatTurnEnd::Stopped, .. })),
            "{events:?}"
        );
        assert!(asked.elapsed() < Duration::from_secs(10), "the stop waited for the CLI: {:?}", asked.elapsed());
    });
}
