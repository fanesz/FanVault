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
  editFolder?: FolderItem | null;
  onClose: () => void;
}

export function CreateFolderModal({
  open,
  parentId,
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
      setAccessMode(parentId ? "inherit" : "private");
    }
  }, [open, editFolder, parentId]);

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
          <label className="mb-1.5 block text-sm font-semibold text-[var(--ink)]">
            Nama Folder
          </label>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Liburan Keluarga"
            className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-base text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        {!editFolder && (
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[var(--ink)]">
              Siapa yang bisa membuka?
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: "private", label: "Pribadi", icon: Lock },
                  { value: "public_read", label: "Publik (Lihat)", icon: Globe },
                  { value: "public_write", label: "Publik (Bebas)", icon: PencilLine },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = accessMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAccessMode(opt.value)}
                    className={`flex flex-col items-center gap-1 rounded-2xl border p-2.5 text-center transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)]"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="text-xs font-bold">{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {parentId && (
              <button
                type="button"
                onClick={() => setAccessMode("inherit")}
                className={`mt-2 w-full rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  accessMode === "inherit"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-muted)]"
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
            className="h-11 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-semibold text-[var(--ink)]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy}
            className="h-11 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? "Menyimpan..." : editFolder ? "Simpan" : "Buat"}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
