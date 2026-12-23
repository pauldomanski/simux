//! Raise the per process open file limit at launch.
//!
//! 22 Nov 2026 finding: a SIMUX started by `open -n` or from Finder runs at the
//! default soft limit of 256 descriptors, and with about 100 lanes attached it
//! ran out a minute after launch ("pty failed: Too many open files (os error
//! 24)"), so lanes read unreachable. SIMUX must not depend on how it was
//! launched, so it raises its own soft limit before any pty, socket or window.

/// Soft limit SIMUX asks for. macOS refuses more than OPEN_MAX (10240) from
/// setrlimit when the hard limit is RLIM_INFINITY, so this is the cap.
#[cfg(unix)]
const WANTED_SOFT: u64 = 10240;
/// Second try when the first value is refused.
#[cfg(unix)]
const FALLBACK_SOFT: u64 = 4096;

/// Raise RLIMIT_NOFILE's soft limit to min(hard, 10240), then 4096 if refused.
/// Never lowers it. Returns the soft limit in force afterwards, or None when
/// it could not be read. Logs one line only when it could not raise it.
#[cfg(unix)]
pub fn raise_open_file_limit() -> Option<u64> {
    let mut lim = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    // SAFETY: lim is a valid, writable rlimit for the call.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) } != 0 {
        eprintln!("simux: could not read the open file limit");
        return None;
    }
    let start_soft = lim.rlim_cur as u64;
    let hard = lim.rlim_max as u64;
    let mut targets = vec![hard.min(WANTED_SOFT), hard.min(FALLBACK_SOFT)];
    targets.dedup();
    for target in targets {
        if target <= start_soft {
            return Some(start_soft);
        }
        let new = libc::rlimit { rlim_cur: target as libc::rlim_t, rlim_max: lim.rlim_max };
        // SAFETY: new is a valid rlimit for the call.
        if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &new) } == 0 {
            return Some(target);
        }
    }
    eprintln!("simux: could not raise the open file limit, staying at {start_soft}");
    Some(start_soft)
}

#[cfg(not(unix))]
pub fn raise_open_file_limit() -> Option<u64> {
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn raise_open_file_limit_lifts_the_soft_limit_and_never_lowers_it() {
        let mut before = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        assert_eq!(unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut before) }, 0);
        let got = raise_open_file_limit().expect("limit readable");
        let mut after = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        assert_eq!(unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut after) }, 0);
        let start_soft = before.rlim_cur as u64;
        let floor = (before.rlim_max as u64).min(4096);
        assert!(after.rlim_cur as u64 >= start_soft, "never lowered");
        assert!(after.rlim_cur as u64 >= floor, "at least min(hard, 4096)");
        assert_eq!(got, after.rlim_cur as u64);
    }
}
