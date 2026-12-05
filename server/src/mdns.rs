use mdns_sd::{ServiceDaemon, ServiceInfo};
use std::collections::HashMap;

pub struct MdnsHandle {
    _daemon: ServiceDaemon,
}

pub fn start_mdns_advertiser(port: u16, server_id: &str) -> anyhow::Result<MdnsHandle> {
    let daemon = ServiceDaemon::new()?;
    let service_type = "_fanvault._tcp.local.";
    let instance_name = format!("FanVault-{}", &server_id[..server_id.len().min(8)]);
    let host_name = format!("{}.local.", instance_name.to_lowercase());

    let mut properties = HashMap::new();
    properties.insert("server_id".to_string(), server_id.to_string());
    properties.insert("version".to_string(), env!("CARGO_PKG_VERSION").to_string());

    let service_info =
        ServiceInfo::new(service_type, &instance_name, &host_name, "", port, properties)?
            .enable_addr_auto();

    daemon.register(service_info)?;
    tracing::info!(
        service = service_type,
        port = port,
        "mDNS LAN broadcaster aktif"
    );

    Ok(MdnsHandle { _daemon: daemon })
}
