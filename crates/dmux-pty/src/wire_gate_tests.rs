//! The wire gate against a fake ssh that behaves like sshd's MaxSessions.

use crate::wire_gate::{self, Class, NEVER_STARTED, SERVER_BUSY, WIRE_BAR};
use crate::{run_capture, Captured};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

struct Fake {
    dir: PathBuf,
    ssh: PathBuf,
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// A fake ssh that allows `limit` sessions at once, holds each for `hold` seconds (a shell `sleep` word), and
/// writes the last word of its argv (the call's tag) to `order` as it starts.
fn fake(name: &str, limit: usize, hold: &str) -> Fake {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "dmux-wire-{}-{name}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let d = dir.display();
    let script = format!(
        "#!/bin/sh\n\
         d='{d}'\n\
         for last in \"$@\"; do :; done\n\
         lock() {{ while ! mkdir \"$d/lk\" 2>/dev/null; do sleep 0.005; done; }}\n\
         unlock() {{ rmdir \"$d/lk\"; }}\n\
         lock\n\
         n=$(cat \"$d/now\" 2>/dev/null || echo 0); n=$((n+1)); echo $n > \"$d/now\"\n\
         m=$(cat \"$d/most\" 2>/dev/null || echo 0); if [ $n -gt $m ]; then echo $n > \"$d/most\"; fi\n\
         if [ $n -gt {limit} ]; then\n\
           echo $((n-1)) > \"$d/now\"; echo x >> \"$d/refused\"; unlock\n\
           echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2\n\
           exit 255\n\
         fi\n\
         echo \"$last\" >> \"$d/order\"\n\
         unlock\n\
         sleep {hold}\n\
         lock; n=$(cat \"$d/now\"); echo $((n-1)) > \"$d/now\"; unlock\n\
         echo ok\n"
    );
    let ssh = dir.join("ssh");
    fs::write(&ssh, script).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&ssh, fs::Permissions::from_mode(0o755)).unwrap();
    }
    Fake { dir, ssh }
}

impl Fake {
    fn read_count(&self, file: &str) -> usize {
        fs::read_to_string(self.dir.join(file)).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
    }
    fn refused(&self) -> usize {
        fs::read_to_string(self.dir.join("refused")).map(|s| s.lines().count()).unwrap_or(0)
    }
    fn order(&self) -> Vec<String> {
        fs::read_to_string(self.dir.join("order")).unwrap_or_default().lines().map(str::to_string).collect()
    }
    fn socket(&self) -> String {
        format!("ControlPath={}/held.s", self.dir.display())
    }
}

/// One host query on the fake, on its held connection or on a dial of its own.
fn ask(fake: &Fake, held: bool, tag: &str, timeout: Duration) -> Result<Captured, String> {
    let socket = fake.socket();
    let mut args: Vec<&str> = vec!["-o", "BatchMode=yes"];
    if held {
        args.extend(["-o", "ControlMaster=auto", "-o", socket.as_str()]);
    }
    args.extend(["box.example", tag]);
    run_capture(fake.ssh.to_str().unwrap(), &args, timeout)
}

fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(20), "never: {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn key_of(fake: &Fake) -> String {
    format!("{}/held.s", fake.dir.display())
}

#[test]
fn twenty_calls_without_the_gate_meet_the_eleventh_refusal_and_with_it_none() {
    let _serial = crate::wire_gate::test_serial();
    // The control: a fresh dial each, no gate, twenty at once: the fake refuses past ten, as sshd does.
    let open = fake("open", 10, "2");
    let threads: Vec<_> = (0..20)
        .map(|i| {
            let ssh = open.ssh.clone();
            let dir = open.dir.clone();
            std::thread::spawn(move || {
                let f = Fake { dir, ssh };
                let out = ask(&f, false, &format!("open{i}"), Duration::from_secs(10));
                std::mem::forget(f);
                out
            })
        })
        .collect();
    for t in threads {
        let _ = t.join().unwrap();
    }
    assert!(open.refused() > 0, "the fake must refuse the eleventh session, or this test proves nothing");

    // The same twenty on one held connection: never more than the bar at once, not one refusal, every answer whole.
    let gated = fake("gated", 10, "0.2");
    let key = key_of(&gated);
    let threads: Vec<_> = (0..20)
        .map(|i| {
            let (ssh, dir) = (gated.ssh.clone(), gated.dir.clone());
            std::thread::spawn(move || {
                let f = Fake { dir, ssh };
                let out = wire_gate::pure_read(|| ask(&f, true, &format!("gated{i}"), Duration::from_secs(10)));
                std::mem::forget(f);
                out
            })
        })
        .collect();
    for t in threads {
        let out = t.join().unwrap().expect("every call answers");
        assert!(out.ok && out.stdout.trim() == "ok", "{:?}", out.stderr);
    }
    assert_eq!(gated.refused(), 0, "no call may see a refusal with the gate on");
    assert!(gated.read_count("most") <= WIRE_BAR, "at most the bar at once, saw {}", gated.read_count("most"));
    assert_eq!(gated.order().len(), 20);
    wire_gate::reset_for_test(&key);
}

#[test]
fn his_own_act_overtakes_background_reads_already_waiting() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("his", 10, "0.3");
    let key = key_of(&f);
    let spawn = |tag: String, his: bool| {
        let (ssh, dir) = (f.ssh.clone(), f.dir.clone());
        std::thread::spawn(move || {
            let fk = Fake { dir, ssh };
            let out = wire_gate::his_act_if(his, || wire_gate::pure_read(|| ask(&fk, true, &tag, Duration::from_secs(10))));
            std::mem::forget(fk);
            out
        })
    };
    // The bar is held full by hand, so places come free one at a time and the order is the gate's alone.
    let mut held: Vec<_> = (0..WIRE_BAR).map(|i| wire_gate::enter_as(&key, false, full_wire_class(i)).unwrap()).collect();
    let mut threads = Vec::new();
    for i in 0..3 {
        threads.push(spawn(format!("background{i}"), false));
        wait_until("the background read waits", || wire_gate::wire_snapshot(&key).1 == i + 1);
    }
    threads.push(spawn("his".to_string(), true));
    wait_until("his act waits too", || wire_gate::wire_snapshot(&key).1 == 4);
    held.pop();
    wait_until("one call ran", || !f.order().is_empty());
    assert_eq!(f.order(), vec!["his".to_string()], "the one free place went to his act");
    held.pop();
    wait_until("the next ran", || f.order().len() == 2);
    held.pop();
    wait_until("and the next", || f.order().len() == 3);
    assert_eq!(f.order()[1..], ["background0".to_string(), "background1".to_string()], "background keeps its order");
    drop(held);
    for t in threads {
        assert!(t.join().unwrap().expect("an answer").ok);
    }
    assert_eq!(f.refused(), 0);
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_waiting_call_s_own_limit_starts_at_its_place() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("place", 10, "0.1");
    let key = key_of(&f);
    // The bar is held full by hand and freed by a timer 1.5 s on, so the call surely waits that long for its place.
    let held: Vec<_> = (0..WIRE_BAR).map(|i| wire_gate::enter_as(&key, false, full_wire_class(i)).unwrap()).collect();
    let freer = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        drop(held);
    });
    let asked = Instant::now();
    // A one second limit, behind a second and a half of queue: counted from the queue it would be cut.
    let out = wire_gate::pure_read(|| ask(&f, true, "quick", Duration::from_secs(1))).expect("the call answers once it has its place");
    assert!(out.ok, "{}", out.stderr);
    assert!(asked.elapsed() >= Duration::from_millis(1500), "it really waited: {:?}", asked.elapsed());
    assert!(wire_gate::last_wait() >= Duration::from_millis(1400), "the wait is told: {:?}", wire_gate::last_wait());
    freer.join().unwrap();
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_refused_session_whose_fallback_dial_is_cut_still_lowers_the_bar_and_says_busy() {
    let _serial = crate::wire_gate::test_serial();

    let f = fake("cut", 10, "0.1");
    let slow = f.dir.join("slow-ssh");
    fs::write(
        &slow,
        "#!/bin/sh
echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2
exec sleep 10
",
    )
    .unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&slow, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let key = key_of(&f);
    let socket = f.socket();
    let args = ["-o", "ControlMaster=auto", "-o", socket.as_str(), "box.example", "cut"];
    let started = Instant::now();
    let said = match run_capture(slow.to_str().unwrap(), &args, Duration::from_secs(3)) {
        Err(said) => said,
        Ok(out) => panic!("a cut call cannot answer: {}", out.stdout),
    };
    assert!(said.starts_with("timed out after 3s"), "a cut keeps its own words first: {said}");
    assert!(said.contains(SERVER_BUSY), "and says the server answered: {said}");
    assert!(started.elapsed() < Duration::from_secs(6), "no second try after a cut: {:?}", started.elapsed());
    assert!(wire_gate::wire_snapshot(&key).2 < WIRE_BAR, "the bar fell");
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_call_that_waits_too_long_says_it_never_started() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("never", 10, "0.1");
    let key = key_of(&f);
    // Fill the gate by hand so nothing frees a place in time.
    let places: Vec<_> = (0..WIRE_BAR).map(|_| wire_gate::enter_as(&key, false, Class::His).unwrap()).collect();
    let said = match ask(&f, true, "late", Duration::from_secs(5)) {
        Err(said) => said,
        Ok(out) => panic!("no place came, yet it ran: {}", out.stdout),
    };
    assert!(said.starts_with(NEVER_STARTED), "{said}");
    assert!(!said.starts_with("timed out after"), "a call that never started is not a cut: {said}");
    assert!(f.order().is_empty(), "the far side never saw it");
    drop(places);
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_server_with_a_lower_limit_is_found_by_itself_and_then_never_refuses() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("small", 3, "0.3");
    let key = key_of(&f);
    let burst = |name: &str| -> Vec<Result<Captured, String>> {
        let threads: Vec<_> = (0..12)
            .map(|i| {
                let (ssh, dir, tag) = (f.ssh.clone(), f.dir.clone(), format!("{name}{i}"));
                std::thread::spawn(move || {
                    let fk = Fake { dir, ssh };

                    let out = wire_gate::as_his_act(|| wire_gate::pure_read(|| ask(&fk, true, &tag, Duration::from_secs(10))));
                    std::mem::forget(fk);
                    out
                })
            })
            .collect();
        threads.into_iter().map(|t| t.join().unwrap()).collect()
    };
    let first = burst("first");
    assert!(f.refused() > 0, "the small server pushed back");
    for out in &first {
        match out {
            Ok(out) => assert!(out.ok, "{}", out.stderr),
            Err(e) => assert!(e.starts_with(SERVER_BUSY), "a refusal reaches its caller as busy: {e}"),
        }
    }
    let (_, _, bar) = wire_gate::wire_snapshot(&key);
    assert!(bar <= 3, "the bar fell to the server's limit or under it, at {bar}");
    assert!(
        wire_gate::said().lock().unwrap().iter().any(|l| l.starts_with("SIMUX wire: shared connection,")),
        "the refusal was said in the journal"
    );
    let refused_before = f.refused();
    let second = burst("second");
    let told: Vec<String> = second.iter().map(|o| match o { Ok(out) => out.stderr.clone(), Err(e) => e.clone() }).collect();
    assert!(second.iter().all(|o| matches!(o, Ok(out) if out.ok)), "{told:?}");
    assert_eq!(f.refused(), refused_before, "once found, the lower limit is never crossed");
    wire_gate::reset_for_test(&key);
}

#[test]
fn the_session_listing_waits_past_five_seconds_and_says_how_long_it_took() {
    let _serial = crate::wire_gate::test_serial();

    let f = fake("listing", 10, "6");
    match crate::list_workspaces_on_with(f.ssh.to_str().unwrap(), "box.example") {
        crate::WorkspaceListing::Workspaces { names, took_ms } => {
            assert_eq!(names, vec!["ok".to_string()]);
            let took = took_ms.expect("the listing says how long it took");
            assert!((5900..30_000).contains(&took), "{took} ms");
            let wire = serde_json::to_value(crate::WorkspaceListing::Workspaces { names, took_ms }).unwrap();
            assert_eq!(wire["kind"], "workspaces");
            assert_eq!(wire["tookMs"].as_u64(), Some(took), "{wire}");
        }
        other => panic!("a slow answer is still an answer: {other:?}"),
    }
}

#[test]
fn a_refused_write_is_never_asked_again_and_a_pure_read_is_asked_once_more() {
    let _serial = crate::wire_gate::test_serial();
    // A server that refuses every session, as ssh says it: refusal on stderr, nothing on stdout, exit 255.
    let f = fake("writes", 0, "0");
    let key = key_of(&f);
    let said = match ask(&f, true, "write", Duration::from_secs(5)) {
        Err(said) => said,
        Ok(out) => panic!("a refused write cannot answer: {}", out.stderr),
    };
    assert!(said.starts_with(SERVER_BUSY), "{said}");
    assert_eq!(f.refused(), 1, "a write is asked once only");
    wire_gate::reset_for_test(&key);
    let said = match wire_gate::pure_read(|| ask(&f, true, "read", Duration::from_secs(5))) {
        Err(said) => said,
        Ok(out) => panic!("a refused read cannot answer: {}", out.stderr),
    };
    assert!(said.starts_with(SERVER_BUSY), "{said}");
    assert_eq!(f.refused(), 3, "a pure read is asked once more");
    assert!(!wire_gate::is_pure_read(), "the mark ends with its call");
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_write_waits_two_seconds_at_most_so_it_never_starts_after_its_caller_has_gone() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("late-write", 10, "0");
    let key = key_of(&f);
    let held: Vec<_> = (0..WIRE_BAR).map(|_| wire_gate::enter_as(&key, false, Class::His).unwrap()).collect();
    let asked = Instant::now();
    let said = match wire_gate::as_his_act(|| ask(&f, true, "send-record", Duration::from_secs(12))) {
        Err(said) => said,
        Ok(out) => panic!("no place came, yet it ran: {}", out.stdout),
    };
    let waited = asked.elapsed();
    assert!(said.starts_with(NEVER_STARTED), "{said}");
    assert!(waited < wire_gate::WRITE_WAIT_MAX + Duration::from_millis(500), "a write waited {waited:?}");
    drop(held);
    std::thread::sleep(Duration::from_millis(200));
    assert!(f.order().is_empty(), "the write never ran late, after its caller had gone");
    wire_gate::reset_for_test(&key);
}

#[test]
fn a_pure_read_stays_inside_its_whole_budget() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("budget", 10, "5");
    let key = key_of(&f);
    let asked = Instant::now();
    let said = match wire_gate::within(Duration::from_millis(800), || {
        wire_gate::pure_read(|| ask(&f, true, "slow-read", Duration::from_secs(25)))
    }) {
        Err(said) => said,
        Ok(out) => panic!("a five second read cannot answer in under one: {}", out.stdout),
    };
    assert!(said.starts_with("timed out after"), "{said}");
    assert!(asked.elapsed() < Duration::from_millis(1800), "the read ran past its budget: {:?}", asked.elapsed());
    wire_gate::reset_for_test(&key);
}

#[test]
fn three_listings_asked_at_once_run_once_and_all_get_its_answer() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("listing-once", 10, "1");
    let threads: Vec<_> = (0..3)
        .map(|_| {
            let ssh = f.ssh.clone();
            std::thread::spawn(move || crate::list_workspaces_on_with(ssh.to_str().unwrap(), "once.example"))
        })
        .collect();
    for t in threads {
        match t.join().unwrap() {
            crate::WorkspaceListing::Workspaces { names, .. } => assert_eq!(names, vec!["ok".to_string()]),
            other => panic!("every caller gets the one answer: {other:?}"),
        }
    }
    assert_eq!(f.order().len(), 1, "one listing ran on the wire, not three");
}

/// A pasted picture's upload on the fake's held connection, with its bytes on stdin, as the paste sends it.
fn paste(fake: &Fake, tag: &str) -> Result<Captured, String> {
    let socket = fake.socket();
    let args = ["-o", "BatchMode=yes", "-o", "ControlMaster=auto", "-o", socket.as_str(), "box.example", tag];
    crate::pasted_upload::run_paste_upload(fake.ssh.to_str().unwrap(), &args, Duration::from_secs(16), b"PNG".to_vec())
}

#[test]
fn a_pasted_picture_is_his_act_on_a_long_place_and_never_gives_up_at_two_seconds() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("paste", 10, "0");
    let key = key_of(&f);
    // Background readers hold every short place for longer than a write waits.
    let readers: Vec<_> = (0..WIRE_BAR).map(|i| wire_gate::enter_as(&key, false, full_wire_class(i)).unwrap()).collect();

    let socket = f.socket();
    let args = ["-o", "BatchMode=yes", "-o", "ControlMaster=auto", "-o", socket.as_str(), "box.example", "old-road"];
    let old = crate::run_capture_with_stdin_writer(f.ssh.to_str().unwrap(), &args, Duration::from_secs(16), b"PNG".to_vec());
    match old {
        Err(said) => assert!(said.starts_with(NEVER_STARTED), "{said}"),
        Ok(out) => panic!("the old road found a place with every short place taken: {}", out.stdout),
    }

    // The paste's own road: a long place, so the readers' short places do not hold it up at all.
    let out = paste(&f, "paste-past-readers").expect("the paste ran");
    assert!(out.ok && out.stdout.trim() == "ok", "{}", out.stderr);
    // Its wait for the place, not its process start, so a loaded build cannot fail this.
    assert!(wire_gate::last_wait() < Duration::from_millis(500), "the paste waited behind short reads: {:?}", wire_gate::last_wait());

    // Both long places taken too, for longer than a write waits: the paste waits for its place, then lands.
    let longs: Vec<_> = (0..crate::wire_gate::WIRE_LONG_CEILING - WIRE_BAR)
        .map(|_| wire_gate::enter_as(&key, true, Class::Background).unwrap())
        .collect();
    let asked = Instant::now();
    let giver = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(2600));
        drop(longs);
    });
    let out = paste(&f, "paste-waited").expect("the paste waited for its place and ran");
    let waited = asked.elapsed();
    assert!(out.ok && out.stdout.trim() == "ok", "{}", out.stderr);
    assert!(waited > wire_gate::WRITE_WAIT_MAX + Duration::from_millis(300), "it never waited: {waited:?}");
    assert!(wire_gate::last_wait() >= wire_gate::WRITE_WAIT_MAX, "its wait was told: {:?}", wire_gate::last_wait());
    giver.join().unwrap();
    assert_eq!(f.order(), vec!["paste-past-readers".to_string(), "paste-waited".to_string()], "the old road never ran");
    assert_eq!(wire_gate::current_class(), Class::Background, "his act ends with the paste");
    drop(readers);
    wire_gate::reset_for_test(&key);
}

/// A paste whose session the server refused lowers the bar and says the server was busy, and is never sent twice.
#[test]
fn a_refused_paste_lowers_the_bar_says_busy_and_is_not_sent_twice() {
    let _serial = crate::wire_gate::test_serial();
    let f = fake("paste-refused", 0, "0");
    let key = key_of(&f);
    let said = match paste(&f, "refused-paste") {
        Err(said) => said,
        Ok(out) => panic!("a refused session answered: {}", out.stdout),
    };
    assert!(said.starts_with(SERVER_BUSY), "{said}");
    assert_eq!(f.refused(), 1, "a write is never asked again");
    let (_, _, bar) = wire_gate::wire_snapshot(&key);
    assert!(bar < WIRE_BAR, "the bar came down: {bar}");
    wire_gate::reset_for_test(&key);
}

/// The commands a person triggers with a click, and the file each one's core entry lives in. Read
/// from the source, because these entries dial the real ssh and a test may not.
const CLICKS: &[(&str, &str)] = &[
    ("create_lane_with_face", "lib.rs"),
    ("destroy_lane", "lib.rs"), ("revoke_lane", "lib.rs"), ("lane_archive_mark", "lib.rs"),

    ("lane_make_folder", "lib.rs"),

    ("preserve_lane_composer", "lib.rs"),

];

#[test]
fn every_command_a_click_starts_goes_on_the_wire_as_his_own_act() {
    let _serial = crate::wire_gate::test_serial();
    let src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src");
    for (name, file) in CLICKS {
        let text = fs::read_to_string(src.join(file)).unwrap();
        let at = text.find(&format!("\npub fn {name}(")).unwrap_or_else(|| panic!("{name} is not in {file}"));
        let open = at + text[at..].find('{').unwrap();
        let first = text[open + 1..].trim_start();
        assert!(first.starts_with("crate::wire_gate::as_his_act("), "{name} in {file} is not his own act");
    }
}

/// A fake ssh that drops its handshake (`kex_exchange_identification`, exit 255, nothing on stdout) on its first
/// `drops` runs, counts every run in `runs`, then answers `ok`. With `plain` set it fails as an ordinary failure.
fn dropping(name: &str, drops: usize, stderr: &str) -> Fake {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("dmux-drop-{}-{name}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let d = dir.display();
    let script = format!(
        "#!/bin/sh\nd='{d}'\necho x >> \"$d/runs\"\nn=$(wc -l < \"$d/runs\")\n\
         if [ \"$n\" -le {drops} ]; then echo '{stderr}' >&2; exit 255; fi\necho ok\n"
    );
    let ssh = dir.join("ssh");
    fs::write(&ssh, script).unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&ssh, fs::Permissions::from_mode(0o755)).unwrap();
    }
    Fake { dir, ssh }
}

fn runs(f: &Fake) -> usize {
    fs::read_to_string(f.dir.join("runs")).map(|s| s.lines().count()).unwrap_or(0)
}

const KEX: &str = "kex_exchange_identification: Connection closed by remote host";

#[test]
fn a_pure_read_whose_handshake_was_dropped_is_asked_once_more_and_answers() {
    let _serial = crate::wire_gate::test_serial();
    for held in [false, true] {
        let f = dropping("one-drop", 1, KEX);
        let out = wire_gate::pure_read(|| ask(&f, held, "read", Duration::from_secs(5))).expect("answers");
        assert!(out.ok && out.stdout.contains("ok"), "{}", out.stderr);
        assert_eq!(runs(&f), 2, "held {held}: one drop, one more ask");
        wire_gate::reset_for_test(&key_of(&f));
    }
}

#[test]
fn a_second_drop_is_not_asked_again() {
    let _serial = crate::wire_gate::test_serial();
    let f = dropping("two-drops", 5, "Connection reset by peer");
    let out = wire_gate::pure_read(|| ask(&f, false, "read", Duration::from_secs(5))).expect("a captured answer");
    assert!(!out.ok && out.code == Some(255));
    assert_eq!(runs(&f), 2, "asked twice in all, never a third time");
}

#[test]
fn a_write_is_never_asked_again_after_a_drop() {
    let _serial = crate::wire_gate::test_serial();
    for held in [false, true] {
        let f = dropping("write-drop", 5, KEX);
        let _ = ask(&f, held, "write", Duration::from_secs(5));
        assert_eq!(runs(&f), 1, "held {held}: a write goes once");
        wire_gate::reset_for_test(&key_of(&f));
    }
}

#[test]
fn an_ordinary_failure_is_not_asked_again() {
    let _serial = crate::wire_gate::test_serial();
    let f = dropping("plain-fail", 5, "Permission denied (publickey).");
    let out = wire_gate::pure_read(|| ask(&f, false, "read", Duration::from_secs(5))).expect("a captured answer");
    assert!(!out.ok);
    assert_eq!(runs(&f), 1, "a failure that is not a drop is the answer");
    assert!(crate::is_pre_auth_drop(&Ok(Captured { ok: false, code: Some(255), stdout: String::new(), stderr: "Exceeded MaxStartups".into() })));
    assert!(!crate::is_pre_auth_drop(&Ok(Captured { ok: false, code: Some(1), stdout: String::new(), stderr: KEX.into() })));
}

fn full_wire_class(i: usize) -> Class {
    if i + 1 == WIRE_BAR { Class::His } else { Class::Background }
}
