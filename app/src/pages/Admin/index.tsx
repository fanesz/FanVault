import type React from "react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, KeyRound, Plus, Trash2, UserCheck } from "lucide-react";
import { toast } from "sonner";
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
    const ok = window.confirm(`Hapus akun "${uname}"?`);
    if (!ok) return;
    try {
      await deleteUser(userId);
      toast.success("Akun dihapus");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal menghapus akun"));
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] pb-16 text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3.5">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-lg font-bold">Kelola Pengguna</h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 pt-5">
        {/* Create User Form */}
        <section
          className="rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: "var(--shadow-soft)" }}
        >
          <h2 className="mb-3 text-base font-bold">Buat Akun Baru</h2>
          <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Nama (misal: Ibu)"
              className="h-11 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username (misal: ibu)"
              className="h-11 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Sandi (kosong = otomatis)"
              className="h-11 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
            />
            <motion.button
              type="submit"
              whileTap={{ scale: 0.97 }}
              disabled={isCreating}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:col-span-3"
            >
              <Plus className="h-4 w-4" />
              <span>{isCreating ? "Membuat..." : "Generate Akun"}</span>
            </motion.button>
          </form>

          {latestCredential && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--lan)]/30 bg-[var(--lan-soft)] p-3.5"
            >
              <div className="text-sm">
                <div className="font-bold text-[var(--lan)]">
                  Akun Siap • {latestCredential.displayName}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">
                  Username: <strong>{latestCredential.username}</strong> • Sandi:{" "}
                  <strong>{latestCredential.password}</strong>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyCredentials(latestCredential.username, latestCredential.password)
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--bg-surface)] px-3 text-xs font-bold text-[var(--ink)] shadow-xs"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Salin Info</span>
              </button>
            </motion.div>
          )}
        </section>

        {/* User List */}
        <section
          className="rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: "var(--shadow-soft)" }}
        >
          <h2 className="mb-3 text-base font-bold">Daftar Akun ({users.length})</h2>
          {isLoading ? (
            <div className="py-6 text-center text-sm text-[var(--ink-muted)]">Memuat...</div>
          ) : (
            <div className="space-y-2.5">
              {users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent)]">
                        {u.displayName[0]?.toUpperCase() || "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold">{u.displayName}</span>
                          {u.role === "admin" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                              <UserCheck className="h-3 w-3" />
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="truncate text-xs text-[var(--ink-muted)]">@{u.username}</div>
                      </div>
                    </div>

                    {!isSelf && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleReset(u.id, u.username, u.displayName)}
                          title="Reset Sandi"
                          className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Reset</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(u.id, u.username)}
                          title="Hapus Akun"
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
