import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderPlus,
  Globe,
  Loader2,
  Lock,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  useAuth,
  useCreateFolderMutation,
  useFolderTree,
  type FolderTreeNode,
  type ItemVisibility,
  type VaultScope,
} from "@stores/index";

interface MovePickerModalProps {
  open: boolean;
  title?: string;
  confirmLabel?: string;
  itemLabel: string;
  excludedFolderIds?: string[];
  currentFolderId: string | null;
  currentScope: VaultScope;
  isMoving?: boolean;
  onClose: () => void;
  onConfirm: (
    targetFolderId: string | null,
    targetVisibility: ItemVisibility,
    folderName?: string | null
  ) => Promise<void> | void;
}

type PickerTab = "private" | "public" | "shared";

export function MovePickerModal({
  open,
  title,
  confirmLabel = "Pindahkan ke sini",
  itemLabel,
  excludedFolderIds = [],
  currentFolderId,
  currentScope,
  isMoving = false,
  onClose,
  onConfirm,
}: MovePickerModalProps) {
  const { user } = useAuth();
  const { data: treeNodes = [], isLoading } = useFolderTree(open);
  const { trigger: createFolder, isMutating: isCreatingFolder } = useCreateFolderMutation();

  const [tab, setTab] = useState<PickerTab>("private");
  const [browsingId, setBrowsingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setNewFolderOpen(false);
    setNewFolderName("");
    if (currentScope === "public") {
      setTab("public");
    } else if (currentScope === "shared") {
      setTab("shared");
    } else {
      setTab("private");
    }
    setBrowsingId(null);
  }, [open, currentScope, currentFolderId]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, FolderTreeNode>();
    for (const n of treeNodes) {
      map.set(n.id, n);
    }
    return map;
  }, [treeNodes]);

  // Excluded folders + all their descendants (prevents cycle)
  const excludedSet = useMemo(() => {
    const set = new Set<string>(excludedFolderIds);
    let added = true;
    while (added) {
      added = false;
      for (const node of treeNodes) {
        if (!set.has(node.id) && node.parentId && set.has(node.parentId)) {
          set.add(node.id);
          added = true;
        }
      }
    }
    return set;
  }, [excludedFolderIds, treeNodes]);

  const breadcrumbs = useMemo(() => {
    const trail: FolderTreeNode[] = [];
    let cursor = browsingId;
    let guard = 0;
    while (cursor && guard++ < 64) {
      const node = nodeMap.get(cursor);
      if (!node) break;
      trail.push(node);
      cursor = node.parentId;
    }
    trail.reverse();
    return trail;
  }, [browsingId, nodeMap]);

  const browsingFolder = browsingId ? nodeMap.get(browsingId) ?? null : null;

  const visibleFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) {
      return treeNodes.filter(
        (n) => !excludedSet.has(n.id) && n.canWrite && n.name.toLowerCase().includes(q)
      );
    }

    if (browsingId) {
      return treeNodes.filter((n) => n.parentId === browsingId && !excludedSet.has(n.id));
    }

    if (tab === "public") {
      return treeNodes.filter(
        (n) =>
          n.parentId === null &&
          (n.effectiveMode === "public_read" || n.effectiveMode === "public_write") &&
          !excludedSet.has(n.id)
      );
    }
    if (tab === "private") {
      return treeNodes.filter(
        (n) =>
          n.parentId === null &&
          n.ownerId === user?.id &&
          n.effectiveMode === "private" &&
          !excludedSet.has(n.id)
      );
    }
    // shared
    return treeNodes.filter(
      (n) =>
        n.ownerId !== user?.id &&
        n.effectiveMode === "private" &&
        n.canWrite &&
        (!n.parentId || !nodeMap.has(n.parentId)) &&
        !excludedSet.has(n.id)
    );
  }, [browsingId, excludedSet, nodeMap, search, tab, treeNodes, user?.id]);

  const canConfirmHere = useMemo(() => {
    if (browsingFolder) {
      return browsingFolder.canWrite && !excludedSet.has(browsingFolder.id);
    }
    return tab === "private" || tab === "public";
  }, [browsingFolder, excludedSet, tab]);

  const destinationLabel = useMemo(() => {
    if (browsingFolder) return browsingFolder.name;
    if (tab === "public") return "Root Publik";
    if (tab === "private") return "Root Pribadi";
    return "Pilih folder tujuan";
  }, [browsingFolder, tab]);

  const handleCreateQuickFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    try {
      const created = await createFolder({
        name: trimmed,
        parentId: browsingId,
        accessMode: browsingId ? "inherit" : tab === "public" ? "public_write" : "private",
      });
      setNewFolderName("");
      setNewFolderOpen(false);
      setBrowsingId(created.id);
      toast.success("Folder dibuat");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal membuat folder"));
    }
  };

  const handleConfirm = async () => {
    if (!canConfirmHere) return;
    const isPublicFolder =
      browsingFolder?.effectiveMode === "public_read" ||
      browsingFolder?.effectiveMode === "public_write";
    const visibility: ItemVisibility =
      isPublicFolder || tab === "public" ? "public" : "private";
    await onConfirm(browsingId, visibility, browsingFolder?.name ?? null);
  };

  return (
    <ModalSheet
      open={open}
      title={title ?? `Pindahkan ${itemLabel}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3">
        {/* Segmented Tab */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: "private", label: "Pribadi", icon: Lock },
              { id: "public", label: "Publik", icon: Globe },
              { id: "shared", label: "Dibagikan", icon: Users },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setBrowsingId(null);
                  setSearch("");
                }}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Search & Quick New Folder */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              strokeWidth={1.6}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari folder tujuan"
              className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
            />
          </div>

          {(browsingFolder ? browsingFolder.canWrite : tab !== "shared") && (
            <button
              type="button"
              onClick={() => setNewFolderOpen((v) => !v)}
              title="Buat folder baru di lokasi ini"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
            >
              <FolderPlus className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.6} />
              <span>Baru</span>
            </button>
          )}
        </div>

        {newFolderOpen && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2">
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleCreateQuickFolder();
                }
              }}
              placeholder="Nama folder baru"
              className="h-9 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              disabled={isCreatingFolder || !newFolderName.trim()}
              onClick={() => void handleCreateQuickFolder()}
              className="h-9 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {isCreatingFolder ? "..." : "Buat"}
            </button>
          </div>
        )}

        {/* Breadcrumb bar */}
        {!search.trim() && (
          <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs no-scrollbar">
            {browsingId && (
              <button
                type="button"
                onClick={() => setBrowsingId(browsingFolder?.parentId ?? null)}
                className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bg-surface)] text-[var(--ink)] hover:opacity-80"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setBrowsingId(null)}
              className={`shrink-0 rounded-md px-1.5 py-0.5 font-medium ${
                !browsingId
                  ? "text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {tab === "public" ? "Publik" : tab === "private" ? "Pribadi" : "Dibagikan"}
            </button>
            {breadcrumbs.map((bc, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <div key={bc.id} className="flex shrink-0 items-center gap-1">
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  <button
                    type="button"
                    onClick={() => setBrowsingId(bc.id)}
                    className={`max-w-[140px] truncate rounded-md px-1.5 py-0.5 ${
                      isLast
                        ? "font-semibold text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {bc.name}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Folder List */}
        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-[var(--ink-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <span>Memuat folder</span>
            </div>
          ) : visibleFolders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-xs text-[var(--ink-muted)]">
              {search.trim()
                ? "Folder tidak ditemukan"
                : "Tidak ada subfolder di lokasi ini"}
            </div>
          ) : (
            visibleFolders.map((folder) => {
              const disabled = !folder.canWrite;
              return (
                <button
                  key={folder.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setBrowsingId(folder.id);
                    setSearch("");
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Folder className="h-4 w-4" strokeWidth={1.6} />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[var(--ink)]">
                        {folder.name}
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {folder.effectiveMode === "public_write" ||
                        folder.effectiveMode === "public_read"
                          ? "Publik"
                          : folder.canWrite
                            ? "Dapat ditulis"
                            : "Hanya lihat"}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                </button>
              );
            })
          )}
        </div>

        {/* Footer Confirm */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <div className="min-w-0 text-xs text-[var(--ink-muted)]">
            Tujuan:{" "}
            <span className="font-semibold text-[var(--ink)]">{destinationLabel}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!canConfirmHere || isMoving}
              onClick={() => void handleConfirm()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              {isMoving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </ModalSheet>
  );
}
