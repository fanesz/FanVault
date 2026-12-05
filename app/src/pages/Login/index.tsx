import type React from "react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, Loader2, Radar, Server } from "lucide-react";
import { toast } from "sonner";
import { ConnectionPill } from "@components/ConnectionPill";
import { ModalSheet } from "@components/ModalSheet";
import { getApiErrorMessage, useAuth, useNetworkStore } from "@stores/index";
import { motion } from "motion/react";

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAuthenticated, login, isLoginLoading } = useAuth();

  const rawRedirect = searchParams.get("redirect");
  const redirectTarget =
    rawRedirect && rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")
      ? rawRedirect
      : "/";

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
      navigate(redirectTarget, { replace: true });
    }
  }, [isAuthenticated, navigate, redirectTarget]);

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
      navigate(redirectTarget, { replace: true });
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
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: IOS_EASE }}
        className="glass-surface w-full max-w-sm rounded-[20px] p-6"
      >
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src="/fanvault.svg" alt="FanVault" className="h-11 w-11 rounded-xl" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--ink)]">
                FanVault
              </h1>
              <div className="mt-1">
                <ConnectionPill />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setServerModalOpen(true)}
            title="Atur alamat server"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
          >
            <Server className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]">
              Username
            </label>
            <input
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username akun keluarga"
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]">
              Kata sandi
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan kata sandi"
                className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] pl-3.5 pr-11 text-sm text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label="Lihat kata sandi"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.6} />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoginLoading}
            className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.98] disabled:opacity-60"
          >
            {isLoginLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{isLoginLoading ? "Masuk" : "Masuk"}</span>
          </button>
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
              <label className="text-xs font-medium text-[var(--ink-secondary)]">
                Server lokal (Wi-Fi rumah)
              </label>
              {isTauri && (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleDiscover()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)]"
                >
                  <Radar className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>{scanning ? "Mencari" : "Cari otomatis"}</span>
                </button>
              )}
            </div>
            <input
              type="text"
              value={draftLocal}
              onChange={(e) => setDraftLocal(e.target.value)}
              placeholder="http://192.168.1.100:3000"
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]">
              Server internet (saat di luar)
            </label>
            <input
              type="text"
              value={draftRemote}
              onChange={(e) => setDraftRemote(e.target.value)}
              placeholder="https://vault.domainkamu.com"
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setServerModalOpen(false)}
              className="h-10 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--ink)]"
            >
              Batal
            </button>
            <button
              type="submit"
              className="h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              Simpan
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
