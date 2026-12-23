//! Read Codex session files and translate their records into chat rows.

use std::path::{Component, Path};
use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{doc_command, open};
use crate::transport::needs_ssh;
use crate::{remote_path, resolve_program, run_capture, single_quoted, ssh_bin, stderr_line, unquotable};

/// The far side's program (its header names what it prints).
pub const CODEX_ROLLOUT_PY: &str = include_str!("codex_rollout.py");

pub const CODEX_REPLY_MOST: u32 = 256 * 1024;

const CODEX_READ_TIMEOUT: Duration = Duration::from_secs(15);

/// The most steps one call draws: a script that runs a loop of tools is one step's worth of news, not fifty.
const STEPS_MOST: usize = 8;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CodexAsk {
    pub lane: String,
    pub path: Option<String>,
    pub find: bool,
    pub from: Option<u64>,
    pub before: Option<u64>,
    pub opened: bool,
}

/// The answer of one read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteCodexRead {
    TransportMissing,
    Unavailable { detail: String },
    /// The lane has no Codex session on this host: nothing to read, which is not a fault.
    NoSession,
    #[serde(rename_all = "camelCase")]
    Rows {
        path: String,
        /// How it was found: `live`, `record`, `folder`, or `asked` when the caller named it.
        by: String,
        /// The first byte this read covers, and the byte after its last whole line.
        start: u64,
        next: u64,
        size: u64,
        /// The reply was full before the session's end: read on from `next`.
        more: bool,
        /// The session's first row of words is behind `next`.
        opened: bool,
        /// Claude shaped JSON lines, oldest first.
        rows: Vec<String>,
        /// The lane's other sessions by its own record, newest first, on a read that looked for its session.
        #[serde(skip_serializing_if = "Option::is_none")]
        earlier: Option<Vec<String>>,
    },
}

#[derive(Deserialize)]
struct ReplyHead {
    path: String,
    by: String,
    start: u64,
    next: u64,
    size: u64,
    more: bool,
    #[serde(default)]
    earlier: Option<Vec<String>>,
}

/// What one read knows of the session it walks, kept from line to line.
#[derive(Debug, Clone, Default)]
pub struct SessionMarks {
    /// The session's first row of words is behind this line.
    pub opened: bool,
    /// When the session began, by its own head, once that line has passed.
    began: Option<Value>,
    /// Marks a row's key with its session, so the rows of two sessions in one thread never share one.
    tag: String,
}

/// The tail of a session's file name: its id's last part, which no other session of a lane shares.
fn session_tag(path: &str) -> String {
    let stem = path.rsplit('/').next().unwrap_or(path).trim_end_matches(".jsonl");
    let at = stem.char_indices().rev().nth(11).map_or(0, |(at, _)| at);
    stem[at..].to_string()
}

/* ------------------------------------------------------------------------------------------------
 * ROLLOUT LINES INTO CHAT ROWS
 * --------------------------------------------------------------------------------------------- */

fn pattern(cell: &'static OnceLock<Regex>, text: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(text).expect("a fixed pattern compiles"))
}

/// Words the CLI puts in a user message that nobody typed: a block wrapped whole in one tag (the folder and sandbox
/// context, instructions, a shell command's record), the file of instructions, and the marks around a picture.
fn context_words(text: &str) -> bool {
    let words = text.trim();
    if words.starts_with("# AGENTS.md instructions") || words.starts_with("</image") {
        return true;
    }
    let Some(rest) = words.strip_prefix('<') else { return false };
    let name: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    if name.is_empty() {
        return false;
    }
    name == "image" || (words.ends_with('>') && words.rfind("</").is_some_and(|at| words[at + 2..].starts_with(&name)))
}

/// The text of a message's items of one type.
fn texts<'a>(payload: &'a Value, kind: &str) -> Vec<&'a str> {
    payload.get("content").and_then(Value::as_array).into_iter().flatten()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some(kind))
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .collect()
}

fn user_row(key: &str, stamp: &Value, words: &str) -> Value {
    json!({
        "type": "user", "uuid": key, "timestamp": stamp, "origin": { "kind": "human" },
        "message": { "role": "user", "content": [{ "type": "text", "text": words }] },
    })
}

fn assistant_row(key: &str, stamp: &Value, content: Vec<Value>, ended: bool) -> Value {
    let mut message = json!({ "role": "assistant", "content": content });
    if ended {
        message["stop_reason"] = json!("end_turn");
    }
    json!({ "type": "assistant", "uuid": key, "timestamp": stamp, "message": message })
}

/// A message of the lane or of the person. Anything else (the developer's instructions) is never a row. The first
/// words of a session carry `parentUuid: null`, as a Claude session's first row does, so a long seed at a session's
/// start reads as the machine's own opening line (lib/laneChat `estateStart`), never as his. They also carry when the
/// session began: a seed of any length comes within moments of that, which no typed message does.
fn message_row(payload: &Value, key: &str, stamp: &Value, marks: &mut SessionMarks) -> Option<Value> {
    match payload.get("role").and_then(Value::as_str)? {
        "assistant" => {
            let words = texts(payload, "output_text").join("\n");
            if words.trim().is_empty() {
                return None;
            }
            let ended = payload.get("phase").and_then(Value::as_str) == Some("final_answer");
            Some(assistant_row(key, stamp, vec![json!({ "type": "text", "text": words })], ended))
        }
        "user" => {
            let said: Vec<&str> = texts(payload, "input_text").into_iter().filter(|text| !context_words(text)).collect();
            let picture = payload.get("content").and_then(Value::as_array).into_iter().flatten()
                .any(|item| matches!(item.get("type").and_then(Value::as_str), Some("input_image" | "local_image")));
            let mut words = said.join("\n");
            if words.trim().is_empty() {
                if !picture {
                    return None;
                }
                words = "Sent a picture.".to_string();
            }
            let mut row = user_row(key, stamp, &words);
            if !marks.opened {
                marks.opened = true;
                row["parentUuid"] = Value::Null;
                if let Some(began) = &marks.began {
                    row["sessionBegan"] = began.clone();
                }
            }
            Some(row)
        }
        _ => None,
    }
}

/// Every file an apply_patch text names, once each, with whether it is new.
fn patch_files(text: &str) -> Vec<(bool, String)> {
    static HEADER: OnceLock<Regex> = OnceLock::new();
    let header = pattern(&HEADER, r#"(?m)\*\*\* (Add|Update|Delete) File: (.+?)(?:\\r|\\n|[\r\n"`]|$)"#);
    let mut files: Vec<(bool, String)> = Vec::new();
    for found in header.captures_iter(text) {
        let path = found[2].trim().to_string();
        if !path.is_empty() && !files.iter().any(|(_, held)| *held == path) {
            files.push((&found[1] == "Add", path));
        }
    }
    files
}

fn file_block(id: String, new: bool, path: &str) -> Value {
    json!({ "type": "tool_use", "id": id, "name": if new { "Write" } else { "Edit" }, "input": { "file_path": path } })
}

fn tool_block(id: String, name: &str, input: Value) -> Value {
    json!({ "type": "tool_use", "id": id, "name": name, "input": input })
}

/// A string literal of a script as its words: a double quoted one read as JSON reads it, any other as it stands.
fn literal_words(raw: &str) -> String {
    if raw.starts_with('"') {
        if let Ok(words) = serde_json::from_str::<String>(raw) {
            return words;
        }
    }
    raw[1..raw.len() - 1].to_string()
}

/// The value of `key` in the object a tool call opens with, when the script wrote it as a plain string.
fn call_field(call: &str, key: &str) -> Option<String> {
    let found = Regex::new(&format!(
        r#"(?s)^\s*\{{.*?\b{key}"?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)"#
    )).ok()?.captures(call)?;
    Some(literal_words(&found[1]))
}

/// A step's id: the call's own for the first, marked for the rest, so its result ends the first.
fn step_id(call_id: &str, n: usize) -> String {
    if n == 0 { call_id.to_string() } else { format!("{call_id}#{n}") }
}

/// THE `exec` TOOL (seen on 0.144 and 0.159): the model writes a short script that calls `tools.<name>(...)`. Each call
/// it names is one step. A script is read for its tool calls and plain string fields only and never run or parsed
/// further, so a call whose field is a variable still draws its step without the detail.
fn script_blocks(source: &str, call_id: &str) -> Vec<Value> {
    static CALL: OnceLock<Regex> = OnceLock::new();
    let calls: Vec<regex::Captures> = pattern(&CALL, r"\btools\.([A-Za-z_][A-Za-z0-9_]*)\s*\(").captures_iter(source).collect();
    let mut blocks = Vec::new();
    for (i, found) in calls.iter().enumerate() {
        if blocks.len() >= STEPS_MOST {
            break;
        }
        let begin = found.get(0).map_or(0, |whole| whole.end());
        let end = calls.get(i + 1).and_then(|next| next.get(0)).map_or(source.len(), |next| next.start());
        let call = &source[begin..end];
        let id = step_id(call_id, blocks.len());
        match &found[1] {
            "exec_command" => {
                let input = call_field(call, "cmd").map_or(json!({}), |command| json!({ "command": command }));
                blocks.push(tool_block(id, "Bash", input));
            }
            "view_image" => {
                let input = call_field(call, "path").map_or(json!({}), |path| json!({ "file_path": path }));
                blocks.push(tool_block(id, "Read", input));
            }
            "update_plan" => blocks.push(tool_block(id, "TodoWrite", json!({}))),
            "web__run" | "web_run" | "web_search" => blocks.push(tool_block(id, "WebSearch", json!({}))),
            _ => {}
        }
    }
    for (new, path) in patch_files(source) {
        if blocks.len() >= STEPS_MOST {
            break;
        }
        let id = step_id(call_id, blocks.len());
        blocks.push(file_block(id, new, &path));
    }
    if blocks.is_empty() {
        blocks.push(tool_block(call_id.to_string(), "Bash", json!({})));
    }
    blocks
}

/// A shell command as one string, whichever way the version wrote it.
fn command_words(args: &Value) -> Option<String> {
    let field = args.get("cmd").or_else(|| args.get("command"))?;
    match field {
        Value::String(words) => Some(words.clone()),
        Value::Array(parts) => Some(parts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")),
        _ => None,
    }
}

/// A named tool call with JSON arguments, mapped to the tool the chat's narration knows. A name with no match keeps its
/// own name: the narration draws nothing for it, as for any tool it does not know.
fn named_blocks(name: &str, args: &Value, call_id: &str) -> Vec<Value> {
    let id = call_id.to_string();
    match name {
        "exec_command" | "shell" | "shell_command" | "local_shell" | "container.exec" => {
            let command = command_words(args).unwrap_or_default();
            let files = patch_files(&command);
            if files.is_empty() {
                return vec![tool_block(id, "Bash", json!({ "command": command }))];
            }
            files.iter().take(STEPS_MOST).enumerate().map(|(n, (new, path))| file_block(step_id(call_id, n), *new, path)).collect()
        }
        "view_image" => vec![tool_block(id, "Read", json!({ "file_path": args.get("path") }))],
        "update_plan" => {
            let todos: Vec<Value> = args.get("plan").and_then(Value::as_array).into_iter().flatten()
                .map(|item| json!({ "content": item.get("step"), "status": item.get("status") }))
                .collect();
            vec![tool_block(id, "TodoWrite", json!({ "todos": todos }))]
        }
        "web_search" | "web_run" | "web__run" => vec![tool_block(id, "WebSearch", json!({}))],
        "spawn_agent" => vec![tool_block(id, "Agent", json!({ "description": args.get("task_name") }))],
        other => vec![tool_block(id, other, json!({}))],
    }
}

/// The steps of one tool call line. `exec` is a script; a free text tool is a patch or nothing we know.
fn call_blocks(payload: &Value, call_id: &str) -> Vec<Value> {
    let name = payload.get("name").and_then(Value::as_str).unwrap_or("");
    if let Some(input) = payload.get("input").and_then(Value::as_str) {
        if name == "exec" {
            return script_blocks(input, call_id);
        }
        let files = patch_files(input);
        if !files.is_empty() {
            return files.iter().take(STEPS_MOST).enumerate()
                .map(|(n, (new, path))| file_block(step_id(call_id, n), *new, path)).collect();
        }
        return vec![tool_block(call_id.to_string(), name, json!({}))];
    }
    let args = payload.get("arguments").and_then(Value::as_str)
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .unwrap_or_else(|| json!({}));
    if name == "apply_patch" {
        let text = args.get("input").or_else(|| args.get("patch")).and_then(Value::as_str).unwrap_or("");
        let files = patch_files(text);
        return files.iter().take(STEPS_MOST).enumerate()
            .map(|(n, (new, path))| file_block(step_id(call_id, n), *new, path)).collect();
    }
    named_blocks(name, &args, call_id)
}

/// How a tool ended, as the head of its output says: a command's exit code in the words each version writes, or a
/// script that failed.
fn output_failed(output: Option<&Value>) -> bool {
    static FAILED: OnceLock<Regex> = OnceLock::new();
    let failed = pattern(&FAILED, r#"(?m)^(?:Process exited with code|Exit code:)\s*[1-9]|^Script failed|"exit_code":\s*[1-9]"#);
    match output {
        Some(Value::String(text)) => failed.is_match(text),
        Some(Value::Array(items)) => items.iter().filter_map(|item| item.get("text").and_then(Value::as_str)).any(|text| failed.is_match(text)),
        _ => false,
    }
}

fn result_row(key: &str, stamp: &Value, call_id: &str, is_error: bool) -> Value {
    json!({
        "type": "user", "uuid": key, "timestamp": stamp,
        "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": call_id, "content": "", "is_error": is_error },
        ] },
    })
}

/// ONE ROLLOUT LINE AS CHAT ROWS, each a JSON line the chat's scan reads. `at` is the line's byte offset, which keys the
/// row the same way on every read of it. A line that is not JSON, or of a type this reader does not know, makes no row:
/// the format moves with Codex's versions.
pub fn rows_of(line: &str, at: u64, opened: &mut bool) -> Vec<String> {
    let mut marks = SessionMarks { opened: *opened, ..SessionMarks::default() };
    let made = session_rows(line, at, &mut marks);
    *opened = marks.opened;
    made
}

/// [`rows_of`] with what the read knows of the session: its head's stamp, and the tag that keys its rows.
pub fn session_rows(line: &str, at: u64, marks: &mut SessionMarks) -> Vec<String> {
    let Ok(row) = serde_json::from_str::<Value>(line) else { return Vec::new() };
    let stamp = row.get("timestamp").cloned().unwrap_or(Value::Null);
    let payload = row.get("payload").unwrap_or(&Value::Null);
    let kind = payload.get("type").and_then(Value::as_str).unwrap_or("");
    let key = if marks.tag.is_empty() { format!("cx-{at}") } else { format!("cx-{}-{at}", marks.tag) };
    let call_id = || payload.get("call_id").and_then(Value::as_str).unwrap_or(key.as_str()).to_string();
    let made = match (row.get("type").and_then(Value::as_str).unwrap_or(""), kind) {
        ("session_meta", _) => {
            if marks.began.is_none() {
                marks.began = payload.get("timestamp").cloned();
            }
            None
        }
        ("response_item", "message") => message_row(payload, &key, &stamp, marks),
        ("response_item", "reasoning") => {
            let words: Vec<&str> = payload.get("summary").and_then(Value::as_array).into_iter().flatten()
                .filter_map(|item| item.get("text").and_then(Value::as_str)).collect();
            Some(assistant_row(&key, &stamp, vec![json!({ "type": "thinking", "thinking": words.join("\n") })], false))
        }
        ("response_item", "function_call" | "custom_tool_call") => {
            let blocks = call_blocks(payload, &call_id());
            (!blocks.is_empty()).then(|| assistant_row(&key, &stamp, blocks, false))
        }
        ("response_item", "local_shell_call") => {
            let command = payload.get("action").and_then(command_words).unwrap_or_default();
            Some(assistant_row(&key, &stamp, vec![tool_block(call_id(), "Bash", json!({ "command": command }))], false))
        }
        ("response_item", "web_search_call") => {
            Some(assistant_row(&key, &stamp, vec![tool_block(key.clone(), "WebSearch", json!({}))], false))
        }
        ("response_item", "function_call_output" | "custom_tool_call_output") => {
            Some(result_row(&key, &stamp, &call_id(), output_failed(payload.get("output"))))
        }
        ("event_msg", "task_complete") => {
            let mut end = json!({ "type": "system", "subtype": "turn_duration", "uuid": key, "timestamp": stamp });
            if let Some(ms) = payload.get("duration_ms").and_then(Value::as_u64) {
                end["durationMs"] = json!(ms);
            }
            Some(end)
        }
        /* The words a Claude session writes for a stopped turn, which the scan reads as the run's end and never as his. */
        ("event_msg", "turn_aborted") => {
            Some(json!({
                "type": "user", "uuid": key, "timestamp": stamp,
                "message": { "role": "user", "content": [{ "type": "text", "text": "[Request interrupted by user]" }] },
            }))
        }
        _ => None,
    };
    made.iter().map(Value::to_string).collect()
}

/* ------------------------------------------------------------------------------------------------
 * THE READ
 * --------------------------------------------------------------------------------------------- */

/// A session path the app may hand back: absolute, one rollout file under a `sessions` folder.
fn guard_rollout_path(path: &str) -> Result<(), String> {
    let file = Path::new(path);
    if !file.is_absolute() || file.components().any(|part| matches!(part, Component::ParentDir)) {
        return Err("a Codex session path must be absolute".into());
    }
    let name = file.file_name().and_then(|name| name.to_str()).unwrap_or("");
    let under = file.components().any(|part| part.as_os_str() == "sessions");
    if !under || !name.starts_with("rollout-") || !name.ends_with(".jsonl") {
        return Err("a Codex session path must name one rollout under a sessions folder".into());
    }
    Ok(())
}

fn codex_rollout_script(ask: &CodexAsk) -> String {
    let number = |value: Option<u64>| value.map_or("-".to_string(), |n| n.to_string());
    format!(
        "if ! command -v python3 >/dev/null 2>&1; then echo 'DMUX-ERR this host has no python3 to read the chat'; exit 0; fi; \
         python3 -c {py} {lane} {path} {find} {from} {before} {cap} 2>/dev/null || echo 'DMUX-ERR the chat read stopped'",
        py = single_quoted(CODEX_ROLLOUT_PY),
        lane = single_quoted(&ask.lane),
        path = ask.path.as_deref().map_or("-".to_string(), remote_path),
        find = u8::from(ask.find),
        from = number(ask.from),
        before = number(ask.before),
        cap = CODEX_REPLY_MOST,
    )
}

/// Read the program's reply strictly: its head, its rows in order, its end line. A reply with no end line was cut, and
/// is refused whole so the caller reads the same bytes again.
fn parse_reply(stdout: &str, ask: &CodexAsk) -> RemoteCodexRead {
    let unreadable = |what: &str| RemoteCodexRead::Unavailable { detail: format!("the host answered {what}") };
    let body = stdout.trim();
    let mut lines = body.lines();
    let first = lines.next().unwrap_or_default();
    if first == "DMUX-CODEX-NONE" {
        return RemoteCodexRead::NoSession;
    }
    if let Some(detail) = first.strip_prefix("DMUX-ERR ") {
        return RemoteCodexRead::Unavailable { detail: detail.trim().into() };
    }
    let Some(head) = first.strip_prefix("DMUX-CODEX ").and_then(|text| serde_json::from_str::<ReplyHead>(text).ok()) else {
        return unreadable("without the chat");
    };
    if head.start > head.next || head.next > head.size {
        return unreadable("with a session range that cannot be");
    }
    /* A read that goes on from where the last stopped knows what it passed; any other knows only whether it began at
     * the session's first byte. */
    let opened = if ask.from == Some(head.start) { ask.opened } else { head.start > 0 };
    let mut marks = SessionMarks { opened, began: None, tag: session_tag(&head.path) };
    let mut rows = Vec::new();
    let mut last = None;
    for line in lines {
        if line == "DMUX-CODEX-END" {
            return RemoteCodexRead::Rows {
                path: head.path, by: head.by, start: head.start, next: head.next, size: head.size, more: head.more,
                opened: marks.opened, rows, earlier: head.earlier,
            };
        }
        let Some((at, text)) = line.strip_prefix("L ").and_then(|rest| rest.split_once(' ')) else {
            return unreadable("with an unreadable row");
        };
        let Ok(at) = at.parse::<u64>() else { return unreadable("with an unreadable row") };
        if at < head.start || at >= head.next || last.is_some_and(|before| at <= before) {
            return unreadable("with a row that cannot be");
        }
        last = Some(at);
        rows.extend(session_rows(text, at, &mut marks));
    }
    unreadable("with a chat that did not finish")
}

/// One read of a Codex lane's session, through the held document connection.
pub fn codex_rollout_read(root: Option<&Path>, host: &str, ask: &CodexAsk) -> RemoteCodexRead {
    crate::wire_gate::as_his_act(|| codex_rollout_read_with(&ssh_bin(), root, host, ask))
}

pub fn codex_rollout_read_with(program: &str, root: Option<&Path>, host: &str, ask: &CodexAsk) -> RemoteCodexRead {
    if let Some(detail) = unquotable(&ask.lane, "a lane name") {
        return RemoteCodexRead::Unavailable { detail };
    }
    if let Some(path) = ask.path.as_deref() {
        if let Some(detail) = unquotable(path, "a Codex session path") {
            return RemoteCodexRead::Unavailable { detail };
        }
        if let Err(detail) = guard_rollout_path(path) {
            return RemoteCodexRead::Unavailable { detail };
        }
    }
    if needs_ssh(host) && resolve_program(program).is_none() {
        return RemoteCodexRead::TransportMissing;
    }
    let cache = open(root);
    let args = match doc_command(program, cache.as_ref(), host, codex_rollout_script(ask)) {
        Ok(args) => args,
        Err(detail) => return RemoteCodexRead::Unavailable { detail },
    };
    let argv: Vec<&str> = args[1..].iter().map(|word| word.as_str()).collect();
    let out = match crate::wire_gate::pure_read(|| run_capture(&args[0], &argv, CODEX_READ_TIMEOUT)) {
        Ok(out) => out,
        Err(detail) => return RemoteCodexRead::Unavailable { detail },
    };
    if !out.ok {
        return RemoteCodexRead::Unavailable { detail: stderr_line(&out.stderr, "the host did not answer") };
    }
    parse_reply(&out.stdout, ask)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    const TUI: &str = include_str!("../../tests/fixtures/codex-rollout-tui.jsonl");
    const OLDER: &str = include_str!("../../tests/fixtures/codex-rollout-older.jsonl");
    const SESSION: &str = "rollout-2026-03-14T09-00-00-0f0f0f0f-1111-4222-8333-444455556666.jsonl";

    /// Every row of a fixture, by the byte offset of its line, as the reader maps them.
    fn rows(text: &str) -> Vec<Value> {
        let mut opened = false;
        let mut at = 0u64;
        let mut out = Vec::new();
        for line in text.split_inclusive('\n') {
            out.extend(rows_of(line.trim_end(), at, &mut opened).iter().map(|row| serde_json::from_str::<Value>(row).unwrap()));
            at += line.len() as u64;
        }
        out
    }

    fn words(row: &Value) -> Option<&str> {
        row["message"]["content"][0]["text"].as_str()
    }

    fn tools(rows: &[Value]) -> Vec<(String, Value)> {
        rows.iter().filter(|row| row["type"] == "assistant").flat_map(|row| {
            row["message"]["content"].as_array().unwrap().iter()
                .filter(|block| block["type"] == "tool_use")
                .map(|block| (block["name"].as_str().unwrap().to_string(), block["input"].clone()))
                .collect::<Vec<_>>()
        }).collect()
    }

    #[test]
    fn a_session_maps_replies_steps_tools_and_files_into_chat_rows() {
        let made = rows(TUI);
        let said: Vec<&str> = made.iter().filter(|row| row["type"] == "user").filter_map(words).collect();
        assert_eq!(said, vec!["Please tidy the orchard notes."], "only what was typed is a row of words");
        let replies: Vec<&Value> = made.iter()
            .filter(|row| row["type"] == "assistant" && row["message"]["content"][0]["type"] == "text").collect();
        assert_eq!(replies.iter().map(|row| words(row).unwrap()).collect::<Vec<_>>(), vec![
            "Reading the notes first.", "The notes are tidy, and one new note is in.",
        ]);
        assert!(replies[0]["message"].get("stop_reason").is_none(), "a word along the way never ends the turn");
        assert_eq!(replies[1]["message"]["stop_reason"], "end_turn");
        let called = tools(&made);
        assert_eq!(called.iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), vec!["Bash", "Edit", "Write", "Read", "Agent", "Bash"]);
        assert_eq!(called[0].1["command"], "ls notes");
        assert_eq!(called[1].1["file_path"], "notes/plan.md");
        assert_eq!(called[2].1["file_path"], "notes/fresh.md");
        assert_eq!(called[3].1["file_path"], "/srv/orchard/notes/tree.png");
        assert_eq!(called[4].1["description"], "Check the planting dates");
        let end = made.last().unwrap();
        assert_eq!((&end["type"], &end["subtype"], &end["durationMs"]), (&json!("system"), &json!("turn_duration"), &json!(13000)));
    }

    #[test]
    fn a_tool_result_says_how_it_ended_and_carries_no_output() {
        let made = rows(TUI);
        let results: Vec<&Value> = made.iter()
            .filter(|row| row["message"]["content"][0]["type"] == "tool_result").map(|row| &row["message"]["content"][0]).collect();
        assert_eq!(results.iter().map(|block| block["tool_use_id"].as_str().unwrap()).collect::<Vec<_>>(), vec!["call-1", "call-2", "call-3", "call-4", "call-5"]);
        assert_eq!(results.iter().map(|block| block["is_error"] == json!(true)).collect::<Vec<_>>(), vec![false, false, false, false, true]);
        assert!(results.iter().all(|block| block["content"] == ""));
    }

    /* The format moves with Codex's versions: a line of a type no version wrote yet, and a line that is not JSON, make no
     * row and stop nothing. */
    #[test]
    fn an_unknown_or_broken_line_is_skipped_never_an_error() {
        let mut opened = false;
        assert!(rows_of(r#"{"timestamp":"t","type":"hologram","payload":{"type":"beam"}}"#, 0, &mut opened).is_empty());
        assert!(rows_of(r#"{"timestamp":"t","type":"response_item","payload":{"type":"hologram"}}"#, 0, &mut opened).is_empty());
        assert!(rows_of(r#"{"timestamp":"t","type":"event_msg","payload":{"type":"beam"}}"#, 0, &mut opened).is_empty());
        assert!(rows_of(r#"{"type":"response_item"}"#, 0, &mut opened).is_empty());
        assert!(rows_of("[1,2]", 0, &mut opened).is_empty());
        assert!(rows_of("not json", 0, &mut opened).is_empty());
        assert!(!opened);
    }

    #[test]
    fn an_older_version_maps_the_same_with_its_events_left_out() {
        let made = rows(OLDER);
        let said: Vec<&str> = made.iter().filter(|row| row["type"] == "user").filter_map(words).collect();
        assert_eq!(said, vec!["What is on this label?", "Stop that for now.", "[Request interrupted by user]"]);
        let replies = made.iter().filter(|row| row["type"] == "assistant").filter_map(|row| words(row)).filter(|text| !text.is_empty()).count();
        assert_eq!(replies, 1, "the event copy of a reply is never a second reply");
        let called = tools(&made);
        assert_eq!(called.iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), vec!["Bash", "TodoWrite", "Edit", "WebSearch"]);
        assert_eq!(called[1].1["todos"], json!([
            { "content": "Read the label", "status": "completed" }, { "content": "Answer", "status": "in_progress" },
        ]));
        assert_eq!(called[2].1["file_path"], "notes/old.md");
        let thought = made.iter().find(|row| row["message"]["content"][0]["type"] == "thinking").unwrap();
        assert_eq!(thought["message"]["content"][0]["thinking"], "Reading the label.");
    }

    /* A long first prompt is the machine's seed: the scan tells it by `parentUuid: null`, which only the first words of a
     * session carry. */
    #[test]
    fn only_a_sessions_first_words_carry_the_mark_of_a_session_start() {
        let line = |text: &str| json!({ "timestamp": "t", "type": "response_item", "payload": { "type": "message", "role": "user",
            "content": [{ "type": "input_text", "text": text }] } }).to_string();
        let mut opened = false;
        let first: Value = serde_json::from_str(&rows_of(&line("The seed of the session."), 10, &mut opened)[0]).unwrap();
        let second: Value = serde_json::from_str(&rows_of(&line("A later message."), 20, &mut opened)[0]).unwrap();
        assert!(first.get("parentUuid").is_some_and(Value::is_null));
        assert!(second.get("parentUuid").is_none());
        let mut passed = true;
        let later: Value = serde_json::from_str(&rows_of(&line("Read from the middle."), 30, &mut passed)[0]).unwrap();
        assert!(later.get("parentUuid").is_none(), "a read that began past the start never marks one");
    }

    /* A SEED OF ANY LENGTH (the booter's is about 430 characters, under the chat's length bar): the first words carry when
     * the session began, so the chat can tell words that came with the boot from words somebody typed. */
    #[test]
    fn a_sessions_first_words_carry_when_it_began_and_its_rows_their_session() {
        let meta = json!({ "timestamp": "2026-03-14T09:00:01.000Z", "type": "session_meta",
            "payload": { "timestamp": "2026-03-14T09:00:00.000Z" } }).to_string();
        let line = |text: &str| json!({ "timestamp": "2026-03-14T09:00:02.000Z", "type": "response_item", "payload": { "type": "message",
            "role": "user", "content": [{ "type": "input_text", "text": text }] } }).to_string();
        let mut marks = SessionMarks { tag: session_tag("/h/sessions/rollout-1-0f0f-444455556666.jsonl"), ..SessionMarks::default() };
        assert!(session_rows(&meta, 0, &mut marks).is_empty());
        let first: Value = serde_json::from_str(&session_rows(&line("A short seed."), 10, &mut marks)[0]).unwrap();
        let second: Value = serde_json::from_str(&session_rows(&line("A later word."), 20, &mut marks)[0]).unwrap();
        assert_eq!(first["sessionBegan"], "2026-03-14T09:00:00.000Z");
        assert!(second.get("sessionBegan").is_none());
        assert_eq!(first["uuid"], "cx-444455556666-10", "two sessions' rows never share a key");
    }

    #[test]
    fn a_picture_with_no_words_still_says_he_sent_something() {
        let line = json!({ "timestamp": "t", "type": "response_item", "payload": { "type": "message", "role": "user", "content": [
            { "type": "input_text", "text": "<image>" }, { "type": "input_image" }, { "type": "input_text", "text": "</image>" },
        ] } }).to_string();
        let mut opened = true;
        let row: Value = serde_json::from_str(&rows_of(&line, 0, &mut opened)[0]).unwrap();
        assert_eq!(words(&row), Some("Sent a picture."));
    }

    #[test]
    fn a_tagged_block_is_context_and_a_message_that_mentions_a_tag_is_not() {
        assert!(context_words("<environment_context>\n<cwd>/x</cwd>\n</environment_context>"));
        assert!(context_words("<permissions instructions>\nx\n</permissions instructions>"));
        assert!(context_words("# AGENTS.md instructions for /x\n\n<INSTRUCTIONS>\ny\n</INSTRUCTIONS>"));
        assert!(context_words("<image name=[Image #1]>"));
        assert!(!context_words("Why does <cwd> show twice?"));
        assert!(!context_words("<br> is a tag"));
        assert!(!context_words("# My own heading"));
    }

    /* A script names many tools or none, and a field may be a variable: each call is a step, and no script is ever an
     * error. */
    #[test]
    fn a_script_draws_each_tool_it_calls_and_at_least_one_step() {
        let names = |source: &str| -> Vec<String> {
            script_blocks(source, "c").iter().map(|block| block["name"].as_str().unwrap().to_string()).collect()
        };
        assert_eq!(names("await Promise.all([tools.view_image({path:\"a.png\"}), tools.view_image({path})]);"), vec!["Read", "Read"]);
        assert_eq!(names("const x = 1 + 1; text(x);"), vec!["Bash"], "a script with no tool call is still a step");
        assert_eq!(names("await tools.web__run({search_query:[{q:\"x\"}]});"), vec!["WebSearch"]);
        assert_eq!(names("await tools.update_plan({plan:[]});"), vec!["TodoWrite"]);
        let many = "tools.exec_command({cmd:\"a\"});".repeat(40);
        assert_eq!(names(&many).len(), STEPS_MOST);
        let ids: Vec<String> = script_blocks(&"tools.exec_command({cmd:\"a\"});".repeat(2), "c").iter()
            .map(|block| block["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(ids, vec!["c", "c#1"], "the call's result ends its first step");
        let blocks = script_blocks("await tools.view_image({path}); await tools.view_image({path:\"b.png\"});", "c");
        assert!(blocks[0]["input"].get("file_path").is_none(), "a field is read only from its own call");
        assert_eq!(blocks[1]["input"]["file_path"], "b.png");
    }

    #[test]
    fn a_patch_header_is_read_from_real_and_escaped_line_breaks() {
        assert_eq!(patch_files("*** Begin Patch\n*** Add File: a.md\n+x\n*** Update File: b c.md\n@@\n*** End Patch"), vec![
            (true, "a.md".to_string()), (false, "b c.md".to_string()),
        ]);
        assert_eq!(patch_files(r#"tools.apply_patch("*** Begin Patch\n*** Delete File: d.md\n*** End Patch\n")"#), vec![(false, "d.md".to_string())]);
        assert_eq!(patch_files("*** Update File: a.md\n*** Update File: a.md\n").len(), 1);
    }

    #[test]
    fn the_rows_the_app_tests_read_are_the_rows_the_reader_makes() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/codex-rollout-tui.rows.jsonl");
        let mut now = String::new();
        let mut opened = false;
        let mut at = 0u64;
        for line in TUI.split_inclusive('\n') {
            for row in rows_of(line.trim_end(), at, &mut opened) {
                now.push_str(&row);
                now.push('\n');
            }
            at += line.len() as u64;
        }
        if std::env::var("DMUX_BLESS_CODEX_ROWS").is_ok_and(|v| v == "1") {
            fs::write(&path, &now).unwrap();
            return;
        }
        assert_eq!(fs::read_to_string(&path).expect("the rows fixture is missing"), now);
    }

    /* THE FAR SIDE, RUN FOR REAL. A folder of its own stands in for the host: a home, a session, and fake tmux, ps and
     * lsof so nothing of the machine running the test is read. */
    struct Host(PathBuf);

    impl Host {
        fn new(name: &str) -> Host {
            let root = std::env::temp_dir().join(format!("dmux-codex-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("bin")).unwrap();
            let host = Host(root);
            host.tool("ps", "exit 0");
            host.tool("lsof", "exit 0");
            host.tool("tmux", "exit 1");
            host
        }

        fn tool(&self, name: &str, body: &str) {
            let path = self.0.join("bin").join(name);
            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::process::Command::new("chmod").arg("+x").arg(&path).status().unwrap();
        }

        fn session(&self, home: &str, day: &str, name: &str, text: &str) -> String {
            let folder = self.0.join(home).join("sessions").join(day);
            fs::create_dir_all(&folder).unwrap();
            let path = folder.join(name);
            fs::write(&path, text).unwrap();
            path.display().to_string()
        }

        fn read(&self, ask: &CodexAsk) -> RemoteCodexRead {
            let script = codex_rollout_script(ask);
            let run = format!(
                "export HOME={home} PATH={bin}:\"$PATH\" DMUX_CODEX_TOOL_SECONDS=20; unset CODEX_HOME; {script}",
                home = single_quoted(&self.0.display().to_string()),
                bin = single_quoted(&self.0.join("bin").display().to_string()),
            );
            let out = run_capture("bash", &["-c", &run], CODEX_READ_TIMEOUT).unwrap();
            parse_reply(&out.stdout, ask)
        }
    }

    impl Drop for Host {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn find(lane: &str) -> CodexAsk {
        CodexAsk { lane: lane.to_string(), find: true, ..Default::default() }
    }

    fn found(read: &RemoteCodexRead) -> (String, String) {
        match read {
            RemoteCodexRead::Rows { path, by, .. } => (path.clone(), by.clone()),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_lane_with_no_session_here_is_no_session_not_a_fault() {
        let host = Host::new("none");
        assert_eq!(host.read(&find("orchard")), RemoteCodexRead::NoSession);
    }

    /* THE CHAIN: a read that looks for the lane's session names its other sessions by the lane's own record, newest first,
     * each once (a resumed session stands in the record once per boot), never a file that is gone and never the one read. */

    /* The stamp crosses from a real head line, with nothing else of it: its instructions never leave the host. */
    #[test]
    fn a_read_from_a_sessions_start_carries_its_head_stamp_and_only_that() {
        let host = Host::new("head");
        let head = json!({ "timestamp": "2026-03-14T09:00:01.000Z", "type": "session_meta", "payload": {
            "id": "a", "timestamp": "2026-03-14T09:00:00.000Z", "cwd": "/srv/orchard", "base_instructions": { "text": "Invented rules." },
        } }).to_string();
        let said = json!({ "timestamp": "2026-03-14T09:00:02.000Z", "type": "response_item", "payload": { "type": "message", "role": "user",
            "content": [{ "type": "input_text", "text": "The seed of the session." }] } }).to_string();
        let path = host.session("h", "2026/03/14", SESSION, &format!("{head}\n{said}\n"));
        let ask = CodexAsk { lane: "lane-a".into(), path: Some(path), ..CodexAsk::default() };
        match host.read(&ask) {
            RemoteCodexRead::Rows { rows, .. } => {
                assert_eq!(rows.len(), 1);
                let row: Value = serde_json::from_str(&rows[0]).unwrap();
                assert_eq!(row["sessionBegan"], "2026-03-14T09:00:00.000Z");
                assert!(!rows[0].contains("Invented rules"));
            }
            other => panic!("expected rows, got {other:?}"),
        }
    }

    #[test]
    fn with_no_record_the_newest_session_in_the_lanes_folder_is_read_and_a_round_there_is_not() {
        let host = Host::new("folder");
        host.tool("tmux", "printf '4242\\t/srv/orchard\\n'");
        let older = OLDER.replace("/srv/orchard", "/srv/orchard");
        let lane = host.session(".codex", "2026/03/13", "rollout-2026-03-13T08-00-00-a.jsonl", &older);
        let round = TUI.replace("\"originator\":\"codex-tui\"", "\"originator\":\"codex_exec\"").replace("\"source\":\"cli\"", "\"source\":\"exec\"");
        host.session(".codex", "2026/03/14", "rollout-2026-03-14T08-00-00-b.jsonl", &round);
        let helper = TUI.replace("\"source\":\"cli\"", "\"source\":{\"subagent\":{}}");
        host.session(".codex", "2026/03/14", "rollout-2026-03-14T09-00-00-c.jsonl", &helper);
        let elsewhere = TUI.replace("\"cwd\":\"/srv/orchard\"", "\"cwd\":\"/srv/barn\"");
        host.session(".codex", "2026/03/14", "rollout-2026-03-14T10-00-00-d.jsonl", &elsewhere);
        assert_eq!(found(&host.read(&find("orchard"))), (lane, "folder".to_string()));
    }

    #[test]
    fn the_session_a_running_codex_holds_open_is_read() {
        let host = Host::new("live");
        let live = host.session("seat", "2026/03/14", SESSION, TUI);

        let codex = host.0.join("bin/codex");
        fs::copy(run_capture("bash", &["-c", "command -v sleep"], CODEX_READ_TIMEOUT).unwrap().stdout.trim(), &codex).unwrap();
        let mut child = std::process::Command::new("bash")
            .args(["-c", &format!("exec 9<{}; exec {} 30", single_quoted(&live), single_quoted(&codex.display().to_string()))])
            .spawn().unwrap();
        std::thread::sleep(Duration::from_millis(300));
        host.tool("tmux", &format!("printf '{}\\t/srv/orchard\\n'", child.id()));
        host.tool("ps", &format!("printf '{} 1 codex\\n'", child.id()));
        if std::path::Path::new("/proc/self/fd").exists() {
            host.tool("lsof", "exit 0");
        } else {
            host.tool("lsof", &format!("printf 'n{live}\\n'"));
        }
        let read = host.read(&find("orchard"));
        let _ = child.kill();
        let _ = child.wait();
        assert_eq!(found(&read), (live, "live".to_string()));
    }

    #[test]
    fn a_session_is_read_newest_first_then_on_from_where_it_stopped() {
        let host = Host::new("follow");
        let path = host.session(".codex", "2026/03/14", SESSION, TUI);
        let ask = CodexAsk { lane: "orchard".into(), path: Some(path.clone()), ..Default::default() };
        let RemoteCodexRead::Rows { next, start, size, more, rows, opened, by, .. } = host.read(&ask) else { panic!() };
        assert_eq!((start, next, size, more, opened, by.as_str()), (0, TUI.len() as u64, TUI.len() as u64, false, true, "asked"));
        assert!(rows.iter().any(|row| row.contains("The notes are tidy")));
        assert!(!rows.iter().any(|row| row.contains("data:image") || row.contains("c2VhbGVk") || row.contains("plan.md\"}]")), "pictures and sealed text never cross");
        /* A new row and a line still being written: the row is read, the piece waits for its end. */
        let more_rows = "{\"timestamp\":\"t\",\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":[{\"type\":\"input_text\",\"text\":\"And the barn?\"}]}}\n";
        fs::write(&path, format!("{TUI}{more_rows}{{\"timestamp\":\"t\",\"type\":\"resp")).unwrap();
        let on = CodexAsk { from: Some(next), opened: true, ..ask.clone() };
        let RemoteCodexRead::Rows { next: after, start, rows, .. } = host.read(&on) else { panic!() };
        assert_eq!((start, after), (next, next + more_rows.len() as u64));
        assert_eq!(rows.len(), 1);
        let row: Value = serde_json::from_str(&rows[0]).unwrap();
        assert_eq!(words(&row), Some("And the barn?"));
        assert!(row.get("parentUuid").is_none());
        /* A file that shrank was replaced: the read starts over from its newest rows. */
        fs::write(&path, OLDER).unwrap();
        let RemoteCodexRead::Rows { start, rows, .. } = host.read(&CodexAsk { from: Some(after), ..ask.clone() }) else { panic!() };
        assert_eq!(start, 0);
        assert!(rows.iter().any(|row| row.contains("It says Apple crate.")));
    }

    /* One huge line, a picture and a tool's output, costs its row and nothing else. */
    #[test]
    fn a_huge_line_crosses_as_its_words_alone() {
        let host = Host::new("huge");
        let picture = "A".repeat(3 << 20);
        let huge = json!({ "timestamp": "t", "type": "response_item", "payload": { "type": "message", "role": "user", "content": [
            { "type": "input_text", "text": "Look at this tree." }, { "type": "input_image", "image_url": format!("data:image/png;base64,{picture}") },
        ] } }).to_string();
        let output = format!(
            r#"{{"timestamp":"t","type":"response_item","payload":{{"type":"custom_tool_call_output","call_id":"big-1","output":[{{"type":"input_text","text":"{}"}}]}}}}"#,
            "x".repeat(9 << 20),
        );
        let path = host.session(".codex", "2026/03/14", SESSION, &format!("{huge}\n{output}\n"));
        let ask = CodexAsk { lane: "orchard".into(), path: Some(path), ..Default::default() };
        let script = codex_rollout_script(&ask);
        let out = run_capture("bash", &["-c", &script], CODEX_READ_TIMEOUT).unwrap();
        assert!(out.stdout.len() < 4096, "{}", out.stdout.len());
        let RemoteCodexRead::Rows { rows, .. } = parse_reply(&out.stdout, &ask) else { panic!("{}", out.stdout) };
        assert_eq!(rows.len(), 2);
        assert!(rows[0].contains("Look at this tree."));
        assert!(rows[1].contains("\"tool_use_id\":\"big-1\""), "the step it ended still ends");
    }

    #[test]
    fn a_long_session_is_read_a_page_at_a_time_from_its_newest_rows() {
        let host = Host::new("pages");
        let long = (0..1200).map(|i| json!({ "timestamp": "t", "type": "response_item", "payload": { "type": "message", "role": "assistant",
            "content": [{ "type": "output_text", "text": format!("{i} {}", "w".repeat(500)) }] } }).to_string() + "\n").collect::<String>();
        let path = host.session(".codex", "2026/03/14", SESSION, &long);
        let ask = CodexAsk { lane: "orchard".into(), path: Some(path), ..Default::default() };
        let RemoteCodexRead::Rows { start, next, rows, .. } = host.read(&ask) else { panic!() };
        assert!(start > 0 && next == long.len() as u64);
        assert!(rows.last().unwrap().contains("1199 w") && rows.len() < 1200);
        let (mut below, mut held) = (start, rows.len());
        while below > 0 {
            let back = CodexAsk { before: Some(below), ..ask.clone() };
            let RemoteCodexRead::Rows { start: earlier, next: stop, rows: page, .. } = host.read(&back) else { panic!() };
            assert_eq!(stop, below, "a page ends where the read above it began");
            assert!(earlier < below && !page.is_empty());
            held += page.len();
            below = earlier;
        }
        assert_eq!(held, 1200, "no row is lost or read twice between the pages");
    }

    #[test]
    fn a_path_handed_back_must_be_one_rollout_under_a_sessions_folder() {
        for path in [
            "relative/sessions/rollout-a.jsonl", "/home/x/.codex/auth.json", "/home/x/.codex/sessions/../auth.json",
            "/home/x/.codex/rollout-a.jsonl", "/home/x/.codex/sessions/2026/notes.jsonl",
        ] {
            assert!(guard_rollout_path(path).is_err(), "{path}");
        }
        assert!(guard_rollout_path("/home/x/.codex/sessions/2026/03/14/rollout-a.jsonl").is_ok());
        let ask = CodexAsk { lane: "orchard".into(), path: Some("/home/x/.codex/auth.json".into()), ..Default::default() };
        assert!(matches!(codex_rollout_read_with("/bin/false", None, "local", &ask), RemoteCodexRead::Unavailable { .. }));
    }

    #[test]
    fn a_reply_that_was_cut_is_refused_whole() {
        let ask = CodexAsk { lane: "orchard".into(), ..Default::default() };
        let head = r#"DMUX-CODEX {"path":"/h/sessions/rollout-a.jsonl","by":"folder","start":0,"next":10,"size":10,"more":false}"#;
        assert!(matches!(parse_reply(head, &ask), RemoteCodexRead::Unavailable { .. }));
        assert!(matches!(parse_reply(&format!("{head}\nL 99 {{}}\nDMUX-CODEX-END"), &ask), RemoteCodexRead::Unavailable { .. }), "a row past its range");
        assert!(matches!(parse_reply("DMUX-ERR the chat read stopped", &ask), RemoteCodexRead::Unavailable { .. }));
        assert!(matches!(parse_reply(&format!("{head}\nDMUX-CODEX-END"), &ask), RemoteCodexRead::Rows { .. }));
    }

    /* A READ OF A REAL SESSION, BY HAND, printing counts and never a word of it: `DMUX_CODEX_SESSION=<a rollout>` with
     * `--ignored --nocapture`. Every line of the real format either makes rows or is skipped; nothing here can fail on
     * a line it does not know. */
    #[test]
    #[ignore]
    fn a_real_session_reads_with_counts_only() {
        let Ok(path) = std::env::var("DMUX_CODEX_SESSION") else { return };
        let ask = CodexAsk { lane: "none".into(), path: Some(path), ..Default::default() };
        let out = run_capture("bash", &["-c", &codex_rollout_script(&ask)], CODEX_READ_TIMEOUT).unwrap();
        let RemoteCodexRead::Rows { rows, start, next, size, .. } = parse_reply(&out.stdout, &ask) else { panic!("no rows") };
        let mut count = std::collections::BTreeMap::<String, u32>::new();
        for row in &rows {
            let row: Value = serde_json::from_str(row).unwrap();
            for block in row["message"]["content"].as_array().into_iter().flatten() {
                let name = block["name"].as_str().map_or(String::new(), |name| format!(" {name}"));
                *count.entry(format!("{}{name}", block["type"].as_str().unwrap_or(""))).or_default() += 1;
            }
            if row["type"] == "system" {
                *count.entry("turn end".into()).or_default() += 1;
            }
        }
        println!("reply {} bytes, rows {}, covers {start} to {next} of {size}: {count:?}", out.stdout.len(), rows.len());
    }

    #[test]
    fn the_far_side_program_names_nothing_of_one_machine() {
        for word in [".dmux", "lane-codex-threads", "operator", "ai-accounts", "codex-gamma", "estate"] {
            assert!(!CODEX_ROLLOUT_PY.contains(word), "{word}");
        }
    }
}
