use crate::auth::extractor::{AdminUser, AuthMediaUser, AuthUser};
use crate::config::AppConfig;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::media::storage_paths::{original_path, remove_file_variants, thumb_path};
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::{BTreeMap, HashSet};

pub const TRASH_RETENTION_DAYS: i64 = 30;
const TRASH_RETENTION_MS: i64 = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TrashedFileDto {
    pub id: String,
    pub folder_id: Option<String>,
    pub owner_id: String,
    pub name: String,
    pub mime_type: String,
    pub media_kind: String,
    pub visibility: String,
    pub size_bytes: i64,
    pub thumb_status: String,
    pub thumbhash: Option<String>,
    pub deleted_at: i64,
    pub deleted_by: Option<String>,
    pub deleted_by_name: Option<String>,
    pub expires_at: i64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TrashedFolderDto {
    pub id: String,
    pub parent_id: Option<String>,
    pub owner_id: String,
    pub name: String,
    pub access_mode: String,
    pub item_count: i64,
    pub total_size_bytes: i64,
    pub deleted_at: i64,
    pub deleted_by: Option<String>,
    pub deleted_by_name: Option<String>,
    pub expires_at: i64,
}

#[derive(Debug, Serialize)]
pub struct TrashListResponse {
    pub folders: Vec<TrashedFolderDto>,
    pub files: Vec<TrashedFileDto>,
    pub total_bytes: i64,
    pub retention_days: i64,
}

#[derive(Debug, Deserialize)]
pub struct TrashActionPayload {
    #[serde(default)]
    pub file_ids: Vec<String>,
    #[serde(default)]
    pub folder_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct TrashActionResult {
    pub files_affected: usize,
    pub folders_affected: usize,
}

#[derive(Debug, Serialize)]
pub struct StorageStatsDto {
    pub total_bytes: i64,
    pub total_files: i64,
    pub total_folders: i64,
    pub images_bytes: i64,
    pub images_count: i64,
    pub videos_bytes: i64,
    pub videos_count: i64,
    pub documents_bytes: i64,
    pub documents_count: i64,
    pub other_bytes: i64,
    pub other_count: i64,
    pub trash_bytes: i64,
    pub trash_count: i64,
    pub disk_total_bytes: u64,
    pub disk_free_bytes: u64,
    pub disk_used_bytes: u64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AdminFileInsightDto {
    pub id: String,
    pub folder_id: Option<String>,
    pub folder_name: Option<String>,
    pub owner_id: String,
    pub owner_name: String,
    pub name: String,
    pub mime_type: String,
    pub media_kind: String,
    pub visibility: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub thumb_status: String,
    pub thumbhash: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_seen_at: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct DuplicateGroupDto {
    pub sha256: String,
    pub size_bytes: i64,
    pub wasted_bytes: i64,
    pub count: usize,
    pub files: Vec<AdminFileInsightDto>,
}

#[derive(Debug, Serialize)]
pub struct DuplicatesResponse {
    pub groups: Vec<DuplicateGroupDto>,
    pub total_groups: usize,
    pub total_duplicate_files: usize,
    pub total_wasted_bytes: i64,
}

#[derive(Debug, Deserialize)]
pub struct AdminInsightsQuery {
    pub mode: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct AdminInsightsResponse {
    pub mode: String,
    pub files: Vec<AdminFileInsightDto>,
    pub total_bytes: i64,
}

const ADMIN_FILE_INSIGHT_SELECT_SQL: &str = r#"
SELECT
    fl.id,
    fl.folder_id,
    fo.name AS folder_name,
    fl.owner_id,
    COALESCE(u.display_name, '') AS owner_name,
    fl.name,
    fl.mime_type,
    fl.media_kind,
    fl.visibility,
    fl.size_bytes,
    fl.sha256,
    fl.thumb_status,
    fl.thumbhash,
    fl.width,
    fl.height,
    fl.created_at,
    fl.updated_at,
    fl.last_seen_at
FROM files fl
JOIN users u ON u.id = fl.owner_id
LEFT JOIN folders fo ON fo.id = fl.folder_id AND fo.deleted_at IS NULL
"#;

pub fn trash_router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_trash))
        .route("/restore", post(restore_trash))
        .route("/purge", post(purge_trash))
        .route("/empty", delete(empty_trash))
        .route("/files/{id}/thumb", get(serve_trash_thumb))
}

async fn list_trash(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> ApiResult<Json<ApiResponse<TrashListResponse>>> {
    let folders: Vec<TrashedFolderDto> = sqlx::query_as(&format!(
        r#"
        SELECT
            f.id,
            f.parent_id,
            f.owner_id,
            f.name,
            f.access_mode,
            (
                (SELECT COUNT(*) FROM folders cf WHERE cf.trashed_by_folder_id = f.id) +
                (SELECT COUNT(*) FROM files fl WHERE fl.trashed_by_folder_id = f.id)
            ) AS item_count,
            COALESCE((SELECT SUM(fl.size_bytes) FROM files fl WHERE fl.trashed_by_folder_id = f.id), 0) AS total_size_bytes,
            f.deleted_at,
            f.deleted_by,
            u.display_name AS deleted_by_name,
            (f.deleted_at + {TRASH_RETENTION_MS}) AS expires_at
        FROM folders f
        LEFT JOIN users u ON u.id = f.deleted_by
        WHERE f.deleted_at IS NOT NULL AND f.trashed_by_folder_id IS NULL
        ORDER BY f.deleted_at DESC
        "#
    ))
    .fetch_all(&state.db)
    .await?;

    let files: Vec<TrashedFileDto> = sqlx::query_as(&format!(
        r#"
        SELECT
            fl.id,
            fl.folder_id,
            fl.owner_id,
            fl.name,
            fl.mime_type,
            fl.media_kind,
            fl.visibility,
            fl.size_bytes,
            fl.thumb_status,
            fl.thumbhash,
            fl.deleted_at,
            fl.deleted_by,
            u.display_name AS deleted_by_name,
            (fl.deleted_at + {TRASH_RETENTION_MS}) AS expires_at
        FROM files fl
        LEFT JOIN users u ON u.id = fl.deleted_by
        WHERE fl.deleted_at IS NOT NULL AND fl.trashed_by_folder_id IS NULL
        ORDER BY fl.deleted_at DESC
        "#
    ))
    .fetch_all(&state.db)
    .await?;

    let (total_bytes,): (i64,) = sqlx::query_as(
        "SELECT COALESCE(SUM(size_bytes), 0) FROM files WHERE deleted_at IS NOT NULL",
    )
    .fetch_one(&state.db)
    .await?;

    Ok(ApiResponse::ok(TrashListResponse {
        folders,
        files,
        total_bytes,
        retention_days: TRASH_RETENTION_DAYS,
    }))
}

async fn restore_trash(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(payload): Json<TrashActionPayload>,
) -> ApiResult<Json<ApiResponse<TrashActionResult>>> {
    if payload.file_ids.is_empty() && payload.folder_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 item".to_string()));
    }

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;
    let mut folders_affected = 0usize;
    let mut files_affected = 0usize;

    for folder_id in &payload.folder_ids {
        let meta: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT parent_id FROM folders WHERE id = ? AND deleted_at IS NOT NULL",
        )
        .bind(folder_id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some((parent_id,)) = meta else {
            continue;
        };

        let parent_alive = if let Some(ref pid) = parent_id {
            let found: Option<(String,)> =
                sqlx::query_as("SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL")
                    .bind(pid)
                    .fetch_optional(&mut *tx)
                    .await?;
            found.is_some()
        } else {
            false
        };

        let next_parent = if parent_alive { parent_id } else { None };

        sqlx::query(
            "UPDATE folders SET parent_id = ?, deleted_at = NULL, deleted_by = NULL, trashed_by_folder_id = NULL, updated_at = ? WHERE id = ?",
        )
        .bind(&next_parent)
        .bind(now)
        .bind(folder_id)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE folders SET deleted_at = NULL, deleted_by = NULL, trashed_by_folder_id = NULL, updated_at = ? WHERE trashed_by_folder_id = ?",
        )
        .bind(now)
        .bind(folder_id)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE files SET deleted_at = NULL, deleted_by = NULL, trashed_by_folder_id = NULL, updated_at = ? WHERE trashed_by_folder_id = ?",
        )
        .bind(now)
        .bind(folder_id)
        .execute(&mut *tx)
        .await?;

        folders_affected += 1;
    }

    for file_id in &payload.file_ids {
        let meta: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT folder_id FROM files WHERE id = ? AND deleted_at IS NOT NULL",
        )
        .bind(file_id)
        .fetch_optional(&mut *tx)
        .await?;

        let Some((folder_id,)) = meta else {
            continue;
        };

        let folder_alive = if let Some(ref fid) = folder_id {
            let found: Option<(String,)> =
                sqlx::query_as("SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL")
                    .bind(fid)
                    .fetch_optional(&mut *tx)
                    .await?;
            found.is_some()
        } else {
            false
        };

        let next_folder = if folder_alive { folder_id } else { None };

        sqlx::query(
            "UPDATE files SET folder_id = ?, deleted_at = NULL, deleted_by = NULL, trashed_by_folder_id = NULL, updated_at = ? WHERE id = ?",
        )
        .bind(&next_folder)
        .bind(now)
        .bind(file_id)
        .execute(&mut *tx)
        .await?;

        files_affected += 1;
    }

    tx.commit().await?;

    Ok(ApiResponse::ok(TrashActionResult {
        files_affected,
        folders_affected,
    }))
}

async fn purge_trash(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(payload): Json<TrashActionPayload>,
) -> ApiResult<Json<ApiResponse<TrashActionResult>>> {
    if payload.file_ids.is_empty() && payload.folder_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 item".to_string()));
    }

    let mut disk_targets: Vec<(String, String)> = Vec::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut folders_affected = 0usize;
    let mut files_affected = 0usize;

    let mut tx = state.db.begin().await?;

    for folder_id in &payload.folder_ids {
        let exists: Option<(String,)> =
            sqlx::query_as("SELECT id FROM folders WHERE id = ? AND deleted_at IS NOT NULL")
                .bind(folder_id)
                .fetch_optional(&mut *tx)
                .await?;
        if exists.is_none() {
            continue;
        }

        let folder_files: Vec<(String, String)> = sqlx::query_as(
            r#"
            WITH RECURSIVE tree(id) AS (
                SELECT ?
                UNION ALL
                SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id
            )
            SELECT id, storage_rel FROM files
            WHERE deleted_at IS NOT NULL AND (trashed_by_folder_id = ? OR folder_id IN (SELECT id FROM tree))
            "#,
        )
        .bind(folder_id)
        .bind(folder_id)
        .fetch_all(&mut *tx)
        .await?;

        for (fid, rel) in folder_files {
            if seen_files.insert(fid.clone()) {
                disk_targets.push((fid, rel));
            }
        }

        sqlx::query("DELETE FROM folders WHERE id = ? AND deleted_at IS NOT NULL")
            .bind(folder_id)
            .execute(&mut *tx)
            .await?;

        folders_affected += 1;
    }

    for file_id in &payload.file_ids {
        let row: Option<(String, String)> = sqlx::query_as(
            "SELECT id, storage_rel FROM files WHERE id = ? AND deleted_at IS NOT NULL",
        )
        .bind(file_id)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some((fid, rel)) = row {
            sqlx::query("DELETE FROM files WHERE id = ?")
                .bind(&fid)
                .execute(&mut *tx)
                .await?;
            if seen_files.insert(fid.clone()) {
                disk_targets.push((fid, rel));
            }
            files_affected += 1;
        }
    }

    tx.commit().await?;

    let config = state.config.clone();
    tokio::spawn(async move {
        for (fid, rel) in disk_targets {
            remove_file_variants(&config, &fid, &rel).await;
        }
    });

    Ok(ApiResponse::ok(TrashActionResult {
        files_affected,
        folders_affected,
    }))
}

async fn empty_trash(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> ApiResult<Json<ApiResponse<TrashActionResult>>> {
    let mut tx = state.db.begin().await?;

    let disk_targets: Vec<(String, String)> =
        sqlx::query_as("SELECT id, storage_rel FROM files WHERE deleted_at IS NOT NULL")
            .fetch_all(&mut *tx)
            .await?;

    let folders_res = sqlx::query("DELETE FROM folders WHERE deleted_at IS NOT NULL")
        .execute(&mut *tx)
        .await?;

    let _files_res = sqlx::query("DELETE FROM files WHERE deleted_at IS NOT NULL")
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    let config = state.config.clone();
    let files_affected = disk_targets.len();
    tokio::spawn(async move {
        for (fid, rel) in disk_targets {
            remove_file_variants(&config, &fid, &rel).await;
        }
    });

    Ok(ApiResponse::ok(TrashActionResult {
        files_affected,
        folders_affected: folders_res.rows_affected() as usize,
    }))
}

async fn serve_trash_thumb(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    Path(file_id): Path<String>,
) -> Result<Response, AppError> {
    if !user.is_admin() {
        return Err(AppError::Forbidden(
            "Hanya admin yang dapat mengakses kotak sampah".to_string(),
        ));
    }

    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT mime_type, storage_rel FROM files WHERE id = ? AND deleted_at IS NOT NULL",
    )
    .bind(&file_id)
    .fetch_optional(&state.db)
    .await?;

    let Some((mime_type, storage_rel)) = row else {
        return Err(AppError::NotFound("File tidak ditemukan".to_string()));
    };

    let t_path = thumb_path(&state.config, &file_id);
    if t_path.exists() {
        let bytes = tokio::fs::read(&t_path).await?;
        return Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, "image/webp")
            .header(CACHE_CONTROL, "private, max-age=300")
            .body(Body::from(bytes))
            .map_err(|e| AppError::Internal(e.into()));
    }

    let orig = original_path(&state.config, &storage_rel);
    if orig.exists() && mime_type.starts_with("image/") {
        let bytes = tokio::fs::read(&orig).await?;
        return Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime_type)
            .header(CACHE_CONTROL, "private, max-age=60")
            .body(Body::from(bytes))
            .map_err(|e| AppError::Internal(e.into()));
    }

    Err(AppError::NotFound("Thumbnail tidak tersedia".to_string()))
}

fn strip_windows_verbatim_prefix(path: &std::path::Path) -> std::path::PathBuf {
    #[cfg(windows)]
    {
        if let Some(s) = path.to_str() {
            if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
                return std::path::PathBuf::from(format!(r"\\{rest}"));
            }
            if let Some(rest) = s.strip_prefix(r"\\?\") {
                return std::path::PathBuf::from(rest);
            }
        }
    }
    path.to_path_buf()
}

pub fn query_disk_space(path: &std::path::Path) -> (u64, u64, u64) {
    let try_stat = |p: &std::path::Path| -> std::io::Result<(u64, u64, u64)> {
        let fs = fs4::statvfs(p)?;
        let total = fs.total_space();
        let free = fs.available_space();
        let used = total.saturating_sub(free);
        Ok((total, free, used))
    };

    let resolved = if path.is_absolute() {
        path.to_path_buf()
    } else if let Ok(cwd) = std::env::current_dir() {
        cwd.join(path)
    } else {
        path.to_path_buf()
    };

    // Prefer canonicalized path (resolves `.` / `..`, forward slashes, and mount/junction targets)
    // with Windows verbatim `\\?\` prefix stripped for maximum Win32 API compatibility.
    if let Ok(canonical) = std::fs::canonicalize(&resolved) {
        let normalized = strip_windows_verbatim_prefix(&canonical);
        if let Ok(stats) = try_stat(&normalized) {
            if stats.0 > 0 {
                return stats;
            }
        }
        if normalized != canonical {
            if let Ok(stats) = try_stat(&canonical) {
                if stats.0 > 0 {
                    return stats;
                }
            }
        }
    }

    match try_stat(&resolved) {
        Ok(stats) if stats.0 > 0 => stats,
        Ok(stats) => {
            tracing::warn!(
                path = %path.display(),
                resolved = %resolved.display(),
                "Disk space query returned zero total bytes"
            );
            stats
        }
        Err(err) => {
            tracing::warn!(
                path = %path.display(),
                resolved = %resolved.display(),
                error = %err,
                "Failed to query disk space for storage directory"
            );
            (0, 0, 0)
        }
    }
}

pub async fn get_storage_stats(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> ApiResult<Json<ApiResponse<StorageStatsDto>>> {
    let grouped: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT media_kind, COUNT(*), COALESCE(SUM(size_bytes), 0) FROM files WHERE deleted_at IS NULL GROUP BY media_kind",
    )
    .fetch_all(&state.db)
    .await?;

    let (total_folders,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM folders WHERE deleted_at IS NULL")
            .fetch_one(&state.db)
            .await?;

    let storage_dir = state.config.storage_dir.clone();
    let (disk_total_bytes, disk_free_bytes, disk_used_bytes) =
        tokio::task::spawn_blocking(move || query_disk_space(&storage_dir))
            .await
            .unwrap_or((0, 0, 0));

    let mut stats = StorageStatsDto {
        total_bytes: 0,
        total_files: 0,
        total_folders,
        images_bytes: 0,
        images_count: 0,
        videos_bytes: 0,
        videos_count: 0,
        documents_bytes: 0,
        documents_count: 0,
        other_bytes: 0,
        other_count: 0,
        trash_bytes: 0,
        trash_count: 0,
        disk_total_bytes,
        disk_free_bytes,
        disk_used_bytes,
    };

    for (kind, count, bytes) in grouped {
        stats.total_files += count;
        stats.total_bytes += bytes;
        match kind.as_str() {
            "image" => {
                stats.images_count = count;
                stats.images_bytes = bytes;
            }
            "video" => {
                stats.videos_count = count;
                stats.videos_bytes = bytes;
            }
            "document" => {
                stats.documents_count = count;
                stats.documents_bytes = bytes;
            }
            _ => {
                stats.other_count += count;
                stats.other_bytes += bytes;
            }
        }
    }

    if auth_user.is_admin() {
        let (trash_count, trash_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM files WHERE deleted_at IS NOT NULL",
        )
        .fetch_one(&state.db)
        .await?;
        stats.trash_count = trash_count;
        stats.trash_bytes = trash_bytes;
    }

    Ok(ApiResponse::ok(stats))
}

pub async fn get_admin_duplicates(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> ApiResult<Json<ApiResponse<DuplicatesResponse>>> {
    let rows: Vec<AdminFileInsightDto> = sqlx::query_as(&format!(
        r#"
        {ADMIN_FILE_INSIGHT_SELECT_SQL}
        WHERE fl.deleted_at IS NULL
          AND fl.sha256 IN (
              SELECT sha256
              FROM files
              WHERE deleted_at IS NULL AND sha256 != '' AND sha256 != 'pending'
              GROUP BY sha256
              HAVING COUNT(*) > 1
          )
        ORDER BY fl.created_at ASC, fl.id ASC
        "#
    ))
    .fetch_all(&state.db)
    .await?;

    let mut grouped: BTreeMap<String, Vec<AdminFileInsightDto>> = BTreeMap::new();
    for row in rows {
        grouped.entry(row.sha256.clone()).or_default().push(row);
    }

    let mut groups: Vec<DuplicateGroupDto> = Vec::new();
    for (sha256, files) in grouped {
        let count = files.len();
        if count < 2 {
            continue;
        }
        let size_bytes = files.first().map(|f| f.size_bytes).unwrap_or(0);
        let wasted_bytes = (count as i64 - 1).max(0) * size_bytes;
        groups.push(DuplicateGroupDto {
            sha256,
            size_bytes,
            wasted_bytes,
            count,
            files,
        });
    }

    groups.sort_by(|a, b| {
        b.wasted_bytes
            .cmp(&a.wasted_bytes)
            .then_with(|| b.count.cmp(&a.count))
            .then_with(|| a.sha256.cmp(&b.sha256))
    });

    let total_groups = groups.len();
    let total_duplicate_files: usize = groups.iter().map(|g| g.count.saturating_sub(1)).sum();
    let total_wasted_bytes: i64 = groups.iter().map(|g| g.wasted_bytes).sum();

    Ok(ApiResponse::ok(DuplicatesResponse {
        groups,
        total_groups,
        total_duplicate_files,
        total_wasted_bytes,
    }))
}

pub async fn get_admin_insights(
    State(state): State<AppState>,
    _admin: AdminUser,
    Query(q): Query<AdminInsightsQuery>,
) -> ApiResult<Json<ApiResponse<AdminInsightsResponse>>> {
    let mode = match q.mode.as_deref() {
        Some("largest") => "largest".to_string(),
        _ => "stale".to_string(),
    };
    let limit = q.limit.unwrap_or(100).clamp(1, 200);

    let order_clause = if mode == "largest" {
        "fl.size_bytes DESC, fl.created_at DESC"
    } else {
        "COALESCE(fl.last_seen_at, 0) ASC, fl.size_bytes DESC, fl.created_at ASC"
    };

    let files: Vec<AdminFileInsightDto> = sqlx::query_as(&format!(
        r#"
        {ADMIN_FILE_INSIGHT_SELECT_SQL}
        WHERE fl.deleted_at IS NULL
        ORDER BY {order_clause}
        LIMIT ?
        "#
    ))
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    let total_bytes: i64 = files.iter().map(|f| f.size_bytes).sum();

    Ok(ApiResponse::ok(AdminInsightsResponse {
        mode,
        files,
        total_bytes,
    }))
}

pub async fn purge_expired_trash(
    db: &SqlitePool,
    config: &AppConfig,
) -> anyhow::Result<usize> {
    let cutoff = Utc::now().timestamp_millis() - TRASH_RETENTION_MS;

    let expired_files: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, storage_rel FROM files WHERE deleted_at IS NOT NULL AND deleted_at < ?",
    )
    .bind(cutoff)
    .fetch_all(db)
    .await?;

    let mut tx = db.begin().await?;
    sqlx::query("DELETE FROM files WHERE deleted_at IS NOT NULL AND deleted_at < ?")
        .bind(cutoff)
        .execute(&mut *tx)
        .await?;

    sqlx::query("DELETE FROM folders WHERE deleted_at IS NOT NULL AND deleted_at < ?")
        .bind(cutoff)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let purged = expired_files.len();
    for (fid, rel) in expired_files {
        remove_file_variants(config, &fid, &rel).await;
    }

    Ok(purged)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_disk_space_works_with_relative_paths() {
        // Relative path with `./` and forward slash (matches `STORAGE_DIR=./storage` in server/.env)
        let (total, free, used) = query_disk_space(std::path::Path::new("./src"));
        assert!(total > 0, "expected non-zero disk total for ./src");
        assert!(free <= total);
        assert_eq!(used, total.saturating_sub(free));

        // Explicit `./storage`-style relative directory test using a cleaned-up temp dir
        let rel_dir_str = format!("./target/rel-disk-test-{}", uuid::Uuid::now_v7());
        let rel_dir = std::path::Path::new(&rel_dir_str);
        std::fs::create_dir_all(rel_dir).expect("create relative test dir");
        let (rel_total, rel_free, rel_used) = query_disk_space(rel_dir);
        let _ = std::fs::remove_dir_all(rel_dir);

        assert!(
            rel_total > 0,
            "expected non-zero disk total for relative path {rel_dir_str}"
        );
        assert!(rel_free <= rel_total);
        assert_eq!(rel_used, rel_total.saturating_sub(rel_free));
        assert_eq!(rel_total, total);
    }

    #[test]
    fn query_disk_space_handles_missing_path_without_panicking() {
        let missing = std::path::Path::new("./nonexistent-fanvault-disk-test-path-xyz");
        let (total, free, used) = query_disk_space(missing);
        // On Windows GetVolumePathNameW may resolve to the parent volume root;
        // on Unix statvfs returns an error and we fall back to (0, 0, 0).
        assert!(free <= total);
        assert_eq!(used, total.saturating_sub(free));
    }

    #[cfg(windows)]
    #[test]
    fn strip_windows_verbatim_prefix_handles_standard_and_unc_paths() {
        assert_eq!(
            strip_windows_verbatim_prefix(std::path::Path::new(r"\\?\D:\_Projects\FanVault\storage")),
            std::path::PathBuf::from(r"D:\_Projects\FanVault\storage")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(std::path::Path::new(r"\\?\UNC\nas\share\storage")),
            std::path::PathBuf::from(r"\\nas\share\storage")
        );
    }
}
