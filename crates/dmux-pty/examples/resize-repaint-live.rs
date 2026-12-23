


use std::process::Command;
use std::time::{Duration, Instant};

use dmux_pty::{PtyEvent, PtyManager, Runtime, SpawnOptions};

/// How quiet the stream has to go before the seat is called settled. Half a
/// second past the working window, so the classifier has left `Working` by the
/// time the word is read. A fixed sleep will not do: a tmux attach paints in
/// several bursts spread over seconds, and a settle that expires mid-burst
/// reads WORKING and blames the resize for it.
const QUIET: Duration = Duration::from_millis(5_500);

/// A seat that never goes quiet is not a seat this can measure, and saying so
/// beats waiting on it forever.
const SETTLE_CAP: Duration = Duration::from_secs(40);

fn main() {
    let mut args = std::env::args().skip(1);
    let mut given: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--session" => given = args.next(),
            other => {
                eprintln!("unknown argument {other:?}");
                std::process::exit(2);
            }
        }
    }

    let owned = given.is_none();
    let session = given.unwrap_or_else(|| format!("dmux-repaint-probe-{}", std::process::id()));
    if owned {
        // A shell with a prompt and one line of scrollback, so the repaint has
        // something to draw and the prompt shape has something to match.
        run(&["new-session", "-d", "-s", &session, "-x", "100", "-y", "30", "/bin/sh"]);
        std::thread::sleep(Duration::from_millis(400));
        run(&["send-keys", "-t", &session, "echo probe-ok", "Enter"]);
        std::thread::sleep(Duration::from_millis(400));
    }

    // The probe attaches to a LOCAL tmux session rather than a lane, so it names
    // the words it wants instead of letting the seat derive them from a host it
    // does not have.
    let mut opts = SpawnOptions::local_shell(std::env::temp_dir()).with_argv(vec![
        "tmux".to_string(),
        "attach-session".to_string(),
        "-t".to_string(),
        format!("={session}"),
    ]);
    opts.workspace = session.clone();
    opts.runtime = Runtime::Shell;
    opts.cols = 100;
    opts.rows = 30;

    let (mgr, rx) = PtyManager::new();
    let id = match mgr.spawn(opts) {
        Ok(s) => s.id,
        Err(e) => {
            eprintln!("could not attach to {session}: {e}");
            if owned {
                cleanup(&session);
            }
            std::process::exit(1);
        }
    };

    // Let the attach paint until the stream goes quiet, draining the fan-out
    // channel the way the Tauri shell does.
    let settling = drain_until_quiet(&rx);
    let before = mgr.status(&id);
    let line_before = last_line(&mgr, &id);
    println!(
        "attach painted {} bytes over {} ms, then went quiet",
        settling.bytes,
        settling.span_ms,
    );
    println!("BEFORE  status={before:?}  cursor line={line_before:?}");

    let at = Instant::now();
    if let Err(e) = mgr.resize(&id, 70, 24) {
        eprintln!("resize refused: {e}");
    }
    let repaint = drain(&rx, Duration::from_secs(2));
    let bytes_repaint = repaint.bytes;
    let after = mgr.status(&id);
    let line_after = last_line(&mgr, &id);
    println!(
        "resize 100x30 -> 70x24 answered {bytes_repaint} bytes, first at {} ms, last at {} ms",
        repaint.first_ms.map(|m| m as i64).unwrap_or(-1),
        repaint.last_ms.map(|m| m as i64).unwrap_or(-1),
    );
    println!("AFTER   status={after:?}  cursor line={line_after:?}  ({} ms after the ask)",
        at.elapsed().as_millis());

    mgr.remove(&id);
    if owned {
        cleanup(&session);
    }

    // A run with no repaint in it has measured nothing, and saying so is the
    // whole difference between a proof and a green tick.
    if bytes_repaint == 0 {
        println!("INCONCLUSIVE: the resize produced no output, so there was nothing to misread");
        std::process::exit(3);
    }
    if before != after {
        println!("FAIL: the word moved from {before:?} to {after:?} across a resize alone");
        std::process::exit(1);
    }
    println!("PASS: {bytes_repaint} bytes of repaint and the word stayed {after:?}");
}

fn run(args: &[&str]) {
    let out = Command::new("tmux").args(args).output();
    match out {
        Ok(o) if o.status.success() => {}
        Ok(o) => eprintln!("tmux {args:?} failed: {}", String::from_utf8_lossy(&o.stderr)),
        Err(e) => {
            eprintln!("tmux is not on this machine ({e}), and it is the producer this proves");
            std::process::exit(2);
        }
    }
}

/// Ends the throwaway session, and says nothing when it has already ended.
///
/// MEASURED, because the first version of this reported a failure on a healthy
/// run: the probe pane runs a plain `/bin/sh`, and that shell ends with the
/// client, so by the time this runs there is usually nothing left to kill. A
/// session with a long lived command in it survives the whole run untouched -
/// which is the reason `--session` is safe to point at a real lane, and it was
/// proven that way rather than assumed.
fn cleanup(session: &str) {
    let _ = Command::new("tmux").args(["kill-session", "-t", session]).output();
}

/// What went past on the event channel in one window: how many bytes, and when
/// the first and last of them landed. The timings are the evidence behind
/// `REPAINT_GRACE_MS`, so they are reported rather than summarised away.
struct Drained {
    bytes: usize,
    first_ms: Option<u128>,
    last_ms: Option<u128>,
    span_ms: u128,
}

/// Drains the event channel for a fixed window, the way the Tauri shell's
/// fan-out thread does.
fn drain(rx: &std::sync::mpsc::Receiver<PtyEvent>, window: Duration) -> Drained {
    let start = Instant::now();
    let deadline = start + window;
    let mut out = Drained { bytes: 0, first_ms: None, last_ms: None, span_ms: 0 };
    while Instant::now() < deadline {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(PtyEvent::Data { chunk, .. }) => {
                let at = start.elapsed().as_millis();
                out.bytes += chunk.len();
                out.first_ms.get_or_insert(at);
                out.last_ms = Some(at);
            }
            Ok(PtyEvent::Exit { code, .. }) => {
                println!("the attach ended early with {code:?}");
                break;
            }
            Err(_) => {}
        }
    }
    out.span_ms = start.elapsed().as_millis();
    out
}

/// Drains until the stream has been quiet for `QUIET`, which is what it takes
/// for the classifier to have left `Working` on its own.
fn drain_until_quiet(rx: &std::sync::mpsc::Receiver<PtyEvent>) -> Drained {
    let start = Instant::now();
    let mut last = Instant::now();
    let mut out = Drained { bytes: 0, first_ms: None, last_ms: None, span_ms: 0 };
    while start.elapsed() < SETTLE_CAP {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(PtyEvent::Data { chunk, .. }) => {
                let at = start.elapsed().as_millis();
                out.bytes += chunk.len();
                out.first_ms.get_or_insert(at);
                out.last_ms = Some(at);
                last = Instant::now();
            }
            Ok(PtyEvent::Exit { code, .. }) => {
                println!("the attach ended early with {code:?}");
                break;
            }
            Err(_) => {}
        }
        if last.elapsed() >= QUIET {
            break;
        }
    }
    out.span_ms = start.elapsed().as_millis();
    out
}

fn last_line(mgr: &PtyManager, id: &str) -> String {
    mgr.liveness(id).map(|l| l.last_line).unwrap_or_default()
}
