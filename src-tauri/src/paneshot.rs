use std::path::{Path, PathBuf};
/* macOS only, because the tool it runs is: on any other platform the shot arm
 * is a stated refusal and this import would be dead weight the compiler is
 * right to complain about. */
#[cfg(target_os = "macos")]
use std::process::Command;

use serde::Serialize;

/// Window bounds in screen points. Tauri reports physical pixels, so convert using the window's scale
/// factor.
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
pub struct ShotRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Physical pixels and a scale factor to the points the tool takes. Pure, so
/// the arithmetic is provable without a window.
pub fn rect_in_points(x: i32, y: i32, width: u32, height: u32, scale: f64) -> Result<ShotRect, String> {
    if !(scale.is_finite()) || scale <= 0.0 {
        return Err(format!("the window reported a scale factor of {scale}, which cannot be used"));
    }
    if width == 0 || height == 0 {
        return Err(format!("the window measured {width} by {height}, so there is nothing to photograph"));
    }
    Ok(ShotRect {
        x: f64::from(x) / scale,
        y: f64::from(y) / scale,
        width: f64::from(width) / scale,
        height: f64::from(height) / scale,
    })
}

/// The longest file name this module will mint, so a caller cannot push a
/// label past what a filesystem takes and turn a save into an ENAMETOOLONG.
const NAME_CAP: usize = 96;

/// A CALLER NAMES A FILE, AND NEVER A PATH.
///
/// Every character outside the safe set becomes a hyphen, so a separator, a
/// `..`, a NUL or a leading dot cannot survive into the result. The answer is
/// always exactly one ordinary path component ending in `.png`, which is what
/// makes the join below structurally inside the folder rather than checked
/// against it afterwards.
pub fn shot_file_name(name: &str) -> Result<String, String> {
    let mut safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '-' })
        .collect();
    /* A name that is only dots and hyphens carries no label and would leave
     * `.png` or `..png`, so it is refused rather than quietly renamed. */
    safe = safe.trim_matches(|c| c == '.' || c == '-').to_string();
    if safe.is_empty() {
        return Err(format!("{name:?} carries no usable file name"));
    }
    safe.truncate(NAME_CAP);
    let safe = safe.trim_end_matches(|c| c == '.' || c == '-').to_string();
    let file = if safe.to_ascii_lowercase().ends_with(".png") { safe } else { format!("{safe}.png") };
    /* The belt: whatever the sanitiser did, the answer must be ONE ordinary
     * component. A future edit that widens the safe set cannot get past this. */
    let mut parts = Path::new(&file).components();
    match (parts.next(), parts.next()) {
        (Some(std::path::Component::Normal(one)), None) if one == std::ffi::OsStr::new(&file) => Ok(file),
        _ => Err(format!("{file:?} is not a plain file name")),
    }
}

fn shot_root(root: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(root)
        .map_err(|e| format!("{} could not be made: {e}", root.display()))?;
    root.canonicalize()
        .map_err(|e| format!("{} cannot be read: {e}", root.display()))
}

/// Holds the destination directory and reserved file open during capture. Read-back checks the device
/// and inode before it reads the handle. The public path can change after the check.
#[derive(Debug)]
pub struct Reservation {
    /// The pathname the external tool is given. It is the ONE thing here that
    /// is not an owned object, because `screencapture` takes a path; see the
    /// limits on `shot_landed`.
    path: PathBuf,
    /// HELD, not dropped. See the note above: this keeps the reserved inode
    /// alive so it cannot be reused, and it is what the read back measures.
    handle: std::fs::File,

    dir_handle: std::fs::File,
    /// The leaf, for the relative operations above.
    name: std::ffi::OsString,
    file: (u64, u64),
}

impl Reservation {
    /// The reserved destination, for the tool that is about to write it.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The leaf as a C string, for the relative syscalls below.
    fn leaf(&self) -> Result<std::ffi::CString, String> {
        use std::os::unix::ffi::OsStrExt as _;
        std::ffi::CString::new(self.name.as_bytes())
            .map_err(|_| format!("{:?} cannot be used as a file name", self.name))
    }

    /// Read the directory entry relative to the held directory without following a symlink.
    fn leaf_metadata(&self) -> Result<libc::stat, String> {
        use std::os::unix::io::AsRawFd as _;
        let leaf = self.leaf()?;
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        let rc = unsafe {
            libc::fstatat(
                self.dir_handle.as_raw_fd(),
                leaf.as_ptr(),
                &mut st,
                libc::AT_SYMLINK_NOFOLLOW,
            )
        };
        if rc != 0 {
            return Err(format!(
                "{} could not be read back in the folder it was reserved in: {}",
                self.path.display(),
                std::io::Error::last_os_error()
            ));
        }
        Ok(st)
    }

    /// Check the leaf's identity before unlinking it relative to the held directory. A replacement
    /// found during the check is left in place.
    pub fn discard(&self) -> Result<(), String> {
        use std::os::unix::io::AsRawFd as _;
        let leaf = self.leaf()?;
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        let rc = unsafe {
            libc::fstatat(
                self.dir_handle.as_raw_fd(),
                leaf.as_ptr(),
                &mut st,
                libc::AT_SYMLINK_NOFOLLOW,
            )
        };
        if rc != 0 {
            let err = std::io::Error::last_os_error();
            /* Already gone is not a failure: there is nothing to take back. */
            if err.kind() == std::io::ErrorKind::NotFound {
                return Ok(());
            }
            return Err(format!(
                "{} could not be read before removing it: {err}",
                self.path.display()
            ));
        }
        if (st.st_dev as u64, st.st_ino as u64) != self.file {
            return Err(format!(
                "{} is no longer the file that was reserved, so it was LEFT WHERE IT IS rather than removed",
                self.path.display()
            ));
        }
        if unsafe { libc::unlinkat(self.dir_handle.as_raw_fd(), leaf.as_ptr(), 0) } != 0 {
            return Err(format!(
                "{} could not be removed: {}",
                self.path.display(),
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }
}

/// The device and inode a piece of metadata names, which is what identity means
/// on this filesystem.
fn ids(meta: &std::fs::Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt as _;
    (meta.dev(), meta.ino())
}

/// Reserve a new file relative to an open directory. A competing name or symlink makes creation fail.
fn create_exclusive_at(dir: &std::fs::File, leaf: &str) -> std::io::Result<std::fs::File> {
    use std::os::unix::io::{AsRawFd as _, FromRawFd as _};
    let name = std::ffi::CString::new(leaf)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "leaf has a NUL"))?;
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o644 as libc::c_uint,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { std::fs::File::from_raw_fd(fd) })
}

/* THE CONTROLLED ACQUISITION SEAM, test only. It is thread local so parallel
 * tests cannot see each other's hook, and it is installed and removed by the
 * one test that uses it. In a shipped build both the cell and the call vanish:
 * `after_dir_open` below is an empty `#[inline]` function under
 * `cfg(not(test))`, so there is no branch, no state and no cost. */
#[cfg(test)]
thread_local! {
    static AFTER_DIR_OPEN: std::cell::RefCell<Option<Box<dyn Fn()>>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
fn set_after_dir_open(hook: Option<Box<dyn Fn()>>) {
    AFTER_DIR_OPEN.with(|cell| *cell.borrow_mut() = hook);
}

#[cfg(test)]
fn after_dir_open() {
    let hook = AFTER_DIR_OPEN.with(|cell| cell.borrow_mut().take());
    if let Some(run) = hook {
        run();
    }
}

#[cfg(not(test))]
#[inline]
fn after_dir_open() {}

pub fn reserve_shot(root: &Path, name: &str) -> Result<Reservation, String> {
    let file = shot_file_name(name)?;
    let real_root = shot_root(root)?;
    // Open both handles relative to the same directory descriptor.
    let dir_handle = std::fs::File::open(&real_root)
        .map_err(|e| format!("{} could not be opened to hold: {e}", real_root.display()))?;
    /* THE SEAM. Nothing in a shipped build: `after_dir_open` compiles to an
       empty function outside `cfg(test)`. It exists so a test can act in the
       interval this comment describes, through this function rather than
       around it. */
    after_dir_open();
    let stem = file.trim_end_matches(".png").to_string();
    let mut last = String::new();
    for attempt in 0..8 {
        let leaf = if attempt == 0 { file.clone() } else { format!("{stem}-{attempt}.png") };
        match create_exclusive_at(&dir_handle, &leaf) {
            Ok(handle) => {
                /* Off the HANDLE, so it is the file we just made and not
                 * whatever the name resolves to a moment later. */
                let made = handle
                    .metadata()
                    .map_err(|e| format!("{leaf} could not be identified: {e}"))?;
                return Ok(Reservation {
                    path: real_root.join(&leaf),
                    file: ids(&made),
                    handle,
                    dir_handle,
                    name: std::ffi::OsString::from(leaf),
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                last = format!("{} is taken", real_root.join(&leaf).display());
            }
            Err(e) => {
                return Err(format!("{} could not be reserved: {e}", real_root.join(&leaf).display()))
            }
        }
    }
    Err(format!("no free name for a shot in {}: {last}", real_root.display()))
}

/// Check the directory entry against the reservation, then read the size and signature from the held
/// file.
pub fn shot_landed(reservation: &Reservation) -> Result<Landed, String> {
    let target = &reservation.path;
    // Relative operations on the held directory continue to address it after a rename.
    let st = reservation.leaf_metadata()?;
    if st.st_mode & libc::S_IFMT == libc::S_IFLNK {
        return Err(format!("{} became a symlink after it was reserved", target.display()));
    }
    if st.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err(format!("{} is not a regular file", target.display()));
    }

    if (st.st_dev as u64, st.st_ino as u64) != reservation.file {
        return Err(format!(
            "{} is not the file that was reserved, so it was replaced between the reservation and the shutter",
            target.display()
        ));
    }

    let by_path = std::fs::symlink_metadata(target).map_err(|e| {
        format!("{} could not be reached by the name this answer returns: {e}", target.display())
    })?;
    if ids(&by_path) != reservation.file {

        return Err(format!(
            "{} does not name the file that was reserved, so the path this answer would return is not the object that was measured",
            target.display()
        ));
    }
    /* EVERY REMAINING QUESTION IS ANSWERED ON THE HELD HANDLE. */
    use std::os::unix::fs::FileExt as _;
    use std::os::unix::fs::MetadataExt as _;
    let open_meta = reservation
        .handle
        .metadata()
        .map_err(|e| format!("{} could not be identified on read back: {e}", target.display()))?;
    /* AND WAS IT UNLINKED? Zero links on a still open descriptor is
     * unambiguous. It catches the ordinary delete and recreate; it does NOT
     * catch a replacement made while another hard link survives, which is why
     * the comparison above carries its own weight. */
    if open_meta.nlink() == 0 {
        return Err(format!(
            "{} was unlinked after it was reserved, so the shot did not land in the file this instrument reserved",
            target.display()
        ));
    }
    let mut head = [0u8; 8];
    let png = reservation
        .handle
        .read_exact_at(&mut head, 0)
        .map(|()| head == PNG_MAGIC)
        .unwrap_or(false);
    Ok(Landed { bytes: open_meta.len(), png })
}

/// The file size and PNG signature observed through the reserved file handle.
#[derive(Debug)]
pub struct Landed {
    /// The length of the held inode, read at the moment of the metadata call.
    pub bytes: u64,
    /// Whether that inode began with the PNG signature at the moment of the
    /// content read, which is a later instant than `bytes`.
    pub png: bool,
}

/// The eight bytes every PNG opens with. A file that does not start with them
/// is not the image this instrument claims to have taken, whatever its size.
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/* THE PATH BASED PNG CHECK IS GONE ON PURPOSE. It re-opened the destination BY
 * NAME, which is the very move this fix removes: between the identity check and
 * that second open, the name could resolve somewhere else. The signature is now
 * read off the same handle the identity was proved on, inside `shot_landed`. */

/// What the shot did, measured rather than assumed.
#[derive(Serialize)]
pub struct Shot {
    /// The rectangle handed to the tool, in points.
    pub rect: ShotRect,
    /// The path written, at the name this module reserved.
    pub path: String,
    /// The tool's own exit status, as text, so a caller sees what happened.
    pub status: String,
    /// The bytes on disk afterwards. Zero means nothing landed, whatever the
    /// status said.
    pub bytes: u64,
    /// A successful receipt requires a successful capture, a matching regular file and a PNG
    /// signature.
    pub ok: bool,
}

/// THE WINDOW'S OWN IDENTITY, which is what makes this a window capture.
///
/// `-[NSWindow windowNumber]` is the CGWindowID `screencapture -l` takes. A
/// window that is not on screen has no number and reports 0 or less; that is a
/// REFUSAL here and never a fall back to a rectangle, because falling back is
/// how the defect would return silently.
#[cfg(target_os = "macos")]
fn window_number(window: &tauri::Window) -> Result<i64, String> {
    use objc2_app_kit::NSWindow;
    let ptr = window
        .ns_window()
        .map_err(|e| format!("the window would not name its native handle: {e}"))?
        as *mut NSWindow;
    if ptr.is_null() {
        return Err("the window has no native handle to photograph".to_string());
    }
    /* SAFETY: `ns_window` hands back this app's own live NSWindow for the
     * duration of the call, and the reference does not outlive this scope. */
    let ns: &NSWindow = unsafe { &*ptr };
    let number = ns.windowNumber() as i64;
    if number <= 0 {
        return Err(format!(
            "the window reported number {number}, so it is not on screen to be photographed"
        ));
    }
    Ok(number)
}

/// Capture the chosen window by its native window number.
#[cfg(target_os = "macos")]
fn run_screencapture(window: &tauri::Window, path: &Path) -> Result<String, String> {
    let number = window_number(window)?;

    let out = Command::new("/usr/sbin/screencapture")
        .arg("-x")
        .arg("-o")
        .arg(format!("-l{number}"))
        .arg(path)
        .output()
        .map_err(|e| format!("screencapture could not be started: {e}"))?;
    Ok(if out.status.success() {
        "exit 0".to_string()
    } else {
        format!(
            "exit {}, {}",
            out.status.code().map(|c| c.to_string()).unwrap_or_else(|| "signalled".into()),
            String::from_utf8_lossy(&out.stderr).trim()
        )
    })
}

#[cfg(not(target_os = "macos"))]
fn run_screencapture(_window: &tauri::Window, _path: &Path) -> Result<String, String> {
    Err("this platform has no screencapture, so the bracket has no visual sample".to_string())
}

/// It takes the caller's `Window`: everything below is the window's (where it
/// is, its size, its scale, its native number). A `WebviewWindow` argument is
/// refused by tauri once a browser tab is a child webview inside main.
#[tauri::command]
pub fn capture_window_shot(
    app: tauri::AppHandle,
    window: tauri::Window,
    name: String,
) -> Result<Shot, String> {
    use tauri::Manager as _;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("this app has no data folder to write into: {e}"))?;

    let position = window
        .outer_position()
        .map_err(|e| format!("the window would not say where it is: {e}"))?;
    let size = window
        .outer_size()
        .map_err(|e| format!("the window would not say how big it is: {e}"))?;
    let scale = window
        .scale_factor()
        .map_err(|e| format!("the window would not say its scale: {e}"))?;
    let rect = rect_in_points(position.x, position.y, size.width, size.height, scale)?;

    let reservation = reserve_shot(&root, &name)?;
    let target = reservation.path().to_path_buf();
    let status = match run_screencapture(&window, &target) {
        Ok(status) => status,
        Err(e) => {

            return Err(match reservation.discard() {
                Ok(()) => e,
                Err(why) => format!("{e}; and the reservation was not removed: {why}"),
            });
        }
    };
    /* WHAT IS ACTUALLY THERE, not what the exit code implied, and proved to be
     * the SAME file and folder that were reserved rather than whatever the name
     * resolves to now. The bytes and the PNG signature come off that one
     * verified handle, so nothing can be swapped between the two questions. */
    let landed = shot_landed(&reservation)?;
    let bytes = landed.bytes;
    let ok = status == "exit 0" && bytes > 0 && landed.png;
    let status = if bytes == 0 {

        match reservation.discard() {
            Ok(()) => format!("{status}, and nothing was written, so the reserved name is clear"),
            Err(why) => format!("{status}, and nothing was written; the reservation was left in place: {why}"),
        }
    } else if !ok {
        // Report the failed check. The signature check examines the PNG prefix.
        if landed.png {
            format!("{status}, so the {bytes} bytes are not accepted, although they carry a PNG signature")
        } else {
            format!("{status}, and the {bytes} bytes written do not begin with a PNG signature")
        }
    } else {
        status
    };
    Ok(Shot {
        rect,
        path: target.to_string_lossy().to_string(),
        status,
        bytes,
        ok,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn physical_pixels_become_points_on_a_retina_window() {
        let rect = rect_in_points(100, 200, 1600, 1200, 2.0).expect("a scale of 2 is usable");
        assert_eq!(
            rect,
            ShotRect { x: 50.0, y: 100.0, width: 800.0, height: 600.0 }
        );
    }

    #[test]
    fn a_one_to_one_display_passes_the_rectangle_through() {
        let rect = rect_in_points(0, 0, 1440, 900, 1.0).expect("a scale of 1 is usable");
        assert_eq!(rect, ShotRect { x: 0.0, y: 0.0, width: 1440.0, height: 900.0 });
    }

    #[test]
    fn an_unusable_scale_is_refused_rather_than_guessed() {
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(rect_in_points(0, 0, 100, 100, scale).is_err(), "scale {scale} must be refused");
        }
    }

    #[test]
    fn a_window_with_no_area_is_refused() {
        assert!(rect_in_points(0, 0, 0, 100, 2.0).is_err());
        assert!(rect_in_points(0, 0, 100, 0, 2.0).is_err());
    }

    /// A fixture folder of this test's own, removed on the way out.
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dmux-paneshot-{tag}"));
        std::fs::remove_dir_all(&dir).ok();
        dir
    }

    #[test]
    fn a_name_becomes_one_plain_png_component_or_is_refused() {
        assert_eq!(shot_file_name("bracket").expect("a plain label"), "bracket.png");
        assert_eq!(shot_file_name("shot.png").expect("an explicit png"), "shot.png");

        let shipped = shot_file_name("pane-shot-bracket-m0abc123").expect("the shipped shape");
        assert_eq!(shipped, "pane-shot-bracket-m0abc123.png");

        /* Separators and walks cannot survive, whatever the caller wrote. */
        for hostile in ["../../etc/passwd", "/etc/passwd", "a/b", "..", ".", "a\\b", "x\0y"] {
            match shot_file_name(hostile) {
                Ok(file) => {
                    assert!(!file.contains('/'), "{hostile:?} kept a separator: {file}");
                    assert!(!file.contains('\\'), "{hostile:?} kept a separator: {file}");
                    assert!(!file.contains(".."), "{hostile:?} kept a walk: {file}");
                    assert_eq!(
                        Path::new(&file).components().count(),
                        1,
                        "{hostile:?} became more than one component: {file}"
                    );
                }
                Err(_) => { /* refusing outright is equally correct */ }
            }
        }
        /* A label with no usable character is refused rather than renamed. */
        assert!(shot_file_name("...").is_err());
        assert!(shot_file_name("").is_err());
        /* And a very long label is cut rather than handed to the filesystem. */
        let long = shot_file_name(&"a".repeat(4_000)).expect("a long label is usable");
        assert!(long.len() <= NAME_CAP + 4, "a name must be capped, got {}", long.len());
    }

    #[test]
    fn a_bare_name_lands_inside_the_app_folder_rather_than_failing() {

        let root = scratch("bare-name");
        let target = reserve_shot(&root, "pane-shot-bracket-m0abc123")
            .expect("a bare name must resolve inside the app folder");
        assert_eq!(target.path().parent(), Some(root.canonicalize().expect("the root").as_path()));
        assert!(target.path().exists(), "the destination is reserved, not merely computed");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_second_shot_in_the_same_millisecond_gets_its_own_name() {
        let root = scratch("collision");
        let first = reserve_shot(&root, "same").expect("the first");
        let second = reserve_shot(&root, "same").expect("the second must not fail");
        assert_ne!(first.path(), second.path(), "a taken name must not be handed out twice");
        assert!(first.path().exists() && second.path().exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_leaf_symlink_cannot_carry_the_write_out_of_the_folder() {

        #[cfg(unix)]
        {
            let root = scratch("leaf-symlink");
            std::fs::create_dir_all(&root).expect("the fixture folder");
            let outside = std::env::temp_dir().join("dmux-paneshot-sentinel.txt");
            std::fs::write(&outside, b"a file that is not ours").expect("the sentinel");
            std::os::unix::fs::symlink(&outside, root.join("linked.png")).expect("the trap");

            /* THE PROPERTY IS WHERE THE WRITE LANDS, not whether the call
             * fails. `create_new` refuses the trapped name, the retry takes the
             * next one, and the caller gets a destination it owns. Either
             * outcome is safe; what must never happen is a returned path that
             * carries the write through the link. */
            let target = reserve_shot(&root, "linked.png").expect("the retry finds a free name");
            assert_ne!(target.path(), root.join("linked.png"), "the trapped name must not be handed out");
            assert!(
                !std::fs::symlink_metadata(target.path()).expect("the destination").file_type().is_symlink(),
                "the destination handed back must not be a link"
            );
            /* Write through the returned path the way the tool would. */
            std::fs::write(target.path(), b"a shot").expect("the write the tool would do");
            assert_eq!(
                std::fs::read(&outside).expect("the sentinel survives"),
                b"a file that is not ours",
                "the sentinel outside the folder must be untouched"
            );
            std::fs::remove_file(&outside).ok();
            std::fs::remove_dir_all(&root).ok();
        }
    }

    #[cfg(unix)]
    #[test]
    fn reserve_shot_creates_in_the_folder_it_opened_even_if_the_parent_moves() {
        let root = scratch("reserve-seam");
        let real_root = shot_root(&root).expect("the folder is made");
        let moved = real_root.with_file_name("reserve-seam-moved");
        std::fs::remove_dir_all(&moved).ok();

        /* The rename happens in the interval between the folder open and the
           leaf create, inside the production function. The hook fires once. */
        let from = real_root.clone();
        let to = moved.clone();
        set_after_dir_open(Some(Box::new(move || {
            std::fs::rename(&from, &to).expect("the folder moves aside");
            std::fs::create_dir_all(&from).expect("a decoy takes the old name");
        })));
        let reservation = reserve_shot(&root, "seam").expect("the reservation still succeeds");
        set_after_dir_open(None);

        /* THE PROPERTY: it belongs to the directory that was opened, which is
           now under the moved name, and NOT to whatever took the pathname. */
        assert!(moved.join("seam.png").exists(),
                "the reservation must be inside the folder reserve_shot opened");
        assert!(!real_root.join("seam.png").exists(),
                "nothing may be created in the decoy that took the old pathname");
        let by_path = std::fs::metadata(moved.join("seam.png")).expect("the moved leaf reads");
        assert_eq!(reservation.file, ids(&by_path),
                   "the reservation's recorded identity must be that file");

        /* AND THE PUBLIC PATH NO LONGER REACHES IT, which is the correct
           outcome and not a second defect: the read back refuses rather than
           measuring the decoy. */
        let err = shot_landed(&reservation)
            .expect_err("a reservation whose public path was hijacked must be refused");
        assert!(err.contains("not the object that was measured")
                || err.contains("could not be reached"),
                "the refusal must say the name no longer reaches it: {err}");

        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_retry_lands_in_the_held_folder_too_and_not_in_the_decoy() {
        let root = scratch("reserve-retry");
        let real_root = shot_root(&root).expect("the folder is made");
        std::fs::write(real_root.join("retry.png"), b"occupied").expect("the first name is taken");

        let moved = real_root.with_file_name("reserve-retry-moved");
        std::fs::remove_dir_all(&moved).ok();
        let from = real_root.clone();
        let to = moved.clone();
        set_after_dir_open(Some(Box::new(move || {
            std::fs::rename(&from, &to).expect("the folder moves aside");
            std::fs::create_dir_all(&from).expect("a decoy takes the old name");
        })));
        let reservation = reserve_shot(&root, "retry").expect("the reservation still succeeds");
        set_after_dir_open(None);

        /* Attempt zero collided with the occupied name, so this is a RETRY, and
           it must have gone through the held descriptor like the first one. */
        assert!(moved.join("retry-1.png").exists(),
                "the retry must be inside the folder reserve_shot opened");
        assert!(!real_root.join("retry-1.png").exists(),
                "a retry may not fall back to the pathname and land in the decoy");
        let by_path = std::fs::metadata(moved.join("retry-1.png")).expect("the retry reads");
        assert_eq!(reservation.file, ids(&by_path),
                   "the reservation's identity must be the retried file");
        assert_eq!(std::fs::read(moved.join("retry.png")).expect("the occupant survives"),
                   b"occupied", "the occupied first name must be untouched");

        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_leaf_is_created_in_the_folder_that_was_held() {
        let root = scratch("held-folder");
        let real_root = shot_root(&root).expect("the folder is made");
        let dir_handle = std::fs::File::open(&real_root).expect("the folder is held");

        /* THE RENAME, IN THE GAP. From here the pathname `real_root` no longer
           names the directory the descriptor holds. */
        let moved = real_root.with_file_name("held-folder-moved");
        std::fs::remove_dir_all(&moved).ok();
        std::fs::rename(&real_root, &moved).expect("the folder moves aside");
        std::fs::create_dir_all(&real_root).expect("a decoy takes the old name");

        let handle = create_exclusive_at(&dir_handle, "shot.png").expect("the leaf is created");

        /* THE PROPERTY: the file belongs to the directory that was HELD, so it
           exists under the moved parent and not under the decoy. */
        assert!(moved.join("shot.png").exists(),
                "the leaf must be inside the held folder, at its new name");
        assert!(!real_root.join("shot.png").exists(),
                "nothing may be created in the decoy that took the old pathname");

        /* And it is the same object, off the handle rather than off the name. */
        let by_handle = handle.metadata().expect("the created file identifies itself");
        let by_path = std::fs::metadata(moved.join("shot.png")).expect("the moved leaf reads");
        assert_eq!(ids(&by_handle), ids(&by_path),
                   "the file under the moved parent must be the one just created");

        /* And it is removable there, which is what `discard` will need. */
        std::fs::remove_file(moved.join("shot.png")).expect("the leaf is removable in place");
        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&root).ok();
    }

    /* THE COUNTERFACTUAL, so the test above is known to be discriminating and
     * not merely passing. The construction this replaced walks the pathname a
     * second time, so the same interleaving puts the file in the decoy. If this
     * test ever goes red, the two constructions have stopped differing and the
     * test above has stopped proving anything. */
    #[cfg(unix)]
    #[test]
    fn the_join_based_create_lands_outside_the_held_folder() {
        let root = scratch("join-based");
        let real_root = shot_root(&root).expect("the folder is made");
        let dir_handle = std::fs::File::open(&real_root).expect("the folder is held");

        let moved = real_root.with_file_name("join-based-moved");
        std::fs::remove_dir_all(&moved).ok();
        std::fs::rename(&real_root, &moved).expect("the folder moves aside");
        std::fs::create_dir_all(&real_root).expect("a decoy takes the old name");

        /* The old shape: create_new against real_root.join(leaf). */
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(real_root.join("shot.png"))
            .expect("the join based create succeeds, which is the problem");

        assert!(real_root.join("shot.png").exists(),
                "the join based create lands in whatever now answers to the pathname");
        assert!(!moved.join("shot.png").exists(),
                "and NOT in the folder the descriptor was holding");
        drop(dir_handle);
        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn what_landed_is_read_back_rather_than_assumed() {
        let root = scratch("landed");
        let target = reserve_shot(&root, "read-back").expect("the reservation");
        assert_eq!(shot_landed(&target).expect("an empty reservation is still a file").bytes, 0);
        std::fs::write(target.path(), b"1234567").expect("some bytes");
        assert_eq!(shot_landed(&target).expect("bytes are counted").bytes, 7);

        /* Swapped for a link after the fact: named, not followed. */
        #[cfg(unix)]
        {
            let outside = std::env::temp_dir().join("dmux-paneshot-swapped.txt");
            std::fs::write(&outside, b"elsewhere").expect("the sentinel");
            std::fs::remove_file(target.path()).expect("clear the reservation");
            std::os::unix::fs::symlink(&outside, target.path()).expect("the swap");
            let err = shot_landed(&target).expect_err("a swapped leaf must be refused");
            assert!(err.contains("symlink"), "the refusal must name what it found: {err}");
            std::fs::remove_file(&outside).ok();
        }
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn only_a_real_png_reads_as_an_image() {
        /* Through the production read back, not a helper beside it. The old
         * version called a path based check that production no longer uses, and
         * a test that exercises a helper the shipped path has stopped calling is
         * the same species of blindness a camera stub already cost us once. */
        let root = scratch("png-magic");
        let target = reserve_shot(&root, "magic").expect("the reservation");
        assert!(!shot_landed(&target).expect("an empty reservation reads back").png,
                "an empty reservation is not a PNG");
        std::fs::write(target.path(), b"not an image at all").expect("some bytes");
        assert!(!shot_landed(&target).expect("arbitrary bytes read back").png,
                "arbitrary bytes are not a PNG");
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(b"the rest of a file");
        std::fs::write(target.path(), &png).expect("a png head");
        let landed = shot_landed(&target).expect("a png reads back");
        assert!(landed.png, "the PNG signature must be recognised");
        assert_eq!(landed.bytes, png.len() as u64, "the length comes off the same handle");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_leaf_replaced_after_the_reservation_is_refused_by_identity() {

        let root = scratch("swap-leaf-identity");
        let target = reserve_shot(&root, "leaf").expect("the reservation");
        let outside = std::env::temp_dir().join("dmux-paneshot-leaf-sentinel.png");
        std::fs::write(&outside, b"elsewhere").expect("the sentinel");
        std::fs::remove_file(target.path()).expect("clear the reservation");
        std::fs::write(target.path(), b"a different file at the same name").expect("the swap");
        let err = shot_landed(&target).expect_err("a replaced leaf must be refused");
        assert!(err.contains("was unlinked after it was reserved")
                    || err.contains("not the file that was reserved"),
                "the refusal must name what moved: {err}");
        std::fs::remove_file(&outside).ok();
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_replaced_parent_cannot_redirect_the_read_back() {

        let base = scratch("parent-held");
        let real = base.join("real");
        let decoy = base.join("decoy");
        std::fs::create_dir_all(&real).expect("the real folder");
        std::fs::create_dir_all(&decoy).expect("the decoy folder");
        let target = reserve_shot(&real, "parent").expect("the reservation");
        let name = target.path().file_name().expect("a file name").to_owned();
        /* A convincing decoy: valid PNG bytes at the same leaf name. */
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(b"a convincing decoy");
        std::fs::write(decoy.join(&name), &png).expect("the decoy shot");
        let moved = base.join("real-moved");
        std::fs::rename(&real, &moved).expect("move the real folder aside");
        std::os::unix::fs::symlink(&decoy, &real).expect("the parent swap");

        let err = shot_landed(&target).expect_err("a path that serves a decoy must be refused");
        assert!(
            err.contains("does not name the file that was reserved"),
            "the refusal must name the pathname divergence, said instead: {err}"
        );

        std::fs::remove_file(&real).ok();
        std::fs::rename(&moved, &real).expect("put the real folder back");
        let landed = shot_landed(&target).expect("the held folder still reaches our file");
        assert_eq!(landed.bytes, 0, "the read back followed the swapped parent to the decoy");
        assert!(!landed.png, "the decoy's signature was reported as ours");
        std::fs::remove_file(&real).ok();
        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn a_replaced_leaf_is_left_alone_rather_than_deleted() {

        let base = scratch("discard-identity");
        let real = base.join("real");
        std::fs::create_dir_all(&real).expect("the real folder");
        let target = reserve_shot(&real, "identity").expect("the reservation");
        let name = target.path().file_name().expect("a file name").to_owned();
        std::fs::rename(real.join(&name), real.join("ours-moved.png"))
            .expect("move our own reservation aside");
        std::fs::write(real.join(&name), b"a file that is not ours").expect("the stranger");
        let err = target.discard().expect_err("a leaf that is not ours must not be unlinked");
        assert!(
            err.contains("LEFT WHERE IT IS"),
            "the refusal must say the file was left alone, said instead: {err}"
        );
        assert_eq!(
            std::fs::read(real.join(&name)).expect("the stranger's file survives"),
            b"a file that is not ours",
            "discard deleted a file it could not identify as its own"
        );
        /* And ours is still where we moved it: refusing is not losing track. */
        assert!(real.join("ours-moved.png").exists(), "our own reservation vanished");
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn removing_a_reservation_twice_is_not_an_error() {

        let base = scratch("discard-twice");
        let real = base.join("real");
        std::fs::create_dir_all(&real).expect("the real folder");
        let target = reserve_shot(&real, "twice").expect("the reservation");
        target.discard().expect("the first removal takes it out");
        target.discard().expect("already gone is not a failure");
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn a_refusal_never_deletes_a_file_outside_the_reservation() {

        let base = scratch("discard-bound");
        let real = base.join("real");
        let outside = base.join("outside");
        std::fs::create_dir_all(&real).expect("the real folder");
        std::fs::create_dir_all(&outside).expect("the outside folder");
        let target = reserve_shot(&real, "cleanup").expect("the reservation");
        let name = target.path().file_name().expect("a file name").to_owned();
        let sentinel = outside.join(&name);
        std::fs::write(&sentinel, b"a file that is not ours").expect("the sentinel");
        let moved = base.join("real-moved");
        std::fs::rename(&real, &moved).expect("move the real folder aside");
        std::os::unix::fs::symlink(&outside, &real).expect("the parent swap");
        target.discard().expect("our own reservation is still ours and is removed");
        assert!(sentinel.exists(), "the cleanup deleted a file outside the reservation");
        assert_eq!(
            std::fs::read(&sentinel).expect("the sentinel survives"),
            b"a file that is not ours",
            "the sentinel outside the folder must be untouched"
        );
        /* And it DID remove our own reservation, through the held folder. */
        assert!(!moved.join(&name).exists(), "the reservation itself was not cleaned up");
        std::fs::remove_file(&real).ok();
        std::fs::remove_dir_all(&moved).ok();
        std::fs::remove_dir_all(&base).ok();
    }
}
