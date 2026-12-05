import type React from "react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Database,
  Folder,
  Globe,
  HardDrive,
  Lock,
  Monitor,
  Moon,
  Radar,
  RefreshCw,
  RotateCcw,
  Star,
  Sun,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { ConnectionPill } from "@components/ConnectionPill";
import { useThemeStore } from "@hooks/useTheme";
import { MovePickerModal } from "@pages/Vault/components/MovePickerModal";
import {
  clearMediaCache,
  getMediaCacheStats,
  useAuth,
  useDefaultFolderStore,
  useNetworkStore,
  useStorageStats,
} from "@stores/index";
import { formatBytes } from "@utils/format";

export default function SettingsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const preference = useThemeStore((s) => s.preference);
  const setTheme = useThemeStore((s) => s.setTheme);

  const localUrl = useNetworkStore((s) => s.localUrl);
  const remoteUrl = useNetworkStore((s) => s.remoteUrl);
  const activeUrl = useNetworkStore((s) => s.activeUrl);
  const latencyMs = useNetworkStore((s) => s.latencyMs);
  const setEndpoints = useNetworkStore((s) => s.setEndpoints);
  const probeBestEndpoint = useNetworkStore((s) => s.probeBestEndpoint);
  const discoverLanViaTauri = useNetworkStore((s) => s.discoverLanViaTauri);

  const { data: stats, isLoading: statsLoading } = useStorageStats();

  const [draftLocal, setDraftLocal] = useState(localUrl);
  const [draftRemote, setDraftRemote] = useState(remoteUrl);
  const [scanning, setScanning] = useState(false);
  const [cacheStats, setCacheStats] = useState<{ count: number; totalBytes: number } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [defaultPickerOpen, setDefaultPickerOpen] = useState(false);

  const defaultTarget = useDefaultFolderStore((s) => s.target);
  const setDefaultTarget = useDefaultFolderStore((s) => s.setDefaultTarget);

  useEffect(() => {
    void getMediaCacheStats().then(setCacheStats);
  }, []);

  const handleClearMediaCache = async () => {
    setClearingCache(true);
    try {
      await clearMediaCache();
      setCacheStats({ count: 0, totalBytes: 0 });
      toast.success("Cache media lokal dibersihkan");
    } finally {
      setClearingCache(false);
    }
  };

  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await setEndpoints(draftLocal, draftRemote);
    toast.success("Pengaturan jaringan disimpan");
  };

  const handleDiscover = async () => {
    setScanning(true);
    try {
      const found = await discoverLanViaTauri();
      if (found.length > 0) {
        setDraftLocal(found[0].url);
        toast.success(`Server lokal ditemukan: ${found[0].url}`);
      } else {
        toast.info("Server lokal tidak ditemukan otomatis");
      }
    } finally {
      setScanning(false);
    }
  };

  const totalUsedWithTrash = (stats?.totalBytes ?? 0) + (stats?.trashBytes ?? 0);
  const barDenom = Math.max(1, totalUsedWithTrash);

  const headerContent = (
    <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate("/")}
          aria-label="Kembali"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>
        <h1 className="text-base font-semibold">Pengaturan</h1>
      </div>
      <div className="lg:hidden">
        <ConnectionPill />
      </div>
    </div>
  );

  return (
    <AppShell activeNav="settings" headerContent={headerContent}>
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Theme Selector (Light / Dark / System) */}
        <section className="glass-surface rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--ink)]">Tampilan</h2>
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "light", label: "Terang", icon: Sun },
                { id: "dark", label: "Gelap", icon: Moon },
                { id: "system", label: "Sistem", icon: Monitor },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = preference === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTheme(item.id)}
                  className={`flex h-10 items-center justify-center gap-2 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.6} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Default Startup Folder (per device) */}
        <section className="glass-surface rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Star className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.7} />
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  Folder Default Saat Buka App
                </h2>
              </div>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                Otomatis dibuka langsung saat aplikasi pertama kali dijalankan di perangkat ini.
              </p>

              <div className="mt-3 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--ink)]">
                {defaultTarget?.kind === "folder" ? (
                  <>
                    <Folder className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.7} />
                    <span>{defaultTarget.folderName}</span>
                  </>
                ) : defaultTarget?.kind === "scope" ? (
                  <>
                    {defaultTarget.scope === "public" ? (
                      <Globe className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.7} />
                    ) : (
                      <Lock className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.7} />
                    )}
                    <span>{defaultTarget.label}</span>
                  </>
                ) : (
                  <span className="text-[var(--ink-muted)]">Semua File (Beranda)</span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {defaultTarget && (
                <button
                  type="button"
                  onClick={() => {
                    setDefaultTarget(null);
                    toast.info("Folder default direset ke Semua File");
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDefaultPickerOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                <Folder className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Pilih Folder</span>
              </button>
            </div>
          </div>
        </section>

        {/* Server Storage Indicator */}
        <section className="glass-surface rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold text-[var(--ink)]">Penyimpanan Server</h2>
            </div>
            {stats && (
              <span className="text-xs font-medium tabular-nums text-[var(--ink-muted)]">
                {stats.totalFiles} file • {stats.totalFolders} folder
              </span>
            )}
          </div>

          {statsLoading && !stats ? (
            <div className="py-4 text-xs text-[var(--ink-muted)]">Memuat statistik</div>
          ) : stats ? (
            <div className="space-y-4">
              <div>
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(totalUsedWithTrash)}
                  </span>
                  <span className="text-xs text-[var(--ink-muted)]">Total terpakai</span>
                </div>

                {/* Segmented proportional bar */}
                <div className="mt-2.5 flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  {stats.imagesBytes > 0 && (
                    <div
                      className="h-full bg-[var(--accent)]"
                      style={{ width: `${(stats.imagesBytes / barDenom) * 100}%` }}
                    />
                  )}
                  {stats.videosBytes > 0 && (
                    <div
                      className="h-full bg-[var(--lan)]"
                      style={{ width: `${(stats.videosBytes / barDenom) * 100}%` }}
                    />
                  )}
                  {stats.documentsBytes > 0 && (
                    <div
                      className="h-full bg-amber-500"
                      style={{ width: `${(stats.documentsBytes / barDenom) * 100}%` }}
                    />
                  )}
                  {stats.otherBytes > 0 && (
                    <div
                      className="h-full bg-[var(--ink-muted)]"
                      style={{ width: `${(stats.otherBytes / barDenom) * 100}%` }}
                    />
                  )}
                  {stats.trashBytes > 0 && (
                    <div
                      className="h-full bg-[var(--danger)]"
                      style={{ width: `${(stats.trashBytes / barDenom) * 100}%` }}
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                    <span>Foto ({stats.imagesCount})</span>
                  </div>
                  <div className="mt-1 font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(stats.imagesBytes)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--lan)]" />
                    <span>Video ({stats.videosCount})</span>
                  </div>
                  <div className="mt-1 font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(stats.videosBytes)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    <span>Dokumen ({stats.documentsCount})</span>
                  </div>
                  <div className="mt-1 font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(stats.documentsBytes)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5">
                  <div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--ink-muted)]" />
                    <span>Lainnya ({stats.otherCount})</span>
                  </div>
                  <div className="mt-1 font-semibold tabular-nums text-[var(--ink)]">
                    {formatBytes(stats.otherBytes)}
                  </div>
                </div>
              </div>

              {user?.role === "admin" && (
                <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <Trash2 className="h-4 w-4 text-[var(--danger)]" strokeWidth={1.6} />
                    <span className="text-[var(--ink-secondary)]">
                      Kotak sampah ({stats.trashCount} file •{" "}
                      <span className="font-medium tabular-nums text-[var(--ink)]">
                        {formatBytes(stats.trashBytes)}
                      </span>
                      )
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate("/admin/trash")}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Kelola
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </section>

        {/* Network Routing */}
        <section className="glass-surface rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Jaringan Home Server</h2>
            <button
              type="button"
              onClick={() => void probeBestEndpoint()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>Cek sekarang</span>
            </button>
          </div>

          <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs">
            <span className="text-[var(--ink-muted)]">Jalur aktif: </span>
            <span className="font-mono font-medium text-[var(--ink)]">{activeUrl}</span>
            {latencyMs ? (
              <span className="tabular-nums text-[var(--ink-muted)]"> ({latencyMs} ms)</span>
            ) : null}
          </div>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--ink-secondary)]">
                  Alamat lokal (Wi-Fi rumah)
                </label>
                {isTauri && (
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => void handleDiscover()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)]"
                  >
                    <Radar className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>{scanning ? "Mencari" : "Cari otomatis"}</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                value={draftLocal}
                onChange={(e) => setDraftLocal(e.target.value)}
                placeholder="http://192.168.1.100:3000"
                className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]">
                Alamat internet (di luar rumah)
              </label>
              <input
                type="text"
                value={draftRemote}
                onChange={(e) => setDraftRemote(e.target.value)}
                placeholder="https://vault.domainkamu.com"
                className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </div>

            <button
              type="submit"
              className="h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.99]"
            >
              Simpan alamat server
            </button>
          </form>
        </section>

        {/* Local Media Cache */}
        <section className="glass-surface rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                <h2 className="text-sm font-semibold text-[var(--ink)]">Cache Media Lokal</h2>
              </div>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                {cacheStats
                  ? `${cacheStats.count} item (${formatBytes(cacheStats.totalBytes)}) tersimpan untuk buka instan`
                  : "Menghitung ukuran cache"}
              </p>
            </div>
            <button
              type="button"
              disabled={clearingCache || !cacheStats || cacheStats.count === 0}
              onClick={() => void handleClearMediaCache()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" strokeWidth={1.6} />
              <span>{clearingCache ? "Membersihkan" : "Bersihkan cache"}</span>
            </button>
          </div>
        </section>
      </div>

      <MovePickerModal
        open={defaultPickerOpen}
        title="Pilih Folder Default"
        confirmLabel="Jadikan Default"
        itemLabel="folder default"
        currentFolderId={defaultTarget?.kind === "folder" ? defaultTarget.folderId : null}
        currentScope={
          defaultTarget?.kind === "folder"
            ? defaultTarget.visibility === "public"
              ? "public"
              : "private"
            : defaultTarget?.kind === "scope"
              ? defaultTarget.scope
              : "private"
        }
        onClose={() => setDefaultPickerOpen(false)}
        onConfirm={(targetFolderId, targetVisibility, folderName) => {
          if (targetFolderId && folderName) {
            setDefaultTarget({
              kind: "folder",
              folderId: targetFolderId,
              folderName,
              visibility: targetVisibility,
            });
            toast.success(`"${folderName}" dijadikan folder default`);
          } else {
            const label = targetVisibility === "public" ? "Ruang Publik" : "Ruang Pribadi";
            setDefaultTarget({
              kind: "scope",
              scope: targetVisibility,
              label,
            });
            toast.success(`${label} dijadikan tampilan default`);
          }
          setDefaultPickerOpen(false);
        }}
      />
    </AppShell>
  );
}
