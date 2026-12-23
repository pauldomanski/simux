use super::*;
use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchMedia {
    pub path: String,
    pub host: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AnswerSearchRow {
    pub lane: String,
    pub file: String,
    pub asked: String,
    pub question: String,
    pub timestamp: f64,
    pub media: Vec<SearchMedia>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AnswersSearch {
    Read { rows: Vec<AnswerSearchRow> },
    Unavailable { detail: String },
}

pub fn answers_search(host: &str, query: &str, limit: u32, media_only: bool) -> AnswersSearch {
    answers_search_on(&ssh_bin(), host, query, limit, media_only)
}

/// One SSH and one Python process (on This Mac, one bash and one Python).
/// Only matching metadata leaves the host.
/// An end sentinel and successful exit are both required, so partial reads fail.
pub fn answers_search_on(program: &str, host: &str, query: &str, limit: u32, media_only: bool) -> AnswersSearch {
    answers_search_in(program, host, query, limit, media_only, crate::press_answers_root())
}

/// The search with the press root handed in, so a test names it rather than
/// setting the process environment.
pub(crate) fn answers_search_in(
    program: &str, host: &str, query: &str, limit: u32, media_only: bool, press: Option<String>,
) -> AnswersSearch {
    /* A PRESS IS A CLOSED WORLD SEARCHED ON THE ESTATE ALONE (2026-09-28): a
     * project host under a press root finds nothing and is never asked, exactly
     * as its listing answers an empty read (see `press_allows_host`). */
    if !crate::press_allows_host(host, press.as_deref()) {
        return AnswersSearch::Read { rows: Vec::new() };
    }
    let run = || -> Result<Vec<AnswerSearchRow>, String> {
        if query.len() > 4096 {
            return Err("Search is too long.".into());
        }
        let kind = transport::host_kind(host)?;
        let script = include_str!("answers_search.py");
        /* THE TREE IT SEARCHES, relative to the far side's HOME: the real store,
         * or the press root of an agent instance (see `press_answers_root`). */
        let root = press.clone().unwrap_or_else(|| ".dmux/answers".to_string());
        let remote = format!(
            "python3 -c {} '{}' {} {} {}",
            shell_single_quote(script), to_base64(query.as_bytes()),
            limit.clamp(1, 100), u8::from(media_only), shell_single_quote(&root),
        );
        // Over ssh, one query on the held connection; on This Mac, the same
        // line in bash with the seam's explicit environment.
        let argv = transport::host_command_argv_with(program, &kind, 3, &[], &remote).argv();
        let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
        let out = run_capture(&argv[0], &words, Duration::from_secs(8))?;
        if !out.ok || out.stdout.lines().last() != Some("DMUX-SEARCH-END") {
            return Err("Search could not finish on this host.".into());
        }
        let mut rows = Vec::new();
        for line in out.stdout.lines().take_while(|line| *line != "DMUX-SEARCH-END") {
            let payload = line.strip_prefix("DMUX-SEARCH ").ok_or("Invalid search response.")?;
            let decoded = answers_field(Some(payload), "search result")?;
            let row: AnswerSearchRow = serde_json::from_str(&decoded).map_err(|e| e.to_string())?;
            if !is_shell_safe(&row.lane) || unusable_answer_name(&row.file).is_some()
                || !row.timestamp.is_finite() || row.question.trim().is_empty()
            {
                return Err("Invalid search result.".into());
            }
            rows.push(row);
            if rows.len() > limit.clamp(1, 100) as usize {
                return Err("Too many search results.".into());
            }
        }
        Ok(rows)
    };
    match run() {
        Ok(rows) => AnswersSearch::Read { rows },
        Err(detail) => AnswersSearch::Unavailable { detail },
    }
}

/// One note in the search index: what search shows of it, its folded words
/// (each distinct word once), what kind of note it is beyond its files, and
/// when it or one of its replies last changed (seconds, the host's clock).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AnswerIndexRow {
    #[serde(flatten)]
    pub row: AnswerSearchRow,
    pub words: String,
    pub kinds: Vec<String>,
    pub changed: f64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AnswersSearchIndex {
    /// The notes changed after `since`, and how many notes the host holds.
    Read { rows: Vec<AnswerIndexRow>, total: u32 },
    Unavailable { detail: String },
}

/// How many notes one index read may carry before it is refused as a fault.
const INDEX_ROWS_MAX: usize = 200_000;

pub fn answers_search_index(host: &str, since: f64) -> AnswersSearchIndex {
    answers_search_index_on(&ssh_bin(), host, since)
}

/// THE SEARCH INDEX READ (ask e0f8c8, 2026-10-21): the same script and the
/// same single SSH as [`answers_search_on`], asked for every note changed
/// after `since` with its words, so Search answers from an index the app
/// holds instead of reading the archive again on every keystroke. `since` 0
/// reads the whole archive, old and cleared notes included.
pub fn answers_search_index_on(program: &str, host: &str, since: f64) -> AnswersSearchIndex {
    answers_search_index_in(program, host, since, crate::press_answers_root())
}

pub(crate) fn answers_search_index_in(program: &str, host: &str, since: f64, press: Option<String>) -> AnswersSearchIndex {
    if !crate::press_allows_host(host, press.as_deref()) {
        return AnswersSearchIndex::Read { rows: Vec::new(), total: 0 };
    }
    let run = || -> Result<(Vec<AnswerIndexRow>, u32), String> {
        let since = if since.is_finite() && since > 0.0 { since } else { 0.0 };
        let kind = transport::host_kind(host)?;
        let script = include_str!("answers_search.py");
        let root = press.clone().unwrap_or_else(|| ".dmux/answers".to_string());
        let remote = format!(
            "python3 -c {} '' 1 0 {} index {}",
            shell_single_quote(script), shell_single_quote(&root), since,
        );
        let argv = transport::host_command_argv_with(program, &kind, 3, &[], &remote).argv();
        let words: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
        // A whole archive is a few megabytes, so its read gets longer than a query.
        let out = run_capture(&argv[0], &words, Duration::from_secs(60))?;
        let mut lines = out.stdout.lines().rev();
        if !out.ok || lines.next() != Some("DMUX-SEARCH-END") {
            return Err("The search index could not be read on this host.".into());
        }
        let total = lines.next().and_then(|line| line.strip_prefix("DMUX-SEARCH-TOTAL "))
            .and_then(|count| count.parse::<u32>().ok())
            .ok_or("The search index read had no total.")?;
        let mut rows = Vec::new();
        for line in out.stdout.lines().take_while(|line| !line.starts_with("DMUX-SEARCH-TOTAL ")) {
            let payload = line.strip_prefix("DMUX-SEARCH ").ok_or("Invalid search index response.")?;
            let decoded = answers_field(Some(payload), "search index entry")?;
            let row: AnswerIndexRow = serde_json::from_str(&decoded).map_err(|e| e.to_string())?;
            if !is_shell_safe(&row.row.lane) || unusable_answer_name(&row.row.file).is_some()
                || !row.row.timestamp.is_finite() || !row.changed.is_finite()
                || row.row.question.trim().is_empty()
            {
                return Err("Invalid search index entry.".into());
            }
            rows.push(row);
            if rows.len() > INDEX_ROWS_MAX {
                return Err("Too many search index entries.".into());
            }
        }
        Ok((rows, total))
    };
    match run() {
        Ok((rows, total)) => AnswersSearchIndex::Read { rows, total },
        Err(detail) => AnswersSearchIndex::Unavailable { detail },
    }
}
