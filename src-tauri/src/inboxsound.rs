use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, Webview};

pub const CLAY_TAP: &[u8] = include_bytes!("../sounds/clay-tap.wav");
/// Its name in the app's cache folder.
pub const CLAY_TAP_FILE: &str = "clay-tap.wav";

pub const WOOD_NOTE: &[u8] = include_bytes!("../sounds/wood-note.wav");
/// sha256 a0ab389b28d14a3735808a9308dadfaf1b5311d4ce00b416314b4542dd52d610.
pub const GLASS_NOTE: &[u8] = include_bytes!("../sounds/glass-note.wav");
/// sha256 279fc7b213138de6497ba0927c261600ba0e5e35d48b0b57799177d8c27c8994.
pub const FELT_NOTE: &[u8] = include_bytes!("../sounds/felt-note.wav");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sound {
    Clay,
    Wood,
    Glass,
    Felt,
}

impl Sound {
    /// The page's name for it. Missing or unknown is clay, today's tap.
    pub fn named(name: Option<&str>) -> Self {
        match name {
            Some("wood") => Sound::Wood,
            Some("glass") => Sound::Glass,
            Some("felt") => Sound::Felt,
            _ => Sound::Clay,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Sound::Clay => "clay",
            Sound::Wood => "wood",
            Sound::Glass => "glass",
            Sound::Felt => "felt",
        }
    }

    pub fn bytes(self) -> &'static [u8] {
        match self {
            Sound::Clay => CLAY_TAP,
            Sound::Wood => WOOD_NOTE,
            Sound::Glass => GLASS_NOTE,
            Sound::Felt => FELT_NOTE,
        }
    }

    /// Its name in the app's cache folder.
    pub fn file_name(self) -> &'static str {
        match self {
            Sound::Clay => CLAY_TAP_FILE,
            Sound::Wood => "wood-note.wav",
            Sound::Glass => "glass-note.wav",
            Sound::Felt => "felt-note.wav",
        }
    }
}
/// macOS's own command line player.
pub const AFPLAY: &str = "/usr/bin/afplay";
/// The page's media element played the tap at 0.6; afplay's `-v` is the same
/// linear gain, 1 being the file as recorded.
const VOLUME: &str = "0.6";
/// The tap lasts under half a second. A player alive this long is stuck, and is
/// ended so the next note can still be heard.
const PLAY_LIMIT: Duration = Duration::from_secs(10);
const REAP_POLL: Duration = Duration::from_millis(50);
const MAIN: &str = "main";

/// What one ask came to. The page stamps the word on its witness.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Played,
    Busy,
    NoPlayer,
    Failed,
}

impl Outcome {
    pub fn word(self) -> &'static str {
        match self {
            Outcome::Played => "played",
            Outcome::Busy => "busy",
            Outcome::NoPlayer => "no-player",
            Outcome::Failed => "failed",
        }
    }
}

/// A started player, as the reaper sees it: one call that returns when the
/// player has ended and been reaped.
pub type Waiter = Box<dyn FnOnce() + Send + 'static>;

/// The tap's whole state. One per process in the app (see `tap`); the tests
/// make their own.
pub struct Tap {
    playing: Arc<AtomicBool>,
    said_no_player: AtomicBool,
    written: Mutex<[Option<PathBuf>; 4]>,
}

impl Default for Tap {
    fn default() -> Self {
        Self::new()
    }
}

impl Tap {
    pub fn new() -> Self {
        Self {
            playing: Arc::new(AtomicBool::new(false)),
            said_no_player: AtomicBool::new(false),
            written: Mutex::new([None, None, None, None]),
        }
    }

    /// Is a tap playing right now?
    #[cfg(test)]
    pub fn is_playing(&self) -> bool {
        self.playing.load(Ordering::SeqCst)
    }

    /// Play `sound` once with `player`, writing its wav into `dir` first if
    /// this process has not. `spawn` starts the player and never waits for it.
    /// Answers the outcome and the journal line to say, if any.
    pub fn play_with<S>(&self, sound: Sound, dir: &Path, player: &Path, spawn: S) -> (Outcome, Option<String>)
    where
        S: FnOnce(&Path, &Path) -> io::Result<Waiter>,
    {
        if !player.exists() {
            return self.no_player(player);
        }
        if self
            .playing
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return (Outcome::Busy, Some("inbox sound dropped: the last tap is still playing".to_string()));
        }
        // From here the flag is ours, and every path that does not hand it to a
        // reaper puts it back. A flag left set is silence for the rest of the run.
        let file = match self.ensure_file(sound, dir) {
            Ok(file) => file,
            Err(e) => {
                self.playing.store(false, Ordering::SeqCst);
                return (
                    Outcome::Failed,
                    Some(format!("inbox sound failed: could not write {} ({e})", dir.join(sound.file_name()).display())),
                );
            }
        };
        let waiter = match spawn(player, &file) {
            Ok(waiter) => waiter,
            Err(e) => {
                self.playing.store(false, Ordering::SeqCst);
                if e.kind() == io::ErrorKind::NotFound {
                    return self.no_player(player);
                }
                return (Outcome::Failed, Some(format!("inbox sound failed: {} did not start ({e})", player.display())));
            }
        };
        let flag = Arc::clone(&self.playing);
        let reaper = std::thread::Builder::new()
            .name("dmux-inbox-sound".to_string())
            .spawn(move || {
                waiter();
                flag.store(false, Ordering::SeqCst);
            });
        if let Err(e) = reaper {
            self.playing.store(false, Ordering::SeqCst);
            return (
                Outcome::Played,
                Some(format!("inbox sound played {} {}, with no thread to reap it ({e})", sound.name(), file.display())),
            );
        }
        (Outcome::Played, Some(format!("inbox sound played {} {}", sound.name(), file.display())))
    }

    /// No player on this Mac: say so the first time, then stay quiet.
    fn no_player(&self, player: &Path) -> (Outcome, Option<String>) {
        let first = !self.said_no_player.swap(true, Ordering::SeqCst);
        let line = first.then(|| format!("inbox sound off: {} is not on this Mac, so no tap plays", player.display()));
        (Outcome::NoPlayer, line)
    }

    /// The wav's path in `dir`, written once per process for each sound. Written
    /// again only if the file has gone since (macOS may empty a cache folder).
    fn ensure_file(&self, sound: Sound, dir: &Path) -> io::Result<PathBuf> {
        let mut written = self.written.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let slot = &mut written[sound as usize];
        if let Some(path) = slot.as_ref() {
            if path.is_file() {
                return Ok(path.clone());
            }
        }
        let path = write_sound(sound, dir)?;
        *slot = Some(path.clone());
        Ok(path)
    }
}

/// Put the compiled in wav at `dir/<its file name>`, unless the same bytes are
/// already there. Built beside the file and renamed over it, so a player never
/// reads half a file.
pub fn write_sound(sound: Sound, dir: &Path) -> io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let name = sound.file_name();
    let path = dir.join(name);
    if std::fs::read(&path).map(|bytes| bytes == sound.bytes()).unwrap_or(false) {
        return Ok(path);
    }
    let staged = dir.join(format!("{name}.{}.tmp", std::process::id()));
    if let Err(e) = std::fs::write(&staged, sound.bytes()).and_then(|()| std::fs::rename(&staged, &path)) {
        let _ = std::fs::remove_file(&staged);
        return Err(e);
    }
    Ok(path)
}

/// Start `player` on `file` and hand back its reaper. Never waits.
pub fn spawn_player(player: &Path, file: &Path) -> io::Result<Waiter> {
    let child = Command::new(player)
        .arg("-v")
        .arg(VOLUME)
        .arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(Box::new(move || reap(child, PLAY_LIMIT)))
}

/// Wait for `child` to end, ending it at `limit`, and always reap it.
fn reap(mut child: Child, limit: Duration) {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(REAP_POLL),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
        }
    }
}

fn say(line: &str) {
    eprintln!("dmux-sound: {line}");
    let _ = Command::new("/usr/bin/logger")
        .arg("-t")
        .arg("dmux-sound")
        .arg(line)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

fn tap() -> &'static Tap {
    static TAP: OnceLock<Tap> = OnceLock::new();
    TAP.get_or_init(Tap::new)
}

#[tauri::command]
pub async fn inbox_sound_play<R: Runtime>(app: AppHandle<R>, webview: Webview<R>, sound: Option<String>) -> String {
    if webview.label() != MAIN {
        return "refused".to_string();
    }
    let dir = match app.path().app_cache_dir() {
        Ok(dir) => dir,
        Err(e) => {
            say(&format!("inbox sound failed: no cache folder ({e})"));
            return Outcome::Failed.word().to_string();
        }
    };
    let (outcome, line) = tap().play_with(Sound::named(sound.as_deref()), &dir, Path::new(AFPLAY), spawn_player);
    if let Some(line) = line {
        say(&line);
    }
    outcome.word().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    /// SHA-256 (FIPS 180-4), for the one pin below, so the test adds no crate
    /// to the build. Checked against the standard "abc" answer before use.
    fn sha256(data: &[u8]) -> String {
        const K: [u32; 64] = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];
        let mut h: [u32; 8] = [
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
        ];
        let mut message = data.to_vec();
        message.push(0x80);
        while message.len() % 64 != 56 {
            message.push(0);
        }
        message.extend_from_slice(&((data.len() as u64) * 8).to_be_bytes());
        for block in message.chunks(64) {
            let mut w = [0u32; 64];
            for (i, word) in block.chunks(4).enumerate() {
                w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
            }
            for i in 16..64 {
                let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
                let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
                w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
            }
            let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
            for i in 0..64 {
                let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
                let ch = (e & f) ^ (!e & g);
                let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
                let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
                let maj = (a & b) ^ (a & c) ^ (b & c);
                let t2 = s0.wrapping_add(maj);
                hh = g;
                g = f;
                f = e;
                e = d.wrapping_add(t1);
                d = c;
                c = b;
                b = a;
                a = t1.wrapping_add(t2);
            }
            for (slot, value) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
                *slot = slot.wrapping_add(value);
            }
        }
        h.iter().map(|word| format!("{word:08x}")).collect()
    }

    /// A folder of the test's own under the system temporary folder.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dmux-inboxsound-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("scratch folder");
        dir
    }

    /// A path that exists, standing in for afplay; the fake spawns never run it.
    fn present_player(dir: &Path) -> PathBuf {
        let player = dir.join("player");
        std::fs::write(&player, b"").expect("stand in player");
        player
    }

    fn wait_until_quiet(tap: &Tap) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while tap.is_playing() {
            assert!(Instant::now() < deadline, "the reaper never cleared the playing flag");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn inboxsound_bundles_the_exact_tap_operator_picked() {
        assert_eq!(
            sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "the test's own sha256 is wrong"
        );
        assert_eq!(CLAY_TAP.len(), 38852);
        assert_eq!(sha256(CLAY_TAP), "28994a746e4b672b1dcbbe66bb9ebec7f0f8c2230b16e17808356b27149229c6");
        assert_eq!(&CLAY_TAP[0..4], b"RIFF");
        assert_eq!(&CLAY_TAP[8..12], b"WAVE");
    }

    #[test]
    fn inboxsound_bundles_the_four_approved_sounds_by_their_digests() {
        let expected = [
            (Sound::Clay, "clay", "28994a746e4b672b1dcbbe66bb9ebec7f0f8c2230b16e17808356b27149229c6"),
            (Sound::Wood, "wood", "fb6d475eaef8cc3b3cf39e925f81f4182592aae5b351dcd68ff8e6c23c54c6f1"),
            (Sound::Glass, "glass", "a0ab389b28d14a3735808a9308dadfaf1b5311d4ce00b416314b4542dd52d610"),
            (Sound::Felt, "felt", "279fc7b213138de6497ba0927c261600ba0e5e35d48b0b57799177d8c27c8994"),
        ];
        for (sound, name, digest) in expected {
            assert_eq!(Sound::named(Some(name)), sound);
            assert_eq!(sound.name(), name);
            assert_eq!(sha256(sound.bytes()), digest, "{name} is not the file Operator judged");
            assert_eq!(&sound.bytes()[0..4], b"RIFF");
            assert_eq!(&sound.bytes()[8..12], b"WAVE");
        }
        assert_eq!(Sound::Clay.bytes(), CLAY_TAP);
    }

    #[test]
    fn inboxsound_a_missing_or_unknown_name_is_clay() {
        assert_eq!(Sound::named(None), Sound::Clay);
        for bad in ["", "crystal", "Glass", "WOOD", "clay ", "../clay"] {
            assert_eq!(Sound::named(Some(bad)), Sound::Clay, "{bad:?} must play today's tap");
        }
    }

    #[test]
    fn inboxsound_each_sound_is_written_under_its_own_name_when_first_needed() {
        let dir = scratch("four");
        let player = present_player(&dir);
        let tap = Tap::new();
        for sound in [Sound::Wood, Sound::Glass, Sound::Felt, Sound::Clay, Sound::Wood] {
            let seen = Arc::new(Mutex::new(None::<PathBuf>));
            let kept = Arc::clone(&seen);
            let (outcome, line) = tap.play_with(sound, &dir, &player, move |_, file| {
                *kept.lock().unwrap() = Some(file.to_path_buf());
                Ok(Box::new(|| ()) as Waiter)
            });
            assert_eq!(outcome, Outcome::Played);
            assert!(line.unwrap().starts_with(&format!("inbox sound played {} ", sound.name())));
            wait_until_quiet(&tap);
            let file = seen.lock().unwrap().clone().expect("the player was handed a file");
            assert_eq!(file, dir.join(sound.file_name()));
            assert_eq!(std::fs::read(&file).unwrap(), sound.bytes());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inboxsound_drops_a_second_call_while_one_plays() {
        let dir = scratch("busy");
        let player = present_player(&dir);
        let tap = Tap::new();
        let (release, held) = mpsc::channel::<()>();
        let spawns = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let counted = Arc::clone(&spawns);
        let (first, line) = tap.play_with(Sound::Clay, &dir, &player, move |_, _| {
            counted.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(move || {
                let _ = held.recv();
            }) as Waiter)
        });
        assert_eq!(first, Outcome::Played);
        assert!(line.unwrap().starts_with("inbox sound played clay "));
        assert!(tap.is_playing());

        let counted = Arc::clone(&spawns);
        let (second, line) = tap.play_with(Sound::Clay, &dir, &player, move |_, _| {
            counted.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(|| ()) as Waiter)
        });
        assert_eq!(second, Outcome::Busy);
        assert!(line.unwrap().contains("still playing"));
        assert_eq!(spawns.load(Ordering::SeqCst), 1, "a dropped call must not start a player");

        release.send(()).expect("the first player is waiting");
        wait_until_quiet(&tap);
        let counted = Arc::clone(&spawns);
        let (third, _) = tap.play_with(Sound::Clay, &dir, &player, move |_, _| {
            counted.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(|| ()) as Waiter)
        });
        assert_eq!(third, Outcome::Played, "the next note after the tap ends plays again");
        assert_eq!(spawns.load(Ordering::SeqCst), 2);
        wait_until_quiet(&tap);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inboxsound_writes_the_tap_once_and_hands_the_player_that_file() {
        let dir = scratch("file");
        let player = present_player(&dir);
        let tap = Tap::new();
        let seen = Arc::new(Mutex::new(Vec::<PathBuf>::new()));
        for _ in 0..2 {
            let seen = Arc::clone(&seen);
            let (outcome, _) = tap.play_with(Sound::Clay, &dir, &player, move |_, file| {
                seen.lock().unwrap().push(file.to_path_buf());
                Ok(Box::new(|| ()) as Waiter)
            });
            assert_eq!(outcome, Outcome::Played);
            wait_until_quiet(&tap);
        }
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen, vec![dir.join(CLAY_TAP_FILE), dir.join(CLAY_TAP_FILE)]);
        assert!(!dir.join("wood-note.wav").exists(), "a sound not asked for is not written");
        assert_eq!(std::fs::read(dir.join(CLAY_TAP_FILE)).unwrap(), CLAY_TAP);
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "a staged copy was left behind: {leftovers:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inboxsound_with_no_player_plays_nothing_and_says_so_once() {
        let dir = scratch("absent");
        let tap = Tap::new();
        let missing = dir.join("no-such-player");
        let mut spawned = false;
        let (first, line) = tap.play_with(Sound::Clay, &dir, &missing, |_, _| {
            spawned = true;
            Ok(Box::new(|| ()) as Waiter)
        });
        assert_eq!(first, Outcome::NoPlayer);
        assert!(line.unwrap().contains("is not on this Mac"));
        let (second, line) = tap.play_with(Sound::Clay, &dir, &missing, |_, _| Ok(Box::new(|| ()) as Waiter));
        assert_eq!(second, Outcome::NoPlayer);
        assert_eq!(line, None, "the journal hears about a missing player once");
        assert!(!spawned);
        assert!(!tap.is_playing());
        assert!(!dir.join(CLAY_TAP_FILE).exists(), "no player, so no file is written");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inboxsound_a_player_that_fails_to_start_leaves_the_next_note_free_to_play() {
        let dir = scratch("refused");
        let player = present_player(&dir);
        let tap = Tap::new();
        let (first, line) = tap.play_with(Sound::Clay, &dir, &player, |_, _| {
            Err(io::Error::new(io::ErrorKind::PermissionDenied, "not allowed"))
        });
        assert_eq!(first, Outcome::Failed);
        assert!(line.unwrap().contains("did not start"));
        assert!(!tap.is_playing(), "a failed start must give the flag back");
        let (second, _) = tap.play_with(Sound::Clay, &dir, &player, |_, _| Ok(Box::new(|| ()) as Waiter));
        assert_eq!(second, Outcome::Played);
        wait_until_quiet(&tap);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inboxsound_the_real_spawn_returns_at_once_and_its_reaper_waits_for_the_player() {
        // A two second shell script stands in for afplay and ignores the three
        // arguments afplay would get. The spawn must answer long before it ends,
        // and the reaper must clear the flag once it has.
        let dir = scratch("real");
        let tap = Tap::new();
        let script = dir.join("slow-player");
        std::fs::write(&script, b"#!/bin/sh\nsleep 2\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let started = Instant::now();
        let (outcome, _) = tap.play_with(Sound::Clay, &dir, &script, spawn_player);
        assert_eq!(outcome, Outcome::Played);
        assert!(started.elapsed() < Duration::from_millis(1500), "the spawn waited for the player");
        assert!(tap.is_playing());
        let (dropped, _) = tap.play_with(Sound::Clay, &dir, &script, spawn_player);
        assert_eq!(dropped, Outcome::Busy);
        wait_until_quiet(&tap);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
