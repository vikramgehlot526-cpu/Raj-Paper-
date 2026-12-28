import type {
  ArchiveResponse,
  BoardType,
  ExamGroup,
  PairedPaper,
  PaperNotification,
  UploadDocKind,
} from '../../shared/types.ts';
import { hasNativeHttp, nativeHttpGetText } from './native.ts';

const OFFICIAL_GOV_HOSTS = new Set([
  'rpsc.rajasthan.gov.in',
  'rssb.rajasthan.gov.in',
  'rsmssb.rajasthan.gov.in',
]);

const RSSB_INDEX_URL = 'https://www.saranexams.in/p/rssb-question-paper-answer-key.html';
const RPSC_INDEX_URL = 'https://www.saranexams.in/p/rpsc-question-papers-answer-keys.html';
const RAJCAL_RSSB_URL = 'https://rajcalendar.in/articles/rssb-rajasthan-old-exam-papers.html';
const RAJCAL_RPSC_URL = 'https://rajcalendar.in/articles/rajasthan-rpsc-old-exam-papers.html';

const EXTRAS_KEY = 'rajpaper_live_extras_v1';
const ALERTS_KEY = 'rajpaper_live_alerts_v1';
const LAST_SYNC_KEY = 'rajpaper_last_sync_at';

interface RawRssbRow {
  examName?: string;
  paperTitle?: string;
  qpLink?: string;
  profKey?: string;
  finalKey?: string;
}

interface RawRajcalRssbRow {
  exam_name?: string;
  exam_year?: string | number;
  title?: string;
  file_name?: string;
  created_at?: string;
}

interface RawRpscRow {
  type?: string;
  date?: string;
  year?: string | number;
  examName?: string;
  title?: string;
  url?: string;
}

interface RawRajcalRpscRow {
  date?: string;
  exam?: string;
  desc?: string;
  pdf?: string;
}

function isOfficialPdfUrl(raw?: string): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (!OFFICIAL_GOV_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /\.pdf(\?|$)/i.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

function extractJsonArray<T>(html: string, varName: string): T[] {
  const re = new RegExp(`(?:const|var|let)\\s+${varName}\\s*=\\s*(\\[[\\s\\S]*?\\]);`);
  const match = html.match(re);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function cleanText(raw?: string): string {
  return String(raw || '')
    .replace(/[\u2190-\u27BF\u2B00-\u2BFF\uFE0F]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYear(text: string): number {
  const m = text.match(/\b(20\d{2}|199\d)\b/);
  if (m) {
    const y = Number(m[1]);
    if (y >= 1995 && y <= 2030) return y;
  }
  return new Date().getFullYear();
}

function simpleId(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function loadLiveExtras(): PairedPaper[] {
  try {
    const raw = localStorage.getItem(EXTRAS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PairedPaper[]) : [];
  } catch {
    return [];
  }
}

export function loadLiveAlerts(): PaperNotification[] {
  try {
    const raw = localStorage.getItem(ALERTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PaperNotification[]) : [];
  } catch {
    return [];
  }
}

export function getLastClientSyncAt(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

function collectKnownUrls(archive: ArchiveResponse, extras: PairedPaper[]): Set<string> {
  const urls = new Set<string>();
  const addPaper = (p: PairedPaper) => {
    if (p.questionPaperUrl) urls.add(p.questionPaperUrl.trim().toLowerCase());
    if (p.provisionalKeyUrl) urls.add(p.provisionalKeyUrl.trim().toLowerCase());
    if (p.finalKeyUrl) urls.add(p.finalKeyUrl.trim().toLowerCase());
  };
  for (const g of archive.rpsc) for (const p of g.papers) addPaper(p);
  for (const g of archive.rssb) for (const p of g.papers) addPaper(p);
  for (const p of extras) addPaper(p);
  return urls;
}

function collectKnownRssbFiles(urls: Set<string>): Set<string> {
  const files = new Set<string>();
  for (const u of urls) {
    const m = u.match(/questionpaper_item\/+([^/?#]+\.pdf)/i);
    if (m) files.add(decodeURIComponent(m[1]).toLowerCase());
  }
  return files;
}

export function mergeExtrasIntoArchive(
  base: ArchiveResponse,
  extras: PairedPaper[]
): ArchiveResponse {
  if (extras.length === 0) return base;

  const mergeBoard = (groups: ExamGroup[], board: BoardType): ExamGroup[] => {
    const boardExtras = extras.filter((e) => e.board === board);
    if (boardExtras.length === 0) return groups;

    const map = new Map<string, ExamGroup>();
    for (const g of groups) {
      map.set(g.familyName.toLowerCase(), { ...g, papers: [...g.papers], years: [...g.years] });
    }

    for (const item of boardExtras) {
      const key = (item.familyName || item.examName).toLowerCase();
      const existing = map.get(key);
      if (existing) {
        if (!existing.papers.some((p) => p.id === item.id)) {
          existing.papers.unshift(item);
          if (!existing.years.includes(item.year)) {
            existing.years.push(item.year);
            existing.years.sort((a, b) => b - a);
          }
          existing.latestYear = existing.years[0] || existing.latestYear;
          existing.totalRows = existing.papers.length;
          existing.qpCount = existing.papers.filter((x) => Boolean(x.questionPaperUrl)).length;
          existing.provCount = existing.papers.filter((x) => Boolean(x.provisionalKeyUrl)).length;
          existing.finalCount = existing.papers.filter((x) => Boolean(x.finalKeyUrl)).length;
          existing.pairedFinalCount = existing.papers.filter(
            (x) => x.questionPaperUrl && x.finalKeyUrl
          ).length;
        }
      } else {
        const fam = item.familyName || item.examName;
        map.set(key, {
          examKey: `${board}::${fam}`,
          board,
          familyName: fam,
          years: [item.year],
          latestYear: item.year,
          totalRows: 1,
          pairedFinalCount: item.questionPaperUrl && item.finalKeyUrl ? 1 : 0,
          qpCount: item.questionPaperUrl ? 1 : 0,
          provCount: item.provisionalKeyUrl ? 1 : 0,
          finalCount: item.finalKeyUrl ? 1 : 0,
          papers: [item],
        });
      }
    }

    return [...map.values()].sort(
      (a, b) => b.latestYear - a.latestYear || a.familyName.localeCompare(b.familyName)
    );
  };

  const rpsc = mergeBoard(base.rpsc, 'RPSC');
  const rssb = mergeBoard(base.rssb, 'RSSB');
  const countFiles = (gs: ExamGroup[]) =>
    gs.reduce((s, g) => s + g.qpCount + g.provCount + g.finalCount, 0);
  const rpscFiles = countFiles(rpsc);
  const rssbFiles = countFiles(rssb);

  return {
    ...base,
    rpsc,
    rssb,
    counts: {
      rpscExams: rpsc.length,
      rpscRows: rpsc.reduce((s, g) => s + g.totalRows, 0),
      rpscPairedFinal: rpsc.reduce((s, g) => s + g.pairedFinalCount, 0),
      rpscFiles,
      rssbExams: rssb.length,
      rssbRows: rssb.reduce((s, g) => s + g.totalRows, 0),
      rssbPairedFinal: rssb.reduce((s, g) => s + g.pairedFinalCount, 0),
      rssbFiles,
      totalFiles: rpscFiles + rssbFiles,
    },
    lastSyncedAt: getLastClientSyncAt() || base.lastSyncedAt,
  };
}

export async function runStandaloneOfficialSync(
  baseArchive: ArchiveResponse
): Promise<{ added: number; lastSyncedAt: string; newAlerts: PaperNotification[] }> {
  const prevExtras = loadLiveExtras();
  const knownUrls = collectKnownUrls(baseArchive, prevExtras);
  const knownRssbFiles = collectKnownRssbFiles(knownUrls);

  const fetcher = hasNativeHttp()
    ? (url: string) => nativeHttpGetText(url, 18000)
    : (url: string) => fetch(url).then((r) => (r.ok ? r.text() : ''));

  const [rssbRes, rpscRes, rajRssbRes, rajRpscRes] = await Promise.allSettled([
    fetcher(RSSB_INDEX_URL),
    fetcher(RPSC_INDEX_URL),
    fetcher(RAJCAL_RSSB_URL),
    fetcher(RAJCAL_RPSC_URL),
  ]);

  const detectedAt = new Date().toISOString();
  const newExtras: PairedPaper[] = [];
  const newAlerts: PaperNotification[] = [];

  const recordDoc = (
    board: BoardType,
    examName: string,
    paperLabel: string,
    year: number,
    docKind: UploadDocKind,
    url: string,
    paperCode?: string,
    date?: string
  ) => {
    const cleanUrl = url.trim();
    const low = cleanUrl.toLowerCase();
    if (knownUrls.has(low)) return;
    knownUrls.add(low);

    const id = simpleId(`${board}|${docKind}|${low}`);
    newExtras.push({
      id,
      board,
      familyName: examName,
      examName,
      year,
      paperLabel,
      paperCode,
      date,
      questionPaperUrl: docKind === 'qp' ? cleanUrl : undefined,
      provisionalKeyUrl: docKind === 'prov' ? cleanUrl : undefined,
      finalKeyUrl: docKind === 'final' ? cleanUrl : undefined,
      sourceLabel: 'official_gov',
    });
    newAlerts.push({
      id,
      board,
      familyName: examName,
      examName,
      year,
      paperLabel,
      paperCode,
      docKind,
      url: cleanUrl,
      detectedAt,
    });
  };

  if (rssbRes.status === 'fulfilled' && rssbRes.value) {
    for (const r of extractJsonArray<RawRssbRow>(rssbRes.value, 'allData')) {
      const exam = cleanText(r.examName);
      const label = cleanText(r.paperTitle) || 'Master Question Paper';
      if (!exam) continue;
      const year = extractYear(`${exam} ${label}`);
      if (isOfficialPdfUrl(r.qpLink)) {
        const m = r.qpLink.match(/questionpaper_item\/+([^/?#]+\.pdf)/i);
        if (m) knownRssbFiles.add(decodeURIComponent(m[1]).toLowerCase());
        recordDoc('RSSB', exam, label, year, 'qp', r.qpLink);
      }
      if (isOfficialPdfUrl(r.profKey)) recordDoc('RSSB', exam, label, year, 'prov', r.profKey);
      if (isOfficialPdfUrl(r.finalKey)) recordDoc('RSSB', exam, label, year, 'final', r.finalKey);
    }
  }

  if (rajRssbRes.status === 'fulfilled' && rajRssbRes.value) {
    for (const r of extractJsonArray<RawRajcalRssbRow>(rajRssbRes.value, 'RSSB_DATA')) {
      const fn = String(r.file_name || '').trim();
      if (!/^[a-zA-Z0-9._-]+\.pdf$/i.test(fn)) continue;
      const lowFn = fn.toLowerCase();
      if (knownRssbFiles.has(lowFn)) continue;
      knownRssbFiles.add(lowFn);
      const url = `https://rssb.rajasthan.gov.in/storage/questionpaper_item/${encodeURIComponent(fn)}`;
      if (!isOfficialPdfUrl(url)) continue;
      const exam = cleanText(r.exam_name);
      const label = cleanText(r.title) || 'Master Question Paper';
      const year = extractYear(`${r.exam_year || ''} ${exam} ${r.created_at || ''}`);
      recordDoc('RSSB', exam, label, year, 'qp', url);
    }
  }

  if (rpscRes.status === 'fulfilled' && rpscRes.value) {
    for (const r of extractJsonArray<RawRpscRow>(rpscRes.value, 'rpscData')) {
      if (!isOfficialPdfUrl(r.url)) continue;
      const exam = cleanText(r.examName);
      if (!exam) continue;
      const label = cleanText(r.title) || exam;
      const year = extractYear(`${exam} ${r.year || ''} ${r.date || ''}`);
      const kind: UploadDocKind =
        r.type === 'final' ? 'final' : r.type === 'model' ? 'prov' : 'qp';
      recordDoc('RPSC', exam, label, year, kind, r.url, undefined, cleanText(r.date));
    }
  }

  if (rajRpscRes.status === 'fulfilled' && rajRpscRes.value) {
    for (const r of extractJsonArray<RawRajcalRpscRow>(rajRpscRes.value, 'RPSC_DATA')) {
      if (!isOfficialPdfUrl(r.pdf)) continue;
      const exam = cleanText(r.exam);
      if (!exam) continue;
      const label = cleanText(r.desc) || exam;
      const year = extractYear(`${exam} ${r.date || ''}`);
      recordDoc('RPSC', exam, label, year, 'qp', r.pdf, undefined, cleanText(r.date));
    }
  }

  // If ALL 4 network fetches failed, surface a clear connectivity error
  const anySucceeded = [rssbRes, rpscRes, rajRssbRes, rajRpscRes].some(
    (x) => x.status === 'fulfilled' && Boolean(x.value)
  );
  if (!anySucceeded) {
    throw new Error('Could not reach official feeds. Check internet connection and retry.');
  }

  localStorage.setItem(LAST_SYNC_KEY, detectedAt);
  if (newExtras.length > 0) {
    localStorage.setItem(EXTRAS_KEY, JSON.stringify([...newExtras, ...prevExtras].slice(0, 250)));
    const prevAlerts = loadLiveAlerts();
    localStorage.setItem(ALERTS_KEY, JSON.stringify([...newAlerts, ...prevAlerts].slice(0, 80)));
  }

  return { added: newExtras.length, lastSyncedAt: detectedAt, newAlerts };
}
