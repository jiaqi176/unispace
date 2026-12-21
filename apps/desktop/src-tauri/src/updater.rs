use std::{
    sync::Mutex as ProgressMutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

const MAIN_WINDOW: &str = "main";
const CHECK_REQUESTED: &str = "update-check-requested";
const INSTALL_PROGRESS: &str = "update-install-progress";
const BUSY: &str = "正在检查或安装更新，请稍候。";
const INSTALL_ERROR: &str = "无法启动更新安装程序。主机服务可能已暂停，请恢复服务后重试，或前往 GitHub Releases 手动下载。";

#[derive(Default)]
pub(crate) struct DesktopUpdater(Mutex<UpdateState>);

#[derive(Default)]
struct UpdateState {
    startup_checked: bool,
    available: Option<Update>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateInfo {
    current_version: String,
    version: String,
    notes: String,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum InstallStage {
    Downloading,
    Verifying,
    Preparing,
    Installing,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress<'a> {
    version: &'a str,
    stage: InstallStage,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

fn emit_progress(
    app: &AppHandle,
    version: &str,
    stage: InstallStage,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
) {
    let _ = app.emit_to(
        MAIN_WINDOW,
        INSTALL_PROGRESS,
        InstallProgress { version, stage, downloaded_bytes, total_bytes },
    );
}

pub(crate) fn request_check(app: &AppHandle) {
    super::show_main(app);
    let _ = app.emit_to(MAIN_WINDOW, CHECK_REQUESTED, ());
}

#[tauri::command]
pub(crate) async fn check_for_update(
    app: AppHandle,
    state: State<'_, DesktopUpdater>,
    startup: Option<bool>,
) -> Result<Option<UpdateInfo>, String> {
    let startup = startup.unwrap_or(false);
    let Ok(mut state) = state.0.try_lock() else {
        return if startup { Ok(None) } else { Err(BUSY.into()) };
    };
    if startup {
        if state.startup_checked {
            return Ok(None);
        }
        state.startup_checked = true;
    }
    state.available = None;
    match check(&app).await {
        Ok(Some(update)) => {
            let info = UpdateInfo {
                current_version: update.current_version.clone(),
                version: update.version.clone(),
                notes: update.body.as_deref().unwrap_or_default().chars().take(800).collect(),
            };
            state.available = Some(update);
            if startup {
                // Also reveal the React prompt on a launch with --tray.
                super::show_main(&app);
            }
            Ok(Some(info))
        }
        Ok(None) => Ok(None),
        Err(_) if startup => Ok(None),
        Err(error) => Err(error),
    }
}

async fn check(app: &AppHandle) -> Result<Option<Update>, String> {
    let configured = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config["pubkey"].as_str())
        .is_some_and(|key| !key.trim().is_empty());
    if !configured {
        return Err("此安装包未配置自动更新。请从 GitHub Releases 下载正式安装包。".into());
    }
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "无法初始化更新，请从 GitHub Releases 手动下载。".to_string())?;
    updater.check().await.map_err(|_| {
        "无法检查更新。请确认能访问 GitHub，或前往 GitHub Releases 手动下载。".into()
    })
}

#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    state: State<'_, DesktopUpdater>,
    version: String,
) -> Result<(), String> {
    // Keep the phase exclusive from the check through installer launch. The frontend
    // supplies a version to confirm, not an installer URL, signature or bytes.
    let mut state = state.0.try_lock().map_err(|_| BUSY.to_string())?;
    let Some(mut update) = state.available.clone().filter(|update| update.version == version) else {
        return Err("更新信息已失效，请重新检查更新。".into());
    };
    update.timeout = Some(Duration::from_secs(300));

    let progress = ProgressMutex::new((0_u64, None, Instant::now()));
    emit_progress(&app, &version, InstallStage::Downloading, 0, None);
    let bytes = update
        .download(
            |chunk_bytes, length| {
                let mut progress = progress.lock().unwrap();
                progress.0 += chunk_bytes as u64;
                progress.1 = length;
                if progress.2.elapsed() >= Duration::from_millis(150) {
                    emit_progress(&app, &version, InstallStage::Downloading, progress.0, length);
                    progress.2 = Instant::now();
                }
            },
            || {
                let progress = progress.lock().unwrap();
                emit_progress(&app, &version, InstallStage::Verifying, progress.0, progress.1);
            },
        )
        .await
        .map_err(|_| "更新下载或签名校验失败，未安装任何内容。请稍后重试。".to_string())?;

    // The download callback fires before signature verification. Pause services only
    // once download() itself returns the verified bytes.
    let (downloaded_bytes, total_bytes, _) = progress.into_inner().unwrap();
    let result = tauri::async_runtime::spawn_blocking(move || {
        emit_progress(&app, &version, InstallStage::Preparing, downloaded_bytes, total_bytes);
        super::prepare_runtime_for_update(&app)?;
        emit_progress(&app, &version, InstallStage::Installing, downloaded_bytes, total_bytes);
        update.install(bytes).map_err(|_| INSTALL_ERROR.to_string())
    })
    .await
    .map_err(|_| INSTALL_ERROR.to_string())?;
    if result.is_ok() {
        state.available = None;
    }
    result
}
