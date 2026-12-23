use std::sync::Mutex;

use dmux_pty::appupdate::{updater_switch, UpdaterSwitch};
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::shutdown;

/// What one command found, as the webview reads it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UpdateAnswer {

    Off { switch: UpdaterSwitch },
    /// The check found nothing newer than this version.
    Current { current: String },
    /// The check found a newer version, not yet downloaded.
    Found { version: String },
    /// The newer version is downloaded and checked, waiting for Restart to update.
    Ready { version: String },
    /// The step failed; the webview keeps this for Settings and says nothing anywhere else.
    Failed { detail: String },
}

/// The updater's state for the life of the process.
pub struct AppUpdate {
    switch: UpdaterSwitch,
    found: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

impl AppUpdate {
    pub fn new(switch: UpdaterSwitch) -> AppUpdate {
        AppUpdate { switch, found: Mutex::new(None), ready: Mutex::new(None) }
    }

    pub(crate) fn ready_version(&self) -> Option<String> {
        self.ready.lock().ok().and_then(|held| held.as_ref().map(|(update, _)| update.version.clone()))
    }
}

pub fn switch_for(config: &tauri::Config) -> UpdaterSwitch {
    updater_switch(config.plugins.0.get("updater"))
}

/// Registers tauri's updater plugin, only when the switch is on. Called once, from `setup`.
pub fn register<R: Runtime>(app: &AppHandle<R>, switch: UpdaterSwitch) -> tauri::Result<()> {
    if switch == UpdaterSwitch::On {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSwitchAnswer {
    switch: UpdaterSwitch,
    current: String,
}

#[tauri::command]
pub fn app_update_switch(app: AppHandle) -> UpdateSwitchAnswer {
    let state = app.state::<AppUpdate>();
    UpdateSwitchAnswer { switch: state.switch, current: app.package_info().version.to_string() }
}

/// Asks the feed for a newer version. A version already downloaded is answered as ready without asking again.
#[tauri::command]
pub async fn app_update_check(app: AppHandle) -> UpdateAnswer {
    let state = app.state::<AppUpdate>();
    if state.switch != UpdaterSwitch::On {
        return UpdateAnswer::Off { switch: state.switch };
    }
    if let Some(version) = state.ready_version() {
        return UpdateAnswer::Ready { version };
    }
    let updater = match app.updater() {
        Ok(updater) => updater,
        Err(err) => return UpdateAnswer::Failed { detail: err.to_string() },
    };
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            if let Ok(mut found) = state.found.lock() {
                *found = Some(update);
            }
            UpdateAnswer::Found { version }
        }
        Ok(None) => UpdateAnswer::Current { current: app.package_info().version.to_string() },
        Err(err) => UpdateAnswer::Failed { detail: err.to_string() },
    }
}

/// Downloads the version the last check found and checks it against the build's key. Nothing is installed here.
#[tauri::command]
pub async fn app_update_download(app: AppHandle) -> UpdateAnswer {
    let state = app.state::<AppUpdate>();
    if state.switch != UpdaterSwitch::On {
        return UpdateAnswer::Off { switch: state.switch };
    }
    if let Some(version) = state.ready_version() {
        return UpdateAnswer::Ready { version };
    }
    let Some(update) = state.found.lock().ok().and_then(|found| found.clone()) else {
        return UpdateAnswer::Failed { detail: "no newer version has been found to download".to_string() };
    };
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            let version = update.version.clone();
            if let Ok(mut ready) = state.ready.lock() {
                *ready = Some((update, bytes));
            }
            UpdateAnswer::Ready { version }
        }
        Err(err) => UpdateAnswer::Failed { detail: err.to_string() },
    }
}

/// Install the verified update and restart the app.
#[tauri::command]
pub fn app_update_restart(app: AppHandle) -> UpdateAnswer {
    let state = app.state::<AppUpdate>();
    if state.switch != UpdaterSwitch::On {
        return UpdateAnswer::Off { switch: state.switch };
    }
    install_ready_and_restart(&app)
}

/// Installs the downloaded version and quits through the coordinated quit. Shared by the person's press and by the idle
/// install (idleinstall.rs), so there is one install.
pub(crate) fn install_ready_and_restart(app: &AppHandle) -> UpdateAnswer {
    let state = app.state::<AppUpdate>();
    let held = state.ready.lock().ok().and_then(|ready| ready.clone());
    let Some((update, bytes)) = held else {
        return UpdateAnswer::Failed { detail: "no downloaded version is waiting".to_string() };
    };
    if let Err(err) = update.install(&bytes) {
        return UpdateAnswer::Failed { detail: err.to_string() };
    }
    shutdown::begin(app, shutdown::Reason::Update);
    UpdateAnswer::Ready { version: update.version.clone() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answers_read_as_the_webview_expects() {
        let off = serde_json::to_value(UpdateAnswer::Off { switch: UpdaterSwitch::NoKey }).unwrap();
        assert_eq!(off, serde_json::json!({"kind": "off", "switch": "noKey"}));
        let ready = serde_json::to_value(UpdateAnswer::Ready { version: "0.2.0".into() }).unwrap();
        assert_eq!(ready, serde_json::json!({"kind": "ready", "version": "0.2.0"}));
        let current = serde_json::to_value(UpdateAnswer::Current { current: "0.1.0".into() }).unwrap();
        assert_eq!(current, serde_json::json!({"kind": "current", "current": "0.1.0"}));
    }

    #[test]
    fn the_switch_follows_the_built_edition() {

        let config: tauri::Config = serde_json::from_value(serde_json::json!({
            "identifier": "si.domanski.test",
            "plugins": {"updater": {"endpoints": ["https://example.com/latest.json"], "pubkey": "RWQkey"}}
        }))
        .unwrap();
        let want = UpdaterSwitch::On;
        assert_eq!(switch_for(&config), want);
    }
}
