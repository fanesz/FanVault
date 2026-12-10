import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  File,
  FileText,
  Folder,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { confirmDialog } from "@components/confirmStore";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  buildTrashThumbUrl,
  getApiErrorMessage,
  useAdminTrash,
  useEmptyTrashMutation,
  usePurgeTrashMutation,
  useRestoreTrashMutation,
} from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";
import { motion } from "motion/react";

function remainingDays(expiresAt: number): number {
  const diff = expiresAt - Date.now();
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}

export default function TrashPage() {
  const navigate = useNavigate();
  const { data, isLoading, error } = useAdminTrash();
  const { trigger: restoreTrash, isMutating: isRestoring } = useRestoreTrashMutation();
  const { trigger: purgeTrash, isMutating: isPurging } = usePurgeTrashMutation();
  const { trigger: emptyTrash, isMutating: isEmptying } = useEmptyTrashMutation();

  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(() => new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(() => new Set());

  const folders = useMemo(() => data?.folders ?? [], [data?.folders]);
  const files = useMemo(() => data?.files ?? [], [data?.files]);
  const totalSelected = selectedFileIds.size + selectedFolderIds.size;
  const totalItems = folders.length + files.length;

  const toggleFile = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolder = (id: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
  };

  const handleRestore = async (fileIds: string[], folderIds: string[]) => {
    try {
      await restoreTrash({ fileIds, folderIds });
      toast.success("Item berhasil dipulihkan");
      clearSelection();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal memulihkan item"));
    }
  };

  const handlePurge = async (fileIds: string[], folderIds: string[], label: string) => {
    const ok = await confirmDialog({
      title: `Hapus permanen ${label}?`,
      description: "Data fisik akan dihapus dari disk server dan tidak dapat dikembalikan.",
      confirmLabel: "Hapus Permanen",
      variant: "danger",
    });
    if (!ok) return;

    try {
      await purgeTrash({ fileIds, folderIds });
      toast.success("Item dihapus permanen");
      clearSelection();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus permanen"));
    }
  };

  const handleEmptyTrash = async () => {
    if (totalItems === 0) return;
    const ok = await confirmDialog({
      title: "Kosongkan seluruh Kotak Sampah?",
      description: `Semua ${totalItems} item (${formatBytes(data?.totalBytes ?? 0)}) akan dihapus permanen dari disk server.`,
      confirmLabel: "Kosongkan",
      variant: "danger",
    });
    if (!ok) return;

    try {
      await emptyTrash();
      toast.success("Kotak sampah dikosongkan");
      clearSelection();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal mengosongkan kotak sampah"));
    }
  };

  const busy = isRestoring || isPurging || isEmptying;

  const headerContent = (
    <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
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
          <h1 className="text-base font-semibold">Kotak Sampah</h1>
          <p className="text-xs text-[var(--ink-muted)]">
            Khusus Admin • Dihapus otomatis setelah {data?.retentionDays ?? 30} hari
          </p>
        </div>
      </div>

      {totalItems > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleEmptyTrash()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--danger-soft)] px-3 text-xs font-semibold text-[var(--danger)] transition-colors hover:opacity-90 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>Kosongkan</span>
        </button>
      )}
    </div>
  );

  return (
    <AppShell activeNav="trash" headerContent={headerContent}>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-4xl space-y-5"
      >
        {error && (
          <div className="rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm font-medium text-[var(--danger)]">
            {getApiErrorMessage(error, "Gagal memuat kotak sampah")}
          </div>
        )}

        {/* Summary & Bulk Action Bar */}
        <div className="glass-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
          <div className="text-xs tabular-nums text-[var(--ink-secondary)]">
            <span className="font-semibold text-[var(--ink)]">{totalItems} item</span> • Total{" "}
            <span className="font-semibold text-[var(--ink)]">
              {formatBytes(data?.totalBytes ?? 0)}
            </span>
          </div>

          {totalSelected > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium tabular-nums text-[var(--ink-muted)]">
                {totalSelected} dipilih
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleRestore(
                    Array.from(selectedFileIds),
                    Array.from(selectedFolderIds)
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 text-xs font-medium text-[var(--accent)]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Pulihkan</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handlePurge(
                    Array.from(selectedFileIds),
                    Array.from(selectedFolderIds),
                    `${totalSelected} item`
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--danger-soft)] px-2.5 text-xs font-medium text-[var(--danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Hapus permanen</span>
              </button>
              <button
                type="button"
                onClick={clearSelection}
                className="h-8 rounded-lg bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--ink)]"
              >
                Batal
              </button>
            </div>
          ) : totalItems > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSelectedFileIds(new Set(files.map((f) => f.id)));
                setSelectedFolderIds(new Set(folders.map((f) => f.id)));
              }}
              className="h-8 rounded-lg bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
            >
              Pilih semua
            </button>
          ) : null}
        </div>

        {isLoading && !data ? (
          <div className="py-12 text-center text-sm text-[var(--ink-muted)]">Memuat</div>
        ) : totalItems === 0 ? (
          <div className="glass-surface flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
              <Trash2 className="h-6 w-6" strokeWidth={1.6} />
            </div>
            <p className="mt-4 text-sm font-semibold text-[var(--ink)]">Kotak sampah kosong</p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              File dan folder yang dihapus pengguna akan disimpan di sini selama 30 hari
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {folders.map((folder) => {
              const selected = selectedFolderIds.has(folder.id);
              const daysLeft = remainingDays(folder.expiresAt);
              return (
                <div
                  key={folder.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl p-3 transition-colors ${
                    selected
                      ? "border border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "glass-card"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => toggleFolder(folder.id)}
                      aria-label={`Pilih ${folder.name}`}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                          : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-transparent"
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    </button>

                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Folder className="h-5 w-5" strokeWidth={1.6} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--ink)]">
                        {folder.name}
                      </div>
                      <div className="mt-0.5 text-xs tabular-nums text-[var(--ink-muted)]">
                        {folder.itemCount} item • {formatBytes(folder.totalSizeBytes)} • Sisa{" "}
                        {daysLeft} hari
                        {folder.deletedByName ? ` • oleh ${folder.deletedByName}` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestore([], [folder.id])}
                      title="Pulihkan"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span className="hidden sm:inline">Pulihkan</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePurge([], [folder.id], folder.name)}
                      title="Hapus permanen"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] hover:opacity-90"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.6} />
                    </button>
                  </div>
                </div>
              );
            })}

            {files.map((file) => {
              const selected = selectedFileIds.has(file.id);
              const daysLeft = remainingDays(file.expiresAt);
              const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
              return (
                <div
                  key={file.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl p-3 transition-colors ${
                    selected
                      ? "border border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "glass-card"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => toggleFile(file.id)}
                      aria-label={`Pilih ${file.name}`}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                          : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-transparent"
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    </button>

                    <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
                      {isVisual && file.thumbStatus !== "none" ? (
                        <>
                          <ThumbHashCanvas
                            hash={file.thumbhash}
                            className="absolute inset-0 h-full w-full"
                          />
                          <img
                            src={buildTrashThumbUrl(file.id)}
                            alt={file.name}
                            loading="lazy"
                            className="relative h-full w-full object-cover"
                          />
                        </>
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--accent)]">
                          {file.mediaKind === "document" ? (
                            <FileText className="h-5 w-5" strokeWidth={1.6} />
                          ) : (
                            <File className="h-5 w-5" strokeWidth={1.6} />
                          )}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--ink)]">
                        {file.name}
                      </div>
                      <div className="mt-0.5 text-xs tabular-nums text-[var(--ink-muted)]">
                        {formatBytes(file.sizeBytes)} • Dihapus {formatShortDate(file.deletedAt)} •
                        Sisa {daysLeft} hari
                        {file.deletedByName ? ` • oleh ${file.deletedByName}` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestore([file.id], [])}
                      title="Pulihkan"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span className="hidden sm:inline">Pulihkan</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePurge([file.id], [], file.name)}
                      title="Hapus permanen"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] hover:opacity-90"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.6} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </motion.div>
    </AppShell>
  );
}
