use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::scope::fs::Scope;
use tauri::utils::config::FsScope;
use tauri::Manager;

/// The two roots reading may reach, exactly as the shipped files spell them.
const HOME: &str = "$HOME/**";

fn read_json(relative: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    let text = fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The `allow` paths one capability permission grants, in file order.
fn granted(capability: &Value, identifier: &str) -> Vec<String> {
    let permissions = capability["permissions"]
        .as_array()
        .expect("the capability lists permissions");
    let entry = permissions
        .iter()
        .find(|p| p["identifier"] == identifier)
        .unwrap_or_else(|| panic!("{identifier} is granted"));
    entry["allow"]
        .as_array()
        .unwrap_or_else(|| panic!("{identifier} is scoped"))
        .iter()
        .map(|a| a["path"].as_str().expect("a scope entry is a path").to_string())
        .collect()
}

fn asset_scope(conf: &Value) -> FsScope {
    serde_json::from_value(conf["app"]["security"]["assetProtocol"]["scope"].clone())
        .expect("the asset protocol has a file scope")
}

/// The real engine, over the real strings. `require_literal_leading_dot` is
/// left unset exactly as the fs plugin leaves it, so this scope answers the way
/// the packaged one does.
fn scope_over(app: &tauri::App<tauri::test::MockRuntime>, paths: &[String]) -> Scope {
    Scope::new(
        app,
        &FsScope::Scope {
            allow: paths.iter().map(PathBuf::from).collect(),
            deny: Vec::new(),
            require_literal_leading_dot: None,
        },
    )
    .expect("the shipped scope builds")
}

/// The files the battery asks about, made real on this machine and swept
/// afterwards. Real files matter: the engine canonicalises what exists, and a
/// fixture that never touched the disk would skip the very step that stops a
/// `..` or a symlink escaping a root.
struct Fixtures {
    home_dir: PathBuf,
    temp_dir: PathBuf,
    /// A document in a home subdirectory.
    home_file: PathBuf,
    /// A pasted image in the system temporary directory.
    temp_file: PathBuf,
    /// Outside both roots, and it must stay outside.
    outside: PathBuf,
    /// The escape symlink itself, so the sweep can unlink it by name.
    link: PathBuf,
    /// Inside `$HOME` to look at, `/etc` once resolved.
    dot_dot: PathBuf,
    /// A symlink under `$TEMP` pointing at a directory in neither root.
    symlinked: PathBuf,
}

impl Fixtures {
    /// `tag` names the calling test. Test threads run at the same time and each
    /// set of fixtures is swept on drop, so one shared name would let one test
    /// delete another's files mid-assertion. That is not a hypothetical: it is
    /// how the first run of this file reported a symlink escape as ALLOWED,
    /// because the file had been swept underneath it and the engine, which only
    /// canonicalises a path that exists, then matched the raw string.
    fn make(app: &tauri::App<tauri::test::MockRuntime>, tag: &str) -> Self {
        let tag = format!("dmux-readable-roots-{}-{tag}", std::process::id());
        let home_dir = app.path().home_dir().expect("a home directory").join(&tag);
        let temp_dir = std::env::temp_dir().join(&tag);
        fs::create_dir_all(&home_dir).expect("the home fixture");
        fs::create_dir_all(&temp_dir).expect("the temp fixture");

        let home_file = home_dir.join("MORNING-NOTE.md");
        fs::write(&home_file, b"# a document under home\n").expect("the home file");

        // Named the way DMUX's own paste names one, because that is the file.
        let temp_file = temp_dir.join("clipboard-2026-08-20-175231-272C73E9.png");
        fs::write(&temp_file, b"not really a png\n").expect("the temp file");

        // `/etc/hosts` is on every Mac and every Linux box, is in neither root,
        // and is the shape of thing a guard exists to keep out.
        let outside = PathBuf::from("/etc/hosts");
        assert!(outside.exists(), "the outside fixture is a real file");

        // Starts inside `$HOME` as a string. Resolves to `/etc/hosts`. One `..`
        // per component of the home path, so this holds wherever home sits
        // rather than assuming it is two levels down.
        let home = app.path().home_dir().expect("a home directory");
        let ups: PathBuf = home.components().skip(1).map(|_| "..").collect();
        let dot_dot = home.join(ups).join("etc").join("hosts");

        let link = temp_dir.join("out");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink("/etc", &link).expect("the escape symlink");
        let symlinked = link.join("hosts");

        Self { home_dir, temp_dir, home_file, temp_file, outside, link, dot_dot, symlinked }
    }
}

impl Drop for Fixtures {
    fn drop(&mut self) {
        // THE SYMLINK GOES FIRST, BY NAME. `remove_dir_all` unlinks a symlink
        // rather than walking into it, so the sweep below is already safe, but
        // this fixture points at `/etc` and a test that leans on that promise
        // should not have to. Unlinked explicitly, the question never arises.
        let _ = fs::remove_file(&self.link);
        let _ = fs::remove_dir_all(&self.home_dir);
        let _ = fs::remove_dir_all(&self.temp_dir);
    }
}

/// Every list DMUX reads through, named so a failure says which one broke.
fn every_read_scope(app: &tauri::App<tauri::test::MockRuntime>, capability: &Value, conf: &Value) -> Vec<(&'static str, Scope)> {
    let mut scopes: Vec<_> = ["fs:allow-read-file", "fs:allow-stat", "opener:allow-open-path"]
        .into_iter().map(|name| (name, scope_over(app, &granted(capability, name)))).collect();
    scopes.push(("assetProtocol", Scope::new(app, &asset_scope(conf)).unwrap()));
    scopes
}

#[test]
fn the_asset_protocol_only_serves_app_data_cache_and_temporary_files_by_default() {
    let conf = read_json("tauri.conf.json");
    let scope = &conf["app"]["security"]["assetProtocol"]["scope"];
    assert_eq!(scope["allow"], serde_json::json!(["$APPLOCALDATA/**", "$APPDATA/**", "$APPCACHE/**", "$TEMP/**"]));
}

#[test]
fn writes_stay_in_app_data_except_for_downloads() {
    let capability = read_json("capabilities/default.json");
    let dmux_dir = "$HOME/Library/Application Support/DMUX";
    for id in ["fs:allow-write-text-file", "fs:allow-remove", "fs:allow-rename"] {
        for path in granted(&capability, id) {
            assert!(path.starts_with(dmux_dir), "{id} allows {path}");
        }
    }
    assert_eq!(
        granted(&capability, "fs:allow-write-file"),
        vec![
            format!("{dmux_dir}/*"),
            format!("{dmux_dir}/**"),
            "$HOME/Downloads/*".to_string(),
        ],
    );
    assert_eq!(
        granted(&capability, "fs:allow-mkdir"),
        vec![
            dmux_dir.to_string(),
            format!("{dmux_dir}/**"),
            "$HOME/Downloads".to_string(),
        ],
    );
}

#[test]
fn the_second_root_is_the_directory_the_paste_writer_uses() {
    let app = tauri::test::mock_app();
    // Tauri resolves the variable the capability names through the same OS call
    // the paste writer uses, so the two cannot point at different directories.
    assert_eq!(
        app.path().parse("$TEMP").expect("$TEMP resolves"),
        std::env::temp_dir(),
    );

    // And the writer really is that call. Read rather than assumed: if
    // `clipboard_save_image` is ever pointed at some other directory, DMUX goes
    // straight back to writing screenshots where it cannot read them, and
    // nothing else in this file would notice.
    let source = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("src/clipboard.rs"),
    )
    .expect("the pasteboard bridge");
    let start = source
        .find("pub fn clipboard_save_image(")
        .expect("the command is declared in that file");
    let body_end = source[start..].find("\n}\n").expect("the command's body is closed") + start;
    let body = &source[start..body_end];
    assert!(
        body.contains("std::env::temp_dir()"),
        "clipboard_save_image must write into the directory $TEMP names",
    );
}

#[test]
fn a_home_document_needs_an_explicit_grant_to_be_served_as_an_asset() {
    let app = tauri::test::mock_app();
    let fixtures = Fixtures::make(&app, "home");
    let capability = read_json("capabilities/default.json");
    let conf = read_json("tauri.conf.json");
    for (name, scope) in every_read_scope(&app, &capability, &conf) {
        assert_eq!(scope.is_allowed(&fixtures.home_file), name != "assetProtocol", "{name}");
    }
}

#[test]
fn a_pasted_screenshot_in_the_temp_folder_now_opens() {
    let app = tauri::test::mock_app();
    let fixtures = Fixtures::make(&app, "temp");
    let capability = read_json("capabilities/default.json");
    let conf = read_json("tauri.conf.json");
    for (name, scope) in every_read_scope(&app, &capability, &conf) {
        assert!(scope.is_allowed(&fixtures.temp_file), "{name}");
    }

    // AND THE ROOT IS WHAT DOES IT. The same engine over the old home-only list
    // refuses the same file, so this test cannot pass for some other reason.
    let home_only = scope_over(&app, &[HOME.to_string()]);
    assert!(!home_only.is_allowed(&fixtures.temp_file));
    assert!(home_only.is_allowed(&fixtures.home_file));
}

#[test]
fn a_file_outside_both_roots_is_still_refused() {
    let app = tauri::test::mock_app();
    let fixtures = Fixtures::make(&app, "outside");
    let capability = read_json("capabilities/default.json");
    let conf = read_json("tauri.conf.json");
    for (name, scope) in every_read_scope(&app, &capability, &conf) {
        assert!(!scope.is_allowed(&fixtures.outside), "{name}");
    }
}

#[test]
fn a_path_that_only_looks_like_it_is_inside_a_root_is_refused() {
    let app = tauri::test::mock_app();
    let fixtures = Fixtures::make(&app, "escape");
    let capability = read_json("capabilities/default.json");
    let conf = read_json("tauri.conf.json");

    // The premise: both escapes are spelled as something under a root, so a
    // guard that matched the string would let them through.
    let home = app.path().home_dir().expect("a home directory");
    assert!(fixtures.dot_dot.starts_with(&home));
    assert!(fixtures.symlinked.starts_with(std::env::temp_dir()));
    // And both really do land on the file in neither root.
    assert_eq!(fs::canonicalize(&fixtures.dot_dot).unwrap(), fs::canonicalize("/etc/hosts").unwrap());
    assert_eq!(
        fs::canonicalize(&fixtures.symlinked).unwrap(),
        fs::canonicalize("/etc/hosts").unwrap(),
    );

    for (name, scope) in every_read_scope(&app, &capability, &conf) {
        assert!(!scope.is_allowed(&fixtures.dot_dot), "{name} allowed a .. escape");
        assert!(!scope.is_allowed(&fixtures.symlinked), "{name} allowed a symlink escape");
    }
}
