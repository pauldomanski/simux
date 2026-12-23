use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdaterSwitch {

    /// The public edition with no release feed named: "Updates are not switched on yet."
    Off,
    /// The public edition with a feed named but no key to check what it serves against: refused.
    NoKey,
    /// The public edition with a feed and a key: check on launch and every six hours.
    On,
}

/// The endpoints the section names that are not blank.
fn named_endpoints(section: &Value) -> usize {
    section
        .get("endpoints")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter(|e| e.as_str().is_some_and(|s| !s.trim().is_empty())).count())
        .unwrap_or(0)
}

/// The decision. `section` is the build's `plugins.updater` config, or `None` when the config has none.
pub fn updater_switch(section: Option<&Value>) -> UpdaterSwitch {
    let Some(section) = section else {
        return UpdaterSwitch::Off;
    };
    if named_endpoints(section) == 0 {
        return UpdaterSwitch::Off;
    }
    let key = section.get("pubkey").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if key.is_empty() {
        return UpdaterSwitch::NoKey;
    }
    UpdaterSwitch::On
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn conf(file: &str) -> Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri").join(file);
        serde_json::from_str(&std::fs::read_to_string(&path).expect("the config reads")).expect("the config is json")
    }

    #[test]
    fn the_public_edition_with_no_feed_is_off() {
        assert_eq!(updater_switch(None), UpdaterSwitch::Off);
        assert_eq!(updater_switch(Some(&json!({"pubkey": "", "endpoints": []}))), UpdaterSwitch::Off);
        assert_eq!(updater_switch(Some(&json!({"pubkey": "RWQkey"}))), UpdaterSwitch::Off);
        assert_eq!(updater_switch(Some(&json!({"pubkey": "RWQkey", "endpoints": ["  "]}))), UpdaterSwitch::Off);
    }

    #[test]
    fn a_feed_without_a_key_is_refused() {
        let feed = ["https://example.com/latest.json"];
        assert_eq!(updater_switch(Some(&json!({"endpoints": feed, "pubkey": ""}))), UpdaterSwitch::NoKey);
        assert_eq!(updater_switch(Some(&json!({"endpoints": feed, "pubkey": "   "}))), UpdaterSwitch::NoKey);
        assert_eq!(updater_switch(Some(&json!({"endpoints": feed}))), UpdaterSwitch::NoKey);
    }

    #[test]
    fn a_feed_and_a_key_switch_it_on() {
        let on = json!({"endpoints": ["https://example.com/latest.json"], "pubkey": "RWQkey"});
        assert_eq!(updater_switch(Some(&on)), UpdaterSwitch::On);
    }

    #[test]
    fn the_shipped_configs_leave_it_off_until_a_feed_and_a_key_are_set() {

        let estate = conf("tauri.conf.json");
        assert!(estate.pointer("/plugins/updater").is_none(), "the estate config must not name an updater");
        // The public config names the section with no feed and no key, so a public build says it is off.
        let public = conf("tauri.public.conf.json");
        let section = public.pointer("/plugins/updater");
        assert!(section.is_some(), "the public config names plugins.updater");
        assert_eq!(updater_switch(section), UpdaterSwitch::Off);
    }

    #[test]
    fn the_answer_reads_as_one_word_for_the_webview() {
        assert_eq!(serde_json::to_value(UpdaterSwitch::NoKey).unwrap(), json!("noKey"));
        assert_eq!(serde_json::to_value(UpdaterSwitch::On).unwrap(), json!("on"));
    }
}
