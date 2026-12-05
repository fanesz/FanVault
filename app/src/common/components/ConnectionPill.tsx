import { Globe, Loader2, WifiOff, Zap } from "lucide-react";
import { useNetworkStore } from "@stores/index";

interface ConnectionPillProps {
  onClick?: () => void;
}

export function ConnectionPill({ onClick }: ConnectionPillProps) {
  const mode = useNetworkStore((s) => s.mode);
  const latencyMs = useNetworkStore((s) => s.latencyMs);
  const probeBestEndpoint = useNetworkStore((s) => s.probeBestEndpoint);

  const handleClick = () => {
    void probeBestEndpoint();
    onClick?.();
  };

  const config = {
    local: {
      label: "Lokal",
      dotClass: "bg-[var(--lan)]",
      icon: <Zap className="h-3.5 w-3.5" strokeWidth={1.6} />,
      classes: "bg-[var(--lan-soft)] text-[var(--lan)] border-transparent",
    },
    remote: {
      label: "Internet",
      dotClass: "bg-[var(--accent)]",
      icon: <Globe className="h-3.5 w-3.5" strokeWidth={1.6} />,
      classes: "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border)]",
    },
    probing: {
      label: "Memeriksa",
      dotClass: "bg-[var(--ink-muted)]",
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.6} />,
      classes: "bg-[var(--bg-subtle)] text-[var(--ink-muted)] border-[var(--border)]",
    },
    offline: {
      label: "Terputus",
      dotClass: "bg-[var(--danger)]",
      icon: <WifiOff className="h-3.5 w-3.5" strokeWidth={1.6} />,
      classes: "bg-[var(--danger-soft)] text-[var(--danger)] border-transparent",
    },
  }[mode];

  return (
    <button
      type="button"
      onClick={handleClick}
      title={
        latencyMs
          ? `Latensi ${latencyMs} ms, ketuk untuk cek ulang`
          : "Ketuk untuk cek jaringan"
      }
      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium tabular-nums transition-colors active:scale-[0.97] ${config.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dotClass}`} />
      {config.icon}
      <span>{config.label}</span>
    </button>
  );
}
