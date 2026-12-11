const VIDEO_VOLUME_KEY = "fanvault.videoVolume";
const VIDEO_MUTED_KEY = "fanvault.videoMuted";
const VIDEO_SPEED_KEY = "fanvault.videoSpeed";
const VIDEO_PROGRESS_KEY = "fanvault.videoProgress";
const VIDEO_PROGRESS_MAX_ENTRIES = 200;
const VIDEO_PROGRESS_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
const VIDEO_RESUME_MIN_DURATION_SEC = 15;
const VIDEO_RESUME_MIN_TIME_SEC = 5;
const VIDEO_RESUME_END_MARGIN_SEC = 5;

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

interface SavedVideoProgress {
  time: number;
  duration: number;
  updatedAt: number;
}

function readAllVideoProgress(): Record<string, SavedVideoProgress> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(VIDEO_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, SavedVideoProgress>)
      : {};
  } catch {
    return {};
  }
}

function writeAllVideoProgress(map: Record<string, SavedVideoProgress>): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const freshEntries = Object.entries(map).filter(
      ([, v]) => typeof v?.updatedAt === "number" && now - v.updatedAt <= VIDEO_PROGRESS_TTL_MS
    );
    if (freshEntries.length > VIDEO_PROGRESS_MAX_ENTRIES) {
      freshEntries.sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
    }
    const trimmed = Object.fromEntries(freshEntries.slice(0, VIDEO_PROGRESS_MAX_ENTRIES));
    window.localStorage.setItem(VIDEO_PROGRESS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function readVideoProgress(fileId: string): number | null {
  const map = readAllVideoProgress();
  const now = Date.now();
  let prunedAny = false;
  for (const [k, v] of Object.entries(map)) {
    if (typeof v?.updatedAt !== "number" || now - v.updatedAt > VIDEO_PROGRESS_TTL_MS) {
      delete map[k];
      prunedAny = true;
    }
  }
  if (prunedAny) {
    writeAllVideoProgress(map);
  }

  const entry = map[fileId];
  if (!entry || !Number.isFinite(entry.time) || !Number.isFinite(entry.duration)) {
    return null;
  }
  if (
    entry.duration < VIDEO_RESUME_MIN_DURATION_SEC ||
    entry.time < VIDEO_RESUME_MIN_TIME_SEC ||
    entry.time >= entry.duration - VIDEO_RESUME_END_MARGIN_SEC
  ) {
    return null;
  }
  return entry.time;
}

export function saveVideoProgress(fileId: string, currentTime: number, duration: number): void {
  if (
    !Number.isFinite(currentTime) ||
    !Number.isFinite(duration) ||
    duration < VIDEO_RESUME_MIN_DURATION_SEC
  ) {
    return;
  }
  const map = readAllVideoProgress();
  if (currentTime >= duration * 0.95 || duration - currentTime < VIDEO_RESUME_END_MARGIN_SEC) {
    if (fileId in map) {
      delete map[fileId];
      writeAllVideoProgress(map);
    }
    return;
  }
  if (currentTime < VIDEO_RESUME_MIN_TIME_SEC) {
    return;
  }
  map[fileId] = {
    time: Math.floor(currentTime),
    duration: Math.floor(duration),
    updatedAt: Date.now(),
  };
  writeAllVideoProgress(map);
}

export function clearVideoProgress(fileId: string): void {
  const map = readAllVideoProgress();
  if (fileId in map) {
    delete map[fileId];
    writeAllVideoProgress(map);
  }
}

export function formatVideoTimestamp(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const safe = Math.floor(totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

export function readSavedMediaVolume(): { volume: number; muted: boolean } {
  if (typeof window === "undefined") return { volume: 1, muted: false };
  try {
    const rawVol = window.localStorage.getItem(VIDEO_VOLUME_KEY);
    const parsedVol = rawVol !== null ? Number(rawVol) : 1;
    const volume =
      Number.isFinite(parsedVol) && parsedVol >= 0 && parsedVol <= 1 ? parsedVol : 1;
    const muted = window.localStorage.getItem(VIDEO_MUTED_KEY) === "1";
    return { volume, muted };
  } catch {
    return { volume: 1, muted: false };
  }
}

export function saveMediaVolume(volume: number, muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (Number.isFinite(volume) && volume >= 0 && volume <= 1) {
      window.localStorage.setItem(VIDEO_VOLUME_KEY, String(Number(volume.toFixed(3))));
    }
    window.localStorage.setItem(VIDEO_MUTED_KEY, muted ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

export function readSavedPlaybackRate(): number {
  if (typeof window === "undefined") return 1;
  try {
    const raw = window.localStorage.getItem(VIDEO_SPEED_KEY);
    const parsed = raw !== null ? Number(raw) : 1;
    return PLAYBACK_SPEEDS.includes(parsed as (typeof PLAYBACK_SPEEDS)[number]) ? parsed : 1;
  } catch {
    return 1;
  }
}

export function savePlaybackRate(rate: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIDEO_SPEED_KEY, String(rate));
  } catch {
    // ignore storage errors
  }
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPhone|iPad|iPod/i.test(ua) || (ua.includes("Mac") && navigator.maxTouchPoints > 1);
}
