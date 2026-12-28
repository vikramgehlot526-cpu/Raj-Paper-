import type {
  ArchiveResponse,
  BoardType,
  ExamGroup,
  NotificationsResponse,
  PairedPaper,
  UploadDocKind,
} from '../../shared/types.ts';
import {
  getLastClientSyncAt,
  loadLiveAlerts,
  loadLiveExtras,
  mergeExtrasIntoArchive,
  runStandaloneOfficialSync,
} from './liveClientSync.ts';

const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || '').replace(/\/+$/, '');

function apiUrl(route: string): string {
  return API_BASE ? `${API_BASE}${route}` : route;
}

function filterArchiveClient(
  archive: ArchiveResponse,
  params: { q?: string; pairedOnly?: boolean }
): ArchiveResponse {
  const q = (params.q || '').trim().toLowerCase();
  const tokens = q ? q.replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter(Boolean) : [];
  const pairedOnly = Boolean(params.pairedOnly);

  if (tokens.length === 0 && !pairedOnly) return archive;

  const filterGroups = (groups: ExamGroup[]): ExamGroup[] => {
    const out: ExamGroup[] = [];
    for (const g of groups) {
      const papers = g.papers.filter((item: PairedPaper) => {
        if (pairedOnly && !(item.questionPaperUrl && item.finalKeyUrl)) return false;
        if (tokens.length > 0) {
          const hay = `${item.board} ${item.familyName || ''} ${item.examName} ${item.paperLabel} ${item.paperCode || ''} ${item.year} ${item.date || ''}`
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ');
          if (!tokens.every((t) => hay.includes(t))) return false;
        }
        return true;
      });
      if (papers.length === 0) continue;
      const years = [...new Set(papers.map((x) => x.year))].sort((a, b) => b - a);
      out.push({
        ...g,
        years,
        latestYear: years[0] || g.latestYear,
        totalRows: papers.length,
        pairedFinalCount: papers.filter((x) => x.questionPaperUrl && x.finalKeyUrl).length,
        qpCount: papers.filter((x) => Boolean(x.questionPaperUrl)).length,
        provCount: papers.filter((x) => Boolean(x.provisionalKeyUrl)).length,
        finalCount: papers.filter((x) => Boolean(x.finalKeyUrl)).length,
        papers,
      });
    }
    return out;
  };

  return {
    ...archive,
    rpsc: filterGroups(archive.rpsc),
    rssb: filterGroups(archive.rssb),
  };
}

let cachedSnapshot: ArchiveResponse | null = null;

async function fetchBaseSnapshot(): Promise<ArchiveResponse> {
  if (!cachedSnapshot) {
    const res = await fetch('/archive-snapshot.json');
    if (!res.ok) throw new Error('Could not load exam archive.');
    cachedSnapshot = (await res.json()) as ArchiveResponse;
  }
  return cachedSnapshot;
}

async function fetchSnapshotArchive(params: {
  q?: string;
  pairedOnly?: boolean;
}): Promise<ArchiveResponse> {
  const base = await fetchBaseSnapshot();
  const merged = mergeExtrasIntoArchive(base, loadLiveExtras());
  return filterArchiveClient(merged, params);
}

export async function fetchArchive(params: {
  q?: string;
  pairedOnly?: boolean;
}): Promise<ArchiveResponse> {
  const sp = new URLSearchParams();
  if (params.q?.trim()) sp.set('q', params.q.trim());
  if (params.pairedOnly) sp.set('pairedOnly', '1');
  const query = sp.toString();

  try {
    const res = await fetch(apiUrl(`/api/archive${query ? `?${query}` : ''}`));
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        return (await res.json()) as ArchiveResponse;
      }
    }
  } catch {
    // Fall through to bundled snapshot + live synced extras for standalone Android APK
  }
  return fetchSnapshotArchive(params);
}

export async function syncArchive(): Promise<{ added: number; lastSyncedAt: string }> {
  try {
    const res = await fetch(apiUrl('/api/archive/sync'), { method: 'POST' });
    const ct = res.headers.get('content-type') || '';
    if (res.status !== 404 && res.status !== 405 && ct.includes('application/json')) {
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Sync failed.');
      return data;
    }
  } catch (err) {
    // Only rethrow real HTTP errors from an actual JSON backend
    if (err instanceof Error && err.message && !/fetch|network|json|abort/i.test(err.message)) {
      throw err;
    }
  }

  // Standalone Android APK / no-backend mode: sync directly from official-mirror feeds via CapacitorHttp
  const base = await fetchBaseSnapshot();
  const result = await runStandaloneOfficialSync(base);
  return { added: result.added, lastSyncedAt: result.lastSyncedAt };
}

export async function uploadLocalPdf(input: {
  board: BoardType;
  examName: string;
  paperLabel: string;
  paperCode?: string;
  year: number;
  docKind: UploadDocKind;
  file: File;
}): Promise<PairedPaper> {
  const form = new FormData();
  form.append('board', input.board);
  form.append('examName', input.examName);
  form.append('paperLabel', input.paperLabel);
  if (input.paperCode?.trim()) form.append('paperCode', input.paperCode.trim());
  form.append('year', String(input.year));
  form.append('docKind', input.docKind);
  form.append('file', input.file);

  const res = await fetch(apiUrl('/api/files/upload'), { method: 'POST', body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Upload failed.');
  return data.item as PairedPaper;
}

export async function deleteLocalPdf(id: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/files/${encodeURIComponent(id)}`), { method: 'DELETE' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'Delete failed.');
  }
}

export async function fetchNotifications(): Promise<NotificationsResponse> {
  try {
    const res = await fetch(apiUrl('/api/notifications'));
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      return (await res.json()) as NotificationsResponse;
    }
  } catch {
    // Fall back to bundled snapshot + live-synced alerts in standalone APK mode
  }
  const liveAlerts = loadLiveAlerts();
  let snapItems: NotificationsResponse = { items: [], subscriberCount: 0, lastCheckedAt: null };
  try {
    const snap = await fetch('/notifications-snapshot.json');
    if (snap.ok) snapItems = (await snap.json()) as NotificationsResponse;
  } catch {
    // Ignore
  }
  const seen = new Set<string>();
  const combined = [...liveAlerts, ...(snapItems.items || [])].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return {
    items: combined,
    subscriberCount: snapItems.subscriberCount || 0,
    lastCheckedAt: getLastClientSyncAt() || snapItems.lastCheckedAt,
  };
}

export async function fetchVapidPublicKey(): Promise<string> {
  const res = await fetch(apiUrl('/api/push/public-key'));
  const data = await res.json();
  if (!res.ok || !data?.publicKey) throw new Error(data?.error || 'Could not load push key.');
  return String(data.publicKey);
}

export async function subscribePush(
  subscription: PushSubscriptionJSON
): Promise<{ subscriberCount: number }> {
  const res = await fetch(apiUrl('/api/push/subscribe'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Could not enable alerts.');
  return data;
}

export async function unsubscribePush(endpoint: string): Promise<{ subscriberCount: number }> {
  const res = await fetch(apiUrl('/api/push/unsubscribe'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Could not disable alerts.');
  return data;
}

export async function sendTestPush(endpoint?: string): Promise<{ sent: number; failed: number }> {
  const res = await fetch(apiUrl('/api/notifications/test'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Could not send test notification.');
  return data;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
