import {
  InvoiceSnapshotSchema,
  QuoteSnapshotSchema,
  type Channel,
  type PaymentMethod,
  type TemplateKey,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { invoiceHtml, quoteHtml, receiptHtml } from '@openglazier/documents';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { Tx } from '../../shared/db/prisma.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';
import type { JobData } from '../../shared/jobs/queues.js';
import type { Handler } from '../../shared/jobs/workers.js';
import { MailRejectedError, type MailTransport } from '../../shared/mail/mail-transport.js';
import type { PdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import { SmsRejectedError, type SmsGateway } from '../../shared/sms/sms-gateway.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { todayIn } from '../../shared/today.js';
import { mintInvoiceLink } from '../billing/index.js';
import { addEntry } from '../diary/index.js';
import { companyBranding, mintToken } from '../sales/index.js';
import { VISIT_INCLUDE, visitReminderDue } from '../scheduling/index.js';
import {
  OWNER_TEMPLATES,
  REMINDER_TEMPLATES,
  footer,
  renderTemplate,
  templateFor,
  toHtml,
  type CompanyContact,
} from './templates.js';

export interface SendDeps {
  readonly prisma: PrismaClient;
  readonly mail: MailTransport;
  readonly sms: SmsGateway | null;
  readonly pdf: PdfRenderer;
  readonly storage: ObjectStorage;
  readonly jobs: JobQueue;
  readonly clock: () => Date;
  readonly log: Logger;
}

type Payload = JobData['sms.send'];

/** A message ready to send: rendered, addressed (or `to: null` when there is no address). */
export interface Outgoing {
  readonly channel: Channel;
  readonly template: TemplateKey;
  readonly jobId: string | null;
  readonly customerId: string | null;
  /** Diary wording: "Jo Smith" (or "the company" for owner notices). */
  readonly toName: string;
  readonly to: string | null;
  readonly from: string;
  readonly owner: boolean;
  readonly subject: string | null;
  readonly text: string;
  /** The document to print and attach (email only). */
  readonly pdf: { readonly filename: string; readonly html: string } | null;
  /** Also queue the same payload by SMS (invoice.issued, visit.changed; when SMS is on and there is a phone). */
  readonly smsTwin: boolean;
}

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const ZONE_DEFAULT = 'America/Edmonton';
const RETRIES: Record<Channel, number> = { email: 5, sms: 3 };
const money = (cents: bigint) => Money.cents(cents).format();
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const calendar = (date: string) =>
  new Intl.DateTimeFormat('en-CA', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
const label = (c: Channel) => (c === 'email' ? 'Email' : 'SMS');

interface Subject {
  readonly jobId: string;
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly email: string | null;
    readonly phoneE164: string | null;
    readonly remindersOptOut: boolean;
  };
  readonly vars: Record<string, string>;
  readonly pdf?: Outgoing['pdf'];
}

/** The invoice's balance from the ledger view (total − paid − credited). */
async function balanceOf(db: Tx | PrismaClient, invoiceId: string): Promise<bigint> {
  const [row] = await db.$queryRaw<{ balance: bigint }[]>`
    SELECT (total_cents - paid_cents - credited_cents)::bigint AS balance
    FROM v_invoice_balance WHERE invoice_id = ${invoiceId}::uuid`;
  return row?.balance ?? 0n;
}

/**
 * Loads what the payload names and renders the message, or null when it should be dropped
 * (a reminder for a paid invoice, a follow-up for a quote that is no longer open, a moved visit).
 */
export async function buildOutgoing(
  deps: SendDeps,
  data: Payload,
  channel: Channel,
): Promise<Outgoing | null> {
  const { prisma, clock } = deps;
  const now = clock();
  const company = await prisma.companyProfile.findFirst();
  const tz = company?.timezone ?? ZONE_DEFAULT;
  const settings = await prisma.instanceSettings.findFirst({ select: { publicBaseUrl: true } });
  // shortcut: without a public URL (no domain set yet) emails carry no link; set the domain to get them.
  const base = settings?.publicBaseUrl ?? null;
  const link = async (path: string, mint: () => Promise<{ token: string }>) =>
    base === null ? '' : `${base}/${path}/${(await mint()).token}`;
  const contact: CompanyContact = {
    name: company?.name ?? null,
    address: company?.address ?? null,
    phone: company?.phone ?? null,
    email: company?.email ?? null,
  };
  const common = { company: company?.name ?? '' };

  async function load(): Promise<Subject | null> {
    switch (data.template) {
      case 'quote.sent':
      case 'quote.follow-up':
      case 'quote.accepted':
      case 'quote.declined':
      case 'quote.question': {
        const q = await prisma.quote.findUnique({
          where: { id: data.quoteId },
          include: { job: { include: { customer: true } } },
        });
        if (q === null) return null;
        const open = (q.status === 'SENT' || q.status === 'VIEWED') && (q.expiresAt ?? now) > now;
        if (data.template === 'quote.follow-up' && !open) return null;
        const rev = await prisma.quoteRevision.findFirst({
          where: { quoteId: q.id, sentAt: { not: null } },
          orderBy: { revNo: 'desc' },
          include: { acceptances: { orderBy: { acceptedAt: 'desc' }, take: 1 } },
        });
        if (rev === null) return null;
        const snap = QuoteSnapshotSchema.parse(rev.snapshot);
        const totals = snap.options
          .map((o) => Money.fromJSON(o.total).cents)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const [lowest = 0n] = totals;
        const [acceptance] = rev.acceptances;
        const question =
          data.template === 'quote.question'
            ? await prisma.diaryEntry.findFirst({
                where: { jobId: q.jobId, tags: { has: 'customer-question' } },
                orderBy: { createdAt: 'desc' },
              })
            : null;
        const toCustomer = data.template === 'quote.sent' || data.template === 'quote.follow-up';
        const portal = toCustomer ? await link('p', () => mintToken(prisma, q.id, now)) : '';
        return {
          jobId: q.jobId,
          customer: q.job.customer,
          vars: {
            number: snap.number,
            total: `${totals.length > 1 ? 'from ' : ''}${money(lowest)}`,
            expiresOn: calendar(todayIn(tz, new Date(snap.expiresAt))),
            link: portal,
            option: snap.options.find((o) => o.id === acceptance?.optionId)?.label ?? '',
            acceptedBy: acceptance?.name ?? '',
            reason: q.lostReason ?? '',
            message: question?.body ?? '',
          },
          ...(toCustomer && {
            pdf: {
              filename: `${snap.number}.pdf`,
              html: quoteHtml(snap, await companyBranding(prisma, deps.storage), {
                portalUrl: portal || null,
                draft: false,
              }),
            },
          }),
        };
      }
      case 'invoice.issued':
      case 'invoice.reminder':
      case 'creditnote.issued': {
        const inv = await prisma.invoice.findUnique({
          where: { id: data.invoiceId },
          include: { customer: true },
        });
        if (!inv?.issuedAt || inv.number === null) return null;
        const balance = await balanceOf(prisma, inv.id);
        if (data.template === 'invoice.reminder' && balance <= 0n) return null;
        const snap = InvoiceSnapshotSchema.parse(inv.snapshot);
        const portal = await link('i', () => mintInvoiceLink(prisma, inv.id, now));
        const today = todayIn(tz, now);
        const credit = inv.kind === 'credit';
        return {
          jobId: inv.jobId,
          customer: inv.customer,
          vars: {
            number: snap.number,
            total: Money.fromJSON(snap.total).format(),
            dueOn: snap.dueOn === null ? '' : calendar(snap.dueOn),
            daysOverdue:
              snap.dueOn === null
                ? '0'
                : String(Math.max(0, (Date.parse(today) - Date.parse(snap.dueOn)) / DAY_MS)),
            balance: money(balance),
            invoiceNumber: snap.creditedNumber ?? '',
            link: portal,
          },
          pdf: {
            filename: `${snap.number}.pdf`,
            html: invoiceHtml(snap, await companyBranding(prisma, deps.storage), {
              portalUrl: portal || null,
              draft: false,
              balance: credit ? null : { cents: String(balance) },
            }),
          },
        };
      }
      case 'payment.receipt': {
        const p = await prisma.payment.findUnique({
          where: { id: data.paymentId },
          include: { invoice: { include: { customer: true } } },
        });
        if (!p?.invoice.number) return null;
        const inv = p.invoice;
        const balance = await balanceOf(prisma, inv.id);
        const portal = await link('i', () => mintInvoiceLink(prisma, inv.id, now));
        const receivedOn = ymd(p.receivedOn);
        return {
          jobId: inv.jobId,
          customer: inv.customer,
          vars: {
            number: inv.number ?? '',
            amount: money(p.amountCents + p.surchargeCents),
            receivedOn: calendar(receivedOn),
            balance: money(balance),
            link: portal,
          },
          pdf: {
            filename: `${inv.number ?? 'receipt'}-receipt.pdf`,
            html: receiptHtml(
              {
                invoiceNumber: inv.number ?? '',
                receivedOn,
                method: p.method as PaymentMethod,
                card:
                  p.cardBrand !== null && p.cardLast4 !== null
                    ? { brand: p.cardBrand, last4: p.cardLast4 }
                    : null,
                amount: { cents: String(p.amountCents) },
                surcharge: { cents: String(p.surchargeCents) },
                balanceAfter: { cents: String(balance) },
                customerName: inv.customer.name,
              },
              await companyBranding(prisma, deps.storage),
            ),
          },
        };
      }
      case 'message.custom': {
        const m = await prisma.message.findUnique({
          where: { id: data.messageId },
          include: { customer: true },
        });
        if (!m?.jobId || m.customer === null) return null;
        return { jobId: m.jobId, customer: m.customer, vars: {} };
      }
      case 'visit.appointment':
      case 'visit.reminder':
      case 'visit.changed':
      case 'visit.confirmed':
      case 'visit.change-requested':
      case 'visit.on-my-way': {
        if (data.template === 'visit.reminder' && !(await visitReminderDue(prisma, data))) {
          return null;
        }
        const v = await prisma.visit.findUnique({
          where: { id: data.visitId },
          include: VISIT_INCLUDE,
        });
        if (v === null || v.status === 'CANCELLED') return null;
        const job = v.workOrder.job;
        const time = new Intl.DateTimeFormat('en-CA', { timeZone: tz, timeStyle: 'short' });
        const until = new Date(v.startsAt.getTime() + v.arrivalWindowMinutes * MINUTE_MS);
        const linked = ['visit.appointment', 'visit.reminder', 'visit.changed'].includes(
          data.template,
        );
        return {
          jobId: job.id,
          customer: job.customer,
          vars: {
            kind: v.workOrder.kind,
            date: new Intl.DateTimeFormat('en-CA', { timeZone: tz, dateStyle: 'full' }).format(
              v.startsAt,
            ),
            window: `${time.format(v.startsAt)}–${time.format(until)}`,
            address: job.site?.address ?? job.location ?? '',
            message: v.changeRequest ?? '',
            etaMinutes:
              data.template === 'visit.on-my-way' && data.etaMinutes !== null
                ? String(data.etaMinutes)
                : 'a few',
            link: linked
              ? await link('a', () =>
                  mintToken(prisma, v.id, now, 'visit', new Date(v.endsAt.getTime() + 30 * DAY_MS)),
                )
              : '',
          },
        };
      }
    }
  }

  const s = await load();
  if (s === null) return null;
  // A STOP (or the owner's tick) between the sweep and the send still stops a reminder.
  if (REMINDER_TEMPLATES.has(data.template) && s.customer.remindersOptOut) return null;
  const owner = OWNER_TEMPLATES.has(data.template);
  const vars = { ...common, customer: s.customer.name, ...s.vars };
  const meta = {
    channel,
    template: data.template,
    jobId: s.jobId,
    customerId: owner ? null : s.customer.id,
    from: (channel === 'email' ? company?.email : company?.phone) ?? '',
    owner,
    smsTwin:
      channel === 'email' &&
      (data.template === 'invoice.issued' || data.template === 'visit.changed') &&
      deps.sms !== null &&
      s.customer.phoneE164 !== null,
  };
  const address = owner
    ? (company?.email ?? null)
    : channel === 'email'
      ? s.customer.email
      : s.customer.phoneE164;
  const sign = owner ? '' : footer(channel, contact, REMINDER_TEMPLATES.has(data.template));
  const withFooter = (body: string) =>
    sign === '' ? body : `${body}${channel === 'email' ? '\n\n' : ' '}${sign}`;

  let subject: string | null;
  let body: string;
  if (data.template === 'message.custom') {
    const m = await prisma.message.findUniqueOrThrow({ where: { id: data.messageId } });
    subject = m.subject;
    body = m.body;
  } else {
    const t = await templateFor(prisma, channel, data.template);
    if (t === null) return null;
    subject = channel === 'email' ? renderTemplate(t.subject ?? '', vars) : null;
    body = renderTemplate(t.body, vars);
  }
  return {
    ...meta,
    toName: owner ? 'the company' : s.customer.name,
    to: address,
    subject,
    text: withFooter(body),
    pdf: channel === 'email' ? (s.pdf ?? null) : null,
  };
}

export function createSendHandlers(deps: SendDeps): {
  email: Handler<'email.send'>;
  sms: Handler<'sms.send'>;
  emailDead: Handler<'email.dead'>;
  smsDead: Handler<'sms.dead'>;
} {
  const { prisma, mail, sms, pdf, jobs, clock, log } = deps;

  async function deliver(channel: Channel, data: Payload, queueJobId: string): Promise<void> {
    const prior = await prisma.message.findUnique({
      where: data.template === 'message.custom' ? { id: data.messageId } : { queueJobId },
    });
    // Retried after the outcome was recorded: nothing more to do (at-least-once delivery).
    if (prior !== null && prior.status !== 'queued') return;
    if (channel === 'sms' && sms === null) {
      log.warn({ template: data.template }, 'sms not sent: Twilio is not configured');
      return;
    }
    const out = await buildOutgoing(deps, data, channel);
    if (out === null) {
      if (prior !== null) {
        await prisma.message.update({ where: { id: prior.id }, data: { status: 'skipped' } });
      }
      return;
    }
    const who = `${out.toName} <${out.to ?? ''}>`;
    const row = {
      direction: 'out',
      channel,
      template: data.template,
      jobId: out.jobId,
      customerId: out.customerId,
      to: out.to ?? '',
      from: out.from,
      subject: out.subject,
      body: out.text,
      queueJobId,
    };
    const save = async (tx: Tx, status: 'queued' | 'skipped', error: string | null = null) => {
      if (prior !== null) {
        await tx.message.update({ where: { id: prior.id }, data: { ...row, status, error } });
        return prior.id;
      }
      if (out.smsTwin) await jobs.send(tx, 'sms.send', data);
      return (await tx.message.create({ data: { ...row, status, error } })).id;
    };

    // Never record a message as sent when nothing left the box (spec §5.5).
    const unset = channel === 'email' && mail.kind === 'log';
    if (out.to === null || unset) {
      const what = channel === 'email' ? 'emailed' : 'texted';
      const addr = channel === 'email' ? 'email address' : 'mobile number';
      const [error, note] =
        out.to === null
          ? [null, `Not ${what}: ${out.toName} has no ${addr} (${data.template})`]
          : [
              'Email is not set up: SMTP_URL is not set',
              `Not emailed: email is not set up, SMTP_URL is not set (${data.template})`,
            ];
      await prisma.$transaction(async (tx) => {
        await save(tx, 'skipped', error);
        if (out.jobId !== null) {
          await addEntry(tx, { jobId: out.jobId, kind: channel, body: note, pinned: true });
        }
      });
      return;
    }
    const id = await prisma.$transaction((tx) => save(tx, 'queued'));

    let ref: string;
    try {
      if (channel === 'email') {
        const attachments = out.pdf
          ? [
              {
                filename: out.pdf.filename,
                content: await pdf.render(out.pdf.html),
                contentType: 'application/pdf',
              },
            ]
          : [];
        const html = toHtml(out.text);
        ({ messageId: ref } = await mail.send({
          to: out.to,
          replyTo: out.owner ? null : out.from || null,
          subject: out.subject ?? '',
          text: out.text,
          html,
          attachments,
        }));
      } else {
        if (sms === null) throw new Error('SMS is not configured');
        ({ sid: ref } = await sms.send(out.to, out.text));
      }
    } catch (err) {
      if (err instanceof MailRejectedError || err instanceof SmsRejectedError) {
        await fail(
          id,
          out.jobId,
          channel,
          `${label(channel)} to ${who} failed: ${err.response}`,
          err.response,
        );
        return;
      }
      throw err; // pg-boss retries; the dead letter handler records the last failure
    }
    // shortcut: a crash between the provider accepting and this update resends once on retry.
    await prisma.$transaction(async (tx) => {
      await tx.message.update({
        where: { id },
        data: { status: 'sent', providerRef: ref, sentAt: clock(), error: null },
      });
      if (!out.owner && out.jobId !== null) {
        const head = out.subject === null ? '' : `${out.subject}\n\n`;
        await addEntry(tx, {
          jobId: out.jobId,
          kind: channel,
          body: `${label(channel)} to ${who}: ${head}${out.text}`,
        });
      }
    });
  }

  async function fail(
    id: string,
    jobId: string | null,
    channel: Channel,
    note: string,
    error: string,
  ) {
    await prisma.$transaction(async (tx) => {
      await tx.message.update({ where: { id }, data: { status: 'failed', error } });
      if (jobId !== null) await addEntry(tx, { jobId, kind: channel, body: note, pinned: true });
    });
  }

  /** A job whose retries ran out: pg-boss copied it here with `sourceId` = the original job. */
  async function dead(
    channel: Channel,
    data: Payload,
    ctx: { sourceId?: string | null; sourceOutput?: unknown },
  ) {
    const row = !ctx.sourceId
      ? null
      : await prisma.message.findUnique({
          where: { queueJobId: ctx.sourceId },
          include: { customer: true },
        });
    const out = ctx.sourceOutput as { message?: unknown } | null | undefined;
    const reason = typeof out?.message === 'string' ? out.message : 'unknown error';
    if (row === null) {
      log.error({ template: data.template, reason }, `${channel} failed before it was built`);
      return;
    }
    if (row.status !== 'queued') return;
    const who = row.customer ? `${row.customer.name} <${row.to}>` : row.to;
    await fail(
      row.id,
      row.jobId,
      channel,
      `${label(channel)} to ${who} failed after ${String(RETRIES[channel])} retries: ${reason}`,
      reason,
    );
  }

  return {
    email: (data, ctx) => deliver('email', data, ctx.jobId),
    sms: (data, ctx) => deliver('sms', data, ctx.jobId),
    emailDead: (data, ctx) => dead('email', data, ctx),
    smsDead: (data, ctx) => dead('sms', data, ctx),
  };
}
