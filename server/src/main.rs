use fanvault_server::auth::seed::seed_admin_if_needed;
use fanvault_server::config::AppConfig;
use fanvault_server::db::init_pool;
use fanvault_server::mdns::start_mdns_advertiser;
use fanvault_server::media::worker::spawn_media_worker;
use fanvault_server::state::AppState;
use fanvault_server::build_router;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("fanvault_server=info,tower_http=warn")),
        )
        .init();

    let config = Arc::new(AppConfig::from_env()?);
    let db = init_pool(&config.database_url).await?;

    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--seed") {
        seed_admin_if_needed(&db, &config, true).await?;
        tracing::info!("Seeder selesai dijalankan.");
        return Ok(());
    }

    seed_admin_if_needed(&db, &config, false).await?;

    let media_worker = spawn_media_worker(db.clone(), config.clone());

    // Purge expired trash (> 30 days) on startup and every 6 hours
    {
        let db_trash = db.clone();
        let cfg_trash = config.clone();
        tokio::spawn(async move {
            loop {
                match fanvault_server::trash::purge_expired_trash(&db_trash, &cfg_trash).await {
                    Ok(n) if n > 0 => {
                        tracing::info!(purged = n, "Membersihkan item kotak sampah kedaluwarsa");
                    }
                    Err(err) => {
                        tracing::warn!(error = ?err, "Gagal membersihkan kotak sampah kedaluwarsa");
                    }
                    _ => {}
                }
                tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
            }
        });
    }
    let _mdns = if config.enable_mdns {
        match start_mdns_advertiser(config.port, &config.server_id) {
            Ok(handle) => Some(handle),
            Err(err) => {
                tracing::warn!(error = ?err, "Gagal memulai mDNS LAN broadcaster");
                None
            }
        }
    } else {
        None
    };

    let state = AppState {
        db,
        config: config.clone(),
        media_worker,
        transcode_locks: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
    };

    let app = build_router(state);
    let addr: SocketAddr = format!("{}:{}", config.host, config.port).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(addr = %addr, server_id = %config.server_id, "FanVault server berjalan");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("FanVault server dimatikan dengan aman");
}
