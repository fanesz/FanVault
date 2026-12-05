use crate::auth::jwt::verify_access_token;
use crate::error::AppError;
use crate::state::AppState;
use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub id: String,
    pub username: String,
    pub role: String,
}

impl AuthUser {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
}

async fn validate_token(state: &AppState, token: &str) -> Result<AuthUser, AppError> {
    let claims = verify_access_token(token, &state.config.jwt_secret)
        .map_err(|_| AppError::Unauthorized("Sesi berakhir, silakan masuk kembali".to_string()))?;

    let row: Option<(String, String, String, i64)> = sqlx::query_as(
        "SELECT id, username, role, is_active FROM users WHERE id = ?",
    )
    .bind(&claims.sub)
    .fetch_optional(&state.db)
    .await?;

    let Some((id, username, role, is_active)) = row else {
        return Err(AppError::Unauthorized("Akun tidak ditemukan".to_string()));
    };

    if is_active == 0 {
        return Err(AppError::Unauthorized("Akun dinonaktifkan".to_string()));
    }

    Ok(AuthUser { id, username, role })
}

fn extract_bearer(parts: &Parts) -> Option<&str> {
    let header_val = parts.headers.get(AUTHORIZATION)?.to_str().ok()?;
    header_val.strip_prefix("Bearer ").map(str::trim)
}

fn extract_query_token(parts: &Parts) -> Option<String> {
    let query = parts.uri.query()?;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == "token" && !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let token = extract_bearer(parts)
            .ok_or_else(|| AppError::Unauthorized("Silakan masuk terlebih dahulu".to_string()))?;
        validate_token(state, token).await
    }
}

#[derive(Debug, Clone)]
pub struct AdminUser(pub AuthUser);

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let user = AuthUser::from_request_parts(parts, state).await?;
        if !user.is_admin() {
            return Err(AppError::Forbidden("Khusus admin".to_string()));
        }
        Ok(AdminUser(user))
    }
}

/// Extractor for media endpoints (`<img>`, `<video>`, browser download) that accepts
/// either `Authorization: Bearer <token>` or `?token=<access_token>`.
#[derive(Debug, Clone)]
pub struct AuthMediaUser(pub AuthUser);

impl FromRequestParts<AppState> for AuthMediaUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        if let Some(token) = extract_bearer(parts) {
            return Ok(AuthMediaUser(validate_token(state, token).await?));
        }
        if let Some(token) = extract_query_token(parts) {
            return Ok(AuthMediaUser(validate_token(state, &token).await?));
        }
        Err(AppError::Unauthorized("Token diperlukan".to_string()))
    }
}
