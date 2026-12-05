use crate::auth::password::hash_password;
use crate::config::AppConfig;
use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

pub async fn seed_admin_if_needed(
    pool: &SqlitePool,
    config: &AppConfig,
    force_update: bool,
) -> anyhow::Result<()> {
    let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;

    if count.0 > 0 && !force_update {
        return Ok(());
    }

    let existing_admin: Option<(String,)> =
        sqlx::query_as("SELECT id FROM users WHERE username = ?")
            .bind(&config.admin_username)
            .fetch_optional(pool)
            .await?;

    let now = Utc::now().timestamp_millis();
    let password_hash = hash_password(&config.admin_password)?;

    if let Some((admin_id,)) = existing_admin {
        sqlx::query(
            "UPDATE users SET display_name = ?, password_hash = ?, role = 'admin', is_active = 1, updated_at = ? WHERE id = ?",
        )
        .bind(&config.admin_display_name)
        .bind(&password_hash)
        .bind(now)
        .bind(admin_id)
        .execute(pool)
        .await?;
        tracing::info!(username = %config.admin_username, "Admin user di-update via seeder");
    } else {
        let admin_id = Uuid::now_v7().to_string();
        sqlx::query(
            "INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)",
        )
        .bind(&admin_id)
        .bind(&config.admin_username)
        .bind(&config.admin_display_name)
        .bind(&password_hash)
        .bind(now)
        .bind(now)
        .execute(pool)
        .await?;
        tracing::info!(username = %config.admin_username, "Admin awal dibuat oleh seeder");
    }

    Ok(())
}
