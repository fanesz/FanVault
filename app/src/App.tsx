import type React from "react";
import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { SWRConfig } from "swr";
import ToastSnackbar from "@components/ToastSnackbar";
import { useThemeSync } from "@hooks/useTheme";
import AdminPage from "@pages/Admin";
import LoginPage from "@pages/Login";
import SettingsPage from "@pages/Settings";
import VaultPage from "@pages/Vault";
import { swrConfig, useAuth, useNetworkStore } from "@stores/index";
import { MotionConfig } from "motion/react";

function ProtectedRoute({
  children,
  adminOnly = false,
}: {
  children: React.ReactNode;
  adminOnly?: boolean;
}) {
  const { isAuthenticated, isLoading, user } = useAuth();

  if (isLoading && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm font-semibold text-[var(--ink-muted)]">
        Memuat...
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (adminOnly && user?.role !== "admin") {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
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
          <Routes>
            <Route path="/login" element={<LoginPage />} />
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
              path="/settings"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <ToastSnackbar />
        </BrowserRouter>
      </SWRConfig>
    </MotionConfig>
  );
}
