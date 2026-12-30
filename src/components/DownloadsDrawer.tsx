import { Bookmark, Cloud, Eye, Trash2, X } from 'lucide-react';
import type { UploadDocKind, ViewerDocument } from '../../shared/types.ts';

export interface SavedBookmarkItem {
  url: string;
  title: string;
  board: 'RPSC' | 'RSSB';
  docKind: UploadDocKind;
  paperCode?: string;
  year: number;
  savedAt: number;
}

interface DownloadsDrawerProps {
  open: boolean;
  items: SavedBookmarkItem[];
  onClose: () => void;
  onViewPdf: (doc: ViewerDocument) => void;
  onRemoveBookmark: (url: string) => void;
  onClearAll: () => void;
}

function formatSavedTime(ts: number): string {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function DownloadsDrawer({
  open,
  items,
  onClose,
  onViewPdf,
  onRemoveBookmark,
  onClearAll,
}: DownloadsDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#051A4B]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="downloads-heading"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#E3DDD3] bg-[#F9F7F3] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E3DDD3] bg-white px-4 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#051A4B] text-[#D8B256]">
              <Bookmark className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 id="downloads-heading" className="text-sm font-semibold text-[#181C24]">
                Saved Papers
              </h2>
              <p className="text-[11px] text-[#6E7684] tabular-nums">
                {items.length} bookmark{items.length === 1 ? '' : 's'} · 0 MB phone storage
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="rp-press rounded-lg border border-[#E3DDD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#6E7684] hover:border-[#9A4B26]/40 hover:text-[#9A4B26]"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close saved papers"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#555E6B] hover:bg-[#F2EFE9]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Online Mode Info Banner */}
        <div className="flex items-center gap-2 border-b border-[#1C5A3C]/15 bg-[#EBF5EE]/70 px-4 py-2.5 text-[11px] text-[#1C5A3C]">
          <Cloud className="h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>Online Mode:</strong> Sirf link bookmark hota hai — PDF seedha online open
            hoti hai, phone storage nahi bharta.
          </span>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C9C0B2] bg-white px-5 py-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#051A4B]/8 text-[#051A4B]">
                <Bookmark className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-semibold text-[#181C24]">
                Abhi koi paper saved nahi hai
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#6E7684]">
                Kisi bhi exam paper par Bookmark icon dabayein — uska online link yahan turant
                save ho jayega (0 MB phone storage).
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isRpsc = item.board === 'RPSC';
              const badgeColor = isRpsc
                ? 'bg-[#051A4B]/10 text-[#051A4B]'
                : 'bg-[#9A4B26]/10 text-[#9A4B26]';
              const kindText =
                item.docKind === 'final'
                  ? 'Final Key'
                  : item.docKind === 'prov'
                    ? 'Prov. Key'
                    : 'Master Paper';

              return (
                <article
                  key={item.url}
                  className="rounded-2xl border border-[#E3DDD3] bg-white p-3.5 shadow-[0_1px_2px_rgba(5,26,75,0.04)] space-y-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${badgeColor}`}>
                        {item.board}
                      </span>
                      <span className="rounded-md border border-[#D6CEC2] bg-[#F6F3ED] px-1.5 py-0.5 text-[10px] font-medium text-[#181C24]">
                        {kindText}
                      </span>
                      {item.paperCode && (
                        <span className="font-mono text-[10px] font-semibold text-[#555E6B]">
                          CODE {item.paperCode}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#1C5A3C]">
                        <Cloud className="h-3 w-3" />
                        Online
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-[13px] font-semibold leading-snug text-[#181C24]">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 font-mono text-[10px] text-[#6E7684] tabular-nums">
                      {item.year}
                      {item.savedAt ? ` · Saved ${formatSavedTime(item.savedAt)}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onViewPdf({
                          title: item.title,
                          subtitle: String(item.year || ''),
                          board: item.board,
                          docKind: item.docKind,
                          url: item.url,
                          paperCode: item.paperCode || undefined,
                        })
                      }
                      className="rp-press inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#051A4B] px-3 text-[11.5px] font-medium text-white hover:bg-[#0B2A70]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Open Online in App</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveBookmark(item.url)}
                      aria-label="Remove bookmark"
                      title="Remove from Saved"
                      className="rp-press inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-[#E3DDD3] bg-white text-[#6E7684] hover:border-[#9A4B26]/40 hover:text-[#9A4B26]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
