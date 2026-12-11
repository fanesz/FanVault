use crate::auth::extractor::AuthUser;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::files::routes::{
    copy_single_file_to_target, ensure_folder_write, validate_visibility, FullFileRow,
};
use crate::folders::access::resolve_folder_access;
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub(crate) const FILE_DTO_COLS: &str = "id, folder_id, owner_id, name, mime_type, media_kind, visibility, size_bytes, thumb_status, thumbhash, width, height, duration_ms, taken_at, gps_lat, gps_lon, created_at, updated_at, last_seen_at, COALESCE((SELECT u.display_name FROM users u WHERE u.id = files.owner_id), '') AS owner_name";

#[derive(Debug, Deserialize)]
pub struct ListFoldersQuery {
    pub scope: Option<String>,
    pub parent_id: Option<String>,
    pub q: Option<String>,
    pub uploaded_by: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BreadcrumbItem {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct FolderDto {
    pub id: String,
    pub parent_id: Option<String>,
    pub owner_id: String,
    pub owner_name: String,
    pub name: String,
    pub access_mode: String,
    pub effective_mode: String,
    pub can_write: bool,
    pub can_manage: bool,
    pub item_count: i64,
    pub shared_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FileDto {
    pub id: String,
    pub folder_id: Option<String>,
    pub owner_id: String,
    pub owner_name: String,
    pub name: String,
    pub mime_type: String,
    pub media_kind: String,
    pub visibility: String,
    pub size_bytes: i64,
    pub thumb_status: String,
    pub thumbhash: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub taken_at: Option<i64>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_seen_at: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct VaultContentsResponse {
    pub current_folder: Option<FolderDto>,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub folders: Vec<FolderDto>,
    pub files: Vec<FileDto>,
    pub can_upload_here: bool,
}

#[derive(Debug, Serialize)]
pub struct FolderTreeNode {
    pub id: String,
    pub parent_id: Option<String>,
    pub owner_id: String,
    pub name: String,
    pub access_mode: String,
    pub effective_mode: String,
    pub can_write: bool,
}

#[derive(Debug, Deserialize)]
pub struct BulkFolderIdsPayload {
    pub folder_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct BulkTransferFoldersPayload {
    pub folder_ids: Vec<String>,
    pub target_parent_id: Option<String>,
    pub target_visibility: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BulkFolderResult {
    pub count: usize,
}

#[derive(Debug, Deserialize)]
pub struct CreateFolderPayload {
    pub name: String,
    pub parent_id: Option<String>,
    pub access_mode: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateFolderPayload {
    pub name: Option<String>,
    pub access_mode: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FolderPermissionDto {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub permission: String,
}

#[derive(Debug, Serialize)]
pub struct FolderPermissionsResponse {
    pub folder_id: String,
    pub access_mode: String,
    pub effective_mode: String,
    pub permissions: Vec<FolderPermissionDto>,
}

#[derive(Debug, Deserialize)]
pub struct PermissionEntryInput {
    pub user_id: String,
    pub permission: String,
}

#[derive(Debug, Deserialize)]
pub struct PutPermissionsPayload {
    pub access_mode: Option<String>,
    pub permissions: Vec<PermissionEntryInput>,
}

#[derive(Debug, sqlx::FromRow)]
struct FolderRow {
    id: String,
    parent_id: Option<String>,
    owner_id: String,
    owner_name: String,
    name: String,
    access_mode: String,
    item_count: i64,
    shared_count: i64,
    created_at: i64,
    updated_at: i64,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_vault_contents).post(create_folder))
        .route("/tree", get(get_folder_tree))
        .route("/bulk-delete", post(bulk_delete_folders))
        .route("/bulk-move", post(bulk_move_folders))
        .route("/bulk-copy", post(bulk_copy_folders))
        .route("/{id}", axum::routing::patch(update_folder).delete(delete_folder))
        .route("/{id}/stats", get(get_folder_stats))
        .route(
            "/{id}/permissions",
            get(get_folder_permissions).put(put_folder_permissions),
        )
}

fn validate_access_mode(mode: &str) -> Result<&str, AppError> {
    match mode {
        "inherit" | "private" | "public_read" | "public_write" => Ok(mode),
        _ => Err(AppError::BadRequest("Mode akses tidak valid".to_string())),
    }
}

async fn build_folder_dto(
    state: &AppState,
    user: &AuthUser,
    row: FolderRow,
) -> Result<Option<FolderDto>, AppError> {
    let acc = resolve_folder_access(&state.db, user, &row.id).await?;
    if !acc.can_read {
        return Ok(None);
    }
    Ok(Some(FolderDto {
        id: row.id,
        parent_id: row.parent_id,
        owner_id: row.owner_id,
        owner_name: row.owner_name,
        name: row.name,
        access_mode: row.access_mode,
        effective_mode: acc.effective_mode,
        can_write: acc.can_write,
        can_manage: acc.can_manage,
        item_count: row.item_count,
        shared_count: row.shared_count,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }))
}

async fn build_breadcrumbs(
    state: &AppState,
    user: &AuthUser,
    folder_id: &str,
) -> Result<Vec<BreadcrumbItem>, AppError> {
    let mut trail = Vec::new();
    let mut cursor = Some(folder_id.to_string());
    let mut guard = 0usize;

    while let Some(id) = cursor {
        guard += 1;
        if guard > 64 {
            break;
        }
        let row: Option<(String, Option<String>, String)> =
            sqlx::query_as("SELECT id, parent_id, name FROM folders WHERE id = ? AND deleted_at IS NULL")
                .bind(&id)
                .fetch_optional(&state.db)
                .await?;
        let Some((fid, parent_id, name)) = row else {
            break;
        };
        let acc = resolve_folder_access(&state.db, user, &fid).await?;
        if !acc.can_read {
            break;
        }
        trail.push(BreadcrumbItem { id: fid, name });
        cursor = parent_id;
    }

    trail.reverse();
    Ok(trail)
}

const FOLDER_SELECT_SQL: &str = r#"
SELECT
    f.id,
    f.parent_id,
    f.owner_id,
    u.display_name AS owner_name,
    f.name,
    f.access_mode,
    (
        (SELECT COUNT(*) FROM folders cf WHERE cf.parent_id = f.id AND cf.deleted_at IS NULL) +
        (SELECT COUNT(*) FROM files fl WHERE fl.folder_id = f.id AND fl.deleted_at IS NULL)
    ) AS item_count,
    (SELECT COUNT(*) FROM folder_permissions fp WHERE fp.folder_id = f.id) AS shared_count,
    f.created_at,
    f.updated_at
FROM folders f
JOIN users u ON u.id = f.owner_id
"#;

async fn list_vault_contents(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListFoldersQuery>,
) -> ApiResult<Json<ApiResponse<VaultContentsResponse>>> {
    let scope = query.scope.as_deref().unwrap_or("all");
    if scope == "others" && !auth_user.is_admin() {
        return Err(AppError::Forbidden("Khusus admin".to_string()));
    }
    let search = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase);
    let uploaded_by = query
        .uploaded_by
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    // Search mode across all readable folders & files
    if let Some(ref q) = search {
        let like_pattern = format!("%{q}%");
        let folder_rows: Vec<FolderRow> = sqlx::query_as(&format!(
            "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND LOWER(f.name) LIKE ? ORDER BY f.name ASC LIMIT 100"
        ))
        .bind(&like_pattern)
        .fetch_all(&state.db)
        .await?;

        let mut folders = Vec::new();
        for row in folder_rows {
            if let Some(dto) = build_folder_dto(&state, &auth_user, row).await? {
                folders.push(dto);
            }
        }

        let file_rows: Vec<FileDto> = sqlx::query_as(&format!(
            "SELECT {FILE_DTO_COLS} FROM files WHERE deleted_at IS NULL AND LOWER(name) LIKE ? AND (? IS NULL OR owner_id = ?) ORDER BY COALESCE(taken_at, created_at) DESC LIMIT 200"
        ))
        .bind(&like_pattern)
        .bind(uploaded_by)
        .bind(uploaded_by)
        .fetch_all(&state.db)
        .await?;

        let mut files = Vec::new();
        for file in file_rows {
            if let Some(uid) = uploaded_by {
                if file.owner_id != uid {
                    continue;
                }
            }
            let (can_read, _) = crate::folders::access::resolve_file_read_write(
                &state.db,
                &auth_user,
                file.folder_id.as_deref(),
                &file.owner_id,
                &file.visibility,
            )
            .await?;
            if can_read {
                files.push(file);
            }
        }

        return Ok(ApiResponse::ok(VaultContentsResponse {
            current_folder: None,
            breadcrumbs: Vec::new(),
            folders,
            files,
            can_upload_here: false,
        }));
    }

    // Inside a specific folder
    if let Some(ref parent_id) = query.parent_id {
        let row: Option<FolderRow> = sqlx::query_as(&format!(
            "{FOLDER_SELECT_SQL} WHERE f.id = ? AND f.deleted_at IS NULL"
        ))
        .bind(parent_id)
        .fetch_optional(&state.db)
        .await?;

        let Some(row) = row else {
            return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
        };

        let Some(current_folder) = build_folder_dto(&state, &auth_user, row).await? else {
            return Err(AppError::Forbidden("Anda tidak memiliki akses ke folder ini".to_string()));
        };

        let child_rows: Vec<FolderRow> = sqlx::query_as(&format!(
            "{FOLDER_SELECT_SQL} WHERE f.parent_id = ? AND f.deleted_at IS NULL ORDER BY f.name COLLATE NOCASE ASC"
        ))
        .bind(parent_id)
        .fetch_all(&state.db)
        .await?;

        let mut folders = Vec::new();
        for child in child_rows {
            if let Some(dto) = build_folder_dto(&state, &auth_user, child).await? {
                folders.push(dto);
            }
        }

        let mut files: Vec<FileDto> = sqlx::query_as(&format!(
            "SELECT {FILE_DTO_COLS} FROM files WHERE folder_id = ? AND deleted_at IS NULL ORDER BY COALESCE(taken_at, created_at) DESC"
        ))
        .bind(parent_id)
        .fetch_all(&state.db)
        .await?;

        if let Some(uid) = uploaded_by {
            files.retain(|f| f.owner_id == uid);
        }

        let breadcrumbs = build_breadcrumbs(&state, &auth_user, parent_id).await?;
        let can_upload_here = current_folder.can_write;

        return Ok(ApiResponse::ok(VaultContentsResponse {
            current_folder: Some(current_folder),
            breadcrumbs,
            folders,
            files,
            can_upload_here,
        }));
    }

    // Root view with scope filtering
    let candidate_rows: Vec<FolderRow> = match scope {
        "shared" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND f.owner_id != ? AND EXISTS (SELECT 1 FROM folder_permissions fp WHERE fp.folder_id = f.id AND fp.user_id = ?) ORDER BY f.updated_at DESC"
            ))
            .bind(&auth_user.id)
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        "public" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND f.parent_id IS NULL AND f.access_mode IN ('public_read', 'public_write') ORDER BY f.name COLLATE NOCASE ASC"
            ))
            .fetch_all(&state.db)
            .await?
        }
        "private" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND f.parent_id IS NULL AND f.owner_id = ? AND f.access_mode = 'private' ORDER BY f.name COLLATE NOCASE ASC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        "others" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND f.parent_id IS NULL AND f.owner_id != ? ORDER BY u.display_name COLLATE NOCASE ASC, f.name COLLATE NOCASE ASC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        _ => {
            // Root folders that are public or owned by the user, plus folders explicitly shared with the user
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.deleted_at IS NULL AND ((f.parent_id IS NULL AND (f.access_mode IN ('public_read', 'public_write') OR f.owner_id = ?)) OR EXISTS (SELECT 1 FROM folder_permissions fp WHERE fp.folder_id = f.id AND fp.user_id = ?)) ORDER BY f.name COLLATE NOCASE ASC"
            ))
            .bind(&auth_user.id)
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
    };

    let mut folders = Vec::new();
    for row in candidate_rows {
        let row_parent_id = row.parent_id.clone();
        if let Some(dto) = build_folder_dto(&state, &auth_user, row).await? {
            if scope == "all" {
                if let Some(ref pid) = row_parent_id {
                    // Only surface nested shared folders at root if user cannot read the parent
                    if let Ok(parent_acc) = resolve_folder_access(&state.db, &auth_user, pid).await {
                        if parent_acc.can_read {
                            continue;
                        }
                    }
                }
            }
            folders.push(dto);
        }
    }

    let mut files: Vec<FileDto> = match scope {
        "public" => {
            sqlx::query_as(&format!(
                "SELECT {FILE_DTO_COLS} FROM files WHERE folder_id IS NULL AND deleted_at IS NULL AND visibility = 'public' ORDER BY COALESCE(taken_at, created_at) DESC"
            ))
            .fetch_all(&state.db)
            .await?
        }
        "private" => {
            sqlx::query_as(&format!(
                "SELECT {FILE_DTO_COLS} FROM files WHERE folder_id IS NULL AND deleted_at IS NULL AND owner_id = ? AND visibility = 'private' ORDER BY COALESCE(taken_at, created_at) DESC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        "shared" => Vec::new(),
        "others" => {
            sqlx::query_as(&format!(
                "SELECT {FILE_DTO_COLS} FROM files WHERE folder_id IS NULL AND deleted_at IS NULL AND owner_id != ? ORDER BY COALESCE(taken_at, created_at) DESC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        _ => {
            sqlx::query_as(&format!(
                "SELECT {FILE_DTO_COLS} FROM files WHERE folder_id IS NULL AND deleted_at IS NULL AND (visibility = 'public' OR owner_id = ?) ORDER BY COALESCE(taken_at, created_at) DESC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
    };

    if let Some(uid) = uploaded_by {
        files.retain(|f| f.owner_id == uid);
    }

    Ok(ApiResponse::ok(VaultContentsResponse {
        current_folder: None,
        breadcrumbs: Vec::new(),
        folders,
        files,
        can_upload_here: scope != "shared" && scope != "others",
    }))
}

async fn create_folder(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<CreateFolderPayload>,
) -> ApiResult<(StatusCode, Json<ApiResponse<FolderDto>>)> {
    let name = payload.name.trim().to_string();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::BadRequest(
            "Nama folder harus 1-120 karakter".to_string(),
        ));
    }

    if let Some(ref pid) = payload.parent_id {
        let acc = resolve_folder_access(&state.db, &auth_user, pid).await?;
        if !acc.can_write {
            return Err(AppError::Forbidden(
                "Tidak ada izin membuat folder di sini".to_string(),
            ));
        }
    }

    let default_mode = if payload.parent_id.is_some() {
        "inherit"
    } else {
        "private"
    };
    let access_mode = validate_access_mode(
        payload.access_mode.as_deref().unwrap_or(default_mode),
    )?
    .to_string();

    let id = Uuid::now_v7().to_string();
    let now = Utc::now().timestamp_millis();

    sqlx::query(
        "INSERT INTO folders (id, parent_id, owner_id, name, access_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&payload.parent_id)
    .bind(&auth_user.id)
    .bind(&name)
    .bind(&access_mode)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await?;

    let row: FolderRow = sqlx::query_as(&format!("{FOLDER_SELECT_SQL} WHERE f.id = ?"))
        .bind(&id)
        .fetch_one(&state.db)
        .await?;

    let dto = build_folder_dto(&state, &auth_user, row)
        .await?
        .ok_or_else(|| AppError::Internal(anyhow::anyhow!("Created folder unreadable")))?;

    Ok(ApiResponse::created(dto))
}

async fn update_folder(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
    Json(payload): Json<UpdateFolderPayload>,
) -> ApiResult<Json<ApiResponse<FolderDto>>> {
    let acc = resolve_folder_access(&state.db, &auth_user, &folder_id).await?;
    if !acc.can_manage && !acc.can_write {
        return Err(AppError::Forbidden(
            "Tidak ada izin mengubah folder ini".to_string(),
        ));
    }

    // Only owner/admin (`can_manage`) can change access_mode
    if payload.access_mode.is_some() && !acc.can_manage {
        return Err(AppError::Forbidden(
            "Hanya pemilik folder yang dapat mengubah hak akses".to_string(),
        ));
    }

    let current: (String, String) =
        sqlx::query_as("SELECT name, access_mode FROM folders WHERE id = ? AND deleted_at IS NULL")
            .bind(&folder_id)
            .fetch_one(&state.db)
            .await?;

    let next_name = match payload.name {
        Some(n) => {
            let trimmed = n.trim().to_string();
            if trimmed.is_empty() || trimmed.len() > 120 {
                return Err(AppError::BadRequest("Nama folder tidak valid".to_string()));
            }
            trimmed
        }
        None => current.0,
    };

    let next_mode = match payload.access_mode {
        Some(m) => validate_access_mode(&m)?.to_string(),
        None => current.1,
    };

    let now = Utc::now().timestamp_millis();
    sqlx::query(
        "UPDATE folders SET name = ?, access_mode = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(&next_name)
    .bind(&next_mode)
    .bind(now)
    .bind(&folder_id)
    .execute(&state.db)
    .await?;

    let row: FolderRow = sqlx::query_as(&format!(
        "{FOLDER_SELECT_SQL} WHERE f.id = ? AND f.deleted_at IS NULL"
    ))
    .bind(&folder_id)
    .fetch_one(&state.db)
    .await?;

    let dto = build_folder_dto(&state, &auth_user, row)
        .await?
        .ok_or_else(|| AppError::NotFound("Folder tidak ditemukan".to_string()))?;

    Ok(ApiResponse::ok(dto))
}

async fn soft_delete_single_folder(
    state: &AppState,
    auth_user: &AuthUser,
    folder_id: &str,
) -> Result<(), AppError> {
    let folder_meta: Option<(Option<String>, String)> = sqlx::query_as(
        "SELECT parent_id, owner_id FROM folders WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(folder_id)
    .fetch_optional(&state.db)
    .await?;

    let Some((parent_id, _owner_id)) = folder_meta else {
        return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
    };

    let acc = resolve_folder_access(&state.db, auth_user, folder_id).await?;
    let mut allowed = acc.can_manage || acc.can_write;
    if !allowed {
        if let Some(ref pid) = parent_id {
            let p_acc = resolve_folder_access(&state.db, auth_user, pid).await?;
            if p_acc.can_write {
                allowed = true;
            }
        }
    }

    if !allowed {
        return Err(AppError::Forbidden(
            "Tidak ada izin menghapus folder ini".to_string(),
        ));
    }

    let descendant_folders: Vec<(String,)> = sqlx::query_as(
        r#"
        WITH RECURSIVE tree(id) AS (
            SELECT ?
            UNION ALL
            SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id WHERE f.deleted_at IS NULL
        )
        SELECT id FROM tree
        "#,
    )
    .bind(folder_id)
    .fetch_all(&state.db)
    .await?;

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;

    sqlx::query(
        "UPDATE folders SET deleted_at = ?, deleted_by = ?, trashed_by_folder_id = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(now)
    .bind(&auth_user.id)
    .bind(now)
    .bind(folder_id)
    .execute(&mut *tx)
    .await?;

    for (fid,) in &descendant_folders {
        if fid != folder_id {
            sqlx::query(
                "UPDATE folders SET deleted_at = ?, deleted_by = ?, trashed_by_folder_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(now)
            .bind(&auth_user.id)
            .bind(folder_id)
            .bind(now)
            .bind(fid)
            .execute(&mut *tx)
            .await?;
        }

        sqlx::query(
            "UPDATE files SET deleted_at = ?, deleted_by = ?, trashed_by_folder_id = ?, updated_at = ? WHERE folder_id = ? AND deleted_at IS NULL",
        )
        .bind(now)
        .bind(&auth_user.id)
        .bind(folder_id)
        .bind(now)
        .bind(fid)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(())
}

async fn delete_folder(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
) -> ApiResult<Json<ApiResponse<()>>> {
    soft_delete_single_folder(&state, &auth_user, &folder_id).await?;
    Ok(ApiResponse::ok_message(
        (),
        "Folder dipindahkan ke kotak sampah",
    ))
}

async fn bulk_delete_folders(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkFolderIdsPayload>,
) -> ApiResult<Json<ApiResponse<BulkFolderResult>>> {
    if payload.folder_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 folder".to_string()));
    }

    let mut count = 0usize;
    for fid in &payload.folder_ids {
        let exists: Option<(String,)> =
            sqlx::query_as("SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL")
                .bind(fid)
                .fetch_optional(&state.db)
                .await?;
        if exists.is_some() {
            soft_delete_single_folder(&state, &auth_user, fid).await?;
            count += 1;
        }
    }

    Ok(ApiResponse::ok(BulkFolderResult { count }))
}

async fn get_folder_tree(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> ApiResult<Json<ApiResponse<Vec<FolderTreeNode>>>> {
    let rows: Vec<(String, Option<String>, String, String, String)> = sqlx::query_as(
        "SELECT id, parent_id, owner_id, name, access_mode FROM folders WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE ASC",
    )
    .fetch_all(&state.db)
    .await?;

    let mut nodes = Vec::new();
    for (id, parent_id, owner_id, name, access_mode) in rows {
        if let Ok(acc) = resolve_folder_access(&state.db, &auth_user, &id).await {
            if acc.can_read {
                nodes.push(FolderTreeNode {
                    id,
                    parent_id,
                    owner_id,
                    name,
                    access_mode,
                    effective_mode: acc.effective_mode,
                    can_write: acc.can_write,
                });
            }
        }
    }

    Ok(ApiResponse::ok(nodes))
}

async fn collect_ancestor_ids(
    db: &sqlx::SqlitePool,
    start_id: Option<&str>,
) -> Result<HashSet<String>, AppError> {
    let mut ancestors = HashSet::new();
    let mut cursor = start_id.map(ToOwned::to_owned);
    let mut guard = 0usize;
    while let Some(id) = cursor {
        guard += 1;
        if guard > 64 {
            break;
        }
        if !ancestors.insert(id.clone()) {
            break;
        }
        let parent: Option<(Option<String>,)> =
            sqlx::query_as("SELECT parent_id FROM folders WHERE id = ? AND deleted_at IS NULL")
                .bind(&id)
                .fetch_optional(db)
                .await?;
        cursor = parent.and_then(|(p,)| p);
    }
    Ok(ancestors)
}

async fn bulk_move_folders(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkTransferFoldersPayload>,
) -> ApiResult<Json<ApiResponse<BulkFolderResult>>> {
    if payload.folder_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 folder".to_string()));
    }

    ensure_folder_write(&state, &auth_user, payload.target_parent_id.as_deref()).await?;
    let target_visibility = if payload.target_parent_id.is_some() {
        "private".to_string()
    } else {
        validate_visibility(payload.target_visibility.as_deref())?
    };

    let target_ancestors =
        collect_ancestor_ids(&state.db, payload.target_parent_id.as_deref()).await?;

    for fid in &payload.folder_ids {
        let acc = resolve_folder_access(&state.db, &auth_user, fid).await?;
        if !acc.can_manage && !acc.can_write {
            return Err(AppError::Forbidden(
                "Tidak ada izin memindahkan folder ini".to_string(),
            ));
        }
        if target_ancestors.contains(fid) {
            return Err(AppError::BadRequest(
                "Tidak dapat memindahkan folder ke dalam dirinya sendiri".to_string(),
            ));
        }
    }

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;
    for fid in &payload.folder_ids {
        if payload.target_parent_id.is_some() {
            sqlx::query(
                "UPDATE folders SET parent_id = ?, access_mode = 'inherit', updated_at = ? WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(&payload.target_parent_id)
            .bind(now)
            .bind(fid)
            .execute(&mut *tx)
            .await?;
        } else {
            let root_mode = if target_visibility == "public" {
                "public_write"
            } else {
                "private"
            };
            sqlx::query(
                "UPDATE folders SET parent_id = NULL, access_mode = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(root_mode)
            .bind(now)
            .bind(fid)
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;

    Ok(ApiResponse::ok(BulkFolderResult {
        count: payload.folder_ids.len(),
    }))
}

async fn unique_folder_name_in_target(
    db: &sqlx::SqlitePool,
    target_parent_id: Option<&str>,
    target_visibility: &str,
    user_id: &str,
    base_name: &str,
) -> Result<String, AppError> {
    let existing: Vec<(String,)> = if let Some(pid) = target_parent_id {
        sqlx::query_as("SELECT name FROM folders WHERE parent_id = ? AND deleted_at IS NULL")
            .bind(pid)
            .fetch_all(db)
            .await?
    } else if target_visibility == "public" {
        sqlx::query_as(
            "SELECT name FROM folders WHERE parent_id IS NULL AND access_mode IN ('public_read', 'public_write') AND deleted_at IS NULL",
        )
        .fetch_all(db)
        .await?
    } else {
        sqlx::query_as(
            "SELECT name FROM folders WHERE parent_id IS NULL AND owner_id = ? AND access_mode = 'private' AND deleted_at IS NULL",
        )
        .bind(user_id)
        .fetch_all(db)
        .await?
    };

    let lower: HashSet<String> = existing.into_iter().map(|(n,)| n.to_lowercase()).collect();
    if !lower.contains(&base_name.to_lowercase()) {
        return Ok(base_name.to_string());
    }
    for n in 1..1000 {
        let candidate = if n == 1 {
            format!("{base_name} (Salinan)")
        } else {
            format!("{base_name} (Salinan {n})")
        };
        if !lower.contains(&candidate.to_lowercase()) {
            return Ok(candidate);
        }
    }
    Ok(format!("{base_name}_{}", Uuid::now_v7()))
}

#[derive(sqlx::FromRow)]
struct SubtreeFolderSnap {
    id: String,
    parent_id: Option<String>,
    name: String,
}

async fn bulk_copy_folders(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(payload): Json<BulkTransferFoldersPayload>,
) -> ApiResult<Json<ApiResponse<BulkFolderResult>>> {
    if payload.folder_ids.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 folder".to_string()));
    }

    ensure_folder_write(&state, &auth_user, payload.target_parent_id.as_deref()).await?;
    let target_visibility = if payload.target_parent_id.is_some() {
        "private".to_string()
    } else {
        validate_visibility(payload.target_visibility.as_deref())?
    };

    // Snapshot subtrees up-front so copying into a sibling/child cannot loop
    let mut snapshots: Vec<(Vec<SubtreeFolderSnap>, Vec<FullFileRow>)> =
        Vec::with_capacity(payload.folder_ids.len());

    for root_fid in &payload.folder_ids {
        let acc = resolve_folder_access(&state.db, &auth_user, root_fid).await?;
        if !acc.can_read {
            return Err(AppError::Forbidden(
                "Tidak ada izin menyalin folder ini".to_string(),
            ));
        }

        let tree_folders: Vec<SubtreeFolderSnap> = sqlx::query_as(
            r#"
            WITH RECURSIVE tree(id, depth) AS (
                SELECT id, 0 FROM folders WHERE id = ? AND deleted_at IS NULL
                UNION ALL
                SELECT f.id, t.depth + 1 FROM folders f JOIN tree t ON f.parent_id = t.id WHERE f.deleted_at IS NULL
            )
            SELECT f.id, f.parent_id, f.name
            FROM folders f
            JOIN tree t ON t.id = f.id
            ORDER BY t.depth ASC
            "#,
        )
        .bind(root_fid)
        .fetch_all(&state.db)
        .await?;

        if tree_folders.is_empty() {
            return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
        }

        let tree_files: Vec<FullFileRow> = sqlx::query_as(
            r#"
            WITH RECURSIVE tree(id) AS (
                SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL
                UNION ALL
                SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id WHERE f.deleted_at IS NULL
            )
            SELECT id, folder_id, owner_id, name, mime_type, media_kind, visibility, size_bytes, sha256, storage_rel, thumb_status, thumbhash, width, height, duration_ms, taken_at, gps_lat, gps_lon, meta_version
            FROM files
            WHERE folder_id IN (SELECT id FROM tree) AND deleted_at IS NULL
            "#,
        )
        .bind(root_fid)
        .fetch_all(&state.db)
        .await?;

        snapshots.push((tree_folders, tree_files));
    }

    let now = Utc::now().timestamp_millis();
    for (idx, (tree_folders, tree_files)) in snapshots.iter().enumerate() {
        let root_fid = &payload.folder_ids[idx];
        let mut id_map: HashMap<String, String> = HashMap::new();
        for f in tree_folders {
            id_map.insert(f.id.clone(), Uuid::now_v7().to_string());
        }

        for f in tree_folders {
            let new_id = id_map.get(&f.id).unwrap();
            let is_root_of_copy = &f.id == root_fid;
            let new_parent_id = if is_root_of_copy {
                payload.target_parent_id.clone()
            } else {
                f.parent_id.as_ref().and_then(|p| id_map.get(p).cloned())
            };
            let new_name = if is_root_of_copy {
                unique_folder_name_in_target(
                    &state.db,
                    payload.target_parent_id.as_deref(),
                    &target_visibility,
                    &auth_user.id,
                    &f.name,
                )
                .await?
            } else {
                f.name.clone()
            };
            let new_mode = if is_root_of_copy {
                if payload.target_parent_id.is_some() {
                    "inherit".to_string()
                } else if target_visibility == "public" {
                    "public_write".to_string()
                } else {
                    "private".to_string()
                }
            } else {
                "inherit".to_string()
            };

            sqlx::query(
                "INSERT INTO folders (id, parent_id, owner_id, name, access_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(new_id)
            .bind(&new_parent_id)
            .bind(&auth_user.id)
            .bind(&new_name)
            .bind(&new_mode)
            .bind(now)
            .bind(now)
            .execute(&state.db)
            .await?;
        }

        for file in tree_files {
            let new_folder_id = file
                .folder_id
                .as_ref()
                .and_then(|fid| id_map.get(fid).cloned());
            copy_single_file_to_target(&state, &auth_user.id, file, new_folder_id, "private")
                .await?;
        }
    }

    Ok(ApiResponse::ok(BulkFolderResult {
        count: payload.folder_ids.len(),
    }))
}

async fn get_folder_permissions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
) -> ApiResult<Json<ApiResponse<FolderPermissionsResponse>>> {
    let acc = resolve_folder_access(&state.db, &auth_user, &folder_id).await?;
    if !acc.can_manage {
        return Err(AppError::Forbidden(
            "Hanya pemilik folder yang dapat mengatur akses".to_string(),
        ));
    }

    let (access_mode,): (String,) =
        sqlx::query_as("SELECT access_mode FROM folders WHERE id = ?")
            .bind(&folder_id)
            .fetch_one(&state.db)
            .await?;

    let permissions: Vec<FolderPermissionDto> = sqlx::query_as(
        r#"
        SELECT fp.user_id, u.username, u.display_name, fp.permission
        FROM folder_permissions fp
        JOIN users u ON u.id = fp.user_id
        WHERE fp.folder_id = ?
        ORDER BY u.display_name ASC
        "#,
    )
    .bind(&folder_id)
    .fetch_all(&state.db)
    .await?;

    Ok(ApiResponse::ok(FolderPermissionsResponse {
        folder_id,
        access_mode,
        effective_mode: acc.effective_mode,
        permissions,
    }))
}

async fn put_folder_permissions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
    Json(payload): Json<PutPermissionsPayload>,
) -> ApiResult<Json<ApiResponse<FolderPermissionsResponse>>> {
    let acc = resolve_folder_access(&state.db, &auth_user, &folder_id).await?;
    if !acc.can_manage {
        return Err(AppError::Forbidden(
            "Hanya pemilik folder yang dapat mengatur akses".to_string(),
        ));
    }

    let now = Utc::now().timestamp_millis();
    let mut tx = state.db.begin().await?;

    if let Some(ref mode) = payload.access_mode {
        let valid_mode = validate_access_mode(mode)?;
        sqlx::query("UPDATE folders SET access_mode = ?, updated_at = ? WHERE id = ?")
            .bind(valid_mode)
            .bind(now)
            .bind(&folder_id)
            .execute(&mut *tx)
            .await?;
    }

    sqlx::query("DELETE FROM folder_permissions WHERE folder_id = ?")
        .bind(&folder_id)
        .execute(&mut *tx)
        .await?;

    for entry in &payload.permissions {
        if entry.permission != "read" && entry.permission != "write" {
            return Err(AppError::BadRequest(
                "Izin user harus 'read' atau 'write'".to_string(),
            ));
        }
        sqlx::query(
            "INSERT INTO folder_permissions (folder_id, user_id, permission, created_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&folder_id)
        .bind(&entry.user_id)
        .bind(&entry.permission)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    get_folder_permissions(State(state), auth_user, Path(folder_id)).await
}

#[derive(Debug, Serialize)]
pub struct FolderKindBreakdown {
    pub kind: String,
    pub count: i64,
    pub bytes: i64,
}

#[derive(Debug, Serialize)]
pub struct FolderExtBreakdown {
    pub ext: String,
    pub count: i64,
    pub bytes: i64,
}

#[derive(Debug, Serialize)]
pub struct FolderStatsDto {
    pub folder_id: String,
    pub total_bytes: i64,
    pub total_files: i64,
    pub total_subfolders: i64,
    pub by_kind: Vec<FolderKindBreakdown>,
    pub by_extension: Vec<FolderExtBreakdown>,
}

async fn get_folder_stats(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
) -> ApiResult<Json<ApiResponse<FolderStatsDto>>> {
    let access = resolve_folder_access(&state.db, &auth_user, &folder_id).await?;
    if !access.can_read {
        return Err(AppError::Forbidden("Akses folder ditolak".to_string()));
    }

    let descendant_ids: Vec<(String,)> = sqlx::query_as(
        r#"
        WITH RECURSIVE descendants(id) AS (
            SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN descendants d ON f.parent_id = d.id
            WHERE f.deleted_at IS NULL
        )
        SELECT id FROM descendants
        "#,
    )
    .bind(&folder_id)
    .fetch_all(&state.db)
    .await?;

    if descendant_ids.is_empty() {
        return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
    }

    let total_subfolders = (descendant_ids.len() as i64).saturating_sub(1);

    let file_rows: Vec<(String, String, i64)> = sqlx::query_as(
        r#"
        WITH RECURSIVE descendants(id) AS (
            SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL
            UNION ALL
            SELECT f.id FROM folders f
            INNER JOIN descendants d ON f.parent_id = d.id
            WHERE f.deleted_at IS NULL
        )
        SELECT name, media_kind, size_bytes
        FROM files
        WHERE deleted_at IS NULL
          AND folder_id IN (SELECT id FROM descendants)
        "#,
    )
    .bind(&folder_id)
    .fetch_all(&state.db)
    .await?;

    let mut total_bytes: i64 = 0;
    let total_files = file_rows.len() as i64;
    let mut kind_map: HashMap<String, (i64, i64)> = HashMap::new();
    let mut ext_map: HashMap<String, (i64, i64)> = HashMap::new();

    for (name, media_kind, size_bytes) in file_rows {
        total_bytes += size_bytes;

        let kind_entry = kind_map.entry(media_kind).or_insert((0, 0));
        kind_entry.0 += 1;
        kind_entry.1 += size_bytes;

        let ext = std::path::Path::new(&name)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.trim().to_ascii_lowercase())
            .filter(|e| !e.is_empty() && e.len() <= 16)
            .map(|e| format!(".{e}"))
            .unwrap_or_else(|| "(tanpa ekstensi)".to_string());

        let ext_entry = ext_map.entry(ext).or_insert((0, 0));
        ext_entry.0 += 1;
        ext_entry.1 += size_bytes;
    }

    let mut by_kind: Vec<FolderKindBreakdown> = kind_map
        .into_iter()
        .map(|(kind, (count, bytes))| FolderKindBreakdown { kind, count, bytes })
        .collect();
    by_kind.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| b.count.cmp(&a.count)));

    let mut by_extension: Vec<FolderExtBreakdown> = ext_map
        .into_iter()
        .map(|(ext, (count, bytes))| FolderExtBreakdown { ext, count, bytes })
        .collect();
    by_extension.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| b.count.cmp(&a.count)));

    Ok(ApiResponse::ok(FolderStatsDto {
        folder_id,
        total_bytes,
        total_files,
        total_subfolders,
        by_kind,
        by_extension,
    }))
}
