use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub storage_dir: PathBuf,
    pub jwt_secret: String,
    pub admin_username: String,
    pub admin_password: String,
    pub admin_display_name: String,
    pub ffmpeg_bin: String,
    pub enable_mdns: bool,
    pub static_web_dir: Option<PathBuf>,
    pub server_id: String,
}

impl AppConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let port = std::env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(3000);
        let storage_dir = PathBuf::from(
            std::env::var("STORAGE_DIR").unwrap_or_else(|_| "./storage".to_string()),
        );
        let database_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
            let db_path = storage_dir.join("fanvault.db");
            format!("sqlite://{}", db_path.display())
        });
        let jwt_secret = std::env::var("JWT_SECRET")
            .unwrap_or_else(|_| "fanvault-dev-secret-change-in-production-32chars".to_string());
        let admin_username =
            std::env::var("ADMIN_USERNAME").unwrap_or_else(|_| "admin".to_string());
        let admin_password =
            std::env::var("ADMIN_PASSWORD").unwrap_or_else(|_| "fanvault-admin".to_string());
        let admin_display_name =
            std::env::var("ADMIN_DISPLAY_NAME").unwrap_or_else(|_| "Admin Keluarga".to_string());
        let ffmpeg_bin = std::env::var("FFMPEG_BIN").unwrap_or_else(|_| "ffmpeg".to_string());
        let enable_mdns = std::env::var("ENABLE_MDNS")
            .map(|v| v != "false" && v != "0")
            .unwrap_or(true);
        let static_web_dir = std::env::var("STATIC_WEB_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from);

        ensure_storage_dirs(&storage_dir)?;
        let server_id = load_or_create_server_id(&storage_dir)?;

        Ok(Self {
            host,
            port,
            database_url,
            storage_dir,
            jwt_secret,
            admin_username,
            admin_password,
            admin_display_name,
            ffmpeg_bin,
            enable_mdns,
            static_web_dir,
            server_id,
        })
    }

    pub fn originals_dir(&self) -> PathBuf {
        self.storage_dir.join("originals")
    }

    pub fn thumbs_dir(&self) -> PathBuf {
        self.storage_dir.join("thumbs")
    }

    pub fn previews_dir(&self) -> PathBuf {
        self.storage_dir.join("previews")
    }

    pub fn temp_dir(&self) -> PathBuf {
        self.storage_dir.join("temp")
    }
}

pub fn ensure_storage_dirs(storage_dir: &Path) -> anyhow::Result<()> {
    for sub in ["", "originals", "thumbs", "previews", "temp"] {
        let dir = if sub.is_empty() {
            storage_dir.to_path_buf()
        } else {
            storage_dir.join(sub)
        };
        std::fs::create_dir_all(dir)?;
    }
    Ok(())
}

pub fn load_or_create_server_id(storage_dir: &Path) -> anyhow::Result<String> {
    let id_file = storage_dir.join(".server_id");
    if id_file.exists() {
        let existing = std::fs::read_to_string(&id_file)?;
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    let id = Uuid::now_v7().to_string();
    std::fs::write(&id_file, &id)?;
    Ok(id)
}
