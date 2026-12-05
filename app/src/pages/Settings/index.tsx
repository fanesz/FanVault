import type React from "react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Moon, Radar, RefreshCw, Sun } from "lucide-react";
import { toast } from "sonner";
import { ConnectionPill } from "@components/ConnectionPill";
import { useThemeStore } from "@hooks/useTheme";
import { useNetworkStore } from "@stores/index";
import { motion } from "motion/react";

export default function SettingsPage() {
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  const localUrl = useNetworkStore((s) => s.localUrl);
  const remoteUrl = useNetworkStore((s) => s.remoteUrl);
  const activeUrl = useNetworkStore((s) => s.activeUrl);
  const latencyMs = useNetworkStore((s) => s.latencyMs);
  const setEndpoints = useNetworkStore((s) => s.setEndpoints);
  const probeBestEndpoint = useNetworkStore((s) => s.probeBestEndpoint);
  const discoverLanViaTauri = useNetworkStore((s) => s.discoverLanViaTauri);

  const [draftLocal, setDraftLocal] = useState(localUrl);
  const [draftRemote, setDraftRemote] = useState(remoteUrl);
  const [scanning, setScanning] = useState(false);

  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await setEndpoints(draftLocal, draftRemote);
    toast.success("Pengaturan jaringan disimpan");
  };

  const handleDiscover = async () => {
    setScanning(true);
    try {
      const found = await discoverLanViaTauri();
      if (found.length > 0) {
        setDraftLocal(found[0].url);
        toast.success(`Server lokal ditemukan: ${found[0].url}`);
      } else {
        toast.info("Server lokal tidak ditemukan otomatis");
      }
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] pb-16 text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-bold">Pengaturan</h1>
          </div>
          <ConnectionPill />
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 pt-5">
        {/* Theme */}
        <section
          className="rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: "var(--shadow-soft)" }}
        >
          <h2 className="mb-3 text-base font-bold">Tampilan</h2>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`flex items-center justify-center gap-2 rounded-2xl border p-3.5 text-sm font-bold transition-colors ${
                theme === "light"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--bg-elevated)]"
              }`}
            >
              <Sun className="h-4 w-4" />
              <span>Terang</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`flex items-center justify-center gap-2 rounded-2xl border p-3.5 text-sm font-bold transition-colors ${
                theme === "dark"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--bg-elevated)]"
              }`}
            >
              <Moon className="h-4 w-4" />
              <span>Gelap</span>
            </button>
          </div>
        </section>

        {/* Network Routing */}
        <section
          className="rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: "var(--shadow-soft)" }}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold">Jaringan Home Server</h2>
            <button
              type="button"
              onClick={() => void probeBestEndpoint()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-bold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Cek Sekarang</span>
            </button>
          </div>

          <div className="mb-4 rounded-2xl bg-[var(--bg-elevated)] p-3 text-xs">
            <div>
              <span className="text-[var(--ink-muted)]">Jalur aktif: </span>
              <strong className="font-mono">{activeUrl}</strong>
              {latencyMs ? ` (${latencyMs} ms)` : ""}
            </div>
          </div>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-sm font-semibold">Alamat Lokal (Wi-Fi Rumah)</label>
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
                Alamat Internet (Di Luar Rumah)
              </label>
              <input
                type="text"
                value={draftRemote}
                onChange={(e) => setDraftRemote(e.target.value)}
                placeholder="https://vault.domainkamu.com"
                className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>

            <motion.button
              type="submit"
              whileTap={{ scale: 0.97 }}
              className="h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
            >
              Simpan Alamat Server
            </motion.button>
          </form>
        </section>
      </main>
    </div>
  );
}
