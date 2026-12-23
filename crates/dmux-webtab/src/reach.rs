


use std::io;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// How long the whole probe may take: the wait for a name (at most
/// [`RESOLVE_WAIT`]) plus the wait for a connection (at most [`CONNECT_WAIT`]).
pub const PROBE_BOUND: Duration = Duration::from_secs(8);
/// How long a name may take to resolve before the probe says it is still
/// looking ([`ReachKind::Slow`]), which is not the same as not found. A lookup
/// cannot be cancelled, so a slow one is left to finish on its own thread.
pub const RESOLVE_WAIT: Duration = Duration::from_secs(3);
/// How long a connection may take, across every address the name gave.
pub const CONNECT_WAIT: Duration = Duration::from_secs(5);

/// What the probe found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReachKind {
    /// The host did not resolve: the lookup came back with an error or no address.
    Name,
    /// The lookup did not come back within [`RESOLVE_WAIT`], so nothing is known
    /// about the name yet. A strained machine reads this; it is never worded as
    /// a missing address.
    Slow,
    /// The host answered and nothing listens on the port.
    Refused,
    /// No route to the host or the network.
    Unreachable,
    /// No answer within the wait.
    Timeout,
    /// A connection opened.
    Connected,
    /// The address has no host in it.
    Bad,
}

impl ReachKind {
    /// The word the front end reads.
    pub fn as_str(self) -> &'static str {
        match self {
            ReachKind::Name => "name",
            ReachKind::Slow => "slow",
            ReachKind::Refused => "refused",
            ReachKind::Unreachable => "unreachable",
            ReachKind::Timeout => "timeout",
            ReachKind::Connected => "connected",
            ReachKind::Bad => "bad",
        }
    }
}

/// The probe's answer: what was found, and the host and port it was found for.
/// A [`ReachKind::Bad`] address has an empty host and port 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reach {
    pub kind: ReachKind,
    pub host: String,
    pub port: u16,
}

/// The error numbers one platform gives the failures that matter here.
#[derive(Debug, Clone, Copy)]
pub struct Errnos {
    pub refused: i32,
    pub timed_out: i32,
    pub unreachable: [i32; 4],
}

/// Linux and Android (`ECONNREFUSED`, `ETIMEDOUT`, and `ENETDOWN`,
/// `ENETUNREACH`, `EHOSTDOWN`, `EHOSTUNREACH`).
pub const LINUX_ERRNOS: Errnos = Errnos { refused: 111, timed_out: 110, unreachable: [100, 101, 112, 113] };
/// macOS and the BSDs (the same six names).
pub const MACOS_ERRNOS: Errnos = Errnos { refused: 61, timed_out: 60, unreachable: [50, 51, 64, 65] };

/// The numbering of the platform this build runs on.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd", target_os = "openbsd", target_os = "netbsd"))]
pub const THIS_PLATFORM: Errnos = MACOS_ERRNOS;
#[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "freebsd", target_os = "openbsd", target_os = "netbsd")))]
pub const THIS_PLATFORM: Errnos = LINUX_ERRNOS;

/// What a failed connection means, from the error's kind and raw number.
/// Refused and timed out are told by kind first and by number second. Anything
/// that is neither refused nor a timeout reads as unreachable: whatever the
/// system said, there was no way through. A name that did not resolve is not
/// decided here but by [`probe_with`], which knows the failure came from the
/// lookup.
pub fn classify_with(kind: io::ErrorKind, raw: Option<i32>, errnos: &Errnos) -> ReachKind {
    if kind == io::ErrorKind::ConnectionRefused || raw == Some(errnos.refused) {
        return ReachKind::Refused;
    }
    if kind == io::ErrorKind::TimedOut || kind == io::ErrorKind::WouldBlock || raw == Some(errnos.timed_out) {
        return ReachKind::Timeout;
    }
    ReachKind::Unreachable
}

/// [`classify_with`] for an error and this platform's numbering.
pub fn classify(err: &io::Error) -> ReachKind {
    classify_with(err.kind(), err.raw_os_error(), &THIS_PLATFORM)
}

/// When several addresses were tried and none connected, the one finding that
/// says the most: a refusal means the host was reached, a timeout means it may
/// be there, and an unreachable only that one route was missing.
pub fn best_failure(kinds: &[ReachKind]) -> ReachKind {
    [ReachKind::Refused, ReachKind::Timeout, ReachKind::Unreachable]
        .into_iter()
        .find(|want| kinds.contains(want))
        .unwrap_or(ReachKind::Unreachable)
}

/// The host and port of an http or https address, the port defaulting to 443
/// for https and 80 for http. `None` when the address is neither scheme, has
/// no host, or names a port that is not a number from 1 to 65535. The host is
/// lower case, without brackets for an IPv6 address, and without credentials.
pub fn target_of(url: &str) -> Option<(String, u16)> {
    let t = url.trim();
    let colon = t.find(':')?;
    let scheme = t[..colon].to_ascii_lowercase();
    let default = match scheme.as_str() {
        "https" => 443u16,
        "http" => 80u16,
        _ => return None,
    };
    let rest = t[colon + 1..].strip_prefix("//")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let hostport = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port_text) = if let Some(inner) = hostport.strip_prefix('[') {
        let close = inner.find(']')?;
        let after = &inner[close + 1..];
        (&inner[..close], if after.is_empty() { None } else { Some(after.strip_prefix(':')?) })
    } else {
        match hostport.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (hostport, None),
        }
    };
    if host.is_empty() {
        return None;
    }
    let port = match port_text {
        None | Some("") => default,
        Some(p) => match p.parse::<u16>() {
            Ok(n) if n > 0 => n,
            _ => return None,
        },
    };
    Some((host.to_ascii_lowercase(), port))
}

/// What a lookup answered within its wait.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Lookup {
    /// One or more addresses.
    Found(Vec<SocketAddr>),
    /// The lookup came back with an error or no address.
    NotFound,
    /// The wait ran out before the lookup came back.
    StillLooking,
}

/// The system lookup: the addresses of `host` and `port`, or the error.
fn system_lookup(host: &str, port: u16) -> io::Result<Vec<SocketAddr>> {
    (host, port).to_socket_addrs().map(|it| it.collect::<Vec<_>>())
}

/// Resolve `host` with `lookup`, waiting at most `wait`. An error or an empty
/// answer is [`Lookup::NotFound`]; a lookup that has not come back by `wait` is
/// [`Lookup::StillLooking`], never a missing address.
fn resolve_with<F>(host: &str, port: u16, wait: Duration, lookup: F) -> Lookup
where
    F: FnOnce(&str, u16) -> io::Result<Vec<SocketAddr>> + Send + 'static,
{
    let (tx, rx) = mpsc::channel();
    let name = host.to_string();
    std::thread::spawn(move || {
        let _ = tx.send(lookup(name.as_str(), port));
    });
    match rx.recv_timeout(wait) {
        Ok(Ok(addrs)) if !addrs.is_empty() => Lookup::Found(addrs),
        Ok(_) => Lookup::NotFound,
        Err(mpsc::RecvTimeoutError::Timeout) => Lookup::StillLooking,
        // The lookup thread ended without an answer: nothing was found.
        Err(mpsc::RecvTimeoutError::Disconnected) => Lookup::NotFound,
    }
}

/// Open one connection to each address in turn, until one answers or `wait`
/// has gone by in all, and say what was found.
fn connect(addrs: &[SocketAddr], wait: Duration) -> ReachKind {
    let started = Instant::now();
    let mut failures = Vec::new();
    for addr in addrs {
        let left = wait.saturating_sub(started.elapsed());
        if left.is_zero() {
            failures.push(ReachKind::Timeout);
            break;
        }
        match TcpStream::connect_timeout(addr, left) {
            Ok(_) => return ReachKind::Connected,
            Err(e) => failures.push(classify(&e)),
        }
    }
    best_failure(&failures)
}

/// The probe, with its waits named so a test can shorten them.
pub fn probe_with(url: &str, resolve_wait: Duration, connect_wait: Duration) -> Reach {
    probe_with_lookup(url, resolve_wait, connect_wait, system_lookup)
}

/// [`probe_with`] with the name lookup handed in, so a test can give one that is
/// slow or one that fails.
fn probe_with_lookup<F>(url: &str, resolve_wait: Duration, connect_wait: Duration, lookup: F) -> Reach
where
    F: FnOnce(&str, u16) -> io::Result<Vec<SocketAddr>> + Send + 'static,
{
    let Some((host, port)) = target_of(url) else {
        return Reach { kind: ReachKind::Bad, host: String::new(), port: 0 };
    };
    let kind = match resolve_with(&host, port, resolve_wait, lookup) {
        Lookup::NotFound => ReachKind::Name,
        Lookup::StillLooking => ReachKind::Slow,
        Lookup::Found(addrs) => connect(&addrs, connect_wait),
    };
    Reach { kind, host, port }
}

/// The probe: resolve the host, open one TCP connection, drop it. At most
/// [`PROBE_BOUND`] from the call to the answer. Blocks, so a caller on an async
/// runtime runs it on a blocking thread.
pub fn probe(url: &str) -> Reach {
    probe_with(url, RESOLVE_WAIT, CONNECT_WAIT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn kind_of(raw: i32, errnos: &Errnos) -> ReachKind {
        classify_with(io::ErrorKind::Other, Some(raw), errnos)
    }

    #[test]
    fn a_refusal_is_refused_by_kind_and_by_number_on_both_platforms() {
        assert_eq!(classify_with(io::ErrorKind::ConnectionRefused, None, &LINUX_ERRNOS), ReachKind::Refused);
        assert_eq!(kind_of(111, &LINUX_ERRNOS), ReachKind::Refused);
        assert_eq!(kind_of(61, &MACOS_ERRNOS), ReachKind::Refused);
        let real = io::Error::from(io::ErrorKind::ConnectionRefused);
        assert_eq!(classify(&real), ReachKind::Refused);
    }

    #[test]
    fn no_route_to_the_host_or_the_network_is_unreachable_on_both_platforms() {
        // ENETDOWN, ENETUNREACH, EHOSTDOWN, EHOSTUNREACH, each way.
        for raw in LINUX_ERRNOS.unreachable {
            assert_eq!(kind_of(raw, &LINUX_ERRNOS), ReachKind::Unreachable, "linux {raw}");
        }
        for raw in MACOS_ERRNOS.unreachable {
            assert_eq!(kind_of(raw, &MACOS_ERRNOS), ReachKind::Unreachable, "macos {raw}");
        }
        assert_eq!(kind_of(101, &LINUX_ERRNOS), ReachKind::Unreachable);
        assert_eq!(kind_of(113, &LINUX_ERRNOS), ReachKind::Unreachable);
        assert_eq!(kind_of(51, &MACOS_ERRNOS), ReachKind::Unreachable);
        assert_eq!(kind_of(65, &MACOS_ERRNOS), ReachKind::Unreachable);
    }

    #[test]
    fn a_wait_that_ran_out_is_a_timeout() {
        assert_eq!(classify_with(io::ErrorKind::TimedOut, None, &LINUX_ERRNOS), ReachKind::Timeout);
        assert_eq!(classify_with(io::ErrorKind::WouldBlock, None, &LINUX_ERRNOS), ReachKind::Timeout);
        assert_eq!(kind_of(110, &LINUX_ERRNOS), ReachKind::Timeout);
        assert_eq!(kind_of(60, &MACOS_ERRNOS), ReachKind::Timeout);
    }

    #[test]
    fn a_number_from_the_other_platform_does_not_borrow_a_meaning() {
        // 111 is a refusal on Linux and on macOS it is not a number the probe knows.
        assert_eq!(kind_of(111, &MACOS_ERRNOS), ReachKind::Unreachable);
        assert_eq!(kind_of(61, &LINUX_ERRNOS), ReachKind::Unreachable);
    }

    #[test]
    fn any_other_failure_reads_as_no_way_through() {
        assert_eq!(classify_with(io::ErrorKind::PermissionDenied, Some(13), &LINUX_ERRNOS), ReachKind::Unreachable);
        assert_eq!(classify_with(io::ErrorKind::Other, None, &LINUX_ERRNOS), ReachKind::Unreachable);
    }

    #[test]
    fn several_failures_report_the_one_that_says_the_most() {
        use ReachKind::*;
        assert_eq!(best_failure(&[Unreachable, Refused]), Refused);
        assert_eq!(best_failure(&[Unreachable, Timeout]), Timeout);
        assert_eq!(best_failure(&[Timeout, Refused, Unreachable]), Refused);
        assert_eq!(best_failure(&[Unreachable]), Unreachable);
        assert_eq!(best_failure(&[]), Unreachable);
    }

    #[test]
    fn the_port_defaults_to_the_scheme_and_an_explicit_port_wins() {
        assert_eq!(target_of("https://example.com/a?b#c"), Some(("example.com".into(), 443)));
        assert_eq!(target_of("http://example.com"), Some(("example.com".into(), 80)));
        assert_eq!(target_of("HTTPS://Example.COM:8447/"), Some(("example.com".into(), 8447)));
        assert_eq!(target_of("http://example.com:8080/x"), Some(("example.com".into(), 8080)));
        assert_eq!(
            target_of("https://host.example.internal:8447/"),
            Some(("host.example.internal".into(), 8447)),
        );
        // A trailing colon with no number is the default port, as WebKit reads it.
        assert_eq!(target_of("https://example.com:/"), Some(("example.com".into(), 443)));
    }

    #[test]
    fn credentials_and_ipv6_brackets_are_not_part_of_the_host() {
        assert_eq!(target_of("https://operator:secret@example.com/x"), Some(("example.com".into(), 443)));
        assert_eq!(target_of("http://[::1]:3000/"), Some(("::1".into(), 3000)));
        assert_eq!(target_of("http://[::1]/"), Some(("::1".into(), 80)));
    }

    #[test]
    fn an_address_without_a_host_is_bad() {
        assert_eq!(target_of(""), None);
        assert_eq!(target_of("example.com"), None);
        assert_eq!(target_of("https://"), None);
        assert_eq!(target_of("https:///path"), None);
        assert_eq!(target_of("http://:8080/"), None);
        assert_eq!(target_of("https://example.com:0/"), None);
        assert_eq!(target_of("https://example.com:99999/"), None);
        assert_eq!(target_of("https://example.com:abc/"), None);
        assert_eq!(target_of("http://[::1/"), None);
        // Not a web address: the probe is for what a tab loads.
        assert_eq!(target_of("file:///etc/passwd"), None);
        assert_eq!(target_of("tauri://localhost"), None);
        let bad = probe_with("tauri://localhost", Duration::from_secs(1), Duration::from_secs(1));
        assert_eq!(bad, Reach { kind: ReachKind::Bad, host: String::new(), port: 0 });
    }

    #[test]
    fn the_kind_words_are_the_ones_the_front_end_reads() {
        let words: Vec<_> = [
            ReachKind::Name,
            ReachKind::Slow,
            ReachKind::Refused,
            ReachKind::Unreachable,
            ReachKind::Timeout,
            ReachKind::Connected,
            ReachKind::Bad,
        ]
        .iter()
        .map(|k| k.as_str())
        .collect();
        assert_eq!(words, ["name", "slow", "refused", "unreachable", "timeout", "connected", "bad"]);
    }

    /// A port nothing listens on: bind one, read its number, close it.
    fn closed_port() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    }

    #[test]
    fn a_closed_port_on_this_machine_reads_refused() {
        let port = closed_port();
        let got = probe_with(&format!("http://127.0.0.1:{port}/"), Duration::from_secs(2), Duration::from_secs(3));
        assert_eq!(got, Reach { kind: ReachKind::Refused, host: "127.0.0.1".into(), port });
    }

    #[test]
    fn a_listener_that_accepts_reads_connected() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let got = probe_with(&format!("https://127.0.0.1:{port}/"), Duration::from_secs(2), Duration::from_secs(3));
        assert_eq!(got, Reach { kind: ReachKind::Connected, host: "127.0.0.1".into(), port });
    }

    #[test]
    fn a_name_that_cannot_be_found_reads_name() {
        // `.invalid` is reserved by RFC 2606 and never resolves. A sandbox with
        // no resolver at all fails the lookup too, which is the same finding.
        let got = probe_with("https://no-such-host.invalid/", Duration::from_secs(3), Duration::from_secs(1));
        assert_eq!(got.kind, ReachKind::Name);
        assert_eq!(got.host, "no-such-host.invalid");
        assert_eq!(got.port, 443);
    }

    #[test]
    fn a_lookup_that_is_slow_reads_slow_not_name() {
        let got = probe_with_lookup(
            "https://slow-host.example/",
            Duration::from_millis(100),
            Duration::from_secs(1),
            |_, _| {
                std::thread::sleep(Duration::from_millis(600));
                Ok(vec![])
            },
        );
        assert_eq!(got, Reach { kind: ReachKind::Slow, host: "slow-host.example".into(), port: 443 });
    }

    #[test]
    fn a_lookup_that_fails_reads_name() {
        let got = probe_with_lookup(
            "https://gone.example/",
            Duration::from_secs(2),
            Duration::from_secs(1),
            |_, _| Err(io::Error::new(io::ErrorKind::Other, "no such host")),
        );
        assert_eq!(got.kind, ReachKind::Name);
    }

    #[test]
    fn a_lookup_with_no_address_reads_name() {
        let got = probe_with_lookup("https://empty.example/", Duration::from_secs(2), Duration::from_secs(1), |_, _| Ok(vec![]));
        assert_eq!(got.kind, ReachKind::Name);
    }

    #[test]
    fn a_lookup_that_answers_is_connected_to() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
        let got = probe_with_lookup(
            &format!("http://fake.example:{port}/"),
            Duration::from_secs(2),
            Duration::from_secs(2),
            move |_, _| Ok(vec![addr]),
        );
        assert_eq!(got.kind, ReachKind::Connected);
    }
}
