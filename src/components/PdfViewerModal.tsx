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

const NO_CORS_GOV_HOSTS = new Set([
  'rpsc.rajasthan.gov.in',
  'rssb.rajasthan.gov.in',
  'rsmssb.rajasthan.gov.in',
]);

// Tiny bounded in-memory cache (max 3 PDFs / 25 MB) so reopening a recently viewed PDF is instant (0ms)
const MAX_CACHE_BYTES = 25 * 1024 * 1024;
const pdfByteCache = new Map<string, Uint8Array>();

function getCachedPdf(url: string): Uint8Array | null {
  const hit = pdfByteCache.get(url);
  if (!hit) return null;
  pdfByteCache.delete(url);
  pdfByteCache.set(url, hit);
  return hit;
}

function setCachedPdf(url: string, bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_CACHE_BYTES) return;
  pdfByteCache.delete(url);
  pdfByteCache.set(url, bytes);
  while (pdfByteCache.size > 3) {
    const oldest = pdfByteCache.keys().next().value;
    if (oldest) pdfByteCache.delete(oldest);
    else break;
  }
  let total = 0;
  for (const v of pdfByteCache.values()) total += v.byteLength;
  while (total > MAX_CACHE_BYTES && pdfByteCache.size > 1) {
    const oldest = pdfByteCache.keys().next().value;
    if (!oldest) break;
    const removed = pdfByteCache.get(oldest);
    total -= removed?.byteLength || 0;
    pdfByteCache.delete(oldest);
  }
}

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

  // Step 1: Load PDF bytes instantaneously from cache, or fetch natively inside Android APK
  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    const safeUrl = (() => {
      try {
        return new URL(doc.url).href;
      } catch {
        return doc.url;
      }
    })();
    const host = (() => {
      try {
        return new URL(safeUrl).hostname.toLowerCase();
      } catch {
        return '';
      }
    })();

    // Fast path: on web browsers, Rajasthan .gov.in servers lack CORS headers — show clean Official PDF Ready card INSTANTLY (0ms wait!)
    if (!isLocal && !isNativeAndroidApp() && NO_CORS_GOV_HOSTS.has(host) && attempt === 0) {
      setStatus('direct');
      setErrorMsg(null);
      setPdfBytes(null);
      setPageCount(0);
      return;
    }

    // Fast path: instant 0ms reopen if PDF is already in memory cache
    const cacheKey = isLocal ? directUrl : safeUrl;
    const cached = getCachedPdf(cacheKey);
    if (cached && attempt === 0) {
      setErrorMsg(null);
      setPdfBytes(cached);
      return;
    }

    setStatus('loading');
    setErrorMsg(null);
    setPdfBytes(null);
    setPageCount(0);

    (async () => {
      try {
        let bytes: Uint8Array;
        if (isLocal) {
          controller = new AbortController();
          const t = window.setTimeout(() => controller?.abort(), 15000);
          try {
            const res = await fetch(directUrl, { signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            bytes = new Uint8Array(await res.arrayBuffer());
          } finally {
            window.clearTimeout(t);
          }
        } else if (hasNativeHttp()) {
          bytes = await nativeHttpGetBytes(safeUrl, 18000);
        } else {
          // Non-gov.in web fetch with tight 6s timeout so UI never hangs
          controller = new AbortController();
          const t = window.setTimeout(() => controller?.abort(), 6000);
          try {
            const res = await fetch(safeUrl, { mode: 'cors', signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            bytes = new Uint8Array(await res.arrayBuffer());
          } finally {
            window.clearTimeout(t);
          }
        }

        // Basic PDF header verification
        if (bytes.length < 5) {
          throw new Error('Official server returned an empty PDF.');
        }
        const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
        if (sig !== '%PDF-') {
          throw new Error('Official server did not return a valid PDF file.');
        }

        setCachedPdf(cacheKey, bytes);
        if (!cancelled) {
          setPdfBytes(bytes);
        }
      } catch (err) {
        if (cancelled) return;
        if (!isLocal && !isNativeAndroidApp()) {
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
      if (controller) controller.abort();
    };
  }, [directUrl, doc.url, isLocal, attempt]);

  // Step 2: Render scrollable PDF pages lazily via IntersectionObserver so large 50+ page PDFs never freeze Android
  const parsedPdfRef = useRef<{
    bytes: Uint8Array;
    doc: { numPages: number; getPage: (n: number) => Promise<any> };
    destroy: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (parsedPdfRef.current) {
        void parsedPdfRef.current.destroy().catch(() => undefined);
        parsedPdfRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!pdfBytes || !pagesContainerRef.current) return;
    const container = pagesContainerRef.current;
    const scrollRoot = container.parentElement;
    const taskId = ++renderTaskIdRef.current;

    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    const renderedPages = new Set<number>();
    const renderingPages = new Set<number>();

    (async () => {
      try {
        let pdfDoc: { numPages: number; getPage: (n: number) => Promise<any> };
        if (parsedPdfRef.current && parsedPdfRef.current.bytes === pdfBytes) {
          pdfDoc = parsedPdfRef.current.doc;
        } else {
          if (parsedPdfRef.current) {
            await parsedPdfRef.current.destroy().catch(() => undefined);
            parsedPdfRef.current = null;
          }
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

          const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice(0) });
          pdfDoc = await loadingTask.promise;
          if (cancelled || taskId !== renderTaskIdRef.current) {
            await loadingTask.destroy().catch(() => undefined);
            return;
          }
          parsedPdfRef.current = {
            bytes: pdfBytes,
            doc: pdfDoc,
            destroy: () => loadingTask.destroy(),
          };
        }

        if (cancelled || taskId !== renderTaskIdRef.current) return;

        setPageCount(pdfDoc.numPages);
        setStatus('canvas');
        container.innerHTML = '';

        // Container may still have display:none before React paints; fall back to parent/window width
        const rawWidth =
          container.clientWidth ||
          container.parentElement?.clientWidth ||
          window.innerWidth;
        const availWidth = Math.max(280, Math.min(960, rawWidth - 16));
        // Cap DPR at 1.5x to stay razor-sharp while cutting Android WebView bitmap RAM by ~44%
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

        // Estimate page size from page 1 once so every placeholder has exact scroll height
        const firstPage = await pdfDoc.getPage(1);
        const firstUnscaled = firstPage.getViewport({ scale: 1 });
        const estRatio = firstUnscaled.height / Math.max(1, firstUnscaled.width);
        const estWidth = Math.floor(availWidth * zoom);
        const estHeight = Math.floor(estWidth * estRatio);

        const pageNodes = new Map<
          number,
          { wrapper: HTMLDivElement; canvas: HTMLCanvasElement }
        >();

        const frag = document.createDocumentFragment();
        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          const wrapper = document.createElement('div');
          wrapper.className = 'mx-auto mb-3 overflow-hidden rounded bg-white shadow-md';
          wrapper.style.width = `${estWidth}px`;
          wrapper.dataset.pageNum = String(pageNum);

          const canvas = document.createElement('canvas');
          canvas.width = 1;
          canvas.height = 1;
          canvas.style.width = `${estWidth}px`;
          canvas.style.height = `${estHeight}px`;
          canvas.style.maxWidth = 'none';
          canvas.style.display = 'block';
          canvas.style.backgroundColor = '#FFFFFF';

          const badge = document.createElement('div');
          badge.className = 'bg-[#F2EFE9] px-2 py-0.5 text-center font-mono text-[10px] text-[#555E6B]';
          badge.textContent = `Page ${pageNum} / ${pdfDoc.numPages}`;

          wrapper.appendChild(canvas);
          wrapper.appendChild(badge);
          frag.appendChild(wrapper);
          pageNodes.set(pageNum, { wrapper, canvas });
        }
        container.appendChild(frag);

        const renderPage = async (pageNum: number) => {
          if (
            cancelled ||
            taskId !== renderTaskIdRef.current ||
            renderedPages.has(pageNum) ||
            renderingPages.has(pageNum)
          ) {
            return;
          }
          const node = pageNodes.get(pageNum);
          if (!node) return;

          renderingPages.add(pageNum);
          try {
            const page = await pdfDoc.getPage(pageNum);
            if (cancelled || taskId !== renderTaskIdRef.current) return;

            const unscaled = page.getViewport({ scale: 1 });
            const baseScale = availWidth / unscaled.width;
            const viewport = page.getViewport({ scale: baseScale * zoom });
            const w = Math.floor(viewport.width);
            const h = Math.floor(viewport.height);

            node.wrapper.style.width = `${w}px`;
            node.canvas.width = Math.floor(w * dpr);
            node.canvas.height = Math.floor(h * dpr);
            node.canvas.style.width = `${w}px`;
            node.canvas.style.height = `${h}px`;

            const ctx = node.canvas.getContext('2d');
            if (ctx) {
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              await page.render({ canvas: node.canvas, canvasContext: ctx, viewport }).promise;
            }
            renderedPages.add(pageNum);
          } catch {
            // Keep placeholder intact if a single page cancels during rapid scroll
          } finally {
            renderingPages.delete(pageNum);
          }
        };

        const releasePage = (pageNum: number) => {
          if (!renderedPages.has(pageNum)) return;
          const node = pageNodes.get(pageNum);
          if (!node) return;
          node.canvas.width = 1;
          node.canvas.height = 1;
          renderedPages.delete(pageNum);
        };

        // Immediately paint first 2 pages so user sees crisp content instantaneously
        void renderPage(1);
        if (pdfDoc.numPages >= 2) void renderPage(2);

        if (typeof IntersectionObserver !== 'undefined') {
          const recycleOffscreen = pdfDoc.numPages > 12;
          observer = new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const pageNum = Number((entry.target as HTMLElement).dataset.pageNum || '0');
                if (!pageNum) continue;
                if (entry.isIntersecting) {
                  void renderPage(pageNum);
                } else if (recycleOffscreen && pageNum > 2) {
                  releasePage(pageNum);
                }
              }
            },
            { root: scrollRoot, rootMargin: '800px 0px' }
          );
          for (const { wrapper } of pageNodes.values()) {
            observer.observe(wrapper);
          }
        } else {
          for (let i = 1; i <= Math.min(pdfDoc.numPages, 12); i++) {
            void renderPage(i);
          }
        }
      } catch (err) {
        if (cancelled || taskId !== renderTaskIdRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'PDF rendering failed.');
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      if (observer) observer.disconnect();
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
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-white">
            <Loader2 className="h-8 w-8 animate-spin text-[#F9F7F3]" />
            <div className="space-y-1">
              <p className="text-sm font-medium">Loading official PDF…</p>
              <p className="text-xs text-[#C9C0B2]">
                Fetching directly from {sourceHost}
              </p>
            </div>
            {!isLocal && (
              <a
                href={doc.url}
                onClick={handleDownload}
                target="_blank"
                rel="noopener noreferrer"
                className="rp-press mt-1 inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-4 text-xs font-medium text-white hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open Directly</span>
              </a>
            )}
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
