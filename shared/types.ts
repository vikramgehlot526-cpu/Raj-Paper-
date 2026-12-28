export type BoardType = 'RPSC' | 'RSSB';

export type UploadDocKind = 'qp' | 'prov' | 'final';

export interface PairedPaper {
  id: string;
  board: BoardType;
  familyName: string;
  examName: string;
  year: number;
  paperLabel: string;
  paperCode?: string;
  date?: string;
  questionPaperUrl?: string;
  provisionalKeyUrl?: string;
  finalKeyUrl?: string;
  sourceLabel?: 'official_gov' | 'verified_mirror' | 'local_upload';
  isLocalUpload?: boolean;
  localUploadId?: string;
  localDocKind?: UploadDocKind;
  localFileName?: string;
  sizeBytes?: number;
}

export interface ExamGroup {
  examKey: string;
  board: BoardType;
  familyName: string;
  years: number[];
  latestYear: number;
  totalRows: number;
  pairedFinalCount: number;
  qpCount: number;
  provCount: number;
  finalCount: number;
  papers: PairedPaper[];
}

export interface ArchiveResponse {
  rpsc: ExamGroup[];
  rssb: ExamGroup[];
  counts: {
    rpscExams: number;
    rpscRows: number;
    rpscPairedFinal: number;
    rpscFiles: number;
    rssbExams: number;
    rssbRows: number;
    rssbPairedFinal: number;
    rssbFiles: number;
    totalFiles: number;
  };
  lastSyncedAt: string | null;
}

export interface PaperNotification {
  id: string;
  board: BoardType;
  familyName: string;
  examName: string;
  year: number;
  paperLabel: string;
  paperCode?: string;
  docKind: UploadDocKind;
  url: string;
  detectedAt: string;
}

export interface NotificationsResponse {
  items: PaperNotification[];
  subscriberCount: number;
  lastCheckedAt: string | null;
}

export interface ViewerDocument {
  title: string;
  subtitle: string;
  board: BoardType;
  docKind: UploadDocKind;
  url: string;
  isLocalUpload?: boolean;
  localUploadId?: string;
  paperCode?: string;
}
