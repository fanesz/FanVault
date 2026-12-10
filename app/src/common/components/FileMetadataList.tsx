import { useEffect, useState } from "react";
import { ExternalLink, Globe, Lock, MapPin } from "lucide-react";
import type { FileItem, ThumbStatus } from "@stores/index";
import { formatBytes } from "@utils/format";
import { splitFileName } from "../../utils/filename";

export interface FileMetadataListProps {
  file: FileItem;
  effectiveLastSeenAt?: number | null;
  variant?: "dark" | "surface";
}

const COMMON_RATIOS: Array<{ w: number; h: number; value: number }> = [
  { w: 1, h: 1, value: 1 },
  { w: 4, h: 3, value: 4 / 3 },
  { w: 3, h: 4, value: 3 / 4 },
  { w: 3, h: 2, value: 3 / 2 },
  { w: 2, h: 3, value: 2 / 3 },
  { w: 16, h: 9, value: 16 / 9 },
  { w: 9, h: 16, value: 9 / 16 },
  { w: 16, h: 10, value: 16 / 10 },
  { w: 10, h: 16, value: 10 / 16 },
  { w: 5, h: 4, value: 5 / 4 },
  { w: 4, h: 5, value: 4 / 5 },
  { w: 21, h: 9, value: 21 / 9 },
];

const GEOCODE_STORAGE_KEY = "fanvault.reverseGeocode.v1";
const GEOCODE_TIMEOUT_MS = 2500;
const GEOCODE_CACHE_MAX_ENTRIES = 120;

const memoryGeocodeCache = new Map<string, string>();
const inflightGeocode = new Map<string, Promise<string | null>>();

interface NominatimAddress {
  neighbourhood?: string;
  suburb?: string;
  village?: string;
  city_district?: string;
  district?: string;
  town?: string;
  city?: string;
  county?: string;
  municipality?: string;
  state?: string;
  country?: string;
}

interface NominatimResponse {
  display_name?: string;
  address?: NominatimAddress;
}

function readStoredGeocodeCache(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(GEOCODE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function writeStoredGeocodeEntry(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    const cache = readStoredGeocodeCache();
    cache[key] = value;
    const keys = Object.keys(cache);
    if (keys.length > GEOCODE_CACHE_MAX_ENTRIES) {
      const overflow = keys.length - GEOCODE_CACHE_MAX_ENTRIES;
      for (let i = 0; i < overflow; i += 1) {
        delete cache[keys[i]];
      }
    }
    window.localStorage.setItem(GEOCODE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function getCachedPlaceName(key: string): string | null {
  const mem = memoryGeocodeCache.get(key);
  if (mem) return mem;
  const stored = readStoredGeocodeCache()[key];
  if (typeof stored === "string" && stored.trim().length > 0) {
    memoryGeocodeCache.set(key, stored);
    return stored;
  }
  return null;
}

function formatNominatimPlace(data: NominatimResponse): string | null {
  const addr = data.address;
  const parts: string[] = [];
  const pushUnique = (val?: string) => {
    const trimmed = val?.trim();
    if (!trimmed) return;
    if (!parts.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
      parts.push(trimmed);
    }
  };

  if (addr) {
    pushUnique(
      addr.city_district || addr.suburb || addr.village || addr.district || addr.neighbourhood
    );
    pushUnique(addr.city || addr.town || addr.county || addr.municipality);
    pushUnique(addr.state || addr.country);
  }

  if (parts.length > 0) {
    return parts.join(", ");
  }

  if (typeof data.display_name === "string" && data.display_name.trim()) {
    return data.display_name
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(", ");
  }

  return null;
}

async function resolvePlaceName(lat: number, lon: number): Promise<string | null> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = getCachedPlaceName(key);
  if (cached) return cached;

  const existing = inflightGeocode.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), GEOCODE_TIMEOUT_MS);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat.toFixed(5)
      )}&lon=${encodeURIComponent(lon.toFixed(5))}&accept-language=id`;
      const response = await fetch(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
        },
      });
      if (!response.ok) return null;
      const json = (await response.json()) as NominatimResponse;
      const formatted = formatNominatimPlace(json);
      if (formatted) {
        memoryGeocodeCache.set(key, formatted);
        writeStoredGeocodeEntry(key, formatted);
      }
      return formatted;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      inflightGeocode.delete(key);
    }
  })();

  inflightGeocode.set(key, task);
  return task;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function formatAspectRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "-";
  const divisor = gcd(width, height);
  const rw = Math.round(width / divisor);
  const rh = Math.round(height / divisor);
  if (rw <= 25 && rh <= 25) {
    return `${rw}:${rh}`;
  }
  const ratio = width / height;
  for (const preset of COMMON_RATIOS) {
    if (Math.abs(ratio - preset.value) / preset.value < 0.015) {
      return `${preset.w}:${preset.h}`;
    }
  }
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

function formatMegapixels(width: number, height: number): string {
  const mp = (width * height) / 1_000_000;
  return `${mp >= 1 ? mp.toFixed(1) : mp.toFixed(2)} MP`;
}

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.round(durationMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatFullDateTime(epochMs: number): string {
  try {
    const date = new Date(epochMs);
    const datePart = new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return `${datePart}, ${hh}:${mm}:${ss}`;
  } catch {
    return "-";
  }
}

function formatExactBytes(bytes: number): string {
  try {
    return `${new Intl.NumberFormat("id-ID").format(bytes)} bytes`;
  } catch {
    return `${bytes} bytes`;
  }
}

function getMediaKindLabel(kind: FileItem["mediaKind"]): string {
  if (kind === "image") return "Foto";
  if (kind === "video") return "Video";
  if (kind === "document") return "Dokumen";
  return "Lainnya";
}

function getThumbStatusMeta(
  status: ThumbStatus,
  isDark: boolean
): { label: string; dotClass: string } {
  switch (status) {
    case "ready":
      return { label: "Tersedia", dotClass: "bg-emerald-500" };
    case "pending":
      return { label: "Diproses", dotClass: "bg-amber-400" };
    case "failed":
      return { label: "Gagal", dotClass: "bg-red-500" };
    case "none":
    default:
      return { label: "Tidak ada", dotClass: isDark ? "bg-white/40" : "bg-zinc-400" };
  }
}

export function FileMetadataList({
  file,
  effectiveLastSeenAt,
  variant = "surface",
}: FileMetadataListProps) {
  const isDark = variant === "dark";
  const { stem, ext } = splitFileName(file.name);
  const mediaKindLabel = getMediaKindLabel(file.mediaKind);
  const exactBytesLabel = formatExactBytes(file.sizeBytes);
  const thumbStatusMeta = getThumbStatusMeta(file.thumbStatus, isDark);
  const resolvedLastSeenAt =
    effectiveLastSeenAt !== undefined ? effectiveLastSeenAt : file.lastSeenAt;

  const hasGps =
    file.gpsLat != null &&
    file.gpsLon != null &&
    Number.isFinite(file.gpsLat) &&
    Number.isFinite(file.gpsLon);
  const gpsKey = hasGps
    ? `${(file.gpsLat as number).toFixed(3)},${(file.gpsLon as number).toFixed(3)}`
    : null;

  const [resolvedPlace, setResolvedPlace] = useState<{ key: string; name: string } | null>(() => {
    if (!gpsKey) return null;
    const cached = getCachedPlaceName(gpsKey);
    return cached ? { key: gpsKey, name: cached } : null;
  });

  useEffect(() => {
    if (!hasGps || !gpsKey || file.gpsLat == null || file.gpsLon == null) {
      return;
    }

    const cached = getCachedPlaceName(gpsKey);
    if (cached) {
      setResolvedPlace({ key: gpsKey, name: cached });
      return;
    }

    let cancelled = false;
    void resolvePlaceName(file.gpsLat, file.gpsLon).then((name) => {
      if (!cancelled && name) {
        setResolvedPlace({ key: gpsKey, name });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [hasGps, gpsKey, file.gpsLat, file.gpsLon]);

  const placeName = gpsKey && resolvedPlace?.key === gpsKey ? resolvedPlace.name : null;

  const cardClass = isDark
    ? "rounded-xl border border-white/10 bg-white/[0.04] p-3"
    : "rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3";
  const labelClass = isDark
    ? "text-[11px] font-medium text-white/50"
    : "text-[11px] font-medium text-[var(--ink-muted)]";
  const valueClass = isDark ? "text-white" : "text-[var(--ink)]";
  const subTextClass = isDark ? "text-white/45" : "text-[var(--ink-muted)]";
  const badgeClass = isDark
    ? "border border-white/15 bg-white/10 text-white/80"
    : "border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]";
  const pillClass = isDark
    ? "bg-white/10 text-white/85"
    : "bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border border-[var(--border)]";
  const dividerClass = isDark ? "border-t border-white/10" : "border-t border-[var(--border)]";
  const tooltipClass = isDark
    ? "border border-white/15 bg-zinc-900/95 text-white"
    : "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink)]";
  const mapBtnClass = isDark
    ? "inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-white/15"
    : "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)]";

  return (
    <dl className="space-y-4 text-xs">
      {/* File Name */}
      <div className={cardClass}>
        <dt className={labelClass}>Nama file</dt>
        <dd className={`mt-1 flex flex-wrap items-baseline gap-1.5 break-all font-medium ${valueClass}`}>
          <span>{stem}</span>
          {ext && (
            <span
              className={`inline-flex shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] ${badgeClass}`}
            >
              {ext}
            </span>
          )}
        </dd>
      </div>

      {/* Type & Size */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={cardClass}>
          <dt className={labelClass}>Jenis</dt>
          <dd className={`mt-1 font-medium ${valueClass}`}>{mediaKindLabel}</dd>
        </div>

        <div className={cardClass}>
          <dt className={labelClass}>Ukuran</dt>
          <dd className="mt-1">
            <span
              tabIndex={0}
              className={`group relative inline-flex cursor-help items-center font-medium tabular-nums outline-none ${valueClass}`}
            >
              <span
                className={`border-b border-dashed ${
                  isDark ? "border-white/35" : "border-[var(--border-strong)]"
                }`}
              >
                {formatBytes(file.sizeBytes)}
              </span>
              <span
                role="tooltip"
                className={`pointer-events-none absolute right-0 bottom-full z-50 mb-2 whitespace-nowrap rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums opacity-0 shadow-xl backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-focus:opacity-100 ${tooltipClass}`}
              >
                {exactBytesLabel}
              </span>
            </span>
          </dd>
        </div>
      </div>

      {/* Uploader */}
      <div className={cardClass}>
        <dt className={labelClass}>Diunggah oleh</dt>
        <dd className={`mt-1 flex items-center gap-2 font-medium ${valueClass}`}>
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-[var(--accent)] ${
              isDark ? "bg-[var(--accent)]/20" : "bg-[var(--accent-soft)]"
            }`}
          >
            {(file.ownerName?.[0] || "?").toUpperCase()}
          </span>
          <span className="truncate">{file.ownerName || "-"}</span>
        </dd>
      </div>

      {/* MIME Type */}
      <div>
        <dt className={labelClass}>Format MIME</dt>
        <dd
          className={`mt-1 inline-block rounded-lg px-2 py-1 font-mono text-[11px] ${
            isDark
              ? "border border-white/10 bg-white/[0.05] text-white/85"
              : "border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
          }`}
        >
          {file.mimeType}
        </dd>
      </div>

      {/* Dimensions, Megapixels, Aspect Ratio */}
      {file.width && file.height && (
        <div className={cardClass}>
          <dt className={labelClass}>Dimensi</dt>
          <dd className={`mt-1 font-medium tabular-nums ${valueClass}`}>
            {file.width} × {file.height} px
          </dd>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums ${pillClass}`}>
              {formatMegapixels(file.width, file.height)}
            </span>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums ${pillClass}`}>
              Rasio {formatAspectRatio(file.width, file.height)}
            </span>
          </div>
        </div>
      )}

      {/* Video Duration */}
      {file.durationMs != null && file.durationMs > 0 && (
        <div>
          <dt className={labelClass}>Durasi</dt>
          <dd className={`mt-1 font-medium tabular-nums ${valueClass}`}>
            {formatDuration(file.durationMs)}
          </dd>
        </div>
      )}

      {/* GPS Location */}
      {hasGps && file.gpsLat != null && file.gpsLon != null && (
        <div className={cardClass}>
          <dt className={`flex items-center gap-1.5 ${labelClass}`}>
            <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.8} />
            <span>Lokasi pengambilan</span>
          </dt>
          <dd className="mt-1.5 space-y-2">
            {placeName && (
              <p className={`text-xs font-medium leading-snug ${valueClass}`}>{placeName}</p>
            )}
            <p className={`font-mono text-[11px] tabular-nums ${subTextClass}`}>
              {file.gpsLat.toFixed(5)}, {file.gpsLon.toFixed(5)}
            </p>
            <div>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${file.gpsLat},${file.gpsLon}`}
                target="_blank"
                rel="noopener noreferrer"
                className={mapBtnClass}
              >
                <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Buka di Peta</span>
                <ExternalLink className="h-3 w-3 shrink-0 opacity-75" strokeWidth={1.75} />
              </a>
            </div>
          </dd>
        </div>
      )}

      {/* Timestamps */}
      <div className={`space-y-2.5 pt-3.5 ${dividerClass}`}>
        {file.takenAt && (
          <div>
            <dt className={labelClass}>Tanggal diambil</dt>
            <dd className={`mt-0.5 font-medium tabular-nums ${valueClass}`}>
              {formatFullDateTime(file.takenAt)}
            </dd>
          </div>
        )}
        <div>
          <dt className={labelClass}>Dibuat</dt>
          <dd className={`mt-0.5 font-medium tabular-nums ${valueClass}`}>
            {formatFullDateTime(file.createdAt)}
          </dd>
        </div>
        <div>
          <dt className={labelClass}>Terakhir diubah</dt>
          <dd className={`mt-0.5 font-medium tabular-nums ${valueClass}`}>
            {formatFullDateTime(file.updatedAt)}
          </dd>
        </div>
        <div>
          <dt className={labelClass}>Terakhir dilihat</dt>
          <dd className={`mt-0.5 font-medium tabular-nums ${valueClass}`}>
            {resolvedLastSeenAt !== null
              ? formatFullDateTime(resolvedLastSeenAt)
              : "Belum pernah dilihat"}
          </dd>
        </div>
      </div>

      {/* Visibility & Thumbnail Status */}
      <div className={`grid grid-cols-2 gap-2.5 pt-3.5 ${dividerClass}`}>
        <div>
          <dt className={labelClass}>Visibilitas</dt>
          <dd className={`mt-1 flex items-center gap-1.5 font-medium ${valueClass}`}>
            {file.visibility === "public" ? (
              <Globe
                className={`h-3.5 w-3.5 ${isDark ? "text-sky-400" : "text-[var(--accent)]"}`}
              />
            ) : (
              <Lock className={`h-3.5 w-3.5 ${isDark ? "text-white/65" : "text-[var(--ink-muted)]"}`} />
            )}
            <span>{file.visibility === "public" ? "Publik" : "Pribadi"}</span>
          </dd>
          <p className={`mt-0.5 text-[10px] ${subTextClass}`}>
            {file.folderId ? "Di dalam folder" : "Folder utama"}
          </p>
        </div>

        <div>
          <dt className={labelClass}>Status thumbnail</dt>
          <dd className={`mt-1 flex items-center gap-1.5 font-medium ${valueClass}`}>
            <span className={`h-2 w-2 rounded-full ${thumbStatusMeta.dotClass}`} />
            <span>{thumbStatusMeta.label}</span>
          </dd>
        </div>
      </div>
    </dl>
  );
}
