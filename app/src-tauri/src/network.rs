use futures_util::StreamExt;
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::net::{Ipv4Addr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::sync::{Mutex, Semaphore};

const DEFAULT_SERVER_PORT: u16 = 7103;
const MDNS_TOTAL_WINDOW_MS: u64 = 4_500;
const MDNS_EARLY_EXIT_GRACE_MS: u64 = 350;
const MDNS_FALLBACK_DELAY_MS: u64 = 2_200;
const SUBNET_SCAN_CONCURRENCY: usize = 48;
const SUBNET_CONNECT_TIMEOUT_MS: u64 = 650;
const SUBNET_REQUEST_TIMEOUT_MS: u64 = 1_000;
const SUBNET_SCAN_MAX_MS: u64 = 4_500;

#[derive(Debug, Serialize, Clone)]
pub struct DiscoveredServer {
    pub url: String,
    pub server_id: Option<String>,
    pub host: String,
    pub port: u16,
}

#[derive(Debug, Deserialize)]
struct HealthResponse {
    success: Option<bool>,
    data: Option<HealthData>,
}

#[derive(Debug, Deserialize)]
struct HealthData {
    #[serde(alias = "serverId")]
    server_id: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct DownloadItem {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct DownloadProgressEvent {
    pub completed: usize,
    pub total: usize,
    pub failed: usize,
    pub current_name: String,
}

#[derive(Debug, Serialize)]
pub struct NativeDownloadSummary {
    pub destination_dir: String,
    pub completed: usize,
    pub failed: usize,
}

fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 10 || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b))
}

fn detect_local_private_ipv4() -> Option<Ipv4Addr> {
    let probes = [
        "8.8.8.8:80",
        "1.1.1.1:80",
        "192.168.1.1:80",
        "192.168.0.1:80",
        "10.0.0.1:80",
    ];

    for target in probes {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect(target).is_ok() {
                if let Ok(local) = socket.local_addr() {
                    if let std::net::SocketAddr::V4(v4) = local {
                        let ip = *v4.ip();
                        if is_private_lan_ipv4(ip) {
                            return Some(ip);
                        }
                    }
                }
            }
        }
    }
    None
}

fn discover_via_mdns(cancel: Arc<AtomicBool>) -> Result<Vec<DiscoveredServer>, String> {
    let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
    let receiver = daemon
        .browse("_fanvault._tcp.local.")
        .map_err(|e| e.to_string())?;

    let mut deadline = Instant::now() + Duration::from_millis(MDNS_TOTAL_WINDOW_MS);
    let mut first_found = false;
    let mut servers = Vec::new();
    let mut seen_urls = HashSet::new();

    while Instant::now() < deadline && !cancel.load(Ordering::Relaxed) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        let poll_timeout = remaining.min(Duration::from_millis(150));
        match receiver.recv_timeout(poll_timeout) {
            Ok(ServiceEvent::ServiceResolved(info)) => {
                let port = info.get_port();
                let server_id = info
                    .get_properties()
                    .get_property_val_str("server_id")
                    .map(ToOwned::to_owned);

                for addr in info.get_addresses() {
                    if let std::net::IpAddr::V4(ipv4) = addr {
                        if ipv4.is_loopback() || ipv4.is_link_local() || ipv4.is_unspecified() {
                            continue;
                        }
                        let host = ipv4.to_string();
                        let url = format!("http://{host}:{port}");
                        if seen_urls.insert(url.clone()) {
                            servers.push(DiscoveredServer {
                                url,
                                server_id: server_id.clone(),
                                host,
                                port,
                            });
                            if !first_found {
                                first_found = true;
                                let early_deadline =
                                    Instant::now() + Duration::from_millis(MDNS_EARLY_EXIT_GRACE_MS);
                                if early_deadline < deadline {
                                    deadline = early_deadline;
                                }
                            }
                        }
                    }
                }
            }
            Ok(_) => {}
            Err(_) => {
                if receiver.is_disconnected() {
                    break;
                }
                continue;
            }
        }
    }

    let _ = daemon.shutdown();
    Ok(servers)
}

async fn scan_lan_subnet(port: u16, cancel: Arc<AtomicBool>) -> Vec<DiscoveredServer> {
    let Some(local_ip) = detect_local_private_ipv4() else {
        return Vec::new();
    };

    let [a, b, c, self_octet] = local_ip.octets();
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(SUBNET_CONNECT_TIMEOUT_MS))
        .timeout(Duration::from_millis(SUBNET_REQUEST_TIMEOUT_MS))
        .no_proxy()
        .build()
    {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };

    let semaphore = Arc::new(Semaphore::new(SUBNET_SCAN_CONCURRENCY));
    let found = Arc::new(Mutex::new(Vec::<DiscoveredServer>::new()));
    let found_any = Arc::new(AtomicBool::new(false));

    let mut octets = Vec::with_capacity(254);
    if (1..=254).contains(&self_octet) {
        octets.push(self_octet);
    }
    for octet in 1u8..=254u8 {
        if octet != self_octet {
            octets.push(octet);
        }
    }

    let scan_future = async {
        let mut handles = Vec::with_capacity(octets.len());
        for octet in octets {
            if found_any.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
                break;
            }

            let permit = match semaphore.clone().acquire_owned().await {
                Ok(p) => p,
                Err(_) => break,
            };

            if found_any.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
                drop(permit);
                break;
            }

            let client_c = client.clone();
            let found_c = found.clone();
            let found_any_c = found_any.clone();
            let cancel_c = cancel.clone();

            handles.push(tokio::spawn(async move {
                let _permit = permit;
                if found_any_c.load(Ordering::Relaxed) || cancel_c.load(Ordering::Relaxed) {
                    return;
                }

                let host = format!("{a}.{b}.{c}.{octet}");
                let base_url = format!("http://{host}:{port}");
                let health_url = format!("{base_url}/v1/health");

                let resp = match client_c.get(&health_url).send().await {
                    Ok(r) if r.status().is_success() => r,
                    _ => return,
                };

                let body = match resp.text().await {
                    Ok(t) => t,
                    Err(_) => return,
                };

                let parsed: HealthResponse = match serde_json::from_str(&body) {
                    Ok(p) => p,
                    Err(_) => return,
                };

                let server_id = parsed
                    .data
                    .and_then(|d| d.server_id)
                    .filter(|s| !s.trim().is_empty());

                if parsed.success == Some(true) && server_id.is_some() {
                    let mut guard = found_c.lock().await;
                    if !guard.iter().any(|s| s.url == base_url) {
                        guard.push(DiscoveredServer {
                            url: base_url,
                            server_id,
                            host,
                            port,
                        });
                    }
                    found_any_c.store(true, Ordering::Relaxed);
                }
            }));
        }

        for h in handles {
            let _ = h.await;
        }
    };

    let _ = tokio::time::timeout(Duration::from_millis(SUBNET_SCAN_MAX_MS), scan_future).await;

    let guard = found.lock().await;
    guard.clone()
}

fn merge_and_rank_servers(
    first: Vec<DiscoveredServer>,
    second: Vec<DiscoveredServer>,
) -> Vec<DiscoveredServer> {
    let mut seen = HashSet::new();
    let mut merged = Vec::new();
    for item in first.into_iter().chain(second.into_iter()) {
        if seen.insert(item.url.clone()) {
            merged.push(item);
        }
    }
    merged.sort_by_key(|s| {
        let is_private = s
            .host
            .parse::<Ipv4Addr>()
            .map(is_private_lan_ipv4)
            .unwrap_or(false);
        (!is_private, s.url.clone())
    });
    merged
}

#[tauri::command]
pub async fn discover_lan_server() -> Result<Vec<DiscoveredServer>, String> {
    let mdns_cancel = Arc::new(AtomicBool::new(false));
    let mdns_cancel_worker = mdns_cancel.clone();

    let mut mdns_handle = tokio::task::spawn_blocking(move || discover_via_mdns(mdns_cancel_worker));

    // Phase 1: Give mDNS a clean 2.2s head start (exits in ~350ms after first hit).
    match tokio::time::timeout(
        Duration::from_millis(MDNS_FALLBACK_DELAY_MS),
        &mut mdns_handle,
    )
    .await
    {
        Ok(Ok(Ok(mdns_servers))) if !mdns_servers.is_empty() => {
            return Ok(merge_and_rank_servers(mdns_servers, Vec::new()));
        }
        Ok(_) => {
            // mDNS finished early with 0 servers or errored (e.g. multicast blocked):
            // immediately fall back to concurrent /24 subnet health scan.
            let subnet_cancel = Arc::new(AtomicBool::new(false));
            let subnet_servers = scan_lan_subnet(DEFAULT_SERVER_PORT, subnet_cancel).await;
            return Ok(merge_and_rank_servers(subnet_servers, Vec::new()));
        }
        Err(_) => {
            // Phase 2: mDNS still hasn't resolved after 2.2s — run /24 subnet scan
            // concurrently while letting mDNS finish its 4.5s window.
        }
    }

    let subnet_cancel = Arc::new(AtomicBool::new(false));
    let subnet_servers = scan_lan_subnet(DEFAULT_SERVER_PORT, subnet_cancel).await;

    if !subnet_servers.is_empty() {
        mdns_cancel.store(true, Ordering::Relaxed);
    }

    let mdns_servers = match tokio::time::timeout(Duration::from_millis(2_500), mdns_handle).await {
        Ok(Ok(Ok(list))) => list,
        _ => Vec::new(),
    };

    Ok(merge_and_rank_servers(mdns_servers, subnet_servers))
}

fn sanitize_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | '\0' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    if cleaned.trim().is_empty() {
        "file".to_string()
    } else {
        cleaned
    }
}

fn unique_dest_path(dir: &Path, filename: &str) -> PathBuf {
    let clean = sanitize_name(filename);
    let candidate = dir.join(&clean);
    if !candidate.exists() {
        return candidate;
    }

    let p = Path::new(&clean);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = p.extension().and_then(|e| e.to_str());

    for idx in 1..10_000 {
        let next_name = match ext {
            Some(e) => format!("{stem} ({idx}).{e}"),
            None => format!("{stem} ({idx})"),
        };
        let path = dir.join(next_name);
        if !path.exists() {
            return path;
        }
    }

    dir.join(clean)
}

#[tauri::command]
pub async fn download_files_native(
    app: AppHandle,
    items: Vec<DownloadItem>,
    subfolder: Option<String>,
    access_token: String,
) -> Result<NativeDownloadSummary, String> {
    if items.is_empty() {
        return Err("Tidak ada file untuk diunduh".to_string());
    }

    let base_dl = dirs::download_dir()
        .or_else(dirs::document_dir)
        .ok_or_else(|| "Folder Downloads tidak ditemukan".to_string())?;

    let mut target_dir = base_dl.join("FanVault");
    if let Some(sub) = subfolder.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        target_dir = target_dir.join(sanitize_name(sub));
    }
    tokio::fs::create_dir_all(&target_dir)
        .await
        .map_err(|e| e.to_string())?;

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let total = items.len();
    let completed = Arc::new(AtomicUsize::new(0));
    let failed = Arc::new(AtomicUsize::new(0));
    let semaphore = Arc::new(Semaphore::new(4));
    let dir_lock = Arc::new(tokio::sync::Mutex::new(()));

    let mut handles = Vec::with_capacity(total);
    for item in items {
        let permit = semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| e.to_string())?;
        let client_c = client.clone();
        let app_c = app.clone();
        let target_c = target_dir.clone();
        let token_c = access_token.clone();
        let completed_c = completed.clone();
        let failed_c = failed.clone();
        let lock_c = dir_lock.clone();

        handles.push(tokio::spawn(async move {
            let _permit = permit;
            let dest_path = {
                let _guard = lock_c.lock().await;
                let p = unique_dest_path(&target_c, &item.name);
                // Reserve filename immediately
                let _ = tokio::fs::File::create(&p).await;
                p
            };

            let res = async {
                let resp = client_c
                    .get(&item.url)
                    .bearer_auth(&token_c)
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;

                if !resp.status().is_success() {
                    return Err(format!("HTTP {}", resp.status()));
                }

                let mut file = tokio::fs::File::create(&dest_path)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut stream = resp.bytes_stream();
                while let Some(chunk) = stream.next().await {
                    let data = chunk.map_err(|e| e.to_string())?;
                    file.write_all(&data).await.map_err(|e| e.to_string())?;
                }
                file.flush().await.map_err(|e| e.to_string())?;
                Ok::<(), String>(())
            }
            .await;

            if res.is_err() {
                let _ = tokio::fs::remove_file(&dest_path).await;
                failed_c.fetch_add(1, Ordering::Relaxed);
            } else {
                completed_c.fetch_add(1, Ordering::Relaxed);
            }

            let _ = app_c.emit(
                "download-progress",
                DownloadProgressEvent {
                    completed: completed_c.load(Ordering::Relaxed),
                    total,
                    failed: failed_c.load(Ordering::Relaxed),
                    current_name: item.name,
                },
            );
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    Ok(NativeDownloadSummary {
        destination_dir: target_dir.to_string_lossy().to_string(),
        completed: completed.load(Ordering::Relaxed),
        failed: failed.load(Ordering::Relaxed),
    })
}
