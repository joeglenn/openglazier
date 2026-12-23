import { z } from 'zod';

/**
 * Zod mirror of docs/contracts/comms.md v1: message templates, the message log, the job composer,
 * reminder settings, integrations status and "On my way". Routes are relative to `/api`.
 */

const Id = z.uuid();
const Timestamp = z.iso.datetime({ offset: true });
const Hour = z.int().min(0).max(23);

export const CHANNELS = ['email', 'sms'] as const;
export const TEMPLATE_KEYS = [
  'quote.sent',
  'quote.follow-up',
  'quote.accepted',
  'quote.declined',
  'quote.question',
  'invoice.issued',
  'invoice.reminder',
  'creditnote.issued',
  'payment.receipt',
  'visit.appointment',
  'visit.reminder',
  'visit.changed',
  'visit.confirmed',
  'visit.change-requested',
  'visit.on-my-way',
  'message.custom',
] as const;
export type Channel = (typeof CHANNELS)[number];
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/** The `{{variable}}` names each template may use; saving a template with any other name is `400 body`. */
export const TEMPLATE_VARS: Readonly<Record<TemplateKey, readonly string[]>> = {
  'quote.sent': ['company', 'customer', 'number', 'total', 'expiresOn', 'link'],
  'quote.follow-up': ['company', 'customer', 'number', 'total', 'expiresOn', 'link'],
  'quote.accepted': ['company', 'customer', 'number', 'option', 'acceptedBy'],
  'quote.declined': ['company', 'customer', 'number', 'reason'],
  'quote.question': ['company', 'customer', 'number', 'message'],
  'invoice.issued': ['company', 'customer', 'number', 'total', 'dueOn', 'link'],
  'invoice.reminder': ['company', 'customer', 'number', 'balance', 'dueOn', 'daysOverdue', 'link'],
  'creditnote.issued': ['company', 'customer', 'number', 'total', 'invoiceNumber', 'link'],
  'payment.receipt': ['company', 'customer', 'number', 'amount', 'receivedOn', 'balance', 'link'],
  'visit.appointment': ['company', 'customer', 'kind', 'date', 'window', 'address', 'link'],
  'visit.reminder': ['company', 'customer', 'kind', 'date', 'window', 'address', 'link'],
  'visit.changed': ['company', 'customer', 'kind', 'date', 'window', 'address', 'link'],
  'visit.confirmed': ['company', 'customer', 'kind', 'date', 'window'],
  'visit.change-requested': ['company', 'customer', 'kind', 'date', 'message'],
  'visit.on-my-way': ['company', 'customer', 'etaMinutes'],
  'message.custom': ['company', 'customer'],
};

export const MessageTemplateSchema = z.object({
  channel: z.enum(CHANNELS),
  key: z.enum(TEMPLATE_KEYS),
  subject: z.string().max(200).nullable(), // null on SMS
  body: z.string().min(1).max(10_000),
  isDefault: z.boolean(),
});
/** Unknown `{{vars}}` are `400 body` (checked against TEMPLATE_VARS by the api and the mock). */
export const MessageTemplateUpdateSchema = z.object({
  subject: z.string().max(200).nullable(),
  body: z.string().min(1).max(10_000),
});

const ReminderRule = (maxDay: number) =>
  z.object({
    enabled: z.boolean(),
    days: z.array(z.int().min(1).max(maxDay)).min(1).max(3),
    channels: z.array(z.enum(CHANNELS)).min(1),
  });
export const RemindersSettingsSchema = z.object({
  quoteFollowUp: ReminderRule(60), // days after sending
  paymentDue: ReminderRule(90), // days after the due date
  /** Send only from quietEndHour to quietStartHour, company time. */
  quietStartHour: Hour,
  quietEndHour: Hour,
});
export type RemindersSettings = z.infer<typeof RemindersSettingsSchema>;
// SYNTHETIC: offsets, channels and quiet hours. TODO(real-data): the owner's reminder schedule.
export const REMINDERS_DEFAULTS: RemindersSettings = {
  quoteFollowUp: { enabled: true, days: [3, 7], channels: ['email'] },
  paymentDue: { enabled: true, days: [1, 7], channels: ['email', 'sms'] },
  quietStartHour: 20,
  quietEndHour: 8,
};

export const MESSAGE_STATUSES = ['queued', 'sent', 'failed', 'received', 'skipped'] as const;
export const MessageSchema = z.object({
  id: Id,
  direction: z.enum(['out', 'in']),
  channel: z.enum(CHANNELS),
  template: z.enum(TEMPLATE_KEYS).nullable(),
  to: z.string(),
  from: z.string(),
  subject: z.string().nullable(),
  body: z.string(),
  status: z.enum(MESSAGE_STATUSES),
  error: z.string().nullable(),
  at: Timestamp,
});
export const MessageCreateSchema = z.object({
  channel: z.enum(CHANNELS),
  subject: z.string().max(200).nullable(),
  body: z.string().trim().min(1).max(5000),
});
export const DraftRequestSchema = z.object({
  channel: z.enum(CHANNELS),
  intent: z.string().trim().min(1).max(500),
});
export const DraftSchema = z.object({ body: z.string() });
export const IntegrationsSchema = z.object({
  mail: z.enum(['smtp', 'log']),
  stripe: z.enum(['test', 'live']).nullable(),
  sms: z.boolean(),
  llm: z.boolean(),
});
export const TestEmailSchema = z.object({ to: z.email() });
export const TestEmailResultSchema = z.object({ ok: z.boolean(), error: z.string().nullable() });
export const OnMyWaySchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
/** `smsUri` (an `sms:` link with the same text) when Twilio is off. */
export const OnMyWayResultSchema = z.object({
  sent: z.boolean(),
  etaMinutes: z.int().nullable(),
  smsUri: z.string().nullable(),
});

export type MessageTemplate = z.infer<typeof MessageTemplateSchema>;
export type MessageTemplateUpdate = z.infer<typeof MessageTemplateUpdateSchema>;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export type Message = z.infer<typeof MessageSchema>;
export type MessageCreate = z.infer<typeof MessageCreateSchema>;
export type DraftRequest = z.infer<typeof DraftRequestSchema>;
export type Draft = z.infer<typeof DraftSchema>;
export type Integrations = z.infer<typeof IntegrationsSchema>;
export type TestEmail = z.infer<typeof TestEmailSchema>;
export type TestEmailResult = z.infer<typeof TestEmailResultSchema>;
export type OnMyWay = z.infer<typeof OnMyWaySchema>;
export type OnMyWayResult = z.infer<typeof OnMyWayResultSchema>;
