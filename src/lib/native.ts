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
      open: (opts: { url: string }) => Promise<void>;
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
