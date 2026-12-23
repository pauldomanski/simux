//! The keychain bridge: two thin commands, and no provider HTTP in Rust.
//!
//! CHAT_WIRING step C5. A chat thread's binding names a credential by
//! reference ('anthropic:account:ops'); the SECRET behind the name lives in
//! the macOS keychain and is fetched at use time by the webview's provider
//! adapter, which is the only thing that ever sees it. This module is the
//! whole native surface: get, set, a presence question and a remove, against
//! one keychain service, with the `security` tool that ships with the OS.
//! Presence and remove landed with RUNLAWS (r18 P1 one): Settings owns the
//! surface that stores and removes, and the composer arms Send only on a
//! presence the keychain has actually answered.
//!
//! `security` on purpose, the `pbcopy` precedent (clipboard.rs): part of
//! the OS, the same keychain every Mac app shares, and no new dependency in
//! a tree whose Cargo.lock is pinned. Addressed absolutely because a Dock
//! launch inherits launchd's PATH.
//!
//! THE SECRET NEVER RIDES ARGV. `security -i` reads its command from stdin,
//! so a `ps` snapshot during a save shows no token. The reference does ride
//! argv on reads; a reference is a name and names are public.
//!
//! Off macOS both commands refuse with a sentence. There is no fallback
//! store: an env var or a file would become the shipped path, which is the
//! exact trade decision C6 rules out.

#[cfg(target_os = "macos")]
use std::io::Write;
#[cfg(target_os = "macos")]
use std::process::{Command, Stdio};

/// One service name for every DMUX credential row, so the keychain reads as
/// the estate does: `DMUX` owns its rows, the account column is the ref.
#[cfg(target_os = "macos")]
const SERVICE: &str = "dmux";

#[cfg(target_os = "macos")]
const SECURITY: &str = "/usr/bin/security";

/// A reference this module will put on a command line: printable ASCII with
/// a provider prefix, no quotes and no leading dash. The webview validates
/// first; this is the native side keeping its own door.
fn check_reference(reference: &str) -> Result<(), String> {
    let ok = !reference.is_empty()
        && !reference.starts_with('-')
        && reference.contains(':')
        && reference
            .chars()
            .all(|c| c.is_ascii_graphic() && c != '"' && c != '\\');
    if ok {
        Ok(())
    } else {
        Err(format!(
            "not a usable credential reference: \"{reference}\" (expected provider:name, printable, no quotes)"
        ))
    }
}

/// Read the secret a reference names. The one reader; the webview adapter
/// puts the result straight into a request header and nowhere else.
#[tauri::command(async)]
pub fn credential_get(reference: String) -> Result<String, String> {
    check_reference(&reference)?;
    get(&reference)
}

/// Store or replace the secret a reference names.
#[tauri::command(async)]
pub fn credential_set(reference: String, secret: String) -> Result<(), String> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::Keychain) { return Err(sentence.to_string()); }
    check_reference(&reference)?;
    if secret.is_empty() {
        return Err("an empty secret is a delete, and deleting is its own explicit act".to_string());
    }
    if secret.chars().any(|c| c.is_control()) {
        return Err("a secret with control characters would not survive the keychain round trip".to_string());
    }
    set(&reference, &secret)
}

/// Whether a secret exists for a reference, WITHOUT reading it: the composer
/// arms Send off this answer (RUNLAWS, r18 P1 one), and a presence question
/// must not pull the secret into the webview. `find-generic-password` without
/// `-w` answers by exit status and prints no password data.
#[tauri::command(async)]
pub fn credential_present(reference: String) -> Result<bool, String> {
    check_reference(&reference)?;
    present(&reference)
}

/// Delete the secret a reference names: the named remove Settings offers.
/// Removing a row that does not exist is refused with the fact, because a
/// remove that "succeeds" on nothing would teach the operator it did work.
#[tauri::command(async)]
pub fn credential_remove(reference: String) -> Result<(), String> {
    if let Some(sentence) = dmux_pty::press_wall::copy_refusal(dmux_pty::press_wall::MacSide::Keychain) { return Err(sentence.to_string()); }
    check_reference(&reference)?;
    remove(&reference)
}

#[cfg(target_os = "macos")]
fn get(reference: &str) -> Result<String, String> {
    let out = Command::new(SECURITY)
        .args(["find-generic-password", "-s", SERVICE, "-a", reference, "-w"])
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("could not run {SECURITY}: {e}"))?;
    if !out.status.success() {
        // THE SAME PAIR AGAIN, at the third call site. Any failure used to
        // become "no credential stored", so a locked or unreachable keychain
        // sent the operator to Settings to add a secret that is already
        // there. A store that would not answer is not an empty store.
        let words = String::from_utf8_lossy(&out.stderr);
        return Err(if row_missing(out.status.code(), &words) {
            format!("no credential stored for {reference}; add one in Settings")
        } else {
            format!(
                "the keychain could not be read for {reference}: {}",
                sanitised(&words)
            )
        });
    }
    let secret = String::from_utf8(out.stdout)
        .map_err(|_| "the stored secret is not valid UTF-8".to_string())?;
    Ok(secret.trim_end_matches('\n').to_string())
}

#[cfg(target_os = "macos")]
fn set(reference: &str, secret: &str) -> Result<(), String> {
    // Interactive mode so the SECRET travels on stdin, never argv. The
    // reference was checked to contain no quote or backslash; the secret is
    // escaped for security's quoted-string reader.
    let escaped = secret.replace('\\', "\\\\").replace('"', "\\\"");
    let line = format!(
        "add-generic-password -U -s \"{SERVICE}\" -a \"{reference}\" -w \"{escaped}\"\n"
    );
    let mut child = Command::new(SECURITY)
        .arg("-i")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not run {SECURITY}: {e}"))?;
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| format!("{SECURITY} gave no stdin to write to"))?;
        stdin
            .write_all(line.as_bytes())
            .map_err(|e| format!("could not hand the secret to {SECURITY}: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("{SECURITY} did not finish: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "the keychain refused the write: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// The exact sentence `security` prints when the ROW is missing.
///
/// Named in full, and the word that matters is ITEM. "could not be found"
/// on its own also appears in "The specified keychain could not be found",
/// which is a keychain DMUX could not reach and is the opposite answer.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) const ITEM_NOT_FOUND: &str = "The specified item could not be found in the keychain.";

/// Did `security` say the ROW is missing, on both of its own signals?
///
/// ONE PLACE, THREE CALL SITES. Presence, remove and get each have to tell a
/// missing row from a keychain that would not answer, and each of them used
/// to do it differently and wrongly. The pair is here so a fix cannot land at
/// one call site and miss the other two, and so the classification is
/// testable on any machine while the commands that feed it are macOS only.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn row_missing(code: Option<i32>, stderr: &str) -> bool {
    code == Some(44) && stderr.contains(ITEM_NOT_FOUND)
}

/// The item-not-found answer, and ONLY that one, is an absence.
///
/// `security find-generic-password` exits 44, errSecItemNotFound, and prints
/// the sentence above when there is no such row. A LOCKED KEYCHAIN, a denied
/// prompt, a damaged keychain and a tool that answered something this build
/// has never seen all exit nonzero too, and not one of them means the row is
/// missing: it means DMUX DOES NOT KNOW.
///
/// ROUND 19 WROTE "BOTH SIGNALS" AND CODED AN OR. The arm reading
/// `stderr.contains("could not be found")` sat above the catch all and had no
/// code beside it, so ANY exit status carrying that phrase read as absence,
/// including errSecNoSuchKeychain, whose diagnostic says a specified or
/// default KEYCHAIN could not be found. The composer then said no secret is
/// stored while the truth was that the store itself could not be opened,
/// which is the same class of claim as an absence read off a question nobody
/// could ask. Both signals means AND: the documented status and the
/// documented sentence, and unknown for every other pair.
///
/// Not gated on macOS: this is the classification, it is where the defect
/// was, and it is testable on any machine. The command that feeds it is the
/// macOS half below, which is why a build for another OS is told this is
/// unused there rather than warning about it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn presence_from(code: Option<i32>, stderr: &str) -> Result<bool, String> {
    if code == Some(0) {
        return Ok(true);
    }
    if row_missing(code, stderr) {
        return Ok(false);
    }
    match code {
        Some(other) => Err(format!(
            "the keychain could not answer whether a secret is stored (security exited {other}: {})",
            sanitised(stderr)
        )),
        None => Err(format!(
            "the keychain could not answer whether a secret is stored (security was killed by a signal: {})",
            sanitised(stderr)
        )),
    }
}

/// One line of the tool's own words, bounded. The presence probe never asks
/// for a password, so there is none here to leak, and a wall of keychain
/// prose in a composer sentence would be its own defect.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn sanitised(stderr: &str) -> String {
    let line = stderr.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
    if line.len() > 200 {
        format!("{}...", &line[..200])
    } else {
        line.to_string()
    }
}

#[cfg(target_os = "macos")]
fn present(reference: &str) -> Result<bool, String> {
    // No `-w`: the exit status answers presence and the secret stays in the
    // keychain. stdout is dropped because the metadata the tool prints on a
    // hit is not this question's answer; stderr is KEPT, because it is half
    // of how a missing row is told apart from a keychain that would not say.
    let out = Command::new(SECURITY)
        .args(["find-generic-password", "-s", SERVICE, "-a", reference])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .output()
        .map_err(|e| format!("could not run {SECURITY}: {e}"))?;
    presence_from(out.status.code(), &String::from_utf8_lossy(&out.stderr))
}

#[cfg(target_os = "macos")]
fn remove(reference: &str) -> Result<(), String> {
    let out = Command::new(SECURITY)
        .args(["delete-generic-password", "-s", SERVICE, "-a", reference])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .output()
        .map_err(|e| format!("could not run {SECURITY}: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    // THE SAME PAIR AS THE PRESENCE READ, at the second call site, because
    // this is the same question with the same wrong answer available: a
    // keychain that could not be opened would otherwise be reported to the
    // operator as a row that is not there.
    let words = String::from_utf8_lossy(&out.stderr);
    if row_missing(out.status.code(), &words) {
        Err(format!("no credential is stored for {reference}, so there is nothing to remove"))
    } else {
        Err(format!("the keychain refused the delete: {}", words.trim()))
    }
}

#[cfg(not(target_os = "macos"))]
fn get(_reference: &str) -> Result<String, String> {
    Err("the OS keychain is only reachable on macOS, and DMUX keeps secrets nowhere else".to_string())
}

#[cfg(not(target_os = "macos"))]
fn set(_reference: &str, _secret: &str) -> Result<(), String> {
    Err("the OS keychain is only reachable on macOS, and DMUX keeps secrets nowhere else".to_string())
}

#[cfg(not(target_os = "macos"))]
fn present(_reference: &str) -> Result<bool, String> {
    Err("the OS keychain is only reachable on macOS, and DMUX keeps secrets nowhere else".to_string())
}

#[cfg(not(target_os = "macos"))]
fn remove(_reference: &str) -> Result<(), String> {
    Err("the OS keychain is only reachable on macOS, and DMUX keeps secrets nowhere else".to_string())
}

#[cfg(test)]
mod tests {
    use super::check_reference;

    #[test]
    fn every_command_keeps_the_reference_door() {
        // The four commands share one gate. `credential_present` and
        // `credential_remove` must refuse a mangled reference BEFORE any
        // `security` call, exactly as get and set do; off macOS the refusal
        // sentence is the keychain one, so only the mangled case is portable.
        assert!(super::credential_present("-s evil".into()).is_err());
        assert!(super::credential_remove("no-colon".into()).is_err());
    }

    #[test]
    fn only_item_not_found_is_an_absence() {
        use super::{presence_from, ITEM_NOT_FOUND};
        // The two answers that are facts, and the absence needs BOTH signals.
        assert_eq!(presence_from(Some(0), ""), Ok(true));
        assert_eq!(
            presence_from(Some(44), &format!("security: SecKeychainSearchCopyNext: {ITEM_NOT_FOUND}")),
            Ok(false)
        );
        // AND EVERY OTHER PAIR IS AN ABSENCE OF AN ANSWER. Each row below is
        // one that used to read as "no secret stored".
        for (code, words) in [
            // ROUND 20's OWN FINDING: errSecNoSuchKeychain carries the phrase
            // "could not be found" about the KEYCHAIN, not about the row, and
            // the OR arm returned Ok(false) for it whatever the exit code.
            (Some(50), "security: SecKeychainOpen (login.keychain): The specified keychain could not be found."),
            (Some(1), "security: the default keychain could not be found"),
            // The documented status with a diagnostic this build has not read
            // is not the documented answer either.
            (Some(44), "security: something this build has never seen"),
            (Some(36), "SecKeychainSearchCopyNext: User interaction is not allowed."),
            (Some(51), "The specified keychain is not valid."),
            (Some(1), "security: something this build has never seen"),
        ] {
            let answer = presence_from(code, words);
            assert!(answer.is_err(), "{words} must not read as an absence");
            assert!(answer.unwrap_err().contains("could not answer"));
        }
        // A signal is not an answer either.
        assert!(presence_from(None, "").is_err());
        // The tool's words are relayed, on one bounded line.
        let long = "x".repeat(500);
        let said = presence_from(Some(9), &long).unwrap_err();
        assert!(said.len() < 300, "the relay is bounded");
        assert!(said.contains("xxx"));
    }

    #[test]
    fn the_missing_row_pair_is_one_rule_for_all_three_call_sites() {
        use super::{row_missing, ITEM_NOT_FOUND};
        let said = format!("security: SecKeychainSearchCopyNext: {ITEM_NOT_FOUND}");
        assert!(row_missing(Some(44), &said));
        // NEITHER SIGNAL ALONE. The status without the sentence is a code
        // this build has not read; the sentence without the status is what
        // round 19 accepted, and errSecNoSuchKeychain carries a phrase very
        // like it about the keychain rather than the row.
        assert!(!row_missing(Some(44), "security: something else entirely"));
        assert!(!row_missing(Some(1), &said));
        assert!(!row_missing(Some(50), "security: The specified keychain could not be found."));
        assert!(!row_missing(None, &said));
    }

    #[test]
    fn a_reference_is_a_printable_name_with_a_provider_prefix() {
        assert!(check_reference("anthropic:account:ops").is_ok());
        assert!(check_reference("").is_err());
        assert!(check_reference("-s evil").is_err());
        assert!(check_reference("no-colon").is_err());
        assert!(check_reference("anthropic:with space").is_err());
        assert!(check_reference("anthropic:\"quoted\"").is_err());
        assert!(check_reference("anthropic:back\\slash").is_err());
        assert!(check_reference("anthropic:tab\there").is_err());
    }
}
