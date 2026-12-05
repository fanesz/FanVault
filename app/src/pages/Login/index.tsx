import type React from "react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, Loader2, Radar, Server } from "lucide-react";
import { toast } from "sonner";
import { ConnectionPill } from "@components/ConnectionPill";
import { ModalSheet } from "@components/ModalSheet";
import { getApiErrorMessage, useAuth, useNetworkStore } from "@stores/index";
import { motion } from "motion/react";

export default function LoginPage() {
  const navigate = useNavigate();
  const { isAuthenticated, login, isLoginLoading } = useAuth();

  const localUrl = useNetworkStore((s) => s.localUrl);
  const remoteUrl = useNetworkStore((s) => s.remoteUrl);
  const setEndpoints = useNetworkStore((s) => s.setEndpoints);
  const discoverLanViaTauri = useNetworkStore((s) => s.discoverLanViaTauri);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [draftLocal, setDraftLocal] = useState(localUrl);
  const [draftRemote, setDraftRemote] = useState(remoteUrl);
  const [scanning, setScanning] = useState(false);

  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  useEffect(() => {
    if (isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    setDraftLocal(localUrl);
    setDraftRemote(remoteUrl);
  }, [localUrl, remoteUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      toast.error("Masukkan username dan kata sandi");
      return;
    }

    try {
      await login({
        username: username.trim(),
        password,
        deviceLabel: navigator.userAgent.slice(0, 60),
      });
      navigate("/", { replace: true });
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Username atau kata sandi salah"));
    }
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    await setEndpoints(draftLocal, draftRemote);
    toast.success("Alamat server diperbarui");
    setServerModalOpen(false);
  };

  const handleDiscover = async () => {
    setScanning(true);
    try {
      const found = await discoverLanViaTauri();
      if (found.length > 0) {
        setDraftLocal(found[0].url);
        toast.success(`Server ditemukan: ${found[0].url}`);
      } else {
        toast.info("Server lokal tidak ditemukan otomatis");
      }
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-8 text-[var(--ink)]">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-6 sm:p-7"
        style={{ boxShadow: "var(--shadow-soft)" }}
      >
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src="/fanvault.svg" alt="FanVault" className="h-11 w-11 rounded-2xl" />
            <div>
              <h1 className="text-xl font-bold tracking-tight">FanVault</h1>
              <div className="mt-0.5">
                <ConnectionPill />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setServerModalOpen(true)}
            title="Atur Alamat Server"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            <Server className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold">Username</label>
            <input
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Contoh: ayah"
              className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-semibold">Kata Sandi</label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-3.5 pr-11 text-base outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label="Lihat sandi"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          <motion.button
            type="submit"
            whileTap={{ scale: 0.97 }}
            disabled={isLoginLoading}
            className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-base font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {isLoginLoading && <Loader2 className="h-5 w-5 animate-spin" />}
            <span>{isLoginLoading ? "Masuk..." : "Masuk"}</span>
          </motion.button>
        </form>
      </motion.div>

      <ModalSheet
        open={serverModalOpen}
        title="Alamat Home Server"
        onClose={() => setServerModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSaveServer(e)} className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-sm font-semibold">Server Lokal (Wi-Fi Rumah)</label>
              {isTauri && (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleDiscover()}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)]"
                >
                  <Radar className="h-3.5 w-3.5" />
                  <span>{scanning ? "Mencari..." : "Cari Otomatis"}</span>
                </button>
              )}
            </div>
            <input
              type="text"
              value={draftLocal}
              onChange={(e) => setDraftLocal(e.target.value)}
              placeholder="http://192.168.1.100:3000"
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-semibold">
              Server Internet (Saat di Luar)
            </label>
            <input
              type="text"
              value={draftRemote}
              onChange={(e) => setDraftRemote(e.target.value)}
              placeholder="https://vault.domainkamu.com"
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setServerModalOpen(false)}
              className="h-11 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              className="h-11 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-white"
            >
              Simpan
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
