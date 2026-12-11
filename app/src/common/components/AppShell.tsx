import type React from "react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BarChart3,
  CopyCheck,
  FolderSearch,
  Globe,
  HardDrive,
  Layers,
  Lock,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  StickyNote,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { ConnectionPill } from "@components/ConnectionPill";
import {
  resetStartupRedirect,
  useAuth,
  useStorageStats,
  type VaultScope,
} from "@stores/index";
import { formatBytes } from "@utils/format";
import { AnimatePresence, motion } from "motion/react";

const SIDEBAR_COLLAPSED_KEY = "fanvault.sidebarCollapsed";

function getInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

export type AppNavId =
  | "all"
  | "public"
  | "private"
  | "shared"
  | "others"
  | "notes"
  | "settings"
  | "admin"
  | "trash"
  | "duplicates"
  | "insights";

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
  const { data: stats } = useStorageStats();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileDrawerOpen(false);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileDrawerOpen]);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
        } catch {
          // Ignore storage write errors
        }
      }
      return next;
    });
  };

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
  const diskTotalBytes = stats?.diskTotalBytes ?? 0;
  const hasDiskInfo = diskTotalBytes > 0;
  const diskFreeBytes = stats?.diskFreeBytes ?? 0;
  const diskUsedBytes = stats?.diskUsedBytes ?? totalUsed;
  const appBytes = hasDiskInfo ? Math.min(diskUsedBytes, totalUsed) : totalUsed;
  const otherDiskBytes = hasDiskInfo ? Math.max(0, diskUsedBytes - appBytes) : 0;
  const rawAppPct = hasDiskInfo ? (appBytes / diskTotalBytes) * 100 : 0;
  const rawOtherPct = hasDiskInfo ? (otherDiskBytes / diskTotalBytes) * 100 : 0;
  const appBarPct = hasDiskInfo
    ? appBytes > 0
      ? Math.min(100, Math.max(2, rawAppPct))
      : 0
    : Math.min(100, Math.max(8, (stats?.totalFiles ?? 0) > 0 ? 35 : 4));
  const otherBarPct = hasDiskInfo
    ? otherDiskBytes > 0
      ? Math.min(100 - appBarPct, Math.max(1, rawOtherPct))
      : 0
    : 0;
  const storageTooltip = stats
    ? hasDiskInfo
      ? `FanVault: ${formatBytes(totalUsed)} • Lainnya: ${formatBytes(otherDiskBytes)} • Tersisa ${formatBytes(diskFreeBytes)} dari ${formatBytes(diskTotalBytes)}`
      : `Penyimpanan FanVault: ${formatBytes(totalUsed)} (${stats.totalFiles} file • ${stats.totalFolders} folder)`
    : "Penyimpanan";

  const renderExpandedStorageCard = (onAfterNavigate?: () => void) =>
    stats ? (
      <button
        type="button"
        onClick={() => {
          onAfterNavigate?.();
          navigate("/settings");
        }}
        title={storageTooltip}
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
          {otherBarPct > 0 && (
            <div
              data-storage-segment="other"
              className="h-full bg-zinc-400/75 transition-[width] duration-300 dark:bg-zinc-500/75"
              style={{ width: `${otherBarPct}%` }}
            />
          )}
          {appBarPct > 0 && (
            <div
              data-storage-segment="fanvault"
              className="h-full bg-[var(--accent)] transition-[width] duration-300"
              style={{ width: `${appBarPct}%` }}
            />
          )}
        </div>
        {hasDiskInfo ? (
          <div className="mt-1.5 truncate text-[11px] tabular-nums text-[var(--ink-muted)]">
            Tersisa {formatBytes(diskFreeBytes)} dari {formatBytes(diskTotalBytes)}
          </div>
        ) : (
          <div className="mt-1.5 truncate text-[11px] tabular-nums text-[var(--ink-muted)]">
            {stats.totalFiles} file • {stats.totalFolders} folder
          </div>
        )}
      </button>
    ) : null;

  return (
    <div className="flex min-h-dvh w-full text-[var(--ink)]">
      {/* Desktop Frosted Glass Sidebar */}
      <aside
        className={`glass-sidebar sticky top-0 hidden h-screen shrink-0 flex-col justify-between py-4 transition-[width] duration-200 ease-out lg:flex ${
          sidebarCollapsed ? "w-[76px] px-2.5" : "w-64 px-3.5"
        }`}
      >
        <div
          className={`overflow-y-auto ${
            sidebarCollapsed ? "space-y-4" : "space-y-6 pr-0.5"
          }`}
        >
          {/* Brand & Collapse Toggle */}
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => handleLibraryClick("all")}
                title="FanVault"
                aria-label="FanVault"
                className="flex h-10 w-10 items-center justify-center rounded-xl transition-opacity hover:opacity-85"
              >
                <img src="/fanvault.svg" alt="FanVault" className="h-8 w-8 rounded-lg shadow-xs" />
              </button>
              <button
                type="button"
                onClick={toggleSidebar}
                title="Perluas sidebar"
                aria-label="Perluas sidebar"
                aria-expanded={false}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
              >
                <PanelLeftOpen className="h-4 w-4" strokeWidth={1.7} />
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 px-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleLibraryClick("all")}
                  className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-85"
                >
                  <img
                    src="/fanvault.svg"
                    alt="FanVault"
                    className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
                  />
                  <span className="truncate text-base font-semibold tracking-tight text-[var(--ink)]">
                    FanVault
                  </span>
                </button>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  title="Ciutkan sidebar"
                  aria-label="Ciutkan sidebar"
                  aria-expanded={true}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                >
                  <PanelLeftClose className="h-4 w-4" strokeWidth={1.7} />
                </button>
              </div>
              <div>
                <ConnectionPill />
              </div>
            </div>
          )}

          {/* Perpustakaan */}
          <div>
            {!sidebarCollapsed && (
              <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                Perpustakaan
              </div>
            )}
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
                    title={item.label}
                    aria-label={item.label}
                    className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                      sidebarCollapsed
                        ? "mx-auto h-10 w-10 justify-center"
                        : "h-9 w-full gap-2.5 px-2.5"
                    } ${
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
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
              {user?.role === "admin" && (
                <button
                  type="button"
                  onClick={() => handleLibraryClick("others")}
                  title="Pengguna lain"
                  aria-label="Pengguna lain"
                  className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? "mx-auto h-10 w-10 justify-center"
                      : "h-9 w-full gap-2.5 px-2.5"
                  } ${
                    activeNav === "others"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <FolderSearch className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  {!sidebarCollapsed && <span className="truncate">Pengguna lain</span>}
                </button>
              )}
            </nav>
          </div>

          {/* Aplikasi Section (outside Perpustakaan, extensible for future family apps) */}
          <div>
            {sidebarCollapsed ? (
              <div className="mx-auto mb-2.5 h-px w-7 bg-[var(--border)]" />
            ) : (
              <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                Aplikasi
              </div>
            )}
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => navigate("/notes")}
                title="Catatan"
                aria-label="Catatan"
                className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                  sidebarCollapsed
                    ? "mx-auto h-10 w-10 justify-center"
                    : "h-9 w-full gap-2.5 px-2.5"
                } ${
                  activeNav === "notes"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                }`}
              >
                <StickyNote className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                {!sidebarCollapsed && <span className="truncate">Catatan</span>}
              </button>
            </nav>
          </div>

          {/* Admin Section */}
          {user?.role === "admin" && (
            <div>
              {sidebarCollapsed ? (
                <div className="mx-auto mb-2.5 h-px w-7 bg-[var(--border)]" />
              ) : (
                <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                  Admin
                </div>
              )}
              <nav className="space-y-1">
                <button
                  type="button"
                  onClick={() => navigate("/admin")}
                  title="Kelola pengguna"
                  aria-label="Kelola pengguna"
                  className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? "mx-auto h-10 w-10 justify-center"
                      : "h-9 w-full gap-2.5 px-2.5"
                  } ${
                    activeNav === "admin"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Shield className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  {!sidebarCollapsed && <span className="truncate">Kelola pengguna</span>}
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/duplicates")}
                  title="File duplikat"
                  aria-label="File duplikat"
                  className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? "mx-auto h-10 w-10 justify-center"
                      : "h-9 w-full gap-2.5 px-2.5"
                  } ${
                    activeNav === "duplicates"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <CopyCheck className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  {!sidebarCollapsed && <span className="truncate">File duplikat</span>}
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/insights")}
                  title="Analisis file"
                  aria-label="Analisis file"
                  className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? "mx-auto h-10 w-10 justify-center"
                      : "h-9 w-full gap-2.5 px-2.5"
                  } ${
                    activeNav === "insights"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <BarChart3 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  {!sidebarCollapsed && <span className="truncate">Analisis file</span>}
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/trash")}
                  title="Kotak sampah"
                  aria-label="Kotak sampah"
                  className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? "mx-auto h-10 w-10 justify-center"
                      : "h-9 w-full gap-2.5 px-2.5"
                  } ${
                    activeNav === "trash"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  {!sidebarCollapsed && <span className="truncate">Kotak sampah</span>}
                </button>
              </nav>
            </div>
          )}

          {/* Sistem */}
          <div>
            {sidebarCollapsed ? (
              <div className="mx-auto mb-2.5 h-px w-7 bg-[var(--border)]" />
            ) : (
              <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                Sistem
              </div>
            )}
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => navigate("/settings")}
                title="Pengaturan"
                aria-label="Pengaturan"
                className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                  sidebarCollapsed
                    ? "mx-auto h-10 w-10 justify-center"
                    : "h-9 w-full gap-2.5 px-2.5"
                } ${
                  activeNav === "settings"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                }`}
              >
                <Settings className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                {!sidebarCollapsed && <span className="truncate">Pengaturan</span>}
              </button>
            </nav>
          </div>
        </div>

        {/* Sidebar Footer: Storage + User */}
        {sidebarCollapsed ? (
          <div className="flex flex-col items-center gap-2.5 pt-3">
            {stats && (
              <button
                type="button"
                onClick={() => navigate("/settings")}
                title={storageTooltip}
                aria-label={storageTooltip}
                className="glass-card flex h-10 w-10 flex-col items-center justify-center gap-1 rounded-xl transition-colors hover:border-[var(--border-strong)]"
              >
                <HardDrive className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.7} />
                <span className="flex h-1 w-6 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  {otherBarPct > 0 && (
                    <span
                      data-storage-segment="other"
                      className="block h-full bg-zinc-400/75 dark:bg-zinc-500/75"
                      style={{ width: `${otherBarPct}%` }}
                    />
                  )}
                  {appBarPct > 0 && (
                    <span
                      data-storage-segment="fanvault"
                      className="block h-full bg-[var(--accent)]"
                      style={{ width: `${appBarPct}%` }}
                    />
                  )}
                </span>
              </button>
            )}

            <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)] p-1.5">
              <div
                title={user ? `${user.displayName} (@${user.username})` : "Akun"}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]"
              >
                {(user?.displayName?.[0] || "U").toUpperCase()}
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Keluar"
                aria-label="Keluar"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-3">
            {renderExpandedStorageCard()}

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
        )}
      </aside>

      {/* Mobile Slide-Over Frosted-Glass Drawer */}
      <AnimatePresence>
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-[70] lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => setMobileDrawerOpen(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
            />

            <motion.aside
              id="mobile-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Menu navigasi"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 36, mass: 0.9 }}
              className="glass-sidebar relative flex h-full w-[min(18rem,84vw)] max-w-xs flex-col justify-between px-3.5 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="space-y-5 overflow-y-auto pr-0.5">
                {/* Brand + Close + ConnectionPill */}
                <div className="space-y-2.5 px-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        handleLibraryClick("all");
                      }}
                      className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-85"
                    >
                      <img
                        src="/fanvault.svg"
                        alt="FanVault"
                        className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
                      />
                      <span className="truncate text-base font-semibold tracking-tight text-[var(--ink)]">
                    FanVault
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileDrawerOpen(false)}
                      title="Tutup menu"
                      aria-label="Tutup menu"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                    >
                      <X className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                  <div>
                    <ConnectionPill />
                  </div>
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
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setMobileDrawerOpen(false);
                            handleLibraryClick(item.id);
                          }}
                          className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                    {user?.role === "admin" && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileDrawerOpen(false);
                          handleLibraryClick("others");
                        }}
                        className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                          activeNav === "others"
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <FolderSearch className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                        <span className="truncate">Pengguna lain</span>
                      </button>
                    )}
                  </nav>
                </div>

                {/* Aplikasi */}
                <div>
                  <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                    Aplikasi
                  </div>
                  <nav className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        navigate("/notes");
                      }}
                      className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                        activeNav === "notes"
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <StickyNote className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                      <span className="truncate">Catatan</span>
                    </button>
                  </nav>
                </div>

                {/* Admin */}
                {user?.role === "admin" && (
                  <div>
                    <div className="mb-1.5 px-2.5 text-xs font-medium text-[var(--ink-muted)]">
                  Admin
                    </div>
                    <nav className="space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMobileDrawerOpen(false);
                          navigate("/admin");
                        }}
                        className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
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
                        onClick={() => {
                          setMobileDrawerOpen(false);
                          navigate("/admin/duplicates");
                        }}
                        className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                          activeNav === "duplicates"
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <CopyCheck className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                        <span className="truncate">File duplikat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileDrawerOpen(false);
                          navigate("/admin/insights");
                        }}
                        className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                          activeNav === "insights"
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <BarChart3 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                        <span className="truncate">Analisis file</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileDrawerOpen(false);
                          navigate("/admin/trash");
                        }}
                        className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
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
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        navigate("/settings");
                      }}
                      className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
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

              {/* Drawer Footer: Storage 2-bar + Account Card + Logout */}
              <div className="space-y-3 pt-3">
                {renderExpandedStorageCard(() => setMobileDrawerOpen(false))}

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
                    onClick={() => {
                      setMobileDrawerOpen(false);
                      void handleLogout();
                    }}
                    title="Keluar"
                    aria-label="Keluar"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={1.6} />
                  </button>
                </div>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <header className="glass-bar sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
          <div className="flex items-center">
            <div className="-mr-2 shrink-0 pl-3 sm:pl-4 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Buka menu navigasi"
                aria-expanded={mobileDrawerOpen}
                aria-controls="mobile-nav-drawer"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
              >
                <Menu className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            <div className="min-w-0 flex-1">{headerContent}</div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-6 pt-4 sm:px-6 lg:pb-24">
          {children}
        </main>

        {/* Mobile / Tablet Floating Bottom Tab Bar (sticky prevents Firefox Android dynamic-toolbar fixed gap) */}
        {!hideMobileTabBar && (
          <div className="pointer-events-none sticky bottom-0 z-30 mt-auto px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 lg:hidden">
            <nav aria-label="Navigasi utama" className="pointer-events-auto mx-auto w-full max-w-md">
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
          </div>
        )}
      </div>
    </div>
  );
}
