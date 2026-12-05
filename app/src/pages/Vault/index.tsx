import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  CheckSquare,
  ChevronRight,
  Folder,
  FolderPlus,
  Globe,
  Home,
  Lock,
  LogOut,
  Moon,
  MoreVertical,
  PencilLine,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BottomActionDock } from "@components/BottomActionDock";
import { ConnectionPill } from "@components/ConnectionPill";
import { DropzoneOverlay } from "@components/DropzoneOverlay";
import { UploadProgressPill } from "@components/UploadProgressPill";
import { useBulkDownload } from "@hooks/useBulkDownload";
import { useDebounce } from "@hooks/useDebounce";
import { useThemeStore } from "@hooks/useTheme";
import {
  getApiErrorMessage,
  useAuth,
  useBulkDeleteFilesMutation,
  useDeleteFolderMutation,
  useRevalidateVault,
  useUploadQueueStore,
  useVaultContents,
  type FileItem,
  type FolderItem,
  type VaultScope,
} from "@stores/index";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { motion } from "motion/react";
import { CreateFolderModal } from "./components/CreateFolderModal";
import { Lightbox } from "./components/Lightbox";
import { MediaTile } from "./components/MediaTile";
import { ShareFolderModal } from "./components/ShareFolderModal";

const SCOPE_TABS: Array<{ id: VaultScope; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "public", label: "Publik" },
  { id: "private", label: "Pribadi" },
  { id: "shared", label: "Dibagikan" },
];

function computeGridColumns(width: number): number {
  if (width < 520) return 2;
  if (width < 768) return 3;
  if (width < 1024) return 4;
  if (width < 1340) return 5;
  return 6;
}

export default function VaultPage() {
  const { folderId } = useParams<{ folderId?: string }>();
  const navigate = useNavigate();
  const activeFolderId = folderId ?? null;

  const { user, logout } = useAuth();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [scope, setScope] = useState<VaultScope>("all");
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebounce(searchInput, 260);

  const { data, isLoading, error } = useVaultContents(scope, activeFolderId, debouncedSearch);
  const revalidateVault = useRevalidateVault();
  const enqueueFiles = useUploadQueueStore((s) => s.enqueueFiles);

  const { trigger: bulkDelete, isMutating: isDeleting } = useBulkDeleteFilesMutation();
  const { trigger: deleteFolder } = useDeleteFolderMutation();
  const { downloadFiles, isDownloading } = useBulkDownload();

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIdRef = useRef<string | null>(null);

  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<FolderItem | null>(null);
  const [sharingFolder, setSharingFolder] = useState<FolderItem | null>(null);
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gridWrapperRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);

  const [gridWidth, setGridWidth] = useState(960);
  useEffect(() => {
    const el = gridWrapperRef.current;
    if (!el) return;
    setGridWidth(el.clientWidth || 960);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setGridWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset selection when navigating folders or changing scope
  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
    setOpenMenuFolderId(null);
  }, [activeFolderId, scope]);

  const folders = data?.folders ?? [];
  const files = useMemo(() => data?.files ?? [], [data?.files]);
  const breadcrumbs = data?.breadcrumbs ?? [];
  const currentFolder = data?.currentFolder ?? null;
  const canUploadHere = data?.canUploadHere ?? true;

  const cols = computeGridColumns(gridWidth);
  const gap = cols <= 2 ? 10 : 14;
  const tileSize = Math.max(120, Math.floor((gridWidth - gap * (cols - 1)) / cols));
  const rowCount = Math.ceil(files.length / cols);

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => tileSize + gap,
    overscan: 4,
  });

  const handleUploadFiles = useCallback(
    (fileList: FileList | File[]) => {
      const arr = Array.from(fileList);
      if (arr.length === 0) return;
      if (!canUploadHere) {
        toast.error("Folder ini hanya bisa dilihat");
        return;
      }
      void enqueueFiles(arr, activeFolderId, () => {
        void revalidateVault();
      });
    },
    [activeFolderId, canUploadHere, enqueueFiles, revalidateVault]
  );

  // Drag & drop across whole window
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
    };
    const onDragLeave = () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingOver(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) {
        dragDepthRef.current = 0;
        setIsDraggingOver(false);
        return;
      }
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      handleUploadFiles(e.dataTransfer.files);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [handleUploadFiles]);

  const enterSelectMode = useCallback((file: FileItem) => {
    setSelectionMode(true);
    setSelectedIds(new Set([file.id]));
    lastClickedIdRef.current = file.id;
  }, []);

  const toggleSelect = useCallback(
    (file: FileItem, shiftKey = false) => {
      setSelectionMode(true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastClickedIdRef.current) {
          const startIdx = files.findIndex((f) => f.id === lastClickedIdRef.current);
          const endIdx = files.findIndex((f) => f.id === file.id);
          if (startIdx >= 0 && endIdx >= 0) {
            const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            for (let i = lo; i <= hi; i++) {
              next.add(files[i].id);
            }
            return next;
          }
        }
        if (next.has(file.id)) {
          next.delete(file.id);
        } else {
          next.add(file.id);
        }
        if (next.size === 0) {
          setSelectionMode(false);
        }
        return next;
      });
      lastClickedIdRef.current = file.id;
    },
    [files]
  );

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds]
  );

  const canDeleteSelected = useMemo(() => {
    if (!user || selectedFiles.length === 0) return false;
    if (user.role === "admin") return true;
    if (currentFolder) return currentFolder.canWrite;
    return selectedFiles.every((f) => f.ownerId === user.id);
  }, [currentFolder, selectedFiles, user]);

  const handleSelectAll = () => {
    if (selectedIds.size >= files.length) {
      setSelectedIds(new Set());
      setSelectionMode(false);
    } else {
      setSelectionMode(true);
      setSelectedIds(new Set(files.map((f) => f.id)));
    }
  };

  const handleBulkDownload = async () => {
    await downloadFiles(selectedFiles, currentFolder?.name ?? null);
  };

  const handleBulkDelete = async () => {
    if (selectedFiles.length === 0) return;
    const ok = window.confirm(`Hapus ${selectedFiles.length} file yang dipilih?`);
    if (!ok) return;
    try {
      await bulkDelete(selectedFiles.map((f) => f.id));
      toast.success(`${selectedFiles.length} file dihapus`);
      setSelectedIds(new Set());
      setSelectionMode(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus file"));
    }
  };

  const handleDeleteSingleFromLightbox = async (file: FileItem) => {
    const ok = window.confirm(`Hapus "${file.name}"?`);
    if (!ok) return;
    try {
      await bulkDelete([file.id]);
      toast.success("File dihapus");
      setLightboxFileId(null);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus file"));
    }
  };

  const handleDeleteFolder = async (folder: FolderItem) => {
    setOpenMenuFolderId(null);
    const ok = window.confirm(`Hapus folder "${folder.name}" beserta seluruh isinya?`);
    if (!ok) return;
    try {
      await deleteFolder(folder.id);
      toast.success("Folder dihapus");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus folder"));
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const renderFolderBadge = (folder: FolderItem) => {
    if (folder.effectiveMode === "public_write") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
          <PencilLine className="h-3 w-3" />
          Bebas
        </span>
      );
    }
    if (folder.effectiveMode === "public_read") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lan-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--lan)]">
          <Globe className="h-3 w-3" />
          Publik
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
        <Lock className="h-3 w-3" />
        {folder.sharedCount > 0 ? `${folder.sharedCount} orang` : "Pribadi"}
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] pb-28 text-[var(--ink)]">
      {/* Hidden multi-file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            handleUploadFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand + Network Pill */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="flex items-center gap-2 text-left"
            >
              <img src="/fanvault.svg" alt="FanVault" className="h-9 w-9 rounded-xl shadow-xs" />
              <span className="text-lg font-bold tracking-tight">FanVault</span>
            </button>
            <ConnectionPill />
          </div>

          {/* Search input (desktop inline, mobile compact) */}
          <div className="order-3 w-full sm:order-2 sm:max-w-xs md:max-w-sm">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari foto atau folder..."
                className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] pl-9 pr-8 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Primary Actions */}
          <div className="order-2 flex items-center gap-2 sm:order-3">
            {files.length > 0 && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  if (selectionMode) {
                    setSelectionMode(false);
                    setSelectedIds(new Set());
                  } else {
                    setSelectionMode(true);
                  }
                }}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                  selectionMode
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <CheckSquare className="h-4 w-4" />
                <span>{selectionMode ? "Selesai" : "Pilih"}</span>
              </motion.button>
            )}

            {canUploadHere && !debouncedSearch && (
              <>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => {
                    setEditingFolder(null);
                    setCreateFolderOpen(true);
                  }}
                  title="Folder Baru"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                >
                  <FolderPlus className="h-4 w-4" />
                  <span className="hidden md:inline">Folder</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white shadow-xs hover:bg-[var(--accent-hover)]"
                >
                  <Upload className="h-4 w-4" />
                  <span>Unggah</span>
                </motion.button>
              </>
            )}

            {/* Profile & Settings Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-sm font-bold text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                title={user?.displayName || "Menu"}
              >
                {(user?.displayName?.[0] || "U").toUpperCase()}
              </button>

              {profileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setProfileMenuOpen(false)}
                  />
                  <div
                    className="absolute right-0 z-50 mt-2 w-56 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-2"
                    style={{ boxShadow: "var(--shadow-dock)" }}
                  >
                    <div className="border-b border-[var(--border)] px-3 py-2">
                      <div className="truncate text-sm font-bold">{user?.displayName}</div>
                      <div className="truncate text-xs text-[var(--ink-muted)]">
                        @{user?.username}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        toggleTheme();
                        setProfileMenuOpen(false);
                      }}
                      className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      {theme === "light" ? (
                        <Moon className="h-4 w-4 text-[var(--ink-muted)]" />
                      ) : (
                        <Sun className="h-4 w-4 text-[var(--ink-muted)]" />
                      )}
                      <span>{theme === "light" ? "Mode Gelap" : "Mode Terang"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate("/settings");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      <Settings className="h-4 w-4 text-[var(--ink-muted)]" />
                      <span>Pengaturan Server</span>
                    </button>

                    {user?.role === "admin" && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          navigate("/admin");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-[var(--bg-subtle)]"
                      >
                        <Shield className="h-4 w-4 text-[var(--accent)]" />
                        <span>Kelola Pengguna</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Keluar</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
        {/* Scope Tabs (when at root and not searching) */}
        {!activeFolderId && !debouncedSearch && (
          <div className="mb-5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {SCOPE_TABS.map((tab) => {
              const active = scope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScope(tab.id)}
                  className={`relative rounded-xl px-4 py-2 text-sm font-bold transition-colors ${
                    active ? "text-white" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="scope-pill"
                      transition={{ type: "spring", stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-xl bg-[var(--ink)]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Breadcrumbs (when inside a folder) */}
        {activeFolderId && !debouncedSearch && (
          <div className="mb-5 flex items-center justify-between gap-2">
            <nav className="flex min-w-0 flex-wrap items-center gap-1 text-sm font-semibold">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
              >
                <Home className="h-4 w-4" />
                <span>Beranda</span>
              </button>
              {breadcrumbs.map((bc, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <div key={bc.id} className="flex items-center gap-1">
                    <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" />
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => navigate(`/folder/${bc.id}`)}
                      className={`max-w-[180px] truncate rounded-lg px-2 py-1 ${
                        isLast
                          ? "font-bold text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {bc.name}
                    </button>
                  </div>
                );
              })}
            </nav>

            {currentFolder?.canManage && (
              <button
                type="button"
                onClick={() => setSharingFolder(currentFolder)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
              >
                <Users className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Akses</span>
              </button>
            )}
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div className="mb-4 rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm font-semibold text-[var(--danger)]">
            {getApiErrorMessage(error, "Gagal memuat data")}
          </div>
        )}

        {/* Loading skeleton */}
        {isLoading && !data && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div
                key={idx}
                className="aspect-square animate-pulse rounded-2xl bg-[var(--bg-subtle)]"
              />
            ))}
          </div>
        )}

        {/* Folders Section */}
        {folders.length > 0 && (
          <section className="mb-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {folders.map((folder) => {
                const menuOpen = openMenuFolderId === folder.id;
                return (
                  <motion.div
                    key={folder.id}
                    whileHover={{ y: -2 }}
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    className="relative flex items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5"
                    style={{ boxShadow: "var(--shadow-soft)" }}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/folder/${folder.id}`)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Folder className="h-5 w-5 fill-current/15" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-[var(--ink)]">
                          {folder.name}
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          {renderFolderBadge(folder)}
                          <span className="text-xs text-[var(--ink-muted)]">
                            {folder.itemCount} item
                          </span>
                        </div>
                      </div>
                    </button>

                    {(folder.canManage || folder.canWrite) && (
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenMenuFolderId(menuOpen ? null : folder.id)
                          }
                          aria-label="Menu folder"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>

                        {menuOpen && (
                          <>
                            <div
                              className="fixed inset-0 z-30"
                              onClick={() => setOpenMenuFolderId(null)}
                            />
                            <div
                              className="absolute right-0 z-40 mt-1 w-44 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-1.5"
                              style={{ boxShadow: "var(--shadow-dock)" }}
                            >
                              {folder.canManage && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuFolderId(null);
                                    setSharingFolder(folder);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-[var(--bg-subtle)]"
                                >
                                  <Users className="h-4 w-4 text-[var(--accent)]" />
                                  <span>Atur Akses</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuFolderId(null);
                                  setEditingFolder(folder);
                                  setCreateFolderOpen(true);
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-[var(--bg-subtle)]"
                              >
                                <PencilLine className="h-4 w-4 text-[var(--ink-muted)]" />
                                <span>Ubah Nama</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteFolder(folder)}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                              >
                                <Trash2 className="h-4 w-4" />
                                <span>Hapus</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </div>
          </section>
        )}

        {/* Virtualized Photo & File Grid */}
        <div ref={gridWrapperRef} className="w-full">
          {files.length > 0 && (
            <div
              className="relative w-full"
              style={{ height: `${virtualizer.getTotalSize()}px` }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const startIndex = virtualRow.index * cols;
                const rowFiles = files.slice(startIndex, startIndex + cols);

                return (
                  <div
                    key={virtualRow.key}
                    className="absolute left-0 top-0 grid w-full"
                    style={{
                      transform: `translateY(${virtualRow.start}px)`,
                      gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                      gap: `${gap}px`,
                    }}
                  >
                    {rowFiles.map((file) => (
                      <MediaTile
                        key={file.id}
                        file={file}
                        selected={selectedIds.has(file.id)}
                        selectionMode={selectionMode}
                        onToggleSelect={toggleSelect}
                        onEnterSelectMode={enterSelectMode}
                        onOpen={(f) => setLightboxFileId(f.id)}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Empty State */}
        {!isLoading && folders.length === 0 && files.length === 0 && (
          <div className="mt-10 flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--border)] bg-[var(--bg-surface)] px-6 py-14 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Folder className="h-7 w-7" />
            </div>
            <p className="mt-4 text-base font-bold text-[var(--ink)]">
              {debouncedSearch ? "Tidak ada hasil" : "Folder masih kosong"}
            </p>
            {canUploadHere && !debouncedSearch && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
              >
                <Upload className="h-4 w-4" />
                <span>Unggah Foto / File</span>
              </button>
            )}
          </div>
        )}
      </main>

      {/* Overlays, Dock & Modals */}
      <DropzoneOverlay visible={isDraggingOver && canUploadHere} />

      <BottomActionDock
        selectedCount={selectedIds.size}
        totalCount={files.length}
        canDelete={canDeleteSelected}
        isDownloading={isDownloading}
        isDeleting={isDeleting}
        onSelectAll={handleSelectAll}
        onDownload={() => void handleBulkDownload()}
        onDelete={() => void handleBulkDelete()}
        onCancel={() => {
          setSelectionMode(false);
          setSelectedIds(new Set());
        }}
      />

      <UploadProgressPill />

      <CreateFolderModal
        open={createFolderOpen}
        parentId={activeFolderId}
        editFolder={editingFolder}
        onClose={() => {
          setCreateFolderOpen(false);
          setEditingFolder(null);
        }}
      />

      <ShareFolderModal
        folder={sharingFolder}
        onClose={() => setSharingFolder(null)}
      />

      <Lightbox
        files={files}
        activeId={lightboxFileId}
        canDelete={
          user?.role === "admin" || Boolean(currentFolder?.canWrite) || !currentFolder
        }
        onClose={() => setLightboxFileId(null)}
        onSelectId={(id) => setLightboxFileId(id)}
        onDownload={(file) => void downloadFiles([file], currentFolder?.name ?? null)}
        onDelete={(file) => void handleDeleteSingleFromLightbox(file)}
      />
    </div>
  );
}
