import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  buildMediaUrl,
  getAccessToken,
  getApiErrorMessage,
  useNetworkStore,
  vaultService,
  type FileItem,
} from "@stores/index";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface NativeProgressEvent {
  completed: number;
  total: number;
  failed: number;
  current_name: string;
}

interface NativeDownloadSummary {
  destination_dir: string;
  completed: number;
  failed: number;
}

function triggerBrowserBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function useBulkDownload() {
  const [isDownloading, setIsDownloading] = useState(false);

  const downloadFiles = useCallback(async (files: FileItem[], folderName?: string | null) => {
    if (files.length === 0) return;
    setIsDownloading(true);

    const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    const baseUrl = useNetworkStore.getState().getActiveUrl();
    const token = getAccessToken() || "";

    if (isTauri) {
      const toastId = toast.loading(`Mengunduh ${files.length} file HD...`);
      let unlisten: (() => void) | null = null;
      try {
        unlisten = await listen<NativeProgressEvent>("download-progress", (evt) => {
          const p = evt.payload;
          toast.loading(`Mengunduh ${p.completed}/${p.total} file HD...`, { id: toastId });
        });

        const items = files.map((f) => ({
          name: f.name,
          url: `${baseUrl}/v1/files/${f.id}/download`,
        }));

        const summary = await invoke<NativeDownloadSummary>("download_files_native", {
          items,
          subfolder: folderName || null,
          accessToken: token,
        });

        if (summary.failed > 0) {
          toast.warning(
            `${summary.completed} file tersimpan di Downloads/FanVault (${summary.failed} gagal)`,
            { id: toastId }
          );
        } else {
          toast.success(`${summary.completed} file tersimpan di Downloads/FanVault`, {
            id: toastId,
          });
        }
      } catch (err) {
        toast.error(getApiErrorMessage(err, "Gagal mengunduh file"), { id: toastId });
      } finally {
        unlisten?.();
        setIsDownloading(false);
      }
      return;
    }

    // Web / PWA path
    try {
      if (files.length === 1) {
        const single = files[0];
        const a = document.createElement("a");
        a.href = buildMediaUrl(single.id, "download");
        a.download = single.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast.success(`Mengunduh ${single.name}`);
      } else {
        const toastId = toast.loading(`Menyiapkan ${files.length} file...`);
        const archiveName = folderName ? `FanVault-${folderName}` : "FanVault-Foto";
        const blob = await vaultService.downloadBulkZipBlob(
          files.map((f) => f.id),
          archiveName
        );
        triggerBrowserBlobDownload(blob, `${archiveName}.zip`);
        toast.success(`${files.length} file siap diunduh`, { id: toastId });
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal mengunduh file"));
    } finally {
      setIsDownloading(false);
    }
  }, []);

  return { downloadFiles, isDownloading };
}
