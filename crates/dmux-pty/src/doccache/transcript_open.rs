


use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use super::{doc_command, guard_transcript_path, open, parse_his_turns, RemoteHisTurns, HIS_TURNS_PATHS_MOST};
use crate::transport::needs_ssh;
use crate::{remote_path, resolve_program, run_capture, ssh_bin, stderr_line, unquotable};

/// The far side's program (its header names what it prints).
pub const TRANSCRIPT_OPEN_PY: &str = include_str!("transcript_open.py");

/// The live transcript's last bytes the reply carries: what a chat's first read takes (lib/laneChatFollow
/// `FIRST_READ_BYTES`).
pub const OPEN_TAIL_BYTES: u32 = 64 * 1024;

/// THE WHOLE REPLY, AT MOST, AS THE FAR SIDE PRINTS IT (the silk brief, S3 change a: "capped at 128 KiB serialized").
/// His link carries about 0.6 MB a second (the prototype harness's `?link=his`), so a full reply costs about 220 ms of
/// bytes beside its round trip; the program sends his newest turn's bytes only into the room the tail leaves.
pub const OPEN_REPLY_MOST: usize = 128 * 1024;

/// The walk inside the open walks at most this much, so a lane whose last words lie far back answers the open quickly
/// with where it stopped, and the chat's own walks go on from there (each up to [`super::HIS_TURNS_BYTES_MOST`]).
/// Measured on this server, 19 Oct 2026: about 350 MB a second warm, so about 90 ms.
pub const OPEN_WALK_BYTES: u64 = 32 << 20;

/// The most of his turns a chat draws at first that the open may be told: the drawn cap (lib/laneChat
/// `DRAWN_TURNS_CAP`).
pub const OPEN_SHOW_MOST: u32 = 50;

/// The far side's walk gives up after six seconds of its own; this is the ssh's limit, as the walk's.
const OPEN_TIMEOUT: Duration = Duration::from_secs(15);

/// One range of his newest turn, padded as the chat's range read pads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRange {
    /// Which transcript holds it, as the walk's `files` count them.
    pub file: u32,
    pub from: u64,
    pub to: u64,
    /// Exactly `to - from` bytes, base64 encoded.
    pub base64: String,
}

/// The answer of one open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteTranscriptOpen {
    TransportMissing,
    Unavailable { detail: String },
    Open {
        /// The tail's first byte in the live transcript, and the file's size when it was read (the tail ends there).
        offset: u64,
        size: u64,
        /// The tail's bytes, padded, at most [`OPEN_TAIL_BYTES`], base64 encoded.
        base64: String,
        /// His turns among the tail's whole lines, by the walk program's own rule.
        held: u32,
        /// The walk below the tail's first whole line, read as [`super::transcript_his_turns`] reads its answer; none
        /// when the tail held as many of his turns as the chat draws, or the walk could not answer.
        walk: Option<RemoteHisTurns>,
        /// His newest turn's bytes, at most two ranges, only when the tail holds none of his turns.
        ranges: Vec<OpenRange>,
    },
}

/// The remote half: the seat home's guard, python3's presence, then the one program, handed the pad step and the walk
/// program as its first two words. Every path is its own quoted word; the program proves the live one resolves inside
/// the seat home's projects tree before it reads it, and the walk proves every other.
fn transcript_open_script(home: &str, paths: &[String], show: u32) -> String {
    let quoted_home = remote_path(home);
    let quoted: Vec<String> = paths.iter().map(|path| remote_path(path)).collect();
    format!(
        "home={quoted_home}; \
         if [ ! -d \"$home/projects\" ]; then echo 'DMUX-ERR that seat home has no projects directory'; exit 0; fi; \
         if ! command -v python3 >/dev/null 2>&1; then echo 'DMUX-ERR this host has no python3 to open the chat'; exit 0; fi; \
         python3 -c {py} {pad} {walk} \"$home\" {tail} {show} {cap} {bytes} {paths} 2>/dev/null || echo 'DMUX-ERR the chat open stopped'",
        py = crate::single_quoted(TRANSCRIPT_OPEN_PY),
        pad = crate::single_quoted(super::TRANSCRIPT_PAD_PY),
        walk = crate::single_quoted(super::TRANSCRIPT_HIS_TURNS_PY),
        tail = OPEN_TAIL_BYTES,
        cap = OPEN_REPLY_MOST,
        bytes = OPEN_WALK_BYTES,
        paths = quoted.join(" "),
    )
}

fn is_base64(text: &str) -> bool {
    text.len() % 4 == 0 && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
}

/// How many bytes a base64 text of this shape decodes to.
fn decoded_len(text: &str) -> usize {
    let pad = text.bytes().rev().take_while(|&b| b == b'=').count();
    text.len() / 4 * 3 - pad.min(2)
}

/// Read the program's reply strictly: its head, the tail, the walk's own lines (read by the walk's own reader), at most
/// two ranges in a transcript the walk names, and its end line. Anything else is unreadable, and a reply over the cap or
/// with no end line is refused whole.
fn parse_open(stdout: &str, show: u32, home: &str, paths: &[String]) -> RemoteTranscriptOpen {
    let unreadable = |what: &str| RemoteTranscriptOpen::Unavailable { detail: format!("the host answered {what}") };
    if stdout.len() > OPEN_REPLY_MOST + 1 {
        return unreadable("with a chat larger than an open may be");
    }
    let body = stdout.trim();
    let mut lines = body.lines();
    let head = lines.next().unwrap_or_default();
    if let Some(detail) = head.strip_prefix("DMUX-ERR ") {
        return RemoteTranscriptOpen::Unavailable { detail: detail.trim().into() };
    }
    let words: Vec<&str> = head.split_whitespace().collect();
    let number = |i: usize| words.get(i).and_then(|word| word.parse::<u64>().ok());
    let (Some(offset), Some(size), Some(held)) = (number(1), number(2), number(3)) else {
        return unreadable("without the chat");
    };
    if words.len() != 4 || words[0] != "DMUX-OPEN" || offset > size || held > u64::from(u32::MAX) {
        return unreadable("without the chat");
    }
    let base64 = lines.next().unwrap_or_default().trim();
    if !is_base64(base64) || decoded_len(base64) as u64 != size - offset || decoded_len(base64) > OPEN_TAIL_BYTES as usize {
        return unreadable("with a transcript range that cannot be");
    }
    let rest: Vec<&str> = lines.collect();
    let mut at = 0;
    let mut walk = None;
    if rest.first().is_some_and(|line| *line == "DMUX-TURNS" || line.starts_with("DMUX-TURNS ")) {
        let Some(end) = rest.iter().position(|line| line.starts_with("DMUX-TURNS-END ")) else {
            return unreadable("with a walk that did not finish");
        };
        let want = (show.saturating_sub(held as u32)).max(1).saturating_add(5).min(super::HIS_TURNS_MOST);
        let read = parse_his_turns(&rest[..=end].join("\n"), want, home, paths);
        if !matches!(read, RemoteHisTurns::Turns { .. }) {
            return unreadable("with a walk that cannot be");
        }
        walk = Some(read);
        at = end + 1;
    }
    let mut ranges: Vec<OpenRange> = Vec::new();
    for line in &rest[at..] {
        if *line == "DMUX-OPEN-END" {
            if !ranges.is_empty() && (walk.is_none() || held != 0) {
                return unreadable("with ranges it had no turn for");
            }
            return RemoteTranscriptOpen::Open { offset, size, base64: base64.to_string(), held: held as u32, walk, ranges };
        }
        let w: Vec<&str> = line.split_whitespace().collect();
        let n = |i: usize| w.get(i).and_then(|word| word.parse::<u64>().ok());
        let (Some(file), Some(from), Some(to)) = (n(1), n(2), n(3)) else { return unreadable("with an unreadable range") };
        let files = match &walk {
            Some(RemoteHisTurns::Turns { files, .. }) => files.len() as u64,
            _ => 0,
        };
        let text = w.get(4).copied().unwrap_or_default();
        if w.len() != 5 || w[0] != "R" || file >= files || from >= to || ranges.len() >= 2
            || !is_base64(text) || decoded_len(text) as u64 != to - from
        {
            return unreadable("with a range that cannot be");
        }
        ranges.push(OpenRange { file: file as u32, from, to, base64: text.to_string() });
    }
    unreadable("with a chat that did not finish")
}

/// The one trip for a lane's chat, through the held document connection: the last [`OPEN_TAIL_BYTES`] of `paths[0]`,
/// the walk for his turns below them (the live transcript, then the earlier sessions handed, then the lane's folder),
/// and his newest turn's bytes, in one reply. `show` is how many of his turns the chat draws, so the far side walks
/// only when the tail holds fewer.
pub fn transcript_open(root: Option<&Path>, host: &str, home: &str, paths: &[String], show: u32) -> RemoteTranscriptOpen {
    crate::wire_gate::as_his_act(|| transcript_open_with(&ssh_bin(), root, host, home, paths, show))
}

pub fn transcript_open_with(
    program: &str,
    root: Option<&Path>,
    host: &str,
    home: &str,
    paths: &[String],
    show: u32,
) -> RemoteTranscriptOpen {
    if show == 0 || show > OPEN_SHOW_MOST {
        return RemoteTranscriptOpen::Unavailable { detail: format!("an open draws between 1 and {OPEN_SHOW_MOST} of his turns") };
    }
    if paths.is_empty() || paths.len() > HIS_TURNS_PATHS_MOST {
        return RemoteTranscriptOpen::Unavailable {
            detail: format!("an open reads between 1 and {HIS_TURNS_PATHS_MOST} session transcripts"),
        };
    }
    if let Some(detail) = unquotable(home, "a seat home") {
        return RemoteTranscriptOpen::Unavailable { detail };
    }
    /* The open reads its first path's tail as the live transcript, and a live session is never kept compressed. */
    if paths[0].ends_with(super::KEPT_SUFFIX) {
        return RemoteTranscriptOpen::Unavailable { detail: "a live transcript is never kept compressed".into() };
    }
    for path in paths {
        if let Some(detail) = unquotable(path, "a transcript path") {
            return RemoteTranscriptOpen::Unavailable { detail };
        }
        if let Err(detail) = guard_transcript_path(home, path) {
            return RemoteTranscriptOpen::Unavailable { detail };
        }
    }
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteTranscriptOpen::TransportMissing;
    }
    let cache = open(root);
    let script = transcript_open_script(home, paths, show);
    let args = match doc_command(program, cache.as_ref(), host, script) {
        Ok(args) => args,
        Err(detail) => return RemoteTranscriptOpen::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|word| word.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, OPEN_TIMEOUT)) {
        Ok(out) => out,
        Err(detail) => return RemoteTranscriptOpen::Unavailable { detail },
    };
    if !out.ok && !out.stdout.trim_start().starts_with("DMUX-") {
        return RemoteTranscriptOpen::Unavailable { detail: stderr_line(&out.stderr, "the host did not answer") };
    }
    parse_open(&out.stdout, show, home, paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    const LIVE_SID: &str = "6f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f";
    const PREV_SID: &str = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Self {
            let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let path = std::env::temp_dir().join(format!("dmux-open-{}-{name}-{nanos}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Dir(path)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn session(seat: &Path, sid: &str, rows: &[String]) -> String {
        let dir = seat.join("projects").join("-srv-orchard");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{sid}.jsonl"));
        let mut text = "{\"type\":\"agent-name\",\"agentName\":\"orchard\"}\n".to_string();
        for row in rows {
            text.push_str(row);
            text.push('\n');
        }
        fs::write(&path, text).unwrap();
        path.display().to_string()
    }

    fn typed(words: &str) -> String {
        format!(r#"{{"type":"user","promptSource":"typed","origin":{{"kind":"human"}},"message":{{"role":"user","content":"{words}"}}}}"#)
    }

    fn answer(words: &str) -> Vec<String> {
        vec![
            format!(r#"{{"type":"assistant","message":{{"model":"claude-opus-5-5","role":"assistant","stop_reason":"end_turn","content":[{{"type":"text","text":"{words}"}}]}}}}"#),
            r#"{"type":"system","subtype":"turn_duration","durationMs":1000}"#.to_string(),
        ]
    }

    fn steps(count: usize, pad: usize) -> Vec<String> {
        (0..count)
            .flat_map(|i| {
                vec![
                    format!(r#"{{"type":"assistant","message":{{"model":"claude-opus-5-5","role":"assistant","stop_reason":"tool_use","content":[{{"type":"tool_use","id":"toolu_{i}","name":"Bash","input":{{"command":"ls"}}}}]}}}}"#),
                    format!(r#"{{"type":"user","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"toolu_{i}","content":"{}"}}]}}}}"#, "r".repeat(pad)),
                ]
            })
            .collect()
    }

    fn event() -> String {
        r#"{"type":"user","origin":{"kind":"system"},"message":{"role":"user","content":"<task-notification><summary>A watch fired</summary></task-notification>"}}"#.to_string()
    }

    fn decode(text: &str) -> Vec<u8> {
        let table = |c: u8| -> u32 {
            match c {
                b'A'..=b'Z' => (c - b'A') as u32,
                b'a'..=b'z' => (c - b'a' + 26) as u32,
                b'0'..=b'9' => (c - b'0' + 52) as u32,
                b'+' => 62,
                b'/' => 63,
                _ => 0,
            }
        };
        let mut out = Vec::new();
        for chunk in text.as_bytes().chunks(4) {
            let n = chunk.iter().fold(0u32, |acc, &c| (acc << 6) | table(c));
            let pads = chunk.iter().filter(|&&c| c == b'=').count();
            let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
            out.extend_from_slice(&bytes[..3 - pads]);
        }
        out
    }

    fn open_local(seat: &Path, paths: &[String], show: u32) -> RemoteTranscriptOpen {
        transcript_open_with("/nonexistent/ssh", None, "local", &seat.display().to_string(), paths, show)
    }

    /* A turn of his that runs on into the tail: the reply carries the tail, the walk that names the turn, and his row
     * alone (the tail holds the lane's answer), in one reply under the cap. */
    #[test]
    fn a_first_visit_is_one_reply_with_his_newest_row_when_his_turn_runs_into_the_tail() {
        let dir = Dir::new("joined");
        let seat = dir.0.join("seat");
        let live = session(&seat, LIVE_SID, &[
            vec![typed("His earlier words.")], answer("Earlier answer."),
            vec![typed("His newest words.")], steps(90, 4000), answer("The newest answer."),
        ].concat());
        let out = open_local(&seat, &[live.clone()], 5);
        let RemoteTranscriptOpen::Open { offset, size, base64, held, walk, ranges } = out else { panic!("the open on This Mac: {out:?}") };
        let bytes = fs::read(&live).unwrap();
        assert_eq!(size as usize, bytes.len());
        assert_eq!(offset, size - u64::from(OPEN_TAIL_BYTES));
        assert_eq!(held, 0, "the last 64 KB hold none of his turns");
        assert!(String::from_utf8(decode(&base64)).unwrap().contains("The newest answer."));
        let Some(RemoteHisTurns::Turns { turns, .. }) = walk else { panic!("no walk") };
        assert_eq!(turns.len(), 2);
        let row = &bytes[turns[0].start as usize..turns[0].row_end as usize];
        assert!(String::from_utf8_lossy(row).contains("His newest words."));
        assert_eq!(ranges.len(), 1, "his row alone");
        assert_eq!((ranges[0].from, ranges[0].to), (turns[0].start, turns[0].row_end));
        assert_eq!(decode(&ranges[0].base64), row);
    }

    /* A turn of his that ended before the tail (the lane worked on its own after it): his row and the end of the turn,
     * where the lane's answer is, inside the cap. */
    #[test]
    fn a_turn_that_ended_before_the_tail_sends_his_row_and_the_turns_end() {
        let dir = Dir::new("ended");
        let seat = dir.0.join("seat");
        let live = session(&seat, LIVE_SID, &[
            vec![typed("His newest words.")], steps(10, 4000), answer("The answer to him."),
            vec![event()], steps(30, 4000), answer("A run of the lane's own."),
        ].concat());
        let out = open_local(&seat, &[live.clone()], 5);
        let RemoteTranscriptOpen::Open { held, walk, ranges, .. } = out else { panic!("{out:?}") };
        assert_eq!(held, 0);
        let Some(RemoteHisTurns::Turns { turns, .. }) = walk else { panic!("no walk") };
        let bytes = fs::read(&live).unwrap();
        assert_eq!(ranges.len(), 2, "{ranges:?}");
        assert_eq!((ranges[0].from, ranges[0].to), (turns[0].start, turns[0].row_end));
        assert_eq!(ranges[1].to, turns[0].end);
        let end = String::from_utf8(decode(&ranges[1].base64)).unwrap();
        assert!(end.contains("The answer to him.") && !end.contains("task-notification"), "{end}");
        assert_eq!(decode(&ranges[1].base64), &bytes[ranges[1].from as usize..ranges[1].to as usize]);
    }

    /* The whole reply never passes the cap, and a tail that holds as many of his turns as the chat draws walks nothing. */
    #[test]
    fn the_reply_stays_under_its_cap_and_walks_only_when_the_tail_holds_too_few() {
        let dir = Dir::new("cap");
        let seat = dir.0.join("seat");
        let rows: Vec<String> = (0..7).flat_map(|i| [vec![typed(&format!("Turn {i}."))], answer("Ok.")].concat()).collect();
        let live = session(&seat, LIVE_SID, &rows);
        let script = transcript_open_script(&seat.display().to_string(), &[live.clone()], 5);
        let out = run_capture("bash", &["-c", &script], OPEN_TIMEOUT).unwrap();
        assert!(out.stdout.len() <= OPEN_REPLY_MOST, "{}", out.stdout.len());
        let RemoteTranscriptOpen::Open { held, walk, ranges, offset, .. } = parse_open(&out.stdout, 5, &seat.display().to_string(), &[live.clone()]) else {
            panic!("{}", out.stdout)
        };
        assert_eq!((held, offset), (7, 0));
        assert!(walk.is_none() && ranges.is_empty());
        let big = session(&seat, PREV_SID, &[vec![typed("His words.")], steps(10, 4000), answer("Answer."), vec![event()], steps(40, 9000), answer("Own.")].concat());
        let script = transcript_open_script(&seat.display().to_string(), &[big], 5);
        let out = run_capture("bash", &["-c", &script], OPEN_TIMEOUT).unwrap();
        assert!(out.stdout.len() <= OPEN_REPLY_MOST, "{}", out.stdout.len());
        assert!(out.stdout.trim_end().ends_with("DMUX-OPEN-END"));
    }

    /* OLD CHATS KEPT COMPRESSED (task 64, ask 6a15de): his newest turn in an earlier session kept compressed rides the one
     * trip as the opened bytes, at offsets into the opened transcript; a live transcript is never read as a kept one. */
    #[test]
    fn his_newest_turn_in_a_session_kept_compressed_rides_the_open() {
        let dir = Dir::new("kept");
        let seat = dir.0.join("seat");
        let prev = session(&seat, PREV_SID, &[vec![typed("His words before the handoff.")], answer("The answer before it.")].concat());
        let opened = fs::read(&prev).unwrap();
        let kept = format!("{}.gz", prev);
        let out = std::process::Command::new("gzip").arg("-c").arg(&prev).output().expect("gzip runs");
        assert!(out.status.success());
        fs::write(&kept, out.stdout).unwrap();
        fs::remove_file(&prev).unwrap();
        let live = session(&seat, LIVE_SID, &[steps(3, 100), answer("A run of the lane's own.")].concat());
        let out = open_local(&seat, &[live.clone()], 5);
        let RemoteTranscriptOpen::Open { held, walk, ranges, .. } = out else { panic!("{out:?}") };
        assert_eq!(held, 0);
        let Some(RemoteHisTurns::Turns { turns, files, .. }) = walk else { panic!("no walk") };
        assert_eq!(files, vec![live.clone(), kept.clone()]);
        assert_eq!((turns[0].file, turns[0].end), (1, opened.len() as u64));
        assert_eq!(ranges.len(), 1, "{ranges:?}");
        assert_eq!((ranges[0].file, ranges[0].from, ranges[0].to), (1, turns[0].start, turns[0].end));
        assert_eq!(decode(&ranges[0].base64), &opened[turns[0].start as usize..turns[0].end as usize]);
        let refused = open_local(&seat, &[kept.clone()], 5);
        assert_eq!(refused, RemoteTranscriptOpen::Unavailable { detail: "a live transcript is never kept compressed".into() });
    }

    /* The reader refuses what cannot be: a range with no walk, a range of the wrong length, a reply that never ends. */
    #[test]
    fn a_reply_is_read_strictly() {
        let home = "/srv/seat";
        let live = format!("{home}/projects/-srv-orchard/{LIVE_SID}.jsonl");
        let paths = vec![live];
        let tail = "eyJhIjoxfQo="; // {"a":1}\n
        let ok = format!("DMUX-OPEN 0 8 0\n{tail}\nDMUX-OPEN-END\n");
        assert!(matches!(parse_open(&ok, 5, home, &paths), RemoteTranscriptOpen::Open { walk: None, .. }));
        let no_end = format!("DMUX-OPEN 0 8 0\n{tail}\n");
        assert!(matches!(parse_open(&no_end, 5, home, &paths), RemoteTranscriptOpen::Unavailable { .. }));
        let wrong_size = format!("DMUX-OPEN 0 9 0\n{tail}\nDMUX-OPEN-END\n");
        assert!(matches!(parse_open(&wrong_size, 5, home, &paths), RemoteTranscriptOpen::Unavailable { .. }));
        let orphan = format!("DMUX-OPEN 0 8 0\n{tail}\nR 0 0 8 {tail}\nDMUX-OPEN-END\n");
        assert!(matches!(parse_open(&orphan, 5, home, &paths), RemoteTranscriptOpen::Unavailable { .. }));
        let walked = format!(
            "DMUX-OPEN 0 8 0\n{tail}\nDMUX-TURNS orchard\nT 0 0 4 8 1 -\nDMUX-TURNS-END 0 1 8\nR 0 0 8 {tail}\nDMUX-OPEN-END\n"
        );
        let RemoteTranscriptOpen::Open { ranges, walk: Some(RemoteHisTurns::Turns { turns, .. }), .. } = parse_open(&walked, 5, home, &paths) else {
            panic!("a walked reply did not read")
        };
        assert_eq!((turns.len(), ranges.len()), (1, 1));
        let short = format!(
            "DMUX-OPEN 0 8 0\n{tail}\nDMUX-TURNS orchard\nT 0 0 4 8 1 -\nDMUX-TURNS-END 0 1 8\nR 0 0 9 {tail}\nDMUX-OPEN-END\n"
        );
        assert!(matches!(parse_open(&short, 5, home, &paths), RemoteTranscriptOpen::Unavailable { .. }));
        let err = "DMUX-ERR this host has no python3 to open the chat\n";
        assert_eq!(parse_open(err, 5, home, &paths), RemoteTranscriptOpen::Unavailable { detail: "this host has no python3 to open the chat".into() });
    }

    /* The open refuses before transport what the walk refuses: a path outside the seat home, too many paths, a show of 0. */
    #[test]
    fn an_open_refuses_what_the_walk_refuses_before_any_transport() {
        let paths = vec!["/srv/elsewhere/x.jsonl".to_string()];
        assert!(matches!(open_local(Path::new("/srv/seat"), &paths, 5), RemoteTranscriptOpen::Unavailable { .. }));
        let live = format!("/srv/seat/projects/-srv-orchard/{LIVE_SID}.jsonl");
        assert!(matches!(open_local(Path::new("/srv/seat"), &[live.clone()], 0), RemoteTranscriptOpen::Unavailable { .. }));
        let many = vec![live; HIS_TURNS_PATHS_MOST + 1];
        assert!(matches!(open_local(Path::new("/srv/seat"), &many, 5), RemoteTranscriptOpen::Unavailable { .. }));
    }
}
