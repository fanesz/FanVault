import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Search, Shield, Users, X } from "lucide-react";
import { ModalSheet } from "@components/ModalSheet";
import { useInternalUsers, type InternalUserItem } from "@stores/index";

interface UserFilterModalProps {
  open: boolean;
  selectedUserId: string | null;
  onSelect: (user: InternalUserItem | null) => void;
  onClose: () => void;
}

export function UserFilterModal({
  open,
  selectedUserId,
  onSelect,
  onClose,
}: UserFilterModalProps) {
  const { data: users = [], isLoading } = useInternalUsers(open);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (open) {
      setSearch("");
    }
  }, [open]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q)
    );
  }, [search, users]);

  const handleChoose = (user: InternalUserItem | null) => {
    onSelect(user);
    onClose();
  };

  return (
    <ModalSheet
      open={open}
      title="Filter berdasarkan pengunggah"
      onClose={onClose}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-3">
        {/* Search Input */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            strokeWidth={1.6}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama atau username"
            className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-9 pr-8 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* All Users Option */}
        <button
          type="button"
          onClick={() => handleChoose(null)}
          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
            selectedUserId === null
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : "border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)]"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                selectedUserId === null
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              }`}
            >
              <Users className="h-4 w-4" strokeWidth={1.7} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--ink)]">
                Semua pengguna
              </div>
              <div className="truncate text-xs text-[var(--ink-muted)]">
                Tampilkan file dari semua anggota
              </div>
            </div>
          </div>
          {selectedUserId === null && (
            <Check className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={2.2} />
          )}
        </button>

        {/* User List */}
        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-[var(--ink-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <span>Memuat daftar pengguna</span>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-xs text-[var(--ink-muted)]">
              {search.trim()
                ? "Pengguna tidak ditemukan"
                : "Belum ada pengguna tersedia"}
            </div>
          ) : (
            filteredUsers.map((member) => {
              const active = selectedUserId === member.id;
              const initial = (member.displayName?.[0] || member.username?.[0] || "U").toUpperCase();
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => handleChoose(member)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                        active
                          ? "bg-[var(--accent)] text-white"
                          : "bg-[var(--accent-soft)] text-[var(--accent)]"
                      }`}
                    >
                      {initial}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[var(--ink)]">
                          {member.displayName}
                        </span>
                        {member.role === "admin" && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                            <Shield className="h-2.5 w-2.5" strokeWidth={1.8} />
                            Admin
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-[var(--ink-muted)]">
                        @{member.username}
                      </div>
                    </div>
                  </div>

                  {active && (
                    <Check className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={2.2} />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </ModalSheet>
  );
}
