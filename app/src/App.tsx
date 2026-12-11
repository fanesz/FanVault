import type React from "react";
import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { SWRConfig } from "swr";
import { ConfirmDialog } from "@components/ConfirmDialog";
import { PwaInstallBanner } from "@components/PwaInstallPrompt";
import ToastSnackbar from "@components/ToastSnackbar";
import { usePwaInstallSync } from "@hooks/usePwaInstall";
import { useThemeSync } from "@hooks/useTheme";
import AdminPage from "@pages/Admin";
import DuplicatesPage from "@pages/Admin/DuplicatesPage";
import InsightsPage from "@pages/Admin/InsightsPage";
import TrashPage from "@pages/Admin/TrashPage";
import LoginPage from "@pages/Login";
import NotesPage from "@pages/Notes";
import SettingsPage from "@pages/Settings";
import SharePage from "@pages/Share";
import VaultPage from "@pages/Vault";
import {
  consumeMobileShares,
  isDefaultLoopbackUrl,
  swrConfig,
  useAuth,
  useNetworkStore,
} from "@stores/index";
import { MotionConfig } from "motion/react";

function ProtectedRoute({
  children,
  adminOnly = false,
}: {
  children: React.ReactNode;
  adminOnly?: boolean;
}) {
  const location = useLocation();
  const { isAuthenticated, isLoading, user } = useAuth();

  if (isLoading && !user) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--bg-canvas)] text-[var(--ink)]"
      >
        <img src="/fanvault.svg" alt="FanVault" className="h-14 w-14 rounded-2xl shadow-md" />
        <div className="inline-flex items-center gap-2.5 text-[13px] font-medium text-[var(--ink-muted)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={2} />
          <span>Memuat FanVault...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const target = `${location.pathname}${location.search}`;
    const loginPath =
      target && target !== "/" ? `/login?redirect=${encodeURIComponent(target)}` : "/login";
    return <Navigate to={loginPath} replace />;
  }

  if (adminOnly && user?.role !== "admin") {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function MobileShareWatcher() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated } = useAuth();

  useEffect(() => {
    let active = true;
    let unsubscribeNative: (() => void) | undefined;

    const checkAndOpenShare = async () => {
      const count = await consumeMobileShares();
      if (!active || count === 0) return;

      if (location.pathname !== "/share") {
        if (isAuthenticated) {
          navigate("/share", { replace: false });
        } else if (location.pathname !== "/login") {
          navigate("/login?redirect=%2Fshare", { replace: true });
        }
      }
    };

    void checkAndOpenShare();

    const onFocus = () => {
      void checkAndOpenShare();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkAndOpenShare();
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    if ("__TAURI_INTERNALS__" in window) {
      void import("@sosweetham/tauri-plugin-sharehub-api")
        .then((sharehub) =>
          sharehub.onShare(() => {
            void checkAndOpenShare();
          })
        )
        .then((unsub) => {
          if (active) {
            unsubscribeNative = unsub;
          } else {
            unsub();
          }
        })
        .catch(() => undefined);
    }

    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribeNative?.();
    };
  }, [isAuthenticated, location.pathname, navigate]);

  return null;
}

const VISIBILITY_RECHECK_THROTTLE_MS = 15 * 60 * 1000; // 15 minutes

function NetworkWatcher() {
  const probeBestEndpoint = useNetworkStore((s) => s.probeBestEndpoint);
  const discoverLanViaTauri = useNetworkStore((s) => s.discoverLanViaTauri);

  useEffect(() => {
    const bootNetwork = async () => {
      const mode = await probeBestEndpoint();
      // If connected via remote while localUrl is still default loopback, try upgrading to LAN once.
      if (mode === "remote" && isDefaultLoopbackUrl(useNetworkStore.getState().localUrl)) {
        void discoverLanViaTauri({ autoApply: true, retryUntilMs: 4500 });
      }
    };

    void bootNetwork();

    const recheckOnline = () => {
      const { isAutoDiscovering, mode } = useNetworkStore.getState();
      if (isAutoDiscovering) return;
      void probeBestEndpoint(fetch, { silent: mode !== "offline" });
    };

    const recheckOnVisible = () => {
      if (document.visibilityState !== "visible") return;
      const { isAutoDiscovering, lastCheckedAt, mode } = useNetworkStore.getState();
      if (isAutoDiscovering || mode === "probing") return;
      if (
        mode !== "offline" &&
        lastCheckedAt !== null &&
        Date.now() - lastCheckedAt < VISIBILITY_RECHECK_THROTTLE_MS
      ) {
        return;
      }
      void probeBestEndpoint(fetch, {
        silent: true,
        skipAutoDiscover: mode !== "offline",
      });
    };

    window.addEventListener("online", recheckOnline);
    document.addEventListener("visibilitychange", recheckOnVisible);

    return () => {
      window.removeEventListener("online", recheckOnline);
      document.removeEventListener("visibilitychange", recheckOnVisible);
    };
  }, [discoverLanViaTauri, probeBestEndpoint]);

  return null;
}

export default function App() {
  useThemeSync();
  usePwaInstallSync();

  return (
    <MotionConfig reducedMotion="user">
      <SWRConfig value={swrConfig}>
        <BrowserRouter>
          <NetworkWatcher />
          <MobileShareWatcher />
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/share"
              element={
                <ProtectedRoute>
                  <SharePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <VaultPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/folder/:folderId"
              element={
                <ProtectedRoute>
                  <VaultPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/notes"
              element={
                <ProtectedRoute>
                  <NotesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <ProtectedRoute adminOnly>
                  <AdminPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/duplicates"
              element={
                <ProtectedRoute adminOnly>
                  <DuplicatesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/insights"
              element={
                <ProtectedRoute adminOnly>
                  <InsightsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/trash"
              element={
                <ProtectedRoute adminOnly>
                  <TrashPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <ConfirmDialog />
          <PwaInstallBanner />
          <ToastSnackbar />
        </BrowserRouter>
      </SWRConfig>
    </MotionConfig>
  );
}
