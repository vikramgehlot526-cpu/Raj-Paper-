import { Check, CheckCircle2, ChevronDown, Download, Eye, FileText, Loader2, Trash2 } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { ExamGroup, PairedPaper, UploadDocKind, ViewerDocument } from '../../shared/types.ts';
import { formatFileSize } from '../lib/api.ts';
import { hasNativePdfEngine, isNativeAndroidApp } from '../lib/native.ts';

interface ExamGroupCardProps {
  group: ExamGroup;
  expanded: boolean;
  index?: number;
  savedUrls?: Set<string>;
  downloadingUrl?: string | null;
  onToggle: (examKey: string) => void;
  onViewPdf: (doc: ViewerDocument) => void;
  onDownloadInApp?: (doc: ViewerDocument) => void;
  onDeleteLocal: (id: string) => void;
}

const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, i: 1,
  second: 2, '2nd': 2, ii: 2,
  third: 3, '3rd': 3, iii: 3,
  fourth: 4, '4th': 4, iv: 4,
  fifth: 5, '5th': 5, v: 5,
  sixth: 6, '6th': 6, vi: 6,
  seventh: 7, '7th': 7, vii: 7,
  eighth: 8, '8th': 8, viii: 8,
  ninth: 9, '9th': 9, ix: 9,
  tenth: 10, '10th': 10, x: 10,
};

interface ShiftSection {
  key: string;
  label: string;
  subtitle: string;
  order: number;
  codes: string[];
  papers: PairedPaper[];
}

function getPaperShiftInfo(paper: PairedPaper): { key: string; label: string; order: number } | null {
  const txt = `${paper.paperLabel}`;
  const low = txt.toLowerCase();

  // 1. Explicit "First Shift", "2nd Shift", "Shift 3"
  const mShiftBefore = low.match(
    /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))\s+shift\b/
  );
  if (mShiftBefore) {
    const n = ORDINALS[mShiftBefore[1]] ?? parseInt(mShiftBefore[1], 10);
    return { key: `shift-${n}`, label: `Shift ${n}`, order: n };
  }
  const mShiftAfter = low.match(/\bshift\s*[-:]?\s*(\d+|i{1,3}|iv|vi{0,3}|ix|x)\b/);
  if (mShiftAfter) {
    const n = ORDINALS[mShiftAfter[1]] ?? parseInt(mShiftAfter[1], 10);
    return { key: `shift-${n}`, label: `Shift ${n}`, order: n };
  }

  // 2. Explicit "1st Phase", "Phase 2"
  const mPhaseBefore = low.match(
    /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))\s+phase\b/
  );
  if (mPhaseBefore) {
    const n = ORDINALS[mPhaseBefore[1]] ?? parseInt(mPhaseBefore[1], 10);
    return { key: `phase-${n}`, label: `Phase ${n}`, order: n };
  }
  const mPhaseAfter = low.match(/\bphase\s*[-:]?\s*(\d+|i{1,3}|iv|vi{0,3}|ix|x)\b/);
  if (mPhaseAfter) {
    const n = ORDINALS[mPhaseAfter[1]] ?? parseInt(mPhaseAfter[1], 10);
    return { key: `phase-${n}`, label: `Phase ${n}`, order: n };
  }

  // 3. Date + Morning/Afternoon/Evening (e.g. Fourth Class Employee 19-09-2025 Morning/Evening)
  const todMatch = low.match(/\b(morning|afternoon|evening)\b/);
  if (todMatch && paper.date) {
    const todOrder = todMatch[1] === 'morning' ? 1 : todMatch[1] === 'afternoon' ? 2 : 3;
    const dm = paper.date.match(/(\d{2})[-/](\d{2})[-/](\d{4})/);
    const dateKey = dm ? `${dm[3]}${dm[2]}${dm[1]}` : paper.date;
    const todTitle = todMatch[1].charAt(0).toUpperCase() + todMatch[1].slice(1);
    return {
      key: `tod-${dateKey}-${todOrder}`,
      label: `${paper.date} · ${todTitle}`,
      order: Number(`${dateKey}${todOrder}`) || todOrder,
    };
  }

  // 4. RPSC Paper-I / Paper-II / Paper-III / Paper-IV
  const mPaper = low.match(/\bpaper\s*[-–:]?\s*(i{1,3}|iv|v|0?[1-4])\b/);
  if (mPaper) {
    const n = ORDINALS[mPaper[1]] ?? parseInt(mPaper[1], 10);
    return { key: `paper-${n}`, label: `Paper ${n}`, order: n };
  }

  return null;
}

function buildShiftSections(papers: PairedPaper[]): ShiftSection[] | null {
  if (papers.length < 2) return null;
  const buckets = new Map<string, ShiftSection>();
  let matchedCount = 0;

  for (const p of papers) {
    const info = getPaperShiftInfo(p);
    const key = info ? info.key : 'other';
    const label = info ? info.label : 'Other Papers';
    const order = info ? info.order : 999999999;
    if (info) matchedCount++;

    const existing = buckets.get(key);
    if (existing) {
      existing.papers.push(p);
      if (p.paperCode && !existing.codes.includes(p.paperCode)) {
        existing.codes.push(p.paperCode);
      }
      if (!existing.subtitle && p.date && !label.includes(p.date)) {
        existing.subtitle = p.date;
      }
    } else {
      buckets.set(key, {
        key,
        label,
        subtitle: p.date && !label.includes(p.date) ? p.date : '',
        order,
        codes: p.paperCode ? [p.paperCode] : [],
        papers: [p],
      });
    }
  }

  // Only split into separate Shift sections when there are at least 2 distinct shift/phase/paper groups
  const realGroups = [...buckets.values()].filter((b) => b.key !== 'other');
  if (realGroups.length < 2 || matchedCount < 2) return null;

  return [...buckets.values()].sort((a, b) => a.order - b.order);
}

const ExamGroupCardImpl = ({
  group,
  expanded,
  index = 0,
  savedUrls,
  downloadingUrl,
  onToggle,
  onViewPdf,
  onDownloadInApp,
  onDeleteLocal,
}: ExamGroupCardProps) => {
  const [selectedYear, setSelectedYear] = useState<number | 'ALL'>('ALL');
  const [selectedShift, setSelectedShift] = useState<string>('ALL');
  const [showAllPapers, setShowAllPapers] = useState(false);

  const isRpsc = group.board === 'RPSC';
  const accentText = isRpsc ? 'text-[#051A4B]' : 'text-[#9A4B26]';
  const accentBg = isRpsc ? 'bg-[#051A4B] hover:bg-[#0B2A70]' : 'bg-[#9A4B26] hover:bg-[#7D3C1D]';
  const activeTabClass = isRpsc ? 'bg-[#051A4B] text-white shadow-xs' : 'bg-[#9A4B26] text-white shadow-xs';
  const yearChipBg = isRpsc
    ? 'bg-[#051A4B]/[0.06] text-[#051A4B]'
    : 'bg-[#9A4B26]/[0.08] text-[#9A4B26]';
  const shiftHeaderBg = isRpsc
    ? 'bg-[#051A4B]/[0.05] border-[#051A4B]/12'
    : 'bg-[#9A4B26]/[0.05] border-[#9A4B26]/12';
  const animateEntrance = index < 6;
  const enterDelayMs = animateEntrance ? index * 30 : 0;

  // Limit initial expanded rows so huge exams (e.g. 152 RAS papers) open instantaneously without lag on Android
  const MAX_INITIAL_ROWS = 24;
  const totalFilteredPapers =
    selectedYear === 'ALL'
      ? group.papers.length
      : group.papers.filter((p) => p.year === selectedYear).length;
  const isCapped = !showAllPapers && totalFilteredPapers > MAX_INITIAL_ROWS;

  // Default to the latest year when an exam spans multiple years and user hasn't picked one yet?
  // Keep "All" as default when single-year, or show year-by-year sections cleanly!
  const yearFilteredPapers = useMemo(() => {
    const list =
      selectedYear === 'ALL'
        ? group.papers
        : group.papers.filter((p) => p.year === selectedYear);
    return isCapped ? list.slice(0, MAX_INITIAL_ROWS) : list;
  }, [group.papers, selectedYear, isCapped]);

  // Build Shift sections per year (so "All Years" never merges 2026 Shift 1 with 2024 Shift 1!)
  const yearBlocks = useMemo(() => {
    const yearsToShow =
      selectedYear === 'ALL' ? group.years : [selectedYear];
    return yearsToShow
      .map((yr) => {
        const list = yearFilteredPapers.filter((p) => p.year === yr);
        const shiftSections = buildShiftSections(list);
        return { year: yr, papers: list, shiftSections };
      })
      .filter((b) => b.papers.length > 0);
  }, [group.years, selectedYear, yearFilteredPapers]);

  // Show clickable Shift filter pills when viewing a single year (or when exam has only 1 year)
  const activeShiftSections =
    yearBlocks.length === 1 ? yearBlocks[0].shiftSections : null;

  const handleYearChange = (yr: number | 'ALL') => {
    setSelectedYear(yr);
    setSelectedShift('ALL');
    setShowAllPapers(false);
  };

  const renderPaperRow = (paper: PairedPaper) => {
    const isMatched = Boolean(paper.questionPaperUrl && paper.finalKeyUrl);
    const isLocal = Boolean(paper.isLocalUpload && paper.localUploadId);

    const openDoc = (docKind: UploadDocKind, url: string) => {
      onViewPdf({
        title: `${paper.familyName} — ${paper.paperLabel}`,
        subtitle: `${paper.year}`,
        board: paper.board,
        docKind,
        url,
        isLocalUpload: isLocal,
        localUploadId: paper.localUploadId,
        paperCode: paper.paperCode,
      });
    };

    const renderDocAction = (
      docKind: UploadDocKind,
      url: string,
      label: string,
      primaryClass: string,
      icon?: 'file' | 'check'
    ) => {
      const docPayload: ViewerDocument = {
        title: `${paper.familyName} — ${paper.paperLabel}`,
        subtitle: `${paper.year}`,
        board: paper.board,
        docKind,
        url,
        isLocalUpload: isLocal,
        localUploadId: paper.localUploadId,
        paperCode: paper.paperCode,
      };
      const isSavedOffline = !isLocal && Boolean(savedUrls?.has(url));
      const isDownloadingThis = !isLocal && downloadingUrl === url;
      const useInAppDl = !isLocal && Boolean(onDownloadInApp) && (hasNativePdfEngine() || isNativeAndroidApp());

      return (
        <div className="rp-press inline-flex overflow-hidden rounded-xl shadow-[0_1px_2px_rgba(5,26,75,0.08)]">
          <button
            type="button"
            onClick={() => openDoc(docKind, url)}
            className={`inline-flex h-9 items-center justify-center gap-1.5 px-3 text-[11.5px] font-medium transition-colors whitespace-nowrap ${primaryClass}`}
          >
            {icon === 'file' && <FileText className="h-3.5 w-3.5 shrink-0" />}
            {icon === 'check' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
            <span>{label}</span>
            <Eye className="h-3 w-3 opacity-80 shrink-0" />
          </button>
          {useInAppDl ? (
            <button
              type="button"
              onClick={() => {
                if (isSavedOffline) {
                  openDoc(docKind, url);
                } else {
                  onDownloadInApp?.(docPayload);
                }
              }}
              aria-label={isSavedOffline ? `Open saved ${label}` : `Download ${label} in app`}
              title={isSavedOffline ? 'Saved offline — tap to open in app' : `Download ${label} inside RajPaper`}
              className={`inline-flex h-9 w-9 items-center justify-center border-l transition-colors ${
                isSavedOffline
                  ? 'border-white/25 bg-[#1C5A3C] text-white'
                  : docKind === 'prov'
                    ? 'border-[#C9C0B2] bg-white text-[#555E6B] hover:bg-[#F2EFE9] hover:text-[#181C24]'
                    : 'border-white/20 text-white hover:brightness-90 ' +
                      (docKind === 'final' ? 'bg-[#1C5A3C]' : isRpsc ? 'bg-[#051A4B]' : 'bg-[#9A4B26]')
              }`}
            >
              {isDownloadingThis ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : isSavedOffline ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
          ) : (
            <a
              href={isLocal ? `${url}?download=1` : url}
              target={isLocal ? undefined : '_blank'}
              rel={isLocal ? undefined : 'noopener noreferrer'}
              download={isLocal ? true : undefined}
              aria-label={`Download ${label}`}
              title={`Download ${label} PDF`}
              className={`inline-flex h-9 w-9 items-center justify-center border-l transition-colors ${
                docKind === 'prov'
                  ? 'border-[#C9C0B2] bg-white text-[#555E6B] hover:bg-[#F2EFE9] hover:text-[#181C24]'
                  : 'border-white/20 text-white hover:brightness-90 ' +
                    (docKind === 'final' ? 'bg-[#1C5A3C]' : isRpsc ? 'bg-[#051A4B]' : 'bg-[#9A4B26]')
              }`}
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
            </a>
          )}
        </div>
      );
    };

    return (
      <div key={paper.id} className="flex flex-col gap-2 bg-white px-3.5 py-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13px] font-medium leading-snug text-[#181C24]">
                {paper.paperLabel}
              </span>
              {paper.paperCode && (
                <span className="inline-flex items-center rounded border border-[#C9C0B2] bg-[#F2EFE9] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-[#181C24]">
                  CODE {paper.paperCode}
                </span>
              )}
              {isMatched && (
                <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#1C5A3C]">
                  <CheckCircle2 className="h-3 w-3" />
                  Verified
                </span>
              )}
            </div>
            <p className="mt-0.5 font-mono text-[10px] text-[#6E7684] tabular-nums">
              {paper.date ? `${paper.date} · ` : ''}
              {paper.sourceLabel === 'local_upload'
                ? `Uploaded PDF${paper.sizeBytes ? ` · ${formatFileSize(paper.sizeBytes)}` : ''}`
                : paper.sourceLabel === 'verified_mirror'
                  ? 'Verified Master Paper Mirror'
                  : `Official ${paper.board === 'RPSC' ? 'rpsc.rajasthan.gov.in' : 'rssb.rajasthan.gov.in'}`}
            </p>
          </div>

          {isLocal && paper.localUploadId && (
            <button
              type="button"
              onClick={() => onDeleteLocal(paper.localUploadId!)}
              aria-label="Delete uploaded PDF"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E3DDD3] bg-white text-[#6E7684] hover:text-[#9A4B26] shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Master Paper + Prov/Model Key + Final Answer Key (tap to view in-app, icon to download; blank when not uploaded) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {paper.questionPaperUrl &&
            renderDocAction('qp', paper.questionPaperUrl, 'Master Paper', `text-white ${accentBg}`, 'file')}

          {paper.provisionalKeyUrl &&
            renderDocAction(
              'prov',
              paper.provisionalKeyUrl,
              'Prov. Key',
              'border border-r-0 border-[#C9C0B2] bg-white text-[#181C24] hover:bg-[#F6F3ED]'
            )}

          {paper.finalKeyUrl &&
            renderDocAction(
              'final',
              paper.finalKeyUrl,
              'Final Key',
              'bg-[#1C5A3C] text-white hover:bg-[#15452E]',
              'check'
            )}
        </div>
      </div>
    );
  };

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-white transition-[transform,box-shadow,border-color] duration-200 ease-out ${
        animateEntrance ? 'rp-card-enter' : ''
      } ${
        expanded
          ? 'border-[#C9C0B2] shadow-[0_8px_24px_rgba(5,26,75,0.08)]'
          : 'rp-exam-card border-[#E6E0D6] shadow-[0_1px_2px_rgba(5,26,75,0.04)] hover:border-[#CFC6B8] md:hover:-translate-y-0.5 md:hover:shadow-[0_8px_22px_rgba(5,26,75,0.07)]'
      }`}
      style={animateEntrance ? { animationDelay: `${enterDelayMs}ms` } : undefined}
    >
      <button
        type="button"
        onClick={() => onToggle(group.examKey)}
        aria-expanded={expanded}
        className="rp-press flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#FAF8F4]/90 sm:px-5"
      >
        <div
          className={`flex h-11 w-12 shrink-0 flex-col items-center justify-center rounded-xl font-mono tabular-nums ${yearChipBg}`}
        >
          <span className="text-[11px] font-bold leading-none">{group.latestYear}</span>
          <span className="mt-1 text-[9px] font-medium leading-none opacity-75">
            {group.years.length > 1 ? `${group.years.length} yrs` : group.board}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug text-[#181C24] sm:text-[15.5px]">
            {group.familyName}
          </h3>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-[#6E7684] tabular-nums">
            <span className={`font-semibold ${accentText}`}>{group.board}</span>
            <span aria-hidden="true">·</span>
            <span>
              {group.qpCount} Paper{group.qpCount === 1 ? '' : 's'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {group.finalCount} Final Key{group.finalCount === 1 ? '' : 's'}
            </span>
            {group.pairedFinalCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-[#1C5A3C]">
                  <CheckCircle2 className="h-3 w-3" />
                  {group.pairedFinalCount} Matched
                </span>
              </>
            )}
          </div>
        </div>
        <span
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
            expanded ? 'bg-[#051A4B]/8 text-[#051A4B]' : 'text-[#6E7684]'
          }`}
        >
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ease-out ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {expanded && (
        <div className="rp-accordion-panel border-t border-[#E3DDD3] bg-[#F6F3ED]/60">
          {/* Exam Year Filter Pills */}
          {group.years.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E3DDD3] bg-[#F6F3ED] px-4 py-2.5 sm:px-5">
              <span className="mr-1 text-[11px] font-medium text-[#6E7684]">Year:</span>
              <button
                type="button"
                onClick={() => handleYearChange('ALL')}
                className={`h-7 rounded px-2.5 text-[11px] font-medium transition-colors ${
                  selectedYear === 'ALL'
                    ? activeTabClass
                    : 'border border-[#D6CEC2] bg-white text-[#555E6B] hover:text-[#181C24]'
                }`}
              >
                All ({group.papers.length})
              </button>
              {group.years.map((yr) => {
                const yrCount = group.papers.filter((p) => p.year === yr).length;
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => handleYearChange(yr)}
                    className={`h-7 rounded px-2.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                      selectedYear === yr
                        ? activeTabClass
                        : 'border border-[#D6CEC2] bg-white text-[#181C24] hover:border-[#181C24]'
                    }`}
                  >
                    {yr} ({yrCount})
                  </button>
                );
              })}
            </div>
          )}

          {/* Shift / Phase Filter Pills (shows when current year has 2+ distinct shifts) */}
          {activeShiftSections && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E3DDD3] bg-white px-4 py-2.5 sm:px-5">
              <span className="mr-1 text-[11px] font-medium text-[#6E7684]">Shift:</span>
              <button
                type="button"
                onClick={() => setSelectedShift('ALL')}
                className={`h-7 rounded px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  selectedShift === 'ALL'
                    ? 'bg-[#181C24] text-white'
                    : 'border border-[#D6CEC2] bg-[#F9F7F3] text-[#555E6B] hover:text-[#181C24]'
                }`}
              >
                All ({activeShiftSections.length})
              </button>
              {activeShiftSections.map((sec) => (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setSelectedShift(sec.key)}
                  className={`h-7 rounded px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    selectedShift === sec.key
                      ? 'bg-[#181C24] text-white'
                      : 'border border-[#D6CEC2] bg-[#F9F7F3] text-[#181C24] hover:border-[#181C24]'
                  }`}
                >
                  {sec.label}
                  {sec.papers.length > 1 ? ` (${sec.papers.length})` : ''}
                </button>
              ))}
            </div>
          )}

          {/* Year Blocks -> Dedicated Shift / Phase Sections */}
          <div className="space-y-3 p-3 sm:p-4">
            {yearBlocks.map((block) => {
              const showYearBanner = group.years.length > 1 && selectedYear === 'ALL';
              const sectionsToRender =
                block.shiftSections && yearBlocks.length === 1 && selectedShift !== 'ALL'
                  ? block.shiftSections.filter((s) => s.key === selectedShift)
                  : block.shiftSections;

              return (
                <div key={block.year} className="space-y-2.5">
                  {showYearBanner && (
                    <div className="flex items-center justify-between border-b border-[#D6CEC2] pb-1">
                      <span className="font-mono text-xs font-bold tracking-wide text-[#181C24]">
                        {block.year} EXAM
                      </span>
                      <span className="text-[11px] text-[#6E7684] tabular-nums">
                        {block.papers.length} paper{block.papers.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  )}

                  {sectionsToRender ? (
                    <div
                      className={`grid gap-2.5 ${
                        sectionsToRender.every((s) => s.papers.length <= 2)
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1'
                      }`}
                    >
                      {sectionsToRender.map((sec) => (
                        <section
                          key={`${block.year}-${sec.key}`}
                          className="overflow-hidden rounded-lg border border-[#DCD5C9] bg-white"
                        >
                          <div
                            className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 ${shiftHeaderBg}`}
                          >
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span
                                className={`text-xs font-bold uppercase tracking-wider ${accentText}`}
                              >
                                {sec.label}
                              </span>
                              {sec.subtitle && (
                                <span className="font-mono text-[10.5px] text-[#555E6B] tabular-nums">
                                  {sec.subtitle}
                                </span>
                              )}
                              {sec.codes.length === 1 && (
                                <span className="rounded border border-[#C9C0B2] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#181C24]">
                                  CODE {sec.codes[0]}
                                </span>
                              )}
                            </div>
                            <span className="text-[10.5px] font-medium text-[#6E7684] tabular-nums">
                              {sec.papers.length} {sec.papers.length === 1 ? 'paper' : 'sets/papers'}
                            </span>
                          </div>

                          <div
                            className={
                              sec.papers.length > 2
                                ? 'grid grid-cols-1 divide-y divide-[#EAE4DA] sm:grid-cols-2 sm:gap-px sm:bg-[#EAE4DA] sm:divide-y-0'
                                : 'divide-y divide-[#EAE4DA]'
                            }
                          >
                            {sec.papers.map(renderPaperRow)}
                          </div>
                        </section>
                      ))}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EAE4DA] overflow-hidden rounded-lg border border-[#DCD5C9] bg-white">
                      {block.papers.map(renderPaperRow)}
                    </div>
                  )}
                </div>
              );
            })}

            {isCapped && (
              <button
                type="button"
                onClick={() => setShowAllPapers(true)}
                className="rp-press flex h-10 w-full items-center justify-center rounded-xl border border-[#D6CEC2] bg-white text-xs font-semibold text-[#051A4B] hover:bg-[#FAF8F4]"
              >
                Show all {totalFilteredPapers} papers ({totalFilteredPapers - MAX_INITIAL_ROWS} more)
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
};

export const ExamGroupCard = memo(ExamGroupCardImpl);
