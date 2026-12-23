


use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Runtime, WebviewWindowBuilder};

/// Native to webview: "a page asked to open this address." `src/lib/webLink.ts`
/// holds the same string; change them together.
pub const EVENT_OPEN_LINK: &str = "dmux://open-link";

/// Native to webview: "a download in the main window started or ended."
/// `src/lib/webLink.ts` holds the same string; change them together.
pub const EVENT_DOWNLOAD: &str = "dmux://download";

/// The main window's label, in the config and in the capability file.
pub const MAIN: &str = "main";

#[derive(Clone, serde::Serialize)]
struct OpenLink {
    url: String,
}

#[derive(Clone, serde::Serialize)]
struct DownloadNote {
    // Match the start and end without sending the image's data URL back into the webview.
    key: Option<String>,
    /// `started`, `finished` or `failed`.
    state: &'static str,
    path: Option<String>,
    /// One plain sentence, for `failed`.
    reason: Option<String>,
}

/// Build the main window from its own config entry, with the new window
/// handler on it. Called once, first thing in `setup`.
pub fn build_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let config = main_config(&app.config().app.windows)
        .cloned()
        .ok_or(tauri::Error::WindowNotFound)?;
    let handle = app.clone();
    let dl_handle = app.clone();
    let download_keys = RandomState::new();
    let mut builder = WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, _features| {
            

            let _ = handle.emit_to(
                MAIN,
                EVENT_OPEN_LINK,
                OpenLink {
                    url: url.to_string(),
                },
            );
            NewWindowResponse::Deny
        })
        // A download from any frame in this webview reaches the same WKDownload delegate.
        // WebKit supplies the link's suggested name for data URLs and writes the bytes itself.
        .on_download(move |_view, event| {
            let say = |note: DownloadNote| {
                let _ = dl_handle.emit_to(MAIN, EVENT_DOWNLOAD, note);
            };
            crate::webtab::handle_download(&dl_handle, event, |report| match report {
                crate::webtab::DownloadReport::NoFolder => say(DownloadNote {
                    key: None,
                    state: "failed",
                    path: None,
                    reason: Some("There is no Downloads folder to save that file in".to_string()),
                }),
                crate::webtab::DownloadReport::Started { url, path } => {
                    say(DownloadNote {
                        key: Some(download_keys.hash_one(&url).to_string()),
                        state: "started",
                        path: Some(path),
                        reason: None,
                    })
                }
                crate::webtab::DownloadReport::Finished { url, path, success } => {
                    say(DownloadNote {
                        key: Some(download_keys.hash_one(&url).to_string()),
                        state: if success { "finished" } else { "failed" },
                        path,
                        reason: if success { None } else { Some("The download did not finish".to_string()) },
                    })
                }
            })
        });
    

    builder = builder.initialization_script_for_all_frames(FRAME_ESCAPE_FORWARDER);
    if meter_flush_each(std::env::var(METER_FLUSH_EACH_ENV).ok().as_deref()) {
        builder = builder.initialization_script("window.__SIMUX_METER_FLUSH_EACH__=true;");
    }
    builder.build()?;
    Ok(())
}

/// The Escape forwarder every frame below the main frame carries (see `build_main_window`).
const FRAME_ESCAPE_FORWARDER: &str = include_str!("../frame-escape.js");

/// The environment variable that turns the meter's flush after every press on.
const METER_FLUSH_EACH_ENV: &str = "SIMUX_METER_FLUSH_EACH";

/// Only the value 1 turns it on.
fn meter_flush_each(value: Option<&str>) -> bool {
    value == Some("1")
}

/// The main window's entry in the config's window list.
fn main_config(windows: &[tauri::utils::config::WindowConfig]) -> Option<&tauri::utils::config::WindowConfig> {
    windows.iter().find(|window| window.label == MAIN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_frame_below_the_main_one_forwards_a_plain_escape() {
        assert!(FRAME_ESCAPE_FORWARDER.contains("window.top===window"));
        assert!(FRAME_ESCAPE_FORWARDER.contains("\"simux:escape\""));
        assert!(FRAME_ESCAPE_FORWARDER.contains("e.defaultPrevented"));
    }

    #[test]
    fn the_meter_flush_switch_is_on_only_for_one() {
        assert!(meter_flush_each(Some("1")));
        assert!(!meter_flush_each(Some("0")));
        assert!(!meter_flush_each(Some("")));
        assert!(!meter_flush_each(None));
    }

    /// The config must hand the building to this file, or tauri builds a
    /// second window named main before `setup` runs and this one fails.
    #[test]
    fn the_config_leaves_the_main_window_to_setup() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json is JSON");
        let windows = conf["app"]["windows"].as_array().expect("a window list");
        let main = windows
            .iter()
            .find(|window| window["label"] == MAIN)
            .expect("a main window");
        assert_eq!(main["create"], serde_json::Value::Bool(false));
    }

    /// The contract is one string held in two languages, and neither compiler
    /// checks the other; the same guard `shutdown` keeps for its two events.
    #[test]
    fn the_frontend_names_the_same_event() {
        let router = include_str!("../../src/lib/webLink.ts");
        assert!(
            router.contains(&format!("EVENT_DOWNLOAD = '{EVENT_DOWNLOAD}'")),
            "src/lib/webLink.ts no longer exports EVENT_DOWNLOAD = '{EVENT_DOWNLOAD}'"
        );
        assert!(
            router.contains(&format!("EVENT_OPEN_LINK = '{EVENT_OPEN_LINK}'")),
            "src/lib/webLink.ts no longer exports EVENT_OPEN_LINK = '{EVENT_OPEN_LINK}'"
        );
    }
}
