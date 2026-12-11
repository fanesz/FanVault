import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Globe,
  Loader2,
  Lock,
  Pin,
  Plus,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { ModalSheet } from "@components/ModalSheet";
import {
  getApiErrorMessage,
  useCreateNoteMutation,
  useDeleteNoteMutation,
  useNotes,
  useUpdateNoteMutation,
  type NoteColor,
  type NoteItem,
  type NoteScopeFilter,
  type NoteVisibility,
} from "@stores/index";
import { formatShortDate } from "@utils/format";

const COLOR_OPTIONS: Array<{
  id: NoteColor;
  label: string;
  dotClass: string;
  cardClass: string;
}> = [
  {
    id: "default",
    label: "Netral",
    dotClass: "bg-zinc-300 dark:bg-zinc-600",
    cardClass: "glass-card",
  },
  {
    id: "amber",
    label: "Kuning",
    dotClass: "bg-amber-400",
    cardClass:
      "border border-amber-400/35 bg-amber-50/85 dark:border-amber-400/25 dark:bg-amber-950/35 backdrop-blur-xl shadow-[var(--shadow-soft)]",
  },
  {
    id: "sky",
    label: "Biru",
    dotClass: "bg-sky-400",
    cardClass:
      "border border-sky-400/35 bg-sky-50/85 dark:border-sky-400/25 dark:bg-sky-950/35 backdrop-blur-xl shadow-[var(--shadow-soft)]",
  },
  {
    id: "emerald",
    label: "Hijau",
    dotClass: "bg-emerald-400",
    cardClass:
      "border border-emerald-400/35 bg-emerald-50/85 dark:border-emerald-400/25 dark:bg-emerald-950/35 backdrop-blur-xl shadow-[var(--shadow-soft)]",
  },
  {
    id: "rose",
    label: "Merah muda",
    dotClass: "bg-rose-400",
    cardClass:
      "border border-rose-400/35 bg-rose-50/85 dark:border-rose-400/25 dark:bg-rose-950/35 backdrop-blur-xl shadow-[var(--shadow-soft)]",
  },
];

const COLOR_CLASS_MAP: Record<NoteColor, string> = Object.fromEntries(
  COLOR_OPTIONS.map((c) => [c.id, c.cardClass])
) as Record<NoteColor, string>;

const SCOPE_TABS: Array<{ id: NoteScopeFilter; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "public", label: "Publik" },
  { id: "private", label: "Pribadi" },
];

interface EditorDraft {
  id: string;
  title: string;
  content: string;
  color: NoteColor;
  visibility: NoteVisibility;
  isPinned: boolean;
  canEdit: boolean;
  canDelete: boolean;
  ownerDisplayName: string;
}

export default function NotesPage() {
  const [scope, setScope] = useState<NoteScopeFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 200);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const { data: notes = [], isLoading, error } = useNotes(scope, debouncedSearch);
  const { trigger: createNote, isMutating: isCreating } = useCreateNoteMutation();
  const { trigger: updateNote } = useUpdateNoteMutation();
  const { trigger: deleteNote, isMutating: isDeleting } = useDeleteNoteMutation();

  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastSavedSnapshotRef = useRef<string>("");

  const flushSave = useCallback(
    async (current: EditorDraft) => {
      if (!current.canEdit) return;
      const snapshot = JSON.stringify({
        title: current.title,
        content: current.content,
        color: current.color,
        visibility: current.visibility,
        isPinned: current.isPinned,
      });
      if (snapshot === lastSavedSnapshotRef.current) return;

      setSaveState("saving");
      try {
        await updateNote({
          id: current.id,
          title: current.title,
          kind: "note",
          content: current.content,
          color: current.color,
          visibility: current.visibility,
          isPinned: current.isPinned,
        });
        lastSavedSnapshotRef.current = snapshot;
        setSaveState("saved");
      } catch (err) {
        setSaveState("idle");
        toast.error(getApiErrorMessage(err, "Gagal menyimpan catatan"));
      }
    },
    [updateNote]
  );

  // Debounced autosave while editing
  useEffect(() => {
    if (!draft || !draft.canEdit) return;
    const snapshot = JSON.stringify({
      title: draft.title,
      content: draft.content,
      color: draft.color,
      visibility: draft.visibility,
      isPinned: draft.isPinned,
    });
    if (snapshot === lastSavedSnapshotRef.current) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSave(draft);
    }, 600);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [draft, flushSave]);

  const openEditor = (note: NoteItem) => {
    // Convert any legacy checklist items into readable text lines so nothing is ever lost
    const textBody =
      note.content ||
      (note.items.length > 0
        ? note.items.map((it) => `${it.done ? "[x]" : "[ ]"} ${it.text}`).join("\n")
        : "");
    const next: EditorDraft = {
      id: note.id,
      title: note.title,
      content: textBody,
      color: note.color,
      visibility: note.visibility,
      isPinned: note.isPinned,
      canEdit: note.canEdit,
      canDelete: note.canDelete,
      ownerDisplayName: note.ownerDisplayName,
    };
    lastSavedSnapshotRef.current = JSON.stringify({
      title: next.title,
      content: next.content,
      color: next.color,
      visibility: next.visibility,
      isPinned: next.isPinned,
    });
    setSaveState("idle");
    setDraft(next);
  };

  const closeEditor = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (draft) {
      void flushSave(draft);
    }
    setDraft(null);
  };

  const handleQuickCreate = async () => {
    try {
      const created = await createNote({
        title: "",
        kind: "note",
        content: "",
        items: [],
        color: "default",
        visibility: scope === "public" ? "public" : "private",
        isPinned: false,
      });
      openEditor(created);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal membuat catatan baru"));
    }
  };

  const handleTogglePinCard = async (e: React.MouseEvent, note: NoteItem) => {
    e.stopPropagation();
    if (!note.canEdit) return;
    try {
      await updateNote({ id: note.id, isPinned: !note.isPinned });
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menyematkan catatan"));
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteId) return;
    const id = confirmDeleteId;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      await deleteNote(id);
      setConfirmDeleteId(null);
      if (draft?.id === id) {
        setDraft(null);
      }
      toast.success("Catatan dihapus");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus catatan"));
    }
  };

  const pinnedNotes = useMemo(() => notes.filter((n) => n.isPinned), [notes]);
  const otherNotes = useMemo(() => notes.filter((n) => !n.isPinned), [notes]);

  const headerContent = (
    <div className="flex h-14 items-center justify-between gap-2 px-3 sm:h-16 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <StickyNote className="h-4 w-4 shrink-0 text-[var(--accent)] sm:h-5 sm:w-5" strokeWidth={1.8} />
        <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--ink)] sm:text-base">
          Catatan
        </h1>
      </div>

      <div className="relative hidden max-w-sm flex-1 sm:block">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
          strokeWidth={1.7}
        />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Cari catatan..."
          className="h-9 w-full rounded-full border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <button
        type="button"
        disabled={isCreating}
        onClick={() => void handleQuickCreate()}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.98] sm:h-9 sm:px-4"
      >
        <Plus className="h-4 w-4" strokeWidth={2} />
        <span>Buat Catatan</span>
      </button>
    </div>
  );

  const renderNoteCard = (note: NoteItem) => {
    const cardTone = COLOR_CLASS_MAP[note.color] || COLOR_CLASS_MAP.default;
    const previewBody =
      note.content.trim() ||
      (note.items.length > 0
        ? note.items.map((it) => `${it.done ? "✓" : "•"} ${it.text}`).join("\n")
        : "Ketuk untuk mulai menulis...");

    return (
      <div
        key={note.id}
        role="button"
        tabIndex={0}
        onClick={() => openEditor(note)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openEditor(note);
          }
        }}
        className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-2xl p-4 text-left transition-[transform,border-color,box-shadow] duration-150 hover:border-[var(--border-strong)] active:scale-[0.99] ${cardTone}`}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug text-[var(--ink)]">
              {note.title.trim() || "Catatan tanpa judul"}
            </h3>
            <button
              type="button"
              onClick={(e) => void handleTogglePinCard(e, note)}
              title={note.isPinned ? "Lepas sematan" : "Sematkan ke atas"}
              aria-label={note.isPinned ? "Lepas sematan" : "Sematkan ke atas"}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                note.isPinned
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--ink-muted)] opacity-60 hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] sm:opacity-0 sm:group-hover:opacity-100"
              }`}
            >
              <Pin className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          </div>

          <p className="line-clamp-6 whitespace-pre-wrap text-xs leading-relaxed text-[var(--ink-secondary)]">
            {previewBody}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5 text-[11px] text-[var(--ink-muted)]">
          {note.visibility === "public" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">
              <Globe className="h-3 w-3" strokeWidth={1.8} />
              <span>Publik</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-medium text-[var(--ink-muted)]">
              <Lock className="h-3 w-3" strokeWidth={1.8} />
              <span>Pribadi</span>
            </span>
          )}
          <span className="truncate tabular-nums">
            {note.visibility === "public" ? `${note.ownerDisplayName} • ` : ""}
            {formatShortDate(note.updatedAt)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <AppShell activeNav="notes" headerContent={headerContent}>
      <div className="space-y-5">
        {/* Mobile Search + Filter Pills */}
        <div className="space-y-3">
          <div className="relative sm:hidden">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              strokeWidth={1.7}
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari catatan..."
              className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SCOPE_TABS.map((tab) => {
              const active = scope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScope(tab.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[var(--accent)] text-white shadow-xs"
                      : "border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-40 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]"
              />
            ))}
          </div>
        ) : error ? (
          <div className="glass-card rounded-2xl p-8 text-center">
            <p className="text-sm font-medium text-[var(--danger)]">
              {getApiErrorMessage(error, "Gagal memuat catatan")}
            </p>
          </div>
        ) : notes.length === 0 ? (
          <div className="glass-card flex flex-col items-center justify-center gap-3 rounded-2xl px-6 py-14 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <StickyNote className="h-7 w-7" strokeWidth={1.6} />
            </div>
            <div>
              <p className="text-base font-semibold text-[var(--ink)]">
                {debouncedSearch ? "Catatan tidak ditemukan" : "Belum ada catatan"}
              </p>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                Simpan catatan pribadi atau publik agar mudah diakses dari semua perangkat.
              </p>
            </div>
            {!debouncedSearch && (
              <button
                type="button"
                onClick={() => void handleQuickCreate()}
                className="mt-2 inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-4 w-4" />
                <span>Buat Catatan</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {pinnedNotes.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-1.5 px-0.5 text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  <Pin className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.8} />
                  <span>Disematkan</span>
                </div>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                  {pinnedNotes.map(renderNoteCard)}
                </div>
              </section>
            )}

            {otherNotes.length > 0 && (
              <section className="space-y-2.5">
                {pinnedNotes.length > 0 && (
                  <div className="px-0.5 text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                    Lainnya
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                  {otherNotes.map(renderNoteCard)}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Note Editor Modal */}
      <ModalSheet
        open={Boolean(draft)}
        title="Edit Catatan"
        onClose={closeEditor}
        maxWidthClass="max-w-xl"
      >
        {draft && (
          <div className="space-y-4">
            {/* Top Controls: Visibility, Pin, Save Status */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!draft.canDelete}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      visibility: draft.visibility === "public" ? "private" : "public",
                    })
                  }
                  title={
                    draft.canDelete
                      ? "Ganti visibilitas catatan"
                      : "Hanya pembuat catatan yang dapat mengubah visibilitas"
                  }
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                    draft.visibility === "public"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
                  }`}
                >
                  {draft.visibility === "public" ? (
                    <>
                      <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Publik</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Pribadi</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, isPinned: !draft.isPinned })}
                  className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition-colors ${
                    draft.isPinned
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Pin className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>{draft.isPinned ? "Disematkan" : "Sematkan"}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--ink-muted)]">
                {saveState === "saving" && (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                    Menyimpan...
                  </span>
                )}
                {saveState === "saved" && (
                  <span className="inline-flex items-center gap-1 text-[var(--lan)]">
                    <Check className="h-3 w-3" strokeWidth={2.5} />
                    Tersimpan
                  </span>
                )}
              </div>
            </div>

            {/* Title */}
            <input
              type="text"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="Judul catatan"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-base font-semibold text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)]"
            />

            {/* Content */}
            <textarea
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              rows={6}
              placeholder="Tulis catatanmu di sini..."
              className="min-h-[150px] w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 text-sm leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] sm:min-h-[240px]"
            />

            {/* Footer: Color Picker + Delete + Done */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div className="flex items-center gap-2">
                {COLOR_OPTIONS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    aria-label={`Warna ${c.label}`}
                    onClick={() => setDraft({ ...draft, color: c.id })}
                    className={`flex h-6 w-6 items-center justify-center rounded-full border transition-transform ${
                      c.dotClass
                    } ${
                      draft.color === c.id
                        ? "scale-110 border-[var(--ink)] ring-2 ring-[var(--accent)]/40"
                        : "border-black/10 hover:scale-105"
                    }`}
                  >
                    {draft.color === c.id && (
                      <Check className="h-3 w-3 text-black/75" strokeWidth={3} />
                    )}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {draft.canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(draft.id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--danger-soft)] px-3 text-xs font-semibold text-[var(--danger)] transition-colors hover:bg-[var(--danger)] hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeEditor}
                  className="inline-flex h-9 items-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                >
                  Selesai
                </button>
              </div>
            </div>
          </div>
        )}
      </ModalSheet>

      {/* Delete Confirmation Modal */}
      <ModalSheet
        open={Boolean(confirmDeleteId)}
        title="Hapus Catatan?"
        onClose={() => setConfirmDeleteId(null)}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--ink-secondary)]">
            Catatan yang dihapus tidak dapat dikembalikan. Lanjutkan?
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteId(null)}
              className="h-10 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--danger)] px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {isDeleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Hapus</span>
            </button>
          </div>
        </div>
      </ModalSheet>
    </AppShell>
  );
}
