//! THE OPENER PLUGIN REGISTERS WITHOUT ITS LINK SCRIPT.
//!
//! Hub rounds 1049 (1 Oct, ship H2) and 1060 (2 Oct, ship I): a link with
//! target blank in a DMUX browser tab opened nothing, while window.open from the
//! same page opened its tab. tauri-plugin-opener's `init()` injects a script
//! (`init-iife.js`, `open_js_links_on_click` on by default) that listens for
//! every click on an `<a>` with target blank, or with Ctrl or Shift held, and for
//! an http, https, mailto or tel address calls `preventDefault()` and asks the
//! plugin's `open_url` to open it in the default browser. tauri puts every
//! plugin's script into EVERY webview it builds (tauri-2.11.5
//! src/manager/webview.rs, `prepare_pending_webview`), browser tabs included, and
//! a page in a tab may call no DMUX command, so the request was refused and the
//! cancelled click went nowhere: WebKit never reached a new window decision.
//!
//! DMUX's own pages route their links themselves (`lib/webLink`), the HTML
//! document frame's links come from a subframe the main-frame-only script never
//! sees, and the plugin's JS calls (`openUrl`, `openPath`, `revealItemInDir`) do
//! not depend on the script. So the plugin is built without it, and a target
//! blank link reaches WebKit, which asks the tab's new window handler like
//! window.open does.

use std::fs;
use std::path::PathBuf;

fn app_source() -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src").join("app.rs");
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The source with every `//` comment line blanked, so prose never trips it.
fn code_only(text: &str) -> String {
    text.lines()
        .map(|line| match line.find("//") {
            Some(at) => &line[..at],
            None => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn the_opener_is_registered_without_its_link_script() {
    let code: String = code_only(&app_source()).split_whitespace().collect();
    let plugin = ["tauri_plugin_opener", "::"].concat();
    assert!(
        !code.contains(&[plugin.as_str(), "init()"].concat()),
        "app.rs registers the opener with init(), which injects a script that cancels every target blank link \
         in a browser tab"
    );
    assert!(
        code.contains(&[plugin.as_str(), "Builder::new().open_js_links_on_click(false).build()"].concat()),
        "app.rs must register the opener as Builder::new().open_js_links_on_click(false).build()"
    );
}
