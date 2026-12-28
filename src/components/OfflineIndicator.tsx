import { useOnlineStatus } from '../lib/pwa.ts';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-md bg-[#9A4B26] px-3 py-1.5 text-xs font-medium text-white shadow-lg md:bottom-4"
    >
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      <span>Offline Mode — Cached app shell active</span>
    </div>
  );
}
