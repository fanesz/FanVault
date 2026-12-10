import type React from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  useRenameFileMutation,
  type FileItem,
} from "@stores/index";
import { splitFileName } from "../../../utils/filename";

export interface RenameFileModalProps {
  file: FileItem | null;
  onClose: () => void;
}

export function RenameFileModal({ file, onClose }: RenameFileModalProps): React.JSX.Element | null {
  const [stemDraft, setStemDraft] = useState("");
  const [lockedExt, setLockedExt] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { trigger: renameFile, isMutating: isRenaming } = useRenameFileMutation();

  useEffect(() => {
    if (!file) return;
    const { stem, ext } = splitFileName(file.name);
    setStemDraft(stem);
    setLockedExt(ext);
    const frameId = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [file]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    const trimmedStem = stemDraft.trim();
    if (!trimmedStem) {
      toast.error("Nama file wajib diisi");
      return;
    }

    const nextName = `${trimmedStem}${lockedExt}`;
    if (nextName === file.name) {
      onClose();
      return;
    }

    try {
      await renameFile({ fileId: file.id, name: nextName });
      toast.success("Nama file diperbarui");
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal mengganti nama file"));
    }
  };

  return (
    <ModalSheet open={Boolean(file)} title="Ubah Nama File" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label
            htmlFor="rename-file-stem-input"
            className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
          >
            Nama file
          </label>
          <div className="flex h-11 w-full items-center overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] transition-colors focus-within:border-[var(--accent)]">
            <input
              id="rename-file-stem-input"
              ref={inputRef}
              type="text"
              autoFocus
              value={stemDraft}
              onChange={(e) => setStemDraft(e.target.value)}
              placeholder="Nama file"
              className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-sm text-[var(--ink)] outline-none"
            />
            {lockedExt && (
              <span
                aria-label="Ekstensi file terkunci"
                title="Ekstensi file dikunci"
                className="flex h-full shrink-0 select-none items-center border-l border-[var(--border)] bg-[var(--bg-subtle)] px-3 font-mono text-xs font-medium text-[var(--ink-muted)]"
              >
                {lockedExt}
              </span>
            )}
          </div>
          {lockedExt && (
            <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
              Ekstensi <span className="font-mono font-medium text-[var(--ink)]">{lockedExt}</span>{" "}
              dikunci agar format file tetap terjaga.
            </p>
          )}
        </div>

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
            disabled={isRenaming}
            className="h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {isRenaming ? "Menyimpan" : "Simpan"}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
