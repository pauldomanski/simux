use std::io::Write;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use dmux_pty::{SeatTurnEnd, SeatTurnEvent, SeatTurnManager, SeatTurnSpec};

/// The default question. Short on purpose, and shaped to exercise the three
/// treatments the donor's thread draws: a thinking pass, prose, and a fenced
/// code block. It also forbids tools, because a tool call would turn a cheap
/// turn into an open-ended one.
const DEFAULT_PROMPT: &str = "In two short sentences, say what a status bar is for in a terminal app. \
Then show one shell command that lists tmux sessions, in a fenced code block. \
Use no tools and read no files.";

/// The default system context. A real send assembles this from the project's
/// own sources; the flow test proves the assembled string against the real
/// assembler. Pass --system-file to record with an assembled one.
const DEFAULT_SYSTEM: &str = "You are answering inside DMUX, a terminal workspace. \
Answer briefly and plainly.";

struct Args {
    out: String,
    seat: String,
    host: String,
    cwd: String,
    model: String,
    effort: String,
    prompt: String,
    system: String,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        out: "design-sync/chatflow/live.ndjson".to_string(),
        seat: String::new(),
        host: String::new(),
        cwd: std::env::var("HOME").unwrap_or_else(|_| "/tmp".to_string()),
        model: "haiku".to_string(),
        effort: String::new(),
        prompt: DEFAULT_PROMPT.to_string(),
        system: DEFAULT_SYSTEM.to_string(),
    };
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < argv.len() {
        let take = |i: &mut usize| -> Result<String, String> {
            *i += 1;
            argv.get(*i).cloned().ok_or_else(|| format!("{} wants a value", argv[*i - 1]))
        };
        match argv[i].as_str() {
            "--out" => args.out = take(&mut i)?,
            "--seat" => args.seat = take(&mut i)?,
            "--host" => args.host = take(&mut i)?,
            "--cwd" => args.cwd = take(&mut i)?,
            "--model" => args.model = take(&mut i)?,
            "--effort" => args.effort = take(&mut i)?,
            "--prompt" => args.prompt = take(&mut i)?,
            "--prompt-file" => {
                let p = take(&mut i)?;
                args.prompt = std::fs::read_to_string(&p).map_err(|e| format!("{p}: {e}"))?;
            }
            "--system-file" => {
                let p = take(&mut i)?;
                args.system = std::fs::read_to_string(&p).map_err(|e| format!("{p}: {e}"))?;
            }
            other => return Err(format!("unknown argument {other}")),
        }
        i += 1;
    }
    Ok(args)
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("seat-turn-live: {e}");
            std::process::exit(2);
        }
    };

    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let run = format!("run_live{stamp}");
    let spec = SeatTurnSpec {
        run: run.clone(),
        host: args.host.clone(),
        seat: args.seat.clone(),
        cwd: args.cwd.clone(),
        model: args.model.clone(),
        effort: args.effort.clone(),
        resume: String::new(),
        require_resume: false,
        task_tool: None,
        system: args.system.clone(),
        prompt: args.prompt.clone(),
        /* This harness names a directory on the command line and nothing else,
         * so it carries no project name and no lane: the workspace ladder's
         * lower rungs are the app's to supply, and a bench that invented them
         * would be proving a shape no surface sends. */
        project: String::new(),
        lane: String::new(),
    };

    let (manager, rx) = SeatTurnManager::new();
    let started = Instant::now();
    if let Err(e) = manager.start(spec) {
        eprintln!("seat-turn-live: the core refused the turn: {e}");
        std::process::exit(1);
    }

    if let Some(dir) = std::path::Path::new(&args.out).parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let mut sink = match std::fs::File::create(&args.out) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("seat-turn-live: cannot write {}: {e}", args.out);
            std::process::exit(1);
        }
    };

    let mut seat = String::new();
    let mut home = String::new();
    let mut origin = String::new();
    let mut refused = String::new();
    let mut lines = 0usize;
    let mut first_line_ms: Option<u128> = None;
    let mut outcome: Option<SeatTurnEnd> = None;

    /* THE DRAIN IS THE WHOLE RECORDING, AND `End` IS WHAT ENDS IT.
     *
     * Not the channel closing. The manager holds a sender of its own for as
     * long as it is alive, so `rx` stays open after the reader thread has let
     * its clone go and a `for event in rx` here hangs forever on a turn that
     * finished cleanly. Measured on the first real capture: the turn answered
     * in 7.6s and exited 0, and this loop was still sitting on the channel
     * five minutes later with the recording complete and the manifest unwritten.
     * `End` is the manager's own last word about a run, so it is the honest
     * stopping point and it costs nothing to read it as one. */
    let mut ended = false;
    while let Ok(event) = rx.recv() {
        let at_ms = started.elapsed().as_millis();
        match &event {
            SeatTurnEvent::Seat { seat: s, home: h, origin: o, .. } => {
                seat = s.clone();
                home = h.clone();
                origin = o.clone();
            }
            SeatTurnEvent::Line { .. } => {
                lines += 1;
                if first_line_ms.is_none() {
                    first_line_ms = Some(at_ms);
                }
            }
            SeatTurnEvent::Refused { detail, .. } => refused = detail.clone(),
            /* The ladder's own event. The recording keeps every field below,
             * so a bench run against a real host shows which rung answered
             * without this arm having to summarise it. */
            SeatTurnEvent::Workspace { .. } => {}
            SeatTurnEvent::End { outcome: o, .. } => {
                outcome = Some(o.clone());
                ended = true;
            }
        }
        let row = serde_json::json!({ "atMs": at_ms, "event": event });
        if writeln!(sink, "{row}").is_err() {
            eprintln!("seat-turn-live: the recording could not be written");
            std::process::exit(1);
        }
        if ended {
            break;
        }
    }
    if !ended {
        eprintln!("seat-turn-live: the channel closed before the run said how it ended");
        std::process::exit(1);
    }
    let total_ms = started.elapsed().as_millis();
    let _ = sink.flush();

    let manifest = serde_json::json!({
        "recordedAtUnix": stamp,
        "run": run,
        "seat": seat,
        "home": home,
        "origin": origin,
        "refused": refused,
        "host": if args.host.is_empty() { "no machine selected".to_string() } else { args.host },
        "cwd": args.cwd,
        "model": args.model,
        "effort": args.effort,
        "prompt": args.prompt,
        "systemChars": args.system.len(),
        "lines": lines,
        "firstLineMs": first_line_ms,
        "totalMs": total_ms,
        "outcome": outcome,
        "transport": "the real ssh binary, the real argv, the real remote script",
    });
    let manifest_path = args.out.trim_end_matches(".ndjson").to_string() + "-manifest.json";
    if let Err(e) =
        std::fs::write(&manifest_path, format!("{}\n", serde_json::to_string_pretty(&manifest).unwrap()))
    {
        eprintln!("seat-turn-live: cannot write {manifest_path}: {e}");
        std::process::exit(1);
    }

    println!("seat={seat} origin={origin} lines={lines} totalMs={total_ms}");
    println!("wrote {} and {manifest_path}", args.out);
    match outcome {
        Some(SeatTurnEnd::Exited { code: 0 }) if lines > 0 => {}
        other => {
            eprintln!("seat-turn-live: that is not a clean answered turn: {other:?}");
            std::process::exit(1);
        }
    }
}
