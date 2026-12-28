import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as webpush from 'web-push';
import type { BoardType, PairedPaper, PaperNotification, UploadDocKind } from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAPID_FILE = path.resolve(DATA_DIR, 'vapid-keys.json');
const SUBS_FILE = path.resolve(DATA_DIR, 'push-subscriptions.json');
const NOTIFS_FILE = path.resolve(DATA_DIR, 'notifications.json');

const MAX_NOTIFICATIONS = 120;
const MAX_SUBSCRIPTIONS = 500;

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

interface StoredSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: string;
}

let vapidKeysCache: VapidKeys | null = null;
let subsCache: StoredSubscription[] | null = null;
let notifsCache: PaperNotification[] | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  ensureDataDir();
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, resolved);
}

function loadVapidKeys(): VapidKeys {
  if (vapidKeysCache) return vapidKeysCache;
  ensureDataDir();
  if (fs.existsSync(VAPID_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeys>;
      if (parsed.publicKey && parsed.privateKey) {
        vapidKeysCache = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        webpush.setVapidDetails(
          'mailto:alerts@rajpaper.local',
          vapidKeysCache.publicKey,
          vapidKeysCache.privateKey
        );
        return vapidKeysCache;
      }
    } catch {
      // Regenerate below
    }
  }
  const generated = webpush.generateVAPIDKeys();
  vapidKeysCache = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
  };
  writeJsonAtomic(VAPID_FILE, vapidKeysCache);
  webpush.setVapidDetails(
    'mailto:alerts@rajpaper.local',
    vapidKeysCache.publicKey,
    vapidKeysCache.privateKey
  );
  return vapidKeysCache;
}

export function getVapidPublicKey(): string {
  return loadVapidKeys().publicKey;
}

function loadSubscriptions(): StoredSubscription[] {
  if (subsCache) return subsCache;
  ensureDataDir();
  if (fs.existsSync(SUBS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        subsCache = parsed as StoredSubscription[];
        return subsCache;
      }
    } catch {
      // Fallback
    }
  }
  subsCache = [];
  return subsCache;
}

function saveSubscriptions(list: StoredSubscription[]): void {
  const trimmed = list.slice(0, MAX_SUBSCRIPTIONS);
  writeJsonAtomic(SUBS_FILE, trimmed);
  subsCache = trimmed;
}

function loadNotifications(): PaperNotification[] {
  if (notifsCache) return notifsCache;
  ensureDataDir();
  if (fs.existsSync(NOTIFS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(NOTIFS_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        notifsCache = parsed as PaperNotification[];
        return notifsCache;
      }
    } catch {
      // Fallback
    }
  }
  notifsCache = [];
  return notifsCache;
}

function saveNotifications(list: PaperNotification[]): void {
  const trimmed = list.slice(0, MAX_NOTIFICATIONS);
  writeJsonAtomic(NOTIFS_FILE, trimmed);
  notifsCache = trimmed;
}

export function getNotificationsPayload(lastCheckedAt: string | null): {
  items: PaperNotification[];
  subscriberCount: number;
  lastCheckedAt: string | null;
} {
  return {
    items: loadNotifications(),
    subscriberCount: loadSubscriptions().length,
    lastCheckedAt,
  };
}

export function isValidPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && parsed.hostname.length > 3;
  } catch {
    return false;
  }
}

export function savePushSubscription(input: unknown): { subscriberCount: number } {
  if (!input || typeof input !== 'object') {
    throw new Error('Invalid push subscription payload.');
  }
  const obj = input as {
    endpoint?: unknown;
    expirationTime?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  if (!isValidPushEndpoint(obj.endpoint)) {
    throw new Error('Push subscription endpoint must be a valid HTTPS URL.');
  }
  if (
    typeof obj.keys?.p256dh !== 'string' ||
    typeof obj.keys?.auth !== 'string' ||
    obj.keys.p256dh.length < 16 ||
    obj.keys.auth.length < 8
  ) {
    throw new Error('Push subscription keys are missing or invalid.');
  }

  const entry: StoredSubscription = {
    endpoint: obj.endpoint,
    expirationTime: typeof obj.expirationTime === 'number' ? obj.expirationTime : null,
    keys: { p256dh: obj.keys.p256dh, auth: obj.keys.auth },
    createdAt: new Date().toISOString(),
  };

  const subs = loadSubscriptions().filter((s) => s.endpoint !== entry.endpoint);
  subs.unshift(entry);
  saveSubscriptions(subs);
  return { subscriberCount: subs.length };
}

export function removePushSubscription(endpoint: unknown): { removed: boolean; subscriberCount: number } {
  if (typeof endpoint !== 'string') return { removed: false, subscriberCount: loadSubscriptions().length };
  const prev = loadSubscriptions();
  const next = prev.filter((s) => s.endpoint !== endpoint);
  saveSubscriptions(next);
  return { removed: next.length < prev.length, subscriberCount: next.length };
}

function makeAlertId(board: BoardType, docKind: UploadDocKind, url: string): string {
  return crypto.createHash('sha1').update(`${board}|${docKind}|${url}`).digest('hex').slice(0, 14);
}

function docKindLabel(kind: UploadDocKind): string {
  if (kind === 'final') return 'Final Answer Key';
  if (kind === 'prov') return 'Provisional Key';
  return 'Master Question Paper';
}

export async function broadcastPushNotification(payload: {
  title: string;
  body: string;
  url?: string;
  paperUrl?: string;
  tag?: string;
}): Promise<{ sent: number; failed: number }> {
  loadVapidKeys();
  const subs = loadSubscriptions();
  if (subs.length === 0) return { sent: 0, failed: 0 };

  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/?openAlerts=1',
    paperUrl: payload.paperUrl,
    tag: payload.tag || 'rajpaper-update',
  });

  let sent = 0;
  let failed = 0;
  const expired = new Set<string>();

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            expirationTime: sub.expirationTime ?? null,
            keys: sub.keys,
          },
          body,
          { TTL: 60 * 60 * 24 }
        );
        sent++;
      } catch (err: unknown) {
        failed++;
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          expired.add(sub.endpoint);
        }
      }
    })
  );

  if (expired.size > 0) {
    saveSubscriptions(subs.filter((s) => !expired.has(s.endpoint)));
  }

  return { sent, failed };
}

export async function sendTestPushNotification(endpoint?: string): Promise<{ sent: number; failed: number }> {
  loadVapidKeys();
  const subs = loadSubscriptions();
  const targets = endpoint ? subs.filter((s) => s.endpoint === endpoint) : subs;
  if (targets.length === 0) return { sent: 0, failed: 0 };

  const payload = JSON.stringify({
    title: 'RajPaper Alerts Active',
    body: 'New RPSC & RSSB Master Question Papers and Final Answer Keys will notify you here automatically.',
    url: '/?openAlerts=1',
    tag: 'rajpaper-test',
  });

  let sent = 0;
  let failed = 0;
  const expired = new Set<string>();

  await Promise.all(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            expirationTime: sub.expirationTime ?? null,
            keys: sub.keys,
          },
          payload,
          { TTL: 300 }
        );
        sent++;
      } catch (err: unknown) {
        failed++;
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) expired.add(sub.endpoint);
      }
    })
  );

  if (expired.size > 0) {
    saveSubscriptions(subs.filter((s) => !expired.has(s.endpoint)));
  }

  return { sent, failed };
}

function collectDocUrls(papers: PairedPaper[]): Map<string, { paper: PairedPaper; docKind: UploadDocKind; url: string }> {
  const map = new Map<string, { paper: PairedPaper; docKind: UploadDocKind; url: string }>();
  for (const p of papers) {
    if (p.questionPaperUrl) {
      map.set(`${p.board}|qp|${p.questionPaperUrl.toLowerCase()}`, {
        paper: p,
        docKind: 'qp',
        url: p.questionPaperUrl,
      });
    }
    if (p.provisionalKeyUrl) {
      map.set(`${p.board}|prov|${p.provisionalKeyUrl.toLowerCase()}`, {
        paper: p,
        docKind: 'prov',
        url: p.provisionalKeyUrl,
      });
    }
    if (p.finalKeyUrl) {
      map.set(`${p.board}|final|${p.finalKeyUrl.toLowerCase()}`, {
        paper: p,
        docKind: 'final',
        url: p.finalKeyUrl,
      });
    }
  }
  return map;
}

export async function diffArchiveAndNotify(
  prevAll: PairedPaper[],
  nextAll: PairedPaper[]
): Promise<number> {
  const detectedAt = new Date().toISOString();
  const existingNotifs = loadNotifications();

  // First-time bootstrap: seed latest 2026 official uploads in the Alerts drawer WITHOUT spamming push notifications
  if (prevAll.length === 0) {
    if (existingNotifs.length === 0 && nextAll.length > 0) {
      const seeded: PaperNotification[] = [];
      const seenKeys = new Set<string>();
      const recent = [...nextAll]
        .filter((p) => p.year >= 2025 && (p.finalKeyUrl || p.questionPaperUrl))
        .sort((a, b) => b.year - a.year || Number(Boolean(b.finalKeyUrl)) - Number(Boolean(a.finalKeyUrl)));

      for (const p of recent) {
        const chosenKind: UploadDocKind = p.finalKeyUrl ? 'final' : p.provisionalKeyUrl ? 'prov' : 'qp';
        const chosenUrl = p.finalKeyUrl || p.provisionalKeyUrl || p.questionPaperUrl;
        if (!chosenUrl) continue;
        const familyKey = `${p.board}|${p.familyName}|${p.year}|${chosenKind}`;
        if (seenKeys.has(familyKey)) continue;
        seenKeys.add(familyKey);
        seeded.push({
          id: makeAlertId(p.board, chosenKind, chosenUrl),
          board: p.board,
          familyName: p.familyName,
          examName: p.examName,
          year: p.year,
          paperLabel: p.paperLabel,
          paperCode: p.paperCode,
          docKind: chosenKind,
          url: chosenUrl,
          detectedAt,
        });
        if (seeded.length >= 16) break;
      }
      saveNotifications(seeded);
    }
    return 0;
  }

  const prevDocs = collectDocUrls(prevAll);
  const nextDocs = collectDocUrls(nextAll);
  const existingIds = new Set(existingNotifs.map((n) => n.id));
  const newlyAdded: PaperNotification[] = [];

  for (const [key, item] of nextDocs.entries()) {
    if (prevDocs.has(key)) continue;
    const id = makeAlertId(item.paper.board, item.docKind, item.url);
    if (existingIds.has(id)) continue;
    existingIds.add(id);
    newlyAdded.push({
      id,
      board: item.paper.board,
      familyName: item.paper.familyName,
      examName: item.paper.examName,
      year: item.paper.year,
      paperLabel: item.paper.paperLabel,
      paperCode: item.paper.paperCode,
      docKind: item.docKind,
      url: item.url,
      detectedAt,
    });
  }

  if (newlyAdded.length === 0) return 0;

  saveNotifications([...newlyAdded, ...existingNotifs]);

  // Send concise Web Push notification summarizing newly uploaded official PDFs
  const first = newlyAdded[0];
  if (newlyAdded.length === 1) {
    await broadcastPushNotification({
      title: `${first.board}: New ${docKindLabel(first.docKind)}`,
      body: `${first.familyName} (${first.year}) — ${first.paperLabel}${first.paperCode ? ` [${first.paperCode}]` : ''}`,
      url: '/?openAlerts=1',
      paperUrl: first.url,
      tag: `rajpaper-${first.id}`,
    });
  } else {
    await broadcastPushNotification({
      title: `${newlyAdded.length} New RPSC / RSSB Uploads`,
      body: `Latest: ${first.board} ${first.familyName} (${first.year}) ${docKindLabel(first.docKind)} & ${newlyAdded.length - 1} more.`,
      url: '/?openAlerts=1',
      paperUrl: first.url,
      tag: 'rajpaper-batch-update',
    });
  }

  return newlyAdded.length;
}
