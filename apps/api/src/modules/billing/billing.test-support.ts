import type { Invoice, IssueResult, Job, Quote, SendResult } from '@openglazier/contracts';
import type { DbTestApp } from '../../test-app.js';
import { first, seedCustomer, type ownerClient } from '../sales/sales.test-support.js';

export { codeOf, first, ownerClient, seedCustomer } from '../sales/sales.test-support.js';

type Api = ReturnType<typeof ownerClient>;

const manual = (description: string, qty: number, cents: string) => ({
  kind: 'manual',
  description,
  qty,
  unitPrice: { cents },
});

let acceptances = 0;

/**
 * SYNTHETIC: Phase 5's Option A (1 × $1,234.50 + 2 × $100.00, GST 5% → $1,506.23), sent and
 * accepted online. `customer` overrides the seeded customer's columns.
 */
export async function acceptedJob(
  t: DbTestApp,
  api: Api,
  customer: Parameters<typeof seedCustomer>[1] = {},
): Promise<{ job: Job; quote: Quote; customerId: string }> {
  const c = await seedCustomer(t.deps.prisma, customer);
  const job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  const empty = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
  const optionId = first(empty.revision.options).id;
  const one = await api.post<Quote>(`/api/quote-options/${optionId}/lines`, {
    version: empty.version,
    line: manual('Mirror', 1, '123450'),
  });
  const two = await api.post<Quote>(`/api/quote-options/${optionId}/lines`, {
    version: one.version,
    line: manual('Install, per hour', 2, '10000'),
  });
  const sent = await api.post<SendResult>(`/api/quotes/${empty.id}/send`, {
    version: two.version,
  });
  const token = sent.portalUrl.split('/p/')[1] ?? '';
  const res = await t.app.inject({
    method: 'POST',
    url: `/api/portal/${token}/accept`,
    payload: { optionId, name: 'Jo Smith' },
    // Its own client per acceptance, so the portal's per-IP write limit never trips.
    headers: { 'x-forwarded-for': `2001:db8::${(acceptances += 1).toString(16)}` },
  });
  if (res.statusCode !== 200) throw new Error(`accept failed: ${res.body}`);
  return { job, quote: sent.quote, customerId: c.id };
}

/** Creates a draft and issues it; returns the issued invoice and the raw link token. */
export async function issueNew(
  api: Api,
  jobId: string,
  body: object,
  email = false,
): Promise<{ invoice: Invoice; token: string }> {
  const draft = await api.post<Invoice>(`/api/jobs/${jobId}/invoices`, body);
  return issue(api, draft, email);
}

export async function issue(
  api: Api,
  draft: Invoice,
  email = false,
): Promise<{ invoice: Invoice; token: string }> {
  const r = await api.post<IssueResult>(`/api/invoices/${draft.id}/issue`, {
    version: draft.version,
    email,
  });
  return { invoice: r.invoice, token: r.portalUrl.split('/i/')[1] ?? '' };
}

export const cents = (m: { cents: string }): string => m.cents;
