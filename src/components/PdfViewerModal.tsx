import { Download, ExternalLink, X } from 'lucide-react';
import { useState } from 'react';
import type { ViewerDocument } from '../../shared/types.ts';

interface PdfViewerModalProps {
  doc: ViewerDocument;
  onClose: () => void;
}

export function PdfViewerModal({ doc, onClose }: PdfViewerModalProps) {
  const isLocal = Boolean(doc.isLocalUpload && doc.localUploadId);
  const [mode, setMode] = useState<'preview' | 'direct'>(isLocal ? 'direct' : 'preview');

  const directUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf` : doc.url;
  const downloadUrl = isLocal ? `/api/files/${doc.localUploadId}/pdf?download=1` : doc.url;
  const embedSrc =
    isLocal || mode === 'direct'
      ? directUrl
      : `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(doc.url)}`;

  const kindLabel =
    doc.docKind === 'final'
      ? 'Final Answer Key'
      : doc.docKind === 'prov'
        ? 'Provisional / Model Key'
        : 'Master Question Paper';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#181C24]/92 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3DDD3] bg-white px-3 py-2.5 sm:rounded-t-lg sm:px-4 sm:py-3">
        <div className="min-w-0 flex-1">
          <h2 id="viewer-heading" className="truncate text-sm font-semibold text-[#181C24]">
            {doc.title}
          </h2>
          <p className="truncate text-[11px] text-[#6E7684]">
            {doc.board} · {kindLabel}
            {doc.paperCode ? ` · CODE ${doc.paperCode}` : ''}
            {doc.subtitle ? ` · ${doc.subtitle}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isLocal && (
            <div className="hidden sm:inline-flex rounded-md border border-[#E3DDD3] bg-[#F2EFE9] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode('preview')}
                className={`h-7 rounded px-2 font-medium transition-colors ${
                  mode === 'preview' ? 'bg-[#181C24] text-white' : 'text-[#555E6B] hover:text-[#181C24]'
                }`}
              >
                In-App
              </button>
              <button
                type="button"
                onClick={() => setMode('direct')}
                className={`h-7 rounded px-2 font-medium transition-colors ${
                  mode === 'direct' ? 'bg-[#181C24] text-white' : 'text-[#555E6B] hover:text-[#181C24]'
                }`}
              >
                Direct
              </button>
            </div>
          )}

          {!isLocal && (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'preview' ? 'direct' : 'preview'))}
              className="inline-flex h-8 sm:hidden items-center rounded-md border border-[#C9C0B2] bg-white px-2 text-[11px] font-medium text-[#181C24]"
            >
              {mode === 'preview' ? 'Direct' : 'In-App'}
            </button>
          )}

          <a
            href={downloadUrl}
            target={isLocal ? undefined : '_blank'}
            rel={isLocal ? undefined : 'noopener noreferrer'}
            download={isLocal ? true : undefined}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-[#1B365D] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#142947] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download</span>
          </a>

          {!isLocal && (
            <a
              href={doc.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open PDF in new tab"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF viewer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] text-[#181C24] hover:bg-[#F2EFE9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 bg-[#525659] sm:rounded-b-lg overflow-hidden">
        <iframe
          key={`${mode}-${embedSrc}`}
          src={embedSrc}
          title={doc.title}
          className="h-full w-full border-0 bg-[#525659]"
        />
      </div>

      {!isLocal && (
        <div className="bg-[#181C24] px-3 py-1.5 text-center text-[11px] text-[#E3DDD3]">
          Agar preview blank dikhe to upar <strong className="text-white">Direct</strong> ya{' '}
          <strong className="text-white">Download</strong> par tap karein.
        </div>
      )}
    </div>
  );
}
