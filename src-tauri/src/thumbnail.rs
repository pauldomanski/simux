use dmux_pty::thumbnail::{self, Location, Thumbnail};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn file_thumbnail(
    app: AppHandle,
    location: Location,
    size: Option<u32>,
    force: Option<bool>,
    known_revision: Option<String>,
) -> Result<Thumbnail, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "Preview cache unavailable")?
        .join("thumbnails/v1");
    tauri::async_runtime::spawn_blocking(move || {
        thumbnail::file_thumbnail(
            &root,
            &location,
            size.unwrap_or(480),
            force.unwrap_or(false),
            known_revision.as_deref(),
        )
    })
    .await
    .map_err(|_| "Preview worker unavailable".into())
}
