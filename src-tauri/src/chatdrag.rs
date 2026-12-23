#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
}

/// Cocoa's native window drag owns the mouse until release, so WebKit cannot
/// supply the release event. This reads the real combined-session left button
/// and makes no window-management decision of its own.
#[tauri::command]
pub fn native_primary_button_down() -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        return CGEventSourceButtonState(0, 0);
    }

    #[cfg(not(target_os = "macos"))]
    false
}
