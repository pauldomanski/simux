//! A PRESS BUILD ONLY: This Mac's tools hidden on purpose, so setup's missing
//! tool screens can be pressed on a Mac that has those tools.
//!
//! Compiled only with the cargo feature `press` (src-tauri's `press` turns on
//! this crate's). No shipped build carries it: without the feature this file is
//! not compiled, nothing reads `DMUX_PRESS_HIDE`, and This Mac's environment is
//! exactly [`crate::transport::local_env_for`]'s, which a test holds.
//!
//! `DMUX_PRESS_HIDE` is a comma list of words, read when This Mac's
//! environment is built (every probe, plan and install `dmux-host` runs, every
//! local command and lane attach, so everything setup's S3 and S4 read):
//!
//! - `tmux`, `claude`, `codex`: every folder on the PATH outside the home
//!   folder that holds that program is left off the PATH, and
//!   `DMUX_HOST_ELSEWHERE` is set empty, so `dmux-host` does not find the
//!   hidden copy in its list of other places either. The home folder's own
//!   folders stay: a press runs on an empty sandbox home, where they hold only
//!   what the press itself installs, so S4's install is found afterwards. The
//!   system folders (`/usr/bin`, `/bin`, `/usr/sbin`, `/sbin`) always stay,
//!   because nothing on This Mac runs without them; a tool there cannot be
//!   hidden, and the press says so by finding it.
//! - `clt`: Apple's command line tools. A folder holding one `xcode-select`
//!   that answers as it does on a Mac without them goes first on the PATH, so
//!   `dmux-host` (its shell preamble and its Python) reads Apple's tools as
//!   missing and Apple's `git` and `python3` as the stubs they are there.
//!
//! Any other word is ignored. Only existing `dmux-host` overrides are used
//! (the PATH it is handed and `DMUX_HOST_ELSEWHERE`), so the host runtime
//! itself has no press code for this.

use std::cell::RefCell;
use std::path::Path;

/// The variable a press sets on the press app. launch.sh passes it as
/// `DMUX_PRESS_HIDE` from its own `PRESS_HIDE`.
pub const PRESS_HIDE_ENV: &str = "DMUX_PRESS_HIDE";

/// The `dmux-host` override that replaces its list of other places to look.
pub const HOST_ELSEWHERE_ENV: &str = "DMUX_HOST_ELSEWHERE";

/// Folders that stay on the PATH whatever is hidden.
pub const NEVER_HIDDEN: &[&str] = &["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/// The words a press may hide, and the program each hides.
const WORDS: &[(&str, &str)] = &[("tmux", "tmux"), ("claude", "claude"), ("codex", "codex")];

thread_local! {
    /// Tests only: the hide list on this thread, or `Some(None)` for none,
    /// so a test never sets the process's environment for its siblings.
    static HIDE_FOR_TEST: RefCell<Option<Option<String>>> = const { RefCell::new(None) };
}

/// Tests only: force the hide list on this thread. `None` goes back to the
/// process's own `DMUX_PRESS_HIDE`.
#[doc(hidden)]
pub fn set_hide_for_test(value: Option<Option<String>>) {
    HIDE_FOR_TEST.with(|slot| *slot.borrow_mut() = value);
}

/// The hide list this process was started with.
pub fn hide_value() -> Option<String> {
    if let Some(forced) = HIDE_FOR_TEST.with(|slot| slot.borrow().clone()) {
        return forced;
    }
    std::env::var(PRESS_HIDE_ENV).ok()
}

/// The words of a hide list that this build knows, in the list's order, once.
pub fn hide_words(value: &str) -> Vec<&'static str> {
    let mut words: Vec<&'static str> = Vec::new();
    for word in value.split(',').map(str::trim) {
        let known = ["clt", "tmux", "claude", "codex"].into_iter().find(|w| *w == word);
        if let Some(word) = known {
            if !words.contains(&word) {
                words.push(word);
            }
        }
    }
    words
}

/// One line for the app's log at start, so a press can tell a press build
/// from a shipped one before it reads a single screen.
pub fn announce() -> String {
    let value = hide_value().unwrap_or_default();
    let words = hide_words(&value);
    format!("DMUX_PRESS_BUILD hide={}", if words.is_empty() { "none".to_string() } else { words.join(",") })
}

/// How long a press build's sign in waits before it stops it: 60 minutes.
/// A press drives a real account sign in, and the human step in it can take
/// longer than the ten minutes every shipped build waits (`SIGN_IN_TIMEOUT_MS`
/// in src/components/onboarding/seats/signin.ts, which stays the default).
/// The app's `press_sign_in_wait_ms` command answers this only in a press
/// build; every other build answers nothing and the webview keeps its own.
/// The steward's ruling of 3 Oct 2026, 09:24:57Z.
pub const SIGN_IN_WAIT_MS: u64 = 60 * 60_000;

/// The words a press build's log starts with, and so the words its binary
/// carries. No shipped build compiles this file, so a release binary that
/// holds them is a press build shipped by mistake; the ship's release proof
/// greps for them.
pub const SIGN_IN_WAIT_MARKER: &str = "DMUX_PRESS_SIGN_IN_WAIT_60_MIN";

/// One line for the app's log at start, beside [`announce`]: a press can read
/// that this build waits 60 minutes for a sign in before it starts one.
pub fn sign_in_wait_line() -> String {
    format!("{SIGN_IN_WAIT_MARKER} ms={SIGN_IN_WAIT_MS}")
}

fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
}

fn inside(dir: &str, home: Option<&str>) -> bool {
    match home {
        Some(home) if !home.is_empty() => dir == home || dir.starts_with(&format!("{home}/")),
        _ => false,
    }
}

/// The folder holding the `xcode-select` that answers as a Mac without Apple's
/// tools does. Written once per process under the temporary folder (a press
/// launch points TMPDIR into its own run folder), and rewritten if it went.
pub fn clt_shim_dir() -> std::io::Result<String> {
    let dir = std::env::temp_dir().join(format!("dmux-press-hide-{}", std::process::id()));
    let program = dir.join("xcode-select");
    if !executable(&program) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(&dir)?;
        let tmp = dir.join(".xcode-select.tmp");
        std::fs::write(
            &tmp,
            "#!/bin/sh\n# A DMUX press build hides Apple's command line tools (DMUX_PRESS_HIDE=clt).\n\
             echo 'xcode-select: error: unable to get active developer directory' >&2\nexit 2\n",
        )?;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))?;
        std::fs::rename(&tmp, &program)?;
    }
    Ok(dir.display().to_string())
}

/// Hide the tools `value` names from an environment This Mac is about to run
/// with: `set` is [`crate::transport::LocalEnv`]'s `set`, its PATH already
/// decided. An empty or unknown list changes nothing.
pub fn hide_in(set: &mut Vec<(String, String)>, home: Option<&str>, value: &str) {
    let words = hide_words(value);
    if words.is_empty() {
        return;
    }
    let programs: Vec<&str> =
        WORDS.iter().filter(|(word, _)| words.contains(word)).map(|(_, program)| *program).collect();
    let Some(index) = set.iter().position(|(name, _)| name == "PATH") else { return };
    let mut dirs: Vec<String> = set[index]
        .1
        .split(':')
        .filter(|dir| {
            dir.is_empty()
                || inside(dir, home)
                || NEVER_HIDDEN.contains(dir)
                || !programs.iter().any(|program| executable(&Path::new(dir).join(program)))
        })
        .map(str::to_string)
        .collect();
    if words.contains(&"clt") {
        match clt_shim_dir() {
            Ok(dir) => dirs.insert(0, dir),
            Err(err) => eprintln!("DMUX_PRESS_BUILD clt could not be hidden: {err}"),
        }
    }
    set[index].1 = dirs.join(":");
    if !programs.is_empty() {
        set.retain(|(name, _)| name != HOST_ELSEWHERE_ENV);
        set.push((HOST_ELSEWHERE_ENV.to_string(), String::new()));
    }
}

/// [`hide_in`] with this process's own `DMUX_PRESS_HIDE`.
pub fn hide_from_env(set: &mut Vec<(String, String)>, home: Option<&str>) {
    if let Some(value) = hide_value() {
        hide_in(set, home, &value);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transport::{local_env_for, set_local_home_for_test, HostArgv};
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dmux-press-hide-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A program in `dir` that prints `line` and exits 0.
    fn tool(dir: &Path, name: &str, line: &str) {
        std::fs::create_dir_all(dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\necho '{line}'\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn path_of(set: &[(String, String)]) -> Vec<String> {
        set.iter().find(|(k, _)| k == "PATH").unwrap().1.split(':').map(str::to_string).collect()
    }

    /// The hide itself: every folder outside the home that holds a hidden
    /// program leaves the PATH, the home's own folders and the system folders
    /// stay, and dmux-host's list of other places is emptied.
    #[test]
    fn press_hide_drops_the_folders_that_hold_hidden_tools() {
        let root = scratch("drop");
        let home = root.join("home");
        let (tmux_dir, claude_dir, git_dir, codex_dir) =
            (root.join("brew"), root.join("usrlocal"), root.join("gitdir"), root.join("codexdir"));
        tool(&tmux_dir, "tmux", "tmux 3.5a");
        tool(&tmux_dir, "python3", "Python 3.12.0");
        tool(&claude_dir, "claude", "2.1.280 (Claude Code)");
        tool(&git_dir, "git", "git version 2.43.0");
        tool(&codex_dir, "codex", "codex-cli 0.155.1");
        tool(&home.join(".local/bin"), "claude", "2.1.280 (Claude Code)");
        let home_s = home.display().to_string();
        let plain: Vec<String> = vec![
            format!("{home_s}/.dmux/runtime/current/bin"),
            format!("{home_s}/.dmux/bin"),
            format!("{home_s}/.local/bin"),
            tmux_dir.display().to_string(),
            claude_dir.display().to_string(),
            git_dir.display().to_string(),
            codex_dir.display().to_string(),
            "/usr/bin".to_string(),
            "/bin".to_string(),
        ];
        let base = vec![("HOME".to_string(), home_s.clone()), ("PATH".to_string(), plain.join(":"))];

        let mut set = base.clone();
        hide_in(&mut set, Some(&home_s), "tmux,claude");
        let kept = path_of(&set);
        assert!(!kept.contains(&tmux_dir.display().to_string()), "{kept:?}");
        assert!(!kept.contains(&claude_dir.display().to_string()), "{kept:?}");
        for dir in [&plain[0], &plain[1], &plain[2], &plain[5], &plain[6], &plain[7], &plain[8]] {
            assert!(kept.contains(dir), "{dir} should stay: {kept:?}");
        }
        assert_eq!(set.iter().filter(|(k, _)| k == HOST_ELSEWHERE_ENV).collect::<Vec<_>>(),
                   vec![&(HOST_ELSEWHERE_ENV.to_string(), String::new())]);

        // Codex alone takes only its own folder.
        let mut set = base.clone();
        hide_in(&mut set, Some(&home_s), " codex ");
        let kept = path_of(&set);
        assert_eq!(kept.len(), plain.len() - 1);
        assert!(!kept.contains(&codex_dir.display().to_string()));

        // Nothing known, nothing changed: an empty list, unknown words.
        for value in ["", "git,python", ",,"] {
            let mut set = base.clone();
            hide_in(&mut set, Some(&home_s), value);
            assert_eq!(set, base, "{value:?}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Apple's tools: an xcode-select that answers as a Mac without them does,
    /// first on the PATH.
    #[test]
    fn press_hide_clt_puts_a_missing_xcode_select_first() {
        let mut set = vec![("PATH".to_string(), "/usr/bin:/bin".to_string())];
        hide_in(&mut set, Some("/Users/sam"), "clt");
        let path = path_of(&set);
        assert_eq!(&path[1..], &["/usr/bin".to_string(), "/bin".to_string()]);
        let shim = Path::new(&path[0]).join("xcode-select");
        assert!(executable(&shim));
        let out = std::process::Command::new("/bin/sh").arg("-c").arg("xcode-select -p")
            .env("PATH", path.join(":")).output().unwrap();
        assert!(!out.status.success());
        assert!(out.stdout.is_empty());
        // clt alone leaves dmux-host's other places as they are.
        assert!(!set.iter().any(|(k, _)| k == HOST_ELSEWHERE_ENV));
    }

    /// The wiring: This Mac's one environment carries the hide when the press
    /// feature is in and DMUX_PRESS_HIDE names something.
    #[test]
    fn press_hide_reaches_this_macs_environment() {
        set_hide_for_test(Some(None));
        let plain = local_env_for(Some("/Users/sam"));
        set_hide_for_test(Some(Some("tmux,claude,codex".to_string())));
        let pressed = local_env_for(Some("/Users/sam"));
        set_hide_for_test(Some(Some("clt,tmux".to_string())));
        set_local_home_for_test(Some("/Users/sam".to_string()));
        let argv = crate::transport::local_command_argv("true").argv();
        set_local_home_for_test(None);
        set_hide_for_test(None);
        assert!(!plain.set.iter().any(|(k, _)| k == HOST_ELSEWHERE_ENV));
        assert!(pressed.set.contains(&(HOST_ELSEWHERE_ENV.to_string(), String::new())));
        let plain_path = path_of(&plain.set);
        for dir in path_of(&pressed.set) {
            assert!(plain_path.contains(&dir), "{dir} was not on the plain PATH");
        }
        assert_eq!(pressed.unset, plain.unset);
        assert!(argv.contains(&format!("{HOST_ELSEWHERE_ENV}=")), "{argv:?}");
        assert!(argv.iter().any(|w| w.starts_with("PATH=") && w.contains("dmux-press-hide-")), "{argv:?}");
        set_hide_for_test(Some(Some("tmux,bogus,claude,tmux".to_string())));
        assert_eq!(announce(), "DMUX_PRESS_BUILD hide=tmux,claude");
        set_hide_for_test(Some(None));
        assert_eq!(announce(), "DMUX_PRESS_BUILD hide=none");
        set_hide_for_test(None);
    }

    /// A press build waits 60 minutes for a sign in, and says so in its log
    /// with the marker the release proof looks for.
    #[test]
    fn a_press_build_waits_sixty_minutes_for_a_sign_in_and_says_so() {
        assert_eq!(SIGN_IN_WAIT_MS, 3_600_000);
        assert_eq!(sign_in_wait_line(), "DMUX_PRESS_SIGN_IN_WAIT_60_MIN ms=3600000");
    }

    /// End to end on this machine: the repository's own dmux-host, run with a
    /// pressed environment, reads the hidden tools as missing and the rest as
    /// they are; the same environment unpressed finds them.
    #[test]
    fn dmux_host_reads_hidden_tools_as_missing() {
        let python = ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"]
            .into_iter().find(|p| Path::new(p).is_file());
        let Some(python) = python else {
            eprintln!("no python3 on this machine; dmux-host's Python half cannot run here");
            return;
        };
        let host = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../host-runtime/core/dmux-host");
        let root = scratch("probe");
        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let (tools, py) = (root.join("tools"), root.join("py"));
        tool(&tools, "tmux", "tmux 3.5a");
        tool(&tools, "claude", "2.1.280 (Claude Code)");
        tool(&root.join("gitdir"), "git", "git version 2.43.0");
        std::fs::create_dir_all(&py).unwrap();
        std::os::unix::fs::symlink(python, py.join("python3")).unwrap();
        let home_s = home.display().to_string();
        let path = [format!("{home_s}/.local/bin"), tools.display().to_string(),
                    root.join("gitdir").display().to_string(), py.display().to_string()].join(":");
        let probe = |hide: &str| -> serde_json::Value {
            let mut set = vec![("HOME".to_string(), home_s.clone()), ("PATH".to_string(), path.clone())];
            hide_in(&mut set, Some(&home_s), hide);
            let argv = HostArgv {
                program: "/bin/sh".to_string(),
                args: vec![host.display().to_string(), "probe".to_string()],
                env: set,
                unset: vec!["DMUX_HOST_ELSEWHERE".to_string()],
            }
            .argv();
            let out = std::process::Command::new(&argv[0]).args(&argv[1..]).output().unwrap();
            serde_json::from_slice(&out.stdout).unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&out.stderr)))
        };
        let state = |answer: &serde_json::Value, id: &str| -> String {
            answer["items"].as_array().unwrap().iter().find(|row| row["id"] == id).unwrap()["state"]
                .as_str().unwrap().to_string()
        };
        let plain = probe("");
        assert_eq!(state(&plain, "tmux"), "ready", "{plain}");
        assert_eq!(state(&plain, "claude-code"), "ready", "{plain}");
        let pressed = probe("tmux,claude");
        assert_eq!(state(&pressed, "tmux"), "missing", "{pressed}");
        assert_eq!(state(&pressed, "claude-code"), "missing", "{pressed}");
        assert_eq!(state(&pressed, "git"), "ready", "{pressed}");
        // Once the press installs its own copy into the home, it is found.
        tool(&home.join(".local/bin"), "claude", "2.1.280 (Claude Code)");
        let installed = probe("tmux,claude");
        assert_eq!(state(&installed, "claude-code"), "ready", "{installed}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
