import {
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ViewerDocument } from '../../shared/types.ts';
import { formatFileSize } from '../lib/api.ts';
import {
  cancelNativePdfDownload,
  getNativePdfInfo,
  getNativePdfPageUrl,
  hasNativePdfEngine,
  isNativeAndroidApp,
  openInAppBrowser,
  releaseNativeTempPdf,
  requestNativePdfPageDataUrl,
  startNativePdfDownload,
  subscribeNativeDownloadEvents,
  type NativePdfInfo,
} from '../lib/native.ts';

interface PdfViewerModalProps {
  doc: ViewerDocument;
  isBookmarked?: boolean;
  onClose: () => void;
  onToggleBookmark?: (doc: ViewerDocument) => void;
}

type ViewerStatus = 'loading' | 'native' | 'canvas' | 'direct' | 'error';

const NO_CORS_GOV_HOSTS = new Set([
  'rpsc.rajasthan.gov.in',
  'rssb.rajasthan.gov.in',
  'rsmssb.rajasthan.gov.in',
]);

// Tiny bounded in-memory cache for local uploads / web fallback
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

interface NativePdfPageProps {
  url: string;
  title: string;
  pageIndex: number;
  totalPages: number;
  displayWidth: number;
  renderPx: number;
  ratio: number;
  scrollRoot: HTMLElement | null;
  preferDataUrl: boolean;
  onFallbackTriggered: () => void;
}

function NativePdfPage({
  url,
  title,
  pageIndex,
  totalPages,
  displayWidth,
  renderPx,
  ratio,
  scrollRoot,
  preferDataUrl,
  onFallbackTriggered,
}: NativePdfPageProps) {
  const estH = Math.max(180, Math.round(displayWidth * ratio));
  const wPx = Math.round(displayWidth);
  const directUrl = useMemo(
    () => getNativePdfPageUrl(url, pageIndex, renderPx),
    [url, pageIndex, renderPx]
  );

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(pageIndex < 3);
  const [imgSrc, setImgSrc] = useState<string | null>(preferDataUrl ? null : directUrl);
  const [loaded, setLoaded] = useState(false);
  const [usedFallback, setUsedFallback] = useState(preferDataUrl);
  const [pageError, setPageError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Sync mode when url/zoom changes or sibling page triggers fallback
  useEffect(() => {
    setLoaded(false);
    setPageError(null);
    if (preferDataUrl) {
      setUsedFallback(true);
      setImgSrc(null);
    } else {
      setUsedFallback(false);
      setImgSrc(directUrl);
    }
  }, [directUrl, preferDataUrl, retryTick]);

  // Lazy-observe for background-thread fallback rendering so huge PDFs stay lightweight
  useEffect(() => {
    if (!usedFallback) return;
    if (pageIndex < 3) {
      setInView(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
          } else if (totalPages > 16 && pageIndex >= 3) {
            setInView(false);
          }
        }
      },
      { root: scrollRoot, rootMargin: '900px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [usedFallback, pageIndex, totalPages, scrollRoot]);

  // Fetch JPEG data URL on Android native background thread when fallback mode is active
  useEffect(() => {
    if (!usedFallback || !inView) {
      if (usedFallback && !inView) {
        setImgSrc(null);
        setLoaded(false);
      }
      return;
    }
    let cancelled = false;
    setPageError(null);
    requestNativePdfPageDataUrl(url, pageIndex, renderPx)
      .then((dataUrl) => {
        if (cancelled) return;
        setImgSrc(dataUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setPageError(err instanceof Error ? err.message : 'Page render failed');
      });
    return () => {
      cancelled = true;
    };
  }, [usedFallback, inView, url, pageIndex, renderPx, retryTick]);

  const handleImgError = () => {
    if (!usedFallback) {
      setUsedFallback(true);
      setImgSrc(null);
      setLoaded(false);
      onFallbackTriggered();
      return;
    }
    setPageError('Could not decode PDF page image.');
  };

  return (
    <div
      ref={wrapperRef}
      className="mx-auto mb-3 overflow-hidden rounded-md bg-white shadow-lg"
      style={{ width: `${wPx}px` }}
    >
      <div
        className="relative w-full bg-[#FAF8F4]"
        style={{ minHeight: loaded ? undefined : `${estH}px` }}
      >
        {!loaded && !pageError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#FAF8F4] text-[#8A8175]">
            <Loader2 className="h-5 w-5 animate-spin text-[#051A4B]/60" />
            <span className="font-mono text-[10px]">Loading page {pageIndex + 1}…</span>
          </div>
        )}
        {pageError ? (
          <div
            className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center"
            style={{ minHeight: `${Math.max(200, estH)}px` }}
          >
            <p className="text-xs font-medium text-[#181C24]">Page {pageIndex + 1} load nahi hua</p>
            <p className="max-w-xs text-[11px] text-[#6E7684]">{pageError}</p>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="mt-1 inline-flex h-8 items-center gap-1 rounded-md bg-[#051A4B] px-3 text-[11px] font-medium text-white hover:bg-[#0B2A70]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry Page</span>
            </button>
          </div>
        ) : (
          imgSrc && (
            <img
              key={usedFallback ? 'data' : 'url'}
              src={imgSrc}
              alt={`${title} page ${pageIndex + 1}`}
              loading={pageIndex < 2 ? 'eager' : 'lazy'}
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={handleImgError}
              style={{
                width: `${wPx}px`,
                maxWidth: 'none',
                display: 'block',
                backgroundColor: '#FFFFFF',
                opacity: loaded ? 1 : 0,
                transition: 'opacity 140ms ease',
              }}
            />
          )
        )}
      </div>
      <div className="bg-[#F2EFE9] px-2 py-1 text-center font-mono text-[10px] text-[#555E6B] tabular-nums">
        Page {pageIndex + 1} / {totalPages}
      </div>
    </div>
  );
}

export function PdfViewerModal({
  doc,
  isBookmarked = false,
  onClose,
  onToggleBookmark,
}: PdfViewerModalProps) {
  const isLocal = Boolean(doc.isLocalUpload && doc.localUploadId);
  const directUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf` : doc.url;
  const downloadUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf?download=1` : doc.url;
  const useNativeEngine = !isLocal && hasNativePdfEngine();

  const [status, setStatus] = useState<ViewerStatus>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [nativeInfo, setNativeInfo] = useState<NativePdfInfo | null>(null);
  const [dlPercent, setDlPercent] = useState<number>(0);
  const [dlLoaded, setDlLoaded] = useState<number>(0);
  const [dlTotal, setDlTotal] = useState<number>(0);
  const [toast, setToast] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window === 'undefined' ? 390 : window.innerWidth
  );

  const [preferDataUrl, setPreferDataUrl] = useState(false);

  const pagesContainerRef = useRef<HTMLDivElement | null>(null);
  const viewerScrollRef = useRef<HTMLDivElement | null>(null);
  const renderTaskIdRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPreferDataUrl(false);
  }, [doc.url]);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const kindLabel =
    doc.docKind === 'final'
      ? 'Final Answer Key'
      : doc.docKind === 'prov'
        ? 'Provisional / Model Key'
        : 'Master Question Paper';

  const sourceHost = useMemo(() => {
    try {
      return new URL(doc.url).hostname;
    } catch {
      return doc.board === 'RPSC' ? 'rpsc.rajasthan.gov.in' : 'rssb.rajasthan.gov.in';
    }
  }, [doc.board, doc.url]);

  const parsedYear = useMemo(() => {
    const m = (doc.subtitle || '').match(/\b(20\d{2})\b/);
    return m ? parseInt(m[1], 10) : 2026;
  }, [doc.subtitle]);

  // Auto-release volatile native temp cache when viewer closes or switches PDF
  useEffect(() => {
    return () => {
      if (useNativeEngine) {
        releaseNativeTempPdf(doc.url);
      }
    };
  }, [useNativeEngine, doc.url]);

  // ── PATH A: NATIVE ANDROID IN-APK ONLINE STREAMING ENGINE (volatile temp cache + PdfRenderer) ──
  useEffect(() => {
    if (!useNativeEngine) return;
    let cancelled = false;

    const loadNativeInfo = () => {
      const info = getNativePdfInfo(doc.url);
      if (cancelled) return;
      if (!info || !info.ok || !info.pageCount) {
        setErrorMsg(info?.error || 'Could not open this PDF file.');
        setStatus('error');
        return;
      }
      setNativeInfo(info);
      setPageCount(info.pageCount);
      setErrorMsg(null);
      setStatus('native');
    };

    setStatus('loading');
    setErrorMsg(null);
    setNativeInfo(null);
    setPageCount(0);
    setDlPercent(2);
    setDlLoaded(0);
    setDlTotal(0);

    const unsub = subscribeNativeDownloadEvents((evt) => {
      if (cancelled || evt.url !== doc.url) return;
      if (evt.status === 'start' || evt.status === 'progress') {
        setDlPercent(evt.percent);
        setDlLoaded(evt.loaded || 0);
        setDlTotal(evt.total || 0);
      } else if (evt.status === 'done' || evt.status === 'exported') {
        setDlPercent(100);
        loadNativeInfo();
      } else if (evt.status === 'cancelled') {
        setErrorMsg('PDF loading cancelled.');
        setStatus('error');
      } else if (evt.status === 'error') {
        setErrorMsg(evt.error || 'Official server did not respond. Please retry.');
        setStatus('error');
      }
    });

    const startRes = startNativePdfDownload({
      url: doc.url,
      title: doc.title,
      board: doc.board,
      docKind: doc.docKind,
      paperCode: doc.paperCode,
      year: parsedYear,
      savePublicCopy: false,
    });

    if (startRes === 'cached') {
      loadNativeInfo();
    } else if (startRes === 'blocked') {
      setErrorMsg('This PDF link is not from an allowed official board host.');
      setStatus('error');
    } else if (startRes === 'unavailable') {
      setErrorMsg('Native PDF engine is unavailable.');
      setStatus('error');
    }

    return () => {
      cancelled = true;
      unsub();
    };
  }, [useNativeEngine, doc.url, doc.title, doc.board, doc.docKind, doc.paperCode, parsedYear, attempt]);

  // ── PATH B: WEB BROWSER / LOCAL UPLOAD (pdfjs-dist canvas or instant direct card) ──────────
  useEffect(() => {
    if (useNativeEngine) return;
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

    // Fast path: on web browsers, Rajasthan .gov.in servers lack CORS headers — show clean card instantly (0ms)
    if (!isLocal && !isNativeAndroidApp() && NO_CORS_GOV_HOSTS.has(host) && attempt === 0) {
      setStatus('direct');
      setErrorMsg(null);
      setPdfBytes(null);
      setPageCount(0);
      return;
    }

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
        } else {
          controller = new AbortController();
          const t = window.setTimeout(() => controller?.abort(), 8000);
          try {
            const res = await fetch(safeUrl, { mode: 'cors', signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            bytes = new Uint8Array(await res.arrayBuffer());
          } finally {
            window.clearTimeout(t);
          }
        }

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
            : 'Could not load PDF right now. Please tap Retry.'
        );
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      if (controller) controller.abort();
    };
  }, [useNativeEngine, directUrl, doc.url, isLocal, attempt]);

  // Render pdfjs-dist canvas pages for Path B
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
    if (useNativeEngine || !pdfBytes || !pagesContainerRef.current) return;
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

        const rawWidth =
          container.clientWidth || container.parentElement?.clientWidth || window.innerWidth;
        const availWidth = Math.max(280, Math.min(960, rawWidth - 16));
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

        const firstPage = await pdfDoc.getPage(1);
        const firstUnscaled = firstPage.getViewport({ scale: 1 });
        const estRatio = firstUnscaled.height / Math.max(1, firstUnscaled.width);
        const estWidth = Math.floor(availWidth * zoom);
        const estHeight = Math.floor(estWidth * estRatio);

        const pageNodes = new Map<number, { wrapper: HTMLDivElement; canvas: HTMLCanvasElement }>();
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
            // Keep placeholder intact on cancel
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

        void renderPage(1);
        if (pdfDoc.numPages >= 2) void renderPage(2);

        if (typeof IntersectionObserver !== 'undefined') {
          const recycleOffscreen = pdfDoc.numPages > 12;
          observer = new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const pageNum = Number((entry.target as HTMLElement).dataset.pageNum || '0');
                if (!pageNum) continue;
                if (entry.isIntersecting) void renderPage(pageNum);
                else if (recycleOffscreen && pageNum > 2) releasePage(pageNum);
              }
            },
            { root: scrollRoot, rootMargin: '800px 0px' }
          );
          for (const { wrapper } of pageNodes.values()) observer.observe(wrapper);
        } else {
          for (let i = 1; i <= Math.min(pdfDoc.numPages, 12); i++) void renderPage(i);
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
  }, [useNativeEngine, pdfBytes, zoom]);

  const handleBookmarkClick = () => {
    if (!onToggleBookmark) return;
    onToggleBookmark(doc);
    showToast(isBookmarked ? 'Bookmark removed.' : 'Bookmarked online (0 MB phone storage).');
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

  const nativeDisplayWidth = Math.max(280, Math.min(920, viewportWidth - 20)) * zoom;
  const nativeRenderPx = Math.min(1800, Math.max(720, Math.round(nativeDisplayWidth * Math.min(window.devicePixelRatio || 1, 1.8))));

  const nativePages = useMemo(() => {
    if (!nativeInfo?.ok || !nativeInfo.pageCount) return [];
    const list: Array<{ index: number; ratio: number }> = [];
    for (let i = 0; i < nativeInfo.pageCount; i++) {
      list.push({
        index: i,
        ratio: nativeInfo.ratios?.[i] || nativeInfo.defaultRatio || 1.414,
      });
    }
    return list;
  }, [nativeInfo]);

  const isZoomable = status === 'canvas' || status === 'native';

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
          <div className="flex items-center gap-1.5">
            <h2 id="viewer-heading" className="truncate text-sm font-semibold text-[#181C24]">
              {doc.title}
            </h2>
          </div>
          <p className="truncate text-[11px] text-[#6E7684]">
            {doc.board} · {kindLabel}
            {doc.paperCode ? ` · CODE ${doc.paperCode}` : ''}
            {pageCount > 0 ? ` · ${pageCount} pages` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isZoomable && (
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
                onClick={() => setZoom((z) => Math.min(2.25, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {onToggleBookmark ? (
            <button
              type="button"
              onClick={handleBookmarkClick}
              aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark online'}
              title={isBookmarked ? 'Bookmarked (0 MB phone storage)' : 'Bookmark online'}
              className={`rp-press inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium whitespace-nowrap ${
                isBookmarked
                  ? 'bg-[#1C5A3C] text-white'
                  : 'bg-[#051A4B] text-white hover:bg-[#0B2A70]'
              }`}
            >
              {isBookmarked ? (
                <BookmarkCheck className="h-3.5 w-3.5" />
              ) : (
                <Bookmark className="h-3.5 w-3.5" />
              )}
              <span className={isZoomable ? 'hidden sm:inline' : ''}>
                {isBookmarked ? 'Saved' : 'Bookmark'}
              </span>
            </button>
          ) : (
            !useNativeEngine &&
            status !== 'direct' && (
              <a
                href={downloadUrl}
                target={isLocal ? undefined : '_blank'}
                rel={isLocal ? undefined : 'noopener noreferrer'}
                download={isLocal ? true : undefined}
                aria-label="Open PDF"
                className="inline-flex h-8 items-center gap-1 rounded-md bg-[#051A4B] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#0B2A70] whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className={isZoomable ? 'hidden sm:inline' : ''}>Open</span>
              </a>
            )
          )}

          <button
            type="button"
            onClick={() => {
              if (useNativeEngine && status === 'loading') {
                cancelNativePdfDownload(doc.url);
              }
              onClose();
            }}
            aria-label="Close PDF viewer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Inline Toast */}
      {toast && (
        <div
          role="status"
          className="bg-[#1C5A3C] px-4 py-2 text-center text-xs font-medium text-white"
        >
          {toast}
        </div>
      )}

      {/* Viewer Body */}
      <div ref={viewerScrollRef} className="relative flex-1 overflow-auto bg-[#2D3138] sm:rounded-b-lg">
        {status === 'loading' && (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-white">
            <Loader2 className="h-9 w-9 animate-spin text-[#D8B256]" />
            <div className="w-full max-w-xs space-y-2">
              <p className="text-sm font-semibold">
                {useNativeEngine ? 'Streaming online inside RajPaper…' : 'Loading official PDF…'}
              </p>
              <p className="text-xs text-[#C9C0B2]">
                {useNativeEngine
                  ? dlLoaded > 0
                    ? `${formatFileSize(dlLoaded)}${dlTotal > 0 ? ` / ${formatFileSize(dlTotal)}` : ''} · ${doc.board === 'RSSB' ? 'Cloud Mirror / RSSB' : sourceHost}`
                    : doc.board === 'RSSB'
                      ? 'Checking Cloud Mirror / rssb.rajasthan.gov.in'
                      : `Connecting to ${sourceHost}`
                  : `Fetching directly from ${sourceHost}`}
              </p>
              {useNativeEngine && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full rounded-full bg-[#D8B256] transition-[width] duration-150 ${
                      dlPercent < 0 ? 'w-1/2 animate-pulse' : ''
                    }`}
                    style={dlPercent >= 0 ? { width: `${Math.max(4, Math.min(100, dlPercent))}%` } : undefined}
                  />
                </div>
              )}
              {useNativeEngine && dlPercent >= 0 && (
                <p className="font-mono text-[11px] font-semibold text-[#D8B256] tabular-nums">
                  {dlPercent}%
                </p>
              )}
              {useNativeEngine && (
                <p className="text-[11px] text-[#9BA3B2]">
                  Temp cache PDF close karte hi auto-clear ho jata hai — phone storage nahi bharta.
                </p>
              )}
            </div>
            {useNativeEngine && (
              <button
                type="button"
                onClick={() => {
                  cancelNativePdfDownload(doc.url);
                  onClose();
                }}
                className="rp-press mt-1 inline-flex h-9 items-center rounded-lg border border-white/25 bg-white/10 px-4 text-xs font-medium text-white hover:bg-white/20"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {/* Native Android PdfRenderer Page Stack (100% in-app, 0ms offline, lazy loading + auto fallback) */}
        {status === 'native' && nativePages.length > 0 && (
          <div className="min-h-full overflow-x-auto px-2 py-3 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
            {nativePages.map((pg) => (
              <NativePdfPage
                key={`${doc.url}-${pg.index}-${nativeRenderPx}`}
                url={doc.url}
                title={doc.title}
                pageIndex={pg.index}
                totalPages={nativePages.length}
                displayWidth={nativeDisplayWidth}
                renderPx={nativeRenderPx}
                ratio={pg.ratio}
                scrollRoot={viewerScrollRef.current}
                preferDataUrl={preferDataUrl}
                onFallbackTriggered={() => setPreferDataUrl(true)}
              />
            ))}
          </div>
        )}

        {/* pdfjs-dist Canvas pages container (Path B: local uploads / web) */}
        <div
          ref={pagesContainerRef}
          className={`min-h-full overflow-x-auto px-2 py-3 ${status === 'canvas' ? 'block' : 'hidden'}`}
        />

        {/* Clean Web Browser Direct-Open Card (only for web browsers, never shown inside APK) */}
        {status === 'direct' && (
          <div className="flex h-full items-center justify-center bg-[#F5F2EC] p-5 sm:p-8">
            <div className="w-full max-w-md rounded-xl border border-[#E3DDD3] bg-white p-6 text-center shadow-sm">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#051A4B]/10 text-[#051A4B]">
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
                Web browser me <span className="font-medium text-[#181C24]">{sourceHost}</span>{' '}
                iframe block karta hai. <strong>RajPaper APK</strong> me har PDF download aur open
                seedha app ke andar offline hota hai.
              </p>

              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#051A4B] px-5 text-sm font-medium text-white hover:bg-[#0B2A70]"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Official PDF</span>
                </a>
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-[#C9C0B2] bg-white px-4 text-sm font-medium text-[#181C24] hover:border-[#051A4B] hover:text-[#051A4B]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download</span>
                </a>
              </div>

              <div className="mt-4 flex items-center justify-center gap-4 border-t border-[#E3DDD3] pt-3.5 text-xs">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center gap-1.5 font-medium text-[#555E6B] hover:text-[#051A4B]"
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
                  className="inline-flex items-center gap-1.5 font-medium text-[#555E6B] hover:text-[#051A4B]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry Preview</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-white">
            <div className="max-w-sm space-y-2">
              <p className="text-sm font-semibold">PDF online open nahi ho paya</p>
              <p className="text-xs leading-relaxed text-[#D6CEC2]">
                {errorMsg || 'Official website abhi slow ya unreachable hai. Retry ya In-App Browser try karein.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setAttempt((a) => a + 1)}
                className="rp-press inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#D8B256] px-4 text-xs font-semibold text-[#051A4B] hover:brightness-95"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Inside App</span>
              </button>
              <button
                type="button"
                onClick={() => void openInAppBrowser(doc.url)}
                className="rp-press inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/30 bg-white/15 px-4 text-xs font-semibold text-white hover:bg-white/25"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open in In-App Browser</span>
              </button>
              {doc.board === 'RSSB' && (
                <button
                  type="button"
                  onClick={() => void openInAppBrowser('https://rssb.rajasthan.gov.in/oldpapers')}
                  className="rp-press inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#D8B256]/60 bg-[#051A4B] px-4 text-xs font-semibold text-[#D8B256] hover:bg-[#0B2A70]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>RSSB Official Portal</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] text-[#9BA3B2] underline underline-offset-2 hover:text-white"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
