use axum::{http::header, routing::get, Router};
use serde::Serialize;
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener},
    thread::JoinHandle,
    time::Duration,
};
use tokio::sync::watch;
use windows_sys::Win32::NetworkManagement::{
    IpHelper::{GetIfEntry2, IF_TYPE_ETHERNET_CSMACD, IF_TYPE_IEEE80211, MIB_IF_ROW2},
    Ndis::IfOperStatusUp,
};

pub const FIRST_PORT: u16 = 8787;
const PORT_PAIRS: u16 = 50;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Address {
    pub name: String,
    pub ip: Ipv4Addr,
    pub listening: bool,
}

pub fn lan_addresses() -> Vec<Address> {
    let mut result: Vec<_> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|adapter| {
            let std::net::IpAddr::V4(ip) = adapter.ip() else {
                return None;
            };
            if !ip.is_private() {
                return None;
            }
            let mut info = MIB_IF_ROW2 {
                InterfaceIndex: adapter.index?,
                ..Default::default()
            };
            if unsafe { GetIfEntry2(&mut info) } != 0 || info.OperStatus != IfOperStatusUp {
                return None;
            }
            let length = info
                .Alias
                .iter()
                .position(|&ch| ch == 0)
                .unwrap_or(info.Alias.len());
            let name = String::from_utf16_lossy(&info.Alias[..length]);
            let ethernet_or_wifi = matches!(info.Type, IF_TYPE_ETHERNET_CSMACD | IF_TYPE_IEEE80211);
            let hardware = info.InterfaceAndOperStatusFlags._bitfield & 1 != 0;
            Some(Address {
                name,
                ip,
                listening: ethernet_or_wifi && hardware,
            })
        })
        .collect();
    result.sort_by_key(|item| {
        (
            !item.listening,
            !item.ip.octets().starts_with(&[192, 168]),
            item.ip,
        )
    });
    result.dedup_by_key(|item| item.ip);
    result
}

struct BoundPorts {
    listeners: Vec<TcpListener>,
    dav_listeners: Vec<TcpListener>,
    https_listeners: Vec<TcpListener>,
    https_dav_listeners: Vec<TcpListener>,
    _reserved: Vec<Socket>,
    port: u16,
}

fn bind_socket(ip: Ipv4Addr, port: u16) -> io::Result<Socket> {
    let socket = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP))?;
    socket.bind(&SocketAddr::V4(SocketAddrV4::new(ip, port)).into())?;
    Ok(socket)
}

fn bind_pair(
    addresses: &[Ipv4Addr],
    port: u16,
    dav_enabled: bool,
    https_enabled: bool,
) -> io::Result<BoundPorts> {
    let mut listeners = Vec::new();
    let mut dav_listeners = Vec::new();
    let mut https_listeners = Vec::new();
    let mut https_dav_listeners = Vec::new();
    let mut reserved = Vec::new();
    for &ip in addresses {
        let api = bind_socket(ip, port)?;
        let dav = bind_socket(ip, port + 1)?;
        api.listen(32)?;
        api.set_nonblocking(true)?;
        listeners.push(api.into());
        if dav_enabled {
            dav.listen(32)?;
            dav.set_nonblocking(true)?;
            dav_listeners.push(dav.into());
        } else {
            reserved.push(dav);
        }
        if https_enabled {
            let https_api = bind_socket(ip, port + 2)?;
            let https_dav = bind_socket(ip, port + 3)?;
            https_api.listen(32)?;
            https_api.set_nonblocking(true)?;
            https_dav.listen(32)?;
            https_dav.set_nonblocking(true)?;
            https_listeners.push(https_api.into());
            https_dav_listeners.push(https_dav.into());
        }
    }
    Ok(BoundPorts {
        listeners,
        dav_listeners,
        https_listeners,
        https_dav_listeners,
        _reserved: reserved,
        port,
    })
}

async fn serve_tls(
    listener: tokio::net::TcpListener,
    router: Router,
    acceptor: tokio_rustls::TlsAcceptor,
) -> io::Result<()> {
    use hyper_util::{
        rt::{TokioExecutor, TokioIo},
        server::conn::auto::Builder,
        service::TowerToHyperService,
    };
    loop {
        let Ok((stream, peer)) = listener.accept().await else {
            continue;
        };
        let acceptor = acceptor.clone();
        let router = router.clone();
        tokio::spawn(async move {
            let Ok(tls) = acceptor.accept(stream).await else {
                return;
            };
            let io = TokioIo::new(tls);
            let router = router.layer(axum::Extension(axum::extract::ConnectInfo(peer)));
            let service = TowerToHyperService::new(router);
            let _ = Builder::new(TokioExecutor::new())
                .serve_connection_with_upgrades(io, service)
                .await;
        });
    }
}

fn available_ports(
    addresses: &[Ipv4Addr],
    first: u16,
    count: u16,
    dav_enabled: bool,
    https_enabled: bool,
) -> io::Result<BoundPorts> {
    let stride = if https_enabled { 4 } else { 2 };
    (0..count)
        .find_map(|offset| {
            bind_pair(
                addresses,
                first + offset * stride,
                dav_enabled,
                https_enabled,
            )
            .ok()
        })
        .ok_or_else(|| io::Error::new(io::ErrorKind::AddrInUse, "没有可用的服务端口"))
}

pub struct Service {
    pub port: u16,
    stop: watch::Sender<bool>,
    thread: Option<JoinHandle<Result<(), String>>>,
}

impl Service {
    pub fn start(
        addresses: &[Address],
        pairing: Option<crate::pairing::Pairing>,
        dav_enabled: bool,
        https_enabled: bool,
    ) -> Result<Self, String> {
        let mut ips = vec![Ipv4Addr::LOCALHOST];
        ips.extend(
            addresses
                .iter()
                .filter(|item| item.listening)
                .map(|item| item.ip),
        );
        let lan_ips = ips[1..].to_vec();
        let bound = available_ports(&ips, FIRST_PORT, PORT_PAIRS, dav_enabled, https_enabled)
            .map_err(|e| e.to_string())?;
        let BoundPorts {
            listeners,
            dav_listeners,
            https_listeners,
            https_dav_listeners,
            _reserved,
            port,
        } = bound;
        let (stop, shutdown) = watch::channel(false);
        let (ready, startup) = std::sync::mpsc::sync_channel(1);
        let thread = std::thread::Builder::new()
            .name("unispace-http".into())
            .spawn(move || {
                let runtime = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|e| e.to_string())?;
                runtime.block_on(async move {
                    let mut workers = tokio::task::JoinSet::new();
                    let _reserved = _reserved;
                    let announcement = pairing.as_ref().and_then(|pairing| {
                        crate::discovery::Announcement::start(pairing, port, &lan_ips)
                    });
                    let announce_worker = tokio::spawn(async move {
                        if let Some(announcement) = announcement {
                            loop {
                                tokio::time::sleep(Duration::from_secs(60)).await;
                                announcement.publish();
                            }
                        }
                    });
                    let udp_worker = pairing
                        .clone()
                        .map(|pairing| tokio::spawn(crate::discovery::udp(pairing, port, lan_ips)));
                    let health = Router::new().route(
                        "/health",
                        get(|| async {
                            (
                                [(header::CONTENT_TYPE, "application/json")],
                                r#"{"status":"ok"}"#,
                            )
                        }),
                    );
                    let api_router = if let Some(pairing) = pairing.clone() {
                        let cast_pairing = pairing.clone();
                        health
                            .nest("/api/v1", pairing.routes(port))
                            .nest("/cast", crate::cast::router(crate::protocol::DavState { pairing: cast_pairing }))
                    } else {
                        health
                    };
                    for socket in listeners {
                        let listener =
                            tokio::net::TcpListener::from_std(socket).map_err(|e| e.to_string())?;
                        let routes = api_router.clone();
                        workers.spawn(async move {
                            axum::serve(
                                listener,
                                routes.into_make_service_with_connect_info::<SocketAddr>(),
                            )
                            .await
                        });
                    }
                    if let Some(pairing) = pairing.clone() {
                        let dav_router = crate::protocol::router(pairing.clone());
                        for socket in dav_listeners {
                            let listener =
                                tokio::net::TcpListener::from_std(socket).map_err(|e| e.to_string())?;
                            let router = dav_router.clone();
                            workers.spawn(async move {
                                axum::serve(
                                    listener,
                                    router.into_make_service_with_connect_info::<SocketAddr>(),
                                )
                                .await
                            });
                        }
                        if https_enabled {
                            let acceptor = crate::protocol::tls_acceptor(&pairing.settings)?;
                            for socket in https_listeners {
                                let listener = tokio::net::TcpListener::from_std(socket)
                                    .map_err(|e| e.to_string())?;
                                let router = api_router.clone();
                                let acceptor = acceptor.clone();
                                workers.spawn(async move {
                                    serve_tls(listener, router, acceptor).await
                                });
                            }
                            for socket in https_dav_listeners {
                                let listener = tokio::net::TcpListener::from_std(socket)
                                    .map_err(|e| e.to_string())?;
                                let router = dav_router.clone();
                                let acceptor = acceptor.clone();
                                workers.spawn(async move {
                                    serve_tls(listener, router, acceptor).await
                                });
                            }
                        }
                    }
                    let _ = ready.send(());
                    let mut shutdown = shutdown;
                    let result = tokio::select! {
                        _ = shutdown.wait_for(|stop| *stop) => Ok(()),
                        error = workers.join_next() => Err(format!("监听意外退出：{error:?}")),
                    };
                    announce_worker.abort();
                    let _ = announce_worker.await;
                    if let Some(worker) = udp_worker {
                        worker.abort();
                    }
                    result
                })
            })
            .map_err(|e| e.to_string())?;
        if startup.recv_timeout(Duration::from_secs(2)).is_err() {
            let _ = stop.send(true);
            return Err("无法启动服务监听。".into());
        }
        Ok(Self {
            port,
            stop,
            thread: Some(thread),
        })
    }

    pub fn ended(&self) -> bool {
        self.thread.as_ref().is_some_and(JoinHandle::is_finished)
    }

    pub fn stop(mut self) -> Result<(), String> {
        let _ = self.stop.send(true);
        self.thread
            .take()
            .unwrap()
            .join()
            .map_err(|_| "服务进程异常退出。".to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reserves_both_ports_and_moves_to_the_next_pair() {
        let ip = Ipv4Addr::LOCALHOST;
        let first = (20000..21000)
            .step_by(4)
            .find(|&port| {
                [port, port + 1, port + 2, port + 3]
                    .into_iter()
                    .all(|candidate| bind_socket(ip, candidate).is_ok())
            })
            .unwrap();
        let occupied = TcpListener::bind((ip, first + 1)).unwrap();
        let bound = available_ports(&[ip], first, 2, false, false).unwrap();
        assert_eq!(bound.port, first + 2);
        assert_eq!(bound.listeners[0].local_addr().unwrap().ip(), ip);
        assert!(TcpListener::bind((ip, first + 3)).is_err());
        drop(occupied);
    }
}
