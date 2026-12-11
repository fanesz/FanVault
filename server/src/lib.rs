pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod files;
pub mod folders;
pub mod mdns;
pub mod media;
pub mod notes;
pub mod state;
pub mod trash;
pub mod users;

use crate::error::ApiResponse;
use crate::state::AppState;
use axum::extract::State;
use axum::http::Method;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

#[derive(Serialize)]
struct HealthInfo {
    server_id: String,
    name: &'static str,
    version: &'static str,
    status: &'static str,
}

async fn health_check(State(state): State<AppState>) -> Json<ApiResponse<HealthInfo>> {
    ApiResponse::ok(HealthInfo {
        server_id: state.config.server_id.clone(),
        name: "FanVault",
        version: env!("CARGO_PKG_VERSION"),
        status: "ok",
    })
}

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(Any)
        .expose_headers([
            axum::http::HeaderName::from_static("x-fanvault-variant"),
            axum::http::header::ETAG,
        ]);

    let v1 = Router::new()
        .route("/health", get(health_check))
        .nest("/auth", auth::routes::router())
        .nest("/users", users::routes::user_router())
        .nest("/admin/trash", trash::trash_router())
        .route("/admin/duplicates", get(trash::get_admin_duplicates))
        .route("/admin/insights", get(trash::get_admin_insights))
        .nest("/admin", users::routes::admin_router())
        .route("/system/storage", get(trash::get_storage_stats))
        .nest("/folders", folders::routes::router())
        .nest("/files", files::routes::files_router())
        .nest("/uploads", files::routes::uploads_router())
        .nest("/notes", notes::routes::router());

    let mut app = Router::new()
        .nest("/v1", v1)
        .with_state(state.clone())
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    if let Some(ref web_dir) = state.config.static_web_dir {
        if web_dir.exists() {
            let index_file = web_dir.join("index.html");
            let serve = ServeDir::new(web_dir).not_found_service(ServeFile::new(index_file));
            app = app.fallback_service(serve);
        }
    }

    app
}
