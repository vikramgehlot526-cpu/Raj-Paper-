import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ArchiveResponse,
  BoardType,
  ExamGroup,
  PairedPaper,
  UploadDocKind,
} from '../shared/types.ts';
import { diffArchiveAndNotify } from './notifications.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const PDF_DIR = path.resolve(DATA_DIR, 'pdfs');
const ARCHIVE_FILE = path.resolve(DATA_DIR, 'verified-archive.json');
const UPLOADS_FILE = path.resolve(DATA_DIR, 'local-uploads.json');

export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB

const OFFICIAL_GOV_HOSTS = new Set([
  'rpsc.rajasthan.gov.in',
  'rssb.rajasthan.gov.in',
  'rsmssb.rajasthan.gov.in',
]);

const RSSB_INDEX_URL = 'https://www.saranexams.in/p/rssb-question-paper-answer-key.html';
const RPSC_INDEX_URL = 'https://www.saranexams.in/p/rpsc-question-papers-answer-keys.html';
const RAJCAL_RSSB_URL = 'https://rajcalendar.in/articles/rssb-rajasthan-old-exam-papers.html';
const RAJCAL_RPSC_URL = 'https://rajcalendar.in/articles/rajasthan-rpsc-old-exam-papers.html';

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
  updated_at?: string;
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

interface ArchiveStore {
  rpsc: PairedPaper[];
  rssb: PairedPaper[];
  lastSyncedAt: string | null;
}

let archiveCache: ArchiveStore | null = null;
let uploadsCache: PairedPaper[] | null = null;
let syncInFlight: Promise<{ added: number; lastSyncedAt: string }> | null = null;

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(PDF_DIR)) fs.mkdirSync(PDF_DIR, { recursive: true });
}

function resolveConfinedPath(baseDir: string, fileName: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    throw new Error('Invalid file name.');
  }
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Path outside data directory is blocked.');
  }
  return resolved;
}

function makeHash(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 14);
}

export function isValidPdfBuffer(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

export function sanitizeDownloadName(name: string, fallback = 'document'): string {
  const cleaned = name
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 88);
  return `${cleaned || fallback}.pdf`;
}

export function isOfficialGovPdfUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (!OFFICIAL_GOV_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /\.pdf(\?|$)/i.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      if ((code >= 8592 && code <= 10200) || (code >= 11008 && code <= 11263)) return '';
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/[\u2190-\u27BF\u2B00-\u2BFF\uFE0F]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYear(text: string, fallback = new Date().getFullYear()): number {
  const m = String(text || '').match(/\b(20\d{2}|199\d)\b/);
  if (m) {
    const y = parseInt(m[1], 10);
    if (y >= 1995 && y <= 2030) return y;
  }
  return fallback;
}

function formatExamTitleCase(name: string): string {
  const preserveUpper = new Set([
    'RPSC', 'RSSB', 'RAS', 'RTS', 'CET', 'LDC', 'VDO', 'REET', 'SI', 'AE', 'APO', 'ASO',
    'JLO', 'FSO', 'ACF', 'PTI', 'ITI', 'ARO', 'AARO', 'ACP', 'TRA', 'RJS', 'SET', 'GK',
    'GS', 'GA', 'II', 'III', 'IV', 'TSP', 'PR', 'AD', 'SC', 'ST',
  ]);
  const lowerWords = new Set(['of', 'and', 'for', 'in', 'to', 'cum', 'the']);
  return name
    .split(/\s+/)
    .map((word, idx) => {
      const m = word.match(/^([^A-Za-z0-9]*)([A-Za-z0-9.-]+)([^A-Za-z0-9]*)$/);
      if (!m) return word;
      const [, pre, core, post] = m;
      const upper = core.toUpperCase();
      if (preserveUpper.has(upper)) return `${pre}${upper}${post}`;
      if (idx > 0 && lowerWords.has(core.toLowerCase())) return `${pre}${core.toLowerCase()}${post}`;
      if (core === core.toUpperCase() && /[A-Z]{2,}/.test(core)) {
        return `${pre}${core.charAt(0).toUpperCase()}${core.slice(1).toLowerCase()}${post}`;
      }
      return word;
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Group multi-year exams into clean canonical Exam Family names (ZERO duplicate exam titles!)
export function deriveExamFamily(board: BoardType, rawExamName: string): string {
  const clean = decodeHtmlEntities(rawExamName);
  const low = clean.toLowerCase();

  if (board === 'RSSB') {
    if (/\bcet\b|common\s+eligibility\s+test/i.test(low)) {
      if (/graduat/i.test(low)) return 'CET — Graduation Level';
      return 'CET — Senior Secondary (12th Level)';
    }
    if (/pashu\s*parichar|animal\s*attendant/i.test(low)) return 'Pashu Parichar (Animal Attendant)';
    if (/lab\s+assistant/i.test(low)) return 'Lab Assistant';
    if (/pre[\s-]*primary.*teacher|\bntt\b/i.test(low)) return 'Pre-Primary Education Teacher (NTT)';
    if (/primary\s*&\s*upper\s*primary|primary\s+school\s+teacher|upper\s+primary\s+school\s+teacher|reet\s*mains|3rd\s*grade/i.test(low))
      return 'REET Mains (Primary & Upper Primary Teacher)';
    if (/computer\s+instructor/i.test(low)) return 'Basic & Senior Computer Instructor';
    if (/ldc|junior\s+assistant/i.test(low)) return 'LDC Grade II / Junior Assistant';
    if (/forester|forest\s+guard|vanpal|vanrakshak/i.test(low)) return 'Forester & Forest Guard (Vanpal)';
    if (/supervisor.*woman|woman.*supervisor/i.test(low)) return 'Supervisor (Woman)';
    if (/patwar/i.test(low)) return 'Patwar / Patwari';
    if (/village\s+development|vdo/i.test(low)) return 'Village Development Officer (VDO)';
    if (/platoon\s+commander/i.test(low)) return 'Platoon Commander';
    if (/fourth\s+class/i.test(low)) return 'Fourth Class Employee';
    if (/librarian/i.test(low)) return 'Librarian Grade III';
    if (/aayush|ayush/i.test(low)) return 'Aayush Officer (Contractual)';
    if (/jamadar/i.test(low)) return 'Jamadar Grade II';
    if (/driver/i.test(low)) return 'Driver';
    if (/conductor/i.test(low)) return 'Conductor';
    if (/\bjen\b|junior\s+engineer/i.test(low)) return 'Junior Engineer (JEN)';
    if (/junior\s+instructor/i.test(low)) return 'Junior Instructor';
    if (/junior\s+accountant|tehsil\s+revenue/i.test(low)) return 'Junior Accountant & TRA';
    if (/junior\s+scientific\s+assistant/i.test(low)) return 'Junior Scientific Assistant';
    if (/contractual\s+jr\.?\s*tech|accounts\s+assistant/i.test(low))
      return 'Contractual Jr. Tech. & Accounts Assistant';
    if (/agriculture\s+supervisor/i.test(low)) return 'Agriculture Supervisor';
    if (/investigator.*agriculture/i.test(low)) return 'Investigator (Agriculture)';
    if (/economic\s+investigator/i.test(low)) return 'Industry Dept. — Economic Investigator';
    if (/handloom\s+inspector/i.test(low)) return 'Industry Dept. — Handloom Inspector';
    if (/extension\s+officer/i.test(low)) return 'Industry Dept. — Extension Officer';
    if (/industry\s+inspector/i.test(low)) return 'Industry Dept. — Industry Inspector';
    if (/salt\s+inspector/i.test(low)) return 'Industry Dept. — Salt Inspector';
    if (/informatics\s+assistant/i.test(low)) return 'Informatics Assistant (IA)';
    if (/computor|sangnak/i.test(low)) return 'Computor (Sangnak)';
    if (/community\s+health\s+officer|\bcho\b/i.test(low)) return 'Community Health Officer (CHO)';
    if (/^anm\b/i.test(low)) return 'ANM (Contractual)';
    if (/^gnm\b/i.test(low)) return 'GNM (Contractual)';
    if (/host[ae]l\s+supr?it?endent/i.test(low)) return 'Hostel Superintendent Grade II';
    if (/live\s*stock\s+assistant/i.test(low)) return 'Livestock Assistant (LSA)';
    if (/motor\s+vehicle\s+sub\s+inspector/i.test(low)) return 'Motor Vehicle Sub Inspector (MVSI)';
    if (/\bnhm\b/i.test(low)) return 'NHM & RajMES (Contractual Posts)';
    if (/physical\s+training\s+instructor|\bpti\b/i.test(low)) return 'PTI Grade III';
    if (/prahari/i.test(low)) return 'Jail Prahari';
    if (/stenographer/i.test(low)) return 'Stenographer';
    if (/surveyor\s+and\s+mine\s+foreman/i.test(low)) return 'Surveyor & Mine Foreman';
  } else {
    if (/raj\.?\s*state\s*and\s*sub\.?\s*services|\bras\b/i.test(low))
      return 'RAS / RTS (State & Sub. Services)';
    if (/school\s+lecturer.*special\s+education/i.test(low))
      return 'School Lecturer (Special Education)';
    if (/school\s+lecturer.*sanskrit/i.test(low)) return 'School Lecturer (Sanskrit Edu.)';
    if (/school\s+lecturer/i.test(low)) return 'School Lecturer (School Edu.)';
    if (/lecturer\s*\(\s*ayurved/i.test(low)) return 'Lecturer (Ayurved Dept.)';
    if (/lecturer\s*\(\s*tech/i.test(low)) return 'Lecturer (Technical Edu.)';
    if (/sr\.?\s*teacher.*sanskrit|senior\s+teacher.*sanskrit/i.test(low))
      return 'Senior Teacher (2nd Grade — Sanskrit Edu.)';
    if (/sr\.?\s*teacher|senior\s+teacher/i.test(low))
      return 'Senior Teacher (2nd Grade — Sec. Edu.)';
    if (/asst\.?\s*prof.*sanskrit/i.test(low))
      return 'Assistant Professor (Sanskrit College Edu.)';
    if (/asst\.?\s*prof|assistant\s+prof|college\s+lecturer/i.test(low))
      return 'Assistant Professor (College Edu.)';
    if (/sub\s+inspector\s*\(?\s*telecom/i.test(low)) return 'Sub Inspector (Telecom)';
    if (/sub\s+inspector|\bsi\b/i.test(low)) return 'Sub Inspector (SI / Platoon Cmdr.)';
    if (/asst\.?\s*engineer|assistant\s+engineer|asst\.?\s*engg/i.test(low))
      return 'Assistant Engineer (AE)';
    if (/asst\.?\s*prosecution\s+officer|asst\.?\s*public\s+prosecutor|\bapo\b/i.test(low))
      return 'Asst. Prosecution Officer (APO)';
    if (/revenue\s+officer|executive\s+officer|eo\s*\/?\s*ro/i.test(low))
      return 'EO / RO (Executive & Revenue Officer)';
    if (/protection\s+officer/i.test(low)) return 'Protection Officer';
    if (/veterinary\s+officer/i.test(low)) return 'Veterinary Officer';
    if (/asst\.?\s*statistical\s+officer/i.test(low)) return 'Assistant Statistical Officer (ASO)';
    if (/statistical\s+officer/i.test(low)) return 'Statistical Officer';
    if (/analyst[\s-]+cum[\s-]+programmer|acp\s+and\s+programmer/i.test(low))
      return 'Analyst-cum-Programmer (ACP)';
    if (/^analyst$/i.test(low) || /\bprogrammer\b/i.test(low)) return 'Programmer & Analyst';
    if (/assistant\s+agriculture\s+engineer/i.test(low)) return 'Assistant Agriculture Engineer';
    if (/asst\.?\s*agriculture\s+officer/i.test(low)) return 'Assistant Agriculture Officer';
    if (/asst\.?\s*(?:agri\.?|agriculture)\s+research\s+officer/i.test(low))
      return 'Asst. Agriculture Research Officer (AARO)';
    if (/agriculture\s+research\s+officer/i.test(low))
      return 'Agriculture Research Officer (ARO)';
    if (/junior\s+legal\s+officer|\bjlo\b/i.test(low)) return 'Junior Legal Officer (JLO)';
    if (/asst\.?\s*town\s+planner|town\s+planning\s+assistant/i.test(low))
      return 'Assistant Town Planner';
    if (/asst\.?\s*director.*scientific|sr\.?\s*scientific/i.test(low))
      return 'Asst. Director & Sr. Scientific Officer';
    if (/librarian.*grade[\s-]*ii/i.test(low)) return 'Librarian Grade II';
    if (/pti\s+and\s+librarian/i.test(low)) return 'PTI & Librarian (Sanskrit College Edu.)';
    if (/^p\.?t\.?i\.?|pti\s+gr\s+ii/i.test(low)) return 'PTI (Physical Training Instructor)';
    if (/senior\s+physical\s+education\s+teacher/i.test(low))
      return 'Senior Physical Education Teacher';
    if (/food\s+safety\s+officer/i.test(low)) return 'Food Safety Officer (FSO)';
    if (/head\s*master/i.test(low)) return 'Headmaster';
    if (/acf|forest\s+range|asst\.?\s*conservator\s+forest/i.test(low))
      return 'ACF & Forest Range Officer';
    if (/vice\s+principal/i.test(low)) return 'Vice Principal / Superintendent (ITI)';
    if (/inspector.*factor/i.test(low)) return 'Inspector of Factories & Boilers';
    if (/physiotherapist/i.test(low)) return 'Physiotherapist';
    if (/group\s+instructor.*surveyor/i.test(low))
      return 'Group Instructor / Surveyor / Asst. Apprenticeship';
    if (/state\s+eligibility\s+test/i.test(low)) return 'State Eligibility Test (SET)';
    if (/accountant.*jr\.?\s*accountant|junior\s+accountant\s+and\s+tra/i.test(low))
      return 'Junior Accountant & TRA';
    if (/clerk\s+gr\.?\s*ii|ldc\s+combined/i.test(low)) return 'LDC / Clerk Grade II';
    if (/asst\.?\s*testing\s+officer/i.test(low)) return 'Assistant Testing Officer';
    if (/asst\.?\s*public\s+relation\s+officer/i.test(low))
      return 'Asst. Public Relation Officer (APRO)';
    if (/public\s+relation\s+officer/i.test(low)) return 'Public Relation Officer (PRO)';
    if (/fisheries\s+development\s+officer/i.test(low) && !/asst/i.test(low))
      return 'Fisheries Development Officer';
    if (/asst\.?\s*fisheries/i.test(low)) return 'Asst. Fisheries Development Officer';
    if (/exploration\s+and\s+excavation|curator/i.test(low))
      return 'Curator / Exploration & Excavation Officer';
    if (/sr\.?\s*demonstrator/i.test(low)) return 'Senior Demonstrator';
    if (/rjs\s+competitive/i.test(low)) return 'RJS (Rajasthan Judicial Service)';
  }

  // Generic cleanup + crisp Title Case so no exam name looks raw/ALL-CAPS or splits across years
  const stripped = clean
    .replace(/\s*\(\s*20\d{2}\s*\)\s*/g, ' ')
    .replace(/\s*\(\s*(?:non[- ]?)?tsp\s*\)\s*/gi, ' ')
    .replace(/\s*(?:comb\.?\s*)?(?:comp\.?\s*)?exam\s*[-–]?\s*(?:20\d{2}|199\d)?/gi, '')
    .replace(/\s*[-–]\s*(?:20\d{2}|199\d)\s*$/g, '')
    .replace(/\s+(?:20\d{2}|199\d)\s*$/g, '')
    .replace(/\s*[-–:]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return formatExamTitleCase(stripped);
}

// Verified multi-year RSSB CET archive (2022 & 2024) retrieved verbatim from official
// rssb.rajasthan.gov.in, jagranjosh.com, schorbit.com, and educationindialive.com.
function buildVerifiedCetSupplement(): PairedPaper[] {
  const rows: Array<{
    familyName: string;
    examName: string;
    year: number;
    paperLabel: string;
    paperCode: string;
    date?: string;
    questionPaperUrl?: string;
    provisionalKeyUrl?: string;
    finalKeyUrl?: string;
    sourceLabel: 'official_gov' | 'verified_mirror';
  }> = [
    // --- CET Graduation Level 2024 (Official Final Answer Keys on rssb.rajasthan.gov.in + Master Paper PDFs) ---
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2024',
      year: 2024,
      paperLabel: 'Phase 1 · Morning Shift',
      paperCode: 'A15',
      date: '27-09-2024',
      questionPaperUrl:
        'https://schorbit.com/wp-content/uploads/2026/12/Rajasthan-CET-Graduation-Master-Question-Paper-2024-A15.pdf',
      finalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1739428560.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2024',
      year: 2024,
      paperLabel: 'Phase 2 · Evening Shift',
      paperCode: 'A11',
      date: '27-09-2024',
      questionPaperUrl:
        'https://schorbit.com/wp-content/uploads/2026/12/Rajasthan-CET-Graduation-Master-Question-Paper-2024-A11.pdf',
      finalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1739428607.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2024',
      year: 2024,
      paperLabel: 'Phase 3 · Morning Shift',
      paperCode: 'A17',
      date: '28-09-2024',
      questionPaperUrl:
        'https://schorbit.com/wp-content/uploads/2026/12/Rajasthan-CET-Graduation-Master-Question-Paper-2024-A17.pdf',
      finalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1739428730.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2024',
      year: 2024,
      paperLabel: 'Phase 4 · Evening Shift',
      paperCode: 'B23',
      date: '28-09-2024',
      questionPaperUrl:
        'https://schorbit.com/wp-content/uploads/2026/12/Rajasthan-CET-Graduation-Master-Question-Paper-2024-B23.pdf',
      finalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1739428850.pdf',
      sourceLabel: 'official_gov',
    },

    // --- CET Graduation Level 2022 (Codes 131A–131D Master Papers + Answer Keys) ---
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2022',
      year: 2022,
      paperLabel: 'Phase 1 · Morning Shift',
      paperCode: '131A',
      date: '07-01-2023',
      questionPaperUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131A_CETGraduation2022_1stPhase_MCQ_07012023_Morning-Copy.pdf',
      provisionalKeyUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131A-Primary-Answer-Key.pdf',
      sourceLabel: 'verified_mirror',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2022',
      year: 2022,
      paperLabel: 'Phase 2 · Evening Shift',
      paperCode: '131B',
      date: '07-01-2023',
      questionPaperUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131B_CETGraduation2022_2ndPhase_MCQ_07012023_Evening.pdf',
      provisionalKeyUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131B-Primary-Answer-Key.pdf',
      sourceLabel: 'verified_mirror',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2022',
      year: 2022,
      paperLabel: 'Phase 3 · Morning Shift',
      paperCode: '131C',
      date: '08-01-2023',
      questionPaperUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131C_CETGraduation2022_3rdPhase_MCQ_08012023_Morning.pdf',
      provisionalKeyUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131C-Primary-Answer-Key.pdf',
      sourceLabel: 'verified_mirror',
    },
    {
      familyName: 'CET — Graduation Level',
      examName: 'CET Graduation Level 2022',
      year: 2022,
      paperLabel: 'Phase 4 · Evening Shift',
      paperCode: '131D',
      date: '08-01-2023',
      questionPaperUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131D_CETGraduation2022_4thPhase_MCQ_08012023_Evening.pdf',
      provisionalKeyUrl:
        'https://www.educationindialive.com/wp-content/uploads/2023/01/131D-Primary-Answer-Key.pdf',
      sourceLabel: 'verified_mirror',
    },

    // --- CET Senior Secondary (12th Level) 2024 (All 6 Official Shifts on rssb.rajasthan.gov.in) ---
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '1st Shift · 22 Oct 2024',
      paperCode: 'P12',
      date: '22-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404407.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404056.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '2nd Shift · 22 Oct 2024',
      paperCode: 'Q13',
      date: '22-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404450.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404108.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '3rd Shift · 23 Oct 2024',
      paperCode: 'R15',
      date: '23-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404499.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404163.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '4th Shift · 23 Oct 2024',
      paperCode: 'S17',
      date: '23-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404553.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404208.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '5th Shift · 24 Oct 2024',
      paperCode: 'T19',
      date: '24-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404604.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404253.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2024',
      year: 2024,
      paperLabel: '6th Shift · 24 Oct 2024',
      paperCode: 'V23',
      date: '24-10-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1733404649.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1733404287.pdf',
      sourceLabel: 'official_gov',
    },

    // --- CET Senior Secondary (12th Level) 2022 (Codes 134A–134F Master Question Papers) ---
    ...(['134A', '134B', '134C', '134D', '134E', '134F'] as const).map((code, idx) => ({
      familyName: 'CET — Senior Secondary (12th Level)',
      examName: 'CET Senior Secondary Level 2022',
      year: 2022,
      paperLabel: `Phase ${idx + 1} · Master Question Paper`,
      paperCode: code,
      questionPaperUrl: `https://schorbit.com/wp-content/uploads/2026/12/Rajasthan-CET-12th-Master-Question-Paper-2022-${code}.pdf`,
      sourceLabel: 'verified_mirror' as const,
    })),

    // --- Pashu Parichar (Animal Attendant) 2024 (All 6 Official Phases on rssb.rajasthan.gov.in) ---
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '1st Phase · 01 Dec 2024 (Morning)',
      paperCode: 'A13',
      date: '01-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705739.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704635.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '2nd Phase · 01 Dec 2024 (Evening)',
      paperCode: 'X12',
      date: '01-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705765.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704662.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '3rd Phase · 02 Dec 2024 (Morning)',
      paperCode: 'C09',
      date: '02-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705790.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704698.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '4th Phase · 02 Dec 2024 (Evening)',
      paperCode: 'Y11',
      date: '02-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705814.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704724.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '5th Phase · 03 Dec 2024 (Morning)',
      paperCode: 'B14',
      date: '03-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705839.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704750.pdf',
      sourceLabel: 'official_gov',
    },
    {
      familyName: 'Pashu Parichar (Animal Attendant)',
      examName: 'Pashu Parichar 2024',
      year: 2024,
      paperLabel: '6th Phase · 03 Dec 2024 (Evening)',
      paperCode: 'Z10',
      date: '03-12-2024',
      questionPaperUrl: 'https://rssb.rajasthan.gov.in/storage/questionpaper_item/1737705863.pdf',
      provisionalKeyUrl: 'https://rssb.rajasthan.gov.in/storage/answerkey_item/1737704777.pdf',
      sourceLabel: 'official_gov',
    },
  ];

  return rows.map((r) => ({
    id: makeHash(`RSSB-SUPP|${r.examName}|${r.paperCode}`),
    board: 'RSSB',
    familyName: r.familyName,
    examName: r.examName,
    year: r.year,
    paperLabel: r.paperLabel,
    paperCode: r.paperCode,
    date: r.date,
    questionPaperUrl: r.questionPaperUrl,
    provisionalKeyUrl: r.provisionalKeyUrl,
    finalKeyUrl: r.finalKeyUrl,
    sourceLabel: r.sourceLabel,
  }));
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

function getRssbPdfFileName(url?: string): string | undefined {
  if (!url) return undefined;
  const m = url.match(/\/questionpaper_item\/+([^/?#]+\.pdf)/i);
  return m ? decodeURIComponent(m[1]).toLowerCase() : undefined;
}

function parseRssbPaperTitle(rawTitle: string): {
  paperLabel: string;
  paperCode?: string;
  date?: string;
} {
  let cleaned = decodeHtmlEntities(rawTitle)
    .replace(/\|\s*\|/g, '|')
    .replace(/\b3st\s+phase\b/gi, '3rd Phase')
    .replace(/\b2st\s+phase\b/gi, '2nd Phase')
    .replace(/\b1nd\s+phase\b/gi, '1st Phase')
    .trim();

  if (!cleaned) return { paperLabel: 'Master Question Paper' };

  // Pipe-delimited saranexams titles
  if (cleaned.includes('|')) {
    const parts = cleaned
      .split('|')
      .map((p) => p.replace(/^[\s\-–•·]+|[\s\-–•·]+$/g, '').trim())
      .filter(Boolean);

    if (parts.length === 1 && /^[A-Z0-9]{2,8}$/i.test(parts[0])) {
      return {
        paperLabel: `Paper Code ${parts[0].toUpperCase()}`,
        paperCode: parts[0].toUpperCase(),
      };
    }

    let paperCode: string | undefined;
    let date: string | undefined;
    const labelParts: string[] = [];

    for (const part of parts) {
      const token = part.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').trim();
      if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(token) && !date) {
        date = token;
        labelParts.push(token);
      } else if (
        !/^(?:SET|SHIFT|PHASE|PAPER|PART)\b/i.test(token) &&
        (/^[A-Z]{1,4}\d{1,5}[A-Z0-9]{0,3}$/i.test(token) ||
          /^[0-9]{1,3}[A-Z]{1,4}[0-9]{0,2}$/i.test(token))
      ) {
        paperCode = token.toUpperCase();
      } else {
        labelParts.push(part);
      }
    }

    return {
      paperLabel: labelParts.join(' · ') || (paperCode ? `Paper Code ${paperCode}` : cleaned),
      paperCode,
      date,
    };
  }

  // Handle Fourth Class Employee & underscore-dated formats:
  // "Master Question Paper_19.09.2025_Morning_DS22"
  // "Master Question Paper 21.09.2025_Morning Shift_56HH"
  // "Question Paper 20.09.2025_Evening Shift_DB29 Set-24"
  const mDatedShift = cleaned.match(
    /(\d{2})[-./](\d{2})[-./](\d{4})[\s_]+(Morning|Afternoon|Evening)(?:\s+Shift)?[\s_]+([A-Z0-9]{2,8})(?:\s+(Set[- ]?\d+))?/i
  );
  if (mDatedShift) {
    const date = `${mDatedShift[1]}-${mDatedShift[2]}-${mDatedShift[3]}`;
    const tod = mDatedShift[4].charAt(0).toUpperCase() + mDatedShift[4].slice(1).toLowerCase();
    const setSuffix = mDatedShift[6] ? ` · ${mDatedShift[6].replace(/[- ]+/, ' ').toUpperCase()}` : '';
    return {
      paperLabel: `${date} · ${tod} Shift${setSuffix}`,
      paperCode: mDatedShift[5].toUpperCase(),
      date,
    };
  }

  // Handle underscore subject + code formats:
  // "Master Question Paper_Hindi( L-2 )_DHD68"
  // "Master Question Paper_BHMS(HOMOEOPATHY)_3PX2"
  const mUnder = cleaned.match(/^(?:master\s+)?question\s+paper\s*_(.+?)_([A-Z0-9]{2,8})$/i);
  if (mUnder) {
    const subject = mUnder[1].replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
    return {
      paperLabel: subject || `Paper Code ${mUnder[2].toUpperCase()}`,
      paperCode: mUnder[2].toUpperCase(),
    };
  }

  // Handle "Exam Name 2023:Master Question Paper (Paper I)"
  if (cleaned.includes(':')) {
    const afterColon = cleaned.split(':').slice(1).join(':').trim();
    if (afterColon) cleaned = afterColon;
  }

  // Strip leading "Master Question Paper" boilerplate when descriptive suffix follows
  let label = cleaned
    .replace(/^(?:master\s+)?question\s+paper(?:\s+for)?[\s,:\-–]*/i, '')
    .replace(/^[\s,:\-–]+|[\s,:\-–]+$/g, '')
    .trim();

  if (!label) {
    return { paperLabel: 'Master Question Paper' };
  }

  // Standalone short code e.g. "(DG28)", "(BXAY)", "134 A", "WEL16"
  const strippedParens = label.replace(/^[(\s]+|[)\s]+$/g, '').trim();
  if (
    !/^(?:paper|phase|shift|set|level|part)\b/i.test(strippedParens) &&
    /^[A-Z0-9]{2,6}(?:\s+[A-Z0-9]{1,3})?$/i.test(strippedParens) &&
    /\d/.test(strippedParens)
  ) {
    const code = strippedParens.replace(/\s+/g, '').toUpperCase();
    return {
      paperLabel: `Master Question Paper`,
      paperCode: code,
    };
  }

  // Extract date anywhere in label
  let date: string | undefined;
  const dm = label.match(/\b(\d{2})[-./](\d{2})[-./](\d{4})\b/);
  if (dm) {
    date = `${dm[1]}-${dm[2]}-${dm[3]}`;
  }

  // Extract trailing parenthesized code e.g. "Draftsman Civil (U120)", "1st Phase(A13)", "STE(W129)"
  let paperCode: string | undefined;
  const mTrailParenCode = label.match(/\(\s*([A-Z]{1,4}\s?\d{1,5}[A-Z0-9]{0,2}|\d{1,3}[A-Z]{1,3})\s*\)\s*$/i);
  if (mTrailParenCode && !/^(?:paper|phase|shift|set|part|level)\b/i.test(mTrailParenCode[1])) {
    paperCode = mTrailParenCode[1].replace(/\s+/g, '').toUpperCase();
    label = label.slice(0, mTrailParenCode.index).replace(/[\s,:\-–]+$/g, '').trim();
  } else {
    // Extract trailing bare code e.g. "(Paper 02) ZX4D", "(Geography) 6Y89"
    const mTrailCode = label.match(/\s+([A-Z0-9]{3,7})$/i);
    if (
      mTrailCode &&
      /\d/.test(mTrailCode[1]) &&
      !/^\d{4}$/.test(mTrailCode[1]) &&
      !/^(?:20\d{2}|199\d)$/i.test(mTrailCode[1]) &&
      !/^(?:SET|SHIFT|PHASE|PAPER|PART)\d*/i.test(mTrailCode[1])
    ) {
      paperCode = mTrailCode[1].toUpperCase();
      label = label.slice(0, mTrailCode.index).replace(/[\s,:\-–]+$/g, '').trim();
    }
  }

  // Unwrap outer parentheses if whole label is wrapped: "(Paper 01)" -> "Paper 01"
  if (/^\([^()]+\)$/.test(label)) {
    label = label.slice(1, -1).trim();
  }
  label = label.replace(/^[\s,:\-–]+|[\s,:\-–]+$/g, '').trim();

  return {
    paperLabel: label || (paperCode ? `Paper Code ${paperCode}` : 'Master Question Paper'),
    paperCode,
    date,
  };
}

function extractRpscSubjectLabel(rawTitle: string, examName: string): string {
  let s = decodeHtmlEntities(rawTitle);
  s = s.replace(
    /^(?:final|revised|model|provisional|official|updated|latest)?\s*(?:revised\s*)?(?:answer\s*key|master\s*question\s*paper|question\s*paper|key)\s*(?:for|of|:|-)?\s*/i,
    ''
  );

  const titleNorm = s.replace(/\s+/g, ' ').trim();
  const examPrefixRe = examName
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\s+/g, '\\s*')
    .replace(/\\-/g, '[-–]?');
  let stripped = titleNorm.replace(new RegExp(examPrefixRe, 'i'), '').trim();

  const parenGroups = [...titleNorm.matchAll(/\(([^()]+(?:\([^()]*\)[^()]*)*)\)/g)]
    .map((m) => m[1].trim())
    .filter(
      (p) =>
        p &&
        !/^(?:sec\.?\s*edu\.?|school\s*edu\.?|agri\.?\s*deptt?\.?|ayurved\s*deptt?\.?|med\.?\s*edu\.?|deptt?\.?|non[- ]?tsp|tsp)$/i.test(
          p
        )
    );

  stripped = stripped
    .replace(/^(?:comp\.?\s*exam|comb\.?\s*comp\.?\s*exam|exam|deptt?\.?|\(?\s*school\s*edu\.?(?:\s*deptt?\.?)?\s*\)?|\(?\s*sec\.?\s*edu\.?(?:\s*deptt?\.?)?\s*\)?|\s|-|,|:)+/gi, '')
    .replace(/\b20\d{2}\b/g, '')
    .replace(/^[\s\-–,:()]+|[\s\-–,:()]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanedParens = parenGroups.filter(
    (p) => !/^(?:school|sec)\s*edu\.?\s*(?:deptt?\.?)?$/i.test(p.trim())
  );

  if (cleanedParens.length > 0 && stripped.length > 48) {
    return cleanedParens.join(' — ');
  }
  return (stripped || cleanedParens.join(' — ') || titleNorm)
    .replace(/^G\.K\)\(Group-([A-Z0-9])/i, 'G.K. (Group-$1)')
    .replace(/School\s*Edu\.?\s*Deptt?\.?\s*[—-]\s*/gi, '')
    .replace(/Sec\.?\s*Edu\.?\s*Deptt?\.?\s*[—-]\s*/gi, '')
    .trim();
}

function canonicalRpscMatchKey(rawTitle: string, examName: string): string {
  const fixedTitle = decodeHtmlEntities(rawTitle)
    .replace(/\)\s*\(/g, ' ')
    .replace(/\bG\.?\s*K\.?\s*\)\s*\(/gi, 'G.K. (');
  const label = extractRpscSubjectLabel(fixedTitle, examName).toLowerCase();
  const full = fixedTitle.toLowerCase();

  const rawParens = [...full.matchAll(/\(([^()]+)\)/g)]
    .map((m) => m[1].trim())
    .filter(
      (p) =>
        p &&
        !/^(?:school\s*edu\.?(?:\s*deptt?\.?)?|sec\.?\s*edu\.?(?:\s*deptt?\.?)?|agri\.?\s*deptt?\.?|deptt?\.?|ayurved\s*dept\.?|med\.?\s*edu\.?|college\s*edu\.?|tech\.?\s*edu\.?|sanskrit\s*edu\.?|home\s*dept\.?|fisheries|rspc)$/i.test(
          p
        )
    );

  const normalize = (val: string) =>
    val
      .replace(/kabddi/g, 'kabaddi')
      .replace(/voileyball|vollyball|volley\s+ball/g, 'volleyball')
      .replace(/basket\s+ball/g, 'basketball')
      .replace(/foot\s+ball/g, 'football')
      .replace(/hand\s+ball/g, 'handball')
      .replace(/general\s+knowledge/g, 'gk')
      .replace(/\bg\.?\s*k\.?\b/g, 'gk')
      .replace(/general\s+studies/g, 'gs')
      .replace(/\bg\.?\s*s\.?\b/g, 'gs')
      .replace(/general\s+awareness/g, 'ga')
      .replace(/\bg\.?\s*a\.?\b/g, 'ga')
      .replace(/\bgeneral\s+hindi\b/g, 'hindi')
      .replace(/\bgeneral\s+english\b/g, 'english')
      .replace(/\bpaper\s*[-–]?\s*0?1\b/g, 'paper i')
      .replace(/\bpaper\s*[-–]?\s*0?2\b/g, 'paper ii')
      .replace(/\bpaper\s*[-–]?\s*0?3\b/g, 'paper iii')
      .replace(/\bpaper\s*[-–]?\s*0?4\b/g, 'paper iv')
      .replace(/\bgroup\s*[-–]?\s*([a-z0-9])\b/g, 'group $1')
      .replace(/\bcomp\.?\s*exam\b/g, '')
      .replace(/\bcomb\.?\s*/g, '')
      .replace(/\bdeptt?\.?\b/g, '')
      .replace(/\bexam\b/g, '')
      .replace(/\b20\d{2}\b/g, '')
      .replace(/\b(?:lecturer|coach|teacher|sr|sec|school|edu|rajasthan|raj|state|sub|services|for|of|and|the|with)\b/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const fromParens = rawParens.length > 0 ? normalize(rawParens.join(' ')) : '';
  if (fromParens) return fromParens;
  return normalize(label) || normalize(full) || 'main';
}

function buildRssbPairedPapers(
  rawRows: RawRssbRow[],
  rajcalRows: RawRajcalRssbRow[] = []
): PairedPaper[] {
  const result: PairedPaper[] = [];
  const seenIds = new Set<string>();
  const seenFiles = new Set<string>();

  for (const row of rawRows) {
    const examName = decodeHtmlEntities(row.examName || '').trim();
    if (!examName) continue;

    const qp = isOfficialGovPdfUrl(row.qpLink) ? row.qpLink.trim() : undefined;
    const prov = isOfficialGovPdfUrl(row.profKey) ? row.profKey.trim() : undefined;
    const fin = isOfficialGovPdfUrl(row.finalKey) ? row.finalKey.trim() : undefined;
    if (!qp && !prov && !fin) continue;

    const { paperLabel, paperCode, date } = parseRssbPaperTitle(row.paperTitle || '');
    const id = makeHash(`RSSB|${examName}|${paperCode || ''}|${paperLabel}|${qp || fin || prov}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const fileName = getRssbPdfFileName(qp);
    if (fileName) seenFiles.add(fileName);

    result.push({
      id,
      board: 'RSSB',
      familyName: deriveExamFamily('RSSB', examName),
      examName,
      year: extractYear(`${examName} ${date || ''}`),
      paperLabel,
      paperCode,
      date,
      questionPaperUrl: qp,
      provisionalKeyUrl: prov,
      finalKeyUrl: fin,
      sourceLabel: 'official_gov',
    });
  }

  // Merge curated CET & Pashu Parichar supplement (preserves official final/provisional key pairings)
  const supplement = buildVerifiedCetSupplement();
  const suppByFamilyCode = new Map<string, PairedPaper>();
  for (const s of supplement) {
    const fileName = getRssbPdfFileName(s.questionPaperUrl);
    if (fileName) seenFiles.add(fileName);
    if (s.paperCode) {
      suppByFamilyCode.set(`${s.familyName}|${s.paperCode.toUpperCase()}`, s);
    }
    result.push(s);
  }

  // Merge ALL official RSSB Master Question Papers from rajcalendar mirror (2018-2026)
  // Papers without uploaded provisional/final keys keep those slots cleanly blank.
  for (const r of rajcalRows) {
    const rawFile = String(r.file_name || '').trim();
    if (!/^[a-zA-Z0-9._-]+\.pdf$/i.test(rawFile)) continue;
    const lowerFile = rawFile.toLowerCase();
    const officialUrl = `https://rssb.rajasthan.gov.in/storage/questionpaper_item/${encodeURIComponent(rawFile)}`;
    if (!isOfficialGovPdfUrl(officialUrl)) continue;

    const examName = decodeHtmlEntities(r.exam_name || '').trim();
    if (!examName) continue;

    const familyName = deriveExamFamily('RSSB', examName);
    const { paperLabel, paperCode, date } = parseRssbPaperTitle(r.title || '');

    // Upgrade curated CET 2022/2024 mirror Master Paper links straight to official rssb.rajasthan.gov.in PDFs!
    if (paperCode) {
      const matchedSupp = suppByFamilyCode.get(`${familyName}|${paperCode.toUpperCase()}`);
      if (matchedSupp) {
        if (matchedSupp.sourceLabel === 'verified_mirror') {
          matchedSupp.questionPaperUrl = officialUrl;
          matchedSupp.sourceLabel = 'official_gov';
        } else if (
          matchedSupp.questionPaperUrl &&
          !matchedSupp.questionPaperUrl.includes('rssb.rajasthan.gov.in')
        ) {
          matchedSupp.questionPaperUrl = officialUrl;
        }
        seenFiles.add(lowerFile);
        continue;
      }
    }

    if (seenFiles.has(lowerFile)) continue;
    seenFiles.add(lowerFile);

    const year = extractYear(`${r.exam_year || ''} ${examName} ${date || ''} ${r.created_at || ''}`);
    const id = makeHash(`RSSB-RAJCAL|${lowerFile}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    result.push({
      id,
      board: 'RSSB',
      familyName,
      examName,
      year,
      paperLabel,
      paperCode,
      date,
      questionPaperUrl: officialUrl,
      sourceLabel: 'official_gov',
    });
  }

  return result;
}

function buildRpscPairedPapers(
  rawRows: RawRpscRow[],
  rajcalRows: RawRajcalRpscRow[] = []
): PairedPaper[] {
  const seenUrls = new Set<string>();
  const combined: RawRpscRow[] = [];

  for (const row of rawRows) {
    if (!isOfficialGovPdfUrl(row.url)) continue;
    const key = row.url.trim().toLowerCase();
    seenUrls.add(key);
    combined.push(row);
  }

  // Merge any official RPSC Master Question Papers not already present in primary index
  for (const r of rajcalRows) {
    if (!isOfficialGovPdfUrl(r.pdf)) continue;
    const cleanUrl = r.pdf.trim();
    const key = cleanUrl.toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    combined.push({
      type: 'qp',
      date: r.date,
      year: extractYear(`${r.exam || ''} ${r.date || ''}`),
      examName: r.exam,
      title: r.desc || r.exam,
      url: cleanUrl,
    });
  }

  const byExam = new Map<string, RawRpscRow[]>();
  for (const row of combined) {
    const examName = decodeHtmlEntities(row.examName || '').trim();
    if (!examName || !isOfficialGovPdfUrl(row.url)) continue;
    const arr = byExam.get(examName) || [];
    arr.push(row);
    byExam.set(examName, arr);
  }

  const result: PairedPaper[] = [];

  for (const [examName, rows] of byExam.entries()) {
    const familyName = deriveExamFamily('RPSC', examName);
    const qps = rows.filter((r) => r.type === 'qp');
    const models = rows.filter((r) => r.type === 'model');
    const finals = rows.filter((r) => r.type === 'final');

    const mapByKey = new Map<string, PairedPaper>();

    const getOrCreate = (key: string, row: RawRpscRow): PairedPaper => {
      const existing = mapByKey.get(key);
      if (existing) {
        if (!existing.date && row.date) existing.date = decodeHtmlEntities(row.date);
        return existing;
      }
      const label = extractRpscSubjectLabel(row.title || examName, examName);
      const year = extractYear(`${examName} ${row.year || ''} ${row.date || ''}`);
      const paper: PairedPaper = {
        id: makeHash(`RPSC|${examName}|${key}`),
        board: 'RPSC',
        familyName,
        examName,
        year,
        paperLabel: label.length > 100 ? `${label.slice(0, 97)}…` : label,
        date: row.date ? decodeHtmlEntities(row.date) : undefined,
        sourceLabel: 'official_gov',
      };
      mapByKey.set(key, paper);
      return paper;
    };

    if (qps.length <= 1 && finals.length <= 1 && models.length <= 1) {
      const first = qps[0] || finals[0] || models[0];
      if (!first) continue;
      const p = getOrCreate('single', first);
      if (qps[0]?.url) p.questionPaperUrl = qps[0].url.trim();
      if (models[0]?.url) p.provisionalKeyUrl = models[0].url.trim();
      if (finals[0]?.url) p.finalKeyUrl = finals[0].url.trim();
      p.date = finals[0]?.date || qps[0]?.date || models[0]?.date;
      result.push(p);
      continue;
    }

    const assignUnique = (
      list: RawRpscRow[],
      field: 'questionPaperUrl' | 'provisionalKeyUrl' | 'finalKeyUrl'
    ) => {
      const usedCount = new Map<string, number>();
      for (const row of list) {
        const baseKey = canonicalRpscMatchKey(row.title || '', examName);
        const count = usedCount.get(baseKey) || 0;
        usedCount.set(baseKey, count + 1);
        const finalKey = count === 0 ? baseKey : `${baseKey}#${count + 1}`;
        const paper = getOrCreate(finalKey, row);
        const cleanUrl = row.url!.trim();
        if (!paper[field]) paper[field] = cleanUrl;
        if (row.date && (field === 'finalKeyUrl' || !paper.date)) {
          paper.date = decodeHtmlEntities(row.date);
        }
      }
    };

    assignUnique(qps, 'questionPaperUrl');
    assignUnique(models, 'provisionalKeyUrl');
    assignUnique(finals, 'finalKeyUrl');

    // Second pass: strict 1-to-1 subject match dropping optional Paper/Group suffix
    const looseSubject = (label: string) =>
      label
        .toLowerCase()
        .replace(/kabddi/g, 'kabaddi')
        .replace(/\bgeneral\s+studies\b/g, 'gs')
        .replace(/\bg\.?\s*s\.?\b/g, 'gs')
        .replace(/\bgeneral\s+knowledge\b/g, 'gk')
        .replace(/\bg\.?\s*k\.?\b/g, 'gk')
        .replace(/\bpaper\s*[-–]?\s*(?:i{1,3}|iv|[1-4])\b/g, '')
        .replace(/\bgroup\s*[-–]?\s*[a-z0-9]\b/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const entries = [...mapByKey.values()];
    const qpOnly = entries.filter((p) => p.questionPaperUrl && !p.finalKeyUrl);
    const keyOnly = entries.filter(
      (p) => !p.questionPaperUrl && (p.finalKeyUrl || p.provisionalKeyUrl)
    );
    const removed = new Set<string>();

    for (const qItem of qpOnly) {
      const qSub = looseSubject(qItem.paperLabel);
      if (!qSub || qSub.length < 2) continue;
      const matches = keyOnly.filter(
        (k) => !removed.has(k.id) && looseSubject(k.paperLabel) === qSub
      );
      const qSame = qpOnly.filter((q2) => looseSubject(q2.paperLabel) === qSub);
      if (matches.length === 1 && qSame.length === 1) {
        const k = matches[0];
        if (!qItem.finalKeyUrl && k.finalKeyUrl) qItem.finalKeyUrl = k.finalKeyUrl;
        if (!qItem.provisionalKeyUrl && k.provisionalKeyUrl)
          qItem.provisionalKeyUrl = k.provisionalKeyUrl;
        if (k.date) qItem.date = k.date;
        removed.add(k.id);
      }
    }

    for (const p of entries) {
      if (!removed.has(p.id)) result.push(p);
    }
  }

  return result;
}

function loadUploads(): PairedPaper[] {
  if (uploadsCache) return uploadsCache;
  ensureDirs();
  const resolved = path.resolve(UPLOADS_FILE);
  if (!resolved.startsWith(DATA_DIR + path.sep)) return [];
  if (fs.existsSync(resolved)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      if (Array.isArray(parsed)) {
        uploadsCache = parsed.map((u: PairedPaper) => ({
          ...u,
          familyName: u.familyName || deriveExamFamily(u.board, u.examName),
          sourceLabel: 'local_upload' as const,
        }));
        return uploadsCache;
      }
    } catch {
      // Fall back to empty
    }
  }
  uploadsCache = [];
  return uploadsCache;
}

function saveUploads(list: PairedPaper[]): void {
  ensureDirs();
  const resolved = path.resolve(UPLOADS_FILE);
  if (!resolved.startsWith(DATA_DIR + path.sep)) throw new Error('Invalid uploads path.');
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
  fs.renameSync(tmp, resolved);
  uploadsCache = list;
}

function loadArchive(): ArchiveStore {
  if (archiveCache) return archiveCache;
  ensureDirs();
  const resolved = path.resolve(ARCHIVE_FILE);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    return { rpsc: [], rssb: [], lastSyncedAt: null };
  }
  if (fs.existsSync(resolved)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<ArchiveStore>;
      if (Array.isArray(parsed.rpsc) && Array.isArray(parsed.rssb)) {
        archiveCache = {
          rpsc: parsed.rpsc,
          rssb: parsed.rssb,
          lastSyncedAt: parsed.lastSyncedAt ?? null,
        };
        return archiveCache;
      }
    } catch {
      // Rebuild on sync
    }
  }
  archiveCache = { rpsc: [], rssb: [], lastSyncedAt: null };
  return archiveCache;
}

function saveArchive(store: ArchiveStore): void {
  ensureDirs();
  const resolved = path.resolve(ARCHIVE_FILE);
  if (!resolved.startsWith(DATA_DIR + path.sep)) throw new Error('Invalid archive path.');
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store), 'utf8');
  fs.renameSync(tmp, resolved);
  archiveCache = store;
}

export async function runOfficialArchiveSync(): Promise<{ added: number; lastSyncedAt: string }> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const prev = loadArchive();
    const prevCount = prev.rpsc.length + prev.rssb.length;

    const [rssbRes, rpscRes, rajRssbRes, rajRpscRes] = await Promise.allSettled([
      fetch(RSSB_INDEX_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(15000),
      }).then((r) => (r.ok ? r.text() : '')),
      fetch(RPSC_INDEX_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20000),
      }).then((r) => (r.ok ? r.text() : '')),
      fetch(RAJCAL_RSSB_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20000),
      }).then((r) => (r.ok ? r.text() : '')),
      fetch(RAJCAL_RPSC_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20000),
      }).then((r) => (r.ok ? r.text() : '')),
    ]);

    let nextRssb = prev.rssb;
    let nextRpsc = prev.rpsc;

    const rawRssb =
      rssbRes.status === 'fulfilled' && rssbRes.value
        ? extractJsonArray<RawRssbRow>(rssbRes.value, 'allData')
        : [];
    const rajRssb =
      rajRssbRes.status === 'fulfilled' && rajRssbRes.value
        ? extractJsonArray<RawRajcalRssbRow>(rajRssbRes.value, 'RSSB_DATA')
        : [];

    if (rawRssb.length > 0 || rajRssb.length > 0) {
      const parsed = buildRssbPairedPapers(rawRssb, rajRssb);
      if (parsed.length > 0) nextRssb = parsed;
    } else if (nextRssb.length === 0) {
      nextRssb = buildVerifiedCetSupplement();
    }

    const rawRpsc =
      rpscRes.status === 'fulfilled' && rpscRes.value
        ? extractJsonArray<RawRpscRow>(rpscRes.value, 'rpscData')
        : [];
    const rajRpsc =
      rajRpscRes.status === 'fulfilled' && rajRpscRes.value
        ? extractJsonArray<RawRajcalRpscRow>(rajRpscRes.value, 'RPSC_DATA')
        : [];

    if (rawRpsc.length > 0 || rajRpsc.length > 0) {
      const parsed = buildRpscPairedPapers(rawRpsc, rajRpsc);
      if (parsed.length > 0) nextRpsc = parsed;
    }

    const lastSyncedAt = new Date().toISOString();
    saveArchive({ rpsc: nextRpsc, rssb: nextRssb, lastSyncedAt });
    let newDocs = 0;
    try {
      newDocs = await diffArchiveAndNotify(
        [...prev.rpsc, ...prev.rssb],
        [...nextRpsc, ...nextRssb]
      );
    } catch {
      // Never fail sync if push broadcast hits a transient error
    }
    const nextCount = nextRpsc.length + nextRssb.length;
    return { added: Math.max(newDocs, nextCount - prevCount, 0), lastSyncedAt };
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}

const ORDINAL_MAP: Record<string, number> = {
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
  eleventh: 11, '11th': 11,
  twelfth: 12, '12th': 12,
};

function parseSortableDateMs(raw?: string): number {
  if (!raw) return Number.MAX_SAFE_INTEGER;
  const m = raw.match(/\b(\d{2})[-/.](\d{2})[-/.](\d{4})\b/);
  if (m) {
    return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  }
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : Number.MAX_SAFE_INTEGER;
}

function getExplicitShiftOrPhaseRank(p: PairedPaper): number {
  const txt = `${p.paperLabel} ${p.examName}`.toLowerCase();

  // Explicit Shift / Phase word before or after keyword: "First Shift", "Shift 2", "3rd Phase", "Phase IV"
  const mBefore = txt.match(
    /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\d+(?:st|nd|rd|th))\s+(?:shift|phase)\b/
  );
  if (mBefore) {
    const key = mBefore[1];
    return ORDINAL_MAP[key] ?? parseInt(key, 10);
  }
  const mAfter = txt.match(/\b(?:shift|phase)\s*[-:]?\s*(\d+|i{1,3}|iv|vi{0,3}|ix|x)\b/);
  if (mAfter) {
    const key = mAfter[1];
    return ORDINAL_MAP[key] ?? parseInt(key, 10);
  }

  // RPSC Paper-I / Paper-II / Paper-III / Paper-IV
  const mPaper = txt.match(/\bpaper\s*[-–:]?\s*(i{1,3}|iv|v|vi{0,2}|0?\d+)\b/);
  if (mPaper) {
    const key = mPaper[1];
    return ORDINAL_MAP[key] ?? parseInt(key, 10);
  }

  // Level 1 / Level 2
  const mLevel = txt.match(/\blevel\s*[-–:]?\s*(\d+)\b/);
  if (mLevel) return parseInt(mLevel[1], 10);

  // Group A / B / C / D
  const mGroup = txt.match(/\bgroup\s*[-–:]?\s*([a-h])\b/);
  if (mGroup) return mGroup[1].charCodeAt(0) - 96;

  return 999;
}

function getTimeOfDayRank(p: PairedPaper): number {
  const txt = `${p.paperLabel} ${p.examName}`.toLowerCase();
  if (/\bmorning\b/.test(txt)) return 1;
  if (/\bafternoon\b/.test(txt)) return 2;
  if (/\bevening\b/.test(txt)) return 3;
  return 999;
}

function getSetRank(p: PairedPaper): number {
  const m = p.paperLabel.match(/\bset\s*[-–:]?\s*(\d+)\b/i);
  if (m) return parseInt(m[1], 10);
  const mc = p.paperCode?.match(/^[0-9]+([A-Z])$/i);
  if (mc) return mc[1].toUpperCase().charCodeAt(0) - 64;
  return 999;
}

function groupByExamFamily(papers: PairedPaper[], board: BoardType): ExamGroup[] {
  const map = new Map<string, PairedPaper[]>();
  for (const p of papers) {
    const family = p.familyName || deriveExamFamily(board, p.examName);
    const arr = map.get(family) || [];
    arr.push({ ...p, familyName: family });
    map.set(family, arr);
  }

  const groups: ExamGroup[] = [];
  for (const [familyName, list] of map.entries()) {
    // Newest year first, and INSIDE every year strictly:
    // Shift/Phase 1 -> 2 -> 3 -> 4 ... -> Date asc -> Morning/Afternoon/Evening -> SET 1 -> 2 -> ... -> 10 -> Code/Label asc
    list.sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;

      const aShift = getExplicitShiftOrPhaseRank(a);
      const bShift = getExplicitShiftOrPhaseRank(b);
      if (aShift !== bShift) return aShift - bShift;

      const aDate = parseSortableDateMs(a.date || a.paperLabel);
      const bDate = parseSortableDateMs(b.date || b.paperLabel);
      if (aDate !== bDate) return aDate - bDate;

      const aTod = getTimeOfDayRank(a);
      const bTod = getTimeOfDayRank(b);
      if (aTod !== bTod) return aTod - bTod;

      const aSet = getSetRank(a);
      const bSet = getSetRank(b);
      if (aSet !== bSet) return aSet - bSet;

      if (a.paperCode && b.paperCode && a.paperCode !== b.paperCode) {
        return a.paperCode.localeCompare(b.paperCode, undefined, { numeric: true });
      }
      return a.paperLabel.localeCompare(b.paperLabel, undefined, { numeric: true });
    });

    const years = [...new Set(list.map((x) => x.year))].sort((a, b) => b - a);
    const latestYear = years[0] || 2000;
    const pairedFinalCount = list.filter((x) => x.questionPaperUrl && x.finalKeyUrl).length;
    const qpCount = list.filter((x) => Boolean(x.questionPaperUrl)).length;
    const provCount = list.filter((x) => Boolean(x.provisionalKeyUrl)).length;
    const finalCount = list.filter((x) => Boolean(x.finalKeyUrl)).length;

    groups.push({
      examKey: `${board}::${familyName}`,
      board,
      familyName,
      years,
      latestYear,
      totalRows: list.length,
      pairedFinalCount,
      qpCount,
      provCount,
      finalCount,
      papers: list,
    });
  }

  // Flagship multi-year exams with matched pairs float cleanly to the top of each section
  groups.sort((a, b) => {
    if (a.latestYear !== b.latestYear) return b.latestYear - a.latestYear;
    const aHasMulti = a.years.length > 1 ? 1 : 0;
    const bHasMulti = b.years.length > 1 ? 1 : 0;
    if (aHasMulti !== bHasMulti) return bHasMulti - aHasMulti;
    if (a.pairedFinalCount !== b.pairedFinalCount) return b.pairedFinalCount - a.pairedFinalCount;
    return b.finalCount - a.finalCount || a.familyName.localeCompare(b.familyName);
  });

  return groups;
}

export function getArchiveSections(options: {
  q?: string;
  pairedOnly?: boolean;
}): ArchiveResponse {
  const store = loadArchive();
  const uploads = loadUploads();

  const allRpsc = [...uploads.filter((u) => u.board === 'RPSC'), ...store.rpsc];
  const allRssb = [...uploads.filter((u) => u.board === 'RSSB'), ...store.rssb];

  const q = (options.q || '').trim().toLowerCase();
  const tokens = q ? q.replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter(Boolean) : [];
  const pairedOnly = Boolean(options.pairedOnly);

  const filterList = (list: PairedPaper[]) =>
    list.filter((item) => {
      if (pairedOnly && !(item.questionPaperUrl && item.finalKeyUrl)) return false;
      if (tokens.length > 0) {
        const hay = `${item.board} ${item.familyName || ''} ${item.examName} ${item.paperLabel} ${item.paperCode || ''} ${item.year} ${item.date || ''}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ');
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });

  const countFiles = (list: PairedPaper[]) =>
    list.reduce(
      (sum, x) =>
        sum +
        (x.questionPaperUrl ? 1 : 0) +
        (x.provisionalKeyUrl ? 1 : 0) +
        (x.finalKeyUrl ? 1 : 0),
      0
    );

  const rpscGroups = groupByExamFamily(filterList(allRpsc), 'RPSC');
  const rssbGroups = groupByExamFamily(filterList(allRssb), 'RSSB');

  const rpscFiles = countFiles(allRpsc);
  const rssbFiles = countFiles(allRssb);

  return {
    rpsc: rpscGroups,
    rssb: rssbGroups,
    counts: {
      rpscExams: groupByExamFamily(allRpsc, 'RPSC').length,
      rpscRows: allRpsc.length,
      rpscPairedFinal: allRpsc.filter((x) => x.questionPaperUrl && x.finalKeyUrl).length,
      rpscFiles,
      rssbExams: groupByExamFamily(allRssb, 'RSSB').length,
      rssbRows: allRssb.length,
      rssbPairedFinal: allRssb.filter((x) => x.questionPaperUrl && x.finalKeyUrl).length,
      rssbFiles,
      totalFiles: rpscFiles + rssbFiles,
    },
    lastSyncedAt: store.lastSyncedAt,
  };
}

export function saveLocalUpload(input: {
  board: BoardType;
  examName: string;
  paperLabel: string;
  paperCode?: string;
  year: number;
  docKind: UploadDocKind;
  buffer: Buffer;
}): PairedPaper {
  if (input.buffer.length > MAX_PDF_BYTES) {
    throw new Error('PDF must be 20 MB or smaller.');
  }
  if (!isValidPdfBuffer(input.buffer)) {
    throw new Error('Uploaded file is not a valid PDF document.');
  }
  const examName = input.examName.trim();
  const paperLabel = input.paperLabel.trim();
  if (examName.length < 2 || paperLabel.length < 2) {
    throw new Error('Please enter exam name and paper title.');
  }
  const year =
    Number.isInteger(input.year) && input.year >= 2000 && input.year <= 2030
      ? input.year
      : new Date().getFullYear();

  const paperCode =
    (input.paperCode || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16) ||
    undefined;

  ensureDirs();
  const localFileName = `${crypto.randomUUID()}.pdf`;
  const targetPath = resolveConfinedPath(PDF_DIR, localFileName);
  fs.writeFileSync(targetPath, input.buffer);

  const id = makeHash(`local:${localFileName}`);
  const fileRoute = `/api/files/${id}/pdf`;

  const entry: PairedPaper = {
    id,
    board: input.board,
    familyName: deriveExamFamily(input.board, examName),
    examName: examName.slice(0, 120),
    year,
    paperLabel: paperLabel.slice(0, 140),
    paperCode,
    questionPaperUrl: input.docKind === 'qp' ? fileRoute : undefined,
    provisionalKeyUrl: input.docKind === 'prov' ? fileRoute : undefined,
    finalKeyUrl: input.docKind === 'final' ? fileRoute : undefined,
    sourceLabel: 'local_upload',
    isLocalUpload: true,
    localUploadId: id,
    localDocKind: input.docKind,
    localFileName,
    sizeBytes: input.buffer.length,
  };

  const list = loadUploads();
  list.unshift(entry);
  saveUploads(list);
  return entry;
}

export function findLocalUpload(id: string): { item: PairedPaper; filePath: string } | null {
  const item = loadUploads().find((x) => x.id === id);
  if (!item || !item.localFileName) return null;
  try {
    const filePath = resolveConfinedPath(PDF_DIR, item.localFileName);
    if (!fs.existsSync(filePath)) return null;
    return { item, filePath };
  } catch {
    return null;
  }
}

export function deleteLocalUpload(id: string): boolean {
  const list = loadUploads();
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  const target = list[idx];
  list.splice(idx, 1);
  saveUploads(list);
  if (target.localFileName) {
    try {
      const filePath = resolveConfinedPath(PDF_DIR, target.localFileName);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore cleanup error
    }
  }
  return true;
}

export function getLastSyncedAt(): string | null {
  return loadArchive().lastSyncedAt;
}

export async function initializeArchiveStore(): Promise<void> {
  const existing = loadArchive();
  if (existing.rpsc.length === 0 || existing.rssb.length === 0) {
    try {
      await runOfficialArchiveSync();
    } catch {
      // Retryable via Sync button
    }
  } else {
    try {
      await diffArchiveAndNotify([], [...existing.rpsc, ...existing.rssb]);
    } catch {
      // Ignore seed error
    }
  }
}
