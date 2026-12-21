use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    collections::HashSet,
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs, UdpSocket},
    time::{Duration, Instant},
};

const SSDP: &str = "239.255.255.250:1900";
const SEARCH_TARGETS: &[&str] = &[
    "urn:schemas-upnp-org:device:MediaRenderer:1",
    "urn:schemas-upnp-org:device:MediaRenderer:2",
    "urn:schemas-upnp-org:service:AVTransport:1",
    "upnp:rootdevice",
];
const MDNS_TYPES: &[&str] = &["_airplay._tcp.local.", "_raop._tcp.local."];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlnaDevice {
    pub id: String,
    pub name: String,
    pub location: String,
    pub control_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastDevice {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub ip: String,
    pub port: u16,
}

fn tag(xml: &str, name: &str) -> Option<String> {
    let open = format!("<{name}");
    let start = xml.find(&open)?;
    let body = xml[start..].find('>')? + start + 1;
    let close = xml[body..].find(&format!("</{name}>"))? + body;
    let value = xml[body..close].trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

fn http_get(url: &str) -> Result<String, String> {
    let trimmed = url
        .strip_prefix("http://")
        .ok_or_else(|| "仅支持 http 地址".to_string())?;
    let (authority, path) = trimmed
        .split_once('/')
        .map(|(host, rest)| (host, format!("/{rest}")))
        .unwrap_or((trimmed, "/".to_string()));
    let host = authority
        .split_once(':')
        .map(|(host, _)| host)
        .unwrap_or(authority);
    let addrs = (host, 80)
        .to_socket_addrs()
        .map_err(|_| format!("无法解析设备地址 {host}"))?
        .collect::<Vec<_>>();
    let mut last_error = String::new();
    for addr in addrs {
        let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(3)) {
            Ok(stream) => stream,
            Err(error) => {
                last_error = error.to_string();
                continue;
            }
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        if write!(
            stream,
            "GET {path} HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\n\r\n"
        )
        .is_err()
        {
            last_error = "写入失败".into();
            continue;
        }
        let mut body = String::new();
        stream.read_to_string(&mut body).ok();
        if body.is_empty() {
            last_error = "空响应".into();
            continue;
        }
        return Ok(body
            .split_once("\r\n\r\n")
            .map(|(_, rest)| rest.to_string())
            .unwrap_or(body));
    }
    Err(last_error)
}

fn local_ipv4_interfaces() -> Vec<Ipv4Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|adapter| match adapter.addr {
            if_addrs::IfAddr::V4(v4) if !v4.ip.is_loopback() => Some(v4.ip),
            _ => None,
        })
        .collect()
}

fn search_socket(interface: Ipv4Addr) -> Option<UdpSocket> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
    socket.set_reuse_address(true).ok()?;
    socket.set_nonblocking(true).ok()?;
    socket.bind(&socket2::SockAddr::from(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)))).ok()?;
    socket.set_multicast_if_v4(&interface).ok()?;
    socket.set_multicast_ttl_v4(2).ok()?;
    socket.set_multicast_loop_v4(true).ok()?;
    let std_socket: UdpSocket = socket.into();
    std_socket.set_read_timeout(Some(Duration::from_millis(600))).ok()?;
    Some(std_socket)
}

fn search_messages() -> Vec<String> {
    let mut messages = Vec::new();
    for target in SEARCH_TARGETS {
        for mx in [1, 2] {
            messages.push(format!(
                "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP}\r\nMAN: \"ssdp:discover\"\r\nMX: {mx}\r\nST: {target}\r\n\r\n"
            ));
        }
    }
    messages
}

fn unicast_targets(interfaces: &[Ipv4Addr]) -> Vec<SocketAddr> {
    let mut targets = Vec::new();
    let mut seen = HashSet::new();
    for interface in interfaces {
        if interface.is_loopback() {
            continue;
        }
        for host in 1..=254_u8 {
            let candidate = Ipv4Addr::new(
                interface.octets()[0],
                interface.octets()[1],
                interface.octets()[2],
                host,
            );
            if candidate == *interface || !seen.insert(candidate) {
                continue;
            }
            targets.push(SocketAddr::from((candidate, 1900)));
        }
    }
    targets
}

fn parse_location(response: &str) -> Option<String> {
    response.lines().find_map(|line| {
        let trimmed = line.trim();
        let (name, value) = trimmed.split_once(':')?;
        if name.eq_ignore_ascii_case("LOCATION") {
            Some(value.trim().to_string())
        } else {
            None
        }
    })
}

fn collect_renderer(xml: &str, location: &str) -> Option<DlnaDevice> {
    let has_av_transport = xml.contains("urn:schemas-upnp-org:service:AVTransport:1");
    let has_rendering_control = xml.contains("urn:schemas-upnp-org:service:RenderingControl:1");
    if !has_av_transport && !has_rendering_control {
        return None;
    }
    let control_start = xml.find("urn:schemas-upnp-org:service:AVTransport:1")?;
    let control_offset = xml[control_start..].find("<controlURL>")?;
    let control = tag(&xml[control_start + control_offset..], "controlURL")?;
    let base = location.rsplit_once('/').map(|(prefix, _)| prefix).unwrap_or(location);
    let friendly = tag(xml, "friendlyName").unwrap_or_else(|| "DLNA 设备".into());
    Some(DlnaDevice {
        id: location.to_string(),
        name: friendly,
        location: location.to_string(),
        control_url: if control.starts_with("http") {
            control
        } else {
            format!("{base}{control}")
        },
    })
}

fn browse_mdns() -> Vec<CastDevice> {
    let Ok(daemon) = ServiceDaemon::new() else {
        return Vec::new();
    };
    for ip in local_ipv4_interfaces() {
        let _ = daemon.enable_interface(IfKind::Addr(std::net::IpAddr::V4(ip)));
    }
    let mut receivers = Vec::new();
    for ty in MDNS_TYPES {
        if let Ok(receiver) = daemon.browse(ty) {
            receivers.push(receiver);
        }
    }
    let deadline = Instant::now() + Duration::from_millis(2500);
    let mut devices = Vec::new();
    let mut seen = HashSet::new();
    while Instant::now() < deadline {
        let mut progress = false;
        for receiver in &receivers {
            while let Ok(event) = receiver.try_recv() {
                progress = true;
                let ServiceEvent::ServiceResolved(info) = event else {
                    continue;
                };
                if !seen.insert(info.fullname.clone()) {
                    continue;
                }
                let ip = info
                    .addresses
                    .iter()
                    .filter(|scoped| scoped.is_ipv4() && !scoped.is_loopback())
                    .map(|scoped| scoped.to_ip_addr())
                    .next();
                let Some(ip) = ip else {
                    continue;
                };
                let instance = info.fullname.split('.').next().unwrap_or("投屏设备");
                let name = info
                    .get_property_val_str("md")
                    .map(str::to_string)
                    .filter(|value| !value.is_empty())
                    .unwrap_or_else(|| instance.to_string());
                devices.push(CastDevice {
                    id: info.fullname.clone(),
                    name,
                    kind: if info.ty_domain.contains("airplay") {
                        "airplay".into()
                    } else {
                        "raop".into()
                    },
                    ip: ip.to_string(),
                    port: info.port,
                });
            }
        }
        if !progress {
            std::thread::sleep(Duration::from_millis(150));
        }
    }
    let _ = daemon.shutdown();
    devices
}

pub fn scan_renderers() -> Vec<DlnaDevice> {
    let interfaces = local_ipv4_interfaces();
    if interfaces.is_empty() {
        return Vec::new();
    }
    let mut sockets = Vec::new();
    for interface in &interfaces {
        if let Some(socket) = search_socket(*interface) {
            sockets.push(socket);
        }
    }
    if sockets.is_empty() {
        return Vec::new();
    }
    let messages = search_messages();
    let unicast_targets = unicast_targets(&interfaces);
    let deadline = Instant::now() + Duration::from_millis(3200);
    let mut sent_at = Instant::now();
    let mut devices: Vec<DlnaDevice> = Vec::new();
    let mut locations = HashSet::new();
    let mut buffer = [0_u8; 8192];
    while Instant::now() < deadline {
        if sent_at.elapsed() >= Duration::from_millis(900) {
            for socket in &sockets {
                for message in &messages {
                    for target in &unicast_targets {
                        let _ = socket.send_to(message.as_bytes(), target);
                    }
                    let _ = socket.send_to(message.as_bytes(), SSDP);
                }
            }
            sent_at = Instant::now();
        }
        for socket in &sockets {
            while let Ok((size, _peer)) = socket.recv_from(&mut buffer) {
                let response = String::from_utf8_lossy(&buffer[..size]);
                let Some(location) = parse_location(&response) else {
                    continue;
                };
                if !locations.insert(location.clone()) {
                    continue;
                }
                let Ok(xml) = http_get(&location) else {
                    continue;
                };
                if let Some(device) = collect_renderer(&xml, &location) {
                    devices.push(device);
                }
            }
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    devices
}

#[tauri::command]
pub fn discover_dlna() -> Result<Vec<DlnaDevice>, String> {
    if local_ipv4_interfaces().is_empty() {
        return Err("未找到可用的网络连接。".into());
    }
    let mut devices = scan_renderers();
    if devices.is_empty() {
        devices = scan_renderers();
    }
    if devices.is_empty() {
        return Err("未发现可投放的设备，请确认电视与电脑在同一局域网，且电视已开启投屏/DLNA 功能。".into());
    }
    Ok(devices)
}

#[tauri::command]
pub fn discover_cast_devices() -> Result<Vec<CastDevice>, String> {
    Ok(browse_mdns())
}

fn soap(dlna_device: &DlnaDevice, action: &str, body: &str) -> Result<(), String> {
    let trimmed = dlna_device
        .control_url
        .strip_prefix("http://")
        .ok_or_else(|| "仅支持 http 地址".to_string())?;
    let (authority, path) = trimmed
        .split_once('/')
        .map(|(host, rest)| (host, format!("/{rest}")))
        .unwrap_or((trimmed, "/".to_string()));
    let host = authority
        .split_once(':')
        .map(|(host, _)| host)
        .unwrap_or(authority);
    let addrs = (host, 80)
        .to_socket_addrs()
        .map_err(|_| format!("无法解析设备地址 {host}"))?
        .collect::<Vec<_>>();
    let envelope = format!(
        "<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\"><s:Body>{body}</s:Body></s:Envelope>"
    );
    let mut last_error = String::new();
    for addr in addrs {
        let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(3)) {
            Ok(stream) => stream,
            Err(error) => {
                last_error = error.to_string();
                continue;
            }
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: {authority}\r\nContent-Type: text/xml; charset=\"utf-8\"\r\nSOAPAction: \"urn:schemas-upnp-org:service:AVTransport:1#{action}\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{envelope}",
            envelope.len()
        );
        if write!(stream, "{request}").is_err() {
            last_error = "写入失败".into();
            continue;
        }
        let mut response = String::new();
        stream.read_to_string(&mut response).ok();
        if response.starts_with("HTTP/1.1 2") || response.starts_with("HTTP/1.0 2") {
            return Ok(());
        }
        if response.is_empty() {
            last_error = "空响应".into();
        } else {
            last_error = "设备拒绝了指令".into();
        }
    }
    Err(last_error)
}

fn didl_metadata(uri: &str, title: Option<&str>) -> String {
    let mime = match uri.rsplit_once('.').map(|(_, ext)| ext.to_lowercase()) {
        Some(ext) if ["mp4", "m4v"].contains(&ext.as_str()) => "video/mp4".to_string(),
        Some(ext) if ["mkv", "ts", "flv", "wmv"].contains(&ext.as_str()) => "video/x-matroska".to_string(),
        Some(ext) if ["jpg", "jpeg"].contains(&ext.as_str()) => "image/jpeg".to_string(),
        Some(ext) if ext == "png" => "image/png".to_string(),
        Some(ext) if ["heic", "heif"].contains(&ext.as_str()) => "image/heic".to_string(),
        _ => "application/octet-stream".to_string(),
    };
    let protocol = if mime.starts_with("image/") {
        "http-get:*:*:*".to_string()
    } else {
        format!("http-get:*:{mime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000")
    };
    let title = title
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("家庭云空间");
    format!(
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">\
            <item id=\"0\" parentID=\"-1\" restricted=\"0\">\
                <dc:title>{}</dc:title>\
                <upnp:albumArtURI></upnp:albumArtURI>\
                <upnp:artist>家庭云空间</upnp:artist>\
                <res protocolInfo=\"{}\">{}</res>\
            </item>\
        </DIDL-Lite>",
        escape_xml(title),
        protocol,
        uri
    )
}

fn escape_xml(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[tauri::command]
pub fn dlna_control(
    device: DlnaDevice,
    action: String,
    uri: Option<String>,
    title: Option<String>,
    position: Option<u64>,
) -> Result<(), String> {
    let position = position.unwrap_or(0);
    let body = match action.as_str() {
        "play" => "<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>".to_string(),
        "pause" => "<u:Pause xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:Pause>".to_string(),
        "stop" => "<u:Stop xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:Stop>".to_string(),
        "seek" => format!(
            "<u:Seek xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>00:{:02}:{:02}</Target></u:Seek>",
            (position / 60) % 60,
            position % 60
        ),
        "set_uri" => {
            let uri = uri.ok_or_else(|| "缺少媒体地址".to_string())?;
            format!(
                "<u:SetAVTransportURI xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData></u:SetAVTransportURI>",
                uri,
                escape_xml(&didl_metadata(&uri, title.as_deref()))
            )
        }
        _ => return Err("未知操作".into()),
    };
    let soap_action = match action.as_str() {
        "set_uri" => "SetAVTransportURI",
        "seek" => "Seek",
        other => other,
    };
    soap(&device, soap_action, &body)
}
