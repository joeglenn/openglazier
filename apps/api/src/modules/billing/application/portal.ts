import {
  addDays,
  InvoiceSnapshotSchema,
  PortalInvoiceSchema,
  type PaymentMethod,
  type PortalInvoice,
} from '@openglazier/contracts';
import { invoiceHtml, receiptHtml } from '@openglazier/documents';
import { SURCHARGE_NOTICE_DAYS } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError } from '../../../shared/errors.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { todayIn } from '../../../shared/today.js';
import { baseUrl, companyBranding, findToken } from '../../sales/index.js';
import { dateOnly } from '../domain/invoice.js';
import type { PaymentGateway } from '../domain/payment-gateway.js';
import { loadInvoice, readBillingSettings, toInvoices } from '../infrastructure/invoice.repo.js';
import { invoiceUrl } from './invoices.js';

const SIGNED_URL_S = 7 * 86_400;
const PHOTOS = 24;
const MIN_PAYMENT = 100n; // $1.00, or the balance when smaller
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One answer for every bad link, so a guess learns nothing (spec §6 item 5). */
export const badLink = (): NotFoundError => new NotFoundError('Invoice', 'link');

/** The invoice a live `invoice` link opens, or the one 404. */
export async function openLink(
  db: Tx,
  raw: string,
  now: Date,
): Promise<{ invoiceId: string; tokenId: string }> {
  const tok = await findToken(db, raw, now, 'invoice');
  if (tok === null) throw badLink();
  return { invoiceId: tok.subjectId, tokenId: tok.tokenId };
}

const pct = (bp: number) =>
  `${String((bp - (bp % 100)) / 100)}.${String(bp % 100).padStart(2, '0')}%`;

/** One payment's receipt and the balance right after it: the owner's route, the customer's page and the receipt email share it. */
export async function receiptDocument(
  db: Tx,
  storage: ObjectStorage,
  paymentId: string,
): Promise<{ html: string; filename: string; balanceAfter: bigint }> {
  const p = await db.payment.findUnique({ where: { id: paymentId } });
  if (p === null) throw new NotFoundError('Payment', paymentId);
  const inv = await loadInvoice(db, p.invoiceId);
  const at = p.receivedAt;
  // The balance right after this payment: what was paid, refunded and credited up to then.
  const [paid, refunded, credited] = await Promise.all([
    db.payment.aggregate({
      where: {
        invoiceId: inv.id,
        OR: [{ receivedAt: { lt: at } }, { receivedAt: at, id: { lte: p.id } }],
      },
      _sum: { amountCents: true },
    }),
    db.refund.aggregate({
      where: { payment: { invoiceId: inv.id }, refundedAt: { lte: at } },
      _sum: { amountCents: true },
    }),
    db.invoice.aggregate({
      where: { creditedInvoiceId: inv.id, issuedAt: { lte: at } },
      _sum: { totalCents: true },
    }),
  ]);
  const balanceAfter =
    inv.totalCents -
    (paid._sum.amountCents ?? 0n) +
    (refunded._sum.amountCents ?? 0n) +
    (credited._sum.totalCents ?? 0n);
  const number = inv.number ?? '';
  const html = receiptHtml(
    {
      invoiceNumber: number,
      receivedOn: dateOnly(p.receivedOn),
      method: p.method as PaymentMethod,
      card: p.cardBrand && p.cardLast4 ? { brand: p.cardBrand, last4: p.cardLast4 } : null,
      amount: { cents: p.amountCents.toString() },
      surcharge: { cents: p.surchargeCents.toString() },
      balanceAfter: { cents: balanceAfter.toString() },
      customerName: InvoiceSnapshotSchema.parse(inv.snapshot).customer.name,
    },
    await companyBranding(db, storage),
  );
  return { html, filename: `Receipt-${number}-${dateOnly(p.receivedOn)}.pdf`, balanceAfter };
}

export async function receiptPdf(
  db: Tx,
  storage: ObjectStorage,
  pdf: PdfRenderer,
  paymentId: string,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const { html, filename } = await receiptDocument(db, storage, paymentId);
  return { bytes: await pdf.render(html), filename };
}

export interface InvoicePortalDeps {
  readonly prisma: PrismaClient;
  readonly storage: ObjectStorage;
  readonly pdf: PdfRenderer;
  readonly gateway: PaymentGateway | null;
  readonly clock: () => Date;
}

export type InvoicePortal = ReturnType<typeof createInvoicePortal>;

export function createInvoicePortal(deps: InvoicePortalDeps) {
  const { prisma, storage, clock, gateway } = deps;

  async function portalInvoice(db: Tx, invoiceId: string, now: Date): Promise<PortalInvoice> {
    const row = await loadInvoice(db, invoiceId);
    if (row.issuedAt === null) throw badLink();
    const [v] = await toInvoices(db, [row], now);
    if (v === undefined) throw badLink();
    const p = await db.companyProfile.findFirst();
    const payments = await db.payment.findMany({
      where: { invoiceId },
      orderBy: { receivedAt: 'asc' },
    });
    const attachments = await db.attachment.findMany({
      where: {
        tags: { has: 'show_customer' },
        mime: { startsWith: 'image/' },
        diaryEntry: { jobId: row.jobId },
      },
      orderBy: { createdAt: 'desc' },
      take: PHOTOS,
    });
    const balance = BigInt(v.balance.cents);
    const s = await readBillingSettings(db);
    const today = todayIn(p?.timezone ?? 'America/Edmonton', now);
    const sc = s.surcharge;
    const surchargeOn =
      sc.enabled &&
      sc.noticeGivenOn !== null &&
      addDays(sc.noticeGivenOn, SURCHARGE_NOTICE_DAYS) <= today &&
      row.customer.province.trim().toUpperCase() !== 'QC';
    const company = p?.name ?? 'us';
    const payable = gateway !== null && row.kind !== 'credit' && balance > 0n;
    // Saved cards need a Stripe customer, made on the first payment; Stripe being down only hides them.
    const customerSessionClientSecret =
      payable && row.customer.stripeCustomerId
        ? await gateway.customerSession(row.customer.stripeCustomerId).catch(() => null)
        : null;
    return PortalInvoiceSchema.parse({
      company: {
        name: p?.name ?? null,
        logoUrl: p?.logoKey ? storage.signedUrl(p.logoKey, SIGNED_URL_S) : null,
        phone: p?.phone ?? null,
        email: p?.email ?? null,
        address: p?.address ?? null,
        gstNumber: p?.gstNumber ?? null,
      },
      invoice: row.snapshot,
      status: v.status,
      balance: v.balance,
      payments: payments.map((x) => ({
        id: x.id,
        receivedOn: dateOnly(x.receivedOn),
        amount: { cents: x.amountCents.toString() },
        surcharge: { cents: x.surchargeCents.toString() },
        method: x.method,
        cardLast4: x.cardLast4,
      })),
      photos: attachments.map((a) => ({
        url: storage.signedUrl(a.objectKey, SIGNED_URL_S),
        tag: a.tags.includes('before') ? 'before' : a.tags.includes('after') ? 'after' : 'other',
      })),
      pay: !payable
        ? null
        : {
            publishableKey: gateway.publishableKey,
            minAmount: { cents: (balance < MIN_PAYMENT ? balance : MIN_PAYMENT).toString() },
            customerSessionClientSecret,
            surcharge: surchargeOn
              ? {
                  rateBp: sc.rateBp,
                  notice: `We add a ${pct(sc.rateBp)} surcharge to credit card payments. It is not greater than our cost of acceptance, is charged by ${company}, not by Visa or Mastercard, and does not apply to debit or prepaid cards or Quebec addresses.`,
                }
              : null,
          },
    });
  }

  return {
    view: (raw: string) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        const { invoiceId, tokenId } = await openLink(tx, raw, now);
        await tx.portalToken.update({ where: { id: tokenId }, data: { lastViewedAt: now } });
        return portalInvoice(tx, invoiceId, now);
      }),

    async pdf(raw: string, origin: string): Promise<{ bytes: Uint8Array; filename: string }> {
      const now = clock();
      const { invoiceId } = await openLink(prisma, raw, now);
      const row = await loadInvoice(prisma, invoiceId);
      if (row.issuedAt === null) throw badLink();
      const [v] = await toInvoices(prisma, [row], now);
      const html = invoiceHtml(
        InvoiceSnapshotSchema.parse(row.snapshot),
        await companyBranding(prisma, storage),
        {
          portalUrl: invoiceUrl(await baseUrl(prisma, origin), raw),
          draft: false,
          balance: row.kind === 'credit' || v === undefined ? null : v.balance,
        },
      );
      return { bytes: await deps.pdf.render(html), filename: `${row.number ?? 'invoice'}.pdf` };
    },

    async receipt(
      raw: string,
      paymentId: string,
    ): Promise<{ bytes: Uint8Array; filename: string }> {
      const { invoiceId } = await openLink(prisma, raw, clock());
      // Scoped to the link's invoice: another invoice's payment is the same 404.
      const owned =
        UUID.test(paymentId) &&
        (await prisma.payment.count({ where: { id: paymentId, invoiceId } })) === 1;
      if (!owned) throw badLink();
      return receiptPdf(prisma, storage, deps.pdf, paymentId);
    },
  };
}
