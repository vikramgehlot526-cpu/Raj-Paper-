import type {
  ArchiveResponse,
  BoardType,
  ExamGroup,
  NotificationsResponse,
  PairedPaper,
  UploadDocKind,
} from '../../shared/types.ts';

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

async function fetchSnapshotArchive(params: {
  q?: string;
  pairedOnly?: boolean;
}): Promise<ArchiveResponse> {
  if (!cachedSnapshot) {
    const res = await fetch('/archive-snapshot.json');
    if (!res.ok) throw new Error('Could not load exam archive.');
    cachedSnapshot = (await res.json()) as ArchiveResponse;
  }
  return filterArchiveClient(cachedSnapshot, params);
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
    // Fall through to bundled snapshot for standalone Android APK / offline mode
  }
  return fetchSnapshotArchive(params);
}

export async function syncArchive(): Promise<{ added: number; lastSyncedAt: string }> {
  const res = await fetch(apiUrl('/api/archive/sync'), { method: 'POST' });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error('Live sync requires connected backend URL (using bundled official archive).');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Sync failed.');
  return data;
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
    // Fall back to bundled snapshot in standalone APK mode
  }
  const snap = await fetch('/notifications-snapshot.json');
  if (!snap.ok) {
    return { items: [], subscriberCount: 0, lastCheckedAt: null };
  }
  return (await snap.json()) as NotificationsResponse;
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
