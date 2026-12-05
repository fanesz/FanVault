use crate::auth::extractor::{AdminUser, AuthMediaUser, AuthUser};
use crate::config::AppConfig;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::media::storage_paths::{original_path, remove_file_variants, thumb_path};
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::HashSet;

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
}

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
