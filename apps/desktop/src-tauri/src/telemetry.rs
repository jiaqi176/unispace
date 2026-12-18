use sentry::protocol::{Level, Log, LogLevel};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

static CLIENT: Mutex<Option<sentry::ClientInitGuard>> = Mutex::new(None);
const SERVICE: &str = "unispace-windows";

pub fn init() {
    let configured = std::env::var("UNISPACE_WINDOWS_DSN")
        .ok()
        .filter(|value| !value.trim().is_empty());
    let Some(dsn) = configured.as_deref().or(option_env!("UNISPACE_WINDOWS_DSN")) else {
        return;
    };
    let Ok(dsn) = dsn.trim().parse() else { return };
    let Ok(mut client) = CLIENT.lock() else { return };
    if client.is_some() {
        return;
    }
    let mut options = sentry::ClientOptions::default();
    options.dsn = Some(dsn);
    options.debug = cfg!(debug_assertions)
        && std::env::var("UNISPACE_RUSTRAK_DEBUG").is_ok_and(|value| value == "1");
    options.release = Some(concat!("unispace-windows@", env!("CARGO_PKG_VERSION")).into());
    let environment = if cfg!(debug_assertions) { "development" } else { "production" };
    options.environment = Some(environment.into());
    options.shutdown_timeout = Duration::from_secs(2);
    *client = Some(sentry::init(options));
    emit(false, "UniSpace Windows host started");
}

pub fn emit(crash: bool, text: &str) {
    let hub = sentry::Hub::main();
    let message: String = text.replace(['\r', '\n'], " ").chars().take(512).collect();
    if crash {
        hub.capture_message(&format!("UniSpace host failure: {message}"), Level::Error);
        return;
    }
    let level = if ["异常", "失败", "错误"].iter().any(|word| message.contains(word)) {
        LogLevel::Error
    } else {
        LogLevel::Info
    };
    hub.capture_log(Log {
        level,
        body: message,
        timestamp: SystemTime::now(),
        trace_id: None,
        severity_number: None,
        attributes: [("service.name".into(), SERVICE.into())].into_iter().collect(),
    });
}

pub fn shutdown() {
    if let Ok(mut client) = CLIENT.lock() {
        drop(client.take());
    }
}
