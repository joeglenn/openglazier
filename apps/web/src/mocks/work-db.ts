import type {
  Acceptance,
  Contact,
  Customer,
  DiaryEntry,
  ItemCategory,
  Job,
  JobItem,
  Lead,
  Line,
  Presentation,
  QuoteSnapshot,
  QuoteStatus,
  QuotingSettings,
  Site,
} from '@openglazier/contracts';

/**
 * SYNTHETIC crm/sales/diary state for the MSW mock api, in its own localStorage key like
 * catalog-db.ts. Mock-only: portal tokens are stored raw (the api stores only their sha256).
 */
export type StoredLine = Omit<Line, 'amount' | 'stale'>;
export interface StoredRevision {
  id: string;
  revNo: number;
  sentAt: string | null;
  coverNote: string;
  terms: string;
  presentation: Presentation;
  validDays: number;
  options: { id: string; label: string; lines: StoredLine[] }[];
  snapshot: QuoteSnapshot | null;
}
export interface StoredQuote {
  id: string;
  version: number;
  number: string;
  jobId: string;
  status: QuoteStatus;
  sentAt: string | null;
  viewedAt: string | null;
  expiresAt: string | null;
  lostReason: string | null;
  acceptance: Acceptance | null;
  revisions: StoredRevision[];
  createdAt: string;
  updatedAt: string;
}
export interface WorkDb {
  seq: { job: number; quote: number };
  customers: Customer[];
  contacts: Contact[];
  sites: Site[];
  leads: Lead[];
  jobs: Omit<Job, 'customerName' | 'siteAddress'>[];
  items: Omit<JobItem, 'designHash'>[];
  quotes: StoredQuote[];
  tokens: { token: string; quoteId: string; expiresAt: string; revoked: boolean }[];
  diary: Omit<DiaryEntry, 'jobNumber'>[];
  settings: QuotingSettings;
  categories: ItemCategory[];
}

export const MOCK_WORK_KEY = 'og-mock-work';

/** SYNTHETIC quoting defaults, the same values the api seeds. TODO(real-data): the owner's. */
export const SYNTHETIC_QUOTING: QuotingSettings = {
  markupBp: '5000',
  minMarginBp: '2500',
  labourRatePerHour: { cents: '8500' },
  validDays: 30,
  followUpDays: 7,
  overdueForSendingDays: 3,
  defaultTaxCodes: ['GST'],
};

function freshWork(): WorkDb {
  return {
    seq: { job: 0, quote: 0 },
    customers: [],
    contacts: [],
    sites: [],
    leads: [],
    jobs: [],
    items: [],
    quotes: [],
    tokens: [],
    diary: [],
    settings: SYNTHETIC_QUOTING,
    categories: [
      {
        id: crypto.randomUUID(),
        version: 0,
        name: 'Framed shower (SYNTHETIC)',
        fields: [
          { key: 'width', label: 'Width', type: 'length' },
          { key: 'height', label: 'Height', type: 'length' },
          { key: 'finish', label: 'Finish', type: 'text' },
        ],
        imageUrl: null,
      },
    ],
  };
}

export function loadWork(): WorkDb {
  const raw = localStorage.getItem(MOCK_WORK_KEY);
  return raw === null ? freshWork() : { ...freshWork(), ...(JSON.parse(raw) as Partial<WorkDb>) };
}

export function saveWork(db: WorkDb): void {
  localStorage.setItem(MOCK_WORK_KEY, JSON.stringify(db));
}
