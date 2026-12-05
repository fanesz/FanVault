import type React from "react";
import { useNavigate } from "react-router-dom";
import {
  Globe,
  HardDrive,
  Layers,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Shield,
  Sun,
  Trash2,
  Users,
} from "lucide-react";
import { ConnectionPill } from "@components/ConnectionPill";
import { useThemeStore } from "@hooks/useTheme";
import {
  resetStartupRedirect,
  useAuth,
  useStorageStats,
  type VaultScope,
} from "@stores/index";
import { formatBytes } from "@utils/format";

export type AppNavId =
  | "all"
  | "public"
  | "private"
  | "shared"
  | "settings"
  | "admin"
  | "trash";

interface AppShellProps {
  activeNav: AppNavId;
  onSelectScope?: (scope: VaultScope) => void;
  activeDropScope?: "public" | "private" | null;
  isDraggingInternal?: boolean;
  hideMobileTabBar?: boolean;
  headerContent: React.ReactNode;
  children: React.ReactNode;
}

const LIBRARY_ITEMS: Array<{
  id: VaultScope;
  label: string;
  icon: typeof Layers;
}> = [
  { id: "all", label: "Semua", icon: Layers },
  { id: "public", label: "Publik", icon: Globe },
  { id: "private", label: "Pribadi", icon: Lock },
  { id: "shared", label: "Dibagikan", icon: Users },
];

export function AppShell({
  activeNav,
  onSelectScope,
  activeDropScope = null,
  isDraggingInternal = false,
  hideMobileTabBar = false,
  headerContent,
  children,
}: AppShellProps) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const preference = useThemeStore((s) => s.preference);
  const setTheme = useThemeStore((s) => s.setTheme);
  const { data: stats } = useStorageStats();

  const handleLibraryClick = (scope: VaultScope) => {
    if (onSelectScope) {
      onSelectScope(scope);
    } else {
      navigate(scope === "all" ? "/" : `/?scope=${scope}`);
    }
  };

  const handleLogout = async () => {
    resetStartupRedirect();
    await logout();
    navigate("/login", { replace: true });
  };

  const totalUsed = (stats?.totalBytes ?? 0) + (stats?.trashBytes ?? 0);

  return (
    <div className="flex min-h-screen w-full text-[var(--ink)]">
      {/* Desktop Frosted Glass Sidebar */}
      <aside className="glass-sidebar sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between px-3.5 py-4 lg:flex">
        <div className="space-y-6 overflow-y-auto pr-0.5">
          {/* Brand */}
          <div className="flex items-center justify-between gap-2 px-2">
            <button
              type="button"
              onClick={() => handleLibraryClick("all")}
              className="flex items-center gap-2.5 text-left transition-opacity hover:opacity-85"
            >
              <img src="/fanvault.svg" alt="FanVault" className="h-8 w-8 rounded-lg shadow-xs" />
              <span className="text-base font-semibold tracking-tight text-[var(--ink)]">
                FanVault
              </span>
            </button>
            <ConnectionPill />
          </div>

          {/* Perpustakaan */}
          <div>
            <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
              Perpustakaan
            </div>
            <nav className="space-y-1">
              {LIBRARY_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                const canDropScope = item.id === "public" || item.id === "private";
                const isDropHover = activeDropScope === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-drop-scope={canDropScope ? item.id : undefined}
                    onClick={() => handleLibraryClick(item.id)}
                    className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                      isDropHover
                        ? "bg-[var(--accent)] text-white shadow-xs ring-2 ring-[var(--accent)]/40"
                        : isDraggingInternal && canDropScope
                          ? "border border-dashed border-[var(--accent)]/55 text-[var(--ink)]"
                          : active
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Admin Section */}
          {user?.role === "admin" && (
            <div>
              <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                Admin
              </div>
              <nav className="space-y-1">
                <button
                  type="button"
                  onClick={() => navigate("/admin")}
                  className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                    activeNav === "admin"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Shield className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span className="truncate">Kelola pengguna</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/trash")}
                  className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                    activeNav === "trash"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span className="truncate">Kotak sampah</span>
                </button>
              </nav>
            </div>
          )}

          {/* Sistem */}
          <div>
            <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
              Sistem
            </div>
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => navigate("/settings")}
                className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                  activeNav === "settings"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                }`}
              >
                <Settings className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                <span className="truncate">Pengaturan</span>
              </button>
            </nav>
          </div>
        </div>

        {/* Sidebar Footer: Storage + Theme + User */}
        <div className="space-y-3 pt-3">
          {stats && (
            <button
              type="button"
              onClick={() => navigate("/settings")}
              className="glass-card w-full rounded-2xl p-3 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.6} />
                  <span>Penyimpanan</span>
                </span>
                <span className="font-semibold tabular-nums text-[var(--ink)]">
                  {formatBytes(totalUsed)}
                </span>
              </div>
              <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)]"
                  style={{
                    width: `${Math.min(100, Math.max(8, stats.totalFiles > 0 ? 35 : 4))}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 text-[11px] tabular-nums text-[var(--ink-muted)]">
                {stats.totalFiles} file • {stats.totalFolders} folder
              </div>
            </button>
          )}

          {/* 3-way compact Theme Switcher */}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "light", label: "Terang", icon: Sun },
                { id: "dark", label: "Gelap", icon: Moon },
                { id: "system", label: "Sistem", icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = preference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTheme(opt.id)}
                  title={opt.label}
                  aria-label={`Tema ${opt.label}`}
                  className={`flex h-7 items-center justify-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Account Card */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]">
                {(user?.displayName?.[0] || "U").toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--ink)]">
                  {user?.displayName}
                </div>
                <div className="truncate text-[11px] text-[var(--ink-muted)]">
                  @{user?.username}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Keluar"
              aria-label="Keluar"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar sticky top-0 z-30">{headerContent}</header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-32 pt-4 sm:px-6 lg:pb-24">
          {children}
        </main>
      </div>

      {/* Mobile / Tablet Floating iOS Bottom Tab Bar */}
      {!hideMobileTabBar && (
        <nav
          aria-label="Navigasi utama"
          className="fixed inset-x-0 bottom-3 z-30 mx-auto w-[calc(100%-1.5rem)] max-w-md pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <div className="glass-dock grid grid-cols-4 gap-1 rounded-2xl p-1.5">
            {LIBRARY_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              const canDropScope = item.id === "public" || item.id === "private";
              const isDropHover = activeDropScope === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-drop-scope={canDropScope ? item.id : undefined}
                  onClick={() => handleLibraryClick(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
                    isDropHover
                      ? "bg-[var(--accent)] text-white shadow-xs ring-2 ring-[var(--accent)]/40"
                      : isDraggingInternal && canDropScope
                        ? "border border-dashed border-[var(--accent)]/55 text-[var(--ink)]"
                        : active
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.7} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
