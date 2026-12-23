//! Local idle time and frontmost application.

pub fn idle_seconds() -> Option<f64> {
    #[cfg(target_os = "macos")]
    {
        // kCGAnyInputEventType. The combined session state is the one that sees
        // every input source rather than only this process's.
        const ANY_INPUT: u32 = u32::MAX;
        const COMBINED_SESSION_STATE: u32 = 0;
        // Call the native idle-time API through its unsafe FFI boundary.
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGEventSourceSecondsSinceLastEventType(state_id: u32, event_type: u32) -> f64;
        }
        let seconds =
            unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT) };
        // A negative or non-finite answer is a failed reading, not a small one.
        if seconds.is_finite() && seconds >= 0.0 {
            Some(seconds)
        } else {
            None
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

/// The bundle id of the app in front, or `None` when nothing is frontmost or the
/// question cannot be asked here.
pub fn frontmost_app() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWorkspace;
        let workspace = NSWorkspace::sharedWorkspace();
        let app = workspace.frontmostApplication()?;
        app.bundleIdentifier().map(|id| id.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A reading this platform cannot take answers None rather than guessing.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn off_the_mac_the_presence_readings_refuse_to_invent_an_answer() {
        assert_eq!(idle_seconds(), None);
        assert_eq!(frontmost_app(), None);
    }
}
