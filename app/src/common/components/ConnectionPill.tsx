import { Globe, Loader2, WifiOff, Zap } from "lucide-react";
import { useNetworkStore } from "@stores/index";
import { motion } from "motion/react";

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
      icon: <Zap className="h-3.5 w-3.5 fill-current" />,
      classes: "bg-[var(--lan-soft)] text-[var(--lan)] border-transparent",
    },
    remote: {
      label: "Internet",
      icon: <Globe className="h-3.5 w-3.5" />,
      classes: "bg-[var(--bg-subtle)] text-[var(--ink)] border-[var(--border)]",
    },
    probing: {
      label: "Cek...",
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />,
      classes: "bg-[var(--bg-subtle)] text-[var(--ink-muted)] border-[var(--border)]",
    },
    offline: {
      label: "Terputus",
      icon: <WifiOff className="h-3.5 w-3.5" />,
      classes: "bg-[var(--danger-soft)] text-[var(--danger)] border-transparent",
    },
  }[mode];

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      onClick={handleClick}
      title={latencyMs ? `Latensi ${latencyMs} ms • Ketuk untuk cek ulang` : "Ketuk untuk cek jaringan"}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${config.classes}`}
    >
      {config.icon}
      <span>{config.label}</span>
    </motion.button>
  );
}
