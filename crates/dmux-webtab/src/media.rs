


use std::collections::HashSet;

/// The views whose media is held now, by their webview label.
#[derive(Debug, Default)]
pub struct MediaHolds {
    held: HashSet<String>,
}

impl MediaHolds {
    /// Nothing held.
    pub fn new() -> Self {
        Self::default()
    }

    /// The view is being put away. True when its media must be held now; false
    /// when it is held already, so a second put away asks WebKit nothing.
    pub fn hold(&mut self, label: &str) -> bool {
        self.held.insert(label.to_string())
    }

    /// The view is being shown. True when its media was held and must be
    /// released now; false for a view that was never held, so a show after a
    /// cover or a move asks WebKit nothing.
    pub fn release(&mut self, label: &str) -> bool {
        self.held.remove(label)
    }

    /// The view is closed for good: nothing of it is kept.
    pub fn forget(&mut self, label: &str) {
        self.held.remove(label);
    }

    /// Whether the view's media is held now.
    pub fn is_held(&self, label: &str) -> bool {
        self.held.contains(label)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_view_put_away_twice_is_held_once() {
        let mut holds = MediaHolds::new();
        assert!(holds.hold("webtab-pane-1"));
        assert!(!holds.hold("webtab-pane-1"));
        assert!(holds.is_held("webtab-pane-1"));
    }

    #[test]
    fn a_show_releases_only_what_was_held() {
        let mut holds = MediaHolds::new();
        // A view shown after a cover or a move was never held: nothing to release.
        assert!(!holds.release("webtab-pane-1"));
        assert!(holds.hold("webtab-pane-1"));
        assert!(holds.release("webtab-pane-1"));
        // The second show of the same view asks nothing again.
        assert!(!holds.release("webtab-pane-1"));
        assert!(!holds.is_held("webtab-pane-1"));
    }

    #[test]
    fn views_are_held_apart() {
        let mut holds = MediaHolds::new();
        assert!(holds.hold("webtab-pane-1"));
        assert!(holds.hold("webtab-browser-kestrel"));
        assert!(holds.release("webtab-pane-1"));
        assert!(holds.is_held("webtab-browser-kestrel"));
    }

    #[test]
    fn a_closed_view_is_forgotten() {
        let mut holds = MediaHolds::new();
        assert!(holds.hold("webtab-pane-1"));
        holds.forget("webtab-pane-1");
        assert!(!holds.is_held("webtab-pane-1"));
        assert!(!holds.release("webtab-pane-1"));
        // A new view that reuses the name starts unheld.
        assert!(holds.hold("webtab-pane-1"));
    }
}
