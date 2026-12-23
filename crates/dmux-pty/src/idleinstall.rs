//! Decide when an idle app can install a verified update.

/// Twenty minutes of no keyboard, mouse or trackpad input, system wide.
pub const IDLE_INSTALL_SECONDS: f64 = 1200.0;

/// What is waiting to be installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ready {
    /// Nothing is waiting.
    None,
    /// The public edition's downloaded version.
    Public { version: String },

}

/// What the pages said when asked whether anything is unsent or open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Holds {
    Clear,
    /// At least one page holds, with a short reason word.
    Held(String),
    /// A page did not answer in time, or there was no page to ask.
    Unanswered,
}

/// The decision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Act {
    Wait(&'static str),
    Install,
}

/// Install only when ready, idle is read and long enough, every page is clear and this version was not tried yet.
pub fn decide(ready: &Ready, idle: Option<f64>, holds: &Holds, tried: bool) -> Act {
    if *ready == Ready::None {
        return Act::Wait("nothing is ready");
    }
    if tried {
        return Act::Wait("this version was already tried");
    }
    match idle {
        None => return Act::Wait("idle time unreadable"),
        Some(s) if !(s >= IDLE_INSTALL_SECONDS) => return Act::Wait("not away long enough"),
        Some(_) => {}
    }
    match holds {
        Holds::Clear => Act::Install,
        Holds::Held(_) => Act::Wait("something is unsent or open"),
        Holds::Unanswered => Act::Wait("a page did not answer"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn public() -> Ready {
        Ready::Public { version: "0.2.0".into() }
    }

    #[test]
    fn not_ready_waits() {
        assert!(matches!(decide(&Ready::None, Some(9999.0), &Holds::Clear, false), Act::Wait(_)));
    }

    #[test]
    fn idle_just_under_the_line_waits() {
        assert!(matches!(decide(&public(), Some(1199.0), &Holds::Clear, false), Act::Wait(_)));
    }

    #[test]
    fn idle_at_the_line_and_clear_installs() {
        assert_eq!(decide(&public(), Some(1200.0), &Holds::Clear, false), Act::Install);
    }

    #[test]
    fn unreadable_idle_waits() {
        assert!(matches!(decide(&public(), None, &Holds::Clear, false), Act::Wait(_)));
    }

    #[test]
    fn nan_idle_waits() {
        assert!(matches!(decide(&public(), Some(f64::NAN), &Holds::Clear, false), Act::Wait(_)));
    }

    #[test]
    fn a_held_page_waits() {
        let held = Holds::Held("unsent words".into());
        assert!(matches!(decide(&public(), Some(5000.0), &held, false), Act::Wait(_)));
    }

    #[test]
    fn an_unanswered_page_waits() {
        assert!(matches!(decide(&public(), Some(5000.0), &Holds::Unanswered, false), Act::Wait(_)));
    }

    #[test]
    fn a_version_already_tried_waits() {
        assert!(matches!(decide(&public(), Some(5000.0), &Holds::Clear, true), Act::Wait(_)));
    }
}
