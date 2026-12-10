import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Check,
  Columns2,
  CopyCheck,
  File,
  FileText,
  Film,
  Folder,
  Globe,
  Image as ImageIcon,
  Lock,
  Maximize2,
  RefreshCw,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { confirmDialog } from "@components/confirmStore";
import { ModalSheet } from "@components/ModalSheet";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  getApiErrorMessage,
  useAdminDuplicates,
  useBulkDeleteFilesMutation,
  useCachedMedia,
  type AdminFileInsight,
  type DuplicateGroup,
} from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";
import { motion } from "motion/react";

const exactBytesFormatter = new Intl.NumberFormat("id-ID");

function formatExactBytes(bytes: number): string {
  return `${exactBytesFormatter.format(bytes)} bytes`;
}

function formatDateTime(epochMs: number): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(epochMs));
  } catch {
    return formatShortDate(epochMs);
  }
}

function getLocationLabel(file: AdminFileInsight): string {
  if (file.folderName) return file.folderName;
  return file.visibility === "public" ? "Ruang Publik" : "Ruang Pribadi";
}

function FileFallbackIcon({ mediaKind, size = "md" }: { mediaKind: AdminFileInsight["mediaKind"]; size?: "md" | "lg" }) {
  const cls = size === "lg" ? "h-10 w-10" : "h-7 w-7";
  if (mediaKind === "document") return <FileText className={cls} strokeWidth={1.5} />;
  if (mediaKind === "video") return <Film className={cls} strokeWidth={1.5} />;
  if (mediaKind === "image") return <ImageIcon className={cls} strokeWidth={1.5} />;
  return <File className={cls} strokeWidth={1.5} />;
}

function DuplicateFileCard({
  file,
  index,
  selected,
  onToggle,
}: {
  file: AdminFileInsight;
  index: number;
  selected: boolean;
  onToggle: () => void;
}) {
  const isOriginal = index === 0;
  const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
  const { url: thumbUrl } = useCachedMedia(
    isVisual ? file.id : null,
    "thumb",
    file.thumbStatus
  );
  const locationLabel = getLocationLabel(file);

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-2xl border transition-colors ${
        selected
          ? "border-[var(--danger)]/60 bg-[var(--danger-soft)]/30"
          : "glass-card border-[var(--border)]"
      }`}
    >
      {/* Thumbnail Preview */}
      <div className="relative h-36 w-full overflow-hidden bg-[var(--bg-elevated)]">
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
          <div className="flex h-full w-full items-center justify-center text-[var(--accent)]/80">
            <FileFallbackIcon mediaKind={file.mediaKind} />
          </div>
        )}

        {/* Top-left Origin Badge */}
        <div className="absolute left-2.5 top-2.5">
          {isOriginal ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-xs backdrop-blur-xs">
              <Sparkles className="h-3 w-3" strokeWidth={2} />
              <span>Asli pertama</span>
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
              Salinan #{index + 1}
            </span>
          )}
        </div>

        {/* Top-right Selection Checkbox */}
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={selected}
          aria-label={selected ? `Batalkan hapus ${file.name}` : `Pilih ${file.name} untuk dihapus`}
          className={`absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full border shadow-xs transition-colors ${
            selected
              ? "border-[var(--danger)] bg-[var(--danger)] text-white"
              : "border-white/50 bg-black/45 text-transparent backdrop-blur-xs hover:bg-black/65"
          }`}
        >
          <Check className="h-4 w-4" strokeWidth={2.5} />
        </button>
      </div>

      {/* Metadata Details */}
      <div className="flex flex-1 flex-col justify-between gap-3 p-3">
        <div className="space-y-2">
          <div className="truncate text-sm font-semibold text-[var(--ink)]">{file.name}</div>

          <div className="space-y-1 text-xs text-[var(--ink-muted)]">
            <div className="flex items-center gap-1.5">
              {file.folderName ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.7} />
              ) : file.visibility === "public" ? (
                <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.7} />
              ) : (
                <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" strokeWidth={1.7} />
              )}
              <span className="truncate text-[var(--ink-secondary)]">{locationLabel}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <User className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" strokeWidth={1.7} />
              <span className="truncate">
                Diunggah oleh{" "}
                <span className="font-medium text-[var(--ink-secondary)]">
                  {file.ownerName || "-"}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>{formatShortDate(file.createdAt)}</span>
              </span>
              {file.width && file.height ? (
                <span className="inline-flex items-center gap-1">
                  <Maximize2 className="h-3 w-3 shrink-0" strokeWidth={1.7} />
                  <span>
                    {file.width} × {file.height}
                  </span>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Footer: Size + Status Toggle */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
          <span className="group relative inline-flex cursor-default items-center text-xs font-semibold tabular-nums text-[var(--ink)]">
            <span>{formatBytes(file.sizeBytes)}</span>
            <span className="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 whitespace-nowrap rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ink)] opacity-0 shadow-lg backdrop-blur-md transition-opacity group-hover:opacity-100">
              {formatExactBytes(file.sizeBytes)}
            </span>
          </span>

          <button
            type="button"
            onClick={onToggle}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
              selected
                ? "bg-[var(--danger)] text-white hover:opacity-90"
                : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--border)] hover:text-[var(--ink)]"
            }`}
          >
            {selected ? (
              <>
                <Trash2 className="h-3 w-3" strokeWidth={2} />
                <span>Akan dihapus</span>
              </>
            ) : (
              <span>Dipertahankan</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function ComparePreviewPane({
  file,
  index,
  selected,
  onToggle,
}: {
  file: AdminFileInsight;
  index: number;
  selected: boolean;
  onToggle: () => void;
}) {
  const isOriginal = index === 0;
  const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
  const { url: previewUrl } = useCachedMedia(
    isVisual ? file.id : null,
    "preview",
    file.thumbStatus
  );
  const { url: thumbUrl } = useCachedMedia(
    isVisual && !previewUrl ? file.id : null,
    "thumb",
    file.thumbStatus
  );
  const imgSrc = previewUrl || thumbUrl;

  return (
    <div
      className={`overflow-hidden rounded-2xl border ${
        selected ? "border-[var(--danger)]/60" : "border-[var(--border)]"
      } bg-[var(--bg-elevated)]`}
    >
      <div className="relative flex h-56 items-center justify-center overflow-hidden bg-black/85 sm:h-64">
        {isVisual && file.thumbStatus !== "none" ? (
          <>
            <ThumbHashCanvas
              hash={file.thumbhash}
              className="absolute inset-0 h-full w-full opacity-50"
            />
            {imgSrc && (
              <img
                src={imgSrc}
                alt={file.name}
                className="relative max-h-full max-w-full object-contain"
              />
            )}
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 text-white/75">
            <FileFallbackIcon mediaKind={file.mediaKind} size="lg" />
            <span className="text-xs">{file.mimeType}</span>
          </div>
        )}

        <div className="absolute left-2.5 top-2.5">
          {isOriginal ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              <Sparkles className="h-3 w-3" strokeWidth={2} />
              <span>Asli pertama</span>
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-medium text-white">
              Salinan #{index + 1}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[var(--ink)]">{file.name}</div>
          <div className="truncate text-[11px] text-[var(--ink-muted)]">
            {getLocationLabel(file)} • {file.ownerName || "-"}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
            selected
              ? "bg-[var(--danger)] text-white"
              : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--border)]"
          }`}
        >
          {selected ? "Akan dihapus" : "Dipertahankan"}
        </button>
      </div>
    </div>
  );
}

function CompareDuplicatesModal({
  group,
  selectedIds,
  onToggleFile,
  onClose,
}: {
  group: DuplicateGroup | null;
  selectedIds: Set<string>;
  onToggleFile: (fileId: string) => void;
  onClose: () => void;
}) {
  const [pairIndices, setPairIndices] = useState<[number, number]>([0, 1]);

  const files = group?.files ?? [];
  const leftIdx = pairIndices[0] < files.length ? pairIndices[0] : 0;
  const rightIdx =
    pairIndices[1] < files.length && pairIndices[1] !== leftIdx
      ? pairIndices[1]
      : files.length > 1
        ? leftIdx === 0
          ? 1
          : 0
        : 0;

  const leftFile = files[leftIdx];
  const rightFile = files[rightIdx];

  const comparisonRows =
    leftFile && rightFile
      ? [
        { label: "Nama", left: leftFile.name, right: rightFile.name },
        {
          label: "Lokasi",
          left: getLocationLabel(leftFile),
          right: getLocationLabel(rightFile),
        },
        {
          label: "Pengunggah",
          left: leftFile.ownerName || "-",
          right: rightFile.ownerName || "-",
        },
        {
          label: "Tanggal Unggah",
          left: formatDateTime(leftFile.createdAt),
          right: formatDateTime(rightFile.createdAt),
        },
        {
          label: "Dimensi",
          left:
              leftFile.width && leftFile.height
                ? `${leftFile.width} × ${leftFile.height} px`
                : "-",
          right:
              rightFile.width && rightFile.height
                ? `${rightFile.width} × ${rightFile.height} px`
                : "-",
        },
        {
          label: "Terakhir Dilihat",
          left: leftFile.lastSeenAt
            ? formatDateTime(leftFile.lastSeenAt)
            : "Belum pernah dilihat",
          right: rightFile.lastSeenAt
            ? formatDateTime(rightFile.lastSeenAt)
            : "Belum pernah dilihat",
        },
        {
          label: "Ukuran",
          left: `${formatBytes(leftFile.sizeBytes)} (${formatExactBytes(leftFile.sizeBytes)})`,
          right: `${formatBytes(rightFile.sizeBytes)} (${formatExactBytes(rightFile.sizeBytes)})`,
        },
      ]
      : [];

  return (
    <ModalSheet
      open={Boolean(group)}
      title="Bandingkan File Duplikat"
      onClose={onClose}
      maxWidthClass="max-w-4xl"
    >
      {group && leftFile && rightFile && (
        <div className="space-y-4">
          {files.length > 2 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                <span className="shrink-0 font-medium">Kiri:</span>
                <select
                  value={leftIdx}
                  onChange={(e) => setPairIndices([Number(e.target.value), rightIdx])}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                >
                  {files.map((f, i) => (
                    <option key={f.id} value={i}>
                      {i === 0 ? "Asli pertama" : `Salinan #${i + 1}`} — {f.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                <span className="shrink-0 font-medium">Kanan:</span>
                <select
                  value={rightIdx}
                  onChange={(e) => setPairIndices([leftIdx, Number(e.target.value)])}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                >
                  {files.map((f, i) => (
                    <option key={f.id} value={i}>
                      {i === 0 ? "Asli pertama" : `Salinan #${i + 1}`} — {f.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {/* Large Side-by-Side Previews */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ComparePreviewPane
              file={leftFile}
              index={leftIdx}
              selected={selectedIds.has(leftFile.id)}
              onToggle={() => onToggleFile(leftFile.id)}
            />
            <ComparePreviewPane
              file={rightFile}
              index={rightIdx}
              selected={selectedIds.has(rightFile.id)}
              onToggle={() => onToggleFile(rightFile.id)}
            />
          </div>

          {/* Side-by-Side Metadata Comparison Table */}
          <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                  <th className="w-36 px-3 py-2 font-semibold">Metadata</th>
                  <th className="px-3 py-2 font-semibold text-[var(--ink)]">
                    {leftIdx === 0 ? "Asli pertama" : `Salinan #${leftIdx + 1}`}
                  </th>
                  <th className="px-3 py-2 font-semibold text-[var(--ink)]">
                    {rightIdx === 0 ? "Asli pertama" : `Salinan #${rightIdx + 1}`}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {comparisonRows.map((row) => {
                  const differs = row.left !== row.right;
                  return (
                    <tr key={row.label}>
                      <td className="px-3 py-2 font-medium text-[var(--ink-muted)]">
                        {row.label}
                      </td>
                      <td
                        className={`break-words px-3 py-2 tabular-nums ${
                          differs ? "font-semibold text-[var(--ink)]" : "text-[var(--ink-secondary)]"
                        }`}
                      >
                        {row.left}
                      </td>
                      <td
                        className={`break-words px-3 py-2 tabular-nums ${
                          differs ? "font-semibold text-[var(--ink)]" : "text-[var(--ink-secondary)]"
                        }`}
                      >
                        {row.right}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ModalSheet>
  );
}

export default function DuplicatesPage() {
  const navigate = useNavigate();
  const { data, isLoading, error, mutate } = useAdminDuplicates();
  const { trigger: bulkDeleteFiles, isMutating: isDeleting } = useBulkDeleteFilesMutation();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [comparingSha, setComparingSha] = useState<string | null>(null);

  const groups = useMemo(() => data?.groups ?? [], [data?.groups]);

  const fileSizeMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of groups) {
      for (const f of g.files) {
        map.set(f.id, f.sizeBytes);
      }
    }
    return map;
  }, [groups]);

  const activeSelectedIds = useMemo(() => {
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (fileSizeMap.has(id)) next.add(id);
    }
    return next;
  }, [selectedIds, fileSizeMap]);

  const selectedBytes = useMemo(() => {
    let total = 0;
    for (const id of activeSelectedIds) {
      total += fileSizeMap.get(id) ?? 0;
    }
    return total;
  }, [activeSelectedIds, fileSizeMap]);

  const comparingGroup = useMemo(
    () => (comparingSha ? groups.find((g) => g.sha256 === comparingSha) ?? null : null),
    [comparingSha, groups]
  );

  const toggleFile = (fileId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const handleSelectExcessCopies = () => {
    const excess = new Set<string>();
    for (const group of groups) {
      for (let i = 1; i < group.files.length; i++) {
        excess.add(group.files[i].id);
      }
    }
    setSelectedIds(excess);
    if (excess.size > 0) {
      toast.info(`${excess.size} salinan berlebih dipilih (salinan asli pertama dipertahankan)`);
    }
  };

  const handleDeleteSelected = async () => {
    const ids = Array.from(activeSelectedIds);
    if (ids.length === 0) return;

    const ok = await confirmDialog({
      title: `Hapus ${ids.length} file duplikat?`,
      description: `${ids.length} file (${formatBytes(selectedBytes)}) akan dipindahkan ke Kotak Sampah selama 30 hari dan dapat dipulihkan kapan saja.`,
      confirmLabel: "Pindahkan ke Sampah",
      variant: "danger",
    });
    if (!ok) return;

    try {
      await bulkDeleteFiles(ids);
      setSelectedIds(new Set());
      toast.success(`${ids.length} file duplikat dipindahkan ke Kotak Sampah`);
      await mutate();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus file duplikat"));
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
          <h1 className="text-base font-semibold">File Duplikat</h1>
          <p className="text-xs text-[var(--ink-muted)]">
            Khusus Admin • Deteksi salinan identik berdasarkan SHA-256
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
    <AppShell activeNav="duplicates" headerContent={headerContent}>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-5xl space-y-5"
      >
        {error && (
          <div className="rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm font-medium text-[var(--danger)]">
            {getApiErrorMessage(error, "Gagal memuat file duplikat")}
          </div>
        )}

        {/* Summary & Quick Action Banner */}
        <section className="glass-surface flex flex-col gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="grid grid-cols-3 gap-3 sm:flex sm:items-center sm:gap-6">
            <div>
              <div className="text-[11px] font-medium text-[var(--ink-muted)]">Grup duplikat</div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--ink)]">
                {data?.totalGroups ?? 0}
              </div>
            </div>
            <div className="border-l border-[var(--border)] pl-3 sm:pl-6">
              <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                Salinan berlebih
              </div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--ink)]">
                {data?.totalDuplicateFiles ?? 0} file
              </div>
            </div>
            <div className="border-l border-[var(--border)] pl-3 sm:pl-6">
              <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                Ruang bisa dihemat
              </div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--lan)]">
                {formatBytes(data?.totalWastedBytes ?? 0)}
              </div>
            </div>
          </div>

          {groups.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleSelectExcessCopies}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <CopyCheck className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.8} />
                <span>Pilih salinan berlebih</span>
              </button>

              {activeSelectedIds.size > 0 && (
                <>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => void handleDeleteSelected()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--danger)] px-3.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                    <span>Hapus terpilih ({activeSelectedIds.size})</span>
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setSelectedIds(new Set())}
                    className="h-9 rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--border)] hover:text-[var(--ink)]"
                  >
                    Batal
                  </button>
                </>
              )}
            </div>
          )}
        </section>

        {/* Groups List */}
        {isLoading && !data ? (
          <div className="py-14 text-center text-sm text-[var(--ink-muted)]">
            Memindai file duplikat...
          </div>
        ) : groups.length === 0 ? (
          <div className="glass-surface flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--lan-soft)] text-[var(--lan)]">
              <CopyCheck className="h-6 w-6" strokeWidth={1.7} />
            </div>
            <p className="mt-4 text-sm font-semibold text-[var(--ink)]">
              Tidak ada file duplikat
            </p>
            <p className="mt-1 max-w-sm text-xs text-[var(--ink-muted)]">
              Semua file di server memiliki konten unik. Penyimpanan kamu sudah bersih dari salinan
              ganda.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <section key={group.sha256} className="glass-surface space-y-3 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span className="inline-flex items-center rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-semibold text-[var(--accent)]">
                      {group.count} salinan identik
                    </span>
                    <span className="font-medium text-[var(--ink-secondary)]">
                      {formatBytes(group.sizeBytes)} per file
                    </span>
                    <span className="inline-flex items-center rounded-lg bg-[var(--lan-soft)] px-2 py-0.5 font-semibold text-[var(--lan)]">
                      Hemat {formatBytes(group.wastedBytes)}
                    </span>
                    <span className="hidden font-mono text-[11px] text-[var(--ink-muted)] sm:inline">
                      #{group.sha256.slice(0, 8)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setComparingSha(group.sha256)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                  >
                    <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.8} />
                    <span>Bandingkan</span>
                  </button>
                </div>

                {/* Side-by-Side Comparison Grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.files.map((file, idx) => (
                    <DuplicateFileCard
                      key={file.id}
                      file={file}
                      index={idx}
                      selected={activeSelectedIds.has(file.id)}
                      onToggle={() => toggleFile(file.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </motion.div>

      <CompareDuplicatesModal
        key={comparingGroup?.sha256 ?? "closed"}
        group={comparingGroup}
        selectedIds={activeSelectedIds}
        onToggleFile={toggleFile}
        onClose={() => setComparingSha(null)}
      />
    </AppShell>
  );
}
