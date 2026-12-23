//! Camera and microphone permissions belong to the frame that asks.

/// WebKit reports zero when the origin has no port.
pub type Origin<S> = (S, S, isize);

pub fn is_app_origin(origin: Origin<&str>, development: Option<&Origin<String>>) -> bool {
    origin == ("tauri", "localhost", 0)
        || (cfg!(debug_assertions)
            && development.is_some_and(|(scheme, host, port)| {
                origin == (scheme.as_str(), host.as_str(), *port)
            }))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Capture {
    Microphone,
    Camera,
    CameraAndMicrophone,
    Other,
}

pub fn capture_allowed(
    origin: Option<Origin<&str>>,
    development: Option<&Origin<String>>,
    kind: Capture,
) -> bool {
    kind != Capture::Other && origin.is_some_and(|origin| is_app_origin(origin, development))
}

pub fn may_open_site(installed: Option<&Result<(), &'static str>>) -> Result<(), &'static str> {
    match installed {
        Some(Ok(())) => Ok(()),
        None | Some(Err(_)) => Err("SIMUX could not set up site permissions, so web pages stay closed. Quit SIMUX and open it again."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Capture::{Camera, CameraAndMicrophone, Microphone, Other};

    #[test]
    fn only_the_apps_exact_origins_get_both_devices() {
        let dev = ("http".into(), "localhost".into(), 5183);
        assert!(!capture_allowed(
            Some(("tauri", "localhost", 0)),
            None,
            Other
        ));
        for kind in [Microphone, Camera, CameraAndMicrophone] {
            let allowed = |origin| capture_allowed(origin, Some(&dev), kind);
            assert!(allowed(Some(("tauri", "localhost", 0))));
            assert_eq!(
                allowed(Some(("http", "localhost", 5183))),
                cfg!(debug_assertions)
            );
            assert!(!capture_allowed(
                Some(("http", "localhost", 5183)),
                None,
                kind
            ));
            for origin in [
                ("tauri", "localhost", 80),
                ("tauri", "localhost.example", 0),
                ("http", "localhost", 0),
                ("https", "localhost", 5183),
                ("http", "localhost", 5184),
                ("https", "news.example", 443),
                ("", "", 0),
            ] {
                assert!(!allowed(Some(origin)));
            }
            assert!(!allowed(None));
        }
    }

    #[test]
    fn only_verified_installation_opens_pages() {
        let refusal = Err("SIMUX could not set up site permissions, so web pages stay closed. Quit SIMUX and open it again.");
        assert_eq!(may_open_site(None), refusal);
        assert_eq!(may_open_site(Some(&Err("no delegate"))), refusal);
        assert_eq!(may_open_site(Some(&Ok(()))), Ok(()));
    }
}
