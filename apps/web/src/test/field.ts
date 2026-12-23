import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { zonedParts, zonedToUtc, type DesignCreate } from '@openglazier/contracts';
import { crmApi } from '../features/crm/api.js';
import { designApi } from '../features/design/api.js';
import { jobsApi, workOrdersApi } from '../features/jobs/api.js';
import { visitsApi } from '../features/schedule/api.js';
import { loadDb } from '../mocks/db.js';

/** SYNTHETIC: a job with one shower design item, an issued install WO and a visit today. */
export async function fieldVisit(crewMemberIds: string[] = [], customer = 'Jo Smith') {
  const c = await crmApi.createCustomer({
    name: customer,
    type: 'residential',
    phone: '+14035550123',
  });
  const site = await crmApi.addSite(c.id, {
    address: '100 Example St SW',
    accessNotes: 'Side door, dog in yard',
  });
  const job = await jobsApi.create({ customerId: c.id, siteId: site.id, title: 'Ensuite shower' });
  const input = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')
    ?.input as unknown as DesignCreate['input'];
  const design = await designApi.create({ moduleId: 'shower', name: 'Ensuite', input });
  await jobsApi.addItem(job.id, { description: 'Ensuite shower', designId: design.id });
  const wo = await workOrdersApi.create(job.id, { kind: 'install' });
  await workOrdersApi.issue(wo.id, wo.version);
  const tz = loadDb().company.timezone;
  const today = zonedParts(new Date().toISOString(), tz).date;
  const visit = await visitsApi.create(wo.id, {
    startsAt: zonedToUtc(today, '09:00', tz).toISOString(),
    endsAt: zonedToUtc(today, '12:00', tz).toISOString(),
    crewMemberIds,
  });
  return { job, wo, visit, design, today };
}

/** A field write as the outbox sends it: CSRF, Idempotency-Key, JSON. */
export const send = (method: string, path: string, body: unknown, key = crypto.randomUUID()) =>
  fetch(new URL(`/api${path}`, location.origin), {
    method,
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': decodeURIComponent(/og_csrf=([^;]*)/.exec(document.cookie)?.[1] ?? ''),
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
