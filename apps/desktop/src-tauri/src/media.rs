use crate::{spaces, transfer};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use std::{
    fs::File,
    path::{Path as FsPath, PathBuf},
    sync::Arc,
};
use tokio::sync::Mutex;

pub(crate) fn inline_mime(path: &FsPath) -> Option<&'static str> {
    let mime = crate::protocol::content_type(path);
    (mime.starts_with("image/") || mime.starts_with("video/")).then_some(mime)
}

struct Preview {
    id: String,
    file: File,
    path: PathBuf,
    mime: &'static str,
}

#[derive(Default)]
pub(crate) struct DesktopMedia {
    local: tokio::sync::OnceCell<LocalMedia>,
}

struct LocalMedia {
    port: u16,
    current: Arc<Mutex<Option<Preview>>>,
}

impl DesktopMedia {
    async fn listener(&self) -> Result<&LocalMedia, String> {
        self.local.get_or_try_init(|| async {
            // Do not share the LAN or DLNA listener: desktop previews stay on loopback.
            let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await.map_err(|e| e.to_string())?;
            let port = listener.local_addr().map_err(|e| e.to_string())?.port();
            let current = Arc::new(Mutex::new(None));
            let router = Router::new().route("/preview/{id}", get(stream)).with_state(current.clone());
            tauri::async_runtime::spawn(async move { let _ = axum::serve(listener, router).await; });
            Ok(LocalMedia { port, current })
        }).await
    }
}

async fn stream(State(current): State<Arc<Mutex<Option<Preview>>>>, Path(id): Path<String>, headers: HeaderMap) -> Response {
    let Some((file, mime)) = current.lock().await.as_ref().filter(|preview| preview.id == id).and_then(|preview| {
        // A separate handle is necessary for every request (try_clone shares the seek offset).
        let file = windows_reopen(&preview.file).ok()?;
        Some((file, preview.mime))
    }) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut response = match transfer::file_response(file, String::new(), mime, false, &headers).await {
        Ok(response) => response,
        Err(error) => error.into_response(),
    };
    response.headers_mut().insert(header::REFERRER_POLICY, "no-referrer".parse().unwrap());
    response
}

fn windows_reopen(file: &File) -> std::io::Result<File> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use windows_sys::Win32::{
        Foundation::{GENERIC_READ, INVALID_HANDLE_VALUE},
        Storage::FileSystem::{ReOpenFile, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE},
    };
    // Reopen the already validated file rather than resolving its path again.
    let handle = unsafe { ReOpenFile(file.as_raw_handle(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 0) };
    if handle == INVALID_HANDLE_VALUE { return Err(std::io::Error::last_os_error()); }
    Ok(unsafe { File::from_raw_handle(handle) })
}

#[derive(serde::Serialize)]
pub(crate) struct Source {
    id: String,
    url: String,
}

#[tauri::command]
pub(crate) async fn desktop_media_open(app: tauri::AppHandle, mount_id: String, path: String) -> Result<Source, String> {
    use tauri::Manager;
    let state = app.state::<DesktopMedia>();
    let local = state.listener().await?;
    // Serialize source changes so a slower, older request cannot replace the new one.
    let mut current = local.current.lock().await;
    let handle = app.clone();
    let preview = tauri::async_runtime::spawn_blocking(move || {
        let spaces = crate::local_spaces(&handle.state::<crate::Host>())?;
        let mount = spaces.mount(&mount_id, false).map_err(|error| error.message())?;
        let absolute = spaces::existing(&mount.root, &path).map_err(|error| error.message())?;
        let mime = inline_mime(&absolute).ok_or("此文件格式暂不支持预览。")?;
        let file = File::open(&absolute).map_err(|_| "无法读取媒体文件。")?;
        if !file.metadata().map_err(|_| "无法读取媒体文件。")?.is_file() {
            return Err("所选项目不是文件。".into());
        }
        let _ = spaces.record_view(&mount.id, &path);
        Ok::<_, String>(Preview { id: uuid::Uuid::new_v4().to_string(), file, path: absolute, mime })
    }).await.map_err(|e| e.to_string())??;
    let id = preview.id.clone();
    let url = format!("http://127.0.0.1:{}/preview/{id}", local.port);
    *current = Some(preview);
    Ok(Source { id, url })
}

#[tauri::command]
pub(crate) async fn desktop_media_close(state: tauri::State<'_, DesktopMedia>, id: String) -> Result<(), String> {
    if let Some(local) = state.local.get() {
        let mut current = local.current.lock().await;
        if current.as_ref().is_some_and(|preview| preview.id == id) { *current = None; }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn desktop_media_reveal(state: tauri::State<'_, DesktopMedia>, id: String) -> Result<(), String> {
    let local = state.local.get().ok_or("媒体预览已关闭。")?;
    let path = local.current.lock().await.as_ref().filter(|preview| preview.id == id)
        .map(|preview| preview.path.clone()).ok_or("媒体预览已关闭。")?;
    // Let Explorer select the file without opening or executing it.
    use std::os::windows::process::CommandExt;
    std::process::Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", crate::display_path(&path)))
        .spawn().map_err(|_| "无法打开文件所在位置。".to_owned())?;
    Ok(())
}
