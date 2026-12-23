use std::sync::OnceLock;

static T0_MS: OnceLock<u64> = OnceLock::new();

/// How often the footprint line is written.
#[cfg(target_os = "macos")]
pub const FOOTPRINT_EVERY_SECS: u64 = 300;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// First thing in `main`: remember when the process began.
pub fn mark_start() {
    let _ = T0_MS.set(now_ms());
}

#[tauri::command]
pub fn launch_t0() -> u64 {
    *T0_MS.get_or_init(now_ms)
}

/// ISO 8601 UTC with milliseconds, the same shape the page's journal lines use.
pub fn iso(epoch_ms: u64) -> String {
    let secs = (epoch_ms / 1000) as i64;
    let ms = epoch_ms % 1000;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Civil from days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{ms:03}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

#[cfg(any(test, target_os = "macos"))]
fn mb(bytes: u64) -> u64 {
    bytes / (1024 * 1024)
}

/// One journal line. A pid of 0 or a footprint of 0 reads as "none".
/// `browser_views` is how many browser tab views are live and `browser_bytes`
/// the summed footprint of their distinct WebContent processes
/// ([`browser_footprint`]); both are 0 with no browser open.
#[cfg(any(test, target_os = "macos"))]
pub fn footprint_line(
    epoch_ms: u64,
    web_pid: i32,
    web_bytes: u64,
    core_bytes: u64,
    browser_views: usize,
    browser_bytes: u64,
) -> String {
    format!(
        "{} footprint web-pid={} web-mb={} core-mb={} browser-views={} browser-mb={}\n",
        iso(epoch_ms),
        web_pid,
        mb(web_bytes),
        mb(core_bytes),
        browser_views,
        mb(browser_bytes)
    )
}

/// Sum each live browser process once. Multiple views can share a process.
#[cfg(any(test, target_os = "macos"))]
pub fn browser_footprint(pids: &[i32], footprint: impl Fn(i32) -> u64) -> (usize, u64) {
    let distinct: std::collections::BTreeSet<i32> = pids.iter().copied().filter(|pid| *pid > 0).collect();
    (pids.len(), distinct.into_iter().map(footprint).sum())
}

#[cfg(target_os = "macos")]
fn phys_footprint(pid: i32) -> u64 {
    if pid <= 0 {
        return 0;
    }
    // SAFETY: a zeroed rusage_info_v4 is a valid out buffer for flavor 4, and a
    // non-zero return leaves it unread.
    unsafe {
        let mut info: libc::rusage_info_v4 = std::mem::zeroed();
        let rc = libc::proc_pid_rusage(
            pid,
            libc::RUSAGE_INFO_V4,
            &mut info as *mut libc::rusage_info_v4 as *mut libc::rusage_info_t,
        );
        if rc == 0 { info.ri_phys_footprint } else { 0 }
    }
}

#[cfg(target_os = "macos")]
fn web_pid<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> i32 {
    use tauri::Manager;
    // The page by its own label, never get_webview_window: from the first browser
    // tab on, main is no longer a webview window (tests/no_webview_window_lookup.rs).
    let Some(page) = app.get_webview(crate::weblink::MAIN) else { return 0 };
    process_of(&page)
}

/// The WebContent process of every live browser tab view, one entry per view,
/// in either label shape (`dmux_webtab::is_tab_label`, so a pop up or SIMUX's
/// own pages never count), 0 for a view whose process could not be read.
#[cfg(target_os = "macos")]
fn browser_pids<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Vec<i32> {
    use tauri::Manager;
    app.webviews()
        .into_iter()
        .filter(|(label, _)| dmux_webtab::is_tab_label(label))
        .map(|(_, view)| process_of(&view))
        .collect()
}

/// The WebContent process id of one view, read the one way: WebKit's private
/// process selector, asked first with respondsToSelector so a WebKit without it
/// reads 0 (`dmux_webtab::mac::web_process_id`). Waits at most two seconds for
/// the main thread, on the meter's own thread, never on the main thread.
#[cfg(target_os = "macos")]
fn process_of<R: tauri::Runtime>(page: &tauri::Webview<R>) -> i32 {
    use std::sync::mpsc;
    use std::time::Duration;
    let (tx, rx) = mpsc::channel();
    let asked = page.with_webview(move |platform| {
        // SAFETY: tauri hands the live WKWebView to this closure on the main
        // thread; see dmux_webtab::mac.
        let pid = unsafe { dmux_webtab::mac::web_process_id(platform.inner()) };
        let _ = tx.send(pid);
        // SAFETY: last statement, once: gives back the retains tauri took.
        unsafe {
            dmux_webtab::mac::release_platform(platform.inner(), platform.controller(), platform.ns_window());
        }
    });
    if asked.is_err() {
        return 0;
    }
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or(0)
}

pub fn journal_append<R: tauri::Runtime>(app: &tauri::AppHandle<R>, line: &str) {
    use std::io::Write;
    use tauri::Manager;
    let Ok(dir) = app.path().app_data_dir() else { return };
    let path = dir.join("boot-journal.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line.as_bytes());
    }
}

/// The journal's stamp for now, in the page's own shape.
pub fn journal_now() -> String {
    iso(now_ms())
}

/// Start the five minute footprint line. Best effort and read only: any failure
/// skips that line.
#[cfg(target_os = "macos")]
pub fn start_footprint<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    use std::io::Write;
    use tauri::Manager;
    let Ok(dir) = app.path().app_data_dir() else { return };
    let path = dir.join("boot-journal.log");
    let _ = std::thread::Builder::new().name("footprint-meter".into()).spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(FOOTPRINT_EVERY_SECS));
        let pid = web_pid(&app);
        let (browser_views, browser_bytes) = browser_footprint(&browser_pids(&app), phys_footprint);
        let line = footprint_line(
            now_ms(),
            pid,
            phys_footprint(pid),
            phys_footprint(std::process::id() as i32),
            browser_views,
            browser_bytes,
        );
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            let _ = file.write_all(line.as_bytes());
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn start_footprint<R: tauri::Runtime>(_app: tauri::AppHandle<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_reads_the_epoch_and_a_known_day() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_792_259_282_123), "2026-10-17T17:48:02.123Z");
    }

    #[test]
    fn the_footprint_line_names_both_processes_in_megabytes() {
        let line = footprint_line(0, 83386, 3 * 1024 * 1024 * 1024, 200 * 1024 * 1024, 0, 0);
        assert_eq!(
            line,
            "1970-01-01T00:00:00.000Z footprint web-pid=83386 web-mb=3072 core-mb=200 browser-views=0 browser-mb=0\n"
        );
    }

    #[test]
    fn the_footprint_line_ends_with_the_browsers() {
        let line = footprint_line(0, 1, 0, 0, 10, 1536 * 1024 * 1024);
        assert!(line.ends_with(" browser-views=10 browser-mb=1536\n"), "{line}");
    }

    /// Every live view counts once, read or not; each distinct process is
    /// summed once, however many views it draws; an unread pid adds nothing.
    #[test]
    fn the_browsers_sum_each_process_once() {
        let mb = 1024 * 1024;
        let footprint = |pid: i32| match pid {
            101 => 300 * mb,
            102 => 120 * mb,
            _ => panic!("pid {pid} must not be read"),
        };
        assert_eq!(browser_footprint(&[], footprint), (0, 0));
        assert_eq!(browser_footprint(&[101, 102, 101, 0, -1], footprint), (5, 420 * mb));
        assert_eq!(browser_footprint(&[0, 0], footprint), (2, 0));
    }

    #[test]
    fn the_start_clock_is_set_once() {
        mark_start();
        let first = launch_t0();
        mark_start();
        assert_eq!(first, launch_t0());
        assert!(first > 1_700_000_000_000);
    }
}
