import {
  CHANNELS,
  TEMPLATE_KEYS,
  TEMPLATE_VARS,
  type Channel,
  type MessageTemplate,
  type MessageTemplateUpdate,
  type TemplateKey,
} from '@openglazier/contracts';
import { esc } from '@openglazier/documents';
import type { PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../shared/audit.js';
import type { Tx } from '../../shared/db/prisma.js';
import { NotFoundError, fieldError } from '../../shared/errors.js';

export interface TemplateText {
  readonly subject: string | null;
  readonly body: string;
}

// SYNTHETIC: the default wording. TODO(real-data): the owner's own wording.
export const DEFAULT_TEMPLATES: Readonly<
  Record<Channel, Partial<Record<TemplateKey, TemplateText>>>
> = {
  email: {
    'quote.sent': {
      subject: 'Quote {{number}} from {{company}}',
      body: 'Hi {{customer}},\n\nYour quote {{number}} for {{total}} is ready. It is valid until {{expiresOn}}.\n\nView and accept it here: {{link}}\n\nThank you,\n{{company}}',
    },
    'quote.follow-up': {
      subject: 'Following up on quote {{number}}',
      body: 'Hi {{customer}},\n\nJust checking in on quote {{number}} for {{total}}, valid until {{expiresOn}}. If you have any questions, reply to this email.\n\n{{link}}\n\nThank you,\n{{company}}',
    },
    'quote.accepted': {
      subject: 'Quote {{number}} accepted',
      body: '{{acceptedBy}} accepted {{option}} on quote {{number}} for {{customer}}.',
    },
    'quote.declined': {
      subject: 'Quote {{number}} declined',
      body: '{{customer}} declined quote {{number}}.\n\nReason: {{reason}}',
    },
    'quote.question': {
      subject: 'Question on quote {{number}}',
      body: '{{customer}} asked about quote {{number}}:\n\n{{message}}',
    },
    'invoice.issued': {
      subject: 'Invoice {{number}} from {{company}}',
      body: 'Hi {{customer}},\n\nInvoice {{number}} for {{total}} is attached, due {{dueOn}}.\n\nView or pay it online: {{link}}\n\nThank you,\n{{company}}',
    },
    'invoice.reminder': {
      subject: 'Reminder: invoice {{number}}',
      body: 'Hi {{customer}},\n\nInvoice {{number}} was due {{dueOn}} ({{daysOverdue}} days ago). The balance is {{balance}}.\n\nView or pay it online: {{link}}\n\nThank you,\n{{company}}',
    },
    'creditnote.issued': {
      subject: 'Credit note {{number}} from {{company}}',
      body: 'Hi {{customer}},\n\nCredit note {{number}} for {{total}} against invoice {{invoiceNumber}} is attached.\n\n{{link}}\n\nThank you,\n{{company}}',
    },
    'payment.receipt': {
      subject: 'Receipt for invoice {{number}}',
      body: 'Hi {{customer}},\n\nThank you: we received {{amount}} on {{receivedOn}} for invoice {{number}}. Balance remaining: {{balance}}.\n\n{{link}}\n\n{{company}}',
    },
    'visit.appointment': {
      subject: 'Your {{kind}} with {{company}}',
      body: 'Hi {{customer}},\n\nYour {{kind}} is booked for {{date}}, arriving {{window}}, at {{address}}.\n\nConfirm it or ask for another time: {{link}}\n\nThank you,\n{{company}}',
    },
    'visit.reminder': {
      subject: 'Reminder: your {{kind}} on {{date}}',
      body: 'Hi {{customer}},\n\nA reminder that your {{kind}} is on {{date}}, arriving {{window}}, at {{address}}.\n\n{{link}}\n\n{{company}}',
    },
    'visit.changed': {
      subject: 'Your {{kind}} has moved to {{date}}',
      body: 'Hi {{customer}},\n\nYour {{kind}} is now on {{date}}, arriving {{window}}, at {{address}}.\n\nConfirm it or ask for another time: {{link}}\n\n{{company}}',
    },
    'visit.confirmed': {
      subject: '{{customer}} confirmed the {{kind}}',
      body: '{{customer}} confirmed the {{kind}} on {{date}}, arriving {{window}}.',
    },
    'visit.change-requested': {
      subject: '{{customer}} asked to change the {{kind}}',
      body: '{{customer}} asked to change the {{kind}} on {{date}}:\n\n{{message}}',
    },
  },
  sms: {
    'quote.sent': {
      subject: null,
      body: 'Hi {{customer}}, your quote {{number}} from {{company}} for {{total}} is ready: {{link}}',
    },
    'quote.follow-up': {
      subject: null,
      body: 'Hi {{customer}}, checking in on quote {{number}} from {{company}}: {{link}}',
    },
    'invoice.issued': {
      subject: null,
      body: 'Hi {{customer}}, invoice {{number}} from {{company}} for {{total}} is due {{dueOn}}: {{link}}',
    },
    'invoice.reminder': {
      subject: null,
      body: 'Hi {{customer}}, invoice {{number}} from {{company}} was due {{dueOn}}. Balance {{balance}}: {{link}}',
    },
    'visit.appointment': {
      subject: null,
      body: 'Hi {{customer}}, your {{kind}} with {{company}} is {{date}}, arriving {{window}}: {{link}}',
    },
    'visit.reminder': {
      subject: null,
      body: 'Reminder: your {{kind}} with {{company}} is {{date}}, arriving {{window}}.',
    },
    'visit.changed': {
      subject: null,
      body: 'Hi {{customer}}, your {{kind}} with {{company}} has moved to {{date}}, arriving {{window}}: {{link}}',
    },
    'visit.on-my-way': {
      subject: null,
      body: 'Hi {{customer}}, {{company}} is on the way, about {{etaMinutes}} minutes out.',
    },
  },
};

/** Sent to the company's own address; they write no customer diary entry. */
export const OWNER_TEMPLATES: ReadonlySet<TemplateKey> = new Set([
  'quote.accepted',
  'quote.declined',
  'quote.question',
  'visit.confirmed',
  'visit.change-requested',
]);
/** Unsolicited follow-ups: the footer says how to stop them, and an opted-out customer gets none. */
export const REMINDER_TEMPLATES: ReadonlySet<TemplateKey> = new Set([
  'quote.follow-up',
  'invoice.reminder',
]);

const VAR = /\{\{\s*([^}]*?)\s*\}\}/g;

/** `{{ name }}` substitution only: an unknown or missing name renders ''. */
export const renderTemplate = (text: string, vars: Readonly<Record<string, string>>): string =>
  text.replace(VAR, (_, name: string) => (Object.hasOwn(vars, name) ? (vars[name] ?? '') : ''));

export function unknownVariables(text: string, key: TemplateKey): string[] {
  const allowed = TEMPLATE_VARS[key];
  return [...text.matchAll(VAR)].map((m) => m[1] ?? '').filter((n) => !allowed.includes(n));
}

/** Paragraphs on blank lines, `<br>` for newlines, https:// links clickable; everything escaped. */
export const toHtml = (text: string): string =>
  text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p>${esc(p)
          .replace(/\n/g, '<br>')
          .replace(/https:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}">${u}</a>`)}</p>`,
    )
    .join('\n');

export interface CompanyContact {
  readonly name: string | null;
  readonly address: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}

/** CASL: every message identifies the sender; reminders say how to stop them. */
export function footer(channel: Channel, c: CompanyContact, reminder: boolean): string {
  if (channel === 'sms') {
    return [c.name && `${c.name.replace(/\.$/, '')}.`, reminder && 'Reply STOP to stop reminders.']
      .filter(Boolean)
      .join(' ');
  }
  const lines = [c.name, c.address, [c.phone, c.email].filter(Boolean).join(' · ')].filter(Boolean);
  if (reminder) lines.push('Reply to this email to stop reminders.');
  return lines.length === 0 ? '' : `--\n${lines.join('\n')}`;
}

/** The owner's override, else the default; null when the channel has no template for `key`. */
export async function templateFor(
  db: Tx | PrismaClient,
  channel: Channel,
  key: TemplateKey,
): Promise<TemplateText | null> {
  const row = await db.messageTemplate.findUnique({ where: { channel_key: { channel, key } } });
  return row ? { subject: row.subject, body: row.body } : (DEFAULT_TEMPLATES[channel][key] ?? null);
}

/** Every channel × key that has a default (message.custom is the owner's own text, so it has none). */
export async function listTemplates(db: Tx | PrismaClient): Promise<MessageTemplate[]> {
  const saved = await db.messageTemplate.findMany();
  return CHANNELS.flatMap((channel) =>
    TEMPLATE_KEYS.flatMap((key) => {
      const d = DEFAULT_TEMPLATES[channel][key];
      if (d === undefined) return [];
      const o = saved.find((r) => r.channel === channel && r.key === key);
      return [
        {
          channel,
          key,
          subject: o ? o.subject : d.subject,
          body: o?.body ?? d.body,
          isDefault: !o,
        },
      ];
    }),
  );
}

/** The `channel`/`key` of a route, or 404 when that pair has no template. */
export function templateKey(channel: string, key: string): { channel: Channel; key: TemplateKey } {
  const c = CHANNELS.find((x) => x === channel);
  const k = TEMPLATE_KEYS.find((x) => x === key);
  if (c === undefined || k === undefined || DEFAULT_TEMPLATES[c][k] === undefined) {
    throw new NotFoundError('Message template', `${channel}/${key}`);
  }
  return { channel: c, key: k };
}

export async function saveTemplate(
  prisma: PrismaClient,
  channel: Channel,
  key: TemplateKey,
  t: MessageTemplateUpdate,
  actor: Actor,
): Promise<MessageTemplate> {
  const subject = channel === 'sms' ? null : t.subject;
  const unknown = unknownVariables(`${subject ?? ''} ${t.body}`, key);
  if (unknown.length > 0) {
    throw fieldError('body', `Unknown variable: ${unknown.map((n) => `{{${n}}}`).join(', ')}`);
  }
  return prisma.$transaction(async (tx) => {
    const row = await tx.messageTemplate.upsert({
      where: { channel_key: { channel, key } },
      create: { channel, key, subject, body: t.body },
      update: { subject, body: t.body, version: { increment: 1 } },
    });
    await audit(tx, {
      action: 'settings.templates.update',
      entity: 'message_templates',
      entityId: row.id,
      diff: { channel, key, subject, body: t.body },
      ...actor,
    });
    return { channel, key, subject, body: t.body, isDefault: false };
  });
}

export async function resetTemplate(
  prisma: PrismaClient,
  channel: Channel,
  key: TemplateKey,
  actor: Actor,
) {
  await prisma.$transaction(async (tx) => {
    const row = await tx.messageTemplate.findUnique({ where: { channel_key: { channel, key } } });
    if (row === null) return; // already the default: nothing changed
    await tx.messageTemplate.delete({ where: { id: row.id } });
    await audit(tx, {
      action: 'settings.templates.update',
      entity: 'message_templates',
      entityId: row.id,
      diff: { channel, key, reset: true },
      ...actor,
    });
  });
}
