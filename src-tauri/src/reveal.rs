use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

/// The file a seat's definition lives in, at the root of its repository.
pub const DEFINITION_FILE: &str = "AGENTS.md";

/// What the core found. Every field is observed; nothing is assumed from the
/// shape of the path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealProbe {
    pub repo_exists: bool,
    pub definition_exists: bool,
    /// The AGENTS.md that was looked for, absolute.
    pub definition_path: String,
}

/// What the core did with a definition request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DefinitionOutcome {
    /// `editor` was launched. `line` is the seat's heading when the editor was
    /// told to jump to it; `note` is the operator-facing sentence for the case
    /// where the file opened but the anchor did not.
    Editor {
        editor: String,
        path: String,
        line: Option<u32>,
        note: Option<String>,
    },
    /// DMUX could not use an editor at all. The caller opens `path` with the OS
    /// default and tells the operator `reason`, the file still opens, and the
    /// half of the promise that was dropped is named.
    Fallback { path: String, reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentOpenReceipt {
    pub application: String,
    pub application_path: String,
}

#[tauri::command(async)]
pub fn reveal_probe(repo: String) -> RevealProbe {
    probe(&repo)
}

/// Check whether the supplied local path resolves to a regular file.
#[tauri::command(async)]
pub fn media_file_present(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command(async)]
pub fn reveal_file(path: String) -> Result<(), String> {
    if !Path::new(&path).is_file() {
        return Err(format!("no such file on this Mac: {path}"));
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("-R")
            .arg("--")
            .arg(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|err| format!("could not ask Finder to reveal {path}: {err}"))?;
        if !status.success() {
            return Err(format!("Finder refused {path} with {status}"));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("REVEAL IN FINDER is available only in the macOS app".to_string())
    }
}

mod download;

fn under_downloads_of(home: &Path, path: &Path) -> bool {
    if !home.is_absolute() || home.parent().is_none() {
        return false;
    }
    let Ok(relative) = path.strip_prefix(home.join("Downloads")) else { return false };
    relative.file_name().is_some()
        && relative.components().all(|part| matches!(part, std::path::Component::Normal(_)))
}

#[tauri::command(async)]
pub fn write_media_file(path: String, base64: String) -> Result<String, String> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::OutsideHome) { return Err(sentence.to_string()); }
    use base64::Engine as _;
    let home = std::env::var_os("HOME").ok_or("Could not locate your Downloads folder.")?;
    if !under_downloads_of(Path::new(&home), Path::new(&path)) {
        return Err(format!("SIMUX saves media only in your Downloads folder, not at {path}"));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|err| format!("the bytes for {path} were not readable: {err}"))?;
    download::save(Path::new(&home), Path::new(&path), &bytes)
}

#[tauri::command]
pub fn media_file_copy() -> Result<(), &'static str> {
    Err("SIMUX has no project media folder on this Mac.")
}

/// Give a local viewer document to the Mac's current default browser without
/// activating that browser. The browser is resolved from an HTTPS URL rather
/// than guessed from a brand name or from the file extension.
#[tauri::command]
pub fn open_document_outside(path: String) -> Result<DocumentOpenReceipt, String> {
    let file = PathBuf::from(&path);
    if !file.is_file() {
        return Err(format!("no such file on this Mac: {path}"));
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWorkspace;
        use objc2_foundation::{NSString, NSURL};

        let address = NSURL::URLWithString(&NSString::from_str("https://dmux.invalid/"))
            .ok_or("macOS could not form the browser probe URL")?;
        let application_url = NSWorkspace::sharedWorkspace()
            .URLForApplicationToOpenURL(&address)
            .ok_or("macOS has no default browser registered for HTTPS")?;
        let application_path = application_url
            .path()
            .ok_or("macOS returned a default browser with no application path")?
            .to_string();
        let application = Path::new(&application_path)
            .file_stem()
            .map(|name| name.to_string_lossy().into_owned())
            .filter(|name| !name.is_empty())
            .ok_or("macOS returned a default browser with no application name")?;
        let status = Command::new("/usr/bin/open")
            .arg("-g")
            .arg("-a")
            .arg(&application_path)
            .arg("--")
            .arg(&path)
            .status()
            .map_err(|err| format!("could not ask {application} to open {path}: {err}"))?;
        if !status.success() {
            return Err(format!("{application} refused {path} with {status}"));
        }
        return Ok(DocumentOpenReceipt {
            application,
            application_path,
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("OPEN OUTSIDE is available only in the macOS app".to_string())
    }
}

/// Google Chrome's own identifier on every Mac. A Mac finds the app by it wherever it is installed, under any folder
/// or name, so nothing here reads a path or assumes one.
#[cfg(target_os = "macos")]
const CHROME_BUNDLE_ID: &str = "com.google.Chrome";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutsideBrowser {
    /// The Mac's default browser by its application name ("Safari", "Google Chrome"), or None when macOS names none.
    pub default_name: Option<String>,
    /// Is Google Chrome installed on this Mac, found by its identifier?
    pub chrome: bool,
}

#[tauri::command]
pub fn outside_browser() -> OutsideBrowser {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWorkspace;
        use objc2_foundation::{NSString, NSURL};

        let workspace = NSWorkspace::sharedWorkspace();
        let default_name = NSURL::URLWithString(&NSString::from_str("https://dmux.invalid/"))
            .and_then(|address| workspace.URLForApplicationToOpenURL(&address))
            .and_then(|application| application.path())
            .and_then(|path| {
                let path = path.to_string();
                Path::new(&path)
                    .file_stem()
                    .map(|name| name.to_string_lossy().into_owned())
            })
            .filter(|name| !name.is_empty());
        let chrome = workspace
            .URLForApplicationWithBundleIdentifier(&NSString::from_str(CHROME_BUNDLE_ID))
            .is_some();
        return OutsideBrowser { default_name, chrome };
    }
    #[cfg(not(target_os = "macos"))]
    {
        OutsideBrowser {
            default_name: None,
            chrome: false,
        }
    }
}

/// Only a web address may leave for Chrome: an `http` or `https` address with no space in it, nothing else. A file,
/// a script or an app's own scheme is refused before anything runs.
fn chrome_may_open(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://")) && !lower.contains(char::is_whitespace)
}

/// Hand a web page to Google Chrome by its identifier, whatever the Mac's default browser is. The address goes to
/// `/usr/bin/open` as one argument after `--`, never through a shell. An error says Chrome is missing or refused, so
/// the webview can say one plain line and use the Mac's own browser instead.
#[tauri::command]
pub fn open_in_chrome(url: String) -> Result<(), String> {
    let address = url.trim();
    if !chrome_may_open(address) {
        return Err("only a web address can open in Chrome".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("-b")
            .arg(CHROME_BUNDLE_ID)
            .arg("--")
            .arg(address)
            .status()
            .map_err(|err| format!("could not ask Chrome to open the page: {err}"))?;
        if !status.success() {
            return Err("Chrome is not on this Mac, or it refused the page".to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("OPEN IN CHROME is available only in the macOS app".to_string())
    }
}

#[cfg(test)]
mod outside_browser_tests {
    use super::*;

    #[test]
    fn only_a_web_address_may_leave_for_chrome() {
        assert!(chrome_may_open("https://example.com/a?b=c"));
        assert!(chrome_may_open("HTTP://example.com"));
        assert!(!chrome_may_open("file:///etc/passwd"));
        assert!(!chrome_may_open("javascript:alert(1)"));
        assert!(!chrome_may_open("-a Calculator"));
        assert!(!chrome_may_open("https://example.com/a b"));
        assert!(!chrome_may_open(""));
    }

    #[test]
    fn a_refused_address_never_runs_open() {
        let got = open_in_chrome("file:///etc/passwd".to_string());
        assert_eq!(got, Err("only a web address can open in Chrome".to_string()));
    }
}

/// Open the seat's entry in AGENTS.md in `$EDITOR`, at its heading.
///
/// `repo` is already absolute, the webview expands `~` because it is the side
/// that knows the operator's home directory through Tauri's path API.
#[tauri::command(async)]
pub fn reveal_definition(repo: String, anchor: String) -> Result<DefinitionOutcome, String> {
    let found = probe(&repo);
    if !found.repo_exists {
        return Err(format!("no such directory on this Mac: {repo}"));
    }
    if !found.definition_exists {
        return Err(format!("no {DEFINITION_FILE} in {repo}"));
    }
    let path = found.definition_path;
    let line = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| anchor_line(&text, &anchor));

    let Some(spec) = editor_from_env() else {
        return Ok(DefinitionOutcome::Fallback {
            path,
            reason: "none of DMUX_EDITOR, VISUAL or EDITOR is set in this app's environment \
                     (a Finder or Dock launch inherits launchd's environment, not your shell's)"
                .to_string(),
        });
    };

    let mut words = spec.split_whitespace().map(str::to_string);
    // `editor_from_env` already rejected a blank value, so there is a first word.
    let program = words.next().unwrap_or_default();
    let extra: Vec<String> = words.collect();

    if is_terminal_editor(&program) {
        return Ok(DefinitionOutcome::Fallback {
            path,
            reason: format!(
                "{program} needs a terminal and DMUX has no window to give it — \
                 set DMUX_EDITOR to a windowed editor to open the definition there"
            ),
        });
    }

    let Some(bin) = resolve_program(&program) else {
        return Ok(DefinitionOutcome::Fallback {
            path,
            reason: format!(
                "{program} is not on this app's PATH (searched PATH and {})",
                FALLBACK_BIN_DIRS.join(", ")
            ),
        });
    };

    let jump = goto_args(&program, &path, line);
    let note = match (line, jump.jumped) {
        (None, _) => Some(format!(
            "No \"{anchor}\" heading in {DEFINITION_FILE} — {program} opened it at the top."
        )),
        (Some(_), false) => Some(format!(
            "DMUX does not know how to send {program} to a line — it opened {DEFINITION_FILE} at the top."
        )),
        (Some(_), true) => None,
    };

    Command::new(&bin)
        .args(extra)
        .args(&jump.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not start {}: {e}", bin.display()))?;

    Ok(DefinitionOutcome::Editor {
        editor: program,
        path,
        line: if jump.jumped { line } else { None },
        note,
    })
}

// ---------------------------------------------------------------------------
// The decisions, kept pure so they are testable without a Mac or an editor.
// ---------------------------------------------------------------------------

pub fn probe(repo: &str) -> RevealProbe {
    let root = Path::new(repo.trim_end_matches('/'));
    let definition = root.join(DEFINITION_FILE);
    RevealProbe {
        repo_exists: root.is_dir(),
        definition_exists: definition.is_file(),
        definition_path: definition.to_string_lossy().into_owned(),
    }
}

/// The 1-based line of the seat's heading, or `None` when AGENTS.md has none.
///
/// A heading, not any mention: the anchor is a seat name, and `sales` appears
/// in a dozen sentences of a file whose headings are what the operator wants to
/// land on. Case-insensitive because the anchor arrives lowercased.
pub fn anchor_line(text: &str, anchor: &str) -> Option<u32> {
    let needle = anchor.trim().to_lowercase();
    if needle.is_empty() {
        return None;
    }
    text.lines().enumerate().find_map(|(i, line)| {
        let trimmed = line.trim_start();
        if !trimmed.starts_with('#') {
            return None;
        }
        let heading = trimmed.trim_start_matches('#').trim().to_lowercase();

        (heading.contains(&needle)).then_some(i as u32 + 1)
    })
}

/// `DMUX_EDITOR` first, a GUI app's environment is not a login shell's, and
/// the operator may want DMUX to use a windowed editor while `EDITOR` stays
/// whatever their terminal wants. A variable that is present but blank is a
/// typo, not an instruction to run `""`.
fn editor_from_env() -> Option<String> {
    ["DMUX_EDITOR", "VISUAL", "EDITOR"]
        .iter()
        .filter_map(|var| std::env::var(var).ok())
        .map(|v| v.trim().to_string())
        .find(|v| !v.is_empty())
}

/// Editors that draw in a terminal. DMUX has no terminal to hand them: its own
/// panes are attached to lanes, and a windowless spawn would die instantly with
/// the operator seeing nothing at all.
pub fn is_terminal_editor(program: &str) -> bool {
    let name = Path::new(program)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    matches!(
        name.as_str(),
        "vi" | "vim" | "nvim" | "vis" | "nano" | "pico" | "micro" | "emacs" | "helix" | "hx"
            | "kak" | "joe" | "mg" | "ne" | "ed"
    )
}

/// The argv tail that opens `path`, at `line` where DMUX knows the editor's
/// syntax for it. `jumped` says whether the line actually made it in, so the
/// caller never claims an anchor it did not honour.
pub struct Goto {
    pub args: Vec<String>,
    pub jumped: bool,
}

pub fn goto_args(program: &str, path: &str, line: Option<u32>) -> Goto {
    let name = Path::new(program)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let Some(line) = line else {
        return Goto { args: vec![path.to_string()], jumped: false };
    };
    match name.as_str() {
        // VS Code and its forks.
        "code" | "code-insiders" | "codium" | "vscodium" | "cursor" | "windsurf" | "positron" => Goto {
            args: vec!["--goto".to_string(), format!("{path}:{line}")],
            jumped: true,
        },
        // Sublime Text, Zed and Nova all take the same `file:line`.
        "subl" | "sublime_text" | "zed" | "nova" => Goto {
            args: vec![format!("{path}:{line}")],
            jumped: true,
        },
        "bbedit" => Goto {
            args: vec![format!("+{line}"), path.to_string()],
            jumped: true,
        },
        "mate" => Goto {
            args: vec!["-l".to_string(), line.to_string(), path.to_string()],
            jumped: true,
        },
        // An editor DMUX has never heard of still opens the file. Guessing a
        // flag at it could open a second empty buffer named `+42`.
        _ => Goto { args: vec![path.to_string()], jumped: false },
    }
}

/// Where a program is looked for when `PATH` does not have it, the same
/// lesson `dmux-pty` learned about `mosh`: a Finder or Dock launch inherits
/// launchd's `PATH`, which has no Homebrew in it. That crate keeps its resolver
/// private to the lane transport; this is the editor's, and twelve lines is a
/// cheaper coupling than a shared one.
const FALLBACK_BIN_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

fn resolve_program(program: &str) -> Option<PathBuf> {
    if program.contains('/') {
        let direct = PathBuf::from(program);
        return is_executable(&direct).then_some(direct);
    }
    let mut dirs: Vec<PathBuf> = match std::env::var_os("PATH") {
        Some(path) => std::env::split_paths(&path).collect(),
        None => Vec::new(),
    };
    dirs.extend(FALLBACK_BIN_DIRS.iter().map(PathBuf::from));
    dirs.into_iter()
        .map(|dir| dir.join(program))
        .find(|candidate| is_executable(candidate))
}

fn is_executable(p: &Path) -> bool {
    if !p.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return std::fs::metadata(p)
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false);
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AGENTS: &str = "# Estate\n\nSales is mentioned here, in prose.\n\n## Sales\n\nThe seat.\n\n## Auditor\n";

    #[test]
    fn anchor_finds_the_heading_not_the_first_mention() {
        // Line 3 says "Sales" and is not a heading; line 5 is.
        assert_eq!(anchor_line(AGENTS, "sales"), Some(5));
    }

    #[test]
    fn anchor_is_case_insensitive_and_reports_absence_honestly() {
        assert_eq!(anchor_line(AGENTS, "AUDITOR"), Some(9));
        assert_eq!(anchor_line(AGENTS, "twite"), None);
        assert_eq!(anchor_line(AGENTS, "   "), None);
    }

    #[test]
    fn terminal_editors_are_recognised_through_an_absolute_path() {
        assert!(is_terminal_editor("nvim"));
        assert!(is_terminal_editor("/opt/homebrew/bin/nvim"));
        assert!(!is_terminal_editor("code"));
        assert!(!is_terminal_editor("/Applications/Zed.app/Contents/MacOS/zed"));
    }

    #[test]
    fn goto_args_carry_the_line_in_each_editor_s_own_syntax() {
        let code = goto_args("code", "/r/AGENTS.md", Some(12));
        assert_eq!(code.args, vec!["--goto".to_string(), "/r/AGENTS.md:12".to_string()]);
        assert!(code.jumped);

        let zed = goto_args("zed", "/r/AGENTS.md", Some(3));
        assert_eq!(zed.args, vec!["/r/AGENTS.md:3".to_string()]);
        assert!(zed.jumped);

        let bbedit = goto_args("bbedit", "/r/AGENTS.md", Some(7));
        assert_eq!(bbedit.args, vec!["+7".to_string(), "/r/AGENTS.md".to_string()]);
        assert!(bbedit.jumped);
    }

    /// The honesty case: an unknown editor still opens the file, and says it
    /// did not jump, never a claimed anchor DMUX did not deliver.
    #[test]
    fn an_unknown_editor_opens_the_file_and_admits_it_did_not_jump() {
        let g = goto_args("acme", "/r/AGENTS.md", Some(12));
        assert_eq!(g.args, vec!["/r/AGENTS.md".to_string()]);
        assert!(!g.jumped);

        let no_line = goto_args("code", "/r/AGENTS.md", None);
        assert_eq!(no_line.args, vec!["/r/AGENTS.md".to_string()]);
        assert!(!no_line.jumped);
    }

    #[test]
    fn probe_reports_what_is_there_and_what_is_not() {
        let dir = std::env::temp_dir().join(format!("dmux-reveal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = dir.to_string_lossy().into_owned();

        let empty = probe(&repo);
        assert!(empty.repo_exists);
        assert!(!empty.definition_exists);
        assert!(empty.definition_path.ends_with("/AGENTS.md"));

        std::fs::write(dir.join(DEFINITION_FILE), AGENTS).unwrap();
        let full = probe(&repo);
        assert!(full.repo_exists && full.definition_exists);

        // A path that is not there is not there, never optimistically true.
        let missing = probe(&format!("{repo}/nope"));
        assert!(!missing.repo_exists && !missing.definition_exists);

        std::fs::remove_dir_all(&dir).ok();
    }

    /// The download half of the reveal: a folder that did not exist is made, the
    /// bytes land, a second identical write is done rather than an error, and a
    /// file with DIFFERENT bytes is refused by name.
    #[test]
    fn place_bytes_creates_the_folder_and_refuses_to_overwrite_a_different_file() {
        let dir = std::env::temp_dir().join(format!("dmux-place-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();

        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Downloads/exports/end-frame.mp4");
        let written = download::save(&dir, &file, b"a film").unwrap();
        assert_eq!(written, file.to_string_lossy());
        assert_eq!(std::fs::read(&file).unwrap(), b"a film");

        // The same bytes again is done, not an error: two presses are common.
        assert!(download::save(&dir, &file, b"a film").is_ok());

        let err = download::save(&dir, &file, b"another film").unwrap_err();
        assert!(err.contains("will not overwrite"), "{err}");
        assert!(err.contains("end-frame.mp4"), "{err}");

        assert_eq!(std::fs::read(&file).unwrap(), b"a film");

        // Nothing is left of the temporary name.
        let leftovers: Vec<_> = std::fs::read_dir(file.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains("dmux-part"))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn media_file_copy_refuses() {
        assert_eq!(media_file_copy(), Err("SIMUX has no project media folder on this Mac."));
    }

    /// THE COPY REUSES `place_bytes`, so its rules are the download's rules.
    /// Proven rather than asserted: the same bytes already there answer as done
    /// (two presses), and different bytes are refused rather than overwritten.
    #[test]
    fn the_copy_body_answers_a_second_press_and_never_overwrites_a_different_file() {
        let dir = std::env::temp_dir().join(format!("dmux-copy-body-{}", std::process::id()));
        let to = dir.join("Downloads/exports").join("end-frame.mp4");
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();

        // First copy lands and creates nothing else.
        assert!(download::save(&dir, &to, b"a film").is_ok());
        assert_eq!(std::fs::read(&to).unwrap(), b"a film");

        // Second press with the same bytes is done, not an error.
        assert!(download::save(&dir, &to, b"a film").is_ok());

        let err = download::save(&dir, &to, b"another film").unwrap_err();
        assert!(err.contains("will not overwrite"), "{err}");
        assert_eq!(std::fs::read(&to).unwrap(), b"a film");

        std::fs::remove_dir_all(&dir).ok();
    }

    /// THE FENCE IS ON THE COMMAND. A twin path is computed in the webview, and
    /// a wrong one must not be able to put bytes anywhere the app can reach.
    #[test]
    fn no_project_media_root_is_assumed() {
        assert!(write_media_file("/tmp/dmux-fence.mp4".to_string(), "AAAA".to_string()).is_err());
        assert!(!Path::new("/tmp/dmux-fence.mp4").exists());
    }

    #[test]
    fn the_write_root_admits_his_downloads_and_still_refuses_its_lookalikes() {
        let home = Path::new("/Users/tester");
        assert!(under_downloads_of(home, Path::new("/Users/tester/Downloads/end-frame.mp4")));
        assert!(under_downloads_of(home, Path::new("/Users/tester/Downloads/round 3/a b.mp4")));

        // THE TRAILING SEPARATOR IS WHAT REFUSES THESE. A prefix test without
        // it lets a sibling folder wear the root's name.
        assert!(!under_downloads_of(home, Path::new("/Users/tester/Downloads-old/a.mp4")));
        assert!(!under_downloads_of(home, Path::new("/Users/tester/DownloadsEvil/a.mp4")));
        // The folder itself is not a file inside it.
        assert!(!under_downloads_of(home, Path::new("/Users/tester/Downloads")));
        // A climb out is refused here exactly as it is under the media root.
        assert!(!under_downloads_of(home, Path::new("/Users/tester/Downloads/../.ssh/id")));
        // Another account's Downloads is not his.
        assert!(!under_downloads_of(home, Path::new("/Users/someone/Downloads/a.mp4")));

        // BOTH ROOTS, ONE PREDICATE, and everything else still refused.
        assert!(!under_downloads_of(home, Path::new(
            "/Users/tester/Documents/sample-projects/clients/x/y.mp4"
        )));
        assert!(!under_downloads_of(home, Path::new("/tmp/a.mp4")));
        assert!(!under_downloads_of(home, Path::new("/Users/tester/Documents/other/a.mp4")));
    }

    /// A GUARD THAT CANNOT READ ITS OWN VALUE MUST REFUSE, and this arm FOUND
    /// the hole rather than confirming it was absent. An unset `HOME` was
    /// already refused by the `None` branch. An EMPTY one was not: it made the
    /// prefix the bare `Downloads/`, and the relative path `Downloads/a.mp4`
    /// walked straight through. The predicate now requires both paths to be
    /// absolute, which is a check the hardcoded media root never needed.
    #[test]
    fn an_empty_home_is_a_refusal_and_not_a_bare_downloads_prefix() {
        assert!(!under_downloads_of(Path::new(""), Path::new("Downloads/a.mp4")));
        assert!(!under_downloads_of(Path::new(""), Path::new("/tmp/a.mp4")));
        // A relative destination is refused even under a good home.
        assert!(!under_downloads_of(Path::new("/Users/tester"), Path::new("Downloads/a.mp4")));
        // And a relative home cannot admit anything at all.
        assert!(!under_downloads_of(Path::new("Users/operator"), Path::new("/Users/tester/Downloads/a.mp4")));
    }

    #[test]
    fn place_bytes_refuses_a_relative_path() {
        let err = download::save(Path::new("/home/tester"), Path::new("exports/film.mp4"), b"x").unwrap_err();
        assert!(err.contains("Downloads folder"), "{err}");
    }

    /// The reveal is of a FILE. A folder at the path is not a yes, because the
    /// download fallback behind it would then never run.
    #[test]
    fn saving_media_refuses_linked_folders_and_keeps_one_complete_file() {
        let home = std::env::temp_dir().join(format!("simux-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join("Downloads")).unwrap();
        std::fs::create_dir(home.join("other")).unwrap();
        std::os::unix::fs::symlink(home.join("other"), home.join("Downloads/link")).unwrap();
        assert!(download::save(&home, &home.join("Downloads/link/image"), b"image").is_err());
        assert!(!home.join("other/image").exists());
        let target = home.join("Downloads/image");
        std::thread::scope(|scope| {
            let first = scope.spawn(|| download::save(&home, &target, b"first"));
            let second = scope.spawn(|| download::save(&home, &target, b"second"));
            assert_ne!(first.join().unwrap().is_ok(), second.join().unwrap().is_ok());
        });
        let saved = std::fs::read(&target).unwrap();
        assert!(saved == b"first" || saved == b"second");
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn media_file_present_answers_for_a_file_and_not_for_a_folder() {
        let dir = std::env::temp_dir().join(format!("dmux-present-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!media_file_present(dir.to_string_lossy().into_owned()));
        let file = dir.join("frame.png");
        assert!(!media_file_present(file.to_string_lossy().into_owned()));
        std::fs::write(&file, b"png").unwrap();
        assert!(media_file_present(file.to_string_lossy().into_owned()));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn reveal_file_refuses_a_path_that_is_not_a_file() {
        let err = reveal_file("/nonexistent-dmux-film.mp4".to_string()).unwrap_err();
        assert!(err.contains("no such file"), "{err}");
    }

    #[test]
    fn reveal_definition_names_the_thing_that_is_actually_missing() {
        let err = reveal_definition("/nonexistent-dmux-repo".into(), "sales".into()).unwrap_err();
        assert!(err.contains("/nonexistent-dmux-repo"), "{err}");
        assert!(err.contains("no such directory"), "{err}");
    }
}

#[tauri::command(async)]
pub fn fetch_remote_file(
    app: tauri::AppHandle,
    host: String,
    path: String,
    prior: Option<dmux_pty::SavedPrior>,
) -> Result<dmux_pty::RemoteFetch, String> {
    let home = std::env::var("HOME").map_err(|_| "this Mac has no HOME to find Downloads under".to_string())?;
    let downloads = Path::new(&home).join("Downloads");
    let asked = std::time::Instant::now();
    /* The bytes the stream had reached, read beside it, so a save that stops part way says how far it got. */
    let seen = std::sync::Arc::new(std::sync::Mutex::new(None));
    let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let watcher = {
        let (seen, done, host, path) = (seen.clone(), done.clone(), host.clone(), path.clone());
        std::thread::spawn(move || {
            while !done.load(std::sync::atomic::Ordering::SeqCst) {
                if let Some(now) = dmux_pty::docfetch::fetch_progress(&host, &path) {
                    *seen.lock().unwrap_or_else(|e| e.into_inner()) = Some(now);
                }
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
        })
    };
    let fetched = dmux_pty::fetch_file_reusing(&host, &path, &downloads, prior.as_ref());
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    let _ = watcher.join();
    let last = *seen.lock().unwrap_or_else(|e| e.into_inner());
    let outcome = dmux_pty::docfetch::save_outcome(&fetched, last);
    let line = dmux_pty::docfetch::doc_fetch_line(
        &crate::launchmeter::journal_now(),
        dmux_pty::docfetch::FetchRoute::Save,
        &path,
        &outcome,
        asked.elapsed(),
        std::time::Duration::ZERO,
    );
    crate::launchmeter::journal_append(&app, &line);
    Ok(fetched)
}

/// Read progress from the active document transfer.
#[tauri::command]
pub fn fetch_progress(host: String, path: String) -> Option<dmux_pty::docfetch::FetchProgress> {
    dmux_pty::docfetch::fetch_progress(&host, &path)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeliveryProbe {
    File,
    Folder,
    /// Nothing is there, or the path is not absolute and so names nothing.
    Missing { detail: String },
    /// Something may be there and macOS refused to let DMUX look.
    Fenced { detail: String },
}

pub fn probe_delivery(path: &Path) -> DeliveryProbe {
    if !path.is_absolute() {
        return DeliveryProbe::Missing { detail: format!("not an absolute path: {}", path.display()) };
    }
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => DeliveryProbe::File,
        Ok(meta) if meta.is_dir() => DeliveryProbe::Folder,
        Ok(_) => DeliveryProbe::Missing {
            detail: format!("{} is neither a file nor a folder", path.display()),
        },
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => DeliveryProbe::Fenced {
            detail: format!("macOS will not let DMUX read {}: {err}", path.display()),
        },
        Err(err) => DeliveryProbe::Missing {
            detail: format!("no such file or folder on this Mac: {} ({err})", path.display()),
        },
    }
}

#[tauri::command(async)]
pub fn delivery_probe(path: String) -> DeliveryProbe {
    probe_delivery(Path::new(&path))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PdfProbe {
    Pdf,
    /// Something is there and it is not a PDF: a folder, or a file whose bytes
    /// do not start with `%PDF-`.
    NotPdf { detail: String },
    Missing { detail: String },
    Fenced { detail: String },
    /// The file is there and its first bytes could not be read.
    Unreadable { detail: String },
}

/// The five bytes every PDF starts with.
const PDF_SIGNATURE: &[u8; 5] = b"%PDF-";

pub fn probe_pdf(path: &Path) -> PdfProbe {
    match probe_delivery(path) {
        DeliveryProbe::File => {}
        DeliveryProbe::Folder => {
            return PdfProbe::NotPdf { detail: format!("{} is a folder", path.display()) }
        }
        DeliveryProbe::Missing { detail } => return PdfProbe::Missing { detail },
        DeliveryProbe::Fenced { detail } => return PdfProbe::Fenced { detail },
    }
    let mut head = [0u8; 5];
    let read = std::fs::File::open(path).and_then(|mut file| {
        use std::io::Read;
        file.read_exact(&mut head)
    });
    match read {
        Ok(()) if &head == PDF_SIGNATURE => PdfProbe::Pdf,
        Ok(()) => PdfProbe::NotPdf {
            detail: format!("{} does not start with the PDF signature", path.display()),
        },
        Err(err) if err.kind() == std::io::ErrorKind::UnexpectedEof => PdfProbe::NotPdf {
            detail: format!("{} is shorter than the PDF signature", path.display()),
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => PdfProbe::Missing {
            detail: format!("no such file on this Mac: {} ({err})", path.display()),
        },
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => PdfProbe::Fenced {
            detail: format!("macOS will not let DMUX read {}: {err}", path.display()),
        },
        Err(err) => PdfProbe::Unreadable {
            detail: format!("could not read the start of {}: {err}", path.display()),
        },
    }
}

#[tauri::command(async)]
pub fn pdf_probe(path: String) -> PdfProbe {
    probe_pdf(Path::new(&path))
}

/// What the Mac side Download did: where the copy landed, or which kind of
/// thing stopped it. The probe's words plus `disk`, so the row's sentence is
/// chosen by the variant and never by the detail's wording.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LocalCopy {
    Saved { path: String, bytes: u64, archived: bool },
    Missing { detail: String },
    Fenced { detail: String },
    Disk { detail: String },
}

const TAR: &str = "/usr/bin/tar";

/// Is `path` inside `home`, with no climb out of it? The home is a PARAMETER
/// for the reason `under_downloads_of` gives: a test that set `HOME` would race
/// every other test in this binary for the same variable. The filesystem root
/// is never a home, and a relative or empty home admits nothing.
fn under_home_of(home: &Path, path: &Path) -> bool {
    if !home.is_absolute() || home.parent().is_none() || !path.is_absolute() {
        return false;
    }
    let mut prefix = home.to_string_lossy().trim_end_matches('/').to_string();
    prefix.push('/');
    path.to_string_lossy().starts_with(&prefix)
        && !path.components().any(|c| matches!(c, std::path::Component::ParentDir))
}

fn read_fault(err: &std::io::Error, detail: String) -> LocalCopy {
    match err.kind() {
        std::io::ErrorKind::NotFound => LocalCopy::Missing { detail },
        std::io::ErrorKind::PermissionDenied => LocalCopy::Fenced { detail },
        _ => LocalCopy::Disk { detail },
    }
}

fn write_fault(err: &std::io::Error, detail: String) -> LocalCopy {
    match err.kind() {
        std::io::ErrorKind::PermissionDenied => LocalCopy::Fenced { detail },
        _ => LocalCopy::Disk { detail },
    }
}

/// Reserve a new Downloads file with exclusive creation. Retry if another writer takes the name.
fn claim_download(dir: &Path, path: &str, folder: bool) -> Result<(PathBuf, std::fs::File), LocalCopy> {
    for _ in 0..16 {
        let dest = dmux_pty::fetch_dest(dir, path, folder);
        if let Some(detail) = dmux_pty::press_wall::copy_downloads_refusal(&dest) { return Err(LocalCopy::Fenced { detail }); }
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
            Ok(file) => return Ok((dest, file)),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => {
                return Err(write_fault(&err, format!("could not write {}: {err}", dest.display())))
            }
        }
    }
    Err(LocalCopy::Disk { detail: format!("no free name was left in {}", dir.display()) })
}

fn copy_file_bytes(source: &Path, mut into: std::fs::File) -> Result<(), LocalCopy> {
    let mut from = std::fs::File::open(source)
        .map_err(|err| read_fault(&err, format!("could not read {}: {err}", source.display())))?;
    std::io::copy(&mut from, &mut into)
        .map_err(|err| write_fault(&err, format!("could not copy {}: {err}", source.display())))?;
    Ok(())
}

fn pack_folder(source: &Path, into: std::fs::File) -> Result<(), LocalCopy> {
    let (Some(parent), Some(name)) = (source.parent(), source.file_name()) else {
        return Err(LocalCopy::Missing { detail: format!("no folder name in {}", source.display()) });
    };
    let child = Command::new(TAR)
        .arg("czf")
        .arg("-")
        .arg("-C")
        .arg(parent)
        .arg("--")
        .arg(name)
        .stdin(Stdio::null())
        .stdout(Stdio::from(into))
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| LocalCopy::Disk { detail: format!("could not start {TAR}: {err}") })?;
    let out = child.wait_with_output().map_err(|err| LocalCopy::Disk {
        detail: format!("lost {TAR} while it packed {}: {err}", source.display()),
    })?;
    if out.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&out.stderr);
    let said = said.lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("");
    Err(LocalCopy::Disk {
        detail: format!("{TAR} could not pack {} ({}): {said}", source.display(), out.status),
    })
}

pub fn copy_to_downloads_of(home: &Path, source: &Path) -> LocalCopy {
    if !under_home_of(home, source) {
        return LocalCopy::Fenced {
            detail: format!(
                "DMUX copies into Downloads only from inside your home folder, not from {}",
                source.display()
            ),
        };
    }
    let folder = match probe_delivery(source) {
        DeliveryProbe::File => false,
        DeliveryProbe::Folder => true,
        DeliveryProbe::Missing { detail } => return LocalCopy::Missing { detail },
        DeliveryProbe::Fenced { detail } => return LocalCopy::Fenced { detail },
    };
    let downloads = home.join("Downloads");
    if folder && downloads.starts_with(source) {
        return LocalCopy::Fenced {
            detail: format!(
                "{} holds your Downloads folder, so DMUX will not pack it into itself",
                source.display()
            ),
        };
    }
    if let Err(err) = std::fs::create_dir_all(&downloads) {
        return write_fault(&err, format!("could not make {}: {err}", downloads.display()));
    }
    let (dest, file) = match claim_download(&downloads, &source.to_string_lossy(), folder) {
        Ok(claimed) => claimed,
        Err(fault) => return fault,
    };
    let written = if folder { pack_folder(source, file) } else { copy_file_bytes(source, file) };
    if let Err(fault) = written {
        /* A FAILED COPY LEAVES NOTHING WEARING THE NAME, the rule `fetch_file`
           keeps for a failed pull: a truncated PDF that opens as corrupt is
           worse than no file at all. */
        let _ = std::fs::remove_file(&dest);
        return fault;
    }
    let bytes = std::fs::metadata(&dest).map(|meta| meta.len()).unwrap_or(0);
    LocalCopy::Saved { path: dest.to_string_lossy().into_owned(), bytes, archived: folder }
}

#[tauri::command(async)]
pub fn copy_to_downloads(path: String) -> LocalCopy {
    match std::env::var_os("HOME") {
        Some(home) => copy_to_downloads_of(Path::new(&home), Path::new(&path)),
        /* NO HOME IS A REFUSAL, as it is for the write root above: a guard that
           cannot read the value it guards on must say no. */
        None => LocalCopy::Fenced {
            detail: "this Mac has no HOME, so DMUX cannot find your Downloads folder".to_string(),
        },
    }
}

#[cfg(test)]
mod delivery_door_tests {
    use super::*;

    fn scratch_home(tag: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("dmux-door-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        home
    }

    fn put(path: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn the_probe_tells_a_file_a_folder_and_an_absence_apart() {
        let home = scratch_home("probe");
        let file = home.join("Documents/sample-projects/agreement.pdf");
        put(&file, b"%PDF");
        assert_eq!(probe_delivery(&file), DeliveryProbe::File);
        assert_eq!(probe_delivery(file.parent().unwrap()), DeliveryProbe::Folder);
        match probe_delivery(&home.join("Documents/nothing.pdf")) {
            DeliveryProbe::Missing { detail } => assert!(detail.contains("no such file or folder"), "{detail}"),
            other => panic!("an absent path was not called missing: {other:?}"),
        }
        // A relative path names nothing, whatever the working folder holds.
        assert!(matches!(probe_delivery(Path::new("Documents/agreement.pdf")), DeliveryProbe::Missing { .. }));
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn a_file_on_his_mac_lands_in_downloads_under_a_new_name_and_never_over_one() {
        let home = scratch_home("copy");
        let source = home.join(
            "Documents/sample-projects/clients/acme/agreements/PF-2026-003-acme-paid-media.pdf",
        );
        put(&source, b"the pro forma");

        let his = home.join("Downloads/PF-2026-003-acme-paid-media.pdf");
        put(&his, b"something he kept");

        match copy_to_downloads_of(&home, &source) {
            LocalCopy::Saved { path, bytes, archived } => {
                assert!(path.ends_with("/Downloads/PF-2026-003-acme-paid-media-2.pdf"), "{path}");
                assert_eq!(bytes, 13);
                assert!(!archived);
                assert_eq!(std::fs::read(&path).unwrap(), b"the pro forma");
            }
            other => panic!("expected a copy in Downloads, got {other:?}"),
        }
        assert_eq!(std::fs::read(&his).unwrap(), b"something he kept", "his file was overwritten");
        assert_eq!(std::fs::read(&source).unwrap(), b"the pro forma", "the source was touched");

        // A SECOND PRESS TAKES THE NEXT NUMBER rather than replacing the first.
        match copy_to_downloads_of(&home, &source) {
            LocalCopy::Saved { path, .. } => {
                assert!(path.ends_with("/Downloads/PF-2026-003-acme-paid-media-3.pdf"), "{path}")
            }
            other => panic!("expected a second copy, got {other:?}"),
        }
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn a_folder_on_his_mac_lands_in_downloads_as_one_tgz() {
        let home = scratch_home("pack");
        let folder = home.join("Documents/sample-projects/deliver/MOTION1");
        put(&folder.join("a.txt"), b"alpha");
        let path = match copy_to_downloads_of(&home, &folder) {
            LocalCopy::Saved { path, bytes, archived } => {
                assert!(path.ends_with("/Downloads/MOTION1.tgz"), "{path}");
                assert!(bytes > 0);
                assert!(archived);
                path
            }
            other => panic!("expected an archived folder, got {other:?}"),
        };
        let listing = Command::new(TAR).arg("tzf").arg(&path).output().unwrap();
        let listed = String::from_utf8_lossy(&listing.stdout);
        assert!(listed.contains("MOTION1/a.txt"), "{listed}");
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn the_copy_reads_only_from_his_home_and_writes_only_into_his_downloads() {
        let home = scratch_home("fence");
        let inside = home.join("Documents/agreement.pdf");
        put(&inside, b"%PDF");

        let outside = std::env::temp_dir().join(format!("dmux-door-outside-{}.pdf", std::process::id()));
        std::fs::write(&outside, b"%PDF").unwrap();
        match copy_to_downloads_of(&home, &outside) {
            LocalCopy::Fenced { detail } => assert!(detail.contains("only from inside your home folder"), "{detail}"),
            other => panic!("a source outside home was not fenced: {other:?}"),
        }
        assert!(!home.join("Downloads").exists(), "a refused copy made Downloads");
        std::fs::remove_file(&outside).ok();

        // A climb out, a relative source and an empty or relative home are refused.
        let climb = home.join("Documents/../../etc/hosts");
        assert!(matches!(copy_to_downloads_of(&home, &climb), LocalCopy::Fenced { .. }));
        assert!(matches!(copy_to_downloads_of(&home, Path::new("Documents/agreement.pdf")), LocalCopy::Fenced { .. }));
        assert!(matches!(copy_to_downloads_of(Path::new(""), &inside), LocalCopy::Fenced { .. }));
        assert!(matches!(copy_to_downloads_of(Path::new("/"), &inside), LocalCopy::Fenced { .. }));

        // Packing the folder that holds Downloads is refused, not recursed into.
        std::fs::create_dir_all(home.join("Downloads")).unwrap();
        assert!(matches!(copy_to_downloads_of(&home, &home.join("Downloads")), LocalCopy::Fenced { .. }));

        // A missing file is MISSING, never a fence and never a disk fault.
        assert!(matches!(
            copy_to_downloads_of(&home, &home.join("Documents/nothing.pdf")),
            LocalCopy::Missing { .. }
        ));

        // AND THE WRITE SIDE STAYS FENCED: the media writer still refuses a
        // path outside its two roots, whatever the copy may now do.
        assert!(write_media_file("/tmp/dmux-door-fence.pdf".to_string(), "AAAA".to_string()).is_err());
        assert!(!Path::new("/tmp/dmux-door-fence.pdf").exists());
        std::fs::remove_dir_all(&home).ok();
    }

    /// THE FINDER DOOR REVEALS A FILE WHEREVER IT LIVES, ~/Documents included,
    /// so `reveal_file`'s only gate is that the path is a file. A real file
    /// outside Downloads passes that gate and reaches the platform step, which
    /// off a Mac is the macOS only refusal and never "no such file" or a root.
    /// Not run on a Mac, where the same call would open a Finder window.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn reveal_file_reveals_a_file_wherever_it_lives_and_is_not_fenced_to_downloads() {
        let home = scratch_home("reveal");
        let file = home.join("Documents/sample-projects/agreement.pdf");
        put(&file, b"%PDF");
        let err = reveal_file(file.to_string_lossy().into_owned()).unwrap_err();
        assert!(err.contains("only in the macOS app"), "{err}");
        assert!(!err.contains("no such file"), "{err}");
        std::fs::remove_dir_all(&home).ok();
    }
}

/// VIEW IN DMUX FRAMES A PDF ONLY WHEN ITS BYTES ARE ONE, so a file named .pdf
/// that holds a page is never served as a page inside the app.
#[cfg(test)]
mod pdf_probe_tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dmux-pdf-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_file_that_starts_with_the_signature_is_a_pdf() {
        let dir = scratch("real");
        let file = dir.join("agreement.pdf");
        std::fs::write(&file, b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n").unwrap();
        assert_eq!(probe_pdf(&file), PdfProbe::Pdf);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_page_named_pdf_is_not_a_pdf_and_neither_is_a_stub() {
        let dir = scratch("page");
        let page = dir.join("agreement.pdf");
        std::fs::write(&page, b"<html><script>alert(1)</script></html>").unwrap();
        match probe_pdf(&page) {
            PdfProbe::NotPdf { detail } => {
                assert!(detail.contains("does not start with the PDF signature"), "{detail}")
            }
            other => panic!("a page named .pdf was not refused: {other:?}"),
        }
        let short = dir.join("short.pdf");
        std::fs::write(&short, b"%PD").unwrap();
        assert!(matches!(probe_pdf(&short), PdfProbe::NotPdf { .. }));
        let empty = dir.join("empty.pdf");
        std::fs::write(&empty, b"").unwrap();
        assert!(matches!(probe_pdf(&empty), PdfProbe::NotPdf { .. }));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_folder_an_absence_and_a_relative_path_are_each_named() {
        let dir = scratch("shapes");
        let folder = dir.join("MOTION1.pdf");
        std::fs::create_dir_all(&folder).unwrap();
        assert!(matches!(probe_pdf(&folder), PdfProbe::NotPdf { .. }));
        assert!(matches!(probe_pdf(&dir.join("nothing.pdf")), PdfProbe::Missing { .. }));
        assert!(matches!(probe_pdf(Path::new("agreement.pdf")), PdfProbe::Missing { .. }));
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A file DMUX may see but not open is a fence, never "missing" and never
    /// "not a PDF". Unix permissions stand in for the macOS privacy refusal.
    #[cfg(unix)]
    #[test]
    fn a_file_dmux_may_not_open_is_fenced() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("fence");
        let file = dir.join("locked.pdf");
        std::fs::write(&file, b"%PDF-1.7").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o000)).unwrap();
        let probe = probe_pdf(&file);
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        std::fs::remove_dir_all(&dir).ok();
        assert!(matches!(probe, PdfProbe::Fenced { .. }), "{probe:?}");
    }
}
