use crate::config::AppConfig;
use crate::media::storage_paths::{micro_thumb_path, original_path, preview_path, thumb_path};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, FixedOffset, Local, NaiveDateTime, TimeZone};
use fast_image_resize::images::Image;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, GenericImageView};
use serde_json::Value;
use sqlx::SqlitePool;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::{mpsc, Semaphore};

const MIN_VALID_VIDEO_CREATION_MS: i64 = 315_532_800_000; // 1980-01-01T00:00:00Z (filters 1904 QuickTime epoch)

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

    // Lightweight background startup backfill for existing image/video rows (meta_version = 0)
    // Re-reads ONLY EXIF / ffprobe metadata without re-encoding thumbnails.
    let db_backfill = db.clone();
    let config_backfill = config.clone();
    tokio::spawn(async move {
        let rows: Vec<(String, String, String)> = match sqlx::query_as(
            r#"
            SELECT id, media_kind, storage_rel
            FROM files
            WHERE deleted_at IS NULL
              AND (
                (media_kind = 'image' AND meta_version = 0)
                OR (media_kind = 'video' AND meta_version < 2)
              )
              AND thumb_status != 'pending'
            "#,
        )
        .fetch_all(&db_backfill)
        .await
        {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(error = ?err, "Failed to query files for metadata backfill");
                return;
            }
        };

        if rows.is_empty() {
            return;
        }

        let mut updated = 0usize;
        for (file_id, media_kind, storage_rel) in rows {
            let orig_path = original_path(&config_backfill, &storage_rel);
            let ffmpeg_bin = config_backfill.ffmpeg_bin.clone();
            let kind = media_kind.clone();

            let extracted = if orig_path.exists() {
                tokio::task::spawn_blocking(move || {
                    extract_metadata_only(&orig_path, &kind, &ffmpeg_bin)
                })
                .await
                .unwrap_or_default()
            } else {
                ExtractedFileMeta::default()
            };

            if let Err(err) = sqlx::query(
                r#"
                UPDATE files
                SET taken_at = COALESCE(?, taken_at),
                    gps_lat = COALESCE(?, gps_lat),
                    gps_lon = COALESCE(?, gps_lon),
                    duration_ms = COALESCE(?, duration_ms),
                    meta_version = 2
                WHERE id = ?
                "#,
            )
            .bind(extracted.taken_at)
            .bind(extracted.gps_lat)
            .bind(extracted.gps_lon)
            .bind(extracted.duration_ms)
            .bind(&file_id)
            .execute(&db_backfill)
            .await
            {
                tracing::warn!(file_id = %file_id, error = ?err, "Metadata backfill update failed");
            } else {
                updated += 1;
            }
        }

        if updated > 0 {
            tracing::info!(updated, "Completed background EXIF/video metadata backfill");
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

#[derive(Debug, Default, Clone)]
struct ExtractedFileMeta {
    taken_at: Option<i64>,
    gps_lat: Option<f64>,
    gps_lon: Option<f64>,
    duration_ms: Option<i64>,
}

fn extract_metadata_only(orig_path: &Path, media_kind: &str, ffmpeg_bin: &str) -> ExtractedFileMeta {
    if media_kind == "video" {
        let vm = probe_video_metadata(orig_path, ffmpeg_bin);
        ExtractedFileMeta {
            taken_at: vm.taken_at,
            gps_lat: vm.gps_lat,
            gps_lon: vm.gps_lon,
            duration_ms: vm.duration_ms,
        }
    } else if media_kind == "image" {
        let em = read_exif_meta(orig_path);
        ExtractedFileMeta {
            taken_at: em.taken_at,
            gps_lat: em.gps_lat,
            gps_lon: em.gps_lon,
            duration_ms: None,
        }
    } else {
        ExtractedFileMeta::default()
    }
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
        sqlx::query("UPDATE files SET thumb_status = 'none', meta_version = 1 WHERE id = ?")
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
    let micro_thumb_out = micro_thumb_path(config, file_id);
    let preview_out = preview_path(config, file_id);
    let ffmpeg_bin = config.ffmpeg_bin.clone();
    let kind = media_kind.clone();
    let mime = mime_type.clone();
    let orig_for_fallback = orig_path.clone();
    let ffmpeg_for_fallback = config.ffmpeg_bin.clone();
    let kind_for_fallback = media_kind.clone();

    let result = tokio::task::spawn_blocking(move || {
        process_media_blocking(
            &orig_path,
            &thumb_out,
            &micro_thumb_out,
            &preview_out,
            &kind,
            &mime,
            &ffmpeg_bin,
        )
    })
    .await??;

    match result {
        Some(meta) => {
            sqlx::query(
                r#"
                UPDATE files
                SET thumb_status = 'ready',
                    thumbhash = ?,
                    width = ?,
                    height = ?,
                    duration_ms = COALESCE(?, duration_ms),
                    gps_lat = COALESCE(?, gps_lat),
                    gps_lon = COALESCE(?, gps_lon),
                    taken_at = COALESCE(?, taken_at),
                    meta_version = 1
                WHERE id = ?
                "#,
            )
            .bind(&meta.thumbhash)
            .bind(meta.width as i64)
            .bind(meta.height as i64)
            .bind(meta.duration_ms)
            .bind(meta.gps_lat)
            .bind(meta.gps_lon)
            .bind(meta.taken_at)
            .bind(file_id)
            .execute(db)
            .await?;
        }
        None => {
            let meta_only = tokio::task::spawn_blocking(move || {
                extract_metadata_only(&orig_for_fallback, &kind_for_fallback, &ffmpeg_for_fallback)
            })
            .await
            .unwrap_or_default();

            sqlx::query(
                r#"
                UPDATE files
                SET thumb_status = 'none',
                    duration_ms = COALESCE(?, duration_ms),
                    gps_lat = COALESCE(?, gps_lat),
                    gps_lon = COALESCE(?, gps_lon),
                    taken_at = COALESCE(?, taken_at),
                    meta_version = 1
                WHERE id = ?
                "#,
            )
            .bind(meta_only.duration_ms)
            .bind(meta_only.gps_lat)
            .bind(meta_only.gps_lon)
            .bind(meta_only.taken_at)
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
    pub duration_ms: Option<i64>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
}

pub fn process_media_blocking(
    orig_path: &Path,
    thumb_out: &Path,
    micro_thumb_out: &Path,
    preview_out: &Path,
    media_kind: &str,
    mime_type: &str,
    ffmpeg_bin: &str,
) -> anyhow::Result<Option<ProcessedMediaMeta>> {
    let (img, taken_at, duration_ms, gps_lat, gps_lon) = if media_kind == "video" {
        let vmeta = probe_video_metadata(orig_path, ffmpeg_bin);
        let Some(frame) = extract_video_frame(orig_path, ffmpeg_bin) else {
            return Ok(None);
        };
        (frame, vmeta.taken_at, vmeta.duration_ms, vmeta.gps_lat, vmeta.gps_lon)
    } else {
        let is_heic = mime_type.contains("heic")
            || mime_type.contains("heif")
            || orig_path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("heic") || e.eq_ignore_ascii_case("heif"));

        let exif_meta = read_exif_meta(orig_path);
        let decoded = if is_heic {
            match decode_via_ffmpeg(orig_path, ffmpeg_bin) {
                Some(img) => img,
                None => return Ok(None),
            }
        } else {
            image::open(orig_path)?
        };
        (
            apply_exif_orientation(decoded, exif_meta.orientation),
            exif_meta.taken_at,
            None,
            exif_meta.gps_lat,
            exif_meta.gps_lon,
        )
    };

    let (orig_w, orig_h) = img.dimensions();
    if orig_w == 0 || orig_h == 0 {
        return Ok(None);
    }

    let rgba_img = img.to_rgba8();
    let src_image = Image::from_vec_u8(orig_w, orig_h, rgba_img.into_raw(), PixelType::U8x4)?;

    // Generate 600px WebP thumbnail first so the grid updates immediately with sharp quality
    let (thumb_w, thumb_h) = fit_within(orig_w, orig_h, 600);
    let thumb_buf = resize_rgba(&src_image, thumb_w, thumb_h)?;
    let thumb_webp = webp::Encoder::from_rgba(&thumb_buf, thumb_w, thumb_h).encode(84.0);
    write_atomic(thumb_out, &thumb_webp)?;

    // Generate 160px micro WebP thumbnail for dense zoomed-out galleries (~2-5 KB)
    let (micro_w, micro_h) = fit_within(orig_w, orig_h, 160);
    let micro_buf = resize_rgba(&src_image, micro_w, micro_h)?;
    let micro_webp = webp::Encoder::from_rgba(&micro_buf, micro_w, micro_h).encode(74.0);
    write_atomic(micro_thumb_out, &micro_webp)?;

    // Generate <= 100px ThumbHash (~25 bytes)
    let (th_w, th_h) = fit_within(orig_w, orig_h, 96);
    let th_buf = resize_rgba(&src_image, th_w, th_h)?;
    let th_bytes = thumbhash::rgba_to_thumb_hash(th_w as usize, th_h as usize, &th_buf);
    let thumbhash_b64 = BASE64.encode(th_bytes);

    // Generate 1600px WebP preview after thumbnail is ready on disk
    let (prev_w, prev_h) = fit_within(orig_w, orig_h, 1600);
    let preview_buf = resize_rgba(&src_image, prev_w, prev_h)?;
    let preview_webp = webp::Encoder::from_rgba(&preview_buf, prev_w, prev_h).encode(86.0);
    write_atomic(preview_out, &preview_webp)?;

    Ok(Some(ProcessedMediaMeta {
        thumbhash: thumbhash_b64,
        width: orig_w,
        height: orig_h,
        taken_at,
        duration_ms,
        gps_lat,
        gps_lon,
    }))
}

/// Fast path: derive a <=160px micro thumbnail from an existing 600px WebP thumbnail.
pub fn generate_micro_thumb_from_existing(src_webp: &Path, dst_micro: &Path) -> anyhow::Result<()> {
    let bytes = std::fs::read(src_webp)?;
    let decoded = image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP)?;
    let (w, h) = decoded.dimensions();
    if w == 0 || h == 0 {
        return Err(anyhow::anyhow!("Empty source thumbnail"));
    }
    let rgba = decoded.to_rgba8();
    let src_image = Image::from_vec_u8(w, h, rgba.into_raw(), PixelType::U8x4)?;
    let (mw, mh) = fit_within(w, h, 160);
    let buf = resize_rgba(&src_image, mw, mh)?;
    let webp_bytes = webp::Encoder::from_rgba(&buf, mw, mh).encode(74.0);
    write_atomic(dst_micro, &webp_bytes)?;
    Ok(())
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

#[derive(Debug, Clone, PartialEq)]
pub struct ExifMeta {
    pub orientation: u32,
    pub taken_at: Option<i64>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
}

impl Default for ExifMeta {
    fn default() -> Self {
        Self {
            orientation: 1,
            taken_at: None,
            gps_lat: None,
            gps_lon: None,
        }
    }
}

fn exif_ascii_string(field: &exif::Field) -> Option<String> {
    if let exif::Value::Ascii(ref slices) = field.value {
        if let Some(first) = slices.first() {
            let s = String::from_utf8_lossy(first);
            let cleaned = s.trim_matches(|c: char| c == '\0' || c.is_whitespace() || c == '"');
            if !cleaned.is_empty() {
                return Some(cleaned.to_string());
            }
        }
    }
    let raw = field.display_value().to_string();
    let cleaned = raw.trim_matches(|c: char| c == '\0' || c.is_whitespace() || c == '"');
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

pub fn parse_exif_offset(raw: &str) -> Option<FixedOffset> {
    let cleaned = raw.trim_matches(|c: char| c == '\0' || c.is_whitespace() || c == '"');
    if cleaned.eq_ignore_ascii_case("Z") {
        return FixedOffset::east_opt(0);
    }

    let bytes = cleaned.as_bytes();
    let sign = match *bytes.first()? {
        b'+' => 1,
        b'-' => -1,
        _ => return None,
    };
    let rest = &cleaned[1..];
    let (h_str, m_str) = if let Some((h, m)) = rest.split_once(':') {
        (h, m)
    } else if rest.len() == 4 {
        (&rest[0..2], &rest[2..4])
    } else if rest.len() == 2 {
        (rest, "00")
    } else {
        return None;
    };

    let hours: i32 = h_str.parse().ok()?;
    let mins: i32 = m_str.parse().ok()?;
    if !(0..=23).contains(&hours) || !(0..=59).contains(&mins) {
        return None;
    }
    FixedOffset::east_opt(sign * (hours * 3600 + mins * 60))
}

pub fn parse_exif_datetime(raw: &str, offset_raw: Option<&str>) -> Option<i64> {
    let trimmed = raw.trim_matches(|c: char| c == '\0' || c.is_whitespace() || c == '"');
    let dt = NaiveDateTime::parse_from_str(trimmed, "%Y:%m:%d %H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y:%m:%d %H:%M:%S%.f"))
        .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S%.f"))
        .ok()?;

    if let Some(tz) = offset_raw.and_then(parse_exif_offset) {
        if let Some(aware) = tz.from_local_datetime(&dt).single() {
            return Some(aware.timestamp_millis());
        }
    }

    // No valid EXIF offset tag: interpret in the server's local timezone rather than UTC
    // so local camera timestamps (e.g. WIB +07:00) do not jump into the future.
    let local_res = Local.from_local_datetime(&dt);
    local_res
        .single()
        .or_else(|| local_res.earliest())
        .map(|d| d.timestamp_millis())
}

fn validate_gps_coords(lat: f64, lon: f64) -> Option<(f64, f64)> {
    if !lat.is_finite() || !lon.is_finite() {
        return None;
    }
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }
    if lat == 0.0 && lon == 0.0 {
        return None;
    }
    Some((lat, lon))
}

pub fn parse_gps_dms_rationals(
    dms: [(f64, f64); 3],
    ref_str: Option<&str>,
    negative_ref: char,
) -> Option<f64> {
    let mut parts = [0.0f64; 3];
    for (idx, (num, denom)) in dms.iter().enumerate() {
        if *denom == 0.0 || !num.is_finite() || !denom.is_finite() {
            return None;
        }
        parts[idx] = num / denom;
    }
    let mut val = parts[0] + parts[1] / 60.0 + parts[2] / 3600.0;
    if !val.is_finite() {
        return None;
    }
    if let Some(r) = ref_str {
        let first = r
            .trim_matches(|c: char| c == '\0' || c.is_whitespace() || c == '"')
            .chars()
            .next();
        if first.is_some_and(|c| c.eq_ignore_ascii_case(&negative_ref)) {
            val = -val.abs();
        }
    }
    Some(val)
}

fn extract_exif_dms(field: &exif::Field, ref_str: Option<&str>, negative_ref: char) -> Option<f64> {
    let dms = match field.value {
        exif::Value::Rational(ref v) if v.len() >= 3 => [
            (v[0].num as f64, v[0].denom as f64),
            (v[1].num as f64, v[1].denom as f64),
            (v[2].num as f64, v[2].denom as f64),
        ],
        exif::Value::SRational(ref v) if v.len() >= 3 => [
            (v[0].num as f64, v[0].denom as f64),
            (v[1].num as f64, v[1].denom as f64),
            (v[2].num as f64, v[2].denom as f64),
        ],
        _ => return None,
    };
    parse_gps_dms_rationals(dms, ref_str, negative_ref)
}

pub fn read_exif_meta(path: &Path) -> ExifMeta {
    let Ok(file) = std::fs::File::open(path) else {
        return ExifMeta::default();
    };
    let mut reader = std::io::BufReader::new(&file);
    let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) else {
        return ExifMeta::default();
    };

    let orientation = exif
        .get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .unwrap_or(1);

    let dt_raw = exif
        .get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)
        .or_else(|| exif.get_field(exif::Tag::DateTimeDigitized, exif::In::PRIMARY))
        .and_then(exif_ascii_string);

    let offset_raw = [
        exif::Tag::OffsetTimeOriginal,
        exif::Tag::OffsetTimeDigitized,
        exif::Tag::OffsetTime,
    ]
    .into_iter()
    .find_map(|tag| {
        exif.get_field(tag, exif::In::PRIMARY)
            .and_then(exif_ascii_string)
            .filter(|s| parse_exif_offset(s).is_some())
    });

    let taken_at = dt_raw
        .as_deref()
        .and_then(|raw| parse_exif_datetime(raw, offset_raw.as_deref()));

    let lat_ref = exif
        .get_field(exif::Tag::GPSLatitudeRef, exif::In::PRIMARY)
        .and_then(exif_ascii_string);
    let lon_ref = exif
        .get_field(exif::Tag::GPSLongitudeRef, exif::In::PRIMARY)
        .and_then(exif_ascii_string);

    let gps = match (
        exif.get_field(exif::Tag::GPSLatitude, exif::In::PRIMARY)
            .and_then(|f| extract_exif_dms(f, lat_ref.as_deref(), 'S')),
        exif.get_field(exif::Tag::GPSLongitude, exif::In::PRIMARY)
            .and_then(|f| extract_exif_dms(f, lon_ref.as_deref(), 'W')),
    ) {
        (Some(lat), Some(lon)) => validate_gps_coords(lat, lon),
        _ => None,
    };

    ExifMeta {
        orientation,
        taken_at,
        gps_lat: gps.map(|(lat, _)| lat),
        gps_lon: gps.map(|(_, lon)| lon),
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct VideoMeta {
    pub duration_ms: Option<i64>,
    pub taken_at: Option<i64>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
}

pub fn derive_ffprobe_bin(ffmpeg_bin: &str) -> PathBuf {
    let p = Path::new(ffmpeg_bin);
    if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
        let lower = fname.to_ascii_lowercase();
        if let Some(pos) = lower.find("ffmpeg") {
            let mut replaced = String::with_capacity(fname.len() + 1);
            replaced.push_str(&fname[..pos]);
            replaced.push_str("ffprobe");
            replaced.push_str(&fname[pos + "ffmpeg".len()..]);
            return match p.parent() {
                Some(parent) if !parent.as_os_str().is_empty() => parent.join(replaced),
                _ => PathBuf::from(replaced),
            };
        }
    }
    PathBuf::from("ffprobe")
}

pub fn parse_iso6709_location(raw: &str) -> Option<(f64, f64)> {
    let s = raw.trim().trim_end_matches('/');
    if s.len() < 4 {
        return None;
    }
    let bytes = s.as_bytes();
    if bytes[0] != b'+' && bytes[0] != b'-' {
        return None;
    }

    // Find the start of longitude (second '+' or '-' sign)
    let lon_idx = bytes[1..]
        .iter()
        .position(|&b| b == b'+' || b == b'-')
        .map(|i| i + 1)?;
    let lat_str = &s[..lon_idx];

    // Longitude continues until next sign (altitude), '/', or non-numeric char
    let lon_end = bytes[lon_idx + 1..]
        .iter()
        .position(|&b| !(b.is_ascii_digit() || b == b'.'))
        .map(|i| lon_idx + 1 + i)
        .unwrap_or(s.len());
    let lon_str = &s[lon_idx..lon_end];

    let lat: f64 = lat_str.parse().ok()?;
    let lon: f64 = lon_str.parse().ok()?;
    validate_gps_coords(lat, lon)
}

fn find_tag_ci<'a>(tags: &'a serde_json::Map<String, Value>, names: &[&str]) -> Option<&'a str> {
    for target in names {
        for (k, v) in tags {
            if k.eq_ignore_ascii_case(target) {
                if let Some(s) = v.as_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed);
                    }
                }
            }
        }
    }
    None
}

fn parse_ffprobe_duration_ms(val: &Value) -> Option<i64> {
    let secs = match val {
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        Value::Number(n) => n.as_f64()?,
        _ => return None,
    };
    if !secs.is_finite() || secs <= 0.0 {
        return None;
    }
    Some((secs * 1000.0).round() as i64)
}

fn parse_video_creation_time(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    let ts = DateTime::parse_from_rfc3339(trimmed)
        .or_else(|_| DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%z"))
        .or_else(|_| DateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f%z"))
        .or_else(|_| DateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S%z"))
        .map(|dt| dt.timestamp_millis())
        .ok()
        .or_else(|| parse_exif_datetime(trimmed, None))?;
    if ts <= MIN_VALID_VIDEO_CREATION_MS {
        return None;
    }
    Some(ts)
}

pub fn parse_ffprobe_json(json: &Value) -> VideoMeta {
    let format = json.get("format");
    let streams = json.get("streams").and_then(Value::as_array);

    let duration_ms = format
        .and_then(|f| f.get("duration"))
        .and_then(parse_ffprobe_duration_ms)
        .or_else(|| {
            streams.and_then(|arr| {
                arr.iter()
                    .find_map(|s| s.get("duration").and_then(parse_ffprobe_duration_ms))
            })
        });

    let format_tags = format.and_then(|f| f.get("tags")).and_then(Value::as_object);

    // Prioritize Apple QuickTime original capture date (preserved with timezone on iPhone MOV/MP4)
    // before generic `creation_time` (which iOS/encoders sometimes reset on export).
    let date_keys = [
        "com.apple.quicktime.creationdate",
        "date",
        "creation_time",
    ];
    let taken_at = format_tags
        .and_then(|tags| find_tag_ci(tags, &date_keys))
        .and_then(parse_video_creation_time)
        .or_else(|| {
            streams.and_then(|arr| {
                arr.iter().find_map(|s| {
                    s.get("tags")
                        .and_then(Value::as_object)
                        .and_then(|t| find_tag_ci(t, &date_keys))
                        .and_then(parse_video_creation_time)
                })
            })
        });

    let gps = format_tags
        .and_then(|tags| {
            find_tag_ci(
                tags,
                &[
                    "location",
                    "com.apple.quicktime.location.ISO6709",
                    "location-eng",
                ],
            )
        })
        .and_then(parse_iso6709_location);

    VideoMeta {
        duration_ms,
        taken_at,
        gps_lat: gps.map(|(lat, _)| lat),
        gps_lon: gps.map(|(_, lon)| lon),
    }
}

pub fn probe_video_metadata(video_path: &Path, ffmpeg_bin: &str) -> VideoMeta {
    let ffprobe_bin = derive_ffprobe_bin(ffmpeg_bin);
    let Ok(output) = std::process::Command::new(&ffprobe_bin)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(video_path)
        .output()
    else {
        return VideoMeta::default();
    };

    if !output.status.success() || output.stdout.is_empty() {
        return VideoMeta::default();
    }

    let Ok(json) = serde_json::from_slice::<Value>(&output.stdout) else {
        return VideoMeta::default();
    };

    parse_ffprobe_json(&json)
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
    for seek in [Some("00:00:01"), Some("00:00:00"), None] {
        let mut cmd = std::process::Command::new(ffmpeg_bin);
        cmd.args(["-y", "-err_detect", "ignore_err"]);
        if let Some(ts) = seek {
            cmd.args(["-ss", ts]);
        }
        let output = cmd
            .arg("-i")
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

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn exif_datetime_with_offset_avoids_plus_7h_jump() {
        // 2026-06-15 14:30:00+07:00 == 2026-06-15 07:30:00Z
        let expected_utc_ms = chrono::Utc
            .with_ymd_and_hms(2026, 6, 15, 7, 30, 0)
            .unwrap()
            .timestamp_millis();

        assert_eq!(
            parse_exif_datetime("2026:06:15 14:30:00", Some("+07:00")),
            Some(expected_utc_ms)
        );
        assert_eq!(
            parse_exif_datetime("2026-06-15 14:30:00", Some("+0700")),
            Some(expected_utc_ms)
        );
        // Must NOT be 14:30:00 UTC (+7h in the future!)
        let buggy_utc_ms = chrono::Utc
            .with_ymd_and_hms(2026, 6, 15, 14, 30, 0)
            .unwrap()
            .timestamp_millis();
        assert_ne!(
            parse_exif_datetime("2026:06:15 14:30:00", Some("+07:00")),
            Some(buggy_utc_ms)
        );

        // Negative offset (-05:00): 2026-06-15 02:30:00-05:00 == 2026-06-15 07:30:00Z
        assert_eq!(
            parse_exif_datetime("2026:06:15 02:30:00", Some("-05:00")),
            Some(expected_utc_ms)
        );

        // Explicit Z offset
        assert_eq!(
            parse_exif_datetime("2026:06:15 07:30:00", Some("Z")),
            Some(expected_utc_ms)
        );

        // Without EXIF offset tag, uses server local timezone (matches Local.from_local_datetime)
        let naive = NaiveDateTime::parse_from_str("2026:06:15 14:30:00", "%Y:%m:%d %H:%M:%S").unwrap();
        let expected_local_ms = Local
            .from_local_datetime(&naive)
            .single()
            .or_else(|| Local.from_local_datetime(&naive).earliest())
            .unwrap()
            .timestamp_millis();
        assert_eq!(
            parse_exif_datetime("2026:06:15 14:30:00", None),
            Some(expected_local_ms)
        );
    }

    #[test]
    fn exif_gps_dms_parsing_and_validation() {
        // Jakarta: 6° 12' 31.68" S, 106° 50' 44.16" E -> (-6.2088, 106.8456)
        let lat = parse_gps_dms_rationals([(6.0, 1.0), (12.0, 1.0), (3168.0, 100.0)], Some("S"), 'S')
            .unwrap();
        let lon =
            parse_gps_dms_rationals([(106.0, 1.0), (50.0, 1.0), (4416.0, 100.0)], Some("E"), 'W')
                .unwrap();
        assert!((lat - (-6.2088)).abs() < 1e-4);
        assert!((lon - 106.8456).abs() < 1e-4);
        assert!(validate_gps_coords(lat, lon).is_some());

        // West longitude negation (San Francisco: 37° 46' 29.64" N, 122° 25' 9.84" W)
        let sf_lon =
            parse_gps_dms_rationals([(122.0, 1.0), (25.0, 1.0), (984.0, 100.0)], Some("W"), 'W')
                .unwrap();
        assert!(sf_lon < -122.4 && sf_lon > -122.5);

        // Reject (0, 0), out-of-range, and zero denominator
        assert!(validate_gps_coords(0.0, 0.0).is_none());
        assert!(validate_gps_coords(91.0, 10.0).is_none());
        assert!(validate_gps_coords(10.0, -181.0).is_none());
        assert!(
            parse_gps_dms_rationals([(6.0, 0.0), (12.0, 1.0), (0.0, 1.0)], Some("N"), 'S').is_none()
        );
    }

    #[test]
    fn iso6709_video_location_and_ffprobe_json_parsing() {
        let (lat, lon) = parse_iso6709_location("-6.2088+106.8456/").expect("jakarta");
        assert!((lat - (-6.2088)).abs() < 1e-6);
        assert!((lon - 106.8456).abs() < 1e-6);

        let (tlat, tlon) = parse_iso6709_location("+35.6762+139.6503+40.0/").expect("tokyo");
        assert!((tlat - 35.6762).abs() < 1e-6);
        assert!((tlon - 139.6503).abs() < 1e-6);

        let (clat, clon) =
            parse_iso6709_location("+37.33182-122.03118+015.000/").expect("cupertino");
        assert!((clat - 37.33182).abs() < 1e-6);
        assert!((clon - (-122.03118)).abs() < 1e-6);

        assert!(parse_iso6709_location("+0.0000+0.0000/").is_none());
        assert!(parse_iso6709_location("not-a-location").is_none());
        assert!(parse_iso6709_location("+95.0000+106.0000/").is_none());

        let sample_json = serde_json::json!({
            "format": {
                "duration": "12.345",
                "tags": {
                    "creation_time": "2026-06-15T07:30:00.000000Z",
                    "location": "-6.2088+106.8456/"
                }
            },
            "streams": []
        });
        let meta = parse_ffprobe_json(&sample_json);
        assert_eq!(meta.duration_ms, Some(12_345));
        assert_eq!(
            meta.taken_at,
            Some(
                chrono::Utc
                    .with_ymd_and_hms(2026, 6, 15, 7, 30, 0)
                    .unwrap()
                    .timestamp_millis()
            )
        );
        assert!((meta.gps_lat.unwrap() - (-6.2088)).abs() < 1e-6);
        assert!((meta.gps_lon.unwrap() - 106.8456).abs() < 1e-6);
    }

    #[test]
    fn derive_ffprobe_bin_replaces_filename_cleanly() {
        assert_eq!(derive_ffprobe_bin("ffmpeg"), PathBuf::from("ffprobe"));
        assert_eq!(
            derive_ffprobe_bin("/usr/local/bin/ffmpeg"),
            PathBuf::from("/usr/local/bin/ffprobe")
        );
        assert_eq!(
            derive_ffprobe_bin("C:\\tools\\ffmpeg.exe"),
            PathBuf::from("C:\\tools\\ffprobe.exe")
        );
    }

    #[test]
    fn read_exif_meta_extracts_offset_datetime_and_gps_from_jpeg() {
        let tmp = tempfile::tempdir().unwrap();
        let jpg_path = tmp.path().join("jakarta_exif.jpg");

        // Build a minimal valid JPEG with APP1 EXIF (little-endian TIFF):
        // IFD0: ExifIFD pointer (0x8769) + GPSInfoIFD pointer (0x8825)
        // ExifIFD: DateTimeOriginal (0x9003) = "2026:06:15 14:30:00\0", OffsetTimeOriginal (0x9011) = "+07:00\0"
        // GPSIFD: GPSLatitudeRef "S\0", GPSLatitude 6/1 12/1 3168/100, GPSLongitudeRef "E\0", GPSLongitude 106/1 50/1 4416/100
        let mut tiff: Vec<u8> = Vec::new();
        // TIFF header (LE): "II", 42, IFD0 offset = 8
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&42u16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes());

        // Layout offsets:
        // IFD0 starts at 8: 2 bytes count (2) + 2*12 = 24 bytes + 4 bytes next IFD (0) = 30 bytes -> ends at 38
        let exif_ifd_off: u32 = 38;
        // ExifIFD at 38: 2 bytes count (2) + 2*12 = 24 + 4 = 30 -> ends at 68
        let gps_ifd_off: u32 = 68;
        // GPSIFD at 68: 2 bytes count (4) + 4*12 = 48 + 4 = 54 -> ends at 122
        let dt_str = b"2026:06:15 14:30:00\0"; // 20 bytes
        let off_str = b"+07:00\0"; // 7 bytes
        let dt_off: u32 = 122;
        let off_off: u32 = dt_off + dt_str.len() as u32; // 142
        let lat_vals_off: u32 = off_off + off_str.len() as u32; // 149 (24 bytes: 3 rationals)
        let lon_vals_off: u32 = lat_vals_off + 24; // 173 (24 bytes: 3 rationals)

        let push_entry = |buf: &mut Vec<u8>, tag: u16, typ: u16, count: u32, val: u32| {
            buf.extend_from_slice(&tag.to_le_bytes());
            buf.extend_from_slice(&typ.to_le_bytes());
            buf.extend_from_slice(&count.to_le_bytes());
            buf.extend_from_slice(&val.to_le_bytes());
        };

        // IFD0 (2 entries)
        tiff.extend_from_slice(&2u16.to_le_bytes());
        push_entry(&mut tiff, 0x8769, 4, 1, exif_ifd_off); // ExifIFDPointer
        push_entry(&mut tiff, 0x8825, 4, 1, gps_ifd_off); // GPSInfoIFDPointer
        tiff.extend_from_slice(&0u32.to_le_bytes()); // next IFD = 0
        assert_eq!(tiff.len() as u32, exif_ifd_off);

        // ExifIFD (2 entries)
        tiff.extend_from_slice(&2u16.to_le_bytes());
        push_entry(&mut tiff, 0x9003, 2, dt_str.len() as u32, dt_off); // DateTimeOriginal
        push_entry(&mut tiff, 0x9011, 2, off_str.len() as u32, off_off); // OffsetTimeOriginal
        tiff.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(tiff.len() as u32, gps_ifd_off);

        // GPSIFD (4 entries)
        tiff.extend_from_slice(&4u16.to_le_bytes());
        push_entry(&mut tiff, 0x0001, 2, 2, u32::from_le_bytes([b'S', 0, 0, 0])); // GPSLatitudeRef
        push_entry(&mut tiff, 0x0002, 5, 3, lat_vals_off); // GPSLatitude
        push_entry(&mut tiff, 0x0003, 2, 2, u32::from_le_bytes([b'E', 0, 0, 0])); // GPSLongitudeRef
        push_entry(&mut tiff, 0x0004, 5, 3, lon_vals_off); // GPSLongitude
        tiff.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(tiff.len() as u32, dt_off);

        // Data area
        tiff.extend_from_slice(dt_str);
        assert_eq!(tiff.len() as u32, off_off);
        tiff.extend_from_slice(off_str);
        assert_eq!(tiff.len() as u32, lat_vals_off);
        for (n, d) in [(6u32, 1u32), (12, 1), (3168, 100)] {
            tiff.extend_from_slice(&n.to_le_bytes());
            tiff.extend_from_slice(&d.to_le_bytes());
        }
        assert_eq!(tiff.len() as u32, lon_vals_off);
        for (n, d) in [(106u32, 1u32), (50, 1), (4416, 100)] {
            tiff.extend_from_slice(&n.to_le_bytes());
            tiff.extend_from_slice(&d.to_le_bytes());
        }

        // Wrap in minimal JPEG: SOI + APP1 ("Exif\0\0" + tiff) + EOI
        let mut jpeg: Vec<u8> = Vec::new();
        jpeg.extend_from_slice(&[0xFF, 0xD8]); // SOI
        let app1_len = (2 + 6 + tiff.len()) as u16;
        jpeg.extend_from_slice(&[0xFF, 0xE1]);
        jpeg.extend_from_slice(&app1_len.to_be_bytes());
        jpeg.extend_from_slice(b"Exif\0\0");
        jpeg.extend_from_slice(&tiff);
        jpeg.extend_from_slice(&[0xFF, 0xD9]); // EOI
        std::fs::write(&jpg_path, &jpeg).unwrap();

        let meta = read_exif_meta(&jpg_path);
        let expected_utc_ms = chrono::Utc
            .with_ymd_and_hms(2026, 6, 15, 7, 30, 0)
            .unwrap()
            .timestamp_millis();
        assert_eq!(meta.taken_at, Some(expected_utc_ms));
        assert!((meta.gps_lat.expect("lat") - (-6.2088)).abs() < 1e-4);
        assert!((meta.gps_lon.expect("lon") - 106.8456).abs() < 1e-4);
    }
}
