use crate::auth::extractor::{AuthMediaUser, AuthUser};
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::folders::access::{resolve_file_read_write, resolve_folder_access};
use crate::folders::routes::{FileDto, FILE_DTO_COLS};
use crate::media::storage_paths::{
    build_storage_rel, classify_media_kind, copy_file_variants, micro_thumb_path, original_path,
    preview_path, thumb_path, video_audio_track_path, video_stream_audio_path, video_subtitle_path,
    video_tracks_cache_path,
};
use crate::media::worker::generate_micro_thumb_from_existing;
use crate::state::AppState;
use async_zip::tokio::write::ZipFileWriter;
use async_zip::{Compression, ZipEntryBuilder};
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, State};
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE,
    ETAG, IF_NONE_MATCH, RANGE,
};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, SeekFrom};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

const DEFAULT_CHUNK_SIZE: i64 = 16 * 1024 * 1024; // 16 MB
const MIN_CHUNK_SIZE: i64 = 2 * 1024 * 1024; // 2 MB
const MAX_CHUNK_SIZE: i64 = 16 * 1024 * 1024; // 16 MB
const MIN_VALID_CLIENT_MODIFIED_MS: i64 = 946_684_800_000; // 2000-01-01T00:00:00Z

#[derive(Debug, Deserialize)]
pub struct InitUploadPayload {
    pub folder_id: Option<String>,
    pub visibility: Option<String>,
    pub filename: String,
    pub mime_type: Option<String>,
    pub total_size: i64,
    #[serde(alias = "clientModifiedAt", alias = "last_modified")]
    pub client_modified_at: Option<i64>,
    #[serde(alias = "chunkSize")]
    pub chunk_size: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct InitUploadResult {
    pub upload_id: String,
    pub chunk_size: i64,
    pub total_chunks: i64,
}

#[derive(Debug, Serialize)]
pub struct ChunkAckResult {
    pub upload_id: String,
    pub chunk_index: i64,
    pub received_count: usize,
}

#[derive(Debug, Deserialize)]
pub struct BulkIdsPayload {
    pub file_ids: Vec<String>,
    pub archive_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BulkDeleteResult {
    pub deleted_count: usize,
}

#[derive(Debug, Deserialize)]
pub struct UpdateFilePayload {
    pub name: Option<String>,
    pub folder_id: Option<Option<String>>,
    pub visibility: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BulkTransferFilesPayload {
    pub file_ids: Vec<String>,
    pub target_folder_id: Option<String>,
    pub target_visibility: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BulkMoveResult {
    pub moved_count: usize,
}

#[derive(Debug, Deserialize)]
pub struct DownloadQuery {
    pub inline: Option<u8>,
}

#[derive(Debug, Deserialize)]
pub struct StreamVideoQuery {
    pub audio: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaAudioTrack {
    pub index: u32,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub channels: Option<u32>,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaSubtitleTrack {
    pub index: u32,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub is_default: bool,
    pub is_forced: bool,
    pub text_based: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaTracksResult {
    pub video_codec: Option<String>,
    pub video_pix_fmt: Option<String>,
    pub audio: Vec<MediaAudioTrack>,
    pub subtitles: Vec<MediaSubtitleTrack>,
}

#[derive(Debug, Serialize)]
pub struct MarkSeenResult {
    pub last_seen_at: i64,
}

pub fn files_router() -> Router<AppState> {
    Router::new()
        .route(
            "/upload",
            post(direct_upload).layer(DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
        .route("/{id}", patch(update_file).delete(delete_file))
        .route("/{id}/seen", post(mark_file_seen))
        .route("/{id}/thumb", get(serve_thumb))
        .route("/{id}/preview", get(serve_preview))
        .route("/{id}/tracks", get(get_media_tracks))
        .route("/{id}/subtitles/{stream_index}", get(serve_video_subtitle))
        .route("/{id}/audio/{stream_index}", get(serve_video_audio_track))
        .route("/{id}/stream", get(stream_compatible_video))
        .route("/{id}/download", get(download_original))
        .route("/bulk-download", post(bulk_download_zip))
        .route("/bulk-delete", post(bulk_delete_files))
        .route("/bulk-move", post(bulk_move_files))
        .route("/bulk-copy", post(bulk_copy_files))
}

pub fn uploads_router() -> Router<AppState> {
    Router::new()
        .route("/init", post(init_chunked_upload))
        .route(
            "/{id}/chunks/{index}",
            put(upload_chunk).layer(DefaultBodyLimit::max(24 * 1024 * 1024)),
        )
        .route("/{id}/complete", post(complete_chunked_upload))
}

fn sanitize_filename(raw: &str) -> String {
    let base = std::path::Path::new(raw)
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
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "file".to_string()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn validate_visibility(raw: Option<&str>) -> Result<String, AppError> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("private") => Ok("private".to_string()),
        Some("public") => Ok("public".to_string()),
        _ => Err(AppError::BadRequest(
            "Visibilitas harus 'private' atau 'public'".to_string(),
        )),
    }
}

pub(crate) async fn ensure_folder_write(
    state: &AppState,
    user: &AuthUser,
    folder_id: Option<&str>,
) -> Result<(), AppError> {
    if let Some(fid) = folder_id {
        let acc = resolve_folder_access(&state.db, user, fid).await?;
        if !acc.can_write {
            return Err(AppError::Forbidden(
                "Tidak ada izin mengunggah ke folder ini".to_string(),
            ));
        }
    }
    Ok(())
}

fn sanitize_client_modified_at(raw: Option<i64>, now_ms: i64) -> Option<i64> {
    raw.filter(|&ts| ts > MIN_VALID_CLIENT_MODIFIED_MS)
        .map(|ts| ts.min(now_ms))
}

fn parse_epoch_ms_str(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(v) = trimmed.parse::<i64>() {
        return Some(v);
    }
    trimmed
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .map(|v| v.round() as i64)
}

struct FinalizeFileInput {
    user_id: String,
    folder_id: Option<String>,
    visibility: String,
    filename: String,
    mime_type: String,
    temp_path: PathBuf,
    size_bytes: i64,
    sha256_hex: String,
    client_modified_at: Option<i64>,
}

async fn finalize_file_record(
    state: &AppState,
    input: FinalizeFileInput,
) -> Result<(FileDto, PathBuf), AppError> {
    let file_id = Uuid::now_v7().to_string();
    let storage_rel = build_storage_rel(&file_id, &input.filename);
    let final_path = original_path(&state.config, &storage_rel);

    if let Some(parent) = final_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    if tokio::fs::rename(&input.temp_path, &final_path).await.is_err() {
        tokio::fs::copy(&input.temp_path, &final_path).await?;
        let _ = tokio::fs::remove_file(&input.temp_path).await;
    }

    let media_kind = classify_media_kind(&input.mime_type, &input.filename).to_string();
    let thumb_status = if media_kind == "image" || media_kind == "video" {
        "pending".to_string()
    } else {
        "none".to_string()
    };

    let now = Utc::now().timestamp_millis();
    let initial_taken_at = sanitize_client_modified_at(input.client_modified_at, now);

    sqlx::query(
        r#"
        INSERT INTO files (
            id, folder_id, owner_id, name, mime_type, media_kind, visibility,
            size_bytes, sha256, storage_rel, thumb_status, taken_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&file_id)
    .bind(&input.folder_id)
    .bind(&input.user_id)
    .bind(&input.filename)
    .bind(&input.mime_type)
    .bind(&media_kind)
    .bind(&input.visibility)
    .bind(input.size_bytes)
    .bind(&input.sha256_hex)
    .bind(&storage_rel)
    .bind(&thumb_status)
    .bind(initial_taken_at)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await?;

    if thumb_status == "pending" {
        state.media_worker.enqueue(file_id.clone());
    }

    let dto: FileDto = sqlx::query_as(&format!(
        "SELECT {FILE_DTO_COLS} FROM files WHERE id = ?"
    ))
    .bind(&file_id)
    .fetch_one(&state.db)
    .await?;

    Ok((dto, final_path))
}

async fn direct_upload(
    State(state): State<AppState>,
    auth_user: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<(StatusCode, Json<ApiResponse<Vec<FileDto>>>)> {
    let mut folder_id: Option<String> = None;
    let mut visibility = "private".to_string();
    let mut last_modified_queue: VecDeque<i64> = VecDeque::new();
    let mut last_seen_modified: Option<i64> = None;
    let mut uploaded: Vec<FileDto> = Vec::new();
    let mut folder_checked = false;

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("Data unggahan tidak valid: {e}")))?
    {
        let field_name = field.name().unwrap_or_default().to_string();
        if field_name == "folder_id" {
            let val = field
                .text()
                .await
                .map_err(|e| AppError::BadRequest(format!("folder_id tidak valid: {e}")))?;
            let trimmed = val.trim().to_string();
            folder_id = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
            continue;
        }
        if field_name == "visibility" {
            let val = field
                .text()
                .await
                .map_err(|e| AppError::BadRequest(format!("visibility tidak valid: {e}")))?;
            visibility = validate_visibility(Some(&val))?;
            continue;
        }
        if field_name == "last_modified" || field_name == "client_modified_at" {
            let val = field
                .text()
                .await
                .map_err(|e| AppError::BadRequest(format!("last_modified tidak valid: {e}")))?;
            if let Some(ts) = parse_epoch_ms_str(&val) {
                last_modified_queue.push_back(ts);
                last_seen_modified = Some(ts);
            }
            continue;
        }

        if field_name != "file" && field_name != "files" {
            continue;
        }

        if !folder_checked {
            ensure_folder_write(&state, &auth_user, folder_id.as_deref()).await?;
            folder_checked = true;
        }

        let effective_visibility = if folder_id.is_some() {
            "private".to_string()
        } else {
            visibility.clone()
        };

        let raw_filename = field
            .file_name()
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| "file.bin".to_string());
        let filename = sanitize_filename(&raw_filename);
        let mime_type = field
            .content_type()
            .map(ToOwned::to_owned)
            .filter(|m| !m.is_empty() && m != "application/octet-stream")
            .unwrap_or_else(|| {
                mime_guess::from_path(&filename)
                    .first_or_octet_stream()
                    .to_string()
            });

        let temp_path = state
            .config
            .temp_dir()
            .join(format!("up_{}", Uuid::now_v7()));
        let mut out_file = tokio::fs::File::create(&temp_path).await?;
        let mut hasher = Sha256::new();
        let mut total_bytes: i64 = 0;

        while let Some(chunk) = field
            .chunk()
            .await
            .map_err(|e| AppError::BadRequest(format!("Gagal membaca file: {e}")))?
        {
            out_file.write_all(&chunk).await?;
            hasher.update(&chunk);
            total_bytes += chunk.len() as i64;
        }
        out_file.flush().await?;
        drop(out_file);

        let sha256_hex = hex::encode(hasher.finalize());
        let file_modified_at = last_modified_queue.pop_front().or(last_seen_modified);
        let (dto, _) = finalize_file_record(
            &state,
            FinalizeFileInput {
                user_id: auth_user.id.clone(),
                folder_id: folder_id.clone(),
                visibility: effective_visibility,
                filename,
                mime_type,
                temp_path,
                size_bytes: total_bytes,
                sha256_hex,
                client_modified_at: file_modified_at,
            },
        )
        .await?;
        uploaded.push(dto);
    }

    if uploaded.is_empty() {
        return Err(AppError::BadRequest(
            "Tidak ada file yang diunggah".to_string(),
        ));
    }

    Ok(ApiResponse::created(uploaded))
}

async fn init_chunked_upload(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<InitUploadPayload>,
) -> ApiResult<Json<ApiResponse<InitUploadResult>>> {
    ensure_folder_write(&state, &auth_user, payload.folder_id.as_deref()).await?;
    if payload.total_size < 0 {
        return Err(AppError::BadRequest("Ukuran file tidak valid".to_string()));
    }

    let visibility = if payload.folder_id.is_some() {
        "private".to_string()
    } else {
        validate_visibility(payload.visibility.as_deref())?
    };

    let filename = sanitize_filename(&payload.filename);
    let mime_type = payload
        .mime_type
        .filter(|m| !m.is_empty() && m != "application/octet-stream")
        .unwrap_or_else(|| {
            mime_guess::from_path(&filename)
                .first_or_octet_stream()
                .to_string()
        });

    let upload_id = Uuid::now_v7().to_string();
    let chunk_size = payload
        .chunk_size
        .unwrap_or(DEFAULT_CHUNK_SIZE)
        .clamp(MIN_CHUNK_SIZE, MAX_CHUNK_SIZE);
    let total_chunks = ((payload.total_size + chunk_size - 1) / chunk_size).max(1);
    let temp_path = state.config.temp_dir().join(format!("chunk_{upload_id}"));

    let file = tokio::fs::File::create(&temp_path).await?;
    if payload.total_size > 0 {
        file.set_len(payload.total_size as u64).await?;
    }

    let now = Utc::now();
    let now_ms = now.timestamp_millis();
    let expires_at = (now + Duration::hours(24)).timestamp_millis();
    let client_modified_at = sanitize_client_modified_at(payload.client_modified_at, now_ms);

    sqlx::query(
        r#"
        INSERT INTO upload_sessions (
            id, user_id, folder_id, visibility, filename, mime_type,
            total_size, chunk_size, total_chunks, uploaded_chunks,
            temp_path, client_modified_at, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)
        "#,
    )
    .bind(&upload_id)
    .bind(&auth_user.id)
    .bind(&payload.folder_id)
    .bind(&visibility)
    .bind(&filename)
    .bind(&mime_type)
    .bind(payload.total_size)
    .bind(chunk_size)
    .bind(total_chunks)
    .bind(temp_path.to_string_lossy().to_string())
    .bind(client_modified_at)
    .bind(expires_at)
    .bind(now_ms)
    .execute(&state.db)
    .await?;

    Ok(ApiResponse::ok(InitUploadResult {
        upload_id,
        chunk_size,
        total_chunks,
    }))
}

#[derive(sqlx::FromRow)]
struct UploadSessionRow {
    id: String,
    user_id: String,
    folder_id: Option<String>,
    visibility: String,
    filename: String,
    mime_type: String,
    total_size: i64,
    chunk_size: i64,
    total_chunks: i64,
    temp_path: String,
    client_modified_at: Option<i64>,
}

async fn upload_chunk(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((upload_id, chunk_index)): Path<(String, i64)>,
    body: Bytes,
) -> ApiResult<Json<ApiResponse<ChunkAckResult>>> {
    let session: Option<UploadSessionRow> = sqlx::query_as(
        "SELECT id, user_id, folder_id, visibility, filename, mime_type, total_size, chunk_size, total_chunks, temp_path, client_modified_at FROM upload_sessions WHERE id = ?",
    )
    .bind(&upload_id)
    .fetch_optional(&state.db)
    .await?;

    let Some(session) = session else {
        return Err(AppError::NotFound("Sesi unggah tidak ditemukan".to_string()));
    };

    if session.user_id != auth_user.id && !auth_user.is_admin() {
        return Err(AppError::Forbidden("Akses ditolak".to_string()));
    }

    if chunk_index < 0 || chunk_index >= session.total_chunks {
        return Err(AppError::BadRequest("Indeks bagian tidak valid".to_string()));
    }

    let offset = (chunk_index as u64) * (session.chunk_size as u64);
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .open(&session.temp_path)
        .await?;
    file.seek(SeekFrom::Start(offset)).await?;
    file.write_all(&body).await?;

    // Atomic chunk insert avoids read-modify-write race across parallel chunk PUTs
    sqlx::query(
        "INSERT OR IGNORE INTO upload_session_chunks (upload_id, chunk_index) VALUES (?, ?)",
    )
    .bind(&session.id)
    .bind(chunk_index)
    .execute(&state.db)
    .await?;

    let (received_count,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM upload_session_chunks WHERE upload_id = ?")
            .bind(&session.id)
            .fetch_one(&state.db)
            .await?;

    Ok(ApiResponse::ok(ChunkAckResult {
        upload_id,
        chunk_index,
        received_count: received_count as usize,
    }))
}

async fn complete_chunked_upload(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(upload_id): Path<String>,
) -> ApiResult<Json<ApiResponse<FileDto>>> {
    let session: Option<UploadSessionRow> = sqlx::query_as(
        "SELECT id, user_id, folder_id, visibility, filename, mime_type, total_size, chunk_size, total_chunks, temp_path, client_modified_at FROM upload_sessions WHERE id = ?",
    )
    .bind(&upload_id)
    .fetch_optional(&state.db)
    .await?;

    let Some(session) = session else {
        return Err(AppError::NotFound("Sesi unggah tidak ditemukan".to_string()));
    };

    if session.user_id != auth_user.id && !auth_user.is_admin() {
        return Err(AppError::Forbidden("Akses ditolak".to_string()));
    }

    let (received_count,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM upload_session_chunks WHERE upload_id = ?")
            .bind(&session.id)
            .fetch_one(&state.db)
            .await?;

    if received_count < session.total_chunks {
        return Err(AppError::BadRequest(
            "Sebagian file belum selesai diunggah".to_string(),
        ));
    }

    let temp_path = PathBuf::from(&session.temp_path);
    let expected_size = u64::try_from(session.total_size)
        .map_err(|_| AppError::BadRequest("Ukuran file tidak valid".to_string()))?;
    let metadata = tokio::fs::metadata(&temp_path).await.map_err(|_| {
        AppError::NotFound("File sementara unggahan tidak ditemukan".to_string())
    })?;
    if metadata.len() != expected_size {
        return Err(AppError::BadRequest(format!(
            "Ukuran file tidak sesuai (diharapkan {} byte, diterima {} byte)",
            expected_size,
            metadata.len()
        )));
    }

    let (dto, final_path) = finalize_file_record(
        &state,
        FinalizeFileInput {
            user_id: session.user_id,
            folder_id: session.folder_id,
            visibility: session.visibility,
            filename: session.filename,
            mime_type: session.mime_type,
            temp_path,
            size_bytes: session.total_size,
            sha256_hex: "pending".to_string(),
            client_modified_at: session.client_modified_at,
        },
    )
    .await?;

    let db = state.db.clone();
    let file_id = dto.id.clone();
    tokio::spawn(async move {
        let hash_res = tokio::task::spawn_blocking(move || -> anyhow::Result<String> {
            let file = std::fs::File::open(&final_path)?;
            let mut reader = std::io::BufReader::with_capacity(1024 * 1024, file);
            let mut hasher = Sha256::new();
            loop {
                let chunk = reader.fill_buf()?;
                if chunk.is_empty() {
                    break;
                }
                hasher.update(chunk);
                let len = chunk.len();
                reader.consume(len);
            }
            Ok(hex::encode(hasher.finalize()))
        })
        .await;

        match hash_res {
            Ok(Ok(sha256_hex)) => {
                if let Err(err) = sqlx::query("UPDATE files SET sha256 = ? WHERE id = ?")
                    .bind(&sha256_hex)
                    .bind(&file_id)
                    .execute(&db)
                    .await
                {
                    tracing::warn!(
                        file_id = %file_id,
                        error = %err,
                        "Failed to update background SHA-256"
                    );
                }
            }
            Ok(Err(err)) => {
                tracing::warn!(
                    file_id = %file_id,
                    error = %err,
                    "Failed to compute background SHA-256"
                );
            }
            Err(err) => {
                tracing::warn!(
                    file_id = %file_id,
                    error = %err,
                    "Background SHA-256 task panicked"
                );
            }
        }
    });

    sqlx::query("DELETE FROM upload_sessions WHERE id = ?")
        .bind(&session.id)
        .execute(&state.db)
        .await?;

    Ok(ApiResponse::ok(dto))
}

#[derive(sqlx::FromRow)]
struct FileAccessRow {
    id: String,
    folder_id: Option<String>,
    owner_id: String,
    name: String,
    mime_type: String,
    visibility: String,
    size_bytes: i64,
    sha256: String,
    storage_rel: String,
    thumb_status: String,
}

async fn load_authorized_file(
    state: &AppState,
    user: &AuthUser,
    file_id: &str,
    require_write: bool,
) -> Result<FileAccessRow, AppError> {
    let row: Option<FileAccessRow> = sqlx::query_as(
        "SELECT id, folder_id, owner_id, name, mime_type, visibility, size_bytes, sha256, storage_rel, thumb_status FROM files WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(file_id)
    .fetch_optional(&state.db)
    .await?;

    let Some(row) = row else {
        return Err(AppError::NotFound("File tidak ditemukan".to_string()));
    };

    let (can_read, can_write) = resolve_file_read_write(
        &state.db,
        user,
        row.folder_id.as_deref(),
        &row.owner_id,
        &row.visibility,
    )
    .await?;

    if require_write && !can_write {
        return Err(AppError::Forbidden(
            "Tidak ada izin mengubah file ini".to_string(),
        ));
    }
    if !can_read {
        return Err(AppError::Forbidden(
            "Tidak ada izin membuka file ini".to_string(),
        ));
    }

    Ok(row)
}

async fn serve_webp_variant(
    headers: HeaderMap,
    path: PathBuf,
    etag: String,
) -> Result<Response, AppError> {
    if let Some(inm) = headers.get(IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        if inm.trim() == etag {
            return Ok(StatusCode::NOT_MODIFIED.into_response());
        }
    }

    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|_| AppError::NotFound("Thumbnail belum siap".to_string()))?;

    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "image/webp")
        .header(ETAG, etag)
        .header("x-fanvault-variant", "ready")
        .header(CACHE_CONTROL, "private, max-age=31536000, immutable")
        .body(Body::from(bytes))
        .map_err(|e| AppError::Internal(e.into()))
}

#[derive(Debug, Deserialize)]
pub struct ThumbQuery {
    pub size: Option<String>,
}

fn resolve_image_fallback_mime(stored_mime: &str, filename: &str) -> String {
    if stored_mime.starts_with("image/") {
        stored_mime.to_string()
    } else {
        mime_guess::from_path(filename)
            .first_or_octet_stream()
            .to_string()
    }
}

async fn serve_thumb(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    headers: HeaderMap,
    Path(file_id): Path<String>,
    Query(query): Query<ThumbQuery>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    let t_path = thumb_path(&state.config, &file.id);

    if query.size.as_deref() == Some("sm") {
        let m_path = micro_thumb_path(&state.config, &file.id);
        let mut micro_ready = m_path.exists();
        if !micro_ready && t_path.exists() {
            let src = t_path.clone();
            let dst = m_path.clone();
            let generated = tokio::task::spawn_blocking(move || {
                generate_micro_thumb_from_existing(&src, &dst)
            })
            .await;
            match generated {
                Ok(Ok(())) => micro_ready = true,
                Ok(Err(err)) => {
                    tracing::warn!(file_id = %file.id, error = ?err, "Lazy micro-thumbnail generation failed");
                }
                Err(err) => {
                    tracing::warn!(file_id = %file.id, error = ?err, "Lazy micro-thumbnail task failed");
                }
            }
        }
        if micro_ready {
            let etag = format!(
                "\"tsm-{}-{}\"",
                file.id,
                &file.sha256[..8.min(file.sha256.len())]
            );
            return serve_webp_variant(headers, m_path, etag).await;
        }
    }

    if t_path.exists() {
        let etag = format!("\"t-{}-{}\"", file.id, &file.sha256[..8.min(file.sha256.len())]);
        return serve_webp_variant(headers, t_path, etag).await;
    }

    // If thumbnail failed or isn't generated yet for a small image, stream original
    if file.thumb_status != "pending" || file.size_bytes < 4 * 1024 * 1024 {
        let orig = original_path(&state.config, &file.storage_rel);
        let content_type = resolve_image_fallback_mime(&file.mime_type, &file.name);
        let is_image = content_type.starts_with("image/")
            || classify_media_kind(&content_type, &file.name) == "image";
        if orig.exists() && is_image {
            let bytes = tokio::fs::read(orig).await?;
            let is_pending = file.thumb_status == "pending";
            let etag = format!("\"to-{}-{}\"", file.id, &file.sha256[..8.min(file.sha256.len())]);
            return Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, content_type)
                .header(ETAG, etag)
                .header("x-fanvault-variant", if is_pending { "fallback" } else { "ready" })
                .header(
                    CACHE_CONTROL,
                    if is_pending {
                        "no-store"
                    } else {
                        "private, max-age=31536000, immutable"
                    },
                )
                .body(Body::from(bytes))
                .map_err(|e| AppError::Internal(e.into()));
        }
    }

    Err(AppError::NotFound("Thumbnail sedang diproses".to_string()))
}

async fn serve_preview(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    headers: HeaderMap,
    Path(file_id): Path<String>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    let p_path = preview_path(&state.config, &file.id);
    if p_path.exists() {
        let etag = format!("\"p-{}-{}\"", file.id, &file.sha256[..8.min(file.sha256.len())]);
        return serve_webp_variant(headers, p_path, etag).await;
    }

    // Fallback to original image if preview not ready
    let orig = original_path(&state.config, &file.storage_rel);
    let content_type = resolve_image_fallback_mime(&file.mime_type, &file.name);
    let is_image = content_type.starts_with("image/")
        || classify_media_kind(&content_type, &file.name) == "image";
    if orig.exists() && is_image {
        let bytes = tokio::fs::read(orig).await?;
        let is_pending = file.thumb_status == "pending";
        let etag = format!("\"po-{}-{}\"", file.id, &file.sha256[..8.min(file.sha256.len())]);
        return Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, content_type)
            .header(ETAG, etag)
            .header("x-fanvault-variant", if is_pending { "fallback" } else { "ready" })
            .header(
                CACHE_CONTROL,
                if is_pending {
                    "no-store"
                } else {
                    "private, max-age=31536000, immutable"
                },
            )
            .body(Body::from(bytes))
            .map_err(|e| AppError::Internal(e.into()));
    }

    Err(AppError::NotFound("Preview tidak tersedia".to_string()))
}

fn parse_range_header(header_val: &str, total: u64) -> Option<(u64, u64)> {
    let spec = header_val.strip_prefix("bytes=")?.trim();
    if spec.contains(',') {
        return None;
    }
    let (start_str, end_str) = spec.split_once('-')?;
    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_str.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_str.is_empty() {
        total - 1
    } else {
        end_str.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn serve_file_with_range(
    path: &std::path::Path,
    headers: &HeaderMap,
    content_type: &str,
    content_disposition: Option<&str>,
) -> Result<Response, AppError> {
    let mut handle = tokio::fs::File::open(path)
        .await
        .map_err(|_| AppError::NotFound("File fisik tidak ditemukan".to_string()))?;

    let total_size = handle.metadata().await?.len();

    if let Some(range_hdr) = headers.get(RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_range_header(range_hdr, total_size) {
            let length = end - start + 1;
            handle.seek(SeekFrom::Start(start)).await?;
            let limited = handle.take(length);
            let stream = ReaderStream::with_capacity(limited, 64 * 1024);

            let mut builder = Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(CONTENT_TYPE, content_type)
                .header(ACCEPT_RANGES, "bytes")
                .header(CONTENT_LENGTH, length.to_string())
                .header(CONTENT_RANGE, format!("bytes {start}-{end}/{total_size}"));
            if let Some(disp) = content_disposition {
                builder = builder.header(CONTENT_DISPOSITION, disp);
            }
            return builder
                .body(Body::from_stream(stream))
                .map_err(|e| AppError::Internal(e.into()));
        }
    }

    let stream = ReaderStream::with_capacity(handle, 128 * 1024);
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(ACCEPT_RANGES, "bytes")
        .header(CONTENT_LENGTH, total_size.to_string());
    if let Some(disp) = content_disposition {
        builder = builder.header(CONTENT_DISPOSITION, disp);
    }
    builder
        .body(Body::from_stream(stream))
        .map_err(|e| AppError::Internal(e.into()))
}

async fn download_original(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    headers: HeaderMap,
    Query(query): Query<DownloadQuery>,
    Path(file_id): Path<String>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    let path = original_path(&state.config, &file.storage_rel);
    let disposition_kind = if query.inline == Some(1) {
        "inline"
    } else {
        "attachment"
    };
    let safe_name = file.name.replace('"', "");
    let content_disp = format!("{disposition_kind}; filename=\"{safe_name}\"");

    serve_file_with_range(&path, &headers, &file.mime_type, Some(&content_disp)).await
}

fn ffprobe_bin_from_ffmpeg(ffmpeg_bin: &str) -> String {
    if ffmpeg_bin.ends_with("ffmpeg.exe") {
        format!("{}ffprobe.exe", &ffmpeg_bin[..ffmpeg_bin.len() - 10])
    } else if ffmpeg_bin.ends_with("ffmpeg") {
        format!("{}ffprobe", &ffmpeg_bin[..ffmpeg_bin.len() - 6])
    } else {
        "ffprobe".to_string()
    }
}

fn is_text_subtitle_codec(codec: &str) -> bool {
    matches!(
        codec.to_ascii_lowercase().as_str(),
        "subrip"
            | "srt"
            | "ass"
            | "ssa"
            | "webvtt"
            | "mov_text"
            | "text"
            | "sami"
            | "stl"
            | "ttml"
            | "microdvd"
            | "jacobs"
            | "mpl2"
            | "pjs"
            | "realtext"
            | "subviewer"
            | "subviewer1"
            | "vplayer"
    )
}

async fn probe_media_tracks(
    state: &AppState,
    file_id: &str,
    orig_path: &std::path::Path,
) -> Result<MediaTracksResult, AppError> {
    let cache_path = video_tracks_cache_path(&state.config, file_id);
    if let Ok(raw) = tokio::fs::read(&cache_path).await {
        if let Ok(parsed) = serde_json::from_slice::<MediaTracksResult>(&raw) {
            return Ok(parsed);
        }
    }

    let ffprobe_bin = ffprobe_bin_from_ffmpeg(&state.config.ffmpeg_bin);
    let output = tokio::process::Command::new(&ffprobe_bin)
        .args(["-v", "quiet", "-print_format", "json", "-show_streams"])
        .arg(orig_path)
        .output()
        .await;

    let out = match output {
        Ok(out) if out.status.success() => out,
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            tracing::warn!(
                file_id = %file_id,
                stderr = %stderr.chars().take(240).collect::<String>(),
                "ffprobe failed while reading media tracks"
            );
            return Ok(MediaTracksResult {
                video_codec: None,
                video_pix_fmt: None,
                audio: Vec::new(),
                subtitles: Vec::new(),
            });
        }
        Err(err) => {
            tracing::warn!(
                file_id = %file_id,
                error = %err,
                "ffprobe unavailable while reading media tracks"
            );
            return Ok(MediaTracksResult {
                video_codec: None,
                video_pix_fmt: None,
                audio: Vec::new(),
                subtitles: Vec::new(),
            });
        }
    };

    let json: serde_json::Value = match serde_json::from_slice(&out.stdout) {
        Ok(v) => v,
        Err(_) => {
            return Ok(MediaTracksResult {
                video_codec: None,
                video_pix_fmt: None,
                audio: Vec::new(),
                subtitles: Vec::new(),
            });
        }
    };

    let mut video_codec: Option<String> = None;
    let mut video_pix_fmt: Option<String> = None;
    let mut audio: Vec<MediaAudioTrack> = Vec::new();
    let mut subtitles: Vec<MediaSubtitleTrack> = Vec::new();

    if let Some(streams) = json.get("streams").and_then(|s| s.as_array()) {
        for s in streams {
            let codec_type = s.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
            let index = match s.get("index").and_then(|v| v.as_u64()) {
                Some(idx) => idx as u32,
                None => continue,
            };
            let codec = s
                .get("codec_name")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown")
                .to_string();
            let disp = s.get("disposition");
            let is_default = disp
                .and_then(|d| d.get("default"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                == 1;
            let is_forced = disp
                .and_then(|d| d.get("forced"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                == 1;
            let attached_pic = disp
                .and_then(|d| d.get("attached_pic"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                == 1;
            let tags = s.get("tags");
            let language = tags
                .and_then(|t| t.get("language").or_else(|| t.get("LANGUAGE")))
                .and_then(|v| v.as_str())
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty() && !v.eq_ignore_ascii_case("und"));
            let title = tags
                .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
                .and_then(|v| v.as_str())
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty());

            match codec_type {
                "video" if !attached_pic && video_codec.is_none() => {
                    video_codec = Some(codec);
                    video_pix_fmt = s
                        .get("pix_fmt")
                        .and_then(|v| v.as_str())
                        .map(|v| v.to_string());
                }
                "audio" => {
                    let channels = s.get("channels").and_then(|v| v.as_u64()).map(|c| c as u32);
                    audio.push(MediaAudioTrack {
                        index,
                        codec,
                        language,
                        title,
                        channels,
                        is_default,
                    });
                }
                "subtitle" => {
                    let text_based = is_text_subtitle_codec(&codec);
                    subtitles.push(MediaSubtitleTrack {
                        index,
                        codec,
                        language,
                        title,
                        is_default,
                        is_forced,
                        text_based,
                    });
                }
                _ => {}
            }
        }
    }

    let result = MediaTracksResult {
        video_codec,
        video_pix_fmt,
        audio,
        subtitles,
    };

    if let Some(parent) = cache_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(serialized) = serde_json::to_vec(&result) {
        let _ = tokio::fs::write(&cache_path, serialized).await;
    }

    Ok(result)
}

async fn get_media_tracks(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(file_id): Path<String>,
) -> ApiResult<Json<ApiResponse<MediaTracksResult>>> {
    let file = load_authorized_file(&state, &auth_user, &file_id, false).await?;
    if classify_media_kind(&file.mime_type, &file.name) != "video" {
        return Ok(ApiResponse::ok(MediaTracksResult {
            video_codec: None,
            video_pix_fmt: None,
            audio: Vec::new(),
            subtitles: Vec::new(),
        }));
    }
    let orig_path = original_path(&state.config, &file.storage_rel);
    if !orig_path.exists() {
        return Err(AppError::NotFound("File fisik tidak ditemukan".to_string()));
    }
    let tracks = probe_media_tracks(&state, &file.id, &orig_path).await?;
    Ok(ApiResponse::ok(tracks))
}

async fn serve_video_subtitle(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    Path((file_id, stream_index)): Path<(String, u32)>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    if classify_media_kind(&file.mime_type, &file.name) != "video" {
        return Err(AppError::BadRequest(
            "File ini bukan video".to_string(),
        ));
    }
    let orig_path = original_path(&state.config, &file.storage_rel);
    if !orig_path.exists() {
        return Err(AppError::NotFound("File fisik tidak ditemukan".to_string()));
    }

    let sub_path = video_subtitle_path(&state.config, &file.id, stream_index);
    let cached_ready = tokio::fs::metadata(&sub_path)
        .await
        .map(|m| m.len() > 0)
        .unwrap_or(false);

    if !cached_ready {
        let lock_key = format!("{}:sub:{}", file.id, stream_index);
        let file_lock = {
            let mut map = state.transcode_locks.lock().await;
            map.entry(lock_key)
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        let _guard = file_lock.lock().await;

        let ready_after_lock = tokio::fs::metadata(&sub_path)
            .await
            .map(|m| m.len() > 0)
            .unwrap_or(false);

        if !ready_after_lock {
            let tracks = probe_media_tracks(&state, &file.id, &orig_path).await?;
            let sub = tracks
                .subtitles
                .iter()
                .find(|s| s.index == stream_index)
                .ok_or_else(|| AppError::NotFound("Track subtitle tidak ditemukan".to_string()))?;

            if !sub.text_based {
                return Err(AppError::BadRequest(format!(
                    "Subtitle berformat gambar ({}) belum mendukung ekstraksi teks WebVTT",
                    sub.codec
                )));
            }

            if let Some(parent) = sub_path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            let tmp_vtt = sub_path.with_extension(format!("{}.tmp.vtt", Uuid::now_v7()));
            let map_arg = format!("0:{stream_index}");

            let output = tokio::process::Command::new(&state.config.ffmpeg_bin)
                .args(["-y", "-i"])
                .arg(&orig_path)
                .args(["-map", &map_arg, "-f", "webvtt"])
                .arg(&tmp_vtt)
                .output()
                .await;

            match output {
                Ok(out) if out.status.success() => {
                    if let Err(err) = tokio::fs::rename(&tmp_vtt, &sub_path).await {
                        let _ = tokio::fs::remove_file(&tmp_vtt).await;
                        return Err(AppError::Internal(err.into()));
                    }
                }
                Ok(out) => {
                    let _ = tokio::fs::remove_file(&tmp_vtt).await;
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    tracing::warn!(
                        file_id = %file.id,
                        stream_index = stream_index,
                        stderr = %stderr.chars().take(300).collect::<String>(),
                        "Failed to extract subtitle track"
                    );
                    return Err(AppError::BadRequest(
                        "Gagal mengekstrak subtitle dari video ini".to_string(),
                    ));
                }
                Err(err) => {
                    let _ = tokio::fs::remove_file(&tmp_vtt).await;
                    tracing::warn!(
                        file_id = %file.id,
                        error = %err,
                        "ffmpeg unavailable for subtitle extraction"
                    );
                    return Err(AppError::NotImplemented(
                        "Ekstraksi subtitle tidak tersedia karena ffmpeg tidak terpasang di server"
                            .to_string(),
                    ));
                }
            }
        }
    }

    let bytes = tokio::fs::read(&sub_path).await?;
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "text/vtt; charset=utf-8")
        .header(CACHE_CONTROL, "private, max-age=86400")
        .body(Body::from(bytes))
        .map_err(|e| AppError::Internal(e.into()))
}

async fn serve_video_audio_track(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    headers: HeaderMap,
    Path((file_id, stream_index)): Path<(String, u32)>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    if classify_media_kind(&file.mime_type, &file.name) != "video" {
        return Err(AppError::BadRequest("File ini bukan video".to_string()));
    }
    let orig_path = original_path(&state.config, &file.storage_rel);
    if !orig_path.exists() {
        return Err(AppError::NotFound("File fisik tidak ditemukan".to_string()));
    }

    let audio_path = video_audio_track_path(&state.config, &file.id, stream_index);
    let cached_ready = tokio::fs::metadata(&audio_path)
        .await
        .map(|m| m.len() > 0)
        .unwrap_or(false);

    if !cached_ready {
        let lock_key = format!("{}:audio:{}", file.id, stream_index);
        let file_lock = {
            let mut map = state.transcode_locks.lock().await;
            map.entry(lock_key)
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        let _guard = file_lock.lock().await;

        let ready_after_lock = tokio::fs::metadata(&audio_path)
            .await
            .map(|m| m.len() > 0)
            .unwrap_or(false);

        if !ready_after_lock {
            let tracks = probe_media_tracks(&state, &file.id, &orig_path).await?;
            let track = tracks
                .audio
                .iter()
                .find(|a| a.index == stream_index)
                .ok_or_else(|| {
                    AppError::NotFound("Track audio tidak ditemukan pada video ini".to_string())
                })?;

            if let Some(parent) = audio_path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            let tmp_m4a = audio_path.with_extension(format!("{}.tmp.m4a", Uuid::now_v7()));
            let map_arg = format!("0:{stream_index}");
            let can_copy = track.codec == "aac" && track.channels.unwrap_or(2) <= 2;

            let mut cmd = tokio::process::Command::new(&state.config.ffmpeg_bin);
            cmd.args(["-y", "-i"])
                .arg(&orig_path)
                .args(["-map", &map_arg, "-vn"]);

            if can_copy {
                cmd.args(["-c:a", "copy"]);
            } else {
                cmd.args(["-c:a", "aac", "-ac", "2", "-b:a", "192k"]);
            }

            cmd.args(["-movflags", "+faststart", "-f", "mp4"])
                .arg(&tmp_m4a);

            match cmd.output().await {
                Ok(out) if out.status.success() => {
                    if let Err(err) = tokio::fs::rename(&tmp_m4a, &audio_path).await {
                        let _ = tokio::fs::remove_file(&tmp_m4a).await;
                        return Err(AppError::Internal(err.into()));
                    }
                }
                Ok(out) => {
                    let _ = tokio::fs::remove_file(&tmp_m4a).await;
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    tracing::warn!(
                        file_id = %file.id,
                        stream_index = stream_index,
                        stderr = %stderr.chars().take(300).collect::<String>(),
                        "Failed to extract audio track"
                    );
                    return Err(AppError::BadRequest(
                        "Gagal mengekstrak track audio dari video ini".to_string(),
                    ));
                }
                Err(err) => {
                    let _ = tokio::fs::remove_file(&tmp_m4a).await;
                    tracing::warn!(
                        file_id = %file.id,
                        error = %err,
                        "ffmpeg unavailable for audio extraction"
                    );
                    return Err(AppError::NotImplemented(
                        "Ekstraksi audio tidak tersedia karena ffmpeg tidak terpasang di server"
                            .to_string(),
                    ));
                }
            }
        }
    }

    serve_file_with_range(&audio_path, &headers, "audio/mp4", None).await
}

async fn stream_compatible_video(
    State(state): State<AppState>,
    AuthMediaUser(user): AuthMediaUser,
    headers: HeaderMap,
    Query(query): Query<StreamVideoQuery>,
    Path(file_id): Path<String>,
) -> Result<Response, AppError> {
    let file = load_authorized_file(&state, &user, &file_id, false).await?;
    let orig_path = original_path(&state.config, &file.storage_rel);
    if !orig_path.exists() {
        return Err(AppError::NotFound("File fisik tidak ditemukan".to_string()));
    }

    let stream_path = video_stream_audio_path(&state.config, &file.id, query.audio);
    let safe_stem = std::path::Path::new(&file.name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video")
        .replace('"', "");
    let content_disp = format!("inline; filename=\"{safe_stem}.mp4\"");

    let cached_ready = tokio::fs::metadata(&stream_path)
        .await
        .map(|m| m.len() > 0)
        .unwrap_or(false);

    if !cached_ready {
        let lock_key = match query.audio {
            Some(idx) => format!("{}:stream:a{idx}", file.id),
            None => format!("{}:stream:default", file.id),
        };
        let file_lock = {
            let mut map = state.transcode_locks.lock().await;
            map.entry(lock_key)
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        let _guard = file_lock.lock().await;

        let ready_after_lock = tokio::fs::metadata(&stream_path)
            .await
            .map(|m| m.len() > 0)
            .unwrap_or(false);

        if !ready_after_lock {
            if let Some(parent) = stream_path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            let tmp_mp4 = stream_path.with_extension(format!("{}.tmp.mp4", Uuid::now_v7()));

            // Probe streams so H.264 8-bit MKV/MOV can be fast-remuxed (-c:v copy) in seconds
            // instead of doing a slow full video re-encode.
            let tracks = probe_media_tracks(&state, &file.id, &orig_path).await.ok();
            let can_copy_video = tracks
                .as_ref()
                .map(|t| {
                    t.video_codec.as_deref() == Some("h264")
                        && matches!(
                            t.video_pix_fmt.as_deref(),
                            None | Some("yuv420p") | Some("yuvj420p")
                        )
                })
                .unwrap_or(false);

            let selected_audio = tracks.as_ref().and_then(|t| match query.audio {
                Some(idx) => t.audio.iter().find(|a| a.index == idx),
                None => t
                    .audio
                    .iter()
                    .find(|a| a.is_default)
                    .or_else(|| t.audio.first()),
            });

            if let (Some(req_idx), Some(ref t)) = (query.audio, &tracks) {
                if !t.audio.iter().any(|a| a.index == req_idx) {
                    return Err(AppError::NotFound(
                        "Track audio tidak ditemukan pada video ini".to_string(),
                    ));
                }
            }

            let can_copy_audio = selected_audio
                .map(|a| a.codec == "aac" && a.channels.unwrap_or(2) <= 2)
                .unwrap_or(false);

            let audio_map = match query.audio {
                Some(idx) => format!("0:{idx}"),
                None => selected_audio
                    .map(|a| format!("0:{}", a.index))
                    .unwrap_or_else(|| "0:a:0?".to_string()),
            };

            let mut cmd = tokio::process::Command::new(&state.config.ffmpeg_bin);
            cmd.args(["-y", "-i"])
                .arg(&orig_path)
                .args(["-map", "0:v:0", "-map", &audio_map]);

            if can_copy_video {
                cmd.args(["-c:v", "copy"]);
            } else {
                cmd.args([
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-pix_fmt",
                    "yuv420p",
                    "-vf",
                    "scale='min(1920,iw)':-2",
                ]);
            }

            if can_copy_audio {
                cmd.args(["-c:a", "copy"]);
            } else {
                cmd.args(["-c:a", "aac", "-ac", "2", "-b:a", "192k"]);
            }

            if can_copy_video {
                cmd.args([
                    "-movflags",
                    "+frag_keyframe+empty_moov+default_base_moof",
                    "-f",
                    "mp4",
                ]);
            } else {
                cmd.args(["-movflags", "+faststart", "-f", "mp4"]);
            }
            cmd.arg(&tmp_mp4);

            let output = cmd.output().await;

            match output {
                Ok(out) if out.status.success() => {
                    if let Err(err) = tokio::fs::rename(&tmp_mp4, &stream_path).await {
                        let _ = tokio::fs::remove_file(&tmp_mp4).await;
                        return Err(AppError::Internal(err.into()));
                    }
                }
                Ok(out) => {
                    let _ = tokio::fs::remove_file(&tmp_mp4).await;
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    tracing::warn!(
                        file_id = %file.id,
                        status = ?out.status.code(),
                        stderr = %stderr.chars().take(400).collect::<String>(),
                        "Compatible video transcode failed"
                    );
                    return Err(AppError::NotImplemented(
                        "Gagal mengonversi video ke format yang kompatibel".to_string(),
                    ));
                }
                Err(err) => {
                    let _ = tokio::fs::remove_file(&tmp_mp4).await;
                    tracing::warn!(
                        file_id = %file.id,
                        error = %err,
                        "ffmpeg unavailable for compatible video transcode"
                    );
                    return Err(AppError::NotImplemented(
                        "Konversi video tidak tersedia karena ffmpeg tidak terpasang di server"
                            .to_string(),
                    ));
                }
            }
        }
    }

    serve_file_with_range(&stream_path, &headers, "video/mp4", Some(&content_disp)).await
}

async fn bulk_download_zip(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkIdsPayload>,
) -> Result<Response, AppError> {
    if payload.file_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 file".to_string()));
    }

    let mut entries: Vec<(String, PathBuf)> = Vec::new();
    let mut name_counts: HashMap<String, usize> = HashMap::new();

    for fid in &payload.file_ids {
        let file = load_authorized_file(&state, &auth_user, fid, false).await?;
        let path = original_path(&state.config, &file.storage_rel);
        if !path.exists() {
            continue;
        }

        let count = name_counts.entry(file.name.clone()).or_insert(0);
        let zip_name = if *count == 0 {
            file.name.clone()
        } else {
            let p = std::path::Path::new(&file.name);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            match p.extension().and_then(|e| e.to_str()) {
                Some(ext) => format!("{stem} ({count}).{ext}"),
                None => format!("{stem} ({count})"),
            }
        };
        *count += 1;
        entries.push((zip_name, path));
    }

    if entries.is_empty() {
        return Err(AppError::NotFound("Tidak ada file yang dapat diunduh".to_string()));
    }

    let (writer, reader) = tokio::io::duplex(256 * 1024);
    tokio::spawn(async move {
        let mut zip = ZipFileWriter::with_tokio(writer);
        for (entry_name, path) in entries {
            let Ok(mut f) = tokio::fs::File::open(&path).await else {
                continue;
            };
            let builder = ZipEntryBuilder::new(entry_name.into(), Compression::Stored);
            let Ok(mut entry_writer) = zip.write_entry_stream(builder).await else {
                break;
            };
            let mut buf = vec![0u8; 64 * 1024];
            let mut write_failed = false;
            loop {
                match f.read(&mut buf).await {
                    Ok(0) => break,
                    Ok(n) => {
                        if futures_util::AsyncWriteExt::write_all(&mut entry_writer, &buf[..n])
                            .await
                            .is_err()
                        {
                            write_failed = true;
                            break;
                        }
                    }
                    Err(_) => {
                        write_failed = true;
                        break;
                    }
                }
            }
            if write_failed || entry_writer.close().await.is_err() {
                break;
            }
        }
        let _ = zip.close().await;
    });

    let archive_name = payload
        .archive_name
        .map(|s| sanitize_filename(&s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "FanVault-Files".to_string());
    let zip_filename = if archive_name.ends_with(".zip") {
        archive_name
    } else {
        format!("{archive_name}.zip")
    };

    let stream = ReaderStream::with_capacity(reader, 64 * 1024);
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "application/zip")
        .header(
            CONTENT_DISPOSITION,
            format!("attachment; filename=\"{zip_filename}\""),
        )
        .body(Body::from_stream(stream))
        .map_err(|e| AppError::Internal(e.into()))
}

async fn update_file(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(file_id): Path<String>,
    Json(payload): Json<UpdateFilePayload>,
) -> ApiResult<Json<ApiResponse<FileDto>>> {
    let existing = load_authorized_file(&state, &auth_user, &file_id, true).await?;

    let next_name = match payload.name {
        Some(n) => sanitize_filename(&n),
        None => existing.name,
    };

    let next_folder_id = match payload.folder_id {
        Some(target_folder) => {
            ensure_folder_write(&state, &auth_user, target_folder.as_deref()).await?;
            target_folder
        }
        None => existing.folder_id,
    };

    let next_visibility = if next_folder_id.is_some() {
        "private".to_string()
    } else if let Some(ref v) = payload.visibility {
        validate_visibility(Some(v))?
    } else {
        existing.visibility
    };

    let now = Utc::now().timestamp_millis();
    sqlx::query(
        "UPDATE files SET name = ?, folder_id = ?, visibility = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(&next_name)
    .bind(&next_folder_id)
    .bind(&next_visibility)
    .bind(now)
    .bind(&file_id)
    .execute(&state.db)
    .await?;

    let dto: FileDto = sqlx::query_as(&format!(
        "SELECT {FILE_DTO_COLS} FROM files WHERE id = ?"
    ))
    .bind(&file_id)
    .fetch_one(&state.db)
    .await?;

    Ok(ApiResponse::ok(dto))
}

async fn mark_file_seen(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(file_id): Path<String>,
) -> ApiResult<Json<ApiResponse<MarkSeenResult>>> {
    load_authorized_file(&state, &auth_user, &file_id, false).await?;
    let now = Utc::now().timestamp_millis();

    sqlx::query("UPDATE files SET last_seen_at = ? WHERE id = ? AND deleted_at IS NULL")
        .bind(now)
        .bind(&file_id)
        .execute(&state.db)
        .await?;

    Ok(ApiResponse::ok(MarkSeenResult { last_seen_at: now }))
}

async fn delete_file(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(file_id): Path<String>,
) -> ApiResult<Json<ApiResponse<()>>> {
    let file = load_authorized_file(&state, &auth_user, &file_id, true).await?;
    let now = Utc::now().timestamp_millis();

    sqlx::query(
        "UPDATE files SET deleted_at = ?, deleted_by = ?, trashed_by_folder_id = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(now)
    .bind(&auth_user.id)
    .bind(now)
    .bind(&file.id)
    .execute(&state.db)
    .await?;

    Ok(ApiResponse::ok_message((), "File dipindahkan ke kotak sampah"))
}

async fn bulk_delete_files(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkIdsPayload>,
) -> ApiResult<Json<ApiResponse<BulkDeleteResult>>> {
    if payload.file_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 file".to_string()));
    }

    let mut target_ids = Vec::with_capacity(payload.file_ids.len());
    for fid in &payload.file_ids {
        let file = load_authorized_file(&state, &auth_user, fid, true).await?;
        target_ids.push(file.id);
    }

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;
    for fid in &target_ids {
        sqlx::query(
            "UPDATE files SET deleted_at = ?, deleted_by = ?, trashed_by_folder_id = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(now)
        .bind(&auth_user.id)
        .bind(now)
        .bind(fid)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    Ok(ApiResponse::ok(BulkDeleteResult {
        deleted_count: target_ids.len(),
    }))
}

async fn bulk_move_files(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkTransferFilesPayload>,
) -> ApiResult<Json<ApiResponse<BulkMoveResult>>> {
    if payload.file_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 file".to_string()));
    }

    ensure_folder_write(&state, &auth_user, payload.target_folder_id.as_deref()).await?;
    let target_visibility = if payload.target_folder_id.is_some() {
        "private".to_string()
    } else {
        validate_visibility(payload.target_visibility.as_deref())?
    };

    let mut target_ids = Vec::with_capacity(payload.file_ids.len());
    for fid in &payload.file_ids {
        let file = load_authorized_file(&state, &auth_user, fid, true).await?;
        target_ids.push(file.id);
    }

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;
    for fid in &target_ids {
        sqlx::query(
            "UPDATE files SET folder_id = ?, visibility = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&payload.target_folder_id)
        .bind(&target_visibility)
        .bind(now)
        .bind(fid)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    Ok(ApiResponse::ok(BulkMoveResult {
        moved_count: target_ids.len(),
    }))
}

#[derive(sqlx::FromRow)]
pub(crate) struct FullFileRow {
    pub id: String,
    pub folder_id: Option<String>,
    pub owner_id: String,
    pub name: String,
    pub mime_type: String,
    pub media_kind: String,
    pub visibility: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub storage_rel: String,
    pub thumb_status: String,
    pub thumbhash: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub taken_at: Option<i64>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
    pub meta_version: i64,
}

async fn unique_file_name_in_target(
    db: &sqlx::SqlitePool,
    target_folder_id: Option<&str>,
    target_visibility: &str,
    user_id: &str,
    base_name: &str,
) -> Result<String, AppError> {
    let existing_names: Vec<(String,)> = if let Some(fid) = target_folder_id {
        sqlx::query_as("SELECT name FROM files WHERE folder_id = ? AND deleted_at IS NULL")
            .bind(fid)
            .fetch_all(db)
            .await?
    } else if target_visibility == "public" {
        sqlx::query_as(
            "SELECT name FROM files WHERE folder_id IS NULL AND visibility = 'public' AND deleted_at IS NULL",
        )
        .fetch_all(db)
        .await?
    } else {
        sqlx::query_as(
            "SELECT name FROM files WHERE folder_id IS NULL AND visibility = 'private' AND owner_id = ? AND deleted_at IS NULL",
        )
        .bind(user_id)
        .fetch_all(db)
        .await?
    };

    let lower_set: std::collections::HashSet<String> =
        existing_names.into_iter().map(|(n,)| n.to_lowercase()).collect();

    if !lower_set.contains(&base_name.to_lowercase()) {
        return Ok(base_name.to_string());
    }

    let p = std::path::Path::new(base_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(base_name);
    let ext = p.extension().and_then(|e| e.to_str());

    for n in 1..1000 {
        let suffix = if n == 1 {
            "Salinan".to_string()
        } else {
            format!("Salinan {n}")
        };
        let candidate = match ext {
            Some(e) => format!("{stem} ({suffix}).{e}"),
            None => format!("{stem} ({suffix})"),
        };
        if !lower_set.contains(&candidate.to_lowercase()) {
            return Ok(candidate);
        }
    }

    Ok(format!("{}_{}", Uuid::now_v7(), base_name))
}

pub(crate) async fn copy_single_file_to_target(
    state: &AppState,
    user_id: &str,
    src: &FullFileRow,
    target_folder_id: Option<String>,
    target_visibility: &str,
) -> Result<FileDto, AppError> {
    let new_id = Uuid::now_v7().to_string();
    let new_name = unique_file_name_in_target(
        &state.db,
        target_folder_id.as_deref(),
        target_visibility,
        user_id,
        &src.name,
    )
    .await?;
    let new_storage_rel = build_storage_rel(&new_id, &new_name);

    copy_file_variants(
        &state.config,
        &src.id,
        &src.storage_rel,
        &new_id,
        &new_storage_rel,
    )
    .await?;

    let now = Utc::now().timestamp_millis();
    sqlx::query(
        r#"
        INSERT INTO files (
            id, folder_id, owner_id, name, mime_type, media_kind, visibility,
            size_bytes, sha256, storage_rel, thumb_status, thumbhash,
            width, height, duration_ms, taken_at, gps_lat, gps_lon, meta_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&new_id)
    .bind(&target_folder_id)
    .bind(user_id)
    .bind(&new_name)
    .bind(&src.mime_type)
    .bind(&src.media_kind)
    .bind(target_visibility)
    .bind(src.size_bytes)
    .bind(&src.sha256)
    .bind(&new_storage_rel)
    .bind(&src.thumb_status)
    .bind(&src.thumbhash)
    .bind(src.width)
    .bind(src.height)
    .bind(src.duration_ms)
    .bind(src.taken_at)
    .bind(src.gps_lat)
    .bind(src.gps_lon)
    .bind(src.meta_version)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await?;

    let dto: FileDto = sqlx::query_as(&format!(
        "SELECT {FILE_DTO_COLS} FROM files WHERE id = ?"
    ))
    .bind(&new_id)
    .fetch_one(&state.db)
    .await?;

    Ok(dto)
}

async fn bulk_copy_files(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkTransferFilesPayload>,
) -> ApiResult<Json<ApiResponse<Vec<FileDto>>>> {
    if payload.file_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 file".to_string()));
    }

    ensure_folder_write(&state, &auth_user, payload.target_folder_id.as_deref()).await?;
    let target_visibility = if payload.target_folder_id.is_some() {
        "private".to_string()
    } else {
        validate_visibility(payload.target_visibility.as_deref())?
    };

    let mut sources = Vec::with_capacity(payload.file_ids.len());
    for fid in &payload.file_ids {
        let row: Option<FullFileRow> = sqlx::query_as(
            "SELECT id, folder_id, owner_id, name, mime_type, media_kind, visibility, size_bytes, sha256, storage_rel, thumb_status, thumbhash, width, height, duration_ms, taken_at, gps_lat, gps_lon, meta_version FROM files WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(fid)
        .fetch_optional(&state.db)
        .await?;

        let Some(row) = row else {
            return Err(AppError::NotFound("File tidak ditemukan".to_string()));
        };

        let (can_read, _) = resolve_file_read_write(
            &state.db,
            &auth_user,
            row.folder_id.as_deref(),
            &row.owner_id,
            &row.visibility,
        )
        .await?;

        if !can_read {
            return Err(AppError::Forbidden(
                "Tidak ada izin menyalin file ini".to_string(),
            ));
        }
        sources.push(row);
    }

    let mut copied = Vec::with_capacity(sources.len());
    for src in &sources {
        let dto = copy_single_file_to_target(
            &state,
            &auth_user.id,
            src,
            payload.target_folder_id.clone(),
            &target_visibility,
        )
        .await?;
        copied.push(dto);
    }

    Ok(ApiResponse::ok(copied))
}
