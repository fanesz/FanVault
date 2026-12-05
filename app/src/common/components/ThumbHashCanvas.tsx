import { useMemo } from "react";
import { thumbHashToDataURL } from "thumbhash";

interface ThumbHashCanvasProps {
  hash: string | null | undefined;
  className?: string;
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function ThumbHashCanvas({ hash, className }: ThumbHashCanvasProps) {
  const dataUrl = useMemo(() => {
    if (!hash) return null;
    const bytes = base64ToBytes(hash);
    if (!bytes || bytes.length === 0) return null;
    try {
      return thumbHashToDataURL(bytes);
    } catch {
      return null;
    }
  }, [hash]);

  if (!dataUrl) {
    return <div className={`bg-[var(--bg-subtle)] ${className ?? ""}`} aria-hidden="true" />;
  }

  return (
    <img
      src={dataUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`pointer-events-none select-none object-cover ${className ?? ""}`}
    />
  );
}
