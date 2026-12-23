//! Only app-owned pages may request local assets.

use std::borrow::Cow;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};

use http::{header::*, status::StatusCode, Request, Response};
use http_range::HttpRange;
use tauri::path::SafePathBuf;
use tauri::utils::mime_type::MimeType;
use tauri::{Manager, Runtime, UriSchemeContext};

/// The name tauri's own asset protocol answers to. DMUX's pages ask for
/// `asset://localhost/...` through `convertFileSrc`, so it must be this.
pub const SCHEME: &str = "asset";

/// The one origin every webview this serves is on: DMUX's own page.
///
/// `tauri://localhost` in a built app on the Mac, and the dev server's origin
/// under `npm run app:dev`, which is how tauri answers the same question for
/// its main window.
pub fn app_origin<R: Runtime>(app: &tauri::AppHandle<R>) -> String {
    if tauri::is_dev() {
        if let Some(url) = &app.config().build.dev_url {
            return url.origin().ascii_serialization();
        }
    }
    "tauri://localhost".to_string()
}

/// The handler `tauri::Builder::register_uri_scheme_protocol` is given.
pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    if !dmux_webtab::reads_app_assets(ctx.webview_label()) {
        // No CORS header, no body, nothing to learn from but the refusal.
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Cow::Borrowed(&[][..]))
            .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..])));
    }
    let app = ctx.app_handle();
    let origin = app_origin(app);
    let scope = app.asset_protocol_scope();
    match get_response(request, &scope, &origin) {
        Ok(response) => response,
        Err(e) => Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .header(CONTENT_TYPE, "text/plain")
            .header("Access-Control-Allow-Origin", &origin)
            .body(Cow::Owned(e.to_string().into_bytes()))
            .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..]))),
    }
}

/// Folders the page may never read from, wherever they sit: keys, cloud and
/// provider sign ins, and every program's own settings.
const DENIED_FOLDERS: [&str; 6] = [".ssh", ".aws", ".gnupg", ".config", ".claude", ".codex"];

/// Whether a path is one the asset protocol refuses whatever the scope says:
/// any part of it is a denied folder, it runs through Library/Keychains, or
/// the file is a dot env file (`.env`, `.env.local` and so on). The Mac's disk
/// ignores case, so the test does too.
pub fn is_denied(path: &std::path::Path) -> bool {
    let parts: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            std::path::Component::Normal(part) => Some(part.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect();
    if parts.iter().any(|part| DENIED_FOLDERS.contains(&part.as_str())) {
        return true;
    }
    if parts.windows(2).any(|pair| pair[0] == "library" && pair[1] == "keychains") {
        return true;
    }
    parts.last().is_some_and(|name| name == ".env" || name.starts_with(".env."))
}

/// Whether a folder or file may be opened to the asset protocol at run time.
///
/// `asked` is the path as the page named it and `real` the same path with every
/// link resolved. Only a folder or file inside the person's home folder, or on
/// a disk under /Volumes, may open; never the home folder itself or a folder
/// above it, and never a denied path, however it is reached.
pub fn allowable(asked: &std::path::Path, real: &std::path::Path, home: Option<&std::path::Path>) -> Result<(), &'static str> {
    if !asked.is_absolute() || !real.is_absolute() {
        return Err("the path is not absolute");
    }
    if is_denied(asked) || is_denied(real) {
        return Err("the path is a private folder or a secrets file");
    }
    let on_volume = real.starts_with("/Volumes") && real.components().count() > 3;
    match home {
        Some(home) if real.starts_with(home) && real != home => Ok(()),
        _ if on_volume => Ok(()),
        _ => Err("only folders and files inside the home folder or on a disk may open"),
    }
}

/// Open one folder (with everything in it) or one file to the asset protocol:
/// a project folder the person added, or a picture or file an agent's note
/// names. The configured scope holds only the app's own data, cache and
/// temporary files; this is the only other way in, and it keeps every rule of
/// [`allowable`].
#[tauri::command]
pub fn asset_allow<R: Runtime>(app: tauri::AppHandle<R>, path: String) -> Result<(), String> {
    let asked = std::path::PathBuf::from(&path);
    let real = std::fs::canonicalize(&asked).map_err(|e| e.to_string())?;
    let home = app.path().home_dir().ok();
    allowable(&asked, &real, home.as_deref()).map_err(str::to_string)?;
    let scope = app.asset_protocol_scope();
    if real.is_dir() {
        scope.allow_directory(&real, true).map_err(|e| e.to_string())
    } else {
        scope.allow_file(&real).map_err(|e| e.to_string())
    }
}

fn get_response(
    request: Request<Vec<u8>>,
    scope: &tauri::scope::fs::Scope,
    window_origin: &str,
) -> Result<Response<Cow<'static, [u8]>>, Box<dyn std::error::Error>> {
    // skip leading `/`
    let raw = request.uri().path().as_bytes();
    let raw = if raw.is_empty() { raw } else { &raw[1..] };
    let path = percent_encoding::percent_decode(raw)
        .decode_utf8_lossy()
        .to_string();

    let mut resp = Response::builder().header("Access-Control-Allow-Origin", window_origin);

    if let Err(e) = SafePathBuf::new(path.clone().into()) {
        eprintln!("dmux: asset protocol path \"{path}\" is not valid: {e}");
        return resp.status(403).body(Vec::new().into()).map_err(Into::into);
    }

    if !scope.is_allowed(&path) {
        eprintln!("dmux: asset protocol not configured to allow the path: {path}");
        return resp.status(403).body(Vec::new().into()).map_err(Into::into);
    }

    // Whatever the scope allows, sign ins, keys and secrets are never served,
    // by the path asked for or by the file a link in it leads to.
    let real = std::fs::canonicalize(&path).ok();
    if is_denied(std::path::Path::new(&path)) || real.as_deref().is_some_and(is_denied) {
        eprintln!("dmux: asset protocol refuses a private path: {path}");
        return resp.status(403).body(Vec::new().into()).map_err(Into::into);
    }

    let mut file = match File::open(path.clone()) {
        Ok(file) => file,
        Err(e) => {
            return if e.kind() == std::io::ErrorKind::NotFound {
                resp.status(404).body(Vec::new().into()).map_err(Into::into)
            } else if e.kind() == std::io::ErrorKind::PermissionDenied {
                resp.status(403).body(Vec::new().into()).map_err(Into::into)
            } else {
                Err(e.into())
            };
        }
    };

    let len = file.metadata()?.len();
    let (mime_type, read_bytes) = {
        // get file mime type
        let nbytes = len.min(8192);
        let mut magic_buf = Vec::with_capacity(nbytes as usize);
        (&mut file).take(nbytes).read_to_end(&mut magic_buf)?;
        file.rewind()?;
        (
            MimeType::parse(&magic_buf, &path),
            // return the `magic_bytes` if we read the whole file
            // to avoid reading it again later if this is not a range request
            if len < 8192 { Some(magic_buf) } else { None },
        )
    };

    resp = resp.header(CONTENT_TYPE, &mime_type);

    // handle 206 (partial range) http requests
    let response = if let Some(range_header) = request
        .headers()
        .get("range")
        .and_then(|r| r.to_str().map(|r| r.to_string()).ok())
    {
        resp = resp.header(ACCEPT_RANGES, "bytes");
        resp = resp.header(ACCESS_CONTROL_EXPOSE_HEADERS, "content-range");

        let not_satisfiable = || {
            Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(CONTENT_RANGE, format!("bytes */{len}"))
                .body(Vec::new().into())
                .map_err(Into::into)
        };

        // parse range header
        let ranges = if let Ok(ranges) = HttpRange::parse(&range_header, len) {
            ranges
                .iter()
                // map the output to spec range <start-end>, example: 0-499
                .map(|r| (r.start, r.start + r.length - 1))
                .collect::<Vec<_>>()
        } else {
            return not_satisfiable();
        };

        /// The Maximum bytes we send in one range
        const MAX_LEN: u64 = 1000 * 1024;

        // single-part range header
        if ranges.len() == 1 {
            let &(start, mut end) = ranges.first().unwrap();

            // check if a range is not satisfiable
            if start >= len || end >= len || end < start {
                return not_satisfiable();
            }

            // adjust end byte for MAX_LEN
            end = start + (end - start).min(len - start).min(MAX_LEN - 1);

            // calculate number of bytes needed to be read
            let nbytes = end + 1 - start;

            let buf = {
                let mut buf = Vec::with_capacity(nbytes as usize);
                file.seek(SeekFrom::Start(start))?;
                file.take(nbytes).read_to_end(&mut buf)?;
                buf
            };

            resp = resp.header(CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
            resp = resp.header(CONTENT_LENGTH, end + 1 - start);
            resp = resp.status(StatusCode::PARTIAL_CONTENT);
            resp.body(buf.into())
        } else {
            let ranges = ranges
                .iter()
                .filter_map(|&(start, mut end)| {
                    // filter out unsatisfiable ranges
                    if start >= len || end >= len || end < start {
                        None
                    } else {
                        // adjust end byte for MAX_LEN
                        end = start + (end - start).min(len - start).min(MAX_LEN - 1);
                        Some((start, end))
                    }
                })
                .collect::<Vec<_>>();

            let boundary = random_boundary();
            let boundary_sep = format!("\r\n--{boundary}\r\n");
            let boundary_closer = format!("\r\n--{boundary}\r\n");

            resp = resp.header(
                CONTENT_TYPE,
                format!("multipart/byteranges; boundary={boundary}"),
            );

            let buf = {
                // multi-part range header
                let mut buf = Vec::new();

                for (start, end) in ranges {
                    // a new range is being written, write the range boundary
                    buf.write_all(boundary_sep.as_bytes())?;

                    // write the needed headers `Content-Type` and `Content-Range`
                    buf.write_all(format!("{CONTENT_TYPE}: {mime_type}\r\n").as_bytes())?;
                    buf.write_all(format!("{CONTENT_RANGE}: bytes {start}-{end}/{len}\r\n").as_bytes())?;

                    // write the separator to indicate the start of the range body
                    buf.write_all("\r\n".as_bytes())?;

                    // calculate number of bytes needed to be read
                    let nbytes = end + 1 - start;

                    let mut local_buf = Vec::with_capacity(nbytes as usize);
                    file.seek(SeekFrom::Start(start))?;
                    (&mut file).take(nbytes).read_to_end(&mut local_buf)?;
                    buf.extend_from_slice(&local_buf);
                }
                // all ranges have been written, write the closing boundary
                buf.write_all(boundary_closer.as_bytes())?;

                buf
            };
            resp.body(buf.into())
        }
    } else if request.method() == http::Method::HEAD {
        // if the HEAD method is used, we should not return a body
        resp = resp.header(CONTENT_LENGTH, len);
        resp.body(Vec::new().into())
    } else {
        // avoid reading the file if we already read it
        // as part of mime type detection
        let buf = if let Some(b) = read_bytes {
            b
        } else {
            let mut local_buf = Vec::with_capacity(len as usize);
            file.read_to_end(&mut local_buf)?;
            local_buf
        };
        resp = resp.header(CONTENT_LENGTH, len);
        resp.body(buf.into())
    };

    response.map_err(Into::into)
}

fn random_boundary() -> String {
    let mut x = [0_u8; 30];
    // A boundary only has to be absent from the parts it separates; a clock
    // mixed through a counter is enough when the system source is unavailable.
    if getrandom::fill(&mut x).is_err() {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in x.iter_mut().enumerate() {
            *b = (seed >> ((i % 16) * 8)) as u8 ^ (i as u8).wrapping_mul(151);
        }
    }
    x.iter().map(|b| format!("{b:x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The address DMUX's pages ask for: tauri's `convertFileSrc` puts the
    /// whole path, slashes included, through `encodeURIComponent` after one
    /// slash, and the handler takes that one slash off before it decodes.
    fn request(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let encoded = percent_encoding::utf8_percent_encode(path, percent_encoding::NON_ALPHANUMERIC);
        let mut builder = Request::builder().uri(format!("asset://localhost/{encoded}"));
        if let Some(range) = range {
            builder = builder.header("range", range);
        }
        builder.body(Vec::new()).unwrap()
    }

    fn scope_for(dir: &std::path::Path) -> tauri::scope::fs::Scope {
        let app = tauri::test::mock_app();
        let scope = app.asset_protocol_scope();
        scope.allow_directory(dir, true).expect("the test folder can be allowed");
        scope
    }

    #[test]
    fn a_file_in_scope_is_served_whole_with_its_type_and_the_app_origin() {
        let dir = std::env::temp_dir().join(format!("dmux-assetguard-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.txt");
        std::fs::write(&file, b"hello user").unwrap();
        let scope = scope_for(&dir);
        let path = file.display().to_string();

        let whole = get_response(request(&path, None), &scope, "tauri://localhost").unwrap();
        assert_eq!(whole.status(), StatusCode::OK);
        assert_eq!(whole.headers()["Access-Control-Allow-Origin"], "tauri://localhost");
        assert_eq!(&whole.body()[..], b"hello user");

        let part = get_response(request(&path, Some("bytes=0-4")), &scope, "tauri://localhost").unwrap();
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(&part.body()[..], b"hello");
        assert_eq!(part.headers()[CONTENT_RANGE], "bytes 0-4/10");

        let outside = get_response(request("/etc/hostname", None), &scope, "tauri://localhost").unwrap();
        assert_eq!(outside.status(), StatusCode::FORBIDDEN);

        let traversal = get_response(request(&format!("{}/../x", dir.display()), None), &scope, "tauri://localhost").unwrap();
        assert_eq!(traversal.status(), StatusCode::FORBIDDEN);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn private_folders_and_env_files_are_denied_wherever_they_sit() {
        for path in [
            "/Users/sam/.ssh/id_ed25519",
            "/Users/sam/.aws/credentials",
            "/Users/sam/.gnupg/private-keys-v1.d/x.key",
            "/Users/sam/.config/gh/hosts.yml",
            "/Users/sam/.claude/.credentials.json",
            "/Users/sam/.codex/auth.json",
            "/Users/sam/Library/Keychains/login.keychain-db",
            "/Users/sam/work/site/.env",
            "/Users/sam/work/site/.env.local",
            "/Users/sam/work/site/.claude/settings.json",
            "/Users/sam/.SSH/id_rsa",
            "/Users/sam/library/KEYCHAINS/login.keychain-db",
            "/Users/sam/work/.ENV",
        ] {
            assert!(is_denied(std::path::Path::new(path)), "{path}");
        }
        for path in [
            "/Users/sam/work/site/index.html",
            "/Users/sam/Pictures/beach.png",
            "/Users/sam/work/site/.envelope.png",
            "/Users/sam/work/site/env/notes.md",
            "/Users/sam/Library/Caches/x.png",
            "/Users/sam/work/config/app.json",
        ] {
            assert!(!is_denied(std::path::Path::new(path)), "{path}");
        }
    }

    #[test]
    fn a_denied_file_is_refused_even_inside_the_scope_and_through_a_link() {
        let dir = std::env::temp_dir().join(format!("dmux-assetguard-deny-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".ssh")).unwrap();
        std::fs::write(dir.join(".ssh").join("id_ed25519"), b"secret").unwrap();
        std::fs::write(dir.join(".env"), b"TOKEN=secret").unwrap();
        std::fs::write(dir.join("ok.txt"), b"fine").unwrap();
        let scope = scope_for(&dir);
        let ask = |p: std::path::PathBuf| {
            get_response(request(&p.display().to_string(), None), &scope, "tauri://localhost").unwrap()
        };
        assert_eq!(ask(dir.join(".ssh").join("id_ed25519")).status(), StatusCode::FORBIDDEN);
        assert_eq!(ask(dir.join(".env")).status(), StatusCode::FORBIDDEN);
        assert_eq!(ask(dir.join("ok.txt")).status(), StatusCode::OK);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join(".ssh").join("id_ed25519"), dir.join("innocent.txt")).unwrap();
            assert_eq!(ask(dir.join("innocent.txt")).status(), StatusCode::FORBIDDEN);
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_config_scope_denies_the_same_folders() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let scope = &conf["app"]["security"]["assetProtocol"]["scope"];
        let deny: Vec<&str> = scope["deny"].as_array().unwrap().iter().filter_map(|v| v.as_str()).collect();
        for folder in DENIED_FOLDERS {
            assert!(deny.contains(&format!("$HOME/{folder}/**").as_str()), "{folder}");
        }
        assert!(deny.contains(&"$HOME/Library/Keychains/**"));
        assert!(deny.contains(&"**/.env") && deny.contains(&"**/.env.*"));
    }

    #[test]
    fn a_run_time_allow_opens_only_folders_inside_home_or_on_a_disk() {
        use std::path::Path;
        let home = Path::new("/Users/sam");
        let ok = |p: &str| allowable(Path::new(p), Path::new(p), Some(home));
        assert!(ok("/Users/sam/Documents/The Bakery").is_ok());
        assert!(ok("/Users/sam/Documents/The Bakery/menu.png").is_ok());
        assert!(ok("/Volumes/Work/Garden Studio").is_ok());
        assert!(ok("/Users/sam").is_err(), "the home folder itself never opens");
        assert!(ok("/Users").is_err(), "a folder above home never opens");
        assert!(ok("/").is_err());
        assert!(ok("/etc").is_err());
        assert!(ok("/Volumes/Work").is_err(), "a whole disk never opens");
        assert!(ok("/Users/other/Documents").is_err(), "another person's home never opens");
        assert!(ok("Documents/The Bakery").is_err(), "a relative path never opens");
        for denied in [
            "/Users/sam/.ssh", "/Users/sam/.aws/credentials", "/Users/sam/.gnupg", "/Users/sam/.config/gh",
            "/Users/sam/.claude", "/Users/sam/.codex/auth.json", "/Users/sam/Library/Keychains",
            "/Users/sam/Documents/The Bakery/.env", "/Users/sam/Documents/The Bakery/.env.local",
        ] {
            assert!(ok(denied).is_err(), "{denied} must never open");
        }
        // A link inside the project that resolves into a denied folder is refused by where it resolves.
        assert!(allowable(Path::new("/Users/sam/Documents/p/keys"), Path::new("/Users/sam/.ssh"), Some(home)).is_err());
    }

    #[test]
    fn the_config_scope_no_longer_opens_the_whole_home_folder() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let allow: Vec<&str> = conf["app"]["security"]["assetProtocol"]["scope"]["allow"]
            .as_array().unwrap().iter().filter_map(|v| v.as_str()).collect();
        assert!(!allow.iter().any(|a| a.starts_with("$HOME")), "{allow:?}");
        assert!(allow.contains(&"$APPLOCALDATA/**"));
    }

    #[test]
    fn the_boundary_is_never_empty() {
        assert!(random_boundary().len() >= 30);
    }
}
