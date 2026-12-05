import { create } from "zustand";

export type VaultClipboardMode = "copy" | "cut";

export interface VaultClipboardPayload {
  mode: VaultClipboardMode;
  fileIds: string[];
  folderIds: string[];
  label: string;
}

export interface VaultDragPayload {
  fileIds: string[];
  folderIds: string[];
  label: string;
  thumbUrl?: string | null;
  primaryKind?: "image" | "video" | "document" | "folder" | "other";
}

interface VaultClipboardState {
  clipboard: VaultClipboardPayload | null;
  dragging: VaultDragPayload | null;
  setClipboard: (payload: VaultClipboardPayload) => void;
  clearClipboard: () => void;
  setDragging: (payload: VaultDragPayload | null) => void;
  clearDragging: () => void;
}

/**
 * Purely in-memory clipboard & drag state scoped strictly inside FanVault.
 * Never reads or writes the device/OS clipboard (`navigator.clipboard`).
 */
export const useVaultClipboardStore = create<VaultClipboardState>((set) => ({
  clipboard: null,
  dragging: null,
  setClipboard: (clipboard) => set({ clipboard }),
  clearClipboard: () => set({ clipboard: null }),
  setDragging: (dragging) => set({ dragging }),
  clearDragging: () => set({ dragging: null }),
}));
