import {
  ArrowLeft,
  Bell,
  Bookmark,
  ChevronRight,
  Cloud,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFileSize } from '../lib/api.ts';
import { clearNativeTempCache, getNativeTempCacheBytes, openInAppBrowser } from '../lib/native.ts';

type MenuPage =
  | 'home'
  | 'about'
  | 'terms'
  | 'privacy'
  | 'disclaimer'
  | 'sources'
  | 'contact';

interface MenuDrawerProps {
  open: boolean;
  isNativeEngine: boolean;
  savedCount: number;
  alertsCount: number;
  totalPdfs: number;
  onClose: () => void;
  onOpenSaved: () => void;
  onOpenAlerts: () => void;
}

export function MenuDrawer({
  open,
  isNativeEngine,
  savedCount,
  alertsCount,
  totalPdfs,
  onClose,
  onOpenSaved,
  onOpenAlerts,
}: MenuDrawerProps) {
  const [page, setPage] = useState<MenuPage>('home');
  const [cacheBytes, setCacheBytes] = useState(0);
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPage('home');
      setCacheClearedMsg(null);
      setCacheBytes(isNativeEngine ? getNativeTempCacheBytes() : 0);
    }
  }, [open, isNativeEngine]);

  if (!open) return null;

  const handleClearCache = () => {
    if (isNativeEngine) {
      clearNativeTempCache();
      setCacheBytes(getNativeTempCacheBytes());
    } else {
      setCacheBytes(0);
    }
    setCacheClearedMsg('Temp cache cleared — 0 KB used on device.');
    window.setTimeout(() => setCacheClearedMsg(null), 3000);
  };

  const pageTitle: Record<MenuPage, string> = {
    home: 'RajPaper',
    about: 'About RajPaper',
    terms: 'Terms & Conditions',
    privacy: 'Privacy Policy',
    disclaimer: 'Disclaimer',
    sources: 'Official Sources',
    contact: 'Contact & Feedback',
  };

  const menuItems: Array<{
    id: Exclude<MenuPage, 'home'>;
    label: string;
    subtitle: string;
    icon: typeof Info;
  }> = [
    {
      id: 'about',
      label: 'About RajPaper',
      subtitle: 'App features, online streaming & zero storage mode',
      icon: Info,
    },
    {
      id: 'disclaimer',
      label: 'Disclaimer',
      subtitle: 'Independent educational portal — not a govt app',
      icon: ShieldAlert,
    },
    {
      id: 'terms',
      label: 'Terms & Conditions',
      subtitle: 'Usage guidelines & official content rules',
      icon: FileText,
    },
    {
      id: 'privacy',
      label: 'Privacy Policy',
      subtitle: 'No login, no tracking, zero phone storage bloat',
      icon: ShieldCheck,
    },
    {
      id: 'sources',
      label: 'Official Sources',
      subtitle: 'rpsc.rajasthan.gov.in & rssb.rajasthan.gov.in',
      icon: Globe,
    },
    {
      id: 'contact',
      label: 'Contact & Feedback',
      subtitle: 'Report a broken link or suggest an improvement',
      icon: Mail,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-start bg-[#051A4B]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-drawer-heading"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-[86%] max-w-sm flex-col border-r border-[#E3DDD3] bg-[#F9F7F3] shadow-2xl"
      >
        {/* Royal Navy Header */}
        <div className="bg-[#051A4B] px-4 py-4 text-white">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {page !== 'home' ? (
                <button
                  type="button"
                  onClick={() => setPage('home')}
                  aria-label="Back to menu"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
                >
                  <ArrowLeft className="h-4.5 w-4.5" />
                </button>
              ) : (
                <img
                  src="/brand-logo.png"
                  alt="RajPaper"
                  className="h-10 w-10 shrink-0 rounded-full border border-[#D8B256]/60 object-contain"
                />
              )}
              <div className="min-w-0">
                <h2
                  id="menu-drawer-heading"
                  className="truncate font-display text-base font-semibold leading-tight text-white"
                >
                  {pageTitle[page]}
                </h2>
                <p className="truncate text-[11px] text-[#C8D4EA]">
                  {page === 'home' ? 'RPSC & RSSB · Online PDF Viewer' : 'RajPaper Information'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          {page === 'home' && (
            <>
              {/* Quick Shortcuts */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSaved();
                  }}
                  className="rp-press flex items-center gap-2 rounded-xl border border-[#E3DDD3] bg-white px-3 py-2.5 text-left hover:border-[#051A4B]"
                >
                  <Bookmark className="h-4 w-4 shrink-0 text-[#051A4B]" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#181C24]">Saved</div>
                    <div className="text-[10px] text-[#6E7684] tabular-nums">
                      {savedCount} link{savedCount === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAlerts();
                  }}
                  className="rp-press flex items-center gap-2 rounded-xl border border-[#E3DDD3] bg-white px-3 py-2.5 text-left hover:border-[#9A4B26]"
                >
                  <Bell className="h-4 w-4 shrink-0 text-[#9A4B26]" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#181C24]">Alerts</div>
                    <div className="text-[10px] text-[#6E7684] tabular-nums">
                      {alertsCount} active
                    </div>
                  </div>
                </button>
              </div>

              {/* Online Streaming / Zero Phone Storage Status */}
              <div className="rounded-2xl border border-[#1C5A3C]/20 bg-[#EBF5EE]/70 p-3.5">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1C5A3C] text-white">
                    <Cloud className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#181C24]">
                      Online Streaming Mode Active
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#455A4D]">
                      PDFs seedha official online server se khulti hain aur close karte hi temp
                      cache clear ho jata hai — mobile storage nahi bharega.
                    </p>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-[10.5px] font-semibold text-[#1C5A3C] tabular-nums">
                        Temp Cache: {cacheBytes > 0 ? formatFileSize(cacheBytes) : '0 KB'}
                      </span>
                      <button
                        type="button"
                        onClick={handleClearCache}
                        className="rp-press inline-flex h-7 items-center gap-1 rounded-md border border-[#1C5A3C]/30 bg-white px-2.5 text-[10.5px] font-medium text-[#1C5A3C] hover:bg-[#1C5A3C] hover:text-white"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Clear Cache</span>
                      </button>
                    </div>
                    {cacheClearedMsg && (
                      <p className="mt-1.5 text-[10.5px] font-medium text-[#1C5A3C]">
                        {cacheClearedMsg}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Navigation Items */}
              <div className="overflow-hidden rounded-2xl border border-[#E3DDD3] bg-white divide-y divide-[#EFEAE2]">
                {menuItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPage(item.id)}
                      className="rp-press flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[#FAF8F4]"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#051A4B]/[0.07] text-[#051A4B]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-[#181C24]">{item.label}</div>
                        <div className="truncate text-[11px] text-[#6E7684]">{item.subtitle}</div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#9BA3B2]" />
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 text-center text-[10.5px] text-[#6E7684]">
                <p className="font-semibold text-[#051A4B]">RajPaper · v2.4</p>
                <p className="mt-0.5 tabular-nums">
                  {totalPdfs > 0 ? `${totalPdfs.toLocaleString('en-IN')}+ ` : ''}Verified Official
                  Papers &amp; Keys
                </p>
              </div>
            </>
          )}

          {page === 'about' && (
            <div className="space-y-3 rounded-2xl border border-[#E3DDD3] bg-white p-4 text-xs leading-relaxed text-[#3D4654]">
              <h3 className="text-sm font-semibold text-[#051A4B]">
                Rajasthan Exam Papers — Simple, Fast &amp; Online
              </h3>
              <p>
                <strong>RajPaper</strong> ek fast aur clean study app hai jo{' '}
                <strong>RPSC</strong> aur <strong>RSSB (RSMSSB)</strong> ke official Master Question
                Papers, Provisional/Model Answer Keys aur Final Answer Keys ko exam, year aur shift
                ke hisaab se group karke dikhata hai.
              </p>
              <ul className="space-y-1.5 pl-4 list-disc">
                <li>Seedha app ke andar online PDF viewing — bina external browser redirect.</li>
                <li>Zero phone storage bloat — temp cache PDF band karte hi auto-clean hota hai.</li>
                <li>Saved Bookmarks me sirf tiny online link save hota hai (PDF file nahi).</li>
                <li>New exam paper &amp; answer key updates ke instant alerts.</li>
              </ul>
            </div>
          )}

          {page === 'disclaimer' && (
            <div className="space-y-3 rounded-2xl border border-[#9A4B26]/25 bg-white p-4 text-xs leading-relaxed text-[#3D4654]">
              <h3 className="text-sm font-semibold text-[#9A4B26]">Important Disclaimer</h3>
              <p>
                <strong>RajPaper is NOT an official government application</strong> and is not
                affiliated with, endorsed by, or connected to the Rajasthan Public Service
                Commission (RPSC), Rajasthan Staff Selection Board (RSSB / RSMSSB), or the
                Government of Rajasthan.
              </p>
              <p>
                This app is an independent educational aggregator created solely to help aspirants
                locate and read publicly available question papers and answer keys easily. All PDF
                documents are hosted on and streamed directly from official government domains:
              </p>
              <ul className="space-y-1 pl-4 list-disc font-mono text-[11px] text-[#051A4B]">
                <li>https://rpsc.rajasthan.gov.in</li>
                <li>https://rssb.rajasthan.gov.in</li>
              </ul>
              <p>
                For final authoritative information, results, objections, or corrections, always
                verify directly on the respective official board website.
              </p>
            </div>
          )}

          {page === 'terms' && (
            <div className="space-y-3 rounded-2xl border border-[#E3DDD3] bg-white p-4 text-xs leading-relaxed text-[#3D4654]">
              <h3 className="text-sm font-semibold text-[#051A4B]">Terms &amp; Conditions</h3>
              <p>By using RajPaper, you agree to the following simple terms:</p>
              <ul className="space-y-2 pl-4 list-disc">
                <li>
                  <strong>Educational Use Only:</strong> All exam papers and keys are provided
                  strictly for personal exam preparation and reference.
                </li>
                <li>
                  <strong>Source Availability:</strong> Documents stream directly from official
                  board servers. If a board removes, moves, or updates a PDF (for example, HTTP
                  404), RajPaper cannot guarantee its availability.
                </li>
                <li>
                  <strong>No Warranty:</strong> While we match papers and answer keys carefully by
                  exam, shift, and paper code, users should always cross-check official PDF codes.
                </li>
                <li>
                  <strong>Ownership:</strong> Copyright and ownership of all question papers and
                  answer keys belong solely to RPSC, RSSB, and the Government of Rajasthan.
                </li>
                <li>
                  <strong>Updates:</strong> Features and terms may be updated from time to time to
                  improve performance and reliability.
                </li>
              </ul>
            </div>
          )}

          {page === 'privacy' && (
            <div className="space-y-3 rounded-2xl border border-[#E3DDD3] bg-white p-4 text-xs leading-relaxed text-[#3D4654]">
              <h3 className="text-sm font-semibold text-[#051A4B]">Privacy Policy</h3>
              <ul className="space-y-2 pl-4 list-disc">
                <li>
                  <strong>No Account Required:</strong> RajPaper does not require login, phone
                  number, email, or personal registration.
                </li>
                <li>
                  <strong>No Personal Data Collection:</strong> We do not collect, sell, or share
                  your personal information with third parties.
                </li>
                <li>
                  <strong>Minimal On-Device Data:</strong> Your bookmarked paper links, dismissed
                  alerts, and notification preference are stored locally in small preferences (&lt;
                  100 KB).
                </li>
                <li>
                  <strong>Zero Permanent Storage Bloat:</strong> PDF files are loaded temporarily
                  in volatile cache while reading and are automatically removed when closed.
                </li>
                <li>
                  <strong>Notifications:</strong> Optional Android notifications are used solely
                  to alert you about newly detected official exam papers or answer keys.
                </li>
              </ul>
            </div>
          )}

          {page === 'sources' && (
            <div className="space-y-2.5">
              {[
                {
                  name: 'RPSC Official Portal',
                  url: 'https://rpsc.rajasthan.gov.in',
                  desc: 'Rajasthan Public Service Commission — Ajmer',
                },
                {
                  name: 'RSSB Official Portal',
                  url: 'https://rssb.rajasthan.gov.in/oldpapers',
                  desc: 'Rajasthan Staff Selection Board (formerly RSMSSB) — Jaipur',
                },
              ].map((src) => (
                <div
                  key={src.url}
                  className="rounded-2xl border border-[#E3DDD3] bg-white p-4 space-y-2"
                >
                  <div>
                    <div className="text-sm font-semibold text-[#051A4B]">{src.name}</div>
                    <p className="mt-0.5 text-[11px] text-[#6E7684]">{src.desc}</p>
                    <p className="mt-1 font-mono text-[10.5px] text-[#1C5A3C] break-all">
                      {src.url}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openInAppBrowser(src.url)}
                    className="rp-press inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#051A4B] px-3 text-[11px] font-medium text-white hover:bg-[#0B2A70]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open Official Portal</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {page === 'contact' && (
            <div className="space-y-3 rounded-2xl border border-[#E3DDD3] bg-white p-4 text-xs leading-relaxed text-[#3D4654]">
              <h3 className="text-sm font-semibold text-[#051A4B]">Contact &amp; Feedback</h3>
              <p>
                Agar kisi exam paper ka link kaam nahi kar raha hai, ya koi naya feature suggest
                karna hai, to GitHub repository par issue raise kar sakte hain ya official portal
                se PDF check kar sakte hain.
              </p>
              <div className="rounded-xl bg-[#F5F2EC] p-3 text-[11px]">
                <p className="font-semibold text-[#181C24]">Quick Tip</p>
                <p className="mt-1 text-[#555E6B]">
                  Home screen par <strong>Sync</strong> button dabane se latest RPSC &amp; RSSB
                  links turant refresh ho jate hain.
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
