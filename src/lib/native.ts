export interface NativeLocalNotificationOptions {
  id: number;
  title: string;
  body: string;
  smallIcon?: string;
  iconColor?: string;
  extra?: Record<string, string>;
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
  };
}

function getCap(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeAndroidApp(): boolean {
  const cap = getCap();
  if (!cap?.isNativePlatform?.()) return false;
  return cap.getPlatform?.() === 'android';
}

export function hasNativeLocalNotifications(): boolean {
  return Boolean(isNativeAndroidApp() && getCap()?.Plugins?.LocalNotifications);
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
          iconColor: '#1B365D',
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
