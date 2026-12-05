import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowDownUp,
  Check,
  CheckSquare,
  ChevronRight,
  Copy,
  File,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Globe,
  Grid2X2,
  Home,
  LayoutGrid,
  List,
  Lock,
  LogOut,
  Moon,
  MoreVertical,
  PencilLine,
  Scissors,
  Search,
  Settings,
  Shield,
  Star,
  Sun,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { BottomActionDock } from "@components/BottomActionDock";
import { ClipboardPasteBar } from "@components/ClipboardPasteBar";
import { confirmDialog, useConfirmStore } from "@components/confirmStore";
import { ConnectionPill } from "@components/ConnectionPill";
import { DropzoneOverlay } from "@components/DropzoneOverlay";
import { UploadProgressPill } from "@components/UploadProgressPill";
import { useBulkDownload } from "@hooks/useBulkDownload";
import { useDebounce } from "@hooks/useDebounce";
import { useThemeStore } from "@hooks/useTheme";
import {
  buildMediaUrl,
  getApiErrorMessage,
  hasHandledStartupRedirect,
  markStartupRedirectHandled,
  peekMediaUrl,
  resetStartupRedirect,
  useAuth,
  useBulkCopyFilesMutation,
  useBulkCopyFoldersMutation,
  useBulkDeleteFilesMutation,
  useBulkDeleteFoldersMutation,
  useBulkMoveFilesMutation,
  useBulkMoveFoldersMutation,
  useDefaultFolderStore,
  useDeleteFolderMutation,
  useRevalidateVault,
  useUploadQueueStore,
  useVaultClipboardStore,
  useVaultContents,
  type FileItem,
  type FolderItem,
  type ItemVisibility,
  type VaultDragPayload,
  type VaultScope,
} from "@stores/index";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { CreateFolderModal } from "./components/CreateFolderModal";
import { Lightbox } from "./components/Lightbox";
import { MediaTile } from "./components/MediaTile";
import { MovePickerModal } from "./components/MovePickerModal";
import { ShareFolderModal } from "./components/ShareFolderModal";

type SortOption = "newest" | "name" | "size";
type ViewMode = "comfortable" | "compact" | "list";

type DropTarget =
  | { kind: "folder"; id: string; name: string }
  | { kind: "breadcrumb"; id: string; name: string }
  | { kind: "root"; name: string }
  | { kind: "scope"; scope: "public" | "private"; name: string };

const SORT_LABELS: Record<SortOption, string> = {
  newest: "Terbaru",
  name: "Nama",
  size: "Ukuran",
};

function computeGridColumns(width: number, viewMode: ViewMode): number {
  if (viewMode === "list") return 1;
  if (viewMode === "compact") {
    if (width < 520) return 3;
    if (width < 768) return 4;
    if (width < 1024) return 5;
    if (width < 1340) return 6;
    return 8;
  }
  if (width < 520) return 2;
  if (width < 768) return 3;
  if (width < 1024) return 4;
  if (width < 1340) return 5;
  return 6;
}

function parseScopeParam(raw: string | null): VaultScope {
  if (raw === "public" || raw === "private" || raw === "shared" || raw === "all") {
    return raw;
  }
  return "all";
}

export default function VaultPage() {
  const { folderId } = useParams<{ folderId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const activeFolderId = folderId ?? null;

  const { user, logout } = useAuth();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const defaultTarget = useDefaultFolderStore((s) => s.target);
  const setDefaultTarget = useDefaultFolderStore((s) => s.setDefaultTarget);

  const [scope, setScope] = useState<VaultScope>(() =>
    parseScopeParam(searchParams.get("scope"))
  );
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebounce(searchInput, 260);

  useEffect(() => {
    const paramScope = searchParams.get("scope");
    if (paramScope) {
      setScope(parseScopeParam(paramScope));
    }
  }, [searchParams]);

  // Auto-open configured default folder once when launching app at `/`
  useEffect(() => {
    if (activeFolderId || searchParams.get("scope")) {
      markStartupRedirectHandled();
      return;
    }
    if (hasHandledStartupRedirect()) return;
    markStartupRedirectHandled();
    if (!defaultTarget) return;

    if (defaultTarget.kind === "folder") {
      navigate(`/folder/${defaultTarget.folderId}`, { replace: true });
    } else {
      setSearchParams({ scope: defaultTarget.scope }, { replace: true });
    }
  }, [activeFolderId, defaultTarget, navigate, searchParams, setSearchParams]);

  const [sortBy, setSortBy] = useState<SortOption>(() => {
    const saved = window.localStorage.getItem("fanvault.sort");
    return saved === "name" || saved === "size" || saved === "newest" ? saved : "newest";
  });
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = window.localStorage.getItem("fanvault.view");
    return saved === "compact" || saved === "list" || saved === "comfortable"
      ? saved
      : "comfortable";
  });

  useEffect(() => {
    window.localStorage.setItem("fanvault.sort", sortBy);
  }, [sortBy]);

  useEffect(() => {
    window.localStorage.setItem("fanvault.view", viewMode);
  }, [viewMode]);

  const { data, isLoading, error } = useVaultContents(scope, activeFolderId, debouncedSearch);
  const revalidateVault = useRevalidateVault();

  // Recover gracefully if the saved default folder was deleted or lost access
  useEffect(() => {
    if (
      activeFolderId &&
      error &&
      defaultTarget?.kind === "folder" &&
      defaultTarget.folderId === activeFolderId
    ) {
      setDefaultTarget(null);
      toast.info("Folder default tidak ditemukan lagi, dialihkan ke Beranda");
      navigate("/", { replace: true });
    }
  }, [activeFolderId, defaultTarget, error, navigate, setDefaultTarget]);
  const enqueueFiles = useUploadQueueStore((s) => s.enqueueFiles);

  const clipboard = useVaultClipboardStore((s) => s.clipboard);
  const setClipboard = useVaultClipboardStore((s) => s.setClipboard);
  const clearClipboard = useVaultClipboardStore((s) => s.clearClipboard);
  const dragging = useVaultClipboardStore((s) => s.dragging);
  const setDragging = useVaultClipboardStore((s) => s.setDragging);
  const clearDragging = useVaultClipboardStore((s) => s.clearDragging);

  const { trigger: bulkDeleteFiles, isMutating: isDeletingFiles } =
    useBulkDeleteFilesMutation();
  const { trigger: bulkDeleteFolders, isMutating: isDeletingFolders } =
    useBulkDeleteFoldersMutation();
  const { trigger: deleteFolder } = useDeleteFolderMutation();
  const { trigger: bulkMoveFiles, isMutating: isMovingFiles } = useBulkMoveFilesMutation();
  const { trigger: bulkCopyFiles, isMutating: isCopyingFiles } = useBulkCopyFilesMutation();
  const { trigger: bulkMoveFolders, isMutating: isMovingFolders } =
    useBulkMoveFoldersMutation();
  const { trigger: bulkCopyFolders, isMutating: isCopyingFolders } =
    useBulkCopyFoldersMutation();
  const { downloadFiles, isDownloading } = useBulkDownload();

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(() => new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(() => new Set());
  const lastClickedFileIdRef = useRef<string | null>(null);

  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<FolderItem | null>(null);
  const [sharingFolder, setSharingFolder] = useState<FolderItem | null>(null);
  const [movePickerState, setMovePickerState] = useState<{
    open: boolean;
    fileIds: string[];
    folderIds: string[];
    label: string;
  }>({ open: false, fileIds: [], folderIds: [], label: "" });

  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [isDraggingExternal, setIsDraggingExternal] = useState(false);
  const [activeDropTarget, setActiveDropTarget] = useState<DropTarget | null>(null);
  const [dragCursor, setDragCursor] = useState<{
    x: number;
    y: number;
    movableCount: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gridWrapperRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const [gridScrollMargin, setGridScrollMargin] = useState(0);

  const [gridWidth, setGridWidth] = useState(960);
  useEffect(() => {
    const el = gridWrapperRef.current;
    if (!el) return;
    const measureWidth = () => {
      const w = el.getBoundingClientRect().width || el.clientWidth;
      if (w > 0) {
        setGridWidth(Math.round(w));
      }
    };
    measureWidth();
    const observer = new ResizeObserver(measureWidth);
    observer.observe(el);
    window.addEventListener("resize", measureWidth);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measureWidth);
    };
  }, [isLoading, data]);

  // Reset selection on navigation / scope switch
  useEffect(() => {
    setSelectionMode(false);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
    lastClickedFileIdRef.current = null;
    setOpenMenuFolderId(null);
  }, [activeFolderId, scope]);

  const rawFolders = data?.folders ?? [];
  const rawFiles = data?.files ?? [];
  const breadcrumbs = data?.breadcrumbs ?? [];
  const currentFolder = data?.currentFolder ?? null;
  const canUploadHere = data?.canUploadHere ?? true;

  const folders = useMemo(() => {
    const list = [...rawFolders];
    if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name, "id", { sensitivity: "base" }));
    } else if (sortBy === "newest") {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return list;
  }, [rawFolders, sortBy]);

  const files = useMemo(() => {
    const list = [...rawFiles];
    if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name, "id", { sensitivity: "base" }));
    } else if (sortBy === "size") {
      list.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else {
      list.sort((a, b) => (b.takenAt ?? b.createdAt) - (a.takenAt ?? a.createdAt));
    }
    return list;
  }, [rawFiles, sortBy]);

  const cols = computeGridColumns(gridWidth, viewMode);
  const gap = viewMode === "list" ? 8 : cols <= 2 ? 10 : 14;
  const tileSize =
    viewMode === "list"
      ? 68
      : Math.max(96, Math.floor((gridWidth - gap * (cols - 1)) / cols));
  const rowCount = Math.ceil(files.length / cols);

  useLayoutEffect(() => {
    const el = gridWrapperRef.current;
    if (el) {
      setGridScrollMargin(el.offsetTop);
    }
  }, [folders.length, files.length, activeFolderId, scope, viewMode, gridWidth]);

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => tileSize + gap,
    overscan: 5,
    scrollMargin: gridScrollMargin,
    getItemKey: (index) => `${cols}-${tileSize}-${gap}-${index}`,
  });

  // Re-measure virtualizer rows synchronously before paint whenever grid geometry changes
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, tileSize, cols, gap, viewMode, gridScrollMargin, files.length]);

  const activeUploadVisibility: ItemVisibility =
    !activeFolderId && scope === "public" ? "public" : "private";

  const handleUploadFiles = useCallback(
    (fileList: FileList | File[]) => {
      const arr = Array.from(fileList);
      if (arr.length === 0) return;
      if (!canUploadHere) {
        toast.error("Folder ini hanya bisa dilihat");
        return;
      }
      void enqueueFiles(arr, activeFolderId, activeUploadVisibility, () => {
        void revalidateVault();
      });
    },
    [activeFolderId, activeUploadVisibility, canUploadHere, enqueueFiles, revalidateVault]
  );

  // External OS file Drag & Drop (ignored when dragging internal items)
  useEffect(() => {
    const isExternalFileDrag = (e: DragEvent) =>
      !useVaultClipboardStore.getState().dragging &&
      Boolean(e.dataTransfer?.types.includes("Files"));

    const onDragEnter = (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingExternal(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
    };
    const onDragLeave = () => {
      if (useVaultClipboardStore.getState().dragging) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingExternal(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (useVaultClipboardStore.getState().dragging) {
        dragDepthRef.current = 0;
        setIsDraggingExternal(false);
        return;
      }
      if (!e.dataTransfer?.files?.length) {
        dragDepthRef.current = 0;
        setIsDraggingExternal(false);
        return;
      }
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingExternal(false);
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

  // Selection helpers (auto-exit selection mode when last item is unchecked)
  const enterSelectFile = useCallback((file: FileItem) => {
    setSelectionMode(true);
    setSelectedFileIds(new Set([file.id]));
    lastClickedFileIdRef.current = file.id;
  }, []);

  const toggleSelectFile = useCallback(
    (file: FileItem, shiftKey = false) => {
      setSelectionMode(true);
      setSelectedFileIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastClickedFileIdRef.current) {
          const startIdx = files.findIndex((f) => f.id === lastClickedFileIdRef.current);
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
        if (next.size === 0 && selectedFolderIds.size === 0) {
          setSelectionMode(false);
        }
        return next;
      });
      lastClickedFileIdRef.current = file.id;
    },
    [files, selectedFolderIds.size]
  );

  const toggleSelectFolder = useCallback(
    (folder: FolderItem) => {
      setSelectionMode(true);
      setSelectedFolderIds((prev) => {
        const next = new Set(prev);
        if (next.has(folder.id)) {
          next.delete(folder.id);
        } else {
          next.add(folder.id);
        }
        if (next.size === 0 && selectedFileIds.size === 0) {
          setSelectionMode(false);
        }
        return next;
      });
    },
    [selectedFileIds.size]
  );

  const clearSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedFileIds.has(f.id)),
    [files, selectedFileIds]
  );
  const selectedFolders = useMemo(
    () => folders.filter((f) => selectedFolderIds.has(f.id)),
    [folders, selectedFolderIds]
  );
  const totalSelected = selectedFiles.length + selectedFolders.length;
  const totalItemsInView = files.length + folders.length;

  const canWriteFile = useCallback(
    (file: FileItem) => {
      if (!user) return false;
      if (user.role === "admin") return true;
      if (file.ownerId === user.id) return true;
      if (!file.folderId && file.visibility === "public") return true;
      if (currentFolder?.id === file.folderId) return currentFolder.canWrite;
      return false;
    },
    [currentFolder, user]
  );

  const canWriteFolder = useCallback(
    (folder: FolderItem) => {
      if (!user) return false;
      if (user.role === "admin") return true;
      return folder.canManage || folder.canWrite;
    },
    [user]
  );

  const canModifySelected = useMemo(() => {
    if (!user || totalSelected === 0) return false;
    return (
      selectedFiles.every((f) => canWriteFile(f)) &&
      selectedFolders.every((f) => canWriteFolder(f))
    );
  }, [canWriteFile, canWriteFolder, selectedFiles, selectedFolders, totalSelected, user]);

  const handleSelectAll = useCallback(() => {
    if (totalSelected >= totalItemsInView && totalItemsInView > 0) {
      clearSelection();
    } else {
      setSelectionMode(true);
      setSelectedFileIds(new Set(files.map((f) => f.id)));
      setSelectedFolderIds(new Set(folders.map((f) => f.id)));
    }
  }, [clearSelection, files, folders, totalItemsInView, totalSelected]);

  const formatSelectionLabel = useCallback(
    (fIds: string[], dIds: string[]) => {
      const count = fIds.length + dIds.length;
      if (count === 1) {
        if (fIds.length === 1) {
          return files.find((f) => f.id === fIds[0])?.name ?? "1 file";
        }
        return folders.find((f) => f.id === dIds[0])?.name ?? "1 folder";
      }
      return `${count} item`;
    },
    [files, folders]
  );

  // Move / Copy / Cut / Paste handlers
  const executeMove = useCallback(
    async (
      fileIds: string[],
      folderIds: string[],
      targetFolderId: string | null,
      targetVisibility: ItemVisibility
    ) => {
      try {
        if (fileIds.length > 0) {
          await bulkMoveFiles({ fileIds, targetFolderId, targetVisibility });
        }
        if (folderIds.length > 0) {
          await bulkMoveFolders({
            folderIds,
            targetParentId: targetFolderId,
            targetVisibility,
          });
        }
        toast.success(`${fileIds.length + folderIds.length} item dipindahkan`);
        clearSelection();
      } catch (err) {
        toast.error(getApiErrorMessage(err, "Gagal memindahkan item"));
      }
    },
    [bulkMoveFiles, bulkMoveFolders, clearSelection]
  );

  const executeCopy = useCallback(
    async (
      fileIds: string[],
      folderIds: string[],
      targetFolderId: string | null,
      targetVisibility: ItemVisibility
    ) => {
      try {
        if (fileIds.length > 0) {
          await bulkCopyFiles({ fileIds, targetFolderId, targetVisibility });
        }
        if (folderIds.length > 0) {
          await bulkCopyFolders({
            folderIds,
            targetParentId: targetFolderId,
            targetVisibility,
          });
        }
        toast.success(`${fileIds.length + folderIds.length} item disalin`);
      } catch (err) {
        toast.error(getApiErrorMessage(err, "Gagal menyalin item"));
      }
    },
    [bulkCopyFiles, bulkCopyFolders]
  );

  const handleCopyItems = useCallback(
    (fileIds: string[], folderIds: string[]) => {
      if (fileIds.length + folderIds.length === 0) return;
      const label = formatSelectionLabel(fileIds, folderIds);
      setClipboard({ mode: "copy", fileIds, folderIds, label });
      clearSelection();
      toast.success(`${label} disalin ke clipboard aplikasi`);
    },
    [clearSelection, formatSelectionLabel, setClipboard]
  );

  const handleCutItems = useCallback(
    (fileIds: string[], folderIds: string[]) => {
      if (fileIds.length + folderIds.length === 0) return;
      const label = formatSelectionLabel(fileIds, folderIds);
      setClipboard({ mode: "cut", fileIds, folderIds, label });
      clearSelection();
      toast.info(`${label} siap dipindahkan`);
    },
    [clearSelection, formatSelectionLabel, setClipboard]
  );

  const handlePasteHere = useCallback(async () => {
    if (!clipboard || !canUploadHere) return;
    if (clipboard.mode === "cut") {
      await executeMove(
        clipboard.fileIds,
        clipboard.folderIds,
        activeFolderId,
        activeUploadVisibility
      );
      clearClipboard();
    } else {
      await executeCopy(
        clipboard.fileIds,
        clipboard.folderIds,
        activeFolderId,
        activeUploadVisibility
      );
    }
  }, [
    activeFolderId,
    activeUploadVisibility,
    canUploadHere,
    clearClipboard,
    clipboard,
    executeCopy,
    executeMove,
  ]);

  const handleBulkDelete = useCallback(async () => {
    if (totalSelected === 0) return;
    const ok = await confirmDialog({
      title: `Pindahkan ${totalSelected} item ke Kotak Sampah?`,
      description:
        "Item yang dihapus disimpan di Kotak Sampah selama 30 hari dan hanya dapat dipulihkan atau dihapus permanen oleh Admin.",
      confirmLabel: "Pindahkan ke Sampah",
      variant: "danger",
    });
    if (!ok) return;

    try {
      if (selectedFiles.length > 0) {
        await bulkDeleteFiles(selectedFiles.map((f) => f.id));
      }
      if (selectedFolders.length > 0) {
        await bulkDeleteFolders(selectedFolders.map((f) => f.id));
      }
      toast.success(`${totalSelected} item dipindahkan ke Kotak Sampah`);
      clearSelection();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus item"));
    }
  }, [
    bulkDeleteFiles,
    bulkDeleteFolders,
    clearSelection,
    selectedFiles,
    selectedFolders,
    totalSelected,
  ]);

  const handleDeleteSingleFromLightbox = async (file: FileItem) => {
    const ok = await confirmDialog({
      title: `Hapus "${file.name}"?`,
      description: "File akan dipindahkan ke Kotak Sampah selama 30 hari.",
      confirmLabel: "Hapus",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await bulkDeleteFiles([file.id]);
      toast.success("File dipindahkan ke Kotak Sampah");
      setLightboxFileId(null);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus file"));
    }
  };

  const handleDeleteFolder = async (folder: FolderItem) => {
    setOpenMenuFolderId(null);
    const ok = await confirmDialog({
      title: `Hapus folder "${folder.name}"?`,
      description:
        "Folder beserta seluruh isinya akan dipindahkan ke Kotak Sampah selama 30 hari.",
      confirmLabel: "Hapus Folder",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await deleteFolder(folder.id);
      toast.success("Folder dipindahkan ke Kotak Sampah");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus folder"));
    }
  };

  // Keep fresh refs for window pointer drag listeners
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const breadcrumbsRef = useRef(breadcrumbs);
  breadcrumbsRef.current = breadcrumbs;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const executeMoveRef = useRef(executeMove);
  executeMoveRef.current = executeMove;
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const computeMovableForTarget = (
    payload: VaultDragPayload,
    target: DropTarget | null
  ) => {
    const excludedId =
      target && (target.kind === "folder" || target.kind === "breadcrumb")
        ? target.id
        : null;
    const fileIds = payload.fileIds;
    const folderIds = excludedId
      ? payload.folderIds.filter((id) => id !== excludedId)
      : payload.folderIds;
    return {
      fileIds,
      folderIds,
      count: fileIds.length + folderIds.length,
    };
  };

  const hitTestDropTarget = (
    clientX: number,
    clientY: number,
    payload: VaultDragPayload
  ): DropTarget | null => {
    const seen = new Set<Element>();
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      const folderEl = el.closest("[data-drop-folder-id]");
      if (folderEl && !seen.has(folderEl)) {
        seen.add(folderEl);
        const fid = folderEl.getAttribute("data-drop-folder-id");
        const folder = foldersRef.current.find((f) => f.id === fid);
        if (folder && folder.canWrite) {
          const candidate: DropTarget = { kind: "folder", id: folder.id, name: folder.name };
          if (computeMovableForTarget(payload, candidate).count > 0) {
            return candidate;
          }
        }
      }

      const crumbEl = el.closest("[data-drop-breadcrumb-id]");
      if (crumbEl && !seen.has(crumbEl)) {
        seen.add(crumbEl);
        const cid = crumbEl.getAttribute("data-drop-breadcrumb-id");
        const crumbs = breadcrumbsRef.current;
        const idx = crumbs.findIndex((b) => b.id === cid);
        if (idx >= 0 && idx < crumbs.length - 1) {
          const crumb = crumbs[idx];
          const candidate: DropTarget = { kind: "breadcrumb", id: crumb.id, name: crumb.name };
          if (computeMovableForTarget(payload, candidate).count > 0) {
            return candidate;
          }
        }
      }

      const rootEl = el.closest("[data-drop-root]");
      if (rootEl && !seen.has(rootEl)) {
        seen.add(rootEl);
        return {
          kind: "root",
          name: scopeRef.current === "public" ? "Ruang Publik" : "Beranda",
        };
      }

      const scopeEl = el.closest("[data-drop-scope]");
      if (scopeEl && !seen.has(scopeEl)) {
        seen.add(scopeEl);
        const targetScope = scopeEl.getAttribute("data-drop-scope");
        if (targetScope === "public" || targetScope === "private") {
          return {
            kind: "scope",
            scope: targetScope,
            name: targetScope === "public" ? "Ruang Publik" : "Ruang Pribadi",
          };
        }
      }
    }
    return null;
  };

  // Windows-Explorer-style Pointer Drag & Drop (compact badge + deterministic hit-testing)
  const beginPointerDrag = (e: React.PointerEvent, payload: VaultDragPayload) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;

    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    let activated = false;
    let lastX = startX;
    let lastY = startY;
    let latestTarget: DropTarget | null = null;
    let rafId = 0;

    const updateHitState = () => {
      latestTarget = hitTestDropTarget(lastX, lastY, payload);
      const movable = computeMovableForTarget(payload, latestTarget);
      setActiveDropTarget(latestTarget);
      setDragCursor({ x: lastX, y: lastY, movableCount: movable.count });
    };

    const tickScroll = () => {
      if (!activated) return;
      const edge = 72;
      let delta = 0;
      if (lastY < edge) delta = -12;
      else if (lastY > window.innerHeight - edge) delta = 12;
      if (delta !== 0) {
        window.scrollBy(0, delta);
        updateHitState();
      }
      rafId = window.requestAnimationFrame(tickScroll);
    };

    const onPointerMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!activated) {
        if (Math.hypot(lastX - startX, lastY - startY) < 7) return;
        activated = true;
        window.getSelection()?.removeAllRanges();
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
        setDragging(payload);
        rafId = window.requestAnimationFrame(tickScroll);
      }
      updateHitState();
    };

    const finishDrag = (commit: boolean) => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      dragCleanupRef.current = null;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";

      if (!activated) return;

      suppressClickUntilRef.current = Date.now() + 250;
      clearDragging();
      setActiveDropTarget(null);
      setDragCursor(null);

      if (!commit || !latestTarget) return;
      const target = latestTarget;
      const movable = computeMovableForTarget(payload, target);
      if (movable.count === 0) return;

      if (target.kind === "folder" || target.kind === "breadcrumb") {
        void executeMoveRef.current(movable.fileIds, movable.folderIds, target.id, "private");
      } else if (target.kind === "root") {
        void executeMoveRef.current(
          movable.fileIds,
          movable.folderIds,
          null,
          scopeRef.current === "public" ? "public" : "private"
        );
      } else {
        void executeMoveRef.current(movable.fileIds, movable.folderIds, null, target.scope);
      }
    };

    const onPointerUp = () => finishDrag(true);
    const onPointerCancel = () => finishDrag(false);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finishDrag(false);
      }
    };

    dragCleanupRef.current = () => finishDrag(false);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
  };

  const beginPointerDragForFile = (e: React.PointerEvent, file: FileItem) => {
    const isPartOfSelection = selectedFileIds.has(file.id);
    const fileIds = isPartOfSelection ? Array.from(selectedFileIds) : [file.id];
    const folderIds = isPartOfSelection ? Array.from(selectedFolderIds) : [];
    const label = formatSelectionLabel(fileIds, folderIds);
    const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
    const thumbUrl = isVisual
      ? (peekMediaUrl(file.id, "thumb") ??
          (file.thumbStatus !== "none" ? buildMediaUrl(file.id, "thumb") : null))
      : null;
    beginPointerDrag(e, {
      fileIds,
      folderIds,
      label,
      thumbUrl,
      primaryKind: file.mediaKind,
    });
  };

  const beginPointerDragForFolder = (e: React.PointerEvent, folder: FolderItem) => {
    const isPartOfSelection = selectedFolderIds.has(folder.id);
    const fileIds = isPartOfSelection ? Array.from(selectedFileIds) : [];
    const folderIds = isPartOfSelection ? Array.from(selectedFolderIds) : [folder.id];
    const label = formatSelectionLabel(fileIds, folderIds);
    beginPointerDrag(e, {
      fileIds,
      folderIds,
      label,
      thumbUrl: null,
      primaryKind: "folder",
    });
  };

  // Desktop keyboard shortcuts (strictly internal app clipboard, never OS clipboard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        lightboxFileId ||
        createFolderOpen ||
        sharingFolder ||
        movePickerState.open ||
        useConfirmStore.getState().isOpen
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") {
        if (selectionMode) clearSelection();
        else if (clipboard) clearClipboard();
        return;
      }
      if (mod && e.key.toLowerCase() === "a" && totalItemsInView > 0) {
        e.preventDefault();
        setSelectionMode(true);
        setSelectedFileIds(new Set(files.map((f) => f.id)));
        setSelectedFolderIds(new Set(folders.map((f) => f.id)));
        return;
      }
      if (e.key === "Delete" && totalSelected > 0 && canModifySelected) {
        e.preventDefault();
        void handleBulkDelete();
        return;
      }
      if (mod && e.key.toLowerCase() === "c" && totalSelected > 0) {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        handleCopyItems(
          selectedFiles.map((f) => f.id),
          selectedFolders.map((f) => f.id)
        );
        return;
      }
      if (mod && e.key.toLowerCase() === "x" && totalSelected > 0 && canModifySelected) {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        handleCutItems(
          selectedFiles.map((f) => f.id),
          selectedFolders.map((f) => f.id)
        );
        return;
      }
      if (mod && e.key.toLowerCase() === "v" && clipboard && canUploadHere) {
        e.preventDefault();
        void handlePasteHere();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    canModifySelected,
    canUploadHere,
    clearClipboard,
    clearSelection,
    clipboard,
    createFolderOpen,
    files,
    folders,
    handleBulkDelete,
    handleCopyItems,
    handleCutItems,
    handlePasteHere,
    lightboxFileId,
    movePickerState.open,
    selectedFiles,
    selectedFolders,
    selectionMode,
    sharingFolder,
    totalItemsInView,
    totalSelected,
  ]);

  const handleLogout = async () => {
    resetStartupRedirect();
    await logout();
    navigate("/login", { replace: true });
  };

  const toggleDefaultFolder = (folder: FolderItem) => {
    if (defaultTarget?.kind === "folder" && defaultTarget.folderId === folder.id) {
      setDefaultTarget(null);
      toast.info("Folder default dibatalkan");
      return;
    }
    const isPublic =
      folder.effectiveMode === "public_read" || folder.effectiveMode === "public_write";
    setDefaultTarget({
      kind: "folder",
      folderId: folder.id,
      folderName: folder.name,
      visibility: isPublic ? "public" : "private",
    });
    toast.success(`"${folder.name}" dijadikan folder default`);
  };

  const renderFolderBadge = (folder: FolderItem) => {
    if (folder.effectiveMode === "public_write" || folder.effectiveMode === "public_read") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
          <Globe className="h-3 w-3" strokeWidth={1.6} />
          <span>Publik</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
        <Lock className="h-3 w-3" strokeWidth={1.6} />
        <span>{folder.sharedCount > 0 ? `${folder.sharedCount} anggota` : "Pribadi"}</span>
      </span>
    );
  };

  const isMutatingTransfer =
    isMovingFiles || isCopyingFiles || isMovingFolders || isCopyingFolders;

  const isCutFile = (id: string) =>
    clipboard?.mode === "cut" && clipboard.fileIds.includes(id);
  const isCutFolder = (id: string) =>
    clipboard?.mode === "cut" && clipboard.folderIds.includes(id);

  const currentSectionTitle = debouncedSearch
    ? `Pencarian "${debouncedSearch}"`
    : activeFolderId
      ? currentFolder?.name ?? "Folder"
      : {
        all: "Semua File",
        public: "Ruang Publik",
        private: "Ruang Pribadi",
        shared: "Dibagikan ke Saya",
      }[scope];

  const handleSelectScopeFromShell = (nextScope: VaultScope) => {
    setScope(nextScope);
    if (activeFolderId) {
      navigate(nextScope === "all" ? "/" : `/?scope=${nextScope}`);
    } else if (nextScope === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ scope: nextScope }, { replace: true });
    }
  };

  const headerContent = (
    <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6">
      {/* Left: Mobile Brand OR Desktop Context Title */}
      <div className="flex shrink-0 items-center gap-2 lg:min-w-0">
        <button
          type="button"
          onClick={() => handleSelectScopeFromShell("all")}
          className="flex shrink-0 items-center gap-2 text-left lg:hidden"
        >
          <img src="/fanvault.svg" alt="FanVault" className="h-8 w-8 shrink-0 rounded-lg" />
          <span className="hidden text-base font-semibold tracking-tight text-[var(--ink)] min-[440px]:inline">
            FanVault
          </span>
        </button>
        <div className="shrink-0 lg:hidden">
          <ConnectionPill />
        </div>

        <div className="hidden min-w-0 lg:block">
          <h1 className="truncate text-base font-semibold text-[var(--ink)]">
            {currentSectionTitle}
          </h1>
        </div>
      </div>

      {/* Center: Search Input */}
      <div className="hidden flex-1 max-w-sm md:block">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            strokeWidth={1.6}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Cari foto atau folder"
            className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-8 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Right: Primary Actions */}
      <div className="flex shrink-0 items-center gap-2">
        {totalItemsInView > 0 && (
          <button
            type="button"
            onClick={() => {
              if (selectionMode) {
                clearSelection();
              } else {
                setSelectionMode(true);
              }
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors active:scale-[0.97] ${
              selectionMode
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
            }`}
          >
            <CheckSquare className="h-4 w-4" strokeWidth={1.6} />
            <span className="hidden sm:inline">{selectionMode ? "Selesai" : "Pilih"}</span>
          </button>
        )}

        {canUploadHere && !debouncedSearch && (
          <>
            <button
              type="button"
              onClick={() => {
                setEditingFolder(null);
                setCreateFolderOpen(true);
              }}
              title="Folder baru"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
            >
              <FolderPlus className="h-4 w-4" strokeWidth={1.6} />
              <span className="hidden sm:inline">Folder</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97]"
            >
              <Upload className="h-4 w-4" strokeWidth={1.75} />
              <span>Unggah</span>
            </button>
          </>
        )}

        {/* Mobile/Tablet Profile Menu (sidebar handles this on lg+) */}
        <div className="relative lg:hidden">
          <button
            type="button"
            onClick={() => setProfileMenuOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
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
              <div className="glass-dock absolute right-0 z-50 mt-2 w-60 rounded-2xl p-2">
                <div className="border-b border-[var(--border)] px-3 py-2">
                  <div className="truncate text-sm font-semibold text-[var(--ink)]">
                    {user?.displayName}
                  </div>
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
                  className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                >
                  {theme === "light" ? (
                    <Moon className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />
                  ) : (
                    <Sun className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />
                  )}
                  <span>{theme === "light" ? "Mode gelap" : "Mode terang"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    navigate("/settings");
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                >
                  <Settings className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />
                  <span>Pengaturan</span>
                </button>

                {user?.role === "admin" && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate("/admin");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                    >
                      <Shield className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
                      <span>Kelola pengguna</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate("/admin/trash");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                    >
                      <Trash2 className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />
                      <span>Kotak sampah</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.6} />
                  <span>Keluar</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <AppShell
      activeNav={scope}
      onSelectScope={handleSelectScopeFromShell}
      activeDropScope={activeDropTarget?.kind === "scope" ? activeDropTarget.scope : null}
      isDraggingInternal={Boolean(dragging)}
      hideMobileTabBar={totalSelected > 0 || Boolean(clipboard)}
      headerContent={headerContent}
    >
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

      {/* Mobile Search Bar */}
      <div className="mb-4 md:hidden">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            strokeWidth={1.6}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Cari foto atau folder"
            className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-8 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Context Row: Breadcrumbs / Scope Heading + Sort & View Switcher */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        {activeFolderId && !debouncedSearch ? (
          <nav className="flex min-w-0 flex-wrap items-center gap-1 text-sm font-medium">
            <button
              type="button"
              data-drop-root="true"
              onClick={() => navigate("/")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 transition-colors ${
                activeDropTarget?.kind === "root"
                  ? "bg-[var(--accent)] text-white shadow-xs ring-2 ring-[var(--accent)]/40"
                  : "text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
              }`}
            >
              <Home className="h-4 w-4" strokeWidth={1.6} />
              <span>Beranda</span>
            </button>

            {breadcrumbs.map((bc, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              const hovered =
                activeDropTarget?.kind === "breadcrumb" && activeDropTarget.id === bc.id;
              return (
                <div key={bc.id} className="flex items-center gap-1">
                  <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" />
                  <button
                    type="button"
                    disabled={isLast}
                    data-drop-breadcrumb-id={!isLast ? bc.id : undefined}
                    onClick={() => navigate(`/folder/${bc.id}`)}
                    className={`max-w-[180px] truncate rounded-xl px-2.5 py-1.5 transition-colors ${
                      hovered
                        ? "bg-[var(--accent)] text-white shadow-xs ring-2 ring-[var(--accent)]/40"
                        : isLast
                          ? "font-semibold text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {bc.name}
                  </button>
                </div>
              );
            })}
          </nav>
        ) : (
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[var(--ink)] lg:hidden">
              {currentSectionTitle}
            </h2>
            <span className="text-xs tabular-nums text-[var(--ink-muted)]">
              {folders.length > 0 ? `${folders.length} folder` : ""}
              {folders.length > 0 && files.length > 0 ? " • " : ""}
              {files.length > 0 ? `${files.length} file` : ""}
            </span>
          </div>
        )}

        {/* Right Controls: Default Folder + Folder Access + Glass Sort Popover + View Mode */}
        <div className="flex items-center gap-2">
          {activeFolderId && currentFolder && !debouncedSearch && (
            <button
              type="button"
              onClick={() => toggleDefaultFolder(currentFolder)}
              className={`glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                defaultTarget?.kind === "folder" && defaultTarget.folderId === currentFolder.id
                  ? "border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--ink)] hover:border-[var(--border-strong)]"
              }`}
            >
              <Star
                className="h-3.5 w-3.5 text-[var(--accent)]"
                fill={
                  defaultTarget?.kind === "folder" && defaultTarget.folderId === currentFolder.id
                    ? "currentColor"
                    : "none"
                }
                strokeWidth={1.7}
              />
              <span>
                {defaultTarget?.kind === "folder" && defaultTarget.folderId === currentFolder.id
                  ? "Default"
                  : "Jadikan Default"}
              </span>
            </button>
          )}

          {activeFolderId && currentFolder?.canManage && !debouncedSearch && (
            <button
              type="button"
              onClick={() => setSharingFolder(currentFolder)}
              className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
            >
              <Users className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
              <span>Akses</span>
            </button>
          )}

          {/* Frosted Glass Sort Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSortMenuOpen((v) => !v)}
              className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
            >
              <ArrowDownUp className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} />
              <span>{SORT_LABELS[sortBy]}</span>
            </button>

            {sortMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setSortMenuOpen(false)}
                />
                <div className="glass-dock absolute right-0 z-40 mt-1.5 w-40 rounded-2xl p-1.5">
                  {(["newest", "name", "size"] as const).map((opt) => {
                    const active = sortBy === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setSortBy(opt);
                          setSortMenuOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                      >
                        <span>{SORT_LABELS[opt]}</span>
                        {active && (
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="glass-pill inline-flex h-9 items-center rounded-xl p-1">
            {(
              [
                { id: "comfortable", label: "Grid lega", icon: Grid2X2 },
                { id: "compact", label: "Grid padat", icon: LayoutGrid },
                { id: "list", label: "Daftar", icon: List },
              ] as const
            ).map((v) => {
              const Icon = v.icon;
              const active = viewMode === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setViewMode(v.id)}
                  title={v.label}
                  aria-label={v.label}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Compact Windows-Explorer-Style Floating Drag Badge */}
      {dragging && dragCursor && (
        <div
          className="glass-dock pointer-events-none fixed left-0 top-0 z-[100] flex max-w-[260px] items-center gap-2.5 rounded-2xl px-3 py-2 shadow-lg"
          style={{
            transform: `translate3d(${Math.min(window.innerWidth - 268, dragCursor.x + 14)}px, ${Math.min(window.innerHeight - 68, dragCursor.y + 14)}px, 0)`,
          }}
        >
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            {dragging.thumbUrl ? (
              <img
                src={dragging.thumbUrl}
                alt=""
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : dragging.primaryKind === "folder" ? (
              <Folder className="h-4 w-4" strokeWidth={1.7} />
            ) : dragging.primaryKind === "video" ? (
              <Film className="h-4 w-4" strokeWidth={1.7} />
            ) : dragging.primaryKind === "document" ? (
              <FileText className="h-4 w-4" strokeWidth={1.7} />
            ) : (
              <File className="h-4 w-4" strokeWidth={1.7} />
            )}
          </div>

          <div className="min-w-0 flex-1">
            {activeDropTarget ? (
              <>
                <p className="truncate text-xs font-semibold text-[var(--accent)]">
                  Pindahkan ke &ldquo;{activeDropTarget.name}&rdquo;
                </p>
                <p className="truncate text-[11px] text-[var(--ink-muted)]">
                  {dragCursor.movableCount} item
                </p>
              </>
            ) : (
              <>
                <p className="truncate text-xs font-semibold text-[var(--ink)]">
                  {dragging.label}
                </p>
                <p className="truncate text-[11px] text-[var(--ink-muted)]">
                  Lepas di folder atau Publik / Pribadi
                </p>
              </>
            )}
          </div>

          {dragging.fileIds.length + dragging.folderIds.length > 1 && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold tabular-nums text-white">
              {activeDropTarget
                ? dragCursor.movableCount
                : dragging.fileIds.length + dragging.folderIds.length}
            </span>
          )}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="mb-4 rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm font-medium text-[var(--danger)]">
          {getApiErrorMessage(error, "Gagal memuat data")}
        </div>
      )}

      {/* Loading skeleton */}
      {isLoading && !data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="glass-card aspect-square rounded-2xl"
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
              const selected = selectedFolderIds.has(folder.id);
              const isDefaultFolder =
                defaultTarget?.kind === "folder" && defaultTarget.folderId === folder.id;
              const dropHover =
                activeDropTarget?.kind === "folder" && activeDropTarget.id === folder.id;
              const isDraggingThisFolder = Boolean(dragging?.folderIds.includes(folder.id));
              const folderModifiable = canWriteFolder(folder);

              return (
                <div
                  key={folder.id}
                  data-folder-id={folder.id}
                  data-drop-folder-id={folder.id}
                  data-folder-name={folder.name}
                  draggable={false}
                  onPointerDown={(e) => {
                    if (folderModifiable) {
                      beginPointerDragForFolder(e, folder);
                    }
                  }}
                  className={`group relative flex select-none items-center justify-between gap-3 rounded-2xl p-3.5 transition-[transform,border-color,background-color,opacity] duration-150 ${
                    dropHover
                      ? "scale-[1.01] border border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]"
                      : selected
                        ? "border border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "glass-card hover:border-[var(--border-strong)]"
                  } ${isDraggingThisFolder ? "opacity-40 scale-[0.97]" : isCutFolder(folder.id) ? "opacity-50" : ""}`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      if (Date.now() < suppressClickUntilRef.current) return;
                      if (selectionMode || e.ctrlKey || e.metaKey || e.shiftKey) {
                        toggleSelectFolder(folder);
                      } else {
                        navigate(`/folder/${folder.id}`);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (selectionMode) {
                          toggleSelectFolder(folder);
                        } else {
                          navigate(`/folder/${folder.id}`);
                        }
                      }
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left outline-none"
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Folder className="h-5 w-5" strokeWidth={1.6} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-[var(--ink)]">
                        {folder.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        {renderFolderBadge(folder)}
                        {isDefaultFolder && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            <Star className="h-2.5 w-2.5" fill="currentColor" strokeWidth={1.6} />
                            <span>Default</span>
                          </span>
                        )}
                        <span className="text-xs tabular-nums text-[var(--ink-muted)]">
                          {folder.itemCount} item
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {/* Folder Selection Circle */}
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectFolder(folder);
                      }}
                      aria-label={`Pilih folder ${folder.name}`}
                      className={`flex h-8 w-8 items-center justify-center rounded-full transition-opacity ${
                        selected || selectionMode
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                          selected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                            : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-transparent"
                        }`}
                      >
                        <Check className="h-3 w-3" strokeWidth={2.75} />
                      </span>
                    </button>

                    {/* Folder Menu */}
                    <div className="relative">
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuFolderId(menuOpen ? null : folder.id);
                        }}
                        aria-label="Menu folder"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                      >
                        <MoreVertical className="h-4 w-4" strokeWidth={1.6} />
                      </button>

                      {menuOpen && (
                        <>
                          <div
                            className="fixed inset-0 z-30"
                            onClick={() => setOpenMenuFolderId(null)}
                          />
                          <div className="glass-dock absolute right-0 z-40 mt-1 w-48 rounded-2xl p-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuFolderId(null);
                                toggleDefaultFolder(folder);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                            >
                              <Star
                                className="h-4 w-4 text-[var(--accent)]"
                                fill={isDefaultFolder ? "currentColor" : "none"}
                                strokeWidth={1.6}
                              />
                              <span>
                                {isDefaultFolder ? "Batalkan default" : "Jadikan default"}
                              </span>
                            </button>
                            {folderModifiable && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuFolderId(null);
                                  setMovePickerState({
                                    open: true,
                                    fileIds: [],
                                    folderIds: [folder.id],
                                    label: folder.name,
                                  });
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                              >
                                <FolderInput
                                  className="h-4 w-4 text-[var(--accent)]"
                                  strokeWidth={1.6}
                                />
                                <span>Pindahkan</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuFolderId(null);
                                handleCopyItems([], [folder.id]);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                            >
                              <Copy
                                className="h-4 w-4 text-[var(--ink-muted)]"
                                strokeWidth={1.6}
                              />
                              <span>Salin</span>
                            </button>
                            {folderModifiable && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuFolderId(null);
                                  handleCutItems([], [folder.id]);
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                              >
                                <Scissors
                                  className="h-4 w-4 text-[var(--ink-muted)]"
                                  strokeWidth={1.6}
                                />
                                <span>Potong</span>
                              </button>
                            )}
                            {folder.canManage && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuFolderId(null);
                                  setSharingFolder(folder);
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                              >
                                <Users
                                  className="h-4 w-4 text-[var(--accent)]"
                                  strokeWidth={1.6}
                                />
                                <span>Atur akses</span>
                              </button>
                            )}
                            {folderModifiable && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuFolderId(null);
                                    setEditingFolder(folder);
                                    setCreateFolderOpen(true);
                                  }}
                                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-normal text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                                >
                                  <PencilLine
                                    className="h-4 w-4 text-[var(--ink-muted)]"
                                    strokeWidth={1.6}
                                  />
                                  <span>Ubah nama</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteFolder(folder)}
                                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                                >
                                  <Trash2 className="h-4 w-4" strokeWidth={1.6} />
                                  <span>Hapus</span>
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Virtualized Photo & File Grid / List */}
      <div ref={gridWrapperRef} className="w-full">
        {files.length > 0 && (
          <div
            className="relative w-full"
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const startIndex = virtualRow.index * cols;
              const rowFiles = files.slice(startIndex, startIndex + cols);
              const topOffset = virtualRow.start - virtualizer.options.scrollMargin;

              return (
                <div
                  key={virtualRow.key}
                  className="absolute left-0 top-0 grid w-full"
                  style={{
                    transform: `translateY(${topOffset}px)`,
                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                    gap: `${gap}px`,
                  }}
                >
                  {rowFiles.map((file) => (
                    <MediaTile
                      key={file.id}
                      file={file}
                      selected={selectedFileIds.has(file.id)}
                      selectionMode={selectionMode}
                      isCut={isCutFile(file.id)}
                      isDragging={Boolean(dragging?.fileIds.includes(file.id))}
                      canDrag={canWriteFile(file)}
                      viewMode={viewMode === "list" ? "list" : "grid"}
                      onToggleSelect={toggleSelectFile}
                      onEnterSelectMode={enterSelectFile}
                      onOpen={(f) => {
                        if (Date.now() < suppressClickUntilRef.current) return;
                        setLightboxFileId(f.id);
                      }}
                      onPointerDragStart={beginPointerDragForFile}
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
        <div className="glass-surface mt-8 flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Folder className="h-6 w-6" strokeWidth={1.6} />
          </div>
          <p className="mt-4 text-base font-semibold text-[var(--ink)]">
            {debouncedSearch ? "Tidak ada hasil" : "Lokasi masih kosong"}
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {debouncedSearch
              ? "Coba kata kunci lain"
              : canUploadHere
                ? "Seret foto atau file ke sini untuk mengunggah"
                : "Folder dibagikan oleh keluarga akan muncul di sini"}
          </p>
          {canUploadHere && !debouncedSearch && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              <Upload className="h-4 w-4" strokeWidth={1.75} />
              <span>Unggah foto atau file</span>
            </button>
          )}
        </div>
      )}

      {/* Overlays, Dock & Modals */}
      <DropzoneOverlay visible={isDraggingExternal && canUploadHere} />

      <BottomActionDock
        selectedCount={totalSelected}
        selectedFileCount={selectedFiles.length}
        totalCount={totalItemsInView}
        canMoveOrCut={canModifySelected}
        canDelete={canModifySelected}
        isDownloading={isDownloading}
        isDeleting={isDeletingFiles || isDeletingFolders}
        onSelectAll={handleSelectAll}
        onMove={() =>
          setMovePickerState({
            open: true,
            fileIds: selectedFiles.map((f) => f.id),
            folderIds: selectedFolders.map((f) => f.id),
            label: formatSelectionLabel(
              selectedFiles.map((f) => f.id),
              selectedFolders.map((f) => f.id)
            ),
          })
        }
        onCopy={() =>
          handleCopyItems(
            selectedFiles.map((f) => f.id),
            selectedFolders.map((f) => f.id)
          )
        }
        onCut={() =>
          handleCutItems(
            selectedFiles.map((f) => f.id),
            selectedFolders.map((f) => f.id)
          )
        }
        onDownload={() => void downloadFiles(selectedFiles, currentFolder?.name ?? null)}
        onDelete={() => void handleBulkDelete()}
        onCancel={clearSelection}
      />

      <ClipboardPasteBar
        canUploadHere={canUploadHere}
        isHiddenBySelection={totalSelected > 0}
        isPasting={isMutatingTransfer}
        onPaste={() => void handlePasteHere()}
      />

      <UploadProgressPill
        liftForBottomDock={totalSelected > 0 || Boolean(clipboard)}
        onRetryFinished={() => void revalidateVault()}
      />

      <CreateFolderModal
        open={createFolderOpen}
        parentId={activeFolderId}
        defaultAccessMode={
          !activeFolderId && scope === "public"
            ? "public_write"
            : activeFolderId
              ? "inherit"
              : "private"
        }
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

      <MovePickerModal
        open={movePickerState.open}
        itemLabel={movePickerState.label}
        excludedFolderIds={movePickerState.folderIds}
        currentFolderId={activeFolderId}
        currentScope={scope}
        isMoving={isMutatingTransfer}
        onClose={() =>
          setMovePickerState({ open: false, fileIds: [], folderIds: [], label: "" })
        }
        onConfirm={async (targetFolderId, targetVisibility) => {
          await executeMove(
            movePickerState.fileIds,
            movePickerState.folderIds,
            targetFolderId,
            targetVisibility
          );
          setMovePickerState({ open: false, fileIds: [], folderIds: [], label: "" });
        }}
      />

      <Lightbox
        files={files}
        activeId={lightboxFileId}
        canWriteFile={canWriteFile}
        canDeleteFile={canWriteFile}
        onClose={() => setLightboxFileId(null)}
        onSelectId={(id) => setLightboxFileId(id)}
        onDownload={(file) => void downloadFiles([file], currentFolder?.name ?? null)}
        onDelete={(file) => void handleDeleteSingleFromLightbox(file)}
      />
    </AppShell>
  );
}
