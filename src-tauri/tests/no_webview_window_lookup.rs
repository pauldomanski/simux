


use std::fs;
use std::path::{Path, PathBuf};

/// The allow marker for a lookup that runs before any browser tab exists.
const MARKER: &str = "runs before any browser tab exists";

/// The app's own Rust source. Only `src`: this file names the banned calls.
fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src")
}

/// Rust a person wrote. The tracked `.bak-` copies are history, not the build.
fn is_source(path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if name.contains(".bak-") {
        return false;
    }
    matches!(path.extension().and_then(|e| e.to_str()), Some("rs"))
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir() {
            // Build output and generated schemas are not what anyone wrote.
            if name == "target" || name == "gen" || name == "icons" || name.starts_with('.') {
                continue;
            }
            walk(&path, out);
        } else if is_source(&path) {
            out.push(path);
        }
    }
}

fn sources() -> Vec<PathBuf> {
    let mut out = Vec::new();
    walk(&root(), &mut out);
    assert!(
        out.iter().any(|p| p.ends_with("src/app.rs")),
        "the sweep must see the app itself, or it proves nothing: {out:?}"
    );
    // A browser page's own window (browser build C, 25 Oct 2026) is found in
    // webtab.rs, and once it holds a moved page it is no webview window either.
    assert!(
        out.iter().any(|p| p.ends_with("src/webtab.rs")),
        "the sweep must see the browser tabs' native half, where a page's window is found: {out:?}"
    );
    out
}

/// The two lookups, spelled so this file does not contain them.
fn lookups() -> [String; 2] {
    [
        ["get_webview_", "window("].concat(),
        [".webview_", "windows()"].concat(),
    ]
}

/// True when `line` holds `needle` with no identifier character right after
/// it, so a builder type that begins with the same name is not a hit.
fn holds_type(line: &str, needle: &str) -> bool {
    let mut from = 0;
    while let Some(at) = line[from..].find(needle) {
        let end = from + at + needle.len();
        match line[end..].chars().next() {
            Some(c) if c.is_ascii_alphanumeric() || c == '_' => from = end,
            _ => return true,
        }
    }
    false
}

/// A parameter or binding typed as a webview window, owned or borrowed:
/// `: tauri::WebviewWindow`, `: &tauri::WebviewWindow` (bare or with
/// generics), `: WebviewWindow<..>` or `: &WebviewWindow<..>`. A helper that
/// takes one by reference is fed by a lookup that fails the same way, so it
/// counts too. `WebviewWindowBuilder` is allowed.
fn names_webview_window_type(line: &str) -> bool {
    [": tauri::", ": &tauri::"]
        .iter()
        .any(|lead| holds_type(line, &[lead, "WebviewWindow"].concat()))
        || [": ", ": &"]
            .iter()
            .any(|lead| line.contains(&[lead, "WebviewWindow<"].concat()))
}

/// Is the marker on line `i` or the line above it?
fn marked(lines: &[&str], i: usize) -> bool {
    lines[i].contains(MARKER) || (i > 0 && lines[i - 1].contains(MARKER))
}

fn offenders_in(path: &Path, text: &str) -> Vec<String> {
    let lines: Vec<&str> = text.lines().collect();
    let mut hits = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        for call in lookups() {
            if line.contains(call.as_str()) && !marked(&lines, i) {
                hits.push(format!("{}:{} calls {call}: {}", path.display(), i + 1, line.trim()));
            }
        }
        if names_webview_window_type(line) {
            hits.push(format!(
                "{}:{} takes a WebviewWindow: {}",
                path.display(),
                i + 1,
                line.trim()
            ));
        }
    }
    hits
}

#[test]
fn no_runtime_code_looks_up_a_webview_window() {
    let mut hits = Vec::new();
    for path in sources() {
        let Ok(text) = fs::read_to_string(&path) else { continue };
        hits.extend(offenders_in(&path, &text));
    }
    assert!(
        hits.is_empty(),
        "a webview window lookup is back; it goes blind to main once a browser \
         tab exists (see this file's header): {hits:#?}"
    );
}

#[test]
fn the_startup_lookups_in_app_rs_carry_the_marker() {
    let path = root().join("app.rs");
    let text = fs::read_to_string(&path).expect("src/app.rs");
    let lines: Vec<&str> = text.lines().collect();
    let call = &lookups()[0];
    let sites: Vec<usize> = (0..lines.len()).filter(|&i| lines[i].contains(call.as_str())).collect();
    assert_eq!(
        sites.len(),
        2,
        "app.rs had two startup lookups of main (the real walk and the agent \
         instance's fullscreen); found {} at lines {:?}",
        sites.len(),
        sites.iter().map(|i| i + 1).collect::<Vec<_>>()
    );
    for i in sites {
        assert!(
            marked(&lines, i),
            "app.rs:{} looks up a webview window without the marker \"{MARKER}\"",
            i + 1
        );
    }
}

/// The sweep's own rules, on lines written for the purpose, so a change to the
/// matching cannot quietly make the sweep pass everything.
#[test]
fn the_sweep_catches_what_it_names_and_passes_what_it_allows() {
    let path = Path::new("example.rs");
    let get = ["app.get_webview_", "window(\"main\")"].concat();
    let all = ["app.webview_", "windows().len()"].concat();
    let param = ["fn f(window: tauri::", "WebviewWindow) {}"].concat();
    let generic = ["fn f<R: Runtime>(window: ", "WebviewWindow<R>) {}"].concat();
    let borrowed = ["fn window_number(window: &tauri::", "WebviewWindow) -> u32 { 0 }"].concat();
    let borrowed_generic = ["fn f<R: Runtime>(window: &", "WebviewWindow<R>) {}"].concat();
    let builder = ["let b: tauri::", "WebviewWindowBuilder<'_, Wry, AppHandle> = todo!();"].concat();
    for bad in [&get, &all, &param, &generic, &borrowed, &borrowed_generic] {
        assert_eq!(offenders_in(path, bad).len(), 1, "missed: {bad}");
    }
    assert!(offenders_in(path, &builder).is_empty(), "flagged the builder: {builder}");
    let same_line = format!("{get} // {MARKER}");
    let line_above = format!("// {MARKER}\n{get}");
    let two_above = format!("// {MARKER}\n\n{get}");
    assert!(offenders_in(path, &same_line).is_empty());
    assert!(offenders_in(path, &line_above).is_empty());
    assert_eq!(offenders_in(path, &two_above).len(), 1);
}
