import { useEffect, useState } from "react";
import { Globe, Lock, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  useAuth,
  useFolderPermissions,
  useInternalUsers,
  usePutFolderPermissionsMutation,
  type FolderAccessMode,
  type FolderItem,
} from "@stores/index";

interface ShareFolderModalProps {
  folder: FolderItem | null;
  onClose: () => void;
}

type UserPermChoice = "none" | "read" | "write";

const MODE_OPTIONS: Array<{
  value: FolderAccessMode;
  label: string;
  icon: typeof Lock;
}> = [
  { value: "private", label: "Pribadi", icon: Lock },
  { value: "public_read", label: "Publik", icon: Globe },
  { value: "public_write", label: "Publik bebas", icon: PencilLine },
];

export function ShareFolderModal({ folder, onClose }: ShareFolderModalProps) {
  const { user: currentUser } = useAuth();
  const { data: allUsers = [] } = useInternalUsers(Boolean(folder));
  const { data: permData, isLoading } = useFolderPermissions(folder?.id ?? null);
  const { trigger: savePerms, isMutating } = usePutFolderPermissionsMutation();

  const [mode, setMode] = useState<FolderAccessMode>("private");
  const [userMap, setUserMap] = useState<Record<string, UserPermChoice>>({});

  useEffect(() => {
    if (!folder) return;
    const initialMode =
      folder.accessMode === "inherit" ? folder.effectiveMode : folder.accessMode;
    setMode(initialMode);
  }, [folder]);

  useEffect(() => {
    if (!permData) return;
    if (permData.accessMode !== "inherit") {
      setMode(permData.accessMode);
    }
    const nextMap: Record<string, UserPermChoice> = {};
    for (const p of permData.permissions) {
      nextMap[p.userId] = p.permission;
    }
    setUserMap(nextMap);
  }, [permData]);

  const otherUsers = allUsers.filter(
    (u) => u.id !== folder?.ownerId && u.id !== currentUser?.id
  );

  const handleSave = async () => {
    if (!folder) return;
    const permissions = Object.entries(userMap)
      .filter(([, perm]) => perm === "read" || perm === "write")
      .map(([userId, perm]) => ({
        userId,
        permission: perm as "read" | "write",
      }));

    try {
      await savePerms({
        folderId: folder.id,
        accessMode: mode,
        permissions: mode === "private" ? permissions : [],
      });
      toast.success("Akses folder disimpan");
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menyimpan akses"));
    }
  };

  return (
    <ModalSheet
      open={Boolean(folder)}
      title={folder ? `Akses • ${folder.name}` : "Akses Folder"}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMode(opt.value)}
                className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-center transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={1.6} />
                <span className="text-xs font-medium leading-tight">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {mode !== "private" && (
          <p className="rounded-xl bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]">
            Semua anggota keluarga dapat melihat, mengunggah, mengubah, dan menghapus isi folder publik ini.
          </p>
        )}

        {mode === "private" && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--ink-muted)]">
              Undang anggota keluarga
            </div>

            {isLoading ? (
              <div className="rounded-xl bg-[var(--bg-elevated)] p-4 text-center text-sm text-[var(--ink-muted)]">
                Memuat daftar
              </div>
            ) : otherUsers.length === 0 ? (
              <div className="rounded-xl bg-[var(--bg-elevated)] p-4 text-center text-sm text-[var(--ink-muted)]">
                Belum ada anggota lain
              </div>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {otherUsers.map((member) => {
                  const choice: UserPermChoice = userMap[member.id] ?? "none";
                  return (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[var(--ink)]">
                          {member.displayName}
                        </div>
                        <div className="truncate text-xs text-[var(--ink-muted)]">
                          @{member.username}
                        </div>
                      </div>

                      <div className="flex shrink-0 rounded-xl bg-[var(--bg-subtle)] p-1">
                        {(
                          [
                            { id: "none", label: "Tutup" },
                            { id: "read", label: "Lihat" },
                            { id: "write", label: "Edit" },
                          ] as const
                        ).map((seg) => {
                          const selected = choice === seg.id;
                          return (
                            <button
                              key={seg.id}
                              type="button"
                              onClick={() =>
                                setUserMap((prev) => ({
                                  ...prev,
                                  [member.id]: seg.id,
                                }))
                              }
                              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                                selected
                                  ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {seg.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={() => void handleSave()}
            className="h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {isMutating ? "Menyimpan" : "Simpan"}
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
