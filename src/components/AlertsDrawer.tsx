import { Bell, BellOff, BellRing, Check, CheckCircle2, Download, Eye, RefreshCw, X } from 'lucide-react';
import type { PaperNotification, ViewerDocument } from '../../shared/types.ts';
import { hasNativePdfEngine, isNativeAndroidApp } from '../lib/native.ts';

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  items: PaperNotification[];
  lastCheckedAt: string | null;
  subscriberCount: number;
  pushSupported: boolean;
  pushSubscribed: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  pushBusy: boolean;
  pushMessage: string | null;
  syncing: boolean;
  savedUrls?: Set<string>;
  onTogglePush: () => void;
  onSendTest: () => void;
  onSyncNow: () => void;
  onViewPdf: (doc: ViewerDocument) => void;
  onDownloadInApp?: (doc: ViewerDocument) => void;
}

function formatTimeAgo(iso: string | null): string {
  if (!iso) return 'Not checked yet';
  const diffMin = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(diffMin) || diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function AlertsDrawer({
  open,
  onClose,
  items,
  lastCheckedAt,
  subscriberCount,
  pushSupported,
  pushSubscribed,
  pushPermission,
  pushBusy,
  pushMessage,
  syncing,
  savedUrls,
  onTogglePush,
  onSendTest,
  onSyncNow,
  onViewPdf,
  onDownloadInApp,
}: AlertsDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#181C24]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="alerts-heading"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#E3DDD3] bg-[#F9F7F3] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E3DDD3] bg-white px-4 py-3.5">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[#1B365D]" />
            <div>
              <h2 id="alerts-heading" className="text-sm font-semibold text-[#181C24]">
                New Paper &amp; Key Alerts
              </h2>
              <p className="text-[11px] text-[#6E7684]">
                Auto-checks RSSB &amp; RPSC every 30 min · Last: {formatTimeAgo(lastCheckedAt)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close alerts"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#555E6B] hover:bg-[#F2EFE9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Push Notification Controls */}
        <div className="border-b border-[#E3DDD3] bg-white px-4 py-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#181C24]">
                Android / Browser Push Notifications
              </div>
              <p className="text-[11px] text-[#6E7684]">
                {!pushSupported
                  ? 'Push alerts require Chrome/Edge on Android or desktop.'
                  : pushPermission === 'denied'
                    ? 'Notifications blocked in browser settings.'
                    : pushSubscribed
                      ? `Enabled on this device${subscriberCount > 0 ? ` · ${subscriberCount} active` : ''}`
                      : 'Get notified whenever a new official PDF uploads.'}
              </p>
            </div>

            {pushSupported && pushPermission !== 'denied' && (
              <button
                type="button"
                onClick={onTogglePush}
                disabled={pushBusy}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  pushSubscribed
                    ? 'border border-[#C9C0B2] bg-[#F2EFE9] text-[#181C24] hover:border-[#9A4B26]'
                    : 'bg-[#1C5A3C] text-white hover:bg-[#15452E]'
                }`}
              >
                {pushSubscribed ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                <span>{pushBusy ? 'Wait…' : pushSubscribed ? 'Turn Off' : 'Enable'}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={syncing}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#C9C0B2] bg-white px-2.5 text-[11px] font-medium text-[#181C24] hover:border-[#1B365D] disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Checking…' : 'Check Now'}</span>
            </button>

            {pushSubscribed && (
              <button
                type="button"
                onClick={onSendTest}
                disabled={pushBusy}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#1B365D]/30 bg-[#1B365D]/5 px-2.5 text-[11px] font-medium text-[#1B365D] hover:bg-[#1B365D]/10 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>Send Test Notification</span>
              </button>
            )}
          </div>

          {pushMessage && (
            <p className="rounded border border-[#E3DDD3] bg-[#F6F3ED] px-2.5 py-1.5 text-[11px] text-[#181C24]">
              {pushMessage}
            </p>
          )}
        </div>

        {/* Feed of Newly Uploaded Official PDFs */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#C9C0B2] bg-white px-4 py-8 text-center text-xs text-[#6E7684]">
              No new official uploads recorded yet.
            </div>
          ) : (
            items.map((item) => {
              const isRpsc = item.board === 'RPSC';
              const badgeColor = isRpsc ? 'bg-[#1B365D]/10 text-[#1B365D]' : 'bg-[#9A4B26]/10 text-[#9A4B26]';
              const kindText =
                item.docKind === 'final'
                  ? 'Final Key'
                  : item.docKind === 'prov'
                    ? 'Prov. Key'
                    : 'Master Paper';

              return (
                <article
                  key={item.id}
                  className="rounded-lg border border-[#E3DDD3] bg-white p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badgeColor}`}>
                          {item.board}
                        </span>
                        <span className="rounded border border-[#D6CEC2] bg-[#F6F3ED] px-1.5 py-0.5 text-[10px] font-medium text-[#181C24]">
                          {kindText}
                        </span>
                        {item.paperCode && (
                          <span className="font-mono text-[10px] font-semibold text-[#555E6B]">
                            CODE {item.paperCode}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1 text-[13px] font-semibold leading-snug text-[#181C24]">
                        {item.familyName} ({item.year})
                      </h3>
                      <p className="text-[11px] text-[#555E6B]">{item.paperLabel}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[#6E7684]">
                      {formatTimeAgo(item.detectedAt)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onViewPdf({
                          title: `${item.familyName} — ${item.paperLabel}`,
                          subtitle: `${item.year}`,
                          board: item.board,
                          docKind: item.docKind,
                          url: item.url,
                          paperCode: item.paperCode,
                        })
                      }
                      className="inline-flex h-7 items-center gap-1 rounded bg-[#051A4B] px-2.5 text-[11px] font-medium text-white hover:bg-[#0B2A70]"
                    >
                      <Eye className="h-3 w-3" />
                      <span>View PDF</span>
                    </button>
                    {onDownloadInApp && (hasNativePdfEngine() || isNativeAndroidApp()) ? (
                      <button
                        type="button"
                        onClick={() => {
                          const docPayload: ViewerDocument = {
                            title: `${item.familyName} — ${item.paperLabel}`,
                            subtitle: `${item.year}`,
                            board: item.board,
                            docKind: item.docKind,
                            url: item.url,
                            paperCode: item.paperCode,
                          };
                          if (savedUrls?.has(item.url)) {
                            onViewPdf(docPayload);
                          } else {
                            onDownloadInApp(docPayload);
                          }
                        }}
                        className={`inline-flex h-7 items-center gap-1 rounded px-2.5 text-[11px] font-medium ${
                          savedUrls?.has(item.url)
                            ? 'bg-[#1C5A3C] text-white'
                            : 'border border-[#C9C0B2] bg-white text-[#181C24] hover:border-[#181C24]'
                        }`}
                      >
                        {savedUrls?.has(item.url) ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Saved</span>
                          </>
                        ) : (
                          <>
                            <Download className="h-3 w-3" />
                            <span>Download</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded border border-[#C9C0B2] bg-white px-2.5 text-[11px] font-medium text-[#181C24] hover:border-[#181C24]"
                      >
                        <Download className="h-3 w-3" />
                        <span>Download</span>
                      </a>
                    )}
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
