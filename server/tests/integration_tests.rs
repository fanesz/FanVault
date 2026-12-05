use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use fanvault_server::auth::seed::seed_admin_if_needed;
use fanvault_server::build_router;
use fanvault_server::config::{ensure_storage_dirs, AppConfig};
use fanvault_server::db::init_pool;
use fanvault_server::media::worker::{process_media_blocking, spawn_media_worker};
use fanvault_server::state::AppState;
use http_body_util::BodyExt;
use image::{ImageBuffer, Rgba};
use serde_json::{json, Value};
use std::sync::Arc;
use tempfile::TempDir;
use tower::ServiceExt;

async fn setup_test_app() -> (TempDir, axum::Router) {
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
        db,
        config,
        media_worker,
    };

    (tmp, build_router(state))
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
    let preview_out = tmp.path().join("preview.webp");

    let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(2400, 1800, |x, y| {
        Rgba([(x % 255) as u8, (y % 255) as u8, 140, 255])
    });
    img.save(&src_path).unwrap();

    let meta = process_media_blocking(
        &src_path,
        &thumb_out,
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
    assert!(preview_out.exists());

    let thumb_dim = image::image_dimensions(&thumb_out).unwrap();
    let prev_dim = image::image_dimensions(&preview_out).unwrap();
    assert!(thumb_dim.0 <= 400 && thumb_dim.1 <= 400);
    assert!(prev_dim.0 <= 1600 && prev_dim.1 <= 1600);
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

    // Storage stats works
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
