import type React from "react";
import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { SWRConfig } from "swr";
import { ConfirmDialog } from "@components/ConfirmDialog";
import ToastSnackbar from "@components/ToastSnackbar";
import { useThemeSync } from "@hooks/useTheme";
import AdminPage from "@pages/Admin";
import TrashPage from "@pages/Admin/TrashPage";
import LoginPage from "@pages/Login";
import SettingsPage from "@pages/Settings";
import SharePage from "@pages/Share";
import VaultPage from "@pages/Vault";
import {
  consumeMobileShares,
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
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm font-medium text-[var(--ink-muted)]">
        Memuat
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

function NetworkWatcher() {
  const probeBestEndpoint = useNetworkStore((s) => s.probeBestEndpoint);
  const discoverLanViaTauri = useNetworkStore((s) => s.discoverLanViaTauri);

  useEffect(() => {
    void discoverLanViaTauri().then(() => probeBestEndpoint());

    const recheck = () => {
      void probeBestEndpoint();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        recheck();
      }
    };

    window.addEventListener("online", recheck);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("online", recheck);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [discoverLanViaTauri, probeBestEndpoint]);

  return null;
}

export default function App() {
  useThemeSync();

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
              path="/admin"
              element={
                <ProtectedRoute adminOnly>
                  <AdminPage />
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
          <ToastSnackbar />
        </BrowserRouter>
      </SWRConfig>
    </MotionConfig>
  );
}
