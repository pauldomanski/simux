use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use super::*;
use crate::host_argv_tests::{fixture_path, press_scratch, press_seat, with_local_home, PrivateTmux, SSH_HOSTS};

/// The read only attach on `ops`, as an agent instance runs it.
const OPS_READ_ONLY_AGENT: &str = "ESTATE_DMUX_INSTANCE=agent tmux attach -r -f ignore-size -t =ops";

#[test]
fn only_a_set_answers_root_makes_a_press_copy() {
    assert!(!is_press_copy(None), "Operator's DMUX and the hub DMUX carry no root");
    assert!(!is_press_copy(Some("")));
    assert!(!is_press_copy(Some("   ")));
    assert!(is_press_copy(Some("scratch/dmux/ship-l/answers")));
    /* A root the answers reader refuses is still a copy: its lanes close all the same. */
    assert!(is_press_copy(Some("/Users/tester/.dmux/answers")));
    assert!(is_press_copy(Some("not a path at all")));
}

#[test]
fn the_send_list_is_empty_unless_the_copy_names_a_stub() {
    let none: Option<Vec<String>> = Some(Vec::new());
    let root = Some("scratch/dmux/ship-l/answers");
    assert_eq!(press_send_lanes_from(None, None), None);
    assert_eq!(press_send_lanes_from(None, Some("dmux")), None, "a send list alone makes no copy");
    assert_eq!(press_send_lanes_from(Some("  "), Some("dmux")), None);
    /* Unset or blank: the scratch lane, as before, for the launcher in use today. */
    assert_eq!(press_send_lanes_from(root, None), none);
    assert_eq!(press_send_lanes_from(root, Some("")), none);
    assert_eq!(press_send_lanes_from(root, Some("  \t ")), none);

    assert_eq!(press_send_lanes_from(root, Some(" , ")), none);
    assert_eq!(
        press_send_lanes_from(root, Some("hubpress-a, hubpress-b hubpress-a")),
        Some(vec!["hubpress-a".to_string(), "hubpress-b".to_string()])
    );

    assert_eq!(press_send_lanes_from(root, Some("dmux;rm,=dmux,$(x)")), none);
    assert_eq!(press_send_lanes_from(root, Some("hubpress-ok,bad!lane")), Some(vec!["hubpress-ok".to_string()]));
    /* A space separates names as a comma does. */
    assert_eq!(
        press_send_lanes_from(root, Some("hubpress-one hubpress-two")),
        Some(vec!["hubpress-one".to_string(), "hubpress-two".to_string()])
    );
}

#[test]
fn a_real_lane_named_in_the_send_list_is_dropped() {
    let root = Some("scratch/dmux/ship-l/answers");
    let (kept, said) = press_send_lanes_sorted(root, Some("dmux"));
    assert_eq!(kept, Some(Vec::new()), "a real lane in DMUX_PRESS_SEND_LANES is dropped, and nothing stands in for it");
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(said[0].contains("\"dmux\"") && said[0].contains("not a hubpress- stub lane"), "{}", said[0]);
    let kept = kept.unwrap();
    assert!(!press_may_send_to(Some(&kept), "dmux"));
    /* The scratch lane, a real Claude agent, is a real lane too when it is named. */
    assert_eq!(press_send_lanes_from(root, Some("ordinary-lane")), Some(Vec::new()));
}

#[test]
fn a_mixed_send_list_keeps_only_the_hubpress_names() {
    let root = Some("scratch/dmux/ship-l/answers");
    let (kept, said) = press_send_lanes_sorted(
        root,
        Some("dmux, hubpress-works goldcrest,hubpress-silent,HUBPRESS-loud,xhubpress-a,hubpress,bad!lane"),
    );
    let kept = kept.expect("a copy");
    assert_eq!(kept, vec!["hubpress-works".to_string(), "hubpress-silent".to_string()]);
    /* Exactly the prefix, lower case: an upper case spelling, a name that only contains it, and the bare word are dropped. */
    assert_eq!(said.len(), 6, "{said:?}");
    for word in ["dmux", "goldcrest", "HUBPRESS-loud", "xhubpress-a", "hubpress", "bad!lane"] {
        assert!(said.iter().any(|line| line.contains(&format!("{word:?}"))), "{word} not said: {said:?}");
        assert!(!press_may_send_to(Some(&kept), word), "{word}");
    }
    assert!(press_may_send_to(Some(&kept), "hubpress-works"));
    assert!(press_may_send_to(Some(&kept), "hubpress-silent"));
    assert!(!press_may_send_to(Some(&kept), PRESS_SCRATCH_LANE));
}

#[test]
fn a_set_send_list_with_no_hubpress_name_allows_nothing_press_scratch_included() {
    let root = Some("scratch/dmux/ship-l/answers");
    for list in ["dmux", "dmux,ops", "terminal-press-scratch2", "=x", " , "] {
        let kept = press_send_lanes_from(root, Some(list)).expect("a copy");
        assert!(kept.is_empty(), "{list:?} kept {kept:?}");
        for lane in [PRESS_SCRATCH_LANE, "dmux", "ops", "hubpress-works"] {
            assert!(!press_may_send_to(Some(&kept), lane), "{list:?} let {lane} through");
        }
    }
}

#[test]
fn an_unset_send_list_has_no_writable_lane() {
    let root = Some("scratch/dmux/ship-l/answers");
    for list in [None, Some(""), Some("   ")] {
        let (kept, said) = press_send_lanes_sorted(root, list);
        assert_eq!(kept, Some(Vec::new()), "{list:?}");
        assert!(said.is_empty(), "{list:?} said {said:?}");
        assert!(!press_may_send_to(kept.as_deref(), PRESS_SCRATCH_LANE));
        assert!(!press_may_send_to(kept.as_deref(), "dmux"));
    }

    assert_eq!(press_send_lanes_sorted(None, Some("dmux")), (None, Vec::new()));
}

#[test]
fn a_copy_may_send_only_to_the_lanes_it_names() {
    let press = press_scratch();
    assert!(press_may_send_to(None, "dmux"), "without a copy every lane is written as before");
    assert!(press_may_send_to(None, ""));
    assert!(press_may_send_to(Some(&press), PRESS_SCRATCH_LANE));
    assert!(!press_may_send_to(Some(&press), "dmux"));
    assert!(!press_may_send_to(Some(&press), ""));
    assert!(!press_may_send_to(Some(&press), "terminal-press-scratch2"));
    assert!(!press_may_send_to(Some(&[]), PRESS_SCRATCH_LANE));
}

#[test]
fn the_read_only_attach_is_the_viewer_with_r() {
    assert_eq!(read_only_launch("ops").unwrap(), "tmux attach -r -f ignore-size -t =ops");
    assert_eq!(
        read_only_launch("ops").unwrap(),
        transient_launch("ops").unwrap().replacen("tmux attach ", "tmux attach -r ", 1)
    );
    for bad in ["", "a b", "x;y", "=ops", &"l".repeat(65)] {
        assert!(read_only_launch(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn operators_and_the_hubs_seats_build_the_words_they_built_before() {
    let hosts = [crate::TEST_HOST, SSH_HOSTS[0], SSH_HOSTS[1]];
    let hub_viewer = "ESTATE_DMUX_INSTANCE=agent tmux attach -f ignore-size -t =ops";
    for host in hosts {
        for transport in [None, Some(Transport::Ssh)] {
            let at = |line: &str| lane_argv_via(transport, host, line).unwrap();
            let seat = SpawnOptions::seat_via("ops", "/tmp", host, transport, None);
            let typed = SpawnOptions::seat_via("ops", "/tmp", host, transport, Some("my-viewer ops".to_string()));
            let viewer = SpawnOptions::seat_via("ops", "/tmp", host, transport, None).ignoring_size();

            assert_eq!(seat.launch_argv(transport, false, None).unwrap(), at(&default_launch("ops")), "{host:?}");
            assert_eq!(typed.launch_argv(transport, false, None).unwrap(), at("my-viewer ops"), "{host:?}");
            assert_eq!(viewer.launch_argv(transport, false, None).unwrap(), at(&transient_launch("ops").unwrap()));

            assert_eq!(seat.launch_argv(transport, true, None).unwrap(), at(hub_viewer), "{host:?}");
            assert_eq!(
                typed.launch_argv(transport, true, None).unwrap(),
                at("ESTATE_DMUX_INSTANCE=agent my-viewer ops")
            );
            assert_eq!(viewer.launch_argv(transport, true, None).unwrap(), at(hub_viewer));
            for options in [&seat, &typed, &viewer] {
                assert!(!options.press_closed(None), "no copy closes nothing");
            }
        }
    }
    /* This Mac keeps its own words too. */
    let local = SpawnOptions::attach("ops", "/tmp").on_host("local");
    let tail = |argv: Vec<String>| argv.last().cloned().unwrap();
    assert_eq!(tail(local.launch_argv(None, false, None).unwrap()), "exec tmux attach-session -t =ops");
    assert_eq!(tail(local.launch_argv(None, true, None).unwrap()), hub_viewer);
}

#[test]
fn a_copy_attaches_every_real_lane_read_only() {
    let press = press_scratch();
    let hosts = [crate::TEST_HOST, SSH_HOSTS[0], SSH_HOSTS[1]];
    for host in hosts {
        for transport in [None, Some(Transport::Ssh)] {
            let shapes = [
                SpawnOptions::seat_via("ops", "/tmp", host, transport, None),
                SpawnOptions::seat_via("ops", "/tmp", host, transport, Some("online ops".to_string())),
                SpawnOptions::seat_via("ops", "/tmp", host, transport, Some("tmux attach -t =ops".to_string())),
                SpawnOptions::seat_via("ops", "/tmp", host, transport, None).ignoring_size(),
            ];
            for options in &shapes {
                assert!(options.press_closed(Some(&press)));
                let agent = options.launch_argv(transport, true, Some(&press)).unwrap();
                assert_eq!(agent, lane_argv_via(transport, host, OPS_READ_ONLY_AGENT).unwrap(), "{options:?}");
                let plain = options.launch_argv(transport, false, Some(&press)).unwrap();
                assert_eq!(plain, lane_argv_via(transport, host, &read_only_launch("ops").unwrap()).unwrap());
                for argv in [&agent, &plain] {
                    assert!(!argv.iter().any(|w| w.contains("online")), "a copy ran the healer: {argv:?}");
                }
            }
        }
    }
    let local = SpawnOptions::attach("ops", "/tmp").on_host("local");
    assert_eq!(
        local.launch_argv(None, false, Some(&press)).unwrap().last().unwrap(),
        "tmux attach -r -f ignore-size -t =ops"
    );
    assert_eq!(local.launch_argv(None, true, Some(&press)).unwrap().last().unwrap(), OPS_READ_ONLY_AGENT);
    /* A lane name a direct attach cannot carry fails the spawn rather than attach anything writable. */
    let blank = SpawnOptions::seat_via("", "/tmp", crate::TEST_HOST, None, Some("online ops".to_string()));
    assert!(blank.press_closed(Some(&press)));
    assert!(blank.launch_argv(None, true, Some(&press)).is_err());
}

#[test]
fn a_copy_allows_its_scratch_lane_and_refuses_interactive_shells() {
    let press = press_scratch();
    for host in [crate::TEST_HOST, SSH_HOSTS[0], SSH_HOSTS[1], "local"] {
        for transport in [None, Some(Transport::Ssh)] {
            let seat = SpawnOptions::seat_via(PRESS_SCRATCH_LANE, "/tmp", host, transport, None);
            assert!(!seat.press_closed(Some(&press)));
            let redirected = seat.clone().with_launch(Some("online another-lane".to_string()));
            let line = redirected.launch_argv(transport, true, Some(&press)).unwrap();
            assert!(line.last().unwrap().contains(PRESS_SCRATCH_LANE));
            assert!(!line.last().unwrap().contains("another-lane"));
            assert_eq!(
                seat.launch_argv(transport, true, Some(&press)).unwrap(),
                seat.launch_argv(transport, true, None).unwrap(),
                "{host:?}"
            );
        }
    }
    let argv = vec!["/bin/echo".to_string(), "fixture".to_string()];
    let exact = SpawnOptions::attach("fixture", "/tmp").with_argv(argv.clone());
    assert_eq!(exact.launch_argv(None, true, Some(&press)).unwrap(), argv);

    for options in [SpawnOptions::local_shell("/tmp"), SpawnOptions::remote_shell("/tmp", "local", None)] {
        for agent in [true, false] {
            assert_eq!(
                options.launch_argv(None, agent, Some(&press)),
                Err(crate::press_wall::copy_refusal_sentence(crate::press_wall::MacSide::MacShell).to_string()),
            );
            assert_eq!(options.launch_argv(None, agent, None), Ok(vec![local_shell_bin()]));
        }
    }

    for options in [
        SpawnOptions::remote_shell("/tmp", crate::TEST_HOST, None),
        SpawnOptions::remote_shell("/tmp", SSH_HOSTS[1], Some(Transport::Ssh)),
    ] {
        assert_eq!(
            options.launch_argv(options.transport, true, Some(&press)),
            Err(crate::press_wall::copy_refusal_sentence(crate::press_wall::MacSide::EstateShell).to_string()),
            "{options:?}"
        );
        assert!(options.launch_argv(options.transport, true, None).is_ok(), "{options:?}");
    }
}

#[test]
fn the_parity_fixture_holds_operators_seat_equal_to_todays_attach() {
    let fixture = std::fs::read_to_string(fixture_path()).expect("the argv parity fixture");
    let block = |label: &str| -> String {
        let head = format!("== {label}\n");
        let at = fixture.find(&head).unwrap_or_else(|| panic!("no block {label:?} in the fixture"));
        let body = &fixture[at + head.len()..];
        body[..body.find("\n== ").map(|n| n + 1).unwrap_or(body.len())].to_string()
    };
    for host in SSH_HOSTS {
        assert_eq!(
            block(&format!("press seat Operator's DMUX on {host}")),
            block(&format!("lane_argv_via mosh on {host}")),
            "Operator's seat on {host}"
        );
        assert_eq!(
            block(&format!("press seat hub DMUX on {host}")),
            block(&format!("lane_argv_via viewer on {host}"))
                .replace("\"tmux attach", "\"ESTATE_DMUX_INSTANCE=agent tmux attach"),
            "the hub's seat on {host}"
        );
        let copy = block(&format!("press seat copy real lane mosh on {host}"));
        assert!(copy.contains(&format!("{OPS_READ_ONLY_AGENT:?}")), "{copy}");
    }
    /* And the recorded words are what the builders answer now. */
    for host in SSH_HOSTS {
        assert_eq!(
            press_seat(host, None, true, Some(&press_scratch())).unwrap().last().unwrap(),
            OPS_READ_ONLY_AGENT
        );
    }
}

/// THE REFUSAL IS THE ONE SENTENCE THE MESSAGE BOX SHOWS, and it never reads as
/// a dead link: `src/lib/linkHealth.ts` marks a link dead only on words that
/// carry "pty i/o failed", and a dead mark would rebuild the attach for ever.
#[test]
fn a_press_copy_refusal_is_the_one_sentence() {
    let refusal = PtyError::PressCopyClosed { lane: "dmux".to_string() }.to_string();
    assert_eq!(refusal, PRESS_COPY_NOT_SENT);
    assert_eq!(refusal, "Test copy: messages to this lane are not sent.");
    assert!(!refusal.contains("pty i/o failed"));
    assert!(!refusal.contains('\u{2014}') && !refusal.contains('\u{2013}'));
}

/// Read the private server's view of one lane's pane, joined.
fn screen(private: &PrivateTmux, lane: &str) -> String {
    String::from_utf8_lossy(&private.run(&["capture-pane", "-p", "-t", &format!("={lane}:")]).stdout).into_owned()
}

/// Wait, bounded, for `ready` to hold of the private server.
fn wait_for(what: &str, within: Duration, mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + within;
    while !ready() {
        assert!(Instant::now() < deadline, "{what} did not happen within {within:?}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn a_press_copy_on_this_machine_never_types_into_a_real_lane() {
    let Some(real_tmux) = resolve_program("tmux") else {
        eprintln!("no tmux on this machine; the press copy sim needs one");
        return;
    };
    with_local_home("presscopy", |home| {
        let socket = format!(
            "dmux-pc-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000
        );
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

        let real = "dmux";
        let scratch = PRESS_SCRATCH_LANE;
        for (name, size) in [("presskeep", ""), (real, " -x 80 -y 24"), (scratch, " -x 80 -y 24")] {
            let made = local(&format!("tmux new-session -d -s {name}{size} 'exec cat -v'"));
            assert!(made.ok, "create {name}: {}", made.stderr);
        }

        let (manager, events) = PtyManager::with_press(Some(press_scratch()));
        // Drain every byte, so no client ever blocks on output nobody reads.
        std::thread::spawn(move || while events.recv().is_ok() {});
        let real_pty = manager.spawn(SpawnOptions::attach(real, "/tmp").on_host("local")).expect("the copy attaches dmux");
        let scratch_pty = manager
            .spawn(SpawnOptions::attach(scratch, "/tmp").on_host("local"))
            .expect("the copy attaches its scratch lane");
        let flag = |lane: &str| -> String {
            String::from_utf8_lossy(&private.run(&["list-clients", "-t", &format!("={lane}"), "-F", "#{client_readonly}"]).stdout)
                .trim()
                .to_string()
        };
        wait_for("both attaches", Duration::from_secs(15), || flag(real) == "1" && flag(scratch) == "0");

        // WALL ONE: the manager refuses every write to the real lane, with the sentence.
        for bytes in ["typed in the copy\r", "\x1b", "\x1bwww.example.com\r", "\x03"] {
            match manager.write(&real_pty.id, bytes) {
                Err(PtyError::PressCopyClosed { lane }) => assert_eq!(lane, real),
                other => panic!("a write to the real lane was not refused: {other:?}"),
            }
        }
        match manager.enqueue_write_bytes(&real_pty.id, b"binary in the copy\r") {
            Err(PtyError::PressCopyClosed { .. }) => {}
            other => panic!("a binary write to the real lane was not refused: {other:?}"),
        }

        // The scratch lane still takes the words, and its Escape still reaches it.
        manager.write(&scratch_pty.id, "scratch words\r").expect("the scratch lane takes keys");
        manager.write(&scratch_pty.id, "\x1b").expect("the scratch lane takes Escape");
        manager.write(&scratch_pty.id, "after esc\r").unwrap();
        wait_for("the scratch lane's words", Duration::from_secs(10), || {
            let shown = screen(&private, scratch);
            shown.matches("scratch words").count() >= 2 && shown.contains("^[after esc")
        });

        // WALL TWO: tmux itself drops what a read only client sends. The copy's own
        // attach, run in a raw PTY and written to past the manager.
        let argv = SpawnOptions::attach(real, "/tmp")
            .on_host("local")
            .launch_argv(None, false, Some(&press_scratch()))
            .unwrap();
        assert_eq!(argv.last().unwrap(), "tmux attach -r -f ignore-size -t =dmux");
        let pty = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(&argv[0]);
        cmd.args(&argv[1..]);
        cmd.env("TERM", "xterm-256color");
        let mut child = pty.slave.spawn_command(cmd).unwrap();
        drop(pty.slave);
        let mut reader = pty.master.try_clone_reader().unwrap();
        let (drew_tx, drew_rx) = channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut told = false;
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if !told {
                    told = true;
                    let _ = drew_tx.send(());
                }
            }
        });
        drew_rx.recv_timeout(Duration::from_secs(10)).expect("the raw read only attach drew nothing");
        wait_for("two read only clients on dmux", Duration::from_secs(10), || {
            flag(real).lines().filter(|l| *l == "1").count() == 2
        });
        let mut writer = pty.master.take_writer().unwrap();
        writer.write_all(b"past the wall\r\x1bpast the wall too\r").unwrap();
        writer.flush().unwrap();
        // Give tmux time to have delivered anything it was going to, then look.
        std::thread::sleep(Duration::from_millis(1500));
        let shown = screen(&private, real);
        for leaked in ["typed in the copy", "www.example.com", "binary in the copy", "past the wall", "^["] {
            assert!(!shown.contains(leaked), "{leaked:?} reached the real lane:\n{shown}");
        }

        let _ = child.kill();
        let deadline = Instant::now() + Duration::from_secs(10);
        while child.try_wait().ok().flatten().is_none() {
            assert!(Instant::now() < deadline, "the raw attach did not exit within 10 s of its kill");
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = manager.kill(&real_pty.id);
        let _ = manager.kill(&scratch_pty.id);
        drop(private);
        /* Said aloud, so a run read with --nocapture shows the sim ran rather than skipped for want of a tmux. */
        eprintln!("PRESS_COPY_SIM_RAN tmux={} dmux_screen_lines={}", real_tmux.display(), shown.lines().count());
    });
}
