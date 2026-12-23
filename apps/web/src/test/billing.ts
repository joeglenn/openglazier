import { addDays, zonedParts } from '@openglazier/contracts';
import { crmApi, type CustomerBody } from '../features/crm/api.js';
import { jobsApi } from '../features/jobs/api.js';
import { portalApi } from '../features/portal/api.js';
import { quotesApi } from '../features/quotes/api.js';
import { loadDb, resetMockDb, seededOwner } from '../mocks/db.js';
import { loadWork, saveWork, type WorkDb } from '../mocks/work-db.js';

/**
 * SYNTHETIC: a job whose quote (1 × $1,234.50 + 2 × $100.00, GST) the customer accepted, so a
 * 50% deposit is $717.25 + $35.86 = $753.11 (plan Review Focus 5).
 */
export async function acceptedJob(customer: Partial<CustomerBody> = {}) {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({
    name: 'Jo Smith',
    type: 'residential',
    email: 'jo@example.com',
    phone: '+15550100123',
    ...customer,
  });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  let q = await jobsApi.newQuote(job.id);
  const [gst] = await quotesApi.taxCodes();
  if (!gst) throw new Error('the catalogue mock seeds GST');
  const optionId = q.revision.options[0]?.id ?? '';
  for (const [description, cents, qty] of [
    ['Frameless shower', '123450', 1],
    ['Install, per hour', '10000', 2],
  ] as const) {
    q = await quotesApi.addLine(optionId, {
      version: q.version,
      line: { kind: 'manual', description, qty, unitPrice: { cents }, taxCodeIds: [gst.id] },
    });
  }
  const { portalUrl } = await quotesApi.send(q.id, q.version);
  await portalApi.accept(new URL(portalUrl).pathname.slice(3), { optionId, name: 'Jo Smith' });
  return { customer: c, job, gst };
}

/** Company-local today, as the mock api counts it. */
export const companyToday = () => zonedParts(new Date(), loadDb().company.timezone).date;

/** Turns the card surcharge on at 2.40% with notice given 31 days ago (past the 30-day period). */
export function surchargeOn(): void {
  const db: WorkDb = loadWork();
  db.billing = {
    depositBp: 5000,
    invoiceTerms: 'Due on receipt.',
    presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
    surcharge: {
      enabled: true,
      rateBp: 240,
      noticeGivenOn: addDays(companyToday(), -31),
      attestNotified: true,
      attestNotQuebec: true,
    },
  };
  saveWork(db);
}

/** Mock-only: what the api would read from its env. */
export function integrations(over: Partial<WorkDb['integrations']>): void {
  const db = loadWork();
  db.integrations = { ...db.integrations, ...over };
  saveWork(db);
}
