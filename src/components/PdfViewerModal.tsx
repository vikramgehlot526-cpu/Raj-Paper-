import { Check, Copy, Download, ExternalLink, FileText, Loader2, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ViewerDocument } from '../../shared/types.ts';
import { hasNativeHttp, isNativeAndroidApp, nativeHttpGetBytes, openExternalUrl } from '../lib/native.ts';

interface PdfViewerModalProps {
  doc: ViewerDocument;
  onClose: () => void;
}

type ViewerStatus = 'loading' | 'canvas' | 'direct' | 'error';

export function PdfViewerModal({ doc, onClose }: PdfViewerModalProps) {
  const isLocal = Boolean(doc.isLocalUpload && doc.localUploadId);
  const directUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf` : doc.url;
  const downloadUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf?download=1` : doc.url;

  const [status, setStatus] = useState<ViewerStatus>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);

  const pagesContainerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskIdRef = useRef(0);

  const kindLabel =
    doc.docKind === 'final'
      ? 'Final Answer Key'
      : doc.docKind === 'prov'
        ? 'Provisional / Model Key'
        : 'Master Question Paper';

  // Step 1: Download raw PDF bytes directly (native CapacitorHttp inside Android APK bypasses ALL CORS!)
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setErrorMsg(null);
    setPdfBytes(null);
    setPageCount(0);

    (async () => {
      try {
        let bytes: Uint8Array;
        const safeUrl = (() => {
          try {
            return new URL(doc.url).href;
          } catch {
            return doc.url;
          }
        })();
        if (isLocal) {
          const res = await fetch(directUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          bytes = new Uint8Array(await res.arrayBuffer());
        } else if (hasNativeHttp()) {
          bytes = await nativeHttpGetBytes(safeUrl, 30000);
        } else {
          // On web browsers, attempt direct fetch; if blocked by CORS fall back to Google Docs Viewer embed
          const res = await fetch(safeUrl, { mode: 'cors' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          bytes = new Uint8Array(await res.arrayBuffer());
        }

        // Basic PDF header verification
        if (bytes.length < 5) {
          throw new Error('Official server returned an empty PDF.');
        }
        const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
        if (sig !== '%PDF-') {
          throw new Error('Official server did not return a valid PDF file.');
        }

        if (!cancelled) {
          setPdfBytes(bytes);
        }
      } catch (err) {
        if (cancelled) return;
        if (!isLocal && !isNativeAndroidApp()) {
          // Web browsers cannot fetch cross-origin .gov.in PDFs without CORS headers,
          // and Google Docs Viewer returns "No preview available" for Rajasthan portals.
          setStatus('direct');
          return;
        }
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Could not load PDF right now. Check internet or tap Download.'
        );
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [directUrl, doc.url, isLocal, attempt]);

  // Step 2: Render crisp scrollable PDF pages onto <canvas> via Mozilla pdfjs-dist
  useEffect(() => {
    if (!pdfBytes || !pagesContainerRef.current) return;
    const container = pagesContainerRef.current;
    const taskId = ++renderTaskIdRef.current;

    let cancelled = false;
    let loadingTask: { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<any> }>; destroy: () => Promise<void> } | null = null;

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        loadingTask = pdfjs.getDocument({ data: pdfBytes.slice(0) });
        const pdfDoc = await loadingTask.promise;
        if (cancelled || taskId !== renderTaskIdRef.current) {
          await loadingTask.destroy().catch(() => undefined);
          return;
        }

        setPageCount(pdfDoc.numPages);
        setStatus('canvas');
        container.innerHTML = '';

        // Container may still have display:none before React paints; fall back to parent/window width
        const rawWidth =
          container.clientWidth ||
          container.parentElement?.clientWidth ||
          window.innerWidth;
        const availWidth = Math.max(280, Math.min(960, rawWidth - 16));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled || taskId !== renderTaskIdRef.current) break;

          const page = await pdfDoc.getPage(pageNum);
          const unscaled = page.getViewport({ scale: 1 });
          const baseScale = availWidth / unscaled.width;
          const viewport = page.getViewport({ scale: baseScale * zoom });

          const wrapper = document.createElement('div');
          wrapper.className = 'mx-auto mb-3 overflow-hidden rounded bg-white shadow-md';
          wrapper.style.width = `${Math.floor(viewport.width)}px`;

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.style.maxWidth = 'none';
          canvas.style.display = 'block';

          const badge = document.createElement('div');
          badge.className = 'bg-[#F2EFE9] px-2 py-0.5 text-center font-mono text-[10px] text-[#555E6B]';
          badge.textContent = `Page ${pageNum} / ${pdfDoc.numPages}`;

          wrapper.appendChild(canvas);
          wrapper.appendChild(badge);
          container.appendChild(wrapper);

          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          }
        }
      } catch (err) {
        if (cancelled || taskId !== renderTaskIdRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'PDF rendering failed.');
        setStatus('error');
      } finally {
        if (loadingTask && (cancelled || taskId !== renderTaskIdRef.current)) {
          await loadingTask.destroy().catch(() => undefined);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [pdfBytes, zoom]);

  const handleDownload = (e: React.MouseEvent) => {
    if (!isLocal && isNativeAndroidApp()) {
      e.preventDefault();
      void openExternalUrl(doc.url);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(doc.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const sourceHost = (() => {
    try {
      return new URL(doc.url).hostname;
    } catch {
      return doc.board === 'RPSC' ? 'rpsc.rajasthan.gov.in' : 'rssb.rajasthan.gov.in';
    }
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#181C24] sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-heading"
    >
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#E3DDD3] bg-white px-3 py-2.5 sm:rounded-t-lg sm:px-4">
        <div className="min-w-0 flex-1">
          <h2 id="viewer-heading" className="truncate text-sm font-semibold text-[#181C24]">
            {doc.title}
          </h2>
          <p className="truncate text-[11px] text-[#6E7684]">
            {doc.board} · {kindLabel}
            {doc.paperCode ? ` · CODE ${doc.paperCode}` : ''}
            {pageCount > 0 ? ` · ${pageCount} pages` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {status === 'canvas' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {status !== 'direct' && (
            <a
              href={downloadUrl}
              onClick={handleDownload}
              target={isLocal ? undefined : '_blank'}
              rel={isLocal ? undefined : 'noopener noreferrer'}
              download={isLocal ? true : undefined}
              aria-label="Download PDF"
              className="inline-flex h-8 items-center gap-1 rounded-md bg-[#1B365D] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#142947] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span className={status === 'canvas' ? 'hidden sm:inline' : ''}>Download</span>
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF viewer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Viewer Body */}
      <div className="relative flex-1 overflow-auto bg-[#3B3F46] sm:rounded-b-lg">
        {status === 'loading' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white">
            <Loader2 className="h-8 w-8 animate-spin text-[#F9F7F3]" />
            <div className="space-y-1">
              <p className="text-sm font-medium">Loading official PDF…</p>
              <p className="text-xs text-[#C9C0B2]">
                Fetching directly from {doc.board === 'RPSC' ? 'rpsc.rajasthan.gov.in' : 'rssb.rajasthan.gov.in'}
              </p>
            </div>
          </div>
        )}

        {/* Canvas pages container (always mounted when bytes ready) */}
        <div
          ref={pagesContainerRef}
          className={`min-h-full overflow-x-auto px-2 py-3 ${status === 'canvas' ? 'block' : 'hidden'}`}
        />

        {/* Clean Web Browser Direct-Open Card (replaces broken Google Docs "No preview available" frame) */}
        {status === 'direct' && (
          <div className="flex h-full items-center justify-center bg-[#F5F2EC] p-5 sm:p-8">
            <div className="w-full max-w-md rounded-xl border border-[#E3DDD3] bg-white p-6 text-center shadow-sm">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#1B365D]/10 text-[#1B365D]">
                <FileText className="h-6 w-6" />
              </div>
              <h3 className="mt-4 font-display text-xl font-medium text-[#181C24]">
                Official PDF Ready
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#555E6B]">
                {doc.title}
                <br />
                <span className="font-mono text-[11px] text-[#6E7684]">{sourceHost}</span>
              </p>
              <p className="mt-3 rounded-lg bg-[#F9F7F3] px-3 py-2.5 text-xs leading-relaxed text-[#555E6B]">
                <span className="font-medium text-[#181C24]">{sourceHost}</span> external iframe
                preview block karta hai. Niche button se real official PDF seedha open ya download
                karein.
              </p>

              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#1B365D] px-5 text-sm font-medium text-white hover:bg-[#142947]"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Official PDF</span>
                </a>
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-[#C9C0B2] bg-white px-4 text-sm font-medium text-[#181C24] hover:border-[#1B365D] hover:text-[#1B365D]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download</span>
                </a>
              </div>

              <div className="mt-4 flex items-center justify-center gap-4 border-t border-[#E3DDD3] pt-3.5 text-xs">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center gap-1.5 font-medium text-[#555E6B] hover:text-[#1B365D]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#1C5A3C]" />
                      <span className="text-[#1C5A3C]">Link Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Official Link</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setAttempt((a) => a + 1)}
                  className="inline-flex items-center gap-1.5 font-medium text-[#555E6B] hover:text-[#1B365D]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry Preview</span>
                </button>
              </div>
              <p className="mt-3 text-[11px] text-[#6E7684]">
                RajPaper Android APK me official PDFs seedha app ke andar page-by-page khulengi.
              </p>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-white">
            <div className="max-w-sm space-y-1.5">
              <p className="text-sm font-semibold">PDF preview load nahi ho paya</p>
              <p className="text-xs text-[#D6CEC2]">
                {errorMsg || 'Official website abhi slow ya unreachable hai.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setAttempt((a) => a + 1)}
                className="inline-flex h-9 items-center rounded-md border border-white/30 bg-white/10 px-4 text-xs font-medium text-white hover:bg-white/20"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => void openExternalUrl(doc.url)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#9A4B26] px-4 text-xs font-medium text-white hover:bg-[#7D3C1D]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open / Download PDF</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
