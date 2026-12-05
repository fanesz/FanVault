use crate::config::AppConfig;
use crate::media::storage_paths::{original_path, preview_path, thumb_path};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::NaiveDateTime;
use fast_image_resize::images::Image;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, GenericImageView};
use sqlx::SqlitePool;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::{mpsc, Semaphore};

#[derive(Clone)]
pub struct MediaWorkerHandle {
    tx: mpsc::Sender<String>,
}

impl MediaWorkerHandle {
    pub fn enqueue(&self, file_id: String) {
        let tx = self.tx.clone();
        tokio::spawn(async move {
            let _ = tx.send(file_id).await;
        });
    }
}

pub fn spawn_media_worker(db: SqlitePool, config: Arc<AppConfig>) -> MediaWorkerHandle {
    let (tx, mut rx) = mpsc::channel::<String>(2048);
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let concurrency = (cpu_cores / 2).max(2);
    let semaphore = Arc::new(Semaphore::new(concurrency));

    let handle = MediaWorkerHandle { tx: tx.clone() };

    // Recover pending thumbnail jobs after restart
    let db_recover = db.clone();
    let tx_recover = tx.clone();
    tokio::spawn(async move {
        if let Ok(pending) =
            sqlx::query_as::<_, (String,)>("SELECT id FROM files WHERE thumb_status = 'pending'")
                .fetch_all(&db_recover)
                .await
        {
            for (file_id,) in pending {
                let _ = tx_recover.send(file_id).await;
            }
        }
    });

    tokio::spawn(async move {
        while let Some(file_id) = rx.recv().await {
            let Ok(permit) = semaphore.clone().acquire_owned().await else {
                break;
            };
            let db_task = db.clone();
            let config_task = config.clone();
            tokio::spawn(async move {
                let _permit = permit;
                if let Err(err) = process_single_media(&db_task, &config_task, &file_id).await {
                    tracing::warn!(file_id = %file_id, error = ?err, "Media processing failed");
                    let _ = sqlx::query("UPDATE files SET thumb_status = 'failed' WHERE id = ?")
                        .bind(&file_id)
                        .execute(&db_task)
                        .await;
                }
            });
        }
    });

    handle
}

async fn process_single_media(
    db: &SqlitePool,
    config: &AppConfig,
    file_id: &str,
) -> anyhow::Result<()> {
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT media_kind, mime_type, storage_rel FROM files WHERE id = ?")
            .bind(file_id)
            .fetch_optional(db)
            .await?;

    let Some((media_kind, mime_type, storage_rel)) = row else {
        return Ok(());
    };

    if media_kind != "image" && media_kind != "video" {
        sqlx::query("UPDATE files SET thumb_status = 'none' WHERE id = ?")
            .bind(file_id)
            .execute(db)
            .await?;
        return Ok(());
    }

    let orig_path = original_path(config, &storage_rel);
    if !orig_path.exists() {
        return Err(anyhow::anyhow!("Original file missing"));
    }

    let thumb_out = thumb_path(config, file_id);
    let preview_out = preview_path(config, file_id);
    let ffmpeg_bin = config.ffmpeg_bin.clone();
    let kind = media_kind.clone();
    let mime = mime_type.clone();

    let result = tokio::task::spawn_blocking(move || {
        process_media_blocking(&orig_path, &thumb_out, &preview_out, &kind, &mime, &ffmpeg_bin)
    })
    .await??;

    match result {
        Some(meta) => {
            sqlx::query(
                "UPDATE files SET thumb_status = 'ready', thumbhash = ?, width = ?, height = ?, taken_at = COALESCE(taken_at, ?) WHERE id = ?",
            )
            .bind(&meta.thumbhash)
            .bind(meta.width as i64)
            .bind(meta.height as i64)
            .bind(meta.taken_at)
            .bind(file_id)
            .execute(db)
            .await?;
        }
        None => {
            sqlx::query("UPDATE files SET thumb_status = 'none' WHERE id = ?")
                .bind(file_id)
                .execute(db)
                .await?;
        }
    }

    Ok(())
}

pub struct ProcessedMediaMeta {
    pub thumbhash: String,
    pub width: u32,
    pub height: u32,
    pub taken_at: Option<i64>,
}

pub fn process_media_blocking(
    orig_path: &Path,
    thumb_out: &Path,
    preview_out: &Path,
    media_kind: &str,
    mime_type: &str,
    ffmpeg_bin: &str,
) -> anyhow::Result<Option<ProcessedMediaMeta>> {
    let (img, taken_at) = if media_kind == "video" {
        let Some(frame) = extract_video_frame(orig_path, ffmpeg_bin) else {
            return Ok(None);
        };
        (frame, None)
    } else {
        let is_heic = mime_type.contains("heic")
            || mime_type.contains("heif")
            || orig_path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("heic") || e.eq_ignore_ascii_case("heif"));

        let (orientation, taken_at) = read_exif_meta(orig_path);
        let decoded = if is_heic {
            match decode_via_ffmpeg(orig_path, ffmpeg_bin) {
                Some(img) => img,
                None => return Ok(None),
            }
        } else {
            image::open(orig_path)?
        };
        (apply_exif_orientation(decoded, orientation), taken_at)
    };

    let (orig_w, orig_h) = img.dimensions();
    if orig_w == 0 || orig_h == 0 {
        return Ok(None);
    }

    let rgba_img = img.to_rgba8();
    let src_image = Image::from_vec_u8(orig_w, orig_h, rgba_img.into_raw(), PixelType::U8x4)?;

    // Generate 400px WebP thumbnail first so the grid updates immediately
    let (thumb_w, thumb_h) = fit_within(orig_w, orig_h, 400);
    let thumb_buf = resize_rgba(&src_image, thumb_w, thumb_h)?;
    let thumb_webp = webp::Encoder::from_rgba(&thumb_buf, thumb_w, thumb_h).encode(78.0);
    write_atomic(thumb_out, &thumb_webp)?;

    // Generate <= 100px ThumbHash (~25 bytes)
    let (th_w, th_h) = fit_within(orig_w, orig_h, 96);
    let th_buf = resize_rgba(&src_image, th_w, th_h)?;
    let th_bytes = thumbhash::rgba_to_thumb_hash(th_w as usize, th_h as usize, &th_buf);
    let thumbhash_b64 = BASE64.encode(th_bytes);

    // Generate 1600px WebP preview after thumbnail is ready on disk
    let (prev_w, prev_h) = fit_within(orig_w, orig_h, 1600);
    let preview_buf = resize_rgba(&src_image, prev_w, prev_h)?;
    let preview_webp = webp::Encoder::from_rgba(&preview_buf, prev_w, prev_h).encode(85.0);
    write_atomic(preview_out, &preview_webp)?;

    Ok(Some(ProcessedMediaMeta {
        thumbhash: thumbhash_b64,
        width: orig_w,
        height: orig_h,
        taken_at,
    }))
}

fn fit_within(w: u32, h: u32, max_edge: u32) -> (u32, u32) {
    if w <= max_edge && h <= max_edge {
        return (w.max(1), h.max(1));
    }
    if w >= h {
        let new_h = ((h as f64) * (max_edge as f64) / (w as f64)).round() as u32;
        (max_edge, new_h.max(1))
    } else {
        let new_w = ((w as f64) * (max_edge as f64) / (h as f64)).round() as u32;
        (new_w.max(1), max_edge)
    }
}

fn resize_rgba(src: &Image<'static>, dst_w: u32, dst_h: u32) -> anyhow::Result<Vec<u8>> {
    if src.width() == dst_w && src.height() == dst_h {
        return Ok(src.buffer().to_vec());
    }
    let mut dst = Image::new(dst_w, dst_h, PixelType::U8x4);
    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
    resizer.resize(src, &mut dst, &options)?;
    Ok(dst.into_vec())
}

fn write_atomic(dest: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = dest.with_extension("webp.tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, dest)?;
    Ok(())
}

fn read_exif_meta(path: &Path) -> (u32, Option<i64>) {
    let Ok(file) = std::fs::File::open(path) else {
        return (1, None);
    };
    let mut reader = std::io::BufReader::new(&file);
    let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) else {
        return (1, None);
    };

    let orientation = exif
        .get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .unwrap_or(1);

    let taken_at = exif
        .get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)
        .map(|f| f.display_value().to_string())
        .and_then(|raw| {
            let trimmed = raw.trim().trim_matches('"');
            NaiveDateTime::parse_from_str(trimmed, "%Y:%m:%d %H:%M:%S")
                .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S"))
                .ok()
        })
        .map(|dt| dt.and_utc().timestamp_millis());

    (orientation, taken_at)
}

fn apply_exif_orientation(img: DynamicImage, orientation: u32) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn extract_video_frame(video_path: &Path, ffmpeg_bin: &str) -> Option<DynamicImage> {
    for seek in ["00:00:01", "00:00:00"] {
        let output = std::process::Command::new(ffmpeg_bin)
            .args(["-y", "-ss", seek, "-i"])
            .arg(video_path)
            .args(["-vframes", "1", "-f", "image2pipe", "-vcodec", "png", "-"])
            .output()
            .ok()?;
        if output.status.success() && !output.stdout.is_empty() {
            if let Ok(img) = image::load_from_memory(&output.stdout) {
                return Some(img);
            }
        }
    }
    None
}

fn decode_via_ffmpeg(path: &Path, ffmpeg_bin: &str) -> Option<DynamicImage> {
    let output = std::process::Command::new(ffmpeg_bin)
        .args(["-y", "-i"])
        .arg(path)
        .args(["-vframes", "1", "-f", "image2pipe", "-vcodec", "png", "-"])
        .output()
        .ok()?;
    if output.status.success() && !output.stdout.is_empty() {
        image::load_from_memory(&output.stdout).ok()
    } else {
        None
    }
}
