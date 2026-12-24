import {
  type ManualPayment,
  type PayInput,
  type PaymentPreview,
  type PaymentPreviewInput,
  type Payment,
  type PayResult,
  type PaymentMethod,
  type CardFunding,
  type RefundCreate,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { refundSurcharge, splitRefund, surchargeFor } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { Tx } from '../../../shared/db/prisma.js';
import {
  AppError,
  DomainError,
  ExternalServiceError,
  fieldError,
  NotFoundError,
} from '../../../shared/errors.js';
import { idempotent } from '../../../shared/http/idempotency.js';
import type { JobQueue } from '../../../shared/jobs/job-queue.js';
import { companyToday } from '../../../shared/today.js';
import { addEntry } from '../../diary/index.js';
import { baseUrl } from '../../sales/index.js';
import { dateOnly, dbDate, notIssued } from '../domain/invoice.js';
import {
  BadSignatureError,
  type CardPreview,
  type GatewayPayment,
  type PaymentGateway,
} from '../domain/payment-gateway.js';
import { balances, readBillingSettings } from '../infrastructure/invoice.repo.js';
import { invoiceUrl } from './invoices.js';
import { badLink, openLink } from './portal.js';

const MIN_PAYMENT = 100n;
const IDEMPOTENCY_DAYS = 1;

export class SurchargeChangedError extends AppError {
  readonly status = 409;

  constructor(preview: PaymentPreview) {
    super('SURCHARGE_CHANGED', 'The card surcharge changed. Check the new amount and pay again.', {
      preview,
    });
  }
}
const paymentsOff = () => new DomainError('PAYMENTS_OFF', 'Card payments are not available here.');
const refundExceeds = () =>
  new DomainError(
    'REFUND_EXCEEDS_PAYMENT',
    'A refund cannot be more than what is left of the payment.',
  );

const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const money = (c: bigint) => ({ cents: c.toString() });

/** The invoice row locked for this transaction, with its balance: payments to one invoice run one at a time. */
async function lockedInvoice(tx: Tx, invoiceId: string) {
  const [row] = await tx.$queryRaw<
    {
      kind: string;
      number: string | null;
      issued_at: Date | null;
      issued_on: Date | null;
      job_id: string;
      customer_id: string;
      total_cents: bigint;
    }[]
  >`SELECT kind, number, issued_at, issued_on, job_id, customer_id, total_cents FROM invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`;
  if (row === undefined) return null;
  const b = (await balances(tx, [invoiceId])).get(invoiceId) ?? { paid: 0n, credited: 0n };
  return { ...row, balance: row.total_cents - b.paid - b.credited };
}

/**
 * The one writer of card payments: idempotent on the PaymentIntent id, so the pay route and the
 * webhook can both apply the same success. Returns 'unknown' for an invoice that is not ours.
 */
export async function applyPayment(
  tx: Tx,
  jobs: JobQueue,
  p: GatewayPayment,
): Promise<'applied' | 'duplicate' | 'unknown'> {
  const inv = await lockedInvoice(tx, p.invoiceId);
  if (inv === null || inv.issued_at === null || inv.kind === 'credit') return 'unknown';
  const { count } = await tx.payment.createMany({
    data: [
      {
        invoiceId: p.invoiceId,
        provider: 'stripe',
        providerRef: p.paymentRef,
        method: 'card',
        amountCents: p.amountCents,
        surchargeCents: p.surchargeCents,
        cardBrand: p.brand,
        cardLast4: p.last4,
        cardFunding: p.funding,
        receivedAt: p.receivedAt,
        receivedOn: dbDate(await companyToday(tx, p.receivedAt)),
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) return 'duplicate';
  const { id } = await tx.payment.findUniqueOrThrow({ where: { providerRef: p.paymentRef } });
  const balance = inv.balance - p.amountCents;
  const card = [p.brand && cap(p.brand), p.funding, p.last4 && `••${p.last4}`]
    .filter(Boolean)
    .join(' ');
  const surcharge =
    p.surchargeCents > 0n ? ` (surcharge ${Money.cents(p.surchargeCents).format()})` : '';
  await recorded(
    tx,
    jobs,
    { paymentId: id, jobId: inv.job_id, number: inv.number ?? '', balance },
    {
      body: `Payment ${Money.cents(p.amountCents).format()} by ${card}${surcharge}`,
      actor: { actorId: null, ip: '' },
      amount: p.amountCents,
    },
  );
  if (p.check) {
    await addEntry(tx, {
      jobId: inv.job_id,
      kind: 'note',
      pinned: true,
      body: `Check this payment on ${inv.number ?? ''}: ${p.check}`,
    });
  }
  return 'applied';
}

/** Audit, diary, the credit-owing note and the receipt email: every new payment. */
async function recorded(
  tx: Tx,
  jobs: JobQueue,
  inv: { paymentId: string; jobId: string; number: string; balance: bigint },
  e: { body: string; actor: Actor; amount: bigint },
): Promise<void> {
  await audit(tx, {
    action: 'payment.record',
    entity: 'Payment',
    entityId: inv.paymentId,
    diff: { invoice: inv.number, amount: e.amount.toString() },
    ...e.actor,
  });
  await addEntry(tx, {
    jobId: inv.jobId,
    kind: 'payment',
    body: `${e.body} — ${inv.number}, balance ${Money.cents(inv.balance).format()}`,
  });
  if (inv.balance < 0n) {
    await addEntry(tx, {
      jobId: inv.jobId,
      kind: 'note',
      pinned: true,
      body: `Credit owing ${Money.cents(-inv.balance).format()} on ${inv.number}: two payments crossed. Refund the extra from the payment.`,
    });
  }
  await jobs.send(tx, 'email.send', { template: 'payment.receipt', paymentId: inv.paymentId });
}

export interface PaymentDeps {
  readonly prisma: PrismaClient;
  readonly jobs: JobQueue;
  readonly gateway: PaymentGateway | null;
  readonly clock: () => Date;
}

export type PaymentService = ReturnType<typeof createPaymentService>;

export function createPaymentService(deps: PaymentDeps) {
  const { prisma, jobs, gateway, clock } = deps;

  async function dto(db: Tx, id: string): Promise<Payment> {
    const p = await db.payment.findUnique({ where: { id }, include: { refunds: true } });
    if (p === null) throw new NotFoundError('Payment', id);
    return {
      id: p.id,
      invoiceId: p.invoiceId,
      method: p.method as PaymentMethod,
      provider: p.provider === 'stripe' ? 'stripe' : 'manual',
      amount: money(p.amountCents),
      surcharge: money(p.surchargeCents),
      cardBrand: p.cardBrand,
      cardLast4: p.cardLast4,
      cardFunding: p.cardFunding as CardFunding | null,
      receivedOn: dateOnly(p.receivedOn),
      reference: p.reference,
      refunded: money(p.refunds.reduce((s, r) => s + r.amountCents, 0n)),
      refundedSurcharge: money(p.refunds.reduce((s, r) => s + r.surchargeCents, 0n)),
    };
  }

  /** Inside the caller's transaction (invoice locked): the amount checked against the balance, the card's surcharge computed here. */
  async function previewIn(
    tx: Tx,
    invoiceId: string,
    body: PaymentPreviewInput,
  ): Promise<{
    preview: PaymentPreview;
    card: CardPreview;
    inv: NonNullable<Awaited<ReturnType<typeof lockedInvoice>>>;
  }> {
    const inv = await lockedInvoice(tx, invoiceId);
    if (inv === null || inv.issued_at === null) throw badLink();
    if (gateway === null || inv.kind === 'credit') throw paymentsOff();
    const amount = BigInt(body.amount.cents);
    const min = inv.balance < MIN_PAYMENT ? inv.balance : MIN_PAYMENT;
    if (amount > inv.balance || amount < min) {
      throw fieldError(
        'amount',
        inv.balance <= 0n
          ? 'Nothing is owing'
          : `Pay between ${Money.cents(min).format()} and ${Money.cents(inv.balance).format()}`,
      );
    }
    const card = await gateway.previewCard(body.confirmationTokenId);
    const s = (await readBillingSettings(tx)).surcharge;
    const customer = await tx.customer.findUniqueOrThrow({ where: { id: inv.customer_id } });
    const sur = surchargeFor(Money.cents(amount), card, {
      enabled: s.enabled,
      rateBp: BigInt(s.rateBp),
      noticeGivenOn: s.noticeGivenOn,
      today: await companyToday(tx, clock()),
      customerProvince: customer.province,
    });
    return {
      card,
      inv,
      preview: {
        amount: money(amount),
        surcharge: sur.amount.toJSON(),
        total: money(amount + sur.amount.cents),
        funding: card.funding,
        reason: sur.reason,
        brand: card.brand,
        last4: card.last4,
      },
    };
  }

  const PAY_TX = { timeout: 30_000 }; // a Stripe round trip happens under the invoice lock

  return {
    preview: (raw: string, body: PaymentPreviewInput): Promise<PaymentPreview> =>
      prisma.$transaction(async (tx) => {
        const { invoiceId } = await openLink(tx, raw, clock());
        return (await previewIn(tx, invoiceId, body)).preview;
      }, PAY_TX),

    pay: (raw: string, body: PayInput, origin: string): Promise<PayResult> =>
      prisma.$transaction(async (tx) => {
        const { invoiceId } = await openLink(tx, raw, clock());
        const { preview, card, inv } = await previewIn(tx, invoiceId, body);
        if (preview.surcharge.cents !== body.surcharge.cents)
          throw new SurchargeChangedError(preview);
        if (gateway === null) throw paymentsOff();
        const c = await tx.customer.findUniqueOrThrow({ where: { id: inv.customer_id } });
        const stripeCustomerId = await gateway.ensureCustomer({
          id: c.id,
          name: c.name,
          email: c.email,
          stripeCustomerId: c.stripeCustomerId,
        });
        if (stripeCustomerId !== c.stripeCustomerId) {
          await tx.customer.update({ where: { id: c.id }, data: { stripeCustomerId } });
        }
        const r = await gateway.charge({
          invoiceId,
          amountCents: BigInt(preview.amount.cents),
          surchargeCents: BigInt(preview.surcharge.cents),
          stripeCustomerId,
          confirmationTokenId: body.confirmationTokenId,
          card,
          returnUrl: invoiceUrl(await baseUrl(tx, origin), raw),
          idempotencyKey: `pay:${invoiceId}:${body.confirmationTokenId}`,
        });
        if (r.applied) await applyPayment(tx, jobs, r.applied);
        if (r.surchargeDropped) {
          await addEntry(tx, {
            jobId: inv.job_id,
            kind: 'note',
            pinned: true,
            body: `Stripe refused the card surcharge on ${inv.number ?? ''}, so the card was charged without the surcharge. Check that surcharging is enabled on the Stripe account.`,
          });
        }
        return { status: r.status, clientSecret: r.clientSecret };
      }, PAY_TX),

    async webhook(raw: Buffer, signature: string): Promise<void> {
      if (gateway === null) throw new BadSignatureError();
      const ev = gateway.parseEvent(raw, signature);
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.webhookEvent.createMany({
          data: [
            {
              provider: 'stripe',
              eventId: ev.eventId,
              type: ev.kind === 'ignored' ? ev.type : ev.kind,
            },
          ],
          skipDuplicates: true,
        });
        if (count === 0 || ev.kind === 'ignored') return;
        if (ev.kind === 'payment') {
          await applyPayment(tx, jobs, ev.payment);
          return;
        }
        const p = await tx.payment.findUnique({
          where: { providerRef: ev.paymentRef },
          include: { invoice: true },
        });
        // Not one of ours (or not applied yet): throwing rolls the event back, so Stripe retries it.
        if (p === null) throw new NotFoundError('Payment', ev.paymentRef);
        if (ev.kind === 'dispute') {
          // shortcut: disputes are a diary note, model them if one ever happens.
          await addEntry(tx, {
            jobId: p.invoice.jobId,
            kind: 'note',
            pinned: true,
            body: `The customer disputed the card payment on ${p.invoice.number ?? ''} (${ev.reason}). Answer it in the Stripe Dashboard.`,
          });
          return;
        }
        await tx.$queryRaw`SELECT id FROM payments WHERE id = ${p.id}::uuid FOR UPDATE`;
        for (const r of ev.refunds) {
          if ((await tx.refund.count({ where: { providerRef: r.refundRef } })) > 0) continue;
          const done = await tx.refund.aggregate({
            where: { paymentId: p.id },
            _sum: { amountCents: true, surchargeCents: true },
          });
          const already = (done._sum.amountCents ?? 0n) + (done._sum.surchargeCents ?? 0n);
          const split = splitRefund(
            Money.cents(p.amountCents + p.surchargeCents),
            Money.cents(p.surchargeCents),
            Money.cents(already),
            Money.cents(r.amountCents),
          );
          await tx.refund.create({
            data: {
              paymentId: p.id,
              providerRef: r.refundRef,
              amountCents: split.base.cents,
              surchargeCents: split.surcharge.cents,
              refundedAt: r.at,
              refundedOn: dbDate(await companyToday(tx, r.at)),
              reason: 'Refunded in Stripe',
            },
          });
          await audit(tx, {
            action: 'payment.refund',
            entity: 'Payment',
            entityId: p.id,
            diff: { refundRef: r.refundRef, amount: r.amountCents.toString() },
            actorId: null,
            ip: '',
          });
          await addEntry(tx, {
            jobId: p.invoice.jobId,
            kind: 'payment',
            body: `Refund ${Money.cents(r.amountCents).format()} on ${p.invoice.number ?? ''} (made in Stripe)`,
          });
        }
      });
    },

    async recordManual(
      invoiceId: string,
      body: ManualPayment,
      key: string | undefined,
      actor: Actor,
    ): Promise<{ status: number; body: Payment }> {
      return idempotent(
        prisma,
        {
          scope: 'owner:payment',
          key,
          request: { invoiceId, body },
          now: clock(),
          ttlDays: IDEMPOTENCY_DAYS,
        },
        async (tx) => {
          const inv = await lockedInvoice(tx, invoiceId);
          if (inv === null) throw new NotFoundError('Invoice', invoiceId);
          if (inv.kind === 'credit') {
            throw new DomainError('CREDIT_NOTE', 'A credit note takes no payments.');
          }
          if (inv.issued_at === null) throw notIssued();
          if (body.receivedOn > (await companyToday(tx, clock())))
            throw fieldError('receivedOn', 'Not after today');
          const issuedOn = inv.issued_on === null ? null : dateOnly(inv.issued_on);
          // Keeps the accountant export's roll-forward exact: no payment before its invoice exists.
          if (issuedOn !== null && body.receivedOn < issuedOn)
            throw fieldError('receivedOn', `Not before the invoice date (${issuedOn})`);
          const amount = BigInt(body.amount.cents);
          if (amount > inv.balance)
            throw fieldError('amount', `At most the balance, ${Money.cents(inv.balance).format()}`);
          const p = await tx.payment.create({
            data: {
              invoiceId,
              provider: 'manual',
              method: body.method,
              amountCents: amount,
              receivedAt: clock(),
              receivedOn: dbDate(body.receivedOn),
              reference: body.reference,
              createdBy: actor.actorId,
            },
          });
          const label = { cash: 'cash', cheque: 'cheque', etransfer: 'e-Transfer', other: 'other' }[
            body.method
          ];
          await recorded(
            tx,
            jobs,
            {
              paymentId: p.id,
              jobId: inv.job_id,
              number: inv.number ?? '',
              balance: inv.balance - amount,
            },
            {
              body: `Payment ${Money.cents(amount).format()} by ${label}${body.reference ? ` ${body.reference}` : ''}`,
              actor,
              amount,
            },
          );
          return { status: 201, body: await dto(tx, p.id) };
        },
      );
    },

    refund: (paymentId: string, body: RefundCreate, actor: Actor): Promise<Payment> =>
      prisma.$transaction(async (tx) => {
        // The row lock makes concurrent refunds of one payment run one by one, so they never exceed it.
        const [locked] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
        if (locked === undefined) throw new NotFoundError('Payment', paymentId);
        const p = await tx.payment.findUniqueOrThrow({
          where: { id: paymentId },
          include: { refunds: true, invoice: true },
        });
        const done = p.refunds.reduce((s, r) => s + r.amountCents, 0n);
        const amount = BigInt(body.amount.cents);
        if (amount > p.amountCents - done) throw refundExceeds();
        const share = refundSurcharge(
          Money.cents(p.amountCents),
          Money.cents(p.surchargeCents),
          Money.cents(done),
          Money.cents(amount),
        ).cents;
        let providerRef: string | null = null;
        if (p.provider === 'stripe') {
          if (gateway === null || p.providerRef === null)
            throw new ExternalServiceError('Stripe', true, 'Stripe is not configured');
          ({ refundRef: providerRef } = await gateway.refund({
            paymentRef: p.providerRef,
            amountCents: amount + share,
            idempotencyKey: `refund:${paymentId}:${done.toString()}`,
          }));
        }
        const now = clock();
        await tx.refund.create({
          data: {
            paymentId,
            providerRef,
            amountCents: amount,
            surchargeCents: share,
            refundedAt: now,
            refundedOn: dbDate(await companyToday(tx, now)),
            reason: body.reason,
            createdBy: actor.actorId,
          },
        });
        await audit(tx, {
          action: 'payment.refund',
          entity: 'Payment',
          entityId: paymentId,
          diff: { amount: amount.toString(), surcharge: share.toString() },
          ...actor,
        });
        await addEntry(tx, {
          jobId: p.invoice.jobId,
          kind: 'payment',
          body: `Refund ${Money.cents(amount + share).format()} on ${p.invoice.number ?? ''}${share > 0n ? ` (incl. surcharge ${Money.cents(share).format()})` : ''}${body.reason ? `: ${body.reason}` : ''}`,
        });
        return dto(tx, paymentId);
      }, PAY_TX),

    async list(invoiceId: string): Promise<Payment[]> {
      if ((await prisma.invoice.count({ where: { id: invoiceId } })) === 0)
        throw new NotFoundError('Invoice', invoiceId);
      const rows = await prisma.payment.findMany({
        where: { invoiceId },
        orderBy: { receivedAt: 'asc' },
        select: { id: true },
      });
      return Promise.all(rows.map((r) => dto(prisma, r.id)));
    },
  };
}
