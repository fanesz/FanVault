import type { MediaAudioTrack, MediaSubtitleTrack } from "@stores/index";

export type SubtitleFontSize = "sm" | "md" | "lg" | "xl";
export type SubtitleBackground = "none" | "semi" | "solid";
export type SubtitleEdge = "outline" | "shadow" | "none";
export type SubtitleColor = "white" | "yellow" | "cyan";

export interface SubtitleStyle {
  fontSize: SubtitleFontSize;
  background: SubtitleBackground;
  edge: SubtitleEdge;
  color: SubtitleColor;
  /** Extra vertical lift above the default bottom position (0 to 30, in % of video height) */
  verticalOffset: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: "md",
  background: "none",
  edge: "outline",
  color: "white",
  verticalOffset: 0,
};

const SUBTITLE_STYLE_STORAGE_KEY = "fanvault.subtitleStyle";

export function readSubtitleStyle(): SubtitleStyle {
  try {
    const raw = window.localStorage.getItem(SUBTITLE_STYLE_STORAGE_KEY);
    if (!raw) return DEFAULT_SUBTITLE_STYLE;
    const parsed = JSON.parse(raw) as Partial<SubtitleStyle>;
    return {
      fontSize:
        parsed.fontSize === "sm" ||
        parsed.fontSize === "md" ||
        parsed.fontSize === "lg" ||
        parsed.fontSize === "xl"
          ? parsed.fontSize
          : DEFAULT_SUBTITLE_STYLE.fontSize,
      background:
        parsed.background === "none" ||
        parsed.background === "semi" ||
        parsed.background === "solid"
          ? parsed.background
          : DEFAULT_SUBTITLE_STYLE.background,
      edge:
        parsed.edge === "outline" ||
        parsed.edge === "shadow" ||
        parsed.edge === "none"
          ? parsed.edge
          : DEFAULT_SUBTITLE_STYLE.edge,
      color:
        parsed.color === "white" ||
        parsed.color === "yellow" ||
        parsed.color === "cyan"
          ? parsed.color
          : DEFAULT_SUBTITLE_STYLE.color,
      verticalOffset:
        typeof parsed.verticalOffset === "number" && Number.isFinite(parsed.verticalOffset)
          ? Math.min(30, Math.max(0, Math.round(parsed.verticalOffset)))
          : DEFAULT_SUBTITLE_STYLE.verticalOffset,
    };
  } catch {
    return DEFAULT_SUBTITLE_STYLE;
  }
}

export function saveSubtitleStyle(style: SubtitleStyle): void {
  try {
    window.localStorage.setItem(SUBTITLE_STYLE_STORAGE_KEY, JSON.stringify(style));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Convert raw SRT (or already-valid WebVTT) text into a clean WebVTT string.
 */
export function normalizeToWebVtt(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (/^WEBVTT\b/i.test(cleaned)) {
    return cleaned + "\n";
  }
  // Replace SRT comma milliseconds (00:01:23,456 --> 00:01:26,789) with dots
  const body = cleaned.replace(
    /(\d{1,2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*)(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
    "$1.$2$3$4.$5"
  );
  return `WEBVTT\n\n${body}\n`;
}

/**
 * Strip basic VTT/HTML formatting tags (e.g. <i>, <b>, <c.color>, {\an8}) for crisp plain-text rendering
 * while preserving line breaks.
 */
export function cleanCueText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<\/?(?:i|b|u|c(?:\.[^>]*)?|v(?:\s+[^>]*)?|lang(?:\s+[^>]*)?|font[^>]*)>/gi, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

const LANG_NAMES: Record<string, string> = {
  id: "Indonesia",
  ind: "Indonesia",
  en: "English",
  eng: "English",
  ja: "Jepang",
  jpn: "Jepang",
  ko: "Korea",
  kor: "Korea",
  zh: "Mandarin",
  zho: "Mandarin",
  chi: "Mandarin",
  ms: "Melayu",
  msa: "Melayu",
  may: "Melayu",
  fr: "Prancis",
  fre: "Prancis",
  fra: "Prancis",
  de: "Jerman",
  deu: "Jerman",
  ger: "Jerman",
  es: "Spanyol",
  spa: "Spanyol",
  ar: "Arab",
  ara: "Arab",
  th: "Thailand",
  tha: "Thailand",
  vi: "Vietnam",
  vie: "Vietnam",
};

export function formatLanguageLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const lower = code.trim().toLowerCase();
  return LANG_NAMES[lower] ?? code.toUpperCase();
}

export function formatSubtitleTrackLabel(track: MediaSubtitleTrack, idxInList: number): string {
  const lang = formatLanguageLabel(track.language);
  const title = track.title?.trim();
  const base =
    title && lang && !title.toLowerCase().includes(lang.toLowerCase())
      ? `${title} (${lang})`
      : title || lang || `Subtitle #${idxInList + 1}`;
  return track.isForced ? `${base} • Forced` : base;
}

export function formatAudioTrackLabel(track: MediaAudioTrack, idxInList: number): string {
  const lang = formatLanguageLabel(track.language);
  const title = track.title?.trim();
  const ch =
    track.channels === 6
      ? "5.1"
      : track.channels === 8
        ? "7.1"
        : track.channels === 2
          ? "Stereo"
          : track.channels === 1
            ? "Mono"
            : null;
  const base =
    title && lang && !title.toLowerCase().includes(lang.toLowerCase())
      ? `${title} (${lang})`
      : title || lang || `Audio #${idxInList + 1}`;
  const meta = [track.codec.toUpperCase(), ch].filter(Boolean).join(" ");
  return meta ? `${base} · ${meta}` : base;
}

export function getSubtitleOverlayStyle(style: SubtitleStyle): {
  fontSize: string;
  color: string;
  backgroundColor: string;
  padding: string;
  textShadow: string;
  WebkitTextStroke?: string;
} {
  const fontSize =
    style.fontSize === "sm"
      ? "clamp(13px, 1.5vw, 17px)"
      : style.fontSize === "lg"
        ? "clamp(18px, 2.3vw, 27px)"
        : style.fontSize === "xl"
          ? "clamp(22px, 2.9vw, 34px)"
          : "clamp(15px, 1.9vw, 22px)";

  const color =
    style.color === "yellow"
      ? "#fde047"
      : style.color === "cyan"
        ? "#67e8f9"
        : "#ffffff";

  const backgroundColor =
    style.background === "solid"
      ? "rgba(0, 0, 0, 0.85)"
      : style.background === "semi"
        ? "rgba(0, 0, 0, 0.55)"
        : "transparent";

  const padding = style.background === "none" ? "2px 6px" : "4px 12px";

  // Crisp YouTube-like outline / drop shadow
  const textShadow =
    style.edge === "outline"
      ? [
        "-1.5px -1.5px 0 rgba(0,0,0,0.95)",
        "1.5px -1.5px 0 rgba(0,0,0,0.95)",
        "-1.5px 1.5px 0 rgba(0,0,0,0.95)",
        "1.5px 1.5px 0 rgba(0,0,0,0.95)",
        "0 0 4px rgba(0,0,0,0.9)",
        "0 2px 6px rgba(0,0,0,0.85)",
      ].join(", ")
      : style.edge === "shadow"
        ? "0 2px 4px rgba(0,0,0,0.95), 0 4px 12px rgba(0,0,0,0.8)"
        : "none";

  return {
    fontSize,
    color,
    backgroundColor,
    padding,
    textShadow,
    WebkitTextStroke: style.edge === "outline" ? "0.4px rgba(0,0,0,0.85)" : undefined,
  };
}
