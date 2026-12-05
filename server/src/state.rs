use crate::config::AppConfig;
use crate::media::worker::MediaWorkerHandle;
use sqlx::SqlitePool;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub config: Arc<AppConfig>,
    pub media_worker: MediaWorkerHandle,
}
