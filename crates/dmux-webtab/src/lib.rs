use std::path::{Path, PathBuf};

pub mod media;
pub mod permissions;
pub mod reach;
pub use media::MediaHolds;
pub use reach::{probe as reach_probe, Reach, ReachKind};

pub const DATA_STORE: [u8; 16] = *b"dmux-user-web-01";

pub const GENERAL_PROJECT: &str = "general";

pub const PROJECT_STORES_PROVED: bool = true;

/// Keep native popup windows disabled until their controller can be exercised in a release build on
/// macOS.
pub const POPUPS_PROVED: bool = false;

/// The longest project id a store is made for. Ids are made from a name by
/// `projectIdFor` in `src/lib/mapping.ts` (lower case letters and digits only),
/// and a hand written one may add a dash or an underscore; none is near this.
const PROJECT_ID_MAX: usize = 64;

/// What every project's store identifier starts with, so a byte dump of a store
/// folder says whose it is. It differs from [`DATA_STORE`] at the seventh byte
/// (`-` against `a`), so no hash can ever land on General's store.
const PROJECT_STORE_PREFIX: &[u8; 7] = b"dmux-p-";

/// Why a project id has no store of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreRefusal {
    /// The id is empty.
    Empty,
    /// The id is longer than any project's.
    TooLong,
    /// The id has a character a project id never has.
    BadCharacter,
}

/// The 64 bit FNV-1a hash of `bytes`, written out by hand: it is fixed by its
/// definition, so the same id makes the same store on every run, build and
/// machine. Rust's own `HashMap` hasher is seeded per process and would not.
fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

pub fn store_for(project: &str) -> Result<[u8; 16], StoreRefusal> {
    if project.is_empty() {
        return Err(StoreRefusal::Empty);
    }
    if project.len() > PROJECT_ID_MAX {
        return Err(StoreRefusal::TooLong);
    }
    let ok = project
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if !ok {
        return Err(StoreRefusal::BadCharacter);
    }
    let digits = format!("{:09x}", fnv1a(project.as_bytes()) & 0xf_ffff_ffff);
    let mut out = [0u8; 16];
    out[..7].copy_from_slice(PROJECT_STORE_PREFIX);
    out[7..].copy_from_slice(digits.as_bytes());
    Ok(out)
}

/// Why a project's tab opened in General's store instead of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SharedReason {

    Switch,
    /// This Mac is older than macOS 14, which cannot keep a store for each project.
    OldMac,
}

impl SharedReason {
    /// The word the front end reads.
    pub fn as_str(self) -> &'static str {
        match self {
            SharedReason::Switch => "switch",
            SharedReason::OldMac => "oldMac",
        }
    }
}

/// Which store a tab opens in, and whether that is the store it was asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoreChoice {
    /// The sixteen byte identifier to hand WebKit.
    pub store: [u8; 16],
    /// Set when the project asked for a store of its own and was given
    /// General's, with the reason, so the page can say so in one plain line.
    pub shared: Option<SharedReason>,
}

/// The store for a tab of project `project`. `None` (a tab opened from no lane,
/// a lane in no project, or a tab restored from before projects had stores) is
/// General and gets [`DATA_STORE`]; a project named `general` is a project and
/// gets its own. `proved` is [`PROJECT_STORES_PROVED`] and `per_project` is
/// whether this Mac can keep a store for each project; if either is false every
/// project gets General's store and `shared` says which reason it is (the
/// switch first). Never silent. An unreadable id is refused, never General's.
pub fn store_choice(
    project: Option<&str>,
    proved: bool,
    per_project: bool,
) -> Result<StoreChoice, StoreRefusal> {
    let Some(id) = project else {
        return Ok(StoreChoice { store: DATA_STORE, shared: None });
    };
    let own = store_for(id)?;
    if !proved {
        Ok(StoreChoice { store: DATA_STORE, shared: Some(SharedReason::Switch) })
    } else if !per_project {
        Ok(StoreChoice { store: DATA_STORE, shared: Some(SharedReason::OldMac) })
    } else {
        Ok(StoreChoice { store: own, shared: None })
    }
}

/// Every browser tab's native label starts with this, followed by the pane id.
pub const LABEL_PREFIX: &str = "webtab-";

/// The native label for the browser tab in pane `pane`, or `None` for a pane id
/// no label may carry. Pane ids are DMUX's own (`pane-12`), so anything else is
/// refused rather than escaped: a label is an identity, and two spellings of
/// one identity is how a command reaches the wrong view.
pub fn label_for(pane: &str) -> Option<String> {
    let ok = !pane.is_empty()
        && pane.len() <= 64
        && pane
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    ok.then(|| format!("{LABEL_PREFIX}{pane}"))
}

pub const TAB_SEPARATOR: char = ':';

/// The longest tab id a label may carry, in bytes. The front end's own ids are
/// short (`tab-3`); the bound only keeps a label an identity and not a payload.
const TAB_ID_MAX: usize = 32;

/// Is this a tab id a label may carry? Alphanumerics, `-` and `_` only, so a
/// `:` inside one can never be mistaken for the separator.
fn tab_id_ok(tab: &str) -> bool {
    !tab.is_empty()
        && tab.len() <= TAB_ID_MAX
        && tab
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The native label of tab `tab` in pane `pane`'s browser, or `None` when
/// [`label_for`] refuses the pane or the tab id is empty, over 32 bytes, or
/// holds any byte outside alphanumerics, `-` and `_` (a `:` included). Refused
/// rather than escaped, for the same reason as [`label_for`]: two spellings of
/// one identity is how a command reaches the wrong view.
pub fn tab_label_for(pane: &str, tab: &str) -> Option<String> {
    label_for(pane)?;
    tab_id_ok(tab).then(|| format!("{LABEL_PREFIX}{pane}{TAB_SEPARATOR}{tab}"))
}

/// The pane, and the tab id when the label carries one, of a browser tab's
/// native label. A legacy `webtab-<pane>` label answers `(pane, None)`; a
/// per-tab label answers `(pane, Some(tab))`. `None` for anything else: not a
/// tab label, a pane or tab id no label may carry, an empty part, or a second
/// separator. EVERY PLACE THAT NEEDS A PANE FROM A LABEL GOES THROUGH THIS, so
/// the two label shapes can never be read two ways.
pub fn pane_and_tab_of(label: &str) -> Option<(String, Option<String>)> {
    let rest = label.strip_prefix(LABEL_PREFIX)?;
    match rest.split_once(TAB_SEPARATOR) {
        None => label_for(rest).map(|_| (rest.to_string(), None)),
        Some((pane, tab)) => {
            (label_for(pane).is_some() && tab_id_ok(tab))
                .then(|| (pane.to_string(), Some(tab.to_string())))
        }
    }
}

/// Is this native label a browser tab's, in either shape?
pub fn is_tab_label(label: &str) -> bool {
    pane_and_tab_of(label).is_some()
}

/// Maximum number of browser views kept alive per browser.
pub const LIVE_VIEW_CAP: usize = 8;

/// WHICH TABS MUST SLEEP SO THAT AT MOST `cap` VIEWS STAY LIVE. `live` is every
/// live view as (tab id, last shown tick); `keep` is the tab being shown now
/// and is never slept, even when it is the oldest. The answer is the least
/// recently shown tab ids, oldest first, ties broken by id order so the same
/// input always gives the same answer. If `keep` is not among `live` it is
/// counted as one more live view (it is about to be made), so the cap holds
/// once it exists. A cap of 0 still keeps `keep`.
pub fn views_to_sleep(live: &[(String, u64)], cap: usize, keep: &str) -> Vec<String> {
    let keep_is_live = live.iter().any(|(id, _)| id == keep);
    let total = live.len() + usize::from(!keep_is_live);
    let excess = total.saturating_sub(cap.max(1));
    let mut others: Vec<&(String, u64)> = live.iter().filter(|(id, _)| id != keep).collect();
    others.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    others.into_iter().take(excess).map(|(id, _)| id.clone()).collect()
}

pub const WINDOW_PREFIX: &str = "webwin-";

/// The label of the window that may hold pane `pane`'s page, or `None` for a
/// pane [`label_for`] refuses: a pane with no tab label has no window either,
/// so the two names of one page are always spelled from the same checked id.
pub fn window_label_for(pane: &str) -> Option<String> {
    label_for(pane).map(|_| format!("{WINDOW_PREFIX}{pane}"))
}

/// Is this native label a page's own window? Only the prefix followed by a
/// pane id [`label_for`] accepts: a bare `webwin-`, or one followed by
/// anything a pane id cannot hold, is not one.
pub fn is_window_label(label: &str) -> bool {
    label
        .strip_prefix(WINDOW_PREFIX)
        .is_some_and(|pane| label_for(pane).is_some())
}

/// Check whether the calling webview may control this browser pane.
pub fn may_drive(caller: &str, pane: &str, away_in: Option<&str>) -> bool {
    if caller == "main" {
        return true;
    }
    let (Some(holder), Some(own)) = (away_in, window_label_for(pane)) else {
        return false;
    };
    caller == holder && holder == own
}

/// Only app-owned views can read local assets through the asset protocol.
pub fn reads_app_assets(label: &str) -> bool {
    label == "main" || label.starts_with("chat-")
}

/// The scheme of an address, lower cased, or `None` when it has none.
pub fn scheme_of(url: &str) -> Option<String> {
    let t = url.trim();
    let colon = t.find(':')?;
    let scheme = &t[..colon];
    let mut bytes = scheme.bytes();
    let first = bytes.next()?;
    if !first.is_ascii_alphabetic() {
        return None;
    }
    if !bytes.all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'-' || b == b'.') {
        return None;
    }
    Some(scheme.to_ascii_lowercase())
}

/// The origin of an http or https address (`https://host:port`), lower cased,
/// or `None` for any other address.
pub fn web_origin(url: &str) -> Option<String> {
    let t = url.trim();
    let scheme = scheme_of(t)?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let rest = t[scheme.len() + 1..].strip_prefix("//")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    // Credentials are not part of an origin.
    let host = authority.rsplit('@').next().unwrap_or(authority);
    if host.is_empty() {
        return None;
    }
    Some(format!("{scheme}://{}", host.to_ascii_lowercase()))
}

/// Schemes that are DMUX's own or the Mac's own files. Nothing a tab shows may
/// be one of these, in any frame.
const INTERNAL: [&str; 6] = ["tauri", "asset", "ipc", "file", "javascript", "x-apple.systempreferences"];

/// What a navigation inside a browser tab may do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Navigation {
    /// It loads in the tab.
    Load,
    /// It does not load; the address goes to DMUX's web link rule, which hands
    /// mail and phone links to the Mac and says why it refuses anything else.
    HandOn,
    /// It does not load and nothing is said: DMUX's own schemes, and its own
    /// page, never reach a tab.
    Refuse,
}

/// The navigation rule, for the tab's main frame and every frame inside it
/// alike (WebKit asks once per frame and the question is the same).
///
/// `app_origins` are DMUX's own page origins (`tauri://localhost`, and the dev
/// server's under `npm run app:dev`). A page that loads one of those into a
/// frame would be running DMUX's own interface, which Tauri treats as local and
/// gives DMUX's powers, so they are refused like the internal schemes.
pub fn navigation(url: &str, app_origins: &[&str]) -> Navigation {
    let t = url.trim();
    let Some(scheme) = scheme_of(t) else { return Navigation::Refuse };
    if INTERNAL.contains(&scheme.as_str()) {
        return Navigation::Refuse;
    }
    match scheme.as_str() {
        "http" | "https" => {
            let Some(origin) = web_origin(t) else { return Navigation::Refuse };
            if app_origins
                .iter()
                .any(|own| own.trim_end_matches('/').eq_ignore_ascii_case(&origin))
            {
                Navigation::Refuse
            } else {
                Navigation::Load
            }
        }
        // Frames a page builds for itself, and the files it hands itself to
        // download. Neither reaches anything outside the page.
        "about" | "data" | "blob" => Navigation::Load,
        _ => Navigation::HandOn,
    }
}

/// What a page's request for a new window becomes.
#[derive(Debug, Clone, PartialEq)]
pub enum NewWindow {
    /// Never a window: the address goes to DMUX's web link rule, which opens a
    /// DMUX tab for the web, Chrome for Google, and the Mac for mail and phone.
    HandOn(String),
    /// A SIMUX pop up window at this web address, `width` by `height` logical
    /// points, already sized by [`popup_size`]: it keeps its opener, so a sign
    /// in can post its result back. Only [`new_window_sized`] answers it.
    Popup { url: String, width: f64, height: f64 },

    Refuse,
}

/// The new window rule.
pub fn new_window(url: &str, app_origins: &[&str]) -> NewWindow {
    let t = url.trim();
    match navigation(t, app_origins) {
        Navigation::Load if web_origin(t).is_some() => NewWindow::HandOn(t.to_string()),
        Navigation::HandOn => NewWindow::HandOn(t.to_string()),
        _ => NewWindow::Refuse,
    }
}

pub const POPUP_PREFIX: &str = "webpop-";

/// The label of pane `pane`'s pop up number `n`, or `None` for a pane
/// [`label_for`] refuses, so a pop up is always spelled from a checked pane id.
pub fn popup_label_for(pane: &str, n: u64) -> Option<String> {
    label_for(pane).map(|_| format!("{POPUP_PREFIX}{pane}-{n}"))
}

/// Is this native label a pop up's?
pub fn is_popup_label(label: &str) -> bool {
    label.starts_with(POPUP_PREFIX)
}

/// Is this native label a web page's, a browser tab's or a pop up's, and so
/// never one of SIMUX's own pages? Asked wherever SIMUX looks for its own
/// pages among every webview (the menu, the quit's save, the idle install):
/// a web page never answers those, and must never be sent their events.
pub fn is_page_label(label: &str) -> bool {
    is_tab_label(label) || is_popup_label(label)
}

/// The smallest pop up, each way, in points: a sign in page needs this much.
pub const POPUP_MIN: f64 = 320.0;
/// The width a pop up gets when the page asked for none.
pub const POPUP_DEFAULT_WIDTH: f64 = 500.0;
/// The height a pop up gets when the page asked for none.
pub const POPUP_DEFAULT_HEIGHT: f64 = 640.0;

/// A size in logical points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Size {
    pub width: f64,
    pub height: f64,
}

/// One side of a pop up: what the page asked for when it is a number above
/// zero, else `default`; never under [`POPUP_MIN`], and never over `room`, the
/// screen's visible length that way. When the screen is smaller than the
/// minimum, the screen wins: a pop up is never larger than the screen it is
/// on. A `room` that is not a number above zero sets no upper limit.
fn popup_side(asked: Option<f64>, default: f64, room: f64) -> f64 {
    let wanted = asked.filter(|v| v.is_finite() && *v > 0.0).unwrap_or(default);
    let at_least = wanted.max(POPUP_MIN);
    let fitted = if room.is_finite() && room > 0.0 { at_least.min(room) } else { at_least };
    fitted.round()
}

/// The size a pop up opens at, for the size the page asked for and the
/// visible part (`screen`, the work area, read at run time) of the screen the
/// opener is on. See [`popup_side`]. Explicit `min` and `max`, never `clamp`,
/// which panics when the screen is smaller than the minimum.
pub fn popup_size(asked_width: Option<f64>, asked_height: Option<f64>, screen: Size) -> Size {
    Size {
        width: popup_side(asked_width, POPUP_DEFAULT_WIDTH, screen.width),
        height: popup_side(asked_height, POPUP_DEFAULT_HEIGHT, screen.height),
    }
}

/// One coordinate of a pop up's top left corner: centred on the window that
/// holds the opener (`holder_at`, `holder_len`), then moved just enough to lie
/// inside the screen's visible part (`screen_at`, `screen_len`). A window it
/// cannot read is the screen itself; a screen it cannot read moves nothing.
fn popup_at(len: f64, holder_at: f64, holder_len: f64, screen_at: f64, screen_len: f64) -> f64 {
    let screen_ok = screen_at.is_finite() && screen_len.is_finite() && screen_len > 0.0;
    let holder_ok = holder_at.is_finite() && holder_len.is_finite() && holder_len > 0.0;
    let (from, across) = match (holder_ok, screen_ok) {
        (true, _) => (holder_at, holder_len),
        (false, true) => (screen_at, screen_len),
        (false, false) => return 0.0,
    };
    let centred = from + (across - len) / 2.0;
    if !screen_ok {
        return centred.round();
    }
    // The far edge first, then the near one, so a pop up as large as the
    // screen sits at the screen's own corner.
    centred.min(screen_at + screen_len - len).max(screen_at).round()
}

/// Where a pop up of `size` opens: centred on `holder`, the window that holds
/// its opener (its outer frame, read at run time), and inside `screen`, the
/// visible part of the screen that window is on. Both are in logical points
/// in the Mac's global space, so `screen` may start left of or above zero on
/// a second display.
pub fn popup_place(size: Size, holder: Bounds, screen: Bounds) -> (f64, f64) {
    (
        popup_at(size.width, holder.x, holder.width, screen.x, screen.width),
        popup_at(size.height, holder.y, holder.height, screen.y, screen.height),
    )
}

/// The new window rule, for a request that says what size it wants.
///
/// - A request for a web address that [`navigation`] would load, carrying a
///   width or a height (`window.open` with features, what every sign in
///   button sends), opens as [`NewWindow::Popup`] at [`popup_size`] for the
///   screen it opens on. `screen` is `None` when SIMUX could not read that
///   screen, and then the request keeps today's rule: a tab.
/// - A request with no size (a link with `target="_blank"`) keeps the rule of
///   [`new_window`]: a SIMUX tab, or the Mac for mail and phone.
/// - A blank window the page means to write into itself (`about:blank`) and
///   everything of SIMUX's own stays refused, sized or not.
/// - `popups` is [`POPUPS_PROVED`]: while it is false no request is ever a
///   pop up, and a sized one answers as an unsized one does.
pub fn new_window_sized(
    url: &str,
    app_origins: &[&str],
    asked_width: Option<f64>,
    asked_height: Option<f64>,
    screen: Option<Size>,
    popups: bool,
) -> NewWindow {
    let answer = new_window(url, app_origins);
    let sized = asked_width.is_some() || asked_height.is_some();
    match (answer, screen) {
        (NewWindow::HandOn(to), Some(screen)) if popups && sized && web_origin(&to).is_some() => {
            let Size { width, height } = popup_size(asked_width, asked_height, screen);
            NewWindow::Popup { url: to, width, height }
        }
        (answer, _) => answer,
    }
}

/// Where a browser tab sits, in the main window's logical points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A pane's rectangle as the page measured it, or `None` when it cannot be a
/// place to put a view: not a number, or nothing left to show. A view is never
/// placed off the window's top or left edge.
pub fn bounds(x: f64, y: f64, width: f64, height: f64) -> Option<Bounds> {
    if ![x, y, width, height].iter().all(|v| v.is_finite()) {
        return None;
    }
    if width < 1.0 || height < 1.0 {
        return None;
    }
    Some(Bounds {
        x: x.max(0.0).round(),
        y: y.max(0.0).round(),
        width: width.round(),
        height: height.round(),
    })
}

pub fn download_name(suggested: &str) -> String {
    let base = suggested
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>();
    let trimmed = base.trim().trim_start_matches('.').trim();
    let mut name: String = trimmed.chars().take(180).collect();
    if name.is_empty() {
        name = "download".to_string();
    }
    name
}

pub fn download_target(dir: &Path, suggested: &str, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let name = download_name(suggested);
    let first = dir.join(&name);
    if !exists(&first) {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
        _ => (name.as_str(), ""),
    };
    for n in 2..1000 {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !exists(&candidate) {
            return candidate;
        }
    }
    dir.join(format!("{stem} (latest){ext}"))
}

/// The page's file name from its address, for a download that suggests none.
pub fn name_from_url(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or("");
    let last = path.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    download_name(last)
}

/// The largest file the save door writes: 50 MB, decoded.
pub const DATA_URL_MAX_BYTES: usize = 50 * 1024 * 1024;

/// A file a page carried in its own address (`data:` URL), decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataFile {
    /// The media type, lower case, with no parameters: `image/png`.
    pub media_type: String,
    pub bytes: Vec<u8>,
}

/// Decode a `data:` URL into its media type and bytes, base64 or percent
/// encoded. Refused, in one plain sentence, when it is not a data URL, is
/// malformed, is a web page (`text/html`, which opens as a page and is never
/// saved by this door), or decodes to more than [`DATA_URL_MAX_BYTES`].
pub fn parse_data_url(url: &str) -> Result<DataFile, String> {
    let malformed = || "That file's address could not be read.".to_string();
    let trimmed = url.trim();
    let head = trimmed.get(..5).ok_or_else(malformed)?;
    if !head.eq_ignore_ascii_case("data:") {
        return Err(malformed());
    }
    let rest = &trimmed[5..];
    let comma = rest.find(',').ok_or_else(malformed)?;
    let (meta, payload) = (&rest[..comma], &rest[comma + 1..]);
    let mut parts = meta.split(';');
    let media = parts.next().unwrap_or("").trim().to_ascii_lowercase();
    let base64 = parts.any(|p| p.trim().eq_ignore_ascii_case("base64"));
    let media_type = if media.is_empty() { "text/plain".to_string() } else { media };
    if !media_type.contains('/') {
        return Err(malformed());
    }
    if media_type == "text/html" {
        return Err("That is a web page, and it opens instead of saving.".to_string());
    }
    let too_big = || "That file is larger than the 50 MB SIMUX saves from a page.".to_string();
    let bytes = if base64 {
        if payload.len() / 4 * 3 > DATA_URL_MAX_BYTES + 3 {
            return Err(too_big());
        }
        decode_base64(payload).ok_or_else(malformed)?
    } else {
        if payload.len() > DATA_URL_MAX_BYTES {
            return Err(too_big());
        }
        decode_percent(payload).ok_or_else(malformed)?
    };
    if bytes.len() > DATA_URL_MAX_BYTES {
        return Err(too_big());
    }
    Ok(DataFile { media_type, bytes })
}

/// The file name a data file is saved under, from its media type alone.
pub fn name_for_media_type(media_type: &str) -> &'static str {
    match media_type.trim().to_ascii_lowercase().as_str() {
        "image/png" => "download.png",
        "image/jpeg" => "download.jpg",
        "image/svg+xml" => "download.svg",
        "application/pdf" => "download.pdf",
        _ => "download.bin",
    }
}

/// Standard base64, padding optional, ASCII white space skipped (a browser
/// may fold a long address). None for any other character.
fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3 + 3);
    let (mut acc, mut bits) = (0u32, 0u32);
    let mut padding = 0usize;
    for c in text.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => {
                padding += 1;
                continue;
            }
            b' ' | b'\t' | b'\r' | b'\n' => continue,
            _ => return None,
        };
        if padding > 0 {
            return None;
        }
        acc = (acc << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    if padding > 2 || bits >= 6 {
        return None;
    }
    Some(out)
}

/// Percent decoding of a data URL's payload. None for a `%` not followed by
/// two hex digits.
fn decode_percent(text: &str) -> Option<Vec<u8>> {
    let raw = text.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            let hi = (*raw.get(i + 1)? as char).to_digit(16)?;
            let lo = (*raw.get(i + 2)? as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            out.push(raw[i]);
            i += 1;
        }
    }
    Some(out)
}

/// An application keyboard shortcut handled by the focused browser page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageChord {
    /// Cmd+C: copy the page's own selection.
    Copy,
    /// Cmd+[: back one page.
    Back,
    /// Cmd+]: forward one page.
    Forward,

    Find,

    Zoom(ZoomStep),

    Print,
    /// A chord that walks DMUX's tabs or agents. While the page has the
    /// keyboard it is the Mac's standard editing command named here (an
    /// NSResponder action selector, colon included), sent to the page's first
    /// responder, so Cmd+ArrowLeft in a text field on the page goes to the
    /// start of the line exactly as it would in Safari.
    ///
    /// Outside a text field WebKit does nothing with these commands: Cmd+Up
    /// will not scroll a page to the top the way a keystroke would, because
    /// the command is not the keystroke. That is expected, not a bug.
    Command(&'static str),

    Tab(TabKey),
}

/// A browser tab keyboard action such as open, close or reopen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TabKey {
    /// Cmd+T: open a new tab.
    New,
    /// Cmd+W: close the current tab.
    Close,
    /// Cmd+Shift+T: bring back the tab closed last.
    Reopen,
    /// Cmd+R: reload the page of the current tab.
    Reload,
    /// Cmd+1 to Cmd+8: show that tab; Cmd+9 (9) is the LAST tab, as in Safari
    /// and Chrome. Holds 1 to 9.
    Pick(u8),
    /// Ctrl+Tab: show the next tab.
    Next,
    /// Ctrl+Shift+Tab: show the previous tab.
    Prev,
}

/// The menu ids whose chords belong to a page that has the keyboard, and what
/// each becomes there. The ids are `src-tauri/src/menu.rs`'s; a test there
/// fails if one of these stops naming an item on the menu, or if an item's
/// chord stops matching what it means here.
pub const PAGE_CHORDS: [(&str, PageChord); 27] = [
    ("copy", PageChord::Copy),

    ("find", PageChord::Find),

    ("prev-agent", PageChord::Back),
    ("next-agent", PageChord::Forward),

    ("prev-project-agent", PageChord::Command("moveToBeginningOfDocument:")),
    ("next-project-agent", PageChord::Command("moveToEndOfDocument:")),

    ("stage-bigger", PageChord::Command("moveToBeginningOfDocumentAndModifySelection:")),
    ("stage-smaller", PageChord::Command("moveToEndOfDocumentAndModifySelection:")),

    ("scale-up", PageChord::Zoom(ZoomStep::In)),
    ("scale-down", PageChord::Zoom(ZoomStep::Out)),
    ("scale-reset", PageChord::Zoom(ZoomStep::Reset)),

    ("print", PageChord::Print),

    ("new-terminal", PageChord::Tab(TabKey::New)),
    // Cmd+W: SIMUX closes the focused window as the Mac's Close Window did, a
    // browser closes its current tab.
    ("close", PageChord::Tab(TabKey::Close)),
    // Cmd+Shift+T: SIMUX has no meaning for it (its item does nothing), a
    // browser brings back the tab it closed last.
    ("reopen-tab", PageChord::Tab(TabKey::Reopen)),
    // Cmd+R: SIMUX has no meaning for it (its item does nothing), a browser
    // reloads its page.
    ("reload-page", PageChord::Tab(TabKey::Reload)),
    ("tab-1", PageChord::Tab(TabKey::Pick(1))),
    ("tab-2", PageChord::Tab(TabKey::Pick(2))),
    ("tab-3", PageChord::Tab(TabKey::Pick(3))),
    ("tab-4", PageChord::Tab(TabKey::Pick(4))),
    ("tab-5", PageChord::Tab(TabKey::Pick(5))),
    ("tab-6", PageChord::Tab(TabKey::Pick(6))),
    ("tab-7", PageChord::Tab(TabKey::Pick(7))),
    ("tab-8", PageChord::Tab(TabKey::Pick(8))),
    // Cmd+9 is the LAST tab, as in Safari and Chrome.
    ("tab-9", PageChord::Tab(TabKey::Pick(9))),
    // Ctrl+Tab and Ctrl+Shift+Tab: SIMUX has no meaning for them (their items
    // do nothing), a browser shows its next and previous tab.
    ("next-tab", PageChord::Tab(TabKey::Next)),
    ("prev-tab", PageChord::Tab(TabKey::Prev)),
];

/// What the menu item `menu_id` means to a page that has the keyboard, or
/// `None` when it means the same to DMUX wherever the keyboard is.
pub fn page_chord(menu_id: &str) -> Option<PageChord> {
    PAGE_CHORDS.iter().find(|(id, _)| *id == menu_id).map(|(_, chord)| *chord)
}

/// What SIMUX's page is told when Cmd+F was pressed with a browser's page
/// holding the keyboard: this, then the browser's pane name (its view name),
/// as the menu event's payload. Never a menu item's id: no id holds a colon.
/// `src/lib/menu.ts` holds the same string.
pub const PAGE_FIND_PREFIX: &str = "page-find:";

/// The menu event payload that opens the find row of pane `pane`'s browser, or
/// `None` for a pane [`label_for`] refuses.
pub fn page_find_payload(pane: &str) -> Option<String> {
    label_for(pane).map(|_| format!("{PAGE_FIND_PREFIX}{pane}"))
}

/// What SIMUX's page is told when a tab chord was pressed with a browser's page
/// holding the keyboard: this, then the act's word, a colon, then the browser's
/// pane name (its view name), as the menu event's payload, for example
/// `page-tab:next:browser-p1`. The front end splits at the first two colons
/// only. `src/lib/menu.ts` holds the same string.
pub const PAGE_TAB_PREFIX: &str = "page-tab:";

/// The menu event payload that asks pane `pane`'s browser for tab act `key`, or
/// `None` for a pane [`label_for`] refuses, or for a `Pick` outside 1 to 9.
/// `Pick(9)` is the last tab.
pub fn page_tab_payload(pane: &str, key: TabKey) -> Option<String> {
    label_for(pane)?;
    let word = match key {
        TabKey::New => "new".to_string(),
        TabKey::Close => "close".to_string(),
        TabKey::Reopen => "reopen".to_string(),
        TabKey::Reload => "reload".to_string(),
        TabKey::Pick(n @ 1..=9) => format!("pick-{n}"),
        TabKey::Pick(_) => return None,
        TabKey::Next => "next".to_string(),
        TabKey::Prev => "prev".to_string(),
    };
    Some(format!("{PAGE_TAB_PREFIX}{word}:{pane}"))
}

/// Resolve the close action for the focused window.
pub fn window_close_payload(window: &str, pane_in_window: Option<&str>) -> Option<String> {
    let pane = pane_in_window?;
    if window_label_for(pane).as_deref() != Some(window) {
        return None;
    }
    page_tab_payload(pane, TabKey::Close)
}

/// The longest text a find asks WebKit for, in characters. Longer text is cut
/// to this, never refused: nobody types more into a find field.
pub const FIND_TEXT_MAX: usize = 500;

/// The text a find asks WebKit for: `typed` cut to [`FIND_TEXT_MAX`]
/// characters, or `None` when nothing is left to find (empty or blank), so no
/// find is asked for at all.
pub fn find_text(typed: &str) -> Option<String> {
    if typed.trim().is_empty() {
        return None;
    }
    Some(typed.chars().take(FIND_TEXT_MAX).collect())
}

/// One press of a page zoom chord.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZoomStep {
    /// Cmd+=: one step bigger.
    In,
    /// Cmd+-: one step smaller.
    Out,
    /// Cmd+0: the page's own size.
    Reset,
}

/// A page at its own size, in percent of WebKit's `pageZoom`.
pub const ZOOM_DEFAULT_PERCENT: u32 = 100;
/// The smallest a page zooms to, in percent.
pub const ZOOM_MIN_PERCENT: u32 = 50;
/// The largest a page zooms to, in percent.
pub const ZOOM_MAX_PERCENT: u32 = 300;
/// One zoom step, in percent.
pub const ZOOM_STEP_PERCENT: u32 = 10;

/// WebKit's `pageZoom` as a whole percent on the step grid, within the
/// limits: 1.0 is 100. A value off the grid (another app's zoom, a float
/// that came back as 1.0999) goes to the nearest step; a value that is not a
/// number, or not above zero, is the page's own size.
pub fn zoom_percent(page_zoom: f64) -> u32 {
    if !page_zoom.is_finite() || page_zoom <= 0.0 {
        return ZOOM_DEFAULT_PERCENT;
    }
    let step = f64::from(ZOOM_STEP_PERCENT);
    let snapped = (page_zoom * 100.0 / step).round() * step;
    (snapped as u32).clamp(ZOOM_MIN_PERCENT, ZOOM_MAX_PERCENT)
}

/// The zoom after one press of `step` on a page at `current` percent: one
/// step up or down, held at the limits, or the page's own size.
pub fn zoom_after(current: u32, step: ZoomStep) -> u32 {
    let at = zoom_percent(f64::from(current) / 100.0);
    match step {
        ZoomStep::In => (at + ZOOM_STEP_PERCENT).min(ZOOM_MAX_PERCENT),
        ZoomStep::Out => at.saturating_sub(ZOOM_STEP_PERCENT).max(ZOOM_MIN_PERCENT),
        ZoomStep::Reset => ZOOM_DEFAULT_PERCENT,
    }
}

/// WebKit's `pageZoom` for `percent`.
pub fn page_zoom_of(percent: u32) -> f64 {
    f64::from(percent.clamp(ZOOM_MIN_PERCENT, ZOOM_MAX_PERCENT)) / 100.0
}

/// The site a page's zoom is remembered for: the host of an http or https
/// address, port included, lower cased, whatever its scheme or path, so every
/// page of a site shares one zoom. `None` for any other address, which keeps
/// no zoom.
pub fn zoom_site(url: &str) -> Option<String> {
    web_origin(url).and_then(|origin| origin.split_once("://").map(|(_, host)| host.to_string()))
}

/// Keep per-site zoom settings in memory for this run.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ZoomMemory {
    sites: Vec<(String, u32)>,
}

impl ZoomMemory {
    /// Nothing remembered.
    pub const fn new() -> Self {
        Self { sites: Vec::new() }
    }

    /// The zoom `site` was left at, or the page's own size.
    pub fn zoom_of(&self, site: &str) -> u32 {
        self.sites.iter().find(|(s, _)| s == site).map_or(ZOOM_DEFAULT_PERCENT, |(_, z)| *z)
    }

    /// Remember `percent` for `site`; the page's own size forgets the site.
    pub fn remember(&mut self, site: &str, percent: u32) {
        let percent = percent.clamp(ZOOM_MIN_PERCENT, ZOOM_MAX_PERCENT);
        self.sites.retain(|(s, _)| s != site);
        if percent != ZOOM_DEFAULT_PERCENT {
            self.sites.push((site.to_string(), percent));
        }
    }
}

static ZOOMS: std::sync::Mutex<ZoomMemory> = std::sync::Mutex::new(ZoomMemory::new());

/// This run's zoom memory, shared by every tab and pop up. Held only for a read
/// or a write, never across a WebKit call that could call back in.
pub fn zoom_memory() -> std::sync::MutexGuard<'static, ZoomMemory> {
    ZOOMS.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What one press of a DMUX menu item does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyAction {
    /// What DMUX has always done: the item's id goes to DMUX's page.
    Dmux,
    /// The page that has the keyboard copies its own selection.
    PageCopy,
    /// The page that has the keyboard goes back one page.
    PageBack,
    /// The page that has the keyboard goes forward one page.
    PageForward,
    /// SIMUX's page bar opens its find row for the browser whose page has the
    /// keyboard. Told to DMUX's page once the closure has returned, as an emit
    /// must be.
    PageFind,
    /// The page that has the keyboard zooms one step, in its own tab's closure
    /// once the focused page's closure has returned, as Back and Forward do.
    PageZoom(ZoomStep),
    /// The page that has the keyboard opens the Mac's print sheet over its
    /// window, in its own tab's closure once the focused page's closure has
    /// returned, as Back and Forward do.
    PagePrint,
    /// The standard editing command named here (an NSResponder action
    /// selector) goes to the first responder of the page that has the
    /// keyboard, and DMUX does nothing.
    PageCommand(&'static str),

    PageTab(TabKey),
    /// Nothing happens, anywhere: a chord pressed in a focused pop up whose
    /// page cannot use it (see [`popup_key_action`]).
    Nothing,
}

/// The decision for one press of menu item `menu_id`.
///
/// `page_has_keyboard` says whether the focused window's first responder is a
/// view inside a browser tab that is showing: inside a WKWebView that is not
/// hidden and is not DMUX's own page. Only then does the item's [`page_chord`]
/// decide, and an item with none is DMUX's as always. When the first responder
/// is DMUX's own page (which is also where a detached chat window's text and
/// every DMUX dialog's fields live), the window itself, nothing, or a hidden
/// tab, the answer is [`KeyAction::Dmux`], so Copy there copies exactly as it
/// did before browser tabs existed.
pub fn key_action(menu_id: &str, page_has_keyboard: bool) -> KeyAction {
    if !page_has_keyboard {
        return KeyAction::Dmux;
    }
    match page_chord(menu_id) {
        None => KeyAction::Dmux,
        Some(PageChord::Copy) => KeyAction::PageCopy,
        Some(PageChord::Back) => KeyAction::PageBack,
        Some(PageChord::Forward) => KeyAction::PageForward,
        Some(PageChord::Find) => KeyAction::PageFind,
        Some(PageChord::Zoom(step)) => KeyAction::PageZoom(step),
        Some(PageChord::Print) => KeyAction::PagePrint,
        Some(PageChord::Command(selector)) => KeyAction::PageCommand(selector),
        Some(PageChord::Tab(key)) => KeyAction::PageTab(key),
    }
}

impl KeyAction {
    /// True for the acts done inside the focused page's `with_webview` closure,
    /// which need WebKit's own view and touch no tauri dispatcher: Copy and the
    /// editing commands, and [`KeyAction::Nothing`], which has nothing to do
    /// after it. Every other act goes through a dispatcher (an emit to DMUX's
    /// page, a tab's own `with_webview`) and must wait until the closure has
    /// returned; see [`ChordHandoff`].
    pub fn acts_in_closure(self) -> bool {
        matches!(self, KeyAction::PageCopy | KeyAction::PageCommand(_) | KeyAction::Nothing)
    }
}

/// Map a popup shortcut to its browser action.
pub fn popup_key_action(menu_id: &str, page_has_keyboard: bool) -> KeyAction {
    if page_chord(menu_id).is_none() {
        return KeyAction::Dmux;
    }
    if !page_has_keyboard {
        return KeyAction::Nothing;
    }
    match key_action(menu_id, true) {
        KeyAction::PageFind => KeyAction::Nothing,
        // A pop up has no tabs, so every tab chord is nothing there. Cmd+W is
        // the one that does something in a pop up, and menu.rs closes the pop
        // up before this runs.
        KeyAction::PageTab(_) => KeyAction::Nothing,
        other => other,
    }
}

/// The decision needs the first responder, so it is made inside the focused page's `with_webview`
/// closure.
#[derive(Debug, Default)]
pub struct ChordHandoff(std::sync::Mutex<Handoff>);

#[derive(Debug, Default)]
enum Handoff {
    #[default]
    Waiting,
    Decided(KeyAction),
    CallerGone,
}

impl ChordHandoff {
    /// The closure's half, with its decision. True when the caller has already
    /// left, so the closure must act on `action` itself.
    pub fn decide(&self, action: KeyAction) -> bool {
        let mut state = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if matches!(*state, Handoff::CallerGone) {
            return true;
        }
        *state = Handoff::Decided(action);
        false
    }

    /// The caller's half, once `with_webview` has returned: the decision to act
    /// on when the closure has already run, or `None` when it has not (it will
    /// act itself).
    pub fn collect(&self) -> Option<KeyAction> {
        let mut state = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match std::mem::replace(&mut *state, Handoff::CallerGone) {
            Handoff::Decided(action) => Some(action),
            Handoff::Waiting | Handoff::CallerGone => None,
        }
    }
}

/// The WebKit calls tauri does not wrap. Each takes the view tauri hands out
/// through `with_webview` (`PlatformWebview::inner`, a `WKWebView *`) and runs
/// on the main thread, where tauri calls that closure.
#[cfg(target_os = "macos")]
pub mod mac {
    use std::ffi::{c_void, CString};

    use std::cell::Cell;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageCompressionFactor, NSPrintInfo, NSResponder, NSView,
    };
    use objc2_foundation::{NSDictionary, NSError, NSNumber, NSOperatingSystemVersion, NSProcessInfo, NSString};
    use objc2_web_kit::{
        WKFindConfiguration, WKFindResult, WKSnapshotConfiguration, WKUserContentController, WKWebView,
        WKWebViewConfiguration,
    };

    /// How many pixels the still picture has for each point of the page's width.
    /// One keeps the picture small and quick (a page of 1422 points is 1422
    /// pixels wide); the picture only stands in for the page during a flip of a
    /// few hundred milliseconds, so it need not be sharp.
    pub const STILL_SCALE: f64 = 1.0;

    /// The JPEG quality of the still picture, 0.0 to 1.0.
    pub const STILL_QUALITY: f64 = 0.7;

    /// Give back the three retains tauri's `with_webview` took for this call.
    ///
    /// tauri-runtime-wry 2.11.4 builds the `PlatformWebview` it hands to the
    /// closure from three `Retained::into_raw` pointers (the WKWebView, its
    /// user content controller and its NSWindow) and the struct has no `Drop`,
    /// so every `with_webview` call leaves one retain on each, and a closed
    /// browser tab is never freed. Call this once, as the closure's last
    /// statement, with `platform.inner()`, `platform.controller()` and
    /// `platform.ns_window()`. A null pointer is skipped.
    ///
    /// # Safety
    /// Each pointer must be the one tauri handed to THIS closure call, not used
    /// again after this returns, and released exactly once; call it on the main
    /// thread, where tauri runs the closure.
    pub unsafe fn release_platform(view: *mut c_void, manager: *mut c_void, window: *mut c_void) {
        for raw in [view, manager, window] {
            if raw.is_null() {
                continue;
            }
            // SAFETY: the caller hands over the +1 tauri took with
            // `Retained::into_raw`; taking it back and dropping it releases
            // exactly that one retain.
            drop(Retained::<AnyObject>::from_raw(raw.cast::<AnyObject>()));
        }
    }

    /// Can this Mac keep a WebKit data store for each project?
    ///
    /// WebKit names a store by identifier from macOS 14 (Sonoma); on an older
    /// Mac tauri cannot honour `data_store_identifier` and every tab shares the
    /// default store. The shell then opens every project in General's store and
    /// says so (`shared_store`), never in silence. Asked of the system's own
    /// process info, so it is the running system's answer and not a guess from
    /// the build.
    pub fn per_project_stores() -> bool {
        let at_least_14 = NSOperatingSystemVersion { majorVersion: 14, minorVersion: 0, patchVersion: 0 };
        NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(at_least_14)
    }

    /// # Safety
    /// `view` must be the live `WKWebView` tauri's `with_webview` handed over,
    /// and this must run on the main thread.
    unsafe fn web_view<'a>(view: *mut c_void) -> Option<&'a WKWebView> {
        (view as *const WKWebView).as_ref()
    }

    /// The pid of the WebContent process that draws this view, or 0 when WebKit
    /// does not say. Read-only: it is how the footprint meter finds the process
    /// whose memory it reports.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn web_process_id(view: *mut c_void) -> i32 {
        match web_view(view) {
            Some(wk) => {
                // A private selector: ask first, so a WebKit without it reads 0
                // instead of ending the app from the footprint thread.
                let has: bool = objc2::msg_send![wk, respondsToSelector: objc2::sel!(_webProcessIdentifier)];
                if !has {
                    return 0;
                }
                let pid: i32 = objc2::msg_send![wk, _webProcessIdentifier];
                pid
            }
            None => 0,
        }
    }

    /// Go back one page, when there is one. True when it went.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn go_back(view: *mut c_void) -> bool {
        match web_view(view) {
            Some(wk) if wk.canGoBack() => wk.goBack().is_some(),
            _ => false,
        }
    }

    /// Go forward one page, when there is one. True when it went.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn go_forward(view: *mut c_void) -> bool {
        match web_view(view) {
            Some(wk) if wk.canGoForward() => wk.goForward().is_some(),
            _ => false,
        }
    }

    /// Stop loading the page.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn stop(view: *mut c_void) {
        if let Some(wk) = web_view(view) {
            wk.stopLoading();
        }
    }

    /// Does the view answer `sel`? Asked before every media call below, so a
    /// WebKit that lacks one (an older macOS) skips it instead of ending the app.
    ///
    /// # Safety
    /// See [`web_view`].
    unsafe fn answers(wk: &WKWebView, sel: Sel) -> bool {
        objc2::msg_send![wk, respondsToSelector: sel]
    }

    /// Suspend media playback in the webview.
    ///
    /// # Safety
    /// See [`web_view`].
    #[allow(deprecated)]
    pub unsafe fn quiet(view: *mut c_void) -> bool {
        let Some(wk) = web_view(view) else { return false };
        let mut held = false;
        if answers(wk, objc2::sel!(pauseAllMediaPlaybackWithCompletionHandler:)) {
            wk.pauseAllMediaPlaybackWithCompletionHandler(None);
            held = true;
        } else if answers(wk, objc2::sel!(pauseAllMediaPlayback:)) {
            wk.pauseAllMediaPlayback(None);
            held = true;
        }
        if answers(wk, objc2::sel!(setAllMediaPlaybackSuspended:completionHandler:)) {
            wk.setAllMediaPlaybackSuspended_completionHandler(true, None);
            held = true;
        } else if answers(wk, objc2::sel!(suspendAllMediaPlayback:)) {
            wk.suspendAllMediaPlayback(None);
            held = true;
        } else if answers(wk, objc2::sel!(_suspendAllMediaPlayback)) {
            let () = objc2::msg_send![wk, _suspendAllMediaPlayback];
            held = true;
        }
        held
    }

    /// Resume suspended media playback in the webview.
    ///
    /// # Safety
    /// See [`web_view`].
    #[allow(deprecated)]
    pub unsafe fn wake(view: *mut c_void) {
        let Some(wk) = web_view(view) else { return };
        if answers(wk, objc2::sel!(setAllMediaPlaybackSuspended:completionHandler:)) {
            wk.setAllMediaPlaybackSuspended_completionHandler(false, None);
        } else if answers(wk, objc2::sel!(resumeAllMediaPlayback:)) {
            wk.resumeAllMediaPlayback(None);
        } else if answers(wk, objc2::sel!(_resumeAllMediaPlayback)) {
            let () = objc2::msg_send![wk, _resumeAllMediaPlayback];
        }
    }

    /// Adjust the native page zoom and return its percentage.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn zoom(view: *mut c_void, step: crate::ZoomStep) -> Option<u32> {
        let wk = web_view(view)?;
        if !answers(wk, objc2::sel!(pageZoom)) || !answers(wk, objc2::sel!(setPageZoom:)) {
            return None;
        }
        let next = crate::zoom_after(crate::zoom_percent(wk.pageZoom()), step);
        wk.setPageZoom(crate::page_zoom_of(next));
        let address = wk.URL().and_then(|url| url.absoluteString()).map(|s| s.to_string());
        if let Some(site) = address.as_deref().and_then(crate::zoom_site) {
            crate::zoom_memory().remember(&site, next);
        }
        Some(next)
    }

    /// The zoom is written only when it differs.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn apply_site_zoom(view: *mut c_void, url: &str) {
        let Some(wk) = web_view(view) else { return };
        if !answers(wk, objc2::sel!(pageZoom)) || !answers(wk, objc2::sel!(setPageZoom:)) {
            return;
        }
        let want = crate::zoom_site(url).map_or(crate::ZOOM_DEFAULT_PERCENT, |site| crate::zoom_memory().zoom_of(&site));
        if crate::zoom_percent(wk.pageZoom()) != want {
            wk.setPageZoom(crate::page_zoom_of(want));
        }
    }

    /// Print the page through the native WebKit print operation.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn print(view: *mut c_void) -> bool {
        let Some(wk) = web_view(view) else { return false };
        if !answers(wk, objc2::sel!(printOperationWithPrintInfo:)) {
            return false;
        }
        let Some(window) = wk.window() else { return false };
        let info = NSPrintInfo::sharedPrintInfo();
        let operation = wk.printOperationWithPrintInfo(&info);
        operation.setShowsPrintPanel(true);
        operation.setShowsProgressPanel(true);
        if let Some(printing) = operation.view() {
            printing.setFrame(wk.bounds());
        }
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            &window,
            None,
            None,
            std::ptr::null_mut(),
        );
        true
    }

    /// What the view can do and where it is: back, forward, loading, and the
    /// address it shows, which a single page app changes without a load.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn state(view: *mut c_void) -> (bool, bool, bool, Option<String>) {
        match web_view(view) {
            Some(wk) => (
                wk.canGoBack(),
                wk.canGoForward(),
                wk.isLoading(),
                wk.URL().and_then(|url| url.absoluteString()).map(|s| s.to_string()),
            ),
            None => (false, false, false, None),
        }
    }

    /// # Safety
    /// See [`web_view`].
    pub unsafe fn snapshot_jpeg(
        view: *mut c_void,
        done: impl FnOnce(Result<Vec<u8>, String>) + 'static,
    ) -> Result<(), String> {
        let wk = web_view(view).ok_or_else(|| "the tab has no view".to_string())?;
        if wk.isHiddenOrHasHiddenAncestor() {
            return Err("the tab is hidden".to_string());
        }
        if wk.isLoading() {
            return Err("the tab is still loading".to_string());
        }
        let width = wk.frame().size.width;
        if wk.frame().size.height < 1.0 || width < 1.0 {
            return Err("the tab has no size".to_string());
        }
        let mtm = objc2::MainThreadMarker::new().ok_or_else(|| "the picture is taken on the main thread".to_string())?;
        let config = WKSnapshotConfiguration::new(mtm);
        config.setSnapshotWidth(Some(&NSNumber::new_f64(width * STILL_SCALE)));
        // WebKit calls a block once, but the block type is `Fn`, so the one
        // callback waits in a cell and is taken on the first call.
        let done = Cell::new(Some(done));
        let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let Some(done) = done.take() else { return };
            // SAFETY: WebKit hands either a live image or a live error, each
            // possibly null, valid for the length of this call.
            let answer = match (image.as_ref(), error.as_ref()) {
                (Some(image), _) => jpeg_of(image),
                (None, Some(_)) => Err("WebKit could not take the picture".to_string()),
                (None, None) => Err("WebKit gave no picture".to_string()),
            };
            done(answer);
        });
        wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &block);
        Ok(())
    }

    /// The JPEG bytes of one image, at [`STILL_QUALITY`].
    fn jpeg_of(image: &NSImage) -> Result<Vec<u8>, String> {
        let tiff = image.TIFFRepresentation().ok_or_else(|| "the picture has no pixels".to_string())?;
        let bitmap =
            NSBitmapImageRep::imageRepWithData(&tiff).ok_or_else(|| "the picture would not read back".to_string())?;
        let quality = NSNumber::new_f64(STILL_QUALITY);
        // SAFETY: `NSImageCompressionFactor` is an NSString constant and its
        // value an NSNumber, which is the property list the call documents.
        let jpeg = unsafe {
            let properties =
                NSDictionary::<_, AnyObject>::from_slices(&[NSImageCompressionFactor], &[&*quality as &AnyObject]);
            bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &properties)
        };
        jpeg.map(|data| data.to_vec()).ok_or_else(|| "the picture would not turn into JPEG".to_string())
    }

    /// The first responder of the window `view` is in, or `None` when the view
    /// is in no window or the window has none.
    ///
    /// # Safety
    /// See [`web_view`].
    unsafe fn first_responder(view: *mut c_void) -> Option<Retained<NSResponder>> {
        web_view(view)?.window()?.firstResponder()
    }

    /// The nearest WKWebView that holds `view`: `view` itself when it is one
    /// (on the Mac a WKWebView with the keyboard is its own first responder),
    /// else the first WKWebView among its superviews, or `None`.
    ///
    /// # Safety
    /// Main thread only, as every function here.
    unsafe fn web_view_holding(view: Retained<NSView>) -> Option<Retained<WKWebView>> {
        let mut at = view;
        loop {
            match at.downcast::<WKWebView>() {
                Ok(page) => return Some(page),
                // `superview` is unsafe only because AppKit does not retain it
                // for us; the `Retained` it returns holds its own retain.
                Err(not_a_page) => at = not_a_page.superview()?,
            }
        }
    }

    /// Who has the keyboard in the window `view` is in: that window's first
    /// responder when it is a view, with the WKWebView that holds it, when that
    /// WKWebView is showing (neither it nor any view above it is hidden).
    ///
    /// `None` when the first responder is the window itself (a responder, not a
    /// view), when there is none, when no WKWebView holds it, or when the one
    /// that holds it is hidden: a browser tab DMUX has put away never has the
    /// keyboard, whatever AppKit still points at.
    ///
    /// # Safety
    /// See [`web_view`].
    unsafe fn keyboard_holder(view: *mut c_void) -> Option<(Retained<NSView>, Retained<WKWebView>)> {
        let responder = first_responder(view)?.downcast::<NSView>().ok()?;
        let page = web_view_holding(responder.clone())?;
        if page.isHiddenOrHasHiddenAncestor() {
            None
        } else {
            Some((responder, page))
        }
    }

    /// Does a browser tab's page have the keyboard in the window of `own_view`,
    /// DMUX's own page (the main window's, or a detached chat window's)?
    ///
    /// True only when the window's first responder is a view, is not
    /// `own_view` and not inside it, and is held by a WKWebView that is
    /// showing: a browser tab in front. False when the first responder is
    /// DMUX's own page or a view inside it (a dialog field, a chat window's
    /// text), the window itself, nothing, or a view in a hidden tab; then the
    /// menu does what DMUX has always done.
    ///
    /// # Safety
    /// See [`web_view`]; `own_view` is the WKWebView of DMUX's own page.
    pub unsafe fn responder_in_visible_tab(own_view: *mut c_void) -> bool {
        match (web_view(own_view), keyboard_holder(own_view)) {
            // `isDescendantOf:` answers true for `own` itself as well, so one
            // test keeps the keyboard DMUX's both when the first responder is
            // its page and when it is a view inside its page.
            (Some(own), Some((responder, _page))) => !responder.isDescendantOf(own),
            _ => false,
        }
    }

    /// Does this browser tab have the keyboard? True when its window's first
    /// responder is `tab_view` or a view inside it and the tab is showing.
    /// Asked of each tab in its own `with_webview` closure, so back and forward
    /// move only the page that has the keyboard.
    ///
    /// # Safety
    /// See [`web_view`]; `tab_view` is a browser tab's WKWebView.
    pub unsafe fn tab_has_keyboard(tab_view: *mut c_void) -> bool {
        match (web_view(tab_view), keyboard_holder(tab_view)) {
            (Some(tab), Some((_responder, page))) => std::ptr::eq(&*page, tab),
            _ => false,
        }
    }

    /// Send the action `selector` (an NSResponder action such as `copy:` or
    /// `moveToLeftEndOfLine:`, colon included), sender nil, to the first
    /// responder of the window `view` is in, the way a menu item with no target
    /// does. `tryToPerform:with:` walks on up the responder chain when the
    /// first responder does not answer the selector and stops quietly when
    /// nothing does, where a direct message would raise. A name holding a NUL
    /// is not a selector and sends nothing.
    ///
    /// Nothing is returned, on purpose. `tryToPerform:with:` answers whether
    /// some responder answered the selector, not whether anything moved or was
    /// copied: outside a text field WebKit answers the move commands and does
    /// nothing. So nothing may be chained on that answer.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn send_to_first_responder(view: *mut c_void, selector: &str) {
        if let (Ok(name), Some(responder)) = (CString::new(selector), first_responder(view)) {
            let _answered_not_moved = responder.tryToPerform_with(Sel::register(&name), None);
        }
    }

    /// Copy the page's selection: `copy:` to the first responder of the window
    /// `view` is in, the way the Mac's own Edit menu does. See
    /// [`send_to_first_responder`].
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn copy_from_responder(view: *mut c_void) {
        send_to_first_responder(view, "copy:");
    }

    /// Find a string through WebKit without injecting page script.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn find(
        view: *mut c_void,
        typed: &str,
        backwards: bool,
        done: impl FnOnce(bool) + 'static,
    ) -> Result<(), String> {
        let wk = web_view(view).ok_or_else(|| "the tab has no view".to_string())?;
        let text = crate::find_text(typed).ok_or_else(|| "there is nothing to find".to_string())?;
        if !answers(wk, objc2::sel!(findString:withConfiguration:completionHandler:)) {
            return Err("this Mac's WebKit cannot find in a page".to_string());
        }
        let mtm = objc2::MainThreadMarker::new().ok_or_else(|| "a find is asked on the main thread".to_string())?;
        let config = WKFindConfiguration::new(mtm);
        config.setBackwards(backwards);
        config.setCaseSensitive(false);
        config.setWraps(true);
        // WebKit calls the block once, but its type is `Fn`, so the one
        // callback waits in a cell and is taken on the first call.
        let done = Cell::new(Some(done));
        let block = RcBlock::new(move |result: std::ptr::NonNull<WKFindResult>| {
            let Some(done) = done.take() else { return };
            // SAFETY: WebKit hands a live result for the length of this call.
            let found = unsafe { result.as_ref().matchFound() };
            done(found);
        });
        wk.findString_withConfiguration_completionHandler(&NSString::from_str(&text), Some(&config), &block);
        Ok(())
    }

    /// Install a separate user content controller for the popup.
    pub fn give_popup_own_controller(config: &WKWebViewConfiguration) -> Result<(), String> {
        let mtm = objc2::MainThreadMarker::new().ok_or_else(|| "a pop up is made on the main thread".to_string())?;
        // SAFETY: a live configuration WebKit handed for this request, on the
        // main thread; a new controller holds no handler and no script yet.
        unsafe {
            let own = WKUserContentController::new(mtm);
            config.setUserContentController(&own);
        }
        Ok(())
    }

    use super::permissions::{capture_allowed, Capture, Origin};
    use block2::DynBlock;
    use objc2_web_kit::{WKFrameInfo, WKMediaCaptureType, WKPermissionDecision, WKSecurityOrigin};

    static DEVELOPMENT_ORIGIN: std::sync::OnceLock<Option<Origin<String>>> =
        std::sync::OnceLock::new();

    unsafe fn frame_origin(frame: Option<&WKFrameInfo>) -> Option<Origin<String>> {
        // WebKit passes the top-level origin as a separate argument. Only the
        // initiating frame's security origin identifies the page asking.
        let origin: Option<Retained<WKSecurityOrigin>> = objc2::msg_send![frame?, securityOrigin];
        let origin = origin?;
        let scheme: Option<Retained<NSString>> = objc2::msg_send![&*origin, protocol];
        let host: Option<Retained<NSString>> = objc2::msg_send![&*origin, host];
        // Read the full byte length, including any embedded zero. A missing
        // property or failed conversion leaves the question to WebKit.
        let read = |s: Option<Retained<NSString>>| {
            let bytes = s?.dataUsingEncoding(objc2_foundation::NSUTF8StringEncoding)?;
            String::from_utf8(bytes.to_vec()).ok()
        };
        Some((read(scheme)?, read(host)?, origin.port()))
    }

    type CaptureMethod = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut WKWebView,
        *mut WKSecurityOrigin,
        *mut WKFrameInfo,
        WKMediaCaptureType,
        &DynBlock<dyn Fn(WKPermissionDecision)>,
    );

    unsafe extern "C-unwind" fn capture_requested(
        _delegate: *mut AnyObject,
        _cmd: Sel,
        _view: *mut WKWebView,
        _top_origin: *mut WKSecurityOrigin,
        frame: *mut WKFrameInfo,
        kind: WKMediaCaptureType,
        handler: &DynBlock<dyn Fn(WKPermissionDecision)>,
    ) {
        let origin = frame_origin(frame.as_ref());
        let allowed = capture_allowed(
            origin
                .as_ref()
                .map(|(scheme, host, port)| (scheme.as_str(), host.as_str(), *port)),
            DEVELOPMENT_ORIGIN.get().and_then(Option::as_ref),
            match kind {
                WKMediaCaptureType::Microphone => Capture::Microphone,
                WKMediaCaptureType::Camera => Capture::Camera,
                WKMediaCaptureType::CameraAndMicrophone => Capture::CameraAndMicrophone,
                _ => Capture::Other,
            },
        );
        handler.call((if allowed {
            WKPermissionDecision::Grant
        } else {
            WKPermissionDecision::Prompt
        },));
    }

    /// Install on the live delegate class before any site loads. The selector
    /// and Prompt are available since macOS 12, before the macOS 13 support floor.
    ///
    /// # Safety
    /// See [`web_view`]. All wry views share this class and this app configuration.
    pub unsafe fn ask_per_site(
        view: *mut c_void,
        development: Option<Origin<String>>,
    ) -> Result<(), &'static str> {
        let wk = web_view(view).ok_or("the main web view is missing")?;
        let delegate = wk
            .UIDelegate()
            .ok_or("the main web view has no UI delegate")?;
        let object: &AnyObject = (*delegate).as_ref();
        let class = object.class();
        let sel = objc2::sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:);
        // A class can accept a method even on a WebKit too old to call it.
        // Ask the running framework for the optional method and its signature.
        use objc2::runtime::Bool;
        use objc2::ProtocolType;
        let protocol = <dyn objc2_web_kit::WKUIDelegate>::protocol()
            .ok_or("WebKit has no UI delegate protocol")?;
        let description =
            objc2::ffi::protocol_getMethodDescription(protocol, sel, Bool::NO, Bool::YES);
        if description.types.is_null() {
            return Err("this WebKit cannot ask for site permissions");
        }
        let was_missing = class.instance_method(sel).is_none();
        let imp = std::mem::transmute::<CaptureMethod, Imp>(capture_requested);
        DEVELOPMENT_ORIGIN.get_or_init(|| development);
        if let Some(method) = class
            .instance_methods()
            .iter()
            .find(|method| method.name() == sel)
        {
            method.set_implementation(imp);
        } else {
            // An inherited implementation belongs to its superclass. Install
            // an override here, also covering a future wry with no method.
            objc2::ffi::class_addMethod(
                class as *const AnyClass as *mut AnyClass,
                sel,
                imp,
                description.types,
            );
        }
        let installed = class
            .instance_method(sel)
            .ok_or("the UI delegate has no capture method")?;
        if installed.implementation() as usize != imp as usize {
            return Err("the UI delegate kept a different capture method");
        }
        if was_missing {
            // Let the already-open view see the newly advertised selector too.
            wk.setUIDelegate(None);
            wk.setUIDelegate(Some(&delegate));
        }
        Ok(())
    }

    /// Who hears a page's own close: called with the NSWindow the closing
    /// page's view is in, as an address. Set once, by the first
    /// [`hear_page_close`].
    static PAGE_CLOSE: std::sync::OnceLock<Box<dyn Fn(usize) + Send + Sync>> = std::sync::OnceLock::new();

    /// WebKit's `webViewDidClose:`, which it sends a view's UI delegate when the
    /// page calls `window.close()` and WebKit lets it close (a window a script
    /// opened, a pop up). Hands the view's window, as an address, to whoever
    /// [`hear_page_close`] named, and does nothing else: the shell decides
    /// whether that window is a pop up and closes it off this callback.
    unsafe extern "C-unwind" fn page_closed(_delegate: *mut AnyObject, _cmd: Sel, view: *mut AnyObject) {
        // SAFETY: WebKit hands the live WKWebView whose page closed, on the
        // main thread, for the length of this call.
        let Some(window) = web_view(view.cast()).and_then(|wk| wk.window()) else { return };
        if let Some(hear) = PAGE_CLOSE.get() {
            hear(Retained::as_ptr(&window) as usize);
        }
    }

    /// Connect WebKit's close request to the popup window.
    ///
    /// # Safety
    /// See [`web_view`].
    pub unsafe fn hear_page_close(view: *mut c_void, on_close: impl Fn(usize) + Send + Sync + 'static) -> bool {
        let Some(wk) = web_view(view) else { return false };
        let _first_kept = PAGE_CLOSE.set(Box::new(on_close));
        let delegate: *mut AnyObject = objc2::msg_send![wk, UIDelegate];
        let Some(delegate) = delegate.as_ref() else { return false };
        let class: &AnyClass = delegate.class();
        let sel = objc2::sel!(webViewDidClose:);
        if class.instance_method(sel).is_some() {
            return true;
        }
        let page_closed: unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) = page_closed;
        // SAFETY: the runtime calls an IMP with the receiver, the selector and
        // the method's arguments, here one object, which is the `v@:@` the
        // type string says; the function pointer is only cast to the IMP type
        // the runtime declares.
        let imp: Imp = std::mem::transmute::<unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject), Imp>(
            page_closed,
        );
        let class_ptr = class as *const AnyClass as *mut AnyClass;
        objc2::ffi::class_addMethod(class_ptr, sel, imp, c"v@:@".as_ptr()).as_bool()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: [&str; 2] = ["tauri://localhost", "http://localhost:5183"];

    #[test]
    fn the_data_store_is_one_fixed_identity() {
        assert_eq!(DATA_STORE.len(), 16);
        assert_eq!(&DATA_STORE, b"dmux-user-web-01");
    }

    #[test]
    fn a_project_whose_id_is_general_does_not_get_generals_store() {
        let own = store_for(GENERAL_PROJECT).unwrap();
        assert_ne!(own, DATA_STORE);
        assert!(own.starts_with(PROJECT_STORE_PREFIX));
        let choice = store_choice(Some("general"), true, true).unwrap();
        assert_eq!(choice, StoreChoice { store: own, shared: None });
    }

    #[test]
    fn a_project_gets_the_same_store_every_time_and_it_reads_as_ours() {
        let once = store_for("globex").unwrap();
        assert_eq!(once, store_for("globex").unwrap());
        assert!(once.starts_with(b"dmux-p-"));
        assert!(once.iter().all(u8::is_ascii_graphic));
        // Pinned (and checked against a separate FNV-1a in Python), so a change to the hash is a failing test and not a silent
        // sign out: these bytes are what a project's folder is named by.
        assert_eq!(&store_for("globex").unwrap(), b"dmux-p-7b54bb22e");
    }

    #[test]
    fn twenty_real_project_ids_get_twenty_different_stores() {
        let ids = [
            "globex", "brightvalewine", "deltaco", "beta", "clienta", "acme", "ecom", "dmux",
            "simux", "oracle", "balancevandelay", "system", "ops", "auditor", "grebe", "hands",
            "steward", "assistant", "round-eight", "roundeight",
        ];
        let stores: Vec<[u8; 16]> = ids.iter().map(|id| store_for(id).unwrap()).collect();
        for (i, a) in stores.iter().enumerate() {
            assert_ne!(*a, DATA_STORE, "{} landed on General's store", ids[i]);
            for (j, b) in stores.iter().enumerate().skip(i + 1) {
                assert_ne!(a, b, "{} and {} share a store", ids[i], ids[j]);
            }
        }
    }

    #[test]
    fn no_project_gets_generals_store_whatever_the_switch_and_the_mac_say() {
        let general = StoreChoice { store: DATA_STORE, shared: None };
        for proved in [true, false] {
            for per_project in [true, false] {
                assert_eq!(store_choice(None, proved, per_project), Ok(general));
            }
        }
    }

    #[test]
    fn with_the_switch_off_every_project_gets_generals_store_and_names_the_switch() {
        let shared = StoreChoice { store: DATA_STORE, shared: Some(SharedReason::Switch) };
        assert_eq!(store_choice(Some("clienta"), false, true), Ok(shared));
        assert_eq!(store_choice(Some("general"), false, true), Ok(shared));
        // The switch is named first even on an old Mac.
        assert_eq!(store_choice(Some("clienta"), false, false), Ok(shared));
    }

    #[test]
    fn with_the_switch_on_a_mac_below_14_names_the_old_mac() {
        let old = StoreChoice { store: DATA_STORE, shared: Some(SharedReason::OldMac) };
        assert_eq!(store_choice(Some("clienta"), true, false), Ok(old));
        let own = store_choice(Some("clienta"), true, true).unwrap();
        assert_eq!((own.store, own.shared), (store_for("clienta").unwrap(), None));
    }

    #[test]
    fn the_switch_is_on_since_operator_asked_for_a_store_per_project() {
        assert!(PROJECT_STORES_PROVED);
        /* With the switch on, a project on macOS 14 or later opens in its own store, and two projects never share one. */
        let a = store_choice(Some("globex"), PROJECT_STORES_PROVED, true).unwrap();
        let b = store_choice(Some("clienta"), PROJECT_STORES_PROVED, true).unwrap();
        assert_eq!((a.store, a.shared), (store_for("globex").unwrap(), None));
        assert_eq!((b.store, b.shared), (store_for("clienta").unwrap(), None));
        assert_ne!(a.store, b.store);
        assert_ne!(a.store, DATA_STORE);

        assert_eq!(store_choice(None, PROJECT_STORES_PROVED, true), Ok(StoreChoice { store: DATA_STORE, shared: None }));
        /* Below macOS 14 every project still shares General's, and says the old Mac is why. */
        assert_eq!(
            store_choice(Some("clienta"), PROJECT_STORES_PROVED, false),
            Ok(StoreChoice { store: DATA_STORE, shared: Some(SharedReason::OldMac) }),
        );
    }

    #[test]
    fn an_unreadable_id_is_refused_whatever_the_switch_says() {
        assert_eq!(store_choice(Some(""), true, true), Err(StoreRefusal::Empty));
        assert_eq!(store_choice(Some(""), false, true), Err(StoreRefusal::Empty));
        assert_eq!(store_choice(Some("ClientA!"), false, false), Err(StoreRefusal::BadCharacter));
    }

    #[test]
    fn an_id_a_project_never_has_is_refused_not_sent_to_general() {
        assert_eq!(store_for(""), Err(StoreRefusal::Empty));
        assert_eq!(store_for(&"a".repeat(65)), Err(StoreRefusal::TooLong));
        assert!(store_for(&"a".repeat(64)).is_ok());
        for bad in ["Globex", "pb/site", "pb.site", "General", "café", "a\nb", " general"] {
            assert_eq!(store_for(bad), Err(StoreRefusal::BadCharacter), "{bad:?}");
        }
    }

    #[test]
    fn a_label_is_a_pane_id_and_nothing_else() {
        assert_eq!(label_for("pane-12").as_deref(), Some("webtab-pane-12"));
        assert!(is_tab_label("webtab-pane-12"));
        for bad in ["", "pane/12", "pane 12", "../main", "main\n", &"x".repeat(65)] {
            assert_eq!(label_for(bad), None, "{bad:?}");
        }
        assert!(!is_tab_label("main"));
    }

    #[test]
    fn a_tab_label_is_pane_colon_tab_and_nothing_else() {
        assert_eq!(tab_label_for("pane-12", "tab-3").as_deref(), Some("webtab-pane-12:tab-3"));
        assert_eq!(tab_label_for("browser-kestrel", "t_1").as_deref(), Some("webtab-browser-kestrel:t_1"));
        assert_eq!(tab_label_for("", "tab-1"), None);
        assert_eq!(tab_label_for("pane/12", "tab-1"), None);
        assert_eq!(tab_label_for("pane:12", "tab-1"), None);
        for bad in ["", "tab 1", "tab/1", "tab:1", ":", "tab\n", "täb"] {
            assert_eq!(tab_label_for("pane-1", bad), None, "{bad:?}");
        }
        assert!(tab_label_for("pane-1", &"t".repeat(32)).is_some());
        assert_eq!(tab_label_for("pane-1", &"t".repeat(33)), None);
        // Tauri's own rule: only alphanumerics, '-', '/', ':' and '_'.
        let l = tab_label_for("pane-12", "tab-3").unwrap();
        assert!(l.bytes().all(|b| b.is_ascii_alphanumeric() || b"-/:_".contains(&b)));
    }

    #[test]
    fn pane_and_tab_of_reads_both_shapes_and_refuses_junk() {
        let some = |p: &str, t: Option<&str>| Some((p.to_string(), t.map(str::to_string)));
        assert_eq!(pane_and_tab_of("webtab-pane-12"), some("pane-12", None));
        assert_eq!(pane_and_tab_of("webtab-pane-12:tab-3"), some("pane-12", Some("tab-3")));
        assert_eq!(pane_and_tab_of(&tab_label_for("browser", "tab-9").unwrap()), some("browser", Some("tab-9")));
        for junk in [
            "", "main", "webtab-", "webtab-:", "webtab-:tab-1", "webtab-pane-1:", "webtab-pane-1:tab:2",
            "webtab-pane/1", "webtab-pane-1:tab 1", "webwin-browser", "webpop-browser-1", "xwebtab-pane-1",
            "webtab-pane-1\n",
        ] {
            assert_eq!(pane_and_tab_of(junk), None, "{junk:?}");
        }
        assert_eq!(pane_and_tab_of(&format!("webtab-pane-1:{}", "t".repeat(33))), None);
        assert_eq!(pane_and_tab_of(&format!("webtab-{}", "x".repeat(65))), None);
    }

    #[test]
    fn the_label_checks_answer_for_both_shapes() {
        assert!(is_tab_label("webtab-pane-1"));
        assert!(is_tab_label("webtab-pane-1:tab-2"));
        assert!(!is_tab_label("webtab-"));
        assert!(!is_tab_label("webtab-pane-1:"));
        assert!(is_page_label("webtab-pane-1:tab-2"));
        assert!(!is_page_label("webwin-browser"));
        assert!(!reads_app_assets("webtab-pane-1:tab-2"));
        assert!(!may_drive("webtab-pane-1:tab-2", "pane-1", None));
        assert!(!may_drive("webtab-pane-1:tab-2", "pane-1", Some("webwin-pane-1")));
        assert_eq!(LIVE_VIEW_CAP, 8);
    }

    fn live(v: &[(&str, u64)]) -> Vec<(String, u64)> {
        v.iter().map(|(a, b)| (a.to_string(), *b)).collect()
    }

    #[test]
    fn views_to_sleep_keeps_the_cap_and_the_tab_on_show() {
        // Under and at the cap: nothing sleeps.
        assert!(views_to_sleep(&live(&[("a", 1), ("b", 2)]), 3, "b").is_empty());
        assert!(views_to_sleep(&live(&[("a", 1), ("b", 2), ("c", 3)]), 3, "c").is_empty());
        // Over by one: the oldest.
        assert_eq!(views_to_sleep(&live(&[("a", 1), ("b", 2), ("c", 3), ("d", 4)]), 3, "d"), vec!["a"]);
        // Over by many: oldest first.
        assert_eq!(
            views_to_sleep(&live(&[("e", 5), ("a", 1), ("c", 3), ("b", 2), ("d", 4)]), 2, "e"),
            vec!["a", "b", "c"]
        );
        // The kept tab is never slept, even when it is the oldest.
        assert_eq!(views_to_sleep(&live(&[("a", 1), ("b", 2), ("c", 3)]), 2, "a"), vec!["b"]);
        // A kept tab not yet live counts as one more view.
        assert_eq!(views_to_sleep(&live(&[("a", 1), ("b", 2)]), 2, "new"), vec!["a"]);
        // Ties go by id order, so the answer is stable whatever the input order.
        let one = views_to_sleep(&live(&[("b", 1), ("a", 1), ("c", 1), ("k", 9)]), 2, "k");
        let two = views_to_sleep(&live(&[("c", 1), ("k", 9), ("a", 1), ("b", 1)]), 2, "k");
        assert_eq!(one, vec!["a", "b"]);
        assert_eq!(one, two);
        // A cap of nothing still keeps the tab on show.
        assert_eq!(views_to_sleep(&live(&[("a", 1), ("k", 2)]), 0, "k"), vec!["a"]);
        assert!(views_to_sleep(&[], 8, "k").is_empty());
    }

    #[test]
    fn a_pages_window_label_is_its_pane_id_after_webwin() {
        assert_eq!(window_label_for("browser").as_deref(), Some("webwin-browser"));
        assert_eq!(window_label_for("browser-globex").as_deref(), Some("webwin-browser-globex"));
        assert_eq!(window_label_for("pane-12").as_deref(), Some("webwin-pane-12"));
        for bad in ["", "pane/12", "pane 12", "../main", "main\n", &"x".repeat(65)] {
            assert_eq!(window_label_for(bad), None, "{bad:?}");
        }
        // Never a tab's label and never a chat window's, so no guard that knows those two ever mistakes it.
        let label = window_label_for("browser").unwrap();
        assert!(!is_tab_label(&label));
        assert!(!label.starts_with("chat-"));
        assert!(!reads_app_assets(&label));
    }

    #[test]
    fn only_the_prefix_and_a_pane_id_read_as_a_pages_window() {
        assert!(is_window_label("webwin-browser"));
        assert!(is_window_label("webwin-browser-globex"));
        assert!(is_window_label("webwin-pane-12"));
        for bad in [
            "", "webwin-", "webwin", "webwin-../main", "webwin-pane 12", "webwin-pane/12", "webwin-main\n", "main",
            "chat-7", "webtab-browser", "Webwin-browser", " webwin-browser", "xwebwin-browser",
        ] {
            assert!(!is_window_label(bad), "{bad:?}");
        }
        assert!(!is_window_label(&format!("webwin-{}", "x".repeat(65))));
        assert!(is_window_label(&format!("webwin-{}", "x".repeat(64))));
    }

    #[test]
    fn main_may_drive_any_page_away_or_not() {
        for away in [None, Some("webwin-browser"), Some("webwin-other"), Some("")] {
            assert!(may_drive("main", "browser", away), "{away:?}");
        }
        assert!(may_drive("main", "pane-4", None));
    }

    #[test]
    fn the_pages_own_window_may_drive_it_only_while_it_is_away_there() {
        assert!(may_drive("webwin-browser", "browser", Some("webwin-browser")));
        assert!(may_drive("webwin-browser-p1", "browser-p1", Some("webwin-browser-p1")));
        // Not away: the window holds nothing, so it drives nothing.
        assert!(!may_drive("webwin-browser", "browser", None));
    }

    #[test]
    fn no_other_caller_may_drive_a_page() {
        let away = Some("webwin-browser");
        // Another pane's window, while this page is away in its own.
        assert!(!may_drive("webwin-browser-p1", "browser", away));
        // This page's window asking for another pane, which is away in that pane's window.
        assert!(!may_drive("webwin-browser", "browser-p1", Some("webwin-browser-p1")));
        // A record naming a window that is not this page's own (whatever the caller).
        assert!(!may_drive("webwin-browser-p1", "browser", Some("webwin-browser-p1")));
        assert!(!may_drive("webwin-x", "browser", Some("webwin-x")));
        // A record that names the caller but is not a page's window at all.
        assert!(!may_drive("chat-7", "browser", Some("chat-7")));
        assert!(!may_drive("webtab-browser", "browser", Some("webtab-browser")));
        // Chat windows, a tab's own page, and empty or odd labels, away or not.
        for caller in [
            "chat-7", "webtab-browser", "", " main", "main ", "Main", "mainx", "webwin-", "webwin", "webwin-browser ",
            " webwin-browser", "WEBWIN-browser",
        ] {
            assert!(!may_drive(caller, "browser", away), "{caller:?} with the page away");
            assert!(!may_drive(caller, "browser", None), "{caller:?} with the page at home");
        }
        // A pane id no label may carry: even a window spelled from it is refused.
        assert!(!may_drive("webwin-../main", "../main", Some("webwin-../main")));
        assert!(!may_drive("webwin-", "", Some("webwin-")));
        assert!(!may_drive("webwin-a b", "a b", Some("webwin-a b")));
        // An empty record label.
        assert!(!may_drive("", "browser", Some("")));
    }

    #[test]
    fn only_dmux_pages_read_the_asset_protocol() {
        assert!(reads_app_assets("main"));
        assert!(reads_app_assets("chat-7"));
        assert!(!reads_app_assets("webtab-pane-12"));
        assert!(!reads_app_assets(""));
        assert!(!reads_app_assets("mainx"));
    }

    #[test]
    fn a_tab_loads_the_web() {
        for url in [
            "https://adsmanager.facebook.com/adsmanager/manage/campaigns",
            "https://business.facebook.com/",
            "http://127.0.0.1:8123/fixture.html",
            "HTTPS://Example.com",
            "about:blank",
            "about:srcdoc",
            "data:text/html,<p>x</p>",
            "blob:https://business.facebook.com/7d1c",
        ] {
            assert_eq!(navigation(url, &APP), Navigation::Load, "{url}");
        }
    }

    #[test]
    fn a_tab_never_loads_anything_of_dmux() {
        for url in [
            "tauri://localhost/",
            "tauri://localhost/index.html",
            "asset://localhost/Users/tester/.ssh/id_ed25519",
            "http://asset.localhost/Users/tester/x",
            "ipc://localhost/pty_write",
            "file:///Users/tester/secret.txt",
            "javascript:alert(1)",
            "http://localhost:5183/",
            "HTTP://LOCALHOST:5183/src/main.tsx",
            "",
            "no scheme at all",
        ] {
            let got = navigation(url, &APP);
            // http://asset.localhost is the asset protocol's other spelling on
            // Windows and Android; on the Mac it is just a host that does not
            // resolve, so it may load and fail like any unknown host.
            if url.starts_with("http://asset.localhost") {
                continue;
            }
            assert_eq!(got, Navigation::Refuse, "{url}");
        }
    }

    #[test]
    fn mail_phone_and_app_links_are_handed_on() {
        for url in ["mailto:user@example.com", "tel:+27000000000", "zoommtg://zoom.us/join?x=1", "slack://open"] {
            assert_eq!(navigation(url, &APP), Navigation::HandOn, "{url}");
        }
    }

    #[test]
    fn a_new_window_becomes_a_dmux_tab_or_goes_on_never_a_window() {
        assert_eq!(
            new_window("https://www.facebook.com/business/help", &APP),
            NewWindow::HandOn("https://www.facebook.com/business/help".to_string())
        );
        assert_eq!(
            new_window("mailto:user@example.com", &APP),
            NewWindow::HandOn("mailto:user@example.com".to_string())
        );
        for url in ["about:blank", "", "tauri://localhost/", "file:///etc/hosts", "http://localhost:5183/", "data:text/html,x"] {
            assert_eq!(new_window(url, &APP), NewWindow::Refuse, "{url}");
        }
    }

    const SCREEN: Size = Size { width: 1440.0, height: 875.0 };

    #[test]
    fn a_sized_request_for_a_web_address_opens_a_pop_up() {
        let url = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=y";
        assert_eq!(
            new_window_sized(url, &APP, Some(480.0), Some(600.0), Some(SCREEN), true),
            NewWindow::Popup { url: url.to_string(), width: 480.0, height: 600.0 }
        );
        // One dimension is enough to make it a pop up; the other is the default.
        assert_eq!(
            new_window_sized(url, &APP, Some(450.0), None, Some(SCREEN), true),
            NewWindow::Popup { url: url.to_string(), width: 450.0, height: POPUP_DEFAULT_HEIGHT }
        );
        assert_eq!(
            new_window_sized(url, &APP, None, Some(700.0), Some(SCREEN), true),
            NewWindow::Popup { url: url.to_string(), width: POPUP_DEFAULT_WIDTH, height: 700.0 }
        );
        // The address is trimmed the way every other answer trims it.
        assert_eq!(
            new_window_sized("  https://appleid.apple.com/auth  ", &APP, Some(500.0), Some(640.0), Some(SCREEN), true),
            NewWindow::Popup { url: "https://appleid.apple.com/auth".to_string(), width: 500.0, height: 640.0 }
        );
    }

    #[test]
    fn while_pop_ups_are_off_every_shape_the_press_opens_is_a_tab_or_stays_as_it_was() {

        assert!(!POPUPS_PROVED);
        let off = POPUPS_PROVED;
        // The press fixture's Open sign in: window.open('popup.html', 'signin', 'width=480,height=600').
        let fixture = "http://127.0.0.1:50002/popup.html";
        assert_eq!(new_window_sized(fixture, &APP, Some(480.0), Some(600.0), Some(SCREEN), off), NewWindow::HandOn(fixture.to_string()));
        // Real sign in buttons, sized both ways and one way: a tab, never a pop up.
        let google = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=y";
        assert_eq!(new_window_sized(google, &APP, Some(480.0), Some(600.0), Some(SCREEN), off), NewWindow::HandOn(google.to_string()));
        assert_eq!(new_window_sized(google, &APP, Some(450.0), None, Some(SCREEN), off), NewWindow::HandOn(google.to_string()));
        assert_eq!(new_window_sized(google, &APP, None, Some(700.0), Some(SCREEN), off), NewWindow::HandOn(google.to_string()));

        assert_eq!(new_window_sized(fixture, &APP, None, None, Some(SCREEN), off), NewWindow::HandOn(fixture.to_string()));
        // Mail still goes to the Mac, and SIMUX's own and blank windows stay refused, sized or not.
        assert_eq!(
            new_window_sized("mailto:user@example.com", &APP, Some(500.0), Some(600.0), Some(SCREEN), off),
            NewWindow::HandOn("mailto:user@example.com".to_string())
        );
        for url in ["about:blank", "tauri://localhost/", "javascript:alert(1)"] {
            assert_eq!(new_window_sized(url, &APP, Some(500.0), Some(600.0), Some(SCREEN), off), NewWindow::Refuse, "{url}");
        }
        // Nothing the switch answers is ever a pop up.
        for (w, h) in [(Some(480.0), Some(600.0)), (Some(320.0), None), (None, Some(320.0)), (Some(5000.0), Some(5000.0))] {
            assert!(!matches!(new_window_sized(google, &APP, w, h, Some(SCREEN), off), NewWindow::Popup { .. }));
        }
    }

    #[test]
    fn an_unsized_request_keeps_todays_tab() {
        let url = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
        assert_eq!(new_window_sized(url, &APP, None, None, Some(SCREEN), true), NewWindow::HandOn(url.to_string()));
        assert_eq!(new_window_sized(url, &APP, None, None, None, true), NewWindow::HandOn(url.to_string()));
        // A screen SIMUX could not read keeps today's tab too: never a pop up it cannot fit.
        assert_eq!(new_window_sized(url, &APP, Some(500.0), Some(600.0), None, true), NewWindow::HandOn(url.to_string()));
    }

    #[test]
    fn a_sized_request_never_makes_a_pop_up_of_anything_but_the_web() {
        // Mail and telephone links use their system handlers regardless of the requested window size.
        assert_eq!(
            new_window_sized("mailto:user@example.com", &APP, Some(500.0), Some(600.0), Some(SCREEN), true),
            NewWindow::HandOn("mailto:user@example.com".to_string())
        );
        // The blank pop up a page writes into, and everything of SIMUX's own, stay refused.
        for url in [
            "about:blank", "", "tauri://localhost/", "file:///etc/hosts", "http://localhost:5183/", "data:text/html,x",
            "javascript:alert(1)", "blob:https://x.com/1",
        ] {
            assert_eq!(new_window_sized(url, &APP, Some(500.0), Some(600.0), Some(SCREEN), true), NewWindow::Refuse, "{url}");
            assert_eq!(new_window_sized(url, &APP, None, None, Some(SCREEN), true), NewWindow::Refuse, "{url}");
        }
    }

    #[test]
    fn a_pop_up_is_never_under_320_by_320() {
        assert_eq!(popup_size(Some(100.0), Some(50.0), SCREEN), Size { width: 320.0, height: 320.0 });
        assert_eq!(popup_size(Some(320.0), Some(320.0), SCREEN), Size { width: 320.0, height: 320.0 });
        assert_eq!(popup_size(Some(319.4), Some(321.0), SCREEN), Size { width: 320.0, height: 321.0 });
        assert_eq!(popup_size(Some(1.0), Some(1.0), SCREEN), Size { width: 320.0, height: 320.0 });
    }

    #[test]
    fn a_pop_up_is_never_over_the_screens_visible_size() {
        assert_eq!(popup_size(Some(5000.0), Some(5000.0), SCREEN), SCREEN);
        assert_eq!(popup_size(Some(1440.0), Some(875.0), SCREEN), SCREEN);
        assert_eq!(popup_size(Some(1441.0), Some(600.0), SCREEN), Size { width: 1440.0, height: 600.0 });
        // A screen smaller than the minimum wins: never larger than the screen.
        let tiny = Size { width: 300.0, height: 200.0 };
        assert_eq!(popup_size(Some(500.0), Some(600.0), tiny), tiny);
        assert_eq!(popup_size(None, None, tiny), tiny);
    }

    #[test]
    fn a_missing_or_unreadable_size_is_500_by_640() {
        assert_eq!(popup_size(None, None, SCREEN), Size { width: 500.0, height: 640.0 });
        for bad in [0.0, -10.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(popup_size(Some(bad), Some(bad), SCREEN), Size { width: 500.0, height: 640.0 }, "{bad}");
        }
        // A default larger than the screen still fits the screen.
        let short = Size { width: 1024.0, height: 600.0 };
        assert_eq!(popup_size(None, None, short), Size { width: 500.0, height: 600.0 });
    }

    #[test]
    fn a_screen_that_cannot_be_read_sets_no_upper_limit_and_never_panics() {
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let screen = Size { width: bad, height: bad };
            assert_eq!(popup_size(Some(2000.0), Some(100.0), screen), Size { width: 2000.0, height: 320.0 }, "{bad}");
            assert_eq!(popup_size(None, None, screen), Size { width: 500.0, height: 640.0 }, "{bad}");
        }
    }

    #[test]
    fn a_pop_up_opens_centred_on_the_window_that_holds_its_opener() {
        let size = Size { width: 500.0, height: 600.0 };
        let holder = Bounds { x: 100.0, y: 50.0, width: 1200.0, height: 800.0 };
        let screen = Bounds { x: 0.0, y: 25.0, width: 1440.0, height: 875.0 };
        assert_eq!(popup_place(size, holder, screen), (450.0, 150.0));
    }

    #[test]
    fn a_pop_up_is_moved_inside_the_screen_it_opens_on() {
        let size = Size { width: 500.0, height: 600.0 };
        let screen = Bounds { x: 0.0, y: 25.0, width: 1440.0, height: 875.0 };
        // A window hanging off the right and bottom edges.
        let off = Bounds { x: 1300.0, y: 700.0, width: 400.0, height: 300.0 };
        assert_eq!(popup_place(size, off, screen), (940.0, 300.0));
        // Off the left and top edges.
        let off = Bounds { x: -400.0, y: -300.0, width: 300.0, height: 200.0 };
        assert_eq!(popup_place(size, off, screen), (0.0, 25.0));
        // A pop up as large as the screen sits at its corner.
        let full = Size { width: 1440.0, height: 875.0 };
        assert_eq!(popup_place(full, off, screen), (0.0, 25.0));
        // A second display left of and above the main one.
        let left = Bounds { x: -1920.0, y: -200.0, width: 1920.0, height: 1055.0 };
        let holder = Bounds { x: -1800.0, y: -150.0, width: 600.0, height: 400.0 };
        assert_eq!(popup_place(size, holder, left), (-1750.0, -200.0));
    }

    #[test]
    fn a_window_or_screen_that_cannot_be_read_never_breaks_the_place() {
        let size = Size { width: 500.0, height: 600.0 };
        let screen = Bounds { x: 0.0, y: 25.0, width: 1440.0, height: 875.0 };
        let unread = Bounds { x: f64::NAN, y: f64::NAN, width: 0.0, height: 0.0 };
        // No window: centred on the screen.
        assert_eq!(popup_place(size, unread, screen), (470.0, 163.0));
        // No screen: centred on the window, moved nowhere.
        let holder = Bounds { x: 100.0, y: 50.0, width: 1200.0, height: 800.0 };
        assert_eq!(popup_place(size, holder, unread), (450.0, 150.0));
        // Neither: the corner, never a number that is not one.
        assert_eq!(popup_place(size, unread, unread), (0.0, 0.0));
    }

    #[test]
    fn a_pop_up_label_is_its_opener_pane_and_a_number() {
        assert_eq!(popup_label_for("browser", 1).as_deref(), Some("webpop-browser-1"));
        assert_eq!(popup_label_for("browser-globex", 42).as_deref(), Some("webpop-browser-globex-42"));
        for bad in ["", "pane/12", "pane 12", "../main", "main\n", &"x".repeat(65)] {
            assert_eq!(popup_label_for(bad, 1), None, "{bad:?}");
        }
        assert!(is_popup_label("webpop-browser-1"));
        assert!(!is_popup_label("webtab-browser"));
        assert!(!is_popup_label("webwin-browser"));
        assert!(!is_popup_label("main"));
    }

    #[test]
    fn a_pop_up_is_never_a_tab_a_window_a_simux_page_or_a_driver() {
        for label in ["webpop-browser-1", "webpop-pane-12-3", "webpop-browser-globex-7"] {
            assert!(!is_tab_label(label), "{label}");
            assert!(!is_window_label(label), "{label}");
            assert!(!reads_app_assets(label), "{label}");
            assert!(!label.starts_with("chat-"), "{label}");
            assert!(is_page_label(label), "{label}");
            for pane in ["browser", "pane-12", "browser-globex"] {
                assert!(!may_drive(label, pane, None), "{label} on {pane}");
                assert!(!may_drive(label, pane, Some("webwin-browser")), "{label} on {pane}");
                // Even a record that named it would not make it a page's own window.
                assert!(!may_drive(label, pane, Some(label)), "{label} on {pane}");
            }
        }
        assert!(is_page_label("webtab-browser"));
        assert!(!is_page_label("main"));
        assert!(!is_page_label("chat-7"));
        assert!(!is_page_label("webwin-browser"));
    }

    /// No capability names a pop up's label, so its page reaches no command
    /// even if a page were ever served from SIMUX's own origin inside it.
    #[test]
    fn no_capability_window_pattern_matches_a_pop_up() {
        let caps = include_str!("../../../src-tauri/capabilities/default.json");
        let at = caps.find("\"windows\"").expect("the capability names its windows");
        let list = &caps[at..];
        let list = &list[list.find('[').expect("a list") + 1..list.find(']').expect("its end")];
        let patterns: Vec<&str> = list.split(',').map(|p| p.trim().trim_matches('"')).collect();
        assert!(patterns.contains(&"main"), "the sweep must see the real list: {patterns:?}");
        for pattern in &patterns {
            let hit = match pattern.strip_suffix('*') {
                Some(lead) => "webpop-browser-1".starts_with(lead),
                None => *pattern == "webpop-browser-1",
            };
            assert!(!hit, "the capability pattern {pattern:?} reaches a pop up");
        }
        assert!(!caps.contains("\"remote\""), "no remote origin is granted anything");
    }

    #[test]
    fn origins_read_the_way_a_browser_reads_them() {
        assert_eq!(web_origin("https://User:pw@Ads.Example.com:8443/x?y#z").as_deref(), Some("https://ads.example.com:8443"));
        assert_eq!(web_origin("http://localhost:5183").as_deref(), Some("http://localhost:5183"));
        assert_eq!(web_origin("mailto:x@y"), None);
        assert_eq!(web_origin("https:///nohost"), None);
        assert_eq!(scheme_of("1http://x"), None);
    }

    #[test]
    fn bounds_refuse_what_cannot_hold_a_view() {
        assert_eq!(
            bounds(10.4, 40.6, 800.2, 600.0),
            Some(Bounds { x: 10.0, y: 41.0, width: 800.0, height: 600.0 })
        );
        assert_eq!(bounds(-5.0, -2.0, 100.0, 100.0).map(|b| (b.x, b.y)), Some((0.0, 0.0)));
        assert_eq!(bounds(0.0, 0.0, 0.0, 100.0), None);
        assert_eq!(bounds(0.0, 0.0, 100.0, 0.5), None);
        assert_eq!(bounds(f64::NAN, 0.0, 100.0, 100.0), None);
        assert_eq!(bounds(0.0, 0.0, f64::INFINITY, 100.0), None);
    }

    #[test]
    fn a_download_lands_in_downloads_under_a_safe_new_name() {
        let dir = Path::new("/Users/tester/Downloads");
        let none = |_: &Path| false;
        assert_eq!(download_target(dir, "Campaigns-Sep-26.csv", none), dir.join("Campaigns-Sep-26.csv"));
        assert_eq!(download_target(dir, "../../.ssh/authorized_keys", none), dir.join("authorized_keys"));
        assert_eq!(download_target(dir, ".bashrc", none), dir.join("bashrc"));
        assert_eq!(download_target(dir, "", none), dir.join("download"));
        assert_eq!(download_target(dir, "a\u{0}b\nc.csv", none), dir.join("abc.csv"));
        let taken = |p: &Path| p == dir.join("r.csv") || p == dir.join("r (2).csv");
        assert_eq!(download_target(dir, "r.csv", taken), dir.join("r (3).csv"));
        let taken = |p: &Path| p == dir.join("README");
        assert_eq!(download_target(dir, "README", taken), dir.join("README (2)"));
        assert_eq!(name_from_url("https://x.example/exports/report.csv?sig=1#a"), "report.csv");
        assert_eq!(name_from_url("https://x.example/"), "x.example");
    }

    #[test]
    fn a_page_owns_copy_back_forward_and_the_walk_chords() {
        assert_eq!(page_chord("copy"), Some(PageChord::Copy));
        assert_eq!(page_chord("prev-agent"), Some(PageChord::Back));
        assert_eq!(page_chord("next-agent"), Some(PageChord::Forward));

        assert_eq!(page_chord("prev-tab"), Some(PageChord::Tab(TabKey::Prev)));
        assert_eq!(page_chord("next-tab"), Some(PageChord::Tab(TabKey::Next)));
        assert_eq!(page_chord("prev-project-agent"), Some(PageChord::Command("moveToBeginningOfDocument:")));
        assert_eq!(page_chord("next-project-agent"), Some(PageChord::Command("moveToEndOfDocument:")));

        assert_eq!(
            page_chord("stage-bigger"),
            Some(PageChord::Command("moveToBeginningOfDocumentAndModifySelection:"))
        );
        assert_eq!(
            page_chord("stage-smaller"),
            Some(PageChord::Command("moveToEndOfDocumentAndModifySelection:"))
        );
        // Back to chat is no page's chord: it must reach DMUX from a page that has the keyboard.
        assert_eq!(page_chord("back-to-chat"), None);
        for id in [
            "palette",
            "inspector",
            "lane-inbox",
            "search",
            "glance",
            "rail",
            "jump-waiting",

            "split-right",
            "split-down",

            "send-to-terminal",
            "settings",
            "quit",
            "",
            "Copy",
            "copy ",
        ] {
            assert_eq!(page_chord(id), None, "{id:?}");
        }
    }

    #[test]
    fn the_chord_table_names_each_id_once() {
        let mut ids: Vec<&str> = PAGE_CHORDS.iter().map(|(id, _)| *id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), PAGE_CHORDS.len());
    }

    #[test]
    fn every_page_command_is_one_action_selector() {
        // The mac module registers each name as a selector and sends it with
        // `tryToPerform:with:`, which passes one argument (the sender), so each
        // must be a one argument action: a plain name ending in its one colon.
        let mut commands = 0;
        for (id, chord) in PAGE_CHORDS {
            let PageChord::Command(selector) = chord else { continue };
            commands += 1;
            assert!(selector.ends_with(':'), "{id}: {selector:?}");
            assert_eq!(selector.matches(':').count(), 1, "{id}: {selector:?}");
            assert!(selector.len() > 1, "{id}: {selector:?}");
            assert!(
                selector.chars().all(|c| c.is_ascii_alphanumeric() || c == ':'),
                "{id}: {selector:?} holds a character no selector does"
            );
        }

        assert_eq!(commands, 4);

        assert_eq!(PAGE_CHORDS.len(), 27);
    }

    #[test]
    fn without_the_keyboard_on_a_page_every_chord_is_dmux_s() {
        // The first responder is DMUX's own page (a detached chat window, a
        // DMUX dialog's text field), the window itself, nothing, or a view in a
        // hidden tab: Copy must copy as it always has, never go to a browser view,
        // and the walks walk DMUX.
        for (id, _) in PAGE_CHORDS {
            assert_eq!(key_action(id, false), KeyAction::Dmux, "{id}");
        }
        assert_eq!(key_action("copy", false), KeyAction::Dmux);
        assert_eq!(key_action("palette", false), KeyAction::Dmux);
    }

    #[test]
    fn a_browser_page_with_the_keyboard_takes_its_chords() {
        assert_eq!(key_action("copy", true), KeyAction::PageCopy);
        assert_eq!(key_action("prev-agent", true), KeyAction::PageBack);
        assert_eq!(key_action("next-agent", true), KeyAction::PageForward);
    }

    #[test]
    fn cmd_f_on_a_page_opens_its_find_row_and_elsewhere_finds_in_the_chat() {

        assert_eq!(page_chord("find"), Some(PageChord::Find));
        assert_eq!(key_action("find", true), KeyAction::PageFind);
        // Anywhere else it is DMUX's own item, which finds in the lane's chat as the keydown always did.
        assert_eq!(key_action("find", false), KeyAction::Dmux);
        // The row is SIMUX's page's, so the act is an emit, after the closure has returned.
        assert!(!KeyAction::PageFind.acts_in_closure());
    }

    #[test]
    fn the_find_payload_names_a_checked_pane_and_is_never_a_menu_id() {
        assert_eq!(page_find_payload("browser-p1"), Some("page-find:browser-p1".to_string()));
        assert_eq!(page_find_payload("browser"), Some("page-find:browser".to_string()));
        let too_long = "x".repeat(65);
        for bad in ["", "../main", "a b", too_long.as_str()] {
            assert_eq!(page_find_payload(bad), None, "{bad:?}");
        }
        // No menu id holds a colon, so the payload can never be read as one.
        assert!(PAGE_FIND_PREFIX.ends_with(':'));
        for (id, _) in PAGE_CHORDS {
            assert!(!id.contains(':'), "{id}");
        }
    }

    #[test]
    fn a_find_asks_for_what_was_typed_and_nothing_for_nothing() {
        assert_eq!(find_text("harbour"), Some("harbour".to_string()));

        assert_eq!(find_text(" road "), Some(" road ".to_string()));
        assert_eq!(find_text(""), None);
        assert_eq!(find_text("   "), None);
        let long = "é".repeat(FIND_TEXT_MAX + 20);
        assert_eq!(find_text(&long).map(|t| t.chars().count()), Some(FIND_TEXT_MAX));
    }

    #[test]
    fn the_text_size_chords_zoom_a_page_and_keep_their_meaning_elsewhere() {
        assert_eq!(key_action("scale-up", true), KeyAction::PageZoom(ZoomStep::In));
        assert_eq!(key_action("scale-down", true), KeyAction::PageZoom(ZoomStep::Out));
        assert_eq!(key_action("scale-reset", true), KeyAction::PageZoom(ZoomStep::Reset));
        // In a terminal or the chat they are the text size, as before.
        for id in ["scale-up", "scale-down", "scale-reset"] {
            assert_eq!(key_action(id, false), KeyAction::Dmux, "{id}");
        }
        // The zoom is done in the tab's own closure, after the focused page's has returned, as Back is.
        assert!(!KeyAction::PageZoom(ZoomStep::In).acts_in_closure());
    }

    #[test]
    fn a_pop_up_s_page_takes_its_chords_as_a_tab_does() {
        // The pop up's page has the keyboard: copy, the editing commands, back and forward, zoom and print are its own.
        assert_eq!(popup_key_action("copy", true), KeyAction::PageCopy);
        assert_eq!(popup_key_action("prev-agent", true), KeyAction::PageBack);
        assert_eq!(popup_key_action("next-agent", true), KeyAction::PageForward);
        assert_eq!(popup_key_action("prev-project-agent", true), KeyAction::PageCommand("moveToBeginningOfDocument:"));
        assert_eq!(popup_key_action("scale-up", true), KeyAction::PageZoom(ZoomStep::In));
        assert_eq!(popup_key_action("print", true), KeyAction::PagePrint);
        // A pop up has no page bar, so Cmd+F finds nothing there and does not reach the chat behind it.
        assert_eq!(popup_key_action("find", true), KeyAction::Nothing);
        // Every chord of the table is answered: none falls through to SIMUX's window behind the pop up.
        for (id, _) in PAGE_CHORDS {
            assert_ne!(popup_key_action(id, true), KeyAction::Dmux, "{id}");
        }
    }

    #[test]
    fn a_pop_up_without_the_keyboard_on_its_page_lets_no_page_chord_act_behind_it() {
        for (id, _) in PAGE_CHORDS {
            assert_eq!(popup_key_action(id, false), KeyAction::Nothing, "{id}");
        }
        // An item that is no page chord is SIMUX's, as everywhere.
        for id in ["palette", "lane-inbox", "settings", "back-to-chat"] {
            assert_eq!(popup_key_action(id, true), KeyAction::Dmux, "{id}");
            assert_eq!(popup_key_action(id, false), KeyAction::Dmux, "{id}");
        }
        assert!(KeyAction::Nothing.acts_in_closure());
    }

    #[test]
    fn cmd_p_on_a_page_prints_it_and_elsewhere_does_nothing_of_the_page_s() {
        assert_eq!(page_chord("print"), Some(PageChord::Print));
        assert_eq!(key_action("print", true), KeyAction::PagePrint);
        // Without a page holding the keyboard the item is DMUX's, which has nothing to print.
        assert_eq!(key_action("print", false), KeyAction::Dmux);
        // The sheet is asked for in the tab's own closure, after the focused page's has returned, as Back is.
        assert!(!KeyAction::PagePrint.acts_in_closure());
    }

    #[test]
    fn a_page_zooms_in_steps_of_ten_from_fifty_to_three_hundred() {
        assert_eq!(zoom_after(100, ZoomStep::In), 110);
        assert_eq!(zoom_after(100, ZoomStep::Out), 90);
        assert_eq!(zoom_after(170, ZoomStep::Reset), 100);
        // Held at the limits, whatever the number of presses.
        let mut at = 100;
        for _ in 0..40 {
            at = zoom_after(at, ZoomStep::In);
        }
        assert_eq!(at, ZOOM_MAX_PERCENT);
        assert_eq!(ZOOM_MAX_PERCENT, 300);
        for _ in 0..40 {
            at = zoom_after(at, ZoomStep::Out);
        }
        assert_eq!(at, ZOOM_MIN_PERCENT);
        assert_eq!(ZOOM_MIN_PERCENT, 50);
        // Every stop on the way is on the grid of ten.
        let mut seen = vec![ZOOM_MIN_PERCENT];
        let mut z = ZOOM_MIN_PERCENT;
        while z < ZOOM_MAX_PERCENT {
            z = zoom_after(z, ZoomStep::In);
            seen.push(z);
        }
        assert_eq!(seen.len(), 26);
        assert!(seen.iter().all(|z| z % ZOOM_STEP_PERCENT == 0));
    }

    #[test]
    fn webkit_s_zoom_reads_onto_the_grid_and_back() {
        assert_eq!(zoom_percent(1.0), 100);
        assert_eq!(zoom_percent(1.0999), 110);
        assert_eq!(zoom_percent(1.24), 120);
        assert_eq!(zoom_percent(0.2), ZOOM_MIN_PERCENT);
        assert_eq!(zoom_percent(9.0), ZOOM_MAX_PERCENT);
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert_eq!(zoom_percent(bad), 100, "{bad}");
        }
        assert_eq!(page_zoom_of(110), 1.1);
        assert_eq!(page_zoom_of(10), 0.5);
        assert_eq!(page_zoom_of(900), 3.0);
        // Off the grid, a press moves from the nearest step.
        assert_eq!(zoom_after(104, ZoomStep::In), 110);
    }

    #[test]
    fn a_zoom_is_remembered_by_site_for_the_run() {
        assert_eq!(zoom_site("https://Harbourpost.news/city?x=1"), Some("harbourpost.news".to_string()));
        assert_eq!(zoom_site("http://harbourpost.news/other"), Some("harbourpost.news".to_string()));
        assert_eq!(zoom_site("http://localhost:3000/x"), Some("localhost:3000".to_string()));
        for none in ["about:blank", "file:///Users/x/a.html", "tauri://localhost/", ""] {
            assert_eq!(zoom_site(none), None, "{none}");
        }
        let mut memory = ZoomMemory::new();
        assert_eq!(memory.zoom_of("harbourpost.news"), 100);
        memory.remember("harbourpost.news", 150);
        memory.remember("example.org", 80);
        assert_eq!(memory.zoom_of("harbourpost.news"), 150);
        assert_eq!(memory.zoom_of("example.org"), 80);
        memory.remember("harbourpost.news", 130);
        assert_eq!(memory.zoom_of("harbourpost.news"), 130);
        // The page's own size forgets the site; a number past a limit is held at it.
        memory.remember("harbourpost.news", 100);
        assert_eq!(memory, {
            let mut only = ZoomMemory::new();
            only.remember("example.org", 80);
            only
        });
        memory.remember("big.test", 1000);
        assert_eq!(memory.zoom_of("big.test"), ZOOM_MAX_PERCENT);
    }

    #[test]
    fn a_walk_chord_on_a_page_is_its_editing_command() {
        assert_eq!(key_action("prev-project-agent", true), KeyAction::PageCommand("moveToBeginningOfDocument:"));
        assert_eq!(key_action("next-project-agent", true), KeyAction::PageCommand("moveToEndOfDocument:"));
        // And without the keyboard on a page, each walks DMUX as before.
        for id in ["prev-project-agent", "next-project-agent"] {
            assert_eq!(key_action(id, false), KeyAction::Dmux, "{id}");
        }
    }

    #[test]
    fn the_stage_s_two_chords_on_a_page_select_to_the_document_s_ends() {
        // Cmd+Shift+ArrowUp and Cmd+Shift+ArrowDown are DMUX's bigger and smaller for the page on a lane's stage.
        // While a browser page has the keyboard they are the Mac's own commands for those keys, sent to the
        // page's text field, and DMUX does nothing: the stage has no job while a web page is in front.
        assert_eq!(
            key_action("stage-bigger", true),
            KeyAction::PageCommand("moveToBeginningOfDocumentAndModifySelection:")
        );
        assert_eq!(
            key_action("stage-smaller", true),
            KeyAction::PageCommand("moveToEndOfDocumentAndModifySelection:")
        );
        // Each acts inside the closure, as every editing command does.
        assert!(key_action("stage-bigger", true).acts_in_closure());
        assert!(key_action("stage-smaller", true).acts_in_closure());
        // Without the keyboard on a page, each is DMUX's: the page on the stage grows or shrinks.
        for id in ["stage-bigger", "stage-smaller"] {
            assert_eq!(key_action(id, false), KeyAction::Dmux, "{id}");
        }
        // The two are not the project walk's commands with a new name: each selects, where those only move.
        assert_ne!(page_chord("stage-bigger"), page_chord("prev-project-agent"));
        assert_ne!(page_chord("stage-smaller"), page_chord("next-project-agent"));
        // They stand in the table beside the two rows Cmd+ArrowUp and Cmd+ArrowDown have there.
        let at = |id: &str| PAGE_CHORDS.iter().position(|(row, _)| *row == id);
        assert_eq!(at("stage-bigger"), at("next-project-agent").map(|i| i + 1));
        assert_eq!(at("stage-smaller"), at("stage-bigger").map(|i| i + 1));
    }

    #[test]
    fn only_copy_and_the_editing_commands_act_inside_the_closure() {
        assert!(KeyAction::PageCopy.acts_in_closure());
        assert!(KeyAction::PageCommand("moveToLeftEndOfLine:").acts_in_closure());
        // And nothing, which has nothing to do after it (the basics batch).
        assert!(KeyAction::Nothing.acts_in_closure());
        assert!(!KeyAction::PageFind.acts_in_closure());
        assert!(!KeyAction::PagePrint.acts_in_closure());
        // These go through a tauri dispatcher, so they wait for the closure to return.
        assert!(!KeyAction::Dmux.acts_in_closure());
        assert!(!KeyAction::PageBack.acts_in_closure());
        assert!(!KeyAction::PageForward.acts_in_closure());
    }

    #[test]
    fn a_closure_run_at_once_hands_its_decision_to_the_caller() {
        // The main thread order: tauri runs the closure inside with_webview,
        // then with_webview returns and the menu handler collects.
        let handoff = ChordHandoff::default();
        assert!(!handoff.decide(KeyAction::Dmux), "the caller is still there, so the closure must not act");
        assert_eq!(handoff.collect(), Some(KeyAction::Dmux));
        assert_eq!(handoff.collect(), None, "a decision is acted on once");
    }

    #[test]
    fn a_queued_closure_acts_itself_because_the_caller_has_left() {
        // The other order: with_webview returned before the closure ran.
        let handoff = ChordHandoff::default();
        assert_eq!(handoff.collect(), None);
        assert!(handoff.decide(KeyAction::PageBack), "nobody is left to act, so the closure must");
    }

    #[test]
    fn every_other_item_stays_dmux_s_wherever_the_keyboard_is() {

        for id in ["palette", "lane-inbox", "jump-waiting", "settings", "send-to-terminal"] {
            assert_eq!(key_action(id, false), KeyAction::Dmux, "{id}");
            assert_eq!(key_action(id, true), KeyAction::Dmux, "{id}");
        }
    }

    #[test]
    fn a_base64_png_data_url_decodes() {
        let file = parse_data_url("data:image/png;base64,iVBORw0KGgo=").expect("a png");
        assert_eq!(file.media_type, "image/png");
        assert_eq!(file.bytes, vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    }

    #[test]
    fn a_percent_encoded_svg_data_url_decodes() {
        let file = parse_data_url("data:image/svg+xml;charset=utf-8,%3Csvg%20a%3D'1'%2F%3E").expect("an svg");
        assert_eq!(file.media_type, "image/svg+xml");
        assert_eq!(file.bytes, b"<svg a='1'/>".to_vec());
    }

    #[test]
    fn a_web_page_data_url_is_refused() {
        let err = parse_data_url("data:text/html;base64,PGI+aGk8L2I+").expect_err("html opens, never saves");
        assert!(err.ends_with('.') && !err.contains("text/html"), "{err}");
    }

    #[test]
    fn a_malformed_data_url_is_refused() {
        for bad in ["", "data:", "data:image/png;base64", "https://x.test/a.png", "data:image/png;base64,@@@", "data:image/png,%zz", "data:nonsense,abc"] {
            assert!(parse_data_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_file_over_fifty_megabytes_is_refused_in_one_plain_sentence() {
        let big = format!("data:application/pdf;base64,{}", "A".repeat(DATA_URL_MAX_BYTES / 3 * 4 + 8));
        let err = parse_data_url(&big).expect_err("too big");
        assert_eq!(err, "That file is larger than the 50 MB SIMUX saves from a page.");
        let pct = format!("data:application/pdf,{}", "a".repeat(DATA_URL_MAX_BYTES + 1));
        assert!(parse_data_url(&pct).is_err());
    }

    #[test]
    fn a_data_file_is_named_from_its_media_type() {
        assert_eq!(name_for_media_type("image/png"), "download.png");
        assert_eq!(name_for_media_type("image/jpeg"), "download.jpg");
        assert_eq!(name_for_media_type("IMAGE/SVG+XML"), "download.svg");
        assert_eq!(name_for_media_type("application/pdf"), "download.pdf");
        assert_eq!(name_for_media_type("application/zip"), "download.bin");
    }

    /// Every tab chord id, with the act it means.
    fn tab_chords() -> Vec<(String, TabKey)> {
        let mut rows = vec![
            ("new-terminal".to_string(), TabKey::New),
            ("close".to_string(), TabKey::Close),
            ("reopen-tab".to_string(), TabKey::Reopen),
            ("reload-page".to_string(), TabKey::Reload),
            ("next-tab".to_string(), TabKey::Next),
            ("prev-tab".to_string(), TabKey::Prev),
        ];
        for n in 1..=9u8 {
            rows.push((format!("tab-{n}"), TabKey::Pick(n)));
        }
        rows
    }

    #[test]
    fn every_tab_chord_is_a_page_chord() {
        for (id, key) in tab_chords() {
            assert_eq!(page_chord(&id), Some(PageChord::Tab(key)), "{id}");
        }
        assert_eq!(tab_chords().len(), 15);
    }

    #[test]
    fn a_tab_chord_is_a_tab_act_only_while_a_page_has_the_keyboard() {
        for (id, key) in tab_chords() {
            assert_eq!(key_action(&id, true), KeyAction::PageTab(key), "{id}");
            assert_eq!(key_action(&id, false), KeyAction::Dmux, "{id}");
            assert!(!key_action(&id, true).acts_in_closure(), "{id}");
        }
        assert!(!KeyAction::PageTab(TabKey::New).acts_in_closure());
    }

    #[test]
    fn a_pop_up_has_no_tabs_so_every_tab_chord_is_nothing_there() {
        for (id, _) in tab_chords() {
            assert_eq!(popup_key_action(&id, true), KeyAction::Nothing, "{id}");
            assert_eq!(popup_key_action(&id, false), KeyAction::Nothing, "{id}");
        }
    }

    #[test]
    fn the_tab_payload_follows_the_contract() {
        let want = [
            (TabKey::New, "new"),
            (TabKey::Close, "close"),
            (TabKey::Reopen, "reopen"),
            (TabKey::Reload, "reload"),
            (TabKey::Next, "next"),
            (TabKey::Prev, "prev"),
            (TabKey::Pick(1), "pick-1"),
            (TabKey::Pick(2), "pick-2"),
            (TabKey::Pick(3), "pick-3"),
            (TabKey::Pick(4), "pick-4"),
            (TabKey::Pick(5), "pick-5"),
            (TabKey::Pick(6), "pick-6"),
            (TabKey::Pick(7), "pick-7"),
            (TabKey::Pick(8), "pick-8"),
            // Cmd+9 is the LAST tab, as in Safari and Chrome.
            (TabKey::Pick(9), "pick-9"),
        ];
        for (key, word) in want {
            assert_eq!(page_tab_payload("browser-p1", key), Some(format!("page-tab:{word}:browser-p1")), "{word}");
        }
        assert_eq!(page_tab_payload("browser", TabKey::Next), Some("page-tab:next:browser".to_string()));
        let too_long = "x".repeat(65);
        for bad in ["", "../main", "a b", "a:b", too_long.as_str()] {
            assert_eq!(page_tab_payload(bad, TabKey::New), None, "{bad:?}");
        }
        assert_eq!(page_tab_payload("browser", TabKey::Pick(0)), None);
        assert_eq!(page_tab_payload("browser", TabKey::Pick(10)), None);
        assert!(PAGE_TAB_PREFIX.ends_with(':'));
        assert_ne!(PAGE_TAB_PREFIX, PAGE_FIND_PREFIX);
    }

    /// Command W in a browser's own window closes its shown tab, whatever holds
    /// the keyboard there; any other window, or one that holds no page, closes.
    #[test]
    fn command_w_in_a_browsers_own_window_is_a_tab_close() {
        assert_eq!(
            window_close_payload("webwin-browser-p1", Some("browser-p1")),
            Some("page-tab:close:browser-p1".to_string())
        );
        assert_eq!(window_close_payload("webwin-browser", Some("browser")), Some("page-tab:close:browser".to_string()));
        // A window that holds no page any more, or another pane's, is closed as before.
        assert_eq!(window_close_payload("webwin-browser-p1", None), None);
        assert_eq!(window_close_payload("webwin-browser-p1", Some("browser-p2")), None);
        // Main, a chat window, a page window and a pop up are never a tab close.
        for window in ["main", "chat-p1", "page-1", "popup-1", "webwin-", "browser-p1"] {
            assert_eq!(window_close_payload(window, Some("browser-p1")), None, "{window}");
        }
        assert_eq!(window_close_payload("webwin-a:b", Some("a:b")), None);
    }
}
