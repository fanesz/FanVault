use crate::auth::extractor::AuthUser;
use crate::auth::jwt::{generate_refresh_token, hash_refresh_token, sign_access_token};
use crate::auth::password::verify_password;
use crate::error::{ApiResponse, ApiResult, AppError};
use crate::state::AppState;
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct UserPublic {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginPayload {
    pub username: String,
    pub password: String,
    pub device_label: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct LoginResult {
    pub user: UserPublic,
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
pub struct RefreshPayload {
    pub refresh_token: String,
}

#[derive(Debug, Serialize)]
pub struct RefreshResult {
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
pub struct LogoutPayload {
    pub refresh_token: Option<String>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/login", post(login))
        .route("/refresh", post(refresh))
        .route("/logout", post(logout))
        .route("/me", get(me))
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: String,
    username: String,
    display_name: String,
    password_hash: String,
    role: String,
    is_active: i64,
}

async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginPayload>,
) -> ApiResult<Json<ApiResponse<LoginResult>>> {
    let username = payload.username.trim();
    if username.is_empty() || payload.password.is_empty() {
        return Err(AppError::BadRequest(
            "Username dan kata sandi wajib diisi".to_string(),
        ));
    }

    let user: Option<UserRow> = sqlx::query_as(
        "SELECT id, username, display_name, password_hash, role, is_active FROM users WHERE username = ?",
    )
    .bind(username)
    .fetch_optional(&state.db)
    .await?;

    let Some(user) = user else {
        return Err(AppError::Unauthorized(
            "Username atau kata sandi salah".to_string(),
        ));
    };

    if user.is_active == 0 {
        return Err(AppError::Forbidden("Akun dinonaktifkan".to_string()));
    }

    if !verify_password(&payload.password, &user.password_hash) {
        return Err(AppError::Unauthorized(
            "Username atau kata sandi salah".to_string(),
        ));
    }

    let access_token = sign_access_token(
        &user.id,
        &user.username,
        &user.role,
        &state.config.jwt_secret,
    )?;

    let refresh_token = generate_refresh_token();
    let token_hash = hash_refresh_token(&refresh_token);
    let now = Utc::now();
    let expires_at = (now + Duration::days(30)).timestamp_millis();

    sqlx::query(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&user.id)
    .bind(&token_hash)
    .bind(payload.device_label)
    .bind(expires_at)
    .bind(now.timestamp_millis())
    .execute(&state.db)
    .await?;

    Ok(ApiResponse::ok(LoginResult {
        user: UserPublic {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
            role: user.role,
        },
        access_token,
        refresh_token,
    }))
}

async fn refresh(
    State(state): State<AppState>,
    Json(payload): Json<RefreshPayload>,
) -> ApiResult<Json<ApiResponse<RefreshResult>>> {
    let token_hash = hash_refresh_token(payload.refresh_token.trim());
    let now_ms = Utc::now().timestamp_millis();

    let row: Option<(String, String, i64, Option<String>)> = sqlx::query_as(
        "SELECT id, user_id, expires_at, device_label FROM refresh_tokens WHERE token_hash = ?",
    )
    .bind(&token_hash)
    .fetch_optional(&state.db)
    .await?;

    let Some((token_id, user_id, expires_at, device_label)) = row else {
        return Err(AppError::Unauthorized("Sesi tidak valid".to_string()));
    };

    // Delete old refresh token immediately (rotation)
    sqlx::query("DELETE FROM refresh_tokens WHERE id = ?")
        .bind(&token_id)
        .execute(&state.db)
        .await?;

    if expires_at < now_ms {
        return Err(AppError::Unauthorized("Sesi telah kedaluwarsa".to_string()));
    }

    let user: Option<UserRow> = sqlx::query_as(
        "SELECT id, username, display_name, password_hash, role, is_active FROM users WHERE id = ?",
    )
    .bind(&user_id)
    .fetch_optional(&state.db)
    .await?;

    let Some(user) = user else {
        return Err(AppError::Unauthorized("Akun tidak ditemukan".to_string()));
    };

    if user.is_active == 0 {
        return Err(AppError::Forbidden("Akun dinonaktifkan".to_string()));
    }

    let access_token = sign_access_token(
        &user.id,
        &user.username,
        &user.role,
        &state.config.jwt_secret,
    )?;
    let next_refresh = generate_refresh_token();
    let next_hash = hash_refresh_token(&next_refresh);
    let next_exp = (Utc::now() + Duration::days(30)).timestamp_millis();

    sqlx::query(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&user.id)
    .bind(&next_hash)
    .bind(device_label)
    .bind(next_exp)
    .bind(now_ms)
    .execute(&state.db)
    .await?;

    Ok(ApiResponse::ok(RefreshResult {
        access_token,
        refresh_token: next_refresh,
    }))
}

async fn logout(
    State(state): State<AppState>,
    Json(payload): Json<LogoutPayload>,
) -> ApiResult<Json<ApiResponse<()>>> {
    if let Some(rt) = payload.refresh_token {
        let token_hash = hash_refresh_token(rt.trim());
        sqlx::query("DELETE FROM refresh_tokens WHERE token_hash = ?")
            .bind(token_hash)
            .execute(&state.db)
            .await?;
    }
    Ok(ApiResponse::ok_message((), "Berhasil keluar"))
}

async fn me(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> ApiResult<Json<ApiResponse<UserPublic>>> {
    let user: UserPublic = sqlx::query_as(
        "SELECT id, username, display_name, role FROM users WHERE id = ?",
    )
    .bind(&auth_user.id)
    .fetch_one(&state.db)
    .await?;

    Ok(ApiResponse::ok(user))
}
