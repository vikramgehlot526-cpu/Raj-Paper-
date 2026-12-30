export interface NativeLocalNotificationOptions {
  id: number;
  title: string;
  body: string;
  smallIcon?: string;
  largeIcon?: string;
  iconColor?: string;
  extra?: Record<string, string>;
}

interface NativeHttpResponse {
  data: unknown;
  status: number;
  headers?: Record<string, string>;
}

interface NativeHttpPlugin {
  request?: (opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    responseType?: 'text' | 'json' | 'blob' | 'arraybuffer';
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<NativeHttpResponse>;
  get?: (opts: {
    url: string;
    headers?: Record<string, string>;
    responseType?: 'text' | 'json' | 'blob' | 'arraybuffer';
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<NativeHttpResponse>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    LocalNotifications?: {
      checkPermissions: () => Promise<{ display: string }>;
      requestPermissions: () => Promise<{ display: string }>;
      schedule: (opts: { notifications: NativeLocalNotificationOptions[] }) => Promise<void>;
    };
    Browser?: {
      open: (opts: {
        url: string;
        toolbarColor?: string;
        presentationStyle?: 'fullscreen' | 'popover';
      }) => Promise<void>;
    };
    CapacitorHttp?: NativeHttpPlugin;
  };
}

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function getCap(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeAndroidApp(): boolean {
  const cap = getCap();
  if (!cap?.isNativePlatform?.()) return false;
  return cap.getPlatform?.() === 'android';
}

export function hasNativeHttp(): boolean {
  const http = getCap()?.Plugins?.CapacitorHttp;
  return Boolean(isNativeAndroidApp() && (http?.request || http?.get));
}

export function hasNativeLocalNotifications(): boolean {
  return Boolean(isNativeAndroidApp() && getCap()?.Plugins?.LocalNotifications);
}

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function callNativeHttp(
  url: string,
  responseType: 'text' | 'arraybuffer',
  timeoutMs = 25000
): Promise<NativeHttpResponse> {
  const http = getCap()?.Plugins?.CapacitorHttp;
  if (!http) throw new Error('Native HTTP unavailable.');
  const safeUrl = (() => {
    try {
      return new URL(url).href;
    } catch {
      return url;
    }
  })();
  const opts = {
    url: safeUrl,
    responseType,
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: responseType === 'arraybuffer' ? 'application/pdf,*/*' : 'text/html,*/*',
    },
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
  };
  if (http.get) return http.get(opts);
  if (http.request) return http.request({ ...opts, method: 'GET' });
  throw new Error('Native HTTP unavailable.');
}

export async function nativeHttpGetText(url: string, timeoutMs = 20000): Promise<string> {
  const res = await callNativeHttp(url, 'text', timeoutMs);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

export async function nativeHttpGetBytes(url: string, timeoutMs = 30000): Promise<Uint8Array> {
  const res = await callNativeHttp(url, 'arraybuffer', timeoutMs);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Official server returned HTTP ${res.status}.`);
  }
  if (res.data instanceof Uint8Array) return res.data;
  if (res.data instanceof ArrayBuffer) return new Uint8Array(res.data);
  if (typeof res.data === 'string') return base64ToBytes(res.data);
  throw new Error('Could not decode PDF bytes.');
}

export async function requestNativeNotificationPermission(): Promise<'granted' | 'denied'> {
  const plugin = getCap()?.Plugins?.LocalNotifications;
  if (!plugin) return 'denied';
  try {
    const current = await plugin.checkPermissions();
    if (current.display === 'granted') return 'granted';
    const next = await plugin.requestPermissions();
    return next.display === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function sendNativeLocalNotification(input: {
  title: string;
  body: string;
  paperUrl?: string;
}): Promise<boolean> {
  const plugin = getCap()?.Plugins?.LocalNotifications;
  if (!plugin) return false;
  try {
    const perm = await requestNativeNotificationPermission();
    if (perm !== 'granted') return false;
    const id = Math.floor(Date.now() % 2147483000);
    await plugin.schedule({
      notifications: [
        {
          id,
          title: input.title,
          body: input.body,
          smallIcon: 'ic_stat_rajpaper',
          largeIcon: 'ic_launcher',
          iconColor: '#051A4B',
          extra: input.paperUrl ? { paperUrl: input.paperUrl } : {},
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const browser = getCap()?.Plugins?.Browser;
  if (isNativeAndroidApp() && browser) {
    try {
      await browser.open({ url });
      return;
    } catch {
      // Fallback below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function openInAppBrowser(url: string): Promise<void> {
  const browser = getCap()?.Plugins?.Browser;
  if (isNativeAndroidApp() && browser) {
    try {
      await browser.open({
        url,
        toolbarColor: '#051A4B',
        presentationStyle: 'fullscreen',
      });
      return;
    } catch {
      // Fallback below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// ── Native In-APK PDF Engine & Offline Vault (window.RajPaperNative) ─────────

export interface NativeOfflinePdfItem {
  url: string;
  hash: string;
  title: string;
  board: 'RPSC' | 'RSSB';
  docKind: 'qp' | 'prov' | 'final';
  paperCode?: string;
  year: number;
  sizeBytes: number;
  pageCount: number;
  savedAt: number;
}

export interface NativePdfInfo {
  ok: boolean;
  pageCount: number;
  sizeBytes: number;
  defaultRatio: number;
  ratios: number[];
  error?: string;
}

export interface NativeDownloadEvent {
  url: string;
  status: 'start' | 'progress' | 'done' | 'exported' | 'cancelled' | 'error';
  percent: number;
  loaded: number;
  total: number;
  error?: string;
}

interface RajPaperNativeBridge {
  isAvailable?: () => boolean;
  hasOffline?: (url: string) => boolean;
  getOfflineListJson?: () => string;
  getPdfInfo?: (url: string) => string;
  downloadPdf?: (
    url: string,
    title: string,
    board: string,
    docKind: string,
    paperCode: string,
    year: number,
    savePublicCopy: boolean
  ) => string;
  exportSavedCopy?: (url: string, title: string, board: string, paperCode: string) => boolean;
  exportSavedCopyDetail?: (url: string, title: string, board: string, paperCode: string) => string;
  exportSavedCopyAsync?: (
    url: string,
    title: string,
    board: string,
    paperCode: string,
    reqId: string
  ) => void;
  deleteOffline?: (url: string) => boolean;
  cancelDownload?: (url: string) => void;
  releaseTempPdf?: (url: string) => void;
  getTempCacheBytes?: () => number;
  clearTempCache?: () => void;
  requestPageDataUrl?: (url: string, pageIdx: number, widthPx: number, reqId: string) => void;
}

type DownloadListener = (evt: NativeDownloadEvent) => void;
const downloadListeners = new Set<DownloadListener>();

function ensureGlobalDownloadHook(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __rpDownloadEvent?: (evt: NativeDownloadEvent) => void };
  if (!w.__rpDownloadEvent) {
    w.__rpDownloadEvent = (evt: NativeDownloadEvent) => {
      for (const fn of downloadListeners) {
        try {
          fn(evt);
        } catch {
          // Ignore single listener failure
        }
      }
    };
  }
}

export function subscribeNativeDownloadEvents(fn: DownloadListener): () => void {
  ensureGlobalDownloadHook();
  downloadListeners.add(fn);
  return () => {
    downloadListeners.delete(fn);
  };
}

function getNativePdfBridge(): RajPaperNativeBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { RajPaperNative?: RajPaperNativeBridge }).RajPaperNative;
}

export function hasNativePdfEngine(): boolean {
  const b = getNativePdfBridge();
  if (!b) return false;
  try {
    return typeof b.isAvailable === 'function' ? Boolean(b.isAvailable()) : Boolean(b.downloadPdf);
  } catch {
    return false;
  }
}

export function hasOfflinePdf(url: string): boolean {
  const b = getNativePdfBridge();
  if (!b?.hasOffline || !url) return false;
  try {
    return Boolean(b.hasOffline(url));
  } catch {
    return false;
  }
}

export function getOfflinePdfList(): NativeOfflinePdfItem[] {
  const b = getNativePdfBridge();
  if (!b?.getOfflineListJson) return [];
  try {
    const parsed = JSON.parse(b.getOfflineListJson());
    if (!Array.isArray(parsed)) return [];
    return (parsed as NativeOfflinePdfItem[]).sort((a, c) => (c.savedAt || 0) - (a.savedAt || 0));
  } catch {
    return [];
  }
}

export function getNativePdfInfo(url: string): NativePdfInfo | null {
  const b = getNativePdfBridge();
  if (!b?.getPdfInfo) return null;
  try {
    const parsed = JSON.parse(b.getPdfInfo(url)) as NativePdfInfo;
    return parsed;
  } catch {
    return null;
  }
}

export function startNativePdfDownload(input: {
  url: string;
  title: string;
  board: string;
  docKind: string;
  paperCode?: string;
  year?: number;
  savePublicCopy?: boolean;
}): 'started' | 'cached' | 'running' | 'blocked' | 'unavailable' {
  ensureGlobalDownloadHook();
  const b = getNativePdfBridge();
  if (!b?.downloadPdf) return 'unavailable';
  try {
    const res = b.downloadPdf(
      input.url,
      input.title,
      input.board,
      input.docKind,
      input.paperCode || '',
      input.year || 2026,
      Boolean(input.savePublicCopy)
    );
    if (res === 'cached' || res === 'running' || res === 'blocked' || res === 'started') {
      return res;
    }
    return 'started';
  } catch {
    return 'unavailable';
  }
}

export function cancelNativePdfDownload(url: string): void {
  try {
    getNativePdfBridge()?.cancelDownload?.(url);
  } catch {
    // Ignore
  }
}

export interface NativeExportResult {
  ok: boolean;
  fileName?: string;
  path?: string;
  error?: string;
}

interface NativeExportEvent extends NativeExportResult {
  reqId: string;
}

const pendingExportRequests = new Map<
  string,
  { resolve: (res: NativeExportResult) => void; timer: number }
>();
let exportReqSeq = 0;

function ensureGlobalExportHook(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __rpExportEvent?: (evt: NativeExportEvent) => void };
  if (!w.__rpExportEvent) {
    w.__rpExportEvent = (evt: NativeExportEvent) => {
      const entry = pendingExportRequests.get(evt.reqId);
      if (!entry) return;
      pendingExportRequests.delete(evt.reqId);
      window.clearTimeout(entry.timer);
      entry.resolve({
        ok: Boolean(evt.ok),
        fileName: evt.fileName,
        path: evt.path,
        error: evt.error,
      });
    };
  }
}

export function exportNativeSavedCopy(input: {
  url: string;
  title: string;
  board: string;
  paperCode?: string;
}): boolean {
  const b = getNativePdfBridge();
  if (!b?.exportSavedCopy) return false;
  try {
    return Boolean(b.exportSavedCopy(input.url, input.title, input.board, input.paperCode || ''));
  } catch {
    return false;
  }
}

export function exportNativeSavedCopyAsync(input: {
  url: string;
  title: string;
  board: string;
  paperCode?: string;
}): Promise<NativeExportResult> {
  const b = getNativePdfBridge();
  if (!b) {
    return Promise.resolve({ ok: false, error: 'Native PDF engine unavailable.' });
  }
  if (b.exportSavedCopyAsync) {
    ensureGlobalExportHook();
    const reqId = `e_${Date.now()}_${++exportReqSeq}`;
    return new Promise<NativeExportResult>((resolve) => {
      const timer = window.setTimeout(() => {
        if (pendingExportRequests.delete(reqId)) {
          resolve({ ok: false, error: 'Save timed out. Please try again.' });
        }
      }, 25000);
      pendingExportRequests.set(reqId, { resolve, timer });
      try {
        b.exportSavedCopyAsync!(input.url, input.title, input.board, input.paperCode || '', reqId);
      } catch (err) {
        pendingExportRequests.delete(reqId);
        window.clearTimeout(timer);
        resolve({ ok: false, error: err instanceof Error ? err.message : 'Save failed.' });
      }
    });
  }
  if (b.exportSavedCopyDetail) {
    try {
      const parsed = JSON.parse(
        b.exportSavedCopyDetail(input.url, input.title, input.board, input.paperCode || '')
      ) as NativeExportResult;
      return Promise.resolve(parsed);
    } catch {
      // Fallback below
    }
  }
  const ok = exportNativeSavedCopy(input);
  return Promise.resolve({
    ok,
    path: ok ? 'Downloads/RajPaper/' : undefined,
    error: ok ? undefined : 'Downloads folder me save nahi ho paya. Updated APK install karein.',
  });
}

export function deleteOfflinePdf(url: string): boolean {
  const b = getNativePdfBridge();
  if (!b?.deleteOffline) return false;
  try {
    return Boolean(b.deleteOffline(url));
  } catch {
    return false;
  }
}

export function getNativePdfPageUrl(url: string, pageIndex: number, widthPx: number): string {
  const w = Math.max(360, Math.min(2048, Math.round(widthPx)));
  return `https://localhost/__rp_pdf/page?url=${encodeURIComponent(url)}&page=${pageIndex}&w=${w}`;
}

export function getNativePdfFileUrl(url: string): string {
  return `https://localhost/__rp_pdf/file?url=${encodeURIComponent(url)}`;
}

interface NativePageEvent {
  reqId: string;
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

const pendingPageRequests = new Map<
  string,
  { resolve: (dataUrl: string) => void; reject: (err: Error) => void; timer: number }
>();
let pageReqSeq = 0;

function ensureGlobalPageHook(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __rpPageEvent?: (evt: NativePageEvent) => void };
  if (!w.__rpPageEvent) {
    w.__rpPageEvent = (evt: NativePageEvent) => {
      const entry = pendingPageRequests.get(evt.reqId);
      if (!entry) return;
      pendingPageRequests.delete(evt.reqId);
      window.clearTimeout(entry.timer);
      if (evt.ok && evt.dataUrl) {
        entry.resolve(evt.dataUrl);
      } else {
        entry.reject(new Error(evt.error || 'Page render failed'));
      }
    };
  }
}

export function releaseNativeTempPdf(url: string): void {
  try {
    getNativePdfBridge()?.releaseTempPdf?.(url);
  } catch {
    // Ignore
  }
}

export function getNativeTempCacheBytes(): number {
  try {
    const val = getNativePdfBridge()?.getTempCacheBytes?.();
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function clearNativeTempCache(): void {
  try {
    getNativePdfBridge()?.clearTempCache?.();
  } catch {
    // Ignore
  }
}

export function requestNativePdfPageDataUrl(
  url: string,
  pageIndex: number,
  widthPx: number
): Promise<string> {
  ensureGlobalPageHook();
  const b = getNativePdfBridge();
  if (!b?.requestPageDataUrl) {
    return Promise.reject(new Error('Update RajPaper APK to enable instant in-app page rendering.'));
  }
  const w = Math.max(360, Math.min(1800, Math.round(widthPx)));
  const reqId = `p_${Date.now()}_${++pageReqSeq}`;
  return new Promise<string>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (pendingPageRequests.delete(reqId)) {
        reject(new Error('PDF page render timed out.'));
      }
    }, 20000);
    pendingPageRequests.set(reqId, { resolve, reject, timer });
    try {
      b.requestPageDataUrl!(url, pageIndex, w, reqId);
    } catch (err) {
      pendingPageRequests.delete(reqId);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Page render bridge failed.'));
    }
  });
}

