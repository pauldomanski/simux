


use std::fs;
use std::path::{Path, PathBuf};

/// The native half: this crate and every workspace crate beside it.
fn roots() -> Vec<PathBuf> {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    vec![here.clone(), here.join("..").join("crates")]
}

/// Text a person or a build reads. Pictures, icons and build output are not
/// sources, and the tracked `.bak-` copies are history, not the build.
fn is_source(path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if name.contains(".bak-") {
        return false;
    }
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("rs" | "toml" | "json" | "plist" | "sh" | "tsv" | "md")
    )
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
    for root in roots() {
        walk(&root, &mut out);
    }
    assert!(
        out.iter().any(|p| p.ends_with("src/app.rs")),
        "the sweep must see the app itself, or it proves nothing: {out:?}"
    );
    out
}

fn offenders(words: &[String]) -> Vec<String> {
    let me = PathBuf::from(file!());
    let mut hits = Vec::new();
    for path in sources() {
        if path.ends_with(&me) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else { continue };
        for word in words {
            if text.contains(word.as_str()) {
                hits.push(format!("{} names {word}", path.display()));
            }
        }
    }
    hits
}

#[test]
fn no_source_can_open_a_remote_debugging_port() {
    let words = vec![
        ["remote", "-debugging"].concat(),
        ["remote_", "debugging"].concat(),
        ["Dev", "Tools", "ActivePort"].concat(),
    ];
    let hits = offenders(&words);
    assert!(hits.is_empty(), "a DevTools door is back: {hits:#?}");
}

#[test]
fn no_webview_is_given_an_inspector() {
    let words = vec![
        ["open_", "devtools"].concat(),
        [".devtools(", "true)"].concat(),
        ["set", "Inspectable"].concat(),
    ];
    let hits = offenders(&words);
    assert!(hits.is_empty(), "a webview inspector is reachable: {hits:#?}");
}

#[test]
fn tauri_does_not_carry_its_devtools_feature() {
    let manifest = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml"))
        .expect("the crate manifest");
    for line in manifest.lines().filter(|l| l.trim_start().starts_with("tauri =")) {
        assert!(
            !line.contains("\"devtools\""),
            "the tauri dependency asks for devtools: {line}"
        );
    }
}
