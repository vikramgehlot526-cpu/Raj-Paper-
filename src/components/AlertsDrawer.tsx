import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Download,
  Eye,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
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
  onDismissAlert: (id: string) => void;
  onClearAllAlerts: () => void;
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

interface SwipeableAlertCardProps {
  item: PaperNotification;
  savedUrls?: Set<string>;
  onViewPdf: (doc: ViewerDocument) => void;
  onDownloadInApp?: (doc: ViewerDocument) => void;
  onDismiss: (id: string) => void;
}

function SwipeableAlertCard({
  item,
  savedUrls,
  onViewPdf,
  onDownloadInApp,
  onDismiss,
}: SwipeableAlertCardProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState(false);

  const startRef = useRef<{ x: number; y: number; time: number; locked: 'x' | 'y' | null } | null>(
    null
  );
  const cardRef = useRef<HTMLElement | null>(null);

  const triggerDismiss = (direction: 1 | -1) => {
    if (removing) return;
    setRemoving(true);
    setDragging(false);
    setOffsetX(direction * 420);
    window.setTimeout(() => {
      onDismiss(item.id);
    }, 190);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (removing) return;
    // Ignore drags starting directly on action buttons so taps stay instant
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a')) return;
    startRef.current = { x: e.clientX, y: e.clientY, time: Date.now(), locked: null };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const start = startRef.current;
    if (!start || removing) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        start.locked = 'x';
        setDragging(true);
        try {
          cardRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
      } else {
        start.locked = 'y';
        return;
      }
    }

    if (start.locked === 'x') {
      setOffsetX(dx);
    }
  };

  const finishDrag = (e?: React.PointerEvent<HTMLElement>) => {
    const start = startRef.current;
    startRef.current = null;
    if (e && cardRef.current?.hasPointerCapture?.(e.pointerId)) {
      try {
        cardRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
    if (!start || start.locked !== 'x' || removing) {
      setDragging(false);
      return;
    }

    const dx = offsetX;
    const dt = Math.max(1, Date.now() - start.time);
    const velocity = Math.abs(dx) / dt; // px/ms

    if (Math.abs(dx) >= 88 || (Math.abs(dx) >= 42 && velocity > 0.45)) {
      triggerDismiss(dx >= 0 ? 1 : -1);
    } else {
      setDragging(false);
      setOffsetX(0);
    }
  };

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

  const progress = Math.min(1, Math.abs(offsetX) / 160);
  const bgOpacity = Math.min(1, Math.abs(offsetX) / 48);

  return (
    <div
      className={`relative overflow-hidden rounded-xl transition-[max-height,margin,opacity] duration-200 ${
        removing ? 'max-h-0 opacity-0 !mt-0' : 'max-h-[260px]'
      }`}
    >
      {/* Clean reveal background shown only while swiping left or right */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 flex items-center rounded-xl bg-[#9A4B26] px-4 text-white transition-opacity ${
          offsetX >= 0 ? 'justify-start' : 'justify-end'
        }`}
        style={{ opacity: bgOpacity }}
      >
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <Trash2 className="h-4 w-4" />
          <span>Remove</span>
        </div>
      </div>

      <article
        ref={cardRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          opacity: removing ? 0 : 1 - progress * 0.35,
          transition: dragging ? 'none' : 'transform 190ms ease-out, opacity 190ms ease-out',
          touchAction: 'pan-y',
        }}
        className="relative rounded-xl border border-[#E3DDD3] bg-white p-3 space-y-2 select-none"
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
    </div>
  );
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
  onDismissAlert,
  onClearAllAlerts,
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
          <div className="flex items-center gap-2 min-w-0">
            <BellRing className="h-4 w-4 text-[#051A4B] shrink-0" />
            <div className="min-w-0">
              <h2 id="alerts-heading" className="text-sm font-semibold text-[#181C24]">
                New Paper &amp; Key Alerts
              </h2>
              <p className="truncate text-[11px] text-[#6E7684]">
                Auto-checks RSSB &amp; RPSC · Last: {formatTimeAgo(lastCheckedAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAllAlerts}
                className="h-8 rounded-md px-2 text-[11px] font-medium text-[#9A4B26] hover:bg-[#9A4B26]/10"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close alerts"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#555E6B] hover:bg-[#F2EFE9]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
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
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#C9C0B2] bg-white px-2.5 text-[11px] font-medium text-[#181C24] hover:border-[#051A4B] disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Checking…' : 'Check Now'}</span>
            </button>

            {pushSubscribed && (
              <button
                type="button"
                onClick={onSendTest}
                disabled={pushBusy}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#051A4B]/30 bg-[#051A4B]/5 px-2.5 text-[11px] font-medium text-[#051A4B] hover:bg-[#051A4B]/10 disabled:opacity-60"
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

        {/* Feed of Newly Uploaded Official PDFs (Swipe Left or Right to Remove Instantly) */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] space-y-2">
          {items.length > 0 && (
            <p className="px-1 text-[10.5px] font-medium text-[#6E7684]">
              Swipe any alert left or right to remove immediately
            </p>
          )}

          {items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#C9C0B2] bg-white px-4 py-8 text-center text-xs text-[#6E7684]">
              No pending alerts right now.
            </div>
          ) : (
            items.map((item) => (
              <SwipeableAlertCard
                key={item.id}
                item={item}
                savedUrls={savedUrls}
                onViewPdf={onViewPdf}
                onDownloadInApp={onDownloadInApp}
                onDismiss={onDismissAlert}
              />
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
