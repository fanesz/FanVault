import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BarChart3,
  Check,
  Clock,
  Eye,
  EyeOff,
  File,
  FileText,
  Film,
  Folder,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { confirmDialog } from "@components/confirmStore";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  getApiErrorMessage,
  useAdminInsights,
  useBulkDeleteFilesMutation,
  useCachedMedia,
  type AdminFileInsight,
  type AdminInsightsMode,
} from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";
import { motion } from "motion/react";

const exactBytesFormatter = new Intl.NumberFormat("id-ID");

function formatExactBytes(bytes: number): string {
  return `${exactBytesFormatter.format(bytes)} bytes`;
}

function getLocationLabel(file: AdminFileInsight): string {
  if (file.folderName) return file.folderName;
  return file.visibility === "public" ? "Publik" : "Pribadi";
}

function InsightFileRow({
  file,
  selected,
  disabled,
  onToggle,
  onDeleteSingle,
}: {
  file: AdminFileInsight;
  selected: boolean;
  disabled: boolean;
  onToggle: () => void;
  onDeleteSingle: () => void;
}) {
  const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
  const { url: thumbUrl } = useCachedMedia(
    isVisual ? file.id : null,
    "thumb",
    file.thumbStatus
  );
  const locationLabel = getLocationLabel(file);

  return (
    <div
      className={`flex flex-col gap-3 rounded-2xl p-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
        selected
          ? "border border-[var(--accent)] bg-[var(--accent-soft)]/70"
          : "glass-card"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={selected}
          aria-label={`Pilih ${file.name}`}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
            selected
              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-transparent hover:border-[var(--accent)]"
          }`}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
        </button>

        {/* Thumbnail */}
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
          {isVisual && file.thumbStatus !== "none" ? (
            <>
              <ThumbHashCanvas
                hash={file.thumbhash}
                className="absolute inset-0 h-full w-full"
              />
              {thumbUrl && (
                <img
                  src={thumbUrl}
                  alt={file.name}
                  loading="lazy"
                  className="relative h-full w-full object-cover"
                />
              )}
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--accent)]">
              {file.mediaKind === "document" ? (
                <FileText className="h-5 w-5" strokeWidth={1.6} />
              ) : file.mediaKind === "video" ? (
                <Film className="h-5 w-5" strokeWidth={1.6} />
              ) : file.mediaKind === "image" ? (
                <ImageIcon className="h-5 w-5" strokeWidth={1.6} />
              ) : (
                <File className="h-5 w-5" strokeWidth={1.6} />
              )}
            </div>
          )}
        </div>

        {/* Name, Uploader & Location */}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-[var(--ink)]">{file.name}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-muted)]">
            <span className="inline-flex min-w-0 items-center gap-1">
              <User className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                Diunggah oleh{" "}
                <span className="font-medium text-[var(--ink-secondary)]">
                  {file.ownerName || "-"}
                </span>
              </span>
            </span>

            <span className="inline-flex min-w-0 items-center gap-1">
              {file.folderName ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.6} />
              ) : file.visibility === "public" ? (
                <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.6} />
              ) : (
                <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              )}
              <span className="truncate text-[var(--ink-secondary)]">{locationLabel}</span>
            </span>

            <span className="tabular-nums">Unggah {formatShortDate(file.createdAt)}</span>
          </div>
        </div>
      </div>

      {/* Size (with custom CSS exact-bytes popover, NO native title) + Last Seen + Quick Trash */}
      <div className="flex shrink-0 items-center justify-between gap-3 pl-9 sm:justify-end sm:pl-0">
        <div className="flex flex-col items-start gap-0.5 sm:items-end">
          <span
            tabIndex={0}
            className="group relative inline-flex cursor-default items-center rounded-md text-xs font-semibold tabular-nums text-[var(--ink)] outline-none"
          >
            <span>{formatBytes(file.sizeBytes)}</span>
            <span className="pointer-events-none absolute bottom-full right-0 z-20 mb-1.5 whitespace-nowrap rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink)] opacity-0 shadow-lg backdrop-blur-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              {formatExactBytes(file.sizeBytes)}
            </span>
          </span>

          {file.lastSeenAt ? (
            <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-[var(--ink-muted)]">
              <Eye className="h-3 w-3 shrink-0" strokeWidth={1.7} />
              <span>Dilihat {formatShortDate(file.lastSeenAt)}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <EyeOff className="h-3 w-3 shrink-0" strokeWidth={1.7} />
              <span>Belum pernah dilihat</span>
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={onDeleteSingle}
          aria-label={`Pindahkan ${file.name} ke kotak sampah`}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>
    </div>
  );
}

export default function InsightsPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<AdminInsightsMode>("stale");
  const { data, isLoading, error, mutate } = useAdminInsights(mode);
  const { trigger: bulkDeleteFiles, isMutating: isDeleting } = useBulkDeleteFilesMutation();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const files = useMemo(() => data?.files ?? [], [data?.files]);

  const fileSizeMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of files) {
      map.set(f.id, f.sizeBytes);
    }
    return map;
  }, [files]);

  const activeSelectedIds = useMemo(() => {
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (fileSizeMap.has(id)) next.add(id);
    }
    return next;
  }, [selectedIds, fileSizeMap]);

  const selectedBytes = useMemo(() => {
    let sum = 0;
    for (const id of activeSelectedIds) {
      sum += fileSizeMap.get(id) ?? 0;
    }
    return sum;
  }, [activeSelectedIds, fileSizeMap]);

  const handleModeChange = (nextMode: AdminInsightsMode) => {
    setMode(nextMode);
    setSelectedIds(new Set());
  };

  const toggleFile = (fileId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const handleMoveToTrash = async (ids: string[], bytes: number, label: string) => {
    if (ids.length === 0) return;

    const ok = await confirmDialog({
      title: `Pindahkan ${label} ke Kotak Sampah?`,
      description: `Total ${formatBytes(bytes)} akan dipindahkan ke Kotak Sampah selama 30 hari dan dapat dipulihkan jika dibutuhkan.`,
      confirmLabel: "Pindahkan ke Sampah",
      variant: "danger",
    });
    if (!ok) return;

    try {
      await bulkDeleteFiles(ids);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      toast.success(`${ids.length} file dipindahkan ke Kotak Sampah`);
      await mutate();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal memindahkan file ke Kotak Sampah"));
    }
  };

  const headerContent = (
    <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate("/")}
          aria-label="Kembali"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] transition-colors hover:bg-[var(--bg-subtle)] lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>
        <div>
          <h1 className="text-base font-semibold">Analisis File</h1>
          <p className="text-xs text-[var(--ink-muted)]">
            Khusus Admin • Pantau file jarang dilihat dan file terbesar
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void mutate()}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
      >
        <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
        <span className="hidden sm:inline">Muat ulang</span>
      </button>
    </div>
  );

  return (
    <AppShell activeNav="insights" headerContent={headerContent}>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-5xl space-y-5"
      >
        {error && (
          <div className="rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm font-medium text-[var(--danger)]">
            {getApiErrorMessage(error, "Gagal memuat analisis file")}
          </div>
        )}

        {/* Segmented Tabs + Summary & Bulk Action Bar */}
        <section className="glass-surface space-y-3 rounded-2xl p-4">
          <div
            role="tablist"
            aria-label="Mode analisis file"
            className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1 sm:inline-grid sm:w-auto sm:min-w-[320px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "stale"}
              onClick={() => handleModeChange("stale")}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                mode === "stale"
                  ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Jarang Dilihat</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "largest"}
              onClick={() => handleModeChange("largest")}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                mode === "largest"
                  ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Terbesar</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
            <div className="text-xs tabular-nums text-[var(--ink-secondary)]">
              <span className="font-semibold text-[var(--ink)]">{files.length} file</span> • Total{" "}
              <span className="font-semibold text-[var(--ink)]">
                {formatBytes(data?.totalBytes ?? 0)}
              </span>
              <span className="hidden text-[var(--ink-muted)] sm:inline">
                {" "}
                •{" "}
                {mode === "stale"
                  ? "Diurutkan dari belum pernah / paling lama tidak dibuka"
                  : "Diurutkan dari ukuran file terbesar"}
              </span>
            </div>

            {activeSelectedIds.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium tabular-nums text-[var(--ink-muted)]">
                  {activeSelectedIds.size} dipilih ({formatBytes(selectedBytes)})
                </span>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() =>
                    void handleMoveToTrash(
                      Array.from(activeSelectedIds),
                      selectedBytes,
                      `${activeSelectedIds.size} file`
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--danger)] px-3 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>Pindahkan ke Sampah ({activeSelectedIds.size})</span>
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setSelectedIds(new Set())}
                  className="h-8 rounded-lg bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
                >
                  Batal
                </button>
              </div>
            ) : files.length > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set(files.map((f) => f.id)))}
                className="h-8 rounded-lg bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
              >
                Pilih semua
              </button>
            ) : null}
          </div>
        </section>

        {/* File List */}
        {isLoading && !data ? (
          <div className="py-14 text-center text-sm text-[var(--ink-muted)]">
            Memuat analisis file...
          </div>
        ) : files.length === 0 ? (
          <div className="glass-surface flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
              <BarChart3 className="h-6 w-6" strokeWidth={1.6} />
            </div>
            <p className="mt-4 text-sm font-semibold text-[var(--ink)]">Belum ada file</p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Unggah foto, video, atau dokumen untuk mulai melihat analisis penyimpanan
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {files.map((file) => (
              <InsightFileRow
                key={file.id}
                file={file}
                selected={activeSelectedIds.has(file.id)}
                disabled={isDeleting}
                onToggle={() => toggleFile(file.id)}
                onDeleteSingle={() =>
                  void handleMoveToTrash([file.id], file.sizeBytes, file.name)
                }
              />
            ))}
          </div>
        )}
      </motion.div>
    </AppShell>
  );
}
