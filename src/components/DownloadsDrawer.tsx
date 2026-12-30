import { Check, CheckCircle2, Download, Eye, FolderDown, HardDrive, Loader2, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ViewerDocument } from '../../shared/types.ts';
import { formatFileSize } from '../lib/api.ts';
import type { NativeExportResult, NativeOfflinePdfItem } from '../lib/native.ts';

interface DownloadsDrawerProps {
  open: boolean;
  isNativeEngine: boolean;
  items: NativeOfflinePdfItem[];
  onClose: () => void;
  onViewPdf: (doc: ViewerDocument) => void;
  onExportCopy: (item: NativeOfflinePdfItem) => Promise<NativeExportResult>;
  onDelete: (url: string) => void;
  onOpenUpload: () => void;
}

function formatSavedTime(ts: number): string {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function DownloadsDrawer({
  open,
  isNativeEngine,
  items,
  onClose,
  onViewPdf,
  onExportCopy,
  onDelete,
  onOpenUpload,
}: DownloadsDrawerProps) {
  const [exportingUrl, setExportingUrl] = useState<string | null>(null);
  const [exportedUrls, setExportedUrls] = useState<Record<string, boolean>>({});
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setStatusBanner(null);
      setExportingUrl(null);
    }
    return () => {
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    };
  }, [open]);

  if (!open) return null;

  const totalBytes = items.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);

  const handleSaveTap = async (item: NativeOfflinePdfItem) => {
    if (exportingUrl) return;
    setExportingUrl(item.url);
    setStatusBanner(null);
    try {
      const res = await onExportCopy(item);
      if (res.ok) {
        setExportedUrls((prev) => ({ ...prev, [item.url]: true }));
        setStatusBanner({
          ok: true,
          text: res.path
            ? `Saved to ${res.path}`
            : 'Saved to Phone Downloads/RajPaper!',
        });
      } else {
        setStatusBanner({
          ok: false,
          text: res.error || 'Downloads folder me save nahi ho paya.',
        });
      }
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = window.setTimeout(() => setStatusBanner(null), 4500);
    } finally {
      setExportingUrl(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#051A4B]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="downloads-heading"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#E3DDD3] bg-[#F9F7F3] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E3DDD3] bg-white px-4 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#051A4B] text-[#D8B256]">
              <FolderDown className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 id="downloads-heading" className="text-sm font-semibold text-[#181C24]">
                Saved &amp; Offline PDFs
              </h2>
              <p className="text-[11px] text-[#6E7684] tabular-nums">
                {items.length} file{items.length === 1 ? '' : 's'}
                {totalBytes > 0 ? ` · ${formatFileSize(totalBytes)} in app` : ' · Opens offline inside APK'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close saved PDFs"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#555E6B] hover:bg-[#F2EFE9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Info Banner + Quick Upload */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E3DDD3] bg-[#F5F2EC] px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-[#555E6B] min-w-0">
            <HardDrive className="h-3.5 w-3.5 shrink-0 text-[#051A4B]" />
            <span className="truncate">
              {isNativeEngine
                ? 'Every downloaded PDF stays & opens inside RajPaper.'
                : 'Available inside RajPaper Android APK for offline reading.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenUpload();
            }}
            className="rp-press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#051A4B]/20 bg-white px-2.5 text-[11px] font-medium text-[#051A4B] hover:bg-[#051A4B] hover:text-white"
          >
            <Upload className="h-3 w-3" />
            <span>Upload</span>
          </button>
        </div>

        {/* Inline Save Status Banner (always visible inside drawer!) */}
        {statusBanner && (
          <div
            role="status"
            className={`flex items-center justify-between gap-2 border-b px-4 py-2 text-xs font-medium ${
              statusBanner.ok
                ? 'border-[#1C5A3C]/20 bg-[#EBF5EE] text-[#1C5A3C]'
                : 'border-[#9A4B26]/20 bg-[#FDF2EC] text-[#9A4B26]'
            }`}
          >
            <span className="truncate">{statusBanner.text}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              aria-label="Dismiss message"
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C9C0B2] bg-white px-5 py-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#051A4B]/8 text-[#051A4B]">
                <Download className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-semibold text-[#181C24]">
                Abhi koi PDF saved nahi hai
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#6E7684]">
                {isNativeEngine
                  ? 'Kisi bhi exam paper par tap ya Download icon dabayein — wo seedha RajPaper app ke andar save hokar offline khulega.'
                  : 'RajPaper.apk me aap jo bhi official paper open ya download karenge, wo yahan offline save milega.'}
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isRpsc = item.board === 'RPSC';
              const badgeColor = isRpsc
                ? 'bg-[#051A4B]/10 text-[#051A4B]'
                : 'bg-[#9A4B26]/10 text-[#9A4B26]';
              const kindText =
                item.docKind === 'final'
                  ? 'Final Key'
                  : item.docKind === 'prov'
                    ? 'Prov. Key'
                    : 'Master Paper';

              return (
                <article
                  key={item.url}
                  className="rounded-2xl border border-[#E3DDD3] bg-white p-3.5 shadow-[0_1px_2px_rgba(5,26,75,0.04)] space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${badgeColor}`}>
                          {item.board}
                        </span>
                        <span className="rounded-md border border-[#D6CEC2] bg-[#F6F3ED] px-1.5 py-0.5 text-[10px] font-medium text-[#181C24]">
                          {kindText}
                        </span>
                        {item.paperCode && (
                          <span className="font-mono text-[10px] font-semibold text-[#555E6B]">
                            CODE {item.paperCode}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#1C5A3C]">
                          <CheckCircle2 className="h-3 w-3" />
                          Offline
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-[13px] font-semibold leading-snug text-[#181C24]">
                        {item.title}
                      </h3>
                      <p className="mt-0.5 font-mono text-[10px] text-[#6E7684] tabular-nums">
                        {item.pageCount > 0 ? `${item.pageCount} pages · ` : ''}
                        {formatFileSize(item.sizeBytes)}
                        {item.savedAt ? ` · ${formatSavedTime(item.savedAt)}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onViewPdf({
                          title: item.title,
                          subtitle: String(item.year || ''),
                          board: item.board,
                          docKind: item.docKind,
                          url: item.url,
                          paperCode: item.paperCode || undefined,
                        })
                      }
                      className="rp-press inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#051A4B] px-3 text-[11.5px] font-medium text-white hover:bg-[#0B2A70]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Open in App</span>
                    </button>
                    {isNativeEngine && (
                      <button
                        type="button"
                        disabled={exportingUrl === item.url}
                        onClick={() => void handleSaveTap(item)}
                        title="Save a copy to Phone Downloads/RajPaper"
                        aria-label="Save copy to Downloads"
                        className={`rp-press inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                          exportedUrls[item.url]
                            ? 'border-[#1C5A3C]/40 bg-[#EBF5EE] text-[#1C5A3C]'
                            : 'border-[#C9C0B2] bg-white text-[#181C24] hover:border-[#051A4B]'
                        } ${exportingUrl === item.url ? 'opacity-70' : ''}`}
                      >
                        {exportingUrl === item.url ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Saving…</span>
                          </>
                        ) : exportedUrls[item.url] ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Saved</span>
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" />
                            <span>Save</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(item.url)}
                      aria-label="Remove offline PDF"
                      title="Delete from app storage"
                      className="rp-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E3DDD3] bg-white text-[#6E7684] hover:border-[#9A4B26]/40 hover:text-[#9A4B26]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
