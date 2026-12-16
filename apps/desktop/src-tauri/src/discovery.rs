use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
use serde_json::json;
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    time::{Duration, Instant},
};

const QUERY: &[u8] = b"Unispace_DISCOVER_V1";
const KIND: &str = "_Unispace._tcp.local.";

pub struct Announcement {
    daemon: ServiceDaemon,
    service: ServiceInfo,
}

impl Announcement {
    pub fn start(
        pairing: &crate::pairing::Pairing,
        port: u16,
        addresses: &[Ipv4Addr],
    ) -> Option<Self> {
        if addresses.is_empty() {
            return None;
        }
        let id = &pairing.settings.server_id;
        let suffix: String = id.chars().take(6).collect();
        let name = pairing.name.replace('.', "-");
        let instance = format!("Unispace-{name}-{suffix}");
        let hostname = format!("Unispace-{suffix}.local.");
        let ips: Vec<IpAddr> = addresses.iter().copied().map(IpAddr::V4).collect();
        let txt = [
            ("v", "1"),
            ("id", id.as_str()),
            ("name", pairing.name.as_str()),
            ("user", pairing.settings.username.as_str()),
            ("tls", "0"),
            ("proto", "1"),
        ];
        let service =
            ServiceInfo::new(KIND, &instance, &hostname, ips.as_slice(), port, &txt[..]).ok()?;
        let daemon = ServiceDaemon::new().ok()?;
        let announcement = Self { daemon, service };
        announcement.daemon.disable_interface(IfKind::All).ok()?;
        for ip in ips {
            announcement
                .daemon
                .enable_interface(IfKind::Addr(ip))
                .ok()?;
        }
        announcement.publish();
        Some(announcement)
    }
    pub fn publish(&self) {
        let _ = self.daemon.register(self.service.clone());
    }
}

impl Drop for Announcement {
    fn drop(&mut self) {
        if let Ok(result) = self.daemon.unregister(self.service.get_fullname()) {
            let _ = result.recv_timeout(Duration::from_millis(250));
        }
        let _ = self.daemon.shutdown();
    }
}

pub async fn udp(pairing: crate::pairing::Pairing, port: u16, ips: Vec<Ipv4Addr>) {
    if ips.is_empty() {
        return;
    }
    let interfaces: Vec<_> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|adapter| {
            if let if_addrs::IfAddr::V4(v4) = adapter.addr {
                if ips.contains(&v4.ip) {
                    return Some((
                        u32::from(v4.ip) & u32::from(v4.netmask),
                        u32::from(v4.netmask),
                    ));
                }
            }
            None
        })
        .collect();
    if interfaces.is_empty() {
        return;
    }
    // Windows broadcast reception requires a wildcard UDP socket. Replies are restricted to eligible interface subnets.
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 47823)) else {
        return;
    };
    if socket.set_nonblocking(true).is_err() {
        return;
    }
    let Ok(socket) = tokio::net::UdpSocket::from_std(socket) else {
        return;
    };
    let message = json!({"id":pairing.settings.server_id,"name":pairing.name,"port":port,"proto":1,"user":pairing.settings.username}).to_string();
    let mut recent = HashMap::<Ipv4Addr, (Instant, u8)>::new();
    let mut payload = [0; 64];
    while let Ok((len, SocketAddr::V4(peer))) = socket.recv_from(&mut payload).await {
        let ip = *peer.ip();
        if !ip.is_private()
            || !interfaces
                .iter()
                .any(|(net, mask)| u32::from(ip) & mask == *net)
            || &payload[..len] != QUERY
        {
            continue;
        }
        recent.retain(|_, (time, _)| time.elapsed() < Duration::from_secs(1));
        if recent.len() >= 256 && !recent.contains_key(&ip) {
            continue;
        }
        let (_, count) = recent.entry(ip).or_insert((Instant::now(), 0));
        if *count < 5 {
            *count += 1;
            let _ = socket.send_to(message.as_bytes(), peer).await;
        }
    }
}
