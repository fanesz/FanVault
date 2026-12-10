use crate::config::AppConfig;
use std::path::PathBuf;

pub fn shard_prefix(file_id: &str) -> (String, String) {
    let clean: String = file_id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let a = clean.get(0..2).unwrap_or("00").to_string();
    let b = clean.get(2..4).unwrap_or("00").to_string();
    (a, b)
}

pub fn build_storage_rel(file_id: &str, original_name: &str) -> String {
    let (a, b) = shard_prefix(file_id);
    let ext = std::path::Path::new(original_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty() && e.len() <= 12 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string());
    format!("{a}/{b}/{file_id}.{ext}")
}

pub fn original_path(config: &AppConfig, storage_rel: &str) -> PathBuf {
    config.originals_dir().join(storage_rel)
}

pub fn thumb_rel_path(file_id: &str) -> String {
    let (a, b) = shard_prefix(file_id);
    format!("{a}/{b}/{file_id}.webp")
}

pub fn thumb_path(config: &AppConfig, file_id: &str) -> PathBuf {
    config.thumbs_dir().join(thumb_rel_path(file_id))
}

pub fn micro_thumb_path(config: &AppConfig, file_id: &str) -> PathBuf {
    config.thumbs_dir().join("sm").join(thumb_rel_path(file_id))
}

pub fn preview_path(config: &AppConfig, file_id: &str) -> PathBuf {
    config.previews_dir().join(thumb_rel_path(file_id))
}

pub fn video_stream_path(config: &AppConfig, file_id: &str) -> PathBuf {
    let (a, b) = shard_prefix(file_id);
    config.previews_dir().join(format!("{a}/{b}/{file_id}.mp4"))
}

pub fn classify_media_kind(mime_type: &str, filename: &str) -> &'static str {
    let lower_mime = mime_type.to_ascii_lowercase();
    let lower_name = filename.to_ascii_lowercase();
    if lower_mime.starts_with("image/")
        || lower_name.ends_with(".heic")
        || lower_name.ends_with(".heif")
    {
        "image"
    } else if lower_mime.starts_with("video/")
        || matches!(
            std::path::Path::new(&lower_name)
                .extension()
                .and_then(|e| e.to_str()),
            Some("mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v")
        )
    {
        "video"
    } else if lower_mime == "application/pdf"
        || lower_mime.starts_with("text/")
        || lower_mime.contains("document")
        || lower_mime.contains("spreadsheet")
        || lower_mime.contains("presentation")
    {
        "document"
    } else {
        "other"
    }
}

pub async fn remove_file_variants(config: &AppConfig, file_id: &str, storage_rel: &str) {
    let paths = [
        original_path(config, storage_rel),
        thumb_path(config, file_id),
        micro_thumb_path(config, file_id),
        preview_path(config, file_id),
        video_stream_path(config, file_id),
    ];
    for path in paths {
        if path.exists() {
            let _ = tokio::fs::remove_file(path).await;
        }
    }
}

pub async fn copy_file_variants(
    config: &AppConfig,
    src_file_id: &str,
    src_storage_rel: &str,
    dst_file_id: &str,
    dst_storage_rel: &str,
) -> std::io::Result<()> {
    let src_orig = original_path(config, src_storage_rel);
    let dst_orig = original_path(config, dst_storage_rel);
    if let Some(parent) = dst_orig.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::copy(&src_orig, &dst_orig).await?;

    let src_thumb = thumb_path(config, src_file_id);
    if src_thumb.exists() {
        let dst_thumb = thumb_path(config, dst_file_id);
        if let Some(parent) = dst_thumb.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let _ = tokio::fs::copy(&src_thumb, &dst_thumb).await;
    }

    let src_micro = micro_thumb_path(config, src_file_id);
    if src_micro.exists() {
        let dst_micro = micro_thumb_path(config, dst_file_id);
        if let Some(parent) = dst_micro.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let _ = tokio::fs::copy(&src_micro, &dst_micro).await;
    }

    let src_prev = preview_path(config, src_file_id);
    if src_prev.exists() {
        let dst_prev = preview_path(config, dst_file_id);
        if let Some(parent) = dst_prev.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let _ = tokio::fs::copy(&src_prev, &dst_prev).await;
    }

    Ok(())
}
