import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowDownUp,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Globe,
  Home,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  Minus,
  MoreVertical,
  PencilLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { BottomActionDock } from "@components/BottomActionDock";
import { ClipboardPasteBar } from "@components/ClipboardPasteBar";
import { confirmDialog, useConfirmStore } from "@components/confirmStore";
import { ContextMenu, type ContextMenuItem } from "@components/ContextMenu";
import { DropzoneOverlay } from "@components/DropzoneOverlay";
import { FileInfoModal } from "@components/FileInfoModal";
import { PullToRefreshIndicator, usePullToRefresh } from "@components/PullToRefresh";
import { UploadProgressPill } from "@components/UploadProgressPill";
import { useBulkDownload } from "@hooks/useBulkDownload";
import { useDebounce } from "@hooks/useDebounce";
import {
  buildMediaUrl,
  getApiErrorMessage,
  hasHandledStartupRedirect,
  markStartupRedirectHandled,
  peekMediaUrl,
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
  vaultService,
  type FileItem,
  type FolderAccessMode,
  type FolderItem,
  type FolderTreeNode,
  type InternalUserItem,
  type ItemVisibility,
  type VaultDragPayload,
  type VaultScope,
} from "@stores/index";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "motion/react";
import { CreateFolderModal } from "./components/CreateFolderModal";
import { FolderInfoModal } from "./components/FolderInfoModal";
import { Lightbox } from "./components/Lightbox";
import { MediaTile } from "./components/MediaTile";
import { MovePickerModal } from "./components/MovePickerModal";
import { RenameFileModal } from "./components/RenameFileModal";
import { ShareFolderModal } from "./components/ShareFolderModal";
import { UserFilterModal } from "./components/UserFilterModal";

type SortOption = "uploaded" | "newest" | "name" | "size" | "stale";
type GroupByOption = "none" | "day" | "month";
type ViewMode = "grid" | "list";

type VirtualRow =
  | { kind: "group-header"; key: string; group: FileGroup }
  | { kind: "file-row"; key: string; files: FileItem[] };

interface ColBounds {
  min: number;
  max: number;
  defaultCols: number;
}

interface FileGroup {
  key: string;
  label: string;
  sortKey: number;
  files: FileItem[];
}

interface UserVaultSection {
  ownerId: string;
  ownerName: string;
  folders: FolderItem[];
  files: FileItem[];
}

interface DroppedFileWithDir {
  file: File;
  relativeDir: string;
}

interface ExtractedDropResult {
  files: DroppedFileWithDir[];
  emptyDirs: string[];
  hasDirectories: boolean;
}

function normalizeRelativeDir(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash <= 0) return "";
  return normalized.slice(0, lastSlash);
}

function getFileRelativeDir(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return rel ? normalizeRelativeDir(rel) : "";
}

async function isReadableFile(file: File): Promise<boolean> {
  if (file.size > 0 || file.type !== "") return true;
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

async function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function extractDroppedEntries(
  items: DataTransferItemList | null | undefined,
  fallbackFiles: File[]
): Promise<ExtractedDropResult> {
  // Capture FileSystemEntry handles synchronously before any await (browser clears DataTransferItemList async)
  const entries: FileSystemEntry[] = [];
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind !== "file") continue;
      const withEntry = item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntry | null;
      };
      const entry =
        typeof withEntry.webkitGetAsEntry === "function" ? withEntry.webkitGetAsEntry() : null;
      if (entry) {
        entries.push(entry);
      }
    }
  }

  const files: DroppedFileWithDir[] = [];
  const emptyDirs: string[] = [];
  let hasDirectories = false;

  if (entries.length > 0) {
    const walkEntry = async (entry: FileSystemEntry, parentPath: string): Promise<void> => {
      if (entry.isFile) {
        const fileEntry = entry as FileSystemFileEntry;
        const file = await new Promise<File>((resolve, reject) => {
          fileEntry.file(resolve, reject);
        });
        const relDir = parentPath || getFileRelativeDir(file);
        if (relDir) {
          hasDirectories = true;
        }
        files.push({ file, relativeDir: relDir });
        return;
      }

      if (entry.isDirectory) {
        hasDirectories = true;
        const dirEntry = entry as FileSystemDirectoryEntry;
        const dirPath = parentPath ? `${parentPath}/${dirEntry.name}` : dirEntry.name;
        emptyDirs.push(dirPath);
        const reader = dirEntry.createReader();
        const children = await readAllDirectoryEntries(reader);
        for (const child of children) {
          await walkEntry(child, dirPath);
        }
      }
    };

    for (const entry of entries) {
      await walkEntry(entry, "");
    }

    return { files, emptyDirs, hasDirectories };
  }

  // Fallback when webkitGetAsEntry is unavailable (e.g. synthetic drops or older engines)
  for (const file of fallbackFiles) {
    const relDir = getFileRelativeDir(file);
    if (relDir) {
      hasDirectories = true;
      files.push({ file, relativeDir: relDir });
    } else if (await isReadableFile(file)) {
      files.push({ file, relativeDir: "" });
    }
  }

  return { files, emptyDirs, hasDirectories };
}

type VaultContextMenuState =
  | { kind: "empty"; x: number; y: number }
  | { kind: "file"; file: FileItem; x: number; y: number }
  | { kind: "folder-context"; folder: FolderItem; x: number; y: number }
  | {
      kind: "folder-button";
      folder: FolderItem;
      x: number;
      y: number;
      anchorTop: number;
      align: "right";
      triggerId: string;
    };

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(
    target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")
  );
}

type DropTarget =
  | { kind: "folder"; id: string; name: string }
  | { kind: "breadcrumb"; id: string; name: string }
  | { kind: "root"; name: string }
  | { kind: "scope"; scope: "public" | "private"; name: string };

const SORT_LABELS: Record<SortOption, string> = {
  uploaded: "Baru diunggah",
  newest: "Tanggal diambil",
  name: "Nama",
  size: "Ukuran",
  stale: "Lama tak dilihat",
};

const GROUP_LABELS: Record<GroupByOption, string> = {
  none: "Tanpa grup",
  day: "Per hari",
  month: "Per bulan",
};

const DAY_LABEL_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const MONTH_LABEL_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  month: "long",
  year: "numeric",
});

function buildFileGroups(
  files: FileItem[],
  groupBy: GroupByOption,
  sortBy: SortOption
): FileGroup[] {
  if (groupBy === "none" || files.length === 0) return [];

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(yesterday.getDate()).padStart(2, "0")}`;

  const bucketMap = new Map<string, FileGroup>();

  for (const file of files) {
    const ts = sortBy === "uploaded" ? file.createdAt : (file.takenAt ?? file.createdAt);
    const date = new Date(ts);
    const y = date.getFullYear();
    const m = date.getMonth();
    const d = date.getDate();

    let key: string;
    let label: string;
    let sortKey: number;

    if (groupBy === "day") {
      key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      sortKey = new Date(y, m, d).getTime();
      if (key === todayKey) {
        label = "Hari ini";
      } else if (key === yesterdayKey) {
        label = "Kemarin";
      } else {
        label = DAY_LABEL_FORMATTER.format(date);
      }
    } else {
      key = `${y}-${String(m + 1).padStart(2, "0")}`;
      sortKey = new Date(y, m, 1).getTime();
      label = MONTH_LABEL_FORMATTER.format(date);
    }

    const existing = bucketMap.get(key);
    if (existing) {
      existing.files.push(file);
    } else {
      bucketMap.set(key, { key, label, sortKey, files: [file] });
    }
  }

  return Array.from(bucketMap.values()).sort((a, b) => b.sortKey - a.sortKey);
}

function getColBounds(width: number): ColBounds {
  if (width < 640) return { min: 2, max: 8, defaultCols: 3 };
  if (width < 1024) return { min: 2, max: 10, defaultCols: 4 };
  return { min: 3, max: 14, defaultCols: 5 };
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readSavedViewMode(): ViewMode {
  const saved = window.localStorage.getItem("fanvault.viewMode");
  if (saved === "list") return "list";
  if (saved === "grid" || saved === "comfortable" || saved === "compact") return "grid";
  const legacy = window.localStorage.getItem("fanvault.view");
  return legacy === "list" ? "list" : "grid";
}

function readSavedGridCols(): number | null {
  const raw = window.localStorage.getItem("fanvault.gridCols");
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 && n <= 24 ? n : null;
}

function parseScopeParam(raw: string | null): VaultScope {
  if (
    raw === "public" ||
    raw === "private" ||
    raw === "shared" ||
    raw === "others" ||
    raw === "all"
  ) {
    return raw;
  }
  return "all";
}

export default function VaultPage() {
  const { folderId } = useParams<{ folderId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const activeFolderId = folderId ?? null;

  const { user } = useAuth();
  const defaultTarget = useDefaultFolderStore((s) => s.target);
  const setDefaultTarget = useDefaultFolderStore((s) => s.setDefaultTarget);

  const [scope, setScope] = useState<VaultScope>(() => {
    const parsed = parseScopeParam(searchParams.get("scope"));
    return parsed === "others" && user?.role !== "admin" ? "all" : parsed;
  });
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebounce(searchInput, 260);

  useEffect(() => {
    const paramScope = searchParams.get("scope");
    if (paramScope) {
      const parsed = parseScopeParam(paramScope);
      if (parsed === "others" && user && user.role !== "admin") {
        setScope("all");
        if (!activeFolderId) {
          setSearchParams({}, { replace: true });
        }
        return;
      }
      setScope(parsed);
    }
  }, [activeFolderId, searchParams, setSearchParams, user]);

  useEffect(() => {
    if (scope === "others" && user && user.role !== "admin") {
      setScope("all");
      if (!activeFolderId) {
        setSearchParams({}, { replace: true });
      }
    }
  }, [activeFolderId, scope, setSearchParams, user]);

  const effectiveScope: VaultScope =
    scope === "others" && user?.role !== "admin" ? "all" : scope;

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
    return saved === "uploaded" ||
      saved === "name" ||
      saved === "size" ||
      saved === "newest" ||
      saved === "stale"
      ? saved
      : "uploaded";
  });
  const [groupBy, setGroupBy] = useState<GroupByOption>(() => {
    const saved = window.localStorage.getItem("fanvault.groupBy");
    if (saved === "day" || saved === "month" || saved === "none") return saved;
    return "month";
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [collapsedUserSections, setCollapsedUserSections] = useState<Set<string>>(() => new Set());
  const [uploadedByUser, setUploadedByUser] = useState<InternalUserItem | null>(null);
  const [userFilterOpen, setUserFilterOpen] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>(readSavedViewMode);
  const [gridColsPref, setGridColsPref] = useState<number | null>(readSavedGridCols);

  useEffect(() => {
    window.localStorage.setItem("fanvault.sort", sortBy);
  }, [sortBy]);

  useEffect(() => {
    window.localStorage.setItem("fanvault.groupBy", groupBy);
  }, [groupBy]);

  useEffect(() => {
    window.localStorage.setItem("fanvault.viewMode", viewMode);
  }, [viewMode]);

  useEffect(() => {
    if (gridColsPref !== null) {
      window.localStorage.setItem("fanvault.gridCols", String(gridColsPref));
    }
  }, [gridColsPref]);

  useEffect(() => {
    setCollapsedGroups(new Set());
  }, [groupBy, activeFolderId, effectiveScope]);

  useEffect(() => {
    setCollapsedUserSections(new Set());
  }, [activeFolderId, effectiveScope]);

  useEffect(() => {
    if (
      effectiveScope === "private" ||
      effectiveScope === "shared" ||
      effectiveScope === "others" ||
      (!activeFolderId && effectiveScope === "all")
    ) {
      setUploadedByUser(null);
    }
  }, [activeFolderId, effectiveScope]);

  const effectiveUploadedBy =
    effectiveScope === "private" ||
    effectiveScope === "shared" ||
    effectiveScope === "others" ||
    (!activeFolderId && effectiveScope === "all")
      ? null
      : (uploadedByUser?.id ?? null);

  const { data, isLoading, error } = useVaultContents(
    effectiveScope,
    activeFolderId,
    debouncedSearch,
    effectiveUploadedBy
  );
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
  const uploadTasks = useUploadQueueStore((s) => s.tasks);
  const retryFailedUploads = useUploadQueueStore((s) => s.retryFailed);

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
  const [infoModalFile, setInfoModalFile] = useState<FileItem | null>(null);
  const [infoModalFolder, setInfoModalFolder] = useState<FolderItem | null>(null);
  const [renamingFile, setRenamingFile] = useState<FileItem | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<FolderItem | null>(null);
  const [sharingFolder, setSharingFolder] = useState<FolderItem | null>(null);
  const [movePickerState, setMovePickerState] = useState<{
    open: boolean;
    fileIds: string[];
    folderIds: string[];
    label: string;
  }>({ open: false, fileIds: [], folderIds: [], label: "" });

  const [contextMenu, setContextMenu] = useState<VaultContextMenuState | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [isDraggingExternal, setIsDraggingExternal] = useState(false);
  const [activeDropTarget, setActiveDropTarget] = useState<DropTarget | null>(null);
  const [dragCursor, setDragCursor] = useState<{
    x: number;
    y: number;
    movableCount: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileOptionsRef = useRef<HTMLDivElement | null>(null);
  const gridWrapperRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const lastPointerTypeRef = useRef<string>("mouse");
  const folderHoldTimerRef = useRef<number | null>(null);
  const folderHoldOriginRef = useRef<{ x: number; y: number } | null>(null);
  const [gridScrollMargin, setGridScrollMargin] = useState(0);
  const [isGridPinching, setIsGridPinching] = useState(false);
  const [zoomHud, setZoomHud] = useState<{ cols: number; tick: number } | null>(null);
  const zoomHudTimerRef = useRef<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  const clearFolderHold = useCallback(() => {
    if (folderHoldTimerRef.current !== null) {
      window.clearTimeout(folderHoldTimerRef.current);
      folderHoldTimerRef.current = null;
    }
    folderHoldOriginRef.current = null;
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      lastPointerTypeRef.current = e.pointerType;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      clearFolderHold();
    };
  }, [clearFolderHold]);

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

  // Close sort & mobile options dropdowns on outside pointerdown or Escape
  useEffect(() => {
    if (!sortMenuOpen && !mobileOptionsOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (sortMenuOpen && target && !sortMenuRef.current?.contains(target)) {
        setSortMenuOpen(false);
      }
      if (mobileOptionsOpen && target && !mobileOptionsRef.current?.contains(target)) {
        setMobileOptionsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSortMenuOpen(false);
        setMobileOptionsOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [sortMenuOpen, mobileOptionsOpen]);

  // Reset selection on navigation / scope switch
  useEffect(() => {
    setSelectionMode(false);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
    lastClickedFileIdRef.current = null;
    setContextMenu(null);
  }, [activeFolderId, scope]);

  const rawFolders = data?.folders ?? [];
  const rawFiles = data?.files ?? [];
  const breadcrumbs = data?.breadcrumbs ?? [];
  const currentFolder = data?.currentFolder ?? null;
  const canUploadHere =
    !activeFolderId && effectiveScope === "others" ? false : (data?.canUploadHere ?? true);

  const isPublicContext =
    effectiveScope === "public" ||
    currentFolder?.effectiveMode === "public_read" ||
    currentFolder?.effectiveMode === "public_write";

  useEffect(() => {
    if (activeFolderId && currentFolder && currentFolder.effectiveMode === "private") {
      setUploadedByUser(null);
    }
  }, [activeFolderId, currentFolder]);

  const folders = useMemo(() => {
    const list = [...rawFolders];
    if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name, "id", { sensitivity: "base" }));
    } else if (sortBy === "newest" || sortBy === "uploaded") {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return list;
  }, [rawFolders, sortBy]);

  const files = useMemo(() => {
    const list = [...rawFiles];
    if (sortBy === "uploaded") {
      list.sort((a, b) => b.createdAt - a.createdAt);
    } else if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name, "id", { sensitivity: "base" }));
    } else if (sortBy === "size") {
      list.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else if (sortBy === "stale") {
      list.sort(
        (a, b) => (a.lastSeenAt ?? 0) - (b.lastSeenAt ?? 0) || a.createdAt - b.createdAt
      );
    } else {
      list.sort((a, b) => (b.takenAt ?? b.createdAt) - (a.takenAt ?? a.createdAt));
    }
    return list;
  }, [rawFiles, sortBy]);

  const isOthersGroupedView =
    effectiveScope === "others" && !activeFolderId && !debouncedSearch;

  const userSections = useMemo<UserVaultSection[]>(() => {
    if (!isOthersGroupedView) return [];
    const sectionMap = new Map<string, UserVaultSection>();

    for (const folder of folders) {
      const ownerName = folder.ownerName?.trim() || "Pengguna";
      const existing = sectionMap.get(folder.ownerId);
      if (existing) {
        if (existing.ownerName === "Pengguna" && folder.ownerName?.trim()) {
          existing.ownerName = ownerName;
        }
        existing.folders.push(folder);
      } else {
        sectionMap.set(folder.ownerId, {
          ownerId: folder.ownerId,
          ownerName,
          folders: [folder],
          files: [],
        });
      }
    }

    for (const file of files) {
      const ownerName = file.ownerName?.trim() || "Pengguna";
      const existing = sectionMap.get(file.ownerId);
      if (existing) {
        if (existing.ownerName === "Pengguna" && file.ownerName?.trim()) {
          existing.ownerName = ownerName;
        }
        existing.files.push(file);
      } else {
        sectionMap.set(file.ownerId, {
          ownerId: file.ownerId,
          ownerName,
          folders: [],
          files: [file],
        });
      }
    }

    return Array.from(sectionMap.values()).sort((a, b) =>
      a.ownerName.localeCompare(b.ownerName, "id", { sensitivity: "base" })
    );
  }, [files, folders, isOthersGroupedView]);

  const groupedFiles = useMemo(
    () =>
      isOthersGroupedView || groupBy === "none" ? [] : buildFileGroups(files, groupBy, sortBy),
    [files, groupBy, isOthersGroupedView, sortBy]
  );

  const orderedFiles = useMemo(() => {
    if (isOthersGroupedView) {
      return userSections.flatMap((section) => section.files);
    }
    return groupBy === "none" ? files : groupedFiles.flatMap((g) => g.files);
  }, [files, groupBy, groupedFiles, isOthersGroupedView, userSections]);

  const allGroupsCollapsed =
    groupedFiles.length > 0 && groupedFiles.every((g) => collapsedGroups.has(g.key));

  const toggleGroupCollapsed = useCallback((key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const toggleUserSectionCollapsed = useCallback((ownerId: string) => {
    setCollapsedUserSections((prev) => {
      const next = new Set(prev);
      if (next.has(ownerId)) {
        next.delete(ownerId);
      } else {
        next.add(ownerId);
      }
      return next;
    });
  }, []);

  const toggleAllGroupsCollapsed = useCallback(() => {
    if (allGroupsCollapsed) {
      setCollapsedGroups(new Set());
    } else {
      setCollapsedGroups(new Set(groupedFiles.map((g) => g.key)));
    }
  }, [allGroupsCollapsed, groupedFiles]);

  const viewUploadTasks = useMemo(() => {
    if (debouncedSearch) return [];
    if (activeFolderId === null && effectiveScope === "others") return [];
    return uploadTasks.filter((t) => {
      if (t.folderId !== activeFolderId) return false;
      if (activeFolderId === null) {
        if (effectiveScope === "public" && t.visibility !== "public") return false;
        if (effectiveScope === "private" && t.visibility !== "private") return false;
        if (effectiveScope === "shared") return false;
      }
      return true;
    });
  }, [uploadTasks, debouncedSearch, activeFolderId, effectiveScope]);

  const activeUploadTasks = useMemo(
    () => viewUploadTasks.filter((t) => t.status !== "done"),
    [viewUploadTasks]
  );

  const inlineUploadSummary = useMemo(() => {
    if (activeUploadTasks.length === 0) return null;
    const total = viewUploadTasks.length;
    const doneCount = viewUploadTasks.filter((t) => t.status === "done").length;
    const uploadingTasks = activeUploadTasks.filter((t) => t.status === "uploading");
    const queuedTasks = activeUploadTasks.filter((t) => t.status === "queued");
    const errorTasks = activeUploadTasks.filter((t) => t.status === "error");
    const activeCount = uploadingTasks.length + queuedTasks.length;
    const currentTask =
      uploadingTasks[0] ?? queuedTasks[0] ?? errorTasks[0] ?? activeUploadTasks[0];
    const avgProgress =
      total > 0
        ? Math.max(
          0,
          Math.min(
            100,
            Math.round(viewUploadTasks.reduce((acc, t) => acc + t.progress, 0) / total)
          )
        )
        : 0;

    return {
      total,
      doneCount,
      activeCount,
      errorCount: errorTasks.length,
      currentTaskName: currentTask?.name ?? "",
      avgProgress,
    };
  }, [activeUploadTasks, viewUploadTasks]);

  const totalNonDoneUploads = useMemo(
    () => uploadTasks.filter((t) => t.status !== "done").length,
    [uploadTasks]
  );

  const hideUploadPillForInline =
    activeUploadTasks.length > 0 && activeUploadTasks.length === totalNonDoneUploads;

  const handlePullRefresh = useCallback(async () => {
    await revalidateVault();
  }, [revalidateVault]);

  const pullToRefreshDisabled = Boolean(
    lightboxFileId ||
      infoModalFile ||
      renamingFile ||
      createFolderOpen ||
      sharingFolder ||
      userFilterOpen ||
      movePickerState.open ||
      contextMenu ||
      sortMenuOpen ||
      mobileOptionsOpen ||
      dragging ||
      isDraggingExternal ||
      isGridPinching
  );

  const { pullDistance, threshold: pullThreshold, isRefreshing: isPullRefreshing } =
    usePullToRefresh({
      onRefresh: handlePullRefresh,
      disabled: pullToRefreshDisabled,
    });

  const colBounds = getColBounds(viewportWidth);
  const gridCols = clampNumber(
    gridColsPref ?? colBounds.defaultCols,
    colBounds.min,
    colBounds.max
  );
  const effectiveCols = viewMode === "list" ? 1 : gridCols;
  const approxTilePx = gridWidth / Math.max(1, effectiveCols);
  const gap = viewMode === "list" ? 8 : approxTilePx < 76 ? 4 : approxTilePx < 130 ? 8 : 12;
  const tileSizePx =
    viewMode === "list"
      ? 0
      : Math.max(
        1,
        Math.floor((gridWidth - gap * (effectiveCols - 1)) / Math.max(1, effectiveCols))
      );

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Latest zoom state for non-React (native) gesture listeners
  const zoomStateRef = useRef({ cols: gridCols, min: colBounds.min, max: colBounds.max });
  zoomStateRef.current = { cols: gridCols, min: colBounds.min, max: colBounds.max };

  const flashZoomHud = useCallback((cols: number) => {
    setZoomHud({ cols, tick: Date.now() });
    if (zoomHudTimerRef.current !== null) window.clearTimeout(zoomHudTimerRef.current);
    zoomHudTimerRef.current = window.setTimeout(() => {
      setZoomHud(null);
      zoomHudTimerRef.current = null;
    }, 1200);
  }, []);

  useEffect(
    () => () => {
      if (zoomHudTimerRef.current !== null) window.clearTimeout(zoomHudTimerRef.current);
    },
    []
  );

  /** delta > 0 => more columns (zoom out); delta < 0 => fewer columns (zoom in). */
  const stepGridCols = useCallback(
    (delta: number): boolean => {
      const { cols, min, max } = zoomStateRef.current;
      const next = clampNumber(cols + delta, min, max);
      if (next === cols) {
        flashZoomHud(cols);
        return false;
      }
      zoomStateRef.current = { cols: next, min, max };
      setGridColsPref(next);
      flashZoomHud(next);
      return true;
    },
    [flashZoomHud]
  );

  const gridZoomActive = viewMode === "grid" && !lightboxFileId;

  // Desktop Ctrl/Cmd + Wheel (and trackpad pinch) zoom
  useEffect(() => {
    const el = gridWrapperRef.current;
    if (!el || !gridZoomActive) return;
    let acc = 0;
    let lastTs = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastTs > 320) acc = 0;
      lastTs = now;
      acc += e.deltaY;
      if (acc >= 48) {
        acc = 0;
        stepGridCols(1);
      } else if (acc <= -48) {
        acc = 0;
        stepGridCols(-1);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [gridZoomActive, stepGridCols, isLoading, data]);

  // Mobile two-finger pinch-to-zoom
  useEffect(() => {
    const el = gridWrapperRef.current;
    if (!el || !gridZoomActive) return;
    let anchorDist = 0;
    let pinching = false;

    const dist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const resetVisual = () => {
      el.style.transition = "transform 160ms ease-out";
      el.style.transform = "";
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        anchorDist = Math.max(1, dist(e.touches));
        pinching = true;
        el.style.transition = "none";
        el.style.transformOrigin = "50% 30%";
        setIsGridPinching(true);
      }
    };
    const onMove = (e: TouchEvent) => {
      if (!pinching || e.touches.length !== 2) return;
      e.preventDefault();
      const d = dist(e.touches);
      const scale = d / anchorDist;
      if (scale >= 1.24) {
        stepGridCols(-1);
        anchorDist = Math.max(1, d);
        navigator.vibrate?.(8);
        el.style.transform = "";
        return;
      }
      if (scale <= 0.8) {
        stepGridCols(1);
        anchorDist = Math.max(1, d);
        navigator.vibrate?.(8);
        el.style.transform = "";
        return;
      }
      el.style.transform = `scale(${clampNumber(scale, 0.92, 1.08).toFixed(3)})`;
    };
    const onEnd = (e: TouchEvent) => {
      if (!pinching) return;
      if (e.touches.length < 2) {
        pinching = false;
        resetVisual();
        setIsGridPinching(false);
      }
    };

    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      el.style.transform = "";
      el.style.transition = "";
      setIsGridPinching(false);
    };
  }, [gridZoomActive, stepGridCols, isLoading, data]);

  // Unified flat row model for BOTH flat and grouped views
  const virtualRows = useMemo<VirtualRow[]>(() => {
    if (isOthersGroupedView) return [];
    const rows: VirtualRow[] = [];
    const perRow = Math.max(1, effectiveCols);
    if (groupBy === "none") {
      for (let i = 0, r = 0; i < files.length; i += perRow, r += 1) {
        rows.push({ kind: "file-row", key: `row:all:${r}`, files: files.slice(i, i + perRow) });
      }
      return rows;
    }
    for (const group of groupedFiles) {
      rows.push({ kind: "group-header", key: `hdr:${group.key}`, group });
      if (collapsedGroups.has(group.key)) continue;
      for (let i = 0, r = 0; i < group.files.length; i += perRow, r += 1) {
        rows.push({
          kind: "file-row",
          key: `row:${group.key}:${r}`,
          files: group.files.slice(i, i + perRow),
        });
      }
    }
    return rows;
  }, [files, groupBy, groupedFiles, collapsedGroups, effectiveCols, isOthersGroupedView]);

  const fileRowHeight = viewMode === "list" ? 68 + gap : tileSizePx + gap;
  const hasInlineUploadStrip = Boolean(inlineUploadSummary);

  useLayoutEffect(() => {
    const el = gridWrapperRef.current;
    if (el) {
      setGridScrollMargin(el.offsetTop);
    }
  }, [
    folders.length,
    files.length,
    hasInlineUploadStrip,
    activeFolderId,
    effectiveScope,
    viewMode,
    gridWidth,
    groupBy,
    effectiveCols,
  ]);

  const virtualizer = useWindowVirtualizer({
    count: virtualRows.length,
    estimateSize: (index) =>
      virtualRows[index]?.kind === "group-header" ? 52 : fileRowHeight,
    overscan: 6,
    scrollMargin: gridScrollMargin,
    getItemKey: (index) => virtualRows[index]?.key ?? index,
  });

  // Re-measure virtualizer rows synchronously before paint whenever grid geometry changes
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [
    virtualizer,
    effectiveCols,
    tileSizePx,
    viewMode,
    groupBy,
    collapsedGroups,
    gap,
    gridScrollMargin,
    virtualRows.length,
  ]);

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
      if (arr.length >= 5) {
        toast.info(`Menyiapkan ${arr.length} file untuk diunggah...`);
      }
      void enqueueFiles(arr, activeFolderId, activeUploadVisibility, () => {
        void revalidateVault();
      });
    },
    [activeFolderId, activeUploadVisibility, canUploadHere, enqueueFiles, revalidateVault]
  );

  const handleUploadWithFolders = useCallback(
    async (payload: { files: DroppedFileWithDir[]; emptyDirs?: string[] }) => {
      const { files: entries, emptyDirs = [] } = payload;
      if (entries.length === 0 && emptyDirs.length === 0) return;
      if (!canUploadHere) {
        toast.error("Folder ini hanya bisa dilihat");
        return;
      }

      try {
        let treeNodes: FolderTreeNode[] = [];
        try {
          treeNodes = await vaultService.getFolderTree();
        } catch {
          treeNodes = [];
        }

        const pathToFolderId = new Map<string, string>();
        const knownChildren = new Map<string, FolderTreeNode[]>();

        for (const node of treeNodes) {
          const parentKey = node.parentId ?? "__root__";
          const bucket = knownChildren.get(parentKey);
          if (bucket) {
            bucket.push(node);
          } else {
            knownChildren.set(parentKey, [node]);
          }
        }

        const findExistingChild = (parentId: string | null, segment: string): string | null => {
          const lower = segment.toLowerCase();
          if (parentId === activeFolderId) {
            const match = rawFolders.find(
              (f) => f.name.toLowerCase() === lower && f.canWrite
            );
            if (match) return match.id;
          }
          const siblings = knownChildren.get(parentId ?? "__root__") ?? [];
          const treeMatch = siblings.find((n) => {
            if (n.name.toLowerCase() !== lower || !n.canWrite) return false;
            if (parentId === null) {
              const isPublicNode =
                n.effectiveMode === "public_read" || n.effectiveMode === "public_write";
              if (scope === "public" && !isPublicNode) return false;
              if (scope === "private" && isPublicNode) return false;
            }
            return true;
          });
          return treeMatch?.id ?? null;
        };

        let createdFolderCount = 0;

        const ensureFolderPath = async (relDir: string): Promise<string | null> => {
          const segments = relDir
            .replace(/\\/g, "/")
            .split("/")
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && s !== "." && s !== "..");
          if (segments.length === 0) return activeFolderId;

          let currentParentId: string | null = activeFolderId;
          let builtPath = "";

          for (const segment of segments) {
            builtPath = builtPath ? `${builtPath}/${segment}` : segment;
            const cached = pathToFolderId.get(builtPath);
            if (cached) {
              currentParentId = cached;
              continue;
            }

            const existingId = findExistingChild(currentParentId, segment);
            if (existingId) {
              pathToFolderId.set(builtPath, existingId);
              currentParentId = existingId;
              continue;
            }

            const accessMode: FolderAccessMode =
              currentParentId === null
                ? scope === "public"
                  ? "public_write"
                  : "private"
                : "inherit";

            const created = await vaultService.createFolder({
              name: segment,
              parentId: currentParentId,
              accessMode,
            });
            createdFolderCount += 1;
            pathToFolderId.set(builtPath, created.id);
            const parentKey = currentParentId ?? "__root__";
            const bucket = knownChildren.get(parentKey) ?? [];
            bucket.push({
              id: created.id,
              parentId: created.parentId,
              ownerId: created.ownerId,
              name: created.name,
              accessMode: created.accessMode,
              effectiveMode: created.effectiveMode,
              canWrite: created.canWrite,
            });
            knownChildren.set(parentKey, bucket);
            currentParentId = created.id;
          }

          return currentParentId;
        };

        // Ensure all directory paths exist (shallowest first so parents are created cleanly)
        const uniqueDirs = new Set<string>();
        for (const dir of emptyDirs) {
          if (dir) uniqueDirs.add(dir);
        }
        for (const entry of entries) {
          if (entry.relativeDir) uniqueDirs.add(entry.relativeDir);
        }

        const sortedDirs = Array.from(uniqueDirs).sort(
          (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)
        );
        for (const dir of sortedDirs) {
          await ensureFolderPath(dir);
        }

        if (createdFolderCount > 0) {
          void revalidateVault();
        }

        // Group files by resolved destination folderId
        const filesByFolder = new Map<string | null, File[]>();
        for (const entry of entries) {
          const targetFolderId = entry.relativeDir
            ? await ensureFolderPath(entry.relativeDir)
            : activeFolderId;
          const bucket = filesByFolder.get(targetFolderId);
          if (bucket) {
            bucket.push(entry.file);
          } else {
            filesByFolder.set(targetFolderId, [entry.file]);
          }
        }

        if (filesByFolder.size === 0 && createdFolderCount > 0) {
          toast.success(`${createdFolderCount} folder dibuat`);
          return;
        }

        for (const [targetFolderId, folderFiles] of filesByFolder.entries()) {
          const targetVisibility: ItemVisibility = targetFolderId
            ? "private"
            : activeUploadVisibility;
          void enqueueFiles(folderFiles, targetFolderId, targetVisibility, () => {
            void revalidateVault();
          });
        }
      } catch (err) {
        toast.error(getApiErrorMessage(err, "Gagal mengunggah folder"));
      }
    },
    [
      activeFolderId,
      activeUploadVisibility,
      canUploadHere,
      enqueueFiles,
      rawFolders,
      revalidateVault,
      scope,
    ]
  );

  const handleUploadFolderFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const arr = Array.from(fileList);
      if (arr.length === 0) return;

      const entries: DroppedFileWithDir[] = [];
      let hasDirs = false;
      for (const file of arr) {
        const relativeDir = getFileRelativeDir(file);
        if (relativeDir) {
          hasDirs = true;
          entries.push({ file, relativeDir });
        } else if (await isReadableFile(file)) {
          entries.push({ file, relativeDir: "" });
        }
      }

      if (entries.length === 0) return;
      if (hasDirs) {
        await handleUploadWithFolders({ files: entries });
      } else {
        handleUploadFiles(entries.map((entry) => entry.file));
      }
    },
    [handleUploadFiles, handleUploadWithFolders]
  );

  // External OS file & folder Drag & Drop (ignored when dragging internal items)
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
      const hasDropPayload = Boolean(
        e.dataTransfer?.items?.length || e.dataTransfer?.files?.length
      );
      if (!hasDropPayload) {
        dragDepthRef.current = 0;
        setIsDraggingExternal(false);
        return;
      }
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingExternal(false);

      const fallbackFiles = Array.from(e.dataTransfer?.files ?? []);
      const extractionPromise = extractDroppedEntries(e.dataTransfer?.items, fallbackFiles);

      void extractionPromise
        .then((extracted) => {
          if (extracted.hasDirectories || extracted.emptyDirs.length > 0) {
            return handleUploadWithFolders(extracted);
          }
          if (extracted.files.length > 0) {
            handleUploadFiles(extracted.files.map((entry) => entry.file));
          }
          return undefined;
        })
        .catch((err) => {
          toast.error(getApiErrorMessage(err, "Gagal membaca file atau folder yang dijatuhkan"));
        });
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
  }, [handleUploadFiles, handleUploadWithFolders]);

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
          const startIdx = orderedFiles.findIndex((f) => f.id === lastClickedFileIdRef.current);
          const endIdx = orderedFiles.findIndex((f) => f.id === file.id);
          if (startIdx >= 0 && endIdx >= 0) {
            const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            for (let i = lo; i <= hi; i++) {
              next.add(orderedFiles[i].id);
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
    [orderedFiles, selectedFolderIds.size]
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

  const handleDeleteSingleFile = async (file: FileItem) => {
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
      if (lightboxFileId === file.id) {
        setLightboxFileId(null);
      }
      setSelectedFileIds((prev) => {
        if (!prev.has(file.id)) return prev;
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus file"));
    }
  };

  const handleDeleteFolder = async (folder: FolderItem) => {
    setContextMenu(null);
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
        infoModalFile ||
        renamingFile ||
        contextMenu ||
        mobileOptionsOpen ||
        sortMenuOpen ||
        createFolderOpen ||
        sharingFolder ||
        userFilterOpen ||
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
    contextMenu,
    createFolderOpen,
    files,
    folders,
    handleBulkDelete,
    handleCopyItems,
    handleCutItems,
    handlePasteHere,
    infoModalFile,
    lightboxFileId,
    mobileOptionsOpen,
    movePickerState.open,
    renamingFile,
    selectedFiles,
    selectedFolders,
    selectionMode,
    sharingFolder,
    sortMenuOpen,
    totalItemsInView,
    totalSelected,
    userFilterOpen,
  ]);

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
        others: "Pengguna lain",
      }[effectiveScope];

  const handleSelectScopeFromShell = (nextScope: VaultScope) => {
    const safeScope = nextScope === "others" && user?.role !== "admin" ? "all" : nextScope;
    setScope(safeScope);
    if (activeFolderId) {
      navigate(safeScope === "all" ? "/" : `/?scope=${safeScope}`);
    } else if (safeScope === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ scope: safeScope }, { replace: true });
    }
  };

  const isTouchContextEvent = (e: React.MouseEvent): boolean =>
    lastPointerTypeRef.current === "touch" ||
    (e.nativeEvent as PointerEvent).pointerType === "touch";

  const handleEmptyContextMenu = (e: React.MouseEvent) => {
    if (isEditableTarget(e.target)) return;
    if (isTouchContextEvent(e)) {
      e.preventDefault();
      return;
    }
    if (
      lightboxFileId ||
      infoModalFile ||
      renamingFile ||
      createFolderOpen ||
      sharingFolder ||
      userFilterOpen ||
      movePickerState.open ||
      useConfirmStore.getState().isOpen
    ) {
      return;
    }
    e.preventDefault();
    setSortMenuOpen(false);
    setMobileOptionsOpen(false);
    setContextMenu({ kind: "empty", x: e.clientX, y: e.clientY });
  };

  const handleFileContextMenu = (e: React.MouseEvent, file: FileItem) => {
    e.preventDefault();
    e.stopPropagation();
    if (isTouchContextEvent(e)) return;
    setSortMenuOpen(false);
    setMobileOptionsOpen(false);
    setContextMenu({ kind: "file", file, x: e.clientX, y: e.clientY });
  };

  const handleFolderContextMenu = (e: React.MouseEvent, folder: FolderItem) => {
    e.preventDefault();
    e.stopPropagation();
    if (isTouchContextEvent(e)) return;
    setSortMenuOpen(false);
    setMobileOptionsOpen(false);
    setContextMenu({ kind: "folder-context", folder, x: e.clientX, y: e.clientY });
  };

  const buildContextMenuItems = (): ContextMenuItem[] => {
    if (!contextMenu) return [];

    if (contextMenu.kind === "empty") {
      const items: ContextMenuItem[] = [];
      if (canUploadHere && !debouncedSearch) {
        items.push(
          {
            id: "new-folder",
            label: "Folder baru",
            icon: <FolderPlus className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
            onSelect: () => {
              setEditingFolder(null);
              setCreateFolderOpen(true);
            },
          },
          {
            id: "upload-files",
            label: "Unggah file",
            icon: <Upload className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
            onSelect: () => fileInputRef.current?.click(),
          },
          {
            id: "upload-folder",
            label: "Unggah folder",
            icon: <FolderUp className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
            onSelect: () => folderInputRef.current?.click(),
          }
        );
      }
      if (clipboard && canUploadHere) {
        items.push({
          id: "paste",
          label: "Tempel",
          icon: <ClipboardPaste className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
          dividerBefore: items.length > 0,
          onSelect: () => void handlePasteHere(),
        });
      }
      if (totalItemsInView > 0) {
        items.push({
          id: "select-all",
          label: "Pilih semua",
          icon: <CheckSquare className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
          dividerBefore: items.length > 0 && !(clipboard && canUploadHere),
          onSelect: () => {
            setSelectionMode(true);
            setSelectedFileIds(new Set(files.map((f) => f.id)));
            setSelectedFolderIds(new Set(folders.map((f) => f.id)));
          },
        });
      }
      items.push({
        id: "reload",
        label: "Muat ulang",
        icon: <RefreshCw className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
        dividerBefore: items.length > 0,
        onSelect: () => void revalidateVault(),
      });
      return items;
    }

    if (contextMenu.kind === "file") {
      const file = contextMenu.file;
      const writable = canWriteFile(file);
      const isSelected = selectedFileIds.has(file.id);
      const items: ContextMenuItem[] = [
        {
          id: "open",
          label: "Buka",
          icon: <Eye className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
          onSelect: () => setLightboxFileId(file.id),
        },
        {
          id: "info",
          label: "Info detail",
          icon: <Info className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
          onSelect: () => setInfoModalFile(file),
        },
        {
          id: "toggle-select",
          label: isSelected ? "Batal pilih" : "Pilih",
          icon: <CheckSquare className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
          onSelect: () => toggleSelectFile(file, false),
        },
      ];

      if (writable) {
        items.push({
          id: "rename",
          label: "Ubah nama",
          icon: <PencilLine className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
          dividerBefore: true,
          onSelect: () => setRenamingFile(file),
        });
        items.push({
          id: "move",
          label: "Pindahkan",
          icon: <FolderInput className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
          onSelect: () =>
            setMovePickerState({
              open: true,
              fileIds: [file.id],
              folderIds: [],
              label: file.name,
            }),
        });
      }

      items.push({
        id: "copy",
        label: "Salin",
        icon: <Copy className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
        dividerBefore: !writable,
        onSelect: () => handleCopyItems([file.id], []),
      });

      if (writable) {
        items.push({
          id: "cut",
          label: "Potong",
          icon: <Scissors className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
          onSelect: () => handleCutItems([file.id], []),
        });
      }

      items.push({
        id: "download",
        label: "Unduh HD",
        icon: <Download className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
        onSelect: () => void downloadFiles([file], currentFolder?.name ?? null),
      });

      if (writable) {
        items.push({
          id: "delete",
          label: "Hapus",
          icon: <Trash2 className="h-4 w-4" strokeWidth={1.6} />,
          variant: "danger",
          dividerBefore: true,
          onSelect: () => void handleDeleteSingleFile(file),
        });
      }

      return items;
    }

    // Folder menu ("folder-context" or "folder-button")
    const folder = contextMenu.folder;
    const writable = canWriteFolder(folder);
    const isDefault =
      defaultTarget?.kind === "folder" && defaultTarget.folderId === folder.id;
    const items: ContextMenuItem[] = [];

    if (contextMenu.kind === "folder-context") {
      items.push({
        id: "open-folder",
        label: "Buka",
        icon: <FolderOpen className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
        onSelect: () => navigate(`/folder/${folder.id}`),
      });
    }

    items.push({
      id: "folder-info",
      label: "Info detail",
      icon: <Info className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
      onSelect: () => setInfoModalFolder(folder),
    });

    items.push({
      id: "toggle-default",
      label: isDefault ? "Batalkan default" : "Jadikan default",
      icon: (
        <Star
          className="h-4 w-4 text-[var(--accent)]"
          fill={isDefault ? "currentColor" : "none"}
          strokeWidth={1.6}
        />
      ),
      onSelect: () => toggleDefaultFolder(folder),
    });

    if (writable) {
      items.push({
        id: "move-folder",
        label: "Pindahkan",
        icon: <FolderInput className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
        dividerBefore: true,
        onSelect: () =>
          setMovePickerState({
            open: true,
            fileIds: [],
            folderIds: [folder.id],
            label: folder.name,
          }),
      });
    }

    items.push({
      id: "copy-folder",
      label: "Salin",
      icon: <Copy className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
      dividerBefore: !writable,
      onSelect: () => handleCopyItems([], [folder.id]),
    });

    if (writable) {
      items.push({
        id: "cut-folder",
        label: "Potong",
        icon: <Scissors className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
        onSelect: () => handleCutItems([], [folder.id]),
      });
    }

    if (folder.canManage) {
      items.push({
        id: "share-folder",
        label: "Atur akses",
        icon: <Users className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />,
        onSelect: () => setSharingFolder(folder),
      });
    }

    if (writable) {
      items.push(
        {
          id: "rename-folder",
          label: "Ubah nama",
          icon: <PencilLine className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />,
          onSelect: () => {
            setEditingFolder(folder);
            setCreateFolderOpen(true);
          },
        },
        {
          id: "delete-folder",
          label: "Hapus",
          icon: <Trash2 className="h-4 w-4" strokeWidth={1.6} />,
          variant: "danger",
          dividerBefore: true,
          onSelect: () => void handleDeleteFolder(folder),
        }
      );
    }

    return items;
  };

  const contextMenuItems = buildContextMenuItems();

  const headerContent = (
    <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-1.5 py-2.5 pl-4 pr-3 sm:gap-3 sm:px-6 sm:py-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)_minmax(0,1fr)] lg:items-center lg:gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)_minmax(0,1fr)]">
      {/* Left: Desktop Context Title */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2 lg:w-full">
        <div className="hidden min-w-0 flex-1 lg:block">
          <h1
            title={currentSectionTitle}
            className="truncate text-base font-semibold text-[var(--ink)]"
          >
            {currentSectionTitle}
          </h1>
        </div>
      </div>

      {/* Center: Search Input */}
      <div className="hidden flex-1 max-w-sm md:block lg:w-full lg:max-w-none">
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
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 lg:justify-self-end">
        {canUploadHere && !debouncedSearch && (
          <>
            <button
              type="button"
              onClick={() => {
                setEditingFolder(null);
                setCreateFolderOpen(true);
              }}
              title="Folder baru"
              aria-label="Folder baru"
              className="inline-flex h-8 w-8 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-0 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] active:scale-[0.97] sm:h-9 sm:w-auto sm:px-3"
            >
              <FolderPlus className="h-4 w-4" strokeWidth={1.6} />
              <span className="hidden sm:inline lg:hidden xl:inline">Folder</span>
            </button>

            <label
              htmlFor="fanvault-file-upload"
              title="Unggah file"
              aria-label="Unggah file"
              className="inline-flex h-8 w-auto shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97] sm:h-9 sm:px-4"
            >
              <Upload className="h-4 w-4" strokeWidth={1.75} />
              <span>Upload</span>
            </label>
          </>
        )}
      </div>
    </div>
  );

  const renderFolderCard = (folder: FolderItem, showPrivateMobileBadge = false) => {
    const menuOpen =
      contextMenu?.kind === "folder-button" && contextMenu.folder.id === folder.id;
    const selected = selectedFolderIds.has(folder.id);
    const isDefaultFolder =
      defaultTarget?.kind === "folder" && defaultTarget.folderId === folder.id;
    const isPublicFolder =
      folder.effectiveMode === "public_write" || folder.effectiveMode === "public_read";
    const dropHover = activeDropTarget?.kind === "folder" && activeDropTarget.id === folder.id;
    const isDraggingThisFolder = Boolean(dragging?.folderIds.includes(folder.id));
    const folderModifiable = canWriteFolder(folder);
    const showMobileVisibilityBadge = isPublicFolder || showPrivateMobileBadge;

    return (
      <div
        key={folder.id}
        data-folder-id={folder.id}
        data-drop-folder-id={folder.id}
        data-folder-name={folder.name}
        draggable={false}
        style={{ WebkitTouchCallout: "none" }}
        onPointerDown={(e) => {
          if (e.pointerType === "touch") {
            clearFolderHold();
            folderHoldOriginRef.current = { x: e.clientX, y: e.clientY };
            folderHoldTimerRef.current = window.setTimeout(() => {
              folderHoldTimerRef.current = null;
              folderHoldOriginRef.current = null;
              suppressClickUntilRef.current = Date.now() + 450;
              navigator.vibrate?.(15);
              setSelectionMode(true);
              setSelectedFolderIds((prev) => {
                const next = new Set(prev);
                next.add(folder.id);
                return next;
              });
            }, 380);
            return;
          }
          if (folderModifiable) {
            beginPointerDragForFolder(e, folder);
          }
        }}
        onPointerMove={(e) => {
          if (folderHoldTimerRef.current !== null && folderHoldOriginRef.current) {
            if (
              Math.hypot(
                e.clientX - folderHoldOriginRef.current.x,
                e.clientY - folderHoldOriginRef.current.y
              ) > 6
            ) {
              clearFolderHold();
            }
          }
        }}
        onPointerUp={clearFolderHold}
        onPointerCancel={clearFolderHold}
        onPointerLeave={clearFolderHold}
        onContextMenu={(e) => handleFolderContextMenu(e, folder)}
        className={`group relative flex select-none flex-col items-center justify-between rounded-2xl px-1.5 py-2 transition-[transform,border-color,background-color,opacity] duration-150 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5 ${
          dropHover
            ? "scale-[1.01] border border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]"
            : selected
              ? "border border-[var(--accent)] bg-[var(--accent-soft)]"
              : "glass-card hover:border-[var(--border-strong)]"
        } ${isDraggingThisFolder ? "opacity-40 scale-[0.97]" : isCutFolder(folder.id) ? "opacity-50" : ""}`}
      >
        {/* Mobile top-left micro-badges (Publik / Pribadi / Default) when not selecting */}
        {!(selected || selectionMode) && (showMobileVisibilityBadge || isDefaultFolder) && (
          <div className="pointer-events-none absolute left-1 top-1 z-10 flex items-center gap-0.5 sm:hidden">
            {isPublicFolder ? (
              <span
                title="Publik"
                className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Globe className="h-2.5 w-2.5" strokeWidth={2} />
              </span>
            ) : showPrivateMobileBadge ? (
              <span
                title="Pribadi"
                className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              >
                <Lock className="h-2.5 w-2.5" strokeWidth={2} />
              </span>
            ) : null}
            {isDefaultFolder && (
              <span
                title="Folder Default"
                className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Star className="h-2.5 w-2.5" fill="currentColor" strokeWidth={1.75} />
              </span>
            )}
          </div>
        )}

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
          className="flex w-full min-w-0 flex-1 cursor-pointer flex-col items-center pt-0.5 text-center outline-none sm:flex-row sm:items-center sm:gap-3 sm:pt-0 sm:text-left"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] sm:h-11 sm:w-11">
            <Folder className="h-5 w-5" strokeWidth={1.6} />
          </div>
          <div className="mt-1 w-full min-w-0 flex-1 sm:mt-0">
            <div className="line-clamp-2 w-full break-words text-center text-[11px] font-medium leading-tight text-[var(--ink)] sm:line-clamp-none sm:truncate sm:text-left sm:text-sm sm:font-semibold">
              {folder.name}
            </div>
            <div className="mt-1 hidden flex-wrap items-center gap-2 sm:flex">
              {renderFolderBadge(folder)}
              {isDefaultFolder && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  <Star className="h-2.5 w-2.5" fill="currentColor" strokeWidth={1.6} />
                  <span>Default</span>
                </span>
              )}
              <span className="hidden text-xs tabular-nums text-[var(--ink-muted)] sm:inline">
                {folder.itemCount} item
              </span>
            </div>
          </div>
        </div>

        <div className="contents sm:flex sm:shrink-0 sm:items-center sm:gap-1">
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
            className={`absolute left-1 top-1 z-10 h-6 w-6 items-center justify-center rounded-full transition-opacity sm:static sm:h-8 sm:w-8 ${
              selected || selectionMode
                ? "flex opacity-100"
                : "hidden opacity-0 group-hover:opacity-100 [@media(hover:hover)]:sm:flex"
            }`}
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full border transition-colors sm:h-5 sm:w-5 ${
                selected
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-transparent"
              }`}
            >
              <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3" strokeWidth={2.75} />
            </span>
          </button>

          {/* Folder Menu (Desktop/Tablet only — mobile uses touch hold to select) */}
          <button
            type="button"
            data-context-menu-trigger={`folder-menu-${folder.id}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (menuOpen) {
                setContextMenu(null);
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              setSortMenuOpen(false);
              setMobileOptionsOpen(false);
              setContextMenu({
                kind: "folder-button",
                folder,
                x: rect.right,
                y: rect.bottom + 4,
                anchorTop: rect.top,
                align: "right",
                triggerId: `folder-menu-${folder.id}`,
              });
            }}
            aria-label="Menu folder"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] sm:flex"
          >
            <MoreVertical className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <AppShell
      activeNav={effectiveScope}
      onSelectScope={handleSelectScopeFromShell}
      activeDropScope={activeDropTarget?.kind === "scope" ? activeDropTarget.scope : null}
      isDraggingInternal={Boolean(dragging)}
      hideMobileTabBar={totalSelected > 0 || Boolean(clipboard)}
      headerContent={headerContent}
    >
      {/* Off-screen multi-file picker (avoid display:none + remount key for iOS Safari reliability) */}
      <input
        id="fanvault-file-upload"
        key={fileInputKey}
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            handleUploadFiles(picked);
          }
          e.target.value = "";
          setFileInputKey((k) => k + 1);
        }}
      />

      {/* Hidden folder picker */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        aria-label="Unggah folder"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFolderFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* Main Vault Surface (custom right-click on empty area, native menu preserved in inputs) */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        onContextMenu={handleEmptyContextMenu}
        className="-mx-4 -mb-32 -mt-4 min-h-[calc(100vh-4rem)] px-4 pb-32 pt-4 sm:-mx-6 sm:px-6 lg:-mb-24 lg:pb-24"
      >
        <PullToRefreshIndicator
          pullDistance={pullDistance}
          threshold={pullThreshold}
          isRefreshing={isPullRefreshing}
        />

        {/* Mobile Search Bar */}
        <div className="mb-3.5 md:hidden">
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

        {/* Context Row: Breadcrumbs / Scope Heading + Mobile Opsi Menu / Desktop Controls */}
        <div className="mb-3.5 flex items-center justify-between gap-2 sm:mb-5 sm:flex-wrap sm:gap-3">
          {activeFolderId && !debouncedSearch ? (
            <nav className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap text-xs font-medium sm:flex-initial sm:flex-wrap sm:gap-1 sm:overflow-visible sm:text-sm">
              <button
                type="button"
                data-drop-root="true"
                onClick={() => navigate("/")}
                className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-1.5 py-1 transition-colors sm:gap-1.5 sm:px-2.5 sm:py-1.5 ${
                  activeDropTarget?.kind === "root"
                    ? "bg-[var(--accent)] text-white shadow-xs ring-2 ring-[var(--accent)]/40"
                    : "text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                }`}
              >
                <Home className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" strokeWidth={1.6} />
                <span>Beranda</span>
              </button>

              {breadcrumbs.map((bc, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                const hovered =
                  activeDropTarget?.kind === "breadcrumb" && activeDropTarget.id === bc.id;
                return (
                  <div key={bc.id} className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] sm:h-4 sm:w-4" />
                    <button
                      type="button"
                      disabled={isLast}
                      data-drop-breadcrumb-id={!isLast ? bc.id : undefined}
                      onClick={() => navigate(`/folder/${bc.id}`)}
                      className={`max-w-[130px] truncate rounded-xl px-1.5 py-1 transition-colors sm:max-w-[180px] sm:px-2.5 sm:py-1.5 ${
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
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-[var(--ink)] lg:hidden">
                {currentSectionTitle}
              </h2>
              <span className="shrink-0 text-xs tabular-nums text-[var(--ink-muted)]">
                {isOthersGroupedView ? (
                  userSections.length > 0 ? `${userSections.length} pengguna` : ""
                ) : (
                  <>
                    {folders.length > 0 ? `${folders.length} folder` : ""}
                    {folders.length > 0 && files.length > 0 ? " • " : ""}
                    {files.length > 0 ? `${files.length} file` : ""}
                  </>
                )}
              </span>
            </div>
          )}

          {/* Mobile (< sm) Compact Controls: optional Collapse-All icon + Single Opsi Dropdown */}
          <div ref={mobileOptionsRef} className="relative flex shrink-0 items-center gap-1.5 sm:hidden">
            {!isOthersGroupedView && groupBy !== "none" && groupedFiles.length > 0 && (
              <button
                type="button"
                onClick={toggleAllGroupsCollapsed}
                aria-label={allGroupsCollapsed ? "Buka semua grup" : "Tutup semua grup"}
                className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
              >
                {allGroupsCollapsed ? (
                  <ChevronsUpDown className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.7} />
                ) : (
                  <ChevronsDownUp className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.7} />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setSortMenuOpen(false);
                setMobileOptionsOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={mobileOptionsOpen}
              className="glass-pill relative inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.7} />
              <span>Opsi</span>
              {(Boolean(uploadedByUser && isPublicContext) || groupBy !== "none") && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
              )}
            </button>

            <AnimatePresence>
              {mobileOptionsOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="glass-dock absolute right-0 top-full z-40 mt-1.5 w-64 origin-top-right rounded-2xl p-2"
                >
                  {/* Folder-specific actions */}
                  {activeFolderId && currentFolder && !debouncedSearch && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleDefaultFolder(currentFolder);
                          setMobileOptionsOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                      >
                        <Star
                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                          fill={
                            defaultTarget?.kind === "folder" &&
                            defaultTarget.folderId === currentFolder.id
                              ? "currentColor"
                              : "none"
                          }
                          strokeWidth={1.7}
                        />
                        <span>
                          {defaultTarget?.kind === "folder" &&
                          defaultTarget.folderId === currentFolder.id
                            ? "Batalkan Default"
                            : "Jadikan Default"}
                        </span>
                      </button>

                      {currentFolder.canManage && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileOptionsOpen(false);
                            setSharingFolder(currentFolder);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <Users className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.7} />
                          <span>Atur Akses</span>
                        </button>
                      )}

                      <div className="my-1.5 border-t border-[var(--border)]" />
                    </>
                  )}

                  {/* Public Uploader filter */}
                  {isPublicContext && (
                    <>
                      <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                        Pengunggah
                      </div>
                      <div className="flex items-center gap-1 px-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMobileOptionsOpen(false);
                            setUserFilterOpen(true);
                          }}
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                            uploadedByUser
                              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          <User className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                          <span className="truncate">
                            {uploadedByUser ? uploadedByUser.displayName : "Semua pengunggah"}
                          </span>
                        </button>
                        {uploadedByUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setUploadedByUser(null);
                              setMobileOptionsOpen(false);
                            }}
                            aria-label="Hapus filter pengunggah"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                        )}
                      </div>
                      <div className="my-1.5 border-t border-[var(--border)]" />
                    </>
                  )}

                  {/* View Mode 2-segment pill */}
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                    Tampilan
                  </div>
                  <div className="mx-1 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
                    {(
                      [
                        { id: "grid", label: "Grid", aria: "Grid", icon: LayoutGrid },
                        { id: "list", label: "Daftar", aria: "Daftar", icon: List },
                      ] as const
                    ).map((v) => {
                      const Icon = v.icon;
                      const active = viewMode === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setViewMode(v.id)}
                          aria-label={v.aria}
                          className={`flex h-7 items-center justify-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${
                            active
                              ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <Icon className="h-3 w-3 shrink-0" strokeWidth={1.8} />
                          <span>{v.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {viewMode === "grid" && (
                    <div className="mx-1 mt-1.5 flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-1 py-1">
                      <button
                        type="button"
                        onClick={() => stepGridCols(-1)}
                        disabled={gridCols <= colBounds.min}
                        aria-label="Kurangi kolom (tile lebih besar)"
                        className="flex h-7 w-9 items-center justify-center rounded-lg text-[var(--ink)] transition-colors hover:bg-[var(--bg-surface)] disabled:opacity-35"
                      >
                        <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      <span className="text-[11px] font-semibold tabular-nums text-[var(--ink)]">
                        {gridCols} kol
                      </span>
                      <button
                        type="button"
                        onClick={() => stepGridCols(1)}
                        disabled={gridCols >= colBounds.max}
                        aria-label="Tambah kolom (tile lebih kecil)"
                        className="flex h-7 w-9 items-center justify-center rounded-lg text-[var(--ink)] transition-colors hover:bg-[var(--bg-surface)] disabled:opacity-35"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  )}

                  <div className="my-1.5 border-t border-[var(--border)]" />

                  {/* Sort */}
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                    Urutkan
                  </div>
                  {(["uploaded", "newest", "name", "size", "stale"] as const).map((opt) => {
                    const active = sortBy === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setSortBy(opt);
                          setMobileOptionsOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                      >
                        <span>{SORT_LABELS[opt]}</span>
                        {active && (
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                        )}
                      </button>
                    );
                  })}

                  <div className="my-1.5 border-t border-[var(--border)]" />

                  {/* Group By */}
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                    Kelompokkan
                  </div>
                  {(["none", "day", "month"] as const).map((opt) => {
                    const active = groupBy === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setGroupBy(opt);
                          setMobileOptionsOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                      >
                        <span>{GROUP_LABELS[opt]}</span>
                        {active && (
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                        )}
                      </button>
                    );
                  })}

                  {groupBy !== "none" && groupedFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        toggleAllGroupsCollapsed();
                        setMobileOptionsOpen(false);
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl border-t border-[var(--border)] px-3 pb-1.5 pt-2 text-left text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--bg-subtle)]"
                    >
                      {allGroupsCollapsed ? (
                        <ChevronsUpDown className="h-3.5 w-3.5" strokeWidth={1.7} />
                      ) : (
                        <ChevronsDownUp className="h-3.5 w-3.5" strokeWidth={1.7} />
                      )}
                      <span>{allGroupsCollapsed ? "Buka semua" : "Tutup semua"}</span>
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Desktop/Tablet (sm+) Right Controls: Default Folder + Folder Access + Upload By + Glass Sort/Group Popover + Collapse All + View Mode */}
          <div className="hidden sm:flex sm:flex-wrap sm:items-center sm:gap-2">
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

            {/* Public Upload By / Pengunggah Filter Pill */}
            {isPublicContext && (
              uploadedByUser ? (
                <div className="inline-flex h-9 items-center overflow-hidden rounded-xl border border-[var(--accent)]/50 bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent)]">
                  <button
                    type="button"
                    onClick={() => setUserFilterOpen(true)}
                    title={`Difilter berdasarkan pengunggah: ${uploadedByUser.displayName}`}
                    className="inline-flex h-full items-center gap-1.5 pl-3 pr-1.5 transition-colors hover:bg-[var(--accent)]/10"
                  >
                    <User className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                    <span className="max-w-[110px] truncate">{uploadedByUser.displayName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploadedByUser(null)}
                    aria-label="Hapus filter pengunggah"
                    title="Hapus filter pengunggah"
                    className="flex h-full items-center justify-center px-2 transition-colors hover:bg-[var(--accent)]/15"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setUserFilterOpen(true)}
                  className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
                >
                  <User className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} />
                  <span>Pengunggah</span>
                </button>
              )
            )}

            {/* Frosted Glass Sort & Grouping Popover */}
            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMobileOptionsOpen(false);
                  setSortMenuOpen((v) => !v);
                }}
                aria-haspopup="menu"
                aria-expanded={sortMenuOpen}
                className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
              >
                <ArrowDownUp className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} />
                <span>{SORT_LABELS[sortBy]}</span>
                {groupBy !== "none" && (
                  <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                    {groupBy === "day" ? "Hari" : "Bulan"}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {sortMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: -4 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    className="glass-dock absolute right-0 z-40 mt-1.5 w-52 origin-top-right rounded-2xl p-1.5"
                  >
                    <div className="px-3 pb-1 pt-1 text-[11px] font-medium text-[var(--ink-muted)]">
                      Urutkan
                    </div>
                    {(["uploaded", "newest", "name", "size", "stale"] as const).map((opt) => {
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

                    <div className="my-1.5 border-t border-[var(--border)]" />

                    <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                      Kelompokkan
                    </div>
                    {(["none", "day", "month"] as const).map((opt) => {
                      const active = groupBy === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setGroupBy(opt);
                            setSortMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <span>{GROUP_LABELS[opt]}</span>
                          {active && (
                            <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Collapse All / Expand All Groups Button */}
            {groupBy !== "none" && groupedFiles.length > 0 && (
              <button
                type="button"
                onClick={toggleAllGroupsCollapsed}
                title={allGroupsCollapsed ? "Buka semua grup" : "Tutup semua grup"}
                className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
              >
                {allGroupsCollapsed ? (
                  <ChevronsUpDown className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
                ) : (
                  <ChevronsDownUp className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} />
                )}
                <span>{allGroupsCollapsed ? "Buka semua" : "Tutup semua"}</span>
              </button>
            )}

            {viewMode === "grid" && (
              <div
                className="glass-pill inline-flex h-9 items-center rounded-xl p-1"
                title="Ctrl + Scroll untuk zoom grid"
              >
                <button
                  type="button"
                  onClick={() => stepGridCols(-1)}
                  disabled={gridCols <= colBounds.min}
                  aria-label="Zoom in grid (kolom lebih sedikit)"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] disabled:opacity-35"
                >
                  <Minus className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
                <span className="min-w-[2.75rem] text-center text-[11px] font-medium tabular-nums text-[var(--ink-muted)]">
                  {gridCols} kol
                </span>
                <button
                  type="button"
                  onClick={() => stepGridCols(1)}
                  disabled={gridCols >= colBounds.max}
                  aria-label="Zoom out grid (kolom lebih banyak)"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] disabled:opacity-35"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              </div>
            )}

            <div className="glass-pill inline-flex h-9 items-center rounded-xl p-1">
              {(
                [
                  { id: "grid", label: "Grid", icon: LayoutGrid },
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
                    title={v.id === "grid" ? "Grid (Ctrl + Scroll untuk zoom grid)" : v.label}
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

        {/* Simple Fixed-Height Inline Upload Status Strip (zero layout shift / no FLIP) */}
        <AnimatePresence>
          {inlineUploadSummary && (
            <motion.div
              key="inline-upload-strip"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              role="status"
              aria-live="polite"
              className={`glass-card mb-3 rounded-2xl px-3.5 py-2.5 ${
                inlineUploadSummary.activeCount === 0 && inlineUploadSummary.errorCount > 0
                  ? "border-[var(--danger)]/45"
                  : "border-[var(--accent)]/35"
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {inlineUploadSummary.activeCount > 0 ? (
                    <Loader2
                      className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]"
                      strokeWidth={1.8}
                    />
                  ) : (
                    <AlertCircle
                      className="h-4 w-4 shrink-0 text-[var(--danger)]"
                      strokeWidth={1.8}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--ink)]">
                      {inlineUploadSummary.activeCount > 0
                        ? `Mengunggah ${Math.min(
                          inlineUploadSummary.total,
                          inlineUploadSummary.doneCount + 1
                        )}/${inlineUploadSummary.total} file`
                        : `${inlineUploadSummary.errorCount} unggahan gagal`}
                    </div>
                    <div className="truncate text-[11px] text-[var(--ink-muted)]">
                      {inlineUploadSummary.currentTaskName || "\u00A0"}
                    </div>
                  </div>
                </div>

                {inlineUploadSummary.activeCount > 0 ? (
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--accent)]">
                    {inlineUploadSummary.avgProgress}%
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void retryFailedUploads(() => void revalidateVault())}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-xl bg-[var(--danger-soft)] px-2.5 text-xs font-semibold text-[var(--danger)] transition-opacity hover:opacity-90"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
                    <span>Coba lagi</span>
                  </button>
                )}
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className={`h-full rounded-full transition-[width] duration-150 ${
                    inlineUploadSummary.activeCount === 0 && inlineUploadSummary.errorCount > 0
                      ? "bg-[var(--danger)]"
                      : "bg-[var(--accent)]"
                  }`}
                  style={{
                    width: `${
                      inlineUploadSummary.activeCount === 0 && inlineUploadSummary.errorCount > 0
                        ? 100
                        : Math.max(4, inlineUploadSummary.avgProgress)
                    }%`,
                  }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Folders Section (standard views) */}
        {!isOthersGroupedView && folders.length > 0 && (
          <section className="mb-5 sm:mb-6">
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4">
              {folders.map((folder) => renderFolderCard(folder))}
            </div>
          </section>
        )}

        {/* Unified grid wrapper: per-user collapsible sections on "Pengguna lain" OR virtualized rows */}
        <div
          ref={gridWrapperRef}
          className="w-full"
          style={viewMode === "grid" ? { touchAction: "pan-y" } : undefined}
        >
          {isOthersGroupedView ? (
            userSections.length > 0 && (
              <div className="space-y-5">
                {userSections.map((section) => {
                  const isCollapsed = collapsedUserSections.has(section.ownerId);
                  const avatarInitial = (section.ownerName.trim().charAt(0) || "?").toUpperCase();
                  const sectionCounts = [
                    section.folders.length > 0 ? `${section.folders.length} folder` : null,
                    section.files.length > 0 ? `${section.files.length} file` : null,
                  ]
                    .filter(Boolean)
                    .join(" • ");

                  return (
                    <section key={section.ownerId} className="space-y-3">
                      <button
                        type="button"
                        onClick={() => toggleUserSectionCollapsed(section.ownerId)}
                        aria-expanded={!isCollapsed}
                        className="glass-pill flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent)]">
                            {avatarInitial}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-[var(--ink)]">
                              {section.ownerName}
                            </div>
                            {sectionCounts && (
                              <div className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                                {sectionCounts}
                              </div>
                            )}
                          </div>
                        </div>

                        <ChevronDown
                          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                            isCollapsed
                              ? "-rotate-90 text-[var(--ink-muted)]"
                              : "rotate-0 text-[var(--accent)]"
                          }`}
                          strokeWidth={1.8}
                        />
                      </button>

                      {!isCollapsed && (
                        <div className="space-y-3.5">
                          {section.folders.length > 0 && (
                            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4">
                              {section.folders.map((folder) => renderFolderCard(folder, true))}
                            </div>
                          )}

                          {section.files.length > 0 && (
                            <div
                              className="grid w-full"
                              style={{
                                gridTemplateColumns: `repeat(${effectiveCols}, minmax(0, 1fr))`,
                                gap: `${gap}px`,
                              }}
                            >
                              {section.files.map((file) => (
                                <MediaTile
                                  key={file.id}
                                  file={file}
                                  selected={selectedFileIds.has(file.id)}
                                  selectionMode={selectionMode}
                                  isCut={isCutFile(file.id)}
                                  isDragging={Boolean(dragging?.fileIds.includes(file.id))}
                                  canDrag={canWriteFile(file)}
                                  viewMode={viewMode}
                                  tileSizePx={tileSizePx}
                                  onToggleSelect={toggleSelectFile}
                                  onEnterSelectMode={enterSelectFile}
                                  onOpen={(f) => {
                                    if (Date.now() < suppressClickUntilRef.current) return;
                                    setLightboxFileId(f.id);
                                  }}
                                  onPointerDragStart={beginPointerDragForFile}
                                  onContextMenu={handleFileContextMenu}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )
          ) : (
            files.length > 0 && (
              <div
                className="relative w-full"
                style={{ height: `${virtualizer.getTotalSize()}px` }}
              >
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const row = virtualRows[virtualRow.index];
                  if (!row) return null;
                  const topOffset = virtualRow.start - virtualizer.options.scrollMargin;

                  if (row.kind === "group-header") {
                    const group = row.group;
                    const isCollapsed = collapsedGroups.has(group.key);
                    const groupFileIds = group.files.map((f) => f.id);
                    const allGroupSelected =
                      groupFileIds.length > 0 &&
                      groupFileIds.every((id) => selectedFileIds.has(id));
                    const handleToggleSelectGroup = () => {
                      setSelectedFileIds((prev) => {
                        const next = new Set(prev);
                        if (allGroupSelected) {
                          for (const id of groupFileIds) next.delete(id);
                        } else {
                          for (const id of groupFileIds) next.add(id);
                        }
                        if (next.size === 0 && selectedFolderIds.size === 0) {
                          setSelectionMode(false);
                        } else {
                          setSelectionMode(true);
                        }
                        return next;
                      });
                    };
                    return (
                      <div
                        key={virtualRow.key}
                        className="absolute left-0 top-0 w-full py-1"
                        style={{ height: 52, transform: `translateY(${topOffset}px)` }}
                      >
                        <div className="glass-pill flex h-11 w-full items-center justify-between gap-2 rounded-2xl px-2.5 transition-colors hover:border-[var(--border-strong)] sm:px-3.5">
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapsed(group.key)}
                            aria-expanded={!isCollapsed}
                            className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                          >
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                                isCollapsed
                                  ? "-rotate-90 text-[var(--ink-muted)]"
                                  : "rotate-0 text-[var(--accent)]"
                              }`}
                              strokeWidth={1.8}
                            />
                            <span className="truncate text-sm font-semibold text-[var(--ink)]">
                              {group.label}
                            </span>
                            <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--ink-muted)]">
                              {group.files.length}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={handleToggleSelectGroup}
                            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-colors ${
                              allGroupSelected
                                ? "bg-[var(--accent)] text-white"
                                : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                            }`}
                          >
                            <Check className="h-3 w-3" strokeWidth={2.5} />
                            <span>{allGroupSelected ? "Batal pilih" : "Pilih semua"}</span>
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={virtualRow.key}
                      className="absolute left-0 top-0 grid w-full content-start"
                      style={{
                        height: fileRowHeight,
                        transform: `translateY(${topOffset}px)`,
                        gridTemplateColumns: `repeat(${effectiveCols}, minmax(0, 1fr))`,
                        columnGap: `${gap}px`,
                      }}
                    >
                      {row.files.map((file) => (
                        <MediaTile
                          key={file.id}
                          file={file}
                          selected={selectedFileIds.has(file.id)}
                          selectionMode={selectionMode}
                          isCut={isCutFile(file.id)}
                          isDragging={Boolean(dragging?.fileIds.includes(file.id))}
                          canDrag={canWriteFile(file)}
                          viewMode={viewMode}
                          tileSizePx={tileSizePx}
                          onToggleSelect={toggleSelectFile}
                          onEnterSelectMode={enterSelectFile}
                          onOpen={(f) => {
                            if (Date.now() < suppressClickUntilRef.current) return;
                            setLightboxFileId(f.id);
                          }}
                          onPointerDragStart={beginPointerDragForFile}
                          onContextMenu={handleFileContextMenu}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>

        {/* Empty State */}
        {!isLoading &&
          (isOthersGroupedView ? userSections.length === 0 : folders.length === 0 && files.length === 0) &&
          activeUploadTasks.length === 0 && (
          <div className="glass-surface mt-8 flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              {isOthersGroupedView ? (
                <Users className="h-6 w-6" strokeWidth={1.6} />
              ) : uploadedByUser && isPublicContext ? (
                <User className="h-6 w-6" strokeWidth={1.6} />
              ) : (
                <Folder className="h-6 w-6" strokeWidth={1.6} />
              )}
            </div>
            <p className="mt-4 text-base font-semibold text-[var(--ink)]">
              {debouncedSearch
                ? "Tidak ada hasil"
                : isOthersGroupedView
                  ? "Belum ada file dari pengguna lain"
                  : uploadedByUser && isPublicContext
                    ? "Tidak ada file dari pengunggah ini"
                    : "Lokasi masih kosong"}
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              {isOthersGroupedView
                ? "Folder dan file milik anggota keluarga lain akan muncul di sini"
                : uploadedByUser && isPublicContext
                  ? `Belum ada file yang diunggah oleh ${uploadedByUser.displayName}${
                    debouncedSearch ? ` untuk "${debouncedSearch}"` : ""
                  }`
                  : debouncedSearch
                    ? "Coba kata kunci lain"
                    : canUploadHere
                      ? "Seret foto, file, atau folder ke sini untuk mengunggah"
                      : "Folder dibagikan oleh keluarga akan muncul di sini"}
            </p>
            {uploadedByUser && isPublicContext ? (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent)]">
                  <User className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>{uploadedByUser.displayName}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setUploadedByUser(null)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Reset filter pengunggah</span>
                </button>
              </div>
            ) : (
              canUploadHere &&
              !debouncedSearch && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                  >
                    <Upload className="h-4 w-4" strokeWidth={1.75} />
                    <span>Unggah foto atau file</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                  >
                    <FolderUp className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Unggah folder</span>
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </motion.div>

      {/* Portal Context Menu & Folder Dropdown */}
      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        align={contextMenu?.kind === "folder-button" ? contextMenu.align : "left"}
        anchorTop={contextMenu?.kind === "folder-button" ? contextMenu.anchorTop : undefined}
        triggerId={contextMenu?.kind === "folder-button" ? contextMenu.triggerId : undefined}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      {/* Overlays, Dock & Modals */}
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
        onInfo={
          selectedFolders.length === 1 && selectedFiles.length === 0
            ? () => {
              setInfoModalFolder(selectedFolders[0]);
              clearSelection();
            }
            : undefined
        }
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
        hiddenWhenInlineVisible={hideUploadPillForInline}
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

      <RenameFileModal
        file={renamingFile}
        onClose={() => setRenamingFile(null)}
      />

      <FileInfoModal
        file={infoModalFile}
        onClose={() => setInfoModalFile(null)}
      />

      <FolderInfoModal
        folder={infoModalFolder}
        onClose={() => setInfoModalFolder(null)}
      />

      <UserFilterModal
        open={userFilterOpen}
        selectedUserId={uploadedByUser?.id ?? null}
        onSelect={(selected) => setUploadedByUser(selected)}
        onClose={() => setUserFilterOpen(false)}
      />

      <AnimatePresence>
        {zoomHud && (
          <motion.div
            key="grid-zoom-hud"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="glass-dock pointer-events-none fixed bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full px-4 py-2 text-xs font-semibold tabular-nums text-[var(--ink)] shadow-lg lg:bottom-10"
            role="status"
            aria-live="polite"
          >
            {zoomHud.cols} kolom
          </motion.div>
        )}
      </AnimatePresence>

      <Lightbox
        files={orderedFiles}
        activeId={lightboxFileId}
        canWriteFile={canWriteFile}
        canDeleteFile={canWriteFile}
        onClose={() => setLightboxFileId(null)}
        onSelectId={(id) => setLightboxFileId(id)}
        onDownload={(file) => void downloadFiles([file], currentFolder?.name ?? null)}
        onDelete={(file) => void handleDeleteSingleFile(file)}
      />
    </AppShell>
  );
}
