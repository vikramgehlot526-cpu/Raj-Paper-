import { Bell, CheckCircle2, FolderDown, RefreshCw, Search, Upload, X } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ArchiveResponse,
  BoardType,
  ExamGroup,
  PaperNotification,
  UploadDocKind,
  ViewerDocument,
} from '../shared/types.ts';
import { AlertsDrawer } from './components/AlertsDrawer.tsx';
import { AppSplashScreen } from './components/AppSplashScreen.tsx';
import { DownloadsDrawer } from './components/DownloadsDrawer.tsx';
import { ExamGroupCard } from './components/ExamGroupCard.tsx';
import { MobileBottomNav, type NavTab } from './components/MobileBottomNav.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PdfViewerModal } from './components/PdfViewerModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import {
  deleteLocalPdf,
  fetchArchive,
  fetchNotifications,
  fetchVapidPublicKey,
  sendTestPush,
  subscribePush,
  syncArchive,
  unsubscribePush,
  uploadLocalPdf,
} from './lib/api.ts';
import {
  isPushSupported,
  registerAppServiceWorker,
  urlBase64ToUint8Array,
} from './lib/pwa.ts';
import {
  deleteOfflinePdf,
  exportNativeSavedCopyAsync,
  getOfflinePdfList,
  hasNativeLocalNotifications,
  hasNativePdfEngine,
  isNativeAndroidApp,
  requestNativeNotificationPermission,
  sendNativeLocalNotification,
  startNativePdfDownload,
  subscribeNativeDownloadEvents,
  type NativeOfflinePdfItem,
} from './lib/native.ts';
import { getLastClientSyncAt } from './lib/liveClientSync.ts';

type ViewMode = 'BOTH' | 'RPSC' | 'RSSB';

export default function App() {
  const [data, setData] = useState<ArchiveResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('BOTH');
  const [pairedOnly, setPairedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [visibleLimits, setVisibleLimits] = useState<{ RPSC: number; RSSB: number }>({
    RPSC: 18,
    RSSB: 18,
  });
  const [viewerDoc, setViewerDoc] = useState<ViewerDocument | null>(null);

  // In-APK offline saved PDFs vault
  const [nativePdfEngine] = useState(() => hasNativePdfEngine());
  const [showDownloads, setShowDownloads] = useState(false);
  const [savedItems, setSavedItems] = useState<NativeOfflinePdfItem[]>(() =>
    hasNativePdfEngine() ? getOfflinePdfList() : []
  );
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);
  const savedUrlSet = useMemo(() => new Set(savedItems.map((i) => i.url)), [savedItems]);

  const refreshSavedItems = useCallback(() => {
    if (!hasNativePdfEngine()) return;
    setSavedItems(getOfflinePdfList());
  }, []);

  // Alerts & Web Push state
  const [showAlerts, setShowAlerts] = useState(false);
  const [alerts, setAlerts] = useState<PaperNotification[]>([]);
  const [alertsCheckedAt, setAlertsCheckedAt] = useState<string | null>(null);
  const [subscriberCount, setSubscriberCount] = useState(0);
  const [seenAlertsCount, setSeenAlertsCount] = useState<number>(() => {
    const raw = Number(localStorage.getItem('rajpaper_seen_alerts') || '0');
    return Number.isFinite(raw) ? raw : 0;
  });
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('rajpaper_dismissed_alerts') || '[]');
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const dismissedAlertSet = useMemo(() => new Set(dismissedAlertIds), [dismissedAlertIds]);
  const visibleAlerts = useMemo(
    () => alerts.filter((a) => !dismissedAlertSet.has(a.id)),
    [alerts, dismissedAlertSet]
  );
  const [nativeNotifSupported] = useState(() => hasNativeLocalNotifications());
  const [pushSupported] = useState(() => hasNativeLocalNotifications() || isPushSupported());
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    hasNativeLocalNotifications()
      ? 'default'
      : isPushSupported()
        ? Notification.permission
        : 'unsupported'
  );
  const [pushSubscribed, setPushSubscribed] = useState(() =>
    hasNativeLocalNotifications()
      ? localStorage.getItem('rajpaper_native_notifs') === '1'
      : false
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  // Upload modal state
  const [showUpload, setShowUpload] = useState(false);
  const [uBoard, setUBoard] = useState<BoardType>('RPSC');
  const [uExam, setUExam] = useState('');
  const [uLabel, setULabel] = useState('');
  const [uCode, setUCode] = useState('');
  const [uYear, setUYear] = useState('2026');
  const [uKind, setUKind] = useState<UploadDocKind>('final');
  const [uFile, setUFile] = useState<File | null>(null);
  const [uError, setUError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadArchive = useCallback(async () => {
    setError(null);
    try {
      const res = await fetchArchive({ q: search, pairedOnly });
      setData(res);
      // Expand first 2 exam groups of each section by default once loaded
      setExpandedKeys((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const next: Record<string, boolean> = {};
        for (const g of res.rpsc.slice(0, 2)) next[g.examKey] = true;
        for (const g of res.rssb.slice(0, 3)) next[g.examKey] = true;
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load archive.');
    } finally {
      setLoading(false);
    }
  }, [search, pairedOnly]);

  useEffect(() => {
    const t = window.setTimeout(loadArchive, search ? 150 : 0);
    return () => window.clearTimeout(t);
  }, [loadArchive, search]);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await fetchNotifications();
      setAlerts(res.items);
      setAlertsCheckedAt(res.lastCheckedAt);
      setSubscriberCount(res.subscriberCount);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  // Check existing Web Push subscription status & deep links from push notification clicks
  useEffect(() => {
    if (!nativeNotifSupported && isPushSupported()) {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setPushSubscribed(Boolean(sub)))
        .catch(() => undefined);
    }

    const sp = new URLSearchParams(window.location.search);
    if (sp.get('openAlerts') === '1') {
      setShowAlerts(true);
    }
    const viewPdfUrl = sp.get('viewPdf');
    if (viewPdfUrl) {
      try {
        const parsed = new URL(viewPdfUrl);
        const host = parsed.hostname.toLowerCase();
        const trusted =
          parsed.protocol === 'https:' &&
          (host.endsWith('.rajasthan.gov.in') || host === 'www.educationindialive.com');
        if (trusted) {
          setViewerDoc({
            title: 'Official PDF Document',
            subtitle: 'From alert notification',
            board: host.includes('rpsc') ? 'RPSC' : 'RSSB',
            docKind: 'qp',
            url: parsed.href,
          });
        }
      } catch {
        // Ignore invalid URL
      }
    }
  }, [nativeNotifSupported]);

  // Silent 6-hour auto-sync inside standalone Android APK so new papers & alerts arrive automatically
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
    const lastSync = getLastClientSyncAt();
    if (lastSync && Date.now() - Date.parse(lastSync) < SIX_HOURS_MS) return;

    const timer = window.setTimeout(() => {
      syncArchive()
        .then(async (res) => {
          if (res.added > 0) {
            await Promise.all([loadArchive(), loadAlerts()]);
            if (localStorage.getItem('rajpaper_native_notifs') === '1') {
              await sendNativeLocalNotification({
                title: `${res.added} New RPSC / RSSB Uploads`,
                body: 'New Master Question Paper or Final Answer Key is ready to view inside RajPaper.',
              });
            }
          }
        })
        .catch(() => {
          // Silent background check; manual Sync button reports connectivity errors
        });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [loadArchive, loadAlerts]);

  // Global native download progress + Android hardware back button + in-app link intercept
  useEffect(() => {
    const unsub = subscribeNativeDownloadEvents((evt) => {
      if (evt.status === 'start' || evt.status === 'progress') {
        setDownloadingUrl(evt.url);
      } else if (evt.status === 'done' || evt.status === 'exported') {
        setDownloadingUrl((cur) => (cur === evt.url ? null : cur));
        refreshSavedItems();
        if (evt.status === 'exported') {
          setNotice('PDF saved inside RajPaper app + Downloads/RajPaper.');
        }
      } else if (evt.status === 'error') {
        setDownloadingUrl((cur) => (cur === evt.url ? null : cur));
        setNotice(evt.error || 'PDF download failed. Tap to retry inside app.');
      } else if (evt.status === 'cancelled') {
        setDownloadingUrl((cur) => (cur === evt.url ? null : cur));
      }
    });

    const w = window as unknown as {
      __rpHandleBack?: () => boolean;
      __rpTriggerInAppPdf?: (url: string) => void;
    };
    w.__rpHandleBack = () => {
      if (viewerDoc) {
        setViewerDoc(null);
        return true;
      }
      if (showDownloads) {
        setShowDownloads(false);
        return true;
      }
      if (showAlerts) {
        setShowAlerts(false);
        return true;
      }
      if (showUpload) {
        setShowUpload(false);
        return true;
      }
      return false;
    };
    w.__rpTriggerInAppPdf = (rawUrl: string) => {
      try {
        const parsed = new URL(rawUrl);
        const host = parsed.hostname.toLowerCase();
        if (
          parsed.protocol === 'https:' &&
          (host.endsWith('.rajasthan.gov.in') || host === 'www.educationindialive.com')
        ) {
          setViewerDoc({
            title: 'Official PDF Document',
            subtitle: 'Opened inside RajPaper',
            board: host.includes('rpsc') ? 'RPSC' : 'RSSB',
            docKind: 'qp',
            url: parsed.href,
          });
        }
      } catch {
        // Ignore invalid URL
      }
    };

    return () => {
      unsub();
    };
  }, [viewerDoc, showDownloads, showAlerts, showUpload, refreshSavedItems]);

  const handleDownloadInApp = useCallback(
    (doc: ViewerDocument) => {
      if (!hasNativePdfEngine()) {
        setViewerDoc(doc);
        return;
      }
      const yearMatch = (doc.subtitle || '').match(/\b(20\d{2})\b/);
      const yr = yearMatch ? parseInt(yearMatch[1], 10) : 2026;
      const res = startNativePdfDownload({
        url: doc.url,
        title: doc.title,
        board: doc.board,
        docKind: doc.docKind,
        paperCode: doc.paperCode,
        year: yr,
        savePublicCopy: true,
      });
      if (res === 'cached') {
        setNotice('PDF already saved inside RajPaper & exported to Downloads/RajPaper.');
        refreshSavedItems();
      } else if (res === 'started') {
        setDownloadingUrl(doc.url);
        setNotice('Downloading PDF inside RajPaper…');
      } else if (res === 'blocked') {
        setNotice('Untrusted PDF URL blocked.');
      }
    },
    [refreshSavedItems]
  );

  const handleDeleteOffline = useCallback(
    (url: string) => {
      deleteOfflinePdf(url);
      refreshSavedItems();
      setNotice('Removed PDF from offline app storage.');
    },
    [refreshSavedItems]
  );

  const handleExportOfflineCopy = useCallback(async (item: NativeOfflinePdfItem) => {
    const res = await exportNativeSavedCopyAsync({
      url: item.url,
      title: item.title,
      board: item.board,
      paperCode: item.paperCode,
    });
    setNotice(
      res.ok
        ? res.path
          ? `Copy saved to ${res.path}`
          : 'Copy saved to Phone Downloads/RajPaper!'
        : res.error || 'Downloads folder me save nahi ho paya.'
    );
    return res;
  }, []);

  useEffect(() => {
    if (!viewerDoc && !showUpload && !showAlerts && !showDownloads) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewerDoc(null);
        setShowUpload(false);
        setShowAlerts(false);
        setShowDownloads(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewerDoc, showUpload, showAlerts, showDownloads]);

  const handleOpenAlerts = () => {
    setShowAlerts(true);
    setPushMessage(null);
    setSeenAlertsCount(visibleAlerts.length);
    localStorage.setItem('rajpaper_seen_alerts', String(visibleAlerts.length));
    void loadAlerts();
  };

  const handleDismissAlert = useCallback((id: string) => {
    setDismissedAlertIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev.slice(-499), id];
      try {
        localStorage.setItem('rajpaper_dismissed_alerts', JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
    setSeenAlertsCount((c) => {
      const nextCount = Math.max(0, c - 1);
      localStorage.setItem('rajpaper_seen_alerts', String(nextCount));
      return nextCount;
    });
  }, []);

  const handleClearAllAlerts = useCallback(() => {
    const allIds = alerts.map((a) => a.id);
    setDismissedAlertIds((prev) => {
      const merged = Array.from(new Set([...prev, ...allIds])).slice(-500);
      try {
        localStorage.setItem('rajpaper_dismissed_alerts', JSON.stringify(merged));
      } catch {
        // Ignore quota errors
      }
      return merged;
    });
    setSeenAlertsCount(0);
    localStorage.setItem('rajpaper_seen_alerts', '0');
  }, [alerts]);

  const handleTogglePush = async () => {
    if (!pushSupported || pushBusy) return;
    setPushBusy(true);
    setPushMessage(null);
    try {
      if (nativeNotifSupported) {
        if (pushSubscribed) {
          localStorage.setItem('rajpaper_native_notifs', '0');
          setPushSubscribed(false);
          setPushMessage('Notifications turned off on this Android device.');
          return;
        }
        const perm = await requestNativeNotificationPermission();
        setPushPermission(perm);
        if (perm !== 'granted') {
          setPushMessage('Notification permission denied. Please enable it in Android App Settings.');
          return;
        }
        localStorage.setItem('rajpaper_native_notifs', '1');
        setPushSubscribed(true);
        setPushMessage('Android alerts enabled! Tap Send Test Notification to verify.');
        return;
      }

      const reg = (await registerAppServiceWorker()) || (await navigator.serviceWorker.ready);
      const existing = await reg.pushManager.getSubscription();

      if (existing) {
        await unsubscribePush(existing.endpoint).catch(() => undefined);
        await existing.unsubscribe();
        setPushSubscribed(false);
        setPushMessage('Push alerts turned off for this device.');
        await loadAlerts();
        return;
      }

      const permission = await Notification.requestPermission();
      setPushPermission(permission);
      if (permission !== 'granted') {
        setPushMessage('Notification permission denied. Please allow notifications in browser settings.');
        return;
      }

      const publicKey = await fetchVapidPublicKey();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const result = await subscribePush(sub.toJSON());
      setPushSubscribed(true);
      setSubscriberCount(result.subscriberCount);
      setPushMessage('Push alerts enabled! You will be notified on new official RPSC/RSSB uploads.');
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'Could not update push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    if (!pushSupported || pushBusy) return;
    setPushBusy(true);
    setPushMessage(null);
    try {
      if (nativeNotifSupported) {
        const ok = await sendNativeLocalNotification({
          title: 'RajPaper Alerts Active',
          body: 'New RPSC & RSSB Master Question Papers and Final Answer Keys will notify you here.',
        });
        setPushMessage(
          ok
            ? 'Test notification sent! Check your Android notification bar.'
            : 'Please allow notification permission in Android App Settings.'
        );
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const res = await sendTestPush(sub?.endpoint);
      setPushMessage(
        res.sent > 0
          ? 'Test notification sent! Check your phone/browser notification tray.'
          : 'No active subscription found. Try enabling alerts again.'
      );
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'Failed to send test alert.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setNotice(null);
    try {
      const res = await syncArchive();
      setNotice(
        res.added > 0
          ? `Synced ${res.added} new official paper/key entries.`
          : 'All official RPSC & RSSB entries are up to date.'
      );
      if (nativeNotifSupported && pushSubscribed && res.added > 0) {
        await sendNativeLocalNotification({
          title: `${res.added} New RPSC / RSSB Uploads`,
          body: 'New Master Question Paper or Final Answer Key is ready to view inside RajPaper.',
        });
      }
      await Promise.all([loadArchive(), loadAlerts()]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleUploadSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!uFile) {
      setUError('Please pick a PDF file.');
      return;
    }
    setUError(null);
    setUploading(true);
    try {
      const created = await uploadLocalPdf({
        board: uBoard,
        examName: uExam,
        paperLabel: uLabel,
        paperCode: uCode,
        year: parseInt(uYear, 10) || 2026,
        docKind: uKind,
        file: uFile,
      });
      setExpandedKeys((prev) => ({
        ...prev,
        [`${created.board}::${created.familyName}`]: true,
      }));
      setUExam('');
      setULabel('');
      setUCode('');
      setUFile(null);
      setShowUpload(false);
      setNotice('PDF saved inside its exam group.');
      await loadArchive();
    } catch (err) {
      setUError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteLocal = useCallback(async (id: string) => {
    try {
      await deleteLocalPdf(id);
      setNotice('Uploaded PDF removed.');
      await loadArchive();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not delete.');
    }
  }, [loadArchive]);

  const toggleExam = useCallback((key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const rpscGroups = data?.rpsc ?? [];
  const rssbGroups = data?.rssb ?? [];
  const counts = data?.counts ?? {
    rpscExams: 0,
    rpscRows: 0,
    rpscPairedFinal: 0,
    rpscFiles: 0,
    rssbExams: 0,
    rssbRows: 0,
    rssbPairedFinal: 0,
    rssbFiles: 0,
    totalFiles: 0,
  };

  const isSearching = search.trim().length > 0;

  const renderSection = (
    board: BoardType,
    heading: string,
    subtitle: string,
    groups: ExamGroup[],
    stats: { exams: number; matched: number; files: number }
  ) => {
    const isRpsc = board === 'RPSC';
    const borderTop = isRpsc ? 'border-t-[#051A4B]' : 'border-t-[#9A4B26]';
    const labelColor = isRpsc ? 'text-[#051A4B]' : 'text-[#9A4B26]';

    return (
      <section
        aria-label={`${board} Section`}
        className={`flex flex-col rounded-2xl border border-[#E3DDD3] border-t-4 ${borderTop} bg-[#F5F2EC]/65 p-4 shadow-[0_2px_12px_rgba(5,26,75,0.03)] sm:p-5`}
      >
        <div className="flex flex-wrap items-end justify-between gap-2 pb-3.5 border-b border-[#E3DDD3]">
          <div>
            <div className="flex items-baseline gap-2">
              <h2 className={`font-display text-2xl font-semibold tracking-tight ${labelColor}`}>
                {heading}
              </h2>
              <span className="text-xs font-medium text-[#6E7684] tabular-nums">
                · {groups.length} exam{groups.length === 1 ? '' : 's'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#555E6B]">{subtitle}</p>
          </div>
          <div className="text-right text-[11px] text-[#555E6B] tabular-nums">
            <span className="font-semibold text-[#1C5A3C]">{stats.matched} matched</span>
            <span className="mx-1.5 text-[#C9C0B2]" aria-hidden="true">·</span>
            <span>{stats.files} PDFs</span>
          </div>
        </div>

        <div className="mt-3.5 space-y-3">
          {loading ? (
            [0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex items-center gap-3 rounded-2xl border border-[#E3DDD3] bg-white px-4 py-4"
              >
                <div className="h-11 w-12 animate-pulse rounded-xl bg-[#F2EFE9]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-[#F2EFE9]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#F2EFE9]" />
                </div>
              </div>
            ))
          ) : groups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C9C0B2] bg-white px-4 py-10 text-center text-xs text-[#6E7684]">
              No matching {board} exam found for current filter.
            </div>
          ) : (
            <>
              {(isSearching ? groups : groups.slice(0, visibleLimits[board])).map((group, idx) => (
                <ExamGroupCard
                  key={group.examKey}
                  group={group}
                  index={idx}
                  savedUrls={savedUrlSet}
                  downloadingUrl={downloadingUrl}
                  expanded={isSearching ? true : Boolean(expandedKeys[group.examKey])}
                  onToggle={toggleExam}
                  onViewPdf={setViewerDoc}
                  onDownloadInApp={nativePdfEngine ? handleDownloadInApp : undefined}
                  onDeleteLocal={handleDeleteLocal}
                />
              ))}
              {!isSearching && groups.length > visibleLimits[board] && (
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimits((prev) => ({
                      ...prev,
                      [board]: prev[board] + 24,
                    }))
                  }
                  className="rp-press flex h-11 w-full items-center justify-center rounded-xl border border-[#D6CEC2] bg-white text-xs font-semibold text-[#051A4B] shadow-[0_1px_2px_rgba(5,26,75,0.04)] hover:border-[#051A4B] hover:bg-[#FAF8F4]"
                >
                  Load more {board} exams ({groups.length - visibleLimits[board]} remaining)
                </button>
              )}
            </>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="min-h-screen bg-[#F9F7F3] text-[#181C24]">
      <AppSplashScreen />

      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-30 border-b border-[#E3DDD3] bg-[#F9F7F3] shadow-[0_1px_4px_rgba(5,26,75,0.04)]">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setViewMode('BOTH');
              setSearch('');
              setPairedOnly(false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-[#181C24] whitespace-nowrap shrink-0"
          >
            <img
              src="/brand-logo.png"
              alt="RajPaper"
              className="h-8 w-8 rounded-full object-contain shadow-xs shrink-0"
            />
            <span>RajPaper</span>
          </a>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => {
                refreshSavedItems();
                setShowAlerts(false);
                setShowUpload(false);
                setShowDownloads(true);
              }}
              aria-label="Saved offline PDFs"
              title="Saved & Offline PDFs"
              className="relative hidden md:inline-flex h-9 items-center gap-1.5 rounded-md border border-[#C9C0B2] bg-white px-2.5 text-xs font-medium text-[#181C24] hover:border-[#1C5A3C] hover:text-[#1C5A3C] shrink-0"
            >
              <FolderDown className="h-3.5 w-3.5" />
              <span>Saved</span>
              {savedItems.length > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1C5A3C] px-1 text-[9px] font-bold text-white">
                  {Math.min(99, savedItems.length)}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleOpenAlerts}
              aria-label="New paper alerts and push notifications"
              className="relative hidden md:inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#C9C0B2] bg-white text-[#181C24] hover:border-[#1B365D] hover:text-[#1B365D] shrink-0"
            >
              <Bell className="h-4 w-4" />
              {visibleAlerts.length > seenAlertsCount && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#9A4B26] px-1 text-[9px] font-bold text-white">
                  {Math.min(99, visibleAlerts.length - seenAlertsCount)}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setUError(null);
                setShowUpload(true);
              }}
              aria-label="Upload PDF"
              className="inline-flex md:hidden h-9 w-9 items-center justify-center rounded-md border border-[#C9C0B2] bg-white text-[#051A4B] hover:border-[#051A4B] shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#C9C0B2] bg-white px-2.5 sm:px-3 text-xs font-medium text-[#181C24] hover:border-[#1B365D] hover:text-[#1B365D] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing…' : 'Sync'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUError(null);
                setShowUpload(true);
              }}
              className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-md bg-[#051A4B] px-3 text-xs font-medium text-white hover:bg-[#0B2A70] whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-[1280px] px-4 pt-4 pb-24 sm:px-6 sm:pt-6 md:pb-14">
        {/* Premium Royal Navy Hero Card */}
        <section className="rp-card-enter rp-hero-card rounded-2xl px-5 py-5 text-white shadow-[0_14px_34px_rgba(5,26,75,0.2)] sm:px-7 sm:py-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <div className="rp-gold-line mb-3 h-px w-16 rounded-full" aria-hidden="true" />
              <h1 className="font-display text-2xl font-medium leading-tight tracking-tight text-white sm:text-[32px]">
                RPSC &amp; RSSB Verified Papers &amp; Final Answer Keys
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[#D8E1F0]">
                Master Question Paper, Paper Code &amp; Final Answer Key grouped cleanly by exam,
                year &amp; shift — direct official PDFs, zero read limits.
              </p>
            </div>

            <div className="grid grid-cols-3 divide-x divide-white/15 rounded-xl bg-white/[0.08] py-3 backdrop-blur-xs shrink-0 sm:min-w-[300px]">
              <div className="px-3 text-center sm:px-4">
                <div className="font-display text-xl font-semibold text-white tabular-nums sm:text-2xl">
                  {counts.totalFiles.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[10.5px] font-medium text-[#D8B256]">Official PDFs</div>
              </div>
              <div className="px-3 text-center sm:px-4">
                <div className="font-display text-xl font-semibold text-white tabular-nums sm:text-2xl">
                  {counts.rpscExams}
                </div>
                <div className="mt-0.5 text-[10.5px] font-medium text-[#D8E1F0]">RPSC Exams</div>
              </div>
              <div className="px-3 text-center sm:px-4">
                <div className="font-display text-xl font-semibold text-white tabular-nums sm:text-2xl">
                  {counts.rssbExams}
                </div>
                <div className="mt-0.5 text-[10.5px] font-medium text-[#D8E1F0]">RSSB Exams</div>
              </div>
            </div>
          </div>
        </section>

        {/* Search + Section Switch + Matched Filter */}
        <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#6E7684]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search exam, year, or paper code (e.g. CET 2024, A15, RAS, SI)..."
              aria-label="Search exams and paper codes"
              className="h-12 w-full rounded-xl border border-[#D8D0C4] bg-white pr-10 pl-11 text-sm text-[#181C24] shadow-[0_1px_3px_rgba(5,26,75,0.04)] placeholder:text-[#6E7684] transition-shadow focus:border-[#051A4B] focus:shadow-[0_0_0_3px_rgba(5,26,75,0.08)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-[#6E7684] hover:bg-[#F2EFE9] hover:text-[#181C24]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Board sections"
              className="inline-flex rounded-xl border border-[#E3DDD3] bg-[#F2EFE9] p-1"
            >
              {(
                [
                  { id: 'BOTH', label: 'Both Boards' },
                  { id: 'RPSC', label: `RPSC (${counts.rpscExams})` },
                  { id: 'RSSB', label: `RSSB (${counts.rssbExams})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={viewMode === tab.id}
                  onClick={() => setViewMode(tab.id)}
                  className={`rp-press h-9 rounded-lg px-3 text-xs font-medium whitespace-nowrap ${
                    viewMode === tab.id
                      ? 'bg-[#051A4B] text-white shadow-xs'
                      : 'text-[#555E6B] hover:text-[#181C24]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setPairedOnly((v) => !v)}
              aria-pressed={pairedOnly}
              className={`rp-press inline-flex h-11 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium whitespace-nowrap ${
                pairedOnly
                  ? 'border-[#1C5A3C] bg-[#1C5A3C] text-white shadow-xs'
                  : 'border-[#D8D0C4] bg-white text-[#181C24] hover:border-[#1C5A3C]'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Matched Pairs Only</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="mt-3 flex items-center justify-between gap-3 rounded-md border border-[#E3DDD3] bg-white px-3.5 py-2.5 text-xs text-[#181C24]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
              className="text-[#6E7684] hover:text-[#181C24]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-[#9A4B26]/30 bg-white px-4 py-6 text-center">
            <p className="text-sm text-[#9A4B26]">{error}</p>
            <button
              type="button"
              onClick={loadArchive}
              className="mt-3 inline-flex h-9 items-center rounded-md bg-[#1B365D] px-4 text-xs font-medium text-white"
            >
              Retry
            </button>
          </div>
        )}

        {/* TWO SECTIONS: RPSC & RSSB */}
        <div
          className={`mt-5 grid gap-5 items-start ${
            viewMode === 'BOTH' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {(viewMode === 'BOTH' || viewMode === 'RPSC') &&
            renderSection(
              'RPSC',
              'RPSC Section',
              'Rajasthan Public Service Commission — rpsc.rajasthan.gov.in',
              rpscGroups,
              {
                exams: counts.rpscExams,
                matched: counts.rpscPairedFinal,
                files: counts.rpscFiles,
              }
            )}

          {(viewMode === 'BOTH' || viewMode === 'RSSB') &&
            renderSection(
              'RSSB',
              'RSSB Section',
              'Rajasthan Staff Selection Board — rssb.rajasthan.gov.in',
              rssbGroups,
              {
                exams: counts.rssbExams,
                matched: counts.rssbPairedFinal,
                files: counts.rssbFiles,
              }
            )}
        </div>

        <footer className="mt-8 border-t border-[#E3DDD3] pt-5 text-xs leading-relaxed text-[#6E7684]">
          <p>
            Every Master Paper, Model/Provisional Key, and Final Answer Key link points directly to
            its official <span className="font-mono">.pdf</span> file on{' '}
            <span className="font-mono">rpsc.rajasthan.gov.in</span> or{' '}
            <span className="font-mono">rssb.rajasthan.gov.in</span> — paired strictly by exam
            name, subject, and official paper code. Completely free with zero API quota limits.
          </p>
        </footer>
      </main>

      {/* Unified In-App PDF Viewer (Native Android PdfRenderer inside APK + Web Fallback) */}
      {viewerDoc && (
        <PdfViewerModal
          doc={viewerDoc}
          onClose={() => setViewerDoc(null)}
          onSavedChange={refreshSavedItems}
        />
      )}

      {/* Saved / Offline PDFs Library Drawer (everything stays inside RajPaper.apk) */}
      <DownloadsDrawer
        open={showDownloads}
        isNativeEngine={nativePdfEngine}
        items={savedItems}
        onClose={() => setShowDownloads(false)}
        onViewPdf={(doc) => {
          setShowDownloads(false);
          setViewerDoc(doc);
        }}
        onExportCopy={handleExportOfflineCopy}
        onDelete={handleDeleteOffline}
        onOpenUpload={() => {
          setUError(null);
          setShowUpload(true);
        }}
      />

      {/* Alerts & Web Push Notifications Drawer */}
      <AlertsDrawer
        open={showAlerts}
        onClose={() => setShowAlerts(false)}
        items={visibleAlerts}
        lastCheckedAt={alertsCheckedAt}
        subscriberCount={subscriberCount}
        pushSupported={pushSupported}
        pushSubscribed={pushSubscribed}
        pushPermission={pushPermission}
        pushBusy={pushBusy}
        pushMessage={pushMessage}
        syncing={syncing}
        savedUrls={savedUrlSet}
        onTogglePush={handleTogglePush}
        onSendTest={handleSendTestPush}
        onSyncNow={handleSync}
        onViewPdf={(doc) => {
          setShowAlerts(false);
          setViewerDoc(doc);
        }}
        onDownloadInApp={nativePdfEngine ? handleDownloadInApp : undefined}
        onDismissAlert={handleDismissAlert}
        onClearAllAlerts={handleClearAllAlerts}
      />

      <OfflineIndicator />

      <MobileBottomNav
        activeTab={
          (showAlerts ? 'ALERTS' : showDownloads ? 'SAVED' : viewMode) as NavTab
        }
        unreadAlerts={Math.max(0, visibleAlerts.length - seenAlertsCount)}
        savedCount={savedItems.length}
        rpscCount={counts.rpscExams}
        rssbCount={counts.rssbExams}
        onSelectView={(mode) => {
          setShowAlerts(false);
          setShowDownloads(false);
          setShowUpload(false);
          setViewMode(mode);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenSaved={() => {
          refreshSavedItems();
          setShowAlerts(false);
          setShowUpload(false);
          setShowDownloads(true);
        }}
        onOpenAlerts={() => {
          setShowDownloads(false);
          setShowUpload(false);
          handleOpenAlerts();
        }}
      />

      {/* Optional Upload Modal */}
      {showUpload && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C24]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-heading"
          onClick={() => setShowUpload(false)}
        >
          <form
            onSubmit={handleUploadSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg border border-[#E3DDD3] bg-white p-5 sm:p-6"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="upload-heading" className="font-display text-xl font-medium text-[#181C24]">
                Upload PDF to Section
              </h2>
              <button
                type="button"
                onClick={() => setShowUpload(false)}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-md text-[#555E6B] hover:bg-[#F2EFE9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="u-board" className="mb-1 block text-xs font-medium text-[#555E6B]">
                    Board Section
                  </label>
                  <select
                    id="u-board"
                    value={uBoard}
                    onChange={(e) => setUBoard(e.target.value as BoardType)}
                    className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 text-sm"
                  >
                    <option value="RPSC">RPSC</option>
                    <option value="RSSB">RSSB</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="u-year" className="mb-1 block text-xs font-medium text-[#555E6B]">
                    Year
                  </label>
                  <input
                    id="u-year"
                    type="number"
                    min={2000}
                    max={2030}
                    value={uYear}
                    onChange={(e) => setUYear(e.target.value)}
                    className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="u-exam" className="mb-1 block text-xs font-medium text-[#555E6B]">
                  Exam Name
                </label>
                <input
                  id="u-exam"
                  type="text"
                  required
                  value={uExam}
                  onChange={(e) => setUExam(e.target.value)}
                  placeholder="e.g. CET Senior Secondary Level 2026"
                  className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label htmlFor="u-label" className="mb-1 block text-xs font-medium text-[#555E6B]">
                    Paper / Subject
                  </label>
                  <input
                    id="u-label"
                    type="text"
                    required
                    value={uLabel}
                    onChange={(e) => setULabel(e.target.value)}
                    placeholder="e.g. First Shift Set 1"
                    className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="u-code" className="mb-1 block text-xs font-medium text-[#555E6B]">
                    Code
                  </label>
                  <input
                    id="u-code"
                    type="text"
                    value={uCode}
                    onChange={(e) => setUCode(e.target.value)}
                    placeholder="D347"
                    className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 font-mono text-sm uppercase"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="u-kind" className="mb-1 block text-xs font-medium text-[#555E6B]">
                  Document Type
                </label>
                <select
                  id="u-kind"
                  value={uKind}
                  onChange={(e) => setUKind(e.target.value as UploadDocKind)}
                  className="h-10 w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 text-sm"
                >
                  <option value="qp">Master Question Paper</option>
                  <option value="prov">Provisional / Model Key</option>
                  <option value="final">Final Answer Key</option>
                </select>
              </div>

              <div>
                <label htmlFor="u-file" className="mb-1 block text-xs font-medium text-[#555E6B]">
                  PDF File (max 20 MB)
                </label>
                <input
                  id="u-file"
                  type="file"
                  required
                  accept="application/pdf,.pdf"
                  onChange={(e) => setUFile(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-md border border-[#C9C0B2] bg-[#F9F7F3] px-3 py-2 text-xs text-[#555E6B] file:mr-3 file:rounded file:border-0 file:bg-[#1B365D] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
                />
              </div>

              {uError && (
                <p className="rounded-md border border-[#9A4B26]/30 bg-[#9A4B26]/5 px-3 py-2 text-xs text-[#9A4B26]">
                  {uError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUpload(false)}
                  className="h-10 rounded-md border border-[#C9C0B2] px-4 text-xs font-medium text-[#181C24]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="h-10 rounded-md bg-[#1B365D] px-4 text-xs font-medium text-white hover:bg-[#142947] disabled:opacity-60"
                >
                  {uploading ? 'Uploading…' : 'Save PDF'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
