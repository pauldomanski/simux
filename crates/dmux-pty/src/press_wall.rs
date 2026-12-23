//! Apply the copy restrictions before opening a file or starting a host command.

pub const LEDGER: &str = include_str!("../press-wall-ledger.tsv");

pub const ALLOWED_IN_A_COPY: &str = "ALLOWED IN A COPY";
pub const REFUSED_IN_A_COPY: &str = "REFUSED IN A COPY";

/// One ledger row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LedgerRow<'a> {
    pub kind: &'a str,
    pub name: &'a str,
    pub allowed: bool,
    pub reason: &'a str,
}

/// Every row of `text`, or the first malformed line's number and why.
pub fn ledger_rows(text: &str) -> Result<Vec<LedgerRow<'_>>, String> {
    let mut rows = Vec::new();
    for (index, line) in text.lines().enumerate() {
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        let [kind, name, verdict, reason] = fields[..] else {
            return Err(format!("line {}: {} fields, not 4", index + 1, fields.len()));
        };
        if kind != "command" && kind != "remote" {
            return Err(format!("line {}: kind {kind:?} is not command or remote", index + 1));
        }
        let allowed = match verdict {
            ALLOWED_IN_A_COPY => true,
            REFUSED_IN_A_COPY => false,
            _ => return Err(format!("line {}: verdict {verdict:?} is not one of the two", index + 1)),
        };
        rows.push(LedgerRow { kind, name, allowed, reason });
    }
    Ok(rows)
}

pub fn command_allowed_in_a_copy(name: &str) -> Option<bool> {
    ledger_rows(LEDGER).ok()?.into_iter().find(|row| row.kind == "command" && row.name == name).map(|row| row.allowed)
}

/// What a press copy refuses outright, beyond the ssh wall: each kind has one plain sentence true of a test copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MacSide {
    /// A login keychain item written or removed (credential_set, credential_remove).
    Keychain,
    /// known_hosts or a key pair under ~/.ssh (onboard_known_hosts_add, onboard_ssh_key_create).
    SshFolder,
    /// Saving media directly in Downloads is disabled in a test copy.
    /// The other download commands check their final path with [`copy_downloads_refusal`].
    OutsideHome,
    /// The system pasteboard (clipboard_write, clipboard_native_copy).
    Clipboard,
    /// A file uploaded into a lane's drops folder (upload_file, upload_workspace_file).
    Upload,
    /// A pasted picture written onto the lane host (clipboard_save_image, clipboard_save_lane_image).
    PastedPicture,
    /// A real Claude turn on a seat, and its kill (seat_turn_start, seat_turn_cancel).
    SeatTurn,
    /// The onboarding runtime programs on a host (onboard_runtime_exec, onboard_runtime_pty).
    OnboardRuntime,

    EstateShell,
    /// A plain shell on this Mac (pty_spawn with the mac target).
    MacShell,

    Desk,
    /// git run on a project folder it is handed (prepare_project_repo).
    ProjectRepo,
    /// The app bundle copied into Applications, the old one moved to the Trash (onboard_move_to_applications).
    MoveToApplications,
}

/// The one plain sentence a press copy answers for `what`.
pub fn copy_refusal_sentence(what: MacSide) -> &'static str {
    match what {
        MacSide::Keychain => "Test copy: logins are not saved to or removed from the keychain here.",
        MacSide::SshFolder => "Test copy: nothing is written to the ssh folder here.",
        MacSide::OutsideHome => "Test copy: files are not saved to Documents or Downloads here.",
        MacSide::Clipboard => "Test copy: the clipboard is left as it is.",
        MacSide::Upload => "Test copy: files are not uploaded to a lane from here.",
        MacSide::PastedPicture => "Test copy: pasted pictures are not uploaded to a lane from here.",
        MacSide::SeatTurn => "Test copy: no Claude turn runs on a seat from here.",
        MacSide::OnboardRuntime => "Test copy: setup programs do not run on a server from here.",
        MacSide::EstateShell => "Test copy: a server shell is not opened from here.",
        MacSide::MacShell => "Test copy: a shell on this Mac is not opened from here.",
        MacSide::Desk => "Test copy: the desk is not started from here.",
        MacSide::ProjectRepo => "Test copy: no project folder is made into a repository from here.",
        MacSide::MoveToApplications => "Test copy: the app is not moved into Applications from here.",
    }
}

pub fn pty_target_refusal(target: Option<&str>) -> Option<&'static str> {
    pty_target_refusal_for(std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok().as_deref(), target)
}

/// The pure form of [`pty_target_refusal`].
pub fn pty_target_refusal_for(press_root: Option<&str>, target: Option<&str>) -> Option<&'static str> {
    match target {
        Some("desk") => copy_refusal_for(press_root, MacSide::Desk),
        Some("mac") => copy_refusal_for(press_root, MacSide::MacShell),
        _ => None,
    }
}

/// What a press copy answers a Downloads write it will not make.
pub const DOWNLOADS_REFUSED: &str = "Test copy: files are saved only inside this copy's own Downloads folder.";

/// THE ONE CHECK every Downloads writer passes in a press copy (copy_to_downloads, fetch_remote_file, save_data_url),
/// made after the final name is chosen and before a byte is written. `Some(sentence)` refuses; outside a copy (the press
/// root unset or blank) it answers None at once and reads nothing else, so the writer runs exactly as before.
pub fn copy_downloads_refusal(target: &std::path::Path) -> Option<String> {
    let root = std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok();
    let home = std::env::var_os("HOME");
    copy_downloads_refusal_for(root.as_deref(), home.as_deref().map(std::path::Path::new), target)
}

/// The pure form of [`copy_downloads_refusal`]: in a copy, [`downloads_target_check`] against `home`.
pub fn copy_downloads_refusal_for(press_root: Option<&str>, home: Option<&std::path::Path>, target: &std::path::Path) -> Option<String> {
    if !crate::is_press_copy(press_root) {
        return None;
    }
    let Some(home) = home.filter(|home| !home.as_os_str().is_empty()) else {
        return Some(DOWNLOADS_REFUSED.to_string());
    };
    downloads_target_check(home, target).err().map(|_| DOWNLOADS_REFUSED.to_string())
}

/// Is `target` a file to be written directly or deeper inside `home`'s own Downloads folder, compared canonical to
/// canonical (macOS reaches /var and /tmp through /private links, so a plain prefix would refuse a lawful path or
/// pass a link)? Err, with why, when HOME or its Downloads cannot be canonicalized, when Downloads resolves outside
/// HOME, when the target has no plain file name, when its folder resolves outside Downloads, or when the target
/// itself is a symlink (a dangling one included: the writers would write through it).
pub fn downloads_target_check(home: &std::path::Path, target: &std::path::Path) -> Result<(), String> {
    use std::path::Component;
    let home_real = std::fs::canonicalize(home).map_err(|e| format!("HOME cannot be resolved: {e}"))?;
    let downloads = std::fs::canonicalize(home.join("Downloads")).map_err(|e| format!("Downloads cannot be resolved: {e}"))?;
    if !downloads.starts_with(&home_real) || downloads == home_real {
        return Err("Downloads resolves outside HOME".to_string());
    }
    if !matches!(target.components().next_back(), Some(Component::Normal(_))) {
        return Err("the target has no plain file name".to_string());
    }
    let parent = target.parent().filter(|p| !p.as_os_str().is_empty()).ok_or_else(|| "the target has no folder".to_string())?;
    let parent_real = std::fs::canonicalize(parent).map_err(|e| format!("the target's folder cannot be resolved: {e}"))?;
    if !parent_real.starts_with(&downloads) {
        return Err("the target's folder resolves outside Downloads".to_string());
    }
    match std::fs::symlink_metadata(target) {
        Ok(meta) if meta.file_type().is_symlink() => Err("the target is a symlink".to_string()),
        Ok(meta) if !meta.is_file() => Err("the target is not a plain file".to_string()),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("the target cannot be read: {e}")),
    }
}

/// `Some(sentence)` when THIS process is a press copy (the press root set and not blank), else None and nothing else
/// is read. Every src-tauri command that does one of these things asks this first, in one line.
pub fn copy_refusal(what: MacSide) -> Option<&'static str> {
    copy_refusal_for(std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok().as_deref(), what)
}

/// The pure form of [`copy_refusal`].
pub fn copy_refusal_for(press_root: Option<&str>, what: MacSide) -> Option<&'static str> {
    crate::is_press_copy(press_root).then(|| copy_refusal_sentence(what))
}

pub const PRESS_GUARD: &str = "g() { echo \"DMUX-ERR the press tree guard refused this step: $1.\"; \
echo \"DMUX-ERR the press tree guard refused this step: $1.\" >&2; exit 9; }; \
case \"$1\" in scratch/*/press/*/answers) ;; *) g \"the press root is not a press answers root\";; esac; \
t=\"${1%/answers}\"; t=\"${t##*/press/}\"; \
case \"$t\" in \"\"|*/*) g \"the press root is not a press answers root\";; esac; \
n() { case \"$1\" in \"\"|.*|*/*|*..*|*[!A-Za-z0-9._-]*) g \"the name is not plain\";; esac; }; \
case \"/$1/\" in */../*|*/./*|*//*) g \"the press root is not a plain path\";; esac; \
case \"$1\" in *[!A-Za-z0-9._/-]*) g \"the press root is not a plain path\";; esac; \
case \"/$2/\" in */../*|*/./*|*//*) g \"the target is not a plain path\";; esac; \
case \"$2\" in \"\"|/*|*[!A-Za-z0-9._/-]*) g \"the target is not a plain path\";; esac; \
r=$(cd -P \"$HOME/${1%/answers}\" 2>/dev/null && pwd -P) || g \"the press tree is not there\"; \
a=\"$HOME/${1%/answers}/$2\"; \
if [ -L \"$a\" ]; then g \"the target is a symlink\"; fi; \
while [ ! -e \"$a\" ] && [ ! -L \"$a\" ]; do a=\"${a%/*}\"; done; \
[ -d \"$a\" ] || a=\"${a%/*}\"; \
a=$(cd -P \"$a\" 2>/dev/null && pwd -P) || g \"the target cannot be resolved\"; \
case \"$a/\" in \"$r\"/*) ;; *) g \"the target resolves outside the press tree\";; esac; ";

/// The reply writer's tail in a press copy: [`crate`]'s `answers_reply_script` with every value a positional word
/// (`$3` the note's stem, `$4` the byte count, `$5` the sha256) and the folder `$HOME/<press tree>/$2`, the target the
/// guard checked. Same rules: never over a file, the bytes on stdin through a temporary file, checked by count and
/// digest before one `mv`, the same words already filed answer that path again.
pub const PRESS_TAIL_REPLY: &str = "n \"$3\"; set -e; d=\"$HOME/${1%/answers}/$2\"; s=\"$3\"; mkdir -p \"$d\"; f=\"$d/$s.md\"; \
if [ -s \"$f\" ]; then n=2; while [ -e \"$d/$s-$n.md\" ]; do n=$((n + 1)); \
if [ \"$n\" -gt 60 ]; then echo \"too many replies to that note\" >&2; exit 3; fi; done; f=\"$d/$s-$n.md\"; fi; \
t=\"$d/.tmp-$s-$$\"; trap \"rm -f \\\"$t\\\"\" EXIT; cat > \"$t\"; \
h() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < \"$1\"; \
elif command -v shasum >/dev/null 2>&1; then shasum -a 256 < \"$1\"; \
else openssl dgst -sha256 < \"$1\"; fi | sed \"s/^.*= *//; s/[^0-9a-f].*\\$//\"; }; \
n=$(wc -c < \"$t\" | tr -d \" \"); \
if [ \"$n\" != \"$4\" ] || [ \"$(h \"$t\")\" != \"$5\" ]; then \
echo \"the reply arrived short ($n of $4 bytes), so it was not filed\" >&2; exit 4; fi; \
for x in \"$d/$s.md\" \"$d/$s\"-*.md; do if [ -f \"$x\" ] && [ \"$(h \"$x\")\" = \"$5\" ]; then \
printf \"%s\\n%s\\n\" \"$x\" \"$5\"; exit 0; fi; done; \
mv -f \"$t\" \"$f\"; printf \"%s\\n%s\\n\" \"$f\" \"$(h \"$f\")\"";

pub fn press_tree_line(root: &str, target: &str, tail: &str, words: &[&str]) -> Option<String> {
    let root = crate::press_answers_root_from(true, Some(root))?;
    if [root.as_str(), target, tail].iter().any(|w| w.contains('\'')) {
        return None;
    }
    let mut line = format!("/bin/sh -c '{PRESS_GUARD}{tail}' dmux-press '{root}' '{target}'");
    for word in words {
        line.push(' ');
        line.push_str(&crate::single_quoted(word));
    }
    Some(line)
}

/// The sha256 of a text, in lowercase hex, as the allow list pins it.
pub fn sha256_hex(text: &str) -> String {
    use sha2::Digest as _;
    sha2::Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// The allow list, compiled in: one entry a line, `family<TAB>template`. See the file's own header for the template words.
pub const ALLOW: &str = include_str!("../press-wall-allow.txt");

/// What a press copy answers a remote call the allow list does not name, in one plain sentence true of a test copy.
pub const WALL_REFUSED: &str = "Test copy: this call is not on the copy's allow list, so nothing left this SIMUX.";

/// The ssh `-o` options a call may carry in a copy: the held connection's own (doccache control_flags adds Compression),
/// never a forward, a proxy or a local command.
const SSH_OPTIONS: &[&str] = &[
    "BatchMode",
    "ConnectTimeout",
    "ControlMaster",
    "ControlPath",
    "ControlPersist",
    "ServerAliveInterval",
    "ServerAliveCountMax",
    "LogLevel",
    "Compression",
];

/// THE GATE every routed remote call passes before it runs. Outside a press copy (the press root unset or blank) it
/// answers Ok at once and reads nothing else, so the call runs exactly as before. In a copy it denies by default: the
/// call passes only when [`wall_gate_for`] finds its family's template in [`ALLOW`].
pub fn wall_gate(family: &str, program: &str, args: &[&str]) -> Result<(), String> {
    let root = std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok();
    if !crate::is_press_copy(root.as_deref()) {
        return Ok(());
    }
    wall_gate_for(ALLOW, &crate::ssh_bin(), family, program, args)
}

/// The pure gate, for a process that IS a press copy: `allow` is the list, `ssh_program` the ssh the app runs.
pub fn wall_gate_for(allow: &str, ssh_program: &str, family: &str, program: &str, args: &[&str]) -> Result<(), String> {
    let refused = || Err(WALL_REFUSED.to_string());
    let remote = if program == ssh_program {
        let Some((remote, head)) = args.split_last() else { return refused() };
        if !ssh_head_lawful(head) {
            return refused();
        }
        *remote
    } else if program == crate::transport::LOCAL_SHELL && args.len() == 2 && args[0] == "-c" {
        args[1]
    } else {
        return refused();
    };
    let Some(tokens) = shell_tokens(remote) else { return refused() };
    let matched = allow
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .filter_map(|line| line.split_once('\t'))
        .filter(|(name, _)| *name == family)
        .any(|(_, template)| {
            // The template is read by the same tokenizer, so a quoted literal with blanks in it stays one word.
            let Some(want) = shell_tokens(template) else { return false };
            let want: Vec<&str> = want.iter().map(|token| token.raw.as_str()).collect();
            template_matches(&want, &tokens)
        });
    if matched {
        Ok(())
    } else {
        refused()
    }
}

/// THE ONE GATE FOR A PASTED PICTURE IN A COPY. A press copy may upload a pasted picture to a lane only when
/// [`crate::press_may_send_to`], the very function its sends use (lib.rs `lane_argv`, `press_closed`), allows that lane
/// under the press list `press` ([`crate::press_send_lanes`]: `None` outside a copy, so nothing changes there). Any other
/// lane gets today's words, [`copy_refusal_sentence`] for [`MacSide::PastedPicture`], unchanged.
///
/// ALL MACS: pure over the list; it reads no Mac fact, so it answers the same on every macOS and WebKit.
pub fn pasted_picture_refusal_with(press: Option<&[String]>, lane: &str) -> Option<&'static str> {
    press.is_some().then_some(()).filter(|()| !crate::press_may_send_to(press, lane))
        .map(|()| copy_refusal_sentence(MacSide::PastedPicture))
}

/// The pure form over the two environment values, for tests: the list is built by the same
/// [`crate::press_send_lanes_from`] the sends use, so an override naming a real lane (not a `hubpress-` stub and not the
/// scratch default) is dropped there and the upload refuses with it.
pub fn pasted_picture_refusal_for(press_root: Option<&str>, lanes: Option<&str>, lane: &str) -> Option<&'static str> {
    pasted_picture_refusal_with(crate::press_send_lanes_from(press_root, lanes).as_deref(), lane)
}

/// This process's answer. A refusal is logged, in the copy's existing log route (stderr, as [`crate::press_send_lanes`]
/// says its drops), with the lane it refused; the lane is shown quoted and escaped, so no byte of it can forge a line.
pub fn pasted_picture_refusal(lane: &str) -> Option<&'static str> {
    let refused = pasted_picture_refusal_with(crate::press_send_lanes().as_deref(), lane);
    if refused.is_some() {
        eprintln!("Test copy: a pasted picture for the lane {lane:?} was refused, which this copy does not write to.");
    }
    refused
}

/// The wall step of a pasted picture's upload. Outside a copy it answers Ok at once. In a copy the lane gate
/// ([`pasted_picture_refusal`]) has already passed before this runs; the upload script carries per paste values (folder,
/// stamp, tag, size), so no digest can pin it in the allow list, and the step instead holds the ssh side to the lawful
/// shape ([`ssh_head_lawful`]) and the remote line to exactly the line the caller built, nothing else.
pub fn pasted_picture_wall(program: &str, args: &[&str], built: &str) -> Result<(), String> {
    let root = std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok();
    if !crate::is_press_copy(root.as_deref()) {
        return Ok(());
    }
    pasted_picture_wall_for(&crate::ssh_bin(), program, args, built)
}

/// The pure step, for a process that IS a press copy.
pub fn pasted_picture_wall_for(ssh_program: &str, program: &str, args: &[&str], built: &str) -> Result<(), String> {
    let remote = if program == ssh_program {
        match args.split_last() {
            Some((remote, head)) if ssh_head_lawful(head) => *remote,
            _ => return Err(WALL_REFUSED.to_string()),
        }
    } else if program == crate::transport::LOCAL_SHELL && args.len() == 2 && args[0] == "-c" {
        args[1]
    } else {
        return Err(WALL_REFUSED.to_string());
    };
    if remote == built { Ok(()) } else { Err(WALL_REFUSED.to_string()) }
}

/// The ssh words before the remote line: only `-o <known option>=<value>`, `-i <path>` and `-p <port>`, then exactly one
/// plain target (no blank, no leading dash).
fn ssh_head_lawful(head: &[&str]) -> bool {
    let Some((target, options)) = head.split_last() else { return false };
    let plain = |w: &str| !w.is_empty() && !w.starts_with('-') && !w.chars().any(char::is_whitespace);
    if !plain(target) {
        return false;
    }
    let mut at = 0;
    while at < options.len() {
        let (flag, Some(value)) = (options[at], options.get(at + 1)) else { return false };
        let lawful = match flag {
            // A ControlPath may sit under a folder with a blank in its name (macOS app data); no other value may.
            "-o" => value.split_once('=').is_some_and(|(key, val)| {
                SSH_OPTIONS.contains(&key)
                    && !val.contains(['\n', '\r'])
                    && (key == "ControlPath" || !val.chars().any(char::is_whitespace))
            }),
            "-i" => plain(value),
            "-p" => !value.is_empty() && value.chars().all(|c| c.is_ascii_digit()),
            _ => false,
        };
        if !lawful {
            return false;
        }
        at += 2;
    }
    true
}

/// One remote token as the shell would see it: its raw text and its unquoted text. Only single quotes, a backslash
/// escape outside quotes and plain characters are read; a double quote, `$`, a backquote, `;`, `&` other than in `&&`,
/// `|` other than in `||`, a newline or an unclosed quote makes the line unreadable and so refused.
struct Token {
    raw: String,
    text: String,
}

fn shell_tokens(line: &str) -> Option<Vec<Token>> {
    let mut tokens = Vec::new();
    let mut chars = line.chars().peekable();
    loop {
        while chars.peek().is_some_and(|c| *c == ' ' || *c == '\t') {
            chars.next();
        }
        if chars.peek().is_none() {
            return Some(tokens);
        }
        let (mut raw, mut text) = (String::new(), String::new());
        let mut bare_joiner = false;
        while let Some(&c) = chars.peek() {
            if c == ' ' || c == '\t' {
                break;
            }
            chars.next();
            raw.push(c);
            match c {
                '\'' => loop {
                    let inner = chars.next()?;
                    raw.push(inner);
                    if inner == '\'' {
                        break;
                    }
                    text.push(inner);
                },
                '\\' => {
                    let escaped = chars.next()?;
                    raw.push(escaped);
                    text.push(escaped);
                }
                '"' | '$' | '`' | ';' | '\n' | '\r' | '(' | ')' | '<' => return None,
                '&' | '|' => {
                    bare_joiner = true;
                    text.push(c);
                }
                _ => text.push(c),
            }
        }
        // `&` and `|` outside quotes stand only as a whole `&&` or `||`; inside quotes they are plain text.
        if bare_joiner && raw != "&&" && raw != "||" {
            return None;
        }
        tokens.push(Token { raw, text });
    }
}

/// A single quoted literal with no quote inside it: `'...'`.
fn is_quoted_word(token: &Token) -> bool {
    token.raw.len() >= 2 && token.raw.starts_with('\'') && token.raw.ends_with('\'') && !token.raw[1..token.raw.len() - 1].contains('\'')
}

fn template_matches(want: &[&str], got: &[Token]) -> bool {
    let Some((head, rest)) = want.split_first() else { return got.is_empty() };
    match *head {
        "'@word...'" => {
            (0..=got.len()).take_while(|&n| n == 0 || is_quoted_word(&got[n - 1])).any(|n| template_matches(rest, &got[n..]))
        }
        "'@word'" => got.first().is_some_and(is_quoted_word) && template_matches(rest, &got[1..]),
        word if word.starts_with("'@sha256:") && word.ends_with('\'') => {
            let hex = &word["'@sha256:".len()..word.len() - 1];
            got.first().is_some_and(|token| {
                use sha2::Digest as _;
                let digest = sha2::Sha256::digest(token.text.as_bytes());
                let found: String = digest.iter().map(|b| format!("{b:02x}")).collect();
                found == hex
            }) && template_matches(rest, &got[1..])
        }
        literal => got.first().is_some_and(|token| token.raw == literal) && template_matches(rest, &got[1..]),
    }
}

#[cfg(test)]
mod ledger_tests {
    use super::*;

    #[test]
    fn the_compiled_ledger_parses_and_names_both_kinds() {
        let rows = ledger_rows(LEDGER).expect("the ledger parses");
        let app = include_str!("../../../src-tauri/src/app.rs");
        let registrations = app.split_once("tauri::generate_handler![").unwrap().1.split_once(']').unwrap().0;
        let commands: std::collections::BTreeSet<_> = registrations.lines()
            .map(str::trim).filter(|line| !line.starts_with("//"))
            .filter_map(|line| line.trim_end_matches(',').rsplit_once("::").map(|(_, name)| name))
            .collect();
        let listed = rows.iter().filter(|row| row.kind == "command").map(|row| row.name).collect();
        assert_eq!(commands, listed);
        assert!(rows.iter().any(|row| row.kind == "remote" && row.allowed));
        assert!(rows.iter().any(|row| row.kind == "remote" && !row.allowed));
        assert!(rows.iter().all(|row| row.reason.trim().len() >= 8));
        assert_eq!(command_allowed_in_a_copy("create_lane"), Some(false));
        assert_eq!(command_allowed_in_a_copy("lane_status"), Some(true));
        assert_eq!(command_allowed_in_a_copy("no_such_command"), None);
    }

    /// Outside a press copy the gate answers Ok for anything and reads nothing more: the call runs as before.
    #[test]
    fn outside_a_press_copy_the_gate_lets_everything_through_unread() {
        if crate::is_press_copy(std::env::var(crate::PRESS_ANSWERS_ROOT_ENV).ok().as_deref()) {
            return; // this test process was started as a press copy; the pure tests below still hold the copy's side
        }
        assert_eq!(wall_gate("no_such_family", "/no/such/program", &["anything at all"]), Ok(()));
    }

    /// In a copy: an exact template passes; a word too many, a missing word, an unquoted word, a double quote, a
    /// substitution or an unknown ssh option is refused, and so is a family with no entry.
    #[test]
    fn a_press_copy_passes_only_an_exact_template() {
        let allow = "fam.read\tcat '@word' '@word...' || echo 'no such file'\n# fam.read\trm '@word'\n";
        let ok = |remote: &str| wall_gate_for(allow, "ssh", "fam.read", "ssh", &["-o", "BatchMode=yes", "h", remote]);
        assert_eq!(ok("cat 'a' || echo 'no such file'"), Ok(()));
        assert_eq!(ok("cat 'a' 'b c' 'd' || echo 'no such file'"), Ok(()));
        assert_eq!(ok("cat  'a'   || echo 'no such file'"), Ok(()), "blanks between tokens are not words");
        for bad in [
            "cat || echo 'no such file'",
            "cat a || echo 'no such file'",
            "cat 'a' || echo 'no such file' ; rm -rf x",
            "cat 'a' || echo 'no such file' 'x'",
            "cat \"a\" || echo 'no such file'",
            "cat '$(id)'x || echo 'no such file'",
            "cat 'a' | sh || echo 'no such file'",
            "rm 'a'",
            "cat 'a",
        ] {
            assert_eq!(ok(bad), Err(WALL_REFUSED.to_string()), "{bad}");
        }
        fn args(opt: &str) -> Vec<&str> {
            vec!["-o", opt, "h", "cat 'a' || echo 'no such file'"]
        }
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &args("ControlPath=/x/y")).is_ok());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &args("ProxyCommand=nc")).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &args("RemoteForward=1:h:2")).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &["-L", "1:h:2", "h", "cat 'a' || echo 'no such file'"]).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &["-p", "22x", "h", "cat 'a' || echo 'no such file'"]).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &["-oBatchMode=yes", "h", "cat 'a' || echo 'no such file'"]).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "mosh", &["h", "cat 'a' || echo 'no such file'"]).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.other", "ssh", &["h", "cat 'a' || echo 'no such file'"]).is_err());
        assert!(wall_gate_for(allow, "ssh", "fam.read", "ssh", &[]).is_err());
    }

    /// The compiled allow list is one entry a line, `family<TAB>template`, and every digest in it is 64 hex digits.
    #[test]
    fn the_compiled_allow_list_is_one_entry_a_line() {
        let entries: Vec<&str> = ALLOW.lines().filter(|l| !l.starts_with('#') && !l.trim().is_empty()).collect();
        assert!(!entries.is_empty());
        for entry in entries {
            let (family, template) = entry.split_once('\t').expect("a tab");
            assert!(family.contains('.') && !family.contains(' '), "{entry}");
            for word in template.split(' ').filter(|w| w.starts_with("'@sha256:")) {
                let hex = word.trim_start_matches("'@sha256:").trim_end_matches('\'');
                assert!(hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()), "{word}");
            }
        }
    }

    #[test]
    fn a_press_copy_uploads_a_pasted_picture_to_its_scratch_lane_only() {
        let root = Some("scratch/press-x/answers");
        let today = copy_refusal_sentence(MacSide::PastedPicture);
        assert_eq!(today, "Test copy: pasted pictures are not uploaded to a lane from here.");
        // The scratch lane (the default list) is allowed; a stub lane the launcher names is allowed.
        assert_eq!(pasted_picture_refusal_for(root, None, crate::PRESS_SCRATCH_LANE), Some(today));
        assert_eq!(pasted_picture_refusal_for(root, Some("  "), crate::PRESS_SCRATCH_LANE), Some(today));
        assert_eq!(pasted_picture_refusal_for(root, Some("hubpress-works"), "hubpress-works"), None);
        // Any other lane, real or not, is refused in today's words, and so is a blank lane.
        for lane in ["dmux", "assistant", "system", "terminal-press-scratch2", "hubpress-works", ""] {
            assert_eq!(pasted_picture_refusal_for(root, None, lane), Some(today), "{lane:?}");
        }
        // THE OVERRIDE: a list naming a real lane drops it, so that lane is refused, and the scratch lane is no longer
        // allowed by default either (a set list that keeps nothing is no lane at all).
        assert_eq!(pasted_picture_refusal_for(root, Some("dmux"), "dmux"), Some(today));
        assert_eq!(pasted_picture_refusal_for(root, Some("dmux,assistant"), "assistant"), Some(today));
        assert_eq!(pasted_picture_refusal_for(root, Some("dmux"), crate::PRESS_SCRATCH_LANE), Some(today));
        assert_eq!(pasted_picture_refusal_for(root, Some("../dmux"), "dmux"), Some(today));
        // The same function the sends use decides: the two never disagree on any lane or list.
        for list in [None, Some(""), Some("dmux"), Some("hubpress-works"), Some("hubpress-works dmux")] {
            for lane in ["dmux", "goldcrest", "hubpress-works", "hubpress-silent", ""] {
                let press = crate::press_send_lanes_from(root, list);
                assert_eq!(
                    pasted_picture_refusal_for(root, list, lane).is_none(),
                    crate::press_may_send_to(press.as_deref(), lane),
                    "{list:?} {lane:?}"
                );
            }
        }

        for lane in ["dmux", "goldcrest", ""] {
            assert_eq!(pasted_picture_refusal_for(None, None, lane), None);
            assert_eq!(pasted_picture_refusal_for(Some("  "), Some("dmux"), lane), None);
        }
    }

    /// The wall step lets through only the exact line the upload built, over a lawful ssh head or the local shell.
    #[test]
    fn the_pasted_picture_wall_step_passes_only_the_line_the_upload_built() {
        let built = "sh -c 'echo hi'";
        let ok = pasted_picture_wall_for("ssh", "ssh", &["-o", "BatchMode=yes", "host", built], built);
        assert_eq!(ok, Ok(()));
        assert_eq!(pasted_picture_wall_for("ssh", crate::transport::LOCAL_SHELL, &["-c", built], built), Ok(()));
        let refused = Err(WALL_REFUSED.to_string());
        assert_eq!(pasted_picture_wall_for("ssh", "ssh", &["host", "sh -c 'rm -rf ~'"], built), refused);
        assert_eq!(pasted_picture_wall_for("ssh", "ssh", &["-o", "ProxyCommand=x", "host", built], built), refused);
        assert_eq!(pasted_picture_wall_for("ssh", "ssh", &["-o", "BatchMode=yes", "-x host", built], built), refused);
        assert_eq!(pasted_picture_wall_for("ssh", "/usr/bin/curl", &["-c", built], built), refused);
        assert_eq!(pasted_picture_wall_for("ssh", "ssh", &[], built), refused);
        // The family still has no allow list line: the standing wall refuses it, as before.
        assert_eq!(wall_gate_for(ALLOW, "ssh", "lane.pasted_picture", "ssh", &["host", built]), refused);
    }

    /// In a press copy every Mac side kind is refused with its own sentence; outside one (unset or blank) none is.
    #[test]
    fn a_press_copy_refuses_every_mac_side_kind_in_its_own_words() {
        let kinds = [
            MacSide::Keychain,
            MacSide::SshFolder,
            MacSide::OutsideHome,
            MacSide::Clipboard,
            MacSide::Upload,
            MacSide::PastedPicture,
            MacSide::SeatTurn,
            MacSide::OnboardRuntime,
            MacSide::EstateShell,
            MacSide::MacShell,
            MacSide::Desk,
            MacSide::ProjectRepo,
            MacSide::MoveToApplications,
        ];
        let mut said = std::collections::HashSet::new();
        for kind in kinds {
            let sentence = copy_refusal_for(Some("scratch/press-x/answers"), kind).expect("refused in a copy");
            assert!(sentence.starts_with("Test copy: ") && sentence.ends_with('.'), "{sentence}");
            assert!(!sentence.contains('\u{2014}') && !sentence.contains('\u{2013}'));
            assert!(said.insert(sentence), "one sentence a kind: {sentence}");
            assert_eq!(copy_refusal_for(None, kind), None);
            assert_eq!(copy_refusal_for(Some("  "), kind), None);
        }
    }

    /// The write families routed through the gate have no allow entry, so a copy refuses each of them whatever its line.
    #[test]
    fn the_routed_write_families_have_no_allow_entry() {
        for family in [
            "rotation.divert",
            "seat.reservation",
            "composer.preserve",
            "anvil.belt_mark",
            "anvil.belt_file",
            "desk.marker",
            "desk.register",
            "desk.heartbeat",
            "lane.model_switch",
            "lane.model_pin",
            "lane.faces_write",
            "lane.map_write",
            "lane.map_and_projects_write",
            "lane.lab_switch",
            "answers.app_presence",
            "answers.failure_report",
            "inbox.mark",
            "lane.create_now",
            "seat.switch",
            "lane.archive_mark",
            "lane.start",
            "lane.rename_front",
            "lane.reclaim_size",
            "lane.release_window",
            "lane.make-folder",
            "viewer.attach_set",
            "lane.upload",
            "lane.pasted_picture",
            "seat.turn",
            "runtime.exec",
            "runtime.server_host",
            "runtime.server_bundle",
            "send_record.write",
            "send_record.mark_typed",
            "lane.effort_set",
        ] {
            assert!(!ALLOW.lines().any(|line| line.starts_with(&format!("{family}\t"))), "{family}");
            assert_eq!(
                wall_gate_for(ALLOW, "ssh", family, "ssh", &["-o", "BatchMode=yes", "h", "true"]),
                Err(WALL_REFUSED.to_string()),
                "{family}"
            );
        }
    }

    /// The folder check passes in a copy with up to three matches, a path with a blank in it included; make folder never.
    #[test]
    fn a_press_copy_checks_a_folder_and_never_makes_one() {
        let script = crate::LIFECYCLE_SCRIPT;
        let gate = |family: &str, remote: String| wall_gate_for(ALLOW, "ssh", family, "ssh", &["-o", "ConnectTimeout=8", "h", &remote]);
        assert_eq!(gate("lane.folder", format!("python3 ~/{script} folder '/home/p/clients/acme co'")), Ok(()));
        let three = format!("python3 ~/{script} folder '~/a' --match '/x' --match '/y y' --match 'z'");
        assert_eq!(gate("lane.folder", three), Ok(()));
        let four = format!("python3 ~/{script} folder '~/a' --match 'w' --match 'x' --match 'y' --match 'z'");
        assert!(gate("lane.folder", four).is_err(), "more matches than the list names");
        assert!(gate("lane.make-folder", format!("python3 ~/{script} make-folder '~/acme'")).is_err());
        assert!(gate("lane.folder", format!("python3 ~/{script} make-folder '~/acme'")).is_err(), "make folder under the check's name");
    }

    #[test]
    fn the_allow_header_names_exactly_the_ssh_options_the_gate_takes() {
        let mut code: Vec<&str> = SSH_OPTIONS.to_vec();
        code.sort_unstable();
        let header: String = ALLOW.lines().filter(|l| l.starts_with('#')).map(|l| l.trim_start_matches('#').trim()).collect::<Vec<_>>().join(" ");
        let prose = header.split_once("are only -o (").and_then(|(_, rest)| rest.split_once(')')).map(|(list, _)| list).expect("the prose list");
        let mut prose: Vec<&str> = prose.split(',').map(str::trim).collect();
        prose.sort_unstable();
        assert_eq!(prose, code, "the header's prose list of -o keys differs from SSH_OPTIONS");
        let line = ALLOW.lines().find_map(|l| l.strip_prefix("# SSH-O-KEYS: ")).expect("the SSH-O-KEYS line");
        let mut keys: Vec<&str> = line.split_whitespace().collect();
        keys.sort_unstable();
        assert_eq!(keys, code, "the SSH-O-KEYS line differs from SSH_OPTIONS");
    }

    #[test]
    fn a_press_copy_opens_no_desk_and_no_shell_on_this_mac() {
        let root = Some("scratch/press-x/answers");
        assert_eq!(pty_target_refusal_for(root, Some("desk")), Some(copy_refusal_sentence(MacSide::Desk)));
        assert_eq!(pty_target_refusal_for(root, Some("mac")), Some(copy_refusal_sentence(MacSide::MacShell)));
        for target in [None, Some("estate"), Some("lane"), Some("")] {
            assert_eq!(pty_target_refusal_for(root, target), None, "{target:?}");
        }
        for target in [Some("desk"), Some("mac")] {
            assert_eq!(pty_target_refusal_for(None, target), None);
            assert_eq!(pty_target_refusal_for(Some(" "), target), None);
        }
    }

    /// A scratch home for the Downloads tests, made fresh, with its Downloads folder.
    fn scratch_home(tag: &str) -> std::path::PathBuf {
        let base = std::env::temp_dir().join(format!("press-wall-dl-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("home/Downloads")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        std::fs::canonicalize(&base).unwrap()
    }

    /// THE DOWNLOADS REAL PATH CHECK with a temp HOME: a plain new file passes; `..`, a folder linked out of Downloads,
    /// a symlink standing at the target (dangling or not), Downloads itself a link out, and a Downloads that cannot be
    /// resolved are refused; a HOME reached through a symlink still passes.
    #[test]
    fn a_press_copy_writes_downloads_only_inside_the_copy_homes_own_folder() {
        use std::os::unix::fs::symlink;
        let base = scratch_home("check");
        let home = base.join("home");
        let downloads = home.join("Downloads");
        assert_eq!(downloads_target_check(&home, &downloads.join("a b.pdf")), Ok(()), "a plain new file");
        std::fs::write(downloads.join("there.pdf"), b"x").unwrap();
        assert_eq!(downloads_target_check(&home, &downloads.join("there.pdf")), Ok(()), "a plain file already there");
        std::fs::create_dir_all(downloads.join("round 3")).unwrap();
        assert_eq!(downloads_target_check(&home, &downloads.join("round 3/a.mp4")), Ok(()), "a folder inside Downloads");
        assert!(downloads_target_check(&home, &downloads.join("../x.pdf")).is_err(), "dot dot out of Downloads");
        assert!(downloads_target_check(&home, &downloads.join("..")).is_err(), "dot dot as the name");
        assert!(downloads_target_check(&home, &home.join("x.pdf")).is_err(), "HOME itself");
        assert!(downloads_target_check(&home, &base.join("outside/x.pdf")).is_err(), "another folder");
        symlink(base.join("outside"), downloads.join("out")).unwrap();
        assert!(downloads_target_check(&home, &downloads.join("out/x.pdf")).is_err(), "a symlinked folder that leads out");
        symlink(base.join("outside/real.pdf"), downloads.join("dangling.pdf")).unwrap();
        assert!(downloads_target_check(&home, &downloads.join("dangling.pdf")).is_err(), "a dangling symlink at the target");
        std::fs::write(base.join("outside/real.pdf"), b"x").unwrap();
        assert!(downloads_target_check(&home, &downloads.join("dangling.pdf")).is_err(), "a symlink at the target");
        let linked_home = base.join("home-link");
        symlink(&home, &linked_home).unwrap();
        assert_eq!(downloads_target_check(&linked_home, &linked_home.join("Downloads/a.pdf")), Ok(()), "HOME through a symlink");
        assert_eq!(downloads_target_check(&linked_home, &downloads.join("a.pdf")), Ok(()), "the real path of the same folder");

        let other = scratch_home("dl-link");
        std::fs::remove_dir_all(other.join("home/Downloads")).unwrap();
        symlink(other.join("outside"), other.join("home/Downloads")).unwrap();
        assert!(downloads_target_check(&other.join("home"), &other.join("home/Downloads/a.pdf")).is_err(), "Downloads a link out of HOME");
        let none = scratch_home("dl-none");
        std::fs::remove_dir_all(none.join("home/Downloads")).unwrap();
        assert!(downloads_target_check(&none.join("home"), &none.join("home/Downloads/a.pdf")).is_err(), "no Downloads to resolve");

        let root = Some("scratch/press-x/answers");
        assert_eq!(copy_downloads_refusal_for(root, Some(&home), &downloads.join("new.pdf")), None);
        assert_eq!(copy_downloads_refusal_for(root, Some(&home), &downloads.join("out/x.pdf")), Some(DOWNLOADS_REFUSED.to_string()));
        assert_eq!(copy_downloads_refusal_for(root, None, &downloads.join("new.pdf")), Some(DOWNLOADS_REFUSED.to_string()));
        assert_eq!(copy_downloads_refusal_for(None, None, &base.join("outside/x.pdf")), None, "outside a copy nothing is read");
        assert_eq!(copy_downloads_refusal_for(Some(""), Some(&home), &base.join("outside/x.pdf")), None);
        for dir in [base, other, none] {
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    /* ---------- THE PRESS TREE GUARD ---------- */

    fn gate_estate(family: &str, line: &str) -> Result<(), String> {
        let kind = crate::transport::host_kind(crate::TEST_HOST).expect("the selected host");
        let argv = crate::transport::host_command_argv_with("/usr/bin/ssh", &kind, 8, &[], line).argv();
        let args: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
        wall_gate_for(ALLOW, "/usr/bin/ssh", family, &argv[0], &args)
    }

    /// A fresh press tree: `<base>/home/scratch/px/press/copy/answers`, and a folder outside it. Answers (base, home).
    fn press_home(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let base = std::env::temp_dir().join(format!("press-wall-tree-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("home/scratch/px/press/copy/answers")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        let base = std::fs::canonicalize(&base).unwrap();
        (base.clone(), base.join("home"))
    }

    /// Run `script` as the remote side would, `sh -c script dmux-press words...`, under `shell` and HOME, stdin given.
    fn run_far(shell: &str, home: &std::path::Path, script: &str, words: &[&str], stdin: &str) -> (i32, String, String) {
        use std::io::Write as _;
        let mut child = std::process::Command::new(shell)
            .arg("-c")
            .arg(script)
            .arg("dmux-press")
            .args(words)
            .env("HOME", home)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .expect("a shell");
        /* A script the guard stops exits before it reads its input, so the write may meet a closed pipe: that is the
         * refusal working, not a fault of the test, and the exit code read below is what each case asserts. */
        let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
        let out = child.wait_with_output().unwrap();
        (out.status.code().unwrap_or(-1), String::from_utf8_lossy(&out.stdout).into(), String::from_utf8_lossy(&out.stderr).into())
    }

    /// THE GUARD, RUN FOR REAL in a temp tree under sh and bash: a target under the press tree passes (made or not, a
    /// folder or a file); `..`, a folder linked out of the tree, a target that is itself a symlink, a root of the wrong
    /// shape and a missing tree are refused with one DMUX-ERR sentence, exit 9, and the writer after it never runs; a
    /// press tree reached through a symlink still passes.
    #[test]
    fn the_press_guard_runs_on_the_server_and_refuses_a_step_out_of_the_tree() {
        use std::os::unix::fs::symlink;
        assert!(!PRESS_GUARD.contains('\''), "the guard rides inside one single quoted word");
        let (base, home) = press_home("guard");
        let answers = home.join("scratch/px/press/copy/answers");
        std::fs::create_dir_all(answers.join("osprey")).unwrap();
        std::fs::write(answers.join("osprey/note.md"), "x").unwrap();
        symlink(base.join("outside"), answers.join("out")).unwrap();
        std::fs::create_dir_all(home.join("scratch/px/press/copy/inside")).unwrap();
        symlink(home.join("scratch/px/press/copy/inside"), answers.join("lnk")).unwrap();
        std::fs::create_dir_all(base.join("real-press/answers/osprey")).unwrap();
        std::fs::create_dir_all(home.join("scratch/linked/press")).unwrap();
        symlink(base.join("real-press"), home.join("scratch/linked/press/copy")).unwrap();
        let script = format!("{PRESS_GUARD}echo PASSED");
        let root = "scratch/px/press/copy/answers";
        for shell in ["/bin/sh", "/bin/bash"] {
            for (root, target) in [
                (root, "answers/osprey/replies"),
                (root, "answers/new-lane/replies"),
                (root, "answers/osprey/note.md"),
                (root, "operator-asks/actions"),
                (root, "answers/lnk/replies"),
                ("scratch/linked/press/copy/answers", "answers/osprey/replies"),
            ] {
                let (code, out, err) = run_far(shell, &home, &script, &[root, target], "");
                assert_eq!((code, out.trim()), (0, "PASSED"), "{shell} {root} {target}: {err}");
            }
            for (root, target, why) in [
                (root, "answers/../../../outside", "the target is not a plain path"),
                (root, "answers/./x", "the target is not a plain path"),
                (root, "/etc", "the target is not a plain path"),
                (root, "", "the target is not a plain path"),
                (root, "answers/out/replies", "the target resolves outside the press tree"),
                (root, "answers/out", "the target is a symlink"),
                (root, "answers/lnk", "the target is a symlink"),
                (".dmux/answers", "x", "the press root is not a press answers root"),
                ("scratch/answers", "x", "the press root is not a press answers root"),
                ("scratch/px/answers", "x", "the press root is not a press answers root"),
                ("scratch/some-lane/work/answers", "x", "the press root is not a press answers root"),
                ("scratch/px/press/a/b/answers", "x", "the press root is not a press answers root"),
                ("scratch/px/press/answers", "x", "the press root is not a press answers root"),
                /* A `..` after the press folder now meets the narrower root check first; a `..` before it meets the plain path check. */
                ("scratch/px/press/copy/../answers", "x", "the press root is not a press answers root"),
                ("scratch/../px/press/copy/answers", "x", "the press root is not a plain path"),
                ("scratch/p x/press/copy/answers", "x", "the press root is not a plain path"),
                ("scratch/none/press/copy/answers", "x", "the press tree is not there"),
            ] {
                let (code, out, err) = run_far(shell, &home, &script, &[root, target], "");
                let said = format!("DMUX-ERR the press tree guard refused this step: {why}.");
                assert_eq!((code, out.trim(), err.trim()), (9, said.as_str(), said.as_str()), "{shell} {root} {target:?}");
            }
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    /// THE REPLY WRITER IN A COPY, positive and real: the app's own builder under a press root makes a line the gate
    /// passes, and that line, run as the far side runs it, files the reply under the press tree and prints its path and
    /// digest; the same line whose lane folder links out of the tree files nothing anywhere. The unguarded line (today's
    /// writer with the press tree as its folder), a changed guard and the tail alone are refused by the gate.
    #[test]
    fn a_press_copy_files_its_reply_only_behind_the_guard() {
        use std::os::unix::fs::symlink;
        let root = "scratch/px/press/copy/answers";
        let name = "20261110T0900Z-fixture-reply-20261110T0901Z.md";
        let text = "Yes, ship it.\n";
        let (bytes, sha) = crate::reply_digest(text);
        let line = crate::answers_reply_press_line(root, "osprey", name, bytes, &sha).expect("a press line");
        assert_eq!(gate_estate("answers.reply_write", &line), Ok(()), "{line}");
        let (base, home) = press_home("reply");
        let (code, out, err) = run_far("/bin/sh", &home, &line, &[], text);
        assert_eq!(code, 0, "{err}");
        let filed = home.join("scratch/px/press/copy/answers/osprey/replies").join(name);
        assert_eq!(out, format!("{}\n{sha}\n", filed.display()));
        assert_eq!(std::fs::read_to_string(&filed).unwrap(), text);
        symlink(base.join("outside"), home.join("scratch/px/press/copy/answers/evil")).unwrap();
        let out_line = crate::answers_reply_press_line(root, "evil", name, bytes, &sha).unwrap();
        assert_eq!(gate_estate("answers.reply_write", &out_line), Ok(()), "the gate passes the shape; the guard decides the path");
        let (code, _, err) = run_far("/bin/sh", &home, &out_line, &[], text);
        assert_eq!(code, 9, "{err}");
        assert_eq!(std::fs::read_dir(base.join("outside")).unwrap().count(), 0, "nothing was written out of the tree");

        for stem in ["../x", "a/b", "..", ".hidden", "a b", ""] {
            let bad = crate::press_wall::press_tree_line(root, "answers/osprey/replies", PRESS_TAIL_REPLY, &[stem, &bytes.to_string(), &sha]).unwrap();
            let before = std::fs::read_dir(home.join("scratch/px/press/copy/answers/osprey/replies")).unwrap().count();
            let (code, _, err) = run_far("/bin/sh", &home, &bad, &[], text);
            assert_eq!(code, 9, "{stem:?}: {err}");
            assert!(err.contains("the name is not plain"), "{stem:?}: {err}");
            assert_eq!(std::fs::read_dir(home.join("scratch/px/press/copy/answers/osprey/replies")).unwrap().count(), before, "{stem:?}");
            assert!(!home.join("scratch/px/press/copy/answers/osprey/x.md").exists(), "{stem:?}");
        }
        let plain = crate::answers_reply_script(&crate::answers_dir_for(Some(root)), "osprey", name, bytes, &sha);
        assert_eq!(gate_estate("answers.reply_write", &plain), Err(WALL_REFUSED.to_string()), "the unguarded writer");
        let tail_alone = line.replacen(PRESS_GUARD, "", 1);
        assert_eq!(gate_estate("answers.reply_write", &tail_alone), Err(WALL_REFUSED.to_string()), "the tail without the guard");
        let changed = line.replacen("the press tree is not there", "the press tree is gone", 1);
        assert_eq!(gate_estate("answers.reply_write", &changed), Err(WALL_REFUSED.to_string()), "a changed guard");
        let real = crate::press_wall::press_tree_line("scratch/px/press/copy/answers", "answers/osprey/replies", PRESS_TAIL_REPLY, &["a", "1", "b"]).unwrap();
        assert!(gate_estate("answers.reply_write", &real.replace("dmux-press 'scratch/px/press/copy/answers'", "dmux-press '.dmux/answers'")).is_ok(),
            "a root of the wrong shape passes the gate's shape and meets the guard on the server");
        assert_eq!(crate::press_wall::press_tree_line(".dmux/answers", "x", PRESS_TAIL_REPLY, &[]), None, "the builder makes no line for it");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn the_press_tree_entries_pin_the_guard_and_each_tail() {
        let pin = |tail: &str| sha256_hex(&format!("{PRESS_GUARD}{tail}"));
        let want = [
            format!("answers.reply_write\t/bin/sh -c '@sha256:{}' dmux-press '@word' '@word' '@word' '@word' '@word'", pin(PRESS_TAIL_REPLY)),
            format!("# PRESS-GUARD-SHA256: {}", sha256_hex(PRESS_GUARD)),
        ];
        let missing: Vec<String> = want.into_iter().filter(|line| !ALLOW.lines().any(|l| l == line)).collect();
        assert!(missing.is_empty(), "the allow list lacks:\n{}", missing.join("\n"));
        assert!(!PRESS_TAIL_REPLY.contains('\''));
    }

    #[test]
    fn a_malformed_row_is_refused_with_its_line() {
        assert!(ledger_rows("command\tx\tALLOWED IN A COPY\n").unwrap_err().starts_with("line 1:"));
        assert!(ledger_rows("# note\ncommand\tx\tMAYBE\ta reason here\n").unwrap_err().starts_with("line 2:"));
        assert!(ledger_rows("other\tx\tALLOWED IN A COPY\ta reason here\n").is_err());
    }
}
