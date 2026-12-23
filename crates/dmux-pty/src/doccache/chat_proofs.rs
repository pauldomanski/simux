use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::{doc_command, open};
use crate::transport::needs_ssh;
use crate::{resolve_program, run_capture, single_quoted, ssh_bin, stderr_line};

/// The far side's program (its header names what it prints).
pub const CHAT_PROOFS_PY: &str = include_str!("chat_proofs.py");

/// The most days of heard lines one read asks for, and the most records of each kind it returns.
pub const CHAT_PROOFS_DAYS_MOST: u32 = 90;
pub const CHAT_PROOFS_MOST: u32 = 5000;

const CHAT_PROOFS_TIMEOUT: Duration = Duration::from_secs(12);

/// One send record as the chat compares it: the server's stamp from its file name, the exact text, its origin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatSendProof {
    pub at: Option<i64>,
    pub text: String,
    pub origin: Option<String>,
}


#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatHeardProof {
    pub at: i64,
    pub words: String,
    pub channel: String,
}

/// The answer of one read. `since` is null when the host keeps no heard ledger or the ledger never heard this lane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteChatProofs {
    TransportMissing,
    Unavailable { detail: String },
    /// `since` is null when the host keeps no heard ledger: then the records cannot judge any row.
    Proofs { since: Option<i64>, sends: Vec<ChatSendProof>, heard: Vec<ChatHeardProof> },
}

#[derive(Deserialize)]
struct RawProofs {
    kind: String,
    since: Option<i64>,
    #[serde(default)]
    sends: Vec<ChatSendProof>,
    #[serde(default)]
    heard: Vec<ChatHeardProof>,
}

/// A lane name this read will pass to the far side: 1 to 64 of [A-Za-z0-9._-], never a dot first.
fn is_lane_word(lane: &str) -> bool {
    (1..=64).contains(&lane.len())
        && !lane.starts_with('.')
        && lane.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

/// The remote command: the program, then its three words.
fn chat_proofs_script(lane: &str, days: u32, most: u32) -> String {
    format!(
        "python3 -c {py} {lane} {days} {most} 2>/dev/null || echo 'DMUX-ERR the records could not be read on this host'",
        py = single_quoted(CHAT_PROOFS_PY),
        lane = single_quoted(lane),
    )
}

/// The one line the program printed, read whole, or why not.
fn parse_proofs(stdout: &str) -> RemoteChatProofs {
    let body = stdout.trim();
    if let Some(detail) = body.strip_prefix("DMUX-ERR ") {
        return RemoteChatProofs::Unavailable { detail: detail.trim().into() };
    }
    match serde_json::from_str::<RawProofs>(body) {
        Ok(raw) if raw.kind == "proofs" => RemoteChatProofs::Proofs { since: raw.since, sends: raw.sends, heard: raw.heard },
        _ => RemoteChatProofs::Unavailable { detail: "the host answered without the lane's records".into() },
    }
}

/// Read one lane's records through the held document connection.
pub fn chat_proofs(root: Option<&Path>, host: &str, lane: &str, days: u32, most: u32) -> RemoteChatProofs {
    crate::wire_gate::for_lane(host, lane, || chat_proofs_with(&ssh_bin(), root, host, lane, days, most))
}

pub fn chat_proofs_with(program: &str, root: Option<&Path>, host: &str, lane: &str, days: u32, most: u32) -> RemoteChatProofs {
    if !is_lane_word(lane) {
        return RemoteChatProofs::Unavailable { detail: "that is not a lane name this read will ask for".into() };
    }
    if days == 0 || days > CHAT_PROOFS_DAYS_MOST || most == 0 || most > CHAT_PROOFS_MOST {
        return RemoteChatProofs::Unavailable {
            detail: format!("a records read asks for 1 to {CHAT_PROOFS_DAYS_MOST} days and 1 to {CHAT_PROOFS_MOST} records"),
        };
    }
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteChatProofs::TransportMissing;
    }
    let cache = open(root);
    let args = match doc_command(program, cache.as_ref(), host, chat_proofs_script(lane, days, most)) {
        Ok(args) => args,
        Err(detail) => return RemoteChatProofs::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|word| word.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, CHAT_PROOFS_TIMEOUT)) {
        Ok(out) => out,
        Err(detail) => return RemoteChatProofs::Unavailable { detail },
    };
    if !out.ok && !out.stdout.trim_start().starts_with("DMUX-") {
        return RemoteChatProofs::Unavailable { detail: stderr_line(&out.stderr, "the host did not answer") };
    }
    parse_proofs(&out.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Self {
            let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let path = std::env::temp_dir().join(format!("dmux-proofs-{}-{name}-{nanos}", std::process::id()));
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

    /// The far side's program, run under a home of the test's own.
    fn run(home: &Path, lane: &str, ledger: Option<&Path>) -> RemoteChatProofs {
        let mut command = Command::new("python3");
        command.env_remove("SIMUX_CHAT_EVIDENCE_FILE");
        if let Some(path) = ledger {
            command.env("SIMUX_CHAT_EVIDENCE_FILE", path);
        }
        let out = command
            /* Days enough to reach the fixed stamps below from any clock. */
            .args(["-c", CHAT_PROOFS_PY, lane, "100000", "100"])
            .env("HOME", home)
            .output()
            .expect("python3 runs");
        parse_proofs(&String::from_utf8_lossy(&out.stdout))
    }

    #[test]
    fn a_lane_word_is_narrow() {
        assert!(is_lane_word("pipit"));
        assert!(is_lane_word("ops-review"));
        assert!(!is_lane_word(""));
        assert!(!is_lane_word("../answers"));
        assert!(!is_lane_word("a b"));
        assert!(!is_lane_word(".hidden"));
        assert!(matches!(chat_proofs_with("ssh", None, "local", "x/y", 30, 100), RemoteChatProofs::Unavailable { .. }));
        assert!(matches!(chat_proofs_with("ssh", None, "local", "dmux", 0, 100), RemoteChatProofs::Unavailable { .. }));
    }

    #[test]
    fn the_program_answers_the_lanes_sends_and_its_heard_lines_tagged_operator() {
        let home = Dir::new("both");
        let sends = home.0.join(".dmux/state/dmux-sends/pipit");
        fs::create_dir_all(&sends).unwrap();
        fs::write(
            sends.join("20261023T103104Z-composer-1-1.json"),
            r#"{"lane":"pipit","id":"composer-1-1","text":"Make the cut tighter.","at_ms":1}"#,
        ).unwrap();
        fs::write(sends.join("notes.txt"), "not a record").unwrap();
        let ledger = home.0.join("evidence.ndjson");
        let lines = [
            "[]".to_string(),
            r#"{"at":"2026-10-23T10:31:05Z","lane":"pipit","channel":"pane","words":"Make the cut tighter.","source":"operator"}"#.to_string(),
            r#"{"at": "2026-10-23T10:40:00Z", "lane": "pipit", "channel": "pane", "words": "Timed duty.", "source": "harness"}"#.to_string(),
            r#"{"at": "2026-10-23T10:50:00Z", "lane": "dmux", "channel": "pane", "words": "Another lane.", "source": "operator"}"#.to_string(),
        ];
        fs::write(&ledger, lines.join("\n") + "\n").unwrap();
        let unconfigured = run(&home.0, "pipit", None);
        assert!(matches!(unconfigured, RemoteChatProofs::Proofs { since: None, ref sends, ref heard }
            if sends.len() == 1 && heard.is_empty()));
        let RemoteChatProofs::Proofs { since, sends, heard } = run(&home.0, "pipit", Some(&ledger)) else { panic!("no proofs") };
        assert!(since.is_some());
        assert_eq!(sends.len(), 1);
        assert_eq!(sends[0].text, "Make the cut tighter.");
        assert_eq!(sends[0].at, Some(1_792_751_464_000), "the file name's server stamp, never at_ms");
        assert_eq!(heard.len(), 1, "only this lane's lines tagged operator");
        assert_eq!(heard[0].words, "Make the cut tighter.");
    }

    #[test]
    fn no_ledger_means_nothing_can_judge_a_row() {
        let home = Dir::new("none");
        let RemoteChatProofs::Proofs { since, sends, heard } = run(&home.0, "pipit", None) else { panic!("no proofs") };
        assert_eq!(since, None);
        assert!(sends.is_empty() && heard.is_empty());
    }

    #[test]
    fn a_lane_the_hook_never_heard_cannot_be_judged() {
        let home = Dir::new("other");
        let ledger = home.0.join("evidence.ndjson");
        fs::write(
            &ledger,
            r#"{"at": "2026-10-23T10:50:00Z", "lane": "dmux", "channel": "pane", "words": "Another lane.", "source": "operator"}"#.to_string() + "\n",
        ).unwrap();
        let RemoteChatProofs::Proofs { since, heard, .. } = run(&home.0, "pipit", Some(&ledger)) else { panic!("no proofs") };
        assert_eq!(since, None, "no line of this lane: the records cannot judge its rows");
        assert!(heard.is_empty());
    }

    #[test]
    fn an_error_line_and_a_stray_answer_are_unavailable() {
        assert!(matches!(parse_proofs("DMUX-ERR no python here\n"), RemoteChatProofs::Unavailable { .. }));
        assert!(matches!(parse_proofs("{\"kind\":\"tail\"}"), RemoteChatProofs::Unavailable { .. }));
        assert!(matches!(parse_proofs(""), RemoteChatProofs::Unavailable { .. }));
    }
}
