use std::{
    fs,
    path::Path,
    sync::{Mutex, OnceLock},
};
use time::OffsetDateTime;

type Client = logbrew::LogBrewClient;

static CLIENT: OnceLock<Mutex<Option<Client>>> = OnceLock::new();

const SERVICE: &str = "unispace-windows";
const RELEASE: &str = concat!("unispace-windows@", env!("CARGO_PKG_VERSION"));

fn now_rfc3339() -> String {
    let now = OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second(),
        now.millisecond()
    )
}

fn load_api_key() -> Option<String> {
    if let Ok(value) = std::env::var("LOGBREW_SERVER_API_KEY") {
        let trimmed = value.trim().to_owned();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    option_env!("UNISPACE_LOGBREW_KEY")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn client() -> Option<&'static Mutex<Option<Client>>> {
    Some(CLIENT.get_or_init(|| Mutex::new(None)))
}

pub fn init(queue_dir: &Path) {
    let Some(slot) = client() else {
        return;
    };
    let Ok(mut guard) = slot.lock() else {
        return;
    };
    if guard.is_some() {
        return;
    }
    let Some(api_key) = load_api_key() else {
        return;
    };

    let context = logbrew::TelemetryContext::new().with_resource(
        logbrew::TelemetryResource::new()
            .with_service(logbrew::TelemetryNamedVersion::new(SERVICE).with_version(env!("CARGO_PKG_VERSION")))
            .with_deployment(
                logbrew::TelemetryDeployment::new()
                    .with_environment(if cfg!(debug_assertions) {
                        "development"
                    } else {
                        "production"
                    })
                    .with_release(RELEASE),
            ),
    );

    let transport = match logbrew::HttpTransport::new(logbrew::HttpTransportConfig::default()) {
        Ok(transport) => transport,
        Err(_) => return,
    };

    let mut builder = logbrew::LogBrewClient::builder(SERVICE, env!("CARGO_PKG_VERSION"))
        .api_key(api_key)
        .context(context);

    if fs::create_dir_all(queue_dir).is_ok() {
        builder = builder.disk_queue(
            logbrew::DiskQueueConfig::new(queue_dir)
                .with_max_events(500)
                .with_max_bytes(2 * 1024 * 1024),
        );
    }

    let built = builder.build_with_owned_transport(transport, logbrew::AutomaticDeliveryConfig::default());
    let Ok(mut log_client) = built else {
        return;
    };

    let _ = log_client.log(
        format!("evt_windows_boot_{}", OffsetDateTime::now_utc().unix_timestamp()),
        now_rfc3339(),
        logbrew::LogEvent::new("UniSpace Windows host started", "info").with_logger(SERVICE),
    );
    *guard = Some(log_client);
}

pub fn emit(crash: bool, text: &str) {
    let Some(slot) = CLIENT.get() else {
        return;
    };
    let Ok(mut guard) = slot.lock() else {
        return;
    };
    let Some(log_client) = guard.as_mut() else {
        return;
    };

    let safe = text.replace(['\r', '\n'], " ");
    let message: String = safe.chars().take(512).collect();
    let stamp = now_rfc3339();
    let id = format!(
        "evt_windows_{}_{}",
        if crash { "crash" } else { "log" },
        OffsetDateTime::now_utc().unix_timestamp_nanos()
    );

    if crash {
        let _ = log_client.issue(
            &id,
            &stamp,
            logbrew::IssueEvent::new("UniSpace host failure", "error").with_message(message),
        );
    } else {
        let level = if message.contains("异常") || message.contains("失败") || message.contains("错误") {
            "error"
        } else {
            "info"
        };
        let _ = log_client.log(
            &id,
            &stamp,
            logbrew::LogEvent::new(message, level).with_logger(SERVICE),
        );
    }
}

pub fn shutdown() {
    let Some(slot) = CLIENT.get() else {
        return;
    };
    let Ok(mut guard) = slot.lock() else {
        return;
    };
    if let Some(mut log_client) = guard.take() {
        let _ = log_client.shutdown_owned();
    }
}
