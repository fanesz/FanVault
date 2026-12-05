use crate::auth::extractor::{AdminUser, AuthUser};
use crate::auth::password::hash_password;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, patch};
use axum::{Json, Router};
use chrono::Utc;
use rand::Rng;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct InternalUserItem {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AdminUserItem {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
    pub is_active: i64,
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserPayload {
    pub username: String,
    pub display_name: String,
    pub password: Option<String>,
    pub role: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CreateUserResult {
    pub user: AdminUserItem,
    pub generated_password: String,
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordPayload {
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ResetPasswordResult {
    pub id: String,
    pub generated_password: String,
}

pub fn user_router() -> Router<AppState> {
    Router::new().route("/", get(list_internal_users))
}

pub fn admin_router() -> Router<AppState> {
    Router::new()
        .route("/users", get(list_admin_users).post(create_user))
        .route("/users/{id}/password", patch(reset_user_password))
        .route("/users/{id}", delete(delete_user))
}

fn generate_friendly_password() -> String {
    // Exclude ambiguous chars (0, O, 1, l, I) so parents can type easily
    const CHARS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut rng = rand::thread_rng();
    (0..8)
        .map(|_| {
            let idx = rng.gen_range(0..CHARS.len());
            CHARS[idx] as char
        })
        .collect()
}

async fn list_internal_users(
    State(state): State<AppState>,
    _auth_user: AuthUser,
) -> ApiResult<Json<ApiResponse<Vec<InternalUserItem>>>> {
    let users: Vec<InternalUserItem> = sqlx::query_as(
        "SELECT id, username, display_name, role FROM users WHERE is_active = 1 ORDER BY display_name ASC",
    )
    .fetch_all(&state.db)
    .await?;

    Ok(ApiResponse::ok(users))
}

async fn list_admin_users(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> ApiResult<Json<ApiResponse<Vec<AdminUserItem>>>> {
    let users: Vec<AdminUserItem> = sqlx::query_as(
        "SELECT id, username, display_name, role, is_active, created_at FROM users ORDER BY created_at DESC",
    )
    .fetch_all(&state.db)
    .await?;

    Ok(ApiResponse::ok(users))
}

async fn create_user(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(payload): Json<CreateUserPayload>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CreateUserResult>>)> {
    let username = payload.username.trim().to_lowercase();
    let display_name = payload.display_name.trim().to_string();

    if username.len() < 3 || username.contains(char::is_whitespace) {
        return Err(AppError::BadRequest(
            "Username minimal 3 karakter tanpa spasi".to_string(),
        ));
    }
    if display_name.is_empty() {
        return Err(AppError::BadRequest("Nama wajib diisi".to_string()));
    }

    let role = match payload.role.as_deref() {
        Some("admin") => "admin",
        Some("user") | None => "user",
        _ => return Err(AppError::BadRequest("Role tidak valid".to_string())),
    };

    let existing: Option<(String,)> =
        sqlx::query_as("SELECT id FROM users WHERE username = ?")
            .bind(&username)
            .fetch_optional(&state.db)
            .await?;

    if existing.is_some() {
        return Err(AppError::Conflict("Username sudah digunakan".to_string()));
    }

    let raw_password = payload
        .password
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(generate_friendly_password);

    if raw_password.len() < 4 {
        return Err(AppError::BadRequest(
            "Kata sandi minimal 4 karakter".to_string(),
        ));
    }

    let password_hash = hash_password(&raw_password)?;
    let id = Uuid::now_v7().to_string();
    let now = Utc::now().timestamp_millis();

    sqlx::query(
        "INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
    )
    .bind(&id)
    .bind(&username)
    .bind(&display_name)
    .bind(&password_hash)
    .bind(role)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await?;

    Ok(ApiResponse::created(CreateUserResult {
        user: AdminUserItem {
            id,
            username,
            display_name,
            role: role.to_string(),
            is_active: 1,
            created_at: now,
        },
        generated_password: raw_password,
    }))
}

async fn reset_user_password(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(user_id): Path<String>,
    Json(payload): Json<ResetPasswordPayload>,
) -> ApiResult<Json<ApiResponse<ResetPasswordResult>>> {
    let existing: Option<(String,)> = sqlx::query_as("SELECT id FROM users WHERE id = ?")
        .bind(&user_id)
        .fetch_optional(&state.db)
        .await?;

    if existing.is_none() {
        return Err(AppError::NotFound("Pengguna tidak ditemukan".to_string()));
    }

    let raw_password = payload
        .password
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(generate_friendly_password);

    if raw_password.len() < 4 {
        return Err(AppError::BadRequest(
            "Kata sandi minimal 4 karakter".to_string(),
        ));
    }

    let password_hash = hash_password(&raw_password)?;
    let now = Utc::now().timestamp_millis();

    sqlx::query("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
        .bind(&password_hash)
        .bind(now)
        .bind(&user_id)
        .execute(&state.db)
        .await?;

    Ok(ApiResponse::ok(ResetPasswordResult {
        id: user_id,
        generated_password: raw_password,
    }))
}

async fn delete_user(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(user_id): Path<String>,
) -> ApiResult<Json<ApiResponse<()>>> {
    if admin.id == user_id {
        return Err(AppError::BadRequest(
            "Tidak dapat menghapus akun sendiri".to_string(),
        ));
    }

    let target: Option<(String,)> = sqlx::query_as("SELECT role FROM users WHERE id = ?")
        .bind(&user_id)
        .fetch_optional(&state.db)
        .await?;

    let Some((role,)) = target else {
        return Err(AppError::NotFound("Pengguna tidak ditemukan".to_string()));
    };

    if role == "admin" {
        let admin_count: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM users WHERE role = 'admin'")
                .fetch_one(&state.db)
                .await?;
        if admin_count.0 <= 1 {
            return Err(AppError::BadRequest(
                "Minimal harus ada satu admin".to_string(),
            ));
        }
    }

    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(&user_id)
        .execute(&state.db)
        .await?;

    Ok(ApiResponse::ok_message((), "Pengguna dihapus"))
}
