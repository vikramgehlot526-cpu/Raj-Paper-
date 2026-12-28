import { Bell, Building2, FolderDown, Landmark, LayoutGrid } from 'lucide-react';

export type NavTab = 'BOTH' | 'RPSC' | 'RSSB' | 'SAVED' | 'ALERTS';

interface MobileBottomNavProps {
  activeTab: NavTab;
  unreadAlerts: number;
  savedCount: number;
  rpscCount: number;
  rssbCount: number;
  onSelectView: (mode: 'BOTH' | 'RPSC' | 'RSSB') => void;
  onOpenSaved: () => void;
  onOpenAlerts: () => void;
}

export function MobileBottomNav({
  activeTab,
  unreadAlerts,
  savedCount,
  rpscCount,
  rssbCount,
  onSelectView,
  onOpenSaved,
  onOpenAlerts,
}: MobileBottomNavProps) {
  const items: Array<{
    id: NavTab;
    label: string;
    sublabel?: string;
    icon: typeof LayoutGrid;
    activeColor: string;
    barColor: string;
    badge?: number;
    badgeClass?: string;
    onClick: () => void;
  }> = [
    {
      id: 'BOTH',
      label: 'All',
      icon: LayoutGrid,
      activeColor: 'text-[#181C24]',
      barColor: 'bg-[#181C24]',
      onClick: () => onSelectView('BOTH'),
    },
    {
      id: 'RPSC',
      label: 'RPSC',
      sublabel: rpscCount > 0 ? String(rpscCount) : undefined,
      icon: Landmark,
      activeColor: 'text-[#051A4B]',
      barColor: 'bg-[#051A4B]',
      onClick: () => onSelectView('RPSC'),
    },
    {
      id: 'RSSB',
      label: 'RSSB',
      sublabel: rssbCount > 0 ? String(rssbCount) : undefined,
      icon: Building2,
      activeColor: 'text-[#9A4B26]',
      barColor: 'bg-[#9A4B26]',
      onClick: () => onSelectView('RSSB'),
    },
    {
      id: 'SAVED',
      label: 'Saved',
      icon: FolderDown,
      activeColor: 'text-[#1C5A3C]',
      barColor: 'bg-[#1C5A3C]',
      badge: savedCount > 0 ? Math.min(99, savedCount) : undefined,
      badgeClass: 'bg-[#1C5A3C]',
      onClick: onOpenSaved,
    },
    {
      id: 'ALERTS',
      label: 'Alerts',
      icon: Bell,
      activeColor: 'text-[#9A4B26]',
      barColor: 'bg-[#9A4B26]',
      badge: unreadAlerts > 0 ? Math.min(99, unreadAlerts) : undefined,
      badgeClass: 'bg-[#9A4B26]',
      onClick: onOpenAlerts,
    },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E3DDD3] bg-[#F9F7F3]/98 shadow-[0_-6px_24px_rgba(5,26,75,0.06)] pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="mx-auto grid h-16 max-w-lg grid-cols-5">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={isActive ? 'page' : undefined}
              className={`rp-press relative flex flex-col items-center justify-center gap-0.5 ${
                isActive ? `${item.activeColor} font-semibold` : 'text-[#6E7684] hover:text-[#181C24]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className={`absolute top-0 h-0.5 w-8 rounded-b-full ${item.barColor}`}
                />
              )}
              <span className="relative flex h-6 w-6 items-center justify-center">
                <Icon className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.2 : 1.75} />
                {item.badge !== undefined && (
                  <span
                    className={`absolute -top-1 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none text-white ${
                      item.badgeClass || 'bg-[#9A4B26]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </span>
              <span className="text-[10.5px] leading-tight tracking-tight">
                {item.label}
                {item.sublabel && isActive ? ` (${item.sublabel})` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
