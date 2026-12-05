import { useEffect, useState } from "react";
import type React from "react";
import { Globe, Lock, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  useCreateFolderMutation,
  useUpdateFolderMutation,
  type FolderAccessMode,
  type FolderItem,
} from "@stores/index";

interface CreateFolderModalProps {
  open: boolean;
  parentId: string | null;
  defaultAccessMode?: FolderAccessMode;
  editFolder?: FolderItem | null;
  onClose: () => void;
}

export function CreateFolderModal({
  open,
  parentId,
  defaultAccessMode,
  editFolder,
  onClose,
}: CreateFolderModalProps) {
  const [name, setName] = useState("");
  const [accessMode, setAccessMode] = useState<FolderAccessMode>("private");

  const { trigger: createFolder, isMutating: isCreating } = useCreateFolderMutation();
  const { trigger: updateFolder, isMutating: isUpdating } = useUpdateFolderMutation();

  useEffect(() => {
    if (!open) return;
    if (editFolder) {
      setName(editFolder.name);
      setAccessMode(editFolder.accessMode);
    } else {
      setName("");
      setAccessMode(defaultAccessMode ?? (parentId ? "inherit" : "private"));
    }
  }, [open, editFolder, parentId, defaultAccessMode]);

  const busy = isCreating || isUpdating;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Nama folder wajib diisi");
      return;
    }

    try {
      if (editFolder) {
        await updateFolder({ id: editFolder.id, name: trimmed });
        toast.success("Nama folder diperbarui");
      } else {
        await createFolder({
          name: trimmed,
          parentId,
          accessMode,
        });
        toast.success("Folder dibuat");
      }
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menyimpan folder"));
    }
  };

  return (
    <ModalSheet
      open={open}
      title={editFolder ? "Ubah Nama Folder" : "Folder Baru"}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-[var(--ink)]">
            Nama folder
          </label>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Liburan keluarga"
            className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
          />
        </div>

        {!editFolder && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--ink)]">
              Akses folder
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: "private", label: "Pribadi", icon: Lock },
                  { value: "public_read", label: "Publik", icon: Globe },
                  { value: "public_write", label: "Publik bebas", icon: PencilLine },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = accessMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAccessMode(opt.value)}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border p-3 text-center transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.6} />
                    <span className="text-xs font-medium">{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {parentId && (
              <button
                type="button"
                onClick={() => setAccessMode("inherit")}
                className={`mt-2 h-9 w-full rounded-xl border px-3 text-xs font-medium transition-colors ${
                  accessMode === "inherit"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                Ikuti aturan folder induk
              </button>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy}
            className="h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? "Menyimpan" : editFolder ? "Simpan" : "Buat"}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
