use crate::auth::extractor::AuthUser;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::folders::access::resolve_folder_access;
use crate::media::storage_paths::remove_file_variants;
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct ListFoldersQuery {
    pub scope: Option<String>,
    pub parent_id: Option<String>,
    pub q: Option<String>,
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
    pub name: String,
    pub mime_type: String,
    pub media_kind: String,
    pub size_bytes: i64,
    pub thumb_status: String,
    pub thumbhash: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub taken_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Serialize)]
pub struct VaultContentsResponse {
    pub current_folder: Option<FolderDto>,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub folders: Vec<FolderDto>,
    pub files: Vec<FileDto>,
    pub can_upload_here: bool,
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
        .route("/{id}", axum::routing::patch(update_folder).delete(delete_folder))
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
            sqlx::query_as("SELECT id, parent_id, name FROM folders WHERE id = ?")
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
        (SELECT COUNT(*) FROM folders cf WHERE cf.parent_id = f.id) +
        (SELECT COUNT(*) FROM files fl WHERE fl.folder_id = f.id)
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
    let search = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase);

    // Search mode across all readable folders & files
    if let Some(ref q) = search {
        let like_pattern = format!("%{q}%");
        let folder_rows: Vec<FolderRow> = sqlx::query_as(&format!(
            "{FOLDER_SELECT_SQL} WHERE LOWER(f.name) LIKE ? ORDER BY f.name ASC LIMIT 100"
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

        let file_rows: Vec<FileDto> = sqlx::query_as(
            "SELECT id, folder_id, owner_id, name, mime_type, media_kind, size_bytes, thumb_status, thumbhash, width, height, duration_ms, taken_at, created_at, updated_at FROM files WHERE LOWER(name) LIKE ? ORDER BY COALESCE(taken_at, created_at) DESC LIMIT 200",
        )
        .bind(&like_pattern)
        .fetch_all(&state.db)
        .await?;

        let mut files = Vec::new();
        for file in file_rows {
            let (can_read, _) = crate::folders::access::resolve_file_read_write(
                &state.db,
                &auth_user,
                file.folder_id.as_deref(),
                &file.owner_id,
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
            "{FOLDER_SELECT_SQL} WHERE f.id = ?"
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
            "{FOLDER_SELECT_SQL} WHERE f.parent_id = ? ORDER BY f.name COLLATE NOCASE ASC"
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

        let files: Vec<FileDto> = sqlx::query_as(
            "SELECT id, folder_id, owner_id, name, mime_type, media_kind, size_bytes, thumb_status, thumbhash, width, height, duration_ms, taken_at, created_at, updated_at FROM files WHERE folder_id = ? ORDER BY COALESCE(taken_at, created_at) DESC",
        )
        .bind(parent_id)
        .fetch_all(&state.db)
        .await?;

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
                "{FOLDER_SELECT_SQL} WHERE f.owner_id != ? AND EXISTS (SELECT 1 FROM folder_permissions fp WHERE fp.folder_id = f.id AND fp.user_id = ?) ORDER BY f.updated_at DESC"
            ))
            .bind(&auth_user.id)
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        "public" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.parent_id IS NULL AND f.access_mode IN ('public_read', 'public_write') ORDER BY f.name COLLATE NOCASE ASC"
            ))
            .fetch_all(&state.db)
            .await?
        }
        "private" => {
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.parent_id IS NULL AND f.owner_id = ? AND f.access_mode = 'private' ORDER BY f.name COLLATE NOCASE ASC"
            ))
            .bind(&auth_user.id)
            .fetch_all(&state.db)
            .await?
        }
        _ => {
            // Root folders + folders shared directly whose parent isn't accessible
            sqlx::query_as(&format!(
                "{FOLDER_SELECT_SQL} WHERE f.parent_id IS NULL OR (f.owner_id != ? AND EXISTS (SELECT 1 FROM folder_permissions fp WHERE fp.folder_id = f.id AND fp.user_id = ?)) ORDER BY f.name COLLATE NOCASE ASC"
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

    // Root files (only personal root files when viewing "all" or "private")
    let files: Vec<FileDto> = if scope == "all" || scope == "private" {
        sqlx::query_as(
            "SELECT id, folder_id, owner_id, name, mime_type, media_kind, size_bytes, thumb_status, thumbhash, width, height, duration_ms, taken_at, created_at, updated_at FROM files WHERE folder_id IS NULL AND owner_id = ? ORDER BY COALESCE(taken_at, created_at) DESC",
        )
        .bind(&auth_user.id)
        .fetch_all(&state.db)
        .await?
    } else {
        Vec::new()
    };

    Ok(ApiResponse::ok(VaultContentsResponse {
        current_folder: None,
        breadcrumbs: Vec::new(),
        folders,
        files,
        can_upload_here: true,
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
        sqlx::query_as("SELECT name, access_mode FROM folders WHERE id = ?")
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
    sqlx::query("UPDATE folders SET name = ?, access_mode = ?, updated_at = ? WHERE id = ?")
        .bind(&next_name)
        .bind(&next_mode)
        .bind(now)
        .bind(&folder_id)
        .execute(&state.db)
        .await?;

    let row: FolderRow = sqlx::query_as(&format!("{FOLDER_SELECT_SQL} WHERE f.id = ?"))
        .bind(&folder_id)
        .fetch_one(&state.db)
        .await?;

    let dto = build_folder_dto(&state, &auth_user, row)
        .await?
        .ok_or_else(|| AppError::NotFound("Folder tidak ditemukan".to_string()))?;

    Ok(ApiResponse::ok(dto))
}

async fn delete_folder(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(folder_id): Path<String>,
) -> ApiResult<Json<ApiResponse<()>>> {
    let folder_meta: Option<(Option<String>, String)> =
        sqlx::query_as("SELECT parent_id, owner_id FROM folders WHERE id = ?")
            .bind(&folder_id)
            .fetch_optional(&state.db)
            .await?;

    let Some((parent_id, _owner_id)) = folder_meta else {
        return Err(AppError::NotFound("Folder tidak ditemukan".to_string()));
    };

    let acc = resolve_folder_access(&state.db, &auth_user, &folder_id).await?;
    let mut allowed = acc.can_manage;
    if !allowed {
        if let Some(ref pid) = parent_id {
            let p_acc = resolve_folder_access(&state.db, &auth_user, pid).await?;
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

    // Collect all descendant file ids & storage paths before CASCADE delete
    let descendant_files: Vec<(String, String)> = sqlx::query_as(
        r#"
        WITH RECURSIVE tree(id) AS (
            SELECT ?
            UNION ALL
            SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id
        )
        SELECT fl.id, fl.storage_rel FROM files fl WHERE fl.folder_id IN (SELECT id FROM tree)
        "#,
    )
    .bind(&folder_id)
    .fetch_all(&state.db)
    .await?;

    sqlx::query("DELETE FROM folders WHERE id = ?")
        .bind(&folder_id)
        .execute(&state.db)
        .await?;

    let config = state.config.clone();
    tokio::spawn(async move {
        for (file_id, storage_rel) in descendant_files {
            remove_file_variants(&config, &file_id, &storage_rel).await;
        }
    });

    Ok(ApiResponse::ok_message((), "Folder dihapus"))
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
