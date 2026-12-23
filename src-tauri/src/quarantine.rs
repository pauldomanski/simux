//! MACOS ASKS BEFORE A SAVED PROGRAM OPENS (security, 4 Dec 2026, beside ask 299bac).
//!
//! Every file SIMUX saves from a page carries the mark a browser puts on a download (`com.apple.quarantine`). With it,
//! macOS itself asks before a program or a script from the Downloads folder opens for the first time. A picture or a PDF
//! opens as it always did.
//!
//! The mark goes on the saved file alone. The app wide switch in Info.plist (`LSFileQuarantineEnabled`) would also mark
//! what SIMUX writes for itself, its own update and the tools it installs, and macOS could then stop them.
//!
//! ALL MACS: one extended attribute, the same on every macOS. A disk that cannot hold it keeps the file without it.

use std::hash::{BuildHasher, RandomState};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

/// Downloads still being written. macOS names the file when a download starts and not when it ends, so the place is kept
/// by a key of the address (an address can hold a whole picture, so it is never kept itself).
struct Writing {
    key: u64,
    paths: Vec<PathBuf>,
    left: usize,
}

#[derive(Default)]
struct Book(Vec<Writing>);

impl Book {
    fn started(&mut self, key: u64, path: PathBuf) {
        match self.0.iter_mut().find(|w| w.key == key) {
            Some(w) => {
                w.paths.push(path);
                w.left += 1;
            }
            None => self.0.push(Writing { key, paths: vec![path], left: 1 }),
        }
    }

    /// The files this end may belong to. Two saves of one address can end in either order, so each end answers them all.
    fn ended(&mut self, key: u64) -> Vec<PathBuf> {
        let Some(at) = self.0.iter().position(|w| w.key == key) else { return Vec::new() };
        self.0[at].left -= 1;
        if self.0[at].left == 0 { self.0.swap_remove(at).paths } else { self.0[at].paths.clone() }
    }
}

static BOOK: Mutex<Book> = Mutex::new(Book(Vec::new()));
static KEYS: OnceLock<RandomState> = OnceLock::new();

fn key(url: &str) -> u64 {
    KEYS.get_or_init(RandomState::new).hash_one(url)
}

/// A download of `url` began, written at `path`.
pub fn started(url: &str, path: &Path) {
    BOOK.lock().unwrap_or_else(PoisonError::into_inner).started(key(url), path.to_path_buf());
}

/// A download of `url` ended. Its file is marked before anyone is told it is there.
pub fn ended(url: &str, path: Option<&Path>) {
    let mut paths = BOOK.lock().unwrap_or_else(PoisonError::into_inner).ended(key(url));
    if let Some(path) = path {
        if !paths.iter().any(|p| p == path) { paths.push(path.to_path_buf()); }
    }
    for path in paths { mark(&path); }
}

/// Put the download mark on one saved file.
pub fn mark(path: &Path) {
    if !path.is_file() { return; }
    if let Err(e) = set(path, &mark_value(std::time::SystemTime::now())) {
        eprintln!("dmux: the download mark did not go on a saved file: {e}");
    }
}

/// `flags;time in hex;the app that saved it;`. 0081 is what a browser writes for a file a person has not opened yet.
fn mark_value(now: std::time::SystemTime) -> String {
    let secs = now.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("0081;{secs:08x};SIMUX;")
}

#[cfg(target_os = "macos")]
fn set(path: &Path, value: &str) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let file = std::ffi::CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: both names end in a NUL and live through the call, and the length is the value's own.
    let done = unsafe {
        libc::setxattr(
            file.as_ptr(),
            c"com.apple.quarantine".as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        )
    };
    if done == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

#[cfg(not(target_os = "macos"))]
fn set(_path: &Path, _value: &str) -> std::io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mark_reads_as_a_browsers_does() {
        let at = std::time::UNIX_EPOCH + std::time::Duration::from_secs(0x6931_0000);
        assert_eq!(mark_value(at), "0081;69310000;SIMUX;");
    }

    #[test]
    fn two_saves_of_one_address_are_both_marked_whichever_ends_first() {
        let mut book = Book::default();
        book.started(1, PathBuf::from("/d/a.png"));
        book.started(1, PathBuf::from("/d/a 2.png"));
        book.started(2, PathBuf::from("/d/b.png"));
        let both = vec![PathBuf::from("/d/a.png"), PathBuf::from("/d/a 2.png")];
        assert_eq!(book.ended(1), both);
        assert_eq!(book.ended(1), both);
        assert_eq!(book.ended(1), Vec::<PathBuf>::new());
        assert_eq!(book.ended(2), vec![PathBuf::from("/d/b.png")]);
        assert!(book.0.is_empty());
    }

    /// On a Mac the mark is read back from a real file; elsewhere there is nothing to read.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_saved_file_carries_the_mark() {
        let path = std::env::temp_dir().join(format!("simux-mark-{}.txt", std::process::id()));
        std::fs::write(&path, b"x").unwrap();
        mark(&path);
        let out = std::process::Command::new("/usr/bin/xattr").args(["-p", "com.apple.quarantine"]).arg(&path).output().unwrap();
        let _ = std::fs::remove_file(&path);
        assert!(String::from_utf8_lossy(&out.stdout).contains(";SIMUX;"));
    }
}
