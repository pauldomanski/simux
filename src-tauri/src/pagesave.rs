use std::io::Write;
use std::path::{Path, PathBuf};

use dmux_webtab as policy;
use tauri::{AppHandle, Manager, Runtime, Webview};

/// The save door for a file a page carried in its own address (a `data:` URL
/// the link router turned away from every open door). Decodes it, writes it
/// under the Downloads folder read at run time (an existing name gets the
/// same suffix page tab downloads use) and answers the path it wrote.
/// Errors are one plain sentence.
#[tauri::command]
pub fn save_data_url<R: Runtime>(app: AppHandle<R>, webview: Webview<R>, url: String, name: Option<String>) -> Result<String, String> {
    // Only DMUX's own windows ask; a browser tab's page never does.
    if policy::is_page_label(webview.label()) {
        return Err("A web page cannot save files that way.".to_string());
    }
    let file = policy::parse_data_url(&url)?;
    let dir = app
        .path()
        .download_dir()
        .map_err(|_| "There is no Downloads folder to save that file in.".to_string())?;
    let suggested = save_name(name.as_deref(), &file.media_type);
    let target = save_new_download(&dir, &suggested, &file.bytes)?;
    crate::quarantine::mark(&target);
    Ok(target.display().to_string())
}

fn save_new_download(dir: &Path, suggested: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    for _ in 0..16 {
        let target = policy::download_target(dir, suggested, |p| p.exists());
        if let Some(sentence) = dmux_pty::press_wall::copy_downloads_refusal(&target) {
            return Err(sentence);
        }
        match std::fs::File::create_new(&target) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes) {
                    let _ = std::fs::remove_file(&target);
                    return Err(format!("Could not save the download. {e}"));
                }
                return Ok(target);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && target.is_symlink() => {
                return Err("The download name belongs to a symbolic link.".into());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Could not save the download. {e}")),
        }
    }
    Err("Could not reserve a free download name.".into())
}

/// The name a saved file gets: the page's own name for it, cleaned, else one from the media type.
fn save_name(name: Option<&str>, media_type: &str) -> String {
    match name.map(str::trim) {
        Some(given) if !given.is_empty() => policy::download_name(given),
        _ => policy::name_for_media_type(media_type).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::save_name;

    #[test]
    fn a_given_name_is_cleaned_and_replaces_the_media_type_name() {
        assert_eq!(save_name(Some("../art/post.png"), "image/jpeg"), "post.png");
        assert_eq!(save_name(Some("  "), "image/png"), "download.png");
        assert_eq!(save_name(None, "application/pdf"), "download.pdf");
    }

    #[test]
    fn a_page_save_leaves_an_existing_link_intact() {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("simux-page-save-{}-{stamp}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let outside = root.join("missing");
        let link = root.join("report.txt");
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        assert!(super::save_new_download(&root, "report.txt", b"report").is_err());
        let saved = super::save_new_download(&root, "notes.txt", b"report").unwrap();
        assert_eq!(std::fs::read(saved).unwrap(), b"report");
        assert!(link.is_symlink());
        assert!(!outside.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    /// The command's name is one string held in two languages, and the app registers it.
    #[test]
    fn the_webview_and_the_app_name_the_same_command() {
        assert!(include_str!("../../src/lib/webLink.ts").contains("invoke<string>('save_data_url'"));
        assert!(include_str!("app.rs").contains("pagesave::save_data_url"));
    }
}
