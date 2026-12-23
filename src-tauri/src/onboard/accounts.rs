//! Onboarding Track 2: seats (DESIGN.md S10 to S12).
//!
//! Created by Stage 0 with a stub body so the command is registered once in
//! `app.rs` and Track 2 never has to edit a Track 1 file to add it. Track 2
//! owns this file from here on. Most of Track 2's host side runs through the
//! runtime programs (`onboard_runtime_exec`); this is the native door for a
//! seat reader the runtime cannot give.

use super::{Outcome, NOT_BUILT};

#[tauri::command(async)]
pub fn onboard_seat_native_read(host: String, seat: String) -> Outcome<serde_json::Value> {
    let _ = (host, seat);
    Outcome::unavailable(NOT_BUILT)
}

/// How long a sign in waits in THIS build, when it is not the webview's own
/// ten minutes (`SIGN_IN_TIMEOUT_MS`, src/components/onboarding/seats/signin.ts).
///
/// Registered in every build so the webview asks the same way everywhere, and
/// a command rather than a value written into the page, so the answer cannot
/// race the page's load. Only a press build (cargo feature `press`, which no
/// shipped build enables) answers a wait, from `dmux_pty::press`, because a
/// press drives a real sign in whose human step can outlast ten minutes. Every
/// other build answers nothing, and carries neither the wait nor its marker.
#[tauri::command]
pub fn press_sign_in_wait_ms() -> Option<u64> {
    #[cfg(feature = "press")]
    let wait: Option<u64> = Some(dmux_pty::press::SIGN_IN_WAIT_MS);
    #[cfg(not(feature = "press"))]
    let wait: Option<u64> = None;
    wait
}
