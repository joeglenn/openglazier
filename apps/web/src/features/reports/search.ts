import { JOB_DATE_BY } from '@openglazier/contracts';

export const REPORT_TABS = [
  'jobs',
  'quotes',
  'cash-flow',
  'customers',
  'suppliers',
  'visits',
] as const;
export type ReportTab = (typeof REPORT_TABS)[number];
type DateBy = (typeof JOB_DATE_BY)[number];

export interface ReportsSearch {
  /** Default `jobs`; optional so a plain link to /reports needs no search. */
  tab?: ReportTab;
  from?: string;
  to?: string;
  dateBy?: DateBy;
  asOf?: string;
}

const isTab = (v: unknown): v is ReportTab => REPORT_TABS.some((t) => t === v);
const isDateBy = (v: unknown): v is DateBy => JOB_DATE_BY.some((d) => d === v);

/** `/reports` search: the tab, and the dates as typed (the api's 400 names a bad one). */
export function reportsSearch(s: Record<string, unknown>): ReportsSearch {
  return {
    ...(isTab(s['tab']) ? { tab: s['tab'] } : {}),
    ...(typeof s['from'] === 'string' ? { from: s['from'] } : {}),
    ...(typeof s['to'] === 'string' ? { to: s['to'] } : {}),
    ...(typeof s['asOf'] === 'string' ? { asOf: s['asOf'] } : {}),
    ...(isDateBy(s['dateBy']) ? { dateBy: s['dateBy'] } : {}),
  };
}
