import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Music,
  Search,
  WrapText,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { apiClient, buildMediaUrl, type FileItem } from "@stores/index";
import { ensureFreshAccessToken } from "@stores/shared/client";
import { formatBytes } from "@utils/format";

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "xml",
  "yaml",
  "yml",
  "log",
  "ini",
  "toml",
  "env",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "py",
  "rs",
  "go",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "html",
  "htm",
  "css",
  "scss",
  "sql",
  "sh",
  "bash",
  "ps1",
  "bat",
]);

const SPREADSHEET_EXTENSIONS = new Set(["xlsx", "xls", "csv", "tsv", "ods"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "wav", "ogg", "flac", "aac", "opus"]);

const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_SPREADSHEET_PREVIEW_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_PDF_PREVIEW_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_DOCX_PREVIEW_BYTES = 20 * 1024 * 1024; // 20 MB

type PreviewKind = "pdf" | "spreadsheet" | "text" | "docx" | "audio" | "unsupported";

function getExt(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).trim().toLowerCase();
}

function detectDocumentPreviewKind(file: FileItem): PreviewKind {
  const ext = getExt(file.name);
  const mime = (file.mimeType || "").toLowerCase();

  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (
    SPREADSHEET_EXTENSIONS.has(ext) ||
    mime.includes("spreadsheet") ||
    mime.includes("ms-excel") ||
    mime === "text/csv"
  ) {
    return "spreadsheet";
  }
  if (
    ext === "docx" ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith("audio/")) {
    return "audio";
  }
  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml"
  ) {
    return "text";
  }
  return "unsupported";
}

async function fetchFileArrayBuffer(fileId: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await apiClient.get<ArrayBuffer>(`/v1/files/${fileId}/download`, {
    params: { inline: 1 },
    responseType: "arraybuffer",
    headers: { Accept: "*/*" },
    signal,
  });
  return res.data;
}

function sanitizeDocxHtml(raw: string): string {
  if (typeof DOMParser === "undefined") return raw;
  const doc = new DOMParser().parseFromString(raw, "text/html");
  doc.querySelectorAll("script, iframe, object, embed, link, style").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || (name === "href" && attr.value.trim().toLowerCase().startsWith("javascript:"))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

function FallbackCard({
  file,
  message,
  onDownload,
}: {
  file: FileItem;
  message?: string;
  onDownload: (file: FileItem) => void;
}) {
  return (
    <div
      data-lightbox-media="true"
      className="flex max-w-sm flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/10 p-8 text-center text-white backdrop-blur-xl"
    >
      <FileText className="h-12 w-12 text-[var(--accent)]" strokeWidth={1.5} />
      <div>
        <p className="break-all text-base font-semibold">{file.name}</p>
        <p className="mt-1 text-sm tabular-nums text-white/70">{formatBytes(file.sizeBytes)}</p>
        {message && <p className="mt-2 text-xs text-white/60">{message}</p>}
      </div>
      <button
        type="button"
        onClick={() => onDownload(file)}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
      >
        <Download className="h-4 w-4" />
        <span>Unduh file</span>
      </button>
    </div>
  );
}

interface PdfRenderTaskHandle {
  promise: Promise<void>;
  cancel: () => void;
}

interface PdfPageHandle {
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  render: (opts: {
    canvasContext: CanvasRenderingContext2D;
    canvas: HTMLCanvasElement;
    viewport: { width: number; height: number };
    transform?: number[];
  }) => PdfRenderTaskHandle;
}

interface PdfDocHandle {
  numPages: number;
  getPage: (n: number) => Promise<PdfPageHandle>;
  destroy: () => Promise<void>;
}

function PdfViewer({
  file,
  previewTheme,
  onDownload,
}: {
  file: FileItem;
  previewTheme: "dark" | "light";
  onDownload: (file: FileItem) => void;
}) {
  const isLight = previewTheme === "light";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1);
  const [rendering, setRendering] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<PdfDocHandle | null>(null);

  useEffect(() => {
    if (file.sizeBytes > MAX_PDF_PREVIEW_BYTES) {
      setError(`Ukuran PDF terlalu besar untuk preview (${formatBytes(file.sizeBytes)})`);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPageNum(1);
    setNumPages(0);

    void (async () => {
      try {
        const [buffer, pdfjs, workerUrlMod] = await Promise.all([
          fetchFileArrayBuffer(file.id, controller.signal),
          import("pdfjs-dist"),
          import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
        ]);
        if (cancelled) return;

        pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = {
          numPages: doc.numPages,
          getPage: doc.getPage.bind(doc) as unknown as NonNullable<typeof pdfDocRef.current>["getPage"],
          destroy: () => loadingTask.destroy(),
        };
        setNumPages(doc.numPages);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Gagal memuat dokumen PDF");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      const prev = pdfDocRef.current;
      pdfDocRef.current = null;
      if (prev) void prev.destroy();
    };
  }, [file.id, file.sizeBytes]);

  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || loading || numPages === 0) return;

    let cancelled = false;
    let renderTask: { promise: Promise<void>; cancel: () => void } | null = null;
    setRendering(true);

    void (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const targetCssWidth = Math.min(window.innerWidth * 0.86, 860);
        const fitScale = Math.min(1.6, Math.max(0.5, targetCssWidth / baseViewport.width));
        const viewport = page.getViewport({ scale: fitScale * scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
      } catch {
        // Ignore cancelled render tasks
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [loading, numPages, pageNum, scale]);

  if (error) {
    return <FallbackCard file={file} message={error} onDownload={onDownload} />;
  }

  return (
    <div
      data-lightbox-media="true"
      data-no-lightbox-swipe="true"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      className={`flex h-[calc(100dvh-5.25rem)] w-[calc(100vw-0.75rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl transition-colors sm:h-[82vh] sm:w-[min(94vw,940px)] ${
        isLight
          ? "border-zinc-300 bg-zinc-100 text-zinc-900"
          : "border-white/15 bg-zinc-950/95 text-white"
      }`}
    >
      {/* PDF Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
          isLight
            ? "border-zinc-200 bg-white text-zinc-900"
            : "border-white/10 bg-black/40 text-white"
        }`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNum <= 1}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            aria-label="Halaman sebelumnya"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-35 ${
              isLight ? "bg-zinc-200/80 hover:bg-zinc-300" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[82px] text-center font-medium tabular-nums">
            {numPages > 0 ? `Hal ${pageNum} / ${numPages}` : "Memuat..."}
          </span>
          <button
            type="button"
            disabled={pageNum >= numPages}
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            aria-label="Halaman berikutnya"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-35 ${
              isLight ? "bg-zinc-200/80 hover:bg-zinc-300" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
            aria-label="Perkecil PDF"
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${
              isLight ? "bg-zinc-200/80 hover:bg-zinc-300" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            className={`h-8 rounded-lg px-2.5 font-medium tabular-nums ${
              isLight ? "bg-zinc-200/80 hover:bg-zinc-300" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))}
            aria-label="Perbesar PDF"
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${
              isLight ? "bg-zinc-200/80 hover:bg-zinc-300" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            <ZoomIn className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Canvas Container */}
      <div
        className={`relative flex flex-1 items-start justify-center overflow-auto p-4 ${
          isLight ? "bg-zinc-200/75" : "bg-zinc-900/80"
        }`}
      >
        {loading ? (
          <div className="my-auto flex items-center gap-2.5 rounded-full border border-white/15 bg-black/65 px-4 py-2 text-xs text-white">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
            <span>Memuat PDF...</span>
          </div>
        ) : (
          <div className="relative inline-block rounded-lg bg-white shadow-2xl">
            <canvas ref={canvasRef} className="block rounded-lg" />
            {rendering && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/15">
                <Loader2 className="h-6 w-6 animate-spin text-[var(--accent)]" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface ParsedSheet {
  name: string;
  rows: string[][];
}

function SpreadsheetViewer({
  file,
  previewTheme,
  onDownload,
}: {
  file: FileItem;
  previewTheme: "dark" | "light";
  onDownload: (file: FileItem) => void;
}) {
  const isLight = previewTheme === "light";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [filterText, setFilterText] = useState("");
  const [visibleRows, setVisibleRows] = useState(300);

  useEffect(() => {
    if (file.sizeBytes > MAX_SPREADSHEET_PREVIEW_BYTES) {
      setError(`Ukuran spreadsheet terlalu besar untuk preview (${formatBytes(file.sizeBytes)})`);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSheets([]);
    setActiveSheetIdx(0);
    setFilterText("");
    setVisibleRows(300);

    void (async () => {
      try {
        const [buffer, XLSX] = await Promise.all([
          fetchFileArrayBuffer(file.id, controller.signal),
          import("xlsx"),
        ]);
        if (cancelled) return;

        const wb = XLSX.read(new Uint8Array(buffer), { type: "array" });
        const parsed: ParsedSheet[] = wb.SheetNames.map((name) => {
          const sheet = wb.Sheets[name];
          const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            defval: "",
            blankrows: false,
          });
          const rows = rawRows.map((row) =>
            Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))) : []
          );
          return { name, rows };
        });

        setSheets(parsed);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Gagal membaca file spreadsheet");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [file.id, file.sizeBytes]);

  const activeSheet = sheets[activeSheetIdx] ?? null;

  const { headerRow, filteredBodyRows, colCount } = useMemo(() => {
    if (!activeSheet || activeSheet.rows.length === 0) {
      return { headerRow: [] as string[], filteredBodyRows: [] as string[][], colCount: 0 };
    }
    const header = activeSheet.rows[0];
    const body = activeSheet.rows.slice(1);
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? body.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : body;
    const maxCols = Math.max(
      header.length,
      ...filtered.slice(0, 100).map((r) => r.length),
      1
    );
    return { headerRow: header, filteredBodyRows: filtered, colCount: maxCols };
  }, [activeSheet, filterText]);

  if (error) {
    return <FallbackCard file={file} message={error} onDownload={onDownload} />;
  }

  return (
    <div
      data-lightbox-media="true"
      data-no-lightbox-swipe="true"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      className={`flex h-[calc(100dvh-5.25rem)] w-[calc(100vw-0.75rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl transition-colors sm:h-[82vh] sm:w-[min(95vw,1080px)] ${
        isLight
          ? "border-zinc-300 bg-white text-zinc-900"
          : "border-white/15 bg-zinc-950/95 text-white"
      }`}
    >
      {/* Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 ${
          isLight ? "border-zinc-200 bg-zinc-50" : "border-white/10 bg-black/40"
        }`}
      >
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <FileSpreadsheet
            className={`h-4 w-4 shrink-0 ${isLight ? "text-emerald-600" : "text-emerald-400"}`}
            strokeWidth={1.8}
          />
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              onClick={() => {
                setActiveSheetIdx(idx);
                setVisibleRows(300);
              }}
              className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                idx === activeSheetIdx
                  ? "bg-[var(--accent)] text-white"
                  : isLight
                    ? "bg-zinc-200/80 text-zinc-700 hover:bg-zinc-300 hover:text-zinc-900"
                    : "bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-56">
          <Search
            className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${
              isLight ? "text-zinc-400" : "text-white/50"
            }`}
          />
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Cari di tabel..."
            className={`h-8 w-full rounded-lg border pl-8 pr-2.5 text-xs outline-none focus:border-[var(--accent)] ${
              isLight
                ? "border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400"
                : "border-white/15 bg-white/10 text-white placeholder:text-white/45"
            }`}
          />
        </div>
      </div>

      {/* Table Body */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <div
              className={`flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs ${
                isLight
                  ? "border-zinc-200 bg-zinc-100 text-zinc-700"
                  : "border-white/15 bg-black/65 text-white"
              }`}
            >
              <Loader2 className="h-4 w-4 animate-spin text-emerald-500" />
              <span>Memuat spreadsheet...</span>
            </div>
          </div>
        ) : !activeSheet || activeSheet.rows.length === 0 ? (
          <div
            className={`flex h-full items-center justify-center text-sm ${
              isLight ? "text-zinc-500" : "text-white/60"
            }`}
          >
            Sheet ini kosong
          </div>
        ) : (
          <div className="min-w-full">
            <table className="w-full border-collapse text-left text-xs">
              <thead
                className={`sticky top-0 z-10 shadow-xs ${
                  isLight ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 text-white/90"
                }`}
              >
                <tr>
                  <th
                    className={`w-10 border-b border-r px-2.5 py-2 text-center font-medium tabular-nums ${
                      isLight
                        ? "border-zinc-200 text-zinc-400"
                        : "border-white/10 text-white/45"
                    }`}
                  >
                    #
                  </th>
                  {Array.from({ length: colCount }).map((_, cIdx) => (
                    <th
                      key={cIdx}
                      className={`max-w-[260px] truncate border-b border-r px-3 py-2 font-semibold ${
                        isLight ? "border-zinc-200" : "border-white/10"
                      }`}
                    >
                      {headerRow[cIdx] || `Kolom ${cIdx + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody
                className={`divide-y ${
                  isLight ? "divide-zinc-200/80 text-zinc-800" : "divide-white/5 text-white/80"
                }`}
              >
                {filteredBodyRows.slice(0, visibleRows).map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={isLight ? "hover:bg-zinc-50" : "hover:bg-white/5"}
                  >
                    <td
                      className={`border-r px-2.5 py-1.5 text-center tabular-nums ${
                        isLight
                          ? "border-zinc-200 bg-zinc-50/70 text-zinc-400"
                          : "border-white/10 text-white/40"
                      }`}
                    >
                      {rIdx + 1}
                    </td>
                    {Array.from({ length: colCount }).map((_, cIdx) => (
                      <td
                        key={cIdx}
                        className={`max-w-[280px] whitespace-pre-wrap break-words border-r px-3 py-1.5 align-top ${
                          isLight ? "border-zinc-100" : "border-white/5"
                        }`}
                      >
                        {row[cIdx] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>

            {filteredBodyRows.length > visibleRows && (
              <div
                className={`flex items-center justify-center border-t p-3 ${
                  isLight ? "border-zinc-200" : "border-white/10"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setVisibleRows((v) => v + 500)}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold ${
                    isLight
                      ? "bg-zinc-200 text-zinc-900 hover:bg-zinc-300"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  Muat 500 baris lagi ({filteredBodyRows.length - visibleRows} tersisa)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TextCodeViewer({
  file,
  previewTheme,
  onDownload,
}: {
  file: FileItem;
  previewTheme: "dark" | "light";
  onDownload: (file: FileItem) => void;
}) {
  const isLight = previewTheme === "light";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [wrap, setWrap] = useState(true);

  useEffect(() => {
    if (file.sizeBytes > MAX_TEXT_PREVIEW_BYTES) {
      setError(`File teks terlalu besar untuk preview (${formatBytes(file.sizeBytes)})`);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const buffer = await fetchFileArrayBuffer(file.id, controller.signal);
        if (cancelled) return;
        let decoded = new TextDecoder("utf-8").decode(buffer);
        if (getExt(file.name) === "json") {
          try {
            decoded = JSON.stringify(JSON.parse(decoded), null, 2);
          } catch {
            // Keep raw text if invalid JSON
          }
        }
        setText(decoded);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Gagal memuat isi teks");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [file.id, file.name, file.sizeBytes]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Teks disalin ke clipboard");
    } catch {
      toast.error("Gagal menyalin teks");
    }
  };

  if (error) {
    return <FallbackCard file={file} message={error} onDownload={onDownload} />;
  }

  return (
    <div
      data-lightbox-media="true"
      data-no-lightbox-swipe="true"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      className={`flex h-[calc(100dvh-5.25rem)] w-[calc(100vw-0.75rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl transition-colors sm:h-[82vh] sm:w-[min(94vw,920px)] ${
        isLight
          ? "border-zinc-300 bg-white text-zinc-900"
          : "border-white/15 bg-zinc-950/95 text-white"
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
          isLight ? "border-zinc-200 bg-zinc-50" : "border-white/10 bg-black/40"
        }`}
      >
        <div
          className={`flex min-w-0 items-center gap-2 ${
            isLight ? "text-zinc-800" : "text-white/80"
          }`}
        >
          <FileCode2
            className={`h-4 w-4 shrink-0 ${isLight ? "text-sky-600" : "text-sky-400"}`}
            strokeWidth={1.8}
          />
          <span className="truncate font-medium">{file.name}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-medium transition-colors ${
              wrap
                ? "bg-[var(--accent)] text-white"
                : isLight
                  ? "bg-zinc-200/80 text-zinc-700 hover:bg-zinc-300"
                  : "bg-white/10 text-white/75 hover:bg-white/20"
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Wrap</span>
          </button>
          <button
            type="button"
            disabled={loading || !text}
            onClick={() => void handleCopy()}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-medium disabled:opacity-40 ${
              isLight
                ? "bg-zinc-200/80 text-zinc-800 hover:bg-zinc-300"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Salin</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-5">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <div
              className={`flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs ${
                isLight
                  ? "border-zinc-200 bg-zinc-100 text-zinc-700"
                  : "border-white/15 bg-black/65 text-white"
              }`}
            >
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              <span>Memuat teks...</span>
            </div>
          </div>
        ) : (
          <pre
            className={`select-text font-mono text-xs leading-relaxed sm:text-[13px] ${
              isLight ? "text-zinc-900" : "text-zinc-100"
            } ${wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`}
          >
            {text || "(File kosong)"}
          </pre>
        )}
      </div>
    </div>
  );
}

function DocxViewer({
  file,
  previewTheme,
  onDownload,
}: {
  file: FileItem;
  previewTheme: "dark" | "light";
  onDownload: (file: FileItem) => void;
}) {
  const isLight = previewTheme === "light";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [html, setHtml] = useState("");

  useEffect(() => {
    if (file.sizeBytes > MAX_DOCX_PREVIEW_BYTES) {
      setError(`Dokumen Word terlalu besar untuk preview (${formatBytes(file.sizeBytes)})`);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const [buffer, mammoth] = await Promise.all([
          fetchFileArrayBuffer(file.id, controller.signal),
          import("mammoth"),
        ]);
        if (cancelled) return;
        const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
        if (cancelled) return;
        setHtml(sanitizeDocxHtml(result.value));
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Gagal membuka pratinjau dokumen Word");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [file.id, file.sizeBytes]);

  if (error) {
    return <FallbackCard file={file} message={error} onDownload={onDownload} />;
  }

  return (
    <div
      data-lightbox-media="true"
      data-no-lightbox-swipe="true"
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      className={`flex h-[calc(100dvh-5.25rem)] w-[calc(100vw-0.75rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl transition-colors sm:h-[82vh] sm:w-[min(94vw,860px)] ${
        isLight
          ? "border-zinc-300 bg-white text-zinc-900"
          : "border-white/15 bg-zinc-950/95 text-zinc-100"
      }`}
    >
      <div
        className={`flex items-center justify-between border-b px-4 py-2.5 text-xs ${
          isLight
            ? "border-zinc-200 bg-zinc-50 text-zinc-600"
            : "border-white/10 bg-black/40 text-white/70"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText
            className={`h-4 w-4 shrink-0 ${isLight ? "text-blue-600" : "text-blue-400"}`}
            strokeWidth={1.8}
          />
          <span
            className={`truncate font-semibold ${isLight ? "text-zinc-900" : "text-white"}`}
          >
            {file.name}
          </span>
        </div>
        <span className="shrink-0 tabular-nums">{formatBytes(file.sizeBytes)}</span>
      </div>

      <div className="flex-1 overflow-auto p-5 sm:p-8">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <div
              className={`flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-medium ${
                isLight
                  ? "border-zinc-200 bg-zinc-100 text-zinc-700"
                  : "border-white/15 bg-black/65 text-white"
              }`}
            >
              <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
              <span>Memuat dokumen Word...</span>
            </div>
          </div>
        ) : (
          <article
            className={`select-text space-y-3 text-sm leading-relaxed [&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2 [&_ul]:list-disc [&_ul]:pl-5 ${
              isLight
                ? "text-zinc-800 [&_td]:border-zinc-300 [&_th]:border-zinc-300 [&_th]:bg-zinc-100"
                : "text-zinc-200 [&_td]:border-white/15 [&_th]:border-white/15 [&_th]:bg-white/10"
            }`}
            dangerouslySetInnerHTML={{ __html: html || "<p>(Dokumen kosong)</p>" }}
          />
        )}
      </div>
    </div>
  );
}

function AudioPlayer({ file }: { file: FileItem }) {
  const [src, setSrc] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    void ensureFreshAccessToken().then((token) => {
      if (cancelled) return;
      setSrc(
        buildMediaUrl(file.id, "download", {
          inline: true,
          ...(token ? { token } : {}),
        })
      );
    });
    return () => {
      cancelled = true;
      const el = audioRef.current;
      if (el) {
        try {
          el.pause();
          el.removeAttribute("src");
          el.load();
        } catch {
          // ignore
        }
      }
    };
  }, [file.id]);

  return (
    <div
      data-lightbox-media="true"
      className="flex w-[min(92vw,420px)] flex-col items-center gap-5 rounded-3xl border border-white/15 bg-white/10 p-7 text-center text-white shadow-2xl backdrop-blur-2xl"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent)]/25 text-[var(--accent)] ring-1 ring-white/15">
        <Music className="h-8 w-8" strokeWidth={1.7} />
      </div>
      <div className="w-full min-w-0">
        <p className="truncate text-base font-semibold">{file.name}</p>
        <p className="mt-1 text-xs tabular-nums text-white/65">{formatBytes(file.sizeBytes)}</p>
      </div>
      {src ? (
        <audio
          ref={audioRef}
          src={src}
          controls
          autoPlay
          onLoadedMetadata={(e) => {
            try {
              const rawVol = window.localStorage.getItem("fanvault.videoVolume");
              const parsed = rawVol !== null ? Number(rawVol) : 1;
              if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
                e.currentTarget.volume = parsed;
              }
              e.currentTarget.muted = window.localStorage.getItem("fanvault.videoMuted") === "1";
            } catch {
              // ignore
            }
          }}
          onVolumeChange={(e) => {
            try {
              window.localStorage.setItem(
                "fanvault.videoVolume",
                String(Number(e.currentTarget.volume.toFixed(3)))
              );
              window.localStorage.setItem(
                "fanvault.videoMuted",
                e.currentTarget.muted ? "1" : "0"
              );
            } catch {
              // ignore
            }
          }}
          className="w-full"
        />
      ) : (
        <Loader2 className="h-5 w-5 animate-spin text-white/75" />
      )}
    </div>
  );
}

export function LightboxDocumentPreview({
  file,
  previewTheme = "dark",
  onDownload,
}: {
  file: FileItem;
  previewTheme?: "dark" | "light";
  onDownload: (file: FileItem) => void;
}) {
  const kind = detectDocumentPreviewKind(file);

  if (kind === "pdf") {
    return <PdfViewer file={file} previewTheme={previewTheme} onDownload={onDownload} />;
  }
  if (kind === "spreadsheet") {
    return <SpreadsheetViewer file={file} previewTheme={previewTheme} onDownload={onDownload} />;
  }
  if (kind === "text") {
    return <TextCodeViewer file={file} previewTheme={previewTheme} onDownload={onDownload} />;
  }
  if (kind === "docx") {
    return <DocxViewer file={file} previewTheme={previewTheme} onDownload={onDownload} />;
  }
  if (kind === "audio") {
    return <AudioPlayer file={file} />;
  }
  return <FallbackCard file={file} onDownload={onDownload} />;
}
