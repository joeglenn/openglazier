import {
  CHANNELS,
  DraftRequestSchema,
  MessageCreateSchema,
  MessageSchema,
  MessageTemplateUpdateSchema,
  OnMyWaySchema,
  REMINDERS_DEFAULTS,
  RemindersSettingsSchema,
  TEMPLATE_KEYS,
  TEMPLATE_VARS,
  TestEmailSchema,
  type Channel,
  type Message,
  type MessageTemplate,
  type TemplateKey,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem } from './catalog-handlers.js';
import { created, noContent, notFound, now, parseBody, withWork } from './crm-handlers.js';
import { loadDb } from './db.js';
import type { WorkDb } from './work-db.js';
import { diary } from './workflow-handlers.js';

/**
 * Stateful MSW mock of docs/contracts/comms.md v1. It refuses what the api refuses: an email without
 * a subject, no address, SMS or AI drafts without configuration, unknown template variables.
 * Mock-only shortcuts: messages stay `queued` (nothing is sent); default template wording is a
 * placeholder (the api's defaults live in its comms module); "On my way" has no routing, so a
 * phone position gives a fixed 25-minute ETA; test email to bounce@example.com fails like SMTP 550.
 */

const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const isChannel = (v: unknown): v is Channel => CHANNELS.some((c) => c === v);
const isKey = (v: unknown): v is TemplateKey => TEMPLATE_KEYS.some((k) => k === v);

function defaultTemplate(channel: Channel, key: TemplateKey): MessageTemplate {
  const vars = TEMPLATE_VARS[key].filter((v) => v !== 'company' && v !== 'customer');
  return {
    channel,
    key,
    subject: channel === 'email' ? `{{company}}: ${key}` : null,
    body: `Hello {{customer}},\n\n${vars.map((v) => `{{${v}}}`).join(' ')}\n\n{{company}}`,
    isDefault: true,
  };
}
const templateOf = (db: WorkDb, channel: Channel, key: TemplateKey): MessageTemplate => {
  const saved = db.templates.find((t) => t.channel === channel && t.key === key);
  return saved ? { ...saved, isDefault: false } : defaultTemplate(channel, key);
};
/** The first `{{name}}` that the template's key does not offer. */
const unknownVar = (key: TemplateKey, text: string) =>
  [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)]
    .map((m) => m[1] ?? '')
    .find((name) => !TEMPLATE_VARS[key].includes(name));

const strip = (m: WorkDb['messages'][number]): Message => MessageSchema.parse(m);

/** Queues an outbound message on the job, with a diary entry; undefined when the customer has no address. */
export function outbound(
  db: WorkDb,
  jobId: string,
  m: Pick<Message, 'channel' | 'template' | 'subject' | 'body'>,
): Message | undefined {
  const job = db.jobs.find((j) => j.id === jobId);
  const c = db.customers.find((x) => x.id === job?.customerId);
  const to = m.channel === 'email' ? c?.email : c?.phone;
  if (!job || !to) return undefined;
  const company = loadDb().company;
  const row = {
    ...m,
    id: crypto.randomUUID(),
    jobId,
    direction: 'out' as const,
    to,
    from: m.channel === 'email' ? (company.email ?? 'billing@example.com') : '+15550100000',
    status: 'queued' as const,
    error: null,
    at: now(),
  };
  db.messages.push(row);
  diary(db, jobId, `${m.channel === 'email' ? 'Email' : 'Text'} to ${to} queued`);
  return strip(row);
}

/** A pinned diary entry, as the api writes for a message that could not go. */
export function pinned(db: WorkDb, jobId: string, body: string) {
  db.diary.push({
    id: crypto.randomUUID(),
    jobId,
    kind: 'system',
    body,
    pinned: true,
    tags: [],
    createdAt: now(),
    attachments: [],
  });
}

export const commsHandlers: HttpHandler[] = [
  http.get(
    '/api/jobs/:id/messages',
    withWork(({ db, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      return HttpResponse.json(
        db.messages
          .filter((m) => m.jobId === id)
          .reverse()
          .map(strip),
      );
    }),
  ),
  http.post(
    '/api/jobs/:id/messages',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, MessageCreateSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const subject = b.data.subject?.trim() ?? '';
      if (b.data.channel === 'email' && subject === '') return invalid('subject', 'Required');
      if (b.data.channel === 'sms' && !db.integrations.sms)
        return problem(422, 'SMS_NOT_CONFIGURED', 'Text messages are not set up.');
      const m = outbound(db, id, {
        channel: b.data.channel,
        template: null,
        subject: b.data.channel === 'email' ? subject : null,
        body: b.data.body,
      });
      return m
        ? created(m)
        : problem(
            422,
            'NO_ADDRESS',
            `The customer has no ${b.data.channel === 'email' ? 'email address' : 'phone number'}.`,
          );
    }),
  ),
  http.post(
    '/api/jobs/:id/message-drafts',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, DraftRequestSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id) || !db.integrations.llm) return notFound('Job');
      return HttpResponse.json({ body: `Hello, ${b.data.intent}` });
    }),
  ),

  http.get(
    '/api/settings/message-templates',
    withWork(({ db }) =>
      HttpResponse.json(CHANNELS.flatMap((c) => TEMPLATE_KEYS.map((k) => templateOf(db, c, k)))),
    ),
  ),
  http.put(
    '/api/settings/message-templates/:channel/:key',
    withWork(async ({ db, request, params }) => {
      const { channel, key } = params;
      if (!isChannel(channel) || !isKey(key)) return notFound('Template');
      const b = await parseBody(request, MessageTemplateUpdateSchema);
      if (!b.ok) return b.res;
      for (const field of ['subject', 'body'] as const) {
        const bad = unknownVar(key, b.data[field] ?? '');
        if (bad !== undefined)
          return invalid(field, `{{${bad}}} is not a variable of this message`);
      }
      db.templates = db.templates.filter((t) => t.channel !== channel || t.key !== key);
      db.templates.push({ channel, key, ...b.data });
      return HttpResponse.json(templateOf(db, channel, key));
    }),
  ),
  http.delete(
    '/api/settings/message-templates/:channel/:key',
    withWork(({ db, params }) => {
      const { channel, key } = params;
      if (!isChannel(channel) || !isKey(key)) return notFound('Template');
      db.templates = db.templates.filter((t) => t.channel !== channel || t.key !== key);
      return noContent();
    }),
  ),
  http.get(
    '/api/settings/reminders',
    withWork(({ db }) => HttpResponse.json(db.reminders ?? REMINDERS_DEFAULTS)),
  ),
  http.put(
    '/api/settings/reminders',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, RemindersSettingsSchema);
      if (!b.ok) return b.res;
      db.reminders = b.data;
      return HttpResponse.json(b.data);
    }),
  ),
  http.get(
    '/api/settings/integrations',
    withWork(({ db }) => HttpResponse.json(db.integrations)),
  ),
  http.post(
    '/api/settings/integrations/test-email',
    withWork(async ({ request }) => {
      const b = await parseBody(request, TestEmailSchema);
      if (!b.ok) return b.res;
      return HttpResponse.json(
        b.data.to === 'bounce@example.com'
          ? { ok: false, error: `550 5.1.1 <${b.data.to}>: Recipient address rejected` }
          : { ok: true, error: null },
      );
    }),
  ),
  http.post(
    '/api/visits/:id/on-my-way',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, OnMyWaySchema);
      if (!b.ok) return b.res;
      const v = db.visits.find((x) => x.id === id);
      const job = db.jobs.find(
        (j) => j.id === db.workOrders.find((w) => w.id === v?.workOrderId)?.jobId,
      );
      if (!v || !job) return notFound('Visit');
      const phone = db.customers.find((c) => c.id === job.customerId)?.phone;
      if (!phone) return problem(422, 'NO_PHONE', 'The customer has no phone number.');
      const eta = b.data.lat !== undefined && b.data.lng !== undefined ? 25 : null;
      const text = `${loadDb().company.name ?? 'We'}: we are on our way${eta === null ? '' : `, arriving in about ${String(eta)} minutes`}.`;
      if (!db.integrations.sms)
        return HttpResponse.json({
          sent: false,
          etaMinutes: eta,
          smsUri: `sms:${phone}?body=${encodeURIComponent(text)}`,
        });
      outbound(db, job.id, {
        channel: 'sms',
        template: 'visit.on-my-way',
        subject: null,
        body: text,
      });
      return HttpResponse.json({ sent: true, etaMinutes: eta, smsUri: null });
    }),
  ),
];
