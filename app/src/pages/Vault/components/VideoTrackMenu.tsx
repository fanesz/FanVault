import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Loader2,
  Palette,
  Subtitles,
  Volume2,
} from "lucide-react";
import type { MediaAudioTrack, MediaSubtitleTrack } from "@stores/index";
import {
  formatAudioTrackLabel,
  formatSubtitleTrackLabel,
  getSubtitleOverlayStyle,
  type SubtitleBackground,
  type SubtitleColor,
  type SubtitleEdge,
  type SubtitleFontSize,
  type SubtitleStyle,
} from "../../../utils/subtitle";

export type ActiveSubtitleSelection =
  | { kind: "off" }
  | { kind: "embedded"; index: number; label: string }
  | { kind: "local"; name: string };

interface VideoTrackMenuProps {
  subtitles: MediaSubtitleTrack[];
  audioTracks: MediaAudioTrack[];
  activeSubtitle: ActiveSubtitleSelection;
  loadingSubtitle: boolean;
  loadingAudio?: boolean;
  activeAudioIndex: number | null;
  subtitleStyle: SubtitleStyle;
  placement?: "down" | "up";
  variant?: "pill" | "bar";
  onSelectOff: () => void;
  onSelectEmbeddedSubtitle: (track: MediaSubtitleTrack, label: string) => void;
  onPickLocalSubtitle: (file: File) => void;
  onSelectAudioTrack: (track: MediaAudioTrack) => void;
  onChangeSubtitleStyle: (next: SubtitleStyle) => void;
  onOpenChange?: (open: boolean) => void;
}

export function VideoTrackMenu({
  subtitles,
  audioTracks,
  activeSubtitle,
  loadingSubtitle,
  loadingAudio = false,
  activeAudioIndex,
  subtitleStyle,
  placement = "down",
  variant = "pill",
  onSelectOff,
  onSelectEmbeddedSubtitle,
  onPickLocalSubtitle,
  onSelectAudioTrack,
  onChangeSubtitleStyle,
  onOpenChange,
}: VideoTrackMenuProps) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<"main" | "style">("main");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPanel("main");
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        setPanel("main");
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const defaultAudioIdx =
    audioTracks.find((a) => a.isDefault)?.index ?? audioTracks[0]?.index ?? null;
  const effectiveAudioIdx = activeAudioIndex ?? defaultAudioIdx;

  const isSubActive = activeSubtitle.kind !== "off";
  const previewStyle = getSubtitleOverlayStyle(subtitleStyle);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (picked) {
      onPickLocalSubtitle(picked);
      setOpen(false);
      setPanel("main");
    }
  };

  return (
    <div
      ref={containerRef}
      data-no-lightbox-swipe="true"
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,text/vtt"
        className="hidden"
        onChange={handleFileChange}
      />

      <button
        type="button"
        onClick={() => {
          setOpen((v) => {
            if (v) setPanel("main");
            return !v;
          });
        }}
        title="Subtitle & Audio"
        aria-label="Subtitle dan Audio"
        aria-expanded={open}
        className={
          variant === "bar"
            ? `inline-flex h-8 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition-colors sm:h-9 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
              isSubActive || open
                ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                : "text-white/90 hover:bg-white/15 hover:text-white"
            }`
            : `inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold shadow-xl backdrop-blur-xl transition-colors sm:h-9 sm:gap-1.5 sm:px-3 sm:text-xs ${
              isSubActive || open
                ? "border-[var(--accent)]/60 bg-[var(--accent)]/90 text-white hover:bg-[var(--accent)]"
                : "border-white/20 bg-black/65 text-white/90 hover:bg-black/80 hover:text-white"
            }`
        }
      >
        {loadingSubtitle || loadingAudio ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} />
        ) : (
          <Subtitles className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
        )}
        <span className={variant === "bar" ? "hidden xs:inline sm:inline" : ""}>CC</span>
        {audioTracks.length > 1 && (
          <span className="ml-0.5 hidden border-l border-white/25 pl-1.5 text-[10px] opacity-90 sm:inline sm:text-[11px]">
            {loadingAudio ? "Memuat..." : "Audio"}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            onClick={() => {
              setOpen(false);
              setPanel("main");
            }}
            className="fixed inset-0 z-40 bg-black/45 sm:hidden"
          />
          <div
            data-no-lightbox-swipe="true"
            className={`fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-sm overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 text-white shadow-2xl backdrop-blur-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:w-[272px] sm:max-w-[calc(100vw-2rem)] ${
              placement === "up"
                ? "sm:bottom-full sm:top-auto sm:mb-2"
                : "sm:bottom-auto sm:top-full sm:mt-2"
            }`}
          >
            {panel === "main" ? (
              <div className="max-h-[min(62vh,420px)] overflow-y-auto p-1.5">
                {/* Subtitles section */}
                <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                Subtitle
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onSelectOff();
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-white/10"
                >
                  <span className={activeSubtitle.kind === "off" ? "text-white font-semibold" : "text-white/80"}>
                  Mati (Off)
                  </span>
                  {activeSubtitle.kind === "off" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.4} />
                  )}
                </button>

                {subtitles.map((sub, idx) => {
                  const label = formatSubtitleTrackLabel(sub, idx);
                  const selected =
                  activeSubtitle.kind === "embedded" && activeSubtitle.index === sub.index;
                  return (
                    <button
                      key={sub.index}
                      type="button"
                      disabled={!sub.textBased}
                      onClick={() => {
                        onSelectEmbeddedSubtitle(sub, label);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                        sub.textBased
                          ? "hover:bg-white/10"
                          : "cursor-not-allowed opacity-45"
                      }`}
                    >
                      <span className="truncate">
                        <span className={selected ? "font-semibold text-white" : "text-white/85"}>
                          {label}
                        </span>
                        {!sub.textBased && (
                          <span className="ml-1.5 text-[10px] text-white/50">({sub.codec})</span>
                        )}
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.4} />
                      )}
                    </button>
                  );
                })}

                {activeSubtitle.kind === "local" && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/10 px-2.5 py-2 text-xs">
                    <span className="truncate font-semibold text-white">
                      {activeSubtitle.name}
                    </span>
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.4} />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-white/85 transition-colors hover:bg-white/10"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-white/60" strokeWidth={1.9} />
                  <span>Pilih file subtitle (.srt / .vtt)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPanel("style")}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-white/85 transition-colors hover:bg-white/10"
                >
                  <span className="inline-flex items-center gap-2">
                    <Palette className="h-3.5 w-3.5 shrink-0 text-white/60" strokeWidth={1.9} />
                    <span>Gaya subtitle</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-white/50" strokeWidth={2} />
                </button>

                {/* Audio section */}
                {audioTracks.length > 0 && (
                  <>
                    <div className="my-1.5 border-t border-white/10" />
                    <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                      <Volume2 className="h-3 w-3" strokeWidth={2} />
                      <span>Audio</span>
                    </div>
                    {audioTracks.map((track, idx) => {
                      const label = formatAudioTrackLabel(track, idx);
                      const selected = effectiveAudioIdx === track.index;
                      return (
                        <button
                          key={track.index}
                          type="button"
                          onClick={() => {
                            if (!selected) {
                              onSelectAudioTrack(track);
                            }
                            setOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-white/10"
                        >
                          <span
                            className={`truncate ${
                              selected ? "font-semibold text-white" : "text-white/80"
                            }`}
                          >
                            {label}
                          </span>
                          {selected && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.4} />
                          )}
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            ) : (
              <div className="p-2.5">
                <button
                  type="button"
                  onClick={() => setPanel("main")}
                  className="mb-2 inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.2} />
                  <span>Gaya Subtitle</span>
                </button>

                {/* Live preview */}
                <div className="mb-3 flex h-16 items-center justify-center rounded-xl bg-gradient-to-br from-slate-700 via-zinc-800 to-stone-900 px-3 text-center">
                  <span
                    className="inline-block rounded-md font-semibold leading-snug"
                    style={{
                      color: previewStyle.color,
                      backgroundColor: previewStyle.backgroundColor,
                      padding: previewStyle.padding,
                      textShadow: previewStyle.textShadow,
                      WebkitTextStroke: previewStyle.WebkitTextStroke,
                      fontSize:
                      subtitleStyle.fontSize === "sm"
                        ? "12px"
                        : subtitleStyle.fontSize === "lg"
                          ? "16px"
                          : subtitleStyle.fontSize === "xl"
                            ? "18px"
                            : "14px",
                    }}
                  >
                  Contoh teks subtitle
                  </span>
                </div>

                <div className="space-y-2.5 text-[11px]">
                  {/* Font size */}
                  <div>
                    <div className="mb-1 font-medium text-white/60">Ukuran teks</div>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                      [
                        { id: "sm", label: "Kecil" },
                        { id: "md", label: "Normal" },
                        { id: "lg", label: "Besar" },
                        { id: "xl", label: "XL" },
                      ] as Array<{ id: SubtitleFontSize; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChangeSubtitleStyle({ ...subtitleStyle, fontSize: opt.id })
                          }
                          className={`rounded-lg py-1.5 font-medium transition-colors ${
                            subtitleStyle.fontSize === opt.id
                              ? "bg-[var(--accent)] text-white"
                              : "bg-white/10 text-white/75 hover:bg-white/15"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Background */}
                  <div>
                    <div className="mb-1 font-medium text-white/60">Latar belakang</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                      [
                        { id: "none", label: "Transparan" },
                        { id: "semi", label: "Semi" },
                        { id: "solid", label: "Gelap" },
                      ] as Array<{ id: SubtitleBackground; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChangeSubtitleStyle({ ...subtitleStyle, background: opt.id })
                          }
                          className={`rounded-lg py-1.5 font-medium transition-colors ${
                            subtitleStyle.background === opt.id
                              ? "bg-[var(--accent)] text-white"
                              : "bg-white/10 text-white/75 hover:bg-white/15"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Edge */}
                  <div>
                    <div className="mb-1 font-medium text-white/60">Efek tepi</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                      [
                        { id: "outline", label: "Outline" },
                        { id: "shadow", label: "Bayangan" },
                        { id: "none", label: "Polos" },
                      ] as Array<{ id: SubtitleEdge; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChangeSubtitleStyle({ ...subtitleStyle, edge: opt.id })
                          }
                          className={`rounded-lg py-1.5 font-medium transition-colors ${
                            subtitleStyle.edge === opt.id
                              ? "bg-[var(--accent)] text-white"
                              : "bg-white/10 text-white/75 hover:bg-white/15"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Color */}
                  <div>
                    <div className="mb-1 font-medium text-white/60">Warna teks</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                      [
                        { id: "white", label: "Putih", dot: "bg-white" },
                        { id: "yellow", label: "Kuning", dot: "bg-yellow-300" },
                        { id: "cyan", label: "Cyan", dot: "bg-cyan-300" },
                      ] as Array<{ id: SubtitleColor; label: string; dot: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChangeSubtitleStyle({ ...subtitleStyle, color: opt.id })
                          }
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
                            subtitleStyle.color === opt.id
                              ? "bg-[var(--accent)] text-white"
                              : "bg-white/10 text-white/75 hover:bg-white/15"
                          }`}
                        >
                          <span className={`h-2.5 w-2.5 rounded-full ${opt.dot} ring-1 ring-black/30`} />
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Vertical Position */}
                  <div>
                    <div className="mb-1 flex items-center justify-between font-medium text-white/60">
                      <span>Posisi vertikal</span>
                      <span className="tabular-nums text-white/85">
                        {subtitleStyle.verticalOffset === 0
                          ? "Bawah"
                          : `+${subtitleStyle.verticalOffset}%`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={subtitleStyle.verticalOffset <= 0}
                        onClick={() =>
                          onChangeSubtitleStyle({
                            ...subtitleStyle,
                            verticalOffset: Math.max(0, subtitleStyle.verticalOffset - 2),
                          })
                        }
                        aria-label="Turunkan posisi subtitle"
                        title="Turunkan"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/85 transition-colors hover:bg-white/20 disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={30}
                        step={1}
                        value={subtitleStyle.verticalOffset}
                        aria-label="Posisi vertikal subtitle"
                        onChange={(e) =>
                          onChangeSubtitleStyle({
                            ...subtitleStyle,
                            verticalOffset: Number(e.target.value),
                          })
                        }
                        className="h-1 flex-1 cursor-pointer accent-[var(--accent)]"
                      />
                      <button
                        type="button"
                        disabled={subtitleStyle.verticalOffset >= 30}
                        onClick={() =>
                          onChangeSubtitleStyle({
                            ...subtitleStyle,
                            verticalOffset: Math.min(30, subtitleStyle.verticalOffset + 2),
                          })
                        }
                        aria-label="Naikkan posisi subtitle"
                        title="Naikkan"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/85 transition-colors hover:bg-white/20 disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
