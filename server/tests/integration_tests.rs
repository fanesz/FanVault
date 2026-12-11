use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use fanvault_server::auth::seed::seed_admin_if_needed;
use fanvault_server::build_router;
use fanvault_server::config::{ensure_storage_dirs, AppConfig};
use fanvault_server::db::init_pool;
use fanvault_server::media::worker::{process_media_blocking, spawn_media_worker};
use fanvault_server::state::AppState;
use http_body_util::BodyExt;
use image::{GenericImageView, ImageBuffer, Rgba};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use std::sync::Arc;
use tempfile::TempDir;
use tower::ServiceExt;

async fn setup_test_app_with_db() -> (TempDir, axum::Router, SqlitePool) {
    let tmp = tempfile::tempdir().expect("tempdir");
    let storage_dir = tmp.path().join("storage");
    ensure_storage_dirs(&storage_dir).expect("dirs");
    let db_path = storage_dir.join("test.db");

    let config = Arc::new(AppConfig {
        host: "127.0.0.1".to_string(),
        port: 0,
        database_url: format!("sqlite://{}", db_path.display()),
        storage_dir: storage_dir.clone(),
        jwt_secret: "test-secret-fanvault-32-chars-minimum".to_string(),
        admin_username: "admin".to_string(),
        admin_password: "secret-admin-password".to_string(),
        admin_display_name: "Admin".to_string(),
        ffmpeg_bin: "ffmpeg".to_string(),
        enable_mdns: false,
        static_web_dir: None,
        server_id: "test-server-id".to_string(),
    });

    let db = init_pool(&config.database_url).await.expect("db");
    seed_admin_if_needed(&db, &config, false)
        .await
        .expect("seed");
    let media_worker = spawn_media_worker(db.clone(), config.clone());
    let state = AppState {
        db: db.clone(),
        config,
        media_worker,
        transcode_locks: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
    };

    (tmp, build_router(state), db)
}

async fn setup_test_app() -> (TempDir, axum::Router) {
    let (tmp, app, _db) = setup_test_app_with_db().await;
    (tmp, app)
}

async fn json_request(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        builder = builder.header("Authorization", format!("Bearer {t}"));
    }
    let req = match body {
        Some(val) => builder
            .header("Content-Type", "application/json")
            .body(Body::from(val.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json_val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json_val)
}

#[tokio::test]
async fn auth_and_admin_user_lifecycle() {
    let (_tmp, app) = setup_test_app().await;

    // Login as seeded admin
    let (status, login_res) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let admin_token = login_res["data"]["access_token"].as_str().unwrap().to_string();
    let admin_refresh = login_res["data"]["refresh_token"].as_str().unwrap().to_string();

    // Create regular user (Ibu)
    let (status, created) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "ibu", "display_name": "Ibu Rumah", "password": "ibu12345" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let ibu_id = created["data"]["user"]["id"].as_str().unwrap().to_string();

    // Login as Ibu
    let (status, ibu_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "ibu", "password": "ibu12345" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let ibu_token = ibu_login["data"]["access_token"].as_str().unwrap().to_string();

    // Non-admin forbidden on admin routes
    let (status, _) = json_request(&app, Method::GET, "/v1/admin/users", Some(&ibu_token), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Refresh token rotation works
    let (status, ref_res) = json_request(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": admin_refresh })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let new_admin_token = ref_res["data"]["access_token"].as_str().unwrap().to_string();

    // Admin deletes Ibu
    let (status, _) = json_request(
        &app,
        Method::DELETE,
        &format!("/v1/admin/users/{ibu_id}"),
        Some(&new_admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn folder_permissions_matrix_and_inheritance() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"].as_str().unwrap().to_string();

    let (_, u1) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "ayah", "display_name": "Ayah", "password": "ayah1234" })),
    )
    .await;
    let (_, u2) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "ibu", "display_name": "Ibu", "password": "ibu1234" })),
    )
    .await;
    let ibu_id = u2["data"]["user"]["id"].as_str().unwrap().to_string();
    let _ = u1;

    let (_, ayah_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "ayah", "password": "ayah1234" })),
    )
    .await;
    let ayah_token = ayah_login["data"]["access_token"].as_str().unwrap().to_string();

    let (_, ibu_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "ibu", "password": "ibu1234" })),
    )
    .await;
    let ibu_token = ibu_login["data"]["access_token"].as_str().unwrap().to_string();

    // Ayah creates private folder
    let (status, priv_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&ayah_token),
        Some(json!({ "name": "Album Keluarga", "access_mode": "private" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let priv_id = priv_folder["data"]["id"].as_str().unwrap().to_string();

    // Ibu cannot read before invite
    let (status, _) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?parent_id={priv_id}"),
        Some(&ibu_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Ayah creates inherited subfolder
    let (status, child_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&ayah_token),
        Some(json!({ "name": "Hari Pertama", "parent_id": priv_id, "access_mode": "inherit" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let child_id = child_folder["data"]["id"].as_str().unwrap().to_string();

    // Ayah invites Ibu as read-only on parent
    let (status, _) = json_request(
        &app,
        Method::PUT,
        &format!("/v1/folders/{priv_id}/permissions"),
        Some(&ayah_token),
        Some(json!({ "permissions": [{ "user_id": ibu_id, "permission": "read" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Ibu can now read inherited child folder, but cannot create folder inside it
    let (status, child_view) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?parent_id={child_id}"),
        Some(&ibu_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(child_view["data"]["can_upload_here"], json!(false));
}

#[tokio::test]
async fn chunked_upload_and_bulk_zip_download() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"].as_str().unwrap().to_string();

    let payload_bytes = b"FanVault-HD-Payload-Test-1234567890".to_vec();
    let (status, init_res) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&token),
        Some(json!({
            "filename": "dokumen-uji.txt",
            "mime_type": "text/plain",
            "total_size": payload_bytes.len()
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();

    // Upload single chunk 0
    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(payload_bytes.clone()))
        .unwrap();
    let put_resp = app.clone().oneshot(put_req).await.unwrap();
    assert_eq!(put_resp.status(), StatusCode::OK);

    // Complete upload
    let (status, comp_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let file_id = comp_res["data"]["id"].as_str().unwrap().to_string();

    // Download original and verify byte-for-byte
    let dl_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/files/{file_id}/download"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let dl_resp = app.clone().oneshot(dl_req).await.unwrap();
    assert_eq!(dl_resp.status(), StatusCode::OK);
    let downloaded = dl_resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(downloaded.as_ref(), payload_bytes.as_slice());

    // Bulk ZIP download
    let zip_req = Request::builder()
        .method(Method::POST)
        .uri("/v1/files/bulk-download")
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(Body::from(json!({ "file_ids": [file_id] }).to_string()))
        .unwrap();
    let zip_resp = app.clone().oneshot(zip_req).await.unwrap();
    assert_eq!(zip_resp.status(), StatusCode::OK);
    let zip_bytes = zip_resp.into_body().collect().await.unwrap().to_bytes();
    assert!(zip_bytes.starts_with(b"PK"));
}

#[test]
fn simd_image_pipeline_generates_webp_and_thumbhash() {
    let tmp = tempfile::tempdir().unwrap();
    let src_path = tmp.path().join("photo.png");
    let thumb_out = tmp.path().join("thumb.webp");
    let micro_out = tmp.path().join("micro.webp");
    let preview_out = tmp.path().join("preview.webp");

    let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(2400, 1800, |x, y| {
        Rgba([(x % 255) as u8, (y % 255) as u8, 140, 255])
    });
    img.save(&src_path).unwrap();

    let meta = process_media_blocking(
        &src_path,
        &thumb_out,
        &micro_out,
        &preview_out,
        "image",
        "image/png",
        "ffmpeg",
    )
    .unwrap()
    .expect("processed");

    assert_eq!(meta.width, 2400);
    assert_eq!(meta.height, 1800);
    assert!(!meta.thumbhash.is_empty());
    assert!(thumb_out.exists());
    assert!(micro_out.exists());
    assert!(preview_out.exists());

    let thumb_dim = image::image_dimensions(&thumb_out).unwrap();
    let micro_dim = image::image_dimensions(&micro_out).unwrap();
    let prev_dim = image::image_dimensions(&preview_out).unwrap();
    assert!(thumb_dim.0 <= 600 && thumb_dim.1 <= 600 && thumb_dim.0 > 400);
    assert!(micro_dim.0 <= 160 && micro_dim.1 <= 160);
    assert!(prev_dim.0 <= 1600 && prev_dim.1 <= 1600);
}

async fn get_bytes(
    app: &axum::Router,
    uri: &str,
    token: &str,
) -> (StatusCode, Option<String>, Vec<u8>) {
    let req = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let ctype = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    (status, ctype, bytes.to_vec())
}

#[tokio::test]
async fn micro_thumb_size_sm_serving_and_lazy_generation() {
    let (tmp, app, db) = setup_test_app_with_db().await;
    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"].as_str().unwrap().to_string();

    let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(1200, 900, |x, y| {
        Rgba([(x % 255) as u8, (y % 255) as u8, 90, 255])
    });
    let mut png_bytes = Vec::new();
    img.write_to(
        &mut std::io::Cursor::new(&mut png_bytes),
        image::ImageFormat::Png,
    )
    .unwrap();

    let uploaded = upload_test_file(&app, &token, "micro.png", None, "private", png_bytes).await;
    let file_id = uploaded["id"].as_str().unwrap().to_string();

    // Wait for background media worker to finish thumbnails
    let mut ready = false;
    for _ in 0..100 {
        let (status,): (String,) = sqlx::query_as("SELECT thumb_status FROM files WHERE id = ?")
            .bind(&file_id)
            .fetch_one(&db)
            .await
            .unwrap();
        if status == "ready" {
            ready = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert!(ready, "thumbnail should become ready");

    let micro_file = tmp
        .path()
        .join("storage")
        .join("thumbs")
        .join("sm")
        .join(format!(
            "{}/{}/{file_id}.webp",
            &file_id.replace('-', "")[0..2],
            &file_id.replace('-', "")[2..4]
        ));
    assert!(micro_file.exists(), "worker should write micro-thumb");

    let uri = format!("/v1/files/{file_id}/thumb?size=sm");
    let (status, ctype, bytes) = get_bytes(&app, &uri, &token).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ctype.as_deref(), Some("image/webp"));
    let dim = image::load_from_memory(&bytes).unwrap().dimensions();
    assert!(dim.0 <= 160 && dim.1 <= 160, "got {dim:?}");

    // Default thumb is sharp 600px class
    let (status, _, bytes600) =
        get_bytes(&app, &format!("/v1/files/{file_id}/thumb"), &token).await;
    assert_eq!(status, StatusCode::OK);
    let dim600 = image::load_from_memory(&bytes600).unwrap().dimensions();
    assert!(dim600.0 > 400 && dim600.0 <= 600, "got {dim600:?}");

    // Delete micro-thumb -> lazily regenerated from 600px thumb
    std::fs::remove_file(&micro_file).unwrap();
    assert!(!micro_file.exists());
    let (status, ctype, bytes) = get_bytes(&app, &uri, &token).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ctype.as_deref(), Some("image/webp"));
    let dim = image::load_from_memory(&bytes).unwrap().dimensions();
    assert!(dim.0 <= 160 && dim.1 <= 160, "got {dim:?}");
    assert!(micro_file.exists(), "micro-thumb should be lazily regenerated");
}

#[tokio::test]
async fn chunked_upload_custom_mobile_chunk_size() {
    let (_tmp, app) = setup_test_app().await;
    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"].as_str().unwrap().to_string();

    let mb = 1024 * 1024_i64;
    let total_size = 40 * mb;
    let cases: Vec<(Option<i64>, i64)> = vec![
        (None, 16 * mb),
        (Some(4 * mb), 4 * mb),
        (Some(mb), 2 * mb),
        (Some(64 * mb), 16 * mb),
        (Some(-5), 2 * mb),
    ];
    for (requested, expected) in cases {
        let mut body = json!({
            "filename": "video.mp4",
            "mime_type": "video/mp4",
            "total_size": total_size
        });
        if let Some(c) = requested {
            body["chunkSize"] = json!(c);
        }
        let (status, res) =
            json_request(&app, Method::POST, "/v1/uploads/init", Some(&token), Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{res}");
        assert_eq!(res["data"]["chunk_size"].as_i64(), Some(expected), "requested {requested:?}");
        let expected_chunks = (total_size + expected - 1) / expected;
        assert_eq!(res["data"]["total_chunks"].as_i64(), Some(expected_chunks));
    }
}

#[tokio::test]
async fn parallel_chunked_upload_and_public_visibility_workflow() {
    let (_tmp, app) = setup_test_app().await;

    // Login as admin and create two regular users
    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"].as_str().unwrap().to_string();

    json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "adik", "display_name": "Adik", "password": "adik1234" })),
    )
    .await;
    json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "kakak", "display_name": "Kakak", "password": "kakak1234" })),
    )
    .await;

    let (_, adik_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "adik", "password": "adik1234" })),
    )
    .await;
    let adik_token = adik_login["data"]["access_token"].as_str().unwrap().to_string();

    let (_, kakak_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "kakak", "password": "kakak1234" })),
    )
    .await;
    let kakak_token = kakak_login["data"]["access_token"].as_str().unwrap().to_string();

    // 33 MB payload -> 3 chunks uploaded concurrently in parallel
    let total_size = 33 * 1024 * 1024;
    let (status, init_res) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&adik_token),
        Some(json!({
            "filename": "video-keluarga.bin",
            "mime_type": "application/octet-stream",
            "visibility": "public",
            "total_size": total_size
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();
    let chunk_size = init_res["data"]["chunk_size"].as_u64().unwrap() as usize;
    let total_chunks = init_res["data"]["total_chunks"].as_u64().unwrap() as usize;
    assert_eq!(total_chunks, 3);

    let send_chunk = |idx: usize, len: usize| {
        let app_c = app.clone();
        let tok = adik_token.clone();
        let uid = upload_id.clone();
        async move {
            let req = Request::builder()
                .method(Method::PUT)
                .uri(format!("/v1/uploads/{uid}/chunks/{idx}"))
                .header("Authorization", format!("Bearer {tok}"))
                .body(Body::from(vec![b'A'; len]))
                .unwrap();
            let resp = app_c.oneshot(req).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
        }
    };

    let last_len = total_size - (chunk_size * 2);
    tokio::join!(
        send_chunk(0, chunk_size),
        send_chunk(1, chunk_size),
        send_chunk(2, last_len)
    );

    let (status, comp_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&adik_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(comp_res["data"]["visibility"], json!("public"));
    let file_id = comp_res["data"]["id"].as_str().unwrap().to_string();

    // Appears in Kakak's public & all views, not in private
    let (_, pub_view) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=public",
        Some(&kakak_token),
        None,
    )
    .await;
    assert_eq!(pub_view["data"]["files"].as_array().unwrap().len(), 1);

    let (_, priv_view) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=private",
        Some(&kakak_token),
        None,
    )
    .await;
    assert_eq!(priv_view["data"]["files"].as_array().unwrap().len(), 0);

    // Kakak can rename & copy public file
    let (status, renamed) = json_request(
        &app,
        Method::PATCH,
        &format!("/v1/files/{file_id}"),
        Some(&kakak_token),
        Some(json!({ "name": "liburan.bin" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["data"]["name"], json!("liburan.bin"));

    // Create folder, copy file into it, test cycle guard on folder move
    let (_, f1) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&kakak_token),
        Some(json!({ "name": "Folder A", "access_mode": "private" })),
    )
    .await;
    let f1_id = f1["data"]["id"].as_str().unwrap().to_string();

    let (_, f2) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&kakak_token),
        Some(json!({ "name": "Sub B", "parent_id": f1_id, "access_mode": "inherit" })),
    )
    .await;
    let f2_id = f2["data"]["id"].as_str().unwrap().to_string();

    // Cycle move f1 -> f2 must fail with 400
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/folders/bulk-move",
        Some(&kakak_token),
        Some(json!({ "folder_ids": [f1_id], "target_parent_id": f2_id })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Copy public file into Folder A
    let (status, copy_res) = json_request(
        &app,
        Method::POST,
        "/v1/files/bulk-copy",
        Some(&kakak_token),
        Some(json!({ "file_ids": [file_id], "target_folder_id": f1_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(copy_res["data"].as_array().unwrap().len(), 1);

    // Soft-delete file -> moves to trash
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/files/bulk-delete",
        Some(&kakak_token),
        Some(json!({ "file_ids": [file_id] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Regular user forbidden from accessing admin trash
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/v1/admin/trash",
        Some(&kakak_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Admin sees item in trash, restores it, then deletes & purges permanently
    let (status, trash_list) = json_request(
        &app,
        Method::GET,
        "/v1/admin/trash",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(trash_list["data"]["files"].as_array().unwrap().len(), 1);

    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/admin/trash/restore",
        Some(&admin_token),
        Some(json!({ "file_ids": [file_id], "folder_ids": [] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, pub_after_restore) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=public",
        Some(&kakak_token),
        None,
    )
    .await;
    assert_eq!(pub_after_restore["data"]["files"].as_array().unwrap().len(), 1);

    // Storage stats works (including real disk capacity)
    let (status, stats) = json_request(
        &app,
        Method::GET,
        "/v1/system/storage",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(stats["data"]["total_files"].as_i64().unwrap() >= 2);
    let disk_total = stats["data"]["disk_total_bytes"].as_u64().unwrap();
    let disk_free = stats["data"]["disk_free_bytes"].as_u64().unwrap();
    let disk_used = stats["data"]["disk_used_bytes"].as_u64().unwrap();
    assert!(disk_total > 0, "disk_total_bytes should reflect host volume");
    assert!(disk_free <= disk_total);
    assert_eq!(disk_used, disk_total.saturating_sub(disk_free));

    // Soft-delete again and purge permanently
    json_request(
        &app,
        Method::DELETE,
        &format!("/v1/files/{file_id}"),
        Some(&admin_token),
        None,
    )
    .await;

    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/admin/trash/purge",
        Some(&admin_token),
        Some(json!({ "file_ids": [file_id], "folder_ids": [] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, trash_after_purge) = json_request(
        &app,
        Method::GET,
        "/v1/admin/trash",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(trash_after_purge["data"]["files"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn storage_disk_capacity_and_async_chunked_sha256() {
    let (_tmp, app, db) = setup_test_app_with_db().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Verify /v1/system/storage reports real disk capacity
    let (status, stats) = json_request(
        &app,
        Method::GET,
        "/v1/system/storage",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let disk_total = stats["data"]["disk_total_bytes"].as_u64().unwrap();
    let disk_free = stats["data"]["disk_free_bytes"].as_u64().unwrap();
    let disk_used = stats["data"]["disk_used_bytes"].as_u64().unwrap();
    assert!(disk_total > 0);
    assert!(disk_free <= disk_total);
    assert_eq!(disk_used, disk_total.saturating_sub(disk_free));

    // Upload a 2 MB payload via chunked upload and verify background SHA-256 completes
    let payload_bytes: Vec<u8> = (0..(2 * 1024 * 1024))
        .map(|i| ((i * 31) % 251) as u8)
        .collect();
    let expected_sha256 = hex::encode(Sha256::digest(&payload_bytes));
    assert_eq!(expected_sha256.len(), 64);

    let (status, init_res) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&token),
        Some(json!({
            "filename": "async-hash-test.bin",
            "mime_type": "application/octet-stream",
            "total_size": payload_bytes.len()
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(payload_bytes))
        .unwrap();
    let put_resp = app.clone().oneshot(put_req).await.unwrap();
    assert_eq!(put_resp.status(), StatusCode::OK);

    let (status, comp_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let file_id = comp_res["data"]["id"].as_str().unwrap().to_string();

    // Poll SQLite briefly for the background SHA-256 task to persist the real 64-char hex digest
    let mut observed_sha = String::new();
    for _ in 0..100 {
        let (sha,): (String,) = sqlx::query_as("SELECT sha256 FROM files WHERE id = ?")
            .bind(&file_id)
            .fetch_one(&db)
            .await
            .expect("file row");
        observed_sha = sha;
        if observed_sha != "pending" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }

    assert_eq!(observed_sha.len(), 64);
    assert!(observed_sha.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(observed_sha, expected_sha256);
}

#[tokio::test]
async fn system_storage_reports_disk_space_with_relative_storage_dir() {
    let rel_dir_str = format!("./target/rel-it-storage-{}", uuid::Uuid::now_v7());
    let storage_dir = std::path::PathBuf::from(&rel_dir_str);
    ensure_storage_dirs(&storage_dir).expect("dirs");
    let db_path = storage_dir.join("test.db");

    let config = Arc::new(AppConfig {
        host: "127.0.0.1".to_string(),
        port: 0,
        database_url: format!("sqlite://{}", db_path.display()),
        storage_dir: storage_dir.clone(),
        jwt_secret: "test-secret-fanvault-32-chars-minimum".to_string(),
        admin_username: "admin".to_string(),
        admin_password: "secret-admin-password".to_string(),
        admin_display_name: "Admin".to_string(),
        ffmpeg_bin: "ffmpeg".to_string(),
        enable_mdns: false,
        static_web_dir: None,
        server_id: "test-server-id-rel".to_string(),
    });

    let db = init_pool(&config.database_url).await.expect("db");
    seed_admin_if_needed(&db, &config, false)
        .await
        .expect("seed");
    let media_worker = spawn_media_worker(db.clone(), config.clone());
    let state = AppState {
        db: db.clone(),
        config,
        media_worker,
        transcode_locks: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
    };
    let app = build_router(state);

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    let (status, stats) = json_request(
        &app,
        Method::GET,
        "/v1/system/storage",
        Some(&token),
        None,
    )
    .await;

    db.close().await;
    let _ = std::fs::remove_dir_all(&storage_dir);

    assert_eq!(status, StatusCode::OK);
    let disk_total = stats["data"]["disk_total_bytes"].as_u64().unwrap();
    let disk_free = stats["data"]["disk_free_bytes"].as_u64().unwrap();
    let disk_used = stats["data"]["disk_used_bytes"].as_u64().unwrap();
    assert!(
        disk_total > 0,
        "disk_total_bytes must be > 0 for relative STORAGE_DIR ({rel_dir_str})"
    );
    assert!(disk_free <= disk_total);
    assert_eq!(disk_used, disk_total.saturating_sub(disk_free));
}

#[tokio::test]
async fn file_last_seen_at_tracking() {
    let (_tmp, app) = setup_test_app().await;

    // Login as seeded admin
    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Create a second user to verify read-access authorization on POST /v1/files/{id}/seen
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "tamu", "display_name": "Tamu", "password": "tamu1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, tamu_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "tamu", "password": "tamu1234" })),
    )
    .await;
    let tamu_token = tamu_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Upload a private file as admin via chunked upload
    let payload_bytes = b"FanVault-LastSeen-Test-Payload".to_vec();
    let (status, init_res) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&admin_token),
        Some(json!({
            "filename": "foto-baru.txt",
            "mime_type": "text/plain",
            "visibility": "private",
            "total_size": payload_bytes.len()
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {admin_token}"))
        .body(Body::from(payload_bytes))
        .unwrap();
    let put_resp = app.clone().oneshot(put_req).await.unwrap();
    assert_eq!(put_resp.status(), StatusCode::OK);

    let (status, comp_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let file_id = comp_res["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(comp_res["data"]["last_seen_at"], Value::Null);

    // Verify GET /v1/folders initially reports last_seen_at: null
    let (status, list_before) = json_request(
        &app,
        Method::GET,
        "/v1/folders",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let files_before = list_before["data"]["files"].as_array().unwrap();
    let file_before = files_before
        .iter()
        .find(|f| f["id"].as_str() == Some(file_id.as_str()))
        .expect("uploaded file should appear in GET /v1/folders");
    assert_eq!(file_before["last_seen_at"], Value::Null);

    // Unauthorized user cannot mark admin's private file as seen
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/v1/files/{file_id}/seen"),
        Some(&tamu_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Authorized owner marks file as seen
    let (status, seen_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/files/{file_id}/seen"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let seen_at = seen_res["data"]["last_seen_at"]
        .as_i64()
        .expect("last_seen_at should be an integer");
    assert!(seen_at > 0);

    // Subsequent GET /v1/folders returns that last_seen_at on the file
    let (status, list_after) = json_request(
        &app,
        Method::GET,
        "/v1/folders",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let files_after = list_after["data"]["files"].as_array().unwrap();
    let file_after = files_after
        .iter()
        .find(|f| f["id"].as_str() == Some(file_id.as_str()))
        .expect("uploaded file should appear in GET /v1/folders");
    assert_eq!(file_after["last_seen_at"], json!(seen_at));
}

async fn upload_test_file(
    app: &axum::Router,
    token: &str,
    filename: &str,
    folder_id: Option<&str>,
    visibility: &str,
    bytes: Vec<u8>,
) -> Value {
    let mut init_body = json!({
        "filename": filename,
        "mime_type": "application/octet-stream",
        "visibility": visibility,
        "total_size": bytes.len()
    });
    if let Some(fid) = folder_id {
        init_body["folder_id"] = json!(fid);
    }
    let (status, init_res) = json_request(
        app,
        Method::POST,
        "/v1/uploads/init",
        Some(token),
        Some(init_body),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "upload init failed: {init_res}");
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(bytes))
        .unwrap();
    let put_resp = app.clone().oneshot(put_req).await.unwrap();
    assert_eq!(put_resp.status(), StatusCode::OK);

    let (status, comp_res) = json_request(
        app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "upload complete failed: {comp_res}");
    comp_res["data"].clone()
}

#[tokio::test]
async fn owner_name_and_uploaded_by_filter() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();
    let admin_id = admin_login["data"]["user"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (status, ibu_created) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "ibu", "display_name": "Ibu Keluarga", "password": "ibu12345" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let ibu_id = ibu_created["data"]["user"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, ibu_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "ibu", "password": "ibu12345" })),
    )
    .await;
    let ibu_token = ibu_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Public root uploads by Admin and Ibu
    let admin_file = upload_test_file(
        &app,
        &admin_token,
        "laporan-admin.bin",
        None,
        "public",
        b"admin-public-content".to_vec(),
    )
    .await;
    assert_eq!(admin_file["owner_name"], json!("Admin"));

    let ibu_file = upload_test_file(
        &app,
        &ibu_token,
        "laporan-ibu.bin",
        None,
        "public",
        b"ibu-public-content".to_vec(),
    )
    .await;
    assert_eq!(ibu_file["owner_name"], json!("Ibu Keluarga"));

    // Public writable folder containing files from both users
    let (status, folder_res) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&admin_token),
        Some(json!({ "name": "Album Bersama", "access_mode": "public_write" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let folder_id = folder_res["data"]["id"].as_str().unwrap().to_string();

    upload_test_file(
        &app,
        &admin_token,
        "folder-admin.bin",
        Some(&folder_id),
        "public",
        b"admin-in-folder".to_vec(),
    )
    .await;
    upload_test_file(
        &app,
        &ibu_token,
        "folder-ibu.bin",
        Some(&folder_id),
        "public",
        b"ibu-in-folder".to_vec(),
    )
    .await;

    // Filter public root scope by Ibu
    let (status, pub_ibu) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?scope=public&uploaded_by={ibu_id}"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let pub_ibu_files = pub_ibu["data"]["files"].as_array().unwrap();
    assert_eq!(pub_ibu_files.len(), 1);
    assert_eq!(pub_ibu_files[0]["name"], json!("laporan-ibu.bin"));
    assert_eq!(pub_ibu_files[0]["owner_name"], json!("Ibu Keluarga"));

    // Filter public root scope by Admin
    let (status, pub_admin) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?scope=public&uploaded_by={admin_id}"),
        Some(&ibu_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let pub_admin_files = pub_admin["data"]["files"].as_array().unwrap();
    assert_eq!(pub_admin_files.len(), 1);
    assert_eq!(pub_admin_files[0]["name"], json!("laporan-admin.bin"));
    assert_eq!(pub_admin_files[0]["owner_name"], json!("Admin"));

    // Filter inside folder by Ibu
    let (status, folder_ibu) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?parent_id={folder_id}&uploaded_by={ibu_id}"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let folder_ibu_files = folder_ibu["data"]["files"].as_array().unwrap();
    assert_eq!(folder_ibu_files.len(), 1);
    assert_eq!(folder_ibu_files[0]["name"], json!("folder-ibu.bin"));
    assert_eq!(folder_ibu_files[0]["owner_name"], json!("Ibu Keluarga"));

    // Filter search mode by Ibu
    let (status, search_ibu) = json_request(
        &app,
        Method::GET,
        &format!("/v1/folders?q=laporan&uploaded_by={ibu_id}"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let search_ibu_files = search_ibu["data"]["files"].as_array().unwrap();
    assert_eq!(search_ibu_files.len(), 1);
    assert_eq!(search_ibu_files[0]["name"], json!("laporan-ibu.bin"));
}

#[tokio::test]
async fn admin_duplicates_detection_and_access_control() {
    let (_tmp, app, db) = setup_test_app_with_db().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "member", "display_name": "Anggota", "password": "member123" })),
    )
    .await;

    let (_, member_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "member", "password": "member123" })),
    )
    .await;
    let member_token = member_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Non-admin must receive 403 Forbidden
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/v1/admin/duplicates",
        Some(&member_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, folder_res) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&admin_token),
        Some(json!({ "name": "Arsip Foto", "access_mode": "public_write" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let folder_id = folder_res["data"]["id"].as_str().unwrap().to_string();

    // Group A: 2 copies of 1500 bytes => wasted = 1500
    let payload_a = vec![b'X'; 1500];
    let dup_a1 = upload_test_file(
        &app,
        &admin_token,
        "dup-a-first.bin",
        None,
        "public",
        payload_a.clone(),
    )
    .await;
    tokio::time::sleep(std::time::Duration::from_millis(15)).await;
    let dup_a2 = upload_test_file(
        &app,
        &member_token,
        "dup-a-second.bin",
        Some(&folder_id),
        "public",
        payload_a,
    )
    .await;

    // Group B: 3 copies of 400 bytes => wasted = 800
    let payload_b = vec![b'Y'; 400];
    upload_test_file(
        &app,
        &admin_token,
        "dup-b-1.bin",
        None,
        "public",
        payload_b.clone(),
    )
    .await;
    upload_test_file(
        &app,
        &admin_token,
        "dup-b-2.bin",
        None,
        "public",
        payload_b.clone(),
    )
    .await;
    upload_test_file(
        &app,
        &member_token,
        "dup-b-3.bin",
        None,
        "public",
        payload_b,
    )
    .await;

    // Unique file (should not appear in duplicates)
    upload_test_file(
        &app,
        &admin_token,
        "unique.bin",
        None,
        "public",
        vec![b'Z'; 900],
    )
    .await;

    // Wait for background SHA-256 hashing to finish for all 6 files
    for _ in 0..100 {
        let (pending_count,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM files WHERE deleted_at IS NULL AND (sha256 = '' OR sha256 = 'pending')",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        if pending_count == 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }

    let (status, dup_res) = json_request(
        &app,
        Method::GET,
        "/v1/admin/duplicates",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let data = &dup_res["data"];
    assert_eq!(data["total_groups"], json!(2));
    assert_eq!(data["total_duplicate_files"], json!(3));
    assert_eq!(data["total_wasted_bytes"], json!(2300));

    let groups = data["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 2);
    // Sorted by wasted_bytes DESC: Group A (1500) before Group B (800)
    assert_eq!(groups[0]["wasted_bytes"], json!(1500));
    assert_eq!(groups[0]["size_bytes"], json!(1500));
    assert_eq!(groups[0]["count"], json!(2));
    let g0_files = groups[0]["files"].as_array().unwrap();
    assert_eq!(g0_files[0]["id"], dup_a1["id"]);
    assert_eq!(g0_files[0]["owner_name"], json!("Admin"));
    assert_eq!(g0_files[0]["folder_name"], Value::Null);
    assert_eq!(g0_files[1]["id"], dup_a2["id"]);
    assert_eq!(g0_files[1]["owner_name"], json!("Anggota"));
    assert_eq!(g0_files[1]["folder_name"], json!("Arsip Foto"));

    assert_eq!(groups[1]["wasted_bytes"], json!(800));
    assert_eq!(groups[1]["count"], json!(3));

    // Soft-delete dup_a2 -> Group A is no longer a duplicate
    let dup_a2_id = dup_a2["id"].as_str().unwrap();
    let (status, _) = json_request(
        &app,
        Method::DELETE,
        &format!("/v1/files/{dup_a2_id}"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, dup_after) = json_request(
        &app,
        Method::GET,
        "/v1/admin/duplicates",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(dup_after["data"]["total_groups"], json!(1));
    assert_eq!(dup_after["data"]["total_duplicate_files"], json!(2));
    assert_eq!(dup_after["data"]["total_wasted_bytes"], json!(800));
}

#[tokio::test]
async fn admin_insights_stale_and_largest_ordering() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "biasa", "display_name": "Pengguna Biasa", "password": "biasa123" })),
    )
    .await;

    let (_, user_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "biasa", "password": "biasa123" })),
    )
    .await;
    let user_token = user_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Regular user gets 403 Forbidden on both modes
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/v1/admin/insights?mode=stale",
        Some(&user_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _) = json_request(
        &app,
        Method::GET,
        "/v1/admin/insights?mode=largest",
        Some(&user_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Upload 3 files of distinct sizes
    let small = upload_test_file(&app, &admin_token, "small.bin", None, "public", vec![1u8; 100]).await;
    let medium = upload_test_file(&app, &user_token, "medium.bin", None, "public", vec![2u8; 500]).await;
    let large = upload_test_file(&app, &admin_token, "large.bin", None, "public", vec![3u8; 2000]).await;

    let small_id = small["id"].as_str().unwrap();
    let medium_id = medium["id"].as_str().unwrap();
    let large_id = large["id"].as_str().unwrap();

    // Mark large as seen first, then small later; leave medium unseen (last_seen_at = NULL)
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/v1/files/{large_id}/seen"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    tokio::time::sleep(std::time::Duration::from_millis(20)).await;

    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/v1/files/{small_id}/seen"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // mode=stale: unseen (medium) first, then oldest seen (large), then most recently seen (small)
    let (status, stale_res) = json_request(
        &app,
        Method::GET,
        "/v1/admin/insights?mode=stale",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stale_res["data"]["mode"], json!("stale"));
    assert_eq!(stale_res["data"]["total_bytes"], json!(2600));
    let stale_files = stale_res["data"]["files"].as_array().unwrap();
    assert_eq!(stale_files.len(), 3);
    assert_eq!(stale_files[0]["id"], json!(medium_id));
    assert_eq!(stale_files[0]["owner_name"], json!("Pengguna Biasa"));
    assert_eq!(stale_files[0]["last_seen_at"], Value::Null);
    assert_eq!(stale_files[1]["id"], json!(large_id));
    assert_eq!(stale_files[2]["id"], json!(small_id));

    // mode=largest: large (2000) -> medium (500) -> small (100)
    let (status, largest_res) = json_request(
        &app,
        Method::GET,
        "/v1/admin/insights?mode=largest",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(largest_res["data"]["mode"], json!("largest"));
    assert_eq!(largest_res["data"]["total_bytes"], json!(2600));
    let largest_files = largest_res["data"]["files"].as_array().unwrap();
    assert_eq!(largest_files.len(), 3);
    assert_eq!(largest_files[0]["id"], json!(large_id));
    assert_eq!(largest_files[1]["id"], json!(medium_id));
    assert_eq!(largest_files[2]["id"], json!(small_id));

    // limit parameter works
    let (status, limited_res) = json_request(
        &app,
        Method::GET,
        "/v1/admin/insights?mode=largest&limit=2",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(limited_res["data"]["files"].as_array().unwrap().len(), 2);
    assert_eq!(limited_res["data"]["total_bytes"], json!(2500));
}

#[tokio::test]
async fn client_modified_at_preserved_on_direct_and_chunked_upload() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    let now_ms = chrono::Utc::now().timestamp_millis();
    let thirty_days_ago = now_ms - 30 * 24 * 60 * 60 * 1000;
    let forty_five_days_ago = now_ms - 45 * 24 * 60 * 60 * 1000;
    let ten_days_future = now_ms + 10 * 24 * 60 * 60 * 1000;

    // 1. Direct upload with older last_modified -> preserved in taken_at
    let boundary = "----FanVaultTestBoundary12345";
    let build_multipart = |last_mod: &str, filename: &str, content: &[u8]| -> Vec<u8> {
        let mut body = Vec::new();
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"visibility\"\r\n\r\npublic\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"last_modified\"\r\n\r\n{last_mod}\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: text/plain\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(content);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        body
    };

    let req_old = Request::builder()
        .method(Method::POST)
        .uri("/v1/files/upload")
        .header("Authorization", format!("Bearer {token}"))
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(build_multipart(
            &thirty_days_ago.to_string(),
            "old-note.txt",
            b"archived note from last month",
        )))
        .unwrap();
    let resp_old = app.clone().oneshot(req_old).await.unwrap();
    assert_eq!(resp_old.status(), StatusCode::CREATED);
    let bytes_old = resp_old.into_body().collect().await.unwrap().to_bytes();
    let json_old: Value = serde_json::from_slice(&bytes_old).unwrap();
    let old_file = &json_old["data"][0];
    assert_eq!(old_file["taken_at"].as_i64(), Some(thirty_days_ago));
    assert!(old_file["created_at"].as_i64().unwrap() > thirty_days_ago);
    assert!(old_file.get("gps_lat").is_some());
    assert!(old_file.get("gps_lon").is_some());

    // 2. Direct upload with future last_modified -> clamped to <= created_at
    let req_future = Request::builder()
        .method(Method::POST)
        .uri("/v1/files/upload")
        .header("Authorization", format!("Bearer {token}"))
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(build_multipart(
            &ten_days_future.to_string(),
            "future-note.txt",
            b"future timestamp should clamp",
        )))
        .unwrap();
    let resp_future = app.clone().oneshot(req_future).await.unwrap();
    assert_eq!(resp_future.status(), StatusCode::CREATED);
    let bytes_future = resp_future.into_body().collect().await.unwrap().to_bytes();
    let json_future: Value = serde_json::from_slice(&bytes_future).unwrap();
    let future_file = &json_future["data"][0];
    let future_taken = future_file["taken_at"].as_i64().unwrap();
    let future_created = future_file["created_at"].as_i64().unwrap();
    assert!(
        future_taken <= future_created,
        "future taken_at ({future_taken}) must be clamped <= created_at ({future_created})"
    );

    // 3. Chunked upload with camelCase clientModifiedAt (older timestamp preserved)
    let payload = b"chunked-file-from-45-days-ago".to_vec();
    let (status, init_old) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&token),
        Some(json!({
            "filename": "chunked-old.txt",
            "mime_type": "text/plain",
            "total_size": payload.len(),
            "clientModifiedAt": forty_five_days_ago
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_id = init_old["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(payload.clone()))
        .unwrap();
    assert_eq!(app.clone().oneshot(put_req).await.unwrap().status(), StatusCode::OK);

    let (status, comp_old) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        comp_old["data"]["taken_at"].as_i64(),
        Some(forty_five_days_ago)
    );
    assert!(comp_old["data"]["created_at"].as_i64().unwrap() > forty_five_days_ago);

    // 4. Chunked upload with future client_modified_at -> clamped <= created_at
    let (status, init_fut) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&token),
        Some(json!({
            "filename": "chunked-future.txt",
            "mime_type": "text/plain",
            "total_size": payload.len(),
            "client_modified_at": ten_days_future
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let upload_fut_id = init_fut["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_fut_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(payload))
        .unwrap();
    assert_eq!(app.clone().oneshot(put_req).await.unwrap().status(), StatusCode::OK);

    let (status, comp_fut) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_fut_id}/complete"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let fut_taken = comp_fut["data"]["taken_at"].as_i64().unwrap();
    let fut_created = comp_fut["data"]["created_at"].as_i64().unwrap();
    assert!(fut_taken <= fut_created);
}

#[tokio::test]
async fn video_stream_endpoint_handles_missing_ffmpeg_and_serves_cached_range() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let storage_dir = tmp.path().join("storage");
    ensure_storage_dirs(&storage_dir).expect("dirs");
    let db_path = storage_dir.join("test.db");

    let config = Arc::new(AppConfig {
        host: "127.0.0.1".to_string(),
        port: 0,
        database_url: format!("sqlite://{}", db_path.display()),
        storage_dir: storage_dir.clone(),
        jwt_secret: "test-secret-fanvault-32-chars-minimum".to_string(),
        admin_username: "admin".to_string(),
        admin_password: "secret-admin-password".to_string(),
        admin_display_name: "Admin".to_string(),
        ffmpeg_bin: "__nonexistent_ffmpeg_binary_for_test__".to_string(),
        enable_mdns: false,
        static_web_dir: None,
        server_id: "test-server-stream".to_string(),
    });

    let db = init_pool(&config.database_url).await.expect("db");
    seed_admin_if_needed(&db, &config, false)
        .await
        .expect("seed");
    let media_worker = spawn_media_worker(db.clone(), config.clone());
    let state = AppState {
        db: db.clone(),
        config: config.clone(),
        media_worker,
        transcode_locks: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
    };
    let app = build_router(state);

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    let payload = b"FAKE-HEVC-MP4-CONTENT-0123456789".to_vec();
    let (_, init_res) = json_request(
        &app,
        Method::POST,
        "/v1/uploads/init",
        Some(&token),
        Some(json!({
            "filename": "mobile_hevc.mp4",
            "mime_type": "video/mp4",
            "total_size": payload.len()
        })),
    )
    .await;
    let upload_id = init_res["data"]["upload_id"].as_str().unwrap().to_string();

    let put_req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/v1/uploads/{upload_id}/chunks/0"))
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(payload))
        .unwrap();
    assert_eq!(app.clone().oneshot(put_req).await.unwrap().status(), StatusCode::OK);

    let (_, comp_res) = json_request(
        &app,
        Method::POST,
        &format!("/v1/uploads/{upload_id}/complete"),
        Some(&token),
        None,
    )
    .await;
    let file_id = comp_res["data"]["id"].as_str().unwrap().to_string();

    // Missing ffmpeg binary returns 501 NOT_IMPLEMENTED cleanly
    let miss_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/files/{file_id}/stream?token={token}"))
        .body(Body::empty())
        .unwrap();
    let miss_resp = app.clone().oneshot(miss_req).await.unwrap();
    assert_eq!(miss_resp.status(), StatusCode::NOT_IMPLEMENTED);

    // Pre-populate cached H.264 stream file and verify full & Range serving
    let cached_path = fanvault_server::media::storage_paths::video_stream_path(&config, &file_id);
    std::fs::create_dir_all(cached_path.parent().unwrap()).unwrap();
    let cached_bytes = b"FTYPMP42-H264-STREAM-PAYLOAD-BYTES";
    std::fs::write(&cached_path, cached_bytes).unwrap();

    let full_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/files/{file_id}/stream?token={token}"))
        .body(Body::empty())
        .unwrap();
    let full_resp = app.clone().oneshot(full_req).await.unwrap();
    assert_eq!(full_resp.status(), StatusCode::OK);
    assert_eq!(
        full_resp.headers().get("content-type").unwrap(),
        "video/mp4"
    );
    let full_body = full_resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(full_body.as_ref(), cached_bytes);

    let range_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/files/{file_id}/stream"))
        .header("Authorization", format!("Bearer {token}"))
        .header("Range", "bytes=4-12")
        .body(Body::empty())
        .unwrap();
    let range_resp = app.clone().oneshot(range_req).await.unwrap();
    assert_eq!(range_resp.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        range_resp.headers().get("content-range").unwrap(),
        &format!("bytes 4-12/{}", cached_bytes.len())
    );
    let range_body = range_resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(range_body.as_ref(), &cached_bytes[4..=12]);
}

#[tokio::test]
async fn other_user_media_access_in_public_and_nested_shared_folders() {
    let (tmp, app, db) = setup_test_app_with_db().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Verify access token lifetime is 12 hours
    let claims = fanvault_server::auth::jwt::verify_access_token(
        &admin_token,
        "test-secret-fanvault-32-chars-minimum",
    )
    .expect("valid jwt");
    assert_eq!(claims.exp - claims.iat, 12 * 3600);

    // Create User A and User B (both non-admin)
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "usera", "display_name": "User A", "password": "usera123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, user_b_created) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "userb", "display_name": "User B", "password": "userb123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let user_b_id = user_b_created["data"]["user"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, a_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "usera", "password": "usera123" })),
    )
    .await;
    let token_a = a_login["data"]["access_token"].as_str().unwrap().to_string();

    let (_, b_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "userb", "password": "userb123" })),
    )
    .await;
    let token_b = b_login["data"]["access_token"].as_str().unwrap().to_string();

    // Build a valid 900x600 PNG image and a dummy MP4 video payload
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(900, 600, |x, y| {
        Rgba([(x % 255) as u8, (y % 255) as u8, 180, 255])
    });
    let mut png_bytes = Vec::new();
    img.write_to(
        &mut std::io::Cursor::new(&mut png_bytes),
        image::ImageFormat::Png,
    )
    .unwrap();
    let mp4_bytes = b"FAKE-MP4-VIDEO-STREAM-PAYLOAD-0123456789".to_vec();

    // 1. Public root uploads by User A
    let pub_root_img = upload_test_file(
        &app,
        &token_a,
        "public-root.png",
        None,
        "public",
        png_bytes.clone(),
    )
    .await;
    let pub_root_vid = upload_test_file(
        &app,
        &token_a,
        "public-root.mp4",
        None,
        "public",
        mp4_bytes.clone(),
    )
    .await;

    // 2. Public folder uploads by User A
    let (status, pub_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&token_a),
        Some(json!({ "name": "Galeri Publik", "access_mode": "public_read" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let pub_folder_id = pub_folder["data"]["id"].as_str().unwrap().to_string();

    let pub_folder_img = upload_test_file(
        &app,
        &token_a,
        "public-folder.png",
        Some(&pub_folder_id),
        "private",
        png_bytes.clone(),
    )
    .await;
    let pub_folder_vid = upload_test_file(
        &app,
        &token_a,
        "public-folder.mp4",
        Some(&pub_folder_id),
        "private",
        mp4_bytes.clone(),
    )
    .await;

    // 3. Nested shared folder hierarchy:
    // PrivateRoot (private) -> SharedMid (inherit, shared w/ B) -> Child (inherit) -> Grandchild (inherit)
    let (status, priv_root) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&token_a),
        Some(json!({ "name": "Root Privat A", "access_mode": "private" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let priv_root_id = priv_root["data"]["id"].as_str().unwrap().to_string();

    let unshared_priv_img = upload_test_file(
        &app,
        &token_a,
        "secret-parent.png",
        Some(&priv_root_id),
        "private",
        png_bytes.clone(),
    )
    .await;

    let (status, shared_mid) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&token_a),
        Some(json!({ "name": "Shared Mid", "parent_id": priv_root_id, "access_mode": "inherit" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let shared_mid_id = shared_mid["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = json_request(
        &app,
        Method::PUT,
        &format!("/v1/folders/{shared_mid_id}/permissions"),
        Some(&token_a),
        Some(json!({ "permissions": [{ "user_id": user_b_id, "permission": "read" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, child_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&token_a),
        Some(json!({ "name": "Child Level", "parent_id": shared_mid_id, "access_mode": "inherit" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let child_id = child_folder["data"]["id"].as_str().unwrap().to_string();

    let (status, grandchild_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&token_a),
        Some(json!({ "name": "Grandchild Level", "parent_id": child_id, "access_mode": "inherit" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let grandchild_id = grandchild_folder["data"]["id"].as_str().unwrap().to_string();

    let nested_img = upload_test_file(
        &app,
        &token_a,
        "nested-shared.png",
        Some(&grandchild_id),
        "private",
        png_bytes.clone(),
    )
    .await;
    let nested_vid = upload_test_file(
        &app,
        &token_a,
        "nested-shared.mp4",
        Some(&grandchild_id),
        "private",
        mp4_bytes.clone(),
    )
    .await;

    // Wait for all 3 accessible images to finish generating thumbnails
    let image_ids = [
        pub_root_img["id"].as_str().unwrap().to_string(),
        pub_folder_img["id"].as_str().unwrap().to_string(),
        nested_img["id"].as_str().unwrap().to_string(),
    ];
    for img_id in &image_ids {
        let mut ready = false;
        for _ in 0..100 {
            let (st,): (String,) =
                sqlx::query_as("SELECT thumb_status FROM files WHERE id = ?")
                    .bind(img_id)
                    .fetch_one(&db)
                    .await
                    .unwrap();
            if st == "ready" {
                ready = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert!(ready, "image {img_id} thumbnail did not become ready");
    }

    // User B can fetch /thumb, /thumb?size=sm, /preview, and /download?inline=1 for all 3 images
    for img_id in &image_ids {
        let (st, ctype, thumb_bytes) =
            get_bytes(&app, &format!("/v1/files/{img_id}/thumb"), &token_b).await;
        assert_eq!(st, StatusCode::OK, "thumb failed for {img_id}");
        assert_eq!(ctype.as_deref(), Some("image/webp"));
        let tdim = image::load_from_memory(&thumb_bytes).unwrap().dimensions();
        assert!(tdim.0 <= 600 && tdim.0 > 400, "expected 600px thumb, got {tdim:?}");

        let (st, ctype, sm_bytes) =
            get_bytes(&app, &format!("/v1/files/{img_id}/thumb?size=sm"), &token_b).await;
        assert_eq!(st, StatusCode::OK, "micro thumb failed for {img_id}");
        assert_eq!(ctype.as_deref(), Some("image/webp"));
        let sdim = image::load_from_memory(&sm_bytes).unwrap().dimensions();
        assert!(sdim.0 <= 160 && sdim.1 <= 160);

        let (st, ctype, _) =
            get_bytes(&app, &format!("/v1/files/{img_id}/preview"), &token_b).await;
        assert_eq!(st, StatusCode::OK, "preview failed for {img_id}");
        assert_eq!(ctype.as_deref(), Some("image/webp"));

        let (st, _, dl_bytes) = get_bytes(
            &app,
            &format!("/v1/files/{img_id}/download?inline=1"),
            &token_b,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "inline download failed for {img_id}");
        assert_eq!(dl_bytes, png_bytes);
    }

    // User B can fetch /download?inline=1 (including via ?token= query param) for all 3 videos
    let video_ids = [
        pub_root_vid["id"].as_str().unwrap().to_string(),
        pub_folder_vid["id"].as_str().unwrap().to_string(),
        nested_vid["id"].as_str().unwrap().to_string(),
    ];
    for vid_id in &video_ids {
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!("/v1/files/{vid_id}/download?inline=1&token={token_b}"))
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "video download failed for {vid_id}");
        let body = resp.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(body.as_ref(), mp4_bytes.as_slice());
    }

    // Verify image fallback works when stored mime_type is application/octet-stream and variants are missing
    let fallback_id = &image_ids[2];
    sqlx::query("UPDATE files SET mime_type = 'application/octet-stream' WHERE id = ?")
        .bind(fallback_id)
        .execute(&db)
        .await
        .unwrap();
    let hex_id = fallback_id.replace('-', "");
    let shard = format!("{}/{}", &hex_id[0..2], &hex_id[2..4]);
    let thumb_disk = tmp
        .path()
        .join("storage")
        .join("thumbs")
        .join(&shard)
        .join(format!("{fallback_id}.webp"));
    let preview_disk = tmp
        .path()
        .join("storage")
        .join("previews")
        .join(&shard)
        .join(format!("{fallback_id}.webp"));
    let _ = std::fs::remove_file(&thumb_disk);
    let _ = std::fs::remove_file(&preview_disk);

    let (st, ctype, fb_thumb) =
        get_bytes(&app, &format!("/v1/files/{fallback_id}/thumb"), &token_b).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ctype.as_deref(), Some("image/png"));
    assert_eq!(fb_thumb, png_bytes);

    let (st, ctype, fb_prev) =
        get_bytes(&app, &format!("/v1/files/{fallback_id}/preview"), &token_b).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ctype.as_deref(), Some("image/png"));
    assert_eq!(fb_prev, png_bytes);

    // User B must STILL get 403 Forbidden for User A's unshared PrivateRoot image
    let unshared_id = unshared_priv_img["id"].as_str().unwrap();
    let (st, _, _) =
        get_bytes(&app, &format!("/v1/files/{unshared_id}/download?inline=1"), &token_b).await;
    assert_eq!(st, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn admin_others_scope_and_clean_all_scope() {
    let (_tmp, app) = setup_test_app().await;

    let (_, admin_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "admin", "password": "secret-admin-password" })),
    )
    .await;
    let admin_token = admin_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Create regular User B
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/v1/admin/users",
        Some(&admin_token),
        Some(json!({ "username": "budi", "display_name": "Budi Santoso", "password": "budi1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, budi_login) = json_request(
        &app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({ "username": "budi", "password": "budi1234" })),
    )
    .await;
    let budi_token = budi_login["data"]["access_token"]
        .as_str()
        .unwrap()
        .to_string();

    // Admin creates own private folder
    let (status, admin_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&admin_token),
        Some(json!({ "name": "Privat Admin", "access_mode": "private" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let admin_folder_id = admin_folder["data"]["id"].as_str().unwrap().to_string();

    // User B creates private folder, public folder, private root file, and public root file
    let (status, budi_priv_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&budi_token),
        Some(json!({ "name": "Rahasia Budi", "access_mode": "private" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let budi_priv_folder_id = budi_priv_folder["data"]["id"].as_str().unwrap().to_string();

    let (status, budi_pub_folder) = json_request(
        &app,
        Method::POST,
        "/v1/folders",
        Some(&budi_token),
        Some(json!({ "name": "Publik Budi", "access_mode": "public_read" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let budi_pub_folder_id = budi_pub_folder["data"]["id"].as_str().unwrap().to_string();

    let budi_priv_file = upload_test_file(
        &app,
        &budi_token,
        "catatan-rahasia-budi.txt",
        None,
        "private",
        b"rahasia budi".to_vec(),
    )
    .await;
    let budi_priv_file_id = budi_priv_file["id"].as_str().unwrap().to_string();

    let budi_pub_file = upload_test_file(
        &app,
        &budi_token,
        "pengumuman-budi.txt",
        None,
        "public",
        b"publik budi".to_vec(),
    )
    .await;
    let budi_pub_file_id = budi_pub_file["id"].as_str().unwrap().to_string();

    // Admin GET /v1/folders?scope=all must NOT include Budi's private folder or private file
    let (status, admin_all) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=all",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(admin_all["data"]["can_upload_here"], json!(true));
    let all_folder_ids: Vec<&str> = admin_all["data"]["folders"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|f| f["id"].as_str())
        .collect();
    assert!(all_folder_ids.contains(&admin_folder_id.as_str()));
    assert!(all_folder_ids.contains(&budi_pub_folder_id.as_str()));
    assert!(
        !all_folder_ids.contains(&budi_priv_folder_id.as_str()),
        "Admin scope=all must NOT dump other users' private folders"
    );

    let all_file_ids: Vec<&str> = admin_all["data"]["files"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|f| f["id"].as_str())
        .collect();
    assert!(all_file_ids.contains(&budi_pub_file_id.as_str()));
    assert!(!all_file_ids.contains(&budi_priv_file_id.as_str()));

    // Admin GET /v1/folders?scope=others returns Budi's folders & files with owner_name
    let (status, admin_others) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=others",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(admin_others["data"]["can_upload_here"], json!(false));

    let others_folders = admin_others["data"]["folders"].as_array().unwrap();
    assert_eq!(others_folders.len(), 2);
    let priv_folder_entry = others_folders
        .iter()
        .find(|f| f["id"].as_str() == Some(budi_priv_folder_id.as_str()))
        .expect("Budi private folder should appear in scope=others");
    assert_eq!(priv_folder_entry["owner_name"], json!("Budi Santoso"));
    assert!(others_folders
        .iter()
        .all(|f| f["id"].as_str() != Some(admin_folder_id.as_str())));

    let others_files = admin_others["data"]["files"].as_array().unwrap();
    assert_eq!(others_files.len(), 2);
    let priv_file_entry = others_files
        .iter()
        .find(|f| f["id"].as_str() == Some(budi_priv_file_id.as_str()))
        .expect("Budi private file should appear in scope=others");
    assert_eq!(priv_file_entry["owner_name"], json!("Budi Santoso"));

    // Regular user calling scope=others receives 403 Forbidden
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/v1/folders?scope=others",
        Some(&budi_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
