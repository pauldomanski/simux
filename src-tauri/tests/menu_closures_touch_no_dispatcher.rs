//! A `with_webview` CLOSURE TOUCHES ITS OWN VIEW AND NO TAURI DISPATCHER.
//!
//! Hub round 1042 (1 Oct, ship H): the first Edit, Copy pressed in a DMUX field
//! hung DMUX's main thread on a mutex, for good. menu.rs had emitted DMUX's own
//! menu item from inside the focused page's `with_webview` closure. On the main
//! thread tauri-runtime-wry 2.11.4 runs that closure inside the very call that
//! builds its message, and that call holds the page dispatcher's `window_id`
//! lock until it returns (`*self.window_id.lock().unwrap()` is an argument of
//! `send_user_message`). The emit's `eval_script` takes the same lock again, and
//! a std Mutex is not reentrant. Every Copy, Cmd+[, Cmd+] and Cmd+Arrow pressed
//! while DMUX had the keyboard took that path. No test saw it: the macOS block
//! does not build on the server, and every suite mocks the runtime.
//!
//! So, in the files whose closures run on the main thread from a menu handler or
//! a command: no closure passed to `with_webview` may emit, evaluate script, or
//! call `with_webview` again, all of which go through a dispatcher. The one act
//! after the decision, `act_after_closure`, may appear in a closure only behind
//! the queued case `if decided.decide(`, where tauri runs the closure from the
//! event loop with no dispatcher lock held. And `page_chord_on_mac` must collect
//! the decision after `with_webview` has returned.
//!
//! The banned words are assembled at run time, so this file never trips itself.

use std::fs;
use std::path::PathBuf;

fn source(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src").join(name);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The text with every comment blanked, so prose about the rule never trips it.
fn code_only(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i..].starts_with(b"//") {
            while i < bytes.len() && bytes[i] != b'\n' {
                out.push(' ');
                i += 1;
            }
        } else if bytes[i..].starts_with(b"/*") {
            while i < bytes.len() && !bytes[i..].starts_with(b"*/") {
                out.push(if bytes[i] == b'\n' { '\n' } else { ' ' });
                i += 1;
            }
            out.push_str("  ");
            i += 2;
        } else {
            out.push(bytes[i] as char);
            i += 1;
        }
    }
    out
}

/// Every closure body handed to `with_webview` in `code`, brace matched from
/// the first `{` after the call.
fn closures(code: &str) -> Vec<String> {
    let call = ["with_", "webview("].concat();
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(at) = code[from..].find(&call) {
        let start = from + at;
        let Some(open) = code[start..].find('{').map(|o| start + o) else { break };
        let mut depth = 0usize;
        let mut end = open;
        for (k, ch) in code[open..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        end = open + k;
                        break;
                    }
                }
                _ => {}
            }
        }
        found.push(code[open..=end].to_string());
        from = start + call.len();
    }
    found
}

fn banned() -> Vec<String> {
    vec![
        ["emit", "_menu("].concat(),
        [".em", "it"].concat(),
        ["ev", "al("].concat(),
        ["eval_", "script"].concat(),
        ["with_", "webview("].concat(),
        ["page_", "history("].concat(),
        // The basics batch, 15 Nov 2026: the find row's emit and its search of
        // every tab, each a sibling of the history walk.
        ["page_", "find("].concat(),
        ["keyboard_", "tab("].concat(),
        ["page_", "zoom("].concat(),
        ["page_", "print("].concat(),
        // The browser shortcuts batch, 21 Nov 2026: the tab chord's emit.
        ["page_", "tab("].concat(),
    ]
}

#[test]
fn no_menu_or_webtab_closure_goes_back_through_a_dispatcher() {
    let mut checked = 0;
    for file in ["menu.rs", "webtab.rs"] {
        let code = code_only(&source(file));
        for body in closures(&code) {
            checked += 1;
            for word in banned() {
                assert!(
                    !body.contains(&word),
                    "{file}: a with_webview closure contains `{word}`, which takes a dispatcher lock \
                     the main thread may already hold; act after the closure returns instead:\n{body}"
                );
            }
            let act = ["act_after_", "closure("].concat();
            for (at, _) in body.match_indices(&act) {
                let before = &body[..at];
                let guard = before.rfind("if decided.decide(").unwrap_or(0);
                assert!(
                    guard > 0 && !before[guard..].contains('}'),
                    "{file}: act_after_closure runs inside a closure outside the queued case:\n{body}"
                );
            }
        }
    }
    // menu.rs: the page chord closure and the tab history closure; webtab.rs:
    // the state read and the history act. A drop means the sweep went blind.
    assert!(checked >= 4, "only {checked} with_webview closures found");
}

#[test]
fn the_page_chord_collects_its_decision_after_the_closure_returns() {
    let code = code_only(&source("menu.rs"));
    let start = code.find("fn page_chord_on_mac").expect("page_chord_on_mac is in menu.rs");
    let end = start + code[start..].find("\nfn ").unwrap_or(code.len() - start);
    let body = &code[start..end];
    let call = body.find(&["with_", "webview("].concat()).expect("page_chord_on_mac asks with_webview");
    let collect = body.find("handoff.collect()").expect("page_chord_on_mac collects the decision");
    assert!(collect > call, "the decision must be collected after with_webview, not before");
    assert!(
        body[collect..].contains("act_after_closure("),
        "the collected decision must be acted on by act_after_closure"
    );
}
