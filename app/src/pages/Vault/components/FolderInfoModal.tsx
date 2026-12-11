import { useEffect, useState } from "react";
import {
  File,
  FileText,
  Film,
  Folder,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Lock,
  User,
} from "lucide-react";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  vaultService,
  type FolderItem,
  type FolderStats,
  type MediaKind,
} from "@stores/index";
import { formatBytes, formatDateTime, formatExactBytes } from "@utils/format";

interface FolderInfoModalProps {
  folder: FolderItem | null;
  onClose: () => void;
}

const KIND_META: Record<
  MediaKind,
  { label: string; barClass: string; badgeClass: string; icon: typeof ImageIcon }
> = {
  image: {
    label: "Foto",
    barClass: "bg-sky-500",
    badgeClass: "bg-sky-500/15 text-sky-500",
    icon: ImageIcon,
  },
  video: {
    label: "Video",
    barClass: "bg-purple-500",
    badgeClass: "bg-purple-500/15 text-purple-500",
    icon: Film,
  },
  document: {
    label: "Dokumen",
    barClass: "bg-amber-500",
    badgeClass: "bg-amber-500/15 text-amber-500",
    icon: FileText,
  },
  other: {
    label: "Lainnya",
    barClass: "bg-zinc-400",
    badgeClass: "bg-zinc-500/15 text-zinc-500",
    icon: File,
  },
};

export function FolderInfoModal({ folder, onClose }: FolderInfoModalProps) {
  const [stats, setStats] = useState<FolderStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showExactBytes, setShowExactBytes] = useState(false);

  useEffect(() => {
    if (!folder) {
      setStats(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setStats(null);
    setShowExactBytes(false);

    void vaultService
      .getFolderStats(folder.id)
      .then((res) => {
        if (!cancelled) {
          setStats(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getApiErrorMessage(err, "Gagal memuat statistik folder"));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [folder]);

  const isPublic =
    folder?.effectiveMode === "public_read" || folder?.effectiveMode === "public_write";

  return (
    <ModalSheet
      open={Boolean(folder)}
      title="Info Detail Folder"
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      {folder && (
        <div className="space-y-4">
          {/* Header summary */}
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Folder className="h-5 w-5" strokeWidth={1.7} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="break-words [overflow-wrap:anywhere] text-sm font-semibold text-[var(--ink)]">{folder.name}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                    isPublic
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                  }`}
                >
                  {isPublic ? (
                    <>
                      <Globe className="h-3 w-3" strokeWidth={1.8} />
                      <span>Publik</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3 w-3" strokeWidth={1.8} />
                      <span>Pribadi</span>
                    </>
                  )}
                </span>
                {folder.ownerName && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-medium text-[var(--ink-secondary)]">
                    <User className="h-3 w-3" strokeWidth={1.8} />
                    <span>{folder.ownerName}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] py-10 text-xs font-medium text-[var(--ink-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              <span>Menghitung isi & ukuran folder...</span>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-center text-xs font-medium text-[var(--danger)]">
              {error}
            </div>
          ) : stats ? (
            <>
              {/* 3 Stat Tiles */}
              <div className="grid grid-cols-3 gap-2.5">
                <div
                  onMouseEnter={() => setShowExactBytes(true)}
                  onMouseLeave={() => setShowExactBytes(false)}
                  onClick={() => setShowExactBytes((v) => !v)}
                  className="relative cursor-default rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-center"
                >
                  <div className="text-[11px] font-medium text-[var(--ink-muted)]">Total ukuran</div>
                  <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(stats.totalBytes)}
                  </div>
                  {showExactBytes && (
                    <div className="mt-0.5 text-[10px] tabular-nums text-[var(--ink-muted)]">
                      {formatExactBytes(stats.totalBytes)}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-center">
                  <div className="text-[11px] font-medium text-[var(--ink-muted)]">Total file</div>
                  <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
                    {stats.totalFiles.toLocaleString("id-ID")}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-center">
                  <div className="text-[11px] font-medium text-[var(--ink-muted)]">Subfolder</div>
                  <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
                    {stats.totalSubfolders.toLocaleString("id-ID")}
                  </div>
                </div>
              </div>

              {/* Media Kind Composition */}
              {stats.totalFiles > 0 && stats.byKind.length > 0 && (
                <div className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
                    <span className="inline-flex items-center gap-1.5">
                      <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.8} />
                      <span>Komposisi Media</span>
                    </span>
                    <span className="text-[11px] font-normal text-[var(--ink-muted)]">
                      Termasuk subfolder
                    </span>
                  </div>

                  {/* Proportional bar */}
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    {stats.byKind.map((item) => {
                      const pct =
                        stats.totalBytes > 0
                          ? Math.max(2, (item.bytes / stats.totalBytes) * 100)
                          : (item.count / Math.max(1, stats.totalFiles)) * 100;
                      const meta = KIND_META[item.kind] ?? KIND_META.other;
                      return (
                        <div
                          key={item.kind}
                          className={`h-full ${meta.barClass}`}
                          style={{ width: `${pct}%` }}
                        />
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {stats.byKind.map((item) => {
                      const meta = KIND_META[item.kind] ?? KIND_META.other;
                      const Icon = meta.icon;
                      return (
                        <div
                          key={item.kind}
                          className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs"
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
                            <span
                              className={`flex h-5 w-5 items-center justify-center rounded-md ${meta.badgeClass}`}
                            >
                              <Icon className="h-3 w-3" strokeWidth={1.9} />
                            </span>
                            <span>{meta.label}</span>
                          </span>
                          <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                            {item.count} • {formatBytes(item.bytes)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Extension Composition */}
              {stats.byExtension.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
                    <span>Komposisi Ekstensi</span>
                    <span className="text-[11px] font-normal tabular-nums text-[var(--ink-muted)]">
                      {stats.byExtension.length} tipe
                    </span>
                  </div>
                  <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                    {stats.byExtension.map((item) => {
                      const pct =
                        stats.totalBytes > 0
                          ? Math.round((item.bytes / stats.totalBytes) * 100)
                          : Math.round((item.count / Math.max(1, stats.totalFiles)) * 100);
                      return (
                        <div key={item.ext} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold text-[var(--ink)]">
                              {item.ext}
                            </span>
                            <span className="tabular-nums text-[var(--ink-secondary)]">
                              {item.count.toLocaleString("id-ID")} file • {formatBytes(item.bytes)}{" "}
                              <span className="text-[var(--ink-muted)]">({pct}%)</span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                            <div
                              className="h-full rounded-full bg-[var(--accent)]/80"
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {stats.totalFiles === 0 && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-center text-xs text-[var(--ink-muted)]">
                  Folder ini belum memiliki file.
                </div>
              )}
            </>
          ) : null}

          {/* Timestamps */}
          <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-xs">
            <div>
              <div className="text-[11px] text-[var(--ink-muted)]">Dibuat</div>
              <div className="mt-0.5 font-medium tabular-nums text-[var(--ink)]">
                {formatDateTime(folder.createdAt)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--ink-muted)]">Terakhir diubah</div>
              <div className="mt-0.5 font-medium tabular-nums text-[var(--ink)]">
                {formatDateTime(folder.updatedAt)}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-10 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            Tutup
          </button>
        </div>
      )}
    </ModalSheet>
  );
}
