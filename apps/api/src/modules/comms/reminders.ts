import {
  REMINDERS_DEFAULTS,
  RemindersSettingsSchema,
  zonedParts,
  type RemindersSettings,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../shared/audit.js';
import type { Tx } from '../../shared/db/prisma.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';

const DAY_MS = 86_400_000;
const ZONE_DEFAULT = 'America/Edmonton';

export async function readReminders(db: Tx | PrismaClient): Promise<RemindersSettings> {
  const row = await db.instanceSettings.findFirst({ select: { reminders: true } });
  return RemindersSettingsSchema.parse({
    ...REMINDERS_DEFAULTS,
    ...(row?.reminders as object | null),
  });
}

export const saveReminders = (prisma: PrismaClient, s: RemindersSettings, actor: Actor) =>
  prisma.$transaction(async (tx) => {
    const { id } = await tx.instanceSettings.findFirstOrThrow({ select: { id: true } });
    await tx.instanceSettings.update({ where: { id }, data: { reminders: s } });
    await audit(tx, {
      action: 'settings.reminders.update',
      entity: 'instance_settings',
      entityId: id,
      diff: s,
      ...actor,
    });
    return readReminders(tx);
  });

/** Sending hours run from quietEndHour up to quietStartHour (they may wrap midnight). */
export function inSendingHours(hour: number, s: RemindersSettings): boolean {
  const { quietStartHour: stop, quietEndHour: start } = s;
  return start <= stop ? hour >= start && hour < stop : hour >= start || hour < stop;
}

interface Due {
  readonly kind: 'quote' | 'invoice';
  readonly id: string;
  readonly phone: string | null;
  /** Every offset that is due now, ascending. */
  readonly days: readonly number[];
}

/**
 * Queues every due reminder once; returns how many documents it queued (for the test and the log).
 * Each document's `reminders_sent` rows and its job are written in one transaction, so a second sweep,
 * a crash or a restored database never sends a reminder twice (spec §4, Review Focus 6).
 */
export async function sweepReminders(deps: {
  prisma: PrismaClient;
  jobs: JobQueue;
  smsConfigured: boolean;
  now: Date;
}): Promise<number> {
  const { prisma, jobs, now } = deps;
  const s = await readReminders(prisma);
  const company = await prisma.companyProfile.findFirst({ select: { timezone: true } });
  const local = zonedParts(now, company?.timezone ?? ZONE_DEFAULT);
  if (!inSendingHours(Number(local.time.slice(0, 2)), s)) return 0;

  const due: Due[] = [];
  if (s.quoteFollowUp.enabled) {
    const quotes = await prisma.quote.findMany({
      where: {
        status: { in: ['SENT', 'VIEWED'] },
        sentAt: { not: null },
        expiresAt: { gt: now },
        job: { customer: { remindersOptOut: false } },
      },
      select: {
        id: true,
        sentAt: true,
        job: { select: { customer: { select: { phoneE164: true } } } },
      },
    });
    for (const q of quotes) {
      const sent = q.sentAt?.getTime() ?? Infinity;
      const days = s.quoteFollowUp.days.filter((d) => sent + d * DAY_MS <= now.getTime());
      due.push({ kind: 'quote', id: q.id, phone: q.job.customer.phoneE164, days });
    }
  }
  if (s.paymentDue.enabled) {
    // `due_on` is a local date: compared with the company's local today, never with now().
    const invoices = await prisma.$queryRaw<{ id: string; phone: string | null; late: number }[]>`
      SELECT i.id, c.phone_e164 AS phone, (${local.date}::date - i.due_on)::int AS late
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN v_invoice_balance b ON b.invoice_id = i.id
      WHERE i.issued_at IS NOT NULL AND i.kind <> 'credit' AND i.due_on IS NOT NULL
        AND b.total_cents - b.paid_cents - b.credited_cents > 0
        AND NOT c.reminders_opt_out`;
    for (const i of invoices) {
      const days = s.paymentDue.days.filter((d) => i.late >= d);
      due.push({ kind: 'invoice', id: i.id, phone: i.phone, days });
    }
  }

  let queued = 0;
  for (const d of due) {
    const days = [...d.days].sort((a, b) => a - b);
    const latest = days.at(-1);
    if (latest === undefined) continue;
    const template = d.kind === 'quote' ? 'quote.follow-up' : 'invoice.reminder';
    const rule = d.kind === 'quote' ? s.quoteFollowUp : s.paymentDue;
    const keys = days.map((n) => `${template}:${String(n)}`);
    const reminderKey = `${template}:${String(latest)}`;
    const sent = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ key: string }[]>`
        INSERT INTO reminders_sent (id, subject_kind, subject_id, key, sent_at)
        SELECT gen_random_uuid(), ${d.kind}, ${d.id}::uuid, k, ${now}
        FROM unnest(${keys}::text[]) k
        ON CONFLICT DO NOTHING RETURNING key`;
      // Several offsets due at once (the app was down): every row is written, only the latest sent.
      if (!rows.some((r) => r.key === reminderKey)) return false;
      const data =
        d.kind === 'quote'
          ? ({ template: 'quote.follow-up', quoteId: d.id, reminderKey } as const)
          : ({ template: 'invoice.reminder', invoiceId: d.id, reminderKey } as const);
      const opts = { singletonKey: `${d.kind}:${d.id}:${reminderKey}` };
      if (rule.channels.includes('email')) await jobs.send(tx, 'email.send', data, opts);
      if (rule.channels.includes('sms') && deps.smsConfigured && d.phone !== null) {
        await jobs.send(tx, 'sms.send', data, opts);
      }
      return true;
    });
    if (sent) queued += 1;
  }
  return queued;
}
