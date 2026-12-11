use crate::auth::extractor::AuthUser;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_notes).post(create_note))
        .route("/{id}", get(get_note).patch(update_note).delete(delete_note))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Serialize)]
pub struct NoteDto {
    pub id: String,
    pub owner_id: String,
    pub owner_display_name: String,
    pub title: String,
    pub kind: String,
    pub content: String,
    pub items: Vec<ChecklistItem>,
    pub color: String,
    pub visibility: String,
    pub is_pinned: bool,
    pub can_edit: bool,
    pub can_delete: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(sqlx::FromRow)]
struct NoteRow {
    id: String,
    owner_id: String,
    owner_display_name: String,
    title: String,
    kind: String,
    content: String,
    items_json: String,
    color: String,
    visibility: String,
    is_pinned: i64,
    created_at: i64,
    updated_at: i64,
}

impl NoteRow {
    fn into_dto(self, user: &AuthUser) -> NoteDto {
        let items: Vec<ChecklistItem> = serde_json::from_str(&self.items_json).unwrap_or_default();
        let is_owner = self.owner_id == user.id;
        let can_edit = is_owner || user.is_admin() || self.visibility == "public";
        let can_delete = is_owner || user.is_admin();
        NoteDto {
            id: self.id,
            owner_id: self.owner_id,
            owner_display_name: self.owner_display_name,
            title: self.title,
            kind: self.kind,
            content: self.content,
            items,
            color: self.color,
            visibility: self.visibility,
            is_pinned: self.is_pinned != 0,
            can_edit,
            can_delete,
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ListNotesQuery {
    pub scope: Option<String>,
    pub kind: Option<String>,
    pub q: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateNoteRequest {
    pub title: Option<String>,
    pub kind: Option<String>,
    pub content: Option<String>,
    pub items: Option<Vec<ChecklistItem>>,
    pub color: Option<String>,
    pub visibility: Option<String>,
    pub is_pinned: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateNoteRequest {
    pub title: Option<String>,
    pub kind: Option<String>,
    pub content: Option<String>,
    pub items: Option<Vec<ChecklistItem>>,
    pub color: Option<String>,
    pub visibility: Option<String>,
    pub is_pinned: Option<bool>,
}

fn validate_kind(raw: &str) -> Result<&str, AppError> {
    match raw {
        "note" | "checklist" => Ok(raw),
        _ => Err(AppError::BadRequest(
            "Jenis catatan harus 'note' atau 'checklist'".to_string(),
        )),
    }
}

fn validate_color(raw: &str) -> Result<&str, AppError> {
    match raw {
        "default" | "amber" | "sky" | "emerald" | "rose" => Ok(raw),
        _ => Err(AppError::BadRequest("Warna catatan tidak valid".to_string())),
    }
}

fn validate_visibility(raw: &str) -> Result<&str, AppError> {
    match raw {
        "private" | "public" => Ok(raw),
        _ => Err(AppError::BadRequest(
            "Visibilitas harus 'private' atau 'public'".to_string(),
        )),
    }
}

fn sanitize_items(items: Vec<ChecklistItem>) -> Vec<ChecklistItem> {
    items
        .into_iter()
        .take(500)
        .map(|item| ChecklistItem {
            id: if item.id.trim().is_empty() {
                Uuid::now_v7().to_string()
            } else {
                item.id.trim().chars().take(64).collect()
            },
            text: item.text.chars().take(500).collect(),
            done: item.done,
        })
        .collect()
}

async fn fetch_note_row(state: &AppState, note_id: &str) -> ApiResult<NoteRow> {
    let row: Option<NoteRow> = sqlx::query_as(
        r#"
        SELECT
            n.id,
            n.owner_id,
            COALESCE(u.display_name, u.username, 'Pengguna') AS owner_display_name,
            n.title,
            n.kind,
            n.content,
            n.items_json,
            n.color,
            n.visibility,
            n.is_pinned,
            n.created_at,
            n.updated_at
        FROM notes n
        LEFT JOIN users u ON u.id = n.owner_id
        WHERE n.id = ?
        "#,
    )
    .bind(note_id)
    .fetch_optional(&state.db)
    .await?;

    row.ok_or_else(|| AppError::NotFound("Catatan tidak ditemukan".to_string()))
}

async fn list_notes(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ListNotesQuery>,
) -> ApiResult<Json<ApiResponse<Vec<NoteDto>>>> {
    let scope = query.scope.as_deref().unwrap_or("all");
    let kind_filter = query.kind.as_deref().filter(|k| *k == "note" || *k == "checklist");
    let search = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    let rows: Vec<NoteRow> = match scope {
        "private" => {
            sqlx::query_as(
                r#"
                SELECT
                    n.id, n.owner_id,
                    COALESCE(u.display_name, u.username, 'Pengguna') AS owner_display_name,
                    n.title, n.kind, n.content, n.items_json, n.color,
                    n.visibility, n.is_pinned, n.created_at, n.updated_at
                FROM notes n
                LEFT JOIN users u ON u.id = n.owner_id
                WHERE n.owner_id = ? AND n.visibility = 'private'
                ORDER BY n.is_pinned DESC, n.updated_at DESC
                "#,
            )
            .bind(&user.id)
            .fetch_all(&state.db)
            .await?
        }
        "public" => {
            sqlx::query_as(
                r#"
                SELECT
                    n.id, n.owner_id,
                    COALESCE(u.display_name, u.username, 'Pengguna') AS owner_display_name,
                    n.title, n.kind, n.content, n.items_json, n.color,
                    n.visibility, n.is_pinned, n.created_at, n.updated_at
                FROM notes n
                LEFT JOIN users u ON u.id = n.owner_id
                WHERE n.visibility = 'public'
                ORDER BY n.is_pinned DESC, n.updated_at DESC
                "#,
            )
            .fetch_all(&state.db)
            .await?
        }
        _ => {
            sqlx::query_as(
                r#"
                SELECT
                    n.id, n.owner_id,
                    COALESCE(u.display_name, u.username, 'Pengguna') AS owner_display_name,
                    n.title, n.kind, n.content, n.items_json, n.color,
                    n.visibility, n.is_pinned, n.created_at, n.updated_at
                FROM notes n
                LEFT JOIN users u ON u.id = n.owner_id
                WHERE n.owner_id = ? OR n.visibility = 'public'
                ORDER BY n.is_pinned DESC, n.updated_at DESC
                "#,
            )
            .bind(&user.id)
            .fetch_all(&state.db)
            .await?
        }
    };

    let mut dtos: Vec<NoteDto> = rows
        .into_iter()
        .filter(|row| {
            if let Some(k) = kind_filter {
                if row.kind != k {
                    return false;
                }
            }
            if let Some(ref q) = search {
                let in_title = row.title.to_lowercase().contains(q);
                let in_content = row.content.to_lowercase().contains(q);
                let in_items = row.items_json.to_lowercase().contains(q);
                if !in_title && !in_content && !in_items {
                    return false;
                }
            }
            true
        })
        .map(|row| row.into_dto(&user))
        .collect();

    // Ensure pinned always appear first, then newest updated
    dtos.sort_by(|a, b| {
        b.is_pinned
            .cmp(&a.is_pinned)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });

    Ok(ApiResponse::ok(dtos))
}

async fn get_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path(note_id): Path<String>,
) -> ApiResult<Json<ApiResponse<NoteDto>>> {
    let row = fetch_note_row(&state, &note_id).await?;
    if row.visibility != "public" && row.owner_id != user.id && !user.is_admin() {
        return Err(AppError::Forbidden("Akses catatan ditolak".to_string()));
    }
    Ok(ApiResponse::ok(row.into_dto(&user)))
}

async fn create_note(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateNoteRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<NoteDto>>)> {
    let title: String = body.title.unwrap_or_default().chars().take(200).collect();
    let kind = validate_kind(body.kind.as_deref().unwrap_or("note"))?;
    let content: String = body.content.unwrap_or_default().chars().take(100_000).collect();
    let items = sanitize_items(body.items.unwrap_or_default());
    let items_json = serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string());
    let color = validate_color(body.color.as_deref().unwrap_or("default"))?;
    let visibility = validate_visibility(body.visibility.as_deref().unwrap_or("private"))?;
    let is_pinned: i64 = if body.is_pinned.unwrap_or(false) { 1 } else { 0 };

    let id = Uuid::now_v7().to_string();
    let now = Utc::now().timestamp_millis();

    sqlx::query(
        r#"
        INSERT INTO notes (
            id, owner_id, title, kind, content, items_json, color, visibility, is_pinned, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&user.id)
    .bind(&title)
    .bind(kind)
    .bind(&content)
    .bind(&items_json)
    .bind(color)
    .bind(visibility)
    .bind(is_pinned)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await?;

    let row = fetch_note_row(&state, &id).await?;
    Ok(ApiResponse::created(row.into_dto(&user)))
}

async fn update_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path(note_id): Path<String>,
    Json(body): Json<UpdateNoteRequest>,
) -> ApiResult<Json<ApiResponse<NoteDto>>> {
    let existing = fetch_note_row(&state, &note_id).await?;
    let is_owner = existing.owner_id == user.id;
    let can_edit = is_owner || user.is_admin() || existing.visibility == "public";
    if !can_edit {
        return Err(AppError::Forbidden("Tidak ada izin mengubah catatan ini".to_string()));
    }

    // Only owner or admin may change visibility between private/public
    let next_visibility = match body.visibility.as_deref() {
        Some(v) => {
            let valid = validate_visibility(v)?;
            if valid != existing.visibility && !is_owner && !user.is_admin() {
                return Err(AppError::Forbidden(
                    "Hanya pembuat catatan yang dapat mengubah visibilitas".to_string(),
                ));
            }
            valid.to_string()
        }
        None => existing.visibility.clone(),
    };

    let next_title: String = match body.title {
        Some(t) => t.chars().take(200).collect(),
        None => existing.title.clone(),
    };
    let next_kind = match body.kind.as_deref() {
        Some(k) => validate_kind(k)?.to_string(),
        None => existing.kind.clone(),
    };
    let next_content: String = match body.content {
        Some(c) => c.chars().take(100_000).collect(),
        None => existing.content.clone(),
    };
    let next_items_json = match body.items {
        Some(items) => {
            let clean = sanitize_items(items);
            serde_json::to_string(&clean).unwrap_or_else(|_| "[]".to_string())
        }
        None => existing.items_json.clone(),
    };
    let next_color = match body.color.as_deref() {
        Some(c) => validate_color(c)?.to_string(),
        None => existing.color.clone(),
    };
    let next_pinned: i64 = match body.is_pinned {
        Some(p) => {
            if p {
                1
            } else {
                0
            }
        }
        None => existing.is_pinned,
    };

    let now = Utc::now().timestamp_millis();

    sqlx::query(
        r#"
        UPDATE notes
        SET title = ?, kind = ?, content = ?, items_json = ?, color = ?, visibility = ?, is_pinned = ?, updated_at = ?
        WHERE id = ?
        "#,
    )
    .bind(&next_title)
    .bind(&next_kind)
    .bind(&next_content)
    .bind(&next_items_json)
    .bind(&next_color)
    .bind(&next_visibility)
    .bind(next_pinned)
    .bind(now)
    .bind(&note_id)
    .execute(&state.db)
    .await?;

    let updated = fetch_note_row(&state, &note_id).await?;
    Ok(ApiResponse::ok(updated.into_dto(&user)))
}

async fn delete_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path(note_id): Path<String>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let existing = fetch_note_row(&state, &note_id).await?;
    if existing.owner_id != user.id && !user.is_admin() {
        return Err(AppError::Forbidden(
            "Hanya pembuat catatan atau admin yang dapat menghapus".to_string(),
        ));
    }

    sqlx::query("DELETE FROM notes WHERE id = ?")
        .bind(&note_id)
        .execute(&state.db)
        .await?;

    Ok(ApiResponse::ok_message(
        serde_json::json!({ "id": note_id }),
        "Catatan dihapus",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_pool;

    #[tokio::test]
    async fn notes_migration_is_idempotent_and_supports_crud() {
        let dir = std::env::temp_dir().join(format!("fanvault_notes_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.db");
        let url = format!("sqlite://{}", db_path.display());

        // First init runs all migrations including 0005_notes.sql
        let pool1 = init_pool(&url).await.expect("first migration run");
        // Second init must not duplicate-run or fail
        let pool2 = init_pool(&url).await.expect("second migration run");

        let now = Utc::now().timestamp_millis();
        sqlx::query(
            "INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        )
        .bind("u1")
        .bind("ibu")
        .bind("Ibu")
        .bind("hash")
        .bind("user")
        .bind(now)
        .bind(now)
        .execute(&pool2)
        .await
        .unwrap();

        let items_json = serde_json::to_string(&vec![ChecklistItem {
            id: "i1".to_string(),
            text: "Beli telur".to_string(),
            done: false,
        }])
        .unwrap();

        sqlx::query(
            "INSERT INTO notes (id, owner_id, title, kind, content, items_json, color, visibility, is_pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind("n1")
        .bind("u1")
        .bind("Belanja Mingguan")
        .bind("checklist")
        .bind("")
        .bind(&items_json)
        .bind("amber")
        .bind("public")
        .bind(1)
        .bind(now)
        .bind(now)
        .execute(&pool2)
        .await
        .unwrap();

        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM notes WHERE id = 'n1'")
            .fetch_one(&pool2)
            .await
            .unwrap();
        assert_eq!(count.0, 1);

        drop(pool1);
        drop(pool2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
