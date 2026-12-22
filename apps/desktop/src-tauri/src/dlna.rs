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
    // 设备描述通常挂在非 80 端口（如电视的随机高位端口），必须沿用 URL 里的端口。
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, port.parse().unwrap_or(80)),
        None => (authority, 80),
    };
    let addrs = (host, port)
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

fn local_ipv4_interfaces() -> Vec<(Ipv4Addr, Ipv4Addr)> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|adapter| match adapter.addr {
            if_addrs::IfAddr::V4(v4) if !v4.ip.is_loopback() => Some((v4.ip, v4.netmask)),
            _ => None,
        })
        .collect()
}

fn search_socket(interface: Ipv4Addr) -> Option<UdpSocket> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
    socket.set_reuse_address(true).ok()?;
    socket.set_nonblocking(true).ok()?;
    // UPnP control points listen on UDP/1900 for SSDP responses. Many TVs ignore
    // searches sent from an ephemeral source port.
    socket.bind(&socket2::SockAddr::from(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 1900)))).ok()?;
    // 必须加入 SSDP 组播组（IGMP membership），否则系统不会把组播的 ssdp:alive 公告投递给本套接字，
    // 只设置发送网卡是收不到公告的。
    socket
        .join_multicast_v4(&Ipv4Addr::new(239, 255, 255, 250), &interface)
        .ok()?;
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

fn unicast_targets(interfaces: &[(Ipv4Addr, Ipv4Addr)]) -> Vec<SocketAddr> {
    let mut targets = Vec::new();
    let mut seen = HashSet::new();
    for (interface, netmask) in interfaces {
        if interface.is_loopback() {
            continue;
        }
        let network = u32::from(*interface) & u32::from(*netmask);
        let broadcast = network | !u32::from(*netmask);
        for host in network.saturating_add(1)..broadcast {
            let candidate = Ipv4Addr::from(host);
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
    // 相对地址优先按 URLBase 解析：部分电视（如海信）的 URLBase 与描述文件所在目录不同，
    // 按 location 目录拼接会得到错误路径，设备会返回 400。
    let base = tag(xml, "URLBase")
        .filter(|value| value.starts_with("http"))
        .unwrap_or_else(|| {
            location
                .rsplit_once('/')
                .map(|(prefix, _)| prefix)
                .unwrap_or(location)
                .to_string()
        });
    let base = base.trim_end_matches('/');
    let friendly = tag(xml, "friendlyName").unwrap_or_else(|| "DLNA 设备".into());
    // 设备身份优先用 UDN（UUID）：LOCATION 带端口，电视重启换端口后旧 id 会失效、选中态丢失。
    let id = tag(xml, "UDN").unwrap_or_else(|| location.to_string());
    Some(DlnaDevice {
        id,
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
    for (ip, _) in local_ipv4_interfaces() {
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
    for (interface, _) in &interfaces {
        if let Some(socket) = search_socket(*interface) {
            sockets.push(socket);
        }
    }
    if sockets.is_empty() {
        return Vec::new();
    }
    let messages = search_messages();
    let unicast_targets = unicast_targets(&interfaces);
    // 部分电视不回复 M-SEARCH，只周期性发送 ssdp:alive 公告（实测约 4 秒一次），
    // 窗口需要覆盖至少一个公告周期。
    let deadline = Instant::now() + Duration::from_millis(5600);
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
                let is_renderer_announcement = response.starts_with("NOTIFY * HTTP/1.1")
                    && response.lines().any(|line| {
                        line.trim().eq_ignore_ascii_case("NT: upnp:rootdevice")
                            || line.trim().eq_ignore_ascii_case(
                                "NT: urn:schemas-upnp-org:device:MediaRenderer:1",
                            )
                    });
                if response.contains("NTS: ssdp:byebye") {
                    continue;
                }
                let location = parse_location(&response);
                if !is_renderer_announcement && location.is_none() {
                    continue;
                }
                let Some(location) = location else {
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

fn fault_detail(response: &str) -> Option<String> {
    // 设备拒绝指令时 SOAP Fault 里带有真实原因（如海信的 UPnPError 描述），
    // 透传给前端比泛化提示更利于排障。
    tag(response, "faultstring")
        .or_else(|| tag(response, "errorDescription"))
        .filter(|value| !value.is_empty())
}

fn soap_request(dlna_device: &DlnaDevice, action: &str, body: &str) -> Result<String, String> {
    let trimmed = dlna_device
        .control_url
        .strip_prefix("http://")
        .ok_or_else(|| "仅支持 http 地址".to_string())?;
    let (authority, path) = trimmed
        .split_once('/')
        .map(|(host, rest)| (host, format!("/{rest}")))
        .unwrap_or((trimmed, "/".to_string()));
    // 控制地址同样可能带非 80 端口，必须沿用 URL 里的端口。
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, port.parse().unwrap_or(80)),
        None => (authority, 80),
    };
    let addrs = (host, port)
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
            // 个别设备 2xx 响应里仍携带 SOAP Fault
            if let Some(detail) = fault_detail(&response) {
                return Err(format!("设备拒绝了指令：{detail}"));
            }
            return Ok(response);
        }
        if response.is_empty() {
            last_error = "空响应".into();
        } else if let Some(detail) = fault_detail(&response) {
            last_error = format!("设备拒绝了指令：{detail}");
        } else {
            last_error = "设备拒绝了指令".into();
        }
    }
    Err(last_error)
}

fn soap(dlna_device: &DlnaDevice, action: &str, body: &str) -> Result<(), String> {
    soap_request(dlna_device, action, body).map(|_| ())
}

fn resolve_mime(uri: &str, mime_hint: Option<&str>) -> String {
    // 优先使用调用方给出的真实 MIME（投放链接本身不带扩展名），其次退回按 URL 扩展名推断。
    mime_hint
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| match uri.rsplit_once('.').map(|(_, ext)| ext.to_lowercase()) {
            Some(ext) if ["mp4", "m4v"].contains(&ext.as_str()) => "video/mp4".to_string(),
            Some(ext) if ["mkv", "ts", "flv", "wmv"].contains(&ext.as_str()) => "video/x-matroska".to_string(),
            Some(ext) if ["jpg", "jpeg"].contains(&ext.as_str()) => "image/jpeg".to_string(),
            Some(ext) if ext == "png" => "image/png".to_string(),
            Some(ext) if ["heic", "heif"].contains(&ext.as_str()) => "image/heic".to_string(),
            _ => "application/octet-stream".to_string(),
        })
}

fn didl_metadata(uri: &str, title: Option<&str>, mime_hint: Option<&str>) -> String {
    let mime = resolve_mime(uri, mime_hint);
    let protocol = if mime.starts_with("image/") {
        "http-get:*:*:*".to_string()
    } else {
        format!("http-get:*:{mime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000")
    };
    let title = title
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("家庭云空间");
    // 部分电视（海信 VIDAA）的 DIDLParser 按 upnp:class 判定媒体类型，
    // 缺失时 MediaItem 类型为空、setUri 抛异常导致无法装载。
    let class = if mime.starts_with("video/") {
        "object.item.videoItem.movie"
    } else if mime.starts_with("audio/") {
        "object.item.audioItem.musicTrack"
    } else {
        "object.item.imageItem"
    };
    format!(
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">\
            <item id=\"0\" parentID=\"-1\" restricted=\"0\">\
                <dc:title>{}</dc:title>\
                <upnp:class>{}</upnp:class>\
                <upnp:albumArtURI></upnp:albumArtURI>\
                <upnp:artist>家庭云空间</upnp:artist>\
                <res protocolInfo=\"{}\">{}</res>\
            </item>\
        </DIDL-Lite>",
        escape_xml(title),
        class,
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

fn seek_body(position: u64) -> String {
    // REL_TIME 必须是 HH:MM:SS：小时位不能丢，否则超过 1 小时的素材续播位置会错。
    format!(
        "<u:Seek xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>{}:{:02}:{:02}</Target></u:Seek>",
        position / 3600,
        (position % 3600) / 60,
        position % 60
    )
}

fn parse_rel_time(value: &str) -> u64 {
    let parts: Vec<&str> = value.split(':').collect();
    if parts.len() != 3 {
        return 0;
    }
    parts[0].parse().unwrap_or(0) * 3600
        + parts[1].parse().unwrap_or(0) * 60
        + parts[2].parse().unwrap_or(0)
}

#[tauri::command]
pub fn dlna_position(device: DlnaDevice) -> Result<(u64, u64), String> {
    let info = soap_request(
        &device,
        "GetPositionInfo",
        "<u:GetPositionInfo xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:GetPositionInfo>",
    )?;
    Ok((
        tag(&info, "RelTime").map(|value| parse_rel_time(&value)).unwrap_or(0),
        tag(&info, "TrackDuration").map(|value| parse_rel_time(&value)).unwrap_or(0),
    ))
}

#[tauri::command]
pub fn dlna_control(
    device: DlnaDevice,
    action: String,
    uri: Option<String>,
    title: Option<String>,
    mime: Option<String>,
    position: Option<u64>,
) -> Result<(), String> {
    let position = position.unwrap_or(0);
    if action == "set_uri" {
        let uri = uri.ok_or_else(|| "缺少媒体地址".to_string())?;
        // 投屏前先做本地校验、失败早报（借鉴 TVBox 的 supportsDlna：不支持的媒体不碰网络）。
        if !uri.starts_with("http://") {
            return Err("投屏地址需要是局域网 HTTP 直链。".into());
        }
        let resolved_mime = resolve_mime(&uri, mime.as_deref());
        if !["video/", "audio/", "image/"]
            .iter()
            .any(|prefix| resolved_mime.starts_with(prefix))
        {
            return Err("该媒体类型暂不支持投屏。".into());
        }
        let body = format!(
            "<u:SetAVTransportURI xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData></u:SetAVTransportURI>",
            uri,
            escape_xml(&didl_metadata(&uri, title.as_deref(), Some(&resolved_mime)))
        );
        soap(&device, "SetAVTransportURI", &body)?;
        // 电视收到 SetAVTransportURI 后只装载媒体、不会自动起播。
        // 借鉴 TVBox 的回调链：先确认装载完成再 Play；用 GetPositionInfo 的 TrackURI
        // 轮询确认，盲等 300ms 只作超时兜底，避免对装载慢的设备起播过早。
        let mut loaded = false;
        for _ in 0..5 {
            std::thread::sleep(Duration::from_millis(400));
            if let Ok(info) = soap_request(
                &device,
                "GetPositionInfo",
                "<u:GetPositionInfo xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:GetPositionInfo>",
            ) {
                if tag(&info, "TrackURI").as_deref() == Some(uri.as_str()) {
                    loaded = true;
                    break;
                }
            }
        }
        if !loaded {
            std::thread::sleep(Duration::from_millis(300));
        }
        soap(
            &device,
            "Play",
            "<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>",
        )?;
        // 断点续播：带进度投放时补一条 Seek；Seek 失败不影响已起播的播放（借鉴 TVBox 容错）。
        if position > 0 {
            let _ = soap(&device, "Seek", &seek_body(position));
        }
        return Ok(());
    }
    let body = match action.as_str() {
        "play" => "<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>".to_string(),
        "pause" => "<u:Pause xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:Pause>".to_string(),
        "stop" => "<u:Stop xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:Stop>".to_string(),
        "seek" => seek_body(position),
        _ => return Err("未知操作".into()),
    };
    let soap_action = match action.as_str() {
        "seek" => "Seek",
        other => other,
    };
    soap(&device, soap_action, &body)
}
