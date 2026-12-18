#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod discovery;
mod exif;
mod index;
mod members;
mod pairing;
mod protocol;
mod recovery;
mod service;
mod spaces;
mod store;
mod telemetry;
mod transfer;

use serde::Serialize;
use service::{Address, Service};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use sysinfo::{Disks, System};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State,
};
use time::OffsetDateTime;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

struct Runtime {
    pairing: Option<pairing::Pairing>,
    settings: Option<store::Settings>,
    config_error: Option<String>,
    addresses: Vec<Address>,
    service: Option<Service>,
    paused: bool,
    failures: u8,
    problem: Option<String>,
    system: System,
    dav_enabled: bool,
    https_enabled: bool,
}

struct Host {
    data: PathBuf,
    default_root: PathBuf,
    runtime: Mutex<Runtime>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Disk {
    total: u64,
    free: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: String,
    name: String,
    configured: bool,
    default_root: String,
    root: Option<String>,
    shared: Option<String>,
    username: Option<String>,
    autostart: bool,
    status: &'static str,
    problem: Option<String>,
    addresses: Vec<Address>,
    port: Option<u16>,
    reserved_port: Option<u16>,
    qr_url: Option<String>,
    disk: Option<Disk>,
    cpu: f32,
    memory: u64,
    connections: u32,
}

fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_owned()
}

fn disk_for(path: &Path) -> Option<Disk> {
    let disks = Disks::new_with_refreshed_list();
    let path = display_path(path).to_lowercase();
    disks
        .iter()
        .filter(|disk| path.starts_with(&display_path(disk.mount_point()).to_lowercase()))
        .max_by_key(|disk| disk.mount_point().as_os_str().len())
        .map(|disk| Disk {
            total: disk.total_space(),
            free: disk.available_space(),
        })
}

fn qr_url(address: &str) -> Option<String> {
    let code = qrcode::QrCode::new(address.as_bytes()).ok()?;
    let size = code.width() + 8;
    let mut svg = format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 {size} {size}' shape-rendering='crispEdges'><path fill='white' d='M0 0h{size}v{size}H0z'/><path fill='black' d='");
    for y in 0..code.width() {
        for x in 0..code.width() {
            if code[(x, y)] == qrcode::Color::Dark {
                svg.push_str(&format!("M{} {}h1v1h-1z", x + 4, y + 4));
            }
        }
    }
    svg.push_str("'/></svg>");
    let mut url = String::from("data:image/svg+xml,");
    for byte in svg.bytes() {
        if byte.is_ascii_alphanumeric() {
            url.push(char::from(byte));
        } else {
            url.push_str(&format!("%{byte:02X}"));
        }
    }
    Some(url)
}

impl Runtime {
    fn address(&self) -> Option<String> {
        let port = self.service.as_ref()?.port;
        self.addresses
            .iter()
            .find(|adapter| adapter.listening)
            .map(|adapter| format!("{}:{port}", adapter.ip))
    }

    fn stop(&mut self) {
        if let Some(pairing) = &self.pairing {
            pairing.clear_presence();
        }
        if let Some(service) = self.service.take() {
            let _ = service.stop();
        }
    }

    fn refresh(&mut self, log_dir: &Path) {
        let addresses = service::lan_addresses();
        let dav_enabled = self
            .settings
            .as_ref()
            .map(protocol::dav_enabled)
            .unwrap_or(false);
        let https_enabled = self
            .settings
            .as_ref()
            .map(protocol::https_enabled)
            .unwrap_or(false);
        let changed = addresses != self.addresses
            || self.dav_enabled != dav_enabled
            || self.https_enabled != https_enabled;
        self.addresses = addresses;
        self.dav_enabled = dav_enabled;
        self.https_enabled = https_enabled;
        if self.paused || self.config_error.is_some() {
            return;
        }
        if self.service.as_ref().is_some_and(Service::ended) {
            let error = self
                .service
                .take()
                .unwrap()
                .stop()
                .err()
                .unwrap_or_else(|| "监听意外结束".into());
            write_log(log_dir, true, &error);
            self.problem = Some(error);
        } else if changed {
            self.stop();
        }
        if self.service.is_some() {
            return;
        }
        if self.failures >= 3 {
            self.problem = Some("服务已停止自动恢复。请检查网络和端口后，点击恢复服务。".into());
            return;
        }
        // Only outages consume retries. Starting or intentionally rebinding a healthy listener does not.
        let recovering = self.problem.is_some();
        match Service::start(&self.addresses, self.pairing.clone(), dav_enabled, https_enabled) {
            Ok(service) => {
                write_log(
                    log_dir,
                    false,
                    &format!("服务监听已启动 ({})", service.port),
                );
                self.service = Some(service);
                self.problem = None;
                if recovering {
                    self.failures += 1;
                }
            }
            Err(error) => {
                self.problem = Some(error.clone());
                write_log(log_dir, false, &error);
                self.failures += 1;
            }
        }
    }
}

fn write_log(log_dir: &Path, crash: bool, text: &str) {
    const DAY: u64 = 24 * 60 * 60;
    const LIMIT: u64 = 50 * 1024 * 1024;
    if fs::create_dir_all(log_dir).is_err() {
        return;
    }
    let now = OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc());
    let name = if crash {
        format!("crash-{}.log", now.unix_timestamp_nanos())
    } else {
        format!("{}.log", now.date())
    };
    let path = log_dir.join(name);
    if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) < LIMIT.saturating_sub(4096) {
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
            let safe = text.replace(['\r', '\n'], " ");
            let _ = writeln!(file, "{now} {}", safe.chars().take(768).collect::<String>());
        }
    }
    if let Ok(entries) = fs::read_dir(log_dir) {
        for entry in entries.flatten() {
            if entry.path().extension().is_some_and(|ext| ext == "log")
                && entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age >= Duration::from_secs(7 * DAY))
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    telemetry::emit(crash, text);
}

#[tauri::command]
fn report_ui_log(host: State<'_, Host>, error: bool, message: String) {
    let prefix = if error { "界面错误" } else { "界面" };
    let message: String = message.chars().take(512).collect();
    write_log(&host.data.join("logs"), false, &format!("{prefix}：{message}"));
}

#[tauri::command]
fn snapshot(host: State<'_, Host>) -> Snapshot {
    let runtime = host.runtime.lock().unwrap();
    let settings = runtime.settings.as_ref();
    let port = runtime.service.as_ref().map(|service| service.port);
    let status = if runtime.config_error.is_some() {
        "error"
    } else if runtime.paused {
        "paused"
    } else if port.is_some() && runtime.address().is_some() {
        "running"
    } else if port.is_some() {
        "local"
    } else {
        "error"
    };
    Snapshot {
        version: env!("CARGO_PKG_VERSION").to_string(),
        name: std::env::var("COMPUTERNAME").unwrap_or_else(|_| "家庭电脑".into()),
        configured: settings.is_some(),
        default_root: display_path(&host.default_root),
        root: settings.map(|s| display_path(&s.root)),
        shared: settings.and_then(|s| s.shared.as_deref()).map(display_path),
        username: settings.map(|s| s.username.clone()),
        autostart: settings.map(|s| s.autostart).unwrap_or(true),
        status,
        problem: runtime
            .config_error
            .clone()
            .or_else(|| runtime.problem.clone()),
        addresses: runtime.addresses.clone(),
        port,
        reserved_port: port.map(|port| port + 1),
        qr_url: runtime
            .address()
            .and_then(|address| qr_url(&format!("http://{address}/health"))),
        disk: disk_for(
            settings
                .map(|s| s.root.as_path())
                .unwrap_or(&host.default_root),
        ),
        cpu: runtime.system.global_cpu_usage(),
        memory: sysinfo::get_current_pid()
            .ok()
            .and_then(|pid| runtime.system.process(pid))
            .map(|p| p.memory())
            .unwrap_or(0),
        connections: runtime
            .service
            .as_ref()
            .and(runtime.pairing.as_ref())
            .map_or(0, pairing::Pairing::online_count),
    }
}

#[tauri::command]
async fn inspect_directory(host: State<'_, Host>, path: PathBuf) -> Result<Option<Disk>, String> {
    let path = if path == host.default_root && !path.exists() {
        path
    } else {
        store::canonical_dir(&path)?
    };
    Ok(disk_for(&path))
}

fn autostart(enabled: bool) -> Result<(), String> {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let (run, _) = user
        .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .map_err(|e| e.to_string())?;
    if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        run.set_value("Unispace", &format!("\"{}\" --tray", exe.display()))
            .map_err(|e| e.to_string())
    } else {
        match run.delete_value("Unispace") {
            Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err.to_string()),
            _ => Ok(()),
        }
    }
}

#[tauri::command]
async fn finish_setup(app: AppHandle, input: store::SetupInput) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let host = app.state::<Host>();
        let mut runtime = host.runtime.lock().unwrap();
        if runtime.settings.is_some() || runtime.config_error.is_some() {
            return Err("主机已初始化或配置不可用。".into());
        }
        if input.root == host.default_root && !input.root.exists() {
            fs::create_dir_all(&input.root).map_err(|e| format!("无法创建默认目录：{e}"))?;
        }
        let root = store::canonical_dir(&input.root)?;
        let settings = store::save(&host.data, &root, input)?;
        let startup_error = autostart(settings.autostart)
            .err()
            .map(|err| format!("主机已配置，保存开机启动设置失败：{err}"));
        runtime.pairing = Some(pairing::Pairing::new(settings.clone()));
        runtime.settings = Some(settings.clone());
        index::ensure_started(&settings);
        if !runtime.paused {
            runtime.stop();
            runtime.refresh(&host.data.join("logs"));
        }
        write_log(&host.data.join("logs"), false, "首次配置完成");
        Ok(startup_error)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn toggle_service(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let host = app.state::<Host>();
        let mut runtime = host.runtime.lock().unwrap();
        if let Some(error) = &runtime.config_error {
            return Err(error.clone());
        }
        if runtime.service.is_some() {
            runtime.stop();
            runtime.paused = true;
            write_log(&host.data.join("logs"), false, "服务由用户暂停");
        } else {
            runtime.paused = false;
            runtime.failures = 0;
            runtime.refresh(&host.data.join("logs"));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn copy_address(host: State<'_, Host>) -> Result<(), String> {
    let address = host
        .runtime
        .lock()
        .unwrap()
        .address()
        .ok_or("当前没有可用的局域网地址。")?;
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(address))
        .map_err(|e| e.to_string())
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn update_tray(app: &AppHandle, toggle: &MenuItem<tauri::Wry>) {
    let host = app.state::<Host>();
    let (status, active, pending) = {
        let runtime = host.runtime.lock().unwrap();
        let active = runtime.service.is_some();
        let pending = runtime
            .pairing
            .as_ref()
            .map(|pairing| !pairing.pending().is_empty())
            .unwrap_or(false);
        let status = if runtime.paused {
            "服务已暂停"
        } else if !active {
            "服务异常"
        } else if pending {
            "有设备请求连接"
        } else if runtime.address().is_some() {
            "服务运行中"
        } else {
            "仅本机可访问"
        };
        (status, active, pending)
    };
    if let Some(tray) = app.tray_by_id("host") {
        let _ = tray.set_tooltip(Some(format!("UniSpace · {status}")));
        let color = if pending {
            [180, 120, 20]
        } else if active && status == "服务运行中" {
            [98, 116, 138]
        } else {
            [153, 104, 38]
        };
        let _ = tray.set_icon(Some(tray_icon(color)));
    }
    let _ = toggle.set_text(if active {
        "暂停服务"
    } else {
        "恢复服务"
    });
}

fn tray_notify(app: &AppHandle, seen: &mut HashMap<String, Instant>, kind: &str, title: &str) {
    if seen
        .get(kind)
        .is_some_and(|last| last.elapsed() < Duration::from_secs(300))
    {
        return;
    }
    seen.insert(kind.to_string(), Instant::now());
    if let Some(tray) = app.tray_by_id("host") {
        let _ = tray.set_tooltip(Some(format!("UniSpace · {title}")));
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

fn tray_icon(color: [u8; 3]) -> tauri::image::Image<'static> {
    let mut rgba = Vec::with_capacity(32 * 32 * 4);
    for y in 0..32_i32 {
        for x in 0..32_i32 {
            let in_tile = (x - 15).pow(2) + (y - 15).pow(2) < 220;
            let roof = (7..=23).contains(&x) && (y - (7 + (x - 15).abs() / 2)).abs() <= 1;
            let walls = ((x == 8 || x == 22) && (12..=23).contains(&y))
                || (y == 23 && (8..=22).contains(&x));
            if roof || walls {
                rgba.extend([255, 255, 255, 255]);
            } else {
                rgba.extend([color[0], color[1], color[2], if in_tile { 255 } else { 0 }]);
            }
        }
    }
    tauri::image::Image::new_owned(rgba, 32, 32)
}

fn prepare_runtime_for_update(app: &AppHandle) -> Result<(), String> {
    let host = app.state::<Host>();
    let (settings, smb_on) = {
        let runtime = host.runtime.lock().unwrap();
        let settings = runtime.settings.clone();
        let smb_on = settings
            .as_ref()
            .is_some_and(|settings| protocol::config(settings).smb_enabled);
        (settings, smb_on)
    };
    if let (true, Some(settings)) = (smb_on, settings) {
        protocol::set_smb_enabled(&settings, false).map_err(|err| {
            format!("安装更新前需要关闭 SMB 共享，但关闭失败：{err}")
        })?;
    }
    {
        let mut runtime = host.runtime.lock().unwrap();
        if runtime.service.is_some() || !runtime.paused {
            runtime.stop();
            runtime.paused = true;
            write_log(&host.data.join("logs"), false, "更新安装前自动暂停服务");
        }
    }
    if let Some(tray) = app.tray_by_id("host") {
        let _ = tray.set_tooltip(Some("UniSpace · 服务已暂停".to_string()));
    }
    Ok(())
}

fn start_update_check(app: AppHandle, manual: bool) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    use tauri_plugin_updater::UpdaterExt;

    static CHECKING: AtomicBool = AtomicBool::new(false);
    if CHECKING.swap(true, Ordering::AcqRel) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let result: Result<String, String> = async {
            let configured = app.config().plugins.0.get("updater")
                .and_then(|config| config["pubkey"].as_str())
                .is_some_and(|key| !key.trim().is_empty());
            if !configured {
                return Err("此安装包未配置自动更新。请从 GitHub Releases 下载正式安装包。".into());
            }
            let updater = app.updater_builder().timeout(Duration::from_secs(15)).build()
                .map_err(|_| "无法初始化更新，请从 GitHub Releases 手动下载。".to_string())?;
            let Some(mut update) = updater.check().await.map_err(|_| {
                "无法检查更新。请确认能访问 GitHub，或前往 GitHub Releases 手动下载。".to_string()
            })? else {
                return Ok("当前已是最新版本。".into());
            };
            let notes: String = update.body.as_deref().unwrap_or("暂无更新说明。")
                .chars().take(800).collect();
            let confirm_app = app.clone();
            let message = format!(
                "发现新版本 {}。安装时会自动暂停主机服务，应用将退出并重新启动。\n\n{}\n\n请先完成正在进行的文件传输和备份。",
                update.version, notes
            );
            let confirmed = tauri::async_runtime::spawn_blocking(move || {
                confirm_app.dialog().message(message).title("UniSpace 更新")
                    .buttons(MessageDialogButtons::OkCancelCustom("下载并安装".into(), "稍后".into()))
                    .blocking_show()
            }).await.unwrap_or(false);
            if !confirmed {
                return Ok(String::new());
            }
            update.timeout = Some(Duration::from_secs(300));
            let bytes = update.download(|_, _| {}, || {}).await
                .map_err(|_| "更新下载或签名校验失败，未安装任何内容。请稍后重试。".to_string())?;
            prepare_runtime_for_update(&app)?;
            update.install(bytes)
                .map_err(|_| "无法启动更新安装程序，请前往 GitHub Releases 手动下载。".to_string())?;
            Ok(String::new())
        }.await;
        let message = match result {
            Ok(message) if manual && !message.is_empty() => Some(message),
            Err(message) if manual => Some(message),
            Err(message) if message.starts_with("安装更新前")
                || message.starts_with("更新下载")
                || message.starts_with("无法启动") => Some(message),
            _ => None,
        };
        if let Some(message) = message {
            app.dialog().message(message).title("UniSpace 更新").show(|_| {});
        }
        CHECKING.store(false, Ordering::Release);
    });
}

fn main() {
    if recovery::run_guard() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            snapshot,
            report_ui_log,
            inspect_directory,
            finish_setup,
            toggle_service,
            copy_address,
            pairing_state,
            pending_pairing_requests,
            decide_pairing,
            revoke_device,
            disconnect_device,
            list_spaces,
            file_action,
            list_members,
            create_member,
            update_member,
            remove_member,
            member_pairing_code,
            list_mount_perms,
            list_permission_mounts,
            save_mount_perm,
            list_audit_logs,
            protocol_state,
            toggle_dav,
            toggle_https,
            toggle_smb,
            copy_text,
            trash_settings,
            set_trash_retention,
            export_audit_logs,
            add_space,
            remove_space,
            list_backup_tasks,
            list_transfer_tasks,
            control_transfer_task
        ])
        .setup(|app| {
            let data = app.path().app_local_data_dir()?;
            let default_root = app.path().document_dir()?.join("Unispace");
            let (settings, config_error) = match store::load(&data) {
                Ok(settings) => (settings, None),
                Err(error) => (None, Some(error)),
            };
            let setup_needed = settings.is_none();
            let log_dir = data.join("logs");
            telemetry::init();
            let previous_panic = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                write_log(
                    &log_dir,
                    true,
                    &info.location().map(ToString::to_string).unwrap_or_default(),
                );
                previous_panic(info);
            }));
            let mut runtime = Runtime {
                dav_enabled: false,
                https_enabled: false,
                pairing: settings.clone().map(pairing::Pairing::new),
                settings,
                config_error,
                addresses: Vec::new(),
                service: None,
                paused: false,
                failures: 0,
                problem: None,
                system: System::new(),
            };
            runtime.refresh(&data.join("logs"));
            if let Some(settings) = runtime.settings.clone() {
                index::ensure_started(&settings);
                spaces::purge_expired_trash(&settings);
            }
            app.manage(Host {
                data,
                default_root,
                runtime: Mutex::new(runtime),
            });
            let open = MenuItem::with_id(app, "open", "打开管理界面", true, None::<&str>)?;
            let copy = MenuItem::with_id(app, "copy", "复制局域网地址", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle", "暂停服务", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let check_updates = MenuItem::with_id(app, "check_updates", "检查更新", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &copy, &toggle, &check_updates, &quit])?;
            TrayIconBuilder::with_id("host")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .icon(tray_icon([98, 116, 138]))
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            ..
                        }
                    ) {
                        show_main(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main(app),
                    "copy" => {
                        if copy_address(app.state()).is_err() {
                            show_main(app);
                        }
                    }
                    "toggle" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = toggle_service(app).await;
                        });
                    }
                    "check_updates" => start_update_check(app.clone(), true),
                    "quit" => {
                        app.state::<Host>().runtime.lock().unwrap().stop();
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;
            let handle = app.handle().clone();
            update_tray(&handle, &toggle);
            std::thread::spawn(move || {
                let mut healthy = 0;
                let mut tray_state = None;
                let mut seen_pending: Vec<String> = Vec::new();
                let mut notified: HashMap<String, Instant> = HashMap::new();
                let mut last_purge = Instant::now();
                let mut last_backup_check = Instant::now();
                let mut last_backup_pending: Option<u64> = None;
                let mut last_problem = false;
                let host = handle.state::<Host>();
                let log_dir = host.data.join("logs");
                loop {
                    std::thread::sleep(Duration::from_secs(2));
                    let mut runtime = host.runtime.lock().unwrap();
                    if runtime.service.as_ref().is_some_and(|s| !s.ended()) {
                        healthy += 1;
                    } else {
                        healthy = 0;
                    }
                    if healthy >= 30 {
                        runtime.failures = 0;
                        healthy = 30;
                    }
                    runtime.refresh(&log_dir);
                    runtime.system.refresh_cpu_usage();
                    if let Ok(pid) = sysinfo::get_current_pid() {
                        runtime
                            .system
                            .refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
                    }
                    let pending_ids: Vec<String> = runtime
                        .pairing
                        .as_ref()
                        .map(|pairing| pairing.pending().into_iter().map(|item| item.id).collect())
                        .unwrap_or_default();
                    let new_request = pending_ids
                        .iter()
                        .any(|id| !seen_pending.contains(id));
                    if new_request {
                        show_main(&handle);
                        tray_notify(&handle, &mut notified, "pairing", "有设备请求连接");
                    }
                    seen_pending.retain(|id| pending_ids.contains(id));
                    seen_pending.extend(pending_ids.iter().cloned());
                    let problem = runtime.problem.is_some();
                    if problem && !last_problem {
                        tray_notify(&handle, &mut notified, "service", "服务异常，请检查");
                    }
                    last_problem = problem;
                    let settings = runtime.settings.clone();
                    let next_tray = (
                        runtime.service.is_some(),
                        runtime.paused,
                        runtime.address().is_some(),
                        !pending_ids.is_empty(),
                    );
                    drop(runtime);
                    if tray_state != Some(next_tray) {
                        update_tray(&handle, &toggle);
                        tray_state = Some(next_tray);
                    }
                    if let Some(settings) = settings {
                        if last_purge.elapsed() >= Duration::from_secs(3600) {
                            spaces::purge_expired_trash(&settings);
                            last_purge = Instant::now();
                        }
                        if last_backup_check.elapsed() >= Duration::from_secs(15) {
                            last_backup_check = Instant::now();
                            if disk_for(&settings.root).is_some_and(|disk| {
                                disk.total > 0 && (disk.free as f64 / disk.total as f64) < 0.1
                            }) {
                                tray_notify(&handle, &mut notified, "disk", "磁盘可用空间不足 10%");
                            }
                            if let Ok(value) = backup::host_tasks(&settings) {
                                if let Some(items) = value["items"].as_array() {
                                    let pending: u64 = items
                                        .iter()
                                        .filter_map(|task| task["pending"].as_u64())
                                        .sum();
                                    let done: u64 = items
                                        .iter()
                                        .filter_map(|task| task["done"].as_u64())
                                        .sum();
                                    if last_backup_pending.is_some_and(|previous| {
                                        previous > 0 && pending == 0 && done > 0
                                    }) {
                                        tray_notify(
                                            &handle,
                                            &mut notified,
                                            "backup",
                                            "相册备份已完成",
                                        );
                                    }
                                    last_backup_pending = Some(pending);
                                }
                            }
                        }
                    }
                }
            });
            if setup_needed || !std::env::args().any(|arg| arg == "--tray") {
                show_main(app.handle());
            }
            recovery::arm();
            start_update_check(app.handle().clone(), false);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("无法启动 UniSpace")
        .run(|_app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                telemetry::shutdown();
            }
        });
}

#[tauri::command]
fn pairing_state(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let runtime = host.runtime.lock().unwrap();
    let Some(pairing) = runtime.pairing.as_ref() else {
        return Ok(serde_json::json!(null));
    };
    let code = pairing.code();
    let qr = runtime.address().and_then(|address| {
        qr_url(&format!(
            "Unispace://pair?id={}&h={address}&code={code}",
            pairing.settings.server_id
        ))
    });
    let devices = pairing.devices().map_err(|_| "无法读取已信任设备。")?;
    Ok(serde_json::json!({"code":code,"qr":qr,"pending":pairing.pending(),"devices":devices}))
}
#[tauri::command]
fn pending_pairing_requests(host: State<'_, Host>) -> Vec<pairing::Pending> {
    let runtime = host.runtime.lock().unwrap();
    if runtime.service.is_none() {
        return Vec::new();
    }
    runtime.pairing.as_ref().map_or_else(Vec::new, pairing::Pairing::pending)
}
#[tauri::command]
fn decide_pairing(host: State<'_, Host>, id: String, allow: bool) -> Result<(), String> {
    let result = {
        let runtime = host.runtime.lock().unwrap();
        if runtime.service.is_none() {
            Err("服务已暂停。".into())
        } else if let Some(pairing) = &runtime.pairing {
            pairing.decide(&id, allow)
        } else {
            Err("请先完成主机配置。".into())
        }
    };
    if let Err(reason) = &result {
        let action = if allow { "允许连接" } else { "拒绝连接" };
        write_log(&host.data.join("logs"), false, &format!("设备授权提交失败（{action}）：{reason}"));
    }
    result
}
#[tauri::command]
fn revoke_device(host: State<'_, Host>, id: String) -> Result<(), String> {
    host.runtime
        .lock()
        .unwrap()
        .pairing
        .as_ref()
        .ok_or("请先完成主机配置。")?
        .revoke(&id)
        .map_err(|_| "无法撤销设备信任。".into())
}

#[tauri::command]
fn disconnect_device(host: State<'_, Host>, id: String) -> Result<(), String> {
    host.runtime
        .lock()
        .unwrap()
        .pairing
        .as_ref()
        .ok_or("请先完成主机配置。")?
        .disconnect(&id)
}

fn local_spaces(host: &Host) -> Result<spaces::Spaces, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    let db = rusqlite::Connection::open_with_flags(
        settings.root.join(".Unispace/db.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    ).map_err(|_| "无法读取主机账号。")?;
    let user = db.query_row(
        "SELECT id FROM users WHERE role='admin' AND status='active' AND username=?1",
        [&settings.username],
        |row| row.get::<_, String>(0),
    ).map_err(|_| "无法读取主机账号。")?;
    spaces::Spaces::open(&settings, user, true).map_err(|error| error.message())
}

#[tauri::command]
fn list_spaces(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    local_spaces(&host)?
        .admin_list()
        .map_err(|error| error.message())
}

#[tauri::command]
async fn file_action(app: AppHandle, action: String, input: serde_json::Value) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        local_spaces(&app.state::<Host>())?.file_action(&action, input).map_err(|error| error.message())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn list_members(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::list(&settings)
}

#[tauri::command]
fn create_member(
    host: State<'_, Host>,
    username: String,
    name: String,
    password: String,
) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::create(&settings, &username, &name, &password)
}

#[tauri::command]
fn update_member(
    host: State<'_, Host>,
    id: String,
    name: Option<String>,
    password: Option<String>,
    status: Option<String>,
) -> Result<(), String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::update(
        &settings,
        &id,
        name.as_deref(),
        password.as_deref(),
        status.as_deref(),
    )
}

#[tauri::command]
fn remove_member(host: State<'_, Host>, id: String) -> Result<(), String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::remove(&settings, &id)
}

#[tauri::command]
fn member_pairing_code(host: State<'_, Host>, user_id: String) -> Result<serde_json::Value, String> {
    let runtime = host.runtime.lock().unwrap();
    let pairing = runtime.pairing.as_ref().ok_or("请先完成主机配置。")?;
    let code = pairing.member_code(&user_id)?;
    Ok(serde_json::json!({"code": code}))
}

#[tauri::command]
fn list_mount_perms(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::permissions(&settings)
}

#[tauri::command]
fn list_permission_mounts(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    local_spaces(&host)?
        .permission_mounts()
        .map_err(|error| error.message())
}

#[tauri::command]
fn save_mount_perm(
    host: State<'_, Host>,
    mount_id: String,
    user_id: String,
    perm: String,
) -> Result<(), String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::set_perm(&settings, &mount_id, &user_id, &perm)
}

#[tauri::command]
fn protocol_state(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let runtime = host.runtime.lock().unwrap();
    let settings = runtime.settings.clone().ok_or("请先完成主机配置。")?;
    let port = runtime
        .service
        .as_ref()
        .map(|service| service.port)
        .unwrap_or(service::FIRST_PORT);
    Ok(protocol::connection_info(&settings, port))
}

#[tauri::command]
fn toggle_dav(host: State<'_, Host>, enabled: bool) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    protocol::set_dav_enabled(&settings, enabled)?;
    let log_dir = host.data.join("logs");
    let mut runtime = host.runtime.lock().unwrap();
    runtime.stop();
    runtime.refresh(&log_dir);
    let port = runtime
        .service
        .as_ref()
        .map(|service| service.port)
        .unwrap_or(service::FIRST_PORT);
    Ok(protocol::connection_info(&settings, port))
}

#[tauri::command]
fn toggle_https(host: State<'_, Host>, enabled: bool) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    protocol::set_https_enabled(&settings, enabled)?;
    let log_dir = host.data.join("logs");
    let mut runtime = host.runtime.lock().unwrap();
    runtime.stop();
    runtime.refresh(&log_dir);
    let port = runtime
        .service
        .as_ref()
        .map(|service| service.port)
        .unwrap_or(service::FIRST_PORT);
    Ok(protocol::connection_info(&settings, port))
}

#[tauri::command]
fn toggle_smb(host: State<'_, Host>, enabled: bool) -> Result<serde_json::Value, String> {
    let (settings, port) = {
        let runtime = host.runtime.lock().unwrap();
        let settings = runtime.settings.clone().ok_or("请先完成主机配置。")?;
        let port = runtime
            .service
            .as_ref()
            .map(|service| service.port)
            .unwrap_or(service::FIRST_PORT);
        (settings, port)
    };
    protocol::set_smb_enabled(&settings, enabled)?;
    Ok(protocol::connection_info(&settings, port))
}

#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(text))
        .map_err(|_| "无法写入剪贴板。".to_string())
}

#[tauri::command]
fn list_audit_logs(host: State<'_, Host>, limit: Option<usize>) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    members::recent_audit(&settings, limit.unwrap_or(50))
}

#[tauri::command]
fn export_audit_logs(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    let stamp = OffsetDateTime::now_local()
        .unwrap_or_else(|_| OffsetDateTime::now_utc())
        .unix_timestamp();
    let path = host.data.join("exports").join(format!("audit-{stamp}.csv"));
    let count = members::export_audit_csv(&settings, &path)?;
    Ok(serde_json::json!({"path": display_path(&path), "count": count}))
}

#[tauri::command]
fn trash_settings(host: State<'_, Host>) -> Result<serde_json::Value, String> {
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    Ok(serde_json::json!({"retentionDays": protocol::trash_retention_days(&settings)}))
}

#[tauri::command]
fn set_trash_retention(host: State<'_, Host>, days: u32) -> Result<(), String> {
    if !matches!(days, 0 | 7 | 30 | 90) {
        return Err("回收站保留天数无效。".into());
    }
    let settings = host
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or("请先完成主机配置。")?;
    protocol::set_setting(&settings, "trash_retention_days", &days.to_string())?;
    spaces::purge_expired_trash(&settings);
    Ok(())
}

#[tauri::command]
fn add_space(
    host: State<'_, Host>,
    name: String,
    path: PathBuf,
    read_only: bool,
) -> Result<(), String> {
    local_spaces(&host)?
        .add(&name, &path, read_only)
        .map_err(|error| error.message())
}

#[tauri::command]
fn remove_space(host: State<'_, Host>, id: String) -> Result<(), String> {
    local_spaces(&host)?
        .remove(&id)
        .map_err(|error| error.message())
}

#[tauri::command]
async fn list_transfer_tasks(app: AppHandle) -> Result<serde_json::Value, String> {
    let settings = transfer_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || transfer::host_tasks(&settings))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn control_transfer_task(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let settings = transfer_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || transfer::host_control(&settings, &id, &action))
        .await
        .map_err(|e| e.to_string())?
}

fn transfer_settings(app: &AppHandle) -> Result<store::Settings, String> {
    app.state::<Host>()
        .runtime
        .lock()
        .unwrap()
        .settings
        .clone()
        .ok_or_else(|| "请先完成主机配置。".into())
}

#[tauri::command]
async fn list_backup_tasks(app: AppHandle) -> Result<serde_json::Value, String> {
    let settings = transfer_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || backup::host_tasks(&settings))
        .await
        .map_err(|error| error.to_string())?
}
