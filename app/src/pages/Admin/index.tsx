import type React from "react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, KeyRound, Plus, Trash2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@components/AppShell";
import { confirmDialog } from "@components/confirmStore";
import {
  getApiErrorMessage,
  useAdminUsers,
  useAuth,
  useCreateUserMutation,
  useDeleteUserMutation,
  useResetPasswordMutation,
} from "@stores/index";
import { motion } from "motion/react";

export default function AdminPage() {
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const { data: users = [], isLoading } = useAdminUsers();
  const { trigger: createUser, isMutating: isCreating } = useCreateUserMutation();
  const { trigger: resetPassword } = useResetPasswordMutation();
  const { trigger: deleteUser } = useDeleteUserMutation();

  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [latestCredential, setLatestCredential] = useState<{
    displayName: string;
    username: string;
    password: string;
  } | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim() || !username.trim()) {
      toast.error("Nama dan username wajib diisi");
      return;
    }

    try {
      const res = await createUser({
        displayName: displayName.trim(),
        username: username.trim().toLowerCase(),
        password: password.trim() || undefined,
        role: "user",
      });
      setLatestCredential({
        displayName: res.user.displayName,
        username: res.user.username,
        password: res.generatedPassword,
      });
      setDisplayName("");
      setUsername("");
      setPassword("");
      toast.success("Akun keluarga dibuat");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal membuat akun"));
    }
  };

  const copyCredentials = async (u: string, p: string) => {
    const text = `FanVault Login\nUsername: ${u}\nKata Sandi: ${p}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Info login disalin");
    } catch {
      toast.info(text);
    }
  };

  const handleReset = async (userId: string, uname: string, dname: string) => {
    try {
      const res = await resetPassword({ userId });
      setLatestCredential({
        displayName: dname,
        username: uname,
        password: res.generatedPassword,
      });
      toast.success(`Sandi baru untuk ${uname} dibuat`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal reset sandi"));
    }
  };

  const handleDelete = async (userId: string, uname: string) => {
    const ok = await confirmDialog({
      title: `Hapus akun "${uname}"?`,
      description: "Akun ini akan dihapus permanen dan tidak bisa masuk kembali.",
      confirmLabel: "Hapus Akun",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await deleteUser(userId);
      toast.success("Akun dihapus");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus akun"));
    }
  };

  const headerContent = (
    <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate("/")}
          aria-label="Kembali"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] transition-colors hover:bg-[var(--bg-subtle)] lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>
        <h1 className="text-base font-semibold">Kelola Pengguna</h1>
      </div>

      <button
        type="button"
        onClick={() => navigate("/admin/trash")}
        className="glass-pill inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--border-strong)]"
      >
        <Trash2 className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.6} />
        <span>Kotak sampah</span>
      </button>
    </div>
  );

  return (
    <AppShell activeNav="admin" headerContent={headerContent}>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-3xl space-y-5"
      >
        {/* Create User Form */}
        <section className="glass-surface rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--ink)]">Buat akun baru</h2>
          <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Nama (misal: Ibu)"
              className="h-10 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username (misal: ibu)"
              className="h-10 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Sandi (kosong = otomatis)"
              className="h-10 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.99] disabled:opacity-50 sm:col-span-3"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>{isCreating ? "Membuat" : "Buat akun"}</span>
            </button>
          </form>

          {latestCredential && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--lan)]/30 bg-[var(--lan-soft)] p-3.5">
              <div className="text-sm">
                <div className="font-semibold text-[var(--lan)]">
                  Akun siap • {latestCredential.displayName}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">
                  Username: <span className="font-semibold">{latestCredential.username}</span> •
                  Sandi: <span className="font-semibold">{latestCredential.password}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyCredentials(latestCredential.username, latestCredential.password)
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--ink)] shadow-xs"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Salin info</span>
              </button>
            </div>
          )}
        </section>

        {/* User List */}
        <section className="glass-surface rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-semibold tabular-nums text-[var(--ink)]">
            Daftar akun ({users.length})
          </h2>
          {isLoading ? (
            <div className="py-6 text-center text-sm text-[var(--ink-muted)]">Memuat</div>
          ) : (
            <div className="space-y-2.5">
              {users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">
                        {u.displayName[0]?.toUpperCase() || "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-[var(--ink)]">
                            {u.displayName}
                          </span>
                          {u.role === "admin" && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                              <UserCheck className="h-3 w-3" strokeWidth={1.6} />
                              <span>Admin</span>
                            </span>
                          )}
                        </div>
                        <div className="truncate text-xs text-[var(--ink-muted)]">
                          @{u.username}
                        </div>
                      </div>
                    </div>

                    {!isSelf && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleReset(u.id, u.username, u.displayName)}
                          title="Reset sandi"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.6} />
                          <span className="hidden sm:inline">Reset</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(u.id, u.username)}
                          title="Hapus akun"
                          aria-label={`Hapus ${u.username}`}
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] transition-colors hover:opacity-90"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.6} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </motion.div>
    </AppShell>
  );
}
