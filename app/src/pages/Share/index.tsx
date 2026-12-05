import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  File as FileIcon,
  Folder,
  FolderOpen,
  Globe,
  ImagePlus,
  Loader2,
  Lock,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ConnectionPill } from "@components/ConnectionPill";
import { MovePickerModal } from "@pages/Vault/components/MovePickerModal";
import {
  consumeMobileShares,
  finalizeNativeShareCleanup,
  markStartupRedirectHandled,
  seedFromUploadedFile,
  useDefaultFolderStore,
  useRevalidateVault,
  useShareQueueStore,
  vaultService,
  type ItemVisibility,
} from "@stores/index";
import { formatBytes } from "@utils/format";

interface DestinationState {
  folderId: string | null;
  visibility: ItemVisibility;
  label: string;
  isDefault: boolean;
}

export default function SharePage() {
  const navigate = useNavigate();
  const revalidateVault = useRevalidateVault();
  const defaultTarget = useDefaultFolderStore((s) => s.target);

  const items = useShareQueueStore((s) => s.items);
  const setShareItems = useShareQueueStore((s) => s.setShareItems);
  const removeShareItem = useShareQueueStore((s) => s.removeShareItem);

  const [dest, setDest] = useState<DestinationState>(() => {
    if (defaultTarget?.kind === "folder") {
      return {
        folderId: defaultTarget.folderId,
        visibility: defaultTarget.visibility,
        label: defaultTarget.folderName,
        isDefault: true,
      };
    }
    if (defaultTarget?.kind === "scope") {
      return {
        folderId: null,
        visibility: defaultTarget.scope,
        label: defaultTarget.label,
        isDefault: true,
      };
    }
    return {
      folderId: null,
      visibility: "private",
      label: "Ruang Pribadi",
      isDefault: false,
    };
  });

  const [pickerOpen, setPickerOpen] = useState(false);
  const [phase, setPhase] = useState<"confirm" | "uploading" | "done">("confirm");
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const [failedCount, setFailedCount] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void consumeMobileShares();
  }, []);

  const totalBytes = useMemo(
    () => items.reduce((sum, item) => sum + item.file.size, 0),
    [items]
  );

  const overallPercent = useMemo(() => {
    if (items.length === 0) return 0;
    const sum = items.reduce((acc, it) => acc + (progressMap[it.id] ?? 0), 0);
    return Math.round(sum / items.length);
  }, [items, progressMap]);

  const navigateToDestination = (target: DestinationState) => {
    markStartupRedirectHandled();
    if (target.folderId) {
      navigate(`/folder/${target.folderId}`, { replace: true });
    } else if (target.visibility === "public") {
      navigate("/?scope=public", { replace: true });
    } else {
      navigate("/?scope=private", { replace: true });
    }
  };

  const handleConfirmUpload = async () => {
    if (items.length === 0 || phase === "uploading") return;

    setPhase("uploading");
    setFailedCount(0);
    setProgressMap({});

    let succeeded = 0;
    let failed = 0;

    // Upload sequentially/small concurrency so parent's mobile connection stays reliable
    for (const item of items) {
      try {
        const uploaded = await vaultService.uploadFileSmart(
          item.file,
          dest.folderId,
          dest.visibility,
          (pct) => {
            setProgressMap((prev) => ({ ...prev, [item.id]: pct }));
          }
        );
        if (uploaded?.id) {
          seedFromUploadedFile(uploaded.id, item.file);
        }
        setProgressMap((prev) => ({ ...prev, [item.id]: 100 }));
        succeeded += 1;
      } catch {
        failed += 1;
      }
    }

    setUploadedCount(succeeded);
    setFailedCount(failed);

    if (succeeded > 0) {
      void revalidateVault();
    }

    if (failed === 0) {
      await finalizeNativeShareCleanup();
      setPhase("done");
    } else {
      toast.error(`${failed} file gagal dikirim, silakan coba lagi`);
      setPhase("confirm");
    }
  };

  const handleCancel = async () => {
    await finalizeNativeShareCleanup();
    navigate("/", { replace: true });
  };

  const handleManualPick = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const picked = Array.from(list).map((file, idx) => ({
      id: `manual:${Date.now()}:${idx}:${file.name}`,
      file,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
    }));
    setShareItems(picked, "pwa");
  };

  return (
    <div className="flex min-h-screen flex-col text-[var(--ink)]">
      {/* Simple Top Bar */}
      <header className="glass-bar sticky top-0 z-30">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img src="/fanvault.svg" alt="FanVault" className="h-8 w-8 rounded-lg shadow-xs" />
            <div>
              <h1 className="text-base font-semibold leading-tight text-[var(--ink)]">
                Simpan ke FanVault
              </h1>
              <p className="text-xs text-[var(--ink-muted)]">Konfirmasi unggahan</p>
            </div>
          </div>
          <ConnectionPill />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-6 sm:px-6">
        <input
          ref={pickerInputRef}
          type="file"
          multiple
          accept="image/*,video/*,*/*"
          className="hidden"
          onChange={(e) => {
            handleManualPick(e.target.files);
            e.target.value = "";
          }}
        />

        {phase === "done" ? (
          <section className="glass-surface rounded-3xl p-7 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--lan-soft)] text-[var(--lan)]">
              <CheckCircle2 className="h-9 w-9" strokeWidth={1.8} />
            </div>
            <h2 className="mt-4 text-xl font-semibold text-[var(--ink)]">Berhasil Disimpan!</h2>
            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              {uploadedCount} file sudah masuk ke{" "}
              <span className="font-semibold text-[var(--ink)]">{dest.label}</span>
            </p>

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => navigateToDestination(dest)}
                className="inline-flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 text-base font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.99]"
              >
                <FolderOpen className="h-5 w-5" strokeWidth={1.8} />
                <span>Buka Folder &ldquo;{dest.label}&rdquo;</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  markStartupRedirectHandled();
                  navigate("/", { replace: true });
                }}
                className="h-12 w-full rounded-2xl bg-[var(--bg-subtle)] text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
              >
                Kembali ke Beranda
              </button>
            </div>
          </section>
        ) : phase === "uploading" ? (
          <section className="glass-surface rounded-3xl p-7 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Loader2 className="h-7 w-7 animate-spin" strokeWidth={1.8} />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-[var(--ink)]">
              Mengirim ke {dest.label}...
            </h2>
            <p className="mt-1 text-sm tabular-nums text-[var(--ink-muted)]">
              {overallPercent}% selesai ({items.length} file)
            </p>
            <div className="mt-5 h-3 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                style={{ width: `${Math.max(4, overallPercent)}%` }}
              />
            </div>
          </section>
        ) : items.length === 0 ? (
          <section className="glass-surface rounded-3xl p-7 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <ImagePlus className="h-7 w-7" strokeWidth={1.7} />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-[var(--ink)]">
              Belum ada foto yang dibagikan
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              Bagikan foto dari Galeri HP ke FanVault, atau pilih foto langsung dari tombol di bawah.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => pickerInputRef.current?.click()}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                <Upload className="h-4 w-4" strokeWidth={1.8} />
                <span>Pilih Foto / File</span>
              </button>
              <button
                type="button"
                onClick={() => navigate("/", { replace: true })}
                className="h-11 w-full rounded-2xl bg-[var(--bg-subtle)] text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
              >
                Kembali ke Beranda
              </button>
            </div>
          </section>
        ) : (
          <div className="space-y-4">
            {/* Preview Grid */}
            <section className="glass-surface rounded-3xl p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--ink)]">
                    {items.length} File Siap Disimpan
                  </h2>
                  <p className="text-xs tabular-nums text-[var(--ink-muted)]">
                    Total ukuran {formatBytes(totalBytes)}
                    {failedCount > 0 ? ` • ${failedCount} gagal sebelumnya` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => pickerInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--border)]"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.7} />
                  <span>Tambah</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="group relative aspect-square overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]"
                  >
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-2 text-center">
                        <FileIcon className="h-6 w-6 text-[var(--accent)]" strokeWidth={1.6} />
                        <span className="mt-1.5 w-full truncate text-[11px] font-medium text-[var(--ink)]">
                          {item.file.name}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => removeShareItem(item.id)}
                      aria-label={`Hapus ${item.file.name}`}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2.2} />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Simple Destination Card (defaults to Default Folder) */}
            <section className="glass-surface rounded-3xl p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    {dest.folderId ? (
                      <Folder className="h-6 w-6" strokeWidth={1.7} />
                    ) : dest.visibility === "public" ? (
                      <Globe className="h-6 w-6" strokeWidth={1.7} />
                    ) : (
                      <Lock className="h-6 w-6" strokeWidth={1.7} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-[var(--ink-muted)]">
                        Simpan ke folder
                      </span>
                      {dest.isDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                          <Sparkles className="h-2.5 w-2.5" />
                          <span>Default</span>
                        </span>
                      )}
                    </div>
                    <p className="truncate text-base font-semibold text-[var(--ink)]">
                      {dest.label}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="h-10 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-sm font-medium text-[var(--accent)] transition-colors hover:bg-[var(--bg-subtle)]"
                >
                  Ubah Folder
                </button>
              </div>
            </section>

            {/* Huge Simple Action Buttons */}
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleConfirmUpload()}
                className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-6 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.99]"
              >
                <Upload className="h-5 w-5" strokeWidth={2} />
                <span>Simpan {items.length} File Sekarang</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCancel()}
                className="h-12 w-full rounded-2xl bg-[var(--bg-subtle)] text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
              >
                Batal
              </button>
            </div>
          </div>
        )}
      </main>

      <MovePickerModal
        open={pickerOpen}
        title="Pilih Folder Tujuan"
        confirmLabel="Simpan ke Sini"
        itemLabel={`${items.length} file`}
        currentFolderId={dest.folderId}
        currentScope={dest.visibility === "public" ? "public" : "private"}
        onClose={() => setPickerOpen(false)}
        onConfirm={(targetFolderId, targetVisibility, folderName) => {
          setDest({
            folderId: targetFolderId,
            visibility: targetVisibility,
            label: folderName || (targetVisibility === "public" ? "Ruang Publik" : "Ruang Pribadi"),
            isDefault:
              defaultTarget?.kind === "folder"
                ? defaultTarget.folderId === targetFolderId
                : defaultTarget?.kind === "scope"
                  ? !targetFolderId && defaultTarget.scope === targetVisibility
                  : false,
          });
          setPickerOpen(false);
        }}
      />
    </div>
  );
}
