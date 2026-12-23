//! The pasteboard bridge.
//!
//! It exists because a terminal selection is not a web selection. xterm.js keeps
//! its selection inside its own buffer model and paints it onto a canvas, so the
//! WebView has nothing selected, `document.execCommand('copy')` has nothing to
//! take, and macOS's predefined **Edit ▸ Copy** — which asks the first responder
//! for its selection — copies nothing at all. That was R6-P0-1: with text
//! visibly highlighted in a pane, both ⌘C and the menu item left the pasteboard
//! untouched.
//!
//! So the webview reads the selection out of xterm itself and hands the string
//! here. `pbcopy` is the whole implementation on purpose: it is part of the OS,
//! it is the same NSPasteboard every other Mac app writes, and it costs no new
//! dependency in a tree whose Cargo.lock is pinned. It is addressed absolutely —
//! a Dock launch inherits launchd's `PATH`, not a shell's (the R1 `mosh`
//! lesson) — and a failure is returned rather than swallowed, because an
//! operator who pressed ⌘C and got nothing must be told, not left to paste last
//! week's clipboard into a pull request.

use std::io::Write;
use std::process::{Command, Stdio};

#[cfg(target_os = "macos")]
use objc2::{sel, MainThreadMarker};
#[cfg(target_os = "macos")]
use objc2_app_kit::NSApplication;

/// Absolute: see the module note on launchd's `PATH`.
pub const PBCOPY: &str = "/usr/bin/pbcopy";

/// Put `text` on the macOS pasteboard, replacing whatever was there.
///
/// Empty input is rejected rather than obeyed: every caller reaches this only
/// with a selection in hand, so an empty string means the selection was lost
/// somewhere upstream, and clearing the operator's pasteboard is a worse answer
/// than saying so.
#[tauri::command(async)]
pub fn clipboard_write(text: String) -> Result<(), String> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::Clipboard) { return Err(sentence.to_string()); }
    write_pasteboard(&text)
}

/// Give Copy back to the focused native responder when JavaScript cannot read
/// its selection, including a cross-origin viewer or an ordinary web field.
///
/// It takes the caller's `Window`, the only thing it uses (to reach the main
/// thread). A `WebviewWindow` argument is refused by tauri from the moment a
/// browser tab is a child webview inside main, which is when this is needed.
#[tauri::command]
pub fn clipboard_native_copy(window: tauri::Window) -> Result<(), String> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::Clipboard) { return Err(sentence.to_string()); }
    #[cfg(target_os = "macos")]
    {
        window
            .run_on_main_thread(|| {
                if let Some(mtm) = MainThreadMarker::new() {
                    let app = NSApplication::sharedApplication(mtm);
                    unsafe {
                        app.sendAction_to_from(sel!(copy:), None, None);
                    }
                }
            })
            .map_err(|error| format!("could not ask the focused view to copy: {error}"))?;
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("native copy is available on macOS only".to_string())
    }
}

pub fn write_pasteboard(text: &str) -> Result<(), String> {
    if text.is_empty() {
        return Err("nothing was selected, so the pasteboard was left alone".to_string());
    }
    let mut child = Command::new(PBCOPY)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not run {PBCOPY}: {e}"))?;

    // Scoped so the pipe closes before the wait; pbcopy reads to EOF.
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| format!("{PBCOPY} gave no stdin to write to"))?;
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("could not write the selection to {PBCOPY}: {e}"))?;
    }

    let status = child
        .wait()
        .map_err(|e| format!("could not wait for {PBCOPY}: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{PBCOPY} exited with {status}"))
    }
}

/// Save locally for a Mac pane, or upload over the pane's SSH route.
/// Runs off the main thread while the core validates and transfers the bytes.
#[tauri::command(async)]
pub fn clipboard_save_image(
    app: tauri::AppHandle,
    stamp: String, mime: String, data: String,
    host: Option<String>, lane: Option<String>, remote: Option<bool>,
) -> Result<String, String> {
    let host = paste_host(host, remote);
    let asked = std::time::Instant::now();
    let saved = dmux_pty::save_host_pasted_image(
        &host, &std::env::temp_dir(), &lane.unwrap_or_default(), &stamp, &mime, &data, false,
    );
    journal_paste_fault(&app, &saved, &data, asked);
    saved
}

/// ONE JOURNAL LINE PER FAILED PASTE (ask f881ef, 12 Nov 2026), in the app's journal beside the doc-fetch lines, so
/// the next failure leaves a trace: its size, seconds and a closed reason word, never a name, path, host or lane.
fn journal_paste_fault(app: &tauri::AppHandle, saved: &Result<String, String>, data: &str, asked: std::time::Instant) {
    if let Err(reason) = saved {
        let bytes = data.trim().len() / 4 * 3;
        let line = dmux_pty::paste_fault_line(&crate::launchmeter::journal_now(), bytes, asked.elapsed(), reason);
        crate::launchmeter::journal_append(app, &line);
    }
}

fn paste_host(host: Option<String>, remote: Option<bool>) -> String {
    let host = host.unwrap_or_default();
    if remote == Some(true) && host.trim().is_empty() {
        dmux_pty::lane_host_or(&host)
    } else {
        host
    }
}

/// Save a lane pill locally and return the verified path on its transport host.
/// The core owns validation, upload deadlines, and the remote size receipt.
#[tauri::command(async)]
pub fn clipboard_save_lane_image(
    app: tauri::AppHandle,
    lane: String,
    host: Option<String>,
    remote: Option<bool>,
    stamp: String,
    mime: String,
    data: String,
) -> Result<String, String> {
    use tauri::Manager;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("this Mac has no application data directory: {e}"))?;
    let host = paste_host(host, remote);
    let asked = std::time::Instant::now();
    let saved = dmux_pty::save_host_pasted_image(&host, &root, &lane, &stamp, &mime, &data, true);
    journal_paste_fault(&app, &saved, &data, asked);
    saved
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A blank write is a lost selection, not an instruction to empty the
    /// operator's pasteboard.
    #[test]
    fn an_empty_selection_never_clears_the_pasteboard() {
        let err = write_pasteboard("").unwrap_err();
        assert!(err.contains("nothing was selected"), "{err}");
    }

    /// The binary is named absolutely — a Dock launch has no shell `PATH`.
    #[test]
    fn pbcopy_is_addressed_absolutely() {
        assert!(PBCOPY.starts_with('/'), "{PBCOPY}");
    }

    /// The real thing, on the machine that has one: a round trip through the
    /// actual pasteboard, restoring what was there first.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_selection_reaches_the_real_pasteboard() {
        let before = Command::new("/usr/bin/pbpaste").output().ok();
        let marker = format!("dmux-clipboard-{}\n", std::process::id());
        write_pasteboard(&marker).unwrap();
        let after = Command::new("/usr/bin/pbpaste").output().unwrap();
        let restored = before.map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
        if let Some(text) = restored.filter(|t| !t.is_empty()) {
            write_pasteboard(&text).ok();
        }
        assert_eq!(String::from_utf8_lossy(&after.stdout), marker);
    }
}
