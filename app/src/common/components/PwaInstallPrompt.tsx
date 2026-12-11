import { useEffect, useState } from "react";
import { Download, MoreVertical, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import { ModalSheet } from "@components/ModalSheet";
import { usePwaInstallStore, type PwaPlatform } from "@hooks/usePwaInstall";
import { AnimatePresence, motion } from "motion/react";

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface PwaInstallGuideModalProps {
  open: boolean;
  platform: PwaPlatform;
  onClose: () => void;
}

export function PwaInstallGuideModal({
  open,
  platform,
  onClose,
}: PwaInstallGuideModalProps) {
  const isIos = platform === "ios";
  const isFirefoxAndroid =
    !isIos &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent || "") &&
    /Firefox/i.test(navigator.userAgent || "");

  return (
    <ModalSheet
      open={open}
      title={isIos ? "Pasang di iPhone / iPad" : "Pasang ke Layar Utama"}
      onClose={onClose}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
          <img
            src="/icon-192.png"
            alt="FanVault"
            className="h-12 w-12 shrink-0 rounded-xl shadow-xs"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[var(--ink)]">FanVault</p>
            <p className="text-xs text-[var(--ink-muted)]">
              Buka layar penuh seperti aplikasi asli tanpa bar browser.
            </p>
          </div>
        </div>

        {isIos ? (
          <ol className="space-y-2.5 text-sm text-[var(--ink)]">
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                1
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Buka halaman ini di <strong className="text-[var(--ink)]">Safari</strong>, lalu ketuk
                ikon{" "}
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-semibold text-[var(--ink)]">
                  <Share className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                  Bagikan
                </span>{" "}
                di bilah bawah.
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                2
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Gulir ke bawah lalu pilih{" "}
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-semibold text-[var(--ink)]">
                  <PlusSquare className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                  Tambah ke Layar Utama
                </span>
                .
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                3
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Ketuk <strong className="text-[var(--ink)]">Tambah</strong> di pojok kanan atas.
                Ikon FanVault akan langsung muncul di layar utama HP Anda.
              </div>
            </li>
          </ol>
        ) : isFirefoxAndroid ? (
          <ol className="space-y-2.5 text-sm text-[var(--ink)]">
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                1
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Ketuk menu{" "}
                <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-semibold text-[var(--ink)]">
                  <MoreVertical className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                  Titik tiga
                </span>{" "}
                di bilah alamat Firefox, lalu pilih <strong className="text-[var(--ink)]">Instal</strong>{" "}
                atau <strong className="text-[var(--ink)]">Tambahkan ke layar beranda</strong>.
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                2
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Khusus HP <strong className="text-[var(--ink)]">Xiaomi / MIUI / HyperOS</strong>: jika
                ikon tidak muncul di beranda, buka{" "}
                <strong className="text-[var(--ink)]">
                  Info Aplikasi Firefox → Izin lainnya → Pintasan layar utama
                </strong>{" "}
                lalu pilih <strong className="text-[var(--ink)]">Selalu izinkan</strong>.
              </div>
            </li>
          </ol>
        ) : (
          <ol className="space-y-2.5 text-sm text-[var(--ink)]">
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                1
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Ketuk menu{" "}
                <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-semibold text-[var(--ink)]">
                  <MoreVertical className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                  Titik tiga
                </span>{" "}
                di pojok kanan atas browser (Chrome / Edge).
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                2
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Pilih <strong className="text-[var(--ink)]">Instal aplikasi</strong> atau{" "}
                <strong className="text-[var(--ink)]">Tambahkan ke layar utama</strong>.
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                3
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Konfirmasi dengan ketuk <strong className="text-[var(--ink)]">Instal</strong> agar
                FanVault terpasang seperti aplikasi biasa.
              </div>
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className="h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.99]"
        >
          Mengerti
        </button>
      </div>
    </ModalSheet>
  );
}

export function PwaInstallBanner() {
  const isTauri = usePwaInstallStore((s) => s.isTauri);
  const platform = usePwaInstallStore((s) => s.platform);
  const isStandalone = usePwaInstallStore((s) => s.isStandalone);
  const isInstalled = usePwaInstallStore((s) => s.isInstalled);
  const dismissed = usePwaInstallStore((s) => s.dismissed);
  const deferredPrompt = usePwaInstallStore((s) => s.deferredPrompt);
  const dismissPermanently = usePwaInstallStore((s) => s.dismissPermanently);
  const promptInstall = usePwaInstallStore((s) => s.promptInstall);

  const [readyToShow, setReadyToShow] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const eligible =
    !isTauri &&
    !isStandalone &&
    !isInstalled &&
    !dismissed &&
    (Boolean(deferredPrompt) || platform === "ios" || platform === "android");

  useEffect(() => {
    if (!eligible) {
      setReadyToShow(false);
      return;
    }
    const timer = window.setTimeout(() => setReadyToShow(true), 1200);
    return () => window.clearTimeout(timer);
  }, [eligible]);

  const handleInstallClick = async () => {
    const result = await promptInstall();
    if (result === "accepted") {
      dismissPermanently();
      toast.success("FanVault berhasil dipasang ke layar utama");
    } else if (result === "dismissed") {
      dismissPermanently();
    } else {
      dismissPermanently();
      setGuideOpen(true);
    }
  };

  const handleReject = () => {
    dismissPermanently();
  };

  return (
    <>
      <AnimatePresence>
        {eligible && readyToShow && (
          <motion.aside
            role="dialog"
            aria-label="Pasang aplikasi FanVault"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.22, ease: IOS_EASE }}
            className="glass-dock fixed inset-x-3 bottom-24 z-[65] mx-auto max-w-sm rounded-2xl p-4 sm:inset-x-auto sm:right-5 lg:bottom-5"
          >
            <div className="flex items-start gap-3">
              <img
                src="/icon-192.png"
                alt="FanVault"
                className="h-11 w-11 shrink-0 rounded-xl shadow-xs"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--ink)]">
                    Pasang Aplikasi FanVault
                  </p>
                  <button
                    type="button"
                    onClick={handleReject}
                    aria-label="Tutup notifikasi pemasangan"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                  {platform === "ios"
                    ? "Tambahkan ke Layar Utama iPhone agar bisa dibuka cepat layar penuh."
                    : "Pasang ke layar utama HP untuk akses lebih cepat seperti aplikasi asli."}
                </p>
              </div>
            </div>

            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleReject}
                className="h-9 rounded-xl bg-[var(--bg-subtle)] px-3.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--border)] hover:text-[var(--ink)]"
              >
                Lain kali
              </button>
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.98]"
              >
                {deferredPrompt ? (
                  <>
                    <Download className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>Pasang</span>
                  </>
                ) : (
                  <>
                    <Smartphone className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>Lihat cara</span>
                  </>
                )}
              </button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <PwaInstallGuideModal
        open={guideOpen}
        platform={platform}
        onClose={() => setGuideOpen(false)}
      />
    </>
  );
}
